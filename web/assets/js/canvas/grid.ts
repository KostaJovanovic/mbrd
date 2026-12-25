// Background grid. Painted in screen space, under the wallpaper and #viewport,
// so marks stay crisp at any zoom. Spacing quantises in powers of two to avoid crowding.
// Drawn on a <canvas>: dots at Softish/Middle, registration crosses at Harsh.
// While the view moves below Full quality, a screen-space stand-in (holdGrid).

import { board } from '../state.ts';
import { qualityLevel } from '../quality.ts';
import { carried, deviceRatio, onTouch, mobilePerfFlags } from './viewport.ts';
import type { Viewport } from './viewport.ts';
import { MM_PER_INCH, PX_PER_INCH } from '../measure.ts';
import { viewShift } from '../geometry.ts';
import { reducedMotion, wrap } from '../util.ts';

/** The screen-space box the lattice is drawn in - see inkBox(). */
type InkBox = {
  x: number;
  y: number;
  w: number;
  h: number;
  topRadius: string;
  bottomRadius: string;
};

/** Canvas with its backing-store device ratio attached. */
type InkCanvas = HTMLCanvasElement & { _dpr: number };

// Screen-space band a minor step must stay within. Ratio of 4 = MAJOR.
export const MIN_PX = 40;
export const MAX_PX = 160;
export const MAJOR = 4;

export const MAJOR_WEIGHT = 1.5;

// Touch: stated in mm so the floor scales with actual device DPI
const TOUCH_MIN_MM = 14.1;
export const MIN_PX_TOUCH = Math.ceil(TOUCH_MIN_MM * PX_PER_INCH / MM_PER_INCH);
export const MAX_PX_TOUCH = MIN_PX_TOUCH * MAJOR;
// Clips marks centred on the board boundary (covers max dot/cross radius)
export const MOBILE_GRID_EDGE_CLEARANCE = 7;


export const axesVisible = (settings = board.settings, mode = board.layoutMode) =>
  !!settings.axes && mode !== 'mobile';

/** World-space step that keeps on-screen spacing inside [MIN_PX, MAX_PX]. */
export function gridStep(base: number, zoom: number, touch = onTouch()): number {
  const min = touch ? MIN_PX_TOUCH : MIN_PX;
  const max = touch ? MAX_PX_TOUCH : MAX_PX;
  let step = base > 0 ? base : 64;
  let guard = 0;
  while (step * zoom < min && guard++ < 64) step *= 2;
  while (step * zoom > max && guard++ < 64) step /= 2;
  return step;
}

/** Grid step for this viewport. Mobile keeps the step fixed (width is measured in grid spaces). */
export function boardGridStep(
  base: number,
  viewport: Pick<Viewport, 'zoom' | 'isMobile'> | null | undefined,
  touch = onTouch(),
): number {
  const step = base > 0 ? base : 64;
  const zoom = viewport?.zoom;
  return viewport?.isMobile
    ? step
    : gridStep(step, zoom != null && zoom > 0 ? zoom : 1, touch);
}

/** Screen-space box the lattice draws in. Desktop = viewport; Mobile = board intersection with viewport. */
export function inkBox(
  vp: Pick<Viewport, 'width' | 'height' | 'isMobile' | 'mobileScreenRect'>,
): InkBox {
  const full = {
    x: 0, y: 0, w: vp.width, h: vp.height,
    topRadius: '0px', bottomRadius: '0px',
  };
  if (!vp.isMobile) return full;
  const r = vp.mobileScreenRect();
  const inset = MOBILE_GRID_EDGE_CLEARANCE;
  const left = r.left + inset;
  const top = r.top + inset;
  const right = r.left + r.width - inset;
  const bottom = r.bottom - inset;
  const x = Math.max(0, left);
  const y = Math.max(0, top);
  return {
    x,
    y,
    w: Math.max(0, Math.min(vp.width, right) - x),
    h: Math.max(0, Math.min(vp.height, bottom) - y),
    // Only round a physical board edge. When that edge has scrolled outside
    // the viewport, the canvas is clipped to the glass and must stay square
    // there instead of inventing a second pair of corners.
    topRadius: r.top >= 0 ? 'var(--radius)' : '0px',
    bottomRadius: r.bottom <= vp.height ? 'var(--radius)' : '0px',
  };
}

