// Transfer all to app: the file the website makes (storage/transfer.ts), and an app
// bringing it in (bringTransfer(), storage/storage.ts) with a disk that is a Map.
// What must hold: every board becomes a file of its own, nothing there is written
// over, the same file twice brings nothing twice, one bad board stops no other, and
// a build that does not know the file refuses it with "update mbrd".
// The tests run in order and share one app, as one run of it would.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { memoryStore } from './helpers.js';
import { fakeDesktop, at, nameOf } from './fake-desktop.js';
import { setPlatform } from '../web/assets/js/platform/platform.ts';
import { setStoreBackend } from '../web/assets/js/storage/idb.ts';
import { libraryIndex, putLibraryBoard } from '../web/assets/js/storage/library.ts';
import { looksLikeMbrd, packBoard, unpackBoard } from '../web/assets/js/storage/mbrd.ts';
import {
  addCutout, addCutGroup, bringCutouts, cutoutPicture, cutoutsToMove, loadCutouts, removeCutouts,
} from '../web/assets/js/storage/cutouts.ts';
import { writeZip } from '../web/assets/js/storage/zip.ts';
import { TRANSFER_EXT, boardPrint, inParts,isTransfer, packTransfer, readTransfer } from '../web/assets/js/storage/transfer.ts';
import {
  adoptFolder, initStorage, listBoards, mergeBoardFile, openFile, setPrompt,
} from '../web/assets/js/storage/storage.ts';
import { loadBoard, board, serializeBoard, addItems } from '../web/assets/js/state.ts';

const disk = new Map();
const trashed = [];
let restarts = 0;
const shell = {
  ...fakeDesktop(disk, { folder: { trash: async ref => { trashed.push(ref.path); disk.delete(ref.path); } } }),
  relaunch() { restarts++; },
};

/** A packed board of this title with one note in it. */
async function packed(title, text = title) {
  const live = serializeBoard();
  loadBoard({ title, items: [{ id: 'n1', type: 'note', x: 0, y: 0, w: 160, h: 160, meta: { text } }] });
  const { blob } = await packBoard(serializeBoard());
  loadBoard(live);
  return blob;
}
const moved = async (id, title, text) => ({ id, title, at: 1000, thumb: 'data:image/png;base64,AA', blob: await packed(title, text) });
const none = { open: null, cuts: null, settings: {} };
const fileOf = (blob, name = 'mbrd transfer' + TRANSFER_EXT) => new File([blob], name);
const boardFiles = () => [...disk.keys()].map(nameOf).sort();
const textIn = async path => (await unpackBoard(new File([disk.get(path)], nameOf(path)))).board.items[0].meta.text.replace('# ', '');

const prefs = new Map();
let answers = [];
const asked = [];
before(async () => {
  globalThis.localStorage = { getItem: k => prefs.get(k) ?? null, setItem: (k, v) => { prefs.set(k, v); }, removeItem: k => { prefs.delete(k); } };
  setStoreBackend(memoryStore());
  setPlatform(shell);
  setPrompt(async question => { asked.push(question); return answers.shift() ?? 'go'; });
  loadBoard({ title: 'Kitchen', items: [{ id: 'k', type: 'note', x: 0, y: 0, w: 160, h: 160, meta: { text: 'the app’s own' } }] });
  await adoptFolder();
  // The autosave tick would hold the runner open; nothing here wants it.
  const { setInterval: every } = globalThis;
  globalThis.setInterval = () => 0;
  initStorage();
  globalThis.setInterval = every;
  // Nor the wait between two autosaves.
  const { setTimeout: later } = globalThis;
  globalThis.setTimeout = (...args) => { const t = later(...args); t.unref?.(); return t; };
});
after(() => { setPlatform(null); setStoreBackend(null); delete globalThis.localStorage; });

