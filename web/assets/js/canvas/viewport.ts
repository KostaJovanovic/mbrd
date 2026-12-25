// Coordinates and the viewport. World is (0,0) centre, +y up (screen y is
// inverted here and in items.ts only); items lay out at cssY = -worldY. #world
// is one GPU layer only while the view moves (_pin).

import { clamp, cssMs, emitter, heldSideways, rafThrottle, reducedMotion } from '../util.ts';
import { qualityLevel } from '../quality.ts';
import type { Emitter } from '../util.ts';
import { itemBounds } from '../geometry.ts';
import type { Box, Bounds, Point } from '../geometry.ts';
import type { LayoutMode } from '../board-model.ts';

/** mobileScreenRect()'s answer. Here, not in mobile-frame.ts, which imports
 *  this module (tests/layers.test.js counts a type import as an edge). */
export type MobileScreenRect = {
  left: number;
  width: number;
  top: number;
  bottom: number;
};

/** 100%: one world unit per CSS pixel. Things measured in screen pixels (grid,
 *  page outline, scale bar) compose with raw zoom. */
export const BASE_ZOOM = 1;

export const MIN_ZOOM = 0.1 * BASE_ZOOM;   // 10% as printed
export const MAX_ZOOM = 5 * BASE_ZOOM;     // 500% as printed

/** Screen pixels kept mounted beyond the screen edge, against pop-in. */
const CULL_MARGIN_PX = 300;

/** The same margin's cap in world units, for when zoomed out. */
const CULL_MARGIN_MAX = 400;

/** The margin in world units, shared by items.ts and web.ts. `vp` may be null
 *  before their init(). */
export const cullMargin = (vp: Viewport | null): number =>
  Math.min(CULL_MARGIN_PX / (vp ? vp.zoom : 1), CULL_MARGIN_MAX);
const MOBILE_SIDE_PAD = 16;
const MOBILE_TOP_PAD = 32;
const MOBILE_BOTTOM_PAD = 32;

/** Gap below the chrome buttons where a Mobile board rests. Measured off the
 *  button: a notch pushes it down (mobile.css). */
const MOBILE_CHROME_GAP = 14;

function mobileTopPad(): number {
  if (typeof document === 'undefined') return MOBILE_TOP_PAD;
  const btn = document.getElementById('menu-btn');
  const bottom = btn ? btn.getBoundingClientRect().bottom : 0;
  // Zero: not laid out yet.
  return bottom > 0 ? bottom + MOBILE_CHROME_GAP : MOBILE_TOP_PAD;
}

/** The Mobile masthead is 3:2 of the fitted board width. The pan clamp makes
 *  room for it, so state.ts need not know it exists. */
export const MOBILE_HEADER_ASPECT = 3 / 2;

/** Height in screen px of a 3:2 Mobile masthead `boardWidth` px wide. */
export function mobileHeaderHeight(boardWidth: number): number {
  return Math.max(0, (+boardWidth || 0) / MOBILE_HEADER_ASPECT);
}

/** Fixed zoom seating a Mobile board without enlarging it: a literal 1 (true
 *  1:1), not the BASE_ZOOM label. */
export function mobileZoom(viewWidth: number, worldWidth: number, pad = MOBILE_SIDE_PAD): number {
  const available = Math.max(1, viewWidth - pad * 2);
  return clamp(Math.min(1, available / Math.max(1, worldWidth)), MIN_ZOOM, MAX_ZOOM);
}

/**
 * Dev switches for a Mobile scroll's per-frame cost (mbrd.perf). Kept as the
 * regression check: the cost is browser style, layout and raster work that no
 * JS timer sees (research/old/2026-07-30-mobile-scroll-perf.md).
 * - `legacyVars`: write five custom properties on #viewport each frame, which
 *   invalidates every mounted card (no visible effect).
 * - `chrome` false: hide the Mobile sheet and masthead and skip their writes.
 * - `gridPos` false: do not repaint the grid during a move.
 */
export const mobilePerfFlags = { legacyVars: false, chrome: true, gridPos: true };

/** How long after the last view change the board counts as still. See _moving(). */
const VIEW_SETTLE_MS = 140;

/**
 * How far zoom may move from #world's last raster scale before a re-raster
 * mid-gesture (_pin()). Zooming out matters: a layer pinned too high asks for
 * more texture than a phone holds and cards blink out (tile memory limits).
 * OUT is measured from the highest zoom since the raster, since Chromium keeps
 * a sharper scale after a zoom in. Each raster stalls 50-150ms on a mid-range
 * phone, so 1.5: lower hitches more, 1.8 brings the missing tiles back. In only
 * costs sharpness, so it goes further.
 */
const PIN_OUT = 1.5;
const PIN_IN = 4;
/** Zoom-in limit at Full without touch, so it sharpens as it goes. Never on
 *  touch: a re-raster mid-pinch is a hitch. */
const PIN_IN_FULL = 1.25;

/**
 * On a phone #world is laid out this many times larger and shown as much
 * smaller (_place()). Chromium keeps a will-change layer at no less than its own
 * size, which ran a WebView out of tile memory; a layer shown under a quarter
 * size is exempt. Needs currentCSSZoom (Chromium 128) to measure right.
 */
const LAID_OUT = 4;
/** Off this far out: a box past 33 million pixels is misplaced (farlands.ts). */
const LAID_OUT_REACH = 2 ** 21;

/** See PIN_IN_FULL. */
export const sharpensMidGesture = () => qualityLevel() === 'full' && !onTouch();

/**
 * A paused no-op animation that lets translate/scale go straight to the
 * compositor. Without it Chromium re-layerizes the whole page every moving frame
 * (21 of 23ms with 500 cards); every moved element needs one. Chromium only:
 * others may pick the raster scale from the keyframes.
 */
