// Palette read off the pictures on the board. Analogous base plus a
// contrasting accent, hues/lightness/chroma from the photographs.
// Pure except samplePixels() at the foot (the only DOM touch); tests
// call extractPalette() with pixels directly.

import { clamp } from '../util.ts';
import { contrast, hex, maxChroma, mixHex, oklch, parseHex } from '../color.ts';
import { PALETTE_TOKENS } from '../layout-settings.ts';
export { PALETTE_TOKENS };
// tests/pigments.test.js, web/lab.html and ui/appearance.ts read colour through
// this module. By name, not `export *`, so a removed export breaks loudly here.
export { contrast, hex, oklch };

/**
 * One picture's pixels: an ImageData buffer, RGBA, as samplePixels() yields
 * them and as the tests hand them in directly.
 */
export type Chunk = Uint8ClampedArray;

/** A colour without its hue: what a pigment is worn at. */
export type Tone = { L: number, C: number };

/**
 * The three per-bin tallies census() keeps beside the vote, which are only ever
 * read as ratios - see toneAt().
 */
type ToneTally = { litSum: Float64Array, chrSum: Float64Array, toneWeight: Float64Array };

/** One pass over the pixels - see census(), which is the only thing that builds one. */
type Census = {
  votes: Float64Array,
  mass: Float64Array,
  tone: ToneTally,
  voters: number,
  vivid: number,
  key: number,
};

/** A bin that stood taller than its neighbours, before any of it is ranked. */
type BinPeak = { i: number, h: number, w: number };

/** A hue the board actually holds: the angle, its share of the board, its colour. */
export type Peak = { h: number, standing: number, tone: Tone | null };

/**
 * What the photographs were, as temper() bends the tables by them - and the
 * axis, which is not about the photographs at all. `tier` is the whimsy stop
 * the palette is built for: 0 pastel, 2 bold, 1 (or absent) the tables as
 * measured. Every field is optional and independent; null means "as measured".
 */
export type Traits = { vivid?: number, key?: number, tier?: number } | null;

/**
 * Which hue does which job - see rolesFor(). `tone` is the colour each of the
 * three photographed roles was measured at, or null where there is nothing to
 * measure and the tables stand.
 */
type Roles = {
  sheet: number,
  accent: number,
  leafy: number,
  warm: number,
  tone?: { sheet: Tone | null, accent: Tone | null, leafy: Tone | null },
};

/** A palette, as the tokens it is written to the document as: token -> #rrggbb. */
export type Vars = Record<string, string>;

// ---------------------------------------------------------------------------
// Which hues the pictures are made of
// ---------------------------------------------------------------------------

/** The shorter way round the wheel between two hues, in degrees. 0 to 180. */
const apart = (a: number, b: number) => { const d = Math.abs(a - b) % 360; return Math.min(d, 360 - d); };

/** 5-degree bins. Fine enough to tell teal from green, coarse enough to vote. */
const BINS = 72;

/** Below this chroma a pixel's hue is noise: counted, every board extracts to
 *  the same faint beige. Also read by tools/gen-tier-palettes.mjs. */
export const NEUTRAL_C = 0.045;

/** The second-try floor, for pale boards (chalk, sea glass) where nothing
 *  clears NEUTRAL_C. Still above black-and-white JPEG noise (under 0.01). */
const NEUTRAL_FAINT = 0.018;

/** Near-black and near-white carry a hue the eye does not read as one. */
const MIN_L = 0.12;
const MAX_L = 0.95;

/** The coloured share of opaque pixels at which a picture starts to vote, and
 *  at which it votes in full. Without it one stray pixel in a grey screenshot
 *  spends a whole vote. */
const COLOUR_MIN = 0.005;
const COLOUR_FULL = 0.02;

/** Degrees between two accepted hues; closer reads as one colour. About the
 *  presets' own closest gap. */
const MIN_SEP = 40;

/** A second or third hue needs this share of the leader's vote. Low, so one
 *  photograph in seven can supply the accent; above a smoothed shoulder (~0.05). */
const MIN_SHARE = 0.15;

/** A hue can be one, two or three voices, never more. */
const MAX_HUES = 3;

/** The hues a set of pictures is made of, strongest first. One picture, one
 *  vote, chroma weighting the pixels within it, so a vivid picture cannot
 *  outvote ten quiet ones. A picture with no colour is skipped. */
export function huesOf(chunks: Chunk[]) {
  return peaksOf(readBoard(chunks)).map(p => p.h);
}

/** How much of the board's colour each peak is, by mass. The vote says which
 *  hues are members and loses magnitude: a wisp of pale sky can be a whole
 *  vote. rolesFor() ranks on this. */
function standings(mass: Float64Array, peaks: BinPeak[]) {
  let total = 0;
  for (const v of mass) total += v;
  if (!total) return peaks.map(() => 0);
  // Summed over the same five-bin window the smoothing kernel spans, so a hue's
  // standing covers the same colour its peak does.
  return peaks.map(({ i }) => {
    let m = 0;
    for (let k = -2; k <= 2; k++) m += mass[(i + k + BINS) % BINS];
    return m / total;
  });
}

/** The census at the strictest floor that finds any colour at all. */
function readBoard(chunks: Chunk[]): Census {
  const strict = census(chunks, NEUTRAL_C);
  return strict.voters ? strict : census(chunks, NEUTRAL_FAINT);
}

/** One pass over the pixels: the hue vote, plus `vivid` (mean chroma of the
 *  coloured part) and `key` (mean lightness, neutrals included), each averaged
 *  per picture. */
