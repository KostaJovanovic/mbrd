// desktop/format.mts, the store's files: a JSON envelope, a newline, then the
// raw bytes of every Blob (JSON turns a Blob into `{}`). Blobs sit at the top of
// a value (`library`) and nested (`assets`).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { encode, decode } from '../desktop/format.mts';

const bytesOf = (...values) => ({ __bytes: true, data: new Uint8Array(values).buffer });
const back = value => decode(encode(value));
const read = wrapped => [...new Uint8Array(wrapped.data)];

test('a value with no bytes in it is plain JSON and comes back as itself', () => {
  const value = { title: 'A board', items: [1, 2, 3], nested: { deep: true }, nothing: null };
  assert.deepEqual(back(value), value);
});

test('bytes at the top of a value round-trip - the shelf keeps a packed board there', () => {
  const out = back(bytesOf(1, 2, 3, 4));
  assert.equal(out.__bytes, true);
  assert.deepEqual(read(out), [1, 2, 3, 4]);
});

test('bytes one level down round-trip - this is the case that was broken', () => {
  // The asset record's shape.
  const value = { blob: bytesOf(9, 8, 7), ext: 'png', mime: 'image/png', name: 'p.png' };
  const out = back(value);
  assert.deepEqual(read(out.blob), [9, 8, 7]);
  assert.equal(out.ext, 'png');
  assert.equal(out.name, 'p.png');
});

test('several byte fields in one value keep their own bytes', () => {
  // An off-by-one gives one asset another's bytes.
  const value = {
    a: { __bytes: true, data: new Uint8Array([1, 1, 1]).buffer },
    b: { __bytes: true, data: new Uint8Array([2, 2]).buffer },
    list: [{ __bytes: true, data: new Uint8Array([3]).buffer }],
  };
  const out = back(value);
  assert.deepEqual(read(out.a), [1, 1, 1]);
  assert.deepEqual(read(out.b), [2, 2]);
  assert.deepEqual(read(out.list[0]), [3]);
});

test('the MIME type travels with the bytes', () => {
  // Without it a restored picture becomes a download.
  const out = back({ __bytes: true, data: new Uint8Array([1]).buffer, mime: 'image/webp' });
  assert.equal(out.mime, 'image/webp');
});

test('empty bytes are bytes, not an absent value', () => {
  const out = back({ blob: { __bytes: true, data: new ArrayBuffer(0) } });
  assert.equal(out.blob.__bytes, true);
  assert.equal(out.blob.data.byteLength, 0);
});

test('a string full of newlines does not end the envelope early', () => {
  // The envelope ends at the first raw newline; JSON escapes those in strings.
  const value = { note: 'first\nsecond\n\nfourth', blob: bytesOf(5) };
  const out = back(value);
  assert.equal(out.note, 'first\nsecond\n\nfourth');
  assert.deepEqual(read(out.blob), [5]);
});

test('the format needs no Buffer - plain Uint8Array in and out', () => {
  // The Android bridge runs format.mts in a WebView, which has no Buffer.
  const value = { note: 'pâte', blob: bytesOf(4, 5, 6) };
  const written = encode(value);
  assert.equal(written.constructor, Uint8Array, 'encode() returned a Buffer');
  const out = decode(new Uint8Array(written));
  assert.equal(out.note, 'pâte');
  assert.deepEqual(read(out.blob), [4, 5, 6]);
});

test('a truncated file is refused rather than read short', () => {
  // A crash mid-write: Node would slice short silently.
  const whole = encode({ blob: bytesOf(1, 2, 3, 4, 5, 6, 7, 8) });
  assert.throws(() => decode(whole.subarray(0, whole.length - 4)), /past the end/);
});

test('a file with no envelope at all is refused', () => {
  assert.throws(() => decode(Buffer.from('not a store file')), /no envelope/);
});

test('a version this build does not know is refused, not guessed at', () => {
  const wrong = Buffer.from('{"v":99,"value":{}}\n');
  assert.throws(() => decode(wrong), /unknown store format/);
});
