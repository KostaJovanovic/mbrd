// How the mess looks: lit height-field crusts, SVG debris and cobwebs.
// crustAt() feeds both the paint here and mess.ts's grid, so what is seen and
// counted cannot drift. No DOM until called.

import type { MessKind, Rng, DebrisPlan } from './mess.ts';
import { bend, rand, randInt } from './mess.ts';
import { clamp, div } from '../../util.ts';

// ---- noise ----
// Value noise for slow things; gradient noise for surfaces, since value noise
// lights up as a grid once a normal is taken; cellular noise for pieces.

function hashI(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

const hash = (x: number, y: number, seed: number) => hashI(x, y, seed) / 4294967296;

/** Value noise, smoothstepped so the lattice does not show as diamonds. */
function vnoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi, seed);
  const b = hash(xi + 1, yi, seed);
  const c = hash(xi, yi + 1, seed);
  const d = hash(xi + 1, yi + 1, seed);
  const top = a + (b - a) * u;
  const bot = c + (d - c) * u;
  return top + (bot - top) * v;
}

/** Octaves of it, each half the amplitude and twice the frequency. */
function fbm(x: number, y: number, seed: number, octaves: number): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += vnoise(x, y, seed + i * 977) * amp;
    norm += amp;
    amp *= 0.5;
    x *= 2;
    y *= 2;
  }
  return sum / norm;
}

// A table, not sin and cos: called hundreds of thousands of times a card.
const GX = [1, 0.7071, 0, -0.7071, -1, -0.7071, 0, 0.7071];
const GY = [0, 0.7071, 1, 0.7071, 0, -0.7071, -1, -0.7071];

function corner(ix: number, iy: number, seed: number, fx: number, fy: number): number {
  const k = hashI(ix, iy, seed) & 7;
  return GX[k]! * fx + GY[k]! * fy;
}

/** Gradient noise, 0..1, quintic fade. */
function gnoise(x: number, y: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const fx = x - xi;
  const fy = y - yi;
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
  const v = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
  const a = corner(xi, yi, seed, fx, fy);
  const b = corner(xi + 1, yi, seed, fx - 1, fy);
  const c = corner(xi, yi + 1, seed, fx, fy - 1);
  const d = corner(xi + 1, yi + 1, seed, fx - 1, fy - 1);
  const top = a + (b - a) * u;
  const bot = c + (d - c) * u;
  return 0.5 + (top + (bot - top) * v) * 0.7071;
}

function gfbm(x: number, y: number, seed: number, octaves: number): number {
  let sum = 0;
  let amp = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += gnoise(x, y, seed + i * 1013) * amp;
    norm += amp;
    amp *= 0.5;
    x *= 2.03;
    y *= 2.03;
  }
  return sum / norm;
}

// cells() writes its two answers here to avoid a per-pixel allocation; read
// them straight after the call.
let cellF1 = 0;
let cellId = 0;

