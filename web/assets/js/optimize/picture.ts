// Picture shrinking via createImageBitmap + canvas WebP (JPEG on Safari).
// Surface from canvas/surface.ts for OffscreenCanvas compat (Safari 16.4+).
// The judgement is when NOT to swap — see WORTH_IT below.

import { surface, surfaceToBlob, surfaceToPicture, isJpeg, type Surface } from '../canvas/surface.ts';
import { getAsset, addFile, derivedFile } from '../storage/assets.ts';
import { imageDimensions, jpegExif, HEADER_BYTES } from '../image-header.ts';
import { readGif } from '../import/gif.ts';

/** Max long edge — 1200px is where a card stops being pixel-limited. */
export const MAX_SIDE = 1200;

/** Long edge of the baked display copy carried in the .mbrd (meta.display).
 *  1024 is sharp for any Feed tile and every ordinary card; the canvas swaps in
 *  the original when a card is zoomed past this, so it is a floor, not a ceiling. */
export const DISPLAY_SIDE = 1024;

/** Cover art ceiling — drawn smaller than the card, so a lower limit. */
export const MAX_SIDE_COVER = 600;

/** WebP quality. High enough that a photograph does not band on paper. */
export const QUALITY = 0.82;

/** Minimum saving to justify the quality loss of a re-encode. */
const WORTH_IT = 0.1;

/** Skip: animated (would lose frames), SVG (would lose vectors), AVIF (already small). */
const SKIP = /^image\/(gif|svg\+xml|avif)$/i;

/** A re-encoded picture, with what it cost before and after. */
export type ShrunkPicture = {
  blob: Blob,
  width: number,
  height: number,
  /** The picture's own size, upright, as measureSize() would answer it. */
  natural: { w: number, h: number },
};

/** What a caller may ask of a shrink; every field has a default. */
export type ShrinkOptions = {
  maxSide?: number,
  quality?: number,
  type?: string,
};

/** A decoded picture to draw a copy from, the size the picture itself has the
 *  way up it is seen, and the EXIF turn its pixels still need (1 is none). */
type Decoded = { image: ImageBitmap | VideoFrame, w: number, h: number, turn: number };

/** EXIF's eight ways up, as canvas transforms of a unit box. */
const TURNS = [
  [1, 0, 0, 1, 0, 0], [-1, 0, 0, 1, 1, 0], [-1, 0, 0, -1, 1, 1], [1, 0, 0, -1, 0, 1],
  [0, 1, 1, 0, 0, 0], [0, 1, -1, 0, 1, 0], [0, -1, -1, 0, 1, 1], [0, -1, 1, 0, 0, 1],
];

/** Draw `got` over the whole of a w by h face, the right way up. */
function drawUpright({ ctx }: Surface, { image, turn }: Decoded, w: number, h: number) {
  if (turn === 1) return void ctx.drawImage(image, 0, 0, w, h);
  const [a, b, c, d, e, f] = TURNS[turn - 1];
  ctx.setTransform(a, b, c, d, e * w, f * h);
  if (turn > 4) ctx.drawImage(image, 0, 0, h, w);
  else ctx.drawImage(image, 0, 0, w, h);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
}

// A picture decoded with at least `side` pixels on its long edge, with a third to
// spare. ImageDecoder decodes a JPEG straight to a fraction of its size, much
// faster than createImageBitmap(). How a VideoFrame carries an EXIF turn varies
// by version, so the decoder is told there is none and drawUpright() makes it.
async function decodeAtLeast(blob: Blob, side: number): Promise<Decoded> {
  const small = await decodeScaled(blob, side * 1.3).catch(() => null);
  if (small) return small;
  const image = await createImageBitmap(blob);
  return { image, w: image.width, h: image.height, turn: 1 };
}

