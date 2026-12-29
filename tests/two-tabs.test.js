// Two tabs, one slot (storage/session.ts): the tab without it goes stale and
// must not save over the newer board. And a store that cannot be read is not an
// empty one. The other tab here is a fake lock and a slot written by hand.

import { test, before } from 'node:test';
import assert from 'node:assert/strict';

import { memoryStore, item } from './helpers.js';
import { setStoreBackend, idbGet, idbSet } from '../web/assets/js/storage/idb.ts';
import { getLibraryBoard, libraryIndex, putLibraryBoard, removeLibraryBoard } from '../web/assets/js/storage/library.ts';
import { packBoard, unpackBoard } from '../web/assets/js/storage/mbrd.ts';
import { board, loadBoard, addItems, leaveNotFoundBoard, setTitle } from '../web/assets/js/state.ts';
import {
  initStorage, autosave, restoreSession, restoreFailed, newBoard, currentBoardId, lastSaveFailure,
} from '../web/assets/js/storage/storage.ts';

let store;
/** Runs the waiting tab's callback: the other tab has closed. */
let release = null;
Object.defineProperty(globalThis.navigator, 'locks', {
  configurable: true,
  value: {
    request: async (name, a, b) => {
      // Only the slot is the other tab's; a change to the shelf takes its turn at once.
      if (name !== 'mbrd-session') return a();
      if (typeof a === 'function') { release = a; return undefined; }
      return b(null);   // ifAvailable, and the other tab has it
    },
  },
});

const slotOf = (title, texts, boardId) => ({
  board: { title, items: texts.map((text, i) => item({ id: `n${i}`, type: 'note', meta: { text } })) },
  boardId, dirty: true, at: 1,
});
/** The notes' words; a load gives a first line its heading mark. */
const notes = b => b.items.filter(i => i.type === 'note').map(i => i.meta.text.replace(/^# /, ''));
/** Until `done()` holds. A fixed wait was too short on a busy PC; giving up is
 *  left to the asserts after it. */
async function until(done) {
  for (let i = 0; i < 250 && !await done(); i++) await new Promise(r => setTimeout(r, 20));
}

before(() => {
  store = memoryStore();
  setStoreBackend(store);
  const real = globalThis.setInterval;
  globalThis.setInterval = () => 0;
  initStorage();
  globalThis.setInterval = real;
  // The autosave cooldown, five seconds the runner need not wait out.
  const realTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...rest) => {
    const t = realTimeout(fn, ms, ...rest);
    if (ms > 1000) t?.unref?.();
    return t;
  };
  leaveNotFoundBoard();
});

test('New in a tab that does not have the slot leaves the other tab\'s board in it', async () => {
  const slot = slotOf('Theirs', ['one'], 'brd-t');
  await idbSet('kv', 'session', slot);
  assert.equal(await newBoard(), true);
  assert.equal(await idbGet('kv', 'session'), slot);
});

/** This tab opens board `id` from the store; the other one works on it and leaves
 *  it, which files it. The slot is then the other tab's next board. */
async function leftByTheOther(id) {
  await idbSet('kv', 'session', slotOf('Both', ['old'], id));
  assert.equal(await restoreSession(), true);
  await new Promise(r => setTimeout(r, 5));
  const { blob } = await packBoard({ ...slotOf('Both', ['old', 'an hour of work'], id).board, trash: [], settings: {} });
  await putLibraryBoard(id, blob, { title: 'Both', at: Date.now() });
  await idbSet('kv', 'session', slotOf('Next', ['b'], 'brd-next'));
}
const shelved = async id => notes((await unpackBoard(await getLibraryBoard(id))).board);

test('leaving an old copy of a board does not file it over what the other tab filed', async () => {
  await leftByTheOther('brd-old');
  assert.equal(await newBoard(), true);
  assert.deepEqual(await shelved('brd-old'), ['old', 'an hour of work']);
  assert.equal((await libraryIndex()).length, 1, 'and it is not filed beside it either');

  // With work done here as well, both are kept.
  await leftByTheOther('brd-old2');
  addItems([{ type: 'note', meta: { text: 'here' } }]);
  assert.equal(await newBoard(), true);
  assert.deepEqual(await shelved('brd-old2'), ['old', 'an hour of work']);
  const beside = (await libraryIndex()).find(e => !e.id.startsWith('brd-old'));
  assert.deepEqual(await shelved(beside.id), ['old', 'here']);
  for (const row of await libraryIndex()) await removeLibraryBoard(row.id);
});

test('nor over the board the other tab still has open', async () => {
  await idbSet('kv', 'session', slotOf('Open', ['old'], 'brd-open'));
  assert.equal(await restoreSession(), true);
  addItems([{ type: 'note', meta: { text: 'here' } }]);
  assert.equal(await newBoard(), true);
  const rows = await libraryIndex();
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].id, 'brd-open', 'filed under it, the other tab would write over it');
  await removeLibraryBoard(rows[0].id);
});

