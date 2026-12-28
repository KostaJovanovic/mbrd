// A copied picture card also puts its picture on the system clipboard, so it
// pastes into other apps. No text goes with it: some apps take the text and drop
// the picture. A paste here tells our own picture from a new one by its pixels.

import { byId } from '../state.ts';
import { cardPicture } from './snapshot.ts';

/** Side of the small copy two pictures are compared at. */
const PROBE = 16;
/** Mean difference per channel, 0 to 255, still read as the same picture. */
const SAME = 4;

type Probe = { w: number, h: number, px: Uint8ClampedArray };

/** The picture last put on the system clipboard, or null once something else was. */
let copied: Probe | null = null;
let turn = 0;

export const pictureCopied = () => copied !== null;

function probe(src: CanvasImageSource, w: number, h: number): Probe | null {
  const small = document.createElement('canvas');
  small.width = small.height = PROBE;
  const ctx = small.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(src, 0, 0, PROBE, PROBE);
  return { w, h, px: ctx.getImageData(0, 0, PROBE, PROBE).data };
}

export function sameProbe(a: Probe, b: Probe): boolean {
  if (a.w !== b.w || a.h !== b.h || a.px.length !== b.px.length) return false;
  let sum = 0;
  for (let i = 0; i < a.px.length; i++) sum += Math.abs(a.px[i] - b.px[i]);
  return sum / a.px.length < SAME;
}

/**
 * Put one picture card's picture on the system clipboard in place of the text
 * the copy left there. Any other selection keeps its text. Called inside the
 * press: the write is started at once and handed the picture as a promise.
 */
export function copyPicture(ids: Iterable<string>): void {
  const mine = ++turn;
  copied = null;
  const [id, ...more] = ids;
  const item = id && !more.length ? byId(id) : null;
  if (item?.type !== 'image' || typeof ClipboardItem !== 'function' || !navigator.clipboard?.write) return;
  let seen: Probe | null = null;
  const png = cardPicture(item).then(canvas => new Promise<Blob>((resolve, reject) => {
    if (!canvas) { reject(new Error('the picture could not be drawn')); return; }
    seen = probe(canvas, canvas.width, canvas.height);
    canvas.toBlob(blob => { if (blob) resolve(blob); else reject(new Error('the picture could not be encoded')); }, 'image/png');
  }));
  // Awaited by the write, which may refuse before it looks at it.
  png.catch(() => {});
  navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]).then(() => {
    if (mine === turn) copied = seen;
  }, err => {
    // The text is still there, and a paste here goes by that.
    console.warn('[mbrd] the picture did not reach the clipboard:', err);
  });
}

/** Whether a pasted picture is the one copyPicture() put there. */
export async function isCopiedPicture(file: Blob): Promise<boolean> {
  const was = copied;
  if (!was) return false;
  try {
    const bmp = await createImageBitmap(file);
    const now = probe(bmp, bmp.width, bmp.height);
    bmp.close();
    return !!now && sameProbe(was, now);
  } catch {
    return false;
  }
}
