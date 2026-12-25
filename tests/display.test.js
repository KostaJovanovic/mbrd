// canvas/display.ts: a job started before clearDisplay() (new board or sharpness
// change) publishes nothing and creates no object URL. Also the decode queue and
// which picture stands in for a copy.

import { test } from 'node:test';
import assert from 'node:assert/strict';
// No cache-busting query: it would be a second, empty registry, and every miss
// would look like a pass.
import { putAsset, clearAssets, assetURL } from '../web/assets/js/storage/assets.ts';
import { quality } from '../web/assets/js/quality.ts';
import { saveMatte } from '../web/assets/js/storage/matte-cache.ts';
import { fakeIndexedDB } from './helpers.js';

// For the cut-out cache. In time despite the imports: idb.ts reads the global
// only in open().
globalThis.indexedDB = fakeIndexedDB();

/** A blob-alike with what display.ts and putAsset read. */
const imageBlob = (type = 'image/png') => ({ type, size: 1024, slice: () => new Blob() });

/**
 * Stubs the browser APIs display.ts uses, decode held open until release().
 * Always restore(): the stubbed URL would break `new URL()` elsewhere.
 */
function stubImageAPIs({ encodes = ['image/webp'] } = {}) {
  const saved = ['createImageBitmap', 'OffscreenCanvas', 'URL']
    .map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  const restore = () => {
    for (const [name, desc] of saved) {
      if (desc) Object.defineProperty(globalThis, name, desc);
      else delete globalThis[name];
    }
  };
  let release;
  const decoding = new Promise(r => { release = r; });
  let created = 0;
  let revoked = 0;
  let live = 0;
  let peak = 0;

  // A decode is live until the bitmap closes; two at once is the blow-up.
  globalThis.createImageBitmap = () => {
    peak = Math.max(peak, ++live);
    return decoding.then(() => ({
      width: 4000, height: 3000, close() { live--; },
    }));
  };

  // Per spec an unsupported type comes back as PNG (Safari, for WebP).
  const asked = [];
  globalThis.OffscreenCanvas = class {
    constructor(w, h) { this.width = w; this.height = h; }
    getContext() { return { drawImage() {}, imageSmoothingEnabled: true, imageSmoothingQuality: '' }; }
    async convertToBlob({ type } = {}) {
      asked.push(type);
      return { type: encodes.includes(type) ? type : 'image/png', size: 64 };
    }
  };

  globalThis.URL = {
    createObjectURL: () => `blob:copy-${++created}`,
    revokeObjectURL: () => { revoked++; },
  };

  return { release, restore, urls: () => created, revoked: () => revoked, peak: () => peak, asked: () => asked };
}

// Each test imports its own display.ts; the shared registry is emptied.
let n = 0;
const freshDisplay = () => { clearAssets(); return import(`../web/assets/js/canvas/display.ts?case=${n++}`); };

test('a copy generated across a clear is discarded, not published', async (t) => {
  const api = stubImageAPIs();
  t.after(api.restore);
  const { ensureDisplay, displayURLReady, clearDisplay } = await freshDisplay();

  putAsset('h1', imageBlob());
  const job = ensureDisplay('h1');      // parks inside createImageBitmap
  clearDisplay();                       // the board changes under it
  api.release();                        // the decode finishes afterwards

  assert.equal(await job, null, 'a job outlived by a clear must resolve to null');
  assert.equal(displayURLReady('h1'), null, 'the cleared cache must stay empty');
  assert.equal(api.urls(), 0, 'a refused job must not create an object URL');
});

test('a copy of a hash purged while it was being made is not published', async (t) => {
  // The bin purge calls forgetDisplay(); the running job must be refused too.
  const api = stubImageAPIs();
  t.after(api.restore);
  const { ensureDisplay, displayURLReady, forgetDisplay } = await freshDisplay();

  putAsset('p1', imageBlob());
  const job = ensureDisplay('p1');
  forgetDisplay(['p1']);
  api.release();

  assert.equal(await job, null, 'a job outlived by a purge must resolve to null');
  assert.equal(displayURLReady('p1'), null, 'the purged hash must stay out of the cache');
  assert.equal(api.urls(), 0, 'a refused job must not create an object URL');

  // The same bytes brought back later are made again as usual.
  const again = ensureDisplay('p1');
  api.release();
  assert.match(await again, /^blob:copy-/);
});

test('a clear does not reset the queue, so decodes stay serialized', async (t) => {
  const api = stubImageAPIs();
  t.after(api.restore);
  const { ensureDisplay, clearDisplay } = await freshDisplay();

  putAsset('a', imageBlob());
  putAsset('b', imageBlob());

  const first = ensureDisplay('a');     // holds the one permitted decode
  clearDisplay();
  const second = ensureDisplay('b');    // must queue behind it, not start beside it

  // Drain microtasks so a wrong second decode would have started.
  for (let i = 0; i < 10; i++) await Promise.resolve();
  assert.equal(api.peak(), 1, 'a clear must not let a second decode start beside a live one');

  api.release();
  await first;
  await second;
  assert.equal(api.peak(), 1, 'and the whole run never holds two decodes at once');
});

test('generation still works normally when no clear intervenes', async (t) => {
  const api = stubImageAPIs();
  t.after(api.restore);
  const { ensureDisplay, displayURLReady } = await freshDisplay();

  putAsset('h2', imageBlob());
  const job = ensureDisplay('h2');
  api.release();

  const url = await job;
  assert.match(url, /^blob:copy-/, 'an uninterrupted job publishes its copy');
  assert.equal(displayURLReady('h2'), url, 'and the copy is cached for re-mounts');
});

