// The cleaning simulator (konami code, or seven taps on the wordmark). Freezes
// the cards under a dirt layer inside #world and hands you one of three tools.
// The only board change: a finished board gets one card added on the way out.
// Arithmetic in ./mess.ts, drawing in ./art.ts.

import { bus, board, timelinePlaying, addItems, byId, isRider, select } from '../../state.ts';
import { importFiles } from '../../import/drop.ts';
import { addFile } from '../../storage/assets.ts';
import { toast } from '../../notify.ts';
import type { Item } from '../../board-model.ts';
import type { Viewport } from '../../canvas/viewport.ts';
import { reducedMotion } from '../../canvas/viewport.ts';
import { tiltOf, nodeFor, setCleanPlay } from '../../canvas/items.ts';
import { capturePointerSafely, releasePointerSafely, el, div, makeEl } from '../../util.ts';
import { defaultSize } from '../../canvas/renderers.ts';
import { buildSpotlessCard, SPOTLESS_FRAME } from '../../canvas/spotless.ts';
import { captureStills } from '../../canvas/stills.ts';
import { quality } from '../../quality.ts';
import { cue, sustain } from './sound.ts';
import type { Sustain } from './sound.ts';
import { paintZoom } from '../hud.ts';
import {
  TOOLS, TUNING, SUBS, yieldsTo, planBoard, makeField, stamp, fieldClear, fieldClearHeld, wearShare, wearOf,
  cardClean, tally, fullTank, tankStep, tankPower, jetShape, handRoom,
  toolWork, toolWanted, toolShare, webCards, webHolds, peelFor, thumbLayout,
  printTurn, toPrint, fromPrint, robotTurn, robotJob, mopPath, MOP_PATTERNS,
  MOP_INSET, bend,
} from './mess.ts';
import type { ToolId, MessKind, Field, Web, Box, Rng, Tank, DebrisPlan, TrackPlan, CardState } from './mess.ts';
import {
  crust, crustMask, crustPainter, eraseAt, wetAt, sheenAt, gleamAt, runAt,
  washOf, waterInk, fleckColour,
  debrisNode, placeBit, sizeBit, peelAt, BIT_UNIT, webPath, webSag, webCore, webNode,
  bootMask, paintBoot, BOOT_GRID, svg as ns,
  spiderNode, SPIDER_SIZE, robotNode, ROBOT_SIZE, ROBOT_BOX,
} from './art.ts';
import type { Crust } from './art.ts';
import { playIntro } from './intro.ts';
import type { Intro } from './intro.ts';

/** The spa loop, supplied by the maintainer and deliberately not in sw.js's
 *  SHELL. The mode runs silent without it. */
const MUSIC = 'assets/audio/clean-loop.opus';
const MUSIC_GAIN = 0.55;
const FADE_MS = 1400;

/**
 * Where the music hands over, in seconds into this file. `loop = true` would
 * replay its loud opening figure and its ending (decay from ~134s, then silence),
 * so two elements crossfade instead: at LOOP_END the next comes in at
 * LOOP_START. The track repeats every 105.70s (measured), so LOOP_END -
 * LOOP_START must equal that or the join is audible. Another file needs its own
 * period.
 */
const LOOP_START = 18.24;
const LOOP_END = 123.94;
const CROSS_MS = 3000;

/** An element and its share of a handover, 0..1. */
type Deck = { el: HTMLAudioElement, share: number };

/** The same ease and durations as clean.css, for the Web Animations calls. */
const EASE = 'cubic-bezier(0.22, 0.61, 0.36, 1)';
const TRAVEL_MS = 320;
const LEAVE_MS = 450;

/** Motion allowed: Quality's animations on, and the OS not asking for less. */
const moving = () => quality.anim && !reducedMotion();

/** Above every card's z. */
const DIRT_Z = 1_000_000;

/** Largest canvas side for one grime field, whatever the card's size. */
const TEX_MAX = 512;
const TEX_MIN = 96;

/** How long the jet's sheen takes to dry. Cosmetic. */
const SHEEN_MS = 2000;

/** The last stretch of that, over which the sheen layer fades out. */
const SHEEN_OUT_MS = 700;

/** The wet layer's ceiling: a held jet saturates the canvas, and this keeps it
 *  from being a white hole. */
const SHEEN_PEAK = 0.5;

/** Under this since the last pointer move, the clock does not work the board too. */
const FRAME_MS = 12;

/** A card's corner badge; empty while no tool is held. */
type BadgeState = '' | 'want' | 'done';

/** Screen pixels within which a loaded glove counts as at the bin. */
const CAN_NEAR = 90;

/** A piece's footprint on the crust below, as a share of the card. The jet
 *  cannot reach under it, so debris comes off first. */
const SHADE_R = 0.055;

type LiveField = {
  kind: MessKind,
  field: Field,
  crust: Crust,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  fading: boolean,
  /** See drainPaint(). No tool works an unpainted crust: the paint would land
   *  over a grid already half washed. */
  painted: boolean,
  paint: ((until: number) => boolean) | null,
};

type LiveBit = {
  node: SVGGElement,
  kind: MessKind,
  /** In the card's own 0..1 box, or - for a loose piece - in layer pixels. */
  x: number,
  y: number,
  size: number,
  /** Presses left. Gum resists; a crumb does not. */
  tough: number,
  /** How far a stuck piece has peeled, 0 to 1, and where on screen the glove
   *  took hold (peelStep()). */
  peel: number,
  grab: { x: number, y: number } | null,
  /** The little SVG a loose piece carries with it; null while it is on a card. */
  host: SVGSVGElement | null,
};

type LiveCard = {
  item: Item,
  box: HTMLElement,
  bits: SVGSVGElement,
  /** The jet's sheen, over the crust. */
  wet: HTMLCanvasElement,
  wetCtx: CanvasRenderingContext2D,
  wetAt: number,
  /** Dirty water running off, its own canvas under the sheen. */
  run: HTMLCanvasElement,
  runCtx: CanvasRenderingContext2D,
  runs: Rivulet[],
  /** When one was last born here, so a card cannot sprout a dozen at once. */
  runAt: number,
  /** When the canvas may be thrown away: measured from the last rivulet gone,
   *  not the last born. */
  runTill: number,
  ring: SVGSVGElement,
  ringFg: SVGCircleElement,
  /** The badge's denominators; `websDealt` is filled after buildWebs(). */
  debrisDealt: number,
  websDealt: number,
  /** What was last written to the badge, so an unchanged frame touches no DOM.
   *  `badgeZoom` is per card on purpose (paintBadge()). */
  badgeState: BadgeState,
  badgeShare: number,
  badgeZoom: number,
  /** The tool last painted for and whether it had work here: a check is earned
   *  only by watching the work come off. */
  badgeTool: ToolId | null,
  badgeOwed: boolean,
  /** Until when the check stays up, 0 once it has had its moment. */
  checkTill: number,
  /** The card's presentational lean in CSS degrees, not item.rot (leanOf()). */
  lean: number,
  /** Whether the live card's corner is off yet (setRadius()); a culled card
   *  has no node. */
  rounded: boolean,
  /** A remount is a fresh node without this mode's classes (paintHeld()). */
  gifs: boolean,
  heldNode: HTMLElement | null,
  fields: LiveField[],
  debris: LiveBit[],
  /** The card as the counting sees it: non-dissolving crusts, and `debris`
   *  itself. Kept because the badge asks every frame. */
  state: CardState,
  /** The crust under its debris, cached per frame (shieldOf()). */
  shield: ((i: number) => boolean) | null,
  shieldAt: number,
  clean: boolean,
};

/** One side of the triangle, between two of the web's three cards. */
type WebLeg = {
  ax: number, ay: number, bx: number, by: number,
  /** The drawn sag of the lowest thread, for the hit test. */
  sag: number,
};

/** Three strands, one `<path>`: touching any takes the whole web. */
type LiveWeb = Web & { node: SVGPathElement, shade: SVGPathElement, legs: WebLeg[] };

/** The spider on the biggest web. Not a mess: tally() ignores it and no tool
 *  touches it; it leaves when its web goes. */
type LiveSpider = {
  node: SVGSVGElement,
  web: LiveWeb,
  leg: WebLeg,
  /** Where along the strand it is and is heading, 0..1. */
  u: number,
  toU: number,
  phase: 'idle' | 'drop' | 'walk',
  /** Layer coordinates; while idle, read off the strand every frame. */
  x: number, y: number,
  anchorX: number, anchorY: number,
  dropAt: number,
  thread: HTMLElement | null,
  /** Layer pixels a second, set when it lets go. */
  vx: number, vy: number,
};

/** A robot's destination and the thing there, which is its claim: no two go
 *  for the same one. */
type RobotSpot = { x: number, y: number, of: RobotJobOf };
type RobotJobOf = LiveBit | LiveWeb | LiveCard | LiveTrack;

/** The robot vacuum, from typing the code again: it can finish the board by
 *  itself (robotJob()). */
type LiveRobot = {
  /** An upright box with the shadow, and the body inside it that turns. */
  node: HTMLElement,
  body: SVGSVGElement,
  /** Layer coordinates, and the heading in the layer's y-down frame. */
  x: number, y: number, heading: number,
  /** Coming on from the edge, at work, fitting its mop, or leaving. */
  phase: 'in' | 'work' | 'fit' | 'park',
  /** Radians of a slow on-the-spot turn still to make, while its mop goes on. */
  spin: number,
  /** Null is nothing to go to, and it wanders. */
  target: RobotSpot | null,
  seekAt: number,
  /** The card being mopped and the route across it (planMop()). */
  plan: { card: LiveCard, path: RobotSpot[], at: number } | null,
  mop: boolean,
  fitTill: number,
  /** No card edge turns it again before this: one bump, one turn. */
  graceTill: number,
  over: LiveCard | null,
  hum: Sustain | null,
};

/** A boot print. Owned by no card and above all of them, so it can be washed. */
type LiveTrack = {
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  field: Field,
  /** World coordinates of the print's centre, and its turn in radians. */
  x: number, y: number, rot: number,
  w: number, h: number,
  fading: boolean,
};

/** A speck of mist or grime on the overlay. Its gradient colours are built
 *  once at birth: it is drawn every frame. */
type Mote = {
  x: number, y: number, vx: number, vy: number,
  /** Screen pixels per second squared; dust off a web rises. */
  sink: number,
  at: number, ms: number, r: number,
  fill: string, fade: string, gone: string,
};

/** Dirty water in a card's 0..1 space, falling along the card's own down. */
type Rivulet = {
  x: number, y: number,
  /** Card widths a second; a random walk, since anything periodic shows. */
  drift: number,
  born: number,
  kind: MessKind,
};

/** The three stops for a speck of a given colour and peak alpha. */
function moteInk(r: number, g: number, b: number, a: number) {
  return {
    fill: `rgba(${r},${g},${b},${a})`,
    fade: `rgba(${r},${g},${b},${(a * 0.45).toFixed(3)})`,
    gone: `rgba(${r},${g},${b},0)`,
  };
}


// ---- module state -------------------------------------------------------

// Set once at boot and outliving every session.
let worldEl: HTMLElement | null = null;
let vp: Viewport | null = null;

// ---- session state ------------------------------------------------------
//
// One run of the egg; **stopClean() must clear all of it**, or the next run
// starts from stale state. tests/clean.test.js reads this block and checks every
// name in it against stopClean().

let on = false;
let layer: HTMLElement | null = null;
let catcher: HTMLElement | null = null;
let cards: LiveCard[] = [];
let webs: LiveWeb[] = [];
/** The board as dealt, for the ending's "before" picture: by then the colours
 *  are washed off. */
let dealt: { box: Box, colour: string }[] = [];
let spider: LiveSpider | null = null;
let robots: LiveRobot[] = [];
/** Who did the last work; the finishing card says so. */
let lastBy: 'hand' | 'robot' = 'hand';
/** The tool's lift by hand speed, 0..1, and what the cursor was last given. */
let raised = 0;
let raisedShown = -1;
/** The boot-print trail; the board is not done while any is left. */
let tracks: LiveTrack[] = [];
/** Debris tipped onto the bare board; also counts. */
let loose: LiveBit[] = [];
/** The mode opens with no tool. */
let held: ToolId | null = null;
/** What is in the glove, oldest first. */
let carried: LiveBit[] = [];
let tank: Tank = fullTank();
/** Hand speed in **world** units a second, smoothed over `TUNING.jetSmoothMs`,
 *  so a sweep is not faster at another zoom. */
let handSpeed = 0;
/** Sampled on the frame clock: a coalesced batch of pointer moves shares one
 *  timestamp. */
let speedFrom = { x: -200, y: -200 };
/** This session's music elements, two only during a handover. The array's
 *  identity is the session: old fades check it before writing. */
let deck: Deck[] = [];
/** The next element, readied early so a handover never waits on fetch or seek. */
let parked: HTMLAudioElement | null = null;
/** Session level, 0..MUSIC_GAIN; volume is this times the element's share, so
 *  fades and the crossfade never fight. */
let musicGain = 0;
/** When the handover in flight began, else 0. */
let crossAt = 0;
let musicRaf = 0;
let hiss: Sustain | null = null;
let raf = 0;
let finishing = false;
let rng: Rng = Math.random;
let pending: LiveField[] = [];
/** The mess is dealt but hidden until the black is solid (showMess()). */
let messHidden = false;
/** The cards in play when not all are, or null. */
let cull: Set<string> | null = null;
/** The board was too big for the game, which hides the lines too. */
let cullLines = false;
let drawing = false;
let panning = false;
/** Every pointer on the glass; `pointers` is its size. */
let fingers = new Map<number, { x: number, y: number }>();
let pointers = 0;
/** The pinch's span and middle as of the last move. */
let pinch: { dist: number, x: number, y: number } | null = null;
/** A finger, read from the event (a touchscreen laptop is both). */
let touching = false;
/** The zoom lock as found: the mode unlocks it, and nothing else stores it. */
let wasZoomLocked = false;
let last: { x: number, y: number } | null = null;
let strokeAt: { x: number, y: number } | null = null;
/** Distance left before the next dab, carried across pointer events (strokeTo()). */
let strokeLeft = 0;
let spaceHeld = false;
/** The hand on screen, and its sideways speed, which tilts the tool. */
let at = { x: -200, y: -200 };
let tilt = 0;
let skidAt = 0;
let fleckAt = 0;
let gleamAtMs = 0;
/** When the tool last touched the board (tick() keeps a still jet going). */
let appliedAt = 0;
let tickAt = 0;
/** `--tilt-max`, read once on the way in; it cannot change during the mode. */
let tiltMax = 0;
let cursor: HTMLElement | null = null;
let cursorUse: SVGUseElement | null = null;
let cursorSpin: SVGGElement | null = null;
let tankFill: HTMLElement | null = null;
let loadG: SVGGElement | null = null;
let mist: HTMLCanvasElement | null = null;
let mistCtx: CanvasRenderingContext2D | null = null;
let motes: Mote[] = [];
/** Whether anything is drawn on the mist canvas - see drawMist(). */
let mistInk = false;
/** The glass on screen, kept by an observer: a layout read after tick()'s style
 *  writes would force layout every frame. */
let catchBox = { left: 0, top: 0, w: 0, h: 0 };
let catchWatch: ResizeObserver | null = null;
/** The gauge's last written level, so a still tank writes nothing. */
let gaugeShown = -1;
/** Work was done since the count was last painted - see apply(). */
let countOwed = false;
/** The opening (./intro.ts); it owns the keys until the star has opened. */
let intro: Intro | null = null;

// ---- end session state --------------------------------------------------

/** Every pending timeout of this session, so stopClean() can clear them all: a
 *  stale one would act on the next run. */
const timers = new Set<ReturnType<typeof setTimeout>>();

function later(fn: () => void, ms: number) {
  const id = setTimeout(() => { timers.delete(id); fn(); }, ms);
  timers.add(id);
  return id;
}

/** Whether the egg is up. canvas/input.ts asks before it does anything else. */
export const cleanActive = () => on;

/** Handed the camera at boot. The dirt goes into #world with the cards. */
export function initClean(viewport: Viewport) {
  vp = viewport;
  worldEl = viewport.world;
  wireBar();
  // Another board under the dirt: every card points at an item that is gone.
  // Leave, and without the card - it was earned on the board that went.
  bus.on('board:load', () => {
    if (!on) return;
    finishing = false;
    stopClean();
  });
  // Nothing lands on the board while cleaning: capture phase, ahead of
  // import/drop.ts. dragover must still be prevented or the browser opens the file.
  const refuse = (e: Event) => {
    if (!on) return;
    e.stopImmediatePropagation();
    if (e.type !== 'dragenter') e.preventDefault();
    if (e instanceof DragEvent && e.dataTransfer) e.dataTransfer.dropEffect = 'none';
  };
  for (const type of ['dragenter', 'dragover', 'drop', 'paste']) addEventListener(type, refuse, true);
  // Every release (liftPointer()). Added once here: per session they would pile up.
  addEventListener('pointerup', liftPointer, true);
  addEventListener('pointercancel', liftPointer, true);
  // The tool follows the hand over every button too, since the page cursor is
  // hidden. The glass moves it itself (bindPointer()).
  addEventListener('pointermove', e => {
    if (on && held && e.target !== catcher) moveCursor(e.clientX, e.clientY);
  }, true);
  // No right-click menu: stopped here, ahead of canvas/input.ts's on #viewport.
  addEventListener('contextmenu', e => {
    if (!on) return;
    e.stopImmediatePropagation();
    e.preventDefault();
  }, true);
}

