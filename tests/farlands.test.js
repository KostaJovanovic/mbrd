// The arithmetic of the card at the board's far edge (canvas/farlands.ts).
// Nobody will reach it by hand, and too eager a threshold reads as a bug.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { FAR, isFarOut, boxInView } from '../web/assets/js/canvas/farlands.ts';

test('an ordinary board never reaches it', () => {
  // A board in use stays near the origin.
  for (const [x, y] of [[0, 0], [1, 1], [-1, -1], [1e3, 1e3], [-5e4, 2e4], [1e6, 1e6]]) {
    assert.equal(isFarOut(x, y), false, `${x},${y} should not be far out`);
  }
});

test('it is a distance from the origin, not a reading on either axis', () => {

  assert.equal(isFarOut(FAR, 0), true);
  assert.equal(isFarOut(0, -FAR), true);
  // Cornerways too, which no per-axis comparison catches.
  const diag = FAR / Math.SQRT2 + 1;
  assert.ok(diag < FAR, 'the diagonal case must not pass on one axis alone');
  assert.equal(isFarOut(diag, diag), true);
});

test('the boundary itself is far enough, and a hair inside it is not', () => {
  assert.equal(isFarOut(FAR, 0), true);
  assert.equal(isFarOut(FAR - 1, 0), false);
});

test('every direction is treated the same', () => {
  // A wrong sign would go unnoticed.
  for (const sx of [1, -1]) {
    for (const sy of [1, -1]) {
      assert.equal(isFarOut(sx * FAR, 0), true);
      assert.equal(isFarOut(0, sy * FAR), true);
      assert.equal(isFarOut(sx * FAR, sy * FAR), true);
    }
  }
});

// The take-down rule, tried off-axis

/** A view of `w` x `h` world units centred on a pan point - visibleRect()'s shape. */
const view = (px, py, w = 1600, h = 900) =>
  ({ x0: px - w / 2, y0: py - h / 2, x1: px + w / 2, y1: py + h / 2 });

test('panning away cornerways eventually leaves it behind', () => {
  const at = { x: 6e6, y: 6e6 };
  assert.equal(boxInView(at, view(6e6, 6e6)), true, 'still there to begin with');
  assert.equal(boxInView(at, view(6e6 + 5e4, 6e6 + 5e4)), false, 'gone once panned off');
});

test('a corner overlap still counts as on screen', () => {
  // Centre far outside the view, one corner inside.
  const at = { x: 0, y: 0 };
  const r = view(1600 / 2 + 420 / 2 - 1, 900 / 2 + 240 / 2 - 1);
  assert.equal(boxInView(at, r), true, 'a visible corner is visible');
});

test('clearing one axis is enough to be gone, even when the other still overlaps', () => {
  // Boxes overlap only if they overlap on both axes.
  const at = { x: 0, y: 0 };
  assert.equal(boxInView(at, view(0, 900 / 2 + 240 / 2 + 1)), false);
  assert.equal(boxInView(at, view(1600 / 2 + 420 / 2 + 1, 0)), false);
});

test('the vertical sense is not flipped', () => {
  // The y flip lives in build(), not in this comparison.
  const at = { x: 0, y: 0 };
  const up = view(0, 4e5), down = view(0, -4e5);
  assert.equal(boxInView(at, up), boxInView(at, down));
  assert.equal(boxInView(at, up), false);
});
