// The Collage letters pop-up's sums: which letters it takes, what each is made
// of, where every cut-out lies in one, and how the paper is cut. No DOM: a letter
// comes in as a grid of cells and everything goes out in cells. The same `rnd`
// gives the same collage. ui/collage.ts draws it.

import { mulberry32 } from '../perf/frames.ts';
import { clamp } from '../util.ts';

export { mulberry32 as seeded };

type Rnd = () => number;

const MAX_LETTERS = 80;

/** A space, and the letters, numbers and signs there are in fraunces-latin, fraunces-latin-ext and lora-cyrillic. */
const DRAWN = /[ -~¡-¬®-ňŊ-žȘ-țẞ–—‘’‚“”„†•…‹›€™№Ѐ-џҐґ]/;

/** What was typed, down to the letters that can be drawn. Its spaces are left as typed, or one could not be typed before a word. */
export const lettersOf = (typed: string) =>
  [...typed.normalize('NFC').replace(/\s/g, ' ')].filter(c => DRAWN.test(c)).slice(0, MAX_LETTERS).join('');

/**
 * A text broken where its letters come out biggest in a picture `ratio` times as wide
 * as it is high. `across` is how wide a line of text is, `pitch` how far apart two are.
 */
export function linesOf(text: string, across: (line: string) => number, pitch: number, ratio: number): string[] {
  const words = text.split(' '), run = (from: number, to: number) => words.slice(from, to).join(' ');
  const wide = words.map((_, from) => words.slice(from).map((_, n) => across(run(from, from + n + 1))));
  let best: string[] = [], top = 0;
  // The lines can only be as wide as some run of words is. Narrowest first, so of two as good the more even wins.
  for (const most of wide.flat().sort((a, b) => a - b)) {
    const lines: string[] = [];
    let widest = 0;
    for (let from = 0; from < words.length;) {
      let n = 1;
      while (wide[from][n] <= most) n++;
      widest = Math.max(widest, wide[from][n - 1]);
      lines.push(run(from, from += n));
    }
    const big = Math.min(ratio / widest, 1 / (lines.length * pitch));
    if (big > top) { top = big; best = lines; }
  }
  return best;
}

/**
 * How long the biggest pieces are, in cells, in a text of so many letters: the more there are the
 * smaller each is seen, and pieces the size a word has turn to gravel. In steps, or every letter
 * typed would pack them all again. The slider's 56 comes to 84, the most cover() has hairs for.
 */
export const bigFor = (size: number, letters: number) => size * (letters > 24 ? 1.5 : letters > 10 ? 1.25 : 1);

/** One option for each of `n` letters, never the same twice running, the least used first. */
export function deal<T>(options: readonly T[], n: number, rnd: Rnd): T[] {
  const out: T[] = [], used = new Map<T, number>();
  for (let i = 0; i < n; i++) {
    const free = options.filter(o => o !== out[i - 1]);
    const least = Math.min(...free.map(o => used.get(o) ?? 0));
    const pool = free.filter(o => (used.get(o) ?? 0) === least);
    const pick = pool[Math.floor(rnd() * pool.length)];
    used.set(pick, least + 1);
    out.push(pick);
  }
  return out;
}

/** A shape as a grid of cells, 1 inside. */
export type Mask = { w: number, h: number, cells: Uint8Array };

/** Points across a cut-out's long side. */
export const GRAIN = 40;

/**
 * A cut-out as the packing sees it: x, y pairs, one for every GRAIN'th of the long
 * side that it covers, about its middle, the long side being 1. In shuffled order,
 * so a try that does not fit is found out after a few points and not after hundreds.
 */
export type Piece = { kind: string, rgb: readonly number[], like: number, pts: Float32Array };

/** Where one lies: its middle, its long side, its turn in radians. */
export type Laid = { piece: number, x: number, y: number, size: number, turn: number };

/** Each round: how big against the biggest, how many at most, and the share of a piece that must be in the letter. */
const ROUNDS = [[1, 7, .85], [.8, 14, .85], [.62, 24, .85], [.46, 34, .84], [.33, 44, .84], [.24, 50, .83]] as const;
/**
 * Random tries in a lot and how many good ones will do, how many pieces one lot may place (more is quicker,
 * and puts twins nearer each other), and how far off a like piece still counts against one, in cells.
 */