/** What was last written to the ink layer's box, so a still board writes none. */
let lastBox = '';

/** Stand the lattice layer on the box it is allowed to draw in. */
function placeInk(canvas: HTMLCanvasElement, box: InkBox) {
  const next = `${box.x},${box.y},${box.w},${box.h},${box.topRadius},${box.bottomRadius}`;
  if (next === lastBox) return;
  lastBox = next;
  canvas.style.left = `${box.x}px`;
  canvas.style.top = `${box.y}px`;
  canvas.style.width = `${box.w}px`;
  canvas.style.height = `${box.h}px`;
  canvas.style.borderRadius =
    `${box.topRadius} ${box.topRadius} ${box.bottomRadius} ${box.bottomRadius}`;
  // The CSS pins the layer with inset:0, and left+right+width over-constrains a
  // box - the browser drops one of them, and which one it drops is not a thing
  // to leave to the writing direction.
  canvas.style.right = 'auto';
  canvas.style.bottom = 'auto';
}

/** The view last painted for. A copy: the live object is mutated in place. */
let lastView:
  | Pick<Viewport, 'pan' | 'zoom' | 'cx' | 'cy' | 'left' | 'top' | 'moving'>
  | null = null;

/**
 * Paint the grid for a view change, unless the view moved under a device pixel
 * (the tail of an inertial pan, a fine wheel zoom). Separate from paintGrid():
 * every other repaint changes the look without moving the view.
 */
export function paintGridOnView(vp: Viewport) {
  // Moving below Full quality a stand-in carries the grid (holdGrid). Do not
  // judge this by frame counts: painting the canvases mid-gesture drops fewer
  // frames but makes cards blink out for want of tile memory.
  if (vp.moving && (held || qualityLevel() !== 'full')) { holdGrid(vp); paintHeld(vp); return; }
  if (held) { releaseGrid(vp); paintGrid(vp); return; }
  if (viewSettledForGrid(vp)) return;
  paintGrid(vp);
}

function viewSettledForGrid(vp: Viewport): boolean {
  const p = lastView;
  if (!p) return false;
  // The viewport itself moved or resized: the box the grid is drawn in has
  // changed even if the board under it has not.
  if (p.cx !== vp.cx || p.cy !== vp.cy || p.left !== vp.left || p.top !== vp.top) return false;
  // The settling frame paints differently without having moved.
  if (p.moving !== vp.moving) return false;
  // A device pixel, not a CSS one, which is two or three rows on a phone.
  return viewShift(p, vp, vp.visibleRect(0)) < 1 / deviceRatio();
}

export function paintGrid(vp: Viewport) {
  // Its canvases are hidden while the stand-in is up, and releaseGrid() paints
  // them fresh - a settings change or a tier fade mid-gesture has nothing to show.
  if (held) return;
  const el = vp.el;
  const s = board.settings;
  lastView = { pan: { x: vp.pan.x, y: vp.pan.y }, zoom: vp.zoom,
               cx: vp.cx, cy: vp.cy, left: vp.left, top: vp.top, moving: vp.moving };

  paintAxes(vp);

  const canvas = ensureCanvas(el);
  const box = inkBox(vp);
  placeInk(canvas, box);

  if (!s.grid || !(box.w > 0 && box.h > 0)) {
    clearCanvas(canvas);
    return;
  }
  // A profiling switch (mobilePerfFlags): the lattice stays as it was drawn for
  // the length of a move, so a run can measure what repainting it costs.
  if (!mobilePerfFlags.gridPos && vp.moving) return;

  const { coarse, alpha } = tierFade(boardGridStep(s.gridStep, vp), vp);
  const minor = coarse * vp.zoom;
  const major = minor * MAJOR;
  const screenOrigin = vp.axisOrigin();
  // Translate into ink layer coordinates
  const o = { x: screenOrigin.x - box.x, y: screenOrigin.y - box.y };
  // Attribute read, not getComputedStyle — this runs every frame
  drawMarks(canvas, box, o, minor, major, alpha, harshGrid() ? 'cross' : 'dot');
}

// The held grid. A canvas is a composited layer, and under a moving board
// (_pin() in viewport.ts) that splits it into a layer per card, which runs a
// phone out of tile memory. So during a gesture the canvases come off, a <div>
// carries the grid as SVG tiles (no viewBox, so marks never stretch) and another
// the axes as two bars, each where its canvas is: the wallpaper lies between.
// Screen-sized and outside #world on purpose: inside it, marks fill
// every tile of the pinned layer. Below Full quality only.

