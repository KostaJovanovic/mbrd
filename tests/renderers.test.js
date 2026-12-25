// classify(), defaultSize() and RENDERERS must agree: a type with no renderer
// silently draws generic.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  classify, defaultSize, hasRenderer, measureSize, pictureRatio,
} from '../web/assets/js/canvas/renderers.ts';
import { normalizeNoteRich } from '../web/assets/js/canvas/note-model.ts';
import { putAsset } from '../web/assets/js/storage/assets.ts';

const file = (name, type = '') => ({ name, type });
const svgBlob = markup => new Blob([markup], { type: 'image/svg+xml' });

// Asked of every photo on load: the display copy is our own encode, with no
// EXIF turn, so its header answers without a decode.
test('a photo\'s shape is read off its display copy\'s header, never a decode', async (t) => {
  const had = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  let decodes = 0;
  globalThis.createImageBitmap = async () => { decodes++; throw new Error('no decoder here'); };
  t.after(() => { if (had) Object.defineProperty(globalThis, 'createImageBitmap', had); else delete globalThis.createImageBitmap; });

  const png = new Uint8Array(33);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(png.buffer).setUint32(16, 1024);
  new DataView(png.buffer).setUint32(20, 768);
  putAsset('shape-copy', new Blob([png], { type: 'image/png' }));
  const photo = { id: 'p', type: 'image', asset: { hash: 'shape-original' }, meta: { display: 'shape-copy' } };

  assert.equal(await pictureRatio(photo), 1024 / 768);
  assert.equal(decodes, 0, 'the display copy was not decoded to learn it');
});

// ---------------------------------------------------------------------------
// Every route ends somewhere real
// ---------------------------------------------------------------------------

test('every type classify() produces has a renderer', () => {
  const names = [
    'a.png', 'a.jpg', 'a.gif', 'a.webp', 'a.avif', 'a.svg', 'a.heic',
    'a.mp4', 'a.webm', 'a.mov', 'a.mkv',
    'a.mp3', 'a.wav', 'a.flac', 'a.m4a',
    'a.txt', 'a.md', 'a.csv', 'a.json', 'a.js', 'a.py', 'a.yml', 'a.log',
    'a.sldprt', 'a.dwg', 'a.zip', 'a.exe', 'noextension',
  ];
  const missing = [...new Set(names.map(n => classify(file(n))))].filter(t => !hasRenderer(t));
  assert.deepEqual(missing, [], 'classified as these, but nothing renders them');
});

test('every type defaultSize() knows about has a renderer', () => {
  // The other direction of the same drift.
  const sized = ['image', 'video', 'audio', 'text', 'note', 'link'];
  const missing = sized.filter(t => !hasRenderer(t));
  assert.deepEqual(missing, [], 'given a default size, but nothing renders them');
});

test('the fallback exists, since classify can always reach it', () => {
  assert.equal(classify(file('a.sldprt')), 'generic');
  assert.ok(hasRenderer('generic'));
});

// SVG is measured from its markup, so a viewBox-only one stays an image.
test('an SVG is measured from its viewBox and stays a decodable image', async () => {
  const size = await measureSize('image', svgBlob('<svg viewBox="0 0 100 50"></svg>'));
  assert.equal(size.decodable, true, 'a vector is never downgraded to a named card');
  assert.equal(size.measured, true);
  assert.ok(size.w > size.h, 'the 2:1 viewBox gives a landscape box');
});

test('an SVG with explicit width/height wins over its viewBox', async () => {
  const size = await measureSize('image', svgBlob('<svg width="40" height="120" viewBox="0 0 100 50"></svg>'));
  assert.ok(size.h > size.w, 'the 40x120 attributes give a portrait box');
});

test('an SVG that declares no size keeps the placeholder box, still an image', async () => {
  const size = await measureSize('image', svgBlob('<svg xmlns="http://www.w3.org/2000/svg"></svg>'));
  assert.equal(size.decodable, true);
  assert.deepEqual({ w: size.w, h: size.h }, defaultSize('image'));
});

test('the title card has a renderer and a ~3:2 default box, but is not a file type', () => {
  // Seeded by the board, never dropped. 3:2 to a whole pixel (256 x 171).
  assert.ok(hasRenderer('title'));
  const { w, h } = defaultSize('title');
  assert.equal(w, 256, 'four grid spaces wide at the default step');
  assert.ok(Math.abs(w / h - 3 / 2) < 0.01, `the masthead aspect, got ${w}x${h}`);
  assert.equal(classify(file('title.title')), 'generic',
    'nothing a person can drop is ever classified as a title');
});

// ---------------------------------------------------------------------------
// Classification itself
// ---------------------------------------------------------------------------

test('MIME wins over the extension', () => {
  assert.equal(classify(file('a.dat', 'image/png')), 'image');
  assert.equal(classify(file('a.dat', 'video/mp4')), 'video');
  assert.equal(classify(file('a.dat', 'audio/mpeg')), 'audio');
  assert.equal(classify(file('a.dat', 'text/plain')), 'text');
});

test('an extension carries it when the browser sets no MIME', () => {
  // .jxl, .avif and others often arrive with an empty file.type.
  assert.equal(classify(file('a.txt')), 'text');
  assert.equal(classify(file('holiday.JPG')), 'image');
});

test('a sticky note is square and small', () => {
  // Above MIN_SIZE (48, canvas/input.ts).
  const { w, h } = defaultSize('note');
  assert.equal(w, h, `a note should be square, got ${w}x${h}`);
  assert.ok(w > 48, `a note starts below the resize floor at ${w}`);
  assert.ok(w < defaultSize('image').w, 'a note should not outweigh a photo');
});

test('text files get a card taller than it is wide', () => {
  // A page is portrait.
  const { w, h } = defaultSize('text');
  assert.ok(h > w, `text cards should be portrait, got ${w}x${h}`);
});

// ---------------------------------------------------------------------------
// The thumbnail is the untouched picture, and an edited card must not show it
// ---------------------------------------------------------------------------

// Read off the source (no DOM). meta.thumb copies the untouched file, so both
// uses of it (stand-in and far-zoom twin) must skip an edited card.
test('neither use of meta.thumb survives on an edited card', () => {
  const src = readFileSync('web/assets/js/canvas/renderers.ts', 'utf8');
  assert.match(src, /if \(thumb && !edited\) img\.src = thumb;/,
    'the stand-in while the copy renders must be refused on an edited card');
  assert.match(src, /const thumb = !animated && !edited && thumbHash/,
    'and so must the far-zoom twin, which is the same picture by the other door');
});

test('a note\'s own unknown font, size and valign from a file are repaired', () => {
  const rich = normalizeNoteRich({
    font: 'nope', size: 99, valign: 'sideways',
    blocks: [{ tag: 'p', align: 'right', text: 'b' }],
  });
  assert.equal(rich.font, 'sheet');
  assert.ok(rich.size <= 1.8 && rich.size >= 0.7, 'size is clamped');
  assert.equal(rich.valign, 'top');
});

test('an empty note is a single empty heading', () => {
  const rich = normalizeNoteRich(undefined, '');
  assert.equal(rich.blocks.length, 1);
  assert.deepEqual(rich.blocks[0], { tag: 'h1', align: 'left', text: '' });
});