function census(chunks: Chunk[], floor: number): Census {
  const votes = new Float64Array(BINS);
  const mass = new Float64Array(BINS);
  // Each hue's measured tone, weighted by chroma like the vote. See toneAt().
  const litSum = new Float64Array(BINS);
  const chrSum = new Float64Array(BINS);
  const toneWeight = new Float64Array(BINS);
  let voters = 0, vividSum = 0, keySum = 0, lit = 0;
  for (const px of chunks) {
    const one = new Float64Array(BINS);
    const oneL = new Float64Array(BINS);
    const oneC = new Float64Array(BINS);
    let weight = 0, coloured = 0, lSum = 0, opaque = 0;
    for (let i = 0; i + 3 < px.length; i += 4) {
      if (px[i + 3] < 128) continue;
      const { L, C, h } = oklch(px[i], px[i + 1], px[i + 2]);
      lSum += L; opaque++;
      if (L < MIN_L || L > MAX_L || C < floor) continue;
      const bin = Math.floor(h / 360 * BINS) % BINS;
      one[bin] += C;
      oneL[bin] += C * L;
      oneC[bin] += C * C;
      weight += C; coloured++;
    }
    if (opaque) { keySum += lSum / opaque; lit++; }
    if (!weight) continue;
    // What this picture's vote is worth.
    const trust = clamp((coloured / opaque - COLOUR_MIN) / (COLOUR_FULL - COLOUR_MIN), 0, 1);
    if (!trust) continue;
    for (let i = 0; i < BINS; i++) {
      votes[i] += trust * one[i] / weight;
      // Not divided by `weight` - deliberately, see standings().
      mass[i] += trust * one[i] / opaque;
      litSum[i] += trust * oneL[i];
      chrSum[i] += trust * oneC[i];
      toneWeight[i] += trust * one[i];
    }
    vividSum += trust * (weight / coloured);
    voters += trust;
  }
  return {
    votes,
    mass,
    tone: { litSum, chrSum, toneWeight },
    voters,
    vivid: voters ? vividSum / voters : 0,
    // No pixels at all counts as the reference picture, not a black one.
    key: lit ? keySum / lit : REF_KEY,
  };
}

/** The mean lightness and chroma of one hue over its five-bin window, or null
 *  where nothing voted. */
function toneAt({ litSum, chrSum, toneWeight }: ToneTally, i: number): Tone | null {
  let l = 0, c = 0, w = 0;
  for (let k = -2; k <= 2; k++) {
    const j = (i + k + BINS) % BINS;
    l += litSum[j]; c += chrSum[j]; w += toneWeight[j];
  }
  return w ? { L: l / w, C: c / w } : null;
}

/** The peaks of a hue vote, each with its standing and measured tone. */
function peaksOf({ votes, mass, tone, voters }: Census): Peak[] {
  if (!voters) return [];

  const smooth = new Float64Array(BINS);
  const K = [1, 2, 3, 2, 1], KSUM = 9;
  for (let i = 0; i < BINS; i++) {
    let sum = 0;
    for (let k = -2; k <= 2; k++) sum += K[k + 2] * votes[(i + k + BINS) % BINS];
    smooth[i] = sum / KSUM;
  }

  const peaks = [];
  for (let i = 0; i < BINS; i++) {
    const prev = smooth[(i - 1 + BINS) % BINS], next = smooth[(i + 1) % BINS];
    // `>=` on one side only, so a plateau of equal bins yields its first bin
    // once rather than every bin in it.
    if (smooth[i] > 0 && smooth[i] >= prev && smooth[i] > next) {
      peaks.push({ i, h: (i + 0.5) * 360 / BINS, w: smooth[i] });
    }
  }
  // A flat histogram (every pixel in one bin) has no local maximum - take the
  // largest bin. Real photos don't produce this; test fixtures and solids do.
  if (!peaks.length) {
    let best = 0;
    for (let i = 1; i < BINS; i++) if (smooth[i] > smooth[best]) best = i;
    if (smooth[best] <= 0) return [];
    peaks.push({ i: best, h: (best + 0.5) * 360 / BINS, w: smooth[best] });
  }
  peaks.sort((a, b) => b.w - a.w);

  // The sheet is the hue most pictures hold.
  const standing = standings(mass, peaks);
  const sheet = { ...peaks[0], standing: standing[0] };

  // Ordered by the score rolesFor() ranks on, so the likely accent is never
  // pruned for a hue with a marginally taller vote.
  const floor = sheet.w * MIN_SHARE;
  const rest = peaks
    .map((p, n) => ({ ...p, standing: standing[n] }))
    .slice(1)
    .filter(p => p.w >= floor)
    .sort((a, b) => (b.standing * facing(b.h, sheet.h) - a.standing * facing(a.h, sheet.h)) || (b.w - a.w));

  const out = [sheet];
  for (const p of rest) {
    if (out.length >= MAX_HUES) break;
    if (out.every(q => apart(p.h, q.h) >= MIN_SEP)) out.push(p);
  }
  return out.map(p => ({ h: p.h, standing: p.standing, tone: toneAt(tone, p.i) }));
}

// ---------------------------------------------------------------------------
// Turning hues into a palette
// ---------------------------------------------------------------------------

/**
 * Lightness and chroma for each paper and ink token, measured off the four
 * presets (tools/preset-oklch.mjs). Sheet chroma is held low on purpose: a
 * tinted sheet casts every photograph on it.
 */
