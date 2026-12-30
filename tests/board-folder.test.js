// The desktop's boards folder, driven through storage.ts with a fake shell
// whose disk is a Map. No board stays inside the app: the first start moves the
// packed boards into the folder, an empty board has no file, an edit reaches the
// file, a rename renames it, and the board list is the shelf plus the folder.
// The tests run in order and share one folder, as one run of the app would.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { memoryStore } from './helpers.js';
import { fakeDesktop, HOME, at, nameOf, tailOf } from './fake-desktop.js';
import { setPlatform } from '../web/assets/js/platform/platform.ts';
import { setStoreBackend } from '../web/assets/js/storage/idb.ts';
import { putLibraryBoard, getLibraryBoard, libraryIndex, removeLibraryBoard } from '../web/assets/js/storage/library.ts';
import { packBoard, unpackBoard } from '../web/assets/js/storage/mbrd.ts';
import {
  adoptFolder, newBoard, saveDocument, listBoards, deleteLibraryBoard, boardFolder,
  switchBoard, fileNameFor, changeBoardFolder, setPrompt, boardFileThumb, refreshBoardThumb, setBoardThumb,
  mayHideBoards, findOldBoards, ensureCurrentOnShelf, boardFacts, boardCardTypes,
} from '../web/assets/js/storage/storage.ts';
import { EXAMPLE_TITLE, exampleBoard } from '../web/assets/js/storage/example.ts';
import {
  loadBoard, board, markDirty, setTitle, isDirty, serializeBoard, addItems, defaultBoardTitle, leaveNotFoundBoard,
  setNoteContent,
} from '../web/assets/js/state.ts';

/** path -> Blob. What the shell's disk holds. */
const disk = new Map();
const trashed = [];

const shell = fakeDesktop(disk, {
  folder: { trash: async ref => { trashed.push(ref.path); disk.delete(ref.path); } },
  files: { pickSave: async suggested => ({ name: suggested, path: '/elsewhere/' + suggested }) },
});

/** A packed board with this title, as the shelf or a file holds one. */
async function packed(title) {
  const live = serializeBoard();
  loadBoard({ title, items: [] });
  const { blob } = await packBoard(serializeBoard());
  loadBoard(live);
  return blob;
}

const titleIn = async path => (await unpackBoard(new File([disk.get(path)], nameOf(path)))).board.title;
const row = async id => (await libraryIndex()).find(e => e.id === id);
const currentRow = async () => (await listBoards()).find(e => e.current);

before(() => {
  setStoreBackend(memoryStore());
  setPlatform(shell);
  loadBoard({ title: 'On screen', items: [{ id: 'n1', type: 'note', meta: { text: 'here' } }] });
  leaveNotFoundBoard();
});

after(() => { setPlatform(null); setStoreBackend(null); });

test('boards the shell cannot list come back through find, and a closed picker changes nothing', async () => {
  const folder = shell.files.folder;
  assert.equal(mayHideBoards(), false);
  assert.equal(await findOldBoards(), false, 'a shell with no find');
  folder.find = async () => null;
  assert.equal(await findOldBoards(), false, 'nothing picked');
  folder.find = async () => ({ found: 0, failed: 2 });
  assert.equal(await findOldBoards(), false, 'none could be read');
  folder.find = async () => ({ found: 1, failed: 0 });
  assert.equal(await findOldBoards(), true);
  folder.find = async () => { throw new Error('no picker'); };
  assert.equal(await findOldBoards(), false);
  delete folder.find;
});

test('the first start moves the packed boards into the folder, and gives the board on screen a file', async () => {
  await putLibraryBoard('brd-a', await packed('Summer'), { title: 'Summer', at: 5, thumb: 'data:a' });
  await putLibraryBoard('brd-b', await packed('Winter'), { title: 'Winter', at: 6 });

  await adoptFolder();
  assert.equal(boardFolder(), HOME);

  for (const [id, title] of [['brd-a', 'Summer'], ['brd-b', 'Winter']]) {
    const entry = await row(id);
    assert.equal(entry.path, at(title + '.mbrd'), `${title} points at its file`);
    assert.equal(await getLibraryBoard(id), null, `and ${title} keeps no copy inside the app`);
    assert.equal(await titleIn(entry.path), title, 'and the file is the board');
  }
  assert.equal((await row('brd-a')).thumb, 'data:a', 'the picture stays with the row');

  const mine = await currentRow();
  assert.equal(mine.path, at('On_screen.mbrd'), 'the board on screen is a file too');
  assert.equal(await titleIn(mine.path), 'On screen');
});

