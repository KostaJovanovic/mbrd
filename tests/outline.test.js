// The sums of the object brush and of a cut-out's edge (canvas/outline.ts): the
// outline meant, only the parts touched, an edge that keeps to the photo's, and
// which things in a picture are apart.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CELLS, letOut, pickOutline, snapTo, things, touched, withRim } from '../web/assets/js/canvas/outline.ts';
import { spread } from '../web/assets/js/canvas/objects.ts';

const grid = (w, h, at) => Float32Array.from({ length: w * h }, (_, i) => Number(at(i % w, Math.floor(i / w))));
const cell = (x, y) => y * CELLS + x;
const area = a => a.reduce((sum, v) => sum + v, 0);

test('a scribble means the sure outline that it stays in', () => {
  const small = grid(CELLS, CELLS, (x, y) => (x < 20 && y < 20 ? 1 : -1)), big = grid(CELLS, CELLS, (x, y) => (x < 90 && y < 90 ? 1 : -1));
  const maps = new Float32Array(2 * CELLS * CELLS);
  maps.set(small);
  maps.set(big, CELLS * CELLS);
  assert.deepEqual(pickOutline(maps, Float32Array.of(.95, .85), [cell(5, 5)]), small);
  assert.deepEqual(pickOutline(maps, Float32Array.of(.95, .85), [cell(5, 5), cell(50, 50), cell(80, 80)]), big);
});

test('only the part touched is kept, with its small gaps closed and its real holes open', () => {
  const map = grid(CELLS, CELLS, (x, y) => (x > 10 && x < 60 && y > 10 && y < 60) && !(x > 20 && x < 24 && y > 20 && y < 24) && !(x > 30 && x < 45 && y > 30 && y < 45) || x > 100 ? 1 : -1);
  const keep = touched(map, [cell(15, 15), cell(80, 80)]);
  assert.equal(keep[cell(22, 22)], 1, 'a gap');
  assert.equal(keep[cell(35, 35)], 0, 'a hole');
  assert.equal(keep[cell(150, 50)], 0, 'another thing');
  assert.equal(touched(map, [cell(80, 80)]), null);
});

test('a rough outline is moved to where the colour changes', () => {
  const w = 60, h = 40, edge = 30, rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) rgba.set(i % w < edge ? [200, 40, 40, 255] : [40, 90, 60, 255], i * 4);
  // Too far, and soft.
  const rough = Float32Array.from({ length: w * h }, (_, i) => Math.min(1, Math.max(0, (edge + 6 - i % w) / 6)));
  const row = [...snapTo(rgba, rough, w, h).slice(20 * w, 21 * w)], past = a => area(a.slice(edge, w - 4));
  assert.ok(row.slice(4, edge).every(v => v > .9), 'whole up to the edge');
  assert.ok(past(row) < past([...rough.slice(20 * w, 21 * w)]) * .4, `and little past it: ${row.slice(edge, edge + 8).map(v => v.toFixed(2))}`);
});

test('an edge is let out and taken in by about as much as is asked', () => {
  const w = 100, h = 60, box = grid(w, h, (x, y) => x >= 20 && x < 80 && y >= 15 && y < 45);
  const wide = a => area(a.slice(30 * w, 31 * w));
  for (const by of [-5, -2.5, -1, 1, 3, 5]) assert.ok(Math.abs(wide(letOut(box, w, h, by)) - 60 - 2 * by) < 1, `${by}: ${wide(letOut(box, w, h, by))}`);
});

test('a thing taken away takes its rim, and leaves its neighbour', () => {
  const w = 80, h = 40, mask = grid(w, h, (x, y) => x >= 10 && x < 30 && y >= 10 && y < 30);
  // A haze two wide all round it, and another thing it does not touch.
  const alpha = grid(w, h, (x, y) => (x >= 8 && x < 32 && y >= 8 && y < 32) || (x >= 34 && x < 70 && y >= 5 && y < 35));
  const all = withRim(mask, alpha, w, h, 4);
  assert.equal(area(all), 24 * 24);
  assert.equal(all[20 * w + 40], 0);
  // Where both are soft, half of a half is still a line all round.
  const soft = grid(w, h, (x, y) => x > 10 && x < 20 && y > 10 && y < 20).map((v, i) => (i % w === 20 && i > 11 * w && i < 20 * w ? 0.6 : v));
  assert.ok(area(withRim(soft, soft, w, h, 4)) > area(soft) + 3);
});

test('separate things are told apart, crumbs go with the nearest, and a text stays whole', () => {
  const w = 120, h = 60, two = (x, y) => (Math.hypot(x - 25, y - 30) < 15) || (Math.hypot(x - 90, y - 30) < 12), crumb = (x, y) => x > 105 && x < 108 && y > 28 && y < 31;
  const found = things(grid(w, h, (x, y) => two(x, y) || crumb(x, y)), w, h);
  assert.equal(found.n, 2);
  const at = (x, y) => found.of[y * w + x];
  assert.notEqual(at(25, 30), at(90, 30));
  assert.equal(at(106, 29), at(90, 30));
  assert.equal(at(1, 1), at(25, 30), 'every cell goes with one');
  assert.equal(things(grid(w, h, (x, y) => Math.hypot(x - 25, y - 30) < 15 || crumb(x, y)), w, h), null, 'one thing and a crumb');
  assert.equal(things(grid(w, h, (x, y) => x % 8 < 4 && y > 20 && y < 40), w, h), null, 'a row of strokes');
  assert.equal(things(grid(w, h, (x, y) => Math.hypot(x - 25, y - 30) < 15 || Math.hypot(x - 56, y - 30) < 15), w, h), null, 'two that all but touch');
});

test('a scribble is asked about at even steps, both ends among them', () => {
  const line = Array.from({ length: 101 }, (_, i) => ({ x: i, y: 0 }));
  assert.deepEqual(spread(line, 5).map(p => p.x), [0, 25, 50, 75, 100]);
  assert.deepEqual(spread([{ x: 3, y: 4 }, { x: 3, y: 4 }]), [{ x: 3, y: 4 }]);
});