// Safari cannot encode WebP from a canvas. Returning null would mount every
// original at full resolution and kill the tab.
test('a copy is still published where the engine cannot write WebP', async (t) => {
  const api = stubImageAPIs({ encodes: ['image/png'] });
  t.after(api.restore);
  const { ensureDisplay, displayURLReady } = await freshDisplay();

  putAsset('png', imageBlob('image/png'));
  const job = ensureDisplay('png');
  api.release();

  assert.match(await job, /^blob:copy-/, 'a PNG copy is a bounded copy and must be kept');
  assert.match(displayURLReady('png'), /^blob:copy-/, 'and it must be cached like any other');
});

// Only a JPEG source retries as JPEG: a PNG may have alpha.
test('a JPEG source retries as JPEG where WebP is refused, a PNG one does not', async (t) => {
  const api = stubImageAPIs({ encodes: ['image/jpeg', 'image/png'] });
  t.after(api.restore);
  const { ensureDisplay } = await freshDisplay();

  putAsset('jpg', imageBlob('image/jpeg'));
  putAsset('png', imageBlob('image/png'));
  const jpg = ensureDisplay('jpg');
  const png = ensureDisplay('png');
  api.release();
  await jpg;
  await png;

  assert.deepEqual(api.asked(), ['image/webp', 'image/jpeg', 'image/webp'],
    'the JPEG source asks twice and the PNG source keeps what came out');
});

// A copy costs a decode and an encode at every start; not worth a few percent.
test('a copy barely smaller than its source is not made', async () => {
  const { copyScale } = await freshDisplay();
  assert.equal(copyScale(1200, 1152), 1, 'a 4% shave shows the source');
  assert.equal(copyScale(1260, 1152), 1, 'so does a tenth');
  assert.ok(Math.abs(copyScale(1200, 1024) - 1024 / 1200) < 1e-9, 'Soft on the same picture still copies');
  assert.ok(Math.abs(copyScale(4000, 1280) - 0.32) < 1e-9, 'and a camera original always does');
  assert.equal(copyScale(800, 1280), 1, 'a picture under the ceiling was never copied');
});

/** A Blob with only a PNG header saying w x h. */
function pngHeader(w, h) {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const dv = new DataView(b.buffer);
  dv.setUint32(16, w);
  dv.setUint32(20, h);
  return new Blob([b], { type: 'image/png' });
}

/** Run `fn` with the sharpness dial at `px`, put back afterwards. */
async function atSharpness(px, fn) {
  const was = quality.sharpness;
  quality.sharpness = px;
  try { return await fn(); } finally { quality.sharpness = was; }
}

// Where the board carries a baked 1024 copy it is shown, decided by the header.
test('a picture a copy would shrink shows the baked copy, without a decode', async (t) => {
  const api = stubImageAPIs();
  t.after(api.restore);
  const { ensureDisplay, displayURLReady } = await freshDisplay();

  putAsset('camera', pngHeader(4000, 3000));
  putAsset('baked', imageBlob('image/webp'));
  const url = await atSharpness(1280, () => ensureDisplay('camera', null, null, false, 'baked'));

  assert.equal(url, assetURL('baked'), 'the baked copy is what the card shows');
  assert.equal(displayURLReady('camera'), url, 'and a re-mount finds it synchronously');
  assert.equal(api.peak(), 0, 'no decode was started for it');
});

test('a picture no copy would shrink shows its source, without a decode', async (t) => {
  const api = stubImageAPIs();
  t.after(api.restore);
  const { ensureDisplay } = await freshDisplay();

  putAsset('optimised', pngHeader(1200, 900));
  putAsset('baked', imageBlob('image/webp'));
  const url = await atSharpness(1152, () => ensureDisplay('optimised', null, null, false, 'baked'));

  assert.equal(url, assetURL('optimised'), 'under a tenth to shave, the source itself');
  assert.equal(api.peak(), 0, 'learnt from the header, not a decode');
});

test('a copy is still made where there is nothing baked, or the card is edited', async (t) => {
  const api = stubImageAPIs();
  t.after(api.restore);
  const { ensureDisplay } = await freshDisplay();

  putAsset('old', pngHeader(4000, 3000));
  putAsset('cropped', pngHeader(4000, 3000));
  putAsset('baked', imageBlob('image/webp'));
  const crop = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 };
  const [plain, edited] = await atSharpness(1280, () => {
    const jobs = [ensureDisplay('old'), ensureDisplay('cropped', crop, null, false, 'baked')];
    api.release();
    return Promise.all(jobs);
  });

  assert.match(plain, /^blob:copy-/, 'an old board with no baked copy makes its own');
  assert.match(edited, /^blob:copy-/, 'and a crop is never the uncropped baked copy');
  assert.notEqual(edited, assetURL('baked'));
});

// A cached cut-out needs no decode, so it skips the queue. The timeout: a
// regression would hang, not fail.
test('a cached cut-out does not wait behind a full-resolution decode', { timeout: 5000 }, async (t) => {
  const api = stubImageAPIs();
  t.after(api.restore);
  const { ensureDisplay, matteVariant } = await freshDisplay();

  putAsset('slow', imageBlob('image/jpeg'));
  putAsset('cut', imageBlob('image/png'));
  // As an earlier load left it.
  await saveMatte('cut', matteVariant('cut', null, null), new Blob([new Uint8Array(2048)]));

  // Holds the one decode until after the assertions.
  const parked = ensureDisplay('slow');
  const quick = ensureDisplay('cut', null, null, true);

  assert.match(await quick, /^blob:copy-/, 'the cached copy is published while the decode is parked');
  assert.equal(api.peak(), 1, 'and it started no decode of its own');

  api.release();
  await parked;
});