async function decodeScaled(blob: Blob, side: number): Promise<Decoded | null> {
  if (typeof ImageDecoder !== 'function' || !isJpeg(blob.type)) return null;
  const data = await blob.arrayBuffer();
  const head = new Uint8Array(data, 0, Math.min(data.byteLength, HEADER_BYTES));
  const dims = imageDimensions(head);
  const exif = jpegExif(head);
  if (!dims || !exif || (exif.turn > 1 && !exif.turnAt)) return null;
  // `data` is this function's own copy of the file.
  if (exif.turnAt) head[exif.turnAt] = 1;
  const { turn } = exif;
  const eighths = Math.ceil(8 * side / Math.max(dims.w, dims.h));
  if (eighths >= 8) return null;
  const decoder = new ImageDecoder({
    data, type: 'image/jpeg',
    desiredWidth: Math.ceil(dims.w * eighths / 8), desiredHeight: Math.ceil(dims.h * eighths / 8),
  });
  try {
    const { image } = await decoder.decode();
    return turn > 4 ? { image, w: dims.h, h: dims.w, turn } : { image, ...dims, turn };
  } finally {
    decoder.close();
  }
}

/** Shrink this picture, or null if it should be left alone. */
export async function shrinkPicture(
  blob: Blob | null | undefined,
  { maxSide = MAX_SIDE, quality = QUALITY, type = 'image/webp' }: ShrinkOptions = {},
): Promise<ShrunkPicture | null> {
  if (!blob || !/^image\//i.test(blob.type) || SKIP.test(blob.type)) return null;
  // Animated WebP or PNG: canvas would freeze it, so check by bytes, not type.
  if (await isAnimated(blob)) return null;

  let got: Decoded;
  try {
    got = await decodeAtLeast(blob, maxSide);
  } catch {
    // Cannot decode — leave it alone.
    return null;
  }

  try {
    const scale = Math.min(1, maxSide / Math.max(got.w, got.h));
    const w = Math.max(1, Math.round(got.w * scale));
    const h = Math.max(1, Math.round(got.h * scale));
    // Already inside ceiling and in the right format — keep original bytes.
    if (scale === 1 && blob.type.toLowerCase() === type) return null;

    // Via canvas/surface.ts for OffscreenCanvas compat (Safari 16.4+).
    const face = surface(w, h);
    if (!face) return null;
    drawUpright(face, got, w, h);

    const out = await encodeShrunk(face, type, quality, blob.type);
    if (!out) return null;
    // Only keep if the saving exceeds WORTH_IT.
    if (out.size > blob.size * (1 - WORTH_IT)) return null;
    return {
      blob: out, width: w, height: h,
      natural: { w: got.w, h: got.h },
    };
  } finally {
    got.image.close?.();
  }
}

// Encode the shrunk canvas. An engine that cannot write the type asked for
// returns a PNG (every Safari, for WebP). A pinned type that misses is null
// (toOpus needs exact JPEG). A missed WebP default retries JPEG for JPEG
// sources, else keeps PNG for transparency.
async function encodeShrunk(
  face: Surface,
  type: string,
  quality: number,
  sourceType: string,
): Promise<Blob | null> {
  if (type === 'image/webp') return surfaceToPicture(face, quality, { jpeg: isJpeg(sourceType) });
  const out = await surfaceToBlob(face, type, quality);
  return out?.type.toLowerCase() === type ? out : null;
}

// Bake one display copy (meta.display) from a stored original, for boards written
// before import did. Returns its hash, or null when the original already serves.
// The caller sets meta.display (state.ts noteDisplay).
export async function bakeDisplayFor(hash: string): Promise<string | null> {
  const asset = getAsset(hash);
  if (!asset) return null;
  const made = await shrinkPicture(asset.blob, { maxSide: DISPLAY_SIDE }).catch(() => null);
  if (!made) return null;
  return addFile(derivedFile(made.blob, 'display'));
}

/** Thumbnail width — matches the widest a card is drawn at thumb zoom. */
const THUMB_SIDE = 100;

/** Low quality is fine — thumbnails are always displayed below 1:1. */
const THUMB_QUALITY = 0.5;

/** A thumbnail: the small bytes and the size they were written at. */
export type Thumbnail = { blob: Blob, width: number, height: number, cutout: boolean };

// A 100px-wide thumbnail, or null for SVG, animated, already small or
// undecodable. `naturalWidth`, when known, lets the decoder resize directly
// instead of allocating the full bitmap (about 96 MB at 6000 wide). A browser
// that ignores resizeWidth still works, since `scale` comes from what arrived.
export async function makeThumb(
  blob: Blob | null | undefined,
  naturalWidth = 0,
): Promise<Thumbnail | null> {
  if (!blob || !/^image\//i.test(blob.type)) return null;
  if (/^image\/svg\+xml$/i.test(blob.type)) return null;
  if (await isAnimated(blob)) return null;
  // Refused before the decode when the width is known.
  if (naturalWidth && naturalWidth <= THUMB_SIDE) return null;

  let bmp;
  try {
    bmp = naturalWidth > THUMB_SIDE
      ? await createImageBitmap(blob, { resizeWidth: THUMB_SIDE, resizeQuality: 'high' })
      : await createImageBitmap(blob);
  } catch {
    return null;
  }
  try {
    if (!bmp.width || (naturalWidth || bmp.width) <= THUMB_SIDE) return null;
    const scale = THUMB_SIDE / bmp.width;
    const w = THUMB_SIDE;
    const h = Math.max(1, Math.round(bmp.height * scale));
    const face = surface(w, h);
    if (!face) return null;   // one more thing this browser cannot do - see shrinkPicture()
    face.ctx.drawImage(bmp, 0, 0, w, h);
    // Read off the bitmap already here, to avoid a second decode.
    const cutout = looksCutOut(face.ctx, w, h);
    const out = await surfaceToBlob(face, 'image/webp', THUMB_QUALITY);
    // Whatever type came back is kept: no Safari encodes WebP from a canvas, and a
    // thumbnail is the memory defence for a zoomed-out board. No JPEG fallback, which
    // would flatten a cut-out's transparency.
    if (!out) return null;
    // A thumbnail that outweighs its original is not worth keeping.
    if (out.size >= blob.size) return null;
    return { blob: out, width: w, height: h, cutout };
  } finally {
    bmp.close?.();
  }
}

// Does this picture look cut out, a shape on a transparent ground? Read the
// pixels, not the header: many opaque screenshots are saved with alpha. A cut-out
// does not reach its corners, so the outer ring must be two-thirds clear. A
// wholly transparent image is refused: its card could not be grabbed.
function looksCutOut(ctx: Surface['ctx'], w: number, h: number): boolean {
  if (w < 3 || h < 3) return false;
  let clear = 0;
  let ring = 0;
  let opaque = 0;
  // One readback, not four strips.
  let data;
  try {
    data = ctx.getImageData(0, 0, w, h).data;
  } catch {
    return false;   // a tainted or zero-sized canvas: no guess rather than a wrong one
  }
  for (let y = 0; y < h; y++) {
    const edgeRow = y === 0 || y === h - 1;
    for (let x = 0; x < w; x++) {
      if (!edgeRow && x !== 0 && x !== w - 1) continue;
      const a = data[(y * w + x) * 4 + 3];
      ring++;
      if (a < 16) clear++;
    }
  }
  // Is there anything solid at all? Middle row and column only.
  for (let x = 0; x < w; x++) if (data[((h >> 1) * w + x) * 4 + 3] > 240) opaque++;
  for (let y = 0; y < h; y++) if (data[(y * w + (w >> 1)) * 4 + 3] > 240) opaque++;
  return ring > 0 && clear / ring >= 0.66 && opaque > 0;
}

// Whether these bytes hold more than one frame, read from the file because the
// MIME type cannot say. GIF: frames counted. PNG: an 'acTL' chunk. WebP: an
// 'ANIM' chunk.
export async function isAnimated(blob: Blob): Promise<boolean> {
  const head = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
  const tag = String.fromCharCode(...head.subarray(0, 4));
  if (tag === 'GIF8') {
    try {
      return readGif(new Uint8Array(await blob.arrayBuffer())).frames.length > 1;
    } catch {
      return false;
    }
  }
  if (tag === '\x89PNG') {
    // Chunk by chunk, since a colour profile can stand in front of it. Bounded:
    // a real file has a handful before its picture.
    for (let at = 8, i = 0; at + 8 <= blob.size && i < 256; i++) {
      const chunk = new DataView(await blob.slice(at, at + 8).arrayBuffer());
      const name = chunk.getUint32(4);
      if (name === 0x6163544c) return true;                    // acTL
      if (name === 0x49444154) return false;                   // IDAT
      at += 12 + chunk.getUint32(0);
    }
    return false;
  }
  if (tag === 'RIFF') {
    for (let i = 12; i < head.length - 4; i += 2) {
      if (String.fromCharCode(head[i], head[i + 1], head[i + 2], head[i + 3]) === 'ANIM') return true;
    }
    return false;
  }
  return false;
}
