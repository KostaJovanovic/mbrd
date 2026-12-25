// The hidden cleaning game's arithmetic: mess/tool table, coverage grid, water
// tank, glove capacity, cobwebs, trails and dealing. Pure (no DOM, no state.ts)
// so it is testable in Node; art.ts does the drawing.

import type { ItemType } from '../../board-model.ts';

/** The tools, in bar and digit-key order. */
export const TOOLS = [
  { id: 'glove' },
  { id: 'washer' },
  { id: 'duster' },
] as const;

export type ToolId = typeof TOOLS[number]['id'];

export type MessKind =
  | 'lime' | 'dirt' | 'rust' | 'tar'
  | 'coffee' | 'ink' | 'film'
  | 'leaves' | 'crumbs' | 'gum' | 'paper' | 'cap' | 'dust' | 'tape' | 'sticky'
  | 'cobweb' | 'track';

/** How a mess is drawn and hit:
 *  - `field`  a caked layer on one card, washed off by the jet
 *  - `debris` discrete things, picked up by the handful
 *  - `web`    strung across three cards, owned by none
 *  - `track`  a trail of prints over the board, owned by no card */
type MessFamily ='field' | 'debris' | 'web' | 'track';

type MessDef = {
  tool: ToolId,
  family: MessFamily,
  /** How much of a handful one piece takes. Debris only; a field has none. */
  bulk?: number,
};

export const MESS = {
  lime: { tool: 'washer', family: 'field' },
  dirt: { tool: 'washer', family: 'field' },
  rust: { tool: 'washer', family: 'field' },
  tar: { tool: 'washer', family: 'field' },
  coffee: { tool: 'washer', family: 'field' },
  ink: { tool: 'washer', family: 'field' },
  film: { tool: 'washer', family: 'field' },
  leaves: { tool: 'glove', family: 'debris', bulk: 1 },
  crumbs: { tool: 'glove', family: 'debris', bulk: 1 },
  gum: { tool: 'glove', family: 'debris', bulk: 1 },
  paper: { tool: 'glove', family: 'debris', bulk: 2 },
  cap: { tool: 'glove', family: 'debris', bulk: 1 },
  dust: { tool: 'glove', family: 'debris', bulk: 1 },
  tape: { tool: 'glove', family: 'debris', bulk: 1 },
  sticky: { tool: 'glove', family: 'debris', bulk: 1 },
  cobweb: { tool: 'duster', family: 'web' },
  track: { tool: 'washer', family: 'track' },
} satisfies Record<MessKind, MessDef>;

/** Weighted grimes for a card `GRIME_FOR` does not name. */
export const GRIMES: MessKind[] = ['lime', 'lime', 'dirt', 'dirt', 'rust', 'rust', 'tar', 'film'];

/** What lands on what, by item type. Weighted, never exclusive, so two deals
 *  differ. */
export const GRIME_FOR: Partial<Record<ItemType, MessKind[]>> = {
  // Paper somebody has worked over.
  note: ['coffee', 'coffee', 'coffee', 'ink', 'ink', 'film', 'lime', 'rust'],
  text: ['coffee', 'coffee', 'ink', 'ink', 'film', 'lime', 'rust'],
  title: ['coffee', 'ink', 'ink', 'film', 'lime', 'rust'],
  // Things nobody has touched in a while.
  audio: ['film', 'film', 'film', 'lime', 'rust', 'tar'],
  video: ['film', 'film', 'film', 'lime', 'rust', 'tar'],
  link: ['film', 'film', 'film', 'lime', 'rust', 'tar'],
  font: ['film', 'film', 'ink', 'lime', 'rust'],
  archive: ['film', 'film', 'lime', 'dirt', 'rust', 'tar'],
  folder: ['film', 'film', 'lime', 'dirt', 'rust', 'tar'],
  generic: ['film', 'film', 'lime', 'dirt', 'rust', 'tar'],
  // A model is a thing out of a workshop, and gets what a workshop leaves.
  model: ['dirt', 'dirt', 'lime', 'rust', 'rust', 'tar', 'film'],
};

/** The grimes a card of this type may be dealt. Never empty. */
export const grimesFor = (type?: ItemType): MessKind[] =>
  (type && GRIME_FOR[type]) || GRIMES;

/** The loose things. Tape and sticky notes are stuck and need a peel. */
export const DEBRIS: MessKind[] = ['leaves', 'crumbs', 'gum', 'paper', 'cap', 'dust', 'tape', 'sticky'];

/** Whether this tool is the one that bites. Everything else is a dull thud. */
export const yieldsTo = (kind: MessKind, tool: ToolId) => MESS[kind].tool === tool;

/** Screen pixels the glove must pull to peel this piece; 0 if it just lifts. */
export const peelFor = (kind: MessKind): number => TUNING.peelSwipe[kind] ?? 0;

