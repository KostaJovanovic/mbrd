// Cloud sync against a fake CloudStore. Two properties matter most:
//   - a re-sync uploads board.json and nothing else, or a video board re-uploads
//     hundreds of megabytes silently;
//   - a remote nobody here wrote is a conflict, not an overwrite.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  adoptedRow, cloudVersions, pullBoard, pushBoard, readCard, remoteBoards, syncResumes,
} from '../web/assets/js/storage/cloud/sync.ts';
import { getAsset, putAsset, clearAssets } from '../web/assets/js/storage/assets.ts';
import { item, realHash } from './helpers.js';

const enc = new TextEncoder();

/**
 * A Drive made of Maps. Names are unique only by convention, `modifiedTime`
 * moves on every write, and `put` with a file id replaces. Counts writes.
 */
function fakeStore() {
  let nextId = 1;
  /** id -> { id, name, parent, blob, modifiedTime } */
  const files = new Map();
  const writes = new Map();
  let clock = 0;

  const stamp = () => new Date(1700000000000 + (++clock) * 1000).toISOString();

  const store = {
    async folder(name, parent) {
      for (const f of files.values()) {
        if (f.name === name && f.parent === parent && f.folder) return f.id;
      }
      const id = `f${nextId++}`;
      files.set(id, { id, name, parent, folder: true, modifiedTime: stamp() });
      return id;
    },
    async list(folder, inTrash = false) {
      return [...(inTrash ? binned : files).values()]
        .filter(f => f.parent === folder)
        .map(({ id, name, modifiedTime }) => ({ id, name, modifiedTime }));
    },
    async copy(id, folder, name) {
      const to = `x${nextId++}`;
      files.set(to, { id: to, name, parent: folder, blob: files.get(id).blob, modifiedTime: new Date().toISOString() });
    },
    async find(names) {
      return [...files.values()].filter(f => names.includes(f.name))
        .map(({ id, name, modifiedTime, parent }) => ({ id, name, modifiedTime, folder: parent }));
    },
    async put(folder, name, blob, replacing) {
      writes.set(name, (writes.get(name) || 0) + 1);
      if (replacing && files.has(replacing)) {
        const f = files.get(replacing);
        files.set(replacing, { ...f, blob, modifiedTime: stamp() });
        return replacing;
      }
      const id = `x${nextId++}`;
      files.set(id, { id, name, parent: folder, blob, modifiedTime: stamp() });
      return id;
    },
    async fetch(id) {
      const f = files.get(id) ?? binned.get(id);
      if (!f) throw new Error('no such file');
      return f.blob;
    },
    async trash(id) {
      if (!files.has(id)) throw new Error('no such file');
      trashed.push(files.get(id).name);
      binned.set(id, files.get(id));
      files.delete(id);
    },
  };
  /** The names moved to the trash, in order. */
  const trashed = [];
  const binned = new Map();

  return {
    provider: { id: 'gdrive', label: 'Google Drive', store },
    files,
    trashed,
    /** Stamp a file as written now, by name - a push from another machine. */
    freshen(name) {
      for (const f of files.values()) {
        if (f.name === name) files.set(f.id, { ...f, modifiedTime: new Date().toISOString() });
      }
    },
    /** How many times bytes were written under a name. */
    writes: name => writes.get(name) || 0,
    /** Somebody else's machine writing board.json under our feet. */
    touchBoard(folder) {
      for (const f of files.values()) {
        if (f.parent === folder && f.name === 'board.json') {
          files.set(f.id, { ...f, modifiedTime: stamp() });
          return;
        }
      }
      throw new Error('no board.json to touch');
    },
  };
}

async function stubAsset(body, ext = 'png') {
  const data = enc.encode(body);
  const id = await realHash(data);
  putAsset(id, new Blob([data], { type: 'image/png' }), { ext, mime: 'image/png', name: `${body}.${ext}` });
  return id;
}

const boardWith = (hashes, extra = {}) => ({
  title: 'Synced board',
  settings: {},
  items: hashes.map((hash, n) => item({ id: `i${n}`, asset: { hash, embedded: true }, name: `p${n}.png` })),
  trash: [],
  ...extra,
});

