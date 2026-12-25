// The worker for the vendored TIFF decoder, off the main thread since a scan can
// be hundreds of megapixels. Classic: UTIF.js needs importScripts and self.pako.
//
//   { id, bytes, lift }  ->  { id, blob, w, h } | { id, pixels } | { id, error }
// The declared size is checked before pixels are read. `pixels` is the question
// of consent.ts; a second call with `lift` decodes.

importScripts('../../vendor/pako/pako_inflate.min.js', '../../vendor/utif/UTIF.js');

// ---------------------------------------------------------------------------
// Guards in front of UTIF._readIFD, which every directory goes through: UTIF
// follows offsets with no memory (a self-pointing directory loops for ever) and
// expands any count claimed. Plain Errors, never `pixels`; the vendored file is
// unchanged.
// ---------------------------------------------------------------------------

/** Bytes per value of each TIFF type UTIF expands into an array. */
const TYPE_BYTES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

/** Nesting deeper than any writer uses. A SubIFD that names an ancestor
 *  recurses until the stack gives out; this stops it well before. */
const MAX_DEPTH = 16;

/** One decode's state. Set by decode() around the synchronous UTIF.decode. */
let guard = null;

const readIFD = self.UTIF._readIFD;
self.UTIF._readIFD = function (bin, data, offset, _ifds, depth, _debug) {
  if (guard) {
    if (depth > MAX_DEPTH) throw new Error('image directories nest too deep');
    // Depth 0 is a page chain: the main one, or a Nikon note's. A chain that
    // comes back to a directory it has read loops for ever.
    if (depth === 0) {
      let seen = guard.chains.get(data);
      if (!seen) guard.chains.set(data, seen = new Set());
      if (seen.has(offset)) throw new Error('the image directories point back into themselves');
      seen.add(offset);
    }
    // An honest file stores each array once: cap one count and the total, which
    // catches many directories sharing one array.
    const count = bin.readUshort(data, offset);
    let work = 1;
    for (let i = 0; i < count; i++) {
      const at = offset + 2 + i * 12;
      const size = TYPE_BYTES[bin.readUshort(data, at + 2)];
      if (!size) continue;
      const num = bin.readUint(data, at + 4);
      if (num * size > data.length) throw new Error('an image directory entry is longer than the file');
      work += num;
    }
    guard.left -= work;
    if (guard.left < 0) throw new Error('the image directories ask for more than the file holds');
  }
  return readIFD.apply(this, arguments);
};

/** UTIF.decode with the guard above on. */
function directories(bytes) {
  guard = { chains: new WeakMap(), left: 2 * bytes.byteLength + 65536 };
  try {
    return self.UTIF.decode(bytes);
  } finally {
    guard = null;
  }
}

/** IMPORT_LIMITS.pixels (import/budget.ts), repeated: a classic worker cannot
 *  import. 256 MB of RGBA. A ceiling to ask about, not a refusal. */
const MAX_PIXELS = 64 * 1024 * 1024;

/** How the raster comes back. WebP because it is what the PDF path already
 *  writes, and because a lossless PNG of a 200-megapixel scan is not a card. */
const OUT_TYPE = 'image/webp';
const OUT_QUALITY = 0.9;

self.onmessage = async e => {
  const { id, bytes, lift } = e.data || {};
  try {
    const out = await decode(bytes, !!lift);
    self.postMessage({ id, ...out });
  } catch (err) {
    // The message, not the error: an Error does not survive structured cloning
    // with its stack, and the caller only reports this to the console anyway.
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};

async function decode(bytes, lift) {
  const ifds = directories(bytes);
  if (!ifds || !ifds.length) throw new Error('no image directory');

  // The largest page (writers put thumbnails first, or a pyramid), from tags
  // 256 and 257 before any decoding.
  let best = null;
  let bestPx = 0;
  for (const ifd of ifds) {
    const w = Math.round(Number(ifd.t256 && ifd.t256[0]) || 0);
    const h = Math.round(Number(ifd.t257 && ifd.t257[0]) || 0);
    if (!(w > 0 && h > 0)) continue;
    const px = w * h;
    if (px > bestPx) { best = ifd; bestPx = px; }
  }
  if (!best) throw new Error('no page with a size');
  // Reported rather than thrown: this is a question for the person, and the
  // numbers are what they need to answer it. See the head of this file.
  if (bestPx > MAX_PIXELS && !lift) {
    return {
      pixels: bestPx,
      w: Math.round(Number(best.t256[0])),
      h: Math.round(Number(best.t257[0])),
    };
  }

  self.UTIF.decodeImage(bytes, best, ifds);
  const rgba = self.UTIF.toRGBA8(best);
  const w = best.width;
  const h = best.height;
  // The decode's width and height can disagree with a lying directory.
  if (!(w > 0 && h > 0) || rgba.length < w * h * 4) throw new Error('decoded to nothing');

  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d context in this worker');
  ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, w * h * 4), w, h), 0, 0);
  const blob = await canvas.convertToBlob({ type: OUT_TYPE, quality: OUT_QUALITY });
  return { blob, w, h };
}
