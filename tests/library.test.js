// storage/library.ts: a shelf row is a blob (web) or a path to a file (desktop).
// A path row must keep no blob, or the board is in two places.

import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

import { memoryStore } from './helpers.js';
import { setStoreBackend } from '../web/assets/js/storage/idb.ts';
import {
  libraryIndex, putLibraryBoard, getLibraryBoard, removeLibraryBoard,
  hasLibraryBoard, sweepLibrary, trimLibrary, wouldTrim, setLibraryTitle,
} from '../web/assets/js/storage/library.ts';
import { writeZip } from '../web/assets/js/storage/zip.ts';
import { whenLabel } from '../web/assets/js/util.ts';

let store;

beforeEach(() => {
  store = memoryStore();
  setStoreBackend(store);
});

// Put IndexedDB back, so a suite that runs after this one in the same process
// gets the module in the state it ships in.
after(() => setStoreBackend(null));

const blobOf = text => new Blob([text]);
const row = async id => (await libraryIndex()).find(e => e.id === id);

test('a web row keeps its packed blob and carries no path', async () => {
  await putLibraryBoard('brd-1', blobOf('packed'), { title: 'Summer', at: 5 });
  const entry = await row('brd-1');
  assert.equal(entry.title, 'Summer');
  assert.ok(!('path' in entry), 'a row filed without a path does not gain an empty one');
  assert.ok(await getLibraryBoard('brd-1'), 'the blob is the only copy and has to be there');
});

test('a board filed while the sweep looks for orphans keeps its bytes', async () => {
  // Another tab files between the sweep's two reads. The lock is what the tabs share.
  let chain = Promise.resolve();
  const was = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { locks: { request: (_name, work) => (chain = chain.then(work, work)) } },
  });
  const { keys } = store;
  let other;
  store.keys = async (...args) => {
    // What putLibraryBoard() does in another tab: the blob, then its row.
    other ??= navigator.locks.request('mbrd-library', async () => {
      await store.set('library', 'brd-new', blobOf('packed'));
      await store.set('kv', 'library-index', [{ id: 'brd-new', title: 'New', at: 1, thumb: null }]);
    });
    await new Promise(r => setTimeout(r, 5));
    return keys(...args);
  };
  try {
    await sweepLibrary();
    await other;
    assert.ok(await row('brd-new'));
    assert.ok(await getLibraryBoard('brd-new'), 'the row is there and the board is gone');
  } finally {
    Object.defineProperty(globalThis, 'navigator', was);
  }
});

test('boards whose list is missing are listed again, and no sweep deletes them', async () => {
  const packed = title => writeZip([{ name: 'board.json', data: new TextEncoder().encode(JSON.stringify({ title, items: [] })) }]);
  await store.set('library', 'brd-a', await packed('Kept'));
  await store.set('library', 'snap\nbrd-b\n7', await packed('Older'));
  await store.set('library', 'snap\nbrd-b\n9', await packed('Newest'));
  // On screen and never filed: its snapshots alone do not put it on the list.
  await store.set('kv', 'current-board', 'brd-open');
  await store.set('library', 'snap\nbrd-open\n5', await packed('On screen'));
  assert.deepEqual((await libraryIndex()).map(e => [e.id, e.title]), [['brd-a', 'Kept'], ['brd-b', 'Newest']]);
  assert.equal(await getLibraryBoard('brd-b'), await store.get('library', 'snap\nbrd-b\n9'));

  // Filing another board writes the list, with these on it.
  await putLibraryBoard('brd-new', blobOf('packed'), { title: 'New' });
  await sweepLibrary();
  assert.deepEqual((await libraryIndex()).map(e => e.id).sort(), ['brd-a', 'brd-b', 'brd-new']);
  assert.ok(await getLibraryBoard('brd-a'));
  assert.ok(await getLibraryBoard('brd-b'));
});

test('a path row stores no blob at all', async () => {
  await putLibraryBoard('brd-2', null, { title: 'On disk', at: 6, path: '/tmp/on-disk.mbrd' });
  const entry = await row('brd-2');
  assert.equal(entry.path, '/tmp/on-disk.mbrd');
  assert.equal(await getLibraryBoard('brd-2'), null,
    'the file is the board; a blob beside it would be the second copy');
  assert.equal(store.stores.get('library')?.size ?? 0, 0, 'nothing was written to the blob store');
});