test('an empty board is not saved, and the first thing on it makes its file', async () => {
  const before = (await libraryIndex()).length;
  const files = disk.size;
  assert.equal(await newBoard(), true);
  markDirty();
  assert.equal(await saveDocument(), true);
  assert.equal(isDirty(), false, 'nothing is waiting to be saved');
  assert.equal(await newBoard(), true, 'left empty for another');
  await ensureCurrentOnShelf();
  assert.equal(disk.size, files);
  assert.equal((await libraryIndex()).length, before);

  addItems([{ type: 'fence', x: 0, y: 0, w: 300, h: 200 }]);
  assert.equal(await saveDocument(), true);
  const path = at(fileNameFor(board.title));
  assert.ok(disk.has(path), 'a fence is something');
  assert.equal((await libraryIndex()).length, before + 1);
  assert.equal((await currentRow()).path, path);

  // Emptied, bin and all, it goes on saving, or the fence would be back.
  const was = disk.get(path);
  board.items = [];
  markDirty();
  assert.equal(await saveDocument(), true);
  assert.notEqual(disk.get(path), was);
});

test('the example board is saved with the first thing added to it, under a new board\'s name', async () => {
  const back = (await currentRow()).id;
  const files = disk.size;
  assert.equal(await newBoard(exampleBoard()), true);
  board.items.find(i => i.id === 'ex-october').x += 50;
  markDirty();
  assert.equal(await saveDocument(), true);
  assert.equal(disk.size, files, 'its own cards moved about are not something new');
  assert.equal(board.title, EXAMPLE_TITLE);

  const [note] = addItems([{ type: 'note', meta: { text: '' } }]);
  assert.equal(await saveDocument(), true);
  assert.equal(disk.size, files, 'a note still being written may be discarded');
  assert.equal(board.title, EXAMPLE_TITLE);

  setNoteContent(note.id, undefined, 'mine');
  assert.equal(board.title, defaultBoardTitle());
  assert.equal(await saveDocument(), true);
  assert.equal(disk.size, files + 1);
  const { id, path } = await currentRow();
  assert.equal(await titleIn(path), defaultBoardTitle());

  await switchBoard(back);
  await deleteLibraryBoard(id, { file: path });
  trashed.length = 0;
});

test('an edit reaches the file, and the dirty mark comes off', async () => {
  const path = (await currentRow()).path;
  const was = disk.get(path);
  markDirty();
  assert.equal(await saveDocument(), true);
  assert.equal(isDirty(), false);
  assert.notEqual(disk.get(path), was, 'the file was written again');
});

test('a rename renames the file in the folder', async () => {
  const old = (await currentRow()).path;
  setTitle('Plans for May');
  markDirty();
  await saveDocument();
  assert.ok(disk.has(at('Plans_for_May.mbrd')), 'the file has the new name');
  assert.equal(disk.has(old), false, 'and not the old one as well');
  assert.equal((await currentRow()).path, at('Plans_for_May.mbrd'), 'the row follows it');
  assert.equal(await titleIn(at('Plans_for_May.mbrd')), 'Plans for May');
});

