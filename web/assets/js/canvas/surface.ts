// Drawing surface: OffscreenCanvas, else a <canvas> (Safari <16.4), as one
// Surface type, and the encode-to-bytes difference between them.

/** A canvas of either kind, with its 2D context already taken. */
export type Surface = {
  canvas: OffscreenCanvas | HTMLCanvasElement,
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D,
};

/** A `w` x `h` surface, or null. `read` for one drawn only to have its pixels
 * read, which Chromium then keeps off the GPU. */
export function surface(w: number, h: number, opts: { alpha?: boolean, read?: boolean } = {}): Surface | null {
  return withContext(offscreen(w, h), opts) || withContext(element(w, h), opts);
}

// Firefox Android constructs an OffscreenCanvas that gives no 2D context, which
// is why surface() tries both kinds.
function withContext(
  canvas: OffscreenCanvas | HTMLCanvasElement | null,
  opts: { alpha?: boolean, read?: boolean },
): Surface | null {
  if (!canvas) return null;
  // Wrapped in try — some engines throw on unknown args.
  let ctx: Surface['ctx'] | null = null;
  try {
    // SAFETY: tsc cannot narrow getContext() across the union. '2d' gives CanvasRenderingContext2D
    // on an element and OffscreenCanvasRenderingContext2D on an OffscreenCanvas - the two arms of Surface['ctx'].
    ctx = canvas.getContext('2d', { alpha: opts.alpha !== false, willReadFrequently: !!opts.read }) as Surface['ctx'] | null;
  } catch { /* the next canvas, or null */ }
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return { canvas, ctx };
}

/** OffscreenCanvas or null. typeof check + try for engines that have the name but refuse the size. */
function offscreen(w: number, h: number): OffscreenCanvas | null {
  if (typeof OffscreenCanvas !== 'function') return null;
  try { return new OffscreenCanvas(w, h); } catch { return null; }
}

/** Ordinary <canvas>, or null in Node (no document). */
function element(w: number, h: number): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const el = document.createElement('canvas');
  el.width = w;
  el.height = h;
  return el;
}

/**
 * Whether this browser hands back the pixels it drew. Firefox fingerprinting
 * protection and Safari Lockdown Mode return blank/random data silently.
 * Probed by drawing a known colour and reading it back (tolerance ±8 per
 * channel). A yes is cached; a no is re-probed each call — Firefox can prompt
 * mid-session. False in Node.
 */
let readable = false;

export function canvasReads(): boolean {
  if (readable) return true;
  readable = probeReads();
  return readable;
}

function probeReads(): boolean {
  const face = surface(2, 2, { alpha: false });
  if (!face) return false;
  try {
    face.ctx.fillStyle = '#3b7dd8';
    face.ctx.fillRect(0, 0, 2, 2);
    const [r, g, b] = face.ctx.getImageData(0, 0, 1, 1).data;
    return Math.abs(r - 0x3b) <= 8 && Math.abs(g - 0x7d) <= 8 && Math.abs(b - 0xd8) <= 8;
  } catch {
    return false;
  }
}

/** WebP, else JPEG (Safari writes no WebP), else null: never PNG, which for a
 *  photograph is tens of times the size. */
export async function surfaceToPhoto(
  face: Surface,
  quality: number,
): Promise<Blob | null> {
  const webp = await surfaceToBlob(face, 'image/webp', quality);
  if (webp?.type.toLowerCase() === 'image/webp' && webp.size) return webp;
  const jpeg = await surfaceToBlob(face, 'image/jpeg', quality);
  return jpeg?.size ? jpeg : null;
}

/** WebP, else JPEG, else whatever the canvas wrote. `jpeg: false` when the
 *  pixels need their alpha, which a JPEG would paint black. */
export async function surfaceToPicture(
  face: Surface,
  quality: number,
  { jpeg = true }: { jpeg?: boolean } = {},
): Promise<Blob | null> {
  const first = await surfaceToBlob(face, 'image/webp', quality);
  if (!first) return null;
  if (first.type.toLowerCase() === 'image/webp' || !jpeg) return first;
  try {
    const out = await surfaceToBlob(face, 'image/jpeg', quality);
    return out?.type.toLowerCase() === 'image/jpeg' ? out : first;
  } catch {
    // No JPEG encoder either: the PNG is still the right pixels.
    return first;
  }
}

/** Whether a picture of this type has no alpha to lose to a JPEG. */
export const isJpeg = (type: string) => /^image\/jpe?g$/i.test(type);

/** Encode as bytes. Check blob.type: an unsupported type comes back as PNG
 *  (toBlob does it silently, convertToBlob rejects and is retried). */
export async function surfaceToBlob(
  { canvas }: Surface,
  type: string,
  quality: number,
): Promise<Blob | null> {
  // Test for the method, not the canvas kind — an engine may ship half the API.
  if ('convertToBlob' in canvas && typeof canvas.convertToBlob === 'function') {
    try {
      return await canvas.convertToBlob({ type, quality });
    } catch {
      try {
        return await canvas.convertToBlob({ type: 'image/png' });
      } catch {
        return null;
      }
    }
  }
  if ('toBlob' in canvas && typeof canvas.toBlob === 'function') {
    return new Promise(resolve => canvas.toBlob(resolve, type, quality));
  }
  return null;
}