/** The robot's turn after a bump, in radians, either way. */
export function robotTurn(rng: Rng): number {
  const [lo, hi] = TUNING.robot.turnDeg;
  const deg = lo + rng() * (hi - lo);
  return ((rng() < 0.5 ? -1 : 1) * deg * Math.PI) / 180;
}

/** Outermost lane's inset from the card edge, as a share of the mop's radius.
 *  At 0.7 the corners between lanes are out of reach. */
export const MOP_INSET = 0.6;

/** The three ways the robot mops a card, one picked at random per card. */
export const MOP_PATTERNS = ['spiral', 'rows', 'columns'] as const;
type MopPattern =typeof MOP_PATTERNS[number];

/** Lane positions from `inset` to `side - inset`, at most `lane` apart; one in
 *  the middle if the side is too short. */
function lanes(side: number, lane: number, inset: number): number[] {
  const span = side - inset * 2;
  if (span <= 0) return [side / 2];
  const n = Math.ceil(span / lane);
  return Array.from({ length: n + 1 }, (_, i) => inset + (span * i) / n);
}

/** The robot's mopping route over a card, as waypoints in card pixels (y
 *  down). `lane` is less than the mop's width so lanes overlap. */
export function mopPath(
  pattern: MopPattern, w: number, h: number, lane: number, inset: number,
): { x: number, y: number }[] {
  const xs = lanes(w, lane, inset);
  const ys = lanes(h, lane, inset);
  const out: { x: number, y: number }[] = [];
  if (pattern === 'rows') {
    ys.forEach((y, i) => {
      const [a, b] = i % 2 ? [xs[xs.length - 1]!, xs[0]!] : [xs[0]!, xs[xs.length - 1]!];
      out.push({ x: a, y }, { x: b, y });
    });
    return out;
  }
  if (pattern === 'columns') {
    xs.forEach((x, i) => {
      const [a, b] = i % 2 ? [ys[ys.length - 1]!, ys[0]!] : [ys[0]!, ys[ys.length - 1]!];
      out.push({ x, y: a }, { x, y: b });
    });
    return out;
  }
  let l = xs[0]!;
  let t = ys[0]!;
  let r = xs[xs.length - 1]!;
  let b = ys[ys.length - 1]!;
  // Bounded, so no size of card can make this run away.
  for (let lap = 0; lap < 200 && l <= r && t <= b; lap++) {
    out.push({ x: l, y: t }, { x: r, y: t }, { x: r, y: b }, { x: l, y: b });
    if (t + lane <= b) out.push({ x: l, y: t + lane });
    l += lane; t += lane; r -= lane; b -= lane;
  }
  // One last pass down the strip left in the middle.
  if (l <= r) out.push({ x: l, y: h / 2 }, { x: r, y: h / 2 });
  else if (t <= b) out.push({ x: w / 2, y: t }, { x: w / 2, y: b });
  else out.push({ x: w / 2, y: h / 2 });
  return out;
}

/** What the robot is doing, in the order it does it. */
type RobotJob ='pick' | 'sweep' | 'fit' | 'mop' | 'none';

/** The robot's next job. Debris comes before grime because it shields the crust
 *  under it. */
export function robotJob(debris: number, webs: number, grime: number, mop: boolean): RobotJob {
  if (debris > 0) return 'pick';
  if (webs > 0) return 'sweep';
  if (grime <= 0) return 'none';
  return mop ? 'mop' : 'fit';
}

// ---- tuning -------------------------------------------------------------
// Every rate the game's pace depends on. Radii are in world units.

/** Annotated, not `as const`, so the spans are plain pairs for randInt(). */
type Tuning = {
  maxCards: number,
  perPatch: [number, number],
  fewPieces: [number, number],
  grid: number,
  clearAt: number,
  holdAt: number,
  cover: number,
  webGap: number,
  webArea: number,
  webRoom: number,
  handful: number,
  gumTugs: number,
  peelSwipe: Record<string, number>,
  robot: {
    speed: number, radius: number, steer: number, seekMs: number, fitMs: number,
    mopBite: number, mopLane: number,
    turnDeg: [number, number], bumpChance: number, margin: number,
  },
  grimeChance: number,
  debrisChance: number,
  trackChance: number,
  trackCards: number,
  trackStep: number,
  trackWidth: number,
  trackMax: number,
  depth: Record<string, number>,
  reach: Record<ToolId, { radius: number }>,
  jet: readonly JetRow[],
  jetHold: number,
  jetSmoothMs: number,
  tank: { fullMs: number, fadeMs: number, refillMs: number },
};

/** One row of the pressure curve: at this hand speed, this much of the washer's
 *  reach and this much bite per stamp. */
type JetRow ={ speed: number, radius: number, bite: number };