/** Distance to the nearest feature point, and a stable 0..1 id for it. */
function cells(x: number, y: number, seed: number) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  let f1 = 9;
  let id = 0;
  for (let dy = -1; dy <= 1; dy++)
    for (let dx = -1; dx <= 1; dx++) {
      const cx = xi + dx;
      const cy = yi + dy;
      const h = hashI(cx, cy, seed);
      const px = cx + (h & 0xffff) / 65536 - x;
      const py = cy + (h >>> 16) / 65536 - y;
      const d = px * px + py * py;
      if (d < f1) { f1 = d; id = h; }
    }
  cellF1 = Math.sqrt(f1);
  cellId = ((Math.imul(id, 2654435761) >>> 0) / 4294967296);
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (edge0: number, edge1: number, v: number) => {
  const t = clamp01((v - edge0) / (edge1 - edge0 || 1e-6));
  return t * t * (3 - 2 * t);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

// ---- the crust's shape ----
// Edge to edge, partly see-through so washing it off is a reveal.

/** One card's crust: a kind and the seed everything comes from. */
export type Crust = { kind: MessKind, seed: number };

export const crust = (kind: MessKind, rng: Rng): Crust =>
  ({ kind, seed: Math.floor(rng() * 0x7fffffff) });

/** Thickness at which a cell counts dirty and the paint is full: one number so
 *  mask and picture match. */
const CRUST_AT = 0.35;

/** Knobs every grime shares. `scale`: feature size. `tone`, `sat`, `warmth`
 *  (+ orange, - blue-grey) grade the colour. `cover`: opacity. `patch`: how
 *  unevenly it lies. `edge`: how much gathers at the rim. */
type Common = {
  scale: number, relief: number, gloss: number, shine: number,
  tone: number, sat: number, warmth: number, cover: number,
  patch: number, edge: number,
};

const common = (relief: number, gloss = 0, shine = 1): Common => ({
  scale: 1, relief, gloss, shine, tone: 1, sat: 1, warmth: 0, cover: 0.8,
  patch: 0, edge: 0,
});

/**
 * Every number a grime's look is tuned by. web/lab-grime.html edits it with
 * sliders; paste its changes back here. `relief` is detail height as a share of
 * the card's long side; `gloss` and `shine` are specular strength and tightness.
 */
export const LOOK = {
  /** Degrees round (0 right, -90 up) and above the card; shadow brightness. */
  light: { azimuth: -127.5, elevation: 40.9, ambient: 0.3 },
  /** How far one card may stray from another of its kind, rolled from its seed;
   *  scale is in octaves. */
  vary: { scale: 0.7, tone: 0.12, warmth: 0.3, cover: 0.1, patch: 0.25 },
  /** Tide marks, built-up crust, film cover, iron yellowing, share of spots. */
  lime: { ...common(0.012), patch: 0.3, edge: 0.35, cover: 0.85, rings: 5, crust: 0.45, film: 0.45, stain: 0.35, spots: 0.35 },
  /** Drifts, wind streaks, ripple spacing, grit, cover in scoured places. */
  dirt: { ...common(0.014), patch: 0.2, cover: 0.9, drift: 0.7, scour: 0.6, ripples: 16, grit: 0.4, thin: 0.35 },
  /** Flake frequency, age (lower is more orange), pits, scale, runs, and
   *  `spread` across the card (1 nearly reaches the far side). */
  rust: { ...common(0.03), patch: 0.3, edge: 0.25, flakes: 12, age: 0.4, pits: 0.12, scaly: 0.7, runs: 0.6, spread: 0.76 },
  /** Wrinkle depth, share of cells with a blister. */
  tar: { ...common(0.02, 0.8, 60), patch: 0.15, wrinkles: 0.2, blisters: 0.2 },
  /** Overlapping rounds, their size, darkness in the tide line, body cover. */
  coffee: { ...common(0.004, 0.1, 12), blots: 4, size: 0.26, tide: 0.9, body: 0.35, drops: 3 },
  /** Blots, size, edge fray, droplets, darker rim. */
  ink: { ...common(0.006, 0.25, 26), blots: 5, size: 0.2, fray: 0.15, drops: 6, rim: 0.6 },
  /** Wipe strength, grain frequency, wipe count, narrowness (higher is finer). */
  film: { ...common(0.008), edge: 0.3, patch: 0.3, cover: 0.75, wipe: 0.75, grain: 70, streaks: 4, fine: 0.7 },
};

/** The grimes with a look of their own in `LOOK`, in the lab's order. */
export const GRIME_KINDS = ['lime', 'dirt', 'rust', 'tar', 'coffee', 'ink', 'film'] as const;
export type Grime = typeof GRIME_KINDS[number];

const isGrime = (kind: string): kind is Grime => GRIME_KINDS.some(g => g === kind);

const lookOf = (kind: MessKind): Common => (isGrime(kind) ? LOOK[kind] : LOOK.lime);

/** A spill's blobs, or null for a grime that covers the card edge to edge. */
const spillOf = (kind: MessKind) =>
  (kind === 'coffee' ? LOOK.coffee : kind === 'ink' ? LOOK.ink : null);

/** Signed depth inside a spill of `n` blobs, positive inside. Seeded only, so
 *  mask and paint agree. */
function blotAt(seed: number, x: number, y: number, n: number, size: number) {
  let edge = -1;
  for (let i = 0; i < n; i++) {
    const cx = 0.5 + (hash(i, 1, seed) - 0.5) * 0.62;
    const cy = 0.5 + (hash(i, 2, seed) - 0.5) * 0.62;
    const r = size * (0.55 + hash(i, 3, seed) * 0.9);
    // Each squashed differently.
    const sx = 0.8 + hash(i, 4, seed) * 0.45;
    const dx = (x - cx) / (r * sx);
    const dy = (y - cy) / r;
    // A wandering rim.
    const wob = (gnoise(x * 6 + i * 3, y * 6, seed + i) - 0.5) * 0.22;
    edge = Math.max(edge, 1 - Math.hypot(dx, dy) + wob);
  }
  return { edge };
}

/** A spill's outline: blobs plus splashed droplets. Mask and paint share it. */
function spillEdge(spill: { blots: number, size: number, drops: number }, seed: number, x: number, y: number) {
  let edge = blotAt(seed, x, y, Math.round(spill.blots), spill.size).edge;
  const drops = Math.round(spill.drops);
  for (let j = 0; j < drops; j++) {
    const cx = 0.5 + (hash(j, 11, seed) - 0.5) * 0.9;
    const cy = 0.5 + (hash(j, 12, seed) - 0.5) * 0.9;
    const r = spill.size * (0.1 + hash(j, 13, seed) * 0.14);
    edge = Math.max(edge, 1 - Math.hypot(x - cx, y - cy) / r);
  }
  return edge;
}

/** How far behind rust's advancing front a point is: positive where rusted.
 *  Starts at a random side or corner, ragged, faster at the rim, with spots
 *  ahead; `spread` is how far it has got. */
function rustFront(seed: number, x: number, y: number) {
  // Where it started: a side (0-3: left, right, top, bottom) or a corner (4-7).
  const from = Math.floor(hash(0, 70, seed) * 8);
  const fx = from & 1 ? 1 - x : x;
  const fy = (from < 4 ? from & 1 : from & 2) ? 1 - y : y;
  // 0 at the start, about 1 at the far side; corners spread as a quarter circle.
  const across = from < 4 ? (from & 2 ? fy : fx) : Math.hypot(fx, fy) / 1.25;
  const rim = Math.min(x, 1 - x, y, 1 - y);
  const n = gfbm(x * 3.2, y * 3.2, seed + 71, 3);
  const rag = gnoise(x * 18, y * 18, seed + 72) + gnoise(x * 45, y * 45, seed + 74) * 0.5;
  const reach = LOOK.rust.spread * (0.92 + 0.16 * hash(1, 70, seed));
  let front = reach - across + 0.12 * (1 - smooth(0, 0.12, rim))
    + (n - 0.5) * 0.4 + (rag - 0.75) * 0.07;
  // Spots that started on their own, on a scratch, ahead of the front.
  cells(x * 7, y * 7, seed + 73);
  if (cellId < 0.3) front = Math.max(front, 0.05 * (0.4 + cellId * 3) - cellF1 * 0.14);
  return front;
}

// Cache of the last front: crustAt() and the rust surface ask about the same
// point in turn, and it is costly.
let frontSeed = NaN;
let frontX = NaN;
let frontY = NaN;
let frontLast = 0;

function frontOf(seed: number, x: number, y: number) {
  if (seed !== frontSeed || x !== frontX || y !== frontY) {
    frontSeed = seed;
    frontX = x;
    frontY = y;
    frontLast = rustFront(seed, x, y);
  }
  return frontLast;
}

/** Crust thickness at a point in 0..1 card space, read by both grid and paint. */
export function crustAt(c: Crust, x: number, y: number): number {
  if (x < 0 || x > 1 || y < 0 || y > 1) return 0;
  // A steep edge: rust must not fade through translucent.
  if (c.kind === 'rust') return clamp01(CRUST_AT + frontOf(c.seed, x, y) * 60);
  const spill = spillOf(c.kind);
  // Caked grimes cover edge to edge; only spills have a shape.
  if (!spill) return 1;
  return clamp01(spillEdge(spill, c.seed, x, y) * 6);
}

/** The predicate mess.ts fills its occupancy grid from. */
export const crustMask = (c: Crust) => (x: number, y: number) => crustAt(c, x, y) >= CRUST_AT;

// ---- the crust's surface ----
// Each material gives height and unlit colour per pixel; lighting is done once
// afterwards from normals of the height field.

/** What a material says about one point. Scratch, like the cell noise. */
let sH = 0;
let sR = 0;
let sG = 0;
let sB = 0;
/** Extra shine at this point, 0..1, scaled by the material's gloss. */
let sWet = 1;
/** Share of the crust's cover at this point, 0..1; 1 unless a material says. */
let sA = 1;

/** `x`, `y`: texture space (card's long side 1, over scale). `u`, `v`: card
 *  0..1, crustAt()'s space; spills must use it to match their mask. */
type Surface = (seed: number, x: number, y: number, rich: boolean, u: number, v: number) => void;

type Material = {
  surface: Surface,
  /** For opaque materials (rust): ignores cover and draws thin places in this
   *  colour. */
  bloom?: readonly [number, number, number],
  /** What a fleck thrown off it looks like. */
  fleck: string,
  /** The colour of water carrying it away, as channels since the runoff needs
   *  several alphas. */
  wash: readonly [number, number, number],
};

/** Limescale: nested tide lines (contours of one slow field), chalky lumps
 *  where water pooled, a thin milky film elsewhere, some iron staining. */
const lime: Surface = (seed, x, y, rich) => {
  const L = LOOK.lime;
  const wx = x + (gnoise(x * 2.2, y * 2.2, seed + 61) - 0.5) * 0.08;
  const wy = y + (gnoise(x * 2.2 + 4, y * 2.2 + 9, seed + 62) - 0.5) * 0.08;
  // Gradient noise: value noise shows its lattice in contours.
  const level = gfbm(wx * 1.3, wy * 1.3, seed + 63, 2);
  // Tide marks: crisp on one side, fading back.
  const t = level * L.rings;
  const f = t - Math.floor(t);
  const reach = 0.16 + 0.1 * gnoise(x * 7, y * 7, seed + 64);
  const ring = smooth(0, 0.02, f) * smooth(reach, 0, f);
  // Crust: grit gathered where it pooled longest, in small clustered lumps.
  cells(wx * 11, wy * 11, seed + 65);
  const lumpy = smooth(0.5, 0.1, cellF1);
  const pooled = smooth(0.7 - L.crust * 0.5, 0.84 - L.crust * 0.5, level);
  const crust = clamp01(pooled * (0.45 + 0.55 * lumpy));
  // Spots: dried drops, a ring round a clouded middle.
  cells(x * 13, y * 13, seed + 68);
  const r0 = 0.16 + cellId * 0.2;
  const spot = cellId < L.spots
    ? smooth(0.05, 0, Math.abs(cellF1 - r0)) + smooth(r0, r0 * 0.4, cellF1) * 0.3
    : 0;
  const grain = rich ? gfbm(x * 70, y * 70, seed + 66, 2) : gnoise(x * 70, y * 70, seed + 66);
  sH = crust * 0.55 + ring * 0.3 + spot * 0.25 + grain * (0.12 + 0.35 * crust);

  // Milky grey-cream film, chalk-white crust, marks and spots.
  const solid = clamp01(Math.max(crust, ring * 0.8, spot * 0.9));
  let r = mix(206, 240, solid) + (grain - 0.5) * 18;
  let g = mix(204, 236, solid) + (grain - 0.5) * 18;
  let b = mix(194, 222, solid) + (grain - 0.5) * 16;
  // Iron yellowing, strongest in the crust.
  const iron = smooth(0.55, 0.8, gfbm(x * 2.2 + 7, y * 2.2, seed + 67, 2)) * L.stain * (0.4 + 0.6 * solid);
  r = mix(r, 212, iron); g = mix(g, 182, iron); b = mix(b, 118, iron);
  sR = r; sG = g; sB = b;
  sWet = 0;
  // The film is thin and the picture shows through it; crust and rims do not.
  sA = mix(L.film, 1, solid);
};

/** Dirt: wind-blown soil with streaks along the wind, drifts, and ripples
 *  across it; each card has its own wind. */
const dirt: Surface = (seed, x, y, rich) => {
  const L = LOOK.dirt;
  // The wind, mostly across the card rather than up or down it.
  const a = (hash(0, 71, seed) - 0.5) * 1.4 + (hash(1, 71, seed) < 0.5 ? 0 : Math.PI);
  const dx = Math.cos(a);
  const dy = Math.sin(a);
  const along = x * dx + y * dy;
  const across = -x * dy + y * dx;
  // Streaks: long along the wind, narrow across it.
  const streak = gfbm(along * 1.4, across * 7, seed + 72, 3);
  // Drifts: slow banks, round rather than streaked.
  const drift = gfbm(x * 1.6 + 3, y * 1.6, seed + 73, 2);
  const banks = 0.5 + (drift - 0.5) * 1.6 * L.drift;
  const thick = clamp01(banks + (streak - 0.5) * 1.4 * L.scour);
  // Ripples: a warped sawtooth, only in patches of deep soil.
  const bend = (gnoise(across * 2.5, along * 1.5, seed + 74) - 0.5) * 1.4;
  const f = along * L.ripples * (0.85 + 0.3 * drift) + bend;
  const p = f - Math.floor(f);
  const where = smooth(0.4, 0.7, gnoise(x * 2.1 + 5, y * 2.1, seed + 77));
  const ripple = (p < 0.78 ? p / 0.78 : (1 - p) / 0.22) * smooth(0.3, 0.65, thick) * where;
  // The soil, and the grit in it.
  const grain = rich ? gfbm(x * 80, y * 80, seed + 75, 2) : gnoise(x * 80, y * 80, seed + 75);
  cells(x * 40, y * 40, seed + 76);
  const grit = cellId > 1 - L.grit * 0.1 ? smooth(0.26, 0.1, cellF1) : 0;
  // No streaks in the height: lit, they show the noise lattice as a woven grid.
  sH = clamp01(banks) * 0.6 + ripple * 0.14 + grain * 0.18 + grit * 0.35;

  // Pale ochre where thin, deeper brown where piled.
  let r = mix(172, 118, thick) + (grain - 0.5) * 26 + ripple * 8;
  let g = mix(142, 90, thick) + (grain - 0.5) * 22 + ripple * 7;
  let b = mix(106, 62, thick) + (grain - 0.5) * 16 + ripple * 5;
  if (grit) { r = mix(r, 74, grit); g = mix(g, 62, grit); b = mix(b, 50, grit); }
  sR = r; sG = g; sB = b;
  sWet = 0;
  // Never bare: the whole card counts dirty.
  sA = mix(L.thin, 1, smooth(0.1, 0.6, thick));
};

/** The colour of the mud in boot prints. */
const MUD_WASH: readonly [number, number, number] = [96, 72, 46];

/** Rust: opaque dark oxide with patches of age, blistered scale in places,
 *  runs, clustered pits, orange and thin at the advancing front. */
const rust: Surface = (seed, x, y, rich, u, v) => {
  const L = LOOK.rust;
  const wx = x + (gnoise(x * 4, y * 4, seed + 31) - 0.5) * 0.10;
  const wy = y + (gnoise(x * 4 + 7, y * 4 + 13, seed + 32) - 0.5) * 0.10;
  // 0 at the front, 1 well behind it.
  const deep = smooth(0.0, 0.3, frontOf(seed, u, v));
  // The fine granular crust everything sits on.
  const grit = rich ? gfbm(x * 70, y * 70, seed + 35, 3) : gnoise(x * 70, y * 70, seed + 35);
  const swell = gfbm(x * 4.5, y * 4.5, seed + 36, 2);
  // Blistered scale: more of it the older the rust.
  const lift = L.scaly * (0.25 + 0.9 * deep);
  const scaly = smooth(1 - lift - 0.08, 1 - lift + 0.08, gfbm(wx * 2.4 + 11, wy * 2.4, seed + 39, 2));
  // Holes in the scale from noise contours: cells would draw straight polygons.
  const f = L.flakes * 0.5;
  const sheet = gfbm(wx * f, wy * f, seed + 33, 3) + (grit - 0.5) * 0.12;
  // No cracks: noise contours read as worm tracks.
  const hole = scaly * smooth(0.56, 0.575, sheet);
  // A flake curls up toward its broken edge before dropping into the hole.
  const near = smooth(0.44, 0.56, sheet);
  const curl = scaly * near * (1 - hole);
  const flake = scaly - hole;
  // Pits: clustered, small, eaten in.
  const cluster = smooth(0.55, 0.75, gnoise(x * 3 + 21, y * 3, seed + 41));
  cells(wx * 22, wy * 22, seed + 34);
  const pit = cellId > 1 - L.pits * (0.4 + 1.2 * cluster) ? smooth(0.3, 0.08, cellF1) : 0;
  // Thin at the front, piled up behind it.
  sH = (swell * 0.45 + grit * 0.5) * (0.5 + 0.5 * deep) + flake * 0.5 + curl * 0.9 - pit * 0.5;

  // Age patches and downward runs.
  const run = gfbm(x * 18, y * 1.8, seed + 38, 2);
  const age = gfbm(wx * 2.8 + 9, wy * 2.8, seed + 37, 3);
  // Soft steps (sharp ones look like tortoiseshell); orange at the front.
  const t = clamp01(0.5 + (age - L.age - 0.1) * 2.4 + (grit - 0.5) * 0.4 + (run - 0.5) * L.runs
    + (1 - deep) * 0.45 - deep * 0.15);
  // Near black, red-brown, orange bloom; mostly red-brown.
  let r = t < 0.72 ? mix(58, 128, smooth(0.1, 0.72, t)) : mix(128, 186, (t - 0.72) / 0.28);
  let g = t < 0.72 ? mix(32, 56, smooth(0.1, 0.72, t)) : mix(56, 92, (t - 0.72) / 0.28);
  let b = t < 0.72 ? mix(22, 32, smooth(0.1, 0.72, t)) : mix(32, 40, (t - 0.72) / 0.28);
  // Grain in the colour too.
  const speck = (grit - 0.5) * 52;
  r += speck; g += speck * 0.5; b += speck * 0.28;
  // Darker in holes with a little fresh orange; paler at curling edges.
  const k = 1 - hole * 0.5 - pit * 0.7;
  const fresh = hole * smooth(0.45, 0.7, grit);
  const lip = curl * near;
  r = r * k + lip * 34 + fresh * 38;
  g = g * k + lip * 17 + fresh * 16;
  b = b * k + lip * 5 + fresh * 4;
  sR = r; sG = g; sB = b;
  sWet = 0;
};

/** Tar: a smooth near-black skin with blisters and wrinkles; the look is all in
 *  the highlights. */
const tar: Surface = (seed, x, y, rich) => {
  const L = LOOK.tar;
  const wx = x + (gnoise(x * 2.2, y * 2.2, seed + 51) - 0.5) * 0.3;
  const wy = y + (gnoise(x * 2.2 + 5, y * 2.2 + 11, seed + 52) - 0.5) * 0.3;
  const flow = gfbm(wx * 3.1, wy * 3.1, seed + 53, rich ? 3 : 2);
  // Wrinkles run across the fall line, and only in patches.
  const where = smooth(0.5, 0.72, gnoise(x * 2.6 + 3, y * 2.6, seed + 54));
  // Value noise: a ridge of gradient noise draws the lattice.
  const ridge = 1 - Math.abs(2 * fbm(wx * 3.5, wy * 17, seed + 55, 2) - 1);
  // Blisters: a dome around about one feature point in five.
  cells(x * 8, y * 8, seed + 56);
  const blister = cellId > 1 - L.blisters ? smooth(0.2, 0.0, cellF1) : 0;
  sH = flow * 2.4 + ridge * ridge * where * L.wrinkles + blister * 0.3;

  // Warm brown-black, the app's own ink.
  const v = gnoise(x * 30, y * 30, seed + 57);
  sR = 30 + flow * 16 + v * 5;
  sG = 23 + flow * 12 + v * 4;
  sB = 16 + flow * 9 + v * 3;
  sWet = 1;
};

/** Coffee: flat, darkest along the spill's edge, see-through in the middle. */
const coffee: Surface = (seed, x, y, rich, u, v) => {
  const L = LOOK.coffee;
  // The same outline crustAt() masked.
  const edge = spillEdge(L, seed, u, v);
  // Nearness to the ring's edge.
  const tide = smooth(0.22, 0.02, edge) * L.tide + smooth(0.6, 0.3, edge) * (1 - L.tide);
  const grain = rich ? gfbm(x * 40, y * 40, seed + 71, 2) : gnoise(x * 40, y * 40, seed + 71);
  sH = tide * 0.5 + grain * 0.1;
  // Sepia, light in the middle.
  const dark = 0.3 + tide * 0.7;
  sR = mix(206, 128, dark) + grain * 8;
  sG = mix(176, 88, dark) + grain * 6;
  sB = mix(138, 58, dark) + grain * 4;
  sWet = 0.2;
  sA = mix(L.body, 1, clamp01(tide * 1.4));
};

/** Ink: dense warm-black blots with feathered edges. */
const ink: Surface = (seed, x, y, rich, u, v) => {
  const L = LOOK.ink;
  const edge = spillEdge(L, seed, u, v);
  // High-frequency fray along the fibres.
  const fray = (gfbm(x * 34, y * 34, seed + 81, rich ? 3 : 2) - 0.5) * L.fray;
  const body = smooth(0.0, 0.16, edge + fray);
  // Darkest at the rim.
  const rim = smooth(0.3, 0.04, edge) * L.rim;
  sH = body * 0.7 + rim * 0.3 + (rich ? gfbm(x * 25, y * 25, seed + 82, 2) * 0.12 : 0);
  const n = gnoise(x * 28, y * 28, seed + 83);
  const lift = (1 - body) + (1 - rim) * L.rim * 0.9;
  sR = 34 + lift * 26 + n * 5;
  sG = 26 + lift * 20 + n * 4;
  sB = 19 + lift * 15 + n * 3;
  sWet = 0.35;
  sA = 1 - (1 - rim) * L.rim * 0.25;
};

/** A dust film: matte grain with finger-wipe streaks and specks. */
const film: Surface = (seed, x, y, rich) => {
  const L = LOOK.film;
  const f = L.grain;
  const grain = rich ? gfbm(x * f, y * f, seed + 91, 2) : gnoise(x * f, y * f, seed + 91);
  // Streaks: a few slow bands, warped, where the film is thinner.
  const wy = y + (gnoise(x * 1.7, y * 1.7, seed + 92) - 0.5) * 0.5;
  const band = 1 - Math.abs(2 * fbm(x * 1.3, wy * L.streaks, seed + 93, 2) - 1);
  // Finer wipes are narrower and show the card.
  const lo = 0.62 + L.fine * 0.3;
  const wipe = smooth(lo, Math.min(0.99, lo + 0.33 - L.fine * 0.2), band) * L.wipe;
  // Specks, so it reads as dust and not a grey tint.
  cells(x * 38, y * 38, seed + 94);
  const speck = L.fine > 0 && cellId > 0.9 ? smooth(0.16, 0.04, cellF1) * L.fine : 0;
  sH = grain * 0.22 + (1 - wipe) * 0.12 + speck * 0.4;
  // Warm grey.
  const k = (1 - wipe * 0.55 * (1 - L.fine)) * (1 - speck * 0.35);
  sR = (176 + grain * 22) * k;
  sG = (168 + grain * 20) * k;
  sB = (154 + grain * 18) * k;
  sWet = 0;
  sA = 1 - wipe * L.fine * 0.85;
};

const MATERIAL: Record<string, Material> = {
  // Milky: limescale in water is a cloud, not a colour.
  lime: { surface: lime, fleck: 'rgb(226 222 208)', wash: [184, 184, 176] },
  dirt: { surface: dirt, fleck: 'rgb(118 90 62)', wash: [96, 72, 46] },
  rust: { surface: rust, fleck: 'rgb(150 74 30)', wash: [108, 54, 24], bloom: [180, 96, 44] },
  tar: { surface: tar, fleck: 'rgb(44 34 25)', wash: [34, 26, 19] },
  coffee: { surface: coffee, fleck: 'rgb(150 108 70)', wash: [120, 86, 54] },
  ink: { surface: ink, fleck: 'rgb(48 38 28)', wash: [38, 30, 22] },
  film: { surface: film, fleck: 'rgb(178 170 156)', wash: [134 , 128, 116] },
};

const materialOf = (kind: MessKind) => MATERIAL[kind] ?? MATERIAL.lime!;

/** The colour a fleck thrown off this grime should be, for the jet's particles. */
export const fleckColour = (kind: MessKind): string => materialOf(kind).fleck;

/** Clean water. Cool on purpose, unlike the warm look rule: a warm spray reads
 *  as light. */
const WATER: readonly [number, number, number] = [206, 232, 246];

/** Water as a mote's three stops want it. */
export const waterInk = (): readonly [number, number, number] => WATER;

/** Runoff colour: the grime's wash mixed toward water by `1 - dirt`. */
export function washOf(kind: MessKind, dirt = 1): readonly [number, number, number] {
  const w = materialOf(kind).wash;
  const k = clamp01(dirt);
  return [
    Math.round(mix(WATER[0], w[0], k)),
    Math.round(mix(WATER[1], w[1], k)),
    Math.round(mix(WATER[2], w[2], k)),
  ];
}

/** Longest side of the crust buffer. Upscaled more than about 2x, edges go
 *  soft; cost is per pixel. */
const NOISE_MAX = 232;
const NOISE_LIGHT = 150;

/** The light in this mode comes from up and left, and a little towards the eye
 *  (LOOK.light), and the half-vector between it and the eye, for the
 *  highlight. Worked out per crust rather than once, because the lab moves it. */
function lightOf() {
  const az = (LOOK.light.azimuth * Math.PI) / 180;
  const el = (clamp(LOOK.light.elevation, 5, 90) * Math.PI) / 180;
  const lx = Math.cos(az) * Math.cos(el);
  const ly = Math.sin(az) * Math.cos(el);
  const lz = Math.sin(el);
  const hn = Math.hypot(lx, ly, lz + 1);
  return { lx, ly, lz, hx: lx / hn, hy: ly / hn, hz: (lz + 1) / hn, ambient: clamp01(LOOK.light.ambient) };
}

/** Paint a card's crust onto its canvas. Not `rich` (Light quality): a smaller
 *  buffer and no finest layer; lighting stays. */
export function paintField(
  ctx: CanvasRenderingContext2D, c: Crust, w: number, h: number, rich = true,
) {
  crustPainter(ctx, c, w, h, rich)(Infinity);
}

/** A generated crust in its own small buffer, to be drawn up from. */
function tileOf(px: Uint8ClampedArray, w: number, h: number): HTMLCanvasElement {
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const into = out.getContext('2d');
  if (!into) return out;
  const img = into.createImageData(w, h);
  img.data.set(px);
  into.putImageData(img, 0, 0);
  return out;
}

/** A crust as straight RGBA, no canvas, so tools/grime-shots.mjs can run it in
 *  Node. Two passes: heights and colour, then light. */
export function crustPixels(c: Crust, w: number, h: number, rich = true): Uint8ClampedArray {
  const job = crustRows(c, w, h, rich);
  while (!job.step(Infinity));
  return job.px;
}

/** Paint a crust a few rows at a time: the returned function works until the
 *  given `performance.now()` and says whether it finished. A whole rich crust
 *  takes 13 to 45 ms, too long per frame. See drainPaint() in clean.ts. */
export function crustPainter(
  ctx: CanvasRenderingContext2D, c: Crust, w: number, h: number, rich = true,
): (until: number) => boolean {
  if (w <= 0 || h <= 0) return () => true;
  const scale = Math.min(1, (rich ? NOISE_MAX : NOISE_LIGHT) / Math.max(w, h));
  const nw = Math.max(1, Math.round(w * scale));
  const nh = Math.max(1, Math.round(h * scale));
  const job = crustRows(c, nw, nh, rich);
  return until => {
    if (!job.step(until)) return false;
    ctx.drawImage(tileOf(job.px, nw, nh), 0, 0, w, h);
    return true;
  };
}

/** The two passes of crustPixels(), resumable at any row. */
function crustRows(c: Crust, w: number, h: number, rich: boolean) {
  const m = materialOf(c.kind);
  const k = lookOf(c.kind);
  const { lx, ly, lz, hx, hy, hz, ambient } = lightOf();
  // This card's own roll off LOOK.vary, each in -1..1 and each from its seed,
  // so two cards of one grime can differ and one card never flickers.
  const roll = (i: number) => hash(i, 97, c.seed) * 2 - 1;
  const size = Math.max(0.05, k.scale * 2 ** (LOOK.vary.scale * roll(1)));
  const tone = k.tone * (1 + LOOK.vary.tone * roll(2));
  const warmth = k.warmth + LOOK.vary.warmth * roll(3);
  const cover = m.bloom ? 1 : clamp01(k.cover * (1 + LOOK.vary.cover * roll(4)));
  const patch = clamp01(k.patch + LOOK.vary.patch * roll(5));
  const px = new Uint8ClampedArray(w * h * 4);

  const n = w * h;
  const thick = new Float32Array(n);
  const high = new Float32Array(n);
  const wet = new Float32Array(n);
  const dens = new Float32Array(n);
  const col = new Float32Array(n * 3);
  // Sample with the long side as 1, so features are not stretched.
  const long = Math.max(w, h);
  const ax = w / long;
  const ay = h / long;

  const heights = (y: number) => {
    const v = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const t = crustAt(c, u, v);
      if (t <= 0.02) continue;
      const i = y * w + x;
      thick[i] = t;
      sA = 1;
      m.surface(c.seed, (u * ax) / size, (v * ay) / size, rich, u, v);
      // Thickness: drifts, and thinner in the middle. Never to nothing, since
      // crustAt() still counts the point dirty.
      let d = 1;
      if (patch > 0) d -= patch * 0.7 * (1 - smooth(0.3, 0.7, gfbm(u * ax * 2.2, v * ay * 2.2, c.seed + 401, 3)));
      if (k.edge > 0) {
        const rim = Math.min(u, 1 - u, v, 1 - v) * 2;
        d -= k.edge * 0.55 * smooth(0.15, 0.85, rim);
      }
      // Opaque materials show thinness as bloom colour instead.
      const thin = 1 - Math.max(0.3, d);
      dens[i] = m.bloom ? 1 : Math.max(0.3, d) * sA;
      if (m.bloom && thin > 0) {
        // Only part of the way, to avoid a flat wash.
        const [br, bg, bb] = m.bloom;
        const s = thin * 0.6;
        sR = mix(sR, br, s); sG = mix(sG, bg, s); sB = mix(sB, bb, s);
      }
      // Height grows with feature scale; thin places are flatter.
      high[i] = sH * k.relief * size * (0.4 + 0.6 * Math.max(0.3, d));
      wet[i] = sWet;
      // Grade: saturation, tone, then warmth.
      const grey = sR * 0.299 + sG * 0.587 + sB * 0.114;
      col[i * 3] = (grey + (sR - grey) * k.sat) * tone + warmth * 24;
      col[i * 3 + 1] = (grey + (sG - grey) * k.sat) * tone + warmth * 6;
      col[i * 3 + 2] = (grey + (sB - grey) * k.sat) * tone - warmth * 24;
    }
  };

  // The light reads the rows either side, so it waits for every height.
  const light = (y: number) => {
    const y0 = y > 0 ? y - 1 : y;
    const y1 = y < h - 1 ? y + 1 : y;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const o = i * 4;
      const a = smooth(0, CRUST_AT, thick[i]!);
      if (a <= 0) continue;

      const x0 = x > 0 ? x - 1 : x;
      const x1 = x < w - 1 ? x + 1 : x;
      // Slope per unit of the card's long side, which is what the heights are in.
      const dx = (high[y * w + x1]! - high[y * w + x0]!) * long / (x1 - x0 || 1);
      const dy = (high[y1 * w + x]! - high[y0 * w + x]!) * long / (y1 - y0 || 1);
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const nx = -dx * inv;
      const ny = -dy * inv;
      const nz = inv;

      // Flat ground reads as 1, so the albedo above is the colour in the open.
      const lit = Math.max(0, nx * lx + ny * ly + nz * lz) / lz;
      const shade = ambient + (1 - ambient) * lit;
      let r = col[i * 3]! * shade;
      let g = col[i * 3 + 1]! * shade;
      let b = col[i * 3 + 2]! * shade;

      if (k.gloss) {
        const wetness = k.gloss * wet[i]!;
        const s = Math.pow(Math.max(0, nx * hx + ny * hy + nz * hz), k.shine) * wetness;
        // A faint paper-coloured reflection on up-tilted faces reads as wet.
        const sky = smooth(-0.05, 0.5, -ny) * wetness * 0.30;
        r += (196 - r) * sky + (250 - r) * s;
        g += (182 - g) * sky + (246 - g) * s;
        b += (160 - b) * sky + (236 - b) * s;
      }

      // Cover goes into pixel alpha so it can differ per card.
      px[o] = r;
      px[o + 1] = g;
      px[o + 2] = b;
      px[o + 3] = a * cover * dens[i]! * 255;
    }
  };

  let pass = 0;
  let row = 0;
  return {
    px,
    /** Rows until `until`, at least one; true once both passes are done. */
    step(until: number): boolean {
      while (pass < 2) {
        if (pass === 0) heights(row); else light(row);
        if (++row === h) { row = 0; pass++; }
        if (until !== Infinity && performance.now() >= until) break;
      }
      return pass >= 2;
    },
  };
}

