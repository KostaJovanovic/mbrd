// import/gif.ts takes a GIF apart into whole frames, broken ones included, and
// optimize/webp-animation.ts puts stills together into one that moves. The GIFs
// are written here, by the simplest encoder there is.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { gifPictures, readGif } from '../web/assets/js/import/gif.ts';
import { animatedWebp } from '../web/assets/js/optimize/webp-animation.ts';

const u16 = n => [n & 255, n >> 8];

/** LZW as a GIF has it, 2 bits a dot, codes growing as the table does. */
function pack(dots) {
  const bytes = [];
  const table = new Map([0, 1, 2, 3].map(i => [String(i), i]));
  let bits = 0, held = 0, size = 3, next = 6;
  const put = code => { bits |= code << held; held += size; while (held >= 8) { bytes.push(bits & 255); bits >>= 8; held -= 8; } };
  put(4);
  let run = '';
  for (const dot of dots) {
    const longer = run ? `${run},${dot}` : String(dot);
    if (table.has(longer)) { run = longer; continue; }
    put(table.get(run));
    table.set(longer, next);
    if (next === 1 << size && size < 12) size++;
    next++;
    run = String(dot);
  }
  put(table.get(run));
  put(5);
  if (held) bytes.push(bits & 255);
  const blocks = [];
  for (let i = 0; i < bytes.length; i += 255) blocks.push(Math.min(255, bytes.length - i), ...bytes.slice(i, i + 255));
  return [2, ...blocks, 0];
}

const RED = [255, 0, 0, 255], GREEN = [0, 255, 0, 255], NONE = [0, 0, 0, 0];

/** Palette: 0 see-through, 1 red, 2 green, 3 blue. */
const gif = (w, h, frames) => Uint8Array.from([
  ...Buffer.from('GIF89a'), ...u16(w), ...u16(h), 0x81, 0, 0, 0, 0, 0, 255, 0, 0, 0, 255, 0, 0, 0, 255,
  ...frames.flatMap(f => [
    0x21, 0xf9, 4, (f.disposal ?? 0) << 2 | 1, ...u16(f.wait ?? 5), 0, 0,
    0x2c, ...u16(f.x ?? 0), ...u16(f.y ?? 0), ...u16(f.w ?? w), ...u16(f.h ?? h), f.interlaced ? 0x40 : 0, ...pack(f.dots),
  ]), 0x3b]);

const pictures = g => Array.from(gifPictures(g), page => page.slice());
const dot = (page, i) => [...page.slice(i * 4, i * 4 + 4)];

test('each frame is the whole picture, over what the last one left', () => {
  const g = readGif(gif(2, 1, [
    { dots: [1, 1], disposal: 1 },
    { dots: [2], x: 1, w: 1, disposal: 2, wait: 1 },
    { dots: [0, 0], disposal: 3, wait: 20 },
    { dots: [2, 0] },
  ]));
  assert.deepEqual(g.frames.map(f => f.ms), [50, 100, 200, 50]);
  const [a, b, c, d] = pictures(g);
  assert.deepEqual([dot(a, 0), dot(a, 1)], [RED, RED]);
  assert.deepEqual([dot(b, 0), dot(b, 1)], [RED, GREEN]);
  assert.deepEqual([dot(c, 0), dot(c, 1)], [RED, NONE], 'the second was cleared away');
  assert.deepEqual([dot(d, 0), dot(d, 1)], [GREEN, NONE]);
});

test('a large busy frame comes back dot for dot, interlaced or not', () => {
  const w = 97, h = 83;
  let s = 7;
  const dots = Array.from({ length: w * h }, () => 1 + (s = (s * 1103515245 + 12345) & 0x7fffffff) % 3);
  const colours = [NONE, RED, GREEN, [0, 0, 255, 255]];
  const [plain] = pictures(readGif(gif(w, h, [{ dots }])));
  dots.forEach((d, i) => assert.deepEqual(dot(plain, i), colours[d]));
  // The rows as an interlaced file sends them.
  const rows = [[0, 8], [4, 8], [2, 4], [1, 2]].flatMap(([from, step]) => Array.from({ length: Math.ceil((h - from) / step) }, (_, i) => from + i * step));
  const [laced] = pictures(readGif(gif(w, h, [{ dots: rows.flatMap(y => dots.slice(y * w, y * w + w)), interlaced: true }])));
  assert.deepEqual(laced, plain);
});

test('a broken GIF gives what it has or says so, and never runs away', () => {
  const whole = gif(4, 4, [{ dots: Array(16).fill(1) }, { dots: Array(16).fill(2) }]);
  for (let n = 0; n < whole.length; n++) {
    const cut = whole.slice(0, n);
    if (n < 13) { assert.throws(() => readGif(cut)); continue; }
    assert.ok(pictures(readGif(cut)).length <= 2);
  }
  for (let i = 13; i < whole.length; i++) {
    for (const v of [0, 1, 127, 255]) {
      const bent = whole.slice();
      bent[i] = v;
      for (const page of gifPictures(readGif(bent))) assert.equal(page.length, 64);
    }
  }
  const huge = whole.slice();
  huge.set([255, 255, 255, 255], 6);
  assert.throws(() => readGif(huge), /size/);
  assert.throws(() => readGif(Uint8Array.from(Buffer.from('not a gif at all'))), /not a GIF/);
});

test('stills become one WebP, each with its place, its time and its own bytes', () => {
  const still = (...body) => Uint8Array.from([...Buffer.from('RIFF'), 0, 0, 0, 0, ...Buffer.from('WEBPVP8X'), 10, 0, 0, 0, ...Array(10).fill(0), ...Buffer.from('ALPH'), body.length, 0, 0, 0, ...body, ...(body.length % 2 ? [0] : [])]);
  const out = Buffer.from(animatedWebp([
    { webp: still(7, 8, 9), x: 0, y: 4, w: 10, h: 6, ms: 50 },
    { webp: still(5, 5), x: 2, y: 0, w: 300, h: 10, ms: 1000 },
  ], 302, 10));
  assert.equal(out.readUInt32LE(4), out.length - 8);
  assert.equal(out.toString('latin1', 8, 16), 'WEBPVP8X');
  assert.deepEqual([out.readUIntLE(24, 3) + 1, out.readUIntLE(27, 3) + 1], [302, 10]);
  const first = out.indexOf('ANMF'), second = out.indexOf('ANMF', first + 4);
  assert.deepEqual([0, 3, 6, 9, 12].map(o => out.readUIntLE(first + 8 + o, 3)), [0, 2, 9, 5, 50]);
  assert.deepEqual([0, 3, 6, 9, 12].map(o => out.readUIntLE(second + 8 + o, 3)), [1, 0, 299, 9, 1000]);
  assert.deepEqual([...out.subarray(first + 32, first + 36)], [7, 8, 9, 0]);
  assert.throws(() => animatedWebp([{ webp: still().slice(0, 30), x: 0, y: 0, w: 1, h: 1, ms: 1 }], 1, 1), /not a WebP/);
});
