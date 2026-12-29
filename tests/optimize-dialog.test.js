// What the Optimize dialog counts as work. It must count every bucket that
// runOptimize() encodes, or a board whose only work is in an uncounted bucket
// is told there is nothing to optimize and the run never starts.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { freeOriginals, workCounts } from '../web/assets/js/optimize/ui.ts';
import { addItems, swapAssets, timelineHashes } from '../web/assets/js/state.ts';
import { getAsset, putAsset } from '../web/assets/js/storage/assets.ts';
import { hash } from './helpers.js';

test('discarding the originals frees them, though the history named them', () => {
  const [old, small] = [hash('old'), hash('small')];
  for (const h of [old, small]) putAsset(h, new Blob([h]));
  const [card] = addItems([{ type: 'image', w: 200, h: 200, name: 'x.png', asset: { hash: old } }]);
  swapAssets([{ id: card.id, asset: small }]);
  assert.equal(freeOriginals(), 1);
  assert.equal(getAsset(old), undefined);
  assert.ok(getAsset(small));
  assert.equal(timelineHashes().has(old), false);
});

const plan = (over = {}) => ({
  pictures: [], sounds: [], clips: [], skipped: [], empty: [],
  done: 0, total: 0, posters: 0, ...over,
});
const job = { hash: 'h', size: 1, name: 'x', isCover: false, kind: 'video' };

test('clips the desktop can transcode count as work', () => {
  assert.deepEqual(workCounts(plan({ clips: [job, job] })), [[2, 'video']]);
});

test('an empty bucket is not listed', () => {
  assert.deepEqual(workCounts(plan()), []);
  assert.deepEqual(workCounts(plan({ pictures: [job] })), [[1, 'picture']]);
});
