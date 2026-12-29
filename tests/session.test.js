// The browser's copy of the board: writeSnapshot()'s sweep deletes every stored
// asset referencedHashes() forgets. Driven through a fake IndexedDB.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { hash, memoryStore } from './helpers.js';
import { setStoreBackend } from '../web/assets/js/storage/idb.ts';

const store = memoryStore();
setStoreBackend(store);

// Wired by hand. initSessionStorage() binds the change counter; without it
// autosave() never writes twice.
const { initSession, initSessionStorage, autosave, lastSaveFailure, resetSessionLatches } =
  await import('../web/assets/js/storage/session.ts');
const {
  loadBoard, addItems, removeItems, board, setBoardMode, renameItem, setTour, setAudioOrder, nameStep, goTo,
  deleteAhead, deleteTimeline, timelineSteps, trimTimeline,
} =
  await import('../web/assets/js/state.ts');
const { addFile, getAsset, putAsset, clearAssets } = await import('../web/assets/js/storage/assets.ts');

initSession({
  fileName: () => null,
  created: () => 1,
  setCreated() {},
  exportBoard: async () => false,
  prompt: async () => 'cancel',
});
// The 20s tick would hold the runner open.
const realSetInterval = globalThis.setInterval;
globalThis.setInterval = () => 0;
initSessionStorage();
globalThis.setInterval = realSetInterval;
// Unref requestAutosave()'s cooldown, armed later, so the runner can exit.
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (...args) => {
  const t = realSetTimeout(...args);
  t?.unref?.();
  return t;
};

const SMALL = hash('small');
const ORIGINAL = hash('original');

const blob = () => ({ size: 4, type: 'image/jpeg' });

beforeEach(() => {
  store.stores.clear();
  clearAssets();
  resetSessionLatches();
  setBoardMode('desktop');
  loadBoard({ title: 'T', items: [] });
});

test('a binned optimised item keeps its original bytes through the sweep', async () => {
  // meta.was names the file the optimiser replaced; the sweep must walk the bin
  // for it too.
  putAsset(SMALL, blob(), { ext: 'jpg', mime: 'image/jpeg', name: 's.jpg' });
  putAsset(ORIGINAL, blob(), { ext: 'jpg', mime: 'image/jpeg', name: 'o.jpg' });
  const [it] = addItems([{
    type: 'image', w: 200, h: 200, name: 's.jpg',
    asset: { hash: SMALL, ext: 'jpg', mime: 'image/jpeg', name: 's.jpg' },
    meta: { was: ORIGINAL },
  }]);

  assert.equal(await autosave(), true, 'the live board saves complete');
  assert.ok(store.stores.get('assets').has(ORIGINAL), 'and the original is on disk');

  removeItems([it.id]);
  assert.equal(board.trash.length, 1, 'the card is in the bin, not gone');

  assert.equal(await autosave(), true, 'the save after the delete still completes');
  assert.ok(store.stores.get('assets').has(ORIGINAL),
    'the bin was walked for meta.was, so the original survived the sweep');
});

test('a tour, a playlist order and a change to the history alone are saved', async () => {
  const slot = () => store.stores.get('kv').get('session').board;
  const [a, b] = addItems([
    { type: 'note', w: 100, h: 100, meta: { text: 'a' } }, { type: 'note', w: 100, h: 100, meta: { text: 'b' } },
  ]);
  renameItem(a.id, 'A');
  // On the web a board stays dirty after a save, so markDirty() alone says nothing.
  assert.equal(await autosave(), true);

  setTour([{ cards: [a.id] }]);
  await autosave();
  assert.equal(slot().tour.length, 1);
  setAudioOrder([b.id]);
  await autosave();
  assert.deepEqual(slot().audioOrder, [b.id]);
  nameStep('Keep me');
  await autosave();
  assert.equal(slot().timeline.steps[1].name, 'Keep me');
  goTo(1);
  await autosave();
  deleteAhead();
  await autosave();
  assert.equal(slot().timeline.steps.length, 1);
  timelineSteps()[0].at = 1;
  assert.equal(trimTimeline(), 1);
  await autosave();
  assert.equal('timeline' in slot(), false);
  renameItem(a.id, 'Again');
  await autosave();
  deleteTimeline();
  await autosave();
  assert.equal('timeline' in slot(), false);
});

test('what a drop holds in memory goes once the browser has the board', async () => {
  const hash = await addFile(new File(['pixels'], 'p.png', { type: 'image/png' }));
  assert.ok(getAsset(hash).disk);
  addItems([{ type: 'image', w: 200, h: 200, name: 'p.png', asset: { hash } }]);
  assert.equal(await autosave(), true);
  assert.equal(getAsset(hash).blob, store.stores.get('assets').get(hash).blob);
  assert.equal(getAsset(hash).disk, undefined);
});

test('a missing file nobody can name is still reported as a count', async () => {
  // A missing cover, original or font belongs to no item's own asset.
  putAsset(SMALL, blob(), { ext: 'jpg', mime: 'image/jpeg', name: 's.jpg' });
  addItems([{
    type: 'image', w: 200, h: 200, name: 's.jpg',
    asset: { hash: SMALL, ext: 'jpg', mime: 'image/jpeg', name: 's.jpg' },
    // Referenced, but no item's own asset.
    meta: { was: ORIGINAL },
  }]);

  assert.equal(await autosave(), false, 'a board it cannot store whole is not saved whole');
  const said = lastSaveFailure();
  assert.doesNotMatch(said, /^0 items/, 'never "0 items ()"');
  assert.match(said, /1 file this board needs is not stored/);
});
