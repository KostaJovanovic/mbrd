// The ZIP container a .mbrd is: round trips, then damaged and hostile
// archives. Bad ones are a good archive with one field corrupted, so each test
// changes one thing and survives a layout move.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { crc32 } from '../web/assets/js/bytes.ts';
import { writeZip, readZip, LIMITS } from '../web/assets/js/storage/zip.ts';
import { isOversize } from '../web/assets/js/consent.ts';
import { bytes, zeros } from './helpers.js';

const enc = new TextEncoder();
const dec = new TextDecoder();

const buf = async (entries, opts) =>
  new Uint8Array(await (await writeZip(entries, opts)).arrayBuffer());

/** Little-endian writes, for reaching into a built archive and breaking it. */
const put32 = (b, off, v) => new DataView(b.buffer).setUint32(off, v, true);
const put16 = (b, off, v) => new DataView(b.buffer).setUint16(off, v, true);

/** Offset of the EOCD record, found the way the reader finds it. */
function eocdAt(b) {
  const view = new DataView(b.buffer);
  for (let i = b.length - 22; i >= 0; i--) if (view.getUint32(i, true) === 0x06054b50) return i;
  throw new Error('no EOCD in test fixture');
}

/** Offset of the first central-directory record. */
const cdAt = b => new DataView(b.buffer).getUint32(eocdAt(b) + 16, true);

// ---------------------------------------------------------------------------
// Round trip
// ---------------------------------------------------------------------------

test('round-trips a stored entry', async () => {
  const data = bytes(1000);
  const files = await readZip(await buf([{ name: 'a.bin', data, compress: false }]));
  assert.deepEqual([...files.keys()], ['a.bin']);
  assert.deepEqual(files.get('a.bin'), data);
});

test('round-trips a deflated entry', async () => {
  // The writer deflates only above 256 bytes and only when it wins.
  const data = enc.encode('the same sentence over and over. '.repeat(200));
  const archive = await buf([{ name: 'board.json', data, compress: true }]);
  assert.ok(archive.length < data.length, 'fixture did not actually compress');
  const files = await readZip(archive);
  assert.deepEqual(files.get('board.json'), data);
});

test('round-trips many entries, preserving names and order', async () => {
  const names = ['manifest.json', 'board.json', 'assets/abc.png', 'notes/a--i1.md'];
  const archive = await buf(names.map((name, i) => ({ name, data: bytes(300 + i, i + 1), compress: i % 2 === 0 })));
  const files = await readZip(archive);
  assert.deepEqual([...files.keys()], names);
});

test('round-trips UTF-8 names and content', async () => {
  const name = 'notes/ćirilica-и-ćevapi--i9.md';
  const data = enc.encode('# Ćevapi\n\nБеоград, 15 ком.\n');
  const files = await readZip(await buf([{ name, data, compress: true }]));
  assert.equal(dec.decode(files.get(name)), dec.decode(data));
});

test('skips directory entries', async () => {
  const files = await readZip(await buf([
    { name: 'assets/', data: new Uint8Array(0) },
    { name: 'assets/a.png', data: bytes(50) },
  ]));
  assert.deepEqual([...files.keys()], ['assets/a.png']);
});

test('an empty entry survives the trip', async () => {
  const files = await readZip(await buf([{ name: 'empty', data: new Uint8Array(0) }]));
  assert.equal(files.get('empty').length, 0);
});

test('incompressible data is stored, not deflated', async () => {
  // Random bytes deflate to more than they started as.
  const data = bytes(4096, 99);
  const files = await readZip(await buf([{ name: 'noise', data, compress: true }]));
  assert.deepEqual(files.get('noise'), data);
});

// ---------------------------------------------------------------------------
// Malformed and hostile archives
// ---------------------------------------------------------------------------

/** Refused by the guard meant: name its sentence, or a TypeError passes too. */
const rejects = (promise, message, why) => assert.rejects(promise, message, why);

test('rejects something that is not a ZIP at all', async () => {
  await rejects(readZip(enc.encode('this is a text file, not a board')),
    /no end-of-central-directory record/);
});

test('rejects an archive too short to hold a directory', async () => {
  await rejects(readZip(new Uint8Array(8)), /too short to hold a directory/);
});

test('rejects a truncated archive', async () => {
  // Cut 500 bytes out of the payload and move the trailer up: slicing the end
  // off would lose the EOCD and test the wrong guard.
  const archive = await buf([{ name: 'a.bin', data: bytes(2000), compress: false }]);
  const cd = cdAt(archive);
  const CUT = 500;
  const cut = new Uint8Array(archive.length - CUT);
  cut.set(archive.subarray(0, cd - CUT), 0);
  cut.set(archive.subarray(cd), cd - CUT);
  put32(cut, eocdAt(cut) + 16, cd - CUT);
  await rejects(readZip(cut), /the data for "a\.bin" points past the end of the file/);
});

