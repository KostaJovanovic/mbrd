// Rearrange these N: a selected fence is dealt a slot as one object, so its
// cards go with it, and undo and the recorded timeline step stay whole.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  byId, addItems, select, setBoardMode, undo, board, fenceOf,
} from '../web/assets/js/state.ts';
import { timelineSteps, replayTo, timelineAt, fingerprint } from '../web/assets/js/timeline.ts';
import { createCommands } from '../web/assets/js/commands.ts';
import { fresh, photo, fence } from './state-fixtures.js';

globalThis.requestAnimationFrame ??= () => 0;

const commands = () => createCommands(
  { toWorld: () => ({ x: 0, y: 0 }), centreWorld: () => ({ x: 0, y: 0 }), left: 0, top: 0, cx: 0, cy: 0,
    fit() {}, visibleRect: () => ({ x0: -9000, y0: -9000, x1: 9000, y1: 9000 }) },
  { resetAppearance() {}, setWhimsy() {} });

beforeEach(() => {
  setBoardMode('desktop');
  fresh();
});

/** Two fences, each holding two cards, far apart, plus one loose card. */
function setup() {
  const [f1, f2] = addItems([
    fence({ x: 0, y: 0, w: 600, h: 600 }),
    fence({ x: 5000, y: 0, w: 600, h: 600 }),
  ]);
  const [a1, a2, b1, b2] = addItems([
    photo({ x: -100, y: 0 }), photo({ x: 100, y: 0 }),
    photo({ x: 4900, y: 0 }), photo({ x: 5100, y: 0 }),
  ]);
  const [loose] = addItems([photo({ x: 2500, y: 3000 })]);
  // Left unselected, so this is a partial rearrange and needs no view to fly.
  addItems([photo({ x: -4000, y: -4000 })]);
  return { f1, f2, a1, a2, b1, b2, loose };
}

test('Rearrange these takes a selected fence\'s cards with it', () => {
  const { f1, f2, a1, a2, b1, b2, loose } = setup();
  assert.equal(fenceOf(byId(a1.id))?.id, f1.id);
  select([f1.id, f2.id, loose.id]);
  commands().rearrangeSelection();
  for (const [card, fen] of [[a1, f1], [a2, f1], [b1, f2], [b2, f2]]) {
    assert.equal(fenceOf(byId(card.id))?.id, fen.id, 'the card is still in its fence');
  }
});

test('Rearrange these is one undo step and the recorded step replays the same board', () => {
  const { f1, f2, a1, loose } = setup();
  const was = JSON.stringify(board.items.map(i => [i.id, i.x, i.y]));
  select([f1.id, f2.id, loose.id]);
  const steps = timelineSteps().length;
  commands().rearrangeSelection();
  assert.equal(timelineSteps().length, steps + 1);
  const live = fingerprint();
  replayTo(timelineAt());
  assert.equal(fingerprint(), live, 'a replay lands on the board on screen');
  undo();
  assert.equal(JSON.stringify(board.items.map(i => [i.id, i.x, i.y])), was);
  assert.equal(byId(a1.id).x, -100);
});
