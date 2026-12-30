// Pointer + keyboard gestures for the canvas. One pipeline, one active
// gesture at a time (enter() is the only writer, GESTURE_MOVES the legal
// table). Not to be split — a second pipeline reintroduces its bugs.
// Pure deciders (readWheel, gestureTransition, pressIntent) are exported
// for tests; the doing stays inside initInput().

import { capturePointerSafely, clamp, hasOwn, markClosed, releasePointerSafely } from '../util.ts';
import {
  board, byId, selection, select, deselect, clearSelection, isMultiSelect, topZ, stackOrder,
  snapshotGeom, applyGeom, commitGeom, bus, stuckFollowers, stuckPlacement, wouldStick,
  rolledAway, rolledFences, fenceOf,
  travelling, isFence, isLocked, dragRoot, isPinned, isSticky, stuckTo, resettle,
  copyItems, cutItems, pasteItems, clipboardSize, clipboardBounds, clipboardHasOurs,
  baseStep, isLooking, timelinePlaying, fenceAt, lastCommand,
  duplicateInPlace, takeBack, commit,
} from '../state.ts';
import type { Command } from '../state.ts';
import type { Item } from '../board-model.ts';
import { baseMs, reducedMotion, zoomMs } from './viewport.ts';
import type { Viewport } from './viewport.ts';
import {
  itemInRect, itemWithinRect, rotatedExtents,
  latticeBox, latticeLow, latticePicture, cellInset, MIN_SIZE, MAX_SIZE, CARD_FLOOR_CELLS, TV_CELLS,
} from '../geometry.ts';
import type { Box, Bounds, Point } from '../geometry.ts';
import {
  itemIdFromEvent, ensureMounted, nodeFor, sync as syncItems, editItemName, showStickTarget,
  setDragging, barHeight, refreshRings, setPressing, seenPlaces, slideFrom, gripsNear, pickedBadgeAt,
} from './items.ts';
import { wheelModel } from './model.ts';
import { noteFloor } from './notes.ts';
import { leanAtSize, itemAccessibleName } from './item-dom.ts';
import { linkURL } from './links.ts';
import { isPicture, cardRatio } from './picture-shape.ts';
import { embedFor, embedFloor } from './embed.ts';
import { queryRect, queryAround } from './spatial.ts';
import { holdRoutes } from './web.ts';
import { startEdgePan } from './edge-pan.ts';
import { penOn, setPen, beginStroke, extendStroke, endStroke, dropStroke } from './pen.ts';
import { isDesktop } from '../platform/platform.ts';
import { DEFAULT_WHEEL, wheelPrefs } from '../controls.ts';
import type { WheelPrefs } from '../controls.ts';

/** How far past the window a dragged card goes before its file leaves. Nearer,
 *  the drag still pans the board (edge-pan.ts), and the title bar is that near. */
const LEAVE_PX = 60;
const pastWindow = (e: PointerEvent) =>
  Math.max(-e.clientX, -e.clientY, e.clientX - innerWidth, e.clientY - innerHeight) > LEAVE_PX;

const DRAG_SLOP = 3;      // screen px before a press becomes a drag
const DOUBLE_TAP_MS = 350;
const DOUBLE_TAP_SLOP = 28;
const TAP_MOVE_SLOP = 12;
// A resting finger means "show me the menu" after this; both mobile platforms
// use the same interval.
const LONG_PRESS_MS = 480;
// How long a held card waits before it starts to shrink: past a quick tap, so
// a tap never twitches. .item.is-pressing's 360ms scale is the rest of the hold.
const PRESS_SHOW_MS = 120;
const LONG_PRESS_CONTEXT_GUARD_MS = 900;
const LONG_PRESS_CONTEXT_GUARD_PX = 24;

// Controls a corner grip may overlap but must hand the press back to rather
// than resize over. Not full-card surfaces (a model stage, a picture, a note's
// body): a corner over those is meant to resize. See onDown().
const GRIP_YIELD = 'button, a[href], input, .wave';

// Types the three-by-two cell floor (CARD_FLOOR_CELLS) does not bind: sized by
// content (note, text), their own aspect (title, swatch, sticker, drawing), no
// grips (ghost), or their own floor (fence, carryFloor). See onMove().
const NO_GRID_FLOOR = new Set<string>([
  'note', 'text', 'title', 'swatch', 'sticker', 'ghost', 'fence', 'drawing',
]);

/** A geometry snapshot, typed off the function so the type does not need a
 *  second import edge past state.ts. */
type GeomSnap = ReturnType<typeof snapshotGeom>[number];

/** A place the pointer was, and when: what every timing window here compares. */
export type TapPoint = { x: number, y: number, at: number };

/** Whether two touch points form the two taps of one deliberate gesture. */
export function isDoubleTap(
  previous: TapPoint | null | undefined,
  current: TapPoint | null | undefined,
): boolean {
  if (!previous || !current) return false;
  const elapsed = current.at - previous.at;
  return elapsed >= 0 && elapsed <= DOUBLE_TAP_MS
    && Math.hypot(current.x - previous.x, current.y - previous.y) <= DOUBLE_TAP_SLOP;
}

/** A mouse or pen pointerup that leaves a button down ends nothing (endPointer).
 *  Asks `buttons`, never `button`: a chord's last release can be any button. */
export function liftWithButtonsHeld(
  e: { type: string, pointerType: string, buttons: number },
): boolean {
  return e.type === 'pointerup' && (e.pointerType === 'mouse' || e.pointerType === 'pen')
    && e.buttons !== 0;
}

/** Stroke pressure. Only a stylus's is real; mouse and finger read as 0.5,
 *  which strokes.ts draws at the chosen size. */
function pressureOf(e: { pointerType: string, pressure: number }): number {
  return e.pointerType === 'pen' && e.pressure > 0 ? e.pressure : 0.5;
}

/** The keys that still work while the Timeline plays: they move the view or
 *  close something. See the keydown handler. */
const VIEW_KEYS = new Set(['0', '1', 'f', 'F', '+', '=', '-', '_', 'z', 'Z', 'Home', 'Escape']);

/** Ctrl with one of these is the board's zoom, not the page's - see the keydown handler. */
const ZOOM_KEYS = new Set(['+', '=', '-', '_', '0']);

/** A pause this long ends a run of nudges, so a run is one undo step. Key
 *  repeat is 30-50ms, and careful tapping stays well inside a second. */
const NUDGE_RUN_MS = 1000;

/** What a press turns out to be: one variant per branch of pressIntent(). */
export type PressIntent =
  | { kind: 'widget' }
  | { kind: 'zoomBox' }
  | { kind: 'pan', middle: boolean }
  | { kind: 'frozen' }
  | { kind: 'resize', id: string }
  | { kind: 'marqueeDrag' }
  | { kind: 'tapGate', id: string, additive: boolean }
  | { kind: 'move', id: string, additive: boolean, wasSelected: boolean }
  | { kind: 'lockedPan', id: string, additive: boolean, wasSelected: boolean }
  | { kind: 'marquee' }
  | { kind: 'empty' };

/** Facts the press cascade reads — named by question, not by source. */
export type PressFacts = {
  pointerType: string;
  button: number;
  /** shift, ctrl, meta, or multi-select mode, which the cascade treats alike. */
  additive: boolean;
  /** `additive` comes from multi-select mode alone, no key held. A drag on bare
   *  board then pans rather than bands, so picking works across a big board;
   *  the double-tap swipe still draws the band. */
  picking?: boolean;
  spaceDown: boolean;
  /** Z held on a canvas board: a primary press draws the box to zoom into. */
  zoomBox?: boolean;
  /** A control inside a card: a scrubber, a button, a note being edited. */
  onWidget: boolean;
  /** A resize handle, after the corner-yield look-through. */
  onGrip: boolean;
  /** The item under the point, or null for bare board. */
  onCard: string | null;
  /** Is that card's geometry pinned - `meta.locked`? */
  locked: boolean;
  /** A sticky stuck to a host and past its settle. Unlike `locked` (immovable,
   *  the press pans), it moves with its host, so only a grip press is refused
   *  and falls through to mean what any other press means. */
  pinned: boolean;
  /** Is it unpicked, so a drag would have to select it first? */
  needsTapFirst: boolean;
  /** Is it a fence? A region is ground before it is a card: any pointer picks it
   *  first and moves it after. */
  onFence?: boolean;
  /** Is it already in the selection? */
  wasSelected: boolean;
  selectionSize: number;
  /** The second press of a double click or double tap on empty board. */
  doubleTapDrag: boolean;
  isMobile: boolean;
  /** A tour is running: the board is shown, not worked on, so nothing moves,
   *  resizes or drives the view. */
  touring: boolean;
  /** Is the Timeline playing? The board is read-only then, and a press pans. */
  viewOnly: boolean;
};

/** What a press means; the handler does the doing. Branch order is load-bearing. */
export function pressIntent(f: PressFacts): PressIntent {
  const middle = f.button === 1;
  if (f.zoomBox && f.button === 0 && !f.touring) return { kind: 'zoomBox' };
  // The Timeline replay owns the board: every press pans, card controls
  // included. Pan rather than frozen, because the view is still the reader's.
  if (f.viewOnly) return { kind: 'pan', middle };
  if (f.onWidget && !f.spaceDown && !middle) return { kind: 'widget' };
  // A tour freezes everything, view included: its stops are framed shots, and
  // panning off one leaves no way back. Above the grip and pan branches for that.
  if (f.touring) return { kind: 'frozen' };
  if (f.spaceDown || middle) return { kind: 'pan', middle };
  if (f.onGrip && f.onCard && f.selectionSize <= 1 && !f.locked && !f.pinned) {
    return { kind: 'resize', id: f.onCard };
  }
  if (f.doubleTapDrag) return { kind: 'marqueeDrag' };
  if (f.onCard && f.needsTapFirst && (f.pointerType === 'touch' || f.isMobile || f.onFence)) {
    return { kind: 'tapGate', id: f.onCard, additive: f.additive };
  }
  if (f.onCard) {
    // The card branches carry the id in their type, so nothing downstream asserts it.
    const carried = { id: f.onCard, additive: f.additive, wasSelected: f.wasSelected };
    return f.locked ? { kind: 'lockedPan', ...carried } : { kind: 'move', ...carried };
  }
  if (f.additive && !f.picking) return { kind: 'marquee' };
  return { kind: 'empty' };
}

/** Whether a native contextmenu repeats the menu a touch hold already opened. */
export function repeatsLongPressContextMenu(
  opened: TapPoint | null | undefined,
  event: TapPoint | null | undefined,
): boolean {
  if (!opened || !event) return false;
  const elapsed = event.at - opened.at;
  return elapsed >= 0 && elapsed <= LONG_PRESS_CONTEXT_GUARD_MS
    && Math.hypot(event.x - opened.x, event.y - opened.y) <= LONG_PRESS_CONTEXT_GUARD_PX;
}

// Screen px of diagonal before a band is a drawn rectangle and not a modified
// click. Above DRAG_SLOP, so a wobbly click is not offered a fence.
const MARQUEE_DRAWN = 16;

/** Did this marquee draw a rectangle, or was it a modified click? */
export function drewRectangle(
  box: Bounds | null | undefined,
  zoom: number,
  slop = MARQUEE_DRAWN,
): boolean {
  if (!box) return false;
  return Math.hypot((box.x1 - box.x0) * zoom, (box.y1 - box.y0) * zoom) >= slop;
}

/** Whether a band catches this item: a card by overlap, a fence only when
 *  covered outright, or every band drawn inside a region would catch it. */
export function marqueeHit(
  it: Box & { type?: string },
  x0: number, y0: number, x1: number, y1: number,
): boolean {
  return isFence(it)
    ? itemWithinRect(it, x0, y0, x1, y1)
    : itemInRect(it, x0, y0, x1, y1);
}

/**
 * A carried card's place in its fence, frozen at grip time: the fraction of the
 * box it sits at, its half-extents, and how far it already hung past each wall
 * (`out`). The top wall is the underside of the name plate.
 */
export type CarryHold = {
  fx: number, fy: number, hw: number, hh: number,
  out: { w: number, e: number, s: number, n: number },
};

/** A fence's box mid-resize, and the height of its name plate. */
type CarryRoom = { x: number, y: number, w: number, h: number, plate: number };

/** Where a card was when the grip was taken, read as a CarryHold. */
export function carryHold(card: Box, box: CarryRoom): CarryHold {
  const { hw, hh } = rotatedExtents(card);
  const past = (v: number) => Math.max(v, 0);
  return {
    fx: (card.x - box.x) / (box.w || 1),
    fy: (card.y - box.y) / (box.h || 1),
    hw, hh,
    out: {
      w: past((box.x - box.w / 2) - (card.x - hw)),
      e: past((card.x + hw) - (box.x + box.w / 2)),
      s: past((box.y - box.h / 2) - (card.y - hh)),
      n: past((card.y + hh) - (box.y + box.h / 2 - box.plate)),
    },
  };
}

/**
 * Where a held card goes in the resized box: it keeps its fraction until a wall
 * pushes it. Read from the grip, never the last frame, so a pushed card goes
 * back when the wall does. One that hung out may keep hanging out by as much.
 */
export function carryPlace(box: CarryRoom, hold: CarryHold): Point {
  const along = (at: number, lo: number, hi: number) => (lo > hi ? (lo + hi) / 2 : clamp(at, lo, hi));
  return {
    x: along(box.x + hold.fx * box.w,
      box.x - box.w / 2 + hold.hw - hold.out.w, box.x + box.w / 2 - hold.hw + hold.out.e),
    y: along(box.y + hold.fy * box.h,
      box.y - box.h / 2 + hold.hh - hold.out.s, box.y + box.h / 2 - box.plate - hold.hh + hold.out.n),
  };
}

/**
 * The smallest a fence may be dragged: room for its largest card on each axis,
 * plus the plate. Zeroes when it holds nothing. Capped at the starting size, so
 * an already too small fence does not snap open when a grip is touched.
 */
export function carryFloor(
  box: { w: number, h: number, plate?: number },
  holds: readonly CarryHold[] | null | undefined,
): { w: number, h: number } {
  if (!holds?.length) return { w: 0, h: 0 };
  let w = 0, h = 0;
  for (const p of holds) {
    w = Math.max(w, 2 * p.hw - p.out.w - p.out.e);
    h = Math.max(h, 2 * p.hh - p.out.s - p.out.n + (box.plate ?? 0));
  }
  return { w: Math.min(box.w, w), h: Math.min(box.h, h) };
}

/** Whether a grip press has moved far enough to resize. A tap on a grip does
 *  nothing, so it never snaps or commits geometry. */
export function resizeHandleAction(
  start: Point | null | undefined,
  current: Point | null | undefined,
): 'wait' | 'resize' {
  if (!start || !current) return 'wait';
  return Math.hypot(current.x - start.x, current.y - start.y) >= DRAG_SLOP
    ? 'resize'
    : 'wait';
}

// The wheel: no API says whether a pad or a mouse sent an event, so readWheel()
// guesses, and latches the answer per burst so a fast swipe inherits the start.

/** Pixels one line of a deltaMode 1 event is taken to be. */
const WHEEL_LINE = 16;

/** A single step at least this large is a wheel notch: under every mouse (100
 *  in Chrome and Safari, 120 on some Windows drivers; Firefox uses deltaMode 1),
 *  over anything a swipe opens with. */
export const WHEEL_NOTCH = 40;

/** How long after one wheel event another still belongs to the same gesture. */
export const WHEEL_STREAM_MS = 200;

/** Zoom per unit of delta. A notch is ~100 at once; a pinch is a stream of
 *  single figures and would barely move at the wheel's rate. */
const WHEEL_ZOOM_RATE = 0.0016;
const PINCH_ZOOM_RATE = 0.01;

/** The most one event may be worth (about 1.2x), so a flung pad, or notches an
 *  unfocused Linux window coalesced, cannot jump the view. */
const WHEEL_MAX_STEP = 120;

/**
 * How soon a hi-res wheel must complete a detent to be read as one. Chromium on
 * Linux (Wayland, libinput 1.19+) splits a detent into equal fractional deltas
 * (53 * v/120 px) that look like a pad's. 24ms was too short for a slow hand.
 */
const HIRES_DETENT_MS = 250;

/** The most fragments one event may carry when the browser coalesces a detent. */
const HIRES_MAX_COALESCED = 4;

/** How much of a lean is handed back when the platform rails a swipe (unrail()).
 *  The one number to turn if it feels wrong. */
const UNRAIL_GAIN = 3;

/** The most px one event may be boosted by, so a delta the driver released in
 *  one lump does not become a sideways jerk. */
const UNRAIL_CAP = 40;