export function carried(el: HTMLElement | SVGElement | null): Animation | null {
  if (!el || typeof el.animate !== 'function'
    || !navigator.userAgent.includes('Chrome/')) return null;
  const hold = el.animate({ translate: ['0px', '0px'], scale: ['1', '1'] }, { duration: 1e9, composite: 'add' });
  hold.pause();
  return hold;
}

/** An invisible plane under a carried #world: sharing an animated element's
 *  plane doubles the card layers and changes text drawing while moving. */
const OWN_PLANE = 'scaleZ(2)';

/** Below this fraction of the raster scale the shadow twins leave
 *  (_shadowsOut()); a pinch's wobble does not reach it. */
const SHADOWS_OUT = 0.9;

// A thrown board (glide()). A flick travels its speed times GLIDE_TAU seconds.
const GLIDE_TAU = 0.34;
/** Below this a lift is a lift, not a throw. Screen px per second. */
const GLIDE_MIN = 120;
/** ...and below this the board has stopped, whatever the arithmetic says. */
const GLIDE_STOP = 8;

/** Rubber band past the edge: starts at about `k` of the finger, never more
 *  than `dim`. */
const RUBBER_K = 0.55;
const give = (over: number, dim: number, k = RUBBER_K) =>
  (over * dim * k) / (dim + k * Math.abs(over));

/** Return from past the edge: critically damped, so it takes a starting speed
 *  and never overshoots. */
const SETTLE_TAU = 0.15;
/** Close enough to the edge to write the edge itself and stop. World px. */
const SETTLE_EPS = 0.25;

/** Device pixels per CSS pixel, shared so the axis rules and grid marks snap
 *  alike. Capped at 3 for the grid canvas's memory. Read per paint: monitor moves
 *  and page zoom change it silently. */
export const deviceRatio = () =>
  Math.max(1, Math.min(3, (typeof window === 'object' && window.devicePixelRatio) || 1));

// Below the detail rung, item chrome and animation are noise.

/** The rung with a mouse. */
const LOD_ZOOM = 0.4 * BASE_ZOOM;

/** Below it a card is picture or paper only (zoom-tiny in the CSS). */
const SWATCH_ZOOM = 0.1 * BASE_ZOOM;

/** Grips go below this: a card is carried there, not sized (zoom-no-resize).
 *  .155 so a printed "15%" is past it. */
const RESIZE_MIN_ZOOM = 0.155 * BASE_ZOOM;

/** Under a finger: a fingertip covers grip and card. "30%" still resizes. */
const RESIZE_MIN_ZOOM_TOUCH = 0.295 * BASE_ZOOM;

/** Below it a corner grip clips to its outside half, leaving the face to move
 *  by (zoom-grab in the CSS). */
const GRAB_ZOOM = 0.25 * BASE_ZOOM;

/** The detail rung on a phone, higher: the same zoom is a smaller card. */
const LOD_ZOOM_SMALL = 0.55;

/** Whether a finger points. Read live (keyboard folded on), made lazily
 *  (tests/imports.test.js). This is "can it be poked" only. */
let coarse: MediaQueryList | null = null;
export function onTouch(): boolean {
  if (typeof matchMedia !== 'function') return false;
  coarse ??= matchMedia('(pointer: coarse)');
  return coarse.matches;
}

/** Whether the engine rations video decoders (iOS). `any-pointer`, not
 *  `pointer`: an iPad with a keyboard is still rationed. Erring true is free,
 *  erring false crashes. */
let anyCoarse: MediaQueryList | null = null;
export function rationsDecoders(): boolean {
  if (typeof matchMedia !== 'function') return false;
  anyCoarse ??= matchMedia('(any-pointer: coarse)');
  return anyCoarse.matches;
}

/** A phone: coarse pointer and at most 640px wide (notes.ts's breakpoint).
 *  Touch alone would catch touch laptops, width alone a narrow window. */
let handheld: MediaQueryList | null = null;
export function onSmallScreen(): boolean {
  if (typeof matchMedia !== 'function') return false;
  handheld ??= matchMedia('(pointer: coarse) and (max-width: 640px)');
  return handheld.matches;
}

/** A narrow window, touch or not: what decides which surface a control opens
 *  (the playlist's window or lens). Same 640px as above. */
let narrow: MediaQueryList | null = null;
export function onNarrowScreen(): boolean {
  if (typeof matchMedia !== 'function') return false;
  narrow ??= matchMedia('(max-width: 640px)');
  return narrow.matches;
}

/** The rung in force, as a zoom factor. Below it item chrome (labels, grips) is
 *  more noise than help, and animated pictures hold still (canvas/stills.ts). */
export const farZoom = () => (onSmallScreen() ? LOD_ZOOM_SMALL : LOD_ZOOM);
/**
 * And below this a photograph is drawn from its hundred-pixel thumbnail
 * instead of its full-size self - the is-thumbs rules in the CSS, set by
 * canvas/stills.ts. The rung everywhere but Full, which keeps the picture down
 * to FULL_THUMB_ZOOM: the stop that asked for fidelity over speed.
 */
const FULL_THUMB_ZOOM = 0.2 * BASE_ZOOM;
export const thumbZoom = (full = false) => (full ? FULL_THUMB_ZOOM : farZoom());
// Durations of a commanded view move, read from CSS so the whimsy tiers shorten
// them too. 0 under reduced motion, which the CSS flatten cannot reach here.
export { reducedMotion };
export const zoomMs = () => (reducedMotion() ? 0 : cssMs('--dur-zoom', 190));
export const travelMs = () => (reducedMotion() ? 0 : cssMs('--dur-travel', 400));
/** --dur-fast in ms: a fade standing in for a flight. Not zeroed for reduced
 *  motion - a fade is what reduced motion keeps - but Quality's flatten reaches it. */
export const fastMs = () => cssMs('--dur-fast', 130);
/** --dur-base in ms, for a JS-timed fade that should keep the interface's pace. */
export const baseMs = () => cssMs('--dur-base', 240);

/** Decelerating: fast off the mark, settling at the end. */
const ease = (t: number) => 1 - Math.pow(1 - t, 3);