// ---- entering and leaving ----------------------------------------------

/** No tour, replay or Mobile lens owns the screen. */
function canOpen(): boolean {
  const root = document.documentElement.classList;
  if (root.contains('is-touring') || root.contains('is-tour-edit')) return false;
  if (timelinePlaying()) return false;
  return board.layoutMode !== 'mobile';
}

/** Open the egg. False when there is nothing to clean. */
export function startClean(): boolean {
  if (on || !worldEl || !vp) return false;
  if (!canOpen()) return false;
  const picked = pickCards();
  if (!picked.length) return false;

  rng = Math.random;
  tickAt = performance.now();
  tiltMax = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--tilt-max')) || 0;

  layer = div('clean-layer');
  layer.id = 'dirt';
  // Nothing of it on screen until the black is solid. See showMess().
  messHidden = true;
  layer.classList.add('is-waiting');
  layer.style.zIndex = String(DIRT_Z);
  worldEl.append(layer);

  const plan = planBoard(picked.map(boxOf), rng);
  const byId = new Map(picked.map(i => [i.id, i]));
  // Every corner read before anything is written, or each read forces a style pass.
  const corners = new Map<string, string>();
  for (const i of picked) {
    const node = nodeFor(i.id);
    if (node?.isConnected) corners.set(i.id, getComputedStyle(node).borderRadius);
  }
  cards = plan.cards.map(p => buildCard(byId.get(p.id)!, p, corners.get(p.id))).filter(c => c !== null);
  dealt = cards.map(c => ({ box: boxOf(c.item), colour: dealtColour(c) }));
  // After the cards, so the trail lies over them.
  buildTracks(plan.tracks);
  buildWebs(plan.webs, byId);
  buildSpider();
  // After buildWebs(), which drops strands whose card was culled.
  for (const card of cards) {
    card.websDealt = webs.filter(w => webHolds(w, card.item.id)).length;
  }

  catcher = div('clean-catch');
  catcher.id = 'clean-catch';
  // Inside the viewport, so an unhandled wheel bubbles to canvas/input.ts and zooms.
  catcher.append(buildMist());
  vp.el.append(catcher);
  bindPointer(catcher);
  const glass = catcher;
  const measure = () => {
    const box = glass.getBoundingClientRect();
    catchBox = { left: box.left, top: box.top, w: glass.clientWidth, h: glass.clientHeight };
  };
  measure();
  // The page too: chrome opening beside the viewport moves the glass without resizing it.
  catchWatch = new ResizeObserver(measure);
  catchWatch.observe(glass);
  catchWatch.observe(document.documentElement);
  // On the body: the glass is a stacking context below the bar.
  cursor = buildCursor();
  document.body.append(cursor);

  // Unlocked for the mode (its pill has no lock button); stopClean() restores it.
  wasZoomLocked = vp.zoomLocked;
  vp.zoomLocked = false;
  paintZoom(true);

  // Before paintCount(), which can reach stopClean() via finish().
  on = true;
  document.documentElement.classList.add('is-cleaning');
  // What the game leaves out is hidden behind the black (showMess()), and the
  // connection lines with it when cards are.
  cull = picked.length < shown().length ? new Set(picked.map(i => i.id)) : null;
  cullLines = picked.length < playable().length;
  pauseMedia();
  paintCount();
  raf = requestAnimationFrame(tick);
  // Bar, music and arrival wait for the star to open.
  intro = playIntro(() => {
    intro = null;
    showBar(true);
    // Before the music: an <audio> element starting can take the audio focus and
    // leave the AudioContext suspended.
    cue('arrive');
    startMusic();
  }, moving(), showMess);
  return true;
}

/** Leave. False when it was not up, so Escape falls through. */
export function stopClean(): boolean {
  if (!on) return false;
  // First, while everything the card is made from is still standing.
  if (finishing) dealCard();
  on = false;
  finishing = false;
  cancelAnimationFrame(raf);
  raf = 0;
  // A leftover timer would act on the next session.
  for (const t of timers) clearTimeout(t);
  timers.clear();
  // The whole pointer state: a button held as the glass goes never sends
  // pointerup, and the next run would take every press for a second finger.
  endStroke();
  fingers = new Map();
  pointers = 0;
  pinch = null;
  touching = false;
  last = null;
  spaceHeld = false;
  held = null;
  carried = [];
  loose = [];
  handSpeed = 0;
  speedFrom = { x: -200, y: -200 };
  tilt = 0;
  skidAt = 0;
  fleckAt = 0;
  gleamAtMs = 0;
  appliedAt = 0;
  tickAt = 0;
  tiltMax = 0;
  at = { x: -200, y: -200 };
  tank = fullTank();
  motes = [];
  hiss?.stop();
  hiss = null;
  stopMusic();
  layer?.remove();
  catcher?.remove();
  cursor?.remove();
  // Things in flight sit on the body, and their removal timers are now cleared.
  for (const stray of document.querySelectorAll('.clean-cursor.is-ghost, .clean-fly')) stray.remove();
  // Classes written onto real cards, or they stay lifted...
  for (const woken of document.querySelectorAll('.item.is-woken')) woken.classList.remove('is-woken');
  // ...or stay grey and frozen (paintHeld()).
  for (const gif of document.querySelectorAll('.item.is-clean-held')) gif.classList.remove('is-clean-held');
  // Culled nodes are off the page, where a query cannot find them.
  for (const card of cards) card.heldNode?.classList.remove('is-clean-held');
  layer = null;
  catcher = null;
  cursor = null;
  cursorUse = null;
  cursorSpin = null;
  tankFill = null;
  loadG = null;
  mist = null;
  mistCtx = null;
  mistInk = false;
  catchWatch?.disconnect();
  catchWatch = null;
  catchBox = { left: 0, top: 0, w: 0, h: 0 };
  gaugeShown = -1;
  countOwed = false;
  intro?.stop();
  intro = null;
  cards = [];
  webs = [];
  spider = null;
  // Its node went with the layer; its hum would not have.
  for (const r of robots) r.hum?.stop();
  robots = [];
  lastBy = 'hand';
  raised = 0;
  raisedShown = -1;
  dealt = [];
  tracks = [];
  pending = [];
  messHidden = false;
  cull = null;
  cullLines = false;
  document.documentElement.classList.remove('is-cleaning', 'is-clean-done', 'is-clean-holding', 'is-clean-culled', 'is-clean-asking');
  setCleanPlay(null);
  if (vp && wasZoomLocked) vp.zoomLocked = true;
  wasZoomLocked = false;
  paintZoom(true);
  showBar(false);
  resumeMedia();
  return true;
}

/** The cards nearest the middle, capped, so the mess is one region. */
function pickCards(): Item[] {
  const items = playable();
  if (items.length <= TUNING.maxCards) return items;
  let cx = 0;
  let cy = 0;
  for (const i of items) { cx += i.x; cy += i.y; }
  cx /= items.length;
  cy /= items.length;
  return [...items]
    .sort((a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy))
    .slice(0, TUNING.maxCards);
}

/** Everything on the board with a body. */
const shown = () => board.items.filter(i => i.type !== 'ghost' && i.w > 0 && i.h > 0);

// Left out and hidden: drawings (their box is mostly empty board) and cards
// stuck to another, which would double their host's mess.
const playable = () => shown().filter(i => i.type !== 'drawing' && !isRider(i));

/** `type` picks the grime (GRIME_FOR, mess.ts). */
const boxOf = (i: Item): Box => ({ id: i.id, x: i.x, y: i.y, w: i.w, h: i.h, type: i.type });

// ---- building -----------------------------------------------------------

function buildCard(
  item: Item, plan: { fields: MessKind[], debris: DebrisPlan[] }, corner: string | undefined,
): LiveCard | null {
  if (!layer) return null;
  const box = div('clean-card');
  // As placeBox() (canvas/items.ts): world y is up, cards placed by centre.
  box.style.left = (item.x - item.w / 2).toFixed(2) + 'px';
  box.style.top = (-item.y - item.h / 2).toFixed(2) + 'px';
  box.style.width = item.w.toFixed(2) + 'px';
  box.style.height = item.h.toFixed(2) + 'px';
  // Fallback corner for clean.css until setRadius() reads the real one.
  box.style.setProperty('--half-min', (Math.min(item.w, item.h) / 2).toFixed(2) + 'px');
  if (item.rot) box.style.transform = `rotate(${-item.rot}deg)`;

  // Folded away until the jet first gets them wet - see unfold().
  const wet = makeEl('canvas', 'clean-wet');
  fold(wet);
  const run = makeEl('canvas', 'clean-run');
  fold(run);
  const ring = buildRing();

  const live: LiveCard = {
    item, box, bits: bitsSvg(),
    wet, wetCtx: wet.getContext('2d')!, wetAt: 0,
    run, runCtx: run.getContext('2d')!, runs: [], runAt: 0, runTill: 0,
    ring, ringFg: ring.querySelector('.ring-fg')!,
    debrisDealt: plan.debris.length, websDealt: 0,
    badgeState: '', badgeShare: -1, badgeZoom: 0,
    badgeTool: null, badgeOwed: false, checkTill: 0,
    lean: 0, rounded: false,
    gifs: false, heldNode: null,
    fields: [], debris: [], state: { id: item.id, fields: [], debris: [] },
    shield: null, shieldAt: -1, clean: false,
  };
  setLean(live);
  setRadius(live, corner);
  for (const kind of plan.fields) live.fields.push(makeLive(kind, item));
  for (const d of plan.debris) {
    const node = debrisNode(d, rng);
    live.bits.append(node);
    sizeOnCard(node, item);
    live.debris.push({
      node, kind: d.kind, x: d.x, y: d.y, size: d.size,
      tough: d.kind === 'gum' ? TUNING.gumTugs : 1, peel: 0, grab: null, host: null,
    });
  }
  live.state = { id: item.id, fields: live.fields.map(f => f.field), debris: live.debris };
  for (const f of live.fields) box.append(f.canvas);
  // Runoff over the crust, under the sheen and debris.
  box.append(run, wet, live.bits, ring);
  layer.append(box);
  return live;
}

function bitsSvg(): SVGSVGElement {
  const s = ns('svg');
  s.setAttribute('class', 'clean-bits');
  s.setAttribute('viewBox', '0 0 100 100');
  s.setAttribute('preserveAspectRatio', 'none');
  return s;
}

/** The corner badge: an arc that closes as the work comes off, with a bang or a
 *  check. Counter-scaled so it stays one size on screen. */
function buildRing(): SVGSVGElement {
  const s = ns('svg');
  s.setAttribute('class', 'clean-ring');
  s.setAttribute('viewBox', '0 0 24 24');
  // Decoration. "3 of 12" in #clean-count is the mode's spoken progress and
  // this must not say it thirty more times.
  s.setAttribute('aria-hidden', 'true');
  const bg = ns('circle');
  bg.setAttribute('class', 'ring-bg');
  const fg = ns('circle');
  fg.setAttribute('class', 'ring-fg');
  for (const c of [bg, fg]) {
    c.setAttribute('cx', '12');
    c.setAttribute('cy', '12');
    c.setAttribute('r', '9');
  }
  // 2*pi*9, so the dash arithmetic below is a share of one turn.
  fg.setAttribute('stroke-dasharray', '56.55');
  fg.setAttribute('stroke-dashoffset', '56.55');
  const tick = ns('path');
  tick.setAttribute('class', 'ring-tick');
  tick.setAttribute('d', 'M7.6 12.3 10.7 15.4 16.6 9.1');
  // One path, so a single dashoffset draws it on.
  const bang = ns('path');
  bang.setAttribute('class', 'ring-bang');
  bang.setAttribute('d', 'M12 6.9 V13.1 M12 16.4 V16.5');
  s.append(bg, fg, tick, bang);
  return s;
}

const RING_LEN = 56.55;

/** How long a card's check stays up once the tool in hand has finished it. */
const CHECK_MS = 4000;

/** A field and its canvas. One crust feeds both the counting grid and the
 *  paint, so they cannot drift. */
function makeLive(kind: MessKind, item: Item): LiveField {
  const canvas = makeEl('canvas', 'clean-grime');
  canvas.width = texSide(item.w);
  canvas.height = texSide(item.h);
  const ctx = canvas.getContext('2d')!;
  const c = crust(kind, rng);
  const field = makeField(kind, crustMask(c), TUNING.grid, TUNING.depth[kind] ?? 1);
  const live: LiveField = {
    kind, field, crust: c, canvas, ctx, fading: false, painted: !field.total, paint: null,
  };
  // Counted now, painted over later frames: all the noise in one keypress froze
  // the window for half a second.
  if (field.total) pending.push(live);
  return live;
}

/** Milliseconds of crust painting per frame: low enough not to stall the intro's
 *  rolling date, so the board is dirty when the star opens. More with motion
 *  off, where there is no intro. */
const PAINT_MS = 6;
const PAINT_MS_STILL = 12;

function drainPaint() {
  const until = performance.now() + (moving() ? PAINT_MS : PAINT_MS_STILL);
  while (pending.length) {
    const live = pending[0]!;
    if (live.fading) { pending.shift(); continue; }
    live.paint ??= crustPainter(live.ctx, live.crust, live.canvas.width, live.canvas.height, quality.grain);
    if (!live.paint(until)) return;
    pending.shift();
    live.paint = null;
    live.painted = true;
    live.canvas.classList.add('clean-settled');
    if (performance.now() >= until) return;
  }
}

/** The black is solid: show the mess, all behind the intro. */
function showMess() {
  if (!messHidden) return;
  messHidden = false;
  layer?.classList.remove('is-waiting');
  if (cull) setCleanPlay(cull);
  if (cullLines) document.documentElement.classList.add('is-clean-culled');
}

/** The debris box is stretched over the card, so size against its real shape. */
const sizeOnCard = (node: SVGGElement, item: Item) =>
  sizeBit(node, (BIT_UNIT * 100) / item.w, (BIT_UNIT * 100) / item.h);

const texSide = (world: number) =>
  Math.max(TEX_MIN, Math.min(TEX_MAX, Math.round(world)));

/** The sheen and runoff canvases are zero-sized and hidden until the jet reaches
 *  the card: full size, each costs memory and a blended layer. Resizing clears. */
function unfold(canvas: HTMLCanvasElement, item: Item) {
  if (canvas.width) return;
  canvas.width = texSide(item.w);
  canvas.height = texSide(item.h);
  canvas.hidden = false;
}

function fold(canvas: HTMLCanvasElement) {
  canvas.width = 0;
  canvas.height = 0;
  canvas.hidden = true;
}

/** A print's size in world units, and its pixel scale. */
const BOOT_W = 44;
const BOOT_H = 90;
const BOOT_PX = 3;

function buildTracks(plan: readonly TrackPlan[]) {
  if (!layer || !plan.length) return;
  const made: LiveTrack[] = [];
  for (const p of plan) {
    const canvas = makeEl('canvas', 'clean-track');
    canvas.width = BOOT_W * BOOT_PX;
    canvas.height = BOOT_H * BOOT_PX;
    const ctx = canvas.getContext('2d');
    if (!ctx) continue;
    paintBoot(ctx, Math.floor(rng() * 0x7fffffff), canvas.width, canvas.height, quality.grain);
    // Centred, world y up. The turn adds a quarter: a print is drawn toe-up.
    canvas.style.left = (p.x - BOOT_W / 2).toFixed(2) + 'px';
    canvas.style.top = (-p.y - BOOT_H / 2).toFixed(2) + 'px';
    canvas.style.width = BOOT_W + 'px';
    canvas.style.height = BOOT_H + 'px';
    // One angle for the drawing and for toPrint(), which inverts it.
    const deg = (printTurn(p.rot) * 180) / Math.PI;
    canvas.style.transform = `rotate(${deg.toFixed(2)}deg)`;
    layer.append(canvas);
    made.push({
      canvas, ctx,
      field: makeField('track', bootMask(), BOOT_GRID, 1),
      x: p.x, y: p.y, rot: p.rot, w: BOOT_W, h: BOOT_H, fading: false,
    });
  }
  tracks = made;
}

/** The three sides of the triangle, as pairs into `webCards()`. */
const WEB_SIDES: readonly [number, number][] = [[0, 1], [1, 2], [2, 0]];