/** The stand-in while a gesture is on; null when none is up. */
let held: {
  node: HTMLElement;
  axes: HTMLElement;
  bars: HTMLElement[];
} | null = null;

function holdGrid(vp: Viewport) {
  if (held) return;
  const grid = ensureCanvas(vp.el), axis = ensureAxisCanvas(vp.el);
  const node = document.createElement('div'), axes = document.createElement('div');
  node.id = 'grid-hold';
  axes.id = 'axis-hold';
  for (const div of [node, axes]) div.setAttribute('aria-hidden', 'true');
  if (board.settings.grid) {
    // Majors first, so they paint on top - as paintGrid() lists them.
    const ink = gridInk();
    node.style.backgroundImage = harshGrid()
      ? `${crossTile(ink.major, ink.dot, 1.5)}, ${crossTile(ink.minor, ink.dot, 1)}`
      : `${dotTile(ink.major, ink.dot, 1.5)}, ${dotTile(ink.minor, ink.dot, 1)}`;
  }
  const bars: HTMLElement[] = [];
  if (axesVisible()) {
    for (const across of [true, false]) {
      const bar = document.createElement('i');
      bar.style.width = across ? '100%' : `${AXIS_PX}px`;
      bar.style.height = across ? `${AXIS_PX}px` : '100%';
      bar.style.background = gridInk().axis;
      axes.append(bar);
      bars.push(bar);
      // Cancelled in releaseGrid().
      carried(bar);
    }
  }
  grid.after(node);
  axis.after(axes);
  grid.style.display = axis.style.display = 'none';
  held = { node, axes, bars };
}

/** Lay the stand-in on this frame's view: its box, its tiles' size and offset, the two bars. */
function paintHeld(vp: Viewport) {
  if (!held) return;
  const box = inkBox(vp);
  const { node } = held;
  node.style.left = `${box.x}px`;
  node.style.top = `${box.y}px`;
  node.style.width = `${box.w}px`;
  node.style.height = `${box.h}px`;
  const o = vp.toScreen(0, 0);
  const ox = o.x - box.x, oy = o.y - box.y;
  if (node.style.backgroundImage) {
    const minor = boardGridStep(board.settings.gridStep, vp) * vp.zoom, major = minor * MAJOR;
    const at = (size: number) => `${wrap(ox - size / 2, size).toFixed(1)}px ${wrap(oy - size / 2, size).toFixed(1)}px`;
    node.style.backgroundSize = `${major}px ${major}px, ${minor}px ${minor}px`;
    node.style.backgroundPosition = `${at(major)}, ${at(minor)}`;
  }
  const [across, down] = held.bars;
  if (across) across.style.translate = `0px ${(o.y - AXIS_PX / 2).toFixed(2)}px`;
  if (down) down.style.translate = `${(o.x - AXIS_PX / 2).toFixed(2)}px 0px`;
}

/** The gesture is over: the stand-in goes and the canvases come back, for the caller to paint. */
function releaseGrid(vp: Viewport) {
  // A paused animation is never let go of by itself, and holds its bar with it.
  for (const bar of held?.bars ?? []) for (const hold of bar.getAnimations()) hold.cancel();
  held?.node.remove();
  held?.axes.remove();
  held = null;
  ensureCanvas(vp.el).style.display = ensureAxisCanvas(vp.el).style.display = '';
  // The canvases still hold the frame the gesture started from.
  lastView = null;
}

/**
 * A mark centred in a tile, as a CSS image. No viewBox and no size, so the
 * image is as large as background-size makes it and its marks are not
 * scaled: the body is drawn about 0,0 in CSS pixels, moved to the middle.
 */