export const TUNING: Tuning = {
  /** Cards that get dirty, nearest the board's centre; more would be a chore
   *  and slow. */
  maxCards: 25,
  /** Pieces in a patch of the stuff that comes in handfuls. */
  perPatch: [4, 10],
  /** And of the stuff that does not, such as paper and caps. */
  fewPieces: [1, 3],
  /** Occupancy cells across a card. */
  grid: 32,
  /** Cleared share at which the rest dissolves when the trigger comes up, so
   *  nobody hunts the last speck. */
  clearAt: 0.97,
  /** And at which it goes while the trigger is still held. */
  holdAt: 0.995,
  /** Share of the grid a dealt field fills: the whole card. */
  cover: 1,
  /** Largest gap between any two of a web's three card edges. */
  webGap: 170,
  /** Smallest web triangle, as twice the area on the card centres. Below it the
   *  cards are stacked or in a row and it draws as one strand. */
  webArea: 30000,
  /** A web's triangle is grown by this for overlap tests, to cover the sag. */
  webRoom: 1.25,
  /** Bulk the glove holds. */
  handful: 5,
  /** Presses gum takes before it comes away. */
  gumTugs: 3,
  /** Pull needed to peel a stuck piece, in screen pixels so it is the same at
   *  any zoom. Kinds not listed just lift. */
  peelSwipe: { tape: 150, sticky: 90 },
  /** The robot vacuum. World units.
   *  - `speed`      per second
   *  - `radius`     its reach
   *  - `steer`      radians a second it turns toward its job
   *  - `seekMs`     how often it looks for the nearest job
   *  - `fitMs`      time to fit the mop
   *  - `mopBite`    passes a frame at 60 fps; one run of a pattern takes tar off
   *  - `mopLane`    lane spacing, under its 60-unit width
   *  - `turnDeg`    bump-and-turn range
   *  - `bumpChance` chance a card's edge turns it instead of letting it climb
   *  - `margin`     how far past the dealt cards it may roam */
  robot: {
    speed: 110, radius: 30, steer: 5, seekMs: 250, fitMs: 1400, mopBite: 0.2, mopLane: 44,
    turnDeg: [45, 160], bumpChance: 0.6, margin: 120,
  },
  /** Dealt independently, so a card can carry leaves lying on rust. */
  grimeChance: 0.7,
  debrisChance: 0.5,
  /** Chance of a trail, and the fewest cards that can have one. */
  trackChance: 0.5,
  trackCards: 4,
  /** The stride, and how far apart the two feet are, in world px. */
  trackStep: 70,
  trackWidth: 46,
  /** Most prints in a trail; past this the stride lengthens. */
  trackMax: 16,
  /** Passes of the jet a cell of each grime takes. */
  depth: { lime: 2, dirt: 2, rust: 3, tar: 5, coffee: 2, ink: 3, film: 1 },
  /** How wide each tool's touch is; the washer is narrow so aiming matters. */
  reach: {
    glove: { radius: 34 },
    washer: { radius: 30 },
    duster: { radius: 44 },
  },
  /** Slow strokes are a tight, hard jet; sweeps are wide and light. Speed is
   *  world units a second; `radius` and `bite` are multipliers, linear between
   *  rows and flat outside them.
   *
   *  Work done is bite times radius squared, and it must keep falling with
   *  speed, inside each segment too: a row's bite is at most 0.14x the previous
   *  over the first span and 0.3x over the second.
   *
   *  Do not stretch the speeds for a faster hand (the same stroke gets a smaller
   *  jet and feels weaker); use `jetHold`. */
  jet: [
    { speed: 40, radius: 0.7, bite: 1.6 },
    { speed: 250, radius: 1, bite: 0.22 },
    { speed: 700, radius: 1.35, bite: 0.055 },
  ],
  /** The bite is read at speed / jetHold, the radius at the true speed. This
   *  bends the rule above on purpose (maintainer's call): work peaks about 10%
   *  higher near 100 units a second. */
  jetHold: 1.4,
  /** Smoothing on the speed: raw pointer speed would make the jet flutter. */
  jetSmoothMs: 120,
  /** Full pressure, then the fade to nothing, then the refill. */
  tank: { fullMs: 8500, fadeMs: 2000, refillMs: 1700 },
};

// ---- fields -------------------------------------------------------------

/** A caked mess on one card. The canvas is what you see, this grid is what is
 *  counted: getImageData on every stroke would stall the frame. */
export type Field = {
  kind: MessKind,
  /** grid x grid: washing each cell still needs, in SUBS per pass. */
  cells: Uint16Array,
  /** Cells set when dealt, the denominator for TUNING.clearAt. */
  total: number,
  left: number,
};

export type Rng = () => number;

export const rand = (rng: Rng, lo: number, hi: number) => lo + rng() * (hi - lo);
export const randInt = (rng: Rng, lo: number, hi: number) => Math.floor(rand(rng, lo, hi + 1));
export const pick = <T>(rng: Rng, from: readonly T[]): T => from[Math.floor(rng() * from.length)]!;

