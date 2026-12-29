// The cloud doors in storage.ts, against Google Drive's provider object with a
// store made of Maps put in place of the network. sync.test.js holds the
// algorithm; this holds what storage.ts does around it: that a pulled board
// opens whole, and that two pushes from one tab never overlap.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { memoryStore, realHash } from './helpers.js';
import { fakeDesktop } from './fake-desktop.js';
import { setPlatform } from '../web/assets/js/platform/platform.ts';
import { unpackBoard } from '../web/assets/js/storage/mbrd.ts';
import { idbSet, setStoreBackend } from '../web/assets/js/storage/idb.ts';
import { putLibraryBoard, removeLibraryBoard } from '../web/assets/js/storage/library.ts';
import { googleDrive } from '../web/assets/js/storage/cloud/google.ts';
import {
  addItems, board, bus, byId, loadBoard, serializeBoard, setNoteContent, setTitle, leaveNotFoundBoard,
} from '../web/assets/js/state.ts';
import { getAsset, putAsset } from '../web/assets/js/storage/assets.ts';
import {
  boardSyncState, boardVersions, combineCloudCopy, listBoards, openBoardVersion, pushShelf,
  openCloudBoard, pushBoardToCloud, stopSyncingBoard, currentBoardId, initStorage, startSyncingBoard, takeCloudCopy,
  deleteCloudBoard, duplicateLibraryBoard, listLibrary, switchBoard, newBoard, leaveOutOfCloud,
  adoptFolder,
} from '../web/assets/js/storage/storage.ts';
import { isLeftOut, noteAccount, readCard, remoteBoards, setKeepAll, shelfProgress, syncFor } from '../web/assets/js/storage/cloud/sync.ts';

/** A folder tree in a Map. `gate`, when set, holds every list() until opened. */
function fakeStore() {
  const files = new Map();
  let next = 1;
  let clock = 0;
  const stamp = () => new Date(1700000000000 + (++clock) * 1000).toISOString();
  const fake = {
    files,
    lists: 0,
    gate: null,
    async folder(name, parent) {
      for (const f of files.values()) if (f.folder && f.name === name && f.parent === parent) return f.id;
      const id = `d${next++}`;
      files.set(id, { id, name, parent, folder: true, modifiedTime: stamp() });
      return id;
    },
    async list(folder) {
      fake.lists++;
      if (fake.gate) await fake.gate;
      return [...files.values()].filter(f => f.parent === folder)
        .map(({ id, name, modifiedTime }) => ({ id, name, modifiedTime }));
    },
    async find(names) {
      return [...files.values()].filter(f => names.includes(f.name))
        .map(({ id, name, modifiedTime, parent }) => ({ id, name, modifiedTime, folder: parent }));
    },
    async put(folder, name, blob, replacing) {
      const id = replacing && files.has(replacing) ? replacing : `f${next++}`;
      files.set(id, { id, name, parent: folder, blob, modifiedTime: stamp() });
      return id;
    },
    async copy(id, folder, name) {
      const to = await fake.put(folder, name, files.get(id).blob, null);
      files.get(to).modifiedTime = new Date().toISOString();
    },
    async fetch(id) { return files.get(id).blob; },
    async trash(id) { files.delete(id); },
  };
  return fake;
}

const saved = { store: googleDrive.store, signedIn: googleDrive.signedIn };
let drive;

/** This device's preferences, for the switch and the boards left out. */
const prefs = new Map();

before(() => {
  setStoreBackend(memoryStore());
  globalThis.localStorage = {
    getItem: key => prefs.get(key) ?? null,
    setItem: (key, value) => { prefs.set(key, value); },
    removeItem: key => { prefs.delete(key); },
  };
  // Without its intervals and timers, which would hold the runner open.
  const { setInterval, setTimeout } = globalThis;
  globalThis.setInterval = () => 0;
  initStorage();
  globalThis.setInterval = setInterval;
  globalThis.setTimeout = (...args) => { const t = setTimeout(...args); if (args[1] > 100) t.unref(); return t; };
  drive = fakeStore();
  googleDrive.store = drive;
  googleDrive.signedIn = () => true;
});

after(() => {
  Object.assign(googleDrive, saved);
  setStoreBackend(null);
});