test('the slot freed with work done here: the other tab\'s board goes on the shelf, and this one is saved', async () => {
  // Both tabs opened the same board; each has work the other has not.
  await idbSet('kv', 'session', slotOf('Shared', ['one'], 'brd-s'));
  assert.equal(await restoreSession(), true);
  addItems([{ type: 'note', meta: { text: 'mine' } }]);
  assert.equal(await autosave(), false);
  await idbSet('kv', 'session', slotOf('Shared', ['one', 'theirs'], 'brd-s'));

  void release();
  // The save of this board is the last thing to happen.
  await until(async () => notes((await idbGet('kv', 'session')).board).includes('mine'));
  assert.deepEqual(notes(board), ['one', 'mine'],'the board here stays on screen');
  const row = (await libraryIndex()).find(e => e.id === 'brd-s');
  assert.ok(row, 'the other one is on the shelf, under its own id');
  const kept = await unpackBoard(new File([await getLibraryBoard('brd-s')], 'x.mbrd'));
  assert.deepEqual(notes(kept.board), ['one', 'theirs']);
  assert.notEqual(await currentBoardId(), 'brd-s');
  assert.deepEqual(notes((await idbGet('kv', 'session')).board), ['one', 'mine']);
});

test('the slot freed with nothing done here: the newer board comes on screen', async () => {
  assert.equal(await restoreSession(), true);
  await idbSet('kv', 'session', slotOf('Newer', ['one', 'mine', 'and later'], 'brd-l'));
  void release();
  await until(() => board.title === 'Newer');
  assert.equal(board.title, 'Newer');
  assert.deepEqual(notes(board), ['one', 'mine', 'and later']);
});

test('an emptied board leaves the store, and a new one is stored with the first thing on it', async () => {
  assert.equal(await newBoard(), true);
  addItems([{ type: 'note', meta: { text: 'gone soon' } }]);
  assert.equal(await autosave(), true);
  assert.ok(await idbGet('kv', 'session'));
  board.items = [];
  setTitle('Emptied');
  assert.equal(await autosave(), true);
  assert.equal(await idbGet('kv', 'session') ?? null, null, 'or the note would be back at the next start');
  addItems([{ type: 'note', meta: { text: 'kept' } }]);
  assert.equal(await autosave(), true);
  assert.deepEqual(notes((await idbGet('kv', 'session')).board), ['kept']);
});

test('a store that cannot be read is not written over', async () => {
  const slot = await idbGet('kv', 'session');
  const was = await currentBoardId();
  const real = store.get;
  store.get = async (s, k) => { if (k === 'session') throw new Error('a bad read'); return real(s, k); };
  loadBoard({ title: 'Blank', items: [] });
  assert.equal(await restoreSession(), false);
  store.get = real;
  assert.equal(restoreFailed(), true);
  addItems([{ type: 'note', name: 'x', meta: { text: 'x' } }]);
  assert.equal(await autosave(), false);
  assert.match(lastSaveFailure(), /could not be read|will not store/);
  assert.equal(await idbGet('kv', 'session'), slot);
  assert.notEqual(await currentBoardId(), was);
});
