// Whose turn a large document is (live/turns.ts): the owner's list, and a
// guest's side of asking for one, with the line between them up and down.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askTurns, keepTurns } from '../web/assets/js/live/turns.ts';
import { askTurn, setTurns } from '../web/assets/js/canvas/shared-text.ts';

const sleep = ms => new Promise(done => setTimeout(done, ms));

test('the first has it until they are done, and a while after their line drops', async () => {
  let taken = [];
  const turns = keepTurns(now => { taken = now; }, 20);
  assert.equal(turns.take('k', 'ana', 'Ana'), null);
  assert.equal(turns.take('k', '', 'Kosta'), 'Ana');
  turns.end('k', 'ben');
  assert.deepEqual(taken, ['k'], 'nobody else ends it');
  turns.left('ana', false);
  assert.equal(turns.take('k', 'ana', 'Ana'), null, 'she is back in time');
  await sleep(40);
  assert.equal(turns.other('k', ''), 'Ana');
  turns.left('ana', false);
  await sleep(40);
  assert.equal(turns.take('k', '', 'Kosta'), null);
  turns.left('', true);
  assert.deepEqual(taken, []);
});

test('a guest asks only for a large one or one that is taken, and again once the line is back', async () => {
  const said = [], lost = [];
  let up = true;
  const turns = askTurns(one => { if (up) said.push(one); return up; });
  assert.equal(turns.ask('', 'd', false, () => {}), null);
  const asked = turns.ask('', 'd', true, by => lost.push(by));
  turns.heard({ t: 'turn', at: '', id: 'd' });
  const mine = await asked;
  assert.equal(mine.by, null);
  turns.down();
  turns.again();
  assert.equal(said.length, 2);
  turns.heard({ t: 'turn', at: '', id: 'd', by: 'Ben' });
  assert.deepEqual(lost, ['Ben']);
  mine.end();
  assert.equal(said.length, 2, 'it was not theirs to end any more');
  turns.heard({ t: 'turn', taken: [' e'] });
  const small = turns.ask('', 'e', false, () => {});
  turns.down();
  assert.equal((await small).by, '', 'no answer comes over a line that is down');
  up = false;
  assert.equal((await turns.ask('', 'd', true, () => {})).by, '');
  assert.equal(turns.busy(), false);
});

test('an AI app on the same machine does not end the turn of the editor', async () => {
  let ends = 0;
  setTurns(async () => ({ by: null, end() { ends++; } }));
  const editor = await askTurn('d', true, () => {}), app = await askTurn('d', true, () => {});
  app.end();
  app.end();
  assert.equal(ends, 0);
  editor.end();
  assert.equal(ends, 1);
  setTurns(null);
  assert.equal(askTurn('d', true, () => {}), null, 'alone, nobody is asked');
});