// ---- brushes ----
// Radial gradients drawn once and laid with globalAlpha: the jet makes up to
// 160 touches per pointer event, too many to build each time.

type Brush = { image: HTMLCanvasElement, pattern: CanvasPattern | null };

const brushes = new Map<string, Brush>();

/** A brush: one radial gradient from the middle to the edge of a square. */
function brush(key: string, side: number, stops: readonly (readonly [number, string])[]): Brush {
  const had = brushes.get(key);
  if (had) return had;
  const image = document.createElement('canvas');
  image.width = side;
  image.height = side;
  const g = image.getContext('2d');
  if (g) {
    const r = side / 2;
    const grad = g.createRadialGradient(r, r, 0, r, r, r);
    for (const [at, colour] of stops) grad.addColorStop(at, colour);
    g.fillStyle = grad;
    g.fillRect(0, 0, side, side);
  }
  const made = { image, pattern: g?.createPattern(image, 'no-repeat') ?? null };
  brushes.set(key, made);
  return made;
}

/** A brush laid as a disc, of radius `r` about (x, y). */
function dab(ctx: CanvasRenderingContext2D, b: Brush, x: number, y: number, r: number) {
  ctx.drawImage(b.image, x - r, y - r, 2 * r, 2 * r);
}

/** A brush clipped to an ellipse, not stretched: the hard cut on the short side
 *  is the bite's ragged edge. */
