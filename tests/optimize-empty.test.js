// What the optimiser does with zero-byte files: a card whose own file is empty
// goes to the bin, one with an empty cover loses only the cover. Both undo in
// one step.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  board, byId, loadBoard, undo, setBoardMode, swapAssets, removeItems,
} from '../web/assets/js/state.ts';
import { putAsset, clearAssets } from '../web/assets/js/storage/assets.ts';
import { planOptimize } from '../web/assets/js/optimize/optimize.ts';
import { hash } from './helpers.js';
import { photo } from './state-fixtures.js';

const EMPTY = hash('empty');
const REAL = hash('real');
const COVER = hash('cover');

beforeEach(() => {
  setBoardMode('desktop');
  clearAssets();

  putAsset(EMPTY, new Blob([], { type: 'image/png' }), { name: 'broken.png', ext: 'png', mime: 'image/png' });
  putAsset(REAL, new Blob([new Uint8Array(4096)], { type: 'image/png' }), { name: 'real.png', ext: 'png', mime: 'image/png' });
  putAsset(COVER, new Blob([], { type: 'image/jpeg' }), { name: 'art.jpg', ext: 'jpg', mime: 'image/jpeg' });
  loadBoard({ title: 'T', items: [] });
});

// --- Seeing them ---

test('an empty file is planned as a removal, not as something to shrink', () => {
  loadBoard({
    title: 'T',
    items: [photo({ id: 'a', name: 'broken', asset: { hash: EMPTY, embedded: true } })],
  });
  const plan = planOptimize();
  assert.equal(plan.empty.length, 1);
  assert.equal(plan.empty[0].id, 'a');
  assert.equal(plan.empty[0].asset, true);
  // Never to the encoders.
  assert.equal(plan.pictures.length, 0);
  assert.equal(plan.sounds.length, 0);
  assert.equal(plan.total, 0, 'it contributes no weight to shrink');
});

test('every empty file is found, not just the first', () => {
  // All empty files share one hash, so this is bucketed per item.
  loadBoard({
    title: 'T',
    items: ['a', 'b', 'c', 'd'].map(id =>
      photo({ id, asset: { hash: EMPTY, embedded: true } })),
  });
  assert.equal(planOptimize().empty.length, 4);
});

test('an empty cover is found on a card whose own file is fine', () => {
  loadBoard({
    title: 'T',
    items: [photo({ id: 'a', asset: { hash: REAL, embedded: true }, meta: { cover: COVER } })],
  });
  const plan = planOptimize();
  assert.equal(plan.empty.length, 1);
  assert.equal(plan.empty[0].cover, true);
  assert.equal(plan.empty[0].asset, false, 'its own file has bytes and is left to the encoders');
});

test('a board of real files plans no removals', () => {
  loadBoard({
    title: 'T',
    items: [photo({ id: 'a', asset: { hash: REAL, embedded: true } })],
  });
  assert.deepEqual(planOptimize().empty, []);
});

// --- Taking them away ---

test('a card whose own file is empty is thrown away, not left standing', () => {

  loadBoard({
    title: 'T',
    items: [
      photo({ id: 'a', name: 'broken', asset: { hash: EMPTY, embedded: true } }),
      photo({ id: 'b', asset: { hash: REAL, embedded: true } }),
    ],
  });
  const doomed = planOptimize().empty.filter(e => e.asset).map(e => e.id);
  removeItems(doomed, 'Remove empty file');

  assert.equal(byId('a'), undefined, 'the card is gone, not merely emptied');
  assert.ok(byId('b'), 'and the card with a real file is untouched');
});

test('a thrown-away empty card goes to the bin and comes back on one undo', () => {
  // A delete is allowed because it is recoverable.
  loadBoard({
    title: 'T',
    items: [photo({ id: 'a', name: 'broken', asset: { hash: EMPTY, embedded: true } })],
  });
  removeItems(['a'], 'Remove empty file');
  assert.equal(board.trash.length, 1, 'it is in the bin');
  assert.equal(board.trash[0].item.id, 'a');

  undo();
  assert.ok(byId('a'), 'and one Ctrl+Z puts it back on the board');
  assert.equal(byId('a').name, 'broken');
  assert.equal(board.trash.length, 0);
});

test('an empty cover is dropped, and the card keeps everything else', () => {
  // Not a delete: the card's own file is real.
  loadBoard({
    title: 'T',
    items: [photo({
      id: 'a', name: 'A good name', x: 40, y: -60, w: 300, h: 200,
      asset: { hash: REAL, embedded: true }, meta: { cover: COVER },
    })],
  });
  assert.equal(swapAssets([{ id: 'a', cover: null }]), 1, 'clearing a cover alone is still a run');

  const it = byId('a');
  assert.equal('cover' in it.meta, false, 'the key is gone, not left as undefined');
  assert.equal(it.asset.hash, REAL, 'the file it actually holds is untouched');
  assert.equal(it.name, 'A good name', 'the name is not the picture');
  assert.equal(it.x, 40);
  assert.equal(it.w, 300, 'nor is the size somebody dragged it to');
  assert.equal(it.meta.wasCover, COVER,
    'and the bytes stay pinned for as long as undo can reach them');
});

test('dropping empty covers is one undo across the whole board', () => {
  loadBoard({
    title: 'T',
    items: [
      photo({ id: 'a', asset: { hash: REAL, embedded: true }, meta: { cover: COVER } }),
      photo({ id: 'b', asset: { hash: REAL, embedded: true }, meta: { cover: COVER } }),
    ],
  });
  swapAssets([{ id: 'a', cover: null }, { id: 'b', cover: null }]);
  assert.equal('cover' in byId('a').meta, false);
  assert.equal('cover' in byId('b').meta, false);

  undo();
  assert.equal(byId('a').meta.cover, COVER, 'one Ctrl+Z gives the whole run back');
  assert.equal(byId('b').meta.cover, COVER);
});