// ---------------------------------------------------------------------------
// Pushing
// ---------------------------------------------------------------------------

test('opening another board while a push runs does not send this one without its pictures', async () => {
  clearAssets();
  const drive = fakeStore();
  const a = await stubAsset('kept a');
  const b = await stubAsset('kept b');
  const push = pushBoard(drive.provider, 'brd-swap', boardWith([a, b]));
  clearAssets();
  const out = await push;
  assert.equal(out.uploaded, 2);
  assert.equal(drive.writes(`${a}.png`), 1);
  assert.equal(drive.writes(`${b}.png`), 1);
});

test('a first push writes every asset and the board', async () => {
  clearAssets();
  const drive = fakeStore();
  const a = await stubAsset('one');
  const b = await stubAsset('two');

  const out = await pushBoard(drive.provider, 'brd1', boardWith([a, b]));
  assert.ok(out.ok);
  assert.equal(out.uploaded, 2);
  assert.equal(drive.writes(`${a}.png`), 1);
  assert.equal(drive.writes(`${b}.png`), 1);
  assert.equal(drive.writes('board.json'), 1);
  // The row to persist: `seen` is the store's time, never a local clock.
  assert.equal(out.row.provider, 'gdrive');
  assert.ok(out.row.folder);
  assert.ok(out.row.seen);
});

test('a second push re-uploads the board and not one asset', async () => {
  // The property the split-by-hash design exists for.
  clearAssets();
  const drive = fakeStore();
  const a = await stubAsset('one');
  const b = await stubAsset('two');

  const first = await pushBoard(drive.provider, 'brd1', boardWith([a, b]));
  assert.ok(first.ok);
  const second = await pushBoard(drive.provider, 'brd1', boardWith([a, b]), { known: first.row });

  assert.ok(second.ok);
  assert.equal(second.uploaded, 0, 'an unchanged asset was uploaded twice');
  assert.equal(drive.writes(`${a}.png`), 1);
  assert.equal(drive.writes(`${b}.png`), 1);
  assert.equal(drive.writes('board.json'), 2, 'the board itself must be rewritten every time');
});

test('a new asset on a synced board is the only thing that goes up', async () => {
  clearAssets();
  const drive = fakeStore();
  const a = await stubAsset('one');
  const first = await pushBoard(drive.provider, 'brd1', boardWith([a]));
  assert.ok(first.ok);

  const b = await stubAsset('two');
  const second = await pushBoard(drive.provider, 'brd1', boardWith([a, b]), { known: first.row });
  assert.ok(second.ok);
  assert.equal(second.uploaded, 1);
  assert.equal(drive.writes(`${a}.png`), 1);
  assert.equal(drive.writes(`${b}.png`), 1);
});

test('board.json is written after the assets, never before', async () => {
  // A push dying mid-way must leave a complete older board, not a newer one
  // pointing at missing bytes.
  clearAssets();
  const drive = fakeStore();
  const a = await stubAsset('one');
  const order = [];
  const realPut = drive.provider.store.put;
  drive.provider.store.put = async (...args) => { order.push(args[1]); return realPut(...args); };

  await pushBoard(drive.provider, 'brd1', boardWith([a]));
  assert.deepEqual(order, [`${a}.png`, 'board.json']);
});

test('progress counts files, and ends on the total it promised', async () => {
  clearAssets();
  const drive = fakeStore();
  const a = await stubAsset('one');
  const b = await stubAsset('two');
  const steps = [];
  await pushBoard(drive.provider, 'brd1', boardWith([a, b]), {
    onProgress: (done, total) => steps.push([done, total]),
  });
  // The last call is done === total, or the strip sticks.
  assert.deepEqual(steps.at(-1), [3, 3]);
  assert.ok(steps.every(([done, total]) => done <= total));
});

// ---------------------------------------------------------------------------
// Assets the board stopped naming
//
// The fake's clock starts in 2023, so every file it writes is older than a
// day unless a test stamps it fresh.
// ---------------------------------------------------------------------------