test('a board opened from the cloud keeps its settings and arrangement', async () => {
  assert.ok(googleDrive.configured(), 'the checkout ships the web identifiers');
  loadBoard({
    title: 'Remote',
    settings: { gridStep: 77, palette: 'forest' },
    arrangement: 'grid',
    items: [{ id: 'n1', type: 'note', name: 'n', meta: { text: 'n' } }],
  });
  leaveNotFoundBoard();
  const sent = serializeBoard();
  assert.equal(sent.settings.gridStep, 77, 'the fixture sets what it means to');

  const folder = await drive.folder('brd-remote', await drive.folder('mbrd', null));
  await drive.put(folder, 'board.json', new Blob([JSON.stringify(sent)]), null);
  const modifiedTime = [...drive.files.values()].find(f => f.name === 'board.json').modifiedTime;

  loadBoard({ title: 'Something else' });
  assert.equal(await openCloudBoard({ boardId: 'brd-remote', folder, modifiedTime }), true);
  assert.equal(board.title, 'Remote');
  const got = serializeBoard();
  assert.deepEqual(got.settings, sent.settings);
  assert.equal(got.arrangement, sent.arrangement);
  assert.deepEqual(got.layouts, sent.layouts);
});

/** For the tests that wait on the gate. One that never gets there fails, and lets go of it for the rest. */
const GATED = { timeout: 10_000 };
const ungate = t => t.after(() => { drive.gate = null; });

test('a push waits for the push before it, and a waiting push is shared', GATED, async t => {
  ungate(t);
  // The board the test above opened, which it filed as synced.
  assert.equal(board.title, 'Remote');
  let open;
  drive.gate = new Promise(resolve => { open = resolve; });
  const before = drive.lists;
  const first = pushBoardToCloud();
  // Until the first push is inside the store.
  while (drive.lists === before) await new Promise(r => setTimeout(r, 1));
  const second = pushBoardToCloud();
  const third = pushBoardToCloud();
  await new Promise(r => setTimeout(r, 10));
  assert.equal(drive.lists, before + 1, 'the second push reached the store while the first was in it');
  assert.equal(second, third, 'a push behind one that has not started yet adds nothing');

  drive.gate = null;
  open();
  const [a, b] = await Promise.all([first, second]);
  // Overlapping, the second push reads the first's write as somebody else's.
  assert.equal(a.ok, true);
  assert.equal(b.ok, true, 'the second push saw the first as a conflict');
});

test('Stop pressed during a push is not undone by the push landing', GATED, async t => {
  ungate(t);
  // Neither the push in flight nor one queued may write the row back.
  assert.ok(await syncFor(await currentBoardId()), 'the board above is synced');
  let open;
  drive.gate = new Promise(resolve => { open = resolve; });
  const before = drive.lists;
  const inFlight = pushBoardToCloud();
  while (drive.lists === before) await new Promise(r => setTimeout(r, 1));
  const stopped = stopSyncingBoard();
  const queued = pushBoardToCloud();
  drive.gate = null;
  open();
  assert.equal((await inFlight).ok, true);
  await stopped;
  assert.equal(await queued, null, 'a push behind the Stop sends nothing');
  assert.equal(await syncFor(await currentBoardId()), null, 'the row came back');
});

// ---------------------------------------------------------------------------
// Another device. Its edit is a board.json written over ours, with one more note.
// ---------------------------------------------------------------------------

const note = text => addItems([{ type: 'note', name: text, meta: { text } }]);
const names = () => board.items.filter(i => i.type === 'note').map(i => i.name).sort();
const boardFile = folder => [...drive.files.values()].find(f => f.parent === folder && f.name === 'board.json');

async function editedElsewhere(text) {
  const { folder } = await syncFor(await currentBoardId());
  const file = boardFile(folder);
  const data = JSON.parse(await file.blob.text());
  data.items.push({ id: `their-${text}`, type: 'note', name: text, x: 900, y: 900, w: 200, h: 100, meta: { text } });
  await drive.put(folder, 'board.json', new Blob([JSON.stringify(data)]), file.id);
}

test('a newer copy is taken while nothing here is unsent, and stays the same board', async () => {
  // The copy the Stop above left could be anybody's, so it is a question first.
  assert.equal((await startSyncingBoard()).conflict, true);
  assert.equal((await startSyncingBoard({ force: true })).ok, true);
  const id = await currentBoardId();
  const shelf = (await listLibrary()).length;
  await editedElsewhere('from the phone');

  const out = await pushBoardToCloud({ check: true });
  assert.equal(out.sent, true);
  assert.equal(await takeCloudCopy(out.remote), true);
  assert.ok(names().includes('from the phone'));
  assert.equal(await currentBoardId(), id);
  assert.ok((await listLibrary()).length <= shelf + 1, 'no second board was made');
  // And the two agree again, so the next look is quiet.
  assert.equal((await pushBoardToCloud({ check: true })).ok, true);
});