test('boards that do not fit go into more files, and a large one has its own', () => {
  const sized = sizes => sizes.map(size => ({ blob: { size } }));
  const shape = (sizes, first) => inParts(sized(sizes), first, 100).map(part => part.map(b => b.blob.size));
  assert.deepEqual(shape([40, 50, 20, 300, 10]), [[40, 50], [20], [300], [10]]);
  assert.deepEqual(shape([40], 70), [[], [40]], 'the first file has the cut-outs in it');
  assert.deepEqual(shape([]), [[]], 'and there is one for the settings with no board at all');
});

test('a build that does not know the file refuses it with "update mbrd"', async () => {
  const blob = await packTransfer({ ...none, boards: [await moved('a', 'A')] });
  assert.equal(await isTransfer(blob), true);
  assert.equal(await isTransfer(await packed('A')), false);
  assert.equal(await isTransfer(new Blob(['not a zip at all, only some words'])), false);
  // unpackBoard() is what every released build opens a .mbrd with.
  await assert.rejects(unpackBoard(blob), /transfer.*update mbrd/);
});

test('every app’s way in spells the ending as the website writes it', () => {
  const android = '../mobile/android/app/src/main/';
  for (const file of [
    '../desktop/argv.mts', '../desktop/files.ts', '../desktop/installer.nsh', '../desktop/electron-builder.yml',
    android + 'AndroidManifest.xml', android + 'java/com/valjdakosta/mbrd/MbrdNames.java',
  ]) {
    // argv.mts has the two endings in one pattern.
    const text = readFileSync(new URL(file, import.meta.url), 'utf8').replace('mbrd(?:_trnsfr)?', 'mbrd_trnsfr');
    const code = text.split('\n').filter(l => !/^\s*(?:\/\/|\/?\*|;|#)/.test(l)).join('\n');
    assert.ok(code.includes(TRANSFER_EXT.slice(1)), `${file} does not take ${TRANSFER_EXT}`);
  }
});

test('a board with a TV on it is the same board at the next save', async () => {
  const live = serializeBoard();
  loadBoard({ title: 'TV', items: [{ id: '__tv__', type: 'tv', x: 5, y: 0, w: 160, h: 160, meta: {} }] });
  const print = async at => {
    const doc = serializeBoard();
    assert.ok(doc.items[0].meta.at > 0, 'the stamp this is about');
    doc.items[0].meta.at = at;
    return boardPrint((await packBoard(doc)).blob);
  };
  assert.equal(await print(1), await print(2));
  loadBoard(live);
});

let kitchen;
test('every board comes in as a file of its own, and a taken name is not written over', async () => {
  kitchen = await moved('web-1', 'Kitchen', 'the website’s');
  const blob = await packTransfer({ ...none, open: 'web-2', boards: [kitchen, await moved('web-2', 'Garden')] });
  assert.equal(await openFile(fileOf(blob)), true);
  assert.deepEqual(boardFiles(), ['Garden.mbrd', 'Kitchen.mbrd', 'Kitchen_(2).mbrd']);
  assert.equal(await textIn(at('Kitchen.mbrd')), 'the app’s own');
  assert.equal(await textIn(at('Kitchen_(2).mbrd')), 'the website’s');
  const row = (await libraryIndex()).find(e => e.id === 'web-1');
  assert.equal(row.at, 1000, 'with the date it had');
  const { list } = shell.files.folder;
  // The disk says the file is from just now, which is only when it was brought in.
  const now = Date.now() - 1000;
  shell.files.folder.list = async () => {
    const found = await list();
    return { ...found, files: found.files.map(f => ({ ...f, at: now })) };
  };
  const listed = (await listBoards()).find(e => e.id === 'web-1');
  shell.files.folder.list = list;
  assert.deepEqual([listed.at, listed.newer], [1000, false], 'in the list as well');
  assert.match(row.thumb, /^data:image\/png/);
  assert.equal(board.title, 'Garden', 'the board that was on screen there is on screen here');
  assert.equal(restarts, 0, 'no settings came, so nothing restarts');
});

test('the same file twice brings nothing twice, and a board changed since comes in beside the first', async () => {
  const same = await packTransfer({ ...none, boards: [kitchen] });
  const was = boardFiles();
  assert.equal(await openFile(fileOf(same)), true);
  assert.deepEqual(boardFiles(), was);
  const later = await packTransfer({ ...none, boards: [await moved('web-1', 'Kitchen', 'changed since')] });
  await openFile(fileOf(later));
  assert.deepEqual(boardFiles().filter(n => !was.includes(n)), ['Kitchen_(3).mbrd']);
  assert.equal(await textIn(at('Kitchen_(2).mbrd')), 'the website’s');
  // One thrown away in the app is wanted back when the file is opened again.
  disk.delete(at('Kitchen_(3).mbrd'));
  await openFile(fileOf(later));
  assert.equal(await textIn(at('Kitchen_(3).mbrd')), 'changed since');
});

test('a damaged board is named, and the ones round it come in', async () => {
  const blob = await packTransfer({ ...none, boards: [
    await moved('ok-1', 'Before'), { ...await moved('bad', 'Broken'), blob: new Blob(['no board here, only words']) }, await moved('ok-2', 'After'),
  ] });
  asked.length = 0;
  const path = at('mbrd_transfer.mbrd');
  disk.set(path, blob);
  assert.equal(await openFile(fileOf(blob), { name: 'mbrd_transfer.mbrd', path }), true);
  assert.ok(disk.has(at('Before.mbrd')) && disk.has(at('After.mbrd')) && !disk.has(at('Broken.mbrd')));
  assert.match(asked.at(-1).title, /1 board did not come over/);
  assert.match(asked.at(-1).body, /Broken/);
  assert.deepEqual(trashed, [], 'and the file stays, since it was not all brought in');
});

test('a transfer in the boards folder is put away once it is in, and one elsewhere is left', async () => {
  const blob = await packTransfer({ ...none, boards: [await moved('t-1', 'Tidy')] });
  const path = at('mbrd_transfer.mbrd');
  await openFile(fileOf(blob), { name: 'mbrd_transfer.mbrd', path: '/home/k/Downloads/mbrd_transfer.mbrd' });
  assert.deepEqual(trashed, []);
  await openFile(fileOf(blob), { name: 'mbrd_transfer.mbrd', path });
  assert.deepEqual(trashed, [path]);
});

test('a file cut short, and one from a newer build, bring nothing in', async () => {
  const blob = await packTransfer({ ...none, boards: [await moved('c-1', 'Cut')] });
  const was = boardFiles();
  assert.equal(await openFile(fileOf(blob.slice(0, blob.size - 200))), false);
  const doc = v => writeZip([
    { name: 'manifest.json', data: new TextEncoder().encode(JSON.stringify({ format: 'mbrd', requires: ['transfer'] })) },
    { name: 'transfer.json', data: new TextEncoder().encode(v) },
  ]);
  assert.equal(await openFile(fileOf(await doc('{"v":2,"boards":[]}'))), false);
  assert.equal(await openFile(fileOf(await doc('nonsense'))), false);
  assert.deepEqual(boardFiles(), was);
});

test('what the file says is held to a shape', async () => {
  const enc = v => new TextEncoder().encode(JSON.stringify(v));
  const blob = await writeZip([
    { name: 'manifest.json', data: enc({ format: 'mbrd', requires: ['transfer'] }) },
    { name: 'transfer.json', data: enc({
      v: 1, settings: { 'mbrd.quality': 'full', 'mbrd.pen': 7, 'mbrd.vision': 'x', other: 'y' },
      boards: [{ id: '../../up', title: 4, at: 'soon', thumb: 'https://example.com/a.png', file: 'board.json' }, 'no'],
    }) },
  ]);
  const read = await readTransfer(blob);
  assert.deepEqual(read.settings, { 'mbrd.vision': 'x' });
  assert.equal(read.boards.length, 1);
  const [{ id, title, thumb, blob: bytes }] = read.boards;
  assert.deepEqual({ id, title, thumb, bytes }, { id: '', title: '', thumb: null, bytes: null });
});

test('cut-outs join the ones here, by group, without the ones deleted here', async () => {
  const pic = text => new Blob([text], { type: 'image/webp' });
  const cut = (text, more = {}) => ({ blob: pic(text), small: pic('small ' + text), ...more });
  // The website's box, read out of a store of its own.
  setStoreBackend(memoryStore());
  const theirGroup = await addCutGroup('Leaves');
  const gone = await addCutout(cut('gone'));
  const kept = await addCutout(cut('kept', { photo: { blob: pic('photo'), x: 3, y: 4 } }), theirGroup);
  const cuts = await cutoutsToMove();
  const file = await packTransfer({ ...none, boards: [], cuts });

  setStoreBackend(memoryStore());
  const mine = await addCutout(cut('mine'));
  await addCutGroup('Leaves');
  await addCutout(cut('gone'));
  await removeCutouts([gone]);
  const read = (await readTransfer(file)).cuts;
  assert.equal(await bringCutouts(read.box, read.pictures), 1);
  assert.equal(await bringCutouts(read.box, read.pictures), 0, 'and not twice');
  const { list, groups } = await loadCutouts();
  assert.deepEqual(list.map(c => c.id), [mine, kept]);
  assert.equal(groups.length, 1);
  assert.equal(list[1].group, groups[0].id);
  assert.equal(await (await cutoutPicture(list[1].photo.id)).text(), 'photo');
  // A picture under another's name is not that picture.
  const swapped = new Map([...read.pictures].map(([key]) => [key, pic('something else')]));
  setStoreBackend(memoryStore());
  assert.equal(await bringCutouts(read.box, swapped), 0);
});

// Last but one: it freezes the preferences.
test('the settings are taken with a restart, or kept', async () => {
  const blob = await packTransfer({ ...none, boards: [], settings: { 'mbrd.vision': 'deutan' } });
  answers = ['cancel'];
  assert.equal(await openFile(fileOf(blob)), false);
  answers = ['keep'];
  await openFile(fileOf(blob));
  assert.equal(prefs.has('mbrd.vision'), false);
  assert.equal(restarts, 0);
  // Dropped on the board: a transfer is never offered as a merge.
  await mergeBoardFile(fileOf(blob));
  assert.equal(prefs.get('mbrd.vision'), 'deutan');
  assert.equal(restarts, 1);
});

test('the website packs its shelf and the board on screen, and does not open the file itself', async () => {
  // The page as it is there: this file's storage.ts has a boards folder already.
  const web = await import('../web/assets/js/storage/storage.ts?web');
  setPlatform(null);
  setStoreBackend(memoryStore());
  const saved = [];
  const { createObjectURL } = URL;
  URL.createObjectURL = blob => { saved.push(blob); return 'blob:test'; };
  const link = { click() {} };
  globalThis.document = { createElement: () => link };
  try {
    await putLibraryBoard('shelf-1', await packed('Shelved'), { title: 'Shelved', at: 5 });
    loadBoard({ title: 'Here now', items: [] });
    addItems([{ type: 'note', name: 'n', meta: { text: 'here now' } }]);
    prefs.clear();
    prefs.set('mbrd.vision', 'deutan');
    prefs.set('mbrd.quality', 'low');
    assert.equal(await web.transferAll(), true);
    assert.equal(saved.length, 1);
    assert.match(link.download, /^mbrd transfer \d{4}-\d\d-\d\d\.mbrd_trnsfr$/);
    // No type either: that is how a file dropped on the app from Explorer arrives.
    assert.equal(looksLikeMbrd(new File([saved[0]], link.download)), true);
    const read = await readTransfer(saved[0]);
    assert.deepEqual(read.boards.map(b => b.title), ['Here now', 'Shelved']);
    assert.equal(read.open, read.boards[0].id);
    assert.deepEqual(read.settings, { 'mbrd.vision': 'deutan' }, 'quality is the device’s');
    assert.equal(await web.openFile(fileOf(saved[0])), false);
    assert.equal(board.title, 'Here now');
  } finally {
    URL.createObjectURL = createObjectURL;
    delete globalThis.document;
  }
});