const SHEET = {
  '--paper':      { L: 0.980, C: 0.007 },
  '--paper-2':    { L: 0.952, C: 0.010 },
  '--paper-3':    { L: 0.914, C: 0.015 },
  '--paper-card': { L: 0.993, C: 0.003 },
  '--ink':        { L: 0.268, C: 0.026 },
  '--ink-2':      { L: 0.437, C: 0.033 },
  '--ink-3':      { L: 0.611, C: 0.035 },
  '--rule':       { L: 0.878, C: 0.014 },
  '--rule-2':     { L: 0.776, C: 0.021 },
};

/** The pigment trio, means again. --accent-deep is the accent's hue, darker.
 *  The chroma is a mean of gamut-clipped values, as extraction is clipped. */
const PIGMENT = {
  '--accent':      { L: 0.548, C: 0.147 },
  '--accent-warm': { L: 0.730, C: 0.158 },
  '--accent-deep': { L: 0.415, C: 0.114 },
};

/** The bounds a measured colour is held to to be a button: lightness wide
 *  enough for every preset, and a chroma floor so no button prints grey. */
const WEARABLE_L = { min: 0.36, max: 0.78 };
const WEARABLE_C_MIN = 0.055;

/** A measured colour, held to what a pigment has to be. Null passes through. */
function wearable(tone: Tone | null | undefined): Tone | null {
  if (!tone) return null;
  return {
    L: clamp(tone.L, WEARABLE_L.min, WEARABLE_L.max),
    C: Math.max(tone.C, WEARABLE_C_MIN),
  };
}

/** --accent-deep from the accent: the presets' lightness step and chroma ratio. */
const DEEP_DROP = PIGMENT['--accent'].L - PIGMENT['--accent-deep'].L;
const DEEP_TEMPER = PIGMENT['--accent-deep'].C / PIGMENT['--accent'].C;

const deepen = (ink: Tone): Tone => ({ L: Math.max(0, ink.L - DEEP_DROP), C: ink.C * DEEP_TEMPER });

/** Amber in OKLCh degrees, and the most --accent-warm turns towards it. A fixed
 *  offset would cool half the hues. */
const WARM_ANCHOR = 75;
const WARM_TURN = 20;

/** How far --leafy turns from the sheet on a one-hue board: the middle of the
 *  presets' own gaps. */
const LEAFY_SOLO_TURN = 85;
const LEAFY = { L: 0.572, C: 0.111 };

// ---------------------------------------------------------------------------
// The scheme: which hue does which job
// ---------------------------------------------------------------------------

/** Hues closer than this are told apart by lightness instead. Only --leafy
 *  moves: the accent's lightness carries its contrast floor. */
const ANALOGOUS = 60;
const LEAFY_DROP = 0.07;

/**
 * A hue's weight towards being the accent: up to twice its standing when
 * opposite the sheet. Enough to settle a near tie, not to hand the job to a
 * wisp of sky. Every hue comes from the photographs; bare angles have no
 * standing, so distance decides alone.
 */
const facing = (h: number, sheet: number) => 1 + apart(h, sheet) / 180;

function rolesFor(hues: (number | Peak)[]): Roles {
  const [sheet, ...rest]: Peak[] =
    hues.map(p => (typeof p === 'number' ? { h: p, standing: 0, tone: null } : p));
  const score = (p: Peak) => p.standing * facing(p.h, sheet.h);
  const order = [...rest]
    .sort((a, b) => (score(b) - score(a)) || (apart(b.h, sheet.h) - apart(a.h, sheet.h)));
  const ranked = order.map(p => p.h);
  const tone = {
    sheet: sheet.tone || null,
    accent: order.length ? order[0].tone || null : sheet.tone || null,
    leafy: order.length > 1 ? order[1].tone || null : null,
  };
  return {
    tone,
    sheet: sheet.h,
    accent: ranked.length ? ranked[0] : sheet.h,
    // A third photographed hue if there is one, else between the two; only a
    // one-hue board invents a turn.
    leafy: ranked.length > 1 ? ranked[1]
      : ranked.length ? midHue(sheet.h, ranked[0])
        : (sheet.h + LEAFY_SOLO_TURN) % 360,
    // --accent-warm has no photographed hue left, so it is a relative of the sheet.
    warm: warmer(sheet.h),
  };
}

// ---------------------------------------------------------------------------
// The dials: what the photographs are, not just which hue they are
// ---------------------------------------------------------------------------

/** The vividness and lightness of an ordinary photo, where the tables stand as
 *  measured. */
const REF_VIVID = 0.065;
const REF_KEY = 0.62;

/** How far chroma is scaled by vividness. The ceiling is low because the tables
 *  already sit near the sRGB limit; the floor sets how quiet a grey board gets. */
const VIVID_FLOOR = 0.40;
const VIVID_CEIL = 1.35;

/** How far the sheet's lightness follows the pictures'. Barely upwards: near
 *  L 1.0 hex() returns white whatever the chroma. Only papers and rules move. */
const KEY_GAIN = 0.30;
const KEY_DOWN = 0.085;
const KEY_UP = 0.010;
const PAPERS = ['--paper', '--paper-2', '--paper-3', '--paper-card', '--rule', '--rule-2'];

/** The sheet at the plain end: near-white whatever the photos, keeping enough
 *  tint to differ from #fdfdfd. */
const PLAIN_PAPER = 0.985;
const PLAIN_TINT = 0.55;