const TRIES = 800, ENOUGH = 60, LOT = 4, NEAR = 95;
/** How many of a piece's points a try is judged by. All of them count before it lies there. */
const GLANCE = 40;
/**
 * Overlap: tries for each piece put under the others, how many may fail in a row, the share of the letter
 * that may stay bare, and how much of a piece may hang out of it.
 */
const UNDER = { tries: 60, fails: 12, bare: .015, out: .04 };

/**
 * The points at a cut-out's edge, which are what runs into another, and one in four of those within, enough
 * to fill it. `reach` is how far from its middle it is whole all round, its long side being 1. `on` is its
 * cells, in a grid one wider than GRAIN all round.
 */
type Outline = { rim: Float32Array, core: Float32Array, reach: number, on: Uint8Array };
const outlines = new WeakMap<Float32Array, Outline>();

function outline(pts: Float32Array): Outline {
  const had = outlines.get(pts);
  if (had) return had;
  const W = GRAIN + 2, on = new Uint8Array(W * W), rim: number[] = [], core: number[] = [];
  const cell = (v: number) => Math.floor((v + .5) * GRAIN + 1);
  for (let k = 0; k < pts.length; k += 2) on[cell(pts[k + 1]) * W + cell(pts[k])] = 1;
  for (let k = 0; k < pts.length; k += 2) {
    const x = cell(pts[k]), y = cell(pts[k + 1]), i = y * W + x;
    if (!(on[i - 1] && on[i + 1] && on[i - W] && on[i + W])) rim.push(pts[k], pts[k + 1]);
    else if (x % 2 && y % 2) core.push(pts[k], pts[k + 1]);
  }
  let reach = GRAIN / 2;
  for (let y = 1; y <= GRAIN; y++) for (let x = 1; x <= GRAIN; x++) {
    if (!on[y * W + x]) reach = Math.min(reach, Math.hypot(x - GRAIN / 2 - .5, y - GRAIN / 2 - .5));
  }
  const made = { rim: Float32Array.from(rim), core: Float32Array.from(core), reach: reach / GRAIN, on };
  outlines.set(pts, made);
  return made;
}

/** The cells within `r` of one, as steps from it in a grid `w` wide. */
function disc(r: number, w: number): number[] {
  const out: number[] = [], R = Math.floor(r);
  for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) if (x * x + y * y <= r * r) out.push(y * w + x);
  return out;
}

/**
 * Drop the cells of `free` taken since, and write into `clear` how far each one left is from one that is
 * not free, a slanting step counting as one. Answers how many are left. In the order of the grid, so one
 * way through and one back is all it takes. Out here, or a new worker's first letters take twice as long.
 */
function clearings(free: Int32Array, left: number, taken: Uint16Array, clear: Uint8Array, w: number): number {
  let still = 0;
  for (let k = 0; k < left; k++) {
    const i = free[k];
    if (taken[i]) { clear[i] = 0; continue; }
    free[still++] = i;
    clear[i] = 1 + Math.min(clear[i - 1], clear[i - w - 1], clear[i - w], clear[i - w + 1]);
  }
  for (let k = still - 1; k >= 0; k--) {
    const i = free[k];
    clear[i] = Math.min(clear[i], 1 + Math.min(clear[i + 1], clear[i + w - 1], clear[i + w], clear[i + w + 1]));
  }
  return still;
}

/** A place that would do. `base` is its score with nothing like it near, `score` as it stood when `seen` pieces lay. */
type Try = Laid & { base: number, score: number, seen: number };
/** One that lies, with the cells it keeps from the others. `stuck` once a round of nudges got it nowhere. */
type Settled = Laid & { inside: number, stuck: boolean, on: Int32Array };

/**
 * Fill a letter: big pieces first, then smaller ones between them, each the best of
 * hundreds of random tries where there is room, then all of them nudged and grown until they are snug.
 * A lot of tries places several: a piece going down only ever lowers the other
 * scores, so just the one on top is worked out again.
 * With `overlap` more go under them, wherever the letter still shows. The first one answered lies lowest.
 */