test('a rename from the board list keeps a web row\'s blob, and moves a path row', async () => {
  // putLibraryBoard() with no blob would drop it: the board's only copy.
  await putLibraryBoard('brd-r', blobOf('packed'), { title: 'Old', at: 3 });
  assert.equal(await setLibraryTitle('brd-r', 'New'), true);
  assert.equal((await row('brd-r')).title, 'New');
  assert.ok(await getLibraryBoard('brd-r'), 'the blob survives a rename');
  await putLibraryBoard('brd-p', null, { title: 'Old', at: 4, path: '/b/Old.mbrd' });
  await setLibraryTitle('brd-p', 'New', '/b/New.mbrd');
  assert.equal((await row('brd-p')).path, '/b/New.mbrd');
  assert.equal(await setLibraryTitle('brd-none', 'X'), false, 'no row, nothing made');
});

test('the board list says when a board changed in calendar days', () => {
  const now = new Date(2026, 11, 2, 10, 0).getTime();
  const min = 60_000;
  assert.equal(whenLabel(0, now), '');
  assert.equal(whenLabel(now - 10_000, now), 'Just now');
  assert.equal(whenLabel(now + 5 * min, now), 'Just now', 'a clock a little ahead is not the future');
  assert.equal(whenLabel(now - 5 * min, now), '5 min ago');
  assert.match(whenLabel(now - 3 * 60 * min, now), /^Today /);
  // 23:59 the night before is yesterday, though it is under a day ago.
  assert.match(whenLabel(new Date(2026, 11, 1, 23, 59).getTime(), now), /^Yesterday /);
  assert.doesNotMatch(whenLabel(new Date(2026, 10, 20).getTime(), now), /2026/, 'this year goes unsaid');
  assert.match(whenLabel(new Date(2025, 10, 20).getTime(), now), /2025/);
});

test('the first Save turns an unsaved row into a path row and drops its blob', async () => {
  // The moment the two kinds meet: the row had a blob because it was
  // untitled, then got a file. Leaks if the delete is forgotten.
  await putLibraryBoard('brd-3', blobOf('packed'), { title: 'Untitled board', at: 1 });
  assert.ok(await getLibraryBoard('brd-3'));

  await putLibraryBoard('brd-3', null, { title: 'Named', at: 2, path: '/tmp/named.mbrd' });
  assert.equal(await getLibraryBoard('brd-3'), null, 'the blob is gone, not merely unreferenced');
  assert.equal((await libraryIndex()).length, 1, 'one row, rewritten in place');
  assert.equal((await row('brd-3')).path, '/tmp/named.mbrd');
});

test('the sweep leaves a path row alone', async () => {
  // The sweep deletes blobs no row points at. A path row points at no blob
  // by construction, which must not read as an orphan in either direction.
  await putLibraryBoard('brd-4', blobOf('packed'), { title: 'Blob row', at: 1 });
  await putLibraryBoard('brd-5', null, { title: 'File row', at: 2, path: '/tmp/f.mbrd' });
  assert.equal(await sweepLibrary(), 0);
  assert.ok(await getLibraryBoard('brd-4'), 'the blob row still has its blob');
  assert.equal((await libraryIndex()).length, 2);
});

test('a path row is on the shelf, and comes off it whole', async () => {
  await putLibraryBoard('brd-6', null, { title: 'File row', at: 1, path: '/tmp/f.mbrd' });
  assert.equal(await hasLibraryBoard('brd-6'), true);
  await removeLibraryBoard('brd-6');
  assert.equal(await hasLibraryBoard('brd-6'), false);
  assert.equal((await libraryIndex()).length, 0);
});

test('a shelf write after a failed one still writes', async () => {
  // `then(work, () => {})` would skip the next write and report success.
  const set = store.set;
  let fail = true;
  store.set = async (s, k, v) => {
    if (fail && s === 'library') { fail = false; throw new Error('QuotaExceededError'); }
    return set(s, k, v);
  };
  await assert.rejects(putLibraryBoard('brd-a', blobOf('a'), { title: 'a', at: 1 }));
  await putLibraryBoard('brd-b', blobOf('b'), { title: 'b', at: 2 });
  assert.ok(await getLibraryBoard('brd-b'), 'the second board is on the shelf');
  assert.ok(await row('brd-b'));
  await removeLibraryBoard('brd-b');
  assert.equal(await hasLibraryBoard('brd-b'), false, 'a removal after the failure also runs');
});

