// The classic worker for the vendored heic2any. It is a worker because decoding
// takes a second, and embind needs `new Function`, which the page CSP refuses:
// web/_headers drops it for this file (tests/csp.test.js).
//   { id, bytes }  ->  { id, blob } | { id, error }

// heic2any expects a page: `window`, and a `document` that makes a canvas with
// toBlob(), here an OffscreenCanvas.
self.window = self;
self.document = {
  createElement(tag) {
    if (tag !== 'canvas') return {};
    const canvas = new OffscreenCanvas(1, 1);
    canvas.toBlob = (done, type, quality) => {
      canvas.convertToBlob({ type, quality }).then(done, () => done(null));
    };
    return canvas;
  },
};

importScripts('../../vendor/heic2any/heic2any.min.js');

/** JPEG because every engine decodes it, and Safari's canvas cannot write WebP.
 *  The same number import/heif.ts writes its own output at. */
const QUALITY = 0.92;

self.onmessage = async (e) => {
  const { id, bytes } = e.data || {};
  try {
    // A sequence for a burst or a depth map; the first image is the picture.
    const out = await self.heic2any({
      blob: new Blob([bytes]), toType: 'image/jpeg', quality: QUALITY,
    });
    const blob = Array.isArray(out) ? out[0] : out;
    if (!blob || !blob.size) throw new Error('the decoder returned nothing');
    self.postMessage({ id, blob });
  } catch (err) {
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};
