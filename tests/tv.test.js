// The TV: when it comes on, and that it is one TV for every board on a device.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const kept = new Map();
globalThis.localStorage = {
  getItem: k => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: k => { kept.delete(k); },
};

const { arriveTv, CHANNELS, followTvCard, setTv, setTvWanted, tvClock, tvDue, tvUsed } = await import('../web/assets/js/tv.ts');
const { addItems, board, goTo, isDirty, loadBoard, redo, removeItems, selectAll, selection, serializeBoard, timelineAt, undo } = await import('../web/assets/js/state.ts');
const { TV_ID, isTv } = await import('../web/assets/js/board-model.ts');
const { hasContent } = await import('../web/assets/js/onboarding.ts');

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const tv = () => board.items.find(isTv);
const open = doc => { loadBoard(doc); arriveTv(true); };
const card = (id, x) => ({ id, type: 'swatch', x, y: 0, w: 128, h: 128 });

followTvCard();
beforeEach(() => { kept.clear(); loadBoard({}); });

test('it comes on after 25 minutes of use the first time', () => {
  const c = used => ({ state: 'new', since: 0, used, gone: 0 });
  assert.equal(tvDue(c(24 * MIN), 0), false);
  assert.equal(tvDue(c(25 * MIN), 0), true);
});

test('it comes back by the days and the use agreed', () => {
  const due = (days, hours) => tvDue({ state: 'off', since: DAY, used: hours * HOUR, gone: 0 }, DAY + days * DAY);
  assert.equal(due(2.9, 9), false, 'never twice in three days');
  assert.equal(due(3, 2), true);
  assert.equal(due(3, 1.9), false);
  assert.equal(due(5, 2), true, 'as soon as the two hours are reached');
  assert.equal(due(7, 1), true);
  assert.equal(due(7, 0.9), false);
  assert.equal(due(30, 1), true, 'and after a week, as soon as the hour is');
  assert.equal(tvDue({ state: 'on', since: 0, used: 9 * HOUR, gone: 0 }, 99 * DAY), false);
});

test('removing a dark one does not start the wait again', () => {
  setTv('on');
  setTv('off', 1000);
  tvUsed(HOUR);
  setTv('removed', 5000);
  assert.deepEqual(tvClock(), { state: 'removed', since: 1000, used: HOUR, gone: 5000 });
});

test('it stands beside the cards, counts as nothing and changes nothing', () => {
  loadBoard({ items: [card('a', 0), card('b', 1000)] });
  tvUsed(25 * MIN);
  arriveTv(true);
  assert.ok(tv().x - tv().w / 2 > 1064, 'clear of the rightmost card');
  assert.equal(isDirty(), false);
  selectAll();
  assert.deepEqual([...selection].sort(), ['a', 'b']);
  open({});
  assert.ok(tv(), 'an empty board has it too');
  assert.equal(hasContent(), false);
});

test('it does not come on until a board is opened', () => {
  tvUsed(25 * MIN);
  arriveTv();
  assert.equal(tv(), undefined);
});

test('deleting it on one board removes it from them all, and undo brings it back', () => {
  setTv('on');
  open({});
  removeItems([TV_ID]);
  assert.equal(tvClock().state, 'removed');
  assert.equal(board.trash.length, 0, 'it is not in the bin');
  undo();
  assert.equal(tvClock().state, 'on');
  assert.ok(tv());
  redo();
  assert.equal(tvClock().state, 'removed');
  open({ items: [card('a', 0)] });
  assert.equal(tv(), undefined);
});

test('a board remembers where it stands', () => {
  setTv('on');
  open({ items: [card('a', 0)] });
  tv().x = 4321;
  const doc = JSON.parse(JSON.stringify(serializeBoard()));
  open({});
  open(doc);
  assert.equal(tv().x, 4321);
  assert.equal(board.items.filter(isTv).length, 1);
});

test('a board filed before the TV was removed opens without it, one sent since keeps it dark', () => {
  setTv('on');
  open({ items: [card('a', 0)] });
  const doc = JSON.parse(JSON.stringify(serializeBoard()));
  const { at } = doc.items.find(isTv).meta;
  setTv('removed', at + 1000);
  open(doc);
  assert.equal(tv(), undefined, 'one of their own');
  doc.items.find(isTv).meta.at = at + 2000;
  open(doc);
  assert.ok(tv(), 'somebody else’s');
  assert.equal(tvClock().state, 'removed', 'and dark');
});

test('somebody who has never had one sees a sent one dark', () => {
  open({ items: [{ id: TV_ID, type: 'tv', x: 5, y: 5, w: 320, h: 237, meta: { at: 1 } }] });
  assert.equal(tv().x, 5);
  assert.equal(tvClock().state, 'new');
});

test('the switch in Settings keeps it off whatever is due', () => {
  setTv('on');
  open({});
  setTvWanted(false);
  assert.equal(tv(), undefined);
  assert.equal(tvClock().state, 'on', 'nobody deleted it');
  open({});
  assert.equal(tv(), undefined);
  setTvWanted(true);
  assert.ok(tv());
});

test('the Timeline neither loses it nor moves it', () => {
  setTv('on');
  open({});
  addItems([card('a', 0)], 'Add');
  addItems([card('b', 500)], 'Add');
  tv().x = 999;
  const end = timelineAt();
  goTo(0);
  assert.equal(board.items.filter(i => i.type === 'swatch').length, 0);
  assert.equal(tv()?.x, 999);
  goTo(end);
  assert.equal(tv()?.x, 999);
  assert.equal(tvClock().state, 'on');
});

test('each channel says how long its clip is', () => {
  for (const { picture, seconds } of CHANNELS) {
    const file = readFileSync(new URL(`../web/assets/img/tv/${picture}.avif`, import.meta.url));
    // The track's own clock: ticks a second, then its length in ticks.
    const at = file.indexOf('mdhd') + 4, long = file[at] === 1;
    const rate = file.readUInt32BE(at + (long ? 20 : 12));
    const length = long ? Number(file.readBigUInt64BE(at + 24)) : file.readUInt32BE(at + 16);
    assert.equal(length / rate, seconds, picture);
  }
});