export function pack(letter: Mask, pieces: readonly Piece[], big: number, rnd: Rnd, overlap = false): Laid[] {
  const { w, h, cells } = letter;
  // How many times over a cell is taken: neighbours share the hair between them.
  const taken = new Uint16Array(w * h);
  const laid: Settled[] = [];
  const used = new Uint8Array(pieces.length);
  const kinds = new Map<string, number>();
  // Round pieces fit best, and without this the same few would lead every letter.
  const luck = pieces.map(() => .5 + rnd() * .5);
  const lines = pieces.map(p => outline(p.pts));
  // Plain loops here and below: filter() on these was half the time of the whole packing.
  const free = new Int32Array(w * h), roomy = new Int32Array(w * h);
  const clear = new Uint8Array(w * h);
  let left = 0;
  for (let i = 0; i < cells.length; i++) if (cells[i]) free[left++] = i;
  const whole = left;

  // Three hairs do for a piece up to 133 cells long, and clears() keeps that far from the grid's edge.
  const hairs = [disc(1, w), disc(2, w), disc(3, w)], block = disc(1.5, w);
  const marked = new Uint32Array(w * h), found = new Int32Array(w * h);
  let mark = 0;
  /** The cells a piece lies on and a hair round them, each once. */
  const cover = (b: Laid): Int32Array => {
    const c = Math.cos(b.turn) * b.size, s = Math.sin(b.turn) * b.size, { rim, core } = lines[b.piece];
    let n = 0;
    mark++;
    const dab = (pts: Float32Array, steps: readonly number[]) => {
      for (let k = 0; k < pts.length; k += 2) {
        const at = Math.floor(b.y + pts[k] * s + pts[k + 1] * c + .5) * w + Math.floor(b.x + pts[k] * c - pts[k + 1] * s + .5);
        for (const step of steps) {
          if (marked[at + step] === mark) continue;
          marked[at + step] = mark;
          found[n++] = at + step;
        }
      }
    };
    dab(rim, hairs[Math.ceil(.5 + b.size / GRAIN * .75) - 1]);
    dab(core, block);
    return found.slice(0, n);
  };
  /** Mark cells taken (1) or free again (-1). */
  const stamp = (on: Int32Array, by: 1 | -1) => { for (const i of on) taken[i] += by; };
  /** Whether a piece's edge runs into nothing. */
  const clears = (piece: number, x: number, y: number, size: number, turn: number) => {
    const { rim } = lines[piece], c = Math.cos(turn) * size, s = Math.sin(turn) * size;
    // A small piece's edge has fewer cells than points.
    for (let k = 0, m = Math.min(rim.length, 2 * Math.ceil(rim.length * size / GRAIN)); k < m; k += 2) {
      const X = Math.floor(x + rim[k] * c - rim[k + 1] * s + .5), Y = Math.floor(y + rim[k] * s + rim[k + 1] * c + .5);
      if (X < 3 || Y < 3 || X > w - 4 || Y > h - 4 || taken[Y * w + X]) return false;
    }
    return true;
  };
  /** The share of a piece that is in the letter, going by its first `look` points, or -1 when they do not go there. */
  const fit = (piece: number, x: number, y: number, size: number, turn: number, inside: number, look = Infinity) => {
    const { pts } = pieces[piece], c = Math.cos(turn) * size, s = Math.sin(turn) * size;
    const n = Math.min(pts.length / 2, look), most = n * (1 - inside);
    let out = 0;
    for (let k = 0; k < n * 2; k += 2) {
      const X = Math.floor(x + pts[k] * c - pts[k + 1] * s + .5), Y = Math.floor(y + pts[k] * s + pts[k + 1] * c + .5);
      if (X < 3 || Y < 3 || X > w - 4 || Y > h - 4 || taken[Y * w + X]) return -1;
      if (!cells[Y * w + X] && ++out > most) return -1;
    }
    return 1 - out / n;
  };
  /** How much a piece looks like one lying near: 1 for its twin right beside it. */
  const alike = (piece: number, x: number, y: number) => {
    const p = pieces[piece];
    let worst = 0;
    for (const b of laid) {
      const far = Math.hypot(b.x - x, b.y - y);
      if (far >= NEAR) continue;
      const q = pieces[b.piece];
      const off = Math.hypot(p.rgb[0] - q.rgb[0], p.rgb[1] - q.rgb[1], p.rgb[2] - q.rgb[2]);
      const same = p.kind === q.kind ? 1 : Math.max(0, 1 - off / 90);
      worst = Math.max(worst, (1 - far / NEAR) * same);
    }
    return worst;
  };
  /** How often a picture may be there by now: a second time only once the set is all but used up. */
  const turns = () => 1 + Math.floor(laid.length / (pieces.length * .85));

  for (const [share, most, inside] of ROUNDS) {
    const want = Math.max(big * share, 6), room = laid.length + Math.round(most * 48 / big);
    for (let fails = 0; laid.length < room && fails < 2;) {
      left = clearings(free, left, taken, clear, w);
      let ample = 0;
      // Nearer an edge than this, not even a leaf goes in.
      for (let k = 0; k < left; k++) if (clear[free[k]] >= want * .15) roomy[ample++] = free[k];
      if (!ample) break;
      const pool: Try[] = [], before = laid.length, may = turns();
      for (let t = 0; t < TRIES && pool.length < ENOUGH; t++) {
        const piece = Math.floor(rnd() * pieces.length), p = pieces[piece];
        if (used[piece] >= may) continue;
        const at = roomy[Math.floor(rnd() * ample)];
        const x = at % w + rnd() - .5, y = Math.floor(at / w) + rnd() - .5;
        const bulk = p.pts.length / 2 / GRAIN / GRAIN;
        const size = want * (.85 + rnd() * .3) * (bulk < .3 ? 1.35 : 1);
        // Most tries end here: something is nearer than even a slanting `clear` allows, with some let hang out.
        if (clear[at] * 1.42 < lines[piece].reach * size * .75) continue;
        const turn = rnd() * Math.PI * 2, f = fit(piece, x, y, size, turn, inside, GLANCE);
        if (f < 0 || !clears(piece, x, y, size, turn)) continue;
        const base = p.like * luck[piece] * (f - (1 - f) * 1.5) * Math.sqrt(bulk) * size / want;
        pool.push({ piece, x, y, size, turn, base, score: base, seen: -1 });
      }
      pool.sort((a, b) => b.base - a.base);
      while (laid.length < Math.min(room, before + LOT)) {
        let best: Try | null = null;
        for (const p of pool) {
          // In order of `base`, which no score is above: none further on is better.
          if (p.base <= (best?.score ?? 0)) break;
          if (p.score > (best?.score ?? 0)) best = p;
        }
        if (!best) break;
        const { piece, x, y, size, turn, base } = best, { kind } = pieces[piece], twins = kinds.get(kind) ?? 0;
        if (best.seen < laid.length) {
          const goes = used[piece] < turns() && twins <= 4 * turns() && clears(piece, x, y, size, turn) && fit(piece, x, y, size, turn, inside) >= 0;
          best.score = goes ? base * (1 - .75 * alike(piece, x, y)) * (1 - .2 * Math.min(4, twins / turns())) : 0;
          best.seen = laid.length;
          continue;
        }
        used[piece]++;
        kinds.set(kind, twins + 1);
        const on = cover(best);
        stamp(on, 1);
        laid.push({ piece, x, y, size, turn, inside, stuck: false, on });
      }
      if (laid.length === before) fails++;
    }
    for (let round = 0; round < 6; round++) {
      for (const b of laid) {
        if (b.stuck) continue;
        stamp(b.on, -1);
        let got: Laid | null = null;
        for (let t = 0; t < 10; t++) {
          const size = b.size * (1 + rnd() * .1), x = b.x + (rnd() - .5) * 3.5, y = b.y + (rnd() - .5) * 3.5, turn = b.turn + (rnd() - .5) * .16;
          if (size < Math.max(b.size, big * 1.25) && size > (got?.size ?? 0)
            && clears(b.piece, x, y, size, turn)
            && fit(b.piece, x, y, size, turn, b.inside, GLANCE) >= 0 && fit(b.piece, x, y, size, turn, b.inside) >= 0) got = { piece: b.piece, x, y, size, turn };
        }
        b.stuck = !got;
        if (got) b.on = cover(Object.assign(b, got));
        stamp(b.on, 1);
      }
    }
  }
  const plain = ({ piece, x, y, size, turn }: Laid): Laid => ({ piece, x, y, size, turn });
  if (!overlap) return laid.map(plain);

  const top = laid.length, bare = cells.slice(), gaps = new Int32Array(w * h);
  /** Mark what a piece hides, cell by cell: cover() counts the hair round it too, which is the gap to fill. */
  const hide = ({ piece, x, y, size, turn }: Laid) => {
    const { on } = lines[piece], W = GRAIN + 2, c = Math.cos(turn) * GRAIN / size, s = Math.sin(turn) * GRAIN / size, R = Math.ceil(size * .71);
    for (let Y = Math.max(0, Math.floor(y) - R); Y <= Math.min(h - 1, y + R); Y++) {
      for (let X = Math.max(0, Math.floor(x) - R); X <= Math.min(w - 1, x + R); X++) {
        const u = Math.floor((X - x) * c + (Y - y) * s + W / 2), v = Math.floor((Y - y) * c - (X - x) * s + W / 2);
        if (u >= 0 && v >= 0 && u < W && v < W && on[v * W + u]) bare[Y * w + X] = 0;
      }
    }
  };
  laid.forEach(hide);
  const enough = whole * UNDER.bare;
  for (let fails = 0; fails < UNDER.fails;) {
    let open = 0;
    for (let i = 0; i < bare.length; i++) if (bare[i]) gaps[open++] = i;
    if (open <= enough) break;
    let best: Laid | null = null, most = 0;
    for (let t = 0; t < UNDER.tries; t++) {
      const at = gaps[Math.floor(rnd() * open)], piece = Math.floor(rnd() * pieces.length), { pts, like } = pieces[piece];
      const size = Math.max(big * (.3 + rnd() * .7), 6), turn = rnd() * Math.PI * 2;
      const x = at % w + (rnd() - .5) * size * .6, y = Math.floor(at / w) + (rnd() - .5) * size * .6;
      const c = Math.cos(turn) * size, s = Math.sin(turn) * size;
      /** How many of its first `n` points fill a gap, or -1 when too many are out of the letter. */
      const gain = (n: number) => {
        let fills = 0, out = 0;
        for (let k = 0; k < n * 2; k += 2) {
          const X = Math.floor(x + pts[k] * c - pts[k + 1] * s + .5), Y = Math.floor(y + pts[k] * s + pts[k + 1] * c + .5);
          if (X >= 0 && Y >= 0 && X < w && Y < h && cells[Y * w + X]) fills += bare[Y * w + X];
          else if (++out > n * UNDER.out) return -1;
        }
        return fills;
      };
      // The slow parts only for one that may yet be the best.
      const n = pts.length / 2, look = Math.min(n, GLANCE * 2), worth = gain(look) / look * n * size * size * like / (1 + used[piece]);
      if (worth <= most) continue;
      const score = worth * (1 - .75 * alike(piece, x, y));
      if (score <= most || gain(n) < 0) continue;
      most = score;
      best = { piece, x, y, size, turn };
    }
    if (!best) { fails++; continue; }
    fails = 0;
    used[best.piece]++;
    hide(best);
    laid.push({ ...best, inside: 0, stuck: true, on: gaps });
  }
  return [...laid.slice(top).reverse(), ...laid.slice(0, top)].map(plain);
}

