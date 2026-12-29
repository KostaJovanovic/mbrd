// replaceItemFile() (import/drop.ts): Replace file… keeps the card - its
// place, width, tags, anchor and lines - and the card holds the new file.
// One undo puts the old card back. And a card whose file was lost is healed,
// not doubled, when that file comes back by either door.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import { replaceItemFile, importFiles } from '../web/assets/js/import/drop.ts';
import { addFile, forgetAssets, getAsset } from '../web/assets/js/storage/assets.ts';
import {
  addItems, addConnections, areConnected, board, undo, setBoardMode, isDirty, markDirty,
} from '../web/assets/js/state.ts';
import { exportCanvas } from '../web/assets/js/import/canvas-file.ts';
import { readZip } from '../web/assets/js/storage/zip.ts';
import { setPlatform } from '../web/assets/js/platform/platform.ts';
import { fresh, photo } from './state-fixtures.js';

beforeEach(() => {
  setBoardMode('desktop');
  fresh();
});

test('the card keeps its place, width, tags, anchor and lines, and holds the new file', async () => {
  const [card, other] = addItems([
    photo({ x: 100, y: 50, w: 300, h: 200, meta: { tags: ['kitchen'], locked: true, crop: { x: 0.1, y: 0, w: 0.5, h: 1 } } }),
    photo({ x: 900, y: 0 }),
  ]);
  addConnections([[card.id, other.id]]);
  await replaceItemFile(card.id, new File(['plain words'], 'notes.txt', { type: 'text/plain' }));

  assert.equal(board.items.length, 2);
  const now = board.items.find(i => i.id !== other.id);
  assert.notEqual(now.id, card.id, 'a retype is a fresh id, which the renderer rebuilds on');
  assert.equal(now.name, 'notes.txt');
  assert.equal(now.x, 100);
  assert.equal(now.y, 50);
  assert.equal(now.w, 300, 'the width the card was given stays');
  assert.deepEqual(now.meta.tags, ['kitchen']);
  assert.equal(now.meta.locked, true);
  assert.equal('crop' in now.meta, false, 'a crop belonged to the old picture');
  assert.ok(areConnected(now.id, other.id), 'its line follows it');

  undo();
  assert.ok(board.items.some(i => i.id === card.id), 'one undo brings the old card back');
  assert.ok(areConnected(card.id, other.id));
});

test('a canvas dropped with its vault folder finds its files there, and the rest of the drop lands too', async () => {
  const png = name => new File([`the picture ${name}`], name, { type: 'image/png' });
  const node = (id, file) => ({ id, type: 'file', file, x: 0, y: 0, width: 100, height: 100 });
  const canvas = new File([JSON.stringify({ nodes: [node('a', 'attachments/pic.png'), node('b', 'top.png')], edges: [] })], 'Plan.canvas');
  await importFiles([
    canvas, png('top.png'), new File(['words'], 'other.txt', { type: 'text/plain' }),
    { name: 'attachments', entries: [{ path: 'pic.png', file: png('pic.png') }] },
    { name: 'more', entries: [{ path: 'deep/one.png', file: png('one.png') }] },
  ], { x: 0, y: 0 });
  assert.deepEqual(board.items.map(i => `${i.type} ${i.name}`).sort(),
    ['folder more', 'image pic.png', 'image top.png', 'text other.txt']);
});

test('TypeScript is text and a transport stream is a video, though both are .ts', async () => {
  const stream = new Uint8Array(188 * 4);
  const camera = new Uint8Array(192 * 4);
  for (let i = 0; i < 4; i++) { stream[i * 188] = 0x47; camera[i * 192 + 4] = 0x47; }
  await importFiles([
    new File(['export const one = 1;\n'.repeat(40)], 'app.ts', { type: 'video/vnd.dlna.mpeg-tts' }),
    new File(['x'], 'tiny.mts'),
    new File([stream], 'film.ts', { type: 'video/mp2t' }), new File([camera], 'clip.mts'),
  ], { x: 0, y: 0 });
  assert.deepEqual(board.items.map(i => `${i.type} ${i.name}`).sort(),
    ['text app.ts', 'text tiny.mts', 'video clip.mts', 'video film.ts']);
});