test('rejects a central directory pointing outside the file', async () => {
  const archive = await buf([{ name: 'a.bin', data: bytes(500) }]);
  put32(archive, eocdAt(archive) + 16, 0xfffff0);
  await rejects(readZip(archive), /central directory/);
});

test('rejects a local-header offset pointing outside the file', async () => {
  const archive = await buf([{ name: 'a.bin', data: bytes(500) }]);
  put32(archive, cdAt(archive) + 42, 0xfffff0);
  await rejects(readZip(archive), /the header for "a\.bin" points past the end of the file/);
});

test('rejects an entry whose data runs past the end', async () => {
  const archive = await buf([{ name: 'a.bin', data: bytes(500), compress: false }]);
  put32(archive, cdAt(archive) + 20, 0xffff);      // csize
  put32(archive, cdAt(archive) + 24, 0xffff);      // usize, kept equal for STORE
  await rejects(readZip(archive), /the data for "a\.bin" points past the end of the file/);
});

test('rejects a stored entry whose two sizes disagree', async () => {
  const archive = await buf([{ name: 'a.bin', data: bytes(500), compress: false }]);
  put32(archive, cdAt(archive) + 24, 400);         // usize != csize
  await rejects(readZip(archive), /stored, but its two sizes disagree/);
});

test('rejects a CRC mismatch', async () => {
  const archive = await buf([{ name: 'a.bin', data: bytes(500), compress: false }]);
  put32(archive, cdAt(archive) + 16, 0xdeadbeef);
  await rejects(readZip(archive), /damaged \(checksum mismatch\)/,
    'a damaged photo must not open silently');
});

test('rejects a deflated entry that inflates to the wrong size', async () => {
  const data = enc.encode('x'.repeat(4000));
  const archive = await buf([{ name: 'a.txt', data, compress: true }]);
  put32(archive, cdAt(archive) + 24, 3999);        // declared usize is now a lie
  await rejects(readZip(archive), /inflates to more than the 3999 bytes it declares/);
});

test('rejects an unsupported compression method', async () => {
  const archive = await buf([{ name: 'a.bin', data: bytes(500) }]);
  put16(archive, cdAt(archive) + 10, 12);          // bzip2
  await rejects(readZip(archive), /uses unsupported compression method 12/);
});

test('rejects duplicate entry names', async () => {
  // Two board.json would mean two different boards.
  const archive = await buf([
    { name: 'board.json', data: enc.encode('{"items":[]}') },
    { name: 'board.json', data: enc.encode('{"items":[{"evil":true}]}') },
  ]);
  await rejects(readZip(archive), /"board\.json" appears twice/);
});

test('rejects an absurd entry count', async () => {
  const archive = await buf([{ name: 'a.bin', data: bytes(100) }]);
  put16(archive, eocdAt(archive) + 10, 60000);
  // Loose separator: toLocaleString() uses the machine's.
  await rejects(readZip(archive), /declares 60[., \s]000 entries|central directory/);
});

test('rejects a decompression bomb by its declared ratio', async () => {
  // Refused on the declared numbers alone, before spending the memory.
  const data = zeros(8 * 1024 * 1024);
  const archive = await buf([{ name: 'bomb', data, compress: true }]);
  assert.ok(archive.length < 64 * 1024, 'fixture is not actually a bomb');
  await rejects(readZip(archive), /expands \d+ times over/);
});

test('rejects a bomb that lies about its uncompressed size', async () => {
  // A false declared size gets past the ratio guard, so the inflate is
  // cancelled at the declared size.
  const data = zeros(8 * 1024 * 1024);
  const archive = await buf([{ name: 'bomb.bin', data, compress: true }]);
  const cd = cdAt(archive);
  put32(archive, cd + 24, 1);                  // central directory: usize
  await assert.rejects(readZip(archive), /more than the 1 bytes it declares/);
});

test('a big but honest entry is still accepted', async () => {
  // Noise compresses like a photo: the ratio guard must not catch it.
  const data = bytes(2 * 1024 * 1024, 7);
  const files = await readZip(await buf([{ name: 'photo.jpg', data, compress: true }]));
  assert.equal(files.get('photo.jpg').length, data.length);
});

// ---------------------------------------------------------------------------
// CRC32
// ---------------------------------------------------------------------------