/** A point on the quadratic from `a` to `b` whose middle is moved by `drop`. */
export function bend(ax: number, ay: number, bx: number, by: number, drop: number, t: number) {
  const k = 1 - t;
  return {
    x: k * k * ax + 2 * k * t * ((ax + bx) / 2) + t * t * bx,
    y: k * k * ay + 2 * k * t * ((ay + by) / 2 + drop) + t * t * by,
  };
}

/** Sub-units a cell holds per pass, so a weak jet's fractional bite (down to
 *  about 0.015) is not rounded away. Only this module counts in them. */
export const SUBS = 64;

/** A field from a predicate over cell centres in 0..1 card space. `strength` is
 *  how many passes of the jet a cell takes; 1 is one and done. */
export function makeField(
  kind: MessKind, fill: (x: number, y: number) => boolean,
  grid = TUNING.grid, strength = 1,
): Field {
  const cells = new Uint16Array(grid * grid);
  const deep = Math.max(1, Math.min(65535, Math.round(strength * SUBS)));
  let total = 0;
  for (let iy = 0; iy < grid; iy++)
    for (let ix = 0; ix < grid; ix++) {
      if (!fill((ix + 0.5) / grid, (iy + 0.5) / grid)) continue;
      cells[iy * grid + ix] = deep;
      total++;
    }
  return { kind, cells, total, left: total };
}

/** Share of the mess still there, 1 to 0; 0 for an empty field. */
export const coverage = (f: Field) => (f.total === 0 ? 0 : f.left / f.total);

/** Whether it counts gone, which is asked when the trigger comes up. */
export const fieldClear = (f: Field) => coverage(f) <= 1 - TUNING.clearAt;

/** And whether it goes without being asked - see TUNING.holdAt. */
export const fieldClearHeld = (f: Field) => coverage(f) <= 1 - TUNING.holdAt;

/**
 * Thin the cells inside the ellipse (radii in 0..1 card space) by `bite`
 * passes. `skip` is the shield debris casts over the crust under it. Returns
 * the cells finished, not merely thinned.
 */
export function stamp(
  f: Field, x: number, y: number, rx: number, ry: number,
  bite = Infinity, skip: ((i: number) => boolean) | null = null,
): number {
  const grid = Math.round(Math.sqrt(f.cells.length));
  if (rx <= 0 || ry <= 0 || bite <= 0) return 0;
  // At least one sub-unit, so the weakest jet still does something.
  const take = Math.max(1, Math.min(65535, Math.round(bite * SUBS)));
  const x0 = Math.max(0, Math.floor((x - rx) * grid));
  const x1 = Math.min(grid - 1, Math.ceil((x + rx) * grid));
  const y0 = Math.max(0, Math.floor((y - ry) * grid));
  const y1 = Math.min(grid - 1, Math.ceil((y + ry) * grid));
  let took = 0;
  for (let iy = y0; iy <= y1; iy++)
    for (let ix = x0; ix <= x1; ix++) {
      const i = iy * grid + ix;
      const had = f.cells[i]!;
      if (!had) continue;
      const dx = ((ix + 0.5) / grid - x) / rx;
      const dy = ((iy + 0.5) / grid - y) / ry;
      if (dx * dx + dy * dy > 1) continue;
      if (skip?.(i)) continue;
      const now = Math.max(0, had - take);
      f.cells[i] = now;
      if (now) continue;
      f.left--;
      took++;
    }
  return took;
}

// ---- the jet ------------------------------------------------------------

/** The jet's multipliers at a hand speed, from `TUNING.jet` and `jetHold`.
 *  Tank power is applied by the caller. */
export function jetShape(speed: number): { radius: number, bite: number } {
  return { radius: jetRow(speed).radius, bite: jetRow(speed / TUNING.jetHold).bite };
}

/** Both columns of the curve at one speed. */
function jetRow(speed: number): { radius: number, bite: number } {
  const rows = TUNING.jet;
  const first = rows[0]!;
  const last = rows[rows.length - 1]!;
  if (!(speed > first.speed)) return { radius: first.radius, bite: first.bite };
  if (speed >= last.speed) return { radius: last.radius, bite: last.bite };
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i - 1]!;
    const b = rows[i]!;
    if (speed > b.speed) continue;
    const t = (speed - a.speed) / (b.speed - a.speed);
    return {
      radius: a.radius + (b.radius - a.radius) * t,
      bite: a.bite + (b.bite - a.bite) * t,
    };
  }
  return { radius: last.radius, bite: last.bite };
}

/** Exponent mapping crust left to opacity. Below 1 so grime stays visible until
 *  the pass that takes it. */
const WEAR_CURVE =0.35;

/** Most of the visible crust one stamp may take. Uncapped, a stamp cuts a
 *  hard-edged hole; capped, overlapping stamps make a soft edge. */
export const WEAR_MAX = 0.4;

