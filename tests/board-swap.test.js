// One board replacing another, and what must not happen to either on the way:
// the outgoing board's file renamed or written over, a blank written over a
// file that would not open, an import landing on the wrong board, a file
// changed on another computer overwritten. Driven through storage.ts with a
// fake shell whose disk is a Map. The tests run in order and share one folder.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openAsBlob } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { memoryStore, item } from './helpers.js';
import { fakeDesktop, tailOf, at, nameOf } from './fake-desktop.js';
import { setPlatform } from '../web/assets/js/platform/platform.ts';
import { setStoreBackend, idbSet } from '../web/assets/js/storage/idb.ts';
import { putLibraryBoard, libraryIndex } from '../web/assets/js/storage/library.ts';
import { packBoard, unpackBoard } from '../web/assets/js/storage/mbrd.ts';
import {
  adoptFolder, saveDocument, listBoards, switchBoard, openFile, newBoard, mergeBoardFile,
  onThisBoard, initStorage, restoreSession, currentBoardId, packForShare, saveBeforeLeaving,
} from '../web/assets/js/storage/storage.ts';
import { addFile, getAsset } from '../web/assets/js/storage/assets.ts';
import { loadBoard, board, markDirty, addItems, bus } from '../web/assets/js/state.ts';

const disk = new Map();
const shell = fakeDesktop(disk, { files: { tail: tailOf(disk) } });

async function packed(title, notes = []) {
  const items = notes.map((text, i) => item({ id: `n${i}`, type: 'note', meta: { text } }));
  return (await packBoard({ title, items })).blob;
}

