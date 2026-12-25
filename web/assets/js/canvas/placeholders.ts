// What stands where a pinch out has left cards unbuilt - see sync() in items.ts:
// a photo's 16-pixel copy, and a plain rectangle for any other card. One small
// canvas under #world, drawn when the pinch starts and again each time the view
// outgrows it. In between the compositor moves the picture: two style writes a
// frame, however many cards it stands for.

import { adjustFilter, board, isFence, itemCrop, itemFlip, itemMatte, itemRotate } from '../state.ts';
import { getAsset } from '../storage/assets.ts';
import { PRINT_CHIN, PRINT_MAT } from '../geometry.ts';
import { readToken } from '../util.ts';
import { isPicture, isPrint } from './picture-shape.ts';
import { surface } from './surface.ts';
import { carried } from './viewport.ts';
import type { Viewport } from './viewport.ts';
import type { Bounds } from '../geometry.ts';
import type { Item } from '../board-model.ts';

/** How much more than the view one drawing covers, so a zoom to a third takes two. */
const REACH = 2;

let canvas: HTMLCanvasElement | null = null;
let hold: Animation | null = null;
/** The board rectangle the drawing covers, null while there is none. */
let cover: Bounds | null = null;
/** Pixels of the drawing to a board unit. */
let s = 1;

type Tiny = ImageBitmap | HTMLCanvasElement | OffscreenCanvas;
/** Each thumbnail 16 pixels wide, by tinyKey(); null while it is cut, or if it
 *  would not decode. The thumbnail itself would hold forty times the memory. */
const tiny = new Map<string, Tiny | null>();

/** The thumbnail that stands for a card, and the colours it is adjusted to. A
 *  cut-out has none: its thumbnail still has the background on. */
function tinyKey(item: Item) {
  const hash = isPicture(item) && !itemMatte(item) ? item.meta?.thumb : '';
  return typeof hash === 'string' && hash ? `${hash}|${adjustFilter(item) ?? ''}` : '';
}

/** Recoloured once, here: a filter on the big canvas is a layer of its size for
 *  every photo, which held a slow PC for over a second. */
function recoloured(pic: ImageBitmap, filter: string) {
  const face = surface(pic.width, pic.height);
  if (!face) return null;
  face.ctx.filter = filter;
  face.ctx.drawImage(pic, 0, 0);
  return face.canvas;
}

/** Cut the copies the board's photos lack, and drop those no photo has now. */
export async function cutTiny() {
  const wanted = new Set(board.items.map(tinyKey));
  for (const key of tiny.keys()) if (!wanted.has(key)) tiny.delete(key);
  for (const key of wanted) {
    const [hash, filter] = key.split('|');
    const blob = getAsset(hash)?.blob;
    if (!blob || tiny.has(key)) continue;
    tiny.set(key, null);
    const pic = await createImageBitmap(blob, { resizeWidth: 16, resizeQuality: 'high' }).catch(() => null);
    tiny.set(key, pic && filter ? recoloured(pic, filter) : pic);
  }
}

let soon = 0;
/** The cards changed. Half a second on, so a board opening builds its cards first. */
export function cutTinySoon() {
  clearTimeout(soon);
  soon = window.setTimeout(cutTiny, 500);
}

/** A photo's copy as its card shows it: cropped, turned and mirrored in that
 *  order (canvas/display.ts), then filling the card, or a print's window. */
function drawPhoto(ctx: CanvasRenderingContext2D, pic: Tiny, item: Item) {
  let { w, h } = item;
  if (isPrint(item)) {
    ctx.fillStyle = readToken('--paper-card');
    ctx.fillRect(-w / 2, -h / 2, w, h);
    const m = Math.min(w, h);
    ctx.translate(0, (PRINT_MAT - PRINT_CHIN) * m / 2);
    w -= 2 * PRINT_MAT * m;
    h -= (PRINT_MAT + PRINT_CHIN) * m;
  }
  const flip = itemFlip(item), turn = itemRotate(item) ?? 0;
  const crop = itemCrop(item) ?? { x: 0, y: 0, w: 1, h: 1 };
  if (flip) ctx.scale(flip.x ? -1 : 1, flip.y ? -1 : 1);
  ctx.rotate(turn * Math.PI / 180);
  if (turn % 180) [w, h] = [h, w];
  const cw = crop.w * pic.width, ch = crop.h * pic.height, k = Math.min(cw / w, ch / h);
  ctx.drawImage(pic, crop.x * pic.width + (cw - w * k) / 2, crop.y * pic.height + (ch - h * k) / 2,
    w * k, h * k, -w / 2, -h / 2, w, h);
}

/** Show the cards `unbuilt` finds in a rectangle, drawing only if the view has
 *  left the last drawing. placePlaceholders() then puts it where the view is. */
export function showPlaceholders(vp: Viewport, unbuilt: (r: Bounds) => Item[]) {
  const v = vp.visibleRect();
  if (cover && v.x0 >= cover.x0 && v.x1 <= cover.x1 && v.y0 >= cover.y0 && v.y1 <= cover.y1) return;
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.id = 'card-places';
    canvas.setAttribute('aria-hidden', 'true');
    // Over #web-plane, or a fence's face there hides the cards inside it.
    vp.world.before(canvas);
  }
  // Assigning a size clears it as well.
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const hw = vp.cx / vp.zoom * REACH, hh = vp.cy / vp.zoom * REACH;
  cover = { x0: vp.pan.x - hw, y0: vp.pan.y - hh, x1: vp.pan.x + hw, y1: vp.pan.y + hh };
  s = vp.zoom / REACH;
  // Thin ink and not a grey of its own, which a fence can be the very colour of.
  const flat = ctx.strokeStyle = readToken('--ink');
  ctx.lineWidth = 1 / s;
  for (const item of unbuilt(cover)) {
    const a = -(item.rot || 0) * Math.PI / 180, cos = Math.cos(a) * s, sin = Math.sin(a) * s;
    // World y points up and a canvas's down.
    ctx.setTransform(cos, sin, -sin, cos, (item.x - cover.x0) * s, (cover.y1 - item.y) * s);
    const pic = tiny.get(tinyKey(item));
    ctx.globalAlpha = pic ? 1 : 0.12;
    if (pic) { drawPhoto(ctx, pic, item); continue; }
    ctx.fillStyle = flat;
    // A fence is an area with cards in it, so only its edge.
    if (isFence(item)) ctx.strokeRect(-item.w / 2, -item.h / 2, item.w, item.h);
    else ctx.fillRect(-item.w / 2, -item.h / 2, item.w, item.h);
  }
  canvas.hidden = false;
  hold ??= carried(canvas);
}

/** The view moved: the drawing with it. */
export function placePlaceholders(vp: Viewport) {
  if (!cover || !canvas) return;
  const at = vp.toScreen(cover.x0, cover.y1);
  canvas.style.translate = `${at.x.toFixed(3)}px ${at.y.toFixed(3)}px`;
  canvas.style.scale = String(vp.zoom / s);
}

/** Whether a drawing is up, for a card built over it to wait for its picture. */
export const placeholdersUp = () => !!cover;

/** Every card is built, or none is waiting. */
export function hidePlaceholders() {
  if (!cover || !canvas) return;
  cover = null;
  canvas.hidden = true;
  hold?.cancel();
  hold = null;
}
