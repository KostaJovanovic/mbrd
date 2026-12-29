// Emptying the bin, the one destructive action. Undo, bin and step ledger all
// claim a removed card's asset: the bytes must go and the ledger be rewritten
// to a tombstone (name, kind, size), or it replays a dead blob URL.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  board, addItems, removeItems, emptyTrash, setAssetPurge, undo, cutItems, pasteItems,
  setSetting, loadBoard, putInNewBoard, childOf, enterBoard, leaveBoard,
} from '../web/assets/js/state.ts';
import { serializeTimeline, timelineHashes } from '../web/assets/js/timeline.ts';
import { fresh } from './state-fixtures.js';

const HASH = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);
const SIZE = 2048;

/** A stand-in registry: it knows two files and forgets whatever it is given. */
function fakeRegistry() {
  const store = new Map([[HASH, SIZE], [OTHER, SIZE * 2]]);
  const asked = [];
  setAssetPurge(hashes => {
    asked.push([...hashes].sort());
    const freed = new Map();
    for (const hash of hashes) {
      if (!store.has(hash)) continue;
      freed.set(hash, store.get(hash));
      store.delete(hash);
    }
    return freed;
  });
  return { store, asked };
}

const pic = (hash = HASH, props = {}) => ({
  type: 'image', w: 200, h: 200, name: 'kitchen.jpg', asset: { hash }, ...props,
});

beforeEach(() => {
  fresh();
  // Unwired between cases: a test that forgets to arrange one gets the
  // no-registry behaviour, not the previous case's leftovers.
  setAssetPurge(null);
});

test('emptying the bin deletes the files it was holding', () => {
  const { store } = fakeRegistry();
  const [a] = addItems([pic()]);
  removeItems([a.id]);
  emptyTrash();

  assert.equal(board.trash.length, 0);
  assert.equal(store.has(HASH), false, 'the bytes should be gone from the registry');
});

test('a picture the board above can still undo back to is kept', () => {
  const { store } = fakeRegistry();
  const [a] = addItems([pic(), pic(OTHER)]);
  const card = putInNewBoard([a.id]);
  assert.ok(enterBoard(childOf(card)));
  removeItems(board.items.map(i => i.id));
  emptyTrash();
  assert.equal(store.has(HASH), true, 'only the history of the board above names it');
  assert.ok(leaveBoard());
  undo();
  assert.ok(board.items.some(i => i.asset?.hash === HASH));
});

test('what is left is a tombstone carrying the name, the kind and the size', () => {
  fakeRegistry();
  const [a] = addItems([pic()]);
  removeItems([a.id]);
  emptyTrash();
  // Undo shows what emptying left: a record of a file, not the file.
  undo();

  assert.equal(board.trash.length, 1, 'emptying the bin by accident is a bad afternoon');
  const stone = board.trash[0].item;
  assert.equal(stone.type, 'gone');
  assert.equal(stone.id, a.id, 'the same card, so undoing the delete under it still lands');
  assert.equal(stone.name, 'kitchen.jpg');
  assert.equal(stone.asset, null, 'a tombstone that still named an asset would name nothing');
  assert.deepEqual(stone.meta, { gone: { type: 'image', ext: 'jpg', bytes: SIZE } });
  assert.deepEqual(
    { w: stone.w, h: stone.h }, { w: a.w, h: a.h },
    'drawn where and as large as the thing it replaces');
});

test('the step ledger stops naming the bytes, on both sides of every step', () => {
  fakeRegistry();
  const [a] = addItems([pic()]);
  removeItems([a.id]);
  // The delete step's before side keeps the asset alive.
  assert.ok(timelineHashes(serializeTimeline()).has(HASH),
    'the ledger should be holding the picture until the bin is emptied');

  emptyTrash();

  assert.deepEqual([...timelineHashes(serializeTimeline())], [],
    'a step naming bytes that were destroyed is a step that replays a dead card');
});