test('a push moves an old asset the board no longer names to the trash', async () => {
  clearAssets();
  const drive = fakeStore();
  const a = await stubAsset('one');
  const b = await stubAsset('two');
  const first = await pushBoard(drive.provider, 'brd1', boardWith([a, b]));
  assert.ok(first.ok);

  const second = await pushBoard(drive.provider, 'brd1', boardWith([a]), { known: first.row });
  assert.ok(second.ok);
  assert.equal(second.removed, 1);
  assert.deepEqual(drive.trashed, [`${b}.png`]);
});

test('an asset nobody names yet is left alone while it is young', async () => {
  // Another machine's push sends assets before the board.json naming them.
  clearAssets();
  const drive = fakeStore();
  const a = await stubAsset('one');
  const b = await stubAsset('two');
  const first = await pushBoard(drive.provider, 'brd1', boardWith([a, b]));
  drive.freshen(`${b}.png`);

  const second = await pushBoard(drive.provider, 'brd1', boardWith([a]), { known: first.row });
  assert.equal(second.removed, 0);
  assert.deepEqual(drive.trashed, []);
});

test('the sweep keeps what the bin names, and every file not named by a hash', async () => {
  clearAssets();
  const drive = fakeStore();
  const a = await stubAsset('one');
  const b = await stubAsset('two');
  const first = await pushBoard(drive.provider, 'brd1', boardWith([a, b]));
  await drive.provider.store.put(first.row.folder, 'notes.txt', new Blob(['x']), null);

  // b left the board for the bin: still the board's, and still kept.
  const binned = boardWith([a], {
    trash: [{ item: item({ id: 'gone', asset: { hash: b, embedded: true }, name: 'p.png' }), at: 1 }],
  });
  const second = await pushBoard(drive.provider, 'brd1', binned, { known: first.row });
  assert.equal(second.removed, 0);
  assert.deepEqual(drive.trashed, []);
});

test('a file that will not go to the trash does not fail the push', async () => {
  clearAssets();
  const drive = fakeStore();
  const a = await stubAsset('one');
  const b = await stubAsset('two');
  const first = await pushBoard(drive.provider, 'brd1', boardWith([a, b]));
  drive.provider.store.trash = async () => { throw new Error('rate limited'); };
  const warn = console.warn;
  console.warn = () => {};
  try {
    const second = await pushBoard(drive.provider, 'brd1', boardWith([a]), { known: first.row });
    assert.ok(second.ok);
    assert.equal(second.removed, 0);
  } finally {
    console.warn = warn;
  }
});

// ---------------------------------------------------------------------------
// Conflicts
// ---------------------------------------------------------------------------

test('a remote written since we last saw it is a conflict, and uploads nothing', async () => {
  clearAssets();
  const drive = fakeStore();
  const a = await stubAsset('one');
  const first = await pushBoard(drive.provider, 'brd1', boardWith([a]));
  assert.ok(first.ok);

  drive.touchBoard(first.row.folder);

  const b = await stubAsset('two');
  const second = await pushBoard(drive.provider, 'brd1', boardWith([a, b]), { known: first.row });
  assert.equal(second.ok, false);
  assert.equal(second.conflict, true);
  assert.ok(second.theirs, 'the caller needs their timestamp to say when');
  // Nothing was written: the new asset did not go up, board.json was not replaced.
  assert.equal(drive.writes(`${b}.png`), 0);
  assert.equal(drive.writes('board.json'), 1);
});

test('force overwrites, and re-establishes the baseline', async () => {
  clearAssets();
  const drive = fakeStore();
  const a = await stubAsset('one');
  const first = await pushBoard(drive.provider, 'brd1', boardWith([a]));
  assert.ok(first.ok);
  drive.touchBoard(first.row.folder);

  const forced = await pushBoard(drive.provider, 'brd1', boardWith([a]), {
    known: first.row, force: true,
  });
  assert.ok(forced.ok);
  assert.notEqual(forced.row.seen, first.row.seen, 'the baseline must move on');

  // A force that did not update `seen` would conflict forever.
  const after = await pushBoard(drive.provider, 'brd1', boardWith([a]), { known: forced.row });
  assert.ok(after.ok);
});