export class Viewport {
  el: HTMLElement;
  world: HTMLElement;
  /** The holds on what each view frame moves, for the length of a gesture - see carried(). */
  _carried: Animation[];
  /** #web-plane: the connection lines and the fences' faces under them, moved with #world but never pinned with it - see _paint(). */
  plane: HTMLElement | null;
  pan: Point;
  zoom: number;
  // Last pointer position in client coords: written by canvas/input.ts, read by
  // import/drop.ts for paste. Null with no cursor.
  cursor: Point | null;
  // The padlock, not saved with the board. Stops zoom, never pan: travel and fit
  // arrive at the locked zoom (zoomAt/zoomAnimAt/viewTo).
  zoomLocked: boolean;
  boardMode: LayoutMode;
  mobileWorldWidth: number;
  mobileWorldTop: number;
  mobileWorldBottom: number;
  width: number;
  height: number;
  left: number;
  top: number;
  _winH: number;                    // the window's height at the last measure()
  // Mobile rest position under the buttons, cached: a rect read per pan frame
  // would force layout. Refreshed on resize and mode switch.
  _topPad: number;
  bus: Emitter<{ change: Viewport }>;
  _flush: () => void;
  _anim: number | null;             // rAF id of a view animation in flight
  _zoomTo: number | null;           // where a running zoom step is heading - see zoomAnimAt()
  // The finger's undamped pan; null with no finger down (`dragging`).
  _rawY: number | null;
  _still: number;                   // timer that ends the cheap mode - see _moving()
  _changes: number;                 // view changes counted, so a late timer can tell - see _moving()
  _pinned: number;                  // the zoom #world's layer was rastered at, 0 unpinned - see _pin()
  _repin: number;                   // rAF id of a re-pin in flight - see _pin()
  _peak: number;                    // highest zoom since the last raster - see _pin()
  _begun: boolean;                  // this gesture has its pin - see _pin()
  _holder: Animation | null;        // the animation that holds the raster past 100% - see _hold()
  _large: number;                   // how many times over #world is laid out: 1, or LAID_OUT
  _shadowsHidden: boolean;          // #item-shadows taken off for a far gesture - see _shadowsOut()
  _iz: number;                     // what --iz was last written as
  _dpr: number;                     // what --dpr was last written as - see _setDpr()
  moving: boolean;                  // is the view mid-gesture? - see _moving()
  pinchingOut: boolean;             // are two fingers zooming out? New cards wait for the pause - see sync() in items.ts
  _pinchTop: number;                // the furthest in this pinch has been - see _pinching()
  holding: boolean;                 // is this paint the box resizing under a board held still? - see the ResizeObserver
  // How far an open panel covers the left edge, client px; injected by
  // ui/sidebar.ts.
  _cover: () => number;

  constructor(viewportEl: HTMLElement, worldEl: HTMLElement, plane?: HTMLElement | null) {
    this.el = viewportEl;
    this.world = worldEl;
    this.plane = plane || null;
    this._carried = [];
    this.pan = { x: 0, y: 0 };
    this.zoom = BASE_ZOOM;
    this.cursor = null;
    this.zoomLocked = false;
    this.boardMode = 'desktop';
    this.mobileWorldWidth = 0;
    this.mobileWorldTop = 0;
    this.mobileWorldBottom = 0;
    this.width = 0;
    this.height = 0;
    this.left = 0;
    this.top = 0;
    this._winH = 0;
    this._topPad = MOBILE_TOP_PAD;
    this._rawY = null;
    this.bus = emitter();
    this._flush = rafThrottle(() => this._paint());
    this._anim = null;
    this._zoomTo = null;
    this._still = 0;
    this._changes = 0;
    this._pinned = 0;
    this._repin = 0;
    this._peak = 0;
    this._begun = false;
    this._holder = null;
    this._large = 1;
    this._shadowsHidden = false;
    this._iz = 0;
    this._dpr = 0;
    this.moving = false;
    this.pinchingOut = false;
    this._pinchTop = 0;
    this.holding = false;
    this._cover = () => 0;

    this.measure();
    const ro = new ResizeObserver(() => {
      if (!this.measure()) { this.apply(); return; }
      // Held still through a height change. Painted now, not queued, or one frame
      // shows the board at the old pan (ui/idle.ts gives the Timeline's band).
      // Nothing moved, so not gesture mode.
      this.holding = true;
      try { this._paint(); } finally { this.holding = false; }
    });
    ro.observe(this.el);
    addEventListener('scroll', () => this.measure(), { passive: true });
  }

  /** Read the box. Whether it held the board still through a change of height. */
  measure() {
    let held = false;
    const r = this.el.getBoundingClientRect();
    // The box changed height under an unchanged window (the Timeline band,
    // canvas.css): hold the content in place rather than re-centre. globalThis:
    // tests have no window.
    const winH = globalThis.innerHeight ?? 0;
    if (!this.isMobile && this.height > 0 && r.height !== this.height
        && r.top === this.top && r.width === this.width && winH === this._winH) {
      this.pan.y -= (r.height - this.height) / 2 / this.zoom;
      held = true;
    }
    this._winH = winH;
    this.left = r.left;
    this.top = r.top;
    this.width = r.width;
    this.height = r.height;
    this._topPad = mobileTopPad();
    this._setDpr();
    if (this.boardMode === 'mobile') {
      this.zoom = this._mobileZoom();
      this._constrainMobile();
    }
    return held;
  }

  get cx() { return this.width / 2; }
  get cy() { return this.height / 2; }
  get isMobile() { return this.boardMode === 'mobile'; }

  /** Say how far an open panel covers the viewport's left edge - see _cover. */
  setCover(cover: () => number) { this._cover = cover; }

  /** CSS px the middle of the uncovered room sits right of the viewport's
   *  middle. 0 on Mobile. */
  _shift() {
    if (this.isMobile) return 0;
    return clamp(this._cover() - this.left, 0, this.width) / 2;
  }