function dabEllipse(ctx: CanvasRenderingContext2D, b: Brush, x: number, y: number, rx: number, ry: number) {
  if (!b.pattern) return;
  const r = Math.max(rx, ry);
  const s = (2 * r) / b.image.width;
  b.pattern.setTransform({ a: s, b: 0, c: 0, d: s, e: x - r, f: y - r });
  ctx.fillStyle = b.pattern;
  ctx.beginPath();
  ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  ctx.fill();
}

/** A bite's brush is drawn bigger than the rest: the crisp one has an edge. */
const BITE_PX = 128;
const SOFT_PX = 64;

/** Take a bite out of a painted crust: three jittered discs, so the edge is
 *  ragged. `crisp` is for the last pass, which wants a defined edge. */
export function eraseAt(
  ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number,
  strength: number, rng: Rng, crisp = false,
) {
  if (rx <= 0 || ry <= 0 || strength <= 0) return;
  // Crisper, not square: most stamps are on a last pass, and a hard disc shows.
  const b = crisp
    ? brush('bite-crisp', BITE_PX, [[0, '#000'], [0.55, '#000'], [0.86, 'rgba(0,0,0,0.55)'], [1, 'rgba(0,0,0,0)']])
    : brush('bite', BITE_PX, [[0, '#000'], [0.35, 'rgba(0,0,0,0.82)'], [0.7, 'rgba(0,0,0,0.32)'], [1, 'rgba(0,0,0,0)']]);
  ctx.save();
  ctx.globalCompositeOperation = 'destination-out';
  ctx.globalAlpha = Math.min(1, strength);
  for (let i = 0; i < 3; i++) {
    const jx = x + (rng() - 0.5) * rx * 0.55;
    const jy = y + (rng() - 0.5) * ry * 0.55;
    const kx = rx * rand(rng, 0.6, 0.92);
    const ky = ry * rand(rng, 0.6, 0.92);
    dabEllipse(ctx, b, jx, jy, kx, ky);
  }
  ctx.restore();
}

/** Darken what is left so a half-washed patch looks wet. `source-atop` paints
 *  only where crust remains. */
export function wetAt(
  ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number, amount: number,
) {
  if (rx <= 0 || ry <= 0 || amount <= 0) return;
  ctx.save();
  ctx.globalCompositeOperation = 'source-atop';
  ctx.globalAlpha = Math.min(1, amount);
  dabEllipse(ctx, brush('damp', SOFT_PX, [
    [0, 'rgb(12,14,18)'], [0.6, 'rgba(12,14,18,0.5)'], [1, 'rgba(12,14,18,0)'],
  ]), x, y, rx, ry);
  ctx.restore();
}

// Faint marks: drawn full strength and laid at these alphas, so 8-bit rounding
// does not eat the falloff.
const SHEEN_ALPHA = 0.075;
const GLEAM_ALPHA = 0.18;

/** The sheen on a cleared patch, on the wet overlay, so it fades by itself. */
export function sheenAt(
  ctx: CanvasRenderingContext2D, x: number, y: number, rx: number, ry: number,
) {
  if (rx <= 0 || ry <= 0) return;
  // Faint: about six stamps overlap any point, and stronger ones add to white.
  ctx.globalAlpha = SHEEN_ALPHA;
  dabEllipse(ctx, brush('sheen', SOFT_PX, [
    [0, 'rgb(226,240,248)'], [0.65, 'rgba(210,228,240,0.467)'], [1, 'rgba(210,228,240,0)'],
  ]), x, y, rx, ry);
  ctx.globalAlpha = 1;
}

/** The wet highlight at the front of the jet, offset toward travel and the
 *  light. Never an outline: those stack into contour lines. */
export function gleamAt(
  ctx: CanvasRenderingContext2D, x: number, y: number, r: number,
  dx: number, dy: number,
) {
  if (r <= 0) return;
  // Toward travel, nudged up-left to the light.
  const cx = x + dx * r * 0.5 - r * 0.12;
  const cy = y + dy * r * 0.5 - r * 0.18;
  // Faint: it accumulates under a slow hand until the sheen's canvas fades.
  ctx.globalAlpha = GLEAM_ALPHA;
  dab(ctx, brush('gleam', SOFT_PX, [
    [0, 'rgb(242,251,255)'], [0.45, 'rgba(222,240,250,0.389)'], [1, 'rgba(222,240,250,0)'],
  ]), cx, cy, r * 0.85);
  ctx.globalAlpha = 1;
}

/** One step of dirty water running off a card: soft washes, so the trail has no
 *  edge. `head` adds the bead at the front. */
export function runAt(
  ctx: CanvasRenderingContext2D, x: number, y: number, r: number,
  kind: MessKind, head: boolean, alpha: number, dirt = 1,
) {
  if (r <= 0 || alpha <= 0) return;
  // Quantised to sixteenths so brushes are shared.
  const q = Math.round(clamp01(dirt) * 16) / 16;
  const key = `${kind}:${q}`;
  const [wr, wg, wb] = washOf(kind, q);
  ctx.globalAlpha = Math.min(1, alpha * 0.55);
  dab(ctx, brush('run:' + key, SOFT_PX, [
    [0, `rgb(${wr},${wg},${wb})`], [0.5, `rgba(${wr},${wg},${wb},0.545)`], [1, `rgba(${wr},${wg},${wb},0)`],
  ]), x, y, r);
  if (head) {
    // The bead: darker middle and a small highlight up-left.
    ctx.globalAlpha = Math.min(1, alpha * 0.5);
    dab(ctx, brush('bead:' + key, SOFT_PX, [
      [0, `rgb(${wr},${wg},${wb})`], [1, `rgba(${wr},${wg},${wb},0)`],
    ]), x, y, r * 0.7);
    // Cold: a warm highlight reads as shiny mud.
    ctx.globalAlpha = Math.min(1, alpha * 0.55);
    dab(ctx, brush('bead-lit', SOFT_PX, [
      [0, 'rgb(234,246,252)'], [1, 'rgba(234,246,252,0)'],
    ]), x - r * 0.3, y - r * 0.34, r * 0.5);
  }
  ctx.globalAlpha = 1;
}

// ---- debris --------------------------------------------------------------

export const svg = <K extends keyof SVGElementTagNameMap>(tag: K) =>
  document.createElementNS('http://www.w3.org/2000/svg', tag);

export function shape<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) {
  const node = svg(tag);
  for (const [k, v] of Object.entries(attrs))
    node.setAttribute(k, typeof v === 'number' ? v.toFixed(2) : v);
  return node;
}

const f2 = (v: number) => v.toFixed(2);

/** World pixels per unit of a piece's drawing; a leaf is about ten units. */
export const BIT_UNIT = 5;

/** One piece of debris, two nested groups in the host's 0..100 box: the outer
 *  holds position (a CSS transform the stylesheet animates), the inner holds
 *  turn and size. One group would make animations fight the placement. */
export function debrisNode(d: DebrisPlan, rng: Rng): SVGGElement {
  const g = svg('g');
  g.setAttribute('class', 'clean-bit clean-bit-' + d.kind);
  const inner = svg('g');
  inner.setAttribute('class', 'clean-bit-body');
  inner.dataset.turn = ((d.rot * 180) / Math.PI).toFixed(1);
  inner.dataset.size = d.size.toFixed(3);
  const art = d.kind === 'leaves' ? leaf(rng)
    : d.kind === 'gum' ? gum(rng)
      : d.kind === 'paper' ? paper(rng)
        : d.kind === 'cap' ? cap(rng)
          : d.kind === 'dust' ? dust(rng)
            : d.kind === 'tape' ? tape(rng)
              : d.kind === 'sticky' ? sticky(rng)
              : crumb(rng);
  // A shadow copy, not a blur filter: each filter is its own render surface.
  inner.append(shadowOf(art, d.rot), art);
  g.append(inner);
  sizeBit(g, 1, 1);
  placeBit(g, d.x * 100, d.y * 100);
  return g;
}