test('a board already up there that this machine has never pushed is a conflict', async () => {
  // A second machine that never synced must not silently overwrite.
  clearAssets();
  const drive = fakeStore();
  const a = await stubAsset('one');
  await pushBoard(drive.provider, 'brd1', boardWith([a]));

  const fresh = await pushBoard(drive.provider, 'brd1', boardWith([a]), { known: null });
  assert.equal(fresh.ok, false);
  assert.equal(fresh.conflict, true);
});

test('a conflict says whether anything here is unsent', async () => {
  // What decides between taking the newer copy and asking.
  clearAssets();
  const drive = fakeStore();
  const first = await pushBoard(drive.provider, 'brd1', boardWith([]));
  drive.touchBoard(first.row.folder);
  const sent = await pushBoard(drive.provider, 'brd1', boardWith([]), { known: first.row });
  assert.equal(sent.sent, true);
  assert.equal(sent.remote.boardId, 'brd1');
  const unsent = await pushBoard(drive.provider, 'brd1', boardWith([]), { known: { ...first.row, sent: false } });
  assert.equal(unsent.sent, false);
  // A row from before the key: nobody knows, so a person is asked.
  const { sent: _, ...old } = first.row;
  assert.equal((await pushBoard(drive.provider, 'brd1', boardWith([]), { known: old })).sent, false);
});

test('a board written elsewhere while the pictures go up is a conflict, not overwritten', async () => {
  clearAssets();
  const drive = fakeStore();
  const first = await pushBoard(drive.provider, 'brd1', boardWith([]));
  const realPut = drive.provider.store.put;
  drive.provider.store.put = async (...args) => {
    if (args[1].endsWith('.png')) drive.touchBoard(first.row.folder);
    return realPut(...args);
  };
  const out = await pushBoard(drive.provider, 'brd1', boardWith([await stubAsset('one')]), { known: first.row });
  assert.equal(out.conflict, true);
  assert.equal(drive.writes('board.json'), 1);
});

test('a board first sent from two devices at once is a conflict for the slower one', async () => {
  clearAssets();
  const drive = fakeStore();
  const realPut = drive.provider.store.put;
  let theirs = null;
  drive.provider.store.put = async (...args) => {
    if (args[1].endsWith('.png') && !theirs) {
      theirs = pushBoard(drive.provider, 'brd1', boardWith([]));
      await theirs;
    }
    return realPut(...args);
  };
  const out = await pushBoard(drive.provider, 'brd1', boardWith([await stubAsset('one')]));
  assert.equal((await theirs).ok, true);
  assert.equal(out.conflict, true);
  assert.equal(drive.writes('board.json'), 1);
});

// ---------------------------------------------------------------------------
// Several pictures at once
// ---------------------------------------------------------------------------

test('four pictures go up at once, and no more', async () => {
  clearAssets();
  const drive = fakeStore();
  const hashes = [];
  for (let i = 0; i < 9; i++) hashes.push(await stubAsset(`p${i}`));
  let now = 0, most = 0;
  const realPut = drive.provider.store.put;
  drive.provider.store.put = async (...args) => {
    most = Math.max(most, ++now);
    await new Promise(r => setTimeout(r, 2));
    now--;
    return realPut(...args);
  };
  const out = await pushBoard(drive.provider, 'brd1', boardWith(hashes));
  assert.equal(out.uploaded, 9);
  assert.equal(most, 4);
});

test('a picture that fails ends the push only after the ones beside it, with no board written', async () => {
  // Thrown while they run, a retry would send them again next to themselves.
  clearAssets();
  const drive = fakeStore();
  const hashes = [];
  for (let i = 0; i < 9; i++) hashes.push(await stubAsset(`p${i}`));
  let running = 0, started = 0;
  const realPut = drive.provider.store.put;
  drive.provider.store.put = async (...args) => {
    if (++started === 1) throw new Error('offline');
    running++;
    await new Promise(r => setTimeout(r, 5));
    running--;
    return realPut(...args);
  };
  await assert.rejects(() => pushBoard(drive.provider, 'brd1', boardWith(hashes)), /offline/);
  assert.equal(running, 0);
  assert.equal(started, 4, 'none started after the failure');
  assert.equal(drive.writes('board.json'), 0);
});