test('a full store that refuses the list keeps the board a row already had', async () => {
  await putLibraryBoard('brd-1', blobOf('first'), { title: 'a', at: 1 });
  const set = store.set;
  store.set = async (s, k, v) => { if (s === 'kv') throw new Error('QuotaExceededError'); return set(s, k, v); };
  await assert.rejects(putLibraryBoard('brd-1', blobOf('second'), { title: 'a', at: 2 }));
  await assert.rejects(putLibraryBoard('brd-1', null, { title: 'a', at: 2, path: '/tmp/a.mbrd' }));
  await assert.rejects(putLibraryBoard('brd-2', blobOf('new'), { title: 'b', at: 3 }));
  store.set = set;
  assert.equal(await (await getLibraryBoard('brd-1')).text(), 'second');
  assert.equal(await getLibraryBoard('brd-2'), null, 'one with no row is not left behind');
});

test('a failed trim does not stop the next write', async () => {
  const delMany = store.delMany;
  store.delMany = async () => { throw new Error('broken'); };
  await putLibraryBoard('old', blobOf('a'), { title: 'a', at: 1 });
  await putLibraryBoard('new', blobOf('b'), { title: 'b', at: 2 });
  await assert.rejects(trimLibrary(1));
  store.delMany = delMany;
  await putLibraryBoard('newer', blobOf('c'), { title: 'c', at: 3 });
  assert.ok(await row('newer'));
});

test('the trim spares the board about to be opened', async () => {
  // A switch to the oldest row shelves the current board first, and that
  // trims. Without the spare the trim deletes the only copy of the target.
  await putLibraryBoard('oldest', blobOf('a'), { title: 'a', at: 1 });
  await putLibraryBoard('middle', blobOf('b'), { title: 'b', at: 2 });
  await putLibraryBoard('newest', blobOf('c'), { title: 'c', at: 3 });
  assert.equal(await trimLibrary(1, 'oldest'), 1);
  assert.deepEqual((await libraryIndex()).map(e => e.id), ['newest', 'oldest']);
  assert.ok(await getLibraryBoard('oldest'));
});

test('the trim takes no board that was not agreed to, except one that is a file', async () => {
  await putLibraryBoard('old', blobOf('a'), { title: 'a', at: 1 });
  await putLibraryBoard('path', null, { title: 'b', at: 2, path: '/tmp/b.mbrd' });
  await putLibraryBoard('agreed', blobOf('c'), { title: 'c', at: 3 });
  await putLibraryBoard('new', blobOf('d'), { title: 'd', at: 4 });
  assert.equal(await trimLibrary(1, '', new Set(['agreed'])), 2);
  assert.deepEqual((await libraryIndex()).map(e => e.id), ['new', 'old']);
});

test('trimming the shelf drops path rows by age like any other', async () => {
  await putLibraryBoard('old-blob', blobOf('a'), { title: 'a', at: 1 });
  await putLibraryBoard('old-path', null, { title: 'b', at: 2, path: '/tmp/b.mbrd' });
  await putLibraryBoard('new-path', null, { title: 'c', at: 3, path: '/tmp/c.mbrd' });
  assert.equal(await trimLibrary(1), 2);
  const left = await libraryIndex();
  assert.deepEqual(left.map(e => e.id), ['new-path']);
  assert.equal(await getLibraryBoard('old-blob'), null, 'the evicted blob went with its row');
});

test('the trim is told in advance which boards it would take', async () => {
  // storage.ts asks before a filing evicts a board whose only copy is the
  // shelf, so the forecast has to name exactly what trimLibrary() then drops.
  await putLibraryBoard('old-blob', blobOf('a'), { title: 'a', at: 1 });
  await putLibraryBoard('old-path', null, { title: 'b', at: 2, path: '/tmp/b.mbrd' });
  await putLibraryBoard('mid-blob', blobOf('c'), { title: 'c', at: 3 });
  await putLibraryBoard('current', blobOf('d'), { title: 'd', at: 4 });
  // Filing `current` again keeps it on top; a ceiling of 2 leaves one more.
  const doomed = await wouldTrim('current', '', 2);
  assert.deepEqual(doomed.map(e => e.id), ['old-blob'], 'a path row is no loss, so it is not named');
  assert.deepEqual((await wouldTrim('current', 'old-blob', 2)).map(e => e.id), [],
    'the board about to be opened is spared here as it is in the trim');
  assert.equal((await libraryIndex()).length, 4, 'the forecast wrote nothing');
});

test('a new board arriving at a full shelf pushes the oldest off', async () => {
  await putLibraryBoard('a', blobOf('a'), { title: 'a', at: 1 });
  await putLibraryBoard('b', blobOf('b'), { title: 'b', at: 2 });
  assert.deepEqual((await wouldTrim('new', '', 2)).map(e => e.id), ['a']);
  assert.deepEqual(await wouldTrim('new', '', 3), []);
});