const svgTile = (body: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg"><svg x="50%" y="50%" overflow="visible">${body}</svg></svg>`)}")`;

/** One dot - lattice()'s, radius and all, with the colour resolved. */
const dotTile = (color: string, dotPx: number, scale: number) =>
  svgTile(`<circle r="${dotPx * scale + 0.35}" fill="${color}"/>`);

/** One cross - the Harsh mark. */
function crossTile(color: string, dotPx: number, scale: number): string {
  const arm = Math.min(dotPx * ARM_LONG * scale, ARM_LONG_MAX * scale);
  const thick = dotPx * ARM_THICK * 2 * scale;
  // One path, both bars wound the same way, so the crossing is filled once.
  return svgTile(`<path fill="${color}" d="M${-arm} ${-thick / 2}h${arm * 2}v${thick}h${-arm * 2}z` +
    `M${-thick / 2} ${-arm}h${thick}v${arm * 2}h${-thick}z"/>`);
}

/** World axis thickness in CSS px, the same weight on every screen. Fractional
 *  is stable on a canvas, which has no layout rounding. */
const AXIS_PX = 1.2;

/**
 * Where the two axis lines were last drawn, how thick, and on a bitmap of what
 * size. Null on either coordinate means that axis was off screen.
 */
type AxisMemo = { x: number | null; y: number | null; t?: number; w: number; h: number };

/** Where the two axes were last drawn, so a frame wipes those bands and not the
 *  whole canvas. */
let axisWas: AxisMemo = { x: null, y: null, t: 0, w: 0, h: 0 };

// Axes drawn on canvas, not <div>s — sub-pixel layout makes a 1-device-px div
// blink out at fractional DPR. Separate canvas from the grid because the grid's
// origin-hole mask would notch the axes where they cross.
function paintAxes(vp: Viewport) {
  const canvas = ensureAxisCanvas(vp.el);
  const ctx = sizeCanvas(canvas, { w: vp.width, h: vp.height });
  if (!ctx) return;
  const W = canvas.width, H = canvas.height;

  // Resize blanks the bitmap; null = "not drawn" (negative rows are valid positions)
  if (axisWas.w !== W || axisWas.h !== H) axisWas = { x: null, y: null, t: 0, w: W, h: H };
  // Clear to whole pixel — fractional clearRect leaves ghost stripes
  if (axisWas.y !== null) ctx.clearRect(0, Math.floor(axisWas.y), W, Math.ceil(Number(axisWas.t)) + 1);
  if (axisWas.x !== null) ctx.clearRect(Math.floor(axisWas.x), 0, Math.ceil(Number(axisWas.t)) + 1, H);
  axisWas.x = axisWas.y = null;

  if (!axesVisible()) return;

  const o = vp.axisOrigin();
  const d = canvas._dpr;
  // Band laid symmetrically about the pixel centre — rounding the start
  // would push the rule off-centre relative to the grid's marks
  const t = Math.max(1, AXIS_PX * d);
  const y = o.y * d - t / 2;
  const x = o.x * d - t / 2;
  axisWas.t = t;

  ctx.fillStyle = gridInk().axis;
  if (y + t > 0 && y < H) { ctx.fillRect(0, y, W, t); axisWas.y = y; }
  if (x + t > 0 && x < W) { ctx.fillRect(x, 0, t, H); axisWas.x = x; }
}

function makeInkCanvas(id: string): InkCanvas {
  // SAFETY: _dpr is read only after sizeCanvas() returns a context, and it writes _dpr first.
  const canvas = document.createElement('canvas') as InkCanvas;
  canvas.id = id;
  canvas.setAttribute('aria-hidden', 'true');
  return canvas;
}

function ensureAxisCanvas(el: HTMLElement): InkCanvas {
  let canvas = el.querySelector<InkCanvas>(':scope > #axis-ink');
  if (!canvas) {
    canvas = makeInkCanvas('axis-ink');
    // Insert before #world so axes sit under items
    const world = el.querySelector(':scope > #world');
    if (world) el.insertBefore(canvas, world); else el.append(canvas);
    axisWas = { x: -1, y: -1, w: 0, h: 0 };
  }
  return canvas;
}

/** How long a lattice takes to arrive or leave. */
const TIER_MS = 100;

/**
 * Where a re-tier has got to.
 *
 *   step    the step gridStep() last asked for
 *   from    the step before it, or 0 for "nothing to come from"
 *   at      when the change happened
 */
let tier = { step: 0, from: 0, at: 0 };
let tierRaf = 0;