test('a push told to give way leaves the board unwritten, and goes on from there', async () => {
  clearAssets();
  const drive = fakeStore();
  const hashes = [];
  for (let i = 0; i < 6; i++) hashes.push(await stubAsset(`p${i}`));
  let sent = 0;
  await assert.rejects(
    () => pushBoard(drive.provider, 'brd1', boardWith(hashes), { stop: () => sent > 0, onProgress: () => { sent++; } }),
    { name: 'AbortError' });
  assert.equal(drive.writes('board.json'), 0);
  const out = await pushBoard(drive.provider, 'brd1', boardWith(hashes));
  assert.ok(out.ok && out.uploaded < 6);
});

// ---------------------------------------------------------------------------
// Earlier versions
// ---------------------------------------------------------------------------

/** Give board.json a time, and the row that saw it. */
function writtenAt(drive, row, ms) {
  const f = [...drive.files.values()].find(x => x.name === 'board.json');
  const modifiedTime = new Date(ms).toISOString();
  drive.files.set(f.id, { ...f, modifiedTime });
  return { ...row, seen: modifiedTime };
}
const HOUR = 3600e3;

test('the board replaced is kept once an hour while it is edited', async () => {
  clearAssets();
  const drive = fakeStore();
  let { row } = await pushBoard(drive.provider, 'brd1', boardWith([]));
  const start = Date.now() - 50 * 60e3;
  for (const minutes of [0, 10, 20, 49]) {
    const known = writtenAt(drive, row, start + minutes * 60e3);
    ({ row } = await pushBoard(drive.provider, 'brd1', boardWith([]), { known }));
  }
  assert.deepEqual((await cloudVersions(drive.provider, row.folder)).map(v => v.at), [start]);
});

test('a board overwritten by hand is kept, however young', async () => {
  clearAssets();
  const drive = fakeStore();
  const { row } = await pushBoard(drive.provider, 'brd1', boardWith([]));
  writtenAt(drive, row, Date.now() - 2000);
  await pushBoard(drive.provider, 'brd1', boardWith([]), { force: true });
  writtenAt(drive, row, Date.now() - 1000);
  await pushBoard(drive.provider, 'brd1', boardWith([]), { force: true });
  assert.equal((await cloudVersions(drive.provider, row.folder)).length, 2);
});

test('versions thin out to one a day, and none is kept past a month', async () => {
  clearAssets();
  const drive = fakeStore();
  const { row } = await pushBoard(drive.provider, 'brd1', boardWith([]));
  const noon = new Date();
  noon.setHours(12, 0, 0, 0);
  const at = days => noon.getTime() - days * 24 * HOUR;
  const times = [at(3), at(3) - HOUR, at(5), at(31)];
  for (const t of times) {
    const modifiedTime = new Date(t).toISOString();
    const id = await drive.provider.store.put(row.folder, `version ${modifiedTime}.json`, new Blob(['{}']), null);
    drive.files.set(id, { ...drive.files.get(id), modifiedTime });
  }
  const known = writtenAt(drive, row, Date.now() - 1000);
  await pushBoard(drive.provider, 'brd1', boardWith([]), { known });
  assert.deepEqual((await cloudVersions(drive.provider, row.folder)).map(v => v.at).slice(1), [at(3), at(5)]);
});

test('an earlier version comes back with a picture that is in the trash by now', async () => {
  clearAssets();
  const drive = fakeStore();
  const a = await stubAsset('one');
  const first = await pushBoard(drive.provider, 'brd1', boardWith([a]));
  // A version of the board with the picture, and the picture swept.
  const second = await pushBoard(drive.provider, 'brd1', boardWith([]), { known: first.row });
  assert.deepEqual(drive.trashed, [`${a}.png`]);
  const [v] = await cloudVersions(drive.provider, second.row.folder);
  clearAssets();
  const [remote] = await remoteBoards(drive.provider);
  const { board } = await pullBoard(drive.provider, remote, { version: v.id });
  assert.equal(board.items.length, 1);
  assert.equal(await getAsset(a).blob.text(), 'one');
});

