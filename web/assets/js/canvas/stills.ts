// Freeze GIFs when zoomed out, and swap photos to thumbnails. A GIF's twin
// <img> gets the current frame; an <img> so it inherits the same object-fit.

import { bus } from '../state.ts';
import { quality, qualityLevel } from '../quality.ts';
import { farZoom, thumbZoom, sharpensMidGesture } from './viewport.ts';
import { surface, surfaceToBlob } from './surface.ts';
import type { Viewport } from './viewport.ts';

/** Long edge of a captured frame. It is only ever shown at a third size. */
const MAX_STILL = 640;

/** `moving` absent (a test's stand-in) reads as at rest. */
type ZoomSource = Pick<Viewport, 'zoom' | 'onChange'> & Partial<Pick<Viewport, 'moving'>>;

/** Twin with its current blob URL and the one still loading, for releaseStills(). */
type StillImage = HTMLImageElement & { _stillUrl?: string, _nextUrl?: string };

/** Twins whose card was thrown away while a frame was being encoded. */
const released = new WeakSet<StillImage>();

/** Revoke blob URLs and reset all frozen twins inside `el`. Called on discard,
 * not on cull (culled nodes keep their frame for remount). */
export function releaseStills(el: Element): void {
  for (const twin of el.querySelectorAll<StillImage>('img.still')) {
    if (twin._stillUrl) URL.revokeObjectURL(twin._stillUrl);
    if (twin._nextUrl) URL.revokeObjectURL(twin._nextUrl);
    twin._stillUrl = undefined;
    twin._nextUrl = undefined;
    twin.classList.remove('is-ready');
    released.add(twin);
  }
}

let worldEl: HTMLElement | null = null;
let stilled = false;
/** A sweep already booked for this frame - see the throttle in update(). */
let sweep = 0;
/** A capture the gesture put off, taken on the settling frame - see update(). */
let owed = false;
/** The live update, so a quality change can ask the question again. */
let recheck = () => {};

export function initStills(world: HTMLElement, vp: ZoomSource): void {
  worldEl = world;

  const update = () => {
    // is-stilled is the zoom rung; is-held is quality.motion off and touches
    // GIFs alone, or every photo would be drawn from its thumbnail.
    const far = vp.zoom < farZoom();
    const held = !quality.motion;
    const want = far || held;
    // No capture while the board moves: a shot is a GPU readback, a visible
    // hitch in a pinch. Owed to the settling frame; until the twin is is-ready
    // the card keeps showing the GIF.
    const still = !vp.moving;
    if (want !== stilled) {
      stilled = want;
      // Shoot before swapping — capture the frame that was visible.
      if (want) { if (still) capture(true); else owed = true; }
    } else if (want && owed && still) {
      owed = false;
      capture(true);
    } else if (want && still && !sweep) {
      // Still frozen: catch GIFs remounted by culling since last pass. Throttled
      // to one rAF sweep per frame — childElementCount cannot detect set changes.
      sweep = requestAnimationFrame(() => { sweep = 0; capture(false); });
    }
    // Forced toggles, so a frame on the same side of both writes nothing.
    //
    // Towards thumbnails at once, even mid-gesture, or a zoom-out rasters every
    // display copy it brings into view. Back only once the view stops: those
    // copies are the expensive raster.
    if (still || far) world.classList.toggle('is-stilled', far);
    // Photo thumbnails have their own rung (thumbZoom()); off touch, Full lands
    // the copies mid-gesture (sharpensMidGesture()).
    const pics = vp.zoom < thumbZoom(qualityLevel() === 'full');
    if (sharpensMidGesture() || still || pics) world.classList.toggle('is-thumbs', pics);
    world.classList.toggle('is-held', held);
  };

  recheck = update;
  vp.onChange(update);
  bus.on('items', () => { if (stilled) capture(false); });
  update();
}

/** Re-evaluate freeze state. Called by the quality dial when motion changes. */
export const refreshStills = () => recheck();

/** Shoot the missing twins under `el`, so the cleaning mode can hold those GIFs
 *  (clean.css). A failed capture leaves the GIF playing. */
export function captureStills(el: Element): void {
  capture(false, el);
}

/** @param force  true to re-shoot every twin, false to fill in only the blanks. */
function capture(force: boolean, root: Element | null = worldEl) {
  if (!root) return;
  for (const img of root.querySelectorAll<HTMLImageElement>('img[data-gif]')) {
    // SAFETY: the twin is the GIF's next sibling. Every .still built (renderers.ts, model.ts)
    // is an <img>, and the class is tested next.
    const twin = img.nextElementSibling as StillImage | null;
    if (!twin?.classList.contains('still')) continue;
    if (!force && twin.classList.contains('is-ready')) continue;
    shoot(img, twin);
  }
}

function shoot(img: HTMLImageElement, twin: StillImage) {
  // Not decoded yet — next pass picks it up.
  if (!img.complete || !img.naturalWidth) return;
  const scale = Math.min(1, MAX_STILL / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  // Draw synchronously (before the GIF advances), encode async via surface.ts
  // to avoid blocking the zoom gesture frame.
  let face;
  try {
    face = surface(w, h);
    // null surface = unsupported browser, same as a throw.
    if (!face) return;
    face.ctx.drawImage(img, 0, 0, w, h);
  } catch {
    return;
  }
  surfaceToBlob(face, 'image/webp', 0.8).then(blob => {
    // A card discarded during the encode already ran releaseStills(), so a URL
    // made now would be revoked by nothing.
    if (!blob || released.has(twin)) return;
    const url = URL.createObjectURL(blob);
    // Wait for load before showing — avoids a blank flash. Revoke old URL after.
    twin.addEventListener('load', () => {
      twin.classList.add('is-ready');
      if (twin._stillUrl) URL.revokeObjectURL(twin._stillUrl);
      twin._stillUrl = url;
      if (twin._nextUrl === url) twin._nextUrl = undefined;
    }, { once: true });
    // Until it loads, the only record of it: a release in that window takes
    // the src away, so no load comes to file it as _stillUrl.
    twin._nextUrl = url;
    twin.src = url;
  }).catch(() => {
    // Tainted canvas — let the GIF keep playing rather than show blank.
  });
}