test('a renamed card leaves for a canvas with the extension its file has', async () => {
  const add = async (name, file, type = 'image') => addItems([{ type, w: 90, h: 90, name, asset: { hash: await addFile(new File([file], file)) } }]);
  await add('Beach', 'IMG_1.jpg');
  await add('v1.2', 'IMG_2.png');
  await add('Kept.JPG', 'IMG_3.jpg');
  // Shrunk by Optimize: the name still says what kind of file it is.
  await add('Small.jpg', 'IMG_4.webp');
  await add('Report', 'r.docx', 'generic');
  let zip = null;
  setPlatform({ files: { write: async (_ref, blob) => { zip = blob; } }, isDesktop: false });
  try { assert.equal(await exportCanvas(), true); } finally { setPlatform(null); }
  const names = [...(await readZip(new Uint8Array(await zip.arrayBuffer()))).keys()].map(n => n.split('/').pop());
  for (const n of ['Beach.jpg', 'v1.2.png', 'Kept.JPG', 'Small.jpg', 'Report.docx']) assert.ok(names.includes(n), `${n} in ${names}`);
});

test('a collage carries its recipe, and made anew it keeps its tilt, its bare card and a name given by hand', async () => {
  const png = name => new File([`the picture of ${name}`], name, { type: 'image/png' });
  const [made] = await importFiles([png('one.png')], { x: 0, y: 0 }, { meta: { collage: { word: 'one' } } });
  assert.deepEqual(made.meta.collage, { word: 'one' });

  const [card] = addItems([photo({ name: 'Title', rot: 4, meta: { origName: 'one.png', bare: true, collage: { word: 'one' } } })]);
  await replaceItemFile(card.id, png('two.png'), { collage: { word: 'two' } });
  const now = board.items.find(i => i.meta.collage?.word === 'two');
  assert.deepEqual([now.name, now.rot, now.meta.bare], ['Title', 4, true]);

  now.meta = { ...now.meta, bare: false };
  await replaceItemFile(now.id, png('three.png'), { collage: { word: 'two' } });
  const again = board.items.find(i => i.meta.collage?.word === 'two');
  assert.equal(again.meta.bare, false, 'a card asked for stays');

  await replaceItemFile(again.id, png('other.png'));
  assert.ok(!board.items.some(i => i.meta.collage?.word === 'two'), 'another file is no collage');
});

/** A card naming a file the registry has lost, and that file. */
async function lostCard(name) {
  const file = new File([`the words of ${name}`], name, { type: 'text/plain' });
  const hash = await addFile(file);
  forgetAssets([hash]);
  const [card] = addItems([{ type: 'document', x: 0, y: 0, w: 200, h: 260, name, asset: { hash, embedded: true }, meta: {} }]);
  return { card, file, hash };
}

test('dropping a lost file back heals its card and makes no second one', async () => {
  const { card, file, hash } = await lostCard('lost.txt');
  assert.equal(getAsset(hash), undefined);
  markDirty(false);
  await importFiles([file], { x: 500, y: 0 });
  assert.ok(isDirty(), 'an app board is written again, with the bytes it lacked');
  assert.equal(board.items.length, 1, 'no second card');
  assert.equal(board.items[0].id, card.id);
  assert.ok(getAsset(hash), 'the bytes are back');
});

test('Replace file… with the very file it lost heals the card in place', async () => {
  const { card, file, hash } = await lostCard('again.txt');
  await replaceItemFile(card.id, file);
  assert.equal(board.items[0].id, card.id, 'healed, not retyped');
  assert.ok(getAsset(hash));
});
