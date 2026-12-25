// Saves append, leaving dead bytes; compactDocument() rewrites the file once
// enough is dead. Uses a fake shell with a Map for a disk.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { memoryStore, item, bytes, realHash } from './helpers.js';
import { fakeDesktop, appendTo, tailOf, nameOf } from './fake-desktop.js';
import { setPlatform } from '../web/assets/js/platform/platform.ts';
import { setStoreBackend } from '../web/assets/js/storage/idb.ts';
import { putAsset } from '../web/assets/js/storage/assets.ts';
import { unpackBoard } from '../web/assets/js/storage/mbrd.ts';
import { layoutFromTail, deadBytes, writeZipLayout, appendZip } from '../web/assets/js/storage/zip.ts';
import {
  adoptFolder, saveDocument, compactDocument, worthCompacting, listBoards,
} from '../web/assets/js/storage/storage.ts';
import { loadBoard, markDirty, isDirty } from '../web/assets/js/state.ts';

const MB = 1024 * 1024;

/** path -> Blob. What the shell's disk holds. */
const disk = new Map();
const shell = fakeDesktop(disk, { files: { append: appendTo(disk), tail: tailOf(disk) } });

/** A picture of `n` bytes in the asset store, as an import files one. */
async function picture(n, seed) {
  const data = bytes(n, seed);
  const id = await realHash(data);
  putAsset(id, new Blob([data], { type: 'image/png' }), { ext: 'png', mime: 'image/png', name: `p${seed}.png` });
  return id;
}

const image = (id, hash) => item({ id, type: 'image', asset: { hash, embedded: true } });

/** The file on screen, and how much of it is dead. */
async function onDisk() {
  const path = (await listBoards()).find(e => e.current).path;
  const file = disk.get(path);
  const layout = layoutFromTail(new Uint8Array(await file.arrayBuffer()), file.size);
  return { path, file, size: file.size, dead: deadBytes(layout) };
}

before(() => {
  setStoreBackend(memoryStore());
  setPlatform(shell);
});

after(() => { setPlatform(null); setStoreBackend(null); });

test('dead bytes read from a file agree with what the append that left them counted', async () => {
  const one = [{ name: 'a.txt', data: bytes(3000, 1) }, { name: 'b.txt', data: bytes(2000, 2) }];
  const { blob, layout } = await writeZipLayout(one);
  assert.equal(deadBytes(layout), 0);
  const { tail, layout: after, waste } = await appendZip([{ name: 'a.txt', data: bytes(3000, 3) }], layout, () => false);
  assert.ok(waste > 5000, 'both old entries and the old directory are dead');
  assert.equal(deadBytes(after), waste);
  const file = new Blob([blob, tail]);
  const read = layoutFromTail(new Uint8Array(await file.arrayBuffer()), file.size);
  assert.equal(deadBytes(read), waste, 'and so does the directory read back from the file');
});

test('dead bytes are worth a whole write at a fifth of the file, or at 64 MB', () => {
  assert.equal(worthCompacting(3 * MB, 10 * MB), false, 'under 4 MB is never worth it');
  assert.equal(worthCompacting(5 * MB, 20 * MB), true, 'a quarter of the file is');
  assert.equal(worthCompacting(5 * MB, 30 * MB), false, 'a sixth is not');
  assert.equal(worthCompacting(64 * MB, 2000 * MB), true, 'and 64 MB always is');
});

test('a picture taken off the board stays in its file until a quiet moment drops it', async () => {
  const keep = await picture(8 * MB, 1);
  const drop = await picture(5 * MB, 2);
  loadBoard({ title: 'Quiet', items: [image('a', keep), image('b', drop)] });
  await adoptFolder();
  const first = await onDisk();
  assert.ok(first.dead < 1024, 'a new file is all live');

  loadBoard({ title: 'Quiet', items: [image('a', keep)] });
  markDirty();
  assert.equal(await saveDocument(), true);
  const appended = await onDisk();
  assert.ok(appended.size > first.size, 'the save appended rather than rewrote');
  assert.ok(appended.dead >= 5 * MB, 'and the dropped picture is dead bytes in it');

  assert.equal(await compactDocument(), true);
  const compacted = await onDisk();
  assert.ok(compacted.size < first.size - 4 * MB, 'the file lost the picture');
  assert.ok(compacted.dead < 1024, 'and nothing in it is dead');
  assert.equal(isDirty(), false);
  const { board } = await unpackBoard(new File([compacted.file], nameOf(compacted.path)));
  assert.deepEqual(board.items.map(i => i.asset?.hash), [keep], 'the board is all still there');

  assert.equal(await compactDocument(), false, 'a second quiet moment finds nothing to do');
  assert.equal(disk.get(compacted.path), compacted.file, 'and does not write');
});