/**
 * The crust under one stamp and what this bite takes from it, as fractions of a
 * full cell. Averaged over the whole disc: reading only the centre cell erases
 * barely-cleaned crust around a bare spot that the grid still counts as dirty.
 * Shielded cells count as present and lose nothing.
 *
 * Pure; call it before `stamp()`.
 */
export function wearOf(
  f: Field, x: number, y: number, rx: number, ry: number,
  bite: number, span: number, skip: ((i: number) => boolean) | null = null,
): { before: number, taken: number } {
  const grid = Math.round(Math.sqrt(f.cells.length));
  if (rx <= 0 || ry <= 0 || span <= 0) return { before: 0, taken: 0 };
  const take = Math.max(0, bite) * SUBS;
  const x0 = Math.max(0, Math.floor((x - rx) * grid));
  const x1 = Math.min(grid - 1, Math.ceil((x + rx) * grid));
  const y0 = Math.max(0, Math.floor((y - ry) * grid));
  const y1 = Math.min(grid - 1, Math.ceil((y + ry) * grid));
  let had = 0;
  let got = 0;
  let n = 0;
  for (let iy = y0; iy <= y1; iy++)
    for (let ix = x0; ix <= x1; ix++) {
      const i = iy * grid + ix;
      const there = f.cells[i]!;
      // Bare card must not drag the average down.
      if (!there) continue;
      const dx = ((ix + 0.5) / grid - x) / rx;
      const dy = ((iy + 0.5) / grid - y) / ry;
      if (dx * dx + dy * dy > 1) continue;
      had += there / span;
      if (!skip?.(i)) got += Math.min(there, take) / span;
      n++;
    }
  return n ? { before: had / n, taken: got / n } : { before: 0, taken: 0 };
}

/** The share of the visible crust one stamp erases, from `wearOf()`'s numbers,
 *  keeping opacity at `left ^ WEAR_CURVE`. */
export function wearShare(before: number, bite: number): number {
  if (before <= 0) return WEAR_MAX;
  const after = Math.max(0, before - bite);
  if (after <= 0) return WEAR_MAX;
  return Math.min(WEAR_MAX, 1 - Math.pow(after / before, WEAR_CURVE));
}

// ---- the tank -----------------------------------------------------------

/** How much water is left, 1 full and 0 empty. */
export type Tank = { level: number };

export const fullTank = (): Tank => ({ level: 1 });

/** The share of the tank the fade occupies: below it the jet is weakening. */
const fadeBand = () => TUNING.tank.fadeMs / (TUNING.tank.fullMs + TUNING.tank.fadeMs);

/** How hard the jet pushes, 0..1: full until the fade band, then down to 0. */
export function tankPower(state: Tank): number {
  const band = fadeBand();
  if (state.level >= band) return 1;
  return Math.max(0, state.level / band);
}

/** Move the tank on by `dtMs`. It refills from any level; a held trigger on an
 *  empty tank does not refill. */
export function tankStep(state: Tank, dtMs: number, spraying: boolean): Tank {
  const { fullMs, fadeMs, refillMs } = TUNING.tank;
  const dt = Math.max(0, dtMs);
  if (spraying) return { level: Math.max(0, state.level - dt / (fullMs + fadeMs)) };
  return { level: Math.min(1, state.level + dt / refillMs) };
}

// ---- the glove ----------------------------------------------------------

/** Read through MessDef: under `satisfies`, rows without `bulk` have no such
 *  key. */
const bulk = (kind: MessKind): number => {
  const def: MessDef = MESS[kind];
  return def.bulk ?? 1;
};

/** How much of a handful these pieces take up. */
export const bulkOf = (carried: readonly MessKind[]): number =>
  carried.reduce((sum, kind) => sum + bulk(kind), 0);

/** Whether one more piece still fits in the hand. */
export const handRoom = (carried: readonly MessKind[], piece: MessKind): boolean =>
  bulkOf(carried) + bulk(piece) <= TUNING.handful;

// ---- cobwebs ------------------------------------------------------------

/** A card as the dealer sees it; `type` picks its grimes. */
export type Box = { id: string, x: number, y: number, w: number, h: number, type?: ItemType };

/** A web spans three cards, is swept in one go, and holds all three back. */
export type Web = { a: string, b: string, c: string };

/** The three cards a web names. */
export const webCards = (w: Web): [string, string, string] => [w.a, w.b, w.c];

/** Whether this web is one of the things holding that card back. */
export const webHolds = (w: Web, id: string) => w.a === id || w.b === id || w.c === id;

/** Shortest distance between two card edges; 0 if they touch or overlap. */
export function gapBetween(a: Box, b: Box): number {
  const dx = Math.max(0, Math.abs(a.x - b.x) - (a.w + b.w) / 2);
  const dy = Math.max(0, Math.abs(a.y - b.y) - (a.h + b.h) / 2);
  return Math.hypot(dx, dy);
}

/** Twice the area of the triangle on three cards' centres, the proxy for the
 *  web's size. */
export function spreadOf(a: Box, b: Box, c: Box): number {
  return Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y));
}

