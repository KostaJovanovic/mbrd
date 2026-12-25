// What goes on the style tile (style-tile.ts): the selection's pictures, else
// the largest by area. The drawing (canvas/renderers.ts) needs a document.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { addItems, setBoardMode } from '../web/assets/js/state.ts';
import { tilePictures, TILE_IMAGES } from '../web/assets/js/style-tile.ts';
import { fresh, note, photo } from './state-fixtures.js';

const HASH = c => c.repeat(64);
/** A picture of a given size. Sizes stay above MIN_SIZE (48), below which the
 *  board clamps them all alike. */
const pic = (id, w, h) => photo({ id, w, h, asset: { hash: HASH(id[0]) } });

beforeEach(() => {
  setBoardMode('desktop');
  fresh();
});

test('with nothing selected it takes the largest pictures', () => {
  addItems([pic('a', 100, 100), pic('b', 400, 400), pic('c', 200, 200)]);
  assert.deepEqual(tilePictures(null).map(p => p.id), ['b', 'c', 'a']);
});

test('it takes at most TILE_IMAGES, largest first', () => {

  addItems([pic('a', 60, 60), pic('b', 80, 80), pic('c', 100, 100),
    pic('d', 120, 120), pic('e', 140, 140), pic('f', 160, 160)]);
  assert.equal(tilePictures(null).length, TILE_IMAGES);
  assert.deepEqual(tilePictures(null).map(p => p.id),
    ['f', 'e', 'd', 'c'].slice(0, TILE_IMAGES));
});

test('a selection is the curation, and beats size', () => {
  addItems([pic('a', 60, 60), pic('b', 900, 900), pic('c', 90, 90)]);
  const picked = tilePictures(new Set(['a', 'c'])).map(p => p.id);
  assert.deepEqual(picked, ['c', 'a'], 'only the selected two, largest first');
});

test('a selection with no pictures in it falls through to the board', () => {
  // Honouring it would export a tile with no images.
  const [n] = addItems([note({ id: 'n1' })]);
  addItems([pic('a', 100, 100)]);
  const picked = tilePictures(new Set([n.id])).map(p => p.id);
  assert.deepEqual(picked, ['a']);
});

test('cards with no bytes are not offered as pictures', () => {
  // It would be an empty box on the tile.
  addItems([photo({ id: 'empty', w: 900, h: 900 }), pic('a', 10, 10)]);
  assert.deepEqual(tilePictures(null).map(p => p.id), ['a']);
});

test('the tile is the same twice for an unchanged board', () => {
  // Equal sizes must not shuffle between two exports.
  addItems([pic('a', 100, 100), pic('b', 100, 100), pic('c', 100, 100)]);
  const first = tilePictures(null).map(p => p.id);
  assert.deepEqual(tilePictures(null).map(p => p.id), first);
  assert.deepEqual(first, ['a', 'b', 'c'], 'ties break by id, which is stable');
});

test('an empty board offers nothing rather than throwing', () => {
  assert.deepEqual(tilePictures(null), []);
});