test('an unsent edit is never replaced unasked, one made after the look included', async () => {
  await editedElsewhere('theirs');
  const out = await pushBoardToCloud({ check: true });
  assert.equal(out.sent, true);
  note('mine');
  assert.equal(await takeCloudCopy(out.remote), false);
  assert.ok(names().includes('mine'));
  assert.equal(names().includes('theirs'), false);
  // Written down too, for a start after this one.
  await new Promise(r => setTimeout(r, 5));
  assert.equal((await syncFor(await currentBoardId())).sent, false);
  assert.equal((await pushBoardToCloud()).sent, false, 'so a person is asked');
});

test('the Drive copy, chosen, leaves what was here as a board of its own', async () => {
  const out = await pushBoardToCloud();
  const title = board.title;
  assert.equal(await takeCloudCopy(out.remote, { asked: true }), true);
  assert.ok(names().includes('theirs'));
  assert.equal(names().includes('mine'), false);
  const kept = (await listLibrary()).find(e => e.title === `${title} (before Drive)`);
  const here = await currentBoardId();
  assert.equal(await switchBoard(kept.id), true);
  assert.ok(names().includes('mine'));
  await switchBoard(here);
});

test('an edit made while a push runs is still unsent after it', GATED, async t => {
  ungate(t);
  let open;
  drive.gate = new Promise(resolve => { open = resolve; });
  const before = drive.lists;
  const push = pushBoardToCloud();
  while (drive.lists === before) await new Promise(r => setTimeout(r, 1));
  note('too late for this one');
  drive.gate = null;
  open();
  assert.equal((await push).ok, true);
  assert.equal((await syncFor(await currentBoardId())).sent, false);
});

// ---------------------------------------------------------------------------
// Every board, and the ones left out
// ---------------------------------------------------------------------------

test('with every board kept, a board goes up by itself once it has something on it', async () => {
  setKeepAll(true);
  await newBoard();
  assert.equal(await pushBoardToCloud(), null, 'an empty board is not sent');
  note('first');
  assert.equal((await pushBoardToCloud()).ok, true);
  assert.ok(await syncFor(await currentBoardId()));
});

test('a board left out stays out, and so does a copy of it', async () => {
  const id = await currentBoardId();
  await stopSyncingBoard();
  note('private');
  assert.equal(await pushBoardToCloud(), null);

  const was = new Set((await listLibrary()).map(e => e.id));
  await duplicateLibraryBoard(id);
  const copy = (await listLibrary()).find(e => !was.has(e.id) && e.id !== id);
  assert.equal(isLeftOut(copy.id), true);

  await leaveOutOfCloud({ id, title: '', at: 0, thumb: null }, false);
  assert.ok(await pushBoardToCloud(), 'let in again, it is looked at again');
});

test('a board deleted from Drive on another device is left out here, not sent back', async () => {
  // The copy the Stop left is newer than anything this device remembers.
  await startSyncingBoard({ force: true });
  const id = await currentBoardId();
  const { folder } = await syncFor(id);
  for (const f of [...drive.files.values()]) if (f.parent === folder || f.id === folder) drive.files.delete(f.id);
  assert.deepEqual(await pushBoardToCloud(), { ok: false, gone: true });
  note('still editing');
  assert.equal(await pushBoardToCloud(), null);
  assert.equal((await remoteBoards(googleDrive)).some(b => b.boardId === id), false);
});

// ---------------------------------------------------------------------------
// Two devices' edits, together (combine.test.js has the rules)
// ---------------------------------------------------------------------------

test('edits to different cards on two devices are combined without asking, and sent', async () => {
  await newBoard();
  note('shared');
  await startSyncingBoard();
  await editedElsewhere('from the phone');
  note('from here');
  const out = await pushBoardToCloud();
  assert.equal(out.conflict, true);
  assert.equal(await combineCloudCopy(out.remote), true);
  assert.deepEqual(names(), ['from here', 'from the phone', 'shared']);
  assert.equal((await pushBoardToCloud()).ok, true);
  const { folder } = await syncFor(await currentBoardId());
  const up = JSON.parse(await boardFile(folder).blob.text());
  assert.equal(up.items.filter(i => i.type === 'note').length, 3);
  // And again, from what the two now share.
  await editedElsewhere('second');
  note('second here');
  assert.equal(await combineCloudCopy((await pushBoardToCloud()).remote), true);
  assert.equal((await pushBoardToCloud()).ok, true);
  assert.equal(names().length, 5);
});