type Pt = { x: number, y: number };

/** The triangle a web occupies, grown by `webRoom` for the sag. */
function roomOf(a: Box, b: Box, c: Box): Pt[] {
  const gx = (a.x + b.x + c.x) / 3;
  const gy = (a.y + b.y + c.y) / 3;
  const k = TUNING.webRoom;
  return [a, b, c].map(p => ({ x: gx + (p.x - gx) * k, y: gy + (p.y - gy) * k }));
}

/** Whether two triangles overlap, by separating axes. */
export function trianglesOverlap(p: readonly Pt[], q: readonly Pt[]): boolean {
  for (const tri of [p, q])
    for (let i = 0; i < 3; i++) {
      const a = tri[i]!;
      const b = tri[(i + 1) % 3]!;
      // The outward normal of this edge.
      const nx = -(b.y - a.y);
      const ny = b.x - a.x;
      const span = (t: readonly Pt[]) => {
        let lo = Infinity;
        let hi = -Infinity;
        for (const v of t) {
          const d = v.x * nx + v.y * ny;
          lo = Math.min(lo, d);
          hi = Math.max(hi, d);
        }
        return { lo, hi };
      };
      const sp = span(p);
      const sq = span(q);
      if (sp.hi < sq.lo || sq.hi < sp.lo) return false;
    }
  return true;
}

/** Webs on triples of cards close together, biggest first; a card carries at
 *  most one. A spread-out board gets none. */
export function trioWebs(boxes: readonly Box[], rng: Rng = Math.random): Web[] {
  const near: { trio: Web, spread: number }[] = [];
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      if (gapBetween(a, b) > TUNING.webGap) continue;
      for (let k = j + 1; k < boxes.length; k++) {
        const c = boxes[k]!;
        // All three mutually close, not a chain.
        if (gapBetween(a, c) > TUNING.webGap || gapBetween(b, c) > TUNING.webGap) continue;
        const spread = spreadOf(a, b, c);
        if (spread < TUNING.webArea) continue;
        near.push({ trio: { a: a.id, b: b.id, c: c.id }, spread });
      }
    }
  // The jitter keeps two equal spreads from always resolving the same way.
  near.sort((p, q) => (q.spread - p.spread) || (rng() - 0.5));
  const byId = new Map(boxes.map(b => [b.id, b]));
  const webbed = new Set<string>();
  const taken: Pt[][] = [];
  const out: Web[] = [];
  for (const { trio } of near) {
    const ids = webCards(trio);
    if (ids.some(id => webbed.has(id))) continue;
    // Trios sharing no card can still interlock; the smaller one gives way.
    const room = roomOf(byId.get(ids[0])!, byId.get(ids[1])!, byId.get(ids[2])!);
    if (taken.some(t => trianglesOverlap(room, t))) continue;
    for (const id of ids) webbed.add(id);
    taken.push(room);
    out.push(trio);
  }
  return out;
}

// ---- muddy tracks -------------------------------------------------------

/** One print: world position, heading, and which foot. */
export type TrackPlan = { x: number, y: number, rot: number, side: 1 | -1 };

/** A print canvas's screen rotation: the heading flipped to y-down, plus a
 *  quarter turn because prints are drawn toe-up. */
export const printTurn = (rot: number) => -rot + Math.PI / 2;

/** A world point in a print's 0..1 box. Must be the exact inverse of the
 *  drawing's rotation (printTurn()). */
export function toPrint(
  t: { x: number, y: number, rot: number, w: number, h: number }, wx: number, wy: number,
): { u: number, v: number } {
  // Into the layer's y-down frame first, which is where the rotation lives.
  const sx = wx - t.x;
  const sy = -(wy - t.y);
  const a = printTurn(t.rot);
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  return {
    u: (sx * cos + sy * sin) / t.w + 0.5,
    v: (-sx * sin + sy * cos) / t.h + 0.5,
  };
}

/** The inverse: a point in a print's 0..1 box in world coordinates. */
export function fromPrint(
  t: { x: number, y: number, rot: number, w: number, h: number }, u: number, v: number,
): { x: number, y: number } {
  const a = (u - 0.5) * t.w;
  const b = (v - 0.5) * t.h;
  const turn = printTurn(t.rot);
  const cos = Math.cos(turn);
  const sin = Math.sin(turn);
  return { x: t.x + a * cos - b * sin, y: t.y - (a * sin + b * cos) };
}

/** A trail of prints along a quadratic crossing the cards' bounds, past them at
 *  both ends, feet alternating. */
