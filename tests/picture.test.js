// The encoders on an engine that cannot write the requested format:
// `convertToBlob` then silently returns a PNG (Safari writes no WebP from a
// canvas through 27), which must not read as a refusal. The stubs do the same.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shrinkPicture, makeThumb } from '../web/assets/js/optimize/picture.ts';

/** A real Blob: isAnimated() slices bytes out of it, so a fake will not do. */
const pic = (type, bytes = 40000) => new Blob([new Uint8Array(bytes)], { type });

/**
 * Install `createImageBitmap` and `OffscreenCanvas`. `encodes` is the set
 * of types this engine can write - `['image/png']` is Safari as far as
 * these two functions are concerned. `out` is the size of whatever comes
 * back, which the WORTH_IT and smaller-than-original guards decide on.
 */
function stubEncoder({ encodes = ['image/webp', 'image/jpeg', 'image/png'], out = 4000, w = 4000, h = 3000 } = {}) {
  const saved = ['createImageBitmap', 'OffscreenCanvas']
    .map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  const asked = [];

  globalThis.createImageBitmap = (_blob, opts) => Promise.resolve({
    width: opts?.resizeWidth || w,
    height: opts?.resizeWidth ? Math.round(h * (opts.resizeWidth / w)) : h,
    close() {},
  });

  globalThis.OffscreenCanvas = class {
    constructor(width, height) { this.width = width; this.height = height; }
    getContext() {
      return {
        drawImage() {},
        imageSmoothingEnabled: true,
        imageSmoothingQuality: '',
        // looksCutOut() reads this; all-zero alpha answers `false` to it,
        // but that question isn't what this file is about.
        getImageData: (_x, _y, gw, gh) => ({ data: new Uint8ClampedArray(gw * gh * 4) }),
      };
    }
    async convertToBlob({ type } = {}) {
      asked.push(type);
      const got = encodes.includes(type) ? type : 'image/png';
      return new Blob([new Uint8Array(out)], { type: got });
    }
  };

  return {
    asked: () => asked,
    restore() {
      for (const [name, desc] of saved) {
        if (desc) Object.defineProperty(globalThis, name, desc);
        else delete globalThis[name];
      }
    },
  };
}

// ── shrinkPicture ─────────────────────────────────────────────────────────

test('a JPEG retries as JPEG where the engine will not write WebP', async (t) => {
  const api = stubEncoder({ encodes: ['image/jpeg', 'image/png'] });
  t.after(api.restore);

  const shrunk = await shrinkPicture(pic('image/jpeg'));
  assert.ok(shrunk, 'a picture must still be shrunk on an engine without WebP');
  assert.equal(shrunk.blob.type, 'image/jpeg', 'and the retry is what is kept');
  assert.deepEqual(shrunk.natural, { w: 4000, h: 3000 }, 'the size the card is laid out by is the picture\'s, not the copy\'s');
  assert.deepEqual(api.asked(), ['image/webp', 'image/jpeg'],
    'WebP is still asked for first - it is the smaller format where it exists');
});

test('a PNG keeps the PNG rather than being flattened onto black', async (t) => {
  const api = stubEncoder({ encodes: ['image/png'] });
  t.after(api.restore);

  const shrunk = await shrinkPicture(pic('image/png'));
  assert.ok(shrunk, 'a PNG must still be shrunk');
  assert.equal(shrunk.blob.type, 'image/png');
  assert.deepEqual(api.asked(), ['image/webp'],
    'no JPEG retry for a source that might be a cut-out: alpha is not ours to lose');
});

test('a pinned type is never substituted', async (t) => {
  const api = stubEncoder({ encodes: ['image/png'] });
  t.after(api.restore);

  // toOpus() tags a track with JPEG cover art: a PNG there is a broken tag.
  const shrunk = await shrinkPicture(pic('image/jpeg'), { type: 'image/jpeg' });
  assert.equal(shrunk, null, 'a caller that pinned a type must not be handed another');
});

test('a substituted encode still has to earn its place', async (t) => {
  const api = stubEncoder({ encodes: ['image/png'], out: 39000 });
  t.after(api.restore);

  // 39000 against a 40000-byte original is a 2.5% saving, under
  // WORTH_IT - the guard that makes keeping a PNG safe: only written to
  // the board if meaningfully smaller.
  const shrunk = await shrinkPicture(pic('image/png', 40000));
  assert.equal(shrunk, null, 'a re-encode that saves nothing must still be refused');
});

test('a picture that moves is left alone, whatever its type says', async (t) => {
  const api = stubEncoder();
  t.after(api.restore);
  const chunk = (name, size) => {
    const b = new Uint8Array(12 + size);
    new DataView(b.buffer).setUint32(0, size);
    b.set(new TextEncoder().encode(name), 4);
    return b;
  };
  const png = (...chunks) => new Blob([Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10), chunk('IHDR', 13), ...chunks], { type: 'image/png' });
  const profile = chunk('iCCP', 6000), picture = chunk('IDAT', 30000);
  assert.ok(await shrinkPicture(png(profile, picture)), 'a still one is shrunk');
  assert.equal(await shrinkPicture(png(profile, chunk('acTL', 8), picture)), null);
  assert.equal(await makeThumb(png(profile, chunk('acTL', 8), picture), 4000), null);

  // A WebP says so in its header, whatever stands before the frames.
  const riff = (name, ...body) => {
    const b = new Uint8Array(8 + body.length);
    b.set(new TextEncoder().encode(name));
    new DataView(b.buffer).setUint32(4, body.length, true);
    b.set(body, 8);
    return b;
  };
  const webp = flags => new Blob([riff('RIFF'), 'WEBP', riff('VP8X', flags, 0, 0, 0, 9, 0, 0, 9, 0, 0),
    riff('ICCP', ...new Uint8Array(8000)), new Uint8Array(30000)], { type: 'image/webp' });
  assert.ok(await makeThumb(webp(0x20), 4000), 'a still one has a thumbnail');
  assert.equal(await makeThumb(webp(0x22), 4000), null);

  // The first frame runs past 4 KB; the second must still be found.
  const frame = [0x21, 0xf9, 4, 0, 5, 0, 0, 0, 0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2,
    ...Array.from({ length: 30 }, () => [255, ...new Array(255).fill(1)]).flat(), 0];
  const gif = frames => new Blob([Uint8Array.from([...Buffer.from('GIF89a'), 1, 0, 1, 0, 0, 0, 0, ...Array(frames).fill(frame).flat(), 0x3b])], { type: 'image/gif' });
  assert.ok(await makeThumb(gif(1), 4000), 'a still one has a thumbnail');
  assert.equal(await makeThumb(gif(2), 4000), null);
});

// ── makeThumb ─────────────────────────────────────────────────────────────

test('a thumbnail is still cut where the engine will not write WebP', async (t) => {
  const api = stubEncoder({ encodes: ['image/png'], out: 3000 });
  t.after(api.restore);

  // The thumbnail is the memory defence for a zoomed-out board.
  const thumb = await makeThumb(pic('image/jpeg', 40000), 4000);
  assert.ok(thumb, 'Safari must get thumbnails');
  assert.equal(thumb.blob.type, 'image/png', 'as whatever the engine could write');
  assert.equal(thumb.width, 100, 'at the usual hundred pixels');
});

test('a thumbnail bigger than its picture is still not a thumbnail', async (t) => {
  const api = stubEncoder({ encodes: ['image/png'], out: 5000 });
  t.after(api.restore);

  const thumb = await makeThumb(pic('image/png', 4000), 4000);
  assert.equal(thumb, null, 'the size guard survives the format change');
});