test('the same card changed on both devices is not combined, and nothing is lost', async () => {
  const { folder } = await syncFor(await currentBoardId());
  const file = boardFile(folder);
  const data = JSON.parse(await file.blob.text());
  const card = data.items.find(i => i.name === 'shared');
  card.meta.text = 'theirs';
  await drive.put(folder, 'board.json', new Blob([JSON.stringify(data)]), file.id);
  setNoteContent(card.id, null, 'mine');
  const out = await pushBoardToCloud();
  assert.equal(await combineCloudCopy(out.remote), false);
  assert.equal(byId(card.id).meta.text, 'mine');
  assert.equal((await pushBoardToCloud()).conflict, true, 'so a person is asked');
  assert.equal((await pushBoardToCloud({ force: true })).ok, true);
});

test('words typed while the copy came down are kept, and a picture of theirs comes with its card', async () => {
  const { folder } = await syncFor(await currentBoardId());
  const bytes = new TextEncoder().encode('their picture');
  const hash = await realHash(bytes);
  await drive.put(folder, `${hash}.png`, new Blob([bytes], { type: 'image/png' }), null);
  const file = boardFile(folder);
  const data = JSON.parse(await file.blob.text());
  data.items.push({ id: 'their-pic', type: 'image', name: 'pic.png', x: 2000, y: 0, w: 200, h: 100, asset: { hash, embedded: true }, meta: {} });
  await drive.put(folder, 'board.json', new Blob([JSON.stringify(data)]), file.id);
  note('edit');
  const out = await pushBoardToCloud();
  assert.equal(await combineCloudCopy(out.remote, async () => { note('typed late'); }), true);
  assert.ok(names().includes('typed late'));
  assert.equal(await getAsset(byId('their-pic').asset.hash).blob.text(), 'their picture');
  assert.equal((await pushBoardToCloud()).ok, true);
});

test('an earlier version in Drive opens as a board of its own, and the board stays', async () => {
  const id = await currentBoardId();
  const title = board.title;
  assert.ok(names().includes('typed late'));
  const b = (await listBoards()).find(e => e.current);
  const v = (await boardVersions({ ...b, id })).find(e => e.cloud);
  assert.ok(v);
  assert.equal(await openBoardVersion({ ...b, id, title }, v, '1 May'), true);
  assert.equal(board.title, `${title} (1 May)`);
  assert.notEqual(await currentBoardId(), id);
  assert.equal(await syncFor(await currentBoardId()), null);
  assert.ok(names().includes('mine') && !names().includes('typed late'), 'the board before the last push');
  assert.equal(await switchBoard(id), true);
});

// ---------------------------------------------------------------------------
// The boards that are not on screen
// ---------------------------------------------------------------------------

const kept = async () => new Set((await remoteBoards(googleDrive)).map(b => b.boardId));
/** A board with one note, filed on the shelf. An empty one is on screen before and
 *  after: another each time would fill the shelf (SHELF_MAX). */
async function boardNamed(text) {
  if (names().length) await newBoard();
  note(text);
  setTitle(text);
  const id = await currentBoardId();
  await newBoard();
  return id;
}

test('boards never opened again go up in the background, with a name and none twice', async () => {
  setKeepAll(false);
  const ids = [await boardNamed('Shelf one'), await boardNamed('Shelf two')];
  const out = await boardNamed('Private');
  await leaveOutOfCloud({ id: out, title: 'Private', at: 0, thumb: null }, true);
  await pushShelf();
  assert.ok(![...await kept()].some(id => ids.includes(id)), 'not while only picked boards are kept');

  setKeepAll(true);
  const steps = [];
  const off = bus.on('cloud:shelf', () => steps.push(shelfProgress()));
  await pushShelf();
  off?.();
  const up = await kept();
  assert.ok(ids.every(id => up.has(id)));
  assert.equal(up.has(out), false);
  assert.equal(steps.at(-1), null);
  assert.equal(steps[0].at, 1);
  const cards = await Promise.all((await remoteBoards(googleDrive)).filter(b => ids.includes(b.boardId)).map(b => readCard(googleDrive, b)));
  assert.deepEqual(cards.map(c => c.title).sort(), ['Shelf one', 'Shelf two']);
  assert.equal((await syncFor(ids[0])).sent, true);

  const before = drive.lists;
  await pushShelf();
  assert.equal(drive.lists, before, 'with nothing to send, nothing is asked of Drive');
});