/**
 * The same arrangement in other pictures, each changed for one about as full, either
 * way up. Nothing is packed, so it is all but free; neighbours may touch.
 */
export function dress(laid: readonly Laid[], was: readonly Piece[], pieces: readonly Piece[], rnd: Rnd): Laid[] {
  const order = [...pieces.keys()].sort((a, b) => pieces[a].pts.length - pieces[b].pts.length);
  return laid.map(b => {
    const alike = order.findIndex(i => pieces[i].pts.length >= was[b.piece].pts.length);
    // No wider than a small set is, or it would mostly be its first and its last.
    const at = (alike < 0 ? order.length : alike) + Math.floor((rnd() - .5) * Math.min(24, order.length));
    return { ...b, piece: order[clamp(at, 0, order.length - 1)], turn: b.turn + (rnd() < .5 ? Math.PI : 0) };
  });
}

// ---------------------------------------------------------------------------
// Bad scissors
// ---------------------------------------------------------------------------

/** One closed run of straight snips, as x, y pairs. */
export type Snips = number[][];

/** A mask, `r` cells fatter all round. */
export function fatten({ w, h, cells }: Mask, r: number): Mask {
  const out = cells.slice(), R = Math.ceil(r);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!cells[i] || (cells[i - 1] && cells[i + 1] && cells[i - w] && cells[i + w])) continue;
    for (let Y = Math.max(0, y - R); Y <= Math.min(h - 1, y + R); Y++) {
      for (let X = Math.max(0, x - R); X <= Math.min(w - 1, x + R); X++) {
        if ((X - x) ** 2 + (Y - y) ** 2 <= r * r) out[Y * w + X] = 1;
      }
    }
  }
  return { w, h, cells: out };
}