const inFile = async path => (await unpackBoard(new File([disk.get(path)], nameOf(path)))).board;
/** The notes' words; a load gives a first line its heading mark. */
const notesIn = data => data.items.filter(i => i.type === 'note').map(i => i.meta.text.replace(/^# /, ''));
const note = text => addItems([{ type: 'note', meta: { text } }]);
const currentPath = async () => (await listBoards()).find(e => e.current)?.path;

before(async () => {
  setStoreBackend(memoryStore());
  setPlatform(shell);
  const real = globalThis.setInterval;
  globalThis.setInterval = () => 0;
  initStorage();
  globalThis.setInterval = real;
  const realTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (...args) => { const t = realTimeout(...args); t?.unref?.(); return t; };
  loadBoard({ title: 'First', items: [] });
  note('of the first');
  await adoptFolder();
});

after(() => { setPlatform(null); setStoreBackend(null); });

test('a row renamed while its board was closed renames that file, and not the board being left', async () => {
  disk.set(at('Second.mbrd'), await packed('Second', ['of the second']));
  await putLibraryBoard('brd-2', null, { title: 'Second, renamed', at: 5, path: at('Second.mbrd') });

  assert.equal(await switchBoard('brd-2'), true);
  await saveDocument();
  assert.ok(disk.has(at('First.mbrd')), 'the board left keeps its file and its name');
  assert.deepEqual(notesIn(await inFile(at('First.mbrd'))), ['of the first']);
  const path = await currentPath();
  assert.deepEqual(notesIn(await inFile(path)), ['of the second']);
  assert.equal((await inFile(path)).title, 'Second, renamed');
});

test('a write asked for while a board loads writes the new board to its own file', async () => {
  const second = await currentPath();
  const first = (await libraryIndex()).find(e => e.path === at('First.mbrd'));
  const real = shell.files.write;
  const wrote = [];
  shell.files.write = async (ref, blob) => { wrote.push(ref.path); return real(ref, blob); };
  // Fired the moment the outgoing board is being filed, and again as the next lands.
  const poke = () => { markDirty(); void saveDocument(); };
  bus.on('board:swap', poke);
  bus.on('board:load', poke);
  try {
    assert.equal(await switchBoard(first.id), true);
    await saveDocument();
  } finally {
    bus.off('board:swap', poke);
    bus.off('board:load', poke);
    shell.files.write = real;
  }
  assert.ok(wrote.length, 'something was written');
  assert.deepEqual(notesIn(await inFile(second)), ['of the second']);
  assert.deepEqual(notesIn(await inFile(at('First.mbrd'))), ['of the first']);
});

test('input is held from the filing to the end, and let go when an open fails', async () => {
  const said = [];
  const hear = on => said.push(on);
  bus.on('board:swap', hear);
  const was = board.title;
  assert.equal(await openFile(new File(['not a board'], 'Broken.mbrd')), false);
  assert.deepEqual(said, [true, false]);
  assert.equal(board.title, was, 'the board that was open is still there');
  assert.equal(await newBoard(), true);
  assert.deepEqual(said, [true, false, true, false]);
  bus.off('board:swap', hear);
});

test('two boards opened at once open one after the other, each in its own file', async () => {
  disk.set(at('A.mbrd'), await packed('A', ['a']));
  disk.set(at('B.mbrd'), await packed('B', ['b']));
  const open = name => shell.files.read({ name, path: at(name) }).then(f => openFile(f, { name, path: at(name) }));
  assert.deepEqual(await Promise.all([open('A.mbrd'), open('B.mbrd')]), [true, true]);
  assert.equal(board.title, 'B');
  assert.deepEqual(notesIn(await inFile(at('A.mbrd'))), ['a']);
  assert.deepEqual(notesIn(await inFile(at('B.mbrd'))), ['b']);
});

test('a double-click on the file that is open keeps the edits since', async () => {
  // Read by the shell before the edit below is written, as main.ts's deliver() does.
  const stale = await shell.files.read({ name: 'B.mbrd', path: at('B.mbrd') });
  note('just typed');
  assert.equal(await openFile(stale, { name: 'B.mbrd', path: at('B.mbrd') }), true);
  assert.deepEqual(notesIn(board), ['b', 'just typed']);
  assert.deepEqual(notesIn(await inFile(at('B.mbrd'))), ['b', 'just typed']);
});

test('what was being read when another board opened does not land on that one', async () => {
  const same = onThisBoard();
  assert.equal(await same(), true);
  const file = new File([await packed('Extra', ['extra'])], 'Extra.mbrd');
  const swap = newBoard();
  const merge = mergeBoardFile(file);
  assert.equal(await swap, true);
  assert.equal(await merge, false);
  assert.deepEqual(notesIn(board), []);
  assert.equal(await same(), false);
});

test('a file changed on another computer is left alone, and this board goes to a new one', async () => {
  const path = at('B.mbrd');
  assert.equal(await openFile(await shell.files.read({ name: 'B.mbrd', path }), { name: 'B.mbrd', path }), true);
  const before = await currentBoardId();
  const theirs = await packed('B', ['b', 'written on the other computer, and so longer']);
  disk.set(path, theirs);
  note('written here');
  assert.equal(await saveDocument(), true);
  assert.equal(disk.get(path), theirs, 'their file was not written');
  const mine = await currentPath();
  assert.notEqual(mine, path);
  assert.ok(notesIn(await inFile(mine)).includes('written here'));
  assert.notEqual(await currentBoardId(), before, 'and the old row still points at their file');
  assert.equal((await libraryIndex()).find(e => e.id === before).path, path);
  // Our own next writes are not somebody else's.
  note('again');
  assert.equal(await saveDocument(), true);
  assert.equal(await currentPath(), mine);
});

test('a dropped picture deleted from its folder is still in the board, before the save and after it', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mbrd-drop-'));
  const drop = async (name, text) => {
    await writeFile(join(dir, name), text);
    // A File that is a reference to the disk, as a drop hands over.
    const hash = await addFile(new File([await openAsBlob(join(dir, name))], name, { type: 'image/png' }));
    addItems([{ type: 'image', w: 100, h: 100, name, asset: { hash } }]);
    return hash;
  };
  const picture = async (blob, hash) => (await (async () => {
    const into = new Map();
    await unpackBoard(blob, { owned: true, into });
    return into.get(hash).blob;
  })()).text();
  shell.files.write = async (ref, blob) => { disk.set(ref.path, new Blob([await blob.arrayBuffer()])); };
  shell.files.folder.create = async (name, blob) => {
    disk.set(at(name), new Blob([await blob.arrayBuffer()]));
    return { name, path: at(name) };
  };
  try {
    assert.equal(await newBoard(), true);
    const early = await drop('early.png', 'gone before the save');
    await rm(join(dir, 'early.png'));
    assert.equal(await saveDocument(), true);
    assert.equal(await picture(disk.get(await currentPath()), early), 'gone before the save');

    const late = await drop('late.png', 'gone after it');
    assert.equal(await saveDocument(), true);
    assert.equal(getAsset(late).blob, getAsset(late).disk, 'saved, so the bytes are let go');
    await rm(join(dir, 'late.png'));
    assert.equal(await picture((await packForShare({ history: true })).blob, late), 'gone after it');
    assert.equal(await getAsset(late).blob.text(), 'gone after it', 'and what reads it next has it too');

    // And when the save after it has to leave the file that holds the bytes.
    const both = await drop('both.png', 'gone, and the board changed elsewhere');
    assert.equal(await saveDocument(), true);
    await rm(join(dir, 'both.png'));
    const theirs = await currentPath();
    disk.set(theirs, new Blob([disk.get(theirs), 'more']));
    note('mine');
    assert.equal(await saveDocument(), true, 'the board goes to a new file, picture and all');
    assert.equal(await picture(disk.get(await currentPath()), both), 'gone, and the board changed elsewhere');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('leaving says false only when the last changes are nowhere', async () => {
  const write = shell.files.write;
  assert.equal(await saveBeforeLeaving(), true, 'nothing waiting');
  shell.files.write = async () => { throw new Error('the disk is full'); };
  try {
    assert.equal(await saveBeforeLeaving(), true, 'still nothing waiting');
    note('typed before the close');
    assert.equal(await saveBeforeLeaving(), false);
  } finally {
    shell.files.write = write;
  }
  assert.equal(await saveBeforeLeaving(), true);
  assert.ok(notesIn(await inFile(await currentPath())).includes('typed before the close'));
});

test('a board that will not reopen is not written over by the blank one', async () => {
  const path = await currentPath();
  const damaged = new Blob(['half a file']);
  disk.set(path, damaged);
  await idbSet('kv', 'session', { file: path, view: null });
  // What a start is: nothing on screen, and the id of the last board kept.
  loadBoard({ title: 'Untitled board', items: [] });
  const was = await currentBoardId();
  assert.equal(await restoreSession(), false);
  assert.notEqual(await currentBoardId(), was, 'the blank board is off the row of the damaged one');
  assert.equal(disk.get(path), damaged);
});