test('a version that cannot be kept does not stop the push', async () => {
  clearAssets();
  const drive = fakeStore();
  const first = await pushBoard(drive.provider, 'brd1', boardWith([]));
  drive.provider.store.copy = async () => { throw new Error('rate limited'); };
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.ok((await pushBoard(drive.provider, 'brd1', boardWith([]), { known: first.row })).ok);
  } finally {
    console.warn = warn;
  }
});

test('a board deleted from Drive elsewhere is not sent again', async () => {
  clearAssets();
  const drive = fakeStore();
  const first = await pushBoard(drive.provider, 'brd1', boardWith([]));
  for (const f of drive.files.values()) if (f.parent === first.row.folder) drive.files.delete(f.id);
  const out = await pushBoard(drive.provider, 'brd1', boardWith([]), { known: first.row });
  assert.deepEqual(out, { ok: false, gone: true });
  assert.equal(drive.writes('board.json'), 1);
});

test('a look uploads nothing while nothing is unsent, and everything once something is', async () => {
  clearAssets();
  const drive = fakeStore();
  const first = await pushBoard(drive.provider, 'brd1', boardWith([]));
  const look = await pushBoard(drive.provider, 'brd1', boardWith([]), { known: first.row, check: true });
  assert.ok(look.ok);
  assert.equal(drive.writes('board.json'), 1);
  await pushBoard(drive.provider, 'brd1', boardWith([]), { known: { ...first.row, sent: false }, check: true });
  assert.equal(drive.writes('board.json'), 2);
});

// ---------------------------------------------------------------------------
// The card: a title and a picture for the lists of the other devices
// ---------------------------------------------------------------------------

test('a title and picture are sent when they change, and read back without the board', async () => {
  clearAssets();
  const drive = fakeStore();
  const card = { title: 'Holiday', thumb: 'data:image/webp;base64,AAAA' };
  const first = await pushBoard(drive.provider, 'brd1', boardWith([]), { card });
  const second = await pushBoard(drive.provider, 'brd1', boardWith([]), { card, known: first.row });
  assert.equal(drive.writes('card.json'), 1, 'the same card is not sent twice');
  await pushBoard(drive.provider, 'brd1', boardWith([]), {
    card: { ...card, title: 'Trip' }, known: second.row, check: true,
  });
  assert.equal(drive.writes('card.json'), 2, 'a look sends a new one');
  assert.equal(drive.writes('board.json'), 2, 'and not the board with it');

  const [remote] = await remoteBoards(drive.provider);
  assert.deepEqual(await readCard(drive.provider, remote), { ...card, title: 'Trip' });
});

test('a card that is broken, or names a picture elsewhere, shows no picture', async () => {
  clearAssets();
  for (const [text, want] of [
    ['not json', null],
    ['{"title":5}', null],
    ['{"title":"A","thumb":"https://example.com/x.png"}', { title: 'A', thumb: null }],
    ['{"title":"A","thumb":"data:image/svg+xml;base64,AAAA"}', { title: 'A', thumb: null }],
  ]) {
    const drive = fakeStore();
    const { row } = await pushBoard(drive.provider, 'brd1', boardWith([]));
    // The read is kept by file id, which every fake Drive counts from 1.
    const id = await drive.provider.store.put(row.folder, 'card.json', new Blob([text]), null);
    const card = { id: `${id} ${text}`, name: 'card.json', modifiedTime: 'T' };
    drive.files.set(card.id, { ...drive.files.get(id), ...card });
    assert.deepEqual(await readCard(drive.provider, { boardId: 'brd1', folder: row.folder, modifiedTime: 'T', card }), want);
  }
});

test('the list of boards costs the same number of questions however many there are', async () => {
  clearAssets();
  const drive = fakeStore();
  for (const id of ['brd1', 'brd2', 'brd3']) await pushBoard(drive.provider, id, boardWith([]));
  let asked = 0;
  for (const name of ['folder', 'list', 'find']) {
    const real = drive.provider.store[name];
    drive.provider.store[name] = (...args) => { asked++; return real(...args); };
  }
  assert.deepEqual((await remoteBoards(drive.provider)).map(b => b.boardId), ['brd3', 'brd2', 'brd1']);
  assert.equal(asked, 3);
});