/** Every edge of a mask, walked round cell by cell: the outsides and the holes. */
function walks({ w, h, cells }: Mask): Snips[] {
  const on = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && !!cells[y * w + x];
  // Each cell's bare sides, clockwise, kept by where they start.
  const from = new Map<number, number[]>();
  const side = (x: number, y: number, X: number, Y: number) => {
    const at = y * (w + 1) + x, to = Y * (w + 1) + X, was = from.get(at);
    if (was) was.push(to); else from.set(at, [to]);
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!on(x, y)) continue;
    if (!on(x, y - 1)) side(x, y, x + 1, y);
    if (!on(x + 1, y)) side(x + 1, y, x + 1, y + 1);
    if (!on(x, y + 1)) side(x + 1, y + 1, x, y + 1);
    if (!on(x - 1, y)) side(x, y + 1, x, y);
  }
  const loops: Snips[] = [];
  for (const start of from.keys()) {
    const loop: Snips = [];
    for (let at = start, next = from.get(at)?.pop(); next !== undefined; at = next, next = from.get(at)?.pop()) {
      loop.push([at % (w + 1), Math.floor(at / (w + 1))]);
    }
    if (loop.length) loops.push(loop);
  }
  return loops;
}

const areaOf = (loop: Snips) => Math.abs(loop.reduce((sum, [x, y], i) => {
  const [X, Y] = loop[(i + 1) % loop.length];
  return sum + x * Y - X * y;
}, 0)) / 2;