// ---------------------------------------------------------------------------
// The ends of the axis, as what each does to a pigment
// ---------------------------------------------------------------------------
// Transforms on the measured tone, not replacement tables. The middle tier is
// the tables as measured.

/** Softish: chalk. Lightness pulled into a pastel band and chroma capped; L 0.80
 *  at full chroma is fluorescent. */
const PASTEL_L = 0.80;
const PASTEL_PULL = 0.75;
const PASTEL_C_SCALE = 0.75;
const PASTEL_C_MIN = 0.065;
const PASTEL_C_MAX = 0.13;

/** The Softish sheet: more dye on slightly deeper paper.
 *  tools/gen-tier-palettes.mjs uses the same numbers on the presets. */
export const PASTEL_DYE = 2.6;
export const PASTEL_PAPER_DROP = 0.008;

/** The Softish ink: a deep, chromatic version of the sheet's hue. The body ink
 *  lifts, since much below L 0.30 a dark colour reads as black; the cap keeps
 *  text reading as text. */
const PASTEL_INK_LIFT = 0.035;
const PASTEL_INK_C_SCALE = 2.8;
const PASTEL_INK_C_MIN = 0.06;
const PASTEL_INK_C_MAX = 0.095;

/** Harsh: poster. Each pigment goes to its hue's cusp lightness, where it holds
 *  most chroma. BOLD_C is past every hue's limit, so hex() clips to the limit. */
const BOLD_C = 0.40;
const CUSP_LO = 0.35, CUSP_HI = 0.95, CUSP_STEPS = 24;

/** The accent descends from its cusp until it has 3:1 against the sheet (the
 *  bar for a component): a chartreuse at its cusp is invisible on white. The
 *  label's contrast is repair()'s question. */
const BOLD_GROUND = 3;
const BOLD_STEP = 0.02;

/** The second voice takes the light register: washes and tints, never text. */
const BOLD_SECOND_L = 0.80;

// At Harsh the sheet is near-white, so the majority hue would vanish: the vote's
// winner takes the accent and the counter-colour becomes the second voice. That
// voice may turn COMPLEMENT_TURN degrees towards the accent's complement.
const BOLD_DEEP_L = 0.475;
const COMPLEMENT_TURN = 25;

/** The bold sheet's inks and rules, fixed at every hue so only the accent is
 *  loud. Papers follow PLAIN_PAPER. */
const BOLD_SHEET: Record<string, Tone> = {
  '--ink':    { L: 0.135, C: 0.012 },
  '--ink-2':  { L: 0.310, C: 0.018 },
  '--ink-3':  { L: 0.480, C: 0.022 },
  '--rule':   { L: 0.800, C: 0.008 },
  '--rule-2': { L: 0.640, C: 0.012 },
};

/** A pigment dressed for the soft end. Exported for tools/gen-tier-palettes.mjs. */
export const pastel = (t: Tone): Tone => ({
  L: t.L + (PASTEL_L - t.L) * PASTEL_PULL,
  C: clamp(t.C * PASTEL_C_SCALE, PASTEL_C_MIN, PASTEL_C_MAX),
});

/**
 * An ink dressed for the soft end. `token` because only the body ink takes the
 * lift - see PASTEL_INK_LIFT. Exported for tools/gen-tier-palettes.mjs.
 */
export const pastelInk = (t: Tone, token: string): Tone => ({
  L: t.L + (token === '--ink' ? PASTEL_INK_LIFT : 0),
  C: clamp(t.C * PASTEL_INK_C_SCALE, PASTEL_INK_C_MIN, PASTEL_INK_C_MAX),
});

/** The lightness at which this hue holds most chroma, by a coarse walk. */
export function cuspL(h: number): number {
  let best = CUSP_LO, most = -1;
  for (let i = 0; i <= CUSP_STEPS; i++) {
    const L = CUSP_LO + (CUSP_HI - CUSP_LO) * (i / CUSP_STEPS);
    const c = maxChroma(L, h, BOLD_C);
    if (c > most) { most = c; best = L; }
  }
  return best;
}

/** A pigment dressed for the plain end. Exported for tools/gen-tier-palettes.mjs. */
export const bolden = (t: Tone, h: number): Tone =>
  ({ L: t.L + (cuspL(h) - t.L), C: BOLD_C });

/** The plain end's supporting registers. Extraction uses `boldSecond`;
 *  `boldDeep` is for the authored palettes in tools/gen-tier-palettes.mjs. */
export const boldSecond = (): Tone => ({ L: BOLD_SECOND_L, C: BOLD_C });
export const boldDeep = (): Tone => ({ L: BOLD_DEEP_L, C: BOLD_C });

/** `h` turned towards `target` by at most `limit` degrees, the short way round. */
const toward = (h: number, target: number, limit: number) => {
  const d = ((target - h + 540) % 360) - 180;
  return h + Math.sign(d) * Math.min(Math.abs(d), limit);
};

/** A bold accent walked down until it reads on `paper`, stopping at CUSP_LO.
 *  Exported for tools/gen-tier-palettes.mjs. */
export function toGround(t: Tone, h: number, paper: string): Tone {
  let L = t.L;
  while (L > CUSP_LO && contrast(hex(L, t.C, h), paper) < BOLD_GROUND) L -= BOLD_STEP;
  return { L: Math.max(L, CUSP_LO), C: t.C };
}

/** The plain end's second voice hue, or null when it matches the accent's: a
 *  one-hue board has none. */
