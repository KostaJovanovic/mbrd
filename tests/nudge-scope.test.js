// Nudge narrowed to a selection or a fence: what is in scope is pushed apart,
// and everything else holds still around it.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { byId, addItems, select, setBoardMode } from '../web/assets/js/state.ts';
import { stubCommands as commands } from './stub-commands.js';
import { fresh, photo, fence } from './state-fixtures.js';

// A new fence opens its name editor on the next frame; there is no frame here.
globalThis.requestAnimationFrame ??= () => 0;

beforeEach(() => {
  setBoardMode('desktop');
  fresh();
});

const apart = (a, b) =>
  Math.abs(a.x - b.x) * 2 >= a.w + b.w || Math.abs(a.y - b.y) * 2 >= a.h + b.h;

test('Nudge these moves only the selection', () => {
  const [a, b, c] = addItems([photo({ x: 0, y: 0 }), photo({ x: 50, y: 0 }), photo({ x: 100, y: 0 })]);
  select([a.id, b.id]);
  commands().nudgeSelection();
  assert.equal(byId(c.id).x, 100, 'the card left out stays');
  assert.ok(apart(byId(a.id), byId(b.id)));
  assert.ok(apart(byId(a.id), byId(c.id)) && apart(byId(b.id), byId(c.id)), 'and is cleared off');
});

test('Fit to contents closes a fence round what is in it, in one undo step', async () => {
  const { undo } = await import('../web/assets/js/state.ts');
  const [f] = addItems([fence({ x: 0, y: 0, w: 2000, h: 2000 })]);
  const [a] = addItems([photo({ x: 100, y: 100 })]);
  commands().fitFence(f.id);
  const fen = byId(f.id), card = byId(a.id);
  assert.ok(fen.w < 2000 && fen.h < 2000);
  assert.ok(fen.x - fen.w / 2 < card.x - card.w / 2 && fen.x + fen.w / 2 > card.x + card.w / 2);
  undo();
  assert.equal(byId(f.id).w, 2000);
});

test('one card can be fenced from the menu', async () => {
  const { board } = await import('../web/assets/js/state.ts');
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  select([a.id]);
  commands().fenceSelection();
  assert.equal(board.items.filter(i => i.type === 'fence').length, 1);
});

test('Gather and fence is one undo step', async () => {
  const { board, undo } = await import('../web/assets/js/state.ts');
  const [a, b] = addItems([photo({ x: 0, y: 0 }), photo({ x: 90000, y: 0 })]);
  addItems([photo({ x: -9000, y: 9000 })]);
  select([a.id, b.id]);
  commands().gatherAndFence();
  assert.equal(board.items.filter(i => i.type === 'fence').length, 1);
  assert.ok(Math.abs(byId(a.id).x - byId(b.id).x) < 1000, 'gathered');
  undo();
  assert.equal(board.items.filter(i => i.type === 'fence').length, 0);
  assert.equal(byId(b.id).x, 90000, 'and back where it was');
});

const boxOf = id => { const { x, y, w, h } = byId(id); return { x, y, w, h }; };

test('Nudge board leaves a fence where it is, and the loose card makes way', () => {
  const [f] = addItems([fence({ x: 0, y: 0, w: 800, h: 600 })]);
  const [inside] = addItems([photo({ x: 290, y: 0 })]);          // near the edge, nothing on it
  const [loose] = addItems([photo({ x: 450, y: 0 })]);           // over the edge, not in it
  const was = boxOf(f.id);
  commands().nudgeBoard();
  assert.deepEqual(boxOf(f.id), was, 'neither moved nor grown');
  assert.equal(byId(inside.id).x, 290);
  assert.ok(apart(byId(f.id), byId(loose.id)));
});

test('Nudge board moves a fence off an anchored card, with what it holds', () => {
  const [f] = addItems([fence({ x: 0, y: 0, w: 800, h: 600 })]);
  const [inside] = addItems([photo({ x: 0, y: 0 })]);
  const [anchored] = addItems([photo({ x: 450, y: 0, meta: { locked: true } })]);
  const [loose] = addItems([photo({ x: -500, y: 0 })]);
  commands().nudgeBoard();
  assert.equal(byId(anchored.id).x, 450);
  assert.ok(apart(byId(f.id), byId(anchored.id)));
  assert.ok(byId(f.id).x < 0 && byId(f.id).x >= -100, 'by the overlap and the gap, no more');
  assert.equal(byId(f.id).y, 0);
  assert.equal(byId(inside.id).x, byId(f.id).x);
  assert.ok(apart(byId(f.id), byId(loose.id)));
});

test('Nudge board parts the cards in a fence inside it while there is room', () => {
  // Two at the right-hand wall: parted by halves, one would go over it.
  const [f] = addItems([fence({ x: 0, y: 0, w: 1000, h: 260 })]);
  const [a, b] = addItems([photo({ x: 380, y: 0 }), photo({ x: 390, y: 0 })]);
  const was = boxOf(f.id);
  commands().nudgeBoard();
  assert.deepEqual(boxOf(f.id), was);
  assert.ok(apart(byId(a.id), byId(b.id)));
  for (const id of [a.id, b.id]) assert.ok(byId(id).x + 100 <= 500.01 && Math.abs(byId(id).y) <= 30.01);
});

test('a card hanging over a fence does not stretch it, and clears it once pushed out', () => {
  const [f] = addItems([fence({ x: 0, y: 0, w: 600, h: 220 })]);
  const [star] = addItems([photo({ x: 290, y: 100, w: 100, h: 100 })]);
  addItems([photo({ x: 180, y: 0, meta: { locked: true } })]);
  const was = boxOf(f.id);
  commands().nudgeBoard();
  assert.deepEqual(boxOf(f.id), was);
  const s = byId(star.id);
  assert.ok(apart(s, byId(f.id)) || (Math.abs(s.x) <= 300 && Math.abs(s.y) <= 110), 'out of it, or still in it');
});

test('Nudge board parts two fences that overlap', () => {
  const [f, g] = addItems([fence({ x: 0, y: 0 }), fence({ x: 700, y: 0 })]);
  commands().nudgeBoard();
  assert.ok(apart(byId(f.id), byId(g.id)));
});

test('Nudge fence moves only what is inside, and grows the fence', () => {
  const [f] = addItems([fence({ x: 0, y: 0, w: 500, h: 500 })]);
  const [a, b] = addItems([photo({ x: 0, y: 0 }), photo({ x: 40, y: 0 })]);
  const [out1, out2] = addItems([photo({ x: 2000, y: 0 }), photo({ x: 2040, y: 0 })]);
  commands().nudgeFence(f.id);
  assert.ok(apart(byId(a.id), byId(b.id)));
  assert.equal(byId(out1.id).x, 2000);
  assert.equal(byId(out2.id).x, 2040, 'an overlap outside the fence is left alone');
});