export function planTracks(boxes: readonly Box[], rng: Rng = Math.random): TrackPlan[] {
  if (boxes.length < TUNING.trackCards || rng() >= TUNING.trackChance) return [];
  let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
  for (const b of boxes) {
    x0 = Math.min(x0, b.x - b.w / 2); x1 = Math.max(x1, b.x + b.w / 2);
    y0 = Math.min(y0, b.y - b.h / 2); y1 = Math.max(y1, b.y + b.h / 2);
  }
  const w = x1 - x0;
  const h = y1 - y0;
  if (!(w > 0) || !(h > 0)) return [];

  // In one side and out of another, past the edge at both ends.
  const pad = Math.max(w, h) * 0.15 + 120;
  const a = { x: x0 - pad, y: y0 + rand(rng, 0.1, 0.9) * h };
  const b = { x: x1 + pad, y: y0 + rand(rng, 0.1, 0.9) * h };
  // Bent off to one side: a perfectly straight trail reads as a decoration.
  const drop = rand(rng, -0.35, 0.35) * h;
  const at = (t: number) => bend(a.x, a.y, b.x, b.y, drop, t);

  const steps = 400;
  // Measure first: capping the count would end the trail mid-board, so the cap
  // lengthens the stride instead.
  let walk = 0;
  for (let i = 1, q = at(0); i <= steps; i++) {
    const p = at(i / steps);
    walk += Math.hypot(p.x - q.x, p.y - q.y);
    q = p;
  }
  const stride = Math.max(TUNING.trackStep, walk / TUNING.trackMax);

  // Space by arc length: stepping in `t` would bunch prints at tight bends.
  const out: TrackPlan[] = [];
  let since = stride;
  let prev = at(0);
  let side: 1 | -1 = rng() < 0.5 ? 1 : -1;
  for (let i = 1; i <= steps; i++) {
    const p = at(i / steps);
    const seg = Math.hypot(p.x - prev.x, p.y - prev.y);
    since += seg;
    if (since >= stride) {
      since = 0;
      const dx = p.x - prev.x;
      const dy = p.y - prev.y;
      const len = Math.hypot(dx, dy) || 1;
      // Off to one side of the line, in board coordinates.
      const off = TUNING.trackWidth / 2;
      out.push({
        x: p.x + (-dy / len) * off * side + rand(rng, -4, 4),
        y: p.y + (dx / len) * off * side + rand(rng, -4, 4),
        rot: Math.atan2(dy, dx) + rand(rng, -0.12, 0.12),
        side,
      });
      side = side === 1 ? -1 : 1;
    }
    prev = p;
  }
  return out;
}

// ---- dealing ------------------------------------------------------------

export type DebrisPlan = { kind: MessKind, x: number, y: number, rot: number, size: number };
export type CardPlan = { id: string, fields: MessKind[], debris: DebrisPlan[] };
export type BoardPlan = { cards: CardPlan[], webs: Web[], tracks: TrackPlan[] };

/** Deal the board. Every card gets something, and the glove and washer always
 *  have work; the duster only if a trio can carry a web. */
export function planBoard(boxes: readonly Box[], rng: Rng = Math.random): BoardPlan {
  const cards: CardPlan[] = boxes.map(box => deal(box.id, box.type, rng));
  guaranteeGrime(cards, rng, boxes);
  guaranteeDebris(cards, rng);
  return { cards, webs: trioWebs(boxes, rng), tracks: planTracks(boxes, rng) };
}

function deal(id: string, type: ItemType | undefined, rng: Rng): CardPlan {
  const card: CardPlan = { id, fields: [], debris: [] };
  // One grime at most: a second under it reads as the washer not working.
  if (rng() < TUNING.grimeChance) card.fields.push(pick(rng, grimesFor(type)));
  if (rng() < TUNING.debrisChance) card.debris = scatter(pick(rng, DEBRIS), rng);
  // Neither rolled: somebody has to sweep this card too.
  if (!card.fields.length && !card.debris.length) card.debris = scatter(pick(rng, DEBRIS), rng);
  return card;
}

function scatter(kind: MessKind, rng: Rng): DebrisPlan[] {
  // Gum is one; only leaves and crumbs come by the handful.
  const few = ['paper', 'cap', 'dust', 'tape', 'sticky'];
  const n = kind === 'gum' ? 1
    : few.includes(kind) ? randInt(rng, ...TUNING.fewPieces)
      : randInt(rng, ...TUNING.perPatch);
  const cx = rand(rng, 0.25, 0.75);
  const cy = rand(rng, 0.25, 0.75);
  const out: DebrisPlan[] = [];
  for (let i = 0; i < n; i++) out.push({
    kind,
    x: Math.min(0.94, Math.max(0.06, cx + rand(rng, -0.26, 0.26))),
    y: Math.min(0.94, Math.max(0.06, cy + rand(rng, -0.26, 0.26))),
    rot: rand(rng, 0, Math.PI * 2),
    size: rand(rng, 0.75, 1.35),
  });
  return out;
}

/** If no card has grime, add one. */
function guaranteeGrime(cards: CardPlan[], rng: Rng, boxes: readonly Box[]) {
  if (!cards.length || cards.some(c => c.fields.length)) return;
  const card = pick(rng, cards);
  card.fields.push(pick(rng, grimesFor(boxes.find(b => b.id === card.id)?.type)));
}

