// A picture's subject alone, for the box of one's own cut-outs (ui/cutout-box.ts),
// which the page at /collage has too, so nothing here knows of a board: cut
// out, trimmed, and a GIF frame by frame into a WebP that moves. Says which way
// round it should lie, since a subject that runs off its photo ends in a
// straight cut, which belongs on the window's edge.

import { itemCrop, itemFlip, itemRotate, type Item } from '../board-model.ts';
import { awaitFineMatte, cutout, matteAvailable, MODEL_NAME } from '../canvas/matte.ts';
import { CELLS, snapTo, things } from '../canvas/outline.ts';
import { isJpeg, surface, surfaceToBlob, surfaceToPicture, type Surface } from '../canvas/surface.ts';
import { gifPictures, readGif, type Gif } from '../import/gif.ts';
import { busy, toast } from '../notify.ts';
import { animatedWebp, type WebpFrame } from '../optimize/webp-animation.ts';
import type { Crop, Turn } from '../canvas/display.ts';
import { addCutout, replaceCutout } from '../storage/cutouts.ts';
import { ask } from './dialog.ts';

/** The long edge a picture is kept at. An edge piece never needs more; a GIF's frames add up. The small copy is for a tile or a letter. */
const KEEP_EDGE = 1600, GIF_EDGE = 720, SMALL_EDGE = 256;
/** Alpha below this is background, when a cut-out is trimmed to its subject. */
const CROP_ALPHA = 16;

/** What a cut-out was cut from, at the same scale, and where in it its corner lay. */
export type Photo = { blob: Blob, x: number, y: number };
/** `shape` is its width over its height. A GIF's has no photo: it would be one for every frame. */
export type Cut = { blob: Blob, flip: boolean, shape: number, photo?: Photo };
export type Box = { x: number, y: number, w: number, h: number };

/** A picture to cut, and the card it is on when there is one. */
export type Source = { name: string, blob: Blob, item?: Item };

/** Ask for picture files. None when the window is closed. */
export function pickPictures(): Promise<File[]> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.multiple = true;
    input.addEventListener('change', () => resolve([...input.files ?? []]), { once: true });
    input.addEventListener('cancel', () => resolve([]), { once: true });
    input.click();
  });
}

/**
 * Cut the subjects out of each picture, showing how far it is, and hand each to
 * `keep`. Answers the names of those with no subject, for sayUncut().
 */
export async function cutOut(asked: readonly Source[], keep: (made: Cut) => void | Promise<void>): Promise<string[]> {
  const failed: string[] = [];
  if (!asked.length) return failed;
  if (!matteAvailable()) { toast('This browser cannot cut a picture out of its background', 'error'); return failed; }
  const files: (Source & { gif: Gif | null })[] = [];
  for (const file of asked) {
    const gif = await movingGif(file.blob);
    if (gif && await ask({
      title: `Cut out all ${gif.frames.length} frames?`,
      body: `${file.name} is a GIF, and each frame is cut out on its own, which can take a while. You can cancel while it runs.`,
      go: 'Cut them out', danger: false,
    }) !== 'go') continue;
    files.push({ ...file, gif });
  }
  if (!files.length) return failed;
  // What is cut here is kept, so the better model is waited for the first time.
  const model = busy('Fetching the cut-out model');
  try { await awaitFineMatte(share => model.step(Math.round(share * 100), 100)); } finally { model.end(); }
  let stopped = false;
  const job = busy('Cutting out', { onCancel: () => { stopped = true; } });
  try {
    for (const [i, file] of files.entries()) {
      if (stopped) break;
      job.step(i, files.length);
      const { gif } = file;
      const moving = gif && await cutGif(gif, done => { job.step(done, gif.frames.length); return !stopped; });
      const made = gif ? [moving].flatMap(one => one ?? []) : await cutPicture(file.blob, itemCrop(file.item), itemRotate(file.item), itemFlip(file.item));
      if (stopped) break;
      for (const one of made) await keep(one);
      if (!made.length) failed.push(file.name);
    }
  } finally {
    job.end();
  }
  return failed;
}

/** A cut-out's copy for the grid and the letters. A moving one's is its first frame. */
async function smallOf(blob: Blob): Promise<Blob> {
  const img = await createImageBitmap(blob), k = Math.min(1, SMALL_EDGE / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k)), face = surface(w, h);
  face?.ctx.drawImage(img, 0, 0, w, h);
  img.close();
  return (face && await surfaceToPicture(face, 0.9, { jpeg: false })) ?? blob;
}