// Cross-fade between adjacent tiers. Returns the coarse lattice and a 0-1 alpha
// for the marks between it. Skipped during live zoom (double-paint too expensive)
// and on multi-tier jumps (no meaningful pair to fade between).
function tierFade(step: number, vp: Viewport) {
  const now = performance.now();
  if (step !== tier.step) {
    const adjacent = tier.step > 0 && (step === tier.step * 2 || step === tier.step / 2);
    tier = { step, from: adjacent && !reducedMotion() && !vp.moving ? tier.step : 0, at: now };
  }
  if (!tier.from) return { coarse: step, alpha: 0 };

  const t = Math.min(1, (now - tier.at) / TIER_MS);
  const coarse = Math.max(step, tier.from);
  // Fine is always coarse/2 - the marks between - so one number says which way
  // this is going: finer than we were means they are arriving.
  const alpha = step < tier.from ? t : 1 - t;

  if (t >= 1) {
    tier = { step, from: 0, at: now };
    return { coarse: step, alpha: 0 };
  }
  // A fade can outlive the gesture, so it asks for its own frames.
  if (!tierRaf && typeof requestAnimationFrame === 'function') {
    tierRaf = requestAnimationFrame(() => { tierRaf = 0; paintGrid(vp); });
  }
  return { coarse, alpha };
}

/** The `data-whimsy` level that draws crosses; ui/snapshot.ts reads it too. An
 *  absent attribute means not booted, not the middle level. */
export const HARSH = '2';

/** Whether the board is at the tier that draws registration crosses. */
export const harshGrid = () => document.documentElement.dataset.whimsy === HARSH;

// Both marks are sized from --grid-dot, the grid-weight slider. A cross's
// length is capped: past it, a bigger cross floods the board.
const ARM_LONG = 2.1;
const ARM_LONG_MAX = 4.2;   // CSS px, before the lattice's own scale factor
const ARM_THICK = 0.5;

/** The two marks: a dot at Softish and Middle, a registration cross at Harsh. */
type Mark = 'dot' | 'cross';

// Canvas, not CSS tiled images: tiled SVGs blink at fractional DPR, and
// repainting CSS gradients every frame cost a phone most of its frames.
function drawMarks(canvas: InkCanvas, box: InkBox, o: { x: number; y: number },
                   minor: number, major: number, alpha: number, mark: Mark) {
  const ctx = sizeCanvas(canvas, box);
  if (!ctx) return;
  const dpr = canvas._dpr;
  const ink = gridInk();

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  // Minor first, major over it. Fading uses globalAlpha, not weaker colours
  // (these are already low-alpha mixes — re-mixing would double-multiply).
  lattice(ctx, minor, o, dpr, canvas, ink.minor, ink.dot, 1, false, mark);
  lattice(ctx, major, o, dpr, canvas, ink.major, ink.dot, 1.5, false, mark);
  if (alpha > 0.002) {
    ctx.globalAlpha = alpha;
    lattice(ctx, minor, o, dpr, canvas, ink.minor, ink.dot, 1, true, mark);
    lattice(ctx, major, o, dpr, canvas, ink.major, ink.dot, 1.5, true, mark);
    ctx.globalAlpha = 1;
  }
}

/** One lattice of marks as one path and one fill(): faster, and translucent
 *  bars that cross are not painted twice. */
