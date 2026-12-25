// Zoom and pan over one picture: wheel, pinch, drag and click. The viewer's
// picture (ui/viewer.ts) and the word in Collage letters (ui/collage.ts). It
// writes the element's transform and its is-zoomed and is-panning classes; the
// cursor and touch-action are each place's own stylesheet's.

import { travelMs } from '../canvas/viewport.ts';
import { capturePointerSafely } from '../util.ts';

/** How far in a picture goes. Past this a photograph is pixels, not detail. */
const ZOOM_MAX = 8;
/** What one plain click asks for, which is a look rather than an inspection. */
const ZOOM_CLICK = 2.5;
/** Movement past this, in screen pixels, makes a press a drag and not a click. */
export const DRAG_SLOP = 6;
/** The thrown pan's decay, its least throw and its stop, in seconds and px/s: the board's glide (canvas/viewport.ts). */
const GLIDE_TAU = 0.34;
const GLIDE_MIN = 120;
const GLIDE_STOP = 8;

/**
 * How far something follows a finger that has gone `over` past where it can
 * go: diminishing, never stopping dead and never keeping up. The board's own
 * curve (canvas/viewport.ts), copied rather than exported, since it is two lines.
 */
const RUBBER_K = 0.55;
export const give = (over: number, dim: number) => (over * dim * RUBBER_K) / (dim + RUBBER_K * Math.abs(over));

/** The app's own curve, read off the tokens. */
export const cssEase = () => getComputedStyle(document.documentElement).getPropertyValue('--ease').trim() || 'ease-out';

/**
 * Wheel, pinch and drag over an open picture. Fitting to the window handles
 * "too small to see" only partly - a 6000px scan fitted to a laptop is
 * still a tenth its own detail.
 *
 * **One transform on the picture itself**, no wrapper - `translate(...)
 * scale(...)` on the element's own style, cheapest for the compositor and
 * survives the picture being swapped underneath (crop's display copy
 * replaces `src`, not the node).
 *
 * **The zoom goes to the pointer, not the middle** - keeps the point under
 * the cursor fixed; zooming to centre is what makes other viewers feel like
 * they're fighting you. **The pan is bounded, not free**: half the scaled
 * picture past the window edge plus a margin, so a fling can't lose it
 * off-screen. A finger may pull past that bound against a rubber band, and
 * the picture settles back when let go. Returns its own detach, since one of
 * the listeners isn't on the picture and would outlive it, and the way back to
 * fitted. `frame` is what the picture is seen through, the window when left out.
 * With `brush`, one finger and the left button are for drawing on it
 * (ui/cut-editor.ts): the other buttons pan, and so do two fingers as they pinch.
 */