test('a file a live card is also standing on is not touched', () => {
  // Two cards, one asset: the same photograph dropped twice.
  const { store } = fakeRegistry();
  const [a, b] = addItems([pic(), pic()]);
  removeItems([a.id]);
  emptyTrash();

  assert.equal(store.has(HASH), true, 'the live card is still standing on those bytes');
  assert.equal(board.items.length, 1);
  assert.equal(board.items[0].id, b.id);
  assert.equal(board.items[0].type, 'image', 'the live card must not be tombstoned');
});

test('what was never a file comes back whole', () => {
  // A note is not a file; marking it deleted would lose its words.
  fakeRegistry();
  const [n] = addItems([{ type: 'note', w: 100, h: 100, meta: { text: 'keep me' } }]);
  removeItems([n.id]);
  emptyTrash();
  undo();

  assert.equal(board.trash[0].item.type, 'note');
  assert.equal(board.trash[0].item.meta.text, 'keep me');
});

test('the optimiser memo goes too, since nothing can revert to it', () => {
  // meta.was is the pre-optimise original, kept only so the change can be undone.
  const { store, asked } = fakeRegistry();
  const [a] = addItems([pic(HASH, { meta: { was: OTHER } })]);
  removeItems([a.id]);
  emptyTrash();

  assert.deepEqual(asked, [[HASH, OTHER].sort()]);
  assert.equal(store.size, 0);
});

test('undo past the emptying brings back the tombstone, never the purged card', () => {
  // The delete's undo closure holds the old hash, which must not come back.
  fakeRegistry();
  const [a] = addItems([pic()]);
  removeItems([a.id]);
  emptyTrash();
  undo();
  undo();

  const back = board.items.find(i => i.id === a.id);
  assert.ok(back, 'the delete is undone');
  assert.equal(back.type, 'gone');
  assert.equal(back.asset, null, 'the card came back naming the purged file');
});

test('a cut card waiting in the clipboard keeps its file', () => {
  const { store } = fakeRegistry();
  const [a] = addItems([pic()]);
  // A cut sends the card to the bin, which is what the emptying sees.
  cutItems([a.id]);
  emptyTrash();

  assert.equal(store.has(HASH), true, 'the paste would name bytes that are gone');
  const [pasted] = pasteItems();
  assert.equal(pasted.asset.hash, HASH);
});

test('the font and the wallpaper of a board keep their files when their cards are emptied', () => {
  const { store } = fakeRegistry();
  setSetting('fonts', [{ hash: HASH, family: 'Kitchen Sans' }]);
  setSetting('wallpaper', { customs: [{ n: 1, parts: [{ asset: OTHER }] }] });
  const cards = addItems([pic(HASH), pic(OTHER)]);
  removeItems(cards.map(c => c.id));
  emptyTrash();

  assert.deepEqual([...store.keys()], [HASH, OTHER], 'the board still draws with both files');
  assert.equal(board.trash.length, 0);
});

test('and so do those of a board inside this one', () => {
  const { store } = fakeRegistry();
  loadBoard({
    title: 'T', items: [{ id: 'k', type: 'board', w: 100, h: 100, meta: { board: 'inner' } }],
    boards: { inner: {
      title: 'Inner', items: [], settings: { fonts: [{ hash: HASH, family: 'Kitchen Sans' }] },
      wallpaper: { customs: [{ n: 1, parts: [{ asset: OTHER }] }] },
    } },
  });
  const cards = addItems([pic(HASH), pic(OTHER)]);
  removeItems(cards.map(c => c.id));
  emptyTrash();

  assert.deepEqual([...store.keys()], [HASH, OTHER]);
});

test('with no registry wired, the bin empties the way it always did', () => {
  // Unwired, nothing is freed, so no card may claim it was.
  const [a] = addItems([pic()]);
  removeItems([a.id]);
  emptyTrash();
  undo();

  assert.equal(board.trash[0].item.type, 'image');
  assert.equal(board.trash[0].item.asset.hash, HASH);
});