// ---------------------------------------------------------------------------
// Pulling
// ---------------------------------------------------------------------------

test('a pull brings back the board and registers the bytes it names', async () => {
  clearAssets();
  const drive = fakeStore();
  const a = await stubAsset('one');
  const b = await stubAsset('two');
  const pushed = await pushBoard(drive.provider, 'brd1', boardWith([a, b]));
  assert.ok(pushed.ok);

  // A different machine: same remote, nothing in the asset store.
  clearAssets();
  assert.equal(getAsset(a), undefined);

  const [remote] = await remoteBoards(drive.provider);
  assert.equal(remote.boardId, 'brd1');

  const { board, seen } = await pullBoard(drive.provider, remote);
  assert.equal(board.title, 'Synced board');
  assert.equal(board.items.length, 2);
  assert.ok(seen);
  // Without the extension nothing can draw the blob.
  assert.ok(getAsset(a));
  assert.equal(getAsset(a).ext, 'png');
  assert.equal(getAsset(a).mime, 'image/png');
  assert.equal(await getAsset(a).blob.text(), 'one');
});

test('a pull fetches four pictures at once, and one that fails stops the rest', async () => {
  clearAssets();
  const drive = fakeStore();
  const hashes = [];
  for (let i = 0; i < 12; i++) hashes.push(await stubAsset(`pic ${i}`));
  assert.ok((await pushBoard(drive.provider, 'brd1', boardWith(hashes))).ok);
  clearAssets();
  const [remote] = await remoteBoards(drive.provider);
  let now = 0, most = 0, asked = 0, failing = false;
  const real = drive.provider.store.fetch;
  drive.provider.store.fetch = async id => {
    asked++;
    most = Math.max(most, ++now);
    await new Promise(r => setTimeout(r, 2));
    now--;
    if (failing && drive.files.get(id).name !== 'board.json') throw new Error('offline');
    return real(id);
  };
  await pullBoard(drive.provider, remote);
  assert.equal(most, 4);
  assert.ok(hashes.every(h => getAsset(h)));

  clearAssets();
  [asked, failing] = [0, true];
  await assert.rejects(pullBoard(drive.provider, remote), /offline/);
  assert.equal(asked, 5, 'board.json and the four in flight');
});

test('a pull does not re-download bytes this browser already holds', async () => {
  clearAssets();
  const drive = fakeStore();
  const a = await stubAsset('one');
  const pushed = await pushBoard(drive.provider, 'brd1', boardWith([a]));
  assert.ok(pushed.ok);

  let fetched = 0;
  const realFetch = drive.provider.store.fetch;
  drive.provider.store.fetch = async id => { fetched++; return realFetch(id); };

  const [remote] = await remoteBoards(drive.provider);
  await pullBoard(drive.provider, remote);
  // board.json alone.
  assert.equal(fetched, 1);
});

test('a pull takes bytes off the outgoing board instead of fetching them', async () => {
  // The board swap empties the asset store before the pull; withFreshAssets()
  // hands the stash in as `reuse`.
  clearAssets();
  const drive = fakeStore();
  const a = await stubAsset('one');
  const b = await stubAsset('two');
  const pushed = await pushBoard(drive.provider, 'brd1', boardWith([a, b]));
  assert.ok(pushed.ok);

  // What withFreshAssets() would set aside.
  const stash = new Map([[a, getAsset(a)], [b, getAsset(b)]]);
  clearAssets();

  let fetched = 0;
  const realFetch = drive.provider.store.fetch;
  drive.provider.store.fetch = async id => { fetched++; return realFetch(id); };

  const [remote] = await remoteBoards(drive.provider);
  await pullBoard(drive.provider, remote, { reuse: stash });

  assert.equal(fetched, 1, 'only board.json should have been fetched');
  // Moved across with its extension.
  assert.equal(await getAsset(a).blob.text(), 'one');
  assert.equal(getAsset(b).ext, 'png');
});