test('a board changed on another device is not overwritten from the shelf', async () => {
  const id = await boardNamed('Both');
  await pushShelf();
  const row = await syncFor(id);
  await switchBoard(id);
  await boardSyncState();
  note('left unsent');
  await newBoard();
  const file = boardFile(row.folder);
  await drive.put(row.folder, 'board.json', file.blob, file.id);
  const stamp = boardFile(row.folder).modifiedTime;
  await pushShelf();
  assert.equal(boardFile(row.folder).modifiedTime, stamp);
});

test('a board left with something unsent goes up from the shelf', async () => {
  const id = await boardNamed('Unsent');
  await pushShelf();
  const { folder } = await syncFor(id);
  await switchBoard(id);
  await boardSyncState();
  note('late');
  await new Promise(r => setTimeout(r, 5));
  await newBoard();
  await pushShelf();
  assert.ok((await boardFile(folder).blob.text()).includes('late'));
});

test('the board on screen goes before the ones on the shelf', async () => {
  for (let i = 0; i < 9; i++) {
    const bytes = new TextEncoder().encode(`slow ${i}`);
    const hash = await realHash(bytes);
    putAsset(hash, new Blob([bytes], { type: 'image/png' }), { ext: 'png', mime: 'image/png' });
    addItems([{ type: 'image', name: `${i}.png`, asset: { hash, embedded: true }, meta: {} }]);
  }
  const id = await boardNamed('Slow');
  note('on screen');
  const order = [];
  const { put } = drive;
  let first = null;
  drive.put = async (folder, name, ...rest) => {
    const from = drive.files.get(folder).name;
    if (name === 'board.json') order.push(from);
    // Asked for while the shelf's pictures are on their way.
    if (from === id && !first) first = pushBoardToCloud();
    return put(folder, name, ...rest);
  };
  try {
    await pushShelf();
    await first;
  } finally {
    drive.put = put;
  }
  assert.deepEqual(order, [await currentBoardId(), id]);
  const names = [...drive.files.values()].filter(f => drive.files.get(f.parent)?.name === id).map(f => f.name);
  assert.equal(names.length, new Set(names).size, 'nothing went up twice');
  assert.equal(names.filter(n => n.endsWith('.png')).length, 9);
});

test('a board another tab filed since is not sent from here', async () => {
  // Both tabs read one row, so what the other one sent reads as seen in this one.
  await startSyncingBoard();
  const id = await currentBoardId();
  const { folder } = await syncFor(id);
  note('stale, and edited');
  const stamp = boardFile(folder).modifiedTime;
  await putLibraryBoard(id, new Blob(['theirs']), { title: 'Theirs', at: Date.now() + 1000 });
  assert.equal(await pushBoardToCloud(), null);
  assert.equal(boardFile(folder).modifiedTime, stamp);
  await removeLibraryBoard(id);
  assert.equal((await pushBoardToCloud()).ok, true);
});

test('one tab at a time sends a board, and one at a time the shelf', GATED, async t => {
  const id = await currentBoardId();
  const chains = new Map();
  const locks = {
    request: (name, a, b) => {
      // The session slot, which this tab has.
      if (b) { b({}); return Promise.resolve(); }
      const run = (chains.get(name) ?? Promise.resolve()).then(a);
      chains.set(name, run.catch(() => {}));
      return run;
    },
  };
  const was = Object.getOwnPropertyDescriptor(globalThis.navigator, 'locks');
  Object.defineProperty(globalThis.navigator, 'locks', { configurable: true, value: locks });
  t.after(() => {
    if (was) Object.defineProperty(globalThis.navigator, 'locks', was);
    else delete globalThis.navigator.locks;
  });
  for (const [name, send] of [['mbrd-cloud-board-' + id, () => pushBoardToCloud()], ['mbrd-cloud-shelf', pushShelf]]) {
    let open;
    void locks.request(name, () => new Promise(resolve => { open = resolve; }));
    await new Promise(r => setTimeout(r, 1));
    const lists = drive.lists;
    let done = false;
    const sent = send().then(() => { done = true; });
    await new Promise(r => setTimeout(r, 20));
    assert.equal(done, false, `${name} did not wait for the other tab`);
    assert.equal(drive.lists, lists);
    open();
    await sent;
  }
});

