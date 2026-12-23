// Photographs that land on the board before they are read (import/fill.ts): the
// header they land from, the stand-in id each card holds meanwhile, and the
// promise that no stand-in is ever written down - a .mbrd naming one would be
// refused as damaged by the next open.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { jpegExif } from '../web/assets/js/image-header.ts';
import { quickPhotos } from '../web/assets/js/import/fill.ts';
import {
  clearAssets, getAsset, heldPreview, holdFile, holding, putAsset, realIds, settleFile,
} from '../web/assets/js/storage/assets.ts';
import { packBoard, unpackBoard } from '../web/assets/js/storage/mbrd.ts';
import { addItems, board, byId, fillHeld, redo, removeItems, undo } from '../web/assets/js/state.ts';
import { item, realHash } from './helpers.js';
import { fresh, photo } from './state-fixtures.js';

beforeEach(() => { fresh(); clearAssets(); });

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

const file = (name, bytes, type = 'image/jpeg') => new File([bytes], name, { type });

test('a drop of many photographs can land unread, a few cannot', async () => {
  const many = Array.from({ length: 8 }, (_, i) => file(`${i}.jpg`, jpeg()));
  const odd = [file('a.png', new Uint8Array(40), 'image/png'), file('b.jpg', new Uint8Array(40)), file('c.jpg', jpeg({ turn: 9 }))];
  const quick = await quickPhotos([...many, ...odd]);
  assert.deepEqual([...quick.keys()].map(f => f.name), many.map(f => f.name));
  assert.deepEqual([quick.get(many[0]).w, quick.get(many[0]).h], [400, 600], 'the way up it is seen');
  assert.equal((await quickPhotos(many.slice(0, 6))).size, 0);
});

const held = name => { const f = file(name, new Uint8Array([1, 2, 3])); return { f, id: holdFile(f) }; };

test('a held card is filled in where it is, in the bin, and off an undo', () => {
  const { id } = held('a.jpg');
  const added = addItems([photo({ asset: { hash: id } }), photo({ asset: { hash: id } }), photo({ asset: { hash: id } })]);
  removeItems([added[1].id]);
  undo(); undo();
  assert.equal(board.items.length, 0);
  const real = 'ab'.repeat(32);
  settleFile(id, real);
  fillHeld(id, real, { thumb: 'cd'.repeat(32) }, added);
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
  settleFile(a, null);
  fillHeld(a, null, {}, [x, y]);
  settleFile(b, 'ef'.repeat(32));
  fillHeld(b, 'ef'.repeat(32), {}, [x, y], false);
  assert.deepEqual([byId(x.id).type, byId(x.id).asset], ['generic', null]);
  assert.deepEqual([byId(y.id).type, byId(y.id).asset.hash], ['generic', 'ef'.repeat(32)]);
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