export function attachZoomPan(img: HTMLElement, frame?: HTMLElement, brush = false): { detach: () => void, reset: () => void, zoomOn: (box: { x: number, y: number, w: number, h: number }) => void } {
  let scale = 1, tx = 0, ty = 0;
  // Whatever the view already wrote (the mirror, see the viewer's image view),
  // read once and kept underneath - so this knows nothing about flips and
  // any future base transform composes the same way.
  //
  // Last in the list, so it applies *first* (CSS transform lists apply
  // right to left): turn in the picture's own space, then pan/zoom in the
  // window's - the only order where a drag on a mirrored photo still
  // follows the hand.
  const base = img.style.transform;

  const paint = () => {
    img.style.transform =
      scale === 1 ? base : `translate(${tx}px, ${ty}px) scale(${scale}) ${base}`.trimEnd();
    img.classList.toggle('is-zoomed', scale > 1);
  };
  const reset = () => { scale = 1; tx = 0; ty = 0; paint(); };

  // A click's zoom and fit are a step the eye has to follow, so they travel
  // for one paint; wheel, pinch and drag stay 1:1, as on the board.
  const eased = (move: () => void) => {
    const ms = travelMs() * 0.5;
    if (ms > 0) img.style.transition = `transform ${ms}ms ${cssEase()}`;
    move();
  };
  const still = () => { img.style.transition = ''; };
  const onSettled = (e: TransitionEvent) => { if (e.target === img && e.propertyName === 'transform') still(); };
  const seen = () => (frame ? { w: frame.clientWidth, h: frame.clientHeight } : { w: innerWidth, h: innerHeight });

  // The furthest the pan may sit from the middle, either way.
  const bounds = () => {
    // offsetWidth is the laid-out (fitted) size - the transform doesn't
    // touch it, which is what keeps this stable while scale changes.
    const w = img.offsetWidth || 1;
    const h = img.offsetHeight || 1;
    const f = seen();
    return {
      x: Math.max(0, (w * scale - f.w) / 2) + 40,
      y: Math.max(0, (h * scale - f.h) / 2) + 40,
    };
  };
  const clampPan = () => {
    const m = bounds();
    tx = Math.min(m.x, Math.max(-m.x, tx));
    ty = Math.min(m.y, Math.max(-m.y, ty));
  };
  /** A pan past its edge, given way to rather than stopped dead. */
  const band = (v: number, max: number, dim: number) =>
    (Math.abs(v) <= max ? v : Math.sign(v) * (max + give(Math.abs(v) - max, dim)));

  // The throw after a pan: the release speed decaying the way the board's
  // glide does, stopped at the edges rather than carried past them.
  let glide = 0;
  const stopGlide = () => { cancelAnimationFrame(glide); glide = 0; };
  const throwPan = (vx: number, vy: number) => {
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const decay = Math.exp(-dt / GLIDE_TAU);
      tx += vx * dt;
      ty += vy * dt;
      vx *= decay;
      vy *= decay;
      const m = bounds();
      if (Math.abs(tx) > m.x) vx = 0;
      if (Math.abs(ty) > m.y) vy = 0;
      clampPan();
      paint();
      glide = Math.hypot(vx, vy) > GLIDE_STOP ? requestAnimationFrame(tick) : 0;
    };
    glide = requestAnimationFrame(tick);
  };

  const zoomTo = (next: number, cx: number, cy: number) => {
    const ns = Math.min(ZOOM_MAX, Math.max(1, next));
    if (ns === scale) return;
    const r = img.getBoundingClientRect();
    const dx = cx - (r.left + r.width / 2);
    const dy = cy - (r.top + r.height / 2);
    tx += dx * (1 - ns / scale);
    ty += dy * (1 - ns / scale);
    scale = ns;
    // All the way out is all the way back - an offset picture at scale 1 is
    // sitting somewhere nobody put it.
    if (scale === 1) { tx = 0; ty = 0; }
    clampPan();
    paint();
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    still();
    stopGlide();
    zoomTo(scale * Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
  };

  // pointerId -> where it is now. Two of these is a pinch; one is a drag.
  const points = new Map<number, { x: number, y: number }>();
  let pinchFrom = 0, pinchScale = 1, lastX = 0, lastY = 0;
  let downX = 0, downY = 0, dragging = false, moved = false;
  // The pan the finger asked for, before the edges gave, and its speed in px/ms.
  let rx = 0, ry = 0, vx = 0, vy = 0, lastT = 0;

  const onDown = (e: PointerEvent) => {
    // Caught: whatever was travelling stops where it is, under the finger.
    still();
    stopGlide();
    capturePointerSafely(img, e.pointerId);
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (points.size === 1) { downX = e.clientX; downY = e.clientY; moved = false; }
    if (points.size === 2) {
      const [a, b] = [...points.values()];
      pinchFrom = Math.hypot(a.x - b.x, a.y - b.y);
      pinchScale = scale;
      lastX = (a.x + b.x) / 2;
      lastY = (a.y + b.y) / 2;
      dragging = false;
      // A pinch that ended where it started is still a pinch, never a click.
      moved = true;
    } else if (scale > 1 && !(brush && e.button === 0)) {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
      rx = tx;
      ry = ty;
      vx = vy = 0;
      lastT = e.timeStamp;
      img.classList.add('is-panning');
    }
  };

  const onMove = (e: PointerEvent) => {
    if (!points.has(e.pointerId)) return;
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (Math.hypot(e.clientX - downX, e.clientY - downY) > DRAG_SLOP) moved = true;
    if (points.size === 2 && pinchFrom) {
      const [a, b] = [...points.values()];
      const now = Math.hypot(a.x - b.x, a.y - b.y), x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
      if (brush && scale > 1) { tx += x - lastX; ty += y - lastY; clampPan(); paint(); }
      lastX = x;
      lastY = y;
      zoomTo(pinchScale * (now / pinchFrom), x, y);
      return;
    }
    if (!dragging) return;
    const ddx = e.clientX - lastX, ddy = e.clientY - lastY;
    rx += ddx;
    ry += ddy;
    const dt = e.timeStamp - lastT;
    if (dt > 0) {
      vx = 0.8 * (ddx / dt) + 0.2 * vx;
      vy = 0.8 * (ddy / dt) + 0.2 * vy;
    }
    lastX = e.clientX;
    lastY = e.clientY;
    lastT = e.timeStamp;
    const m = bounds(), f = seen();
    tx = band(rx, m.x, f.w);
    ty = band(ry, m.y, f.h);
    paint();
  };

  const onUp = (e: PointerEvent) => {
    points.delete(e.pointerId);
    if (points.size < 2) pinchFrom = 0;
    if (points.size) return;
    const panned = dragging;
    dragging = false;
    img.classList.remove('is-panning');
    if (!panned || scale <= 1) return;
    const m = bounds();
    // Let go past an edge: back inside, eased. A finger that had stopped throws nothing.
    if (Math.abs(tx) > m.x || Math.abs(ty) > m.y) eased(() => { clampPan(); paint(); });
    else if (travelMs() > 0 && e.timeStamp - lastT < 80 && Math.hypot(vx, vy) * 1000 > GLIDE_MIN) throwPan(vx * 1000, vy * 1000);
  };

  // A plain click zooms in to the pointer, or back out - guarded by `moved`,
  // or the lift at the end of every pan would toggle it.
  const onClick = (e: MouseEvent) => {
    if (moved) { moved = false; return; }
    eased(() => {
      if (scale > 1) reset();
      else zoomTo(ZOOM_CLICK, e.clientX, e.clientY);
    });
  };

  // A resized window re-fits the picture under a transform computed against
  // the old one; resetting is the one answer that can't be subtly wrong.
  const onResize = () => { stopGlide(); if (scale !== 1) reset(); };

  // The browser's own drag of an image, which cancels the pointer the pan is
  // following. viewer.css's -webkit-user-drag says the same, to Chromium only.
  const onDragStart = (e: DragEvent) => e.preventDefault();

  img.addEventListener('wheel', onWheel, { passive: false });
  img.addEventListener('dragstart', onDragStart);
  img.addEventListener('pointerdown', onDown);
  img.addEventListener('pointermove', onMove);
  img.addEventListener('pointerup', onUp);
  img.addEventListener('pointercancel', onUp);
  if (!brush) img.addEventListener('click', onClick);
  img.addEventListener('transitionend', onSettled);
  img.addEventListener('transitioncancel', onSettled);
  addEventListener('resize', onResize);

  const detach = () => {
    stopGlide();
    still();
    removeEventListener('resize', onResize);
    // Back to the base, not to nothing - this may already be a mirrored
    // picture, and detaching the zoom isn't an undo of the flip.
    img.style.transform = base;
  };
  /** Fill the frame with a part of it, in px of the fitted picture, its middle at the part's `x` and `y` from its own middle. */
  const zoomOn = ({ x, y, w, h }: { x: number, y: number, w: number, h: number }) => {
    const f = seen();
    scale = Math.min(ZOOM_MAX, Math.max(1, Math.min(f.w / w, f.h / h)));
    tx = -x * scale;
    ty = -y * scale;
    if (scale === 1) { tx = 0; ty = 0; }
    clampPan();
    paint();
  };
  return { detach, reset: () => { stopGlide(); eased(reset); }, zoomOn };
}