test('one board that cannot be read does not stop the others', async () => {
  const bad = await boardNamed('Broken');
  const good = await boardNamed('Whole');
  await idbSet('library', bad, new Blob(['not a zip']));
  const { warn } = console;
  console.warn = () => {};
  try { await pushShelf(); } finally { console.warn = warn; }
  const up = await kept();
  assert.ok(up.has(good));
  assert.equal(up.has(bad), false);
});

test('in the boards folder a newer copy goes into the same file, and is not trusted until it is written', async () => {
  const disk = new Map();
  let full = false;
  const shell = fakeDesktop(disk);
  const write = shell.files.write;
  shell.files.write = async (...args) => { if (full) throw new Error('disk full'); return write(...args); };
  setPlatform(shell);
  addItems([{ type: 'note', meta: { text: 'here' } }]);
  await adoptFolder();
  await startSyncingBoard();
  const files = [...disk.keys()];

  await editedElsewhere('to the file');
  let out = await pushBoardToCloud({ check: true });
  full = true;
  const { error, warn } = console;
  console.error = console.warn = () => {};
  await takeCloudCopy(out.remote);
  Object.assign(console, { error, warn });
  assert.notEqual((await syncFor(await currentBoardId())).seen, out.theirs,
    'the old file, read back at the next start, would be pushed over the newer copy');

  full = false;
  out = await pushBoardToCloud({ check: true });
  assert.equal(await takeCloudCopy(out.remote), true);
  assert.deepEqual([...disk.keys()], files, 'no second file');
  const { path } = (await listLibrary()).find(e => e.current);
  const read = await unpackBoard(new File([disk.get(path)], 'b.mbrd'));
  assert.ok(read.board.items.some(i => i.name === 'to the file'));
  // Its row is the app's, which on the web would read as another tab's.
  await removeLibraryBoard(await currentBoardId());
  setPlatform(null);
});

test('the originals an Optimize keeps for Undo are not named in the copy in Drive', async () => {
  // Nothing sends their bytes once no step names them, and the next device then
  // opens a board with holes, which saves nothing.
  const [card] = addItems([{ type: 'image', w: 90, h: 90, name: 'small', asset: null, meta: { was: 'c'.repeat(64), wasCover: 'd'.repeat(64) } }]);
  assert.equal((await pushBoardToCloud()).ok, true);
  const { folder } = await syncFor(await currentBoardId());
  const [file] = [...drive.files.values()].filter(f => f.parent === folder && f.name === 'board.json');
  const { items } = JSON.parse(await file.blob.text());
  const { meta } = items.find(i => i.id === card.id);
  assert.equal(meta.was ?? meta.wasCover, undefined);
  assert.equal(byId(card.id).meta.was, 'c'.repeat(64), 'and the board here keeps them');
});

test('deleting the copy in Drive takes it off the list and forgets it', async () => {
  await startSyncingBoard();
  const id = await currentBoardId();
  await deleteCloudBoard(id, (await syncFor(id)).folder);
  assert.equal(await syncFor(id), null);
  assert.equal((await remoteBoards(googleDrive)).some(b => b.boardId === id), false);
  setKeepAll(false);
});

test('another account has boards of its own, and the first one\'s are kept for when it is back', async () => {
  const sign = who => noteAccount(who, async () => new Set((await drive.list(await drive.folder('mbrd', null))).map(f => f.id)));
  const first = drive;
  await newBoard();
  note('kept in the first');
  assert.equal((await startSyncingBoard()).ok, true);
  const id = await currentBoardId();
  const row = await syncFor(id);
  assert.equal(row.sent, true);

  // The rows so far name no account. The one whose Drive has the folder takes them.
  await sign('111');
  assert.deepEqual(await syncFor(id), row);

  const here = (await listBoards()).map(b => b.id);
  drive = googleDrive.store = fakeStore();
  await sign('222');
  assert.equal(await syncFor(id), null);
  assert.equal(await pushBoardToCloud(), null, 'nothing goes to it unasked, and nothing reads as deleted');
  assert.equal(isLeftOut(id), false);
  assert.deepEqual(await remoteBoards(googleDrive), []);
  assert.deepEqual((await listBoards()).map(b => b.id), here, 'the boards on this device stay on the list');
  note('written meanwhile');
  await new Promise(r => setTimeout(r, 5));

  drive = googleDrive.store = first;
  await sign('111');
  assert.deepEqual(await syncFor(id), { ...row, sent: false }, 'or a newer copy would replace what was written');
  assert.equal((await pushBoardToCloud()).ok, true);
});