test('crc32 matches known vectors', () => {
  assert.equal(crc32(enc.encode('')), 0);
  assert.equal(crc32(enc.encode('123456789')), 0xcbf43926);
  assert.equal(crc32(enc.encode('The quick brown fox jumps over the lazy dog')), 0x414fa339);
});

test('an oversized Blob is rejected on its size, before it is ever allocated', async () => {
  // AUD-04: `.size` is checked before reading. 768 MiB is the ceiling.
  const oversize = {
    size: 768 * 1024 ** 2 + 1,
    arrayBuffer() { throw new Error('must not allocate an over-limit archive'); },
  };
  await assert.rejects(readZip(oversize), /past the .* an archive is normally opened at/);
});

// ---------------------------------------------------------------------------
// Blob entries - the export's memory ceiling
// ---------------------------------------------------------------------------
//
// packBoard() hands assets over as Blobs. Both writer paths must give the same
// archive, or the board will not reopen.

test('a Blob entry writes byte-for-byte the same archive as its bytes', async () => {
  const data = bytes(5000, 7);
  const at = new Date(2020, 0, 2, 3, 4, 5);
  const fromBytes = await buf([{ name: 'a.bin', data, compress: false }], { date: at });
  const fromBlob = await buf([{ name: 'a.bin', data: new Blob([data]), compress: false }], { date: at });
  assert.deepEqual(fromBlob, fromBytes);
});

test('a compressed Blob entry round-trips', async () => {
  // Blob deflate is a separate call from the bytes path.
  const data = zeros(20000);
  const files = await readZip(await buf([{ name: 'flat', data: new Blob([data]), compress: true }]));
  assert.deepEqual(files.get('flat'), data);
});

test('a Blob and a byte entry can share one archive', async () => {
  const a = bytes(300, 1), b = bytes(4000, 2);
  const files = await readZip(await buf([
    { name: 'bytes', data: a, compress: false },
    { name: 'blob', data: new Blob([b]), compress: false },
  ]));
  assert.deepEqual([...files.keys()], ['bytes', 'blob']);
  assert.deepEqual(files.get('bytes'), a);
  assert.deepEqual(files.get('blob'), b);
});

test('an empty Blob entry is written and read as empty', async () => {
  const files = await readZip(await buf([{ name: 'empty', data: new Blob([]), compress: true }]));
  assert.deepEqual(files.get('empty'), new Uint8Array(0));
});

// ---------------------------------------------------------------------------
// The container's structure: signatures, extents, payload
// ---------------------------------------------------------------------------

test('a corrupt central-directory signature is refused', async () => {
  const archive = await buf([{ name: 'a.bin', data: bytes(500) }]);
  put32(archive, cdAt(archive), 0xdeadbeef);
  await rejects(readZip(archive), /Corrupt central directory/);
});

test('a corrupt local-header signature is refused', async () => {
  const archive = await buf([{ name: 'a.bin', data: bytes(500) }]);
  put32(archive, 0, 0xdeadbeef);
  await rejects(readZip(archive), /Corrupt entry "a\.bin"/);
});

test('a central directory longer than the space before its own record is refused', async () => {
  // zip.ts's `p + cdSize > eocd`: inside the file but past the EOCD, so the
  // size is computed to land in that window.
  const archive = await buf([{ name: 'a.bin', data: bytes(500) }]);
  const eocd = eocdAt(archive);
  put32(archive, eocd + 12, (eocd - cdAt(archive)) + 10);   // cdSize
  await rejects(readZip(archive), /the central directory overruns its own record/);
});

test('an entry over the per-entry ceiling is refused on its declared size', async () => {
  // Must deflate: a stored entry would hit the sizes-disagree guard first.
  const archive = await buf([{ name: 'big.bin', data: enc.encode('x'.repeat(4000)), compress: true }]);
  put32(archive, cdAt(archive) + 24, LIMITS.entry + 1);
  await rejects(readZip(archive), /unpacked, past the .* one entry is normally given/);
});

test('a ceiling is thrown as Oversize, and a corrupt archive is not', async () => {
  // The caller tells "too large, go on?" from "broken" by class alone.
  const big = await buf([{ name: 'big.bin', data: enc.encode('x'.repeat(4000)), compress: true }]);
  put32(big, cdAt(big) + 24, LIMITS.entry + 1);
  await assert.rejects(readZip(big), err => isOversize(err));

  const broken = await buf([{ name: 'a.bin', data: bytes(100) }]);
  put32(broken, cdAt(broken) + 42, 0x7fffffff);   // local header offset past the end
  await assert.rejects(readZip(broken), err => !isOversize(err) && err instanceof Error);
});

