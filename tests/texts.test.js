// Several people in one text (live/texts.ts): the owner's machine and guests
// joined by lines with a delay, everybody typing, and in the end one text.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32 } from '../web/assets/js/util.ts';
import { changeOf, looksOf, moved } from '../web/assets/js/live/flat.ts';
import { linesFlat, flatLines } from '../web/assets/js/canvas/note-model.ts';
import { startTexts } from '../web/assets/js/live/texts.ts';
import * as Y from '../web/assets/vendor/yjs/yjs.mjs';

globalThis.window ??= globalThis;

test('one change is found where it was typed', () => {
  assert.equal(changeOf('abc', 'abc'), null);
  assert.deepEqual(changeOf('aaa', 'aaaa', 1), { at: 0, gone: 0, text: 'a' });
  assert.deepEqual(changeOf('aaa', 'aaaa', 4), { at: 3, gone: 0, text: 'a' });
  assert.deepEqual(changeOf('aaa', 'aa', 1), { at: 1, gone: 1, text: '' });
  assert.deepEqual(changeOf('one two', 'one, too'), { at: 3, gone: 3, text: ', to' });
  // Two characters whose first halves are the same are not cut in two.
  const { at, gone, text } = changeOf('x😀', 'x😁');
  assert.equal('x😀'.slice(0, at) + text + 'x😀'.slice(at + gone), 'x😁');
  assert.equal(at, 1);
});

test('a place is followed through what others wrote', () => {
  assert.equal(moved(5, [{ retain: 2 }, { insert: 'abc' }]), 8);
  assert.equal(moved(2, [{ retain: 2 }, { insert: 'abc' }]), 2);
  assert.equal(moved(5, [{ retain: 1 }, { delete: 2 }]), 3);
  assert.equal(moved(2, [{ retain: 1 }, { delete: 9 }]), 1);
  assert.deepEqual(looksOf(['a', 'a', 'a'], ['a', 'b', 'b']), [[1, 2, 'b']]);
});

test('a note is the same lines after it was characters', () => {
  const run = (text, more = {}) => ({ title: false, font: 'sheet', size: 1, text, ...more });
  const lines = [[run('Head', { title: true })], [run('one '), run('two', { wash: 'olive', font: 'mono', size: 1.3 })], [run('', { title: true })], [run('end')]];
  assert.deepEqual(flatLines(linesFlat(lines, 'center')), lines);
});

/** The owner's machine and `n` guests. Lines are queues, let through by `run`. */
function meeting(card, n) {
  const written = [], waiting = [];
  const people = [{ id: 'host', name: 'K', color: '#1' }, ...Array.from({ length: n }, (_, i) => ({ id: `p${i}`, name: `G${i}`, color: '#2' }))];
  const guests = [];
  const post = (to, said, from) => waiting.push(() => to().heard(JSON.parse(JSON.stringify(said)), from));
  const host = startTexts(Y, {
    say(said, to, but) { for (const id of to) if (id !== but) post(() => guests[id.slice(1)], said, ''); },
    people: () => people, me: () => 'host',
    read: async () => ({ kind: 'note', flat: card.now }),
    write: (_at, _id, _kind, now, by, end) => { card.now = now; written.push([now.text, by, end]); },
  });
  for (let i = 0; i < n; i++) guests.push(startTexts(Y, { say: said => post(() => host, said, `p${i}`), people: () => people, me: () => `p${i}` }));
  const settle = async () => { for (let i = 0; i < 400; i++) { waiting.shift()?.(); await null; await null; await null; if (!waiting.length) await new Promise(r => setTimeout(r, 1)); if (!waiting.length && i > 5) break; } };
  return { host, guests, written, waiting, settle, stop() { host.stop(); for (const g of guests) g.stop(); } };
}