/** Put a cut-out in the box (storage/cutouts.ts), in a group when one is named. Answers its id. */
export const keepCut = async (cut: Pick<Cut, 'blob' | 'flip' | 'photo'>, group?: string) => addCutout({ ...cut, small: await smallOf(cut.blob) }, group);

/** The same for one put right with the brush, in the old one's place. */
export const keepEdit = async (id: string, { blob, now }: { blob: Blob, now: Box }) => replaceCutout(id, { blob, small: await smallOf(blob), x: now.x, y: now.y });

/** Say which pictures had nothing to cut out, if any. */
export function sayUncut(failed: readonly string[]) {
  if (failed.length) toast(failed.length === 1 ? `No subject found to cut out of ${failed[0]}` : `No subject found to cut out of ${failed.length} pictures`, 'error');
}

/** A GIF of more than one frame, or null for any other picture. */
async function movingGif(blob: Blob): Promise<Gif | null> {
  try {
    const gif = readGif(new Uint8Array(await blob.arrayBuffer()));
    return gif.frames.length > 1 ? gif : null;
  } catch {
    return null;
  }
}

/** A picture's subject alone, or each when there are several apart from one another; none when it cannot be read or has no subject. */
async function cutPicture(blob: Blob, crop: Crop = null, turn: Turn = null, over: { x: boolean, y: boolean } | null = null): Promise<Cut[]> {
  const face = await decode(blob, crop, turn, over);
  if (!face) return [];
  // Before the cut, which is made in it. Kept for the brush (ui/cut-editor.ts) to bring back from.
  const photo = await surfaceToPicture(face, 0.85, { jpeg: isJpeg(blob.type) });
  // One with nothing behind it is cut out already, and is as it was meant.
  const clear = isClear(face);
  if (!clear && !(await cutClean(face))) return [];
  const out: Cut[] = [];
  for (const one of clear ? [face] : apart(face)) {
    const found = subject(one), small = found && trim(one, found.box);
    const made = small && await surfaceToPicture(small, 0.9, { jpeg: false });
    if (found && made) out.push({ blob: made, flip: found.cut > 0, shape: found.box.w / found.box.h, ...(photo && { photo: { blob: photo, x: found.box.x, y: found.box.y } }) });
  }
  return out;
}

/** The background taken off. The small model's outline is rough, so it is moved to the photo's own edges; the better one's is right. */
async function cutClean(face: Surface): Promise<boolean> {
  const { width: w, height: h } = face.canvas, px = face.ctx.getImageData(0, 0, w, h), by = await cutout(face, w, h);
  if (by === MODEL_NAME) {
    const { data } = face.ctx.getImageData(0, 0, w, h);
    snapTo(px.data, Float32Array.from({ length: w * h }, (_, i) => data[i * 4 + 3] / 255), w, h).forEach((v, i) => { px.data[i * 4 + 3] *= v; });
    face.ctx.putImageData(px, 0, 0);
  }
  return !!by;
}

/** Whether a good part of a picture is see-through. */
function isClear(face: Surface): boolean {
  const small = surface(CELLS, CELLS, { read: true });
  if (!small) return false;
  small.ctx.drawImage(face.canvas, 0, 0, CELLS, CELLS);
  const { data } = small.ctx.getImageData(0, 0, CELLS, CELLS);
  let none = 0;
  for (let i = 3; i < data.length; i += 4) none += Number(data[i] < CROP_ALPHA);
  return none > CELLS * CELLS * 0.05;
}

/** A cut-out as one for each separate thing in it, every one where it was in the photo. */
function apart(face: Surface): Surface[] {
  const { width: w, height: h } = face.canvas, k = CELLS / Math.max(w, h), wide = Math.max(1, Math.round(w * k)), high = Math.max(1, Math.round(h * k));
  const small = surface(wide, high, { read: true });
  if (!small) return [face];
  small.ctx.drawImage(face.canvas, 0, 0, wide, high);
  const px = small.ctx.getImageData(0, 0, wide, high), found = things(Float32Array.from({ length: wide * high }, (_, i) => px.data[i * 4 + 3] / 255), wide, high);
  if (!found) return [face];
  return Array.from({ length: found.n }, (_, n) => {
    const one = surface(w, h, { read: true });
    if (!one) return face;
    found.of.forEach((k, i) => { px.data[i * 4 + 3] = k === n ? 255 : 0; });
    small.ctx.putImageData(px, 0, 0);
    // Cell by cell: the line between two is halfway, where there is nothing to be cut roughly.
    one.ctx.imageSmoothingEnabled = false;
    one.ctx.drawImage(small.canvas, 0, 0, w, h);
    one.ctx.globalCompositeOperation = 'source-in';
    one.ctx.drawImage(face.canvas, 0, 0);
    return one;
  });
}