export function counterTurn(h: number, accentH: number): number | null {
  if (apart(h, accentH) < MIN_SEP) return null;
  return (toward(h, accentH + 180, COMPLEMENT_TURN) + 360) % 360;
}

/** What a tier does to one pigment, given the hue it will be worn at. */
type Dress = (t: Tone, h: number) => Tone;

/** The middle: the tables as measured, untouched by design. */
const asIs: Dress = t => t;

const dressFor = (tier: number | undefined): Dress =>
  tier === 0 ? t => pastel(t) : tier === 2 ? bolden : asIs;

/** The tables, bent by what the photographs are. The square root keeps vividness
 *  a dial: a straight ratio pins most boards to one stop. */
function temper(traits: Traits) {
  const scale = traits?.vivid != null
    ? clamp(Math.sqrt(traits.vivid / REF_VIVID), VIVID_FLOOR, VIVID_CEIL) : 1;
  const key = traits?.key != null
    ? clamp((traits.key - REF_KEY) * KEY_GAIN, -KEY_DOWN, KEY_UP) : 0;
  // At the plain end the sheet is white whatever the pictures were.
  const bold = traits?.tier === 2, soft = traits?.tier === 0;
  const shift = bold ? PLAIN_PAPER - SHEET['--paper'].L
    : key - (soft ? PASTEL_PAPER_DROP : 0);
  const paperDye = bold ? scale * PLAIN_TINT : soft ? scale * PASTEL_DYE : scale;
  const inkDye = bold ? scale * PLAIN_TINT : scale;
  const sheet: Record<string, Tone> = {}, pigment: Record<string, Tone> = {};
  for (const [key, { L, C }] of Object.entries(SHEET)) {
    const paper = PAPERS.includes(key);
    sheet[key] = bold && BOLD_SHEET[key] ? { ...BOLD_SHEET[key] }
      : soft && !paper ? pastelInk({ L, C: C * scale }, key)
      : { L: paper ? clamp(L + shift, 0, 1) : L, C: C * (paper ? paperDye : inkDye) };
  }
  for (const [key, { L, C }] of Object.entries(PIGMENT)) pigment[key] = { L, C: C * scale };
  return { sheet, pigment, leafy: { L: LEAFY.L, C: LEAFY.C * scale } };
}

/** Contrast floors against the sheet for repair(): body ink, then secondary and
 *  faint. The accent has to carry a button. */
const FLOOR = {
  '--ink': 7,
  '--ink-2': 4.5,
  '--ink-3': 2.2,
};
const ACCENT_FLOOR = 4.5;

/** A full set of pigment tokens from one to three hues, given as bare angles or
 *  peaks. Without `traits` the tables stand as measured. */
export function paletteFor(hues: (number | Peak)[], traits: Traits = null) {
  if (!hues.length) return null;
  return build(rolesFor(hues), traits);
}

function build(roles: Roles, traits: Traits): Vars {
  const { sheet, pigment, leafy } = temper(traits);
  const dress = dressFor(traits?.tier);
  const vars: Vars = {};

  for (const [key, { L, C }] of Object.entries(sheet)) vars[key] = hex(L, C, roles.sheet);

  // Hues are normalised here because the cusp search dresses by the printed angle.
  const bold = traits?.tier === 2;
  // The Harsh seat swap (see COMPLEMENT_TURN), on a multi-hue board only.
  const swap = bold && apart(roles.sheet, roles.accent) >= MIN_SEP;
  const accentH = ((swap ? roles.sheet : roles.accent) + 360) % 360;
  const secondH = (swap ? counterTurn(roles.accent, accentH) : roles.leafy) ?? roles.leafy;
  const leafyH = (secondH + 360) % 360;
  const washH = ((swap ? roles.leafy : roles.warm) + 360) % 360;

  // At the plain end --accent is the fill at the cusp and --accent-text walks
  // down until legible.
  const accentTone = swap ? roles.tone?.sheet : roles.tone?.accent;
  const accentInk = dress(wearable(accentTone) || pigment['--accent'], accentH);
  if (bold) {
    const text = toGround(accentInk, accentH, vars['--paper']);
    vars['--accent-text'] = hex(text.L, text.C, accentH);
  }
  const leafyBase = wearable(roles.tone?.leafy) || leafy;
  const leafyInk = bold ? boldSecond() : dress(leafyBase, leafyH);

  for (const [key, { L, C }] of Object.entries(pigment)) {
    // No photograph supplied --accent-warm, so it keeps the table's tone.
    if (key === '--accent-warm') {
      const warm = bold ? boldSecond() : dress({ L, C }, washH);
      vars[key] = hex(warm.L, warm.C, washH);
      continue;
    }
    const ink = key === '--accent-deep' ? deepen(accentInk) : accentInk;
    vars[key] = hex(ink.L, ink.C, accentH);
  }

  // See ANALOGOUS. Not at the plain end, whose lightnesses are already apart.
  const crowded = !bold && apart(roles.accent, roles.leafy) < ANALOGOUS;
  vars['--leafy'] =
    hex(crowded ? leafyInk.L - LEAFY_DROP : leafyInk.L, leafyInk.C, leafyH);

  return repair(vars, roles, sheet, accentInk, traits?.tier);
}

/** Push lightness apart until the palette is legible. Only L moves: hue is the
 *  photographs', and spending chroma trades legibility for grey. Works from the
 *  tempered tables, not SHEET and PIGMENT. */