test('the list is the shelf and the folder together', async () => {
  disk.set(at('Dropped_in.mbrd'), await packed('Dropped in'));
  await putLibraryBoard('brd-x', null, { title: 'Away', at: 7, path: '/elsewhere/Away.mbrd' });
  disk.delete((await row('brd-b')).path);

  const list = await listBoards();
  const dropped = list.find(e => e.path === at('Dropped_in.mbrd'));
  assert.ok(dropped, 'a file put in the folder by hand is on the list');
  assert.ok(dropped.id.startsWith('file:'), 'under a file id, with no row yet');
  assert.equal(dropped.title, 'Dropped in');
  assert.equal(dropped.inFolder, true);

  assert.equal(list.some(e => e.id === 'brd-b'), false, 'a file deleted from the folder leaves the list');
  assert.equal(await row('brd-b'), undefined, 'and its row goes with it');

  const away = list.find(e => e.id === 'brd-x');
  assert.ok(away, 'a file elsewhere stays on the list, there or not');
  assert.equal(away.inFolder, false);
});

test('a file in the folder opens from the list, and is listed once', async () => {
  assert.equal(await switchBoard('file:' + at('Dropped_in.mbrd')), true);
  assert.equal(board.title, 'Dropped in');
  const rows = (await listBoards()).filter(e => e.path === at('Dropped_in.mbrd'));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].current, true);
  assert.ok(!rows[0].id.startsWith('file:'), 'it has a row of its own now');
});

test('a file another computer wrote is newer than its row, and one only online says so', async () => {
  const path = at('Synced.mbrd'), away = at('Away.mbrd');
  const picture = tag => 'data:image/webp;base64,' + Buffer.from(`RIFF0000WEBP${tag}`).toString('base64');
  const live = serializeBoard();
  loadBoard({ title: 'Synced', items: [] });
  disk.set(path, (await packBoard(serializeBoard(), { thumb: picture('new') })).blob);
  loadBoard(live);
  disk.set(away, new Blob(['x']));
  await putLibraryBoard('brd-s', null, { title: 'Synced', at: 100, thumb: picture('old'), path });

  const list = shell.files.folder.list;
  const stamp = when => {
    shell.files.folder.list = async () => {
      const { folder, files } = await list();
      return { folder, files: files.map(f => ({ ...f, at: f.path === path ? when : f.at, online: f.path === away })) };
    };
  };
  shell.files.tail = tailOf(disk);
  try {
    stamp(99);
    assert.equal((await listBoards()).find(e => e.id === 'brd-s').newer, false, 'our own write is not newer');
    stamp(200);
    const entries = await listBoards();
    const synced = entries.find(e => e.id === 'brd-s');
    assert.equal(synced.newer, true);
    assert.equal(synced.at, 200, 'dated by the file');
    assert.equal(entries.find(e => e.path === away).online, true);
    assert.ok(!synced.online);

    assert.equal(await boardFileThumb('brd-s', path, 200), picture('new'));
    assert.equal((await row('brd-s')).thumb, picture('new'), 'the row takes the newer picture');
  } finally {
    shell.files.folder.list = list;
    delete shell.files.tail;
    disk.delete(path);
    disk.delete(away);
    await removeLibraryBoard('brd-s');
  }
});

test('the list knows a board\'s size, date made and cards from parts of its file', async () => {
  const path = at('Facts.mbrd');
  const live = serializeBoard();
  loadBoard({ title: 'Facts', items: [{ id: 'f1', type: 'note', meta: { text: 'a' } }, { id: 'f2', type: 'fence' }] });
  const created = '2025-03-04T05:06:07.000Z';
  const { blob } = await packBoard(serializeBoard(), { created });
  loadBoard(live);
  disk.set(path, blob);
  let reads = 0;
  const tail = tailOf(disk);
  shell.files.tail = (ref, ...rest) => { if (rest[0]) reads++; return tail(ref, ...rest); };
  try {
    const entry = (await listBoards()).find(e => e.path === path);
    assert.deepEqual(await boardFacts(entry), { size: blob.size, made: Date.parse(created) });
    assert.deepEqual((await boardCardTypes(entry)).sort(), ['fence', 'note']);

    reads = 0;
    const away = { ...entry, online: true, size: 7 };
    assert.deepEqual(await boardFacts(away), { size: 7, made: 0 });
    assert.equal(await boardCardTypes(away), null);
    assert.equal((await boardFacts({ ...entry, at: 2, inFolder: false })).made, 0);
    assert.equal(reads, 0, 'reading one that is only online, or may be, would download it');

    disk.set(path, blob.slice(0, blob.size - 30));
    assert.equal((await boardFacts({ ...entry, at: 3 })).made, 0, 'a cut file has no date');
    assert.equal(await boardCardTypes(entry), null);
  } finally {
    delete shell.files.tail;
    disk.delete(path);
  }
});