function guaranteeDebris(cards: CardPlan[], rng: Rng) {
  if (!cards.length || cards.some(c => c.debris.length)) return;
  // Prefer a card without grime, so it wants one tool.
  const spare = cards.filter(c => !c.fields.length);
  const card = pick(rng, spare.length ? spare : cards);
  card.debris = scatter(pick(rng, DEBRIS), rng);
}

// ---- the polaroid -------------------------------------------------------

/** One card in the ending's schematic, in the frame's own pixels, y down. */
export type Thumb = { x: number, y: number, w: number, h: number };

/** The dealt cards fitted into a `w` x `h` frame with `pad` all round, shape
 *  kept, centred, y flipped; every card gets at least a pixel. */
export function thumbLayout(boxes: readonly Box[], w: number, h: number, pad: number): Thumb[] {
  if (!boxes.length) return [];
  let x0 = Infinity; let x1 = -Infinity; let top = -Infinity; let bottom = Infinity;
  for (const b of boxes) {
    x0 = Math.min(x0, b.x - b.w / 2);
    x1 = Math.max(x1, b.x + b.w / 2);
    top = Math.max(top, b.y + b.h / 2);
    bottom = Math.min(bottom, b.y - b.h / 2);
  }
  const bw = Math.max(1e-6, x1 - x0);
  const bh = Math.max(1e-6, top - bottom);
  const s = Math.min((w - 2 * pad) / bw, (h - 2 * pad) / bh);
  const ox = (w - bw * s) / 2;
  const oy = (h - bh * s) / 2;
  return boxes.map(b => ({
    x: ox + (b.x - b.w / 2 - x0) * s,
    y: oy + (top - (b.y + b.h / 2)) * s,
    w: Math.max(1, b.w * s),
    h: Math.max(1, b.h * s),
  }));
}

// ---- counting -----------------------------------------------------------

/** The live state of one card. */
export type CardState = { id: string, fields: Field[], debris: readonly { kind: MessKind }[] };

/** Clean when its own mess is gone and no web touches it. */
export function cardClean(card: CardState, webs: readonly Web[]): boolean {
  if (card.debris.length) return false;
  if (!card.fields.every(fieldClear)) return false;
  return !webs.some(w => webHolds(w, card.id));
}

/** Cards clean of cards dealt, and whether the board is finished. Loose debris,
 *  a full glove and prints block `done` but are not counted as cards. */
export function tally(
  cards: readonly CardState[], webs: readonly Web[],
  loose = 0, carrying = false, tracks = 0,
) {
  let clean = 0;
  for (const c of cards) if (cardClean(c, webs)) clean++;
  return {
    clean,
    total: cards.length,
    done: clean === cards.length && loose === 0 && !carrying && tracks === 0,
  };
}

// ---- what the tool in hand still has to do here -------------------------

/** What one card was dealt that a tool counts against. A field carries its own
 *  denominator; pieces and strands do not, so the mode remembers them. */
export type Dealt = { debris: number, webs: number };

/** Work outstanding and work dealt, in whatever unit the tool measures in. */
type ToolWork ={ left: number, total: number };

/** Which tools have work in each family, so a tool's total only counts families
 *  it can clean. */
const FAMILY_TOOLS: Record<MessFamily, ToolId[]> = { field: [], debris: [], web: [], track: [] };
// SAFETY: MESS is `satisfies Record<MessKind, MessDef>`, so its keys are
// exactly MessKind and nothing can be in there that is not one.
for (const kind of Object.keys(MESS) as MessKind[]) {
  const { family, tool } = MESS[kind];
  if (!FAMILY_TOOLS[family].includes(tool)) FAMILY_TOOLS[family].push(tool);
}

/** What `tool` still has to do on this card, and how much there was. Units
 *  differ per tool; the two numbers are only divided by each other. */
export function toolWork(
  card: CardState, webs: readonly Web[], tool: ToolId, dealt: Dealt,
): ToolWork {
  let left = 0;
  let total = 0;
  for (const f of card.fields) {
    if (MESS[f.kind].tool !== tool) continue;
    left += f.left;
    total += f.total;
  }
  if (FAMILY_TOOLS.debris.includes(tool)) {
    for (const b of card.debris) if (MESS[b.kind].tool === tool) left++;
    total += dealt.debris;
  }
  if (FAMILY_TOOLS.web.includes(tool)) {
    for (const w of webs) if (webHolds(w, card.id)) left++;
    total += dealt.webs;
  }
  return { left, total };
}

/** Whether to show the tool a bang rather than a check. */
export const toolWanted = (w: ToolWork) => w.left > 0;

/** How far round the badge's arc is; 1 when there was nothing to do. */
export const toolShare = (w: ToolWork) => (w.total ? 1 - Math.min(1, w.left / w.total) : 1);