/** An editor that is only its text and its caret. */
function editor(texts, opened) {
  const ed = { now: opened, at: 0, carets: [] };
  ed.line = texts.open('', 'note', 'note', opened, { take(now, move, at) { ed.now = now; ed.at = at ?? move(ed.at); }, carets(list) { ed.carets = list; }, ended() { ed.line = null; } });
  ed.type = text => { const { now, at } = ed; ed.now = { ...now, text: now.text.slice(0, at) + text + now.text.slice(at), looks: [...now.looks.slice(0, at), ...Array.from(text, () => 'x'), ...now.looks.slice(at)] }; ed.at += text.length; ed.line.edit(ed.now, ed.at); };
  ed.back = () => { const { now, at } = ed; if (!at) return; ed.now = { ...now, text: now.text.slice(0, at - 1) + now.text.slice(at), looks: [...now.looks.slice(0, at - 1), ...now.looks.slice(at)] }; ed.at -= 1; ed.line.edit(ed.now, ed.at); };
  return ed;
}
const flat = text => ({ text, looks: Array.from(text, () => 'o'), align: 'left' });

test('three people type at once and all have the same text', async () => {
  for (let seed = 1; seed <= 25; seed++) {
    const rnd = mulberry32(seed), card = { now: flat('Hello there.\nAnd more.') }, m = meeting(card, 2);
    const eds = [editor(m.host, card.now), ...m.guests.map(g => editor(g, card.now))];
    for (let i = 0; i < 80; i++) {
      const ed = eds[Math.floor(rnd() * 3)], r = rnd();
      if (r < 0.2) ed.at = Math.floor(rnd() * (ed.now.text.length + 1));
      else if (r < 0.7) ed.type('abc de\n'[Math.floor(rnd() * 7)]);
      else if (r < 0.9) ed.back();
      else if (r < 0.95) ed.line.hold(true); else ed.line.hold(false);
      if (rnd() < 0.5) { m.waiting.shift()?.(); await null; await null; }
    }
    for (const ed of eds) ed.line.hold(false);
    await m.settle();
    assert.equal(eds[1].now.text, eds[0].now.text, `seed ${seed}`);
    assert.equal(eds[2].now.text, eds[0].now.text, `seed ${seed}`);
    assert.deepEqual(eds[2].now.looks, eds[0].now.looks, `seed ${seed}`);
    for (const ed of eds) ed.line.close();
    await m.settle();
    assert.equal(card.now.text, eds[0].now.text, 'the card says it');
    assert.equal(m.written.at(-1)[2], true, 'and is told once everybody has left');
    m.stop();
  }
});

test('undo and cancel are one’s own typing only, and a caret keeps its place', async () => {
  const card = { now: flat('one two') }, m = meeting(card, 1);
  const k = editor(m.host, card.now), g = editor(m.guests[0], card.now);
  await m.settle();
  k.at = 7; k.line.caret(7, 7);
  g.at = 3; g.type(' and a half');
  await m.settle();
  assert.equal(k.at, 18, 'pushed along by what came before it');
  k.type('!');
  await m.settle();
  assert.equal(g.line.along, true);
  assert.equal(g.line.others >= 0, true);
  k.line.undo();
  await m.settle();
  assert.equal(g.now.text, 'one and a half two');
  k.type('?');
  await m.settle();
  assert.equal(g.line.close(true).text, 'one two?', 'cancelled: the other’s letter stays');
  await m.settle();
  assert.equal(k.now.text, 'one two?');
  assert.equal(k.carets.length, 0);
  m.stop();
});

test('what is typed before the owner’s copy comes is not lost', async () => {
  const card = { now: flat('Now says this') }, m = meeting(card, 1);
  const g = editor(m.guests[0], flat('Now says'));
  g.at = 8; g.type(' hm');
  await m.settle();
  assert.match(g.now.text, /^Now says/);
  assert.match(g.now.text, / hm/);
  assert.match(g.now.text, / this/);
  g.line.close();
  await m.settle();
  assert.equal(card.now.text, g.now.text);
  m.stop();
});

test('nonsense in place of a change harms nothing', async () => {
  const card = { now: flat('safe') }, m = meeting(card, 1), g = editor(m.guests[0], card.now);
  await m.settle();
  const warn = console.warn; console.warn = () => {};
  for (const up of ['AAAA', '!!', 'x'.repeat(50), 7, null]) m.host.heard({ t: 'text', at: '', id: 'note', up }, 'p0');
  await m.settle();
  console.warn = warn;
  g.at = 4; g.type('!');
  await m.settle();
  g.line.close();
  await m.settle();
  assert.equal(card.now.text, 'safe!');
  m.stop();
});