/** Size one drawing unit in the host's box, undoing the stretch of a card's
 *  0..100 SVG: `BIT_UNIT * 100 / w`, `/ h` on a card; `BIT_UNIT` for a loose
 *  piece in a 100px host. Call again on a host change. */
export function sizeBit(node: SVGGElement, ux: number, uy: number) {
  const inner = node.firstElementChild;
  if (!(inner instanceof SVGGElement)) return;
  const size = Number(inner.dataset.size) || 1;
  // Scale outside the turn: the stretch is the host's.
  inner.setAttribute('transform',
    `scale(${(ux * size).toFixed(4)} ${(uy * size).toFixed(4)}) rotate(${inner.dataset.turn ?? '0'})`);
}

/** Where a piece sits, in its SVG's own units. Written as a CSS transform so
 *  clean.css can transition it. */
export function placeBit(node: SVGGElement, x: number, y: number) {
  node.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px)`;
}

/** A dark copy offset away from the light. Fills and strokes are rewritten,
 *  since attributes beat inheritance; the offset is counter-rotated so all
 *  shadows fall the same way. */
function shadowOf(art: SVGGElement, rot: number): SVGGElement {
  // SAFETY: cloneNode(true) on an SVGGElement returns an SVGGElement.
  const shade = art.cloneNode(true) as SVGGElement;
  const ox = 0.5;
  const oy = 0.75;
  const cos = Math.cos(-rot);
  const sin = Math.sin(-rot);
  // clean.css makes currentColor the palette's ink.
  shade.setAttribute('class', 'clean-bit-shade');
  shade.setAttribute('transform', `translate(${f2(ox * cos - oy * sin)} ${f2(ox * sin + oy * cos)})`);
  shade.setAttribute('opacity', '0.26');
  for (const node of shade.querySelectorAll('*')) {
    if (node.getAttribute('fill') !== 'none') node.setAttribute('fill', 'currentColor');
    // Only existing strokes, or the shadow fattens.
    const stroke = node.getAttribute('stroke');
    if (stroke && stroke !== 'none') node.setAttribute('stroke', 'currentColor');
    // Highlights are drawn faint; their shadow is not a highlight.
    node.removeAttribute('opacity');
  }
  // A copied clipPath needs its own id.
  for (const clip of shade.querySelectorAll('clipPath')) {
    const was = clip.id;
    clip.id = was + '-shade';
    for (const user of shade.querySelectorAll(`[clip-path="url(#${was})"]`))
      user.setAttribute('clip-path', `url(#${clip.id})`);
  }
  return shade;
}

// Pieces are drawn like the grime, not as flat line icons: lit from the upper
// left, in warm colours.

/** A filled shape with no outline. */
const fill = (d: string, colour: string, opacity = 1) =>
  shape('path', { d, fill: colour, stroke: 'none', opacity });

/** A line. */
const line = (d: string, colour: string, width: number, opacity = 1) => shape('path', {
  d, fill: 'none', stroke: colour, 'stroke-width': width, opacity,
  'stroke-linecap': 'round', 'stroke-linejoin': 'round',
});

/** Lit half, shaded half, vein. Autumn colours. */
const LEAF_TINTS = [
  ['#d08a2e', '#a9641c', '#6f3d10'],
  ['#c4562a', '#9a3d1b', '#5f230e'],
  ['#d9aa3c', '#b38426', '#735214'],
  ['#9b5a2a', '#774019', '#47240c'],
  ['#b9742f', '#91541d', '#57300f'],
];

/** A leaf folded along its midrib, one half lit, with veins, stem and spots. */
function leaf(rng: Rng) {
  const g = svg('g');
  const [lit, dark, vein] = LEAF_TINTS[Math.floor(rng() * LEAF_TINTS.length)]!;
  const w = rand(rng, 2.6, 3.6);
  const l = rand(rng, 9, 12);
  const top = -l / 2;
  const bot = l / 2;
  const lean = rand(rng, -0.5, 0.5);
  const belly = rand(rng, 0.08, 0.22) * l;

  const half = (side: 1 | -1) =>
    `M0 ${f2(top)}`
      + ` C ${f2(side * w * 0.55)} ${f2(top + l * 0.12)},`
      + ` ${f2(side * w * (1.25 + side * lean * 0.2))} ${f2(top + l * 0.3 + belly)},`
      + ` ${f2(side * w * 0.72)} ${f2(bot - l * 0.22)}`
      + ` C ${f2(side * w * 0.4)} ${f2(bot - l * 0.06)}, ${f2(side * w * 0.12)} ${f2(bot - l * 0.01)}, 0 ${f2(bot)} Z`;
  g.append(fill(half(-1), lit!), fill(half(1), dark!));
  // A dark rim so the blade stands out from mud.
  g.append(line(half(-1), vein!, 0.18, 0.7), line(half(1), vein!, 0.18, 0.7));

  let d = `M0 ${f2(top + l * 0.04)} L0 ${f2(bot)}`;
  for (let i = 0; i < 5; i++) {
    const y = top + l * (0.2 + i * 0.13);
    // Short of the outline, or it looks like a feather.
    const reach = w * (0.66 - Math.abs(i - 1.4) * 0.14);
    for (const side of [-1, 1])
      d += ` M0 ${f2(y)} Q ${f2(side * reach * 0.5)} ${f2(y - l * 0.015)} ${f2(side * reach)} ${f2(y - l * 0.085)}`;
  }
  g.append(line(d, vein!, 0.22, 0.8));
  g.append(line(
    `M0 ${f2(bot - 0.2)} q ${f2(w * 0.12)} ${f2(l * 0.1)} ${f2(w * rand(rng, -0.3, 0.5))} ${f2(l * 0.2)}`,
    vein!, 0.42,
  ));
  // Highlight along the fold.
  g.append(line(`M${f2(-0.18)} ${f2(top + l * 0.12)} L${f2(-0.18)} ${f2(bot - l * 0.2)}`, '#fff2cf', 0.16, 0.45));
  const spots = randInt(rng, 1, 3);
  for (let i = 0; i < spots; i++)
    g.append(shape('circle', {
      cx: rand(rng, -w * 0.6, w * 0.6), cy: rand(rng, top + l * 0.3, bot - l * 0.3),
      r: rand(rng, 0.2, 0.5), fill: vein!, stroke: 'none', opacity: 0.5,
    }));
  return g;
}

/** A wobbled polygon, as path data. */
function lump(rng: Rng, cx: number, cy: number, r: number, sides: number, wobble: number): { x: number, y: number }[] {
  const pts: { x: number, y: number }[] = [];
  for (let k = 0; k < sides; k++) {
    const a = (k / sides) * Math.PI * 2 + rand(rng, -0.25, 0.25);
    const rr = r * rand(rng, 1 - wobble, 1 + wobble * 0.6);
    pts.push({ x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr });
  }
  return pts;
}

const poly = (pts: readonly { x: number, y: number }[]) =>
  'M' + pts.map(p => `${f2(p.x)} ${f2(p.y)}`).join(' L') + ' Z';

/** Crust, crumb, toasted edge. */
const CRUMB_TINTS = [
  ['#c89a5c', '#e6c48a', '#7a5226'], ['#a9773f', '#d2a468', '#5f3c18'],
  ['#8d5f30', '#b98a52', '#4a2d10'], ['#d9b67c', '#f0dcae', '#8a6434'],
];

/** Crumbs: angular bits with a lit facet; ellipses read as printed dots. */
function crumb(rng: Rng) {
  const g = svg('g');
  const n = randInt(rng, 5, 8);
  for (let i = 0; i < n; i++) {
    const [crust, top, edge] = CRUMB_TINTS[Math.floor(rng() * CRUMB_TINTS.length)]!;
    const big = i === 0;
    const cx = big ? 0 : rand(rng, -3.6, 3.6);
    const cy = big ? 0 : rand(rng, -3.6, 3.6);
    const r = big ? rand(rng, 1.5, 2) : rand(rng, 0.3, 1.1);
    const pts = lump(rng, cx, cy, r, randInt(rng, 5, 7), 0.35);
    g.append(shape('path', { d: poly(pts), fill: crust!, stroke: edge!, 'stroke-width': 0.16, 'stroke-linejoin': 'round' }));
    // The lit facet.
    const facet = pts.map(p => ({ x: cx + (p.x - cx) * 0.52 - r * 0.2, y: cy + (p.y - cy) * 0.52 - r * 0.24 }));
    g.append(fill(poly(facet), top!));
  }
  return g;
}

/** Closed smooth outline through the midpoints of a ring of points. */
function blob(pts: readonly { x: number, y: number }[]): string {
  const last = pts[pts.length - 1]!;
  let d = `M${f2((pts[0]!.x + last.x) / 2)} ${f2((pts[0]!.y + last.y) / 2)}`;
  for (let i = 0; i < pts.length; i++) {
    const cur = pts[i]!;
    const next = pts[(i + 1) % pts.length]!;
    d += ` Q${f2(cur.x)} ${f2(cur.y)} ${f2((cur.x + next.x) / 2)} ${f2((cur.y + next.y) / 2)}`;
  }
  return d + ' Z';
}

/** Wad, shaded underside, wet highlight. */
const GUM_TINTS = [
  ['#d98a9a', '#b0626f', '#f6cbd2'], ['#e9dfcc', '#bfb29a', '#fffaf0'], ['#e0997a', '#b56f52', '#f8d3c0'],
];

/** Chewed gum, trodden flat: a smear stuck to the surface, a thicker wad on top
 *  of it, a fold pressed in, and a wet highlight. The smear is what says it is
 *  *stuck* - without it this is a sweet somebody dropped. */
function gum(rng: Rng) {
  const g = svg('g');
  const [wad, under, lit] = GUM_TINTS[Math.floor(rng() * GUM_TINTS.length)]!;
  const r = rand(rng, 3, 3.8);
  const squash = rand(rng, 0.7, 0.88);
  const ring = (scale: number, wobble: number, ox = 0, oy = 0) => {
    const pts: { x: number, y: number }[] = [];
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const rr = r * scale * rand(rng, 1 - wobble, 1 + wobble);
      pts.push({ x: ox + Math.cos(a) * rr, y: oy + Math.sin(a) * rr * squash });
    }
    return blob(pts);
  };
  g.append(fill(ring(1.22, 0.22), under!, 0.85));
  g.append(shape('path', { d: ring(0.92, 0.12, -0.1, -0.15), fill: wad!, stroke: under!, 'stroke-width': 0.25 }));
  // A fold pressed into it.
  g.append(line(
    `M${f2(-r * 0.45)} ${f2(r * 0.12)} q ${f2(r * 0.4)} ${f2(r * 0.3)} ${f2(r * 0.95)} ${f2(-r * 0.05)}`,
    under!, 0.35, 0.8,
  ));
  g.append(shape('ellipse', {
    cx: -r * 0.3, cy: -r * 0.34 * squash, rx: r * 0.3, ry: r * 0.14,
    fill: lit!, stroke: 'none', opacity: 0.85,
    transform: `rotate(-24 ${f2(-r * 0.3)} ${f2(-r * 0.34 * squash)})`,
  }));
  return g;
}

/** A crumpled paper ball: facets from an off-centre hub, each a warm white by
 *  its angle to the light. */