/** The corners worth keeping between two of a loop's points (Douglas and Peucker). */
function corners(loop: Snips, a: number, b: number, slack: number): Snips {
  const [ax, ay] = loop[a], [bx, by] = loop[b % loop.length], long = Math.hypot(bx - ax, by - ay) || 1;
  let far = slack, at = -1;
  for (let i = a + 1; i < b; i++) {
    const off = Math.abs((bx - ax) * (loop[i][1] - ay) - (by - ay) * (loop[i][0] - ax)) / long;
    if (off > far) { far = off; at = i; }
  }
  return at < 0 ? [[ax, ay]] : [...corners(loop, a, at, slack), ...corners(loop, at, b, slack)];
}

/**
 * Cut round a shape in long straight snips, off the line by up to `slack` and each
 * corner missed by up to `miss`. A bit or a hole smaller than `least` is left out.
 */
export function snip(mask: Mask, slack: number, miss: number, least: number, rnd: Rnd): Snips[] {
  return walks(mask).filter(loop => areaOf(loop) >= least).map(loop => {
    // Two corners to start from: the walk's own first, and the point furthest off it.
    const off = loop.map(([x, y]) => (x - loop[0][0]) ** 2 + (y - loop[0][1]) ** 2);
    const far = off.indexOf(Math.max(...off));
    return [...corners(loop, 0, far, slack), ...corners(loop, far, loop.length, slack)]
      .map(([x, y]) => [x + (rnd() - .5) * 2 * miss, y + (rnd() - .5) * 2 * miss]);
  });
}

/** A letter's paper, from its shape already made as fat as the paper is. */
export const cutPaper = (fat: Mask, rnd: Rnd) => snip(fat, 3.8, 1.6, 40, rnd);

/** The scrap of paper one piece was cut out with, `margin` cells wider than it, about the piece's middle. */
export function scrapFor(piece: Piece, size: number, margin: number, rnd: Rnd): Snips {
  const cell = size / GRAIN, r = margin / cell, pad = Math.ceil(r) + 2, w = GRAIN + pad * 2;
  const cells = new Uint8Array(w * w);
  for (let k = 0; k < piece.pts.length; k += 2) {
    cells[Math.floor((piece.pts[k + 1] + .5) * GRAIN + pad) * w + Math.floor((piece.pts[k] + .5) * GRAIN + pad)] = 1;
  }
  const cuts = snip(fatten({ w, h: w, cells }, r), (margin * .55 + size * .012) / cell, margin * .3 / cell, 0, rnd);
  const outer = cuts.reduce((a, b) => (areaOf(b) > areaOf(a) ? b : a));
  return outer.map(([x, y]) => [(x - w / 2) * cell, (y - w / 2) * cell]);
}