/** How quickly the running measures of a gesture follow it. */
const AXIS_EASE = 0.15;

/** The two devices a wheel event may come from: a pad pans, a wheel zooms. */
export type WheelKind = 'pan' | 'zoom';

/** The part of a WheelEvent this reads, structural so a test can pass six numbers. */
export type WheelSample = {
  deltaX: number,
  deltaY: number,
  deltaMode: number,
  ctrlKey: boolean,
  shiftKey: boolean,
  timeStamp: number,
};

/** What one wheel event asks for. `undo` is the pan a burst made before it
 *  turned out to be a hi-res wheel; the caller gives it back in the same frame.
 *  `pinch` is a zoom by two fingers on a touchpad. */
export type WheelAction = {
  kind: WheelKind, dx: number, dy: number, factor: number, undo?: Delta, pinch?: boolean,
};

/** The device this burst of wheel events is being read as, and when it last spoke. */
let wheelKind: WheelKind = 'zoom';
let wheelAt = -Infinity;

/** The burst as detent() sees it. `burstStep` is the fragment every event has
 *  carried a whole number of, NaN once ruled out; `panX`/`panY` are what the
 *  burst panned, which `undo` hands back. */
let burstAt = -Infinity;
let burstDy = 0;
let burstCount = 0;
let burstStep = NaN;
let panX = 0;
let panY = 0;

/** The last recognised detent's fragment, so the next burst opening with it is
 *  a wheel from its first event. NaN until seen; lasts the session. */
let hiresStep = NaN;

/** How much each axis has been moving, over this burst alone. */
let axisX = 0;
let axisY = 0;

/** How often each axis arrives at all, over this burst. Start at 1 so a swipe
 *  is never lifted on thin evidence; a gated axis falls within ~0.1s. */
let seenX = 1;
let seenY = 1;

/** Forget the current burst. For tests only: the live way a burst ends is
 *  WHEEL_STREAM_MS with no event. */
export function resetWheelKind(): void {
  wheelKind = 'zoom';
  wheelAt = -Infinity;
  axisX = axisY = 0;
  seenX = seenY = 1;
  burstAt = -Infinity;
  burstDy = burstCount = panX = panY = 0;
  burstStep = hiresStep = NaN;
}

/** A drag delta after the rail has taken its share of it. */
type Delta = { dx: number, dy: number };

/**
 * Give back the part of a lean the platform kept. Judged by how often the minor
 * axis arrives, not by its size, because a rail zeroes events while a free swipe
 * with the same ratio must not slide. Measured over the burst: one event cannot
 * tell a rail from a straight moment.
 */
function unrail(dx: number, dy: number): Delta {
  axisX += (Math.abs(dx) - axisX) * AXIS_EASE;
  axisY += (Math.abs(dy) - axisY) * AXIS_EASE;
  seenX += ((dx ? 1 : 0) - seenX) * AXIS_EASE;
  seenY += ((dy ? 1 : 0) - seenY) * AXIS_EASE;

  // Whichever axis is carrying less of the gesture is the one a rail would be
  // holding back. Magnitude answers that; presence answers whether it is.
  const minorIsX = axisX < axisY;
  const gated = 1 - (minorIsX ? seenX : seenY);
  if (gated <= 0) return { dx, dy };

  const boost = (UNRAIL_GAIN - 1) * gated;
  const lift = (v: number) => v + clamp(v * boost, -UNRAIL_CAP, UNRAIL_CAP);
  return minorIsX ? { dx: lift(dx), dy } : { dx, dy: lift(dy) };
}

/**
 * Whether `v` is a whole number of `step`s, one to HIRES_MAX_COALESCED of them.
 * The tolerance is for 53/120, which no float holds exactly; a NaN step is
 * never matched.
 */
function fragments(v: number, step: number): boolean {
  const k = v / step;
  const whole = Math.round(k);
  return whole >= 1 && whole <= HIRES_MAX_COALESCED && Math.abs(k - whole) < 1e-6;
}

/** The only shape a hi-res detent fragment comes in: fractional, straight up
 *  or down, nothing held. A whole fragment is a full detent, already a notch. */
function fragmentLike(e: WheelSample, dx: number, dy: number): boolean {
  return e.deltaMode === 0 && !e.shiftKey && !e.ctrlKey && dx === 0 && !Number.isInteger(dy);
}

/** Which device a single event looks like it came from, read cold. */
function classifyWheel(e: WheelSample, dx: number, dy: number): WheelKind {
  if (e.deltaMode !== 0) return 'zoom';
  // A wheel already recognised this session, opening a new burst the way its
  // detents do.
  if (fragmentLike(e, dx, dy) && fragments(Math.abs(dy), hiresStep)) return 'zoom';
  // Sideways at all, or in fractions: a wheel can do neither - except a hi-res
  // one on Linux, which detent() catches on the way past.
  if (dx !== 0 || !Number.isInteger(dy)) return 'pan';
  return Math.abs(dy) < WHEEL_NOTCH ? 'pan' : 'zoom';
}

/**
 * Whether this event completes a hi-res detent in a burst read as a pad: fresh,
 * never sideways or modified, two or more events each a whole number of one
 * fractional step (a busy browser coalesces them), and past a notch together.
 * If Chromium changes, this stops firing and 'zoom-all' is the way out.
 */
function detent(e: WheelSample, dx: number, dy: number, at: number): boolean {
  const first = burstCount === 0;
  burstCount += 1;
  const size = Math.abs(dy);
  // The step is the smaller of the two whenever one is a multiple of the other,
  // so a burst that opens on a coalesced pair still finds its fragment. NaN
  // fails both, so a burst ruled out stays ruled out.
  burstStep = !fragmentLike(e, dx, dy) ? NaN
    : first ? size
    : fragments(size, burstStep) ? burstStep
    : fragments(burstStep, size) ? size
    : NaN;
  if (Number.isNaN(burstStep)) return false;
  burstDy += dy;
  const found = burstCount >= 2 && at - burstAt <= HIRES_DETENT_MS && Math.abs(burstDy) >= WHEEL_NOTCH;
  if (found) hiresStep = burstStep;
  return found;
}

/**
 * What a wheel event asks for: `pan` by (dx, dy) in pixels, or `zoom` by `factor`.
 *
 * A pinch arrives as ctrlKey with no key down; `ctrlHeld` (the caller watches
 * the key) tells a real Control apart, which pans vertically as Shift does
 * sideways. A pinch always zooms and never latches the device. Modifiers apply
 * after the latch, so Shift on a mouse does not latch the burst into pan.
 * `zoom-all` overrides the device, for a wheel that cannot be told from a pad.
 */
export function readWheel(
  e: WheelSample, pageHeight = 800, ctrlHeld = false, prefs: WheelPrefs = DEFAULT_WHEEL,
): WheelAction {
  const scale = e.deltaMode === 1 ? WHEEL_LINE : e.deltaMode === 2 ? pageHeight : 1;
  const dx = (e.deltaX || 0) * scale;
  const dy = (e.deltaY || 0) * scale;
  // `reverse` is the wheel's only: a notch's direction is a convention, a
  // pinch's is a fact about the hand.
  const zoom = (rate: number, reverse = false, d = dy) =>
    Math.exp(-clamp(d, -WHEEL_MAX_STEP, WHEEL_MAX_STEP) * (reverse ? -rate : rate));

  if (e.ctrlKey && !ctrlHeld) return { kind: 'zoom', dx, dy, factor: zoom(PINCH_ZOOM_RATE), pinch: true };

  const at = e.timeStamp || 0;
  const fresh = at - wheelAt > WHEEL_STREAM_MS;
  if (fresh) {
    burstAt = at;
    burstDy = burstCount = panX = panY = 0;
    burstStep = NaN;
  }
  let kind = fresh ? classifyWheel(e, dx, dy) : wheelKind;
  // The one way a burst changes device after it has started, and only towards
  // the wheel - see detent().
  const relatched = kind === 'pan' && detent(e, dx, dy, at);
  if (relatched) kind = 'zoom';
  // The presence measures too, or a railed burst's low seenX/seenY would
  // amplify the next free swipe until the ease caught up.
  if (fresh) { axisX = axisY = 0; seenX = seenY = 1; }
  wheelKind = kind;
  wheelAt = at;

  // `dx || dy`: some browsers already turn Shift+scroll sideways.
  if (e.shiftKey) return { kind: 'pan', dx: dx || dy, dy: 0, factor: 1 };
  // A held Control (a pinch returned above). In `scroll` mode it zooms, at the
  // rate of the device the burst is read as.
  if (e.ctrlKey) {
    return prefs.mode === 'scroll'
      ? { kind: 'zoom', dx, dy,
          factor: zoom(kind === 'zoom' ? WHEEL_ZOOM_RATE : PINCH_ZOOM_RATE, prefs.reverse) }
      : { kind: 'pan', dx: 0, dy: dy || dx, factor: 1 };
  }

  // `kind` is the device; the preference decides what it means.
  if (prefs.mode === 'zoom-all') {
    return { kind: 'zoom', dx, dy, factor: zoom(WHEEL_ZOOM_RATE, prefs.reverse) };
  }
  if (kind === 'zoom') {
    if (prefs.mode === 'scroll') return { kind: 'pan', dx, dy, factor: 1 };
    if (!relatched) return { kind, dx, dy, factor: zoom(WHEEL_ZOOM_RATE, prefs.reverse) };
    // The whole detent so far is the zoom, and what it already panned goes back.
    const undo = { dx: panX, dy: panY };
    panX = panY = 0;
    return { kind, dx, dy, factor: zoom(WHEEL_ZOOM_RATE, prefs.reverse, burstDy), undo };
  }
  const moved = unrail(dx, dy);
  panX += moved.dx;
  panY += moved.dy;
  return { kind, ...moved, factor: 1 };
}

/** How far apart two top edges can be and still be read as one row, in world units. */
const WALK_ROW = 96;

/**
 * The order Tab walks the cards in: reading order, rows from the top and each
 * row left to right. A row is a band of top edges, so cards a few pixels out of
 * line still read as one. Pure, for tests/input.test.js.
 */
export function walkOrder<T extends { id: string, x: number, y: number, w: number, h: number }>(items: readonly T[]): T[] {
  // World y points up, so the top edge is the centre plus half the height.
  const top = (i: T) => i.y + i.h / 2;
  const left = (i: T) => i.x - i.w / 2;
  const down = [...items].sort((a, b) => top(b) - top(a));
  // A row runs while a top edge is within WALK_ROW of the row's first, so
  // there is no band boundary for two neighbours to fall either side of.
  const rows: T[][] = [];
  for (const item of down) {
    const last = rows[rows.length - 1];
    if (last && top(last[0]) - top(item) <= WALK_ROW) last.push(item);
    else rows.push([item]);
  }
  return rows.flatMap(r => r.sort((a, b) => left(a) - left(b) || (a.id < b.id ? -1 : 1)));
}

/**
 * The card Alt+arrow moves to from `from`, `dx`/`dy` a unit step in world space
 * (y up, so Up is dy = 1). A card inside the quarter opening that way beats one
 * merely on that side, and sideways distance costs double. Null at the edge of
 * the board. Pure, for tests/input.test.js.
 */
export function nearestCard<T extends { id: string, x: number, y: number }>(
  from: { x: number, y: number }, cards: readonly T[], dx: number, dy: number,
): T | null {
  let best: T | null = null;
  let bestScore = Infinity;
  for (const card of cards) {
    const vx = card.x - from.x, vy = card.y - from.y;
    const along = vx * dx + vy * dy;
    if (along <= 0) continue;
    const across = Math.abs(vx * dy - vy * dx);
    // Outside the quarter: still reachable, but only after everything inside it.
    const score = along + 2 * across + (across > along ? 1e9 : 0);
    if (score < bestScore) { best = card; bestScore = score; }
  }
  return best;
}

/** Cells shift+arrow covers on a snapped board, where a bare arrow is already one. */
const NUDGE_LEAP = 10;

/** How close to a grid line counts as on it, in cells. Coordinates drift to
 *  3.9999999, and without this the "next line along" is the one it is on. */
const ON_LINE = 1e-6;

/**
 * One axis of a resize: the new extent. `sign` is +1 for the high edge (east, or
 * north: world y points up), -1 for the low, 0 for an untouched axis.
 *
 * Snapping rounds the moving edge's world position, not the extent, since the
 * pinned edge may be off the lattice. `inset` is the seam: a high edge sits a
 * seam short of its line, a low edge a seam past. The closing clamp holds where
 * a step is coarser than the whole floor-to-ceiling band.
 */
export function resizeAxisOn(
  sign: number, centre: number, extent: number, travel: number,
  snap: boolean, step: number, inset: number,
) {
  if (!sign) return extent;
  let size = clamp(extent + sign * travel, MIN_SIZE, MAX_SIZE);
  if (snap) {
    const anchor = centre - sign * extent / 2;
    const bias = sign * inset;
    const edge = (k: number) => sign * (k * step - bias - anchor);
    const k = Math.round((anchor + sign * size + bias) / step);
    size = edge(k);
    if (size < MIN_SIZE) size = edge(k + sign);
    else if (size > MAX_SIZE) size = edge(k - sign);
  }
  return clamp(size, MIN_SIZE, MAX_SIZE);
}

/**
 * How far one arrow press moves the selection. Snapped, it is the next grid line
 * along, so an adrift item comes onto the lattice first. One delta for the whole
 * selection, from `lead`, so a spaced group is not collapsed onto the grid.
 */
export function nudgeDelta(
  sx: number, sy: number, far: boolean, lead: { x: number, y: number, w: number, h: number },
  snap: boolean, step: number, inset: number,
) {
  if (!snap) {
    const by = far ? step : 1;
    return { dx: sx * by, dy: sy * by };
  }
  const cells = far ? NUDGE_LEAP : 1;
  // Low edges land on the lattice, measured from the seam, as in the move
  // gesture and snapAll().
  const axis = (sign: number, low: number) => {
    if (!sign) return 0;
    const k = (low - inset) / step;
    const near = Math.round(k);
    const next = Math.abs(k - near) < ON_LINE
      ? near + sign                                   // flush already: move on
      : (sign > 0 ? Math.ceil(k) : Math.floor(k));    // adrift: come aboard
    return (next + sign * (cells - 1)) * step + inset - low;
  };
  return { dx: axis(sx, lead.x - lead.w / 2), dy: axis(sy, lead.y - lead.h / 2) };
}

// The gesture machine. A second finger always aborts the live gesture first
// (landing in idle), then enters pinch from there.
/** Every gesture mode. String union, not enum (erasableSyntaxOnly). */
export type GestureMode = 'idle' | 'press' | 'pan' | 'pinch' | 'marquee' | 'move' | 'resize' | 'stroke';

export const GESTURE_MOVES = {
  // A press decides between five things - see onDown() - or, in drawing mode,
  // is a stroke from the moment it lands.
  idle: ['pan', 'marquee', 'move', 'press', 'pinch', 'stroke'],
  // The slop is crossed and the press becomes what it was waiting to be, or the
  // finger lifts and it was nothing.
  press: ['resize', 'marquee', 'idle'],
  pan: ['idle'],
  // One finger of a pinch lifts: the survivor carries on as a pan.
  pinch: ['pan', 'idle'],
  marquee: ['idle'],
  move: ['idle'],
  resize: ['idle'],
  stroke: ['idle'],
} satisfies Record<GestureMode, readonly GestureMode[]>;

/**
 * The mode `from` reaches when asked for `to`, or null if that is not legal.
 * Total even on junk names; hasOwn, because `GESTURE_MOVES['toString']` is a
 * prototype function.
 */
export function gestureTransition(
  from: string | undefined,
  to: string | undefined,
): GestureMode | null {
  // SAFETY: neither name is trusted: `key` is checked with hasOwn and `want` is
  // looked for in the list that answered, so a non-mode takes the null.
  const key = from as GestureMode;
  // Annotated: the literal rows' union would narrow includes()'s argument to never.
  const legal: readonly GestureMode[] | null =
    hasOwn(GESTURE_MOVES, key) ? GESTURE_MOVES[key] : null;
  // SAFETY: as at `key`.
  const want = to as GestureMode;
  return legal?.includes(want) ? want : null;
}

// What each mode carries: one variant per mode, `press` two, told apart by
// `intent`.

/** Nothing is happening - and still an object. See `gesture` in initInput(). */
type IdleGesture = { mode: 'idle' };

/** A grip press, waiting to see whether the pointer travels. */
type ResizePress = {
  mode: 'press',
  intent: 'resize',
  id: string,
  // Which of the eight, off the handle's own data-g.
  corner: string | undefined,
  x: number,
  y: number,
  node: Element | null,
};