  /** The uncovered part of the viewport, client px (canvas/edge-pan.ts). */
  room() {
    const cover = this.isMobile ? 0 : clamp(this._cover() - this.left, 0, this.width);
    return {
      left: this.left + cover, top: this.top,
      right: this.left + this.width, bottom: this.top + this.height,
    };
  }

  /** viewTo() centring `point` in the uncovered room, at the end zoom (which
   *  the lock may overrule). */
  _frame(point: Point, zoom: number, ms: number) {
    const z = this.zoomLocked ? this.zoom : clamp(zoom, MIN_ZOOM, MAX_ZOOM);
    this.viewTo({ x: point.x - this._shift() / z, y: point.y }, zoom, ms);
  }

  _mobileZoom() {
    return mobileZoom(this.width, this.mobileWorldWidth);
  }

  /** Screen-space height of the masthead standing above the board's top edge. */
  mobileHeaderPx() {
    return this.isMobile
      ? mobileHeaderHeight(this.mobileWorldWidth * this._mobileZoom())
      : 0;
  }

  /** Highest pan keeping the top edge in view, the masthead above the strip. */
  _mobileTopPan() {
    return this.mobileWorldTop
      + (this._topPad + this.mobileHeaderPx() - this.cy) / this.zoom;
  }

  /** Lowest pan that keeps the finite bottom edge just inside the viewport. */
  _mobileBottomPan() {
    return this.mobileWorldBottom + (this.cy - MOBILE_BOTTOM_PAD) / this.zoom;
  }

  /** The Mobile travel limits; a board that fits has bottom = top. */
  _mobileBounds() {
    const top = this._mobileTopPan();
    return { top, bottom: Math.min(this._mobileBottomPan(), top) };
  }

  /** Clamp the Mobile board; while a finger is down, rubber-band instead,
   *  measured from `_rawY` (damping a damped value compounds). */
  _constrainMobile() {
    if (!this.isMobile) return;
    this.pan.x = 0;
    const { top, bottom } = this._mobileBounds();
    if (this._rawY === null) {
      this.pan.y = clamp(this.pan.y, bottom, top);
      return;
    }
    // Resistance scales with the screen height.
    const dim = this.height / this.zoom;
    const y = this._rawY;
    if (y > top) this.pan.y = top + give(y - top, dim);
    else if (y < bottom) this.pan.y = bottom - give(bottom - y, dim);
    else this.pan.y = y;
  }

  /** A finger is down (set only by input.ts's enter()). Setting it starts
   *  `_rawY`; clearing it settles the board, which glide() may then overrule. */
  get dragging() { return this._rawY !== null; }

  set dragging(on: boolean) {
    if (on === (this._rawY !== null)) return;
    // A running settle must not move pan.y under the finger.
    if (on) this.stopAnim();
    this._rawY = on ? this.pan.y : null;
    if (!on) this._settleMobile();
  }