function paper(rng: Rng) {
  const g = svg('g');
  const r = rand(rng, 3.6, 4.6);
  const sides = randInt(rng, 9, 11);
  const pts = lump(rng, 0, 0, r, sides, 0.22);
  const hub = { x: rand(rng, -r * 0.25, r * 0.25), y: rand(rng, -r * 0.25, r * 0.25) };
  // A second ring halfway in, so facets are not all pie slices.
  const mid = pts.map(p => ({
    x: hub.x + (p.x - hub.x) * rand(rng, 0.42, 0.62),
    y: hub.y + (p.y - hub.y) * rand(rng, 0.42, 0.62),
  }));
  const tones = ['#fdfdfa', '#f1efe8', '#e0dccf', '#c6c0ae'];
  const tone = (ax: number, ay: number) => {
    // Brighter facing the up-left light, jittered.
    const len = Math.hypot(ax, ay) || 1;
    const facing = (-(ax / len) * 0.6 - (ay / len) * 0.8 + 1) / 2 + rand(rng, -0.22, 0.22);
    return tones[Math.max(0, Math.min(3, Math.floor((1 - facing) * 4)))]!;
  };
  const facet = (d: string, colour: string) =>
    shape('path', { d, fill: colour, stroke: '#b6ae9a', 'stroke-width': 0.12, 'stroke-linejoin': 'round' });
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    const a = pts[i]!; const b = pts[j]!;
    const ma = mid[i]!; const mb = mid[j]!;
    g.append(facet(poly([a, b, mb, ma]), tone((a.x + b.x) / 2 - hub.x, (a.y + b.y) / 2 - hub.y)));
    g.append(facet(poly([ma, mb, hub]),
      tone((ma.x + mb.x) / 2 - hub.x + rand(rng, -1, 1), (ma.y + mb.y) / 2 - hub.y + rand(rng, -1, 1))));
  }
  g.append(line(poly(pts), '#8f8672', 0.26));
  return g;
}

/** A dust ball: soft overlapping clumps, fibres and stray hairs, no outline. */
function dust(rng: Rng) {
  const g = svg('g');
  const r = rand(rng, 3, 4.2);
  const greys = ['#8d8478', '#a79e90', '#6f675c', '#b8b0a2'];
  const clumps = randInt(rng, 6, 8);
  for (let i = 0; i < clumps; i++) {
    const a = rng() * Math.PI * 2;
    const off = r * rand(rng, 0, 0.5);
    const pts = lump(rng, Math.cos(a) * off, Math.sin(a) * off * 0.8, r * rand(rng, 0.45, 0.75), 9, 0.3);
    g.append(fill(blob(pts), greys[i % greys.length]!, rand(rng, 0.32, 0.5)));
  }
  // Fibres: loose loops that start and end inside the ball.
  let d = '';
  for (let i = 0; i < 14; i++) {
    const a = rng() * Math.PI * 2;
    const b = a + rand(rng, 1.2, 2.6);
    const ra = r * rand(rng, 0.2, 0.9);
    const rb = r * rand(rng, 0.2, 0.9);
    const bend = r * rand(rng, 0.6, 1.3);
    const m = (a + b) / 2;
    d += ` M${f2(Math.cos(a) * ra)} ${f2(Math.sin(a) * ra * 0.8)}`
      + ` Q${f2(Math.cos(m) * bend)} ${f2(Math.sin(m) * bend * 0.8)} ${f2(Math.cos(b) * rb)} ${f2(Math.sin(b) * rb * 0.8)}`;
  }
  g.append(line(d.trim(), '#5c554b', 0.12, 0.7));
  // The hairs that got away.
  let hairs = '';
  for (let i = 0; i < 3; i++) {
    const a = rng() * Math.PI * 2;
    const len = r * rand(rng, 0.5, 0.9);
    hairs += ` M${f2(Math.cos(a) * r * 0.7)} ${f2(Math.sin(a) * r * 0.56)}`
      + ` q${f2(Math.cos(a + 0.9) * len * 0.6)} ${f2(Math.sin(a + 0.9) * len * 0.6)}`
      + ` ${f2(Math.cos(a) * len)} ${f2(Math.sin(a) * len)}`;
  }
  g.append(line(hairs.trim(), '#4a443c', 0.14, 0.75));
  return g;
}

/** Painted top, darker skirt. */
const CAP_TINTS = [
  ['#b94900', '#7f2f00'], ['#e0a21c', '#a3700c'], ['#6f8c33', '#48601c'], ['#3d3128', '#1f1812'], ['#d8d4c8', '#9a958a'],
];

/** A bottle cap from above; the crimped skirt is what makes it read. */
function cap(rng: Rng) {
  const g = svg('g');
  const [top, skirt] = CAP_TINTS[Math.floor(rng() * CAP_TINTS.length)]!;
  const r = rand(rng, 2.7, 3.2);
  const teeth = 21;
  let d = '';
  for (let i = 0; i < teeth * 2; i++) {
    const a = (i / (teeth * 2)) * Math.PI * 2;
    const rr = r * (i % 2 ? 0.9 : 1);
    d += `${i ? 'L' : 'M'}${f2(Math.cos(a) * rr)} ${f2(Math.sin(a) * rr)}`;
  }
  g.append(shape('path', { d: d + ' Z', fill: skirt!, stroke: '#1f1812', 'stroke-width': 0.18, 'stroke-linejoin': 'round' }));
  g.append(shape('circle', { r: r * 0.8, fill: top!, stroke: 'none' }));
  g.append(shape('circle', { r: r * 0.56, fill: 'none', stroke: skirt!, 'stroke-width': 0.26, opacity: 0.9 }));
  g.append(line(
    `M${f2(-r * 0.62)} ${f2(-r * 0.2)} A ${f2(r * 0.66)} ${f2(r * 0.66)} 0 0 1 ${f2(-r * 0.05)} ${f2(-r * 0.65)}`,
    '#fff6e0', 0.5, 0.6,
  ));
  g.append(line(
    `M${f2(r * 0.6)} ${f2(r * 0.25)} A ${f2(r * 0.66)} ${f2(r * 0.66)} 0 0 1 ${f2(r * 0.1)} ${f2(r * 0.64)}`,
    '#1f1812', 0.45, 0.25,
  ));
  return g;
}

/** The group a peeling piece is drawn in; only `peelAt()` writes to it. Inside
 *  the art, not its root, so shadowOf() clones it intact. `near` is the free
 *  end and `far` the stuck one along y; `half` is half the width. */
function peelGroup(near: number, far: number, half: number): SVGGElement {
  const g = svg('g');
  g.setAttribute('class', 'clean-peel');
  g.dataset.near = near.toFixed(2);
  g.dataset.far = far.toFixed(2);
  g.dataset.half = half.toFixed(2);
  return g;
}

let peelSeq = 0;

/** Give a peel group a fold: the art is clipped at the fold line and a paler
 *  flap, with shadow, folds back over it. */
function peelReady(peel: SVGGElement, back: string, edge: string) {
  const id = `clean-peel-${++peelSeq}`;
  const art = svg('g');
  art.setAttribute('clip-path', `url(#${id})`);
  art.append(...peel.childNodes);
  const clip = svg('clipPath');
  clip.id = id;
  clip.append(shape('rect', { class: 'clean-peel-cut', x: -50, y: -50, width: 100, height: 100 }));
  peel.append(
    clip, art,
    shape('path', { class: 'clean-peel-drop', d: '', fill: 'rgb(0 0 0 / 0.2)', stroke: 'none' }),
    shape('path', { class: 'clean-peel-flap', d: '', fill: back, stroke: edge, 'stroke-width': 0.12 }),
    shape('path', { class: 'clean-peel-flap', d: '', fill: 'rgb(255 253 246 / 0.3)', stroke: 'none' }),
  );
}

/** Foreshortening of the folded-back flap. */
const PEEL_FORE = 0.7;

/** Set how far a piece has peeled, 0 to 1, on it and its shadow. */
export function peelAt(node: SVGGElement, t: number) {
  const k = clamp01(t);
  for (const g of node.querySelectorAll<SVGGElement>('.clean-peel')) {
    const near = Number(g.dataset.near) || 0;
    const far = Number(g.dataset.far) || 0;
    const half = Number(g.dataset.half) || 0;
    // The fold line, running across the piece, from the free end to the stuck one.
    const fold = near + (far - near) * k;
    const cut = g.querySelector('.clean-peel-cut');
    // Untouched, nothing is cut: the rect reaches well past both ends.
    cut?.setAttribute('y', f2(k > 0 ? fold : -50));
    cut?.setAttribute('height', f2(k > 0 ? far - fold + 50 : 100));
    // Folded back, slightly wider at the free end (nearer the eye).
    const len = (fold - near) * PEEL_FORE;
    const end = fold + Math.sign(far - near) * len;
    const w = half * (1 + 0.1 * k);
    const flap = k > 0
      ? `M${f2(-half)} ${f2(fold)} L${f2(half)} ${f2(fold)} L${f2(w)} ${f2(end)} L${f2(-w)} ${f2(end)} Z`
      : '';
    for (const p of g.querySelectorAll('.clean-peel-flap')) p.setAttribute('d', flap);
    // Its shadow falls further the higher it stands.
    const drop = g.querySelector('.clean-peel-drop');
    drop?.setAttribute('d', flap);
    drop?.setAttribute('transform', `translate(${f2(0.5 * len * 0.25)} ${f2(0.7 * len * 0.25)})`);
  }
}

/** Yellowed paper, its edge, and the back of the tape where it has lifted. */
const TAPE_TINTS = [
  ['#e9dcb4', '#cfbf91', '#f5eed6'],
  ['#e3d3a6', '#c6b384', '#f1e8cb'],
  ['#efe4c4', '#d5c79e', '#f8f2de'],
];

/** A torn strip of masking tape along `y`, serrated ends, one corner lifted to
 *  show where to pull. */
function tape(rng: Rng) {
  const g = svg('g');
  const l = rand(rng, 9, 13);
  const w = rand(rng, 3, 3.8);
  const top = -l / 2;
  const bot = l / 2;
  const peel = peelGroup(top, bot, w / 2);
  const [body, edge, back] = TAPE_TINTS[Math.floor(rng() * TAPE_TINTS.length)]!;
  const teeth = 5;
  let d = `M${f2(-w / 2)} ${f2(top)}`;
  for (let i = 1; i <= teeth; i++)
    d += ` L${f2(-w / 2 + (w * i) / teeth)} ${f2(top + (i % 2 ? 0.45 : 0))}`;
  d += ` L${f2(w / 2)} ${f2(bot)}`;
  for (let i = 1; i <= teeth; i++)
    d += ` L${f2(w / 2 - (w * i) / teeth)} ${f2(bot - (i % 2 ? 0.45 : 0))}`;
  d += ' Z';
  peel.append(shape('path', { d, fill: body!, stroke: edge!, 'stroke-width': 0.14 }));
  // Crepe fibres, or it reads as plastic.
  let fibres = '';
  for (let i = 0; i < 7; i++) {
    const x = rand(rng, -w * 0.42, w * 0.42);
    const from = rand(rng, top + 0.6, top + l * 0.4);
    fibres += ` M${f2(x)} ${f2(from)} L${f2(x + rand(rng, -0.25, 0.25))} ${f2(from + rand(rng, l * 0.2, l * 0.5))}`;
  }
  peel.append(line(fibres.trim(), edge!, 0.09, 0.55));
  // The lifted corner and its shadow, on top of the strip.
  const lift = rand(rng, 1.8, 2.6);
  const fold = `M${f2(-w / 2)} ${f2(top + lift)} L${f2(w * 0.18)} ${f2(top - 0.1)} L${f2(-w * 0.1)} ${f2(top + lift * 1.15)} Z`;
  peel.append(fill(fold, 'rgb(0 0 0 / 0.16)', 1));
  peel.append(shape('path', {
    d: `M${f2(-w / 2 + 0.25)} ${f2(top + lift - 0.2)} L${f2(w * 0.12)} ${f2(top + 0.1)} L${f2(-w * 0.14)} ${f2(top + lift * 0.95)} Z`,
    fill: back!, stroke: edge!, 'stroke-width': 0.12,
  }));
  peelReady(peel, back!, edge!);
  g.append(peel);
  return g;
}