test('a lifted ceiling opens what the same ceiling refused', async () => {
  // A tiny cap stands in for the real 512 MB one.
  const archive = await buf([{ name: 'a.bin', data: enc.encode('x'.repeat(4000)), compress: true }]);
  await rejects(readZip(archive, { entry: 10, total: 10 }), /one entry is normally given/);

  const entries = await readZip(archive, { entry: 10, total: 10, lift: true });
  assert.equal(entries.get('a.bin').length, 4000);
});

test('lifting a ceiling does not lift a corruption check', async () => {
  // `lift` covers size checks only, never corruption.
  const archive = await buf([{ name: 'a.bin', data: bytes(100) }]);
  put32(archive, cdAt(archive) + 42, 0x7fffffff);
  await assert.rejects(readZip(archive, { lift: true }), err => !isOversize(err));
});

test('a garbage DEFLATE payload fails as a bad entry, not as a crash', async () => {
  // Long, so corrupting the middle cannot reach the central directory.
  const data = bytes(40000, 5);
  const archive = await buf([{ name: 'a.bin', data, compress: true }]);
  const from = Math.floor(cdAt(archive) / 2);
  for (let i = from; i < from + 200; i++) archive[i] = 0xff;
  await rejects(archive.length ? readZip(archive) : Promise.reject(new Error('empty')),
    /failed to inflate cleanly|checksum mismatch|inflates to more than|is damaged/);
});

test('hostile entry names are read as names and nothing more', async () => {
  // readZip returns names verbatim; traversal is the consumer's guard. The
  // control character is built so grep still reads this file as text.
  const names = [
    '../../etc/passwd',
    '/absolute',
    'back\\slash',
    'control' + String.fromCharCode(1) + 'char',
    '..',
  ];
  const archive = await buf(names.map((name, i) => ({ name, data: bytes(64, i + 1) })));
  const files = await readZip(archive);
  assert.deepEqual([...files.keys()], names, 'a name came back changed');
  for (const name of names) assert.equal(files.get(name).length, 64);
});

test('a name length past the end of the directory is refused', async () => {
  const archive = await buf([{ name: 'a.bin', data: bytes(500) }]);
  put16(archive, cdAt(archive) + 28, 0xffff);        // nameLen
  await rejects(readZip(archive), /an entry name points past the end of the file/);
});

test('the streamed CRC agrees with the whole-buffer one', async () => {
  // Over one stream chunk, to catch a mis-carried running value.
  const data = bytes(300000, 11);
  const archive = await buf([{ name: 'big', data: new Blob([data]), compress: false }]);
  // The local header's CRC field, at a fixed offset from the start.
  const written = new DataView(archive.buffer).getUint32(14, true);
  assert.equal(written, crc32(data));
});

// ---------------------------------------------------------------------------
// The name filter
// ---------------------------------------------------------------------------
//
// `only` reads one entry of a large archive (an .apk). It decides before the
// inflate and is no way around the ceilings.

test('only admits the entries it names and skips the rest', async () => {
  const archive = await buf([
    { name: 'wanted.txt', data: bytes(64, 1) },
    { name: 'ignored.bin', data: bytes(4096, 2) },
  ]);
  const all = await readZip(archive);
  assert.deepEqual([...all.keys()].sort(), ['ignored.bin', 'wanted.txt'],
    'the archive itself holds both, so the filtered read below means something');

  const some = await readZip(archive, { only: n => n === 'wanted.txt' });
  assert.deepEqual([...some.keys()], ['wanted.txt']);
  assert.equal(some.get('wanted.txt').length, 64);
});

test('a skipped entry is not inflated, so it cannot cross a ceiling', async () => {

  const archive = await buf([
    { name: 'small.txt', data: bytes(32, 5) },
    { name: 'huge.bin', data: zeros(1 << 20) },
  ]);
  await assert.rejects(
    () => readZip(archive, { entry: 4096 }),
    isOversize,
    'unfiltered, the big entry is past the ceiling',
  );
  const got = await readZip(archive, { entry: 4096, only: n => n === 'small.txt' });
  assert.deepEqual([...got.keys()], ['small.txt']);
});

test('an entry the filter admits is still held to every ceiling', async () => {
  const archive = await buf([{ name: 'huge.bin', data: zeros(1 << 20) }]);
  await assert.rejects(
    () => readZip(archive, { entry: 4096, only: () => true }),
    isOversize,
    'the filter is not a way around the caps',
  );
});

test('a filter that admits nothing is an empty read rather than an error', async () => {
  const archive = await buf([{ name: 'a', data: bytes(32, 6) }]);
  const got = await readZip(archive, { only: () => false });
  assert.equal(got.size, 0);
});