function lattice(ctx: CanvasRenderingContext2D, tileCss: number, o: { x: number; y: number },
                 dpr: number, canvas: HTMLCanvasElement, color: string, dotPx: number,
                 scale: number, between = false, mark: Mark = 'cross') {
  // `between` halves the tile and skips the even pairs already drawn: a
  // translucent mark drawn twice is twice as dark.
  const tile = tileCss * dpr / (between ? 2 : 1);
  if (!(tile > 3)) return;         // gridStep() should never allow this

  // Whole device pixels, never under one: the rasteriser may drop a thinner arm.
  const arm = Math.max(1, Math.round(Math.min(dotPx * ARM_LONG * scale, ARM_LONG_MAX * scale) * dpr));
  const thick = Math.max(1, Math.round(dotPx * ARM_THICK * 2 * scale * dpr));
  const half = Math.floor(thick / 2);
  // Odd-width bar centres half a pixel past cx — without this bias the
  // lattice sits half a device pixel down-right of the axes.
  const bias = half - thick / 2;
  // Arms take the bar's parity so the two strokes actually intersect at centre.
  const span = arm * 2 + (thick % 2);
  // A dot's radius. Not snapped, so dots glide with the board.
  const dotR = (dotPx * scale + 0.35) * dpr;
  const dots = mark === 'dot';
  const reach = dots ? dotR : arm;

  const W = canvas.width, H = canvas.height;
  const path = new Path2D();

  // Index from origin, not accumulated — carries the parity `between` needs
  // and avoids the rounding drift a repeated += tile compounds at the far edge.
  const ox = o.x * dpr, oy = o.y * dpr;
  const i0 = Math.ceil((-reach - ox) / tile), i1 = Math.floor((W + reach - ox) / tile);
  const j0 = Math.ceil((-reach - oy) / tile), j1 = Math.floor((H + reach - oy) / tile);

  // The axes cross on the middle mark's spot.
  // With the axes off the mark stays: the held grid's tiles cannot leave one
  // out, and it would blink on every pan.
  const hole = axesVisible();

  // Column x precomputed: it does not depend on the row.
  const cols = new Float64Array(Math.max(0, i1 - i0 + 1));
  for (let i = i0; i <= i1; i++) cols[i - i0] = dots ? ox + i * tile : Math.round(ox + i * tile + bias);

  for (let j = j0; j <= j1; j++) {
    const cy = dots ? oy + j * tile : Math.round(oy + j * tile + bias);
    const rowEven = !(j & 1);
    for (let i = i0; i <= i1; i++) {
      if (between && rowEven && !(i & 1)) continue;
      // Indexed from the origin, so the middle of the board is simply 0,0.
      if (hole && i === 0 && j === 0) continue;
      const cx = cols[i - i0];
      if (dots) {
        // A subpath of its own, or arc() joins it to the last dot with a line.
        path.moveTo(cx + dotR, cy);
        path.arc(cx, cy, dotR, 0, Math.PI * 2);
      } else {
        path.rect(cx - arm, cy - half, span, thick);
        path.rect(cx - half, cy - arm, thick, span);
      }
    }
  }

  ctx.fillStyle = color;
  ctx.fill(path);
}

/** Get or create the grid canvas. Fallback for tests that mount #viewport without the full page. */
function ensureCanvas(el: HTMLElement): InkCanvas {
  let canvas = el.parentElement!.querySelector<InkCanvas>(':scope > #grid-ink');
  if (!canvas) {
    canvas = makeInkCanvas('grid-ink');
    el.before(canvas);
    // Fresh canvas has no box yet — invalidate so the first paint places it.
    lastBox = '';
  }
  return canvas;
}

/** Size the backing store to a CSS-pixel box in device pixels.
 *  Only on real change — assigning width/height clears the canvas even when identical. */
function sizeCanvas(canvas: InkCanvas, { w, h }: { w: number; h: number }): CanvasRenderingContext2D | null {
  // Must match deviceRatio() — two different roundings caused lattice/axis disagreement.
  const dpr = deviceRatio();
  const px = Math.round(w * dpr);
  const py = Math.round(h * dpr);
  if (!(px > 0 && py > 0)) return null;
  if (canvas.width !== px || canvas.height !== py) {
    canvas.width = px;
    canvas.height = py;
  }
  canvas._dpr = dpr;
  return canvas.getContext('2d');
}

function clearCanvas(canvas: HTMLCanvasElement) {
  if (!canvas.width || !canvas.height) return;
  // A canvas this module made and has only ever drawn 2d into - see sizeCanvas().
  canvas.getContext('2d')!.clearRect(0, 0, canvas.width, canvas.height);
}

/** Resolved grid colours and dot size. Read once from getComputedStyle, held
 *  until resetGridInk() — called on every look change including slider drags. */
let ink: { major: string; minor: string; axis: string; dot: number } | null = null;

function gridInk() {
  if (ink) return ink;
  const s = getComputedStyle(document.documentElement);
  const dot = parseFloat(s.getPropertyValue('--grid-dot'));
  ink = {
    major: s.getPropertyValue('--grid-major').trim() || 'currentColor',
    minor: s.getPropertyValue('--grid-minor').trim() || 'currentColor',
    // Axes are drawn, not styled — their colour must be resolved with the rest.
    axis: s.getPropertyValue('--grid-axis').trim() || 'currentColor',
    dot: Number.isFinite(dot) ? dot : 1.5,
  };
  return ink;
}

/** Forget the resolved colours - the look changed. */
export function resetGridInk() {
  ink = null;
}