/** A sticky note curled at the top, in a note colour. `var(--note-N)` is set as
 *  a fill attribute, not a class, so shadowOf() can override it. */
function sticky(rng: Rng) {
  const g = svg('g');
  const s = rand(rng, 6.4, 7.6);
  const half = s / 2;
  const peel = peelGroup(-half, half, half);
  const tint = `var(--note-${1 + Math.floor(rng() * 4)})`;
  const curl = rand(rng, 1.1, 1.8);
  const lip = -half + curl;
  // The sheet, from under the curl down.
  peel.append(shape('path', {
    d: `M${f2(-half)} ${f2(lip)} L${f2(half)} ${f2(lip)} L${f2(half)} ${f2(half)} L${f2(-half)} ${f2(half)} Z`,
    fill: tint, stroke: 'rgb(0 0 0 / 0.16)', 'stroke-width': 0.12,
  }));
  // Two pen strokes, or it is just a square.
  let pen = '';
  for (let i = 0; i < 2; i++) {
    const y = lip + (i + 1) * (s - curl) * 0.3;
    pen += ` M${f2(-half * 0.55)} ${f2(y)} Q${f2(rand(rng, -1, 1))} ${f2(y - 0.35)} ${f2(half * rand(rng, 0.2, 0.6))} ${f2(y)}`;
  }
  peel.append(line(pen.trim(), 'rgb(40 34 26 / 0.45)', 0.16));
  // The lip's shadow, then the lip (paper's back, paler).
  peel.append(fill(
    `M${f2(-half)} ${f2(lip)} Q0 ${f2(lip + curl * 0.9)} ${f2(half)} ${f2(lip)}`
    + ` L${f2(half)} ${f2(lip + 0.55)} Q0 ${f2(lip + curl * 0.9 + 0.55)} ${f2(-half)} ${f2(lip + 0.55)} Z`,
    'rgb(0 0 0 / 0.13)',
  ));
  peel.append(shape('path', {
    d: `M${f2(-half)} ${f2(-half)} Q0 ${f2(-half + 0.7)} ${f2(half)} ${f2(-half)}`
      + ` L${f2(half)} ${f2(lip)} Q0 ${f2(lip + curl * 0.9)} ${f2(-half)} ${f2(lip)} Z`,
    fill: tint, stroke: 'rgb(0 0 0 / 0.14)', 'stroke-width': 0.12,
  }));
  peel.append(fill(
    `M${f2(-half)} ${f2(-half)} Q0 ${f2(-half + 0.7)} ${f2(half)} ${f2(-half)}`
    + ` L${f2(half)} ${f2(lip)} Q0 ${f2(lip + curl * 0.9)} ${f2(-half)} ${f2(lip)} Z`,
    'rgb(255 253 246 / 0.45)',
  ));
  peelReady(peel, tint, 'rgb(0 0 0 / 0.14)');
  g.append(peel);
  return g;
}

// ---- boot prints ---------------------------------------------------------

/** A print's grid side. Square (like every field, since `stamp()` derives the
 *  side from `cells.length`) and coarse for its small size. */
export const BOOT_GRID = 12;

/** Mud at a point in a print's 0..1 box: forefoot and heel with a gap at the
 *  arch, a rim, brickwork lugs (chevrons on the forefoot) and a thin smear in
 *  the grooves. */
export function bootAt(x: number, y: number): number {
  if (x < 0 || x > 1 || y < 0 || y > 1) return 0;
  // The arch.
  if (y > 0.56 && y < 0.64) return 0;
  // Round the toe and the heel, and pull the waist in.
  const cx = 0.5 + (y < 0.5 ? Math.sin(y * 6.0) * 0.03 : 0);
  // Half-width along the length.
  const half = y < 0.10 ? 0.30 * Math.sqrt(Math.max(0, y / 0.10))
    : y < 0.34 ? 0.30
      : y < 0.52 ? 0.30 - ((y - 0.34) / 0.18) * 0.12
        : y < 0.62 ? 0.18
          : y < 0.70 ? 0.18 + ((y - 0.62) / 0.08) * 0.06
            : y < 0.94 ? 0.24
              : 0.24 * Math.sqrt(Math.max(0, (1 - y) / 0.06));
  const off = Math.abs(x - cx);
  if (off >= half) return 0;
  // Soft at the outline: a boot presses its edge in last and least.
  const edge = smooth(0, 0.035, half - off);
  // Across the sole, 0 in the middle and 1 at its edge.
  const u = off / Math.max(half, 1e-3);
  // The rim, broken by the lug rows.
  if (u > 0.76) return edge * (0.7 + 0.3 * smooth(0.2, 0.4, Math.abs(((y * 14) % 1) - 0.5) * 2));
  const heel = y >= 0.6;
  const pitch = heel ? 0.068 : 0.074;
  // Chevrons: a row sits further from the toe at the sides than in the middle.
  const r = (y - (heel ? 0.645 : 0.035) - (heel ? 0 : u * 0.05)) / pitch;
  const row = Math.floor(r);
  const fr = r - row;
  const cols = heel ? 2 : 3;
  const c = ((x - cx) / half * 0.5 + 0.5) * cols + (row % 2 ? 0.5 : 0);
  const fc = c - Math.floor(c);
  const lug = smooth(0.12, 0.26, fr) * smooth(0.12, 0.26, 1 - fr)
    * smooth(0.08, 0.2, fc) * smooth(0.08, 0.2, 1 - fc);
  return edge * (0.14 + 0.86 * lug);
}

/** A print's grid predicate: rim and lugs, not the groove smear. */
export const bootMask = () => (x: number, y: number) => bootAt(x, y) > 0.4;

/** Paint one print: flat wet mud with fine grain and uneven pressure. */
export function paintBoot(
  ctx: CanvasRenderingContext2D, seed: number, w: number, h: number, rich: boolean,
) {
  const img = ctx.createImageData(w, h);
  const px = img.data;
  const [dr, dg, db] = MUD_WASH;
  for (let iy = 0; iy < h; iy++)
    for (let ix = 0; ix < w; ix++) {
      const x = (ix + 0.5) / w;
      const y = (iy + 0.5) / h;
      const i = (iy * w + ix) * 4;
      const k = bootAt(x, y);
      if (k <= 0.01) { px[i + 3] = 0; continue; }
      // The box is twice as tall as wide; y runs double to keep noise round.
      const press = clamp01(0.62 + 0.55 * fbm(x * 5, y * 10, seed, 2));
      const grain = rich ? gfbm(x * 40, y * 80, seed + 7, 2) : gnoise(x * 40, y * 80, seed + 7);
      // Thicker mud is darker; the smear in the grooves is thin and light.
      const lift = (1 - k) * 34 + (grain - 0.5) * 22;
      px[i] = Math.max(0, Math.min(255, dr + lift));
      px[i + 1] = Math.max(0, Math.min(255, dg + lift * 0.8));
      px[i + 2] = Math.max(0, Math.min(255, db + lift * 0.6));
      px[i + 3] = Math.max(0, Math.min(255, 235 * clamp01(k * press * 1.15)));
    }
  ctx.putImageData(img, 0, 0);
}

// ---- cobwebs -------------------------------------------------------------

/** A web strand's droop, rolled once so hit line and drawn line match. */
export const webSag = (span: number, rng: Rng) => span * rand(rng, 0.16, 0.28);

/** One side of a web's frame between two world points: two sagging strands,
 *  ties and hanging threads. The strand at `sag` is the hit line the radii land
 *  on. Deterministic from the ends. */
export function webPath(ax: number, ay: number, bx: number, by: number, sag: number) {
  const seed = (Math.round(ax * 13 + ay * 7 + bx * 3 + by) | 0) + 1;
  let turn = 0;
  const roll = () => hash(turn++, 17, seed);
  const mx = (ax + bx) / 2;
  const my = (ay + by) / 2;
  const at = (t: number, drop: number) => bend(ax, ay, bx, by, drop, t);
  const f1 = (v: number) => v.toFixed(1);
  // The frame thread and the doubling-back, a little above it.
  const sags = [sag, sag * 0.88];
  let d = '';
  for (const s of sags)
    d += ` M${f1(ax)} ${f1(ay)} Q${f1(mx)} ${f1(my + s)} ${f1(bx)} ${f1(by)}`;

  // Short ties between the two threads, gathered toward one end.
  const flip = roll() < 0.5;
  const threads = 7;
  for (let i = 1; i < threads; i++) {
    let t = (i / threads) ** 1.35;
    if (flip) t = 1 - t;
    t = Math.min(0.96, Math.max(0.04, t + (roll() - 0.5) * 0.03));
    for (let k = 0; k < sags.length - 1; k++) {
      // Not every thread survives, and fewer do far from the anchor.
      if (roll() < 0.18) continue;
      const p = at(t + (roll() - 0.5) * 0.02, sags[k]!);
      const q = at(t + (roll() - 0.5) * 0.02, sags[k + 1]!);
      const belly = Math.hypot(p.x - q.x, p.y - q.y) * 0.18;
      d += ` M${f1(p.x)} ${f1(p.y)} Q${f1((p.x + q.x) / 2 + belly * 0.6)} ${f1((p.y + q.y) / 2 + belly)} ${f1(q.x)} ${f1(q.y)}`;
    }
  }
  // Broken threads, hanging.
  const span = Math.hypot(bx - ax, by - ay);
  for (let i = 0; i < 3; i++) {
    const p = at(0.2 + roll() * 0.6, sags[0]!);
    const len = span * (0.05 + roll() * 0.08);
    d += ` M${f1(p.x)} ${f1(p.y)} q ${f1((roll() - 0.5) * len * 0.5)} ${f1(len * 0.6)} ${f1((roll() - 0.5) * len * 0.3)} ${f1(len)}`;
  }
  // Dust: zero-length segments, which a round line cap draws as dots.
  for (let i = 0; i < 6; i++) {
    const p = at(0.1 + roll() * 0.8, sags[Math.floor(roll() * sags.length)]!);
    d += ` M${f1(p.x)} ${f1(p.y)} l0.1 0`;
  }
  return d.trim();
}

/** Radii in a web: enough for a round spiral, few enough not to go solid. */
const RADII = 15;

/** Where the capture spiral starts and stops, hub to frame. */
const SPIRAL_IN = 0.17;
const SPIRAL_OUT = 0.9;

/** Turns of the capture spiral, and of the tight scaffold at the hub. */
const SPIRAL_TURNS = 4;
const HUB_TURNS = 2;

/** One side of the frame, the same numbers `webPath()` was given. */
type FrameSide ={ ax: number, ay: number, bx: number, by: number, sag: number };

/** A web's middle inside three frame sides: many radii from a low hub to points
 *  on the sagging frame curves, then one continuous spiral (never closed rings)
 *  across them. Deterministic. Returns hub and landing points for clean.ts's
 *  hit lines. */