function repair(vars: Vars, roles: Roles, sheet: Record<string, Tone>, accentInk: Tone,
  tier?: number): Vars {
  const paper = vars['--paper'];
  for (const [key, floor] of Object.entries(FLOOR)) {
    const { C } = sheet[key];
    let { L } = sheet[key];
    for (let i = 0; i < 40 && contrast(vars[key], paper) < floor; i++) {
      L = Math.max(0, L - 0.02);
      vars[key] = hex(L, C, roles.sheet);
      if (L === 0) break;
    }
  }

  // The label on the accent is the sheet mixed towards white, tested as it
  // renders. A hue that cannot carry it gets an ink label.
  const light = mixHex(paper, '#ffffff', 0.55);

  // Neither end of the axis darkens the accent (it would undo pastel or bold):
  // the label is chosen instead.
  if (tier === 0 || tier === 2) {
    vars['--accent-fg'] =
      contrast(vars['--accent'], vars['--ink']) >= contrast(vars['--accent'], light)
        ? vars['--ink'] : light;
    return alias(vars);
  }
  const { C } = accentInk;
  let { L } = accentInk;
  for (let i = 0; i < 40 && contrast(vars['--accent'], light) < ACCENT_FLOOR; i++) {
    L = Math.max(0, L - 0.02);
    vars['--accent'] = hex(L, C, roles.accent);
    if (L === 0) break;
  }
  // Always named: applying a look only adds tokens, so the last one would linger.
  vars['--accent-fg'] = light;
  if (contrast(vars['--accent'], light) < ACCENT_FLOOR) {
    // Yellows run out of gamut first: use an ink label and the wanted lightness.
    vars['--accent'] = hex(accentInk.L, accentInk.C, roles.accent);
    vars['--accent-fg'] = vars['--ink'];
  }
  return alias(vars);
}

/** --accent-text where the tier set none, written out so a Harsh value cannot
 *  linger into the next palette. */
function alias(vars: Vars): Vars {
  vars['--accent-text'] ||= vars['--accent'];
  return vars;
}

/**
 * A whole palette from one chosen colour, the Pigment control. Its hue builds
 * the sheet and the exact pick stays as --accent, so the label moves for
 * contrast, never the accent. Null for a grey or a malformed value.
 */