test('a reused pull still fetches what the stash does not have', async () => {
  // A board sharing only some pictures with the one being closed.
  clearAssets();
  const drive = fakeStore();
  const a = await stubAsset('one');
  const b = await stubAsset('two');
  const pushed = await pushBoard(drive.provider, 'brd1', boardWith([a, b]));
  assert.ok(pushed.ok);

  const stash = new Map([[a, getAsset(a)]]);
  clearAssets();

  const [remote] = await remoteBoards(drive.provider);
  await pullBoard(drive.provider, remote, { reuse: stash });
  assert.equal(await getAsset(a).blob.text(), 'one', 'the shared one came from the stash');
  assert.equal(await getAsset(b).blob.text(), 'two', 'the other one was fetched');
});

test('a folder with no board in it is not a board', async () => {
  // What a push dying before its last step leaves.
  clearAssets();
  const drive = fakeStore();
  const root = await drive.provider.store.folder('mbrd', null);
  await drive.provider.store.folder('half-written', root);
  assert.deepEqual(await remoteBoards(drive.provider), []);
});

test('a missing asset in the cloud is a hole, not a refusal', async () => {
  // As unpackBoard does: the item keeps its hash and the board still opens.
  clearAssets();
  const drive = fakeStore();
  const a = await stubAsset('one');
  const pushed = await pushBoard(drive.provider, 'brd1', boardWith([a]));
  assert.ok(pushed.ok);
  for (const f of drive.files.values()) {
    if (f.name === `${a}.png`) drive.files.delete(f.id);
  }

  clearAssets();
  const [remote] = await remoteBoards(drive.provider);
  const { board } = await pullBoard(drive.provider, remote);
  assert.equal(board.items.length, 1);
  assert.equal(getAsset(a), undefined);
});

test('a cloud asset whose bytes do not match its name is a hole, not a picture', async () => {
  // Registered under a false hash, it would go into the next .mbrd, which
  // unpackBoard() then refuses whole.
  clearAssets();
  const drive = fakeStore();
  const a = await stubAsset('one');
  const pushed = await pushBoard(drive.provider, 'brd1', boardWith([a]));
  assert.ok(pushed.ok);
  for (const f of drive.files.values()) {
    if (f.name === `${a}.png`) drive.files.set(f.id, { ...f, blob: new Blob(['not one']) });
  }

  clearAssets();
  const [remote] = await remoteBoards(drive.provider);
  const warn = console.warn;
  console.warn = () => {};
  try {
    const { board } = await pullBoard(drive.provider, remote);
    assert.equal(board.items.length, 1);
    assert.equal(getAsset(a), undefined);
  } finally {
    console.warn = warn;
  }
});

// ---------------------------------------------------------------------------
// The row
// ---------------------------------------------------------------------------

test('an adopted board is filed against the folder it came out of', async () => {
  const remote = { boardId: 'brd1', folder: 'f9', modifiedTime: 'T' };
  const row = adoptedRow({ id: 'gdrive', label: 'Google Drive' }, remote, 'T');
  assert.equal(row.provider, 'gdrive');
  assert.equal(row.folder, 'f9');
  assert.equal(row.seen, 'T');
  // `file` is null: we never wrote this board.json; the next push lists it.
  assert.equal(row.file, null);
});

test('a provider that cannot sync says so rather than throwing a TypeError', async () => {
  const shareOnly = { id: 'gdrive', label: 'Google Drive' };
  await assert.rejects(
    () => pushBoard(shareOnly, 'brd1', boardWith([])),
    /Google Drive cannot keep boards in sync/,
  );
});

// A failed automatic push waits for a gesture: a reconnect or a Sync now must
// resume it, or the other machine opens a stale copy.
test('a stopped automatic push resumes after a sign-in it did not have', () => {
  const stop = { at: 100, signedIn: false };
  assert.equal(syncResumes(stop, 100, false), false, 'still signed out: stay stopped, and quiet');
  assert.equal(syncResumes(stop, 100, true), true, 'a reconnect is the gesture');
});

test('a stopped automatic push resumes after a push that landed', () => {
  const stop = { at: 100, signedIn: true };
  assert.equal(syncResumes(stop, 100, true), false, 'a conflict waits for a decision');
  assert.equal(syncResumes(stop, 200, true), true, 'Sync now wrote the row again');
  assert.equal(syncResumes({ at: null, signedIn: true }, 100, true), true);
});