test('a board only looked at gets a fresh picture on its row, and its file is left alone', async () => {
  const path = at('Looked.mbrd');
  const picture = tag => 'data:image/webp;base64,' + Buffer.from(`RIFF0000WEBP${tag}`).toString('base64');
  const back = (await currentRow()).id;
  const live = serializeBoard();
  loadBoard({ title: 'Looked', items: [] });
  disk.set(path, (await packBoard(serializeBoard(), { thumb: picture('half drawn') })).blob);
  loadBoard(live);
  await putLibraryBoard('brd-l', null, { title: 'Looked', at: 100, thumb: picture('half drawn'), path });
  setBoardThumb(async () => picture('whole'));
  try {
    assert.equal(await switchBoard('brd-l'), true);
    const file = disk.get(path);
    assert.equal(await refreshBoardThumb(), picture('whole'));
    assert.equal((await row('brd-l')).thumb, picture('whole'));
    assert.equal(disk.get(path), file, 'nothing written');
  } finally {
    setBoardThumb(null);
    await switchBoard(back);
    await deleteLibraryBoard('brd-l', { file: path });
    trashed.length = 0;
  }
});

test('another folder: the boards left behind stay on the list, and the ones moved keep their rows', async () => {
  const NEW = 'D:\\';
  const { list } = shell.files.folder;
  const before = await listBoards();
  let answer = 'keep', stuck = '';
  shell.files.folder.list = async () => ({
    folder: NEW, standard: HOME, folders: [NEW, HOME],
    files: [...disk.keys()].filter(p => p.startsWith(NEW) || p.startsWith(HOME + '/')).map(p => ({ name: nameOf(p), path: p, at: 1 })),
  });
  shell.files.folder.place = async () => true;
  shell.files.folder.bring = async ref => {
    if (ref.path === stuck) throw new Error('in use');
    const path = NEW + nameOf(ref.path);
    disk.set(path, disk.get(ref.path));
    disk.delete(ref.path);
    return { name: nameOf(path), path };
  };
  setPrompt(async () => answer);
  try {
    await changeBoardFolder(false);
    assert.equal(boardFolder(), NEW);
    const left = await listBoards();
    assert.deepEqual(left.map(e => e.path).sort(), before.map(e => e.path).sort(), 'nothing left the list');
    assert.ok(left.filter(e => e.path.startsWith(HOME)).every(e => e.inFolder), 'and they are still boards of ours');

    answer = 'go';
    stuck = at('Summer.mbrd');
    const mine = await currentRow();
    await changeBoardFolder(false);
    assert.equal((await currentRow()).path, NEW + nameOf(mine.path), 'the board on screen went with its file');
    assert.equal((await currentRow()).at, mine.at, 'and is no newer for it');
    assert.equal((await row('brd-a')).path, stuck, 'one that would not move keeps its place');
    assert.equal((await listBoards()).length, before.length);
    markDirty();
    assert.equal(await saveDocument(), true);
    assert.equal(disk.has(mine.path), false, 'a save goes to the new file, not the old one');
  } finally {
    setPrompt(null);
    delete shell.files.folder.place;
    delete shell.files.folder.bring;
    shell.files.folder.list = list;
  }
});

test('the cross moves a folder board to the bin, and only takes a file elsewhere off the list', async () => {
  assert.equal(await deleteLibraryBoard('brd-a', { file: at('Summer.mbrd') }), true);
  assert.deepEqual(trashed, [at('Summer.mbrd')]);
  assert.equal(await row('brd-a'), undefined);

  assert.equal(await deleteLibraryBoard('brd-x'), true);
  assert.equal(await row('brd-x'), undefined);
  assert.deepEqual(trashed, [at('Summer.mbrd')], 'the file elsewhere was not touched');
});
