// Sharpen a zoomed-in photo: swap in the original past the point where the
// display copy would upscale, and swap back on zoom out. Per card. The copy
// stays up until the other is decoded. Uses assetURL, so nothing to revoke.

import { byId } from '../state.ts';
import { assetURL } from '../storage/assets.ts';
import { quality, qualityPreset } from '../quality.ts';
import { copyEdge } from './display.ts';
import { deviceRatio, sharpensMidGesture } from './viewport.ts';
import type { Viewport } from './viewport.ts';

/** Minimal viewport dependency: the zoom level, whether it is moving, and a change listener. */
type ZoomSource = Pick<Viewport, 'zoom' | 'moving' | 'onChange'>;

// A margin so a card sitting near 1:1 with its copy does not swap source on tiny
// zoom jitter, and so the original is asked for a touch before it is needed.
const TRIGGER = 1.15;

/** The long edge the swap is measured against: Full's copy at every stop, or a
 *  lower stop's smaller copy would reach for the original sooner than Full. */
export const swapEdge = () => Math.max(copyEdge(), qualityPreset('full').sharpness);

/** The main <img> of a plain photo card, with the copy URL to return to. */
type HiresImage = HTMLImageElement & { _copyUrl?: string };

/** Put a late display copy on its card. A card already on its original keeps
 *  it, and the copy becomes what it returns to. */
export function landCopy(img: HiresImage, url: string): void {
  if (img.dataset.hires === 'on' || img.dataset.hires === 'back') img._copyUrl = url;
  else img.src = url;
}

let worldEl: HTMLElement | null = null;

/** The zoom and mounted-card count the last sweep answered for, so a pan does
 *  not walk every photo on every frame. Settled, it always does: one card in
 *  and one out leave the count as it was. */
let lastZoom = -1;
let lastCount = -1;

export function initHires(world: HTMLElement, vp: ZoomSource): void {
  worldEl = world;
  // Held until the view settles: a source swap mid-gesture is a decode and a
  // repaint on a zoom frame. Except where sharpensMidGesture() says.
  const update = () => { if (!vp.moving || sharpensMidGesture()) sweep(vp.zoom, !vp.moving); };
  vp.onChange(update);
  update();
}

/** Sweep again on the next view frame: the quality dial rebuilds every card and
 *  can leave the zoom and count as they were. */
export function refreshHires(): void {
  lastZoom = -1;
  lastCount = -1;
}

function sweep(zoom: number, settled: boolean): void {
  if (!worldEl) return;
  const count = worldEl.childElementCount;
  if (!settled && zoom === lastZoom && count === lastCount) return;
  lastZoom = zoom;
  lastCount = count;
  // A term of wantOriginal, not an early return, so a card left on its original
  // when the dial turns swapping off is handed its copy back.
  const allow = quality.hires;
  const dpr = deviceRatio();
  // Only plain photo cards are tagged (canvas/renderers.ts) - an edited card's
  // copy is the crop/turn/cut-out, with no untouched original to sharpen up to.
  for (const img of worldEl.querySelectorAll<HiresImage>('img[data-hires-hash]')) {
    const hash = img.dataset.hiresHash;
    if (!hash) continue;
    const item = byId(img.closest<HTMLElement>('.item')?.dataset.id || '');
    if (!item) continue;
    // Device pixels.
    const longEdge = Math.max(item.w, item.h) * zoom * dpr;
    const wantOriginal = allow && longEdge > swapEdge() * TRIGGER;
    const state = img.dataset.hires;
    if (wantOriginal && !state) {
      const orig = assetURL(hash);
      if (!orig || orig === img.src) continue;
      img.dataset.hires = 'wait';
      void land(img, orig);
    } else if (wantOriginal && state === 'back') {
      // Zoomed in again before the copy was in: giveBack() sees this and stands down.
      img.dataset.hires = 'on';
    } else if (!wantOriginal && state === 'wait') {
      // Zoomed back out before it decoded: land() sees this and stands down.
      img.dataset.hires = '';
    } else if (!wantOriginal && state === 'on') {
      img.dataset.hires = 'back';
      void giveBack(img);
    }
  }
}

/** Give the card its copy again, decoded first as land() does: put straight on, the card was white for two frames of every zoom out. */
async function giveBack(img: HiresImage) {
  const probe = new Image();
  probe.src = img._copyUrl ?? '';
  // One that will not decode is put back all the same: the original is not to be kept.
  await probe.decode().catch(() => {});
  if (img.dataset.hires !== 'back') return;
  img.dataset.hires = '';
  // Swapping back frees the original's bitmap: nothing else holds it.
  if (img._copyUrl && img.src !== img._copyUrl) swap(img, img._copyUrl);
}

/**
 * `sync`, or Chromium may still draw the card first and its picture a frame or
 * two later, decoded or not: a Galaxy S22+ showed white for 25ms (2026-12-25).
 */
function swap(img: HiresImage, url: string) {
  img.decoding = 'sync';
  img.src = url;
}

/** Put the original on only once decoded, or the card is blank meanwhile. One
 *  that will not decode is marked 'no', or every zoom frame would retry it. */
async function land(img: HiresImage, orig: string) {
  const probe = new Image();
  probe.decoding = 'async';
  probe.src = orig;
  try {
    await probe.decode();
  } catch {
    if (img.dataset.hires === 'wait') img.dataset.hires = 'no';
    return;
  }
  if (img.dataset.hires !== 'wait') return;
  // Culled while it decoded: unmarked, so the sweep asks again on remount.
  if (!img.isConnected) { img.dataset.hires = ''; return; }
  img._copyUrl = img.src;       // the copy to return to when zoomed back out
  img.dataset.hires = 'on';
  swap(img, orig);
}
