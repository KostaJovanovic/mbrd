// Photographs that land before they are read (import/fill.ts). No stand-in id
// may ever be written down: a .mbrd naming one is refused as damaged.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { jpegExif, takenAt } from '../web/assets/js/image-header.ts';
import { resetConsent, setRiskPrompt } from '../web/assets/js/consent.ts';
import { importFiles, MAX_FILES } from '../web/assets/js/import/drop.ts';
import { quickPhotos } from '../web/assets/js/import/fill.ts';
import {
  clearAssets, forgetAssets, getAsset, heldPreview, holdFile, holding, putAsset, realIds, settleFile,
} from '../web/assets/js/storage/assets.ts';
import { packBoard, unpackBoard } from '../web/assets/js/storage/mbrd.ts';
import {
  addItems, board, byId, childOf, copyItems, emptyTrash, enterBoard, fillHeld, fillRecorded, leaveBoard,
  newChildBoard, pasteItems, redo, removeItems, serializeBoard, setAssetPurge, undo,
} from '../web/assets/js/state.ts';
import { docFingerprint } from '../web/assets/js/timeline.ts';
import { item, realHash } from './helpers.js';
import { fresh, photo } from './state-fixtures.js';

beforeEach(() => { fresh(); clearAssets(); });
// As main.ts wires it.
setAssetPurge(forgetAssets);

const u16 = (n, le) => (le ? [n & 255, n >> 8] : [n >> 8, n & 255]);
const u32 = (n, le) => (le ? [...u16(n & 0xffff, le), ...u16(n >>> 16, le)] : [...u16(n >>> 16, le), ...u16(n & 0xffff, le)]);

/** A JPEG header: EXIF with a turn and a small copy, then its size. */
function jpeg({ le = true, turn = 6, at = 56, len = 6, count = 1, w = 600, h = 400 } = {}) {
  const tag = (id, type, value) => [...u16(id, le), ...u16(type, le), ...u32(1, le), ...(type === 3 ? [...u16(value, le), 0, 0] : u32(value, le))];
  const tiff = [
    ...(le ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42, le), ...u32(8, le),
    ...u16(count, le), ...tag(0x0112, 3, turn), ...u32(26, le),
    ...u16(2, le), ...tag(0x0201, 4, at), ...tag(0x0202, 4, len), ...u32(0, le),
    0xff, 0xd8, 1, 2, 0xff, 0xd9,
  ];
  const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, ...u16(body.length + 2, false), ...body,
    0xff, 0xc0, 0, 17, 8, ...u16(h, false), ...u16(w, false), 3, ...new Array(9).fill(0), 0xff, 0xda, 0, 2]);
}

test('the turn and the small copy are read, whichever way the numbers are written', () => {
  for (const le of [true, false]) {
    const b = jpeg({ le });
    const exif = jpegExif(b);
    assert.equal(exif.turn, 6);
    assert.equal(b[exif.turnAt], 6, 'the byte a decoder is told "no turn" through');
    assert.deepEqual([...b.slice(exif.preview.at, exif.preview.at + exif.preview.len)], [0xff, 0xd8, 1, 2, 0xff, 0xd9]);
  }
});

test('a header that lies about itself gives up, and never reads outside its block', () => {
  assert.equal(jpegExif(jpeg({ at: 0xfffffff0 })).preview, null);
  assert.equal(jpegExif(jpeg({ len: 0x7fffffff })).preview, null);
  assert.equal(jpegExif(jpeg({ at: 12 })).preview, null, 'not a picture where it points');
  assert.equal(jpegExif(jpeg({ turn: 9 })), null, 'no such turn');
  // A directory of more entries than the block holds is one that says nothing.
  assert.deepEqual(jpegExif(jpeg({ count: 60000 })), { turn: 1, turnAt: 0, preview: null });
  const whole = jpeg();
  for (let n = 0; n < whole.length; n++) assert.doesNotThrow(() => jpegExif(whole.slice(0, n)), `cut at ${n}`);
  assert.equal(jpegExif(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), null);
});