export function webCore(
  sides: readonly FrameSide[],
): { d: string, hub: { x: number, y: number }, spokes: { x: number, y: number }[], drop: number[] } {
  const seed = (Math.round(
    sides[0]!.ax * 11 + sides[0]!.ay * 5 + sides[1]!.ax * 3 + sides[1]!.ay * 7
    + sides[2]!.ax * 2 + sides[2]!.ay,
  ) | 0) + 1;
  let turn = 0;
  const roll = () => hash(turn++, 23, seed);
  const f1 = (v: number) => v.toFixed(1);
  const sag = (sides[0]!.sag + sides[1]!.sag + sides[2]!.sag) / 3;

  // Centre from all six ends: the frame is three arcs with small gaps at the
  // cards, not a closed triangle.
  let cx = 0;
  let cy = 0;
  for (const s of sides) { cx += s.ax + s.bx; cy += s.ay + s.by; }
  // The hub sits lower: the web hangs.
  const hub = {
    x: cx / 6 + (roll() - 0.5) * sag * 0.3,
    y: cy / 6 + sag * (0.28 + roll() * 0.22),
  };

  /** A point at `u` in 0..3 round the sagging curves `webPath()` drew. */
  const onFrame = (u: number) => {
    const side = sides[Math.min(2, Math.floor(u))]!;
    return bend(side.ax, side.ay, side.bx, side.by, side.sag, u - Math.min(2, Math.floor(u)));
  };

  // Radii spaced along the frame, not by angle, which would bunch them.
  const spokes: { x: number, y: number }[] = [];
  const drop: number[] = [];
  for (let i = 0; i < RADII; i++) {
    const u = ((i + (roll() - 0.5) * 0.6) / RADII) * 3;
    spokes.push(onFrame(Math.min(2.999, Math.max(0, u))));
    drop.push(sag * (0.06 + roll() * 0.08));
  }

  /** A point `t` of the way out along radius `i`. */
  const along = (i: number, t: number) => {
    const s = spokes[i]!;
    return bend(hub.x, hub.y, s.x, s.y, drop[i]!, t);
  };

  let d = '';
  for (let i = 0; i < RADII; i++) {
    const s = spokes[i]!;
    d += ` M${f1(hub.x)} ${f1(hub.y)} Q${f1((hub.x + s.x) / 2)} ${f1((hub.y + s.y) / 2 + drop[i]!)} ${f1(s.x)} ${f1(s.y)}`;
  }

  // The capture spiral: one walk outward, a step per radius. Never closes.
  const steps = RADII * SPIRAL_TURNS;
  for (let k = 0; k < steps; k++) {
    // Some segments are gone.
    if (roll() < 0.1) continue;
    const t0 = SPIRAL_IN + ((SPIRAL_OUT - SPIRAL_IN) * k) / steps;
    const t1 = SPIRAL_IN + ((SPIRAL_OUT - SPIRAL_IN) * (k + 1)) / steps;
    const p = along(k % RADII, t0 + (roll() - 0.5) * 0.02);
    const q = along((k + 1) % RADII, t1 + (roll() - 0.5) * 0.02);
    // Bowed away from the hub and downward.
    const mx = (p.x + q.x) / 2;
    const my = (p.y + q.y) / 2;
    const out = Math.hypot(mx - hub.x, my - hub.y) || 1;
    const belly = Math.hypot(q.x - p.x, q.y - p.y) * (0.08 + roll() * 0.06);
    d += ` M${f1(p.x)} ${f1(p.y)} Q${f1(mx + ((mx - hub.x) / out) * belly)} ${f1(my + ((my - hub.y) / out) * belly + belly * 0.5)} ${f1(q.x)} ${f1(q.y)}`;
  }

  // Tight turns at the hub.
  for (let k = 0; k < RADII * HUB_TURNS; k++) {
    const t = 0.05 + (0.1 * k) / (RADII * HUB_TURNS);
    const p = along(k % RADII, t);
    const q = along((k + 1) % RADII, t);
    d += ` M${f1(p.x)} ${f1(p.y)} L${f1(q.x)} ${f1(q.y)}`;
  }

  // A broken thread or two hanging loose, and dust caught on the spiral.
  const reach = Math.hypot(spokes[0]!.x - hub.x, spokes[0]!.y - hub.y);
  for (let i = 0; i < 2; i++) {
    const p = along(Math.floor(roll() * RADII), 0.3 + roll() * 0.5);
    const len = reach * (0.07 + roll() * 0.12);
    d += ` M${f1(p.x)} ${f1(p.y)} q ${f1((roll() - 0.5) * len * 0.6)} ${f1(len * 0.6)} ${f1((roll() - 0.5) * len * 0.4)} ${f1(len)}`;
  }
  for (let i = 0; i < 5; i++) {
    const p = along(Math.floor(roll() * RADII), SPIRAL_IN + roll() * (SPIRAL_OUT - SPIRAL_IN));
    d += ` M${f1(p.x)} ${f1(p.y)} l0.1 0`;
  }
  return { d: d.trim(), hub, spokes, drop };
}

/** A web's strands, or with `shade` their offset shadow. A copy, not a filter,
 *  which would re-rasterise a board-sized surface at every zoom step. */
export function webNode(d: string, shade = false): SVGPathElement {
  const p = shape('path', { class: shade ? 'clean-web-shade' : 'clean-web', d });
  if (shade) p.setAttribute('transform', 'translate(0 1.5)');
  return p;
}

// ---- the spider ----------------------------------------------------------

/** Spider width with legs, world pixels; its viewBox matches. */
export const SPIDER_SIZE = 14;

/** The spider, head toward `-y`. Legs are in two alternating gait teams, not
 *  left and right (that reads as rowing); clean.css animates them. */
export function spiderNode(rng: Rng): SVGSVGElement {
  const host = svg('svg');
  host.setAttribute('class', 'clean-spider');
  const half = SPIDER_SIZE / 2;
  host.setAttribute('viewBox', `${-half} ${-half} ${SPIDER_SIZE} ${SPIDER_SIZE}`);
  // Warm dark, not black.
  const shell = '#2f231a';
  const back = '#241a12';
  const lit = '#6b5440';

  const legs: [SVGGElement, SVGGElement] = [svg('g'), svg('g')];
  legs[0].setAttribute('class', 'clean-spider-legs');
  legs[1].setAttribute('class', 'clean-spider-legs is-b');
  for (let i = 0; i < 4; i++) {
    // Front legs reach forward, back legs trail; knees are raised.
    const along = -2.2 + i * 1.5;
    const out = 2.6 + (i === 0 || i === 3 ? 0.6 : 1.1);
    const reach = out + rand(rng, 1.4, 2.2);
    const lift = -1.1 - rand(rng, 0.5, 1.1) + i * 0.25;
    for (const side of [-1, 1] as const) {
      const d = `M${f2(side * 0.9)} ${f2(along)}`
        + ` L${f2(side * out)} ${f2(along + lift)}`
        + ` L${f2(side * reach)} ${f2(along + lift + rand(rng, 1.6, 2.4))}`;
      // Alternate legs, mirrored across sides.
      legs[(i + (side > 0 ? 1 : 0)) % 2]!.append(line(d, shell, 0.5));
    }
  }

  const body = svg('g');
  // Abdomen behind (bigger), cephalothorax in front.
  body.append(shape('ellipse', { cx: 0, cy: 2.1, rx: 2.2, ry: 2.9, fill: back, stroke: 'none' }));
  body.append(shape('ellipse', { cx: 0, cy: -1.4, rx: 1.5, ry: 1.7, fill: shell, stroke: 'none' }));
  // A pale fleck on each, where the light is coming from.
  body.append(shape('ellipse', {
    cx: -0.7, cy: 1.1, rx: 0.7, ry: 1, fill: lit, stroke: 'none', opacity: 0.45,
    transform: 'rotate(-20 -0.7 1.1)',
  }));
  body.append(shape('circle', { cx: -0.5, cy: -1.8, r: 0.4, fill: lit, stroke: 'none', opacity: 0.4 }));
  // Palps.
  body.append(line('M-0.8 -2.4 L-1.7 -3.4', shell, 0.4));
  body.append(line('M0.8 -2.4 L1.7 -3.4', shell, 0.4));

  // Only this group turns: a CSS filter shadow on a turned element turns too.
  const turn = svg('g');
  turn.setAttribute('class', 'clean-spider-turn');
  turn.append(legs[0], legs[1], body);
  host.append(turn);
  return host;
}

// ---- the robot -----------------------------------------------------------

/** Robot width in world pixels. */
export const ROBOT_SIZE = 60;

/** The drawing's box, with room for the mop pad. */
export const ROBOT_BOX = ROBOT_SIZE + 16;

/** A robot vacuum from above. `body` turns with its heading (front toward `-y`);
 *  `host` does not, since it carries the CSS filter shadow and the lid's light,
 *  which must stay put. The mop pad is hidden until clean.ts fits it. */
export function robotNode(): { host: HTMLElement, body: SVGSVGElement } {
  const r = ROBOT_SIZE / 2;
  const half = ROBOT_BOX / 2;
  const box = `${-half} ${-half} ${ROBOT_BOX} ${ROBOT_BOX}`;
  const host = div('clean-robot');

  const body = svg('svg');
  body.setAttribute('class', 'clean-robot-body');
  body.setAttribute('viewBox', box);
  // The mop pad: fringed, a little wider than the robot.
  const mop = svg('g');
  mop.setAttribute('class', 'clean-robot-mop');
  mop.append(shape('circle', { r: r + 3.2, fill: '#d9d1c2', stroke: '#9c9282', 'stroke-width': 0.6 }));
  let fringe = '';
  for (let i = 0; i < 13; i++) {
    const a = Math.PI * (0.22 + (i / 12) * 0.56);
    const x = Math.cos(a) * (r + 2.4);
    const y = Math.sin(a) * (r + 2.4);
    fringe += ` M${f2(x)} ${f2(y)} l${f2(Math.cos(a) * 3.4)} ${f2(Math.sin(a) * 3.4)}`;
  }
  mop.append(line(fringe.trim(), '#b8ae9d', 0.9));
  body.append(mop);
  // No side brushes: at this size their bristles read as hair.
  body.append(shape('circle', { r: r - 0.5, fill: '#4a423a', stroke: '#2b2520', 'stroke-width': 0.8 }));
  // The bumper on the front half.
  const rim = `M${f2(-(r - 2.2))} 0 A ${f2(r - 2.2)} ${f2(r - 2.2)} 0 0 1 ${f2(r - 2.2)} 0`;
  body.append(line(rim, '#2b2520', 3.4));
  body.append(line(rim, '#6d6358', 0.6, 0.6));
  body.append(shape('circle', { r: r * 0.7, fill: '#6d6358', stroke: '#3a332c', 'stroke-width': 0.6 }));
  // A seam across the lid, and the button in the middle of it.
  body.append(line(`M${f2(-r * 0.68)} ${f2(r * 0.18)} L${f2(r * 0.68)} ${f2(r * 0.18)}`, '#3a332c', 0.5, 0.7));
  body.append(shape('circle', { r: r * 0.1, fill: '#554c43', stroke: '#3a332c', 'stroke-width': 0.4 }));
  // The light, at the front, with a little glow round it.
  body.append(shape('circle', { cy: -r * 0.52, r: 2.6, fill: '#e0a21c', stroke: 'none', opacity: 0.3 }));
  const lamp = shape('circle', { cy: -r * 0.52, r: 1.3, fill: '#f2b531', stroke: 'none' });
  lamp.setAttribute('class', 'clean-robot-lamp');
  body.append(lamp);

  // The room's light on the lid: upper left, whichever way the robot faces.
  const sheen = svg('svg');
  sheen.setAttribute('viewBox', box);
  sheen.append(shape('ellipse', {
    cx: -r * 0.22, cy: -r * 0.24, rx: r * 0.4, ry: r * 0.26,
    fill: '#8a8074', stroke: 'none', opacity: 0.4,
    transform: `rotate(-30 ${f2(-r * 0.22)} ${f2(-r * 0.24)})`,
  }));
  host.append(body, sheen);
  return { host, body };
}