  /**
   * Bring the board back inside its edges, taking over its speed `v0` (world
   * units/s), so a flick into the edge has no corner. Critically damped:
   * x(t) = (A + Bt)e^(-t/tau). Reduced motion snaps.
   */
  _settleMobile(v0 = 0) {
    if (!this.isMobile || this._rawY !== null) return;
    const { top, bottom } = this._mobileBounds();
    const edge = this.pan.y > top ? top : this.pan.y < bottom ? bottom : null;
    if (edge === null) return;
    this.stopAnim();
    const over = this.pan.y - edge;
    if (reducedMotion() || typeof requestAnimationFrame !== 'function') {
      this.pan.y = edge;
      this.apply();
      return;
    }
    const b = v0 + over / SETTLE_TAU;
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = (now - t0) / 1000;
      const offset = (over + b * t) * Math.exp(-t / SETTLE_TAU);
      const done = Math.abs(offset) < SETTLE_EPS;
      this.pan.y = done ? edge : edge + offset;
      this.apply();
      this._anim = done ? null : requestAnimationFrame(tick);
    };
    this._anim = requestAnimationFrame(tick);
  }

  _setMobileBounds(worldWidth: number, worldTop: number, worldBottom: number) {
    this.mobileWorldWidth = Math.max(1, +worldWidth || 1);
    this.mobileWorldTop = Number.isFinite(+worldTop) ? +worldTop : 0;
    const bottom = Number.isFinite(+worldBottom) ? +worldBottom : this.mobileWorldTop;
    this.mobileWorldBottom = Math.min(bottom, this.mobileWorldTop);
  }

  /** Constrain the viewport to the content-sized Mobile board. */
  setBoardMode(
    mode: string,
    worldWidth = this.mobileWorldWidth,
    worldTop = this.mobileWorldTop,
    worldBottom = this.mobileWorldBottom,
  ) {
    this.stopAnim();
    this.boardMode = mode === 'mobile' ? 'mobile' : 'desktop';
    this._setMobileBounds(worldWidth, worldTop, worldBottom);
    // The buttons move between modes.
    this._topPad = mobileTopPad();
    if (this.isMobile) {
      this.zoom = this._mobileZoom();
      this._constrainMobile();
    }
    this.apply();
  }

  /** Refresh a Mobile board whose content has changed its lower edge. */
  setMobileBounds(worldWidth: number, worldTop: number, worldBottom: number) {
    this._setMobileBounds(worldWidth, worldTop, worldBottom);
    if (!this.isMobile) return;
    this.zoom = this._mobileZoom();
    this._constrainMobile();
    this.apply();
  }

  /** World point -> position within the viewport element, in CSS px. */
  toScreen(wx: number, wy: number): Point {
    return { x: (wx - this.pan.x) * this.zoom + this.cx, y: (this.pan.y - wy) * this.zoom + this.cy };
  }

  /** Client (event) coords -> world point. */
  toWorld(clientX: number, clientY: number): Point {
    const sx = clientX - this.left - this.cx;
    const sy = clientY - this.top - this.cy;
    return { x: sx / this.zoom + this.pan.x, y: this.pan.y - sy / this.zoom };
  }

  /** Where a thing added with no pointer lands: the view's centre. */
  centreWorld(): Point {
    return { x: this.pan.x, y: this.pan.y };
  }

  /** The world-space rectangle currently visible, grown by `margin` world px. */
  visibleRect(margin = 0): Bounds {
    const hw = this.cx / this.zoom + margin;
    const hh = this.cy / this.zoom + margin;
    return { x0: this.pan.x - hw, y0: this.pan.y - hh, x1: this.pan.x + hw, y1: this.pan.y + hh };
  }

  /**
   * Keep a thrown board moving. `vx`/`vy` are screen px/s, as panByScreen's
   * deltas; slower than a flick is ignored. Exponential decay computed from the
   * clock, so dropped frames do not shorten it. Held in _anim, so any touch of
   * the view stops it.
   */
  glide(vx: number, vy: number) {
    if (this.isMobile) vx = 0;
    const speed = Math.hypot(vx, vy);
    if (speed < GLIDE_MIN || reducedMotion()) return;
    this.stopAnim();
    const x0 = this.pan.x, y0 = this.pan.y, z = this.zoom;
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = (now - t0) / 1000;
      const decay = Math.exp(-t / GLIDE_TAU);
      // Integral of the decaying speed: v0 * tau * (1 - e^(-t/tau)).
      const travelled = GLIDE_TAU * (1 - decay);
      this.pan.x = this.isMobile ? 0 : x0 - vx * travelled / z;
      const nextY = y0 + vy * travelled / z;
      this.pan.y = nextY;
      // Out of board: hand over to the settle at this position and speed.
      if (this.isMobile) {
        const { top, bottom } = this._mobileBounds();
        if (nextY > top || nextY < bottom) {
          this.apply();
          this._anim = null;
          this._settleMobile(vy * decay / z);
          return;
        }
      }
      this._constrainMobile();
      this.apply();
      this._anim = speed * decay > GLIDE_STOP ? requestAnimationFrame(tick) : null;
    };
    this._anim = requestAnimationFrame(tick);
  }

  /** Move the view by a screen-space delta (drag). */
  panByScreen(dx: number, dy: number) {
    this.stopAnim();
    this.pan.x = this.isMobile ? 0 : this.pan.x - dx / this.zoom;
    const step = dy / this.zoom;    // screen y is down, world y is up
    // A finger's total goes on `_rawY`; wheel and keys leave it null and take
    // the hard clamp.
    if (this._rawY !== null) this._rawY += step;
    this.pan.y += step;
    this._constrainMobile();
    this.apply();
  }

  /** Zoom by `factor`, keeping the world point under (clientX, clientY) fixed.
   *  `pinch` is two fingers on a touchpad, not a wheel - see _pinching(). */
  zoomAt(clientX: number, clientY: number, factor: number, pinch = false) {
    if (this.zoomLocked || this.isMobile) return;
    this.stopAnim();
    const z = clamp(this.zoom * factor, MIN_ZOOM, MAX_ZOOM);
    if (z === this.zoom) return;
    if (pinch) this._pinching(z);
    this._zoomAbout(clientX, clientY, z);
  }

  /** Go to zoom `z` with the world point under (clientX, clientY) held still. */
  _zoomAbout(clientX: number, clientY: number, z: number) {
    const w = this.toWorld(clientX, clientY);
    const sx = clientX - this.left - this.cx;
    const sy = clientY - this.top - this.cy;
    this.pan.x = w.x - sx / z;
    this.pan.y = w.y + sy / z;
    this.zoom = z;
    this.apply();
  }

  /** Zoom to a pinch's `raw` total. Past a limit it gives on a band (log space,
   *  at most twice past); settleZoom() takes it back. */
  pinchTo(clientX: number, clientY: number, raw: number) {
    if (this.zoomLocked || this.isMobile) return;
    this.stopAnim();
    const limit = raw > MAX_ZOOM ? MAX_ZOOM : raw < MIN_ZOOM ? MIN_ZOOM : 0;
    const z = limit ? limit * Math.exp(give(Math.log(raw / limit), Math.LN2)) : raw;
    if (!(z > 0) || z === this.zoom) return;
    // Moving from the first frame: taken for still, a late one flips the rungs
    // (_paint()) and every card's text flickers.
    if (!this.moving) this._moving();
    this._pinching(z);
    this._zoomAbout(clientX, clientY, z);
  }

  /** A pinch is going to zoom `z`. Below the furthest in it has been, it is a
   *  zoom out, however the fingers jitter. Any other move ends that: stopAnim(). */
  _pinching(z: number) {
    this._pinchTop = Math.max(this._pinchTop, this.zoom);
    this.pinchingOut = z < this._pinchTop;
  }

  /** Bring a zoom past a limit (pinchTo()) back to it. */
  settleZoom(clientX: number, clientY: number) {
    const z = clamp(this.zoom, MIN_ZOOM, MAX_ZOOM);
    if (z === this.zoom || this.isMobile) return;
    this.zoomAnimAt(clientX, clientY, z / this.zoom, zoomMs());
  }

  setView(pan: Partial<Point> | null | undefined, zoom?: number) {
    this.stopAnim();
    // A view from a board file may be half a view.
    this.pan.x = this.isMobile ? 0 : Number(pan?.x) || 0;
    this.pan.y = Number(pan?.y) || 0;
    this.zoom = this.isMobile
      ? this._mobileZoom()
      : clamp(Number(zoom) || BASE_ZOOM, MIN_ZOOM, MAX_ZOOM);
    this._constrainMobile();
    this.apply();
  }

  recenter(ms = 0) {
    this._frame({ x: 0, y: 0 }, BASE_ZOOM, ms);
  }

  /** A board point to the middle of the room the panels leave, at the zoom already set. */
  centreOn(point: Point, ms = 0) {
    this._frame(point, this.zoom, ms);
  }

  // Animated moves, for buttons and keys. Wheel, drag and pinch are immediate
  // and call stopAnim().

  /** Halt any running view animation, leaving the view where it got to. */
  stopAnim() {
    this._zoomTo = null;
    this.pinchingOut = false;
    if (this._anim == null) return;
    cancelAnimationFrame(this._anim);
    this._anim = null;
  }

  /** A press stops the view, but a Mobile board past its edge still settles
   *  (a press may never become a pan). */
  onPress() {
    this.stopAnim();
    this._settleMobile();
  }

  /** Drive `step(progress)` from 0 to 1 over `ms`, eased. */
  _animate(ms: number, step: (progress: number) => void) {
    this.stopAnim();
    if (!(ms > 0) || reducedMotion()) { step(1); return; }
    const t0 = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / ms);
      step(t === 1 ? 1 : ease(t));
      this._anim = t < 1 ? requestAnimationFrame(tick) : null;
    };
    this._anim = requestAnimationFrame(tick);
  }

  /** Zoom about a screen point over `ms`, pinned throughout; 0 snaps. */
  zoomAnimAt(clientX: number, clientY: number, factor: number, ms = 200) {
    if (this.zoomLocked || this.isMobile) return;
    const z0 = this.zoom;
    // A step during a flight builds on its target, so key repeat does not matter.
    const from = this._anim != null && this._zoomTo != null ? this._zoomTo : z0;
    const z1 = clamp(from * factor, MIN_ZOOM, MAX_ZOOM);
    if (z1 === z0) return;
    const w = this.toWorld(clientX, clientY);
    const sx = clientX - this.left - this.cx;
    const sy = clientY - this.top - this.cy;
    this._animate(ms, e => {
      // Interpolate the exponent: a constant magnification rate.
      this.zoom = e === 1 ? z1 : z0 * Math.pow(z1 / z0, e);
      this.pan.x = w.x - sx / this.zoom;
      this.pan.y = w.y + sy / this.zoom;
      this.apply();
      if (e === 1) this._zoomTo = null;
    });
    // Only while a flight is actually running: a snap has already landed.
    this._zoomTo = this._anim != null ? z1 : null;
  }

  /** Zoom about the middle of the room an open panel leaves - see _shift(). */
  zoomBy(factor: number, ms = 0) {
    this.zoomAnimAt(this.left + this.cx + this._shift(), this.top + this.cy, factor, ms);
  }

  /** Travel to a view; `ms = 0` is setView(). Under the zoom lock only the pan
   *  moves. setView() itself is not gated: opening a board uses it. */
  viewTo(pan: Partial<Point> | null | undefined, zoom?: number, ms = 0) {
    const x1 = this.isMobile ? 0 : Number(pan?.x) || 0;
    const z1 = this.isMobile
      ? this._mobileZoom()
      : this.zoomLocked ? this.zoom : clamp(Number(zoom) || BASE_ZOOM, MIN_ZOOM, MAX_ZOOM);
    const requestedY = Number(pan?.y) || 0;
    let y1 = requestedY;
    if (this.isMobile) {
      const top = this._mobileTopPan();
      y1 = clamp(requestedY, Math.min(this._mobileBottomPan(), top), top);
    }
    if (!(ms > 0)) return this.setView({ x: x1, y: y1 }, z1);
    const x0 = this.pan.x, y0 = this.pan.y, z0 = this.zoom;
    if (x1 === x0 && y1 === y0 && z1 === z0) return;
    // Zoom about the point fixed on screen, (f - p0) z0 = (f - p1) z1, so the
    // destination does not swing out first. With barely any zoom change f is far
    // away, so pan plainly.
    const pivot = !this.isMobile && Math.abs(Math.log(z1 / z0)) > 1e-3;
    const fx = pivot ? (x1 * z1 - x0 * z0) / (z1 - z0) : 0;
    const fy = pivot ? (y1 * z1 - y0 * z0) / (z1 - z0) : 0;
    this._animate(ms, e => {
      this.zoom = e === 1 ? z1 : z0 * Math.pow(z1 / z0, e);
      if (e === 1) {
        this.pan.x = this.isMobile ? 0 : x1;
        this.pan.y = y1;
      } else if (pivot) {
        this.pan.x = fx - (fx - x0) * z0 / this.zoom;
        this.pan.y = fy - (fy - y0) * z0 / this.zoom;
      } else {
        this.pan.x = this.isMobile ? 0 : x0 + (x1 - x0) * e;
        this.pan.y = y0 + (y1 - y0) * e;
      }
      this.apply();
    });
  }

  /** Fit `items` in the uncovered room, or the origin at BASE_ZOOM if none.
   *  `maxZoom`: opening passes BASE_ZOOM so a small board is not magnified. */
  fit(items: readonly Box[] | null | undefined, pad = 80, ms = 0, maxZoom = MAX_ZOOM, foot = 0) {
    if (this.isMobile) {
      return this.viewTo({ x: 0, y: this._mobileTopPan() }, this._mobileZoom(), ms);
    }
    const box = items && items.length ? itemBounds(items) : null;
    if (!box) return this.recenter(ms);
    // Margins made for a tall window would take a sideways phone's height.
    if (heldSideways()) pad = Math.min(pad, this.height / 8);
    const { x0, y0, x1, y1 } = box;
    const w = Math.max(x1 - x0, 1), h = Math.max(y1 - y0, 1);
    const room = this.width - this._shift() * 2;
    const z = clamp(
      Math.min((room - pad * 2) / w, (this.height - foot - pad * 2) / h),
      MIN_ZOOM,
      Math.min(MAX_ZOOM, maxZoom),
    );
    // `foot`: a covered strip along the bottom (the tour bar).
    const zEnd = this.zoomLocked ? this.zoom : z;
    this._frame({ x: (x0 + x1) / 2, y: (y0 + y1) / 2 - foot / 2 / zEnd }, z, ms);
  }

  /** The centre of the axis crossing in CSS px (N + 0.5), shared with the grid
   *  so marks and axes round alike. */
  axisOrigin(): Point {
    const o = this.toScreen(0, 0);
    const d = deviceRatio();
    // Snapped in device pixels, or a hairline smears at 125% or 2.6x.
    return { x: (Math.round(o.x * d - 0.5) + 0.5) / d, y: (Math.round(o.y * d - 0.5) + 0.5) / d };
  }

  /** Queue a repaint; safe to call many times per frame. */
  apply() { this._flush(); }

  /** Mark the view moving (.is-viewing turns off the caption backdrop blur, the
   *  costliest thing under a zoom) and settle after VIEW_SETTLE_MS of quiet:
   *  wheels and momentum have no end event. */
  _moving() {
    if (!this._still) this.world.classList.add('is-viewing');
    // The class as a field, for grid.ts inside the frame.
    this.moving = true;
    this._pin();
    clearTimeout(this._still);
    const seen = ++this._changes;
    // A stall can outlast the gap and settle mid-pinch, causing more stalls. So
    // wait one frame more: a move read in it restarts this timer.
    this._still = setTimeout(() => {
      if (typeof requestAnimationFrame !== 'function') { this._settle(); return; }
      requestAnimationFrame(() => { if (this._changes === seen) this._settle(); });
    }, VIEW_SETTLE_MS);
  }

  /** The view has stopped - see _moving(). */
  _settle() {
    this._still = 0;
    this.moving = false;
    this.pinchingOut = false;
    this._pinchTop = 0;
    this.world.classList.remove('is-viewing');
    this._seat();
    this._unpin();
    // What was held for the gesture lands now.
    this._setIz(1 / this.zoom);
    this._rungs(this.zoom);
    this._shadowsOut(this.zoom < farZoom());
    // Emitted directly: apply() would restart the settle timer.
    this.bus.emit('change', this);
  }

  /** Rest with the origin on a whole device pixel, so a pan ends with every
   *  card's deviceSnap() (items.ts) unchanged and nothing to restyle. Not
   *  Mobile. */
  _seat() {
    if (this.isMobile) return;
    const d = globalThis.devicePixelRatio || 1, o = this.toScreen(0, 0);
    const off = (n: number) => (Math.round(n * d) / d - n) / this.zoom;
    this.pan.x -= off(this.left + o.x);
    this.pan.y += off(this.top + o.y);
  }

  /**
   * One GPU layer for a gesture. `will-change: transform` is the only promotion
   * that keeps the board a single layer (translateZ(0) gave one per card). It
   * pins the raster scale, so it is on only while moving and re-rastered past
   * PIN_OUT / PIN_IN, by swapping to an opacity hint for a frame: dropping the
   * hint would re-layer and redraw the whole interface.
   */
  _pin() {
    const z = this.zoom;
    if (!this._begun) {
      this._peak = Math.max(this._pinned, z);
      this._begun = true;
      this._hold();
      if (this._pinned) return;       // kept from the last gesture - see _unpin()
      this._pinned = z;
      this.world.style.willChange = this._hint();
      this._carried = [this.world, this.plane].map(carried).filter(hold => !!hold);
      return;
    }
    this._peak = Math.max(this._peak, z);
    const hint = this._hint();
    if (!this._repin && this.world.style.willChange !== hint) this.world.style.willChange = hint;
    this._hold();
    const out = z <= this._peak / PIN_OUT;
    const pinIn = sharpensMidGesture() ? PIN_IN_FULL : PIN_IN;
    if (this._repin || (!out && z < this._pinned * pinIn)) return;
    this._reraster();
  }

  /**
   * What keeps #world a layer. Not `transform` for a large one past 100%, which
   * would store it at LAID_OUT times life (see there): _hold() holds it there.
   * Over from a little under 100%, not at it: a hair below, Chromium's rounding
   * already counts a quarter of its size as no less than a quarter.
   */
  _hint() { return this._large > 1 && this.zoom > this._large / 4.2 ? 'opacity' : 'transform'; }

  /**
   * Hold the raster where `will-change: transform` cannot, for the length of a
   * gesture: Chromium also keeps a layer's raster while something above it is
   * animating, and this animation moves #viewport by nothing. Without it the
   * board was drawn again at every frame past 100%, several screens of it at a
   * time, and a Galaxy S22+ ran out of tile memory on the way out: pieces of
   * cards gone at 590%, all of them at 418% and 66%.
   *
   * `transform` and not `translate`: Chromium never works out the scale under an
   * animated `translate`, and stores the layer at its own size instead. Paused at
   * rest, or the phone would draw 120 frames a second of a board standing still.
   */
  _hold() {
    const on = this._begun && !this._repin && this._hint() === 'opacity';
    if (on === (this._holder?.playState === 'running')) return;
    if (!on) { this._holder?.pause(); return; }
    this._holder ??= this.el.animate({ transform: ['translateX(0px)', 'translateX(0.0001px)'] }, { duration: 1e9 });
    this._holder.play();
  }

  /** Raster the pinned layer again at the zoom it has reached - see _pin(). */
  _reraster() {
    if (this._repin || typeof requestAnimationFrame !== 'function') return;
    this.world.style.willChange = 'opacity';
    // Two frames, or Chromium never sees the hint change.
    this._repin = requestAnimationFrame(() => {
      this._repin = requestAnimationFrame(() => {
        this._repin = 0;
        this._pinned = this._peak = this.zoom;
        this.world.style.willChange = this._hint();
        this._hold();
      });
    });
    this._hold();
  }

  /** Re-raster sharp and drop the layer, except on touch, where it is kept so the
   *  next stroke does not redraw every card. Not Mobile, which does not rest on
   *  whole pixels. */
  _unpin() {
    this._begun = false;
    this._hold();
    if (onTouch() && !this.isMobile && this._pinned) {
      if (this._peak !== this.zoom || this._pinned !== this.zoom) this._reraster();
      this._place();
      return;
    }
    if (this._repin) cancelAnimationFrame(this._repin);
    this._repin = 0;
    this._pinned = 0;
    this.world.style.willChange = '';
    for (const hold of this._carried) hold.cancel();
    this._carried = [];
    this._place();
  }

  /** Zoom rungs as classes on #world. Each flip restyles every card, so never
   *  mid-gesture. */
  _rungs(z: number) {
    this.world.classList.toggle('zoom-far', z < farZoom());
    this.world.classList.toggle('zoom-no-resize', z < (onTouch() ? RESIZE_MIN_ZOOM_TOUCH : RESIZE_MIN_ZOOM));
    this.world.classList.toggle('zoom-tiny', z < SWATCH_ZOOM);
    this.world.classList.toggle('zoom-grab', z < GRAB_ZOOM);
  }

  /**
   * Take the shadow twins out for a zoom-out gesture: their blur is most of a
   * pinned layer's texture and runs a phone out of tile memory (the blink). The
   * whole container goes, which restyles no card; it returns on settle. On touch
   * it only turns transparent (its own layer, canvas.css): removing it made
   * Chromium re-layer and drop cards for a frame.
   */
  _shadowsOut(out: boolean) {
    if (out === this._shadowsHidden) return;
    this._shadowsHidden = out;
    const layer = this.world.querySelector<HTMLElement>('#item-shadows');
    if (!layer) return;
    if (onTouch()) layer.style.opacity = out ? '0' : '';
    else layer.style.display = out ? 'none' : '';
  }

  /** --dpr on #world, for whole-device-pixel hairlines (--device-px,
   *  canvas.css). From measure(): display changes fire a resize. */
  _setDpr() {
    // deviceRatio(), so CSS and axisOrigin() round alike.
    const dpr = deviceRatio();
    if (dpr === this._dpr) return;
    this._dpr = dpr;
    for (const el of [this.world, this.plane]) el?.style.setProperty('--dpr', String(dpr));
  }

  /** --iz (1/zoom) keeps item chrome one size on screen. A new value restyles
   *  every card (30-70ms on a phone), so only the settling frame writes it. */
  _setIz(iz: number) {
    if (iz === this._iz) return;
    this._iz = iz;
    for (const el of [this.world, this.plane]) el?.style.setProperty('--iz', String(iz));
  }

  /** The Mobile board on screen, CSS px; top and bottom are screen rows and may
   *  be off screen. grid.ts draws inside it. */
  mobileScreenRect(): MobileScreenRect {
    const z = this.zoom;
    const width = this.mobileWorldWidth * z;
    return {
      left: this.cx - width / 2,
      width,
      top: (this.pan.y - this.mobileWorldTop) * z + this.cy,
      bottom: (this.pan.y - this.mobileWorldBottom) * z + this.cy,
    };
  }

  /** Put #world and the lines where the view is: one transform, or while carried, its parts. */
  _place() {
    const z = this.zoom;
    const large = onTouch() && navigator.userAgent.includes('Chrome/') && 'currentCSSZoom' in this.world
      && Math.max(Math.abs(this.pan.x), Math.abs(this.pan.y)) < LAID_OUT_REACH ? LAID_OUT : 1;
    if (large !== this._large) {
      this._large = large;
      this.world.style.zoom = large > 1 ? String(large) : '';
    }
    // +panY undoes items' cssY = -worldY. Promotion is _pin()'s job.
    const move = (n: number, by: number) => `${(n * z / by).toFixed(by > 1 ? 5 : 3)}px`;
    const x = move(-this.pan.x, 1), y = move(this.pan.y, 1);
    const split = this._carried.length > 0;
    // The lines get the same transform outside #world: inside it Chromium merged
    // every card they crossed into one layer and ran out of tile memory.
    for (const el of [this.world, this.plane]) {
      if (!el) continue;
      // A large #world multiplies its own lengths.
      const by = el === this.world ? large : 1;
      const dx = move(-this.pan.x, by), dy = move(this.pan.y, by), s = z / by;
      el.style.translate = split ? `${dx} ${dy}` : '';
      el.style.scale = split ? String(s) : '';
      el.style.transform = !split ? `translate(${dx}, ${dy}) scale(${s})` : el === this.world ? OWN_PLANE : '';
    }
    // A carried plane sits at 0,0 and travels to the middle rounded in device
    // pixels, or the half pixel of an odd box makes the lines jump as a pan
    // begins. Not at 100%, where it counted before too.
    if (this.plane) {
      // Held at their raster while zooming out (redrawing costs frames); not
      // zooming in (they would thicken), nor beside a large #world (LAID_OUT).
      this.plane.style.willChange = split && this.moving && z < this._pinned && large === 1 ? 'transform' : '';
      const seat = split && z !== 1;
      const d = globalThis.devicePixelRatio || 1, mid = (n: number, move: string) =>
        `calc(${Math.round(n * d) / d}px + ${move})`;
      this.plane.style.left = this.plane.style.top = seat ? '0px' : '';
      if (seat) this.plane.style.translate = `${mid(this.cx, x)} ${mid(this.cy, y)}`;
    }
  }

  _paint() {
    const z = this.zoom;
    // Nothing writes to #viewport on a view frame: it is #world's ancestor and a
    // custom property there restyles every card (mobile-frame.ts).
    // Rungs are held while moving. `moving` is still last frame's here, so a
    // single step lands at once. --iz waits for the settle (_setIz), except on
    // the first paint.
    if (!this.moving) {
      if (!this._iz) this._setIz(1 / z);
      this._rungs(z);
    } else {
      // Out until the gesture ends.
      this._shadowsOut(this._shadowsHidden || z < farZoom() || z < this._pinned * SHADOWS_OUT);
    }
    if (!this.holding) this._moving();
    // After _moving(), whose first frame decides how the move is written.
    this._place();

    this.bus.emit('change', this);
  }

  onChange(fn: (vp: Viewport) => void) { return this.bus.on('change', fn); }
}