/** EXIF that says only when: the main directory points at a second, that one at the text. */
function dated(text, { le = true, sub = 26, at = 44 } = {}) {
  const tag = (id, type, count, value) => [...u16(id, le), ...u16(type, le), ...u32(count, le), ...u32(value, le)];
  return new Uint8Array([
    ...(le ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42, le), ...u32(8, le),
    ...u16(1, le), ...tag(0x8769, 4, 1, sub), ...u32(0, le),
    ...u16(1, le), ...tag(0x9003, 2, 20, at), ...u32(0, le),
    ...new TextEncoder().encode(text), 0,
  ]);
}
const inExif = tiff => new Uint8Array([0xff, 0xd8, 0xff, 0xe1, ...u16(tiff.length + 8, false), 0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]);

test('the day a photo was taken is read, and a header that lies about it says nothing', () => {
  const when = new Date(2019, 6, 4, 18, 30, 5).getTime();
  for (const le of [true, false]) {
    const tiff = dated('2019:07:04 18:30:05', { le });
    assert.equal(takenAt(tiff), when, 'a RAW, which starts with it');
    assert.equal(takenAt(inExif(tiff)), when);
    // A HEIC keeps the same mark further in.
    assert.equal(takenAt(new Uint8Array([...new Array(300).fill(7), ...inExif(tiff)])), when);
  }
  for (const text of ['0000:00:00 00:00:00', 'last summer, I think', '']) assert.equal(takenAt(inExif(dated(text))), 0, text);
  for (const at of [0, 4, 60, 0xfffffff0]) assert.equal(takenAt(dated('2019:07:04 18:30:05', { at })), 0, `at ${at}`);
  assert.equal(takenAt(dated('2019:07:04 18:30:05', { sub: 0xfffffff0 })), 0);
  const whole = inExif(dated('2019:07:04 18:30:05'));
  for (let n = 0; n < whole.length - 1; n++) assert.equal(takenAt(whole.slice(0, n)), 0, `cut at ${n}`);
});

const file = (name, bytes, type = 'image/jpeg') => new File([bytes], name, { type });

test('a drop of many photographs can land unread, a few cannot', async () => {
  const many = Array.from({ length: 8 }, (_, i) => file(`${i}.jpg`, jpeg()));
  const odd = [file('a.png', new Uint8Array(40), 'image/png'), file('b.jpg', new Uint8Array(40)), file('c.jpg', jpeg({ turn: 9 }))];
  const quick = await quickPhotos([...many, ...odd]);
  assert.deepEqual([...quick.keys()].map(f => f.name), many.map(f => f.name));
  assert.deepEqual([quick.get(many[0]).w, quick.get(many[0]).h], [400, 600], 'the way up it is seen');
  assert.equal((await quickPhotos(many.slice(0, 6))).size, 0);
});

test('a drop over the count is asked about once, though its photographs land apart from the rest', async () => {
  const asked = [];
  setRiskPrompt(async opts => { asked.push(opts.body); return 'go'; });
  globalThis.createImageBitmap = () => Promise.reject(new Error('no pictures here'));
  try {
    const photos = Array.from({ length: MAX_FILES + 1 }, (_, i) => file(`${i}.jpg`, jpeg()));
    await importFiles([...photos, file('a.txt', 'words', 'text/plain')], { x: 0, y: 0 });
  } finally {
    setRiskPrompt(null);
    resetConsent();
  }
  assert.equal(asked.length, 1, asked.join('\n'));
  assert.equal(board.items.length, MAX_FILES + 2);
});

const held = name => { const f = file(name, new Uint8Array([1, 2, 3])); return { f, id: holdFile(f) }; };

/** The last file of a drop has been read, as fillPhotos() reports it. */
const read = (id, hash, ...rest) => { settleFile(id, hash); fillHeld(id, hash, ...rest); fillRecorded(); };
const standIn = value => /0{24}[0-9a-f]{40}/.test(JSON.stringify(value));