function buildWebs(list: readonly Web[], byId: Map<string, Item>) {
  if (!layer || !list.length) return;
  const made: LiveWeb[] = [];
  for (const w of list) {
    const items = webCards(w).map(id => byId.get(id));
    // All three corners or no web.
    if (items.some(i => !i)) continue;
    const legs: WebLeg[] = [];
    let d = '';
    for (const [i, j] of WEB_SIDES) {
      const a = items[i]!;
      const b = items[j]!;
      const p = anchor(a, b);
      const q = anchor(b, a);
      // Kept on the leg so the hit line and the drawn line are one.
      const sag = webSag(Math.hypot(q.x - p.x, q.y - p.y), rng);
      legs.push({ ax: p.x, ay: p.y, bx: q.x, by: q.y, sag });
      d += (d ? ' ' : '') + webPath(p.x, p.y, q.x, q.y, sag);
    }
    // The radii land on the frame's sagging curves (webCore()).
    const core = webCore(legs);
    d += ' ' + core.d;
    // Every fourth radius is hit geometry: the rest are within the duster's reach.
    for (let i = 0; i < core.spokes.length; i += 4) {
      legs.push({
        ax: core.hub.x, ay: core.hub.y,
        bx: core.spokes[i]!.x, by: core.spokes[i]!.y,
        sag: core.drop[i]!,
      });
    }
    // One path, so the leave animation takes the whole web.
    made.push({ ...w, node: webNode(d), shade: webNode(d, true), legs });
  }
  if (!made.length) return;
  // One SVG for every strand, in layer coordinates; the cards cannot move.
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const w of made) for (const g of w.legs) {
    x0 = Math.min(x0, g.ax, g.bx); x1 = Math.max(x1, g.ax, g.bx);
    y0 = Math.min(y0, g.ay, g.by); y1 = Math.max(y1, g.ay, g.by);
  }
  const pad = 400;
  x0 -= pad; y0 -= pad; x1 += pad; y1 += pad;
  const svg = ns('svg');
  svg.setAttribute('class', 'clean-webs');
  svg.setAttribute('viewBox', `${x0} ${y0} ${x1 - x0} ${y1 - y0}`);
  svg.style.left = x0 + 'px';
  svg.style.top = y0 + 'px';
  svg.style.width = (x1 - x0) + 'px';
  svg.style.height = (y1 - y0) + 'px';
  // Every shadow before every strand, so no web's shadow falls across another.
  for (const w of made) svg.append(w.shade);
  for (const w of made) svg.append(w.node);
  layer.append(svg);
  webs = made;
}

/** Where a strand leaves card `a` on its way to card `b`: the point on a's edge
 *  facing the other, in layer coordinates. */
function anchor(a: Item, b: Item) {
  const ax = a.x;
  const ay = -a.y;
  const dx = b.x - a.x;
  const dy = -b.y - ay;
  const len = Math.hypot(dx, dy) || 1;
  const t = Math.min(
    (a.w / 2) / Math.max(1e-3, Math.abs(dx / len)),
    (a.h / 2) / Math.max(1e-3, Math.abs(dy / len)),
  );
  return { x: ax + (dx / len) * t, y: ay + (dy / len) * t };
}

// ---- holding a tool -----------------------------------------------------

/** Whether the hand is holding something it cannot simply put down. */
const carrying = () => carried.length > 0;

/** The bar slot a tool rests in. */
const slotFor = (id: ToolId) =>
  document.querySelector<HTMLElement>(`#clean-tools [data-clean="${id}"]`);

/** A taken tool's slot is an empty outline with a cursor (`is-out`), and stays
 *  lit under a finger, which draws no tool (`is-in-hand`). Both are removed
 *  first, since `touching` can change within a session. */
function markSlot(id: ToolId, taken: boolean) {
  const slot = slotFor(id);
  if (!slot) return;
  slot.classList.remove('is-out', 'is-in-hand');
  if (taken) slot.classList.add(touching ? 'is-in-hand' : 'is-out');
  slot.setAttribute('aria-pressed', String(taken));
}

/** Pick up, swap or put down. A full hand keeps its tool and the bin opens. */
function lift(id: ToolId) {
  if (!on || finishing) return;
  // Reaching for a tool answers "Leave it dirty?" as plainly as the button does.
  if (asking()) askLeave(false);
  if (held === id) { putDown(); return; }
  if (held && carrying()) { nudgeCan(); return; }
  const slot = slotFor(id);
  if (!slot || slot.hidden) return;
  const going = held;
  held = id;
  markSlot(id, true);
  if (going) flyHome(going);
  showCursor(id);
  paintCanAfterFlight();
  paintBadges();
  cue('tap', { volume: 0.35 });
}

/** Refused, with the bin's answer, while the hand is full. */
function putDown() {
  const going = held;
  if (!going) return;
  if (carrying()) { nudgeCan(); return; }
  held = null;
  hideCursor();
  flyHome(going);
  paintCanAfterFlight();
  paintBadges();
  cue('tap', { volume: 0.22 });
}

/** A tool's resting place: the glyph, not the button, whose centre is on the
 *  label. Scale from the glyph's width, which the narrow layout changes. */
function slotSeat(id: ToolId): { x: number, y: number, scale: number } | null {
  const ico = slotFor(id)?.querySelector('.ico');
  if (!ico) return null;
  const box = ico.getBoundingClientRect();
  if (!box.width) return null;
  return {
    x: box.left + box.width / 2,
    y: box.top + box.height / 2,
    scale: box.width / CURSOR_PX,
  };
}

/** Flies home as its own node: on a swap the cursor already holds the new tool. */
function flyHome(id: ToolId) {
  const slot = slotFor(id);
  endStroke();
  if (!slot) return;
  // No flight under a finger (no tool was drawn), nor with motion off.
  if (touching || !moving()) { markSlot(id, false); return; }
  const seat = slotSeat(id);
  const ghost = toolSvg(id);
  ghost.className = 'clean-cursor is-ghost';
  ghost.style.setProperty('--clean-x', at.x.toFixed(1) + 'px');
  ghost.style.setProperty('--clean-y', at.y.toFixed(1) + 'px');
  document.body.append(ghost);
  if (seat) ghost.animate(
    [
      { transform: 'translate(0px, 0px) scale(1)' },
      {
        transform: `translate(${(seat.x - at.x).toFixed(1)}px, ${(seat.y - at.y).toFixed(1)}px)`
          + ` scale(${seat.scale.toFixed(3)})`,
      },
    ],
    { duration: TRAVEL_MS, easing: EASE, fill: 'forwards' },
  );
  later(() => {
    ghost.remove();
    markSlot(id, false);
  }, TRAVEL_MS);
}

/** Bring the held tool into the hand. Under a finger no tool is drawn, only the
 *  washer's gauge (clean.css, `.is-touch`): the finger is the tool. */
function showCursor(id: ToolId) {
  if (!cursor || !cursorUse || !vp) return;
  cursorUse.setAttribute('href', `assets/icons.svg#i-clean-${id}`);
  // The stylesheet shows the gauge for the washer only.
  cursor.dataset.tool = id;
  // Shifted so the working end, not the middle, is under the pointer.
  const tip = TIP[id];
  cursor.style.setProperty('--clean-tip-x', (((24 - tip.x) * CURSOR_PX) / 48).toFixed(1) + 'px');
  cursor.style.setProperty('--clean-tip-y', (((24 - tip.y) * CURSOR_PX) / 48).toFixed(1) + 'px');
  cursor.hidden = false;
  cursor.classList.remove('is-idle');
  // The whole page, so no arrow over the bars either; never under a finger
  // (byTouch() keeps this in step).
  document.documentElement.classList.toggle('is-clean-holding', !touching);
  paintLoad();
  if (touching) { moveCursor(at.x, at.y); return; }
  if (at.x < 0) {
    const box = vp.el.getBoundingClientRect();
    at = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }
  const seat = slotSeat(id);
  moveCursor(at.x, at.y);
  if (!seat || !moving()) return;
  cursor.animate(
    [
      {
        transform: `translate(${(seat.x - at.x).toFixed(1)}px, ${(seat.y - at.y).toFixed(1)}px)`
          + ` scale(${seat.scale.toFixed(3)})`,
      },
      { transform: 'translate(0px, 0px) scale(1)' },
    ],
    { duration: TRAVEL_MS, easing: EASE },
  );
}

function hideCursor() {
  document.documentElement.classList.remove('is-clean-holding');
  if (!cursor) return;
  cursor.hidden = true;
  cursor.classList.remove('is-idle');
  delete cursor.dataset.tool;
}

/** Each tool's working end in its 48 box (icons.svg): under the pointer, and
 *  the pivot for the tilt. */
const TIP: Record<ToolId, { x: number, y: number }> = {
  glove: { x: 22, y: 22 },
  washer: { x: 11.3, y: 5.6 },
  duster: { x: 17.5, y: 16 },
};

/** The side of .clean-cursor in clean.css. */
const CURSOR_PX = 64;