/** The second press of a double click or double tap, waiting to become a band. */
type MarqueePress = {
  mode: 'press',
  intent: 'marquee',
  clientX: number,
  clientY: number,
  x0: number,
  y0: number,
};

/** Where a panning finger was, and when - see trackPan() and flingFrom(). */
type PanSample = { x: number, y: number, t: number };

type PanGesture = {
  mode: 'pan',
  lastX: number,
  lastY: number,
  // Only a finger throws the board, so only a finger keeps a track: no track is
  // "this pan cannot fling". See startPan().
  track?: PanSample[],
};

/** `raw` is the zoom the fingers are asking for, unclamped - see Viewport.pinchTo(). */
type PinchGesture = { mode: 'pinch', dist: number, mid: Point, raw: number };

type MarqueeGesture = {
  mode: 'marquee',
  x0: number, y0: number, x1: number, y1: number,
  additive: boolean,
  // The selection the band started from. Non-null exactly when `additive` is
  // (startMarquee() sets both); applyMarquee() relies on it.
  base: string[] | null,
  // Drawn with Z held: a box to zoom into, which selects nothing - see zoomInto().
  zoom?: boolean,
};

/** One item's place and size when the drag began. */
type MoveOrigin = { id: string, x: number, y: number, w: number, h: number };

type MoveGesture = {
  mode: 'move',
  id: string,
  lead: string,
  moving: string[],
  before: GeomSnap[],
  start: Point,
  origin: MoveOrigin[],
  // The lead's start geometry, found once from `origin`.
  leadOrigin: MoveOrigin,
  moved: boolean,
  driven: string[],
  // Whether this drag lands on the lattice, frozen at the press so toggling
  // snapping mid-drag cannot split the drag's cards. See snapLowFor().
  snap: boolean,
  // What the press found, read at the lift (`unpick` in endPointer()). The only
  // fields enter() does not lay down.
  additive?: boolean,
  wasSelected?: boolean,
  // Alt held at the press, on a mouse: the drag carries a copy and leaves the
  // originals. `copied` is the Duplicate entry once the copy is made, at the
  // slop, so the release can fold it and the move into one step.
  alt?: boolean,
  copied?: Command | null,
};

/** One item's whole geometry, which is what a resize writes for each of them. */
type ResizeTarget = {
  id: string, x: number, y: number, w: number, h: number, rot: number, z: number,
};

/** A rider a resize carries, and the box it is being carried from. */
type ResizeFollower = { id: string, box: Omit<ResizeTarget, 'id'> };

type ResizeGesture = {
  mode: 'resize',
  id: string,
  corner: string | undefined,
  node: Element | null,
  before: GeomSnap[],
  followers: ResizeFollower[],
  driven: string[],
  start: Point,
  /** `rot` the angle at the press, which a sticker comes back to - see leanAtSize(). */
  box: { x: number, y: number, w: number, h: number, rot?: number },
  // A fence's carry, and null for everything else - see carryPlace(). One per
  // card standing in the fence itself; `carried` maps every follower to the
  // index of the card it goes with (itself, its host, or the nested fence it is
  // in), or -1 for one that keeps its plain fraction.
  holds: CarryHold[] | null,
  carried: number[] | null,
  plate: number,
  lockAspect: boolean,
  // A picture card's own proportion, held whatever Shift says; null otherwise,
  // or before the picture is measured (its box is held instead).
  picture: number | null,
  // The lattice size a held proportion last landed on, null until it has.
  cells: { w: number, h: number } | null,
  // Whether this grip snaps, frozen at the press. See startResize().
  snap: boolean,
};

/** A pen stroke (canvas/pen.ts holds its points). `stylus` is whether a
 *  pen is drawing it, which is when a resting palm is ignored. */
type StrokeGesture = { mode: 'stroke', pointerId: number, stylus: boolean };

/** The one gesture, whichever mode it is in. */
type Gesture =
  | IdleGesture | ResizePress | MarqueePress | PanGesture
  | PinchGesture | MarqueeGesture | MoveGesture | ResizeGesture | StrokeGesture;

/** The variant - or, for `press`, the two variants - that answer to `mode`. */
type GestureOf<M extends GestureMode> = Extract<Gesture, { mode: M }>;

/** A gesture's fields without `mode`, as enter() takes them. Distributive,
 *  since Omit over a union keeps only the shared keys. */
type GestureData<G> = G extends Gesture ? Omit<G, 'mode'> : never;

/** Pointer state that is not a gesture: each outlives one. See their bindings
 *  in initInput(). */
type MidPaste = { down: boolean, at: Point | null, dragged: boolean };

type Hold = {
  timer: ReturnType<typeof setTimeout> | 0,
  /** Puts the held card's shrink on after a moment's stillness - setPressing(). */
  press: ReturnType<typeof setTimeout> | 0,
  at: (Point & { id: string | null }) | null,
  menu: TapPoint | null,
};

type Taps = {
  arm: (Point & { pointerId: number, id: string, additive: boolean }) | null,
  card: (Point & { pointerId: number, id: string, slop: number }) | null,
  empty: (Point & { pointerId: number }) | null,
  lastEmpty: TapPoint | null,
  lastTitle: TapPoint | null,
};

/** The commands this pipeline uses, handed in by main.ts because canvas/ may
 *  not import ui/. Optional members are called with `?.`. */
type InputCommands = {
  selectAll(): void,
  undo(): void,
  redo(): void,
  duplicate(): void,
  save(): void,
  saveAs(): void,
  export(): void,
  open(): void,
  /** The board list, opened or, when it is up, closed. */
  library?(): void,
  deleteSelection(): void,
  recenter(): void,
  fit(): void,
  /** Whether a sheet was open, or the connector tool armed. */
  closeSidebar(): boolean,
  editNote(id: string): void,
  editConnectionLabel(a: string, b: string): void,
  fencePrompt(x: number, y: number, rect: Bounds): void,
  contextMenu(x: number, y: number, id: string | null, count: number,
    opts?: { touch?: boolean }): void,
  /** The same for somebody who may only look: what they can do to it. */
  lookMenu?(x: number, y: number, id: string | null): void,
  /** The S box (ui/palette.ts), at a point in the window or the board's middle. */
  palette?(x?: number, y?: number): void,
  // The flag is read from state.ts; this is only Escape's way out.
  toggleMultiSelect?(): void,
  /** Turn the multi-select mode on with this card added - a hold on a second card. */
  holdToPick?(id: string): void,
  connectTap?(id: string | null, sticky?: boolean): boolean,
  connectionUnder?(at: Point): { a: string, b: string } | null,
  /** Whether there was a line under the point to mark. */
  pickConnection?(at: Point): boolean | void,
  /** Whether a line was marked. */
  clearActiveConnection?(): boolean,
  deleteActiveConnection?(): boolean,
  editTitle?(): void,
  /** The TV's own box (ui/tv.ts). */
  lookAtTv?(): void,
  editTitleText?(): void,
  editFontText?(id: string): void,
  openViewer?(id: string): void,
  playPause?(): boolean,
  /** Open the sidebar on the keyboard legend - the '?' key. */
  shortcuts?(): void,
  /** Shift+F and 1: frame the selection, and 100% where the view is. */
  zoomToSelection?(): void,
  zoomActual?(): void,
  // The single keys: N, J, L, ] and [, and Ctrl+G. Each is the command its
  // menu row or toolbar button already runs.
  addNoteAt?(at: Point | null): void,
  addNote?(): void,
  connect?(): void,
  /** D: drawing mode on or off - the toolbar's Draw button. */
  draw?(): void,
  /** Double-click or Enter on a board card: into the board it holds. */
  openBoard?(id: string): void,
  /** A drag held over a board card and let go: these cards inside it. */
  dropIntoBoard?(ids: readonly string[], cardId: string): void,
  /** Alt+Shift+Up: back out to the board holding this one. */
  canLeaveBoard?(): boolean,
  leaveBoard?(): Promise<void>,
  toggleAnchor?(): void,
  raise?(): void,
  lower?(): void,
  fenceSelection?(): void,
  /** Ctrl+Shift+G: ungroup - the fence round the selection taken away. */
  unfenceSelection?(): void,
  // The tour's keys, answering whether they took the press.
  tourStop?(): boolean,
  tourStep?(delta: number): boolean,
  tourEditStop?(): boolean,
  /** Shut the wallpaper chooser, answering whether it was open. */
  wallpaperChooseStop?(): boolean,
  // A click on bare board is the next stop while a tour runs (tourClick).
  inTour?(): boolean,
  // The tour editor: cards hold still, and Delete takes the picked stop off
  // the tour rather than binning a card.
  tourEditing?(): boolean,
  tourEditDelete?(): boolean,
  // The konami easter egg (ui/clean/). cleanFeed sees every key and answers
  // true on the one that opens it; the rest let the mode own the keyboard, and
  // cleanEscape puts the tool down before it asks to leave.
  cleanFeed?(key: string): boolean,
  cleanActive?(): boolean,
  cleanKey?(key: string): boolean,
  cleanSpace?(down: boolean): void,
  cleanEscape?(): boolean,
  // A copied picture on the system clipboard (ui/copy-picture.ts).
  copyPicture?(ids: Iterable<string>): void,
  dragOut?(ids: readonly string[]): boolean,
  pictureCopied?(): boolean,
  isCopiedPicture?(file: Blob): Promise<boolean>,
  addPasted?(file: File, at: Point): void,
};