/** Every frame of a GIF cut out. A frame with no subject holds the one before it. `null` when none had one, or `go` said stop. */
async function cutGif(gif: Gif, go: (done: number) => boolean): Promise<Cut | null> {
  const page = surface(gif.w, gif.h);
  const k = Math.min(1, GIF_EDGE / Math.max(gif.w, gif.h));
  const w = Math.max(2, Math.round(gif.w * k)), h = Math.max(2, Math.round(gif.h * k));
  if (!page) return null;
  const frames: WebpFrame[] = [];
  let cut = 0, i = 0;
  for (const rgba of gifPictures(gif)) {
    if (!go(i)) return null;
    const { ms } = gif.frames[i++];
    const face = surface(w, h);
    if (!face) return null;
    page.ctx.putImageData(new ImageData(rgba, gif.w, gif.h), 0, 0);
    face.ctx.drawImage(page.canvas, 0, 0, w, h);
    const found = await cutClean(face) ? subject(face) : null;
    const small = found && trim(face, found.box);
    if (!found || !small) {
      if (frames.length) frames[frames.length - 1].ms += ms;
      continue;
    }
    cut += found.cut;
    const made = await surfaceToBlob(small, 'image/webp', 0.85);
    if (!made) return null;
    // Safari writes no WebP, so what it keeps is the first frame, still.
    if (made.type !== 'image/webp') return { blob: made, flip: cut > 0, shape: found.box.w / found.box.h };
    frames.push({ webp: new Uint8Array(await made.arrayBuffer()), ...found.box, ms });
  }
  if (!frames.length) return null;
  const x0 = Math.min(...frames.map(f => f.x)), y0 = Math.min(...frames.map(f => f.y));
  const wide = Math.max(...frames.map(f => f.x + f.w)) - x0, high = Math.max(...frames.map(f => f.y + f.h)) - y0;
  const all = animatedWebp(frames.map(f => ({ ...f, x: f.x - x0, y: f.y - y0 })), wide, high);
  return { blob: new Blob([all], { type: 'image/webp' }), flip: cut > 0, shape: wide / high };
}

/** The picture on a surface as its card shows it, cropped, turned and flipped, at most KEEP_EDGE on its long side. */
async function decode(blob: Blob, crop: Crop, turn: Turn, over: { x: boolean, y: boolean } | null): Promise<Surface | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  } catch {
    return null;
  }
  const from = crop ?? { x: 0, y: 0, w: 1, h: 1 };
  const sw = from.w * bitmap.width, sh = from.h * bitmap.height;
  const k = Math.min(1, KEEP_EDGE / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * k)), h = Math.max(1, Math.round(sh * k));
  const side = turn === 90 || turn === 270;
  const face = side ? surface(h, w) : surface(w, h);
  if (face) {
    face.ctx.translate((side ? h : w) / 2, (side ? w : h) / 2);
    face.ctx.scale(over?.x ? -1 : 1, over?.y ? -1 : 1);
    face.ctx.rotate((turn ?? 0) * Math.PI / 180);
    face.ctx.drawImage(bitmap, from.x * bitmap.width, from.y * bitmap.height, sw, sh, -w / 2, -h / 2, w, h);
    face.ctx.setTransform(1, 0, 0, 1, 0, 0);
  }
  bitmap.close();
  return face;
}

/** Where the subject is, with a little air and from even pixels (a WebP frame's rule), and how much longer
 *  its straight cut is on the right than on the left. Null when nothing is left, or it cannot be read. */
export function subject(face: Surface): { box: Box, cut: number } | null {
  const { width: w, height: h } = face.canvas;
  let data: Uint8ClampedArray;
  try {
    data = face.ctx.getImageData(0, 0, w, h).data;
  } catch {
    return null;
  }
  let x0 = w, y0 = h, x1 = -1, y1 = -1, cut = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] < CROP_ALPHA) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    if (w > 2) cut += Number(data[(y * w + w - 2) * 4 + 3] > 127) - Number(data[(y * w + 1) * 4 + 3] > 127);
  }
  if (x1 < x0) return null;
  const pad = Math.round(Math.max(w, h) * 0.01);
  x0 = Math.max(0, x0 - pad) & ~1;
  y0 = Math.max(0, y0 - pad) & ~1;
  return { box: { x: x0, y: y0, w: Math.min(w, x1 + pad + 1) - x0, h: Math.min(h, y1 + pad + 1) - y0 }, cut };
}

export function trim(face: Surface, { x, y, w, h }: Box): Surface | null {
  const out = surface(w, h);
  out?.ctx.drawImage(face.canvas, x, y, w, h, 0, 0, w, h);
  return out;
}