/** The host both the cursor and a homeward ghost are built from. */
function toolSvg(id: ToolId): HTMLElement {
  const host = div('clean-cursor');
  // The stylesheet picks the tool's pigment off this.
  host.dataset.tool = id;
  const svg = ns('svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('viewBox', '0 0 48 48');
  const use = ns('use');
  use.setAttribute('href', `assets/icons.svg#i-clean-${id}`);
  svg.append(use);
  host.append(svg);
  return host;
}

/** The tool drawn in place of the pointer, with a ring of its actual reach at
 *  this zoom. */
function buildCursor(): HTMLElement {
  const host = div('clean-cursor');
  host.hidden = true;
  const svg = ns('svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('viewBox', '0 0 48 48');
  cursorSpin = ns('g');
  cursorSpin.setAttribute('class', 'clean-spin');
  cursorUse = ns('use');
  loadG = ns('g');
  loadG.setAttribute('class', 'clean-load');
  // The load goes under the glove: only what sticks out past the fist shows.
  cursorSpin.append(loadG, cursorUse);
  svg.append(cursorSpin);
  host.append(svg);
  // Outside the SVG so the gauge does not tilt.
  const bar = div('clean-tank');
  tankFill = div('clean-tank-fill');
  bar.append(tankFill);
  host.append(bar);
  return host;
}

/** Where carried pieces sit in the glove's 48 box. */
const LOAD_SPOTS = [
  { x: 22, y: 25, r: -8 }, { x: 18, y: 22, r: 14 }, { x: 27, y: 22, r: -20 },
  { x: 21, y: 19, r: 26 }, { x: 25, y: 28, r: -32 },
];

/** The glove open and closed. Whole literals rather than a name built from
 *  parts, so tests/icons.test.js can see both are asked for. */
const GLOVE_OPEN = 'assets/icons.svg#i-clean-glove';
const GLOVE_SHUT = 'assets/icons.svg#i-clean-glove-held';

function paintLoad() {
  // The tray's glove closes too (the only one under a finger). Written on every
  // call, so a slot never keeps a fist after the hand is emptied.
  slotFor('glove')?.querySelector('use')
    ?.setAttribute('href', held === 'glove' && carried.length ? GLOVE_SHUT : GLOVE_OPEN);
  if (!loadG) return;
  loadG.replaceChildren();
  if (held !== 'glove') return;
  cursorUse?.setAttribute('href', carried.length ? GLOVE_SHUT : GLOVE_OPEN);
  carried.forEach((bit, i) => {
    const spot = LOAD_SPOTS[Math.min(i, LOAD_SPOTS.length - 1)]!;
    const seat = ns('g');
    seat.setAttribute('transform', `translate(${spot.x} ${spot.y}) rotate(${spot.r}) scale(0.62)`);
    seat.append(bit.node);
    sizeBit(bit.node, 1, 1);
    loadG!.append(seat);
  });
}

// ---- the pointer --------------------------------------------------------

/** What a press means, decided at pointerdown by what is held and what is under
 *  it, and never changed mid-gesture. */
function intent(e: PointerEvent, x: number, y: number): 'pan' | 'work' | 'drop' {
  if (e.button === 1 || spaceHeld) return 'pan';
  if (e.button !== 0) return 'pan';
  if (!held) return 'pan';
  if (underTool(x, y)) return 'work';
  if (held === 'glove' && carried.length && !nearCan(x, y)) return 'drop';
  return 'pan';
}

/** Hold Space to pan, fed from canvas/input.ts (the only keyboard listener). */
export function cleanSpace(down: boolean) {
  if (!on || spaceHeld === down) return;
  spaceHeld = down;
  // Space goes on with the opening, once a press: a held key repeats.
  if (intro) {
    if (down) intro.advance();
    return;
  }
  catcher?.classList.toggle('can-pan', down);
  cursor?.classList.toggle('is-faded', down);
}

/** Screen pixels of slack around a piece or crust. More for a finger: a miss
 *  pans the board, so too little reads as broken tools. */
const GRAB_SLACK = 10;
const GRAB_SLACK_TOUCH = 22;
const grabSlack = () => (touching ? GRAB_SLACK_TOUCH : GRAB_SLACK);

/** World pixels from a piece's middle, at size 1: half a leaf. */
const PIECE_HIT = 5 * BIT_UNIT;

/** Whether the pointer is *on* work for the held tool. On it, not within its
 *  reach, or nowhere between dirty cards could grab the board. */
function underTool(clientX: number, clientY: number): boolean {
  if (!vp || !held) return false;
  const w = vp.toWorld(clientX, clientY);
  const slack = grabSlack() / vp.zoom;
  // The duster keeps its reach: a sweep starts beside the strand.
  if (held === 'duster')
    return webs.some(web => nearCurve(w.x, -w.y, web) <= TUNING.reach.duster.radius);
  if (held === 'glove') {
    // A full glove is not over work, or a press over a pile does nothing.
    const room = (kind: MessKind) => handRoom(carried.map(c => c.kind), kind);
    const hit = (b: LiveBit) => PIECE_HIT * b.size + slack;
    if (loose.some(b => room(b.kind) && Math.hypot(b.x - w.x, b.y + w.y) <= hit(b))) return true;
    return cards.some(card => {
      const p = toCard(card, w.x, w.y);
      return card.debris.some(b => room(b.kind)
        && Math.hypot((b.x - p.u) * card.item.w, (b.y - p.v) * card.item.h) <= hit(b));
    });
  }
  // The jet: on a print on the bare floor, or on a card with crust left.
  const inside = (u: number, v: number, sw: number, sh: number) =>
    u >= -slack / sw && u <= 1 + slack / sw && v >= -slack / sh && v <= 1 + slack / sh;
  if (tracks.some(t => {
    if (t.fading || !t.field.left) return false;
    const p = toPrint(t, w.x, w.y);
    return inside(p.u, p.v, t.w, t.h);
  })) return true;
  return cards.some(card => {
    if (!card.fields.some(f => !f.fading && f.field.left && yieldsTo(f.kind, 'washer'))) return false;
    const p = toCard(card, w.x, w.y);
    return inside(p.u, p.v, card.item.w, card.item.h);
  });
}

function bindPointer(node: HTMLElement) {
  node.addEventListener('pointerdown', e => {
    // A primary press starts a gesture, so drop any pointer whose up never came:
    // left in the map it makes every later press a second finger. endStroke()
    // too, or a stale `panning` moves the board on a press that means work.
    if (e.isPrimary) { fingers.clear(); pinch = null; endStroke(); }
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    pointers = fingers.size;
    // Every pointer is captured, a pinch's second finger included, or its release
    // can land on #viewport and the map keeps it. The helper catches the throw
    // for a pointer that has already left.
    capturePointerSafely(node, e.pointerId);
    // Two fingers are the camera, steered here: canvas/input.ts never saw the first.
    if (pointers > 1) { endStroke(); last = null; pinch = null; return; }
    e.stopPropagation();
    e.preventDefault();
    byTouch(e);
    // The right button puts the tool down.
    if (e.button === 2) { putDown(); return; }
    last = { x: e.clientX, y: e.clientY };
    moveCursor(e.clientX, e.clientY);
    const want = intent(e, e.clientX, e.clientY);
    if (want === 'pan') { panning = true; node.classList.add('is-panning'); return; }
    if (want === 'drop') { dropHandful(e.clientX, e.clientY); return; }
    drawing = true;
    strokeAt = null;
    apply(e.clientX, e.clientY, true);
    strokeAt = { x: e.clientX, y: e.clientY };
  });

  node.addEventListener('pointermove', e => {
    // Only pointers seen going down, or a hover would be half a pinch.
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    byTouch(e);
    moveCursor(e.clientX, e.clientY);
    if (pointers > 1) { pinchTo(); return; }
    if (panning) { dragPan(e); return; }
    e.stopPropagation();
    // On hover the cursor says whether the tool has work here.
    if (!drawing) { cursor?.classList.toggle('is-idle', !!held && !underTool(e.clientX, e.clientY)); return; }
    // Coalesced points and the line between them, or a fast sweep leaves gaps.
    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];
    for (const p of events) strokeTo(p.clientX, p.clientY);
  });

}

/**
 * A pointer has left. Bound on the window, not the glass: a pinch's second
 * finger can be released onto #viewport, the glass's parent. Only pointers the
 * glass saw go down.
 */
function liftPointer(e: PointerEvent) {
  if (!on || !fingers.delete(e.pointerId)) return;
  pointers = fingers.size;
  // A span carried forward would jump the zoom.
  pinch = null;
  // The finger left over from a pinch carries on as a pan, as in canvas/input.ts.
  if (pointers === 1) {
    const [p] = [...fingers.values()];
    last = p ? { x: p.x, y: p.y } : null;
    panning = true;
    catcher?.classList.add('is-panning');
  }
  if (pointers === 0) { last = null; endStroke(); }
  // Guarded helper: Firefox says hasPointerCapture true, then throws on release.
  releasePointerSafely(catcher, e.pointerId);
}

/** Finger or mouse, per event. The page cursor is hidden only where a tool is
 *  drawn in its place, or a touchscreen laptop has no pointer at all. */
function byTouch(e: PointerEvent) {
  touching = e.pointerType === 'touch';
  cursor?.classList.toggle('is-touch', touching);
  if (held) document.documentElement.classList.toggle('is-clean-holding', !touching);
}

/** Two fingers pan and zoom, as canvas/input.ts's pinch does. The zoom lock
 *  applies (zoomAt refuses). */
function pinchTo() {
  if (!vp || fingers.size < 2) return;
  const [a, b] = [...fingers.values()];
  if (!a || !b) return;
  const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
  const x = (a.x + b.x) / 2;
  const y = (a.y + b.y) / 2;
  // The first move only seats the gesture.
  if (pinch) {
    vp.panByScreen(x - pinch.x, y - pinch.y);
    vp.zoomAt(x, y, dist / pinch.dist);
  }
  pinch = { dist, x, y };
}

/** Brush spacing as a share of the tool's radius; wider shows scalloped dabs. */
const SPACING = 0.15;

/** Most dabs per pointer event, for a pointer that jumped. Past it there is a
 *  gap, never wider spacing, which makes fast sweeps spotty. */
const MAX_DABS = 160;

/** Lay the tool along the line from the last point at constant spacing,
 *  carrying the leftover (`strokeLeft`) across events. */
function strokeTo(x: number, y: number) {
  const from = strokeAt;
  const tool = held;
  strokeAt = { x, y };
  if (!from || !tool) { strokeLeft = 0; apply(x, y, false); return; }
  const dx = x - from.x;
  const dy = y - from.y;
  const span = Math.hypot(dx, dy);
  if (span <= 0) return;
  // The jet's actual radius, which widens on a fast sweep.
  const reach = TUNING.reach[tool].radius
    * (tool === 'washer' ? jetShape(handSpeed).radius : 1);
  const step = Math.max(1.5, reach * (vp?.zoom ?? 1) * SPACING);
  const ux = dx / span;
  const uy = dy / span;
  let walk = strokeLeft;
  let laid = 0;
  while (walk <= span && laid < MAX_DABS) {
    apply(from.x + ux * walk, from.y + uy * walk, false);
    walk += step;
    laid++;
  }
  strokeLeft = Math.max(0, walk - span);
}

function endStroke() {
  // Only in a live session (stopClean() passes through). Not by tool: a swap
  // mid-stroke has already changed `held`, and only the jet leaves crusts waiting.
  if (drawing && on) settleWashed();
  drawing = false;
  panning = false;
  strokeAt = null;
  strokeLeft = 0;
  catcher?.classList.remove('is-panning');
  hiss?.stop();
  hiss = null;
}

/** On letting go, every crust and print past TUNING.clearAt finishes; vanishing
 *  under a running jet would take the work out of the hand. */
function settleWashed() {
  for (const card of cards)
    for (const f of card.fields)
      if (!f.fading && f.field.total && fieldClear(f.field)) dissolve(card, f);
  for (const t of tracks) if (!t.fading && fieldClear(t.field)) fadeTrack(t);
}

/** The same for a jet still running, past TUNING.holdAt, so a finished card
 *  does not wait for the release. Once a frame (tick), not once a dab. */
function settleHeld() {
  for (const card of cards)
    for (const f of card.fields)
      if (!f.fading && f.field.total && fieldClearHeld(f.field)) dissolve(card, f);
  for (const t of tracks) if (!t.fading && t.field.total && fieldClearHeld(t.field)) fadeTrack(t);
}

/** One-pointer pan; two fingers go to pinchTo(). */
function dragPan(e: PointerEvent) {
  if (!vp || !e.isPrimary) return;
  if (last) {
    vp.pan.x -= (e.clientX - last.x) / vp.zoom;
    vp.pan.y += (e.clientY - last.y) / vp.zoom;
    vp.apply();
  }
  last = { x: e.clientX, y: e.clientY };
}

/** Filtered noise per tool while working. Never highpass (plain sibilance);
 *  narrow filters lose power, hence the gains. */
const SOUND: Record<ToolId, { filterType: BiquadFilterType, filterFrequency: number, filterQ: number, gain: number }> = {
  // The jet's centre is swept by the tank (apply()).
  washer: { filterType: 'bandpass', filterFrequency: 1200, filterQ: 0.5, gain: 0.02 },
  duster: { filterType: 'bandpass', filterFrequency: 1900, filterQ: 0.85, gain: 0.02 },
  glove: { filterType: 'lowpass', filterFrequency: 620, filterQ: 0.9, gain: 0.05 },
};

/** The jet's bandpass sweep, empty tank to full; higher turns to sibilance. */
const JET_LOW = 560;
const JET_RANGE = 1350;

/** What every tool but the washer answers to: its own reach, its own bite. */
const ONE_SHAPE = { radius: 1, bite: 1 };

/** One touch of the tool at a screen point. */
function apply(clientX: number, clientY: number, press: boolean) {
  const tool = held;
  if (!vp || !tool || finishing) return;
  appliedAt = performance.now();
  const w = vp.toWorld(clientX, clientY);
  // Only the washer: a slow hand is a tight hard jet, a sweep a wide light one.
  const shape = tool === 'washer' ? jetShape(handSpeed) : ONE_SHAPE;
  const radius = TUNING.reach[tool].radius * shape.radius;
  let worked = 0;

  // Bite in fractions of a pass, so a weak jet is weaker rather than intermittent.
  const power = tool === 'washer' ? tankPower(tank) : 0;
  const bite = tool === 'washer' ? power * shape.bite : 0;

  for (const card of cards) {
    const p = toCard(card, w.x, w.y);
    // A margin in card space, so a stroke along the edge still bites.
    const rx = radius / card.item.w;
    const ry = radius / card.item.h;
    if (p.u < -rx || p.u > 1 + rx || p.v < -ry || p.v > 1 + ry) continue;
    worked += workCard(card, p.u, p.v, rx, ry, press, bite, clientX, clientY);
  }
  if (tool === 'glove') worked += scoopLoose(w.x, -w.y, radius);
  if (tool === 'duster') worked += sweepWebs(w.x, -w.y, radius);
  // The trail belongs to no card.
  if (tool === 'washer') worked += workTracks(w.x, w.y, radius, bite, false);

  // The hiss follows the work, and for the washer the tank too.
  if (drawing) {
    hiss ??= sustain(SOUND[tool]);
    if (tool === 'washer') {
      hiss?.level(power * (worked > 0 ? 1 : 0.12));
      hiss?.tone(JET_LOW + power * JET_RANGE);
    } else {
      // A brush in the air is faintly heard; a glove in the air is silent.
      hiss?.level(worked > 0 ? 1 : tool === 'duster' ? 0.12 : 0);
    }
  }
  if (worked) {
    lastBy = 'hand';
    // Counted once a frame in tick(): one event can be MAX_DABS of these.
    countOwed = true;
  }
}

/** World point to the card's 0..1 box, undoing rotation and lean (the lean is
 *  on the LiveCard, not the item). */
function toCard(card: LiveCard, wx: number, wy: number) {
  const item = card.item;
  const dx = wx - item.x;
  const dy = -wy - -item.y;
  const deg = item.rot - card.lean;
  if (!deg) return { u: dx / item.w + 0.5, v: dy / item.h + 0.5 };
  const a = (deg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return {
    u: (dx * cos - dy * sin) / item.w + 0.5,
    v: (dx * sin + dy * cos) / item.h + 0.5,
  };
}

/** toCard() inverted. */
function fromCard(card: LiveCard, u: number, v: number): { x: number, y: number } {
  const item = card.item;
  const px = (u - 0.5) * item.w;
  const py = (v - 0.5) * item.h;
  const deg = item.rot - card.lean;
  const a = (-deg * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const dx = deg ? px * cos - py * sin : px;
  const dy = deg ? px * sin + py * cos : py;
  return { x: item.x + dx, y: item.y - dy };
}

/** The card's lean in CSS degrees. A culled card that comes back is dealt a new
 *  one, so tick() re-reads it. The switches that straighten the board are
 *  mirrored here, not in clean.css. */
function leanOf(item: Item): number {
  const root = document.documentElement;
  if (root.dataset.snap !== undefined || root.dataset.noTilt !== undefined) return 0;
  return tiltOf(item.id) * tiltMax;
}

/** The dirt takes the live node's corner (it varies by type and size). Read
 *  once per card, since getComputedStyle flushes styles. */
function setRadius(card: LiveCard, known?: string) {
  if (card.rounded) return;
  const node = nodeFor(card.item.id);
  if (!node?.isConnected) return;
  card.box.style.borderRadius = known ?? getComputedStyle(node).borderRadius;
  card.rounded = true;
  card.gifs = !!node.querySelector('img[data-gif]');
  // Captured while the GIF is on screen and decoded.
  if (card.gifs) captureStills(node);
  card.heldNode = node;
  paintHeld(card);
}

/** A dirty card is drained of colour and its GIFs hold still (canvas/stills.ts's
 *  twin <img>, via clean.css). Every frame; writes only on a change. */
function paintHeld(card: LiveCard) {
  // A 1.2s transition, so it starts behind the black (showMess()).
  if (messHidden) return;
  const node = nodeFor(card.item.id) ?? null;
  if (!node?.isConnected) return;
  if (node !== card.heldNode) {
    // Remounted: a fresh node and GIF twin.
    card.heldNode = node;
    if (card.gifs) captureStills(node);
  }
  if (node.classList.contains('is-clean-held') === card.clean) node.classList.toggle('is-clean-held', !card.clean);
}

/** Written as `rotate`, since `transform` already carries item.rot. */
function setLean(card: LiveCard) {
  const want = leanOf(card.item);
  if (Math.abs(want - card.lean) < 0.001) return;
  card.lean = want;
  card.box.style.rotate = want.toFixed(3) + 'deg';
}

/** The crust under debris, which the jet cannot reach until the glove clears it.
 *  A predicate for stamp(), so mess.ts need not know about debris. */
function shieldOf(card: LiveCard): ((i: number) => boolean) | null {
  // Once a frame per card: the jet asks up to MAX_DABS times per event.
  if (card.shieldAt === tickAt) return card.shield;
  card.shieldAt = tickAt;
  card.shield = null;
  if (!card.debris.length) return null;
  const g = TUNING.grid;
  const under = new Uint8Array(g * g);
  for (const b of card.debris) {
    const r = SHADE_R * b.size;
    const x0 = Math.max(0, Math.floor((b.x - r) * g));
    const x1 = Math.min(g - 1, Math.ceil((b.x + r) * g));
    const y0 = Math.max(0, Math.floor((b.y - r) * g));
    const y1 = Math.min(g - 1, Math.ceil((b.y + r) * g));
    for (let iy = y0; iy <= y1; iy++)
      for (let ix = x0; ix <= x1; ix++)
        if (Math.hypot(b.x - (ix + 0.5) / g, b.y - (iy + 0.5) / g) <= r) under[iy * g + ix] = 1;
  }
  card.shield = (i: number) => under[i] === 1;
  return card.shield;
}

function workCard(
  card: LiveCard, u: number, v: number, rx: number, ry: number,
  press: boolean, bite: number, clientX: number, clientY: number,
): number {
  let worked = 0;

  if (held === 'washer') {
    // Water lands where you point it, dirt or no dirt.
    if (bite > 0) sheen(card, u, v, rx, ry);
    // What is lying over the grime: the debris on the card.
    const shield = shieldOf(card);
    // Not a copy: nothing in here takes a crust off the card - see below.
    for (const f of card.fields) {
      // A crust whose grid is all washed is still painted until the let-go
      // dissolves it, so the jet keeps erasing it - see workTracks().
      if (f.fading || !f.field.total || !f.painted) continue;
      const depth = Math.max(1, TUNING.depth[f.kind] ?? 1);
      if (bite > 0) {
        // Whether the cell under the nozzle is on its last pass. One lookup
        // rather than a scan of the grid: the crisp edge is wanted where the
        // jet is pointing, and that cell is where it is pointing. The grid
        // counts sub-units and the bite is in passes, hence the SUBS.
        const span = depth * SUBS;
        const lastPass = cellUnder(f.field, u, v) <= bite * SUBS;
        // Read over the whole disc, before the stamp removes it (wearOf()).
        const wear = wearOf(f.field, u, v, rx, ry, bite, span, shield);
        const took = stamp(f.field, u, v, rx, ry, bite, shield);
        eraseAlpha(f, u, v, rx, ry, wearShare(wear.before, wear.taken), lastPass);
        if (took) {
          fleck(clientX, clientY, f.kind, took);
          // Only where a pass finished cells.
          gleam(card, u, v, rx, ry);
          startRun(card, u, v, f.kind, took);
          // Darken the worked patch, only where a pass finished cells: on every
          // dab it built up into a permanent black streak.
          wetAlpha(f, u, v, rx, ry);
        }
        worked++;
      }
      // No dissolve here: settleWashed() does it on letting go.
    }
    // A piece the jet cannot lift still gets pushed about by it.
    skid(card, u, v, rx, ry);
  }

  if (held === 'glove') {
    for (const bit of card.debris.slice()) {
      if (Math.hypot((bit.x - u) * card.item.w, (bit.y - v) * card.item.h) > TUNING.reach.glove.radius) continue;
      if (!handRoom(carried.map(c => c.kind), bit.kind)) continue;
      // Stuck pieces: the glove only takes hold; peelStep() peels on the pull.
      if (peelFor(bit.kind)) {
        if (!bit.grab) {
          bit.grab = { x: clientX, y: clientY };
          cue('pick', { volume: 0.2 });
        }
        worked++;
        continue;
      }
      // Gum takes presses, not a sweep.
      if (bit.tough > 1) {
        if (!press) continue;
        bit.tough--;
        tug(bit, u, v);
        cue('pick', { volume: 0.25 });
        worked++;
        continue;
      }
      scoop(card, bit);
      worked++;
    }
  }

  if (!card.clean && cleanNow(card)) markClean(card);
  return worked;
}

/** Passes left on the cell under this point; 0 off the grid. */
function cellUnder(f: Field, u: number, v: number): number {
  const g = Math.round(Math.sqrt(f.cells.length));
  const ix = Math.floor(u * g);
  const iy = Math.floor(v * g);
  if (ix < 0 || iy < 0 || ix >= g || iy >= g) return 0;
  return f.cells[iy * g + ix]!;
}

/** For the counter and ending: a crust counts as wholly dirty until it is
 *  dissolving (`total`, not `left`). Not for the badge, whose arc would stall. */
const asState = ({ state }: LiveCard): CardState =>
  ({ ...state, fields: state.fields.map(f => (f.total ? { ...f, total: 1, left: 1 } : f)) });

/** cardClean(asState(c), webs) without building the state, for the per-touch
 *  callers. */
const cleanNow = (c: LiveCard) =>
  !c.debris.length && c.state.fields.every(f => !f.total) && !webs.some(w => webHolds(w, c.item.id));

function eraseAlpha(f: LiveField, u: number, v: number, rx: number, ry: number, share: number, crisp: boolean) {
  eraseAt(
    f.ctx,
    u * f.canvas.width, v * f.canvas.height,
    rx * f.canvas.width, ry * f.canvas.height,
    Math.min(1, share), rng, crisp,
  );
}

function wetAlpha(f: LiveField, u: number, v: number, rx: number, ry: number) {
  wetAt(
    f.ctx,
    u * f.canvas.width, v * f.canvas.height,
    rx * f.canvas.width, ry * f.canvas.height,
    0.06,
  );
}

/** The sheen, on its own canvas above the crust. */
function sheen(card: LiveCard, u: number, v: number, rx: number, ry: number) {
  unfold(card.wet, card.item);
  sheenAt(
    card.wetCtx,
    u * card.wet.width, v * card.wet.height,
    rx * card.wet.width, ry * card.wet.height,
  );
  // tick() writes the opacity from this, once a frame.
  card.wetAt = performance.now();
}

/** Gleam throttle: it paints on the slowly fading sheen canvas, so it
 *  accumulates, and dabs arrive up to MAX_DABS an event. */
const GLEAM_MS = 60;

/** The wet gleam at the front of the jet (drawn by art.ts). */
function gleam(card: LiveCard, u: number, v: number, rx: number, ry: number) {
  const now = performance.now();
  if (now - gleamAtMs < GLEAM_MS) return;
  gleamAtMs = now;
  const w = card.wet.width;
  const h = card.wet.height;
  const dx = at.x - speedFrom.x;
  const dy = at.y - speedFrom.y;
  const len = Math.hypot(dx, dy) || 1;
  gleamAt(
    card.wetCtx, u * w, v * h, Math.max(rx * w, ry * h),
    dx / len, dy / len,
  );
}

// ---- water running off --------------------------------------------------

/** Cells a stamp has to finish before water runs off. */
const RUN_CELLS = 3;
/** The least time between rivulets on a card; more reads as a pattern. */
const RUN_GAP_MS = 220;
/** Card heights a second. */
const RUN_FALL = 0.3;
/** How far below the card the parting drop falls, in world units. */
const DRIP_FALL = 22;
/** How long the canvas is kept after the last rivulet, and the fade at the end
 *  so the clear is never seen. */
const RUN_TAIL_MS = 2200;
const RUN_OUT_MS = 600;

/** A rivulet where the jet finished cells. Cosmetic. The trail is overlapping
 *  soft washes, faded by one destination-out fill over the canvas per frame. */
function startRun(card: LiveCard, u: number, v: number, kind: MessKind, took: number) {
  if (!moving() || took < RUN_CELLS) return;
  const now = performance.now();
  if (now - card.runAt < RUN_GAP_MS) return;
  // Half as many on the low tier.
  if (!richly() && rng() < 0.5) return;
  card.runAt = now;
  card.runTill = now + RUN_TAIL_MS;
  unfold(card.run, card.item);
  card.run.style.opacity = '1';
  card.runs.push({ x: u, y: v, drift: (rng() - 0.5) * 0.02, born: now, kind });
}

function drawRuns(card: LiveCard, dt: number, now: number) {
  if (!card.runs.length && !card.runTill) return;
  const ctx = card.runCtx;
  const w = card.run.width;
  const h = card.run.height;

  // One decay for the whole canvas, so a trail thins from its oldest end.
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.fillStyle = `rgba(0,0,0,${(1 - Math.exp((-2.6 * dt) / 1000)).toFixed(4)})`;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();

  const alive: Rivulet[] = [];
  for (const r of card.runs) {
    const t = (now - r.born) / 1000;
    // Fattest at the head, running out as it goes.
    const spent = Math.min(1, t / 2.4);
    const rad = (w / 300) * (3.2 - spent * 1.5);
    const fx = r.x;
    const fy = r.y;
    // A damped random walk, so nothing repeats.
    r.drift = r.drift * 0.94 + (rng() - 0.5) * 0.012;
    r.x += (r.drift * dt) / 1000;
    r.y += (RUN_FALL * dt) / 1000;

    // Sub-stepped by the radius, or a long frame leaves a chain of dots.
    const span = Math.hypot((r.x - fx) * w, (r.y - fy) * h);
    const steps = Math.max(1, Math.min(12, Math.ceil(span / (rad * 0.4))));
    for (let i = 1; i <= steps; i++) {
      const k = i / steps;
      runAt(
        ctx, (fx + (r.x - fx) * k) * w, (fy + (r.y - fy) * k) * h,
        rad, r.kind, i === steps, 1 - spent * 0.7,
        // It starts dirty and runs cleaner.
        1 - spent * 0.55,
      );
    }
    if (r.y >= 1) { drip(card, r); continue; }
    if (spent < 1) alive.push(r);
  }
  card.runs = alive;
  // Timed from the last rivulet gone, or the newest trail is cut at full
  // strength; then the layer fades before the clear.
  if (alive.length) card.runTill = now + RUN_TAIL_MS;
  const left = card.runTill - now;
  card.run.style.opacity = Math.min(1, Math.max(0, left / RUN_OUT_MS)).toFixed(3);
  if (left <= 0) {
    fold(card.run);
    card.run.style.opacity = '0';
    card.runTill = 0;
  }
}

/** The drop leaving the card, as a mist speck: the card's box clips it. */
function drip(card: LiveCard, r: Rivulet) {
  if (!vp || !moving()) return;
  const world = fromCard(card, r.x, 1);
  const seat = vp.toScreen(world.x, world.y);
  // Mostly water by now.
  const [wr, wg, wb] = washOf(r.kind, 0.45);
  const zoom = vp.zoom;
  motes.push({
    x: seat.x + vp.left, y: seat.y + vp.top,
    vx: 0, vy: (DRIP_FALL * zoom) / 0.6, sink: FALL,
    at: performance.now(), ms: 600,
    r: 2.2 * zoom,
    ...moteInk(wr, wg, wb, 0.5),
  });
}

// ---- the badge ----------------------------------------------------------

/** The badge, every frame: writes only on a change. The zoom cache is what was
 *  last written to this card, or a hidden badge comes back at the old size. */
function paintBadge(card: LiveCard, zoom: number) {
  const want = held
    ? toolWork(card.state, webs, held, { debris: card.debrisDealt, webs: card.websDealt })
    : null;
  if (held !== card.badgeTool) {
    card.badgeTool = held;
    card.badgeOwed = false;
  }
  // The bang stays while there is work; the check shows for CHECK_MS only.
  const now = performance.now();
  if (want && toolWanted(want)) card.badgeOwed = true;
  else if (want && card.badgeOwed) {
    card.badgeOwed = false;
    card.checkTill = now + CHECK_MS;
  }
  const state: BadgeState = !want ? ''
    : toolWanted(want) ? 'want'
    : now < card.checkTill ? 'done' : '';
  // Finer than 2 decimals is under half a pixel.
  const share = want ? Math.round(toolShare(want) * 100) / 100 : 0;

  if (state !== card.badgeState) {
    card.badgeState = state;
    card.ring.classList.toggle('is-up', state !== '');
    // Going away, keep the glyph: an un-drawing tick reads as work taken back.
    if (state !== '') {
      card.ring.classList.toggle('is-want', state === 'want');
      card.ring.classList.toggle('is-done', state === 'done');
    }
  }
  if (state === '') return;
  if (share !== card.badgeShare) {
    card.badgeShare = share;
    card.ringFg.setAttribute('stroke-dashoffset', (RING_LEN * (1 - share)).toFixed(2));
  }
  if (zoom !== card.badgeZoom) {
    card.badgeZoom = zoom;
    card.ring.style.transform = `scale(${(1 / zoom).toFixed(3)})`;
  }
}

/** Every badge at once, on a tool change. */
function paintBadges() {
  const zoom = vp?.zoom ?? 1;
  for (const card of cards) paintBadge(card, zoom);
}

function dissolve(card: LiveCard, f: LiveField) {
  if (f.fading) return;
  f.fading = true;
  card.state.fields = card.fields.filter(x => !x.fading).map(x => x.field);
  f.canvas.classList.add('clean-gone');
  later(() => {
    f.canvas.remove();
    const idx = card.fields.indexOf(f);
    if (idx >= 0) card.fields.splice(idx, 1);
    if (!card.clean && cardClean(asState(card), webs)) markClean(card);
    paintCount();
  }, LEAVE_MS);
}

// ---- the trail ----------------------------------------------------------

/** The jet over boot prints. `settle` fades a print as soon as it is clear (the
 *  robot); the hand waits for settleWashed(). */
function workTracks(wx: number, wy: number, radius: number, bite: number, settle: boolean): number {
  if (!tracks.length || bite <= 0) return 0;
  let worked = 0;
  for (const t of tracks.slice()) {
    // Not skipped when its grid is washed: paint is left until it fades.
    if (t.fading) continue;
    // From `rot`, not the transform: reading that back flushes layout.
    const p = toPrint(t, wx, wy);
    const rx = radius / t.w;
    const ry = radius / t.h;
    if (p.u < -rx || p.u > 1 + rx || p.v < -ry || p.v > 1 + ry) continue;
    // A print is one pass deep, so always the crisp erase.
    const wear = wearOf(t.field, p.u, p.v, rx, ry, bite, SUBS);
    const took = stamp(t.field, p.u, p.v, rx, ry, bite);
    eraseAt(
      t.ctx, p.u * t.canvas.width, p.v * t.canvas.height,
      rx * t.canvas.width, ry * t.canvas.height,
      Math.min(1, wearShare(wear.before, wear.taken)), rng, true,
    );
    if (took) worked++;
    if (settle && fieldClear(t.field)) fadeTrack(t);
  }
  if (worked) countOwed = true;
  return worked;
}

function fadeTrack(t: LiveTrack) {
  if (t.fading) return;
  t.fading = true;
  t.canvas.classList.add('clean-gone');
  later(() => {
    t.canvas.remove();
    const i = tracks.indexOf(t);
    if (i >= 0) tracks.splice(i, 1);
    paintCount();
  }, LEAVE_MS);
}

/** Prints still holding the board back. A fading one is already spoken for. */
const tracksLeft = () => tracks.filter(t => !t.fading).length;

// ---- the glove ----------------------------------------------------------

/** Pull the gum toward the hand and let it snap back (a CSS transition). */
function tug(bit: LiveBit, u: number, v: number) {
  const dx = (u - bit.x) * 100;
  const dy = (v - bit.y) * 100;
  const len = Math.hypot(dx, dy) || 1;
  bit.node.classList.add('clean-resist');
  placeBit(bit.node, bit.x * 100 + (dx / len) * 4, bit.y * 100 + (dy / len) * 4);
  later(() => {
    placeBit(bit.node, bit.x * 100, bit.y * 100);
    later(() => bit.node.classList.remove('clean-resist'), 320);
  }, 260);
}

/** The lift on taking hold, and the easing towards the hand. */
const PEEL_HINT = 0.14;
const PEEL_EASE_MS = 70;

/** Time constant of the settle back on letting go. */
const PEEL_BACK_MS = 130;

/** How far a full peel leans towards the glove, as a share of the distance. */
const PEEL_REACH = 0.2;

/** Once a frame. While the button is down the glove keeps its hold, and the
 *  peel is the furthest the hand has got from where it took it (peelAt(),
 *  art.ts). A full peel joins the hand; letting go eases it flat. */
function peelStep(dt: number) {
  if (!vp) return;
  const hand = vp.toWorld(at.x, at.y);
  const holding = drawing && held === 'glove';
  for (const card of cards) {
    for (const bit of card.debris.slice()) {
      const swipe = peelFor(bit.kind);
      if (!swipe) continue;
      if (!holding) bit.grab = null;
      if (!bit.grab && !bit.peel) continue;
      if (bit.grab) {
        // Taking hold lifts the free end a little, the hint to pull.
        const pulled = Math.min(1, Math.hypot(at.x - bit.grab.x, at.y - bit.grab.y) / swipe);
        const want = PEEL_HINT + (1 - PEEL_HINT) * pulled;
        // Eased, but exact at 1 or it would never arrive.
        bit.peel = want >= 1 ? 1 : Math.max(bit.peel, bit.peel + (want - bit.peel) * (1 - Math.exp(-dt / PEEL_EASE_MS)));
      } else {
        // Eased out: a fixed rate made a click's hint a flicker.
        bit.peel *= Math.exp(-dt / PEEL_BACK_MS);
        if (bit.peel < 0.01) bit.peel = 0;
      }
      // Two strips can finish on one frame; the one with no room stays at the brink.
      if (bit.peel >= 1 && !handRoom(carried.map(c => c.kind), bit.kind)) bit.peel = 0.99;
      if (bit.peel >= 1) {
        lastBy = 'hand';
        scoop(card, bit);
        // A peel finishes off the frame clock, not workCard().
        if (!card.clean && cardClean(asState(card), webs)) markClean(card);
        continue;
      }
      peelAt(bit.node, bit.peel);
      const p = toCard(card, hand.x, hand.y);
      const lean = bit.peel * PEEL_REACH;
      placeBit(bit.node, (bit.x + (p.u - bit.x) * lean) * 100, (bit.y + (p.v - bit.y) * lean) * 100);
    }
  }
}

/** The same node, re-parented into the hand. */
function scoop(card: LiveCard, bit: LiveBit) {
  const idx = card.debris.indexOf(bit);
  if (idx >= 0) card.debris.splice(idx, 1);
  takeIntoHand(bit);
}

function scoopLoose(wx: number, wy: number, radius: number): number {
  let took = 0;
  for (const bit of loose.slice()) {
    if (Math.hypot(bit.x - wx, bit.y - wy) > radius) continue;
    if (!handRoom(carried.map(c => c.kind), bit.kind)) continue;
    // No gum tugs: tipped-out gum is stuck to nothing.
    loose.splice(loose.indexOf(bit), 1);
    bit.host?.remove();
    bit.host = null;
    takeIntoHand(bit);
    took++;
  }
  return took;
}

function takeIntoHand(bit: LiveBit) {
  bit.node.classList.remove('clean-resist');
  bit.node.style.transform = '';
  // Flat again in the hand.
  if (bit.peel) peelAt(bit.node, 0);
  bit.peel = 0;
  bit.grab = null;
  carried.push(bit);
  paintLoad();
  cue('pick', { volume: 0.4 });
}

/** Tip the handful out: onto a card it is that card's debris again (which
 *  un-cleans it, silently), else it lies on the board and still counts. */
function dropHandful(clientX: number, clientY: number) {
  if (!vp || !carried.length) return;
  const w = vp.toWorld(clientX, clientY);
  const onto = cardAt(w.x, w.y);
  for (const bit of carried) {
    if (onto) {
      const p = toCard(onto, w.x, w.y);
      bit.x = Math.min(0.95, Math.max(0.05, p.u + (rng() - 0.5) * 0.12));
      bit.y = Math.min(0.95, Math.max(0.05, p.v + (rng() - 0.5) * 0.12));
      bit.tough = bit.kind === 'gum' ? TUNING.gumTugs : 1;
      onto.bits.append(bit.node);
      sizeOnCard(bit.node, onto.item);
      placeBit(bit.node, bit.x * 100, bit.y * 100);
      onto.debris.push(bit);
      // Or a card dealt fewer would show a full arc with a bang.
      onto.debrisDealt = Math.max(onto.debrisDealt, onto.debris.length);
      if (onto.clean) {
        onto.clean = false;
        onto.box.classList.remove('is-clean');
      }
    } else {
      bit.x = w.x + (rng() - 0.5) * 24;
      bit.y = -w.y + (rng() - 0.5) * 24;
      bit.tough = 1;
      layer?.append(looseHost(bit));
      loose.push(bit);
    }
  }
  carried = [];
  paintLoad();
  canGlow();
  cue('pick', { volume: 0.28 });
  paintCount();
}

/** A loose piece's own SVG; one sheet would have to be as big as the board. */
function looseHost(bit: LiveBit): SVGSVGElement {
  const host = ns('svg');
  host.setAttribute('class', 'clean-loose');
  host.setAttribute('viewBox', '0 0 100 100');
  host.setAttribute('preserveAspectRatio', 'none');
  host.style.left = (bit.x - 50) + 'px';
  host.style.top = (bit.y - 50) + 'px';
  host.append(bit.node);
  sizeBit(bit.node, BIT_UNIT, BIT_UNIT);
  placeBit(bit.node, 50, 50);
  bit.host = host;
  return host;
}

const cardAt = (wx: number, wy: number): LiveCard | null => {
  for (const card of cards) {
    const p = toCard(card, wx, wy);
    if (p.u >= 0 && p.u <= 1 && p.v >= 0 && p.v <= 1) return card;
  }
  return null;
};

/** The jet shoves debris, throttled or a held blast walks it off. */
function skid(card: LiveCard, u: number, v: number, rx: number, ry: number) {
  const now = performance.now();
  if (now - skidAt < 90) return;
  let moved = false;
  for (const bit of card.debris) {
    const dx = (bit.x - u) / rx;
    const dy = (bit.y - v) / ry;
    const d = Math.hypot(dx, dy);
    if (d > 1) continue;
    const len = Math.hypot(bit.x - u, bit.y - v) || 1e-4;
    bit.x = Math.min(0.95, Math.max(0.05, bit.x + ((bit.x - u) / len) * 0.035));
    bit.y = Math.min(0.95, Math.max(0.05, bit.y + ((bit.y - v) / len) * 0.035));
    placeBit(bit.node, bit.x * 100, bit.y * 100);
    moved = true;
  }
  if (moved) skidAt = now;
}

/** How long a finished card stays up. */
const WAKE_MS = 500;

/** A clean card does its hover lift (a class, so the whimsy tier decides how
 *  much; at Harsh none), and the dirt box with the pass of light goes too. */
function markClean(card: LiveCard) {
  card.clean = true;
  card.box.classList.add('is-clean');
  wake(card);
  cue('rise', { volume: 0.4 });
  paintCount();
}

function wake(card: LiveCard) {
  const node = document.querySelector<HTMLElement>(`.item[data-id="${CSS.escape(card.item.id)}"]`);
  node?.classList.add('is-woken');
  card.box.classList.add('is-woken');
  later(() => {
    node?.classList.remove('is-woken');
    card.box.classList.remove('is-woken');
  }, WAKE_MS);
}

// ---- the duster ---------------------------------------------------------

/** A sweep across any strand takes the whole web and frees all three cards. */
function sweepWebs(lx: number, ly: number, radius: number): number {
  if (!webs.length) return 0;
  let took = 0;
  for (const w of webs.slice()) {
    if (nearCurve(lx, ly, w) > radius) continue;
    webs.splice(webs.indexOf(w), 1);
    // The strand comes away along its length rather than fading.
    const len = w.node.getTotalLength?.() ?? 400;
    for (const path of [w.shade, w.node]) {
      if (!moving()) { path.remove(); continue; }
      path.style.strokeDasharray = String(len);
      path.animate(
        [{ strokeDashoffset: '0' }, { strokeDashoffset: String(len) }],
        { duration: LEAVE_MS, easing: EASE, fill: 'forwards' },
      );
      later(() => path.remove(), LEAVE_MS);
    }
    if (spider?.web === w) dropSpider();
    webMotes(w);
    cue('pick', { volume: 0.32 });
    took++;
    // Any of the three may have been waiting only on this.
    for (const c of cards) if (!c.clean && cardClean(asState(c), webs)) markClean(c);
  }
  return took;
}

/** A point on one strand, in the layer's coordinates: the curve art.ts draws. */
const curveAt = (g: WebLeg, t: number) => bend(g.ax, g.ay, g.bx, g.by, g.sag, t);

/** Distance to the nearest strand, by sampling each curve. */
function nearCurve(x: number, y: number, w: LiveWeb): number {
  let best = Infinity;
  for (const g of w.legs) {
    for (let i = 0; i <= 12; i++) {
      const p = curveAt(g, i / 12);
      best = Math.min(best, Math.hypot(p.x - x, p.y - y));
    }
  }
  return best;
}

// ---- the spider ---------------------------------------------------------
//
// One, on the biggest web; nothing depends on it.

/** Where along its strand it idles, and how far one scare moves it. */
const SPIDER_AT = 0.4;
const SPIDER_SCUTTLE = 0.14;

/** How near the hand scares it, in **world** pixels, so zoom does not matter. */
const SPIDER_NEAR = 60;

/** Scuttle in strand shares a second; walk in world pixels a second. */
const SPIDER_SLIP = 0.45;
const SPIDER_WALK = 90;

/** How far it comes down its thread when the web goes, and how long that takes. */
const SPIDER_DROP = 90;
const SPIDER_DROP_MS = 600;

/** How far under the strand it hangs, layer pixels. */
const SPIDER_UNDER = 3;

/** The sides only: buildWebs() adds radii after them for the hit test. */
const sidesOf = (w: LiveWeb) => w.legs.slice(0, WEB_SIDES.length);

function buildSpider() {
  if (!layer || !webs.length) return;
  // The web with the longest side, the likeliest to be walked up to.
  let best = webs[0]!;
  let span = -1;
  for (const w of webs) {
    for (const g of sidesOf(w)) {
      const len = Math.hypot(g.bx - g.ax, g.by - g.ay);
      if (len > span) { span = len; best = w; }
    }
  }
  // Its lowest strand, measured at the middle.
  const leg = sidesOf(best).reduce((low, g) => (curveAt(g, 0.5).y > curveAt(low, 0.5).y ? g : low));
  const node = spiderNode(rng);
  node.style.width = SPIDER_SIZE + 'px';
  node.style.height = SPIDER_SIZE + 'px';
  // With motion off it does not scuttle or drop.
  if (!moving()) node.classList.add('is-still');
  layer.append(node);
  spider = {
    node, web: best, leg,
    u: SPIDER_AT, toU: SPIDER_AT,
    phase: 'idle',
    x: 0, y: 0,
    anchorX: 0, anchorY: 0, dropAt: 0, thread: null,
    vx: 0, vy: 0,
  };
  stepSpider(0, performance.now());
}

/** The drawing faces `-y`. */
function placeSpider(s: LiveSpider, dx: number, dy: number) {
  const half = SPIDER_SIZE / 2;
  s.node.style.left = (s.x - half).toFixed(2) + 'px';
  s.node.style.top = (s.y - half).toFixed(2) + 'px';
  const deg = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
  // The inner group, so the shadow does not turn (spiderNode()).
  s.node.firstElementChild?.setAttribute('transform', `rotate(${deg.toFixed(1)})`);
}

function stepSpider(dt: number, now: number) {
  const s = spider;
  if (!s || !vp) return;

  if (s.phase === 'idle') {
    if (moving()) {
      const w = vp.toWorld(at.x, at.y);
      const px = w.x;
      const py = -w.y;
      // Only when the last scuttle is done, or a still hand pushes it for ever.
      if (s.u === s.toU && Math.hypot(px - s.x, py - s.y) < SPIDER_NEAR) {
        const ahead = curveAt(s.leg, Math.min(1, s.u + 0.05));
        const back = curveAt(s.leg, Math.max(0, s.u - 0.05));
        const away = Math.hypot(ahead.x - px, ahead.y - py) > Math.hypot(back.x - px, back.y - py) ? 1 : -1;
        // Not onto the ends, where the strand goes into a card.
        s.toU = Math.min(0.9, Math.max(0.1, s.u + away * SPIDER_SCUTTLE));
      }
      const step = (SPIDER_SLIP * dt) / 1000;
      s.u += Math.min(step, Math.max(-step, s.toU - s.u));
      if (Math.abs(s.toU - s.u) < 1e-4) s.u = s.toU;
    }
    const p = curveAt(s.leg, s.u);
    const ahead = curveAt(s.leg, Math.min(1, s.u + 0.02));
    const back = curveAt(s.leg, Math.max(0, s.u - 0.02));
    s.x = p.x;
    s.y = p.y + SPIDER_UNDER;
    s.node.classList.toggle('is-walking', s.u !== s.toU);
    placeSpider(s, ahead.x - back.x, ahead.y - back.y);
    return;
  }

  if (s.phase === 'drop') {
    const t = Math.min(1, (now - s.dropAt) / SPIDER_DROP_MS);
    const fall = SPIDER_DROP * (1 - (1 - t) * (1 - t));
    s.x = s.anchorX;
    s.y = s.anchorY + fall;
    if (s.thread) s.thread.style.height = fall.toFixed(1) + 'px';
    // Head down.
    placeSpider(s, 0, 1);
    if (t >= 1) letGo(s, vp);
    return;
  }

  s.x += (s.vx * dt) / 1000;
  s.y += (s.vy * dt) / 1000;
  placeSpider(s, s.vx, s.vy);
  // Gone once off screen (visibleRect() costs no layout).
  const box = vp.visibleRect(SPIDER_SIZE * 2);
  if (s.x < box.x0 || s.x > box.x1 || s.y < -box.y1 || s.y > -box.y0) takeSpider();
}

/** The web it was on has just been swept. */
function dropSpider() {
  const s = spider;
  if (!s || s.phase !== 'idle' || !layer) return;
  // With motion off it goes with the web.
  if (!moving()) { takeSpider(true); return; }
  s.phase = 'drop';
  s.anchorX = s.x;
  s.anchorY = s.y;
  s.dropAt = performance.now();
  // Not in the web sheet, which is being swept away.
  const thread = div('clean-thread');
  thread.style.left = s.anchorX.toFixed(2) + 'px';
  thread.style.top = s.anchorY.toFixed(2) + 'px';
  thread.style.height = '0px';
  layer.append(thread);
  s.thread = thread;
}

/** At the bottom of the drop: walk out by the nearest screen edge. */
function letGo(s: LiveSpider, view: Viewport) {
  s.thread?.remove();
  s.thread = null;
  s.phase = 'walk';
  s.node.classList.add('is-walking');
  const box = view.visibleRect();
  const ways = [
    { dx: -1, dy: 0, d: s.x - box.x0 },
    { dx: 1, dy: 0, d: box.x1 - s.x },
    { dx: 0, dy: -1, d: s.y + box.y1 },
    { dx: 0, dy: 1, d: -box.y0 - s.y },
  ];
  const out = ways.reduce((a, b) => (b.d < a.d ? b : a));
  s.vx = out.dx * SPIDER_WALK;
  s.vy = out.dy * SPIDER_WALK;
}

function takeSpider(fade = false) {
  const s = spider;
  if (!s) return;
  spider = null;
  s.thread?.remove();
  if (!fade) { s.node.remove(); return; }
  s.node.classList.add('clean-gone');
  later(() => s.node.remove(), LEAVE_MS);
}

// ---- the robot ----------------------------------------------------------
//
// The code typed again lets a robot vacuum loose: pieces, then webs, then a mop
// for grime and prints. A board it finishes gets a card of its own.

/** How long a full on-the-spot turn takes; fitting the mop is half of one. */
const ROBOT_SPIN_MS = 3000;

/** After a bump, no other edge turns it for this long. */
const ROBOT_GRACE_MS = 600;

/** How far out of the view it has to be before it is gone. */
const ROBOT_GONE = ROBOT_SIZE;

/** The dealt cards and a margin, layer coordinates. */
function roamBox() {
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const { box: b } of dealt) {
    x0 = Math.min(x0, b.x - b.w / 2); x1 = Math.max(x1, b.x + b.w / 2);
    y0 = Math.min(y0, -b.y - b.h / 2); y1 = Math.max(y1, -b.y + b.h / 2);
  }
  const m = TUNING.robot.margin;
  return { x0: x0 - m, y0: y0 - m, x1: x1 + m, y1: y1 + m };
}

/** The view, in layer coordinates. visibleRect() is world, and y-up. */
function viewBox(view: Viewport, grow = 0) {
  const r = view.visibleRect(grow);
  return { x0: r.x0, x1: r.x1, y0: -r.y1, y1: -r.y0 };
}

/** Where it may roam now: the dealt area cut to what is on screen, so it stays
 *  visible; the whole screen when the cards are off it. */
function roamNow(view: Viewport) {
  const area = roamBox();
  const seen = viewBox(view, -ROBOT_SIZE / 2);
  const box = {
    x0: Math.max(area.x0, seen.x0), y0: Math.max(area.y0, seen.y0),
    x1: Math.min(area.x1, seen.x1), y1: Math.min(area.y1, seen.y1),
  };
  return box.x1 - box.x0 >= ROBOT_SIZE * 2 && box.y1 - box.y0 >= ROBOT_SIZE * 2 ? box : seen;
}

/** The most robots; each costs frame time and a hum. */
const ROBOT_MOST = 12;

/** Another robot per code, sharing the work (claimed()). True when the code was
 *  taken, so its keys do nothing else. */
export function releaseRobot(): boolean {
  if (!on || finishing || !layer || !vp || !dealt.length) return false;
  if (robots.length >= ROBOT_MOST) return true;
  const area = roamNow(vp);
  const cx = (area.x0 + area.x1) / 2;
  const cy = (area.y0 + area.y1) / 2;
  const view = viewBox(vp);
  const r = ROBOT_SIZE / 2;
  const across = (lo: number, hi: number, v: number) => Math.min(hi, Math.max(lo, v));
  // In from a screen edge, pointing at the ground, which is on screen.
  const ways = [
    { x: view.x0 - r, y: across(view.y0, view.y1, cy), d: cx - view.x0 },
    { x: view.x1 + r, y: across(view.y0, view.y1, cy), d: view.x1 - cx },
    { x: across(view.x0, view.x1, cx), y: view.y0 - r, d: cy - view.y0 },
    { x: across(view.x0, view.x1, cx), y: view.y1 + r, d: view.y1 - cy },
  ];
  // The first from the nearest edge, the rest from any.
  const from = robots.length ? ways[Math.floor(rng() * ways.length)]! : ways.reduce((a, b) => (b.d < a.d ? b : a));
  const { host, body } = robotNode();
  host.style.width = ROBOT_BOX + 'px';
  host.style.height = ROBOT_BOX + 'px';
  layer.append(host);
  const s: LiveRobot = {
    node: host, body, x: from.x, y: from.y, heading: Math.atan2(cy - from.y, cx - from.x),
    phase: 'in', spin: 0, target: null, seekAt: 0, plan: null, mop: false, fitTill: 0,
    graceTill: 0, over: null,
    // A low rumble; quieter after the first.
    hum: sustain({ filterType: 'lowpass', filterFrequency: 170, filterQ: 0.8, gain: robots.length ? 0.03 : 0.07 }),
  };
  robots.push(s);
  placeRobot(s);
  return true;
}

function placeRobot(s: LiveRobot) {
  const half = ROBOT_BOX / 2;
  s.node.style.left = (s.x - half).toFixed(2) + 'px';
  s.node.style.top = (s.y - half).toFixed(2) + 'px';
  // The body only, so the box and its shadow stay upright.
  s.body.style.transform = `rotate(${((s.heading * 180) / Math.PI + 90).toFixed(1)}deg)`;
}

/** Whether a circle of its size at this point is inside the ground it roams. */
const inRoam = (x: number, y: number, box: ReturnType<typeof roamBox>) => {
  const r = ROBOT_SIZE / 2;
  return x - r >= box.x0 && x + r <= box.x1 && y - r >= box.y0 && y + r <= box.y1;
};

function stepRobots(dt: number, now: number) {
  // A copy: one driving off the screen at the ending takes itself out.
  for (const s of robots.slice()) stepRobot(s, dt, now);
}

function stepRobot(s: LiveRobot, dt: number, now: number) {
  if (!vp) return;
  const step = (TUNING.robot.speed * dt) / 1000;

  if (s.phase === 'work' && now - s.seekAt > TUNING.robot.seekMs) {
    s.seekAt = now;
    seekJob(s, now);
  }
  if (s.phase === 'fit' && now >= s.fitTill) s.phase = 'work';

  if (s.spin > 0) {
    // On the spot: a vacuum turning round does not also drive.
    const turn = Math.min(s.spin, ((Math.PI * 2) / ROBOT_SPIN_MS) * dt);
    s.heading += turn;
    s.spin -= turn;
  } else if (s.phase === 'fit') {
    // Nothing: it has stopped to have its mop put on.
  } else if (s.phase === 'in') {
    // Straight for the middle until inside the ground.
    const box = roamNow(vp);
    s.heading = Math.atan2((box.y0 + box.y1) / 2 - s.y, (box.x0 + box.x1) / 2 - s.x);
    s.x += Math.cos(s.heading) * step;
    s.y += Math.sin(s.heading) * step;
    s.over = cardAt(s.x, -s.y);
    if (inRoam(s.x, s.y, box)) s.phase = 'work';
  } else if (s.phase === 'work' && s.target) {
    // Arc toward the job and stop on it (a mop must sit on a patch). On a
    // mopping route the next waypoint is set at once.
    if (s.plan && s.plan.at < s.plan.path.length && Math.hypot(s.target.x - s.x, s.target.y - s.y) <= Math.max(3, step)) {
      s.plan.at++;
      const next = s.plan.path[s.plan.at];
      if (next) s.target = next;
      else s.plan = null;
    }
    const dx = s.target.x - s.x;
    const dy = s.target.y - s.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 1) {
      const want = Math.atan2(dy, dx);
      let off = want - s.heading;
      off = Math.atan2(Math.sin(off), Math.cos(off));
      const most = (TUNING.robot.steer * dt) / 1000;
      s.heading += Math.max(-most, Math.min(most, off));
      // Slower while turning, or it orbits a near target.
      const go = Math.min(dist, step * Math.max(0.15, Math.cos(off)));
      s.x += Math.cos(s.heading) * go;
      s.y += Math.sin(s.heading) * go;
    }
  } else if (s.phase === 'work') {
    // Nothing to do: wander the ground on screen, bumping off card edges.
    const box = roamNow(vp);
    let nx = s.x + Math.cos(s.heading) * step;
    let ny = s.y + Math.sin(s.heading) * step;
    if (!inRoam(s.x, s.y, box)) {
      // The camera left it outside: back to the middle.
      s.heading = Math.atan2((box.y0 + box.y1) / 2 - s.y, (box.x0 + box.x1) / 2 - s.x);
      s.x += Math.cos(s.heading) * step;
      s.y += Math.sin(s.heading) * step;
      s.over = cardAt(s.x, -s.y);
    } else if (!inRoam(nx, ny, box)) {
      // Turn until back on it; bounded so a tiny box cannot hang the frame.
      for (let i = 0; i < 12 && !inRoam(nx, ny, box); i++) {
        s.heading += robotTurn(rng);
        nx = s.x + Math.cos(s.heading) * step;
        ny = s.y + Math.sin(s.heading) * step;
      }
    } else {
      const under = cardAt(nx, -ny);
      if (under !== s.over && now > s.graceTill && rng() < TUNING.robot.bumpChance) {
        // A card's edge: bump and turn (bumpChance).
        s.heading += robotTurn(rng);
        s.graceTill = now + ROBOT_GRACE_MS;
      } else {
        s.x = nx;
        s.y = ny;
        if (under !== s.over) s.graceTill = now + ROBOT_GRACE_MS;
        s.over = under;
      }
    }
  } else {
    s.x += Math.cos(s.heading) * step;
    s.y += Math.sin(s.heading) * step;
  }
  placeRobot(s);

  // Louder near the middle of the view.
  const view = viewBox(vp);
  const reach = Math.hypot(view.x1 - view.x0, view.y1 - view.y0) / 2 || 1;
  const off = Math.hypot(s.x - (view.x0 + view.x1) / 2, s.y - (view.y0 + view.y1) / 2);
  s.hum?.level(Math.max(0, 1 - off / reach));

  if (s.phase === 'park') {
    const out = viewBox(vp, ROBOT_GONE);
    if (s.x < out.x0 || s.x > out.x1 || s.y < out.y0 || s.y > out.y1) takeRobot(s);
    return;
  }
  if (s.phase === 'in' || s.phase === 'fit') return;
  // Deals with what it is over, in order (robotJob()).
  let did = robotEat(s);
  const job = jobNow(s);
  if (job === 'sweep' && sweepWebs(s.x, s.y, TUNING.robot.radius)) did = true;
  if (s.mop && job === 'mop' && robotMop(s, dt)) did = true;
  if (!did) return;
  lastBy = 'robot';
  paintCount();
}

/** How much is left of each thing the robot does, and so what it does next. */
function jobNow(s: LiveRobot) {
  let debris = loose.length;
  let grime = tracksLeft();
  for (const card of cards) {
    debris += card.debris.length;
    for (const f of card.fields) if (!f.fading && f.field.left > 0) grime++;
  }
  return robotJob(debris, webs.length, grime, s.mop);
}

/**
 * Look for the nearest job of the kind it is on, and set off for it. On screen
 * first - it is a toy, and one that drove off after a piece at the far end of
 * the board while there was work in front of it would be a toy nobody saw -
 * and anywhere on the board after that, since it can finish the board alone.
 */
function seekJob(s: LiveRobot, now: number) {
  if (!vp) return;
  const job = jobNow(s);
  if (job === 'fit') {
    s.phase = 'fit';
    s.fitTill = now + TUNING.robot.fitMs;
    s.spin = Math.PI;
    s.target = null;
    s.mop = true;
    s.node.classList.add('has-mop');
    cue('rise', { volume: 0.3 });
    return;
  }
  const spots: RobotSpot[] = [];
  // Off the mop job (a handful tipped out), the route is dropped.
  if (job !== 'mop') s.plan = null;
  if (job === 'pick') {
    for (const bit of loose) spots.push({ x: bit.x, y: bit.y, of: bit });
    for (const card of cards) {
      for (const bit of card.debris) {
        const w = fromCard(card, bit.x, bit.y);
        spots.push({ x: w.x, y: -w.y, of: bit });
      }
    }
  } else if (job === 'sweep') {
    for (const w of webs) {
      for (const g of sidesOf(w)) {
        for (const t of [0.3, 0.5, 0.7]) spots.push({ ...curveAt(g, t), of: w });
      }
    }
  } else if (job === 'mop') {
    if (planMop(s)) return;
    dirtySpots(spots, s);
  }
  // Nothing unclaimed left: it wanders.
  const open = spots.filter(p => !claimed(s, p.of));
  if (!open.length) { s.target = null; return; }
  const seen = viewBox(vp);
  const onScreen = open.filter(p => p.x >= seen.x0 && p.x <= seen.x1 && p.y >= seen.y0 && p.y <= seen.y1);
  const pool = onScreen.length ? onScreen : open;
  let best = pool[0]!;
  let near = Infinity;
  for (const p of pool) {
    const d = Math.hypot(p.x - s.x, p.y - s.y);
    if (d < near) { near = d; best = p; }
  }
  s.target = best;
}

/** Whether another robot is after this thing or mopping this card. */
const claimed = (s: LiveRobot, of: RobotJobOf) =>
  robots.some(o => o !== s && (o.target?.of === of || o.plan?.card === of));

/** Whether a card still has grime on it for the mop. */
const grimy = (card: LiveCard) => card.fields.some(f => !f.fading && f.field.left > 0);

/** Mop card by card along a random pattern (spiral, rows, columns). False when
 *  no card needs it, which leaves the prints. */
function planMop(s: LiveRobot): boolean {
  if (s.plan && grimy(s.plan.card) && s.plan.at < s.plan.path.length) {
    s.target = s.plan.path[s.plan.at]!;
    return true;
  }
  s.plan = null;
  const grimed = cards.filter(grimy);
  if (!grimed.length || !vp) return false;
  const dirty = grimed.filter(c => !claimed(s, c));
  if (!dirty.length) return false;
  const seen = viewBox(vp);
  const centre = (c: LiveCard) => ({ x: c.item.x, y: -c.item.y });
  const shown = dirty.filter(c => {
    const p = centre(c);
    return p.x >= seen.x0 && p.x <= seen.x1 && p.y >= seen.y0 && p.y <= seen.y1;
  });
  const pool = shown.length ? shown : dirty;
  let card = pool[0]!;
  let near = Infinity;
  for (const c of pool) {
    const p = centre(c);
    const d = Math.hypot(p.x - s.x, p.y - s.y);
    if (d < near) { near = d; card = c; }
  }
  const { w, h } = card.item;
  const pattern = MOP_PATTERNS[Math.floor(rng() * MOP_PATTERNS.length)]!;
  const path = mopPath(pattern, w, h, TUNING.robot.mopLane, TUNING.robot.radius * MOP_INSET).map(p => {
    const at = fromCard(card, p.x / w, p.y / h);
    return { x: at.x, y: -at.y, of: card };
  });
  s.plan = { card, path, at: 0 };
  s.target = path[0]!;
  return true;
}

/** Every uncovered grime cell and print the mop could work, in layer
 *  coordinates; claimed ones are skipped early to save the walk. */
function dirtySpots(out: RobotSpot[], s: LiveRobot) {
  for (const card of cards) {
    if (claimed(s, card)) continue;
    const shield = shieldOf(card);
    for (const f of card.fields) {
      if (f.fading || !f.field.left) continue;
      const cells = f.field.cells;
      const g = Math.round(Math.sqrt(cells.length));
      for (let i = 0; i < cells.length; i++) {
        if (!cells[i] || shield?.(i)) continue;
        const w = fromCard(card, ((i % g) + 0.5) / g, (Math.floor(i / g) + 0.5) / g);
        out.push({ x: w.x, y: -w.y, of: card });
      }
    }
  }
  for (const t of tracks) {
    if (t.fading || !t.field.left || claimed(s, t)) continue;
    const cells = t.field.cells;
    const g = Math.round(Math.sqrt(cells.length));
    for (let i = 0; i < cells.length; i++) {
      if (!cells[i]) continue;
      const w = fromPrint(t, ((i % g) + 0.5) / g, (Math.floor(i / g) + 0.5) / g);
      out.push({ x: w.x, y: -w.y, of: t });
    }
  }
}

/** The jet's work at the mop's slow bite, with sheen but no flecks or rivulets. */
function robotMop(s: LiveRobot, dt: number): boolean {
  const radius = TUNING.robot.radius;
  const bite = (TUNING.robot.mopBite * dt) / 16.7;
  let worked = 0;
  for (const card of cards) {
    const p = toCard(card, s.x, -s.y);
    const rx = radius / card.item.w;
    const ry = radius / card.item.h;
    if (p.u < -rx || p.u > 1 + rx || p.v < -ry || p.v > 1 + ry) continue;
    sheen(card, p.u, p.v, rx, ry);
    const shield = shieldOf(card);
    for (const f of card.fields.slice()) {
      if (f.fading || !f.field.total || !f.field.left || !f.painted) continue;
      const span = Math.max(1, TUNING.depth[f.kind] ?? 1) * SUBS;
      const lastPass = cellUnder(f.field, p.u, p.v) <= bite * SUBS;
      const wear = wearOf(f.field, p.u, p.v, rx, ry, bite, span, shield);
      const took = stamp(f.field, p.u, p.v, rx, ry, bite, shield);
      eraseAlpha(f, p.u, p.v, rx, ry, wearShare(wear.before, wear.taken), lastPass);
      if (took) {
        wetAlpha(f, p.u, p.v, rx, ry);
        worked++;
      }
      if (fieldClear(f.field)) dissolve(card, f);
    }
    if (!card.clean && cleanNow(card)) markClean(card);
  }
  worked += workTracks(s.x, -s.y, radius, bite, true);
  return worked > 0;
}

/** Eat loose and card pieces under it, never what is in the glove. */
function robotEat(s: LiveRobot): boolean {
  const reach = TUNING.robot.radius;
  let ate = 0;
  for (const bit of loose.slice()) {
    if (Math.hypot(bit.x - s.x, bit.y - s.y) > reach) continue;
    loose.splice(loose.indexOf(bit), 1);
    const host = bit.host;
    bit.host = null;
    if (host) swallow(host, `translate(${(s.x - bit.x).toFixed(1)}px, ${(s.y - bit.y).toFixed(1)}px) scale(0.2)`);
    ate++;
  }
  for (const card of cards) {
    let took = false;
    for (const bit of card.debris.slice()) {
      const w = fromCard(card, bit.x, bit.y);
      if (Math.hypot(w.x - s.x, -w.y - s.y) > reach) continue;
      card.debris.splice(card.debris.indexOf(bit), 1);
      const p = toCard(card, s.x, -s.y);
      swallow(bit.node, `translate(${(p.u * 100).toFixed(2)}px, ${(p.v * 100).toFixed(2)}px) scale(0.2)`);
      took = true;
      ate++;
    }
    if (took && !card.clean && cardClean(asState(card), webs)) markClean(card);
  }
  if (!ate) return false;
  cue('pick', { volume: 0.22 });
  return true;
}

/** The picture only; the counting already dropped it. */
function swallow(node: Element, to: string) {
  node.animate([{ opacity: 1 }, { transform: to, opacity: 0 }], { duration: 200, easing: EASE, fill: 'forwards' });
  later(() => node.remove(), 200);
}

/** Off to the nearest edge of the screen and away, at the ending. */
function parkRobots() {
  if (!vp) return;
  const view = viewBox(vp);
  for (const s of robots) {
    if (s.phase === 'park') continue;
    s.phase = 'park';
    s.spin = 0;
    const ways = [
      { a: Math.PI, d: s.x - view.x0 },
      { a: 0, d: view.x1 - s.x },
      { a: -Math.PI / 2, d: s.y - view.y0 },
      { a: Math.PI / 2, d: view.y1 - s.y },
    ];
    s.heading = ways.reduce((a, b) => (b.d < a.d ? b : a)).a;
  }
}

function takeRobot(s: LiveRobot) {
  const i = robots.indexOf(s);
  if (i >= 0) robots.splice(i, 1);
  s.hum?.stop();
  s.node.remove();
}

// ---- the bin ------------------------------------------------------------

/** The bin shows only while the glove is held; the one place that decides. */
function paintCan() {
  const can = el('clean-can');
  if (!can) return;
  const want = on && !finishing && held === 'glove';
  if (can.classList.contains('is-shown') === want) return;
  // Not `hidden`, which cannot animate the bar's width; `inert` keeps the
  // zero-width button out of the tab order.
  can.classList.toggle('is-shown', want);
  can.toggleAttribute('inert', !want);
  if (!want) can.classList.remove('is-open', 'is-asking', 'is-hit');
}

/** After a flight, not during: the bin changes the bar's width, and the flight
 *  already measured its slot. */
function paintCanAfterFlight() {
  later(paintCan, TRAVEL_MS);
}

/** Whether the pointer is at the bin, near enough for it to answer. */
function nearCan(x: number, y: number): boolean {
  const can = el('clean-can');
  if (!can || !can.classList.contains('is-shown')) return false;
  const box = can.getBoundingClientRect();
  const dx = Math.max(box.left - x, 0, x - box.right);
  const dy = Math.max(box.top - y, 0, y - box.bottom);
  return Math.hypot(dx, dy) <= CAN_NEAR;
}

/** The lid opens while a loaded hand is near the bin. */
function canGlow() {
  const can = el('clean-can');
  if (!can || can.classList.contains('is-asking')) return;
  can.classList.toggle('is-open', carrying() && nearCan(at.x, at.y));
}

/** Said when a full hand tries to put the tool down or swap it. */
function nudgeCan() {
  const can = el('clean-can');
  if (!can) return;
  can.classList.add('is-open', 'is-asking');
  later(() => {
    can.classList.remove('is-asking');
    canGlow();
  }, 1000);
}

/** Empty the glove into the bin, one piece after another. */
function emptyHand() {
  const can = el('clean-can');
  if (!can) return;
  if (!carrying()) { nudgeCan(); return; }
  can.classList.add('is-open');
  const box = can.getBoundingClientRect();
  const to = { x: box.left + box.width / 2, y: box.top + box.height * 0.42 };

  const going = carried;
  carried = [];
  // Binning the last handful is finishing the board, and it is the hand's.
  lastBy = 'hand';
  paintLoad();
  going.forEach((bit, i) => {
    later(() => {
      tossIn(bit.node, to);
      can.classList.add('is-hit');
      later(() => can.classList.remove('is-hit'), 160);
      // Slightly different volumes, so five pieces are five sounds.
      cue('pick', { volume: 0.3 - i * 0.02 });
    }, i * 70);
  });

  later(() => {
    can.classList.remove('is-open');
    paintCount();
  }, going.length * 70 + LEAVE_MS);
}

/** A piece's arc into the bin, in screen coordinates. */
function tossIn(node: SVGGElement, to: { x: number, y: number }) {
  // Held still, the piece is simply in the bin: its end state is gone.
  if (!moving()) return;
  const host = ns('svg');
  host.setAttribute('class', 'clean-fly');
  host.setAttribute('viewBox', '0 0 48 48');
  const seat = ns('g');
  seat.setAttribute('transform', 'translate(24 24) scale(0.62)');
  seat.append(node);
  host.append(seat);
  host.style.left = at.x.toFixed(1) + 'px';
  host.style.top = at.y.toFixed(1) + 'px';
  document.body.append(host);
  const dx = to.x - at.x;
  const dy = to.y - at.y;
  host.animate(
    [
      { transform: 'translate(-50%, -50%) rotate(0deg)' },
      {
        transform: `translate(${(dx * 0.5).toFixed(1)}px, ${(dy * 0.5 - 46).toFixed(1)}px)`
          + ' translate(-50%, -50%) rotate(140deg)',
        offset: 0.55,
      },
      {
        transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px)`
          + ' translate(-50%, -50%) rotate(300deg) scale(0.5)',
        opacity: 0.2,
      },
    ],
    { duration: LEAVE_MS, easing: EASE, fill: 'forwards' },
  );
  later(() => host.remove(), LEAVE_MS);
}

// ---- the clock ----------------------------------------------------------

/** Hand speed in world units a second, sampled once a frame (coalesced events
 *  share a timestamp) and smoothed over `jetSmoothMs`. */
function sampleSpeed(dt: number) {
  const dx = at.x - speedFrom.x;
  const dy = at.y - speedFrom.y;
  speedFrom = { x: at.x, y: at.y };
  const raw = dt > 0 ? (Math.hypot(dx, dy) / (vp?.zoom ?? 1)) / (dt / 1000) : 0;
  handSpeed += (raw - handSpeed) * (1 - Math.exp(-dt / TUNING.jetSmoothMs));
}

/** Screen speed for full lift, and how fast the lift follows. */
const LIFT_FULL = 900;
const LIFT_MS = 200;

/** A fast tool lifts and its shadow spreads (clean.css reads --clean-lift).
 *  Screen speed, unlike the jet: it is the tool on the glass. */
function paintLift(dt: number) {
  if (!cursor) return;
  const want = Math.min(1, (handSpeed * (vp?.zoom ?? 1)) / LIFT_FULL);
  raised += (want - raised) * (1 - Math.exp(-dt / LIFT_MS));
  const shown = Math.round(raised * 100) / 100;
  if (shown === raisedShown) return;
  raisedShown = shown;
  cursor.style.setProperty('--clean-lift', shown.toFixed(2));
}

function tick() {
  if (!on) return;
  raf = requestAnimationFrame(tick);
  const now = performance.now();
  const dt = tickAt ? Math.min(100, now - tickAt) : 16;
  tickAt = now;
  // Not until the black is solid, or a crust is watched landing.
  if (!messHidden && pending.length) drainPaint();
  sampleSpeed(dt);
  paintLift(dt);

  // A held tool works on when the hand stops, since no pointermove arrives.
  if (drawing && held && now - appliedAt > FRAME_MS) apply(at.x, at.y, false);
  // After that touch, so a still glove has its hold before the peel asks.
  peelStep(dt);

  // Tank and mist run on this clock, not the stroke's (puff()).
  if (held === 'washer') {
    tank = tankStep(tank, dt, drawing);
    const power = tankPower(tank);
    if (drawing && power > 0) puff(power, jetShape(handSpeed).radius);
    if (drawing) settleHeld();
  }
  paintGauge();
  if (countOwed) {
    countOwed = false;
    paintCount();
  }

  // One corner a frame (each is a style flush), and only of a mounted card, or
  // one never shown starves the rest.
  const square = cards.find(c => !c.rounded && nodeFor(c.item.id)?.isConnected);
  if (square) setRadius(square);

  const zoom = vp?.zoom ?? 1;
  for (const card of cards) {
    // Re-read: a remounted card has a new lean. No style flush (leanOf()).
    setLean(card);
    drawRuns(card, dt, now);
    if (card.wetAt) {
      // Decayed every frame, so each patch fades on its own age.
      const ctx = card.wetCtx;
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      ctx.fillStyle = `rgba(0,0,0,${(1 - Math.exp((-3.9 * dt) / SHEEN_MS)).toFixed(4)})`;
      ctx.fillRect(0, 0, card.wet.width, card.wet.height);
      ctx.restore();
      // The decay never ends, so the element fades out before the clear.
      const age = now - card.wetAt;
      const out = Math.min(1, Math.max(0, (SHEEN_MS - age) / SHEEN_OUT_MS));
      card.wet.style.opacity = (out * SHEEN_PEAK).toFixed(3);
      if (age > SHEEN_MS) {
        fold(card.wet);
        card.wet.style.opacity = '0';
        card.wetAt = 0;
      }
    }
    paintBadge(card, zoom);
    paintHeld(card);
  }
  stepSpider(dt, now);
  stepRobots(dt, now);
  drawMist(now);
}

/** The washer's gauge: the level as a number, scaled by the stylesheet (the
 *  compositor's work), which picks the axis for cursor or finger. */
function paintGauge() {
  if (!tankFill || !cursor) return;
  const level = Math.round((held === 'washer' ? tank.level : 1) * 1000) / 1000;
  // Full and idle it fades (clean.css). Outside the memo: the level does not
  // change when the trigger comes up.
  cursor.classList.toggle('is-tank-full', held === 'washer' && !drawing && level >= 1);
  if (level === gaugeShown) return;
  gaugeShown = level;
  tankFill.style.setProperty('--clean-tank', level.toFixed(3));
}

// ---- mist and flecks ----------------------------------------------------

function buildMist(): HTMLCanvasElement {
  mist = makeEl('canvas', 'clean-mist');
  mistCtx = mist.getContext('2d');
  return mist;
}

/** `motion`, not `grain`: these are moving things. Particles halve without it. */
const richly = () => quality.motion;

/** Mist lifetime. Puffed per frame at the nozzle, not from apply(), whose many
 *  dabs per event would draw a solid ribbon. */
const PUFF_MS = 320;

/** What spray and grime fall at, in screen pixels a second squared. */
const FALL = 180;

/** Pale dust rising off the strands of a swept web. */
function webMotes(w: LiveWeb) {
  if (!vp) return;
  const now = performance.now();
  const n = Math.round((6 + rng() * 4) * (richly() ? 1 : 0.5));
  const sides = sidesOf(w);
  for (let i = 0; i < n; i++) {
    const p = curveAt(sides[Math.floor(rng() * sides.length)]!, rng());
    // Layer to client coordinates; drawMist() takes the offset back off.
    const s = vp.toScreen(p.x, -p.y);
    motes.push({
      x: s.x + vp.left, y: s.y + vp.top,
      vx: (rng() - 0.5) * 36, vy: -10 - rng() * 22, sink: -4,
      at: now, ms: 1400 * (0.8 + rng() * 0.4),
      r: 1 + rng() * 0.5,
      ...moteInk(250, 246, 235, 0.6),
    });
  }
}

function puff(power: number, spread = 1) {
  const n = richly() ? 2 : 1;
  for (let i = 0; i < n; i++) {
    // Thrown back off the surface, with an upward bias.
    const a = rng() * Math.PI * 2;
    const s = (18 + rng() * 34) * (0.5 + power * 0.5) * spread;
    motes.push({
      // `spread` is the stamp's radius multiplier: the mist shows the jet's width.
      x: at.x + (rng() - 0.5) * 8 * spread, y: at.y + (rng() - 0.5) * 8 * spread,
      vx: Math.cos(a) * s, vy: Math.sin(a) * s - 26, sink: FALL,
      at: performance.now(), ms: PUFF_MS * (0.7 + rng() * 0.6),
      r: (1.6 + rng() * 2.4) * spread,
      // Clean water; the flecks carry the dirt's colour.
      ...moteInk(...waterInk(), 0.34),
    });
  }
}

/** Throttle for grime bursts: the work arrives per dab. */
const FLECK_MS = 70;

function fleck(x: number, y: number, kind: MessKind, took: number) {
  const now = performance.now();
  if (now - fleckAt < FLECK_MS) return;
  fleckAt = now;
  const n = Math.min(richly() ? 4 : 2, took);
  // Mostly dirt.
  const [fr, fg, fb] = washOf(kind, 0.85);
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2;
    const s = 50 + rng() * 120;
    motes.push({
      x, y,
      vx: Math.cos(a) * s, vy: Math.sin(a) * s - 60, sink: FALL,
      at: now, ms: 320 + rng() * 240,
      r: 1.1 + rng() * 1.8,
      ...moteInk(fr, fg, fb, 0.8),
    });
  }
}

function drawMist(now: number) {
  if (!mist || !mistCtx || !catcher) return;
  // The observed box, never a layout read - see catchBox.
  const { w, h } = catchBox;
  const box = catchBox;
  if (!w || !h) return;
  // Resizing clears it.
  if (mist.width !== w || mist.height !== h) { mist.width = w; mist.height = h; mistInk = false; }
  // Cleared only with ink on it: clearing uploads the whole canvas every frame.
  if (mistInk) mistCtx.clearRect(0, 0, w, h);
  mistInk = motes.length > 0;
  if (!motes.length) return;
  const alive: Mote[] = [];
  for (const m of motes) {
    const t = (now - m.at) / m.ms;
    if (t >= 1) continue;
    alive.push(m);
    const age = (now - m.at) / 1000;
    const x = m.x - box.left + m.vx * age;
    const y = m.y - box.top + m.vy * age + m.sink * age * age;
    const r = m.r * (1 + t);
    mistCtx.globalAlpha = (1 - t) * 0.9;
    // Soft-edged: flat discs read as soap bubbles.
    const grad = mistCtx.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, m.fill);
    grad.addColorStop(0.45, m.fade);
    grad.addColorStop(1, m.gone);
    mistCtx.fillStyle = grad;
    mistCtx.beginPath();
    mistCtx.arc(x, y, r, 0, Math.PI * 2);
    mistCtx.fill();
  }
  mistCtx.globalAlpha = 1;
  motes = alive;
}

// ---- the cursor ---------------------------------------------------------

function moveCursor(x: number, y: number) {
  const dx = x - at.x;
  at = { x, y };
  if (!cursor) return;
  cursor.style.setProperty('--clean-x', x.toFixed(1) + 'px');
  cursor.style.setProperty('--clean-y', y.toFixed(1) + 'px');
  // A tilt with sideways speed, eased by the stylesheet.
  tilt = Math.max(-11, Math.min(11, tilt * 0.6 + dx * 0.22));
  const pivot = held ? TIP[held] : { x: 24, y: 24 };
  cursorSpin?.setAttribute('transform', `rotate(${tilt.toFixed(1)} ${pivot.x} ${pivot.y})`);
  // Only when carrying: the bin's rectangle is a layout read.
  if (carrying()) canGlow();
}

// ---- the bar ------------------------------------------------------------

let bar: HTMLElement | null = null;
/** The count and the ✕, in the opposite corner. Same handler, same data-clean. */
let topBar: HTMLElement | null = null;

function onBarClick(e: MouseEvent) {
  // Element, not HTMLElement: presses land on the button's <svg>.
  const target = e.target;
  if (!(target instanceof Element)) return;
  const btn = target.closest<HTMLElement>('[data-clean]');
  const what = btn?.dataset.clean;
  if (!what) return;
  // At the ending the ✕ is Done.
  if (what === 'close') { if (finishing) stopClean(); else askLeave(true); return; }
  if (what === 'stay') { askLeave(false); return; }
  if (what === 'leave') { stopClean(); return; }
  if (what === 'can') { emptyHand(); return; }
  const tool = TOOLS.find(t => t.id === what);
  if (tool) lift(tool.id);
}

function wireBar() {
  bar = el('clean-bar');
  topBar = el('clean-top');
  topBar?.addEventListener('click', onBarClick);
  if (!bar) return;
  bar.addEventListener('click', onBarClick);
  // Tells lift() early whether this is a finger.
  for (const node of [bar, el('corner')]) node?.addEventListener('pointerdown', byTouch);
}

function showBar(want: boolean) {
  if (topBar) topBar.hidden = !want;
  // The zoom cluster stays (clean.css): without it a phone cannot zoom.
  document.documentElement.classList.toggle('is-clean-chrome', want);
  if (!bar) return;
  bar.hidden = !want;
  askLeave(false);
  el('clean-end')?.toggleAttribute('hidden', true);
  // finish() hides the tools; unhide them or the next run has an empty tray.
  el('clean-tools')?.toggleAttribute('hidden', false);
  for (const { id } of TOOLS) {
    const slot = slotFor(id);
    if (!slot) continue;
    markSlot(id, false);
    // No cobwebs, no duster.
    slot.hidden = want && id === 'duster' && !webs.length;
  }
  paintLoad();
  paintCan();
}

/** The ✕ asks before leaving, in its own place; picking a tool answers too. */
function askLeave(want: boolean) {
  const x = topBar?.querySelector<HTMLElement>('.clean-x');
  const ask = el('clean-confirm');
  // Move focus only if it was here: a focused button eats Space, the pan key.
  const focused = document.activeElement;
  const fromX = !!x && focused === x;
  const fromAsk = !!ask && !!focused && ask.contains(focused);
  ask?.toggleAttribute('hidden', !want);
  x?.toggleAttribute('hidden', want);
  // For the zoom pill (clean.css). A class: :has() on :root restyled the page
  // on every DOM change, 45ms on a Galaxy S10.
  document.documentElement.classList.toggle('is-clean-asking', want);
  if (want && fromX) ask?.querySelector<HTMLElement>('[data-clean="stay"]')?.focus();
  if (!want && fromAsk) x?.focus();
}

const asking = () => el('clean-confirm')?.hidden === false;

/** Escape: already asked, leave; holding, put down (or the bin answers);
 *  empty-handed, ask. True whenever the mode is up. */
export function cleanEscape(): boolean {
  if (!on) return false;
  // Past the opening, not out of the mode: a second Escape asks to leave.
  if (intro) { intro.skip(); return true; }
  if (finishing) { stopClean(); return true; }
  if (asking()) { stopClean(); return true; }
  if (held) {
    if (carrying()) nudgeCan();
    else putDown();
    return true;
  }
  askLeave(true);
  return true;
}

/** Digits pick a tool; called from canvas/input.ts. */
export function cleanKey(key: string): boolean {
  if (!on) return false;
  // Enter goes on with the opening; nothing else reaches a board still dark.
  if (intro) {
    if (key === 'Enter') intro.advance();
    return true;
  }
  const n = Number(key);
  if (!Number.isInteger(n) || n < 1 || n > TOOLS.length) return false;
  lift(TOOLS[n - 1]!.id);
  return true;
}

/** Cards finished (grime, debris and webs gone) out of cards dealt. */
function paintCount() {
  const score = tally(cards.map(asState), webs, loose.length, carrying(), tracksLeft());
  const out = el('clean-count');
  // Rebuilt only on change: the node is aria-live.
  const said = `${score.clean} of ${score.total}`;
  if (out && out.textContent !== said) {
    const part = (cls: string, text: string) => {
      const s = makeEl('span', cls);
      s.textContent = text;
      return s;
    };
    out.replaceChildren(part('count-n', String(score.clean)), ' ', part('count-of', 'of'), ' ', part('count-n', String(score.total)));
  }
  if (score.done && !finishing) finish();
}

// ---- the ending ---------------------------------------------------------

/** The mode stays open so the clean board can be looked at; Done or Escape leave. */
function finish() {
  finishing = true;
  endStroke();
  if (held) { flyHome(held); held = null; hideCursor(); }
  parkRobots();
  cue('done');
  document.documentElement.classList.add('is-clean-done');
  // The card is dealt on the way out (dealCard()).
  paintCanAfterFlight();
  el('clean-tools')?.toggleAttribute('hidden', true);
  // Puts the ✕ back if the robot finished while the question was up.
  askLeave(false);
  el('clean-end')?.toggleAttribute('hidden', false);
  later(() => cue('sweep', { volume: 0.6 }), 700);
}

/** The card's top grime colour when dealt; debris only counts as dust film. */
function dealtColour(card: LiveCard): string {
  const top = card.fields[card.fields.length - 1];
  return fleckColour(top ? top.kind : 'film');
}

/** How long the card takes to appear, then to fall onto the board. */
const CARD_IN_MS = 220;
const CARD_FALL_MS = 420;

/**
 * The Spotless card (canvas/spotless.ts), added to the board on the way out as
 * an ordinary, undoable card. What it shows is written into it now, since the
 * mode's colours will be gone. The fall is a copy on the body, landing on the
 * real card, which is hidden until then.
 */
function dealCard() {
  if (!vp || !dealt.length) return;
  const f = SPOTLESS_FRAME;
  const two = (n: number) => Math.round(n * 100) / 100;
  const before = thumbLayout(dealt.map(d => d.box), f.w, f.h, f.pad)
    .map((t, i) => [two(t.x), two(t.y), two(t.w), two(t.h), dealt[i]!.colour]);
  const size = defaultSize('card');
  const meta: Record<string, unknown> = { before, cards: dealt.length };
  if (lastBy === 'robot') meta.by = 'robot';
  const [item] = addItems([{
    type: 'card',
    name: 'Spotless',
    x: vp.pan.x, y: vp.pan.y, w: size.w, h: size.h,
    meta,
  }], 'Add spotless card');
  if (!item || !moving()) return;

  const real = nodeFor(item.id);
  const copy = div('clean-drop');
  copy.append(buildSpotlessCard(item));
  copy.style.left = (vp.left + vp.cx).toFixed(1) + 'px';
  copy.style.top = (vp.top + vp.cy).toFixed(1) + 'px';
  copy.style.width = size.w + 'px';
  copy.style.height = size.h + 'px';
  document.body.append(copy);
  real?.classList.add('is-clean-arriving');
  // Held aloft bigger, with a long soft shadow, then down.
  const land = vp.zoom;
  const aloft = Math.max(1.1, land * 1.3);
  const place = (s: number, lift: number) =>
    `translate(-50%, -50%) translateY(${(-lift).toFixed(1)}px) scale(${s.toFixed(3)})`;
  const high = 'drop-shadow(0 22px 26px rgb(30 26 20 / 0.34))';
  const low = 'drop-shadow(0 1px 2px rgb(30 26 20 / 0.3))';
  const fall = copy.animate([
    { transform: place(aloft, 26), opacity: 0, filter: high, easing: EASE },
    { transform: place(aloft, 26), opacity: 1, filter: high, easing: 'cubic-bezier(0.5, 0, 0.75, 0)',
      offset: CARD_IN_MS / (CARD_IN_MS + CARD_FALL_MS) },
    { transform: place(land, 0), opacity: 1, filter: low },
  ], { duration: CARD_IN_MS + CARD_FALL_MS, fill: 'forwards' });
  // Not a session timer: this outlives the mode.
  void fall.finished.catch(() => null).then(() => {
    real?.classList.remove('is-clean-arriving');
    copy.remove();
  });
}

/** The song's name on the board; the file has no title tag. */
const SONG_NAME = 'Spotless.opus';

/** A press still fetching. A second one before it lands would deal two. */
let songDealing = false;

/** The Spotless card's button: the music as an audio card under it, imported
 *  like a drop. One per board, found by its bytes; asked again, it is selected.
 *  Works long after the mode has gone. */
export async function dealSong(id: string) {
  const card = byId(id);
  if (!card || songDealing) return;
  songDealing = true;
  try {
    const res = await fetch(MUSIC);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const file = new File([await res.blob()], SONG_NAME, { type: 'audio/ogg' });
    // The import's own hash, so this is also the lookup.
    const hash = await addFile(file);
    if (!byId(id)) return;   // another board, by now
    const there = board.items.find(i => i.asset?.hash === hash);
    if (there) {
      select([there.id]);
      toast('The song is already on the board');
      return;
    }
    const size = defaultSize('audio');
    const gap = board.settings.spacing;
    // World y points up, so under is less.
    await importFiles([file], { x: card.x, y: card.y - card.h / 2 - gap - size.h / 2 });
  } catch (err) {
    console.error('[mbrd] could not deal the song', err);
    toast('The song could not be loaded', 'error');
  } finally {
    songDealing = false;
  }
}

// ---- music and media ----------------------------------------------------

/** The one place a deck volume is written: level times share. */
function levelDeck() {
  for (const d of deck) d.el.volume = Math.max(0, Math.min(1, musicGain * d.share));
}

/** Emptying src frees the decoder and fires `error`, so every listener checks
 *  its deck first. */
function shed(el: HTMLAudioElement) {
  const at = deck.findIndex(d => d.el === el);
  if (at >= 0) deck.splice(at, 1);
  el.pause();
  el.src = '';
}

function startMusic() {
  const mine = deck;
  const track = new Audio(MUSIC);
  track.volume = 0;
  deck.push({ el: track, share: 1 });
  // A missing file is normal in a fresh clone: fail silently. Only this
  // session's deck is touched, or a late error drops the next session's music.
  const drop = () => { if (deck === mine) shed(track); };
  track.addEventListener('error', drop, { once: true });
  void track.play().then(() => {
    if (deck !== mine) return;
    fadeMusic(MUSIC_GAIN);
    park();
    musicRaf = requestAnimationFrame(watchMusic);
  }).catch(drop);
}

/** The next element, seeked to LOOP_START after its metadata is in (earlier,
 *  currentTime is dropped). */
function park() {
  if (parked) return;
  const mine = deck;
  const el = new Audio(MUSIC);
  el.volume = 0;
  el.preload = 'auto';
  el.addEventListener('loadedmetadata', () => {
    if (deck === mine) el.currentTime = LOOP_START;
  }, { once: true });
  el.addEventListener('error', () => { if (parked === el) parked = null; }, { once: true });
  parked = el;
}

/** Seeked and buffered enough to start now; else the handover waits. */
const primed = (el: HTMLAudioElement) =>
  el.readyState >= 3 && Math.abs(el.currentTime - LOOP_START) < 0.5;

/** The frame clock for the music, and the only thing that starts a handover. */
function watchMusic() {
  musicRaf = 0;
  const lead = deck[deck.length - 1];
  if (!lead) return;
  const now = performance.now();
  if (deck.length > 1) {
    const t = Math.min(1, (now - crossAt) / CROSS_MS);
    // Equal power: the ends are uncorrelated, and linear would dip 3dB.
    deck[0]!.share = Math.cos((t * Math.PI) / 2);
    lead.share = Math.sin((t * Math.PI) / 2);
    levelDeck();
    if (t >= 1) shed(deck[0]!.el);
  } else if (lead.el.currentTime >= LOOP_END && parked && primed(parked)) {
    const el = parked;
    parked = null;
    const mine = deck;
    deck.push({ el, share: 0 });
    crossAt = now;
    levelDeck();
    el.addEventListener('error', () => { if (deck === mine) shed(el); }, { once: true });
    void el.play().catch(() => { if (deck === mine) shed(el); });
    park();
  }
  musicRaf = requestAnimationFrame(watchMusic);
}

function stopMusic() {
  const going = deck;
  // A fresh array, so any running fadeMusic() stops writing these.
  deck = [];
  parked = null;
  crossAt = 0;
  cancelAnimationFrame(musicRaf);
  musicRaf = 0;
  const from = musicGain;
  musicGain = 0;
  if (!going.length) return;
  const when = performance.now();
  const step = () => {
    const t = Math.min(1, (performance.now() - when) / FADE_MS);
    for (const d of going) d.el.volume = Math.max(0, from * (1 - t) * d.share);
    if (t < 1) requestAnimationFrame(step);
    else for (const d of going) { d.el.pause(); d.el.src = ''; }
  };
  step();
}

function fadeMusic(to: number) {
  const mine = deck;
  if (!mine.length) return;
  const from = musicGain;
  const when = performance.now();
  const step = () => {
    if (deck !== mine) return;
    const t = Math.min(1, (performance.now() - when) / FADE_MS);
    musicGain = from + (to - from) * t;
    levelDeck();
    if (t < 1) requestAnimationFrame(step);
  };
  step();
}

/** The board's media, paused for the mode and resumed after. */
let paused: HTMLMediaElement[] = [];

function pauseMedia() {
  // Never our own deck.
  paused = [...document.querySelectorAll<HTMLMediaElement>('video, audio')]
    .filter(m => !m.paused && !deck.some(d => d.el === m));
  for (const m of paused) m.pause();
}

function resumeMedia() {
  for (const m of paused) void m.play().catch(() => {});
  paused = [];
}
