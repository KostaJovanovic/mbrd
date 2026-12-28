// derivedFile() names a picture after its own bytes: Safari cannot encode WebP
// from a canvas, and a PNG labelled WebP does not draw.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addFile, derivedFile, getAsset, holdFile } from '../web/assets/js/storage/assets.ts';

const blob = type => new Blob([new Uint8Array(8)], { type });

test('a derived picture is named and typed after its own bytes', () => {
  const png = derivedFile(blob('image/png'), 'thumb');
  assert.equal(png.type, 'image/png', 'the label must follow the blob, not the intention');
  assert.equal(png.name, 'thumb.png');

  const webp = derivedFile(blob('image/webp'), 'thumb');
  assert.equal(webp.type, 'image/webp');
  assert.equal(webp.name, 'thumb.webp');

  const jpeg = derivedFile(blob('image/jpeg'), 'poster');
  assert.equal(jpeg.type, 'image/jpeg');
  assert.equal(jpeg.name, 'poster.jpeg');
});

test('the stem is the caller\'s, so a model still keeps its id', () => {
  const still = derivedFile(blob('image/png'), 'abc123-still');
  assert.equal(still.name, 'abc123-still.png');
});

test('a blob with nothing to say is treated as the picture it was asked for', () => {
  // Every producer asked for a picture, so WebP.
  assert.equal(derivedFile(blob(''), 'thumb').type, 'image/webp');
  assert.equal(derivedFile(blob('nonsense'), 'thumb').type, 'image/webp');
  assert.equal(derivedFile(blob('text/html'), 'thumb').type, 'image/webp',
    'and a type that is not a picture at all is not passed through either');
});

test('an upper-case type is normalised rather than trusted', () => {
  const shouty = derivedFile(blob('IMAGE/PNG'), 'thumb');
  assert.equal(shouty.type, 'image/png');
  assert.equal(shouty.name, 'thumb.png');
});

test('a file that came with no type is typed by its name, or a picture gets no cut-out', async () => {
  // The desktop shell and an AI app hand over bytes and a name.
  const bare = (name, bytes) => new File([new Uint8Array(bytes)], name);
  for (const hash of [await addFile(bare('a.JPG', [1])), holdFile(bare('b.jpg', [2]))]) {
    assert.equal(getAsset(hash).mime, 'image/jpeg');
    assert.equal(getAsset(hash).blob.type, 'image/jpeg');
  }
  assert.equal(getAsset(await addFile(new File([new Uint8Array([3])], 'c.jpg', { type: 'image/png' }))).mime, 'image/png');
});
