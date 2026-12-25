// Plain rectangles where a pinch out has left cards unbuilt - see sync() in
// items.ts. One small canvas under #world, drawn when the pinch starts and again
// each time the view outgrows it. In between the compositor moves the picture:
// two style writes a frame, however many cards it stands for.

import { isFence } from '../state.ts';
import { readToken } from '../util.ts';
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

/** Show the cards `unbuilt` finds in a rectangle, drawing only if the view has
 *  left the last drawing. placePlaceholders() then puts it where the view is. */
export function showPlaceholders(vp: Viewport, unbuilt: (r: Bounds) => Item[]) {
  const v = vp.visibleRect();
  if (cover && v.x0 >= cover.x0 && v.x1 <= cover.x1 && v.y0 >= cover.y0 && v.y1 <= cover.y1) return;
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.id = 'card-places';
    canvas.setAttribute('aria-hidden', 'true');
    (vp.plane ?? vp.world).before(canvas);
  }
  // Assigning a size clears it as well.
  canvas.width = Math.ceil(vp.width);
  canvas.height = Math.ceil(vp.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const hw = vp.cx / vp.zoom * REACH, hh = vp.cy / vp.zoom * REACH;
  cover = { x0: vp.pan.x - hw, y0: vp.pan.y - hh, x1: vp.pan.x + hw, y1: vp.pan.y + hh };
  s = vp.zoom / REACH;
  ctx.fillStyle = ctx.strokeStyle = readToken('--rule');
  ctx.lineWidth = 1 / s;
  for (const item of unbuilt(cover)) {
    const a = -(item.rot || 0) * Math.PI / 180, cos = Math.cos(a) * s, sin = Math.sin(a) * s;
    // World y points up and a canvas's down.
    ctx.setTransform(cos, sin, -sin, cos, (item.x - cover.x0) * s, (cover.y1 - item.y) * s);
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

/** Every card is built, or none is waiting. */
export function hidePlaceholders() {
  if (!cover || !canvas) return;
  cover = null;
  canvas.hidden = true;
  hold?.cancel();
  hold = null;
}
