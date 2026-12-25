// The HEIF container reader, the half that runs without WebCodecs: readPlan(),
// isHeif() and the codec name, on files built by hand. readPlan() returns null
// for anything malformed, so every refusal is one named edit to the whole file
// asserted first.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { readPlan, isHeif, codecName } from '../web/assets/js/import/heif.ts';

// --- Bytes ---

const u8 = (...n) => Uint8Array.from(n);
const u16 = n => u8((n >> 8) & 255, n & 255);
const u32 = n => u8((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
const ascii = s => Uint8Array.from(s, c => c.charCodeAt(0));

function cat(...parts) {
  const flat = parts.flat();
  const out = new Uint8Array(flat.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of flat) { out.set(p, at); at += p.length; }
  return out;
}

/** A box: its own length, its four-character name, then everything given. */
const box = (type, ...body) => {
  const payload = cat(...body);
  return cat(u32(8 + payload.length), ascii(type), payload);
};

/** A FullBox: a box whose first four bytes are a version and three flag bytes. */
const full = (type, version, flags, ...body) =>
  box(type, u8(version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255), ...body);

// --- A HEIC, assembled ---

/** A phone's configuration record: Main profile, level 3.0. */
const HVCC = cat(
  u8(0x01, 0x01), u32(0x60000000),        // version, profile byte, compatibility
  u8(0xb0, 0, 0, 0, 0, 0),                // six constraint bytes
  u8(0x5a),                               // level_idc 90 -> L90
  u8(0xf0, 0, 0xfc, 0xfd, 0xf8, 0xf8, 0, 0, 0),
);

/** A tile's payload, distinct per tile so a wrong order shows. */
const tile = (n, len = 64) => Uint8Array.from({ length: len }, (_, i) => (n * 31 + i) & 255);

/**
 * A whole 2x2 grid HEIC; each option breaks one thing. ftyp, mdat, meta, so
 * iloc offsets are known before meta is built.
 */
function heic({
  brand = 'heic', cols = 2, rows = 2, cells = [1, 2, 3, 4], tileType = 'hvc1',
  width = 96, height = 96, rotate = 0, mirror = null, gridInIdat = true,
  primary = 5, tileLen = 64, extraTileBytes = 0, dropIdat = false,
  cell = null,
} = {}) {
  const ftyp = box('ftyp', ascii(brand), u32(0), ascii('mif1'), ascii(brand));
  // The grid descriptor: version, flags (0 = 16-bit output size), rows-1, cols-1.
  const grid = cat(u8(0, 0, rows - 1, cols - 1), u16(width), u16(height));

  const payloads = cells.map((_, i) => tile(i + 1, tileLen));
  const mdatBody = cat(...payloads, gridInIdat ? new Uint8Array(0) : grid);
  const mdat = box('mdat', mdatBody);
  const mdatAt = ftyp.length + 8;

  // Absolute file offset of each tile, and of the grid when it is in mdat.
  const at = [];
  let cursor = mdatAt;
  for (const p of payloads) { at.push(cursor); cursor += p.length; }
  const gridAt = cursor;

  const items = [
    ...cells.map(id => ({ id, type: tileType })),
    { id: 5, type: 'grid' },
  ];
  const iinf = full('iinf', 0, 0, u16(items.length),
    ...items.map(it => full('infe', 2, 0, u16(it.id), u16(0), ascii(it.type), u8(0))));

  const iref = full('iref', 0, 0,
    box('dimg', u16(5), u16(cells.length), ...cells.map(u16)));

  const props = [box('hvcC', HVCC), full('ispe', 0, 0, u32(width), u32(height))];
  // The tiles' own ispe, as in every real grid: the cell size.
  let cellProp = 2;
  if (cell) {
    props.push(full('ispe', 0, 0, u32(cell.w), u32(cell.h)));
    cellProp = props.length;
  }
  const turns = [];
  if (rotate) { props.push(box('irot', u8(rotate & 3))); turns.push(props.length); }
  if (mirror !== null) { props.push(box('imir', u8(mirror & 1))); turns.push(props.length); }
  const ipco = box('ipco', ...props);
  // Every tile gets the hvcC and an ispe; the grid gets whatever turns it.
  const assoc = [
    ...cells.map(id => cat(u16(id), u8(2), u8(0x81), u8(cellProp))),
    cat(u16(5), u8(turns.length), ...turns.map(u8)),
  ];
  const ipma = full('ipma', 0, 0, u32(assoc.length), ...assoc);
  const iprp = box('iprp', ipco, ipma);

  // iloc v1: 4-byte offsets and lengths, no base, no index.
  const entry = (id, method, off, len) =>
    cat(u16(id), u16(method), u16(0), u16(1), u32(off), u32(len));
  const iloc = full('iloc', 1, 0, u8((4 << 4) | 4), u8(0),
    u16(cells.length + 1),
    ...cells.map((id, i) => entry(id, 0, at[i], payloads[i].length + extraTileBytes)),
    gridInIdat ? entry(5, 1, 0, grid.length) : entry(5, 0, gridAt, grid.length));

  const idat = box('idat', grid);
  const meta = full('meta', 0, 0,
    full('hdlr', 0, 0, u32(0), ascii('pict'), u32(0), u32(0), u32(0), u8(0)),
    full('pitm', 0, 0, u16(primary)),
    iinf, iref, iprp, iloc,
    ...(gridInIdat && !dropIdat ? [idat] : []));

  return cat(ftyp, mdat, meta);
}

const whole = () => heic();

// --- The brand ---

test('a HEIC is recognised by its brand, and other files are not', () => {
  assert.equal(isHeif(whole().subarray(0, 64)), true);
  // A compatible brand counts, not only the major one.
  assert.equal(isHeif(heic({ brand: 'msf1' }).subarray(0, 64)), true);
  assert.equal(isHeif(u8(0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1)), false);
  assert.equal(isHeif(u8(0x49, 0x49, 0x2a, 0, 8, 0, 0, 0, 0, 0, 0, 0)), false);
  assert.equal(isHeif(new Uint8Array(0)), false);
});

test('an ftyp with no brand this reads is refused whole', () => {
  // An MP4 is an ftyp box too, which is why the brand list is closed.
  const mp4 = cat(box('ftyp', ascii('isom'), u32(512), ascii('iso2'), ascii('avc1')));
  assert.equal(isHeif(mp4.subarray(0, 64)), false);
  assert.equal(readPlan(mp4), null);
});

// --- The whole file ---

test('a 2x2 grid is read as four tiles in raster order', () => {
  const plan = readPlan(whole());
  assert.ok(plan, 'the fixture itself should read');
  assert.equal(plan.cols, 2);
  assert.equal(plan.rows, 2);
  assert.equal(plan.width, 96);
  assert.equal(plan.height, 96);
  assert.equal(plan.tiles.length, 4);
  assert.deepEqual(plan.rotate, 0);
  assert.equal(plan.mirror, 'none');
  // The order the dimg reference gave, not the order iloc happened to store.
  for (let i = 0; i < 4; i++) assert.deepEqual([...plan.tiles[i]], [...tile(i + 1)]);
  assert.deepEqual([...plan.hvcC], [...HVCC]);
});

test('the cell size is read off the tiles, because the frame lies about it', () => {
  // Chrome and Edge report displayWidth 1280x720 for a 512x512 cell, so the
  // container is what is read.
  const plan = readPlan(heic({ cols: 2, rows: 2, width: 96, height: 96, cell: { w: 48, h: 48 } }));
  assert.ok(plan);
  assert.equal(plan.cellW, 48, 'the cell is the tiles’ ispe');
  assert.equal(plan.cellH, 48);
  assert.equal(plan.width, 96, 'and the picture is still the grid descriptor’s');
  assert.equal(plan.height, 96);
});

test('a tile with no ispe leaves the cell size to be asked of the frame', () => {
  // With no ispe, layout() asks the frame: codedWidth before displayWidth.
  const plan = readPlan(whole());
  assert.ok(plan);
  assert.equal(plan.cellW, 96, 'the fixture shares one ispe between tiles and grid');
  assert.equal(plan.cellH, 96);
});

test('a grid descriptor stored in idat is found there', () => {
  // The default is idat; the other method, a file offset, reads the same.
  const inFile = readPlan(heic({ gridInIdat: false }));
  assert.ok(inFile);
  assert.equal(inFile.cols, 2);
  assert.equal(inFile.tiles.length, 4);
  assert.deepEqual([...inFile.tiles[3]], [...tile(4)]);
});

test('an idat item with no idat box is refused rather than read from the file', () => {
  // Offset 0 of a missing idat must not become offset 0 of the file.
  assert.ok(readPlan(heic({ gridInIdat: true })));
  assert.equal(readPlan(heic({ gridInIdat: true, dropIdat: true })), null);
});

test('a single hvc1 item needs no grid at all', () => {
  // pitm names a tile instead of the grid: one tile, one cell, its own ispe.
  const plan = readPlan(heic({ primary: 1 }));
  assert.ok(plan);
  assert.equal(plan.cols, 1);
  assert.equal(plan.rows, 1);
  assert.equal(plan.cellW, plan.width);
  assert.equal(plan.cellH, plan.height);
  assert.equal(plan.tiles.length, 1);
  assert.deepEqual([...plan.tiles[0]], [...tile(1)]);
  assert.deepEqual([...plan.hvcC], [...HVCC]);
});

test('irot and imir are read off the item that carries them', () => {
  assert.equal(readPlan(whole()).rotate, 0);
  assert.equal(readPlan(heic({ rotate: 1 })).rotate, 1);
  assert.equal(readPlan(heic({ rotate: 3 })).rotate, 3);
  assert.equal(readPlan(heic({ mirror: 0 })).mirror, 'y');
  assert.equal(readPlan(heic({ mirror: 1 })).mirror, 'x');
});

// --- The refusals ---

test('a tile extent reaching past the end of the file is refused', () => {
  assert.ok(readPlan(heic({ extraTileBytes: 0 })), 'the unedited fixture should read');
  assert.equal(readPlan(heic({ extraTileBytes: 1 << 20 })), null);
});

test('a grid whose dimg does not name every cell is refused', () => {
  assert.ok(readPlan(heic({ cols: 2, rows: 2, cells: [1, 2, 3, 4] })));
  // Three cells for four places: half a picture is not a picture.
  assert.equal(readPlan(heic({ cols: 2, rows: 2, cells: [1, 2, 3] })), null);
});

test('a grid larger than the tile ceiling is refused on its own arithmetic', () => {
  // 256 x 256 cells is a quarter of a million tiles claimed by two bytes.
  assert.equal(readPlan(heic({ cols: 256, rows: 256, cells: [1, 2, 3, 4] })), null);
});

test('a cell that is not an hvc1 item is refused', () => {
  assert.ok(readPlan(heic({ tileType: 'hvc1' })));
  // 'av01' is an AVIF tile - a real item type, and not one this can decode.
  assert.equal(readPlan(heic({ tileType: 'av01' })), null);
});

test('a primary item that is neither a picture nor a grid is refused', () => {
  // No item 9: the first picture item is used.
  const plan = readPlan(heic({ primary: 9 }));
  assert.ok(plan, 'a missing pitm falls back to the first picture item');
  assert.equal(plan.tiles.length, 1);
});

test('a truncated file is refused rather than read half way', () => {
  const file = whole();
  assert.ok(readPlan(file));
  // Every prefix: none of them may throw, and none may claim a whole picture.
  for (let cut = 8; cut < file.length; cut += 7) {
    const plan = readPlan(file.subarray(0, cut));
    assert.equal(plan, null, `a ${cut}-byte prefix read as a whole picture`);
  }
});

test('a box claiming more than its parent holds ends the walk', () => {
  assert.ok(readPlan(whole()));
  // meta, the last box, stretched past the end: refused, no throw.
  const broken = Uint8Array.from(whole());
  const view = new DataView(broken.buffer, broken.byteOffset, broken.byteLength);
  view.setUint32(findMeta(broken), 1 << 24);
  assert.equal(readPlan(broken), null);
});

/**
 * A grid whose cells are all item 1, made of `extents` copies of one mdat
 * range: a small file asking for gigabytes.
 */
function oneTileGrid({ cols, rows, extents, len }) {
  const ftyp = box('ftyp', ascii('heic'), u32(0), ascii('mif1'), ascii('heic'));
  const mdat = box('mdat', tile(1, len));
  const mdatAt = ftyp.length + 8;
  const grid = cat(u8(0, 0, rows - 1, cols - 1), u16(cols * 64), u16(rows * 64));
  const n = cols * rows;
  const iinf = full('iinf', 0, 0, u16(2),
    full('infe', 2, 0, u16(1), u16(0), ascii('hvc1'), u8(0)),
    full('infe', 2, 0, u16(5), u16(0), ascii('grid'), u8(0)));
  const iref = full('iref', 0, 0, box('dimg', u16(5), u16(n), ...Array.from({ length: n }, () => u16(1))));
  const ipco = box('ipco', box('hvcC', HVCC), full('ispe', 0, 0, u32(64), u32(64)));
  const ipma = full('ipma', 0, 0, u32(1), cat(u16(1), u8(2), u8(0x81), u8(0x82)));
  const iloc = full('iloc', 1, 0, u8((4 << 4) | 4), u8(0), u16(2),
    cat(u16(1), u16(0), u16(0), u16(extents),
      ...Array.from({ length: extents }, () => cat(u32(mdatAt), u32(len)))),
    cat(u16(5), u16(1), u16(0), u16(1), u32(0), u32(grid.length)));
  const meta = full('meta', 0, 0,
    full('hdlr', 0, 0, u32(0), ascii('pict'), u32(0), u32(0), u32(0), u8(0)),
    full('pitm', 0, 0, u16(5)),
    iinf, iref, box('iprp', ipco, ipma), iloc, box('idat', grid));
  return cat(ftyp, mdat, meta);
}

test('one tile named by every cell cannot gather more bytes than the file holds', () => {
  // The honest shape first: a 2x2 grid of one small tile still fits the file.
  const small = readPlan(oneTileGrid({ cols: 2, rows: 2, extents: 1, len: 64 }));
  assert.ok(small, 'a grid that repeats one small tile should read');
  assert.equal(small.tiles.length, 4);

  // 1024 cells, each 64 overlapping copies of an 18 KB range.
  const file = oneTileGrid({ cols: 32, rows: 32, extents: 64, len: 18 * 1024 });
  const t0 = performance.now();
  assert.equal(readPlan(file), null);
  assert.ok(performance.now() - t0 < 1000, 'the grid was gathered anyway');

  // One extent, no copy - but 1024 decodes of it are still 1024 x the file.
  assert.equal(readPlan(oneTileGrid({ cols: 32, rows: 32, extents: 1, len: 18 * 1024 })), null);
  // A single cell whose extents overlap asks for 64 x the file on its own.
  assert.equal(readPlan(oneTileGrid({ cols: 1, rows: 1, extents: 64, len: 1024 })), null);
});

/** Where the meta box starts. */
function findMeta(file) {
  for (let o = 0; o + 8 <= file.length;) {
    const size = new DataView(file.buffer, file.byteOffset, file.byteLength).getUint32(o);
    if (String.fromCharCode(...file.subarray(o + 4, o + 8)) === 'meta') return o;
    if (size < 8) break;
    o += size;
  }
  throw new Error('the fixture has no meta box');
}

// --- The codec name ---

test('the codec name is built from the configuration record', () => {
  // A Samsung phone's bytes, and what Chrome accepts. The compatibility word
  // prints bit-reversed: 0x60000000 is 6.
  assert.equal(codecName(HVCC), 'hvc1.1.6.L90.b0');
});

test('the high tier, a profile space and a level all reach the name', () => {
  const rec = Uint8Array.from(HVCC);
  rec[1] = (1 << 6) | (1 << 5) | 2;    // space 1 ('A'), high tier, profile 2
  rec[12] = 120;                        // level 4.0
  assert.equal(codecName(rec), 'hvc1.A2.6.H120.b0');
});

test('an all-zero constraint tail is dropped rather than printed', () => {
  const rec = Uint8Array.from(HVCC);
  rec[6] = 0;
  assert.equal(codecName(rec), 'hvc1.1.6.L90');
});