export function initInput(vp: Viewport, cmds: InputCommands): void {
  const el = vp.el;
  // Declared in index.html; absent is a broken build, not a state to recover from.
  const marquee = document.getElementById('marquee')!;

  /** pointerId -> latest client position, for multi-touch bookkeeping. */
  const pointers = new Map<number, Point>();

  /** The one gesture, never null. Only enter() assigns it, replacing the whole
   *  object, so an ended gesture's fields cannot leak into the next. */
  let gesture: Gesture = { mode: 'idle' };

  /**
   * Move into `mode`, carrying `data` as its state. An illegal transition warns
   * and proceeds: refusing would wedge a real hand, which is worse.
   */
  function enter<M extends GestureMode>(
    mode: M,
    // Optional only for `idle`; every other mode's data is required.
    data?: GestureData<GestureOf<M>>,
  ): GestureOf<M> {
    if (!gestureTransition(gesture.mode, mode)) {
      console.warn(`[mbrd] input: ${gesture.mode} -> ${mode} is not a gesture this pipeline makes`);
    }
    // SAFETY: `data` is the variant minus `mode`, checked at the call; tsc only
    // cannot fold the generic spread back into the union member.
    const next = { mode, ...data } as GestureOf<M>;
    gesture = next;
    // Set here, the only door between modes, so every way out of a pan or a
    // move clears them: whether a Mobile board's edges clamp or resist, and
    // whether line routes are held until the drop (holdRoutes() in canvas/web.ts).
    vp.dragging = mode === 'pan';
    holdRoutes(gesture.mode === 'move' ? gesture : null);
    return next;
  }

  let spaceDown = false;
  // The Control key, pressed on the keyboard. A pinch sets ctrlKey on its
  // wheel events without one, so this is how readWheel() tells them apart.
  let ctrlDown = false;
  // Z held: the zoom box is armed, the way Space arms the pan. Cleared on the
  // keyup and on a blur, as Space is.
  let zDown = false;
  /**
   * A right press: a drag pans, a click opens the menu. Outlives the gesture
   * because `contextmenu` arrives on the press on macOS and Linux and after the
   * lift on Windows. `owed` is a menu that waits for the lift; `hit` is read
   * before capture retargets the event; `onModel` slides a live model instead.
   */
  let rightPress: { pointerId: number, x: number, y: number, hit: string | null,
    dragged: boolean, owed: boolean, onModel: boolean } | null = null;
  /** When a right drag ended, so Windows' contextmenu after its lift is swallowed. */
  let rightDragAt = 0;
  // A middle click pastes the primary selection on Linux/X11, which should
  // still work, but a middle drag pans and its release paste must be swallowed.
  // Outlives the gesture: the paste arrives a task after the pan ends.
  const midPaste: MidPaste = { down: false, at: null, dragged: false };
  // Where the cursor is, for a paste to land under. Null on touch.
  let hover: Point | null = null;
  // A long press is touch's right-click. Outside the gesture so a second
  // finger can replace the gesture and still cancel it. `menu` is the menu a
  // hold opened, so a native contextmenu after it is not taken for a new one.
  const hold: Hold = { timer: 0, press: 0, at: null, menu: null };
  // A touch press on bare board clears the selection on the lift, not the
  // press, because the same press may become the hold that opens the board
  // menu for that selection. Null on a mouse, which clears on the press.
  let clearOnLift: number | null = null;
  /** Where a bare-board press began with two or more cards picked. A group is
   *  costly to rebuild, so it clears only on a tap; a press that travels
   *  past the slop calls it off. */
  let clearIfStill: { x: number, y: number } | null = null;
  /** A press inside a fence, with nothing picked, that picks the fence if it
   *  lifts where it went down. The body refuses the pointer (fences.css) so a
   *  drag pans or bands; once picked, a drag anywhere on it moves it
   *  (pickedFenceAt()). */
  let fenceIfStill: { pointerId: number, x: number, y: number } | null = null;
  /** A press that walks a tour on if it lifts within TAP_MOVE_SLOP: a click off
   *  any card is "next stop", while a drag still pans. Coexists with the pan. */
  let tourClick: { pointerId: number, x: number, y: number } | null = null;
  // Presses that may still be taps, and taps just past. Not modes: they coexist
  // with a live gesture. `arm` rests on an unpicked item (the gesture is a pan);
  // `lastTitle` is for double-tap rename, not a dblclick listener, since pointer
  // capture retargets those.
  const taps: Taps = { arm: null, card: null, empty: null, lastEmpty: null, lastTitle: null };
  /** The last double press drew a band, so the dblclick at the end of it must not
   *  open the card it was let go over. */
  let bandedTwice = false;
  const cancelPress = () => {
    clearTimeout(hold.timer);
    clearTimeout(hold.press);
    hold.timer = hold.press = 0;
    hold.at = null;
    setPressing(null);
  };

  /** A tap on a playing video pauses it. Pause only: a tap also selects, and a
   *  toggle would start a video every time it was picked up. */
  const pauseOnTap = (id: string) => {
    const item = byId(id);
    if (item?.type !== 'video') return;
    const media = nodeFor(id)?.querySelector('video');
    if (media && !media.paused) media.pause();
  };

  // ---- helpers ----------------------------------------------------------

  /** A low edge onto the lattice when `snap`, which a drag freezes at its start.
   *  baseStep(), never the zoom-coarsened gridStep(), or an item dragged at one
   *  zoom would sit off its lines at another. */
  const snapLowFor = (v: number, snap: boolean) => (snap ? latticeLow(v, baseStep()) : v);

  /** A box laid on the lattice as snapAll() lays the board: position and size
   *  both, since an edge on a line with a side 1.5 cells long still misses. */
  const ontoLattice = (box: Box) => latticeBox(box, baseStep());

  /** The seam a snapped item leaves at each edge (CELL_GAP in geometry.ts).
   *  `snap` is the one frozen at the press, not read live, or toggling it
   *  mid-resize puts edges one seam off the lattice. */
  const insetFor = (snap: boolean) => (snap ? cellInset(baseStep()) : 0);

  /** A pixel floor (a note's text, embedFloor) rounded up to a whole cell when
   *  snapping, so the floored size stays on the lattice. */
  const snapFloorUp = (floor: number, snap: boolean) => {
    if (!snap) return floor;
    const step = baseStep(), gap = 2 * insetFor(snap);
    return Math.ceil((floor + gap) / step) * step - gap;
  };

  /** The cards a fence carries through a resize, put back on the lattice by
   *  their low edges. A stuck note takes its host's shift, so it stays put on it. */
  function snapCarried(riders: ResizeTarget[]) {
    const byRider = new Map(riders.map(r => [r.id, r]));
    const shifts = new Map<string, Point>();
    const shiftOf = (r: ResizeTarget): Point => {
      const known = shifts.get(r.id);
      if (known) return known;
      // Held at nothing while the host is asked, so a loop of notes ends here.
      shifts.set(r.id, { x: 0, y: 0 });
      const host = stuckTo(byId(r.id));
      const carrier = host ? byRider.get(host.id) : undefined;
      const low = { x: r.x - r.w / 2, y: r.y - r.h / 2 };
      const shift = carrier
        ? shiftOf(carrier)
        : { x: snapLowFor(low.x, true) - low.x, y: snapLowFor(low.y, true) - low.y };
      shifts.set(r.id, shift);
      return shift;
    };
    for (const r of riders) {
      const shift = shiftOf(r);
      r.x += shift.x;
      r.y += shift.y;
    }
  }

  /** resizeAxisOn() against this board's step and seam. */
  const resizeAxis = (
    sign: number, centre: number, extent: number, travel: number, snap: boolean,
  ) => resizeAxisOn(sign, centre, extent, travel, snap, baseStep(), insetFor(snap));

  function setPanCursor() {
    // Not during a tour, where nothing pans.
    el.classList.toggle(
      'can-pan', spaceDown && gesture.mode === 'idle' && !cmds.inTour?.(),
    );
    // Z held: the magnifier, the whole time the box is armed or being drawn.
    el.classList.toggle('can-zoom', zoomArmed());
  }

  /** Whether a press now draws a zoom box. Not on the Feed, whose zoom is locked to its width. */
  const zoomArmed = () => zDown && !spaceDown && !vp.isMobile && !vp.zoomLocked && !cmds.inTour?.();

  /**
   * The end of a Z press: a box drawn frames that box, and a click zooms in by
   * two about the point - out with Alt, as every zoom tool since Photoshop's.
   */
  function zoomInto(band: MarqueeGesture, clientX: number, clientY: number, out: boolean) {
    if (drewRectangle(band, vp.zoom)) {
      const x0 = Math.min(band.x0, band.x1), x1 = Math.max(band.x0, band.x1);
      const y0 = Math.min(band.y0, band.y1), y1 = Math.max(band.y0, band.y1);
      vp.fit([{ x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 }], 0, zoomMs());
    } else {
      vp.zoomAnimAt(clientX, clientY, out ? 0.5 : 2, zoomMs());
    }
  }

  function startPan(e: PointerEvent) {
    const pan = enter('pan', { lastX: e.clientX, lastY: e.clientY });
    // Only a finger throws the board (flingFrom()); a mouse stops where it lifts.
    if (e.pointerType === 'touch') pan.track = [];
    el.classList.add('is-panning');
  }

  /** The window a flick's speed is measured over. The last event alone is a
   *  pixel over a millisecond, pure noise; this averages it out while still
   *  describing the throw, not the whole drag. */
  const FLING_WINDOW_MS = 90;
  /** A finger that has been still this long before lifting is not throwing. */
  const FLING_IDLE_MS = 70;

  // Takes the track, not the pan: only a finger's pan has one.
  function trackPan(track: PanSample[], e: PointerEvent) {
    track.push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
    while (track.length > 2 && e.timeStamp - track[0].t > FLING_WINDOW_MS) track.shift();
  }

  /** The speed to hand the board as the finger leaves, or null if it paused
   *  before lifting (it placed the board). A slow drag is caught by glide()'s floor. */
  function flingFrom(pan: PanGesture, at: number) {
    if (!pan.track || pan.track.length < 2) return null;
    const last = pan.track[pan.track.length - 1];
    if (at - last.t > FLING_IDLE_MS) return null;
    const first = pan.track[0];
    const dt = (last.t - first.t) / 1000;
    if (!(dt > 0)) return null;
    return { vx: (last.x - first.x) / dt, vy: (last.y - first.y) / dt };
  }

  function startMarquee(e: PointerEvent) {
    const p = vp.toWorld(e.clientX, e.clientY);
    // An additive band freezes the selection it started from and re-unions it
    // with what it encloses each frame, so a card the band leaves is released.
    const band = enter('marquee', {
      x0: p.x, y0: p.y, x1: p.x, y1: p.y,
      additive: e.shiftKey, base: e.shiftKey ? [...selection] : null,
    });
    marquee.hidden = false;
    drawMarquee(band);
    // On the press too, so a still modified click and a wobbly one agree.
    applyMarquee(band);
  }

  function drawMarquee(band: MarqueeGesture) {
    // Screen top-left is world (min x, max y): world y points up.
    const a = vp.toScreen(Math.min(band.x0, band.x1), Math.max(band.y0, band.y1));
    const b = vp.toScreen(Math.max(band.x0, band.x1), Math.min(band.y0, band.y1));
    marquee.style.left = a.x + 'px';
    marquee.style.top = a.y + 'px';
    marquee.style.width = (b.x - a.x) + 'px';
    marquee.style.height = (b.y - a.y) + 'px';
  }

  function applyMarquee(band: MarqueeGesture) {
    if (band.zoom) return;
    const x0 = Math.min(band.x0, band.x1), x1 = Math.max(band.x0, band.x1);
    const y0 = Math.min(band.y0, band.y1), y1 = Math.max(band.y0, band.y1);
    // The spatial index narrows the field to a superset; marqueeHit decides.
    const hit: string[] = [];
    // A card folded away in a rolled-up fence is out of sight, so out of reach.
    const rolled = rolledFences();
    for (const id of queryRect({ x0, y0, x1, y1 })) {
      const it = byId(id);
      if (it && !rolledAway(it, rolled) && marqueeHit(it, x0, y0, x1, y1)) hit.push(id);
    }
    // `base!`: an additive band always has one (startMarquee()).
    const next = new Set(band.additive ? [...band.base!, ...hit] : hit);
    // Most moves of a band take in nothing new, and an announced selection
    // repaints every card on screen.
    if (next.size === selection.size && [...next].every(id => selection.has(id))) return;
    select(next);
  }

  /**
   * Take hold of what the press landed on, or null if nothing can be held (a
   * sticker pinned to a locked photograph); the caller then pans. Never enter an
   * empty move: it throws on every pointermove and wedges the pipeline.
   */
  function startMove(e: PointerEvent, id: string, own = false): MoveGesture | null {
    // The top of the pile an id sits in, or the id itself. `own` (Alt on a
    // stuck note) takes the note itself off its host.
    const rootOf = (sid: string) => {
      const it = byId(sid);
      return it && !own ? dragRoot(it).id : sid;
    };
    // A press on a pinned item drags its host, the pile as one object; the
    // selection is not touched. Locked cards drop out here rather than at the
    // press, so a mixed selection still moves its free cards.
    const roots = [...new Set([...selection].map(rootOf))].filter(sid => !isLocked(byId(sid)));
    // What is stuck to or fenced by the roots, fixed for the whole gesture so
    // notes do not latch on and off mid-drag (travelling() in layout.ts). Not
    // filtered for locks again: a locked card in a dragged fence goes with it.
    const moving = travelling(roots);
    // Before anything is touched, so the raise shares the move's undo entry.
    const before = snapshotGeom(moving);
    // Tested on `before`: snapshotGeom() answers only for ids still on the board.
    if (!before.length) return null;
    const start = vp.toWorld(e.clientX, e.clientY);
    const lead = rootOf(id);
    // Sizes too: snapping puts the lead's low edges on lines.
    const origin = before.map(b => ({ id: b.id, x: b.x, y: b.y, w: b.w, h: b.h }));
    const leadOrigin = origin.find(o => o.id === lead) || origin[0];
    const move = enter('move', {
      // `id` is what was pressed (a modified click peels it); `lead` is what is
      // held (the drag and stick preview read it). They differ on a pinned item.
      id, lead, moving, before, start,
      // Frozen here, like the grip's - see MoveGesture.snap.
      snap: board.settings.snap,
      origin,
      leadOrigin,
      moved: false,
      // Only the roots re-ask what they are stuck to on release (restick() in
      // state.ts); towed items have not moved relative to their hosts.
      driven: roots,
    });
    for (const sid of moving) ensureMounted(sid);
    // Returned so onDown() can write what the press found onto it.
    return move;
  }

  /** Alt+drag: copy what is held in place and drag the copies, so the
   *  originals keep their lines, tour stops and playlist places. The release
   *  folds copy and move into one undo step (releaseGesture()). */
  function carryCopies(drag: MoveGesture) {
    const was = lastCommand();
    const copyOf = duplicateInPlace(drag.driven);
    const made = lastCommand();
    if (!copyOf.size || made === was) return;
    const to = (id: string) => copyOf.get(id) ?? id;
    drag.copied = made;
    drag.id = to(drag.id);
    drag.lead = to(drag.lead);
    drag.driven = drag.driven.map(to);
    drag.moving = drag.moving.map(to);
    drag.before = snapshotGeom(drag.moving);
    drag.origin = drag.before.map(b => ({ id: b.id, x: b.x, y: b.y, w: b.w, h: b.h }));
    drag.leadOrigin = drag.origin.find(o => o.id === drag.lead) || drag.origin[0];
    for (const sid of drag.moving) ensureMounted(sid);
    select([...selection].map(to));
  }

  /** Bring the gesture's items to the front. Called past the slop, not on the
   *  press, so a plain click never changes z without an undo entry. */
  function raiseToFront(ids: string[]) {
    // Bottom-to-top, so a stuck note stays above its host and stays stuck.
    let z = topZ();
    // Guarded: an id may have been deleted elsewhere since the press.
    for (const sid of stackOrder(ids)) { const it = byId(sid); if (it) it.z = ++z; }
    bus.emit('geom', ids);
  }

  function startResize(
    e: PointerEvent,
    id: string,
    corner: string | undefined,
    origin: ResizePress | null = null,
  ) {
    const it = byId(id);
    if (!it) return;
    const before = snapshotGeom([id]);
    // Marked so its corner marks stay swollen through the drag; hover fails
    // once capture moves to #viewport.
    const node = origin?.node
      || (e.target instanceof Element ? e.target.closest('.item') : null);
    node?.classList.add('is-resizing');
    // A sticky lying on something is sized off the lattice: it belongs to its
    // host, and a snapped corner would pull it off. stuckTo(), not isPinned(),
    // so a sticker still settling counts. Frozen with the grip.
    const snap = board.settings.snap && !stuckTo(it);
    // Squared onto the lattice first, so the edge left behind is on a line too
    // and the result is whole cells. After `before`, so one undo restores it.
    const box = snap
      ? ontoLattice(it)
      : { x: it.x, y: it.y, w: it.w, h: it.h };
    if (box.x !== it.x || box.y !== it.y || box.w !== it.w || box.h !== it.h) {
      applyGeom([{ id, ...box, rot: it.rot, z: it.z }]);
    }
    // Riders keep their fractional spot through the resize: stuck notes, and a
    // fence's contents (travelling(), the set a move would carry; desktop only,
    // since on Mobile a band's cards sit below it). In `before` for one undo but
    // not `driven`, so their stick is not re-measured on release.
    const riders = isFence(it) && board.layoutMode !== 'mobile'
      ? travelling([id]).filter(rid => rid !== id)
      : stuckFollowers([id]);
    // `byId(rid)!`: read off the live board on the line above.
    const followers: ResizeFollower[] = riders.map(rid => {
      const r = byId(rid)!;
      return { id: rid, box: { x: r.x, y: r.y, w: r.w, h: r.h, rot: r.rot, z: r.z } };
    });
    for (const rid of riders) ensureMounted(rid);
    // A fence keeps its own cards inside its walls (CarryHold), frozen with the
    // grip. A card's stuck notes have no walls: a sticky may hang over an edge.
    // Anything nested goes with the card or fence it belongs to.
    const carrying = isFence(it) && board.layoutMode !== 'mobile';
    const plate = carrying ? barHeight(id) : 0;
    let holds: CarryHold[] | null = null;
    let carried: number[] | null = null;
    if (carrying) {
      const room = { x: it.x, y: it.y, w: it.w, h: it.h, plate };
      const index = new Map<string, number>();
      const list: CarryHold[] = [];
      for (const f of followers) {
        const r = byId(f.id);
        if (!r || stuckTo(r) || fenceOf(r)?.id !== id) continue;
        index.set(f.id, list.length);
        list.push(carryHold(f.box, room));
      }
      // Bounded: a sticky and a fence chain are both strict orders, so the walk
      // ends at a card in this fence or at nothing, and never loops.
      const rootOf = (fid: string) => {
        let at = byId(fid);
        for (let k = 0; at && k < 64; k++) {
          const hit = index.get(at.id);
          if (hit !== undefined) return hit;
          at = stuckTo(at) ?? fenceOf(at) ?? undefined;
        }
        return -1;
      };
      holds = list;
      carried = followers.map(f => rootOf(f.id));
    }
    enter('resize', {
      id, corner, node,
      before: followers.length ? before.concat(snapshotGeom(riders)) : before,
      followers,
      // A resize changes overlap, so the item re-asks its stick; riders do not.
      driven: [id],
      start: vp.toWorld(origin?.x ?? e.clientX, origin?.y ?? e.clientY),
      box: { x: it.x, y: it.y, w: it.w, h: it.h, rot: it.rot || 0 },
      holds, carried, plate,
      // Only a picture and the TV lock their aspect by default, and Shift does not free it:
      // its card is its picture's shape (picture-shape.ts). Everything else
      // locks with Shift. On the grid the pair lands on the nearest whole cells.
      lockAspect: it.type === 'tv' || isPicture(it),
      picture: isPicture(it) ? cardRatio(it) : null,
      cells: null,
      snap,
    });
  }

  // ---- pointer pipeline -------------------------------------------------

  el.addEventListener('pointerdown', e => {
    bandedTwice = false;
    // A right press pans or opens the menu (rightPress). Not in a tour, the
    // cleaning mode, or a text field, which own their right-click.
    if (e.button === 2 && e.pointerType === 'mouse' && gesture.mode === 'idle'
        && !pointers.size && !cmds.inTour?.() && !cmds.cleanActive?.()
        && !(e.target instanceof Element && e.target.closest('input, textarea, [contenteditable="true"], [contenteditable="plaintext-only"]'))) {
      vp.onPress();
      rightDragAt = 0;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const onModel = e.target instanceof Element && !!e.target.closest('.model-stage');
      rightPress = {
        onModel, pointerId: e.pointerId, x: e.clientX, y: e.clientY,
        hit: itemIdFromEvent(e.target instanceof Element ? e.target : null), dragged: false, owed: false,
      };
      // The model has captured it, and its events still bubble to here.
      if (!onModel) capturePointerSafely(el, e.pointerId);
      return;
    }
    // Right/aux: leave alone. A pen's barrel button is its right-click.
    if (e.button > 1 && (e.pointerType === 'mouse' || e.pointerType === 'pen')) return;
    // A palm resting while a stylus draws is ignored entirely, so it cannot pinch.
    if (e.pointerType === 'touch' && gesture.mode === 'stroke' && gesture.stylus) return;
    // A hand on the board stops a glide or a flight at once, even a finger that
    // never moves. Not in a tour, whose view is the tour's.
    if (!cmds.inTour?.()) vp.onPress();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Two fingers in a tour do not pinch. Captured, so the lift still removes
    // the pointer (see below).
    if (pointers.size >= 2 && cmds.inTour?.()) {
      capturePointerSafely(el, e.pointerId);
      return;
    }

    // A second finger drops the standing gesture to idle, then pinches.
    if (pointers.size === 2) {
      cancelPress();
      taps.empty = null;
      taps.lastEmpty = null;
      taps.arm = null;
      taps.card = null;
      // A pinch is a zoom, and a zoom is not an answer about what is selected.
      clearOnLift = null;
      fenceIfStill = null;
      abortGesture();
      // Captured, or its lift over other chrome never reaches endPointer(), the
      // id leaks in `pointers`, and every later tap pinches.
      capturePointerSafely(el, e.pointerId);
      const [a, b] = [...pointers.values()];
      enter('pinch', {
        dist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
        mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        raw: vp.zoom,
      });
      return;
    }
    // A third finger: captured for the same leak.
    if (pointers.size > 2) {
      capturePointerSafely(el, e.pointerId);
      return;
    }

    let target = e.target instanceof Element ? e.target : null;
    // A large selection's handles are built as the pointer nears them, which for
    // a finger is this press: look again at what it landed on.
    if (gripsNear({ x: e.clientX, y: e.clientY })) {
      target = document.elementFromPoint(e.clientX, e.clientY) ?? target;
    }
    target = pickedBadgeAt(e.clientX, e.clientY) ?? target;
    // An HTMLElement for `dataset.g`, which names the corner (item-dom.ts).
    let grip = target?.closest<HTMLElement>('.grip') || null;
    // A corner grip paints over the card, so look past it: if a GRIP_YIELD
    // control is under the point, it takes the press.
    if (grip) {
      for (const node of document.elementsFromPoint(e.clientX, e.clientY)) {
        if (!(node instanceof Element) || node.classList.contains('grip')) continue;
        if (node.closest(GRIP_YIELD)) { grip = null; target = node; }
        break;
      }
    }
    const tap = { x: e.clientX, y: e.clientY, at: e.timeStamp };
    const plain = e.button === 0 && !(e.shiftKey || e.ctrlKey || e.metaKey);
    // The second press of a double click or tap that began on bare board. The
    // first may have picked the fence it is in, which this one must not carry.
    const second = plain && isDoubleTap(taps.lastEmpty, tap);
    const id = itemIdFromEvent(target)
      ?? (plain && !second ? pickedFenceAt(e.clientX, e.clientY) : null);
    // Play on the Timeline: the four claims below all edit, so none is asked.
    // Somebody who may only look still plays a film and opens a link.
    const viewOnly = timelinePlaying() && !(isLooking() && target?.closest('.vplayer button, .transport :is(button, .wave), .item a'));
    // The armed connector tool claims the press ahead of every branch, widgets
    // included. Shift keeps it armed for the next pair (ui/toolbar.ts).
    if (!viewOnly && cmds.connectTap?.(id, e.shiftKey)) {
      pointers.delete(e.pointerId);
      return;
    }
    // Drawing mode (canvas/pen.ts): a press anywhere draws, from the press with
    // no slop, so a dot is a stroke. Space, middle and two fingers still move
    // the board.
    if (!viewOnly && penOn() && e.button === 0 && !spaceDown
        && !cmds.inTour?.() && !cmds.tourEditing?.()) {
      e.preventDefault();
      capturePointerSafely(el, e.pointerId);
      cmds.clearActiveConnection?.();
      enter('stroke', { pointerId: e.pointerId, stylus: e.pointerType === 'pen' });
      beginStroke(vp.toWorld(e.clientX, e.clientY), pressureOf(e), id, e.timeStamp);
      return;
    }
    // The title card's pen opens the style panel and claims the press, ahead of
    // the widget branch, which would only select the card.
    if (!viewOnly && target?.closest('.item-pen')) {
      cmds.editTitle?.();
      pointers.delete(e.pointerId);
      return;
    }
    // The TV's button, the same way.
    if (!viewOnly && target?.closest('.item-look')) {
      cmds.lookAtTv?.();
      pointers.delete(e.pointerId);
      return;
    }
    // A double tap on the title card edits its name; the first tap selects as usual.
    if (!viewOnly && id && byId(id)?.type === 'title') {
      if (isDoubleTap(taps.lastTitle, tap)) {
        taps.lastTitle = null;
        cmds.editTitleText?.();
        pointers.delete(e.pointerId);
        return;
      }
      taps.lastTitle = tap;
    } else {
      // Any other press in between breaks the double tap.
      taps.lastTitle = null;
    }
    // A control inside a card owns the gesture, uncaptured, or capture would
    // leave it dead. A bare <video> is not one (dragging it drags the card).
    const widget = target?.closest('audio, video[controls], input, button, a, .wave, .model-stage, [contenteditable="true"], [contenteditable="plaintext-only"]');
    const doubleTapDrag = second && !id && !widget;
    if (doubleTapDrag || id || widget) taps.lastEmpty = null;
    taps.empty = plain && !doubleTapDrag && !id && !widget
      ? { pointerId: e.pointerId, x: e.clientX, y: e.clientY }
      : null;
    // The primary button only: right opens the tour's menu, middle pastes.
    tourClick = cmds.inTour?.() && e.button === 0 && !id && !widget
      ? { pointerId: e.pointerId, x: e.clientX, y: e.clientY }
      : null;

    // Decided once by pressIntent(); everything below only performs it.
    const intent = pressIntent({
      pointerType: e.pointerType,
      button: e.button,
      // Multi-select mode reads as a held modifier.
      additive: e.shiftKey || e.ctrlKey || e.metaKey || isMultiSelect(),
      picking: isMultiSelect() && !(e.shiftKey || e.ctrlKey || e.metaKey),
      spaceDown,
      zoomBox: zoomArmed() && e.pointerType !== 'touch',
      onWidget: !!widget,
      onGrip: !!grip,
      onCard: id,
      // The tour editor holds every card as if anchored.
      locked: !!id && (isLocked(byId(id)) || !!cmds.tourEditing?.()),
      // isPinned(), not stuckTo(): a settling sticker keeps its grips, by the
      // same clock canvas/items.ts draws them by.
      pinned: !!id && isPinned(byId(id)),
      // Moving takes select then drag, so panning over a card never rearranges the board.
      needsTapFirst: !!id && !selection.has(id),
      onFence: !!id && isFence(byId(id)),
      wasSelected: !!id && selection.has(id),
      selectionSize: selection.size,
      doubleTapDrag,
      isMobile: vp.isMobile,
      touring: !!cmds.inTour?.(),
      viewOnly,
    });

    if (intent.kind === 'widget') {
      // A tour mark on a card already in the selection speaks for the whole
      // selection (ui/tour-edit.ts press()), so its press must leave it whole.
      const forSelection = !!widget?.closest('.tour-mark') && !!id && selection.has(id);
      if (id && !forSelection && !isLooking()) select([id]);
      pointers.delete(e.pointerId);
      return;
    }

    capturePointerSafely(el, e.pointerId);

    // Any press unmarks the marked line; the branch that wants one marks it again.
    cmds.clearActiveConnection?.();

    if (intent.kind === 'zoomBox') {
      // A band that selects nothing; zoomInto() acts on the lift.
      e.preventDefault();
      const p = vp.toWorld(e.clientX, e.clientY);
      const band = enter('marquee', {
        x0: p.x, y0: p.y, x1: p.x, y1: p.y, additive: false, base: null, zoom: true,
      });
      marquee.hidden = false;
      drawMarquee(band);
    } else if (intent.kind === 'frozen') {
      // Does nothing, but stays captured: the lift walks the tour (tourClick)
      // and a hold opens its menu. preventDefault stops a text selection or drag.
      e.preventDefault();
    } else if (intent.kind === 'pan') {
      if (intent.middle) {
        midPaste.down = true;
        midPaste.dragged = false;
        midPaste.at = { x: e.clientX, y: e.clientY };
      }
      e.preventDefault();
      startPan(e);
    } else if (intent.kind === 'resize') {
      // Only a candidate until it moves past the slop, so a tap on a corner
      // never touches geometry. A multi-selection never gets here: a grip press
      // on one moves the group (pressIntent()).
      enter('press', {
        intent: 'resize',
        id: intent.id,
        // 'resize' implies onGrip, so `grip` is set.
        corner: grip!.dataset.g,
        x: e.clientX,
        y: e.clientY,
        node: target?.closest('.item') ?? null,
      });
    } else if (intent.kind === 'marqueeDrag') {
      // Wait for movement; a plain double tap does nothing.
      const p = vp.toWorld(e.clientX, e.clientY);
      enter('press', {
        intent: 'marquee', clientX: e.clientX, clientY: e.clientY, x0: p.x, y0: p.y,
      });
    } else if (intent.kind === 'tapGate') {
      // Touch, the mobile layout, or a fence: a press on an unpicked one pans and
      // selects on the lift. A desktop mouse grabs a card at once (the move branch).
      taps.arm = {
        pointerId: e.pointerId,
        id: intent.id,
        x: e.clientX,
        y: e.clientY,
        additive: intent.additive,
      };
      taps.card = {
        pointerId: e.pointerId, id: intent.id, x: e.clientX, y: e.clientY, slop: TAP_MOVE_SLOP,
      };
      startPan(e);
    } else if (intent.kind === 'move' || intent.kind === 'lockedPan') {
      const { id: cardId, additive, wasSelected: held } = intent;
      if (additive) select([cardId], true);
      else if (!held) select([cardId]);
      taps.card = {
        pointerId: e.pointerId, id: cardId, x: e.clientX, y: e.clientY, slop: DRAG_SLOP,
      };
      // A locked card is selected but the press pans, so a locked backdrop does
      // not swallow the board. Not an early return: the hold below still has to
      // open its menu on a phone.
      if (intent.kind === 'lockedPan') {
        startPan(e);
      } else {
        // Alt on a mouse: a stuck note comes off its card, anything else is
        // carried as a copy.
        const alt = e.altKey && e.pointerType === 'mouse';
        const pressed = byId(cardId);
        const pull = alt && !!pressed && isPinned(pressed);
        const move = startMove(e, cardId, pull);
        // Nothing to carry (a pinned item on a locked host): pan. See startMove().
        if (!move) startPan(e);
        else {
          move.alt = alt && !pull;
          // What the press found, so the lift can tell a toggle from a pick
          // (`unpick` in endPointer()).
          move.additive = additive;
          move.wasSelected = held;
        }
      }
    } else if (intent.kind === 'marquee') {
      startMarquee(e);
    } else {
      // In multi-select mode bare board never clears the group: building one
      // across a big board means panning between its cards.
      clearIfStill = null;
      // Only with nothing selected: a tap that puts a selection down is spent.
      fenceIfStill = !selection.size && !isMultiSelect() && !tourClick && e.button === 0
        ? { pointerId: e.pointerId, x: e.clientX, y: e.clientY }
        : null;
      if (isMultiSelect()) clearOnLift = null;
      // A group survives a pan, from any pointer: only a tap puts it down.
      else if (selection.size > 1) {
        clearOnLift = e.pointerId;
        clearIfStill = { x: e.clientX, y: e.clientY };
      }
      // Touch defers it to the lift so a hold can cancel it - see clearOnLift.
      else if (e.pointerType === 'touch') clearOnLift = selection.size ? e.pointerId : null;
      else if (selection.size) clearSelection();
      // A press on a connection marks it (for Delete) and still pans. A line is
      // nearer than the fence it crosses.
      if (cmds.pickConnection?.(vp.toWorld(e.clientX, e.clientY))) fenceIfStill = null;
      startPan(e);
    }

    // The long press, armed after the early returns. A drag (pointermove) or a
    // lift (endPointer) cancels it.
    if (e.pointerType === 'touch' && pointers.size === 1) {
      hold.at = { x: e.clientX, y: e.clientY, id };
      hold.timer = setTimeout(() => {
        const p = hold.at;
        cancelPress();
        if (!p) return;
        taps.empty = null;
        taps.lastEmpty = null;
        taps.arm = null;
        taps.card = null;
        // The press that opens the menu is not the tap that clears the board,
        // picks a fence, or walks a tour on.
        clearOnLift = null;
        fenceIfStill = null;
        tourClick = null;
        // Whatever the finger started was not that; nothing moved.
        abortGesture();
        hold.menu = { x: p.x, y: p.y, at: performance.now() };
        openMenuAt(p.x, p.y, p.id, true);
      }, LONG_PRESS_MS);
      // After a moment's stillness the held card shrinks toward the menu, so a
      // working hold shows. Not under reduced motion.
      if (id && baseMs() > 0 && !reducedMotion()) {
        hold.press = setTimeout(() => { hold.press = 0; setPressing(id); }, PRESS_SHOW_MS);
      }
    }
    setPanCursor();
  });

  el.addEventListener('pointermove', e => {
    // Hover, before the guard drops unpressed pointers. Mirrored on the
    // viewport for drop.ts's paste.
    if (e.pointerType !== 'touch') { hover = vp.cursor = { x: e.clientX, y: e.clientY }; gripsNear(); }
    if (!pointers.has(e.pointerId)) {
      // The grab hand over a picked fence, whose body cannot say it in CSS.
      const held = e.pointerType !== 'touch' && !itemIdFromEvent(e.target) && !timelinePlaying()
        ? pickedFenceAt(e.clientX, e.clientY) : null;
      el.classList.toggle('over-fence', !!held && !isLocked(byId(held)));
      return;
    }
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (taps.empty?.pointerId === e.pointerId
        && Math.hypot(e.clientX - taps.empty.x, e.clientY - taps.empty.y)
          > (e.pointerType === 'mouse' ? DRAG_SLOP : TAP_MOVE_SLOP)) {
      taps.empty = null;
      taps.lastEmpty = null;
    }
    // A press on bare board under a group that has become a pan keeps the group.
    if (clearOnLift === e.pointerId && clearIfStill
        && Math.hypot(e.clientX - clearIfStill.x, e.clientY - clearIfStill.y) > TAP_MOVE_SLOP) {
      clearOnLift = null;
      clearIfStill = null;
    }
    // A press that travelled was a pan or a band, never a click on the fence.
    if (fenceIfStill?.pointerId === e.pointerId
        && Math.hypot(e.clientX - fenceIfStill.x, e.clientY - fenceIfStill.y) > TAP_MOVE_SLOP) {
      fenceIfStill = null;
    }
    // Nor the tour's next-stop click.
    if (tourClick?.pointerId === e.pointerId
        && Math.hypot(e.clientX - tourClick.x, e.clientY - tourClick.y) > TAP_MOVE_SLOP) {
      tourClick = null;
    }
    // A pan must not leave a selection behind it.
    if (taps.arm?.pointerId === e.pointerId
        && Math.hypot(e.clientX - taps.arm.x, e.clientY - taps.arm.y) > TAP_MOVE_SLOP) {
      taps.arm = null;
    }
    // A dragged card was not tapped. Its own slop: generous on the pan path,
    // DRAG_SLOP on the move path, where the card already follows the pointer.
    if (taps.card?.pointerId === e.pointerId
        && Math.hypot(e.clientX - taps.card.x, e.clientY - taps.card.y) > taps.card.slop) {
      taps.card = null;
    }
    // A travelled finger is dragging, not holding; the move gesture's slop.
    if (hold.at && Math.hypot(e.clientX - hold.at.x, e.clientY - hold.at.y) > DRAG_SLOP) {
      cancelPress();
      if (e.pointerType === 'touch') taps.lastEmpty = null;
    }
    // A travelled right press is a pan, and owes no menu.
    if (rightPress?.pointerId === e.pointerId && !rightPress.dragged
        && Math.hypot(e.clientX - rightPress.x, e.clientY - rightPress.y) > DRAG_SLOP) {
      rightPress.dragged = true;
      rightPress.owed = false;
      if (rightPress.onModel) return;
      enter('pan', { lastX: rightPress.x, lastY: rightPress.y });
      el.classList.add('is-panning');
    }
    if (gesture.mode === 'idle') return;

    // Coalesced points too, so a quick stroke is a curve, not a polygon.
    if (gesture.mode === 'stroke') {
      if (e.pointerId !== gesture.pointerId) return;
      const passed = e.getCoalescedEvents?.() ?? [];
      extendStroke((passed.length ? passed : [e])
        .map(c => ({ ...vp.toWorld(c.clientX, c.clientY), p: pressureOf(c) })));
      return;
    }

    // One branch per mode. This one falls through on purpose: the event that
    // starts the resize also applies its first step.
    if (gesture.mode === 'press' && gesture.intent === 'resize') {
      const pending = gesture;
      const action = resizeHandleAction(
        { x: pending.x, y: pending.y },
        { x: e.clientX, y: e.clientY },
      );
      if (action !== 'resize') return;
      cancelPress();
      // If the card has gone, nothing is entered and the press stands to the lift.
      startResize(e, pending.id, pending.corner, pending);
    }

    if (gesture.mode === 'pinch') {
      const [a, b] = [...pointers.values()];
      if (!a || !b) return;
      const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      vp.panByScreen(mid.x - gesture.mid.x, mid.y - gesture.mid.y);
      // The fingers' own total, so past a limit the board gives a little and
      // comes back as they do, rather than stopping dead under them.
      gesture.raw *= dist / gesture.dist;
      vp.pinchTo(mid.x, mid.y, gesture.raw);
      gesture.dist = dist;
      gesture.mid = mid;
      return;
    }

    if (gesture.mode === 'pan') {
      vp.panByScreen(e.clientX - gesture.lastX, e.clientY - gesture.lastY);
      gesture.lastX = e.clientX;
      gesture.lastY = e.clientY;
      if (gesture.track) trackPan(gesture.track, e);
      // A middle pan past the slop: its release paste will be swallowed.
      if (midPaste.down && !midPaste.dragged && midPaste.at
          && Math.hypot(e.clientX - midPaste.at.x, e.clientY - midPaste.at.y) > DRAG_SLOP) {
        midPaste.dragged = true;
      }
      return;
    }

    if (gesture.mode === 'press' && gesture.intent === 'marquee') {
      if (Math.hypot(e.clientX - gesture.clientX, e.clientY - gesture.clientY) <= DRAG_SLOP) return;
      bandedTwice = true;
      const p = vp.toWorld(e.clientX, e.clientY);
      // Additive only in the multi-select mode, where nothing on bare board
      // may drop the group - a swipe adds to it, the way Shift's band does.
      const picking = isMultiSelect();
      const band = enter('marquee', {
        x0: gesture.x0, y0: gesture.y0, x1: p.x, y1: p.y,
        additive: picking, base: picking ? [...selection] : null,
      });
      marquee.hidden = false;
      drawMarquee(band);
      applyMarquee(band);
      followEdge(e);
      return;
    }

    // Well past the window's edge, a card's file goes on as the system's own drag.
    // Its cards go back, and no lift arrives here: the system has the pointer.
    if (gesture.mode === 'move' && gesture.moved && e.pointerType === 'mouse' && pastWindow(e)
      && cmds.dragOut?.(gesture.moving)) {
      abortGesture();
      pointers.delete(e.pointerId);
      if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
      return;
    }

    track(e.clientX, e.clientY, e.shiftKey, e.altKey);
    followEdge(e);
  });

  /** One step of a marquee, move or resize. Separate so followEdge() can rerun
   *  it while the board pans under a still pointer. */
  function track(clientX: number, clientY: number, shiftKey: boolean, altKey = false) {
    if (gesture.mode === 'marquee') {
      const p = vp.toWorld(clientX, clientY);
      gesture.x1 = p.x; gesture.y1 = p.y;
      drawMarquee(gesture);
      applyMarquee(gesture);
      return;
    }

    if (gesture.mode === 'move') {
      // Bound, so the narrowing holds inside callbacks.
      const drag = gesture;
      const p = vp.toWorld(clientX, clientY);
      let dx = p.x - drag.start.x, dy = p.y - drag.start.y;
      if (!drag.moved && Math.hypot(dx * vp.zoom, dy * vp.zoom) < DRAG_SLOP) return;
      // Shift during the drag holds it to the longer axis. Read per move: Shift
      // at the press means additive, and a moved drag never peels, so the two
      // meanings cannot meet.
      const axis = shiftKey ? (Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y') : null;
      if (axis === 'x') dy = 0;
      if (axis === 'y') dx = 0;
      // The press has become a drag.
      if (!drag.moved) {
        // Alt+drag copies here, at the slop, so an Alt-click makes nothing.
        if (drag.alt) carryCopies(drag);
        raiseToFront(drag.moving);
        // Capture makes the cursor #viewport's, so mark it for the grabbing hand.
        el.classList.add('is-moving');
        setDragging(drag.moving, true);
      }
      drag.moved = true;
      // Only the lead snaps, so a group moves rigidly. Its low edges land on the
      // lattice, not its centre, which for an odd width sits half a cell off.
      const lead = drag.leadOrigin;
      const low = { x: lead.x + dx - lead.w / 2, y: lead.y + dy - lead.h / 2 };
      // The held axis does not snap: that sideways step is what Shift forbids.
      let sx = axis === 'y' ? 0 : snapLowFor(low.x, drag.snap) - low.x;
      let sy = axis === 'x' ? 0 : snapLowFor(low.y, drag.snap) - low.y;
      // A dragged sticky that would stick: ring its would-be host and skip the
      // snap. Asked of `lead`, not `id` (a pinned star drags its photograph).
      const leadItem = byId(drag.lead);
      const at = isSticky(leadItem)
        ? { x: lead.x + dx, y: lead.y + dy, w: leadItem.w, h: leadItem.h }
        : null;
      const host = at ? wouldStick(at, drag.lead, leadItem, queryAround(at)) : null;
      // Not a copy: an Alt+drag's copy is its own step, and into is another.
      holdInto(host || drag.alt ? null : boardCardAt(p, drag.moving));
      showStickTarget(host ?? (into?.armed ? byId(into.id) : null));
      if (drag.snap && host) {
        sx = 0;
        sy = 0;
      }
      // flatMap: an item may leave the board mid-drag; carry what is left.
      applyGeom(drag.origin.flatMap(o => {
        const it = byId(o.id);
        return it
          ? [{ id: o.id, x: o.x + dx + sx, y: o.y + dy + sy, w: it.w, h: it.h, rot: it.rot, z: it.z }]
          : [];
      }));
      return;
    }

    if (gesture.mode === 'resize') {
      // The card may leave the board mid-gesture: put the rest back and let go.
      const grip = gesture;
      const it = byId(grip.id);
      if (!it) { abortGesture(); return; }
      const p = vp.toWorld(clientX, clientY);
      const dx = p.x - grip.start.x, dy = p.y - grip.start.y;
      // Zero on an axis the handle does not touch: dragging the east edge must
      // leave the height alone, where a corner moves both.
      // `corner!`: item-dom.ts writes data-g on every grip, and a missing one
      // should throw, not quietly do nothing.
      const c = grip.corner!;
      const signX = c.includes('e') ? 1 : c.includes('w') ? -1 : 0;
      // 'n' is the +y side of the item, because world y points up.
      const signY = c.includes('n') ? 1 : c.includes('s') ? -1 : 0;
      // XOR: shift inverts the default - except on a picture, which is always held.
      const picture = isPicture(it);
      const tv = it.type === 'tv', least = tv ? TV_CELLS : CARD_FLOOR_CELLS;
      const locked = picture || grip.lockAspect !== shiftKey;
      // Alt: from the centre. Off the lattice, which a fixed centre cannot land
      // both edges on.
      const centred = altKey;
      const snap = grip.snap && !centred;
      const reach = centred ? 2 : 1;
      // A held proportion reads the pointer unsnapped and lands on the lattice
      // once, at the end, or it would jump a cell at a time.
      let w = resizeAxis(signX, grip.box.x, grip.box.w, dx * reach, snap && !locked);
      let h = resizeAxis(signY, grip.box.y, grip.box.h, dy * reach, snap && !locked);
      const applyResize = (host: ResizeTarget) => {
        if (!grip.followers.length) return applyGeom([host]);
        const room = { ...host, plate: grip.plate };
        const riders = grip.followers.map((f, k) => {
          let at = stuckPlacement(f.box, grip.box, host);
          // A wall that reached the card it goes with pushes it, and it by the same.
          const root = grip.carried?.[k] ?? -1;
          if (root >= 0 && grip.holds) {
            const hold = grip.holds[root];
            const put = carryPlace(room, hold);
            at = {
              x: at.x + put.x - (host.x + hold.fx * host.w),
              y: at.y + put.y - (host.y + hold.fy * host.h),
            };
          }
          return { id: f.id, x: at.x, y: at.y, w: f.box.w, h: f.box.h, rot: f.box.rot, z: f.box.z };
        });
        // A fence resized on the grid lands what it carries on the grid too.
        if (grip.holds && grip.snap) snapCarried(riders);
        applyGeom([host, ...riders]);
      };
      if (locked) {
        const ratio = grip.picture || grip.box.w / grip.box.h;
        if (signX && signY) {
          // A corner: the pointer projected onto the diagonal. Letting the
          // longer side lead makes the card jump between two sizes.
          const k = (w * ratio + h) / (ratio * ratio + 1);
          w = k * ratio;
          h = k;
        } else if (signX) h = w / ratio;   // an edge: the dragged side leads
        else w = h * ratio;
        // The pair is rescaled together to hold the ratio. Shrink first, grow
        // second, so the floor survives where both limits bind: a box too small
        // cannot be grabbed to undo it. `hand` is taken before any limit, or the
        // stickiness below could never get back to the smaller cells.
        const hand = { w, h };
        let k = Math.min(1, MAX_SIZE / Math.max(w, h));
        k = Math.max(k, MIN_SIZE / Math.min(w, h));
        // A picture's and the TV's card floor too, for the same reason: the
        // floor further down lifts one side at a time.
        if (picture || tv) {
          const step = baseStep(), seam = 2 * insetFor(grip.snap);
          k = Math.max(k, (least.w * step - seam) / w,
            (least.h * step - seam) / h);
        }
        w *= k;
        h *= k;
        // Both sides back onto the lattice: the grid wins over the proportion by
        // up to half a cell.
        if (snap) {
          // A picture takes the nearby cells nearest its shape rather than each
          // side's own nearest (latticePicture in geometry.ts).
          const step = baseStep();
          let lattice: { w: number, h: number } = picture
            ? latticePicture({ x: 0, y: 0, w, h }, ratio, step)
            : ontoLattice({ x: 0, y: 0, w, h });
          // Sticky, so a hand resting between two sizes does not flick the card.
          const held = grip.cells;
          if (held && (held.w !== lattice.w || held.h !== lattice.h)
            && Math.hypot(hand.w - lattice.w, hand.h - lattice.h) + 0.3 * step
              > Math.hypot(hand.w - held.w, hand.h - held.h)) {
            lattice = held;
          }
          grip.cells = { w: lattice.w, h: lattice.h };
          w = lattice.w;
          h = lattice.h;
        }
      }
      // A fence's floor, see carryFloor().
      if (grip.holds) {
        const floor = carryFloor({ ...grip.box, plate: grip.plate }, grip.holds);
        w = Math.max(w, floor.w);
        h = Math.max(h, floor.h);
      }
      // A note may not be dragged smaller than its text, measured at the proposed
      // width since narrowing rewraps it taller. Rounded up to a cell, and
      // allowed to pass MAX_SIZE: cut off text is worse than a tall note.
      if (it.type === 'note') {
        let floor = noteFloor(grip.id, w);
        floor = snapFloorUp(floor, grip.snap);
        if (floor > h) h = floor;
      }
      // The grid floor in cells, for every type not in NO_GRID_FLOOR.
      if (!NO_GRID_FLOOR.has(it.type)) {
        // Less the seams, so the floor is itself a lattice size.
        const step = baseStep(), seam = 2 * insetFor(grip.snap);
        w = Math.max(w, least.w * step - seam);
        h = Math.max(h, least.h * step - seam);
      }
      // A player card may not be dragged below its player (embedFloor, the box
      // fitToPlayer grows it to): smaller is clipped or grows a scrollbar.
      if (it.type === 'link') {
        const spec = embedFor(linkURL(it.meta?.url));
        if (spec) {
          const floor = embedFloor(spec);
          w = Math.max(w, snapFloorUp(floor.w, grip.snap));
          h = Math.max(h, snapFloorUp(floor.h, grip.snap));
        }
      }
      // The opposite edge stays put, so the centre shifts by half the growth; an
      // untouched axis (sign 0) or Alt grows about the centre.
      const shift = centred ? 0 : 1;
      applyResize({
        id: grip.id,
        x: grip.box.x + shift * signX * (w - grip.box.w) / 2,
        y: grip.box.y + shift * signY * (h - grip.box.h) / 2,
        // A sticker grown past the size a card may lean at lies flat, as the
        // card does, and takes its own angle back if it comes inside again.
        w, h, rot: leanAtSize({ ...it, w, h }, grip.box.rot ?? it.rot), z: it.z,
      });
    }
  }

  // A drag held near the edge pans the board (canvas/edge-pan.ts), rerunning
  // track() at the still pointer. Stopped in releaseGesture().
  let lastDrag: { x: number, y: number, shift: boolean, alt: boolean } | null = null;
  let stopEdge: (() => void) | null = null;

  // A drag held over a board card for HOLD_INTO_MS arms it (the target ring);
  // a release then sends what is carried inside (cmds.dropIntoBoard).
  let into: { id: string, armed: boolean } | null = null;
  let intoTimer = 0;
  const HOLD_INTO_MS = 700;
  const forgetInto = () => {
    clearTimeout(intoTimer);
    into = null;
  };
  /** The board card under the pointer, not one of those being carried. */
  const boardCardAt = (p: Point, carried: readonly string[]) => {
    if (!cmds.dropIntoBoard) return null;
    for (const id of queryAround({ x: p.x, y: p.y, w: 1, h: 1 })) {
      const it = byId(id);
      if (it?.type !== 'board' || carried.includes(id)) continue;
      if (Math.abs(p.x - it.x) <= it.w / 2 && Math.abs(p.y - it.y) <= it.h / 2) return it;
    }
    return null;
  };
  const holdInto = (card: Item | null) => {
    if (card?.id === into?.id) return;
    forgetInto();
    if (!card) return;
    const held = { id: card.id, armed: false };
    into = held;
    intoTimer = window.setTimeout(() => {
      held.armed = true;
      showStickTarget(byId(held.id));
    }, HOLD_INTO_MS);
  };
  function followEdge(e: PointerEvent) {
    lastDrag = { x: e.clientX, y: e.clientY, shift: e.shiftKey, alt: e.altKey };
    if (stopEdge || pointers.size !== 1) return;
    if (gesture.mode !== 'marquee' && gesture.mode !== 'resize'
      && !(gesture.mode === 'move' && gesture.moved)) return;
    stopEdge = startEdgePan(vp, {
      point: () => lastDrag,
      onPan: () => { if (lastDrag) track(lastDrag.x, lastDrag.y, lastDrag.shift, lastDrag.alt); },
    });
  }

  const endPointer = (e: PointerEvent) => {
    // A pointerup with a button still down ends nothing: a mouse is one pointer
    // whatever its buttons, so a second button's release would commit the drag.
    if (liftWithButtonsHeld(e)) return;
    // A right click opens the menu owed from a contextmenu on the press (macOS,
    // Linux). On Windows the contextmenu follows this lift.
    if (rightPress?.pointerId === e.pointerId) {
      const press = rightPress;
      rightPress = null;
      if (press.dragged) rightDragAt = performance.now();
      else if (press.owed && e.type === 'pointerup') openMenuAt(press.x, press.y, press.hit);
    }
    // Read before the delete below. A finger on a widget was never tracked, and
    // its lift must not end another finger's gesture.
    const owned = pointers.has(e.pointerId);
    // Deferred a task: the middle-button paste fires in the same task as this
    // pointerup, and clearing now would uncover it.
    if (e.button === 1) setTimeout(() => { midPaste.down = false; }, 0);
    // `let`: a finger's tap that deselects is not the first half of a double tap.
    let tap = e.type === 'pointerup' && taps.empty?.pointerId === e.pointerId
      ? { x: taps.empty.x, y: taps.empty.y, at: e.timeStamp }
      : null;
    if (taps.empty?.pointerId === e.pointerId) taps.empty = null;
    // pointerup only here and below: a pointercancel is the system taking the
    // gesture away, not a person finishing one.
    if (taps.arm?.pointerId === e.pointerId) {
      if (e.type === 'pointerup') select([taps.arm.id], taps.arm.additive);
      taps.arm = null;
    }
    if (taps.card?.pointerId === e.pointerId) {
      if (e.type === 'pointerup') pauseOnTap(taps.card.id);
      taps.card = null;
    }
    // Cleared on a cancel too, so it cannot be spent by the next lift.
    if (tourClick?.pointerId === e.pointerId) {
      tourClick = null;
      if (e.type === 'pointerup') cmds.tourStep?.(1);
    }
    // The deselect put off on the press (clearOnLift), cancel included.
    if (clearOnLift === e.pointerId) {
      clearOnLift = null;
      clearIfStill = null;
      // A mouse's click still counts as the first of two.
      if (selection.size) { clearSelection(); if (e.pointerType !== 'mouse') tap = null; }
    }
    // The click on a fence's body, with one finger only: a lift that ends a
    // pinch was not a click. The tap stays a first tap for double-tap-drag.
    if (fenceIfStill?.pointerId === e.pointerId) {
      const at = fenceIfStill;
      fenceIfStill = null;
      if (e.type === 'pointerup' && pointers.size === 1 && !selection.size) {
        const fence = fenceBodyAt(at.x, at.y);
        if (fence) select([fence]);
      }
    }
    cancelPress();
    pointers.delete(e.pointerId);
    releasePointerSafely(el, e.pointerId);
    // Only once the last finger is off: a pinch's survivor pans, and its first
    // move would stop a settle.
    if (!pointers.size) vp.settleZoom(e.clientX, e.clientY);
    // Above is about the pointer; below is about the gesture.
    if (gesture.mode === 'idle') return;
    if (!owned) return;
    if (gesture.mode === 'pinch' && pointers.size >= 2) {
      // A third finger lifted: still a pinch, never a pan fed by two fingers.
      // Re-measured, as the old pair may have included the lifted finger.
      const [a, b] = [...pointers.values()];
      gesture.dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      gesture.mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      return;
    }
    if (gesture.mode === 'pinch' && pointers.size === 1) {
      // Pan with the survivor. No `track`, so it cannot fling: it is usually
      // still travelling outwards from the zoom.
      const [p] = [...pointers.values()];
      enter('pan', { lastX: p.x, lastY: p.y });
      return;
    }
    // Read while the gesture is still standing, spent after finishGesture().
    const thrown = e.type === 'pointerup' && gesture.mode === 'pan'
      ? flingFrom(gesture, e.timeStamp)
      : null;
    // A click that never became a drag peels the card off a group (never off a
    // lone selection). A modified press peels only a card that was already
    // selected, or Ctrl+click would add it and take it straight back.
    const unpick = e.type === 'pointerup' && gesture.mode === 'move' && !gesture.moved
        && (gesture.additive ? gesture.wasSelected : selection.size > 1)
      ? gesture.id
      : null;
    // A drawn rectangle offers a fence (cmds decides); a Z box never does.
    const zoomed = e.type === 'pointerup' && gesture.mode === 'marquee' && gesture.zoom
      ? gesture
      : null;
    const banded = e.type === 'pointerup' && gesture.mode === 'marquee' && !gesture.zoom
        && drewRectangle(gesture, vp.zoom)
      ? {
        x0: Math.min(gesture.x0, gesture.x1), y0: Math.min(gesture.y0, gesture.y1),
        x1: Math.max(gesture.x0, gesture.x1), y1: Math.max(gesture.y0, gesture.y1),
      }
      : null;
    // Taken away by the system, not let go: the move lands, and nothing goes into a board.
    if (e.type === 'pointercancel') forgetInto();
    finishGesture();
    if (unpick) deselect(unpick);
    if (banded) cmds.fencePrompt(e.clientX, e.clientY, banded);
    if (zoomed) zoomInto(zoomed, e.clientX, e.clientY, e.altKey);
    if (thrown) vp.glide(thrown.vx, thrown.vy);
    if (tap) taps.lastEmpty = tap;
    setPanCursor();
  };
  el.addEventListener('pointerup', endPointer);
  el.addEventListener('pointercancel', endPointer);

  /** Commit what the gesture earned, clear its DOM marks and go idle: the one
   *  door back to `idle`, shared by finishGesture() and abortGesture(). */
  function releaseGesture(commit = true) {
    // The edge loop is the drag's, and every drag ends here - see followEdge().
    stopEdge?.();
    stopEdge = null;
    lastDrag = null;
    // A stroke lands or is let go. The pen keeps its own clock for the burst
    // rule, and performance.now() is the clock event timestamps are on.
    if (gesture.mode === 'stroke') {
      if (commit) endStroke(performance.now());
      else dropStroke();
    }
    // Let go over an armed board card: the cards go back, unrecorded, and leave
    // from there, so it is one step and not a move first.
    const intoCard = into?.armed ? into.id : null;
    forgetInto();
    if (commit && intoCard && gesture.mode === 'move' && gesture.moved && !gesture.copied) {
      applyGeom(gesture.before);
      setDragging(gesture.moving, false);
      cmds.dropIntoBoard?.(gesture.moving, intoCard);
      el.classList.remove('is-panning', 'is-moving');
      showStickTarget(null);
      enter('idle');
      return;
    }
    if (commit) {
      if (gesture.mode === 'move' && gesture.moved) {
        // Before the commit, so undo restores the unstuck flag. Only on a moved
        // gesture, so a click cannot re-pin a loose note.
        resettle(gesture.driven);
        foldCopy(gesture, commitGeom('Move', gesture.before, gesture.driven));
      }
      if (gesture.mode === 'resize') commitGeom('Resize', gesture.before, gesture.driven);
    } else if (gesture.mode === 'move' || gesture.mode === 'resize') {
      // The gesture was taken away (a second finger, a context menu): put it back
      // and record nothing, or zooming over a card would rearrange the board.
      // Slid home, since a card that teleports reads as lost.
      const seen = seenPlaces(gesture.before.map(b => b.id));
      applyGeom(gesture.before);
      slideFrom(seen, reducedMotion() ? 0 : baseMs());
      // An Alt+drag taken away takes its copy with it, entry and all.
      if (gesture.mode === 'move' && gesture.copied) {
        setDragging(gesture.moving, false);
        takeBack(gesture.copied);
        select([...selection].filter(id => !!byId(id)));
      }
    }
    if (gesture.mode === 'marquee') marquee.hidden = true;
    if ('node' in gesture) {
      gesture.node?.classList.remove('is-resizing');
      refreshRings();
    }
    if (gesture.mode === 'move' && gesture.moved) setDragging(gesture.moving, false);
    el.classList.remove('is-panning', 'is-moving');
    showStickTarget(null);
    enter('idle');
  }

  /** An Alt+drag's copy and move as one undo step: both withdrawn and
   *  committed again together. */
  function foldCopy(drag: MoveGesture, moved: Command | null) {
    const made = drag.copied;
    if (!made) return;
    // Let go where it was picked up: no move, so no copy either - a card
    // stacked exactly on its twin is one nobody could see to delete. Nor a move
    // of copies an undo took away mid-drag, when nothing is left to take back.
    if (!moved) {
      takeBack(made);
      select([...selection].filter(id => !!byId(id)));
      return;
    }
    if (!takeBack(moved)) return;
    if (!takeBack(made)) return;
    const n = drag.driven.length;
    commit(n === 1 ? 'Copy by dragging' : `Copy ${n} by dragging`,
      () => { made.redo(); moved.redo(); },
      () => { moved.undo(); made.undo(); },
      made.weight + moved.weight);
    select(drag.driven.filter(id => !!byId(id)));
  }

  function finishGesture() {
    if (gesture.mode === 'idle') return;
    releaseGesture();
    syncItems();
  }

  /** Drop the gesture without committing, as when a pinch takes over. */
  function abortGesture() {
    if (gesture.mode === 'idle') return;
    releaseGesture(false);
    syncItems();
  }

  /**
   * Escape's half of the abort, only for gestures that change the board or the
   * selection; a pan or pinch falls through to Escape's ordinary chain. The
   * pointer may still be down: pointermove and pointerup stop at their idle guard.
   */
  function cancelGesture() {
    const g = gesture;
    if (g.mode !== 'move' && g.mode !== 'resize' && g.mode !== 'marquee' && g.mode !== 'press'
      && g.mode !== 'stroke') return false;
    // A zoom box selected nothing, so there is nothing to hand back.
    const base = g.mode === 'marquee' && !g.zoom ? g.base ?? [] : null;
    abortGesture();
    if (base) select(base);
    return true;
  }

  // The band is a world rectangle drawn in screen px, and the wheel can move the
  // view mid-band, so redraw it on every view change.
  vp.onChange(() => { if (gesture.mode === 'marquee') drawMarquee(gesture); });

  // ---- wheel ------------------------------------------------------------

  el.addEventListener('wheel', e => {
    // The two that genuinely scroll keep the wheel, before preventDefault().
    // Narrower than the pointer's widget list on purpose; a live model takes the
    // wheel below, once it has been read.
    const over = e.target instanceof Element
      ? e.target.closest('video[controls], [contenteditable="true"], [contenteditable="plaintext-only"]')
      : null;
    if (over) return;
    e.preventDefault();
    // The tour freeze. After preventDefault, or the page behind would scroll.
    if (cmds.inTour?.()) return;
    const w = readWheel(e, vp.height, ctrlDown, wheelPrefs());
    const stage = e.target instanceof Element ? e.target.closest('.model-stage') : null;
    if (stage && wheelModel(stage, w)) return;
    // Mobile has one axis and a locked zoom, so everything moves the feed.
    if (vp.isMobile) {
      vp.panByScreen(0, -(w.dy || w.dx));
      return;
    }
    // The board follows the fingers: the opposite sign to the scroll.
    if (w.kind === 'pan') {
      vp.panByScreen(-w.dx, -w.dy);
      return;
    }
    // A hi-res wheel that panned for a moment before it was recognised - see
    // detent(). Undone in the same frame as the zoom, so it is never painted.
    if (w.undo) vp.panByScreen(w.undo.dx, w.undo.dy);
    vp.zoomAt(e.clientX, e.clientY, w.factor, w.pinch);
  }, { passive: false });

  // ---- double click -----------------------------------------------------

  // Double click opens or edits; it never zooms.
  el.addEventListener('dblclick', e => {
    if (bandedTwice) return;
    // A tour and its editor show the board rather than work on it: no viewer,
    // no note editor, no rename. Nor does the Timeline while it plays.
    if (cmds.inTour?.() || cmds.tourEditing?.() || timelinePlaying()) return;
    // In multi-select mode a double tap is two picks.
    if (isMultiSelect()) return;
    // Pointer capture retargets the compatibility mouse events to #viewport, so
    // the target alone finds no card: fall back to the point.
    const id = itemIdFromEvent(e.target)
      ?? itemIdFromEvent(document.elementFromPoint(e.clientX, e.clientY));
    // Not on a card: a line's label, if there is a line here.
    if (!id) {
      const conn = cmds.connectionUnder?.(vp.toWorld(e.clientX, e.clientY));
      if (conn) cmds.editConnectionLabel(conn.a, conn.b);
      return;
    }
    openCard(id);
  });

  /** What a double click, or Enter, does to a card: what is written on is edited,
   *  a board is entered, anything else opens full size. */
  function openCard(id: string) {
    const type = byId(id)?.type;
    if (type === 'note') cmds.editNote(id);
    else if (type === 'title') cmds.editTitleText?.();
    else if (type === 'font') cmds.editFontText?.(id);
    else if (type === 'board') cmds.openBoard?.(id);
    else if (type === 'tv') cmds.lookAtTv?.();
    else cmds.openViewer?.(id);
  }

  // ---- keyboard ---------------------------------------------------------

  const isSlider = (t: EventTarget | null): t is HTMLInputElement => t instanceof HTMLInputElement && t.type === 'range';
  /** A tick or a slider in the sidebar keeps the focus after a click, and takes no words. */
  const typingInto = (t: EventTarget | null): t is HTMLElement =>
    t instanceof HTMLElement && !isSlider(t) && !(t instanceof HTMLInputElement && t.type === 'checkbox') &&
    (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));

  /** A focused control that answers Space and Enter itself. */
  const nativeKeyTarget = (t: EventTarget | null) =>
    t instanceof HTMLElement && !!t.closest('button, a[href], summary, input, [role="button"]');

  // A modal dialog, the context menu or the board list (#library) owns the
  // keyboard: no canvas shortcut may fire behind it. See AUD-08.
  const overlayOwnsKeyboard = () =>
    !!document.querySelector('dialog[open]') || !!document.getElementById('ctx-menu')
    || !!document.getElementById('library');

  /** A tour, or the editor that builds one: the board is being shown, and the
   *  keys that would change it stand down. The arrows and Escape answer both. */
  const onlyLooking = () => !!(cmds.inTour?.() || cmds.tourEditing?.());

  // The board is one tab stop; Tab walks the cards as a selection, not a roving
  // tabindex, since a board can hold thousands. Past the last card, or after
  // Escape, Tab leaves.
  el.tabIndex = 0;
  el.setAttribute('role', 'application');
  el.setAttribute('aria-roledescription', 'board');
  el.setAttribute('aria-label', 'Board. Tab and Shift+Tab step through the cards, Alt and an arrow go to the next card that way, Enter opens one, Escape then Tab leaves the board.');
  const spoken = document.createElement('div');
  spoken.className = 'vh';
  spoken.setAttribute('aria-live', 'polite');
  document.body.append(spoken);
  /** Escape was pressed on the board: the next Tab is the page's. */
  let leaving = false;
  el.addEventListener('blur', () => { leaving = false; });

  function walkCards(e: KeyboardEvent): boolean {
    if (e.target !== el || vp.isMobile || onlyLooking()) return false;
    if (leaving) { leaving = false; return false; }
    const rolled = rolledFences();
    const cards = walkOrder(board.items.filter(i => i.type !== 'ghost' && !rolledAway(i, rolled)));
    if (!cards.length) return false;
    const at = selection.size === 1 ? cards.findIndex(c => selection.has(c.id)) : -1;
    const next = at < 0 ? (e.shiftKey ? cards.length - 1 : 0) : at + (e.shiftKey ? -1 : 1);
    if (next < 0 || next >= cards.length) return false;
    const card = cards[next];
    focusCard(card);
    spoken.textContent = `${itemAccessibleName(card)}, ${next + 1} of ${cards.length}`;
    return true;
  }

  /** Select a card and bring it into view when any of it is off the screen, at the zoom already set. */
  function focusCard(card: Item) {
    select([card.id]);
    const a = vp.toScreen(card.x - card.w / 2, card.y + card.h / 2);
    const b = vp.toScreen(card.x + card.w / 2, card.y - card.h / 2);
    if (a.x < vp.left || a.y < vp.top || b.x > vp.left + vp.width || b.y > vp.top + vp.height) {
      vp.centreOn({ x: card.x, y: card.y }, baseMs());
    }
  }

  /**
   * Alt+arrow: to the nearest card that way (nearestCard()), from the one
   * selected, or from the middle of the screen when none is. The plain arrows
   * stay the nudge. Only with the focus on the board or on nothing, since on
   * the web Alt+Left anywhere else is the browser's Back.
   */
  function stepCards(e: KeyboardEvent): boolean {
    if ((e.target !== el && e.target !== document.body) || vp.isMobile || onlyLooking()) return false;
    const rolled = rolledFences();
    const cards = board.items.filter(i => i.type !== 'ghost' && !rolledAway(i, rolled));
    const here = selection.size === 1 ? cards.find(c => selection.has(c.id)) : undefined;
    const from = here ?? vp.toWorld(vp.left + vp.width / 2, vp.top + vp.height / 2);
    const dx = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    const dy = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
    const card = nearestCard(from, cards.filter(c => c !== here), dx, dy);
    if (!card) {
      spoken.textContent = 'No card that way';
      return true;
    }
    focusCard(card);
    spoken.textContent = itemAccessibleName(card);
    return true;
  }

  addEventListener('keydown', e => {
    // Before every early return: the wheel asks about the key wherever the focus is.
    if (e.key === 'Control') ctrlDown = true;
    // A slider has the plain keys, the arrows among them, and not the shortcuts.
    if (typingInto(e.target) || (isSlider(e.target) && !(e.ctrlKey || e.metaKey))) {
      if (e.key === 'Escape') { markClosed(e); e.target.blur(); }
      return;
    }
    // defaultPrevented: the context menu's capture listener took the key already.
    if (e.defaultPrevented || overlayOwnsKeyboard()) return;

    // The cleaning mode owns the keyboard: nothing else reaches the frozen board.
    if (cmds.cleanActive?.()) {
      if (e.key === 'Escape') { if (cmds.cleanEscape?.()) markClosed(e); return; }
      if (e.code === 'Space') { cmds.cleanSpace?.(true); e.preventDefault(); return; }
      // Typed again in here, the code lets the robot vacuum loose.
      if (cmds.cleanFeed?.(e.key)) { e.preventDefault(); return; }
      if (cmds.cleanKey?.(e.key)) e.preventDefault();
      return;
    }

    const mod = e.ctrlKey || e.metaKey;
    // While the Timeline plays: view keys, Escape and Ctrl+S only.
    if (timelinePlaying() && (mod
      ? !(e.key.toLowerCase() === 's' || ZOOM_KEYS.has(e.key))
      : !(VIEW_KEYS.has(e.key) || e.code === 'Space'))) {
      // The browser's own Select all would paint the whole page.
      if (mod && e.key.toLowerCase() === 'a') e.preventDefault();
      return;
    }

    // The konami code, one key at a time (ui/clean/). Below the Timeline guard
    // on purpose; answers true only on the press that opened something.
    if (cmds.cleanFeed?.(e.key)) { e.preventDefault(); return; }

    // A focused control keeps its keys; modifier shortcuts are still ours.
    if (!mod && nativeKeyTarget(e.target) && (e.code === 'Space' || e.key === 'Enter')) return;

    if (e.code === 'Space' && !spaceDown) {
      // With a track loaded Space plays/pauses; otherwise it is hold-to-pan.
      // Once a press: held, it would go on and off.
      if (e.repeat) { e.preventDefault(); return; }
      if (cmds.playPause?.()) { e.preventDefault(); return; }
      spaceDown = true;
      setPanCursor();
      e.preventDefault();
      return;
    }
    if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); cmds.selectAll(); return; }
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? cmds.redo() : cmds.undo(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); cmds.redo(); return; }
    if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); cmds.duplicate(); return; }
    // Web: Ctrl+S keeps in the browser, Ctrl+Shift+S exports a file. Desktop:
    // Save writes the file, Shift asks where. Not gated on !isDesktop() though
    // the native menu has the same keys: a double fire is only a duplicate save.
    if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (!e.shiftKey) cmds.save();
      else if (isDesktop()) cmds.saveAs();
      else cmds.export();
      return;
    }
    if (mod && e.key.toLowerCase() === 'o') { e.preventDefault(); cmds.open(); return; }
    // Ctrl+B, the board list. Not in the apps, whose File menu carries the same
    // accelerator: both answering would open it and close it again.
    if (mod && e.key.toLowerCase() === 'b' && !e.shiftKey && !isDesktop()) { e.preventDefault(); cmds.library?.(); return; }
    // Ctrl+G fences the selection; Ctrl+Shift+G takes the fence away.
    if (mod && e.key.toLowerCase() === 'g' && !onlyLooking()) {
      e.preventDefault();
      if (!selection.size) return;
      if (e.shiftKey) cmds.unfenceSelection?.();
      else cmds.fenceSelection?.();
      return;
    }
    // Ctrl with + - 0 is the board's zoom; the Feed keeps the browser's. Not with
    // Alt: Ctrl+Alt is AltGr on many keyboards.
    if (mod && !e.altKey && ZOOM_KEYS.has(e.key) && !vp.isMobile) {
      e.preventDefault();
      if (e.key === '0') cmds.zoomActual?.();
      else vp.zoomBy(e.key === '+' || e.key === '=' ? 1.25 : 1 / 1.25, zoomMs());
      return;
    }
    if (mod) return;

    switch (e.key) {
      case 'Delete': case 'Backspace':
        // The tour editor first: there Delete means the picked stop.
        if (cmds.tourEditDelete?.()) { e.preventDefault(); break; }
        // Selected cards win over a marked line.
        if (!selection.size && cmds.deleteActiveConnection?.()) { e.preventDefault(); break; }
        cmds.deleteSelection();
        e.preventDefault();
        break;
      // One item only: a group has no single name.
      case 'F2': if (selection.size === 1 && !cmds.inTour?.() && !cmds.tourEditing?.()) {
        const only = [...selection][0];
        // Title and font cards have no caption: edit their words instead.
        if (byId(only)?.type === 'title') cmds.editTitleText?.();
        else if (byId(only)?.type === 'font') cmds.editFontText?.(only);
        else editItemName(only);
        e.preventDefault();
      } break;
      // By e.key, not e.code: '?' is Shift+/ on most layouts and somewhere else
      // on the rest, and the character is what the legend promises.
      case '?': if (!cmds.inTour?.() && !cmds.tourEditing?.()) {
        cmds.shortcuts?.();
        e.preventDefault();
      } break;
      // Single keys: none during a tour or its editor, and canvas only where the
      // Feed has no menu row for it.
      case 'n': case 'N': if (!onlyLooking() && !vp.isMobile) {
        // At the pointer; with none over the board, as the toolbar's Note does.
        if (hover) cmds.addNoteAt?.(vp.toWorld(hover.x, hover.y));
        else cmds.addNote?.();
        e.preventDefault();
      } break;
      case 'j': case 'J': if (!onlyLooking()) { cmds.connect?.(); e.preventDefault(); } break;
      case 'd': case 'D': if (!onlyLooking() && !vp.isMobile && !e.repeat) { cmds.draw?.(); e.preventDefault(); } break;
      // The S box. Prevented, or the S is typed into the field it just focused.
      case 's': case 'S': if (!onlyLooking() && !e.repeat) {
        cmds.palette?.(hover?.x, hover?.y);
        e.preventDefault();
      } break;
      case 'l': case 'L': if (!onlyLooking() && !vp.isMobile && selection.size) { cmds.toggleAnchor?.(); e.preventDefault(); } break;
      case ']': if (!onlyLooking() && !vp.isMobile && selection.size) { cmds.raise?.(); e.preventDefault(); } break;
      case '[': if (!onlyLooking() && !vp.isMobile && selection.size) { cmds.lower?.(); e.preventDefault(); } break;
      // As a double-click. A focused button took its Enter above.
      case 'Enter': if (selection.size === 1 && !onlyLooking() && !isMultiSelect()) {
        openCard([...selection][0]);
        e.preventDefault();
      } break;
      case 'Tab': if (walkCards(e)) e.preventDefault(); break;
      // The keyboard's right-click.
      case 'ContextMenu': case 'F10':
        if (e.key === 'F10' && !e.shiftKey) break;
        e.preventDefault();
        menuFromKeys();
        break;
      case '0': case 'Home': cmds.recenter(); e.preventDefault(); break;
      case '1': cmds.zoomActual?.(); break;
      // Held, the zoom box. Let go on the keyup or a blur, as Space is.
      case 'z': case 'Z':
        zDown = true;
        setPanCursor();
        e.preventDefault();
        break;
      case 'f': case 'F':
        if (e.shiftKey && selection.size) cmds.zoomToSelection?.();
        else cmds.fit();
        break;
      case '+': case '=': vp.zoomBy(1.25, zoomMs()); break;
      case '-': case '_': vp.zoomBy(1 / 1.25, zoomMs()); break;
      case 'Escape': {
        // Ends one temporary state per press, in this order. Pick mode keeps its
        // group for a second Escape to clear.
        if (cancelGesture()) { markClosed(e); break; }
        if (penOn()) { setPen({ on: false }); markClosed(e); break; }
        if (cmds.tourStop?.()) { markClosed(e); break; }
        if (cmds.tourEditStop?.()) { markClosed(e); break; }
        if (cmds.wallpaperChooseStop?.()) { markClosed(e); break; }
        if (isMultiSelect()) { cmds.toggleMultiSelect?.(); markClosed(e); break; }
        // The next Tab leaves the board for the page.
        if (e.target === el) leaving = true;
        // All three run, and the mark says whether any had something to close.
        const selected = selection.size > 0;
        clearSelection();
        const marked = cmds.clearActiveConnection?.() === true;
        if (cmds.closeSidebar() || selected || marked) markClosed(e);
        break;
      }
      case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown':
        // Alt+Shift+Up: out of a board inside this one, to the board holding it.
        // Not Alt+Up alone, which is the card-to-card step below.
        if (e.altKey && e.shiftKey && !mod && e.key === 'ArrowUp' && cmds.canLeaveBoard?.()) {
          void cmds.leaveBoard?.();
          e.preventDefault();
          break;
        }
        // Alt moves the focus to the next card that way; the plain arrows nudge.
        if (e.altKey && !mod) {
          if (stepCards(e)) e.preventDefault();
          break;
        }
        // A running tour takes the arrows and answers true, at the last stop too.
        if (cmds.tourStep?.(e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1)) {
          e.preventDefault();
          break;
        }
        nudge(e);
        break;
    }
  });

  addEventListener('keyup', e => {
    if (e.code === 'Space') cmds.cleanSpace?.(false);
    if (e.code === 'Space') { spaceDown = false; setPanCursor(); }
    if (e.key === 'Control') ctrlDown = false;
    // By the code as well as the key: let go with Alt held, a Mac reports the
    // key as an Ω.
    if (e.code === 'KeyZ' || e.key.toLowerCase() === 'z') { zDown = false; setPanCursor(); }
  });
  // A blur (alt-tab) never delivers the keyup, and a pointercancel reports no
  // button, so held keys and the middle-button guard are cleared here.
  addEventListener('blur', () => {
    spaceDown = false; ctrlDown = false; zDown = false; midPaste.down = false; setPanCursor();
    // The cleaning mode keeps its own Space, fed from the keyup above.
    cmds.cleanSpace?.(false);
  });

  // Swallow the primary-selection paste a middle *drag* fires on release; a
  // plain middle click still pastes. Capture phase and window-wide, to run ahead
  // of the note editor's paste and the board's paste-to-import.
  addEventListener('paste', e => {
    // Nothing is pasted onto the board while the Timeline plays (import/drop.ts
    // included). A field still takes its paste.
    if (timelinePlaying() && !typingInto(e.target)) {
      e.preventDefault();
      e.stopImmediatePropagation();
      bus.emit('readonly');
      return;
    }
    if (!(midPaste.down && midPaste.dragged)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);

  function nudge(e: KeyboardEvent) {
    if (!selection.size) return;
    e.preventDefault();
    const sx = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    const sy = e.key === 'ArrowUp' ? 1 : e.key === 'ArrowDown' ? -1 : 0;
    // A nudge is a drag by another route: same riders, same lock terms (a locked
    // card still goes with its fence), no z-bump.
    const before = snapshotGeom(travelling([...selection].filter(id => !isLocked(byId(id)))));
    if (!before.length) return;
    const { dx, dy } = nudgeBy(sx, sy, e.shiftKey, before);
    if (!dx && !dy) return;
    // Unlike a drag, an arrow on a pinned item unsticks and nudges *it*, not its
    // host, and it stays loose until a pointer drag drops it (no resettle() here
    // on purpose). The flag goes in the snapshot, or applyGeom() overwrites it.
    applyGeom(before.map(b => ({
      ...b,
      x: b.x + dx,
      y: b.y + dy,
      // Only what the keys drove, not towed followers.
      loose: b.loose || (selection.has(b.id) && isPinned(byId(b.id))),
    })));
    // A run of presses is one undo, while nothing else is committed and the
    // selection is the same.
    const key = [...selection].sort().join(' ');
    const now = e.timeStamp;
    const run = lastNudge && lastNudge.cmd === lastCommand() && lastNudge.key === key
      && now - lastNudge.at < NUDGE_RUN_MS ? lastNudge.cmd : null;
    const cmd = commitGeom('Nudge', before, [...selection], { fold: run });
    lastNudge = cmd ? { cmd, key, at: now } : null;
  }

  /**
   * The right-click menu from the keyboard. The key also sends a native
   * `contextmenu` at the focused element, usually <body>, so that one is
   * swallowed at the window.
   */
  function menuFromKeys() {
    if (cmds.tourEditing?.()) return;
    const id = selection.size ? [...selection][selection.size - 1] : null;
    const box = id ? nodeFor(id)?.getBoundingClientRect() : null;
    const x = box ? box.left + box.width / 2 : vp.left + vp.cx;
    const y = box ? box.top + Math.min(box.height / 2, 48) : vp.top + vp.cy;
    swallowNativeMenu = true;
    setTimeout(() => { swallowNativeMenu = false; }, 500);
    cmds.contextMenu(x, y, box ? id : null, box ? selection.size : 0);
  }
  let swallowNativeMenu = false;
  addEventListener('contextmenu', e => {
    // Windows sends one after a right drag's lift, wherever it ended.
    if (rightDragAt && performance.now() - rightDragAt < 500) {
      rightDragAt = 0;
      e.preventDefault();
      e.stopImmediatePropagation();
      return;
    }
    if (!swallowNativeMenu) return;
    swallowNativeMenu = false;
    e.preventDefault();
    e.stopImmediatePropagation();
  }, true);

  /** The nudge the next press may fold into - see nudge(). */
  let lastNudge: { cmd: NonNullable<ReturnType<typeof lastCommand>>, key: string, at: number } | null = null;

  /** nudgeDelta() from this board's lead, step and seam. */
  function nudgeBy(sx: number, sy: number, far: boolean, before: GeomSnap[]) {
    const step = baseStep();
    const lead = before.find(b => selection.has(b.id)) || before[0];
    return nudgeDelta(sx, sy, far, lead, board.settings.snap, step, cellInset(step));
  }

  // ---- clipboard --------------------------------------------------------
  //
  // The real copy/cut/paste events, not keydown: only a `copy` handler may write
  // the system clipboard without asking, to leave the receipt that decides the
  // next paste (clipboardHasOurs). import/drop.ts listens for `paste` too; this
  // one is registered first (initInput() before initDrop()) and stops it.

  /** Ours only when the canvas has focus: not a field, not an open dialog. */
  const canClip = (e: ClipboardEvent) =>
    !typingInto(e.target) && !overlayOwnsKeyboard() && !!selection.size;

  addEventListener('copy', e => {
    if (!canClip(e)) return;
    const text = copyItems(selection);
    if (!text) return;
    e.preventDefault();
    e.clipboardData?.setData('text/plain', text);
    cmds.copyPicture?.(selection);
  });

  addEventListener('cut', e => {
    if (!canClip(e) || timelinePlaying()) return;
    // Before the cut, while the card is still on the board to be read.
    cmds.copyPicture?.(selection);
    const text = cutItems(selection);
    if (!text) return;
    e.preventDefault();
    e.clipboardData?.setData('text/plain', text);
  });

  addEventListener('paste', e => {
    if (typingInto(e.target) || !clipboardSize()) return;
    // A paste aimed into a dialog is not the board's, or copied cards land behind it unseen. Only an
    // open one: Firefox still aims at the text last chosen after its dialog has closed.
    if (e.target instanceof Element && e.target.closest('dialog[open]')) return;
    const text = e.clipboardData?.getData('text/plain') || '';
    const files = e.clipboardData?.files;
    // Ours wins only if the system clipboard still carries our receipt, or is
    // empty (a browser that refused the write). Anything else is newer.
    const paste = (at: Point | null) => {
      const copies = pasteItems(at);
      if (copies.length) select(copies.map(i => i.id));
    };
    if (!clipboardHasOurs(text) && (files?.length || text.trim())) {
      // A picture alone may be the one the copied card put there, which only its
      // pixels can say. If not, it is new and lands as a pasted file does.
      const file = files?.length === 1 && !text.trim() ? files[0] : null;
      if (!file || !cmds.pictureCopied?.()) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const at = pasteAt(), landing = hover ? vp.toWorld(hover.x, hover.y) : vp.centreWorld();
      void cmds.isCopiedPicture?.(file).then(ours => { if (ours) paste(at); else cmds.addPasted?.(file, landing); });
      return;
    }
    e.preventDefault();
    e.stopImmediatePropagation();
    paste(pasteAt());
  });

  /** Under the cursor if there is one. Else null, meaning beside the original,
   *  or the middle of the screen when the original is out of view. */
  function pasteAt(): Point | null {
    if (hover) return vp.toWorld(hover.x, hover.y);
    const box = clipboardBounds();
    const r = vp.visibleRect(0);
    const inView = box && box.x1 >= r.x0 && box.x0 <= r.x1 &&
                          box.y1 >= r.y0 && box.y0 <= r.y1;
    return inView ? null : vp.centreWorld();
  }

  // The canvas owns the right-click slot: a board's useful actions are spatial,
  // and the browser's menu can't express any of them.
  el.addEventListener('contextmenu', e => {
    e.preventDefault();
    // A right press still down (macOS, Linux): whether it was a click is the
    // lift's to say, so the menu is owed rather than opened - see rightPress.
    if (rightPress) {
      if (!rightPress.dragged) rightPress.owed = true;
      return;
    }
    // Read before cancelPress() takes it: `hold.at` is set only on a touch
    // press, which tells a synthesized long press from a right-click.
    const held = !!hold.at;
    if (held) clearOnLift = null;
    // Some touch engines synthesize this before our hold timer, others after;
    // whichever arrives first owns the gesture.
    cancelPress();
    taps.arm = null;
    taps.card = null;
    // Dropped as the hold timer drops them, or the tap that dismisses the menu
    // can come back as a double-tap marquee.
    taps.empty = null;
    taps.lastEmpty = null;
    tourClick = null;
    abortGesture();
    if (repeatsLongPressContextMenu(hold.menu, {
      x: e.clientX,
      y: e.clientY,
      at: performance.now(),
    })) {
      hold.menu = null;
      return;
    }
    hold.menu = null;
    openMenuAt(e.clientX, e.clientY, itemIdFromEvent(e.target), held);
  });

  /** `touch` is the hold: unlike a right click on bare board it keeps the
   *  selection, and the menu adds Select multiple. */
  function openMenuAt(x: number, y: number, hit: string | null, touch = false) {
    // Every row on it edits or starts something, and the Timeline is playing.
    if (timelinePlaying()) { if (isLooking()) cmds.lookMenu?.(x, y, hit); return; }
    // Holding a second card builds a group. Here rather than at the hold timer,
    // so a synthesized contextmenu answers the same way.
    if (touch && hit && selection.size && !selection.has(hit) && !isMultiSelect() && cmds.holdToPick) {
      cmds.holdToPick(hit);
      return;
    }
    // A fence's body lets presses through (fences.css), so find it by the point.
    const id = hit ?? fenceBodyAt(x, y);
    const keep = touch;
    // Outside the selection retargets it; inside leaves the group.
    if (id && !selection.has(id)) select([id], isMultiSelect());
    if (!id && !keep && !isMultiSelect()) clearSelection();
    cmds.contextMenu(x, y, id, selection.size, { touch });
  }

  /**
   * The innermost fence whose open body is under this screen point, or null.
   * Not a rolled fence, which draws only its bar, nor one folded away inside
   * one. Desktop layout only, as every containment answer is.
   */
  function fenceBodyAt(x: number, y: number): string | null {
    if (board.layoutMode === 'mobile') return null;
    const p = vp.toWorld(x, y);
    const rolled = rolledFences();
    return fenceAt(p.x, p.y, f => f.meta?.rolled !== true && !rolledAway(f, rolled))?.id ?? null;
  }

  /** The picked fence whose open body is under this screen point: it is held
   *  there as a card is. Null over a line, which is nearer, and where a press on
   *  bare board means something else (multi-select, a tour or its editor). */
  function pickedFenceAt(x: number, y: number): string | null {
    if (!selection.size || isMultiSelect() || cmds.inTour?.() || cmds.tourEditing?.()) return null;
    const id = fenceBodyAt(x, y);
    return id && selection.has(id) && !cmds.connectionUnder?.(vp.toWorld(x, y)) ? id : null;
  }
}
