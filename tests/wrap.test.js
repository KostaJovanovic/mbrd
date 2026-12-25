// wrap(): the background offset of #grain and #grid-ink, reduced into one tile
// because `background-position` breaks past 33 million CSS px. The result is in
// [0, tile) for negative input too, unlike `%`.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { wrap } from '../web/assets/js/util.ts';
import { MIN_PX, MAX_PX, MAJOR } from '../web/assets/js/canvas/grid.ts';

/** The tile sizes the grid asks for, minor and major, at the ends. */
const TILES = [MIN_PX, MAX_PX, MIN_PX * MAJOR, MAX_PX * MAJOR, 512];

test('a negative offset comes back positive', () => {
  // Negative whenever the board is panned right or down.
  assert.equal(-3 % 512, -3);
  assert.equal(wrap(-3, 512), 509);
});

test('an offset already inside the tile is left alone', () => {
  assert.equal(wrap(0, 40), 0);
  assert.equal(wrap(13.5, 40), 13.5);
  assert.equal(wrap(39.9, 40), 39.9);
});

test('a whole number of tiles lands back on zero, at either sign', () => {
  assert.equal(wrap(40 * 7, 40), 0);
  assert.equal(wrap(-40 * 7, 40), 0);
});

test('the result is inside the tile for every tile the grid uses', () => {

  for (const tile of TILES) {
    for (const n of [0, 1, -1, 0.5, -0.5, 1e3, -1e3, 1e6, -1e6, 9e9, -9e9]) {
      const got = wrap(n, tile);
      assert.ok(got >= 0 && got < tile,
        `wrap(${n}, ${tile}) = ${got} is outside [0, ${tile})`);
    }
  }
});

test('the result is the same lattice - it differs from the input by whole tiles', () => {

  for (const tile of TILES) {
    for (const n of [7.25, -7.25, 1234.5, -1234.5, 1e6 + 0.5, -(1e6 + 0.5)]) {
      const steps = (wrap(n, tile) - n) / tile;
      assert.equal(steps, Math.round(steps),
        `wrap(${n}, ${tile}) moved by ${steps} tiles, which is not a whole number`);
    }
  }
});

test('far out, where the bug was, it is still exact', () => {
  // Exact: these are representable doubles and 9e9 is whole 40px tiles.
  assert.equal(wrap(-9e9, 40), 0);
  assert.equal(wrap(-9e9 + 13.5, 40), 13.5);
  assert.equal(wrap(9e9 - 13.5, 40), 26.5);
});

test('half a tile past the origin stays half a tile past it, however far out', () => {
  // between() in grid.ts places marks at +size/2.
  for (const tile of TILES) {
    const near = wrap(3 + tile / 2, tile) - wrap(3, tile);
    const far = wrap(-9e9 + 3 + tile / 2, tile) - wrap(-9e9 + 3, tile);
    assert.equal(near, tile / 2);
    assert.equal(far, tile / 2, `the offset drifted to ${far} at nine billion px`);
  }
});