test('a held card is filled in where it is, in the bin, and off an undo', () => {
  const { id } = held('a.jpg');
  const added = addItems([photo({ asset: { hash: id } }), photo({ asset: { hash: id } }), photo({ asset: { hash: id } })]);
  removeItems([added[1].id]);
  undo(); undo();
  assert.equal(board.items.length, 0);
  const real = 'ab'.repeat(32);
  read(id, real, { thumb: 'cd'.repeat(32) });
  redo();
  assert.equal(board.items.length, 3);
  for (const it of board.items) {
    assert.equal(getAsset(it.asset.hash), getAsset(real));
    assert.equal(it.meta.thumb, 'cd'.repeat(32));
  }
});

test('one that could not be read or drawn is a named card', () => {
  const a = held('a.jpg').id, b = held('b.jpg').id;
  const [x, y] = addItems([photo({ asset: { hash: a } }), photo({ asset: { hash: b } })]);
  // One away in an undone step while its file fails, which is where it stayed.
  const c = held('c.jpg').id;
  const [z] = addItems([photo({ asset: { hash: c } })]);
  undo();
  read(c, null, {});
  read(a, null, {});
  read(b, 'ef'.repeat(32), {}, false);
  redo();
  assert.deepEqual([byId(x.id).type, byId(x.id).asset], ['generic', null]);
  assert.deepEqual([byId(y.id).type, byId(y.id).asset.hash], ['generic', 'ef'.repeat(32)]);
  assert.deepEqual([byId(z.id).type, byId(z.id).asset], ['generic', null]);
  assert.equal(standIn(serializeBoard()), false);
});

test('no stand-in stays in the history, another board or the clipboard', async () => {
  const bytes = new Uint8Array([7, 8, 9]);
  const f = file('a.jpg', bytes), id = holdFile(f);
  const child = childOf(newChildBoard({ x: 900, y: 0 }));
  const [a, b] = addItems([photo({ name: 'a.jpg', asset: { hash: id } }), photo({ name: 'b.jpg', asset: { hash: id } })]);
  removeItems([b.id]);
  copyItems([a.id]);
  // Read while a board inside this one is on screen.
  assert.ok(enterBoard(child));
  const real = await realHash(bytes);
  putAsset(real, f, { ext: 'jpg', mime: 'image/jpeg', name: 'a.jpg' });
  read(id, real, { thumb: real });
  const inside = serializeBoard();
  assert.equal(standIn(inside), false);
  // The file opens, and its history still belongs to its cards.
  const { board: back } = await unpackBoard((await packBoard(inside)).blob);
  assert.equal(back.items.find(i => i.id === a.id).asset.hash, real);
  assert.equal(back.timeline.fingerprint, docFingerprint(back));

  leaveBoard();
  assert.equal(standIn(serializeBoard()), false);
  // Pasted after, the copy still counts when the bin lets go of the original.
  const [copy] = pasteItems();
  removeItems([a.id]);
  emptyTrash();
  assert.equal(copy.asset.hash, real);
  assert.ok(getAsset(real), 'a pasted card kept its picture');
});

test('a board waits for its held files, and is packed under their real ids', async () => {
  const { f, id } = held('a.jpg');
  const data = { title: 'T', view: { pan: { x: 0, y: 0 }, zoom: 1 }, settings: {}, arrangement: 'spiral', trash: [],
    items: [item({ id: 'i1', name: 'a.jpg', asset: { hash: id, embedded: true } })] };
  assert.ok(holding());
  assert.equal(heldPreview(id), '', 'held, with no small copy');
  let packed = false;
  const packing = packBoard(data).then(r => { packed = true; return r; });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(packed, false);
  const real = await realHash(new Uint8Array([1, 2, 3]));
  putAsset(real, f, { ext: 'jpg', mime: 'image/jpeg', name: 'a.jpg' });
  settleFile(id, real);
  assert.equal(heldPreview(id), null);
  const { blob } = await packing;
  const back = await unpackBoard(blob);
  assert.equal(back.board.items[0].asset.hash, real);
  assert.equal((await realIds({ hash: id })).hash, real, 'and it answers for the rest of the session');
});