export function paletteFromAccent(picked: string, { tier = 1 }: { tier?: number } = {}) {
  if (!/^#[0-9a-f]{6}$/i.test(picked)) return null;
  const chosen = picked.toLowerCase();
  const { C, h } = oklch(...parseHex(chosen));
  // A grey's hue is rounding noise.
  if (C < NEUTRAL_C) return null;

  const vars = build(
    { sheet: h, accent: h, leafy: (h + LEAFY_SOLO_TURN) % 360, warm: warmer(h) },
    { tier });
  return wearPick(vars, chosen);
}

/** Put a hand-picked colour on a built palette as its accent. */
function wearPick(vars: Record<string, string>, chosen: string) {
  vars['--accent'] = chosen;
  // The text form follows the pick too, even at the plain end.
  vars['--accent-text'] = chosen;
  const light = mixHex(vars['--paper'], '#ffffff', 0.55);
  vars['--accent-fg'] =
    contrast(chosen, light) >= contrast(chosen, vars['--ink']) ? light : vars['--ink'];
  return vars;
}

/** A palette with no hue and the pick as accent, for the debug wallpaper switch
 *  (ui/wallpaper.ts). The Pigment row refuses a grey. */
export function neutralPalette(picked: string, { tier = 1 }: { tier?: number } = {}) {
  if (!/^#[0-9a-f]{6}$/i.test(picked)) return null;
  const chosen = picked.toLowerCase();
  const vars = build({ sheet: 0, accent: 0, leafy: 0, warm: 0 }, { tier });
  for (const [key, value] of Object.entries(vars)) vars[key] = hex(oklch(...parseHex(value)).L, 0, 0);
  return wearPick(vars, chosen);
}

// ---------------------------------------------------------------------------
// The dark sheet
// ---------------------------------------------------------------------------

/** The dark sheet's OKLCh lightness per tier (tokens.css, 3b). */
const DARK_PAPER = [0.245, 0.215, 0.175];
/** Middle tier: a darker light ink means a deeper night, or the four presets
 *  are one charcoal. */
const DARK_DEPTH = 0.6, DARK_DEPTH_MAX = 0.03;
/** The dark sheet takes more of its hue than the light one, which would read as
 *  grey down there; capped per tier. */
const DARK_SHEET_DYE = 2.2;
const DARK_SHEET_C = [0.024, 0.016, 0.012];
/** Cream (hue 90) turns olive-brown when dark, so warm sheets in that band turn
 *  towards red, most at its middle. Chroma stays. */
const MUD_H = 90, MUD_WIDTH = 25, DARK_UNMUD = 36;
/** If that turn brings the sheet's hue near the accent's, the accent keeps its
 *  hue and climbs towards this lightness. */
const DARK_NEAR_L = 0.71, DARK_NEAR_SPAN = 16;
const unmud = (h: number) =>
  h - DARK_UNMUD * Math.max(0, 1 - Math.abs(((h - MUD_H + 540) % 360) - 180) / MUD_WIDTH);
/** The print on it. Not white: white on near-black is glare, not type. */
const DARK_INK = 0.93;
/** A card stands above the sheet, and in the dark nearer is lighter. */
const DARK_CARD_LIFT = 0.045;
/** Under 1 spreads the steps nearest the sheet, which the eye reads smaller in the
 *  dark - and keeps the hover well (--paper-2) clear above the card it shows on. */
const DARK_SPREAD = 0.7;
/** The most colour light print may carry before it reads as coloured type, per tier:
 *  Softish writes in a coloured pen, Harsh in white. */
const DARK_PRINT_C = [0.06, 0.04, 0.025];
/** The accent has to read as words on the dark sheet; washes and second voices only as marks. */
const DARK_ACCENT_GROUND = 4.5;
/** 3 let leafy through at L 0.57, a mud nobody would call a second voice. */
const DARK_VOICE_GROUND = 3.6;
/** How much of the light accent-to-deep step --accent-deep keeps, taken the other way. */
const DARK_DEEP_SHARE = 0.7;
/** How far up a pigment may climb towards its hue's cusp - see lift(). The
 *  second voices stop a step under the accent, so the three stay told apart
 *  by lightness as well as hue, as the light palettes are. */
const DARK_REACH = 0.72;
const DARK_VOICE_REACH = 0.64;
/** Above this a deeper accent has no room to rise, and goes down instead - Harsh's neon. */
const DARK_DEEP_ROOF = 0.88;

/** How far across --rule-2 may go. Harsh draws its lines at full ink, which in the
 *  dark is a white line that glares; this keeps every tier's line a line. */
const DARK_LINE = 0.42;
/** The sheet's ramp: every token between paper and ink, each keeping its place on the way across. */
const RAMP = ['--paper-2', '--paper-3', '--rule', '--rule-2', '--ink', '--ink-2', '--ink-3'];

/** A pigment raised until it clears `ground` on the dark sheet, keeping its share
 *  of the hue's maximum chroma, not its chroma, so acid does not turn olive. */
function lift(t: Tone, h: number, paper: string, ground: number, reach = DARK_REACH, near = 0): Tone {
  const share = clamp(t.C / Math.max(maxChroma(t.L, h, BOLD_C), 1e-4), 0, 1);
  const at = (L: number) => share * maxChroma(L, h, BOLD_C);
  let L = t.L;
  while (L < CUSP_HI && contrast(hex(L, at(L), h), paper) < ground) L += BOLD_STEP;
  // On towards the cusp if higher (teal holds little where it first clears),
  // capped so a light hue stays a pigment.
  L = Math.min(Math.max(L, Math.min(cuspL(h), reach)), CUSP_HI);
  // Sheet near this hue: separate by lightness, at full chroma or it washes out.
  if (near > 0) {
    L = Math.max(L, L + (DARK_NEAR_L - L) * near);
    const wall = maxChroma(L, h, BOLD_C);
    return { L, C: at(L) + (wall - at(L)) * near };
  }
  return { L, C: at(L) };
}

/**
 * A light palette's dark twin, token for token, for the presets
 * (tools/gen-dark-palettes.mjs) and for painted palettes alike. The board keeps
 * the light one. Each ramp token keeps its place between paper and ink; the
 * card lifts above the sheet. Only tokens given as #rrggbb come back.
 */
export function darkSheet(vars: Vars, tier = 1): Vars {
  const read = (key: string) =>
    (/^#[0-9a-f]{6}$/i.test(vars[key] || '') ? oklch(...parseHex(vars[key])) : null);
  const paper = read('--paper'), ink = read('--ink');
  const sheetH = unmud(paper?.h ?? ink?.h ?? 0);
  const fromP = paper?.L ?? SHEET['--paper'].L, fromI = ink?.L ?? SHEET['--ink'].L;
  const depth = tier === 1
    ? clamp((fromI - SHEET['--ink'].L) * DARK_DEPTH, -DARK_DEPTH_MAX, DARK_DEPTH_MAX) : 0;
  const P = (DARK_PAPER[tier] ?? DARK_PAPER[1]) + depth;
  const printC = DARK_PRINT_C[tier] ?? DARK_PRINT_C[1];
  const sheetC = Math.min((paper?.C ?? 0) * DARK_SHEET_DYE, DARK_SHEET_C[tier] ?? DARK_SHEET_C[1]);
  const ground = hex(P, sheetC, sheetH);
  const out: Vars = {};
  if (paper) out['--paper'] = ground;

  // The sheet's hue, not the card's own: a near-white card's angle is rounding noise.
  if (read('--paper-card')) out['--paper-card'] = hex(P + DARK_CARD_LIFT, sheetC, sheetH);
  // The three ink floors, asked by any ramp token's name.
  const floors: Partial<Record<string, number>> = FLOOR;
  for (const key of RAMP) {
    const t = read(key);
    if (!t) continue;
    const at = clamp((fromP - t.L) / Math.max(fromP - fromI, 0.1), 0, key === '--rule-2' ? DARK_LINE : 1);
    let L = P + at ** DARK_SPREAD * (DARK_INK - P);
    // The paper's half of the ramp takes the sheet's dye, or it reads greyer than the sheet.
    const C = at < 0.5 ? Math.min(t.C * DARK_SHEET_DYE, DARK_SHEET_C[tier] ?? DARK_SHEET_C[1])
      : Math.min(t.C, printC);
    // And the sheet's turn out of the mud; light print in that band is cream, and stays.
    const h = at < 0.5 ? unmud(t.h) : t.h;
    // The light floors, held the other way: up, not down.
    const floor = floors[key];
    while (floor && L < 1 && contrast(hex(L, C, h), ground) < floor) L += 0.02;
    // A rule has no more contrast on the dark than it had on the light.
    if (paper && (key === '--rule' || key === '--rule-2')) {
      const was = contrast(vars[key], vars['--paper']);
      while (L > P && contrast(hex(L, C, h), ground) > was) L -= 0.01;
    }
    out[key] = hex(Math.min(L, 1), C, h);
  }

  const accent = read('--accent');
  if (accent) {
    const lost = paper ? apart(paper.h, accent.h) - apart(sheetH, accent.h) : 0;
    const accentH = accent.h;
    const a = lift(accent, accentH, ground, DARK_ACCENT_GROUND, DARK_REACH, clamp(lost / DARK_NEAR_SPAN, 0, 1));
    out['--accent'] = hex(a.L, a.C, accentH);
    // Already readable as words, so the text form is the fill again.
    if (vars['--accent-text']) out['--accent-text'] = out['--accent'];
    const deep = read('--accent-deep');
    if (deep) {
      const step = (accent.L - deep.L) * DARK_DEEP_SHARE;
      const L = a.L + step <= DARK_DEEP_ROOF ? a.L + step : a.L - step;
      out['--accent-deep'] = hex(L, a.C * (accent.C ? deep.C / accent.C : 1), deep.h);
    }
    // A raised accent wants a dark label, nearly always: whichever reads better.
    const under = hex(Math.max(P - 0.06, 0.1), sheetC, sheetH);
    const over = hex(0.985, sheetC / 2, sheetH);
    if (vars['--accent-fg']) {
      out['--accent-fg'] = contrast(out['--accent'], under) >= contrast(out['--accent'], over) ? under : over;
    }
  }
  for (const key of ['--accent-warm', '--leafy']) {
    const t = read(key);
    if (!t) continue;
    const v = lift(t, t.h, ground, DARK_VOICE_GROUND, DARK_VOICE_REACH);
    out[key] = hex(v.L, v.C, t.h);
  }
  return out;
}

/** Halfway between two hues, the short way round the wheel. */
function midHue(a: number, b: number) {
  const d = ((b - a + 540) % 360) - 180;
  return (a + d / 2 + 360) % 360;
}

/** A hue turned towards the ambers, by WARM_TURN at most. */
function warmer(h: number) {
  return toward(h, WARM_ANCHOR, WARM_TURN);
}

/** Pixels in, tokens out. Null when the pictures have no colour, so the caller
 *  leaves the look alone. */
export function extractPalette(chunks: Chunk[], { tier = 1 }: { tier?: number } = {}) {
  const board = readBoard(chunks);
  // Peaks, not huesOf(): rolesFor() ranks on standing.
  const hues = peaksOf(board);
  if (!hues.length) return null;
  return paletteFor(hues, { vivid: board.vivid, key: board.key, tier });
}

/** One picture's dominant colours as #rrggbb, strongest first, at their measured
 *  tone. At most `n`; none for a picture with no colour. */
export function dominantColors(chunk: Chunk, n = 5) {
  const peaks = peaksOf(readBoard([chunk]));
  const out = [];
  for (const p of peaks) {
    if (out.length >= n) break;
    if (!p.tone) continue;
    out.push(hex(p.tone.L, p.tone.C, p.h));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Reading the board
// ---------------------------------------------------------------------------

/** Pictures read by default, newest first; the limit is decode cost.
 *  `paletteSources: 0` arrives as ALL_SOURCES_MAX. */
export const MAX_SOURCES = 24;

/** The hard cap on "Every photo": past about 120 the hues converge and only the cost grows. */
export const ALL_SOURCES_MAX = 120;

/** Each one drawn this big. 48x48 is 2304 pixels, and enough to vote with. */
const SAMPLE = 48;

/** Pixels from a list of image URLs, drawn down to 48x48 so noise and JPEG
 *  artefacts do not vote. A picture that fails is skipped. */
export async function samplePixels(urls: string[], limit = MAX_SOURCES) {
  const ctx = sampler();
  if (!ctx) return [];
  // A falsy limit means the default, not none.
  const asked = limit || MAX_SOURCES;
  const n = Math.max(1, Math.min(asked, ALL_SOURCES_MAX));
  const out = [];
  for (const url of urls.slice(0, n)) {
    try {
      const src = await frameFor(url);
      // Or a transparent PNG votes with the picture drawn before it.
      ctx.clearRect(0, 0, SAMPLE, SAMPLE);
      ctx.drawImage(src, 0, 0, SAMPLE, SAMPLE);
      out.push(ctx.getImageData(0, 0, SAMPLE, SAMPLE).data);
      if ('close' in src) src.close();
    } catch { /* one picture, one lost vote */ }
  }
  return out;
}

/** A 48x48 context: OffscreenCanvas, else a <canvas>. */
function sampler() {
  try {
    if (typeof OffscreenCanvas === 'function') {
      const ctx = new OffscreenCanvas(SAMPLE, SAMPLE)
        .getContext('2d', { willReadFrequently: true });
      if (ctx) return ctx;
    }
  } catch { /* fall through to the DOM */ }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SAMPLE;
  return canvas.getContext('2d', { willReadFrequently: true });
}

/** The picture at `url` for drawImage(). Decoded from a blob first, because
 *  Firefox will not decode a type-less asset in an <img>; that is the fallback. */
async function frameFor(url: string): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(await (await fetch(url)).blob());
  } catch { /* fall through to the element */ }
  const img = new Image();
  img.src = url;
  await img.decode();
  return img;
}
