// The sums of the object brush (canvas/objects.ts) and of a cut-out's edge: which
// of the model's outlines a scribble means, the parts of it that were touched, and
// that rough outline snapped to the photo's own edges. Plain arrays in and out, no
// canvas and no DOM, so it is all tested in Node.

/** The sides of the model's outlines, in cells. */
export const CELLS = 256;
/** A gap of fewer cells inside an outline is the model's doubt and no hole. */
const LEAST_HOLE = 60;
/** How far round a pixel its colours are read, and how much they may differ and still be one thing. */
const NEAR = 6, SAME = 1e-4;

/** Which of the model's outlines is meant: one it is sure of, and that the scribble stays in. `seeds` are cells. */
export function pickOutline(maps: Float32Array, sure: Float32Array, seeds: readonly number[]): Float32Array {
  const n = CELLS * CELLS;
  let best = 0, top = -Infinity;
  for (let i = 0; i < sure.length; i++) {
    const inside = seeds.filter(s => maps[i * n + s] > 0).length / (seeds.length || 1), score = sure[i] * (0.3 + 0.7 * inside);
    if (score > top) { top = score; best = i; }
  }
  return maps.subarray(best * n, (best + 1) * n);
}

/** Every cell reached from `from` through cells that `ok` says yes to, marked in `seen`. */
function flood(from: readonly number[], seen: Uint8Array, wide: number, ok: (i: number) => boolean): number[] {
  const out = from.filter(i => !seen[i] && ok(i));
  for (const i of out) seen[i] = 1;
  const step = (j: number) => { if (!seen[j] && ok(j)) { seen[j] = 1; out.push(j); } };
  for (const i of out) {
    const x = i % wide;
    if (x) step(i - 1);
    if (x < wide - 1) step(i + 1);
    if (i >= wide) step(i - wide);
    if (i < seen.length - wide) step(i + wide);
  }
  return out;
}

/** The parts of an outline that the scribble touched, small gaps in them closed. Null when it touched none. */
export function touched(map: Float32Array, seeds: readonly number[]): Uint8Array | null {
  const keep = new Uint8Array(map.length);
  if (!flood([...new Set(seeds)], keep, CELLS, i => map[i] > 0).length) return null;
  const seen = Uint8Array.from(keep);
  for (let i = 0; i < seen.length; i++) {
    if (seen[i]) continue;
    const gap = flood([i], seen, CELLS, () => true);
    if (gap.length < LEAST_HOLE) for (const j of gap) keep[j] = 1;
  }
  return keep;
}

/** The mean over a square `r` out from each pixel, less of it at the edges. */
export function blur(from: Float32Array, w: number, h: number, r: number): Float32Array {
  const across = new Float32Array(w * h), out = new Float32Array(w * h);
  const run = (a: Float32Array, to: Float32Array, start: number, step: number, len: number) => {
    let sum = 0, n = 0;
    for (let i = 0; i < Math.min(r, len); i++) { sum += a[start + i * step]; n++; }
    for (let i = 0; i < len; i++) {
      if (i + r < len) { sum += a[start + (i + r) * step]; n++; }
      if (i > r) { sum -= a[start + (i - r - 1) * step]; n--; }
      to[start + i * step] = sum / n;
    }
  };
  for (let y = 0; y < h; y++) run(from, across, y * w, 1, w);
  for (let x = 0; x < w; x++) run(across, out, x, w, h);
  return out;
}

/**
 * A rough outline, 0 to 1 a pixel, made to follow the edges of the photo under it:
 * He's guided filter. In each small square the answer is a straight function of the
 * colour, so it turns where the colour does, and the half-sure rim goes with it.
 */
export function snapTo(rgba: Uint8ClampedArray, rough: Float32Array, w: number, h: number): Float32Array {
  const n = w * h, mean = (a: Float32Array) => blur(a, w, h, NEAR);
  const plane = (c: number) => { const a = new Float32Array(n); for (let i = 0; i < n; i++) a[i] = rgba[i * 4 + c] / 255; return a; };
  const rgb = [plane(0), plane(1), plane(2)], mid = rgb.map(mean), p = mean(rough);
  /** How two go together: the mean of the product less the product of the means. */
  const both = (a: Float32Array, b: Float32Array, ma: Float32Array, mb: Float32Array) => {
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = a[i] * b[i];
    const m = mean(out);
    for (let i = 0; i < n; i++) m[i] -= ma[i] * mb[i];
    return m;
  };
  const pair = (a: number, b: number) => both(rgb[a], rgb[b], mid[a], mid[b]);
  const rr = pair(0, 0), rg = pair(0, 1), rb = pair(0, 2), gg = pair(1, 1), gb = pair(1, 2), bb = pair(2, 2);
  const [kr, kg, kb] = rgb.map((c, i) => both(c, rough, mid[i], p)), rest = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    // The three shares of colour that fit best: a 3 by 3 inverse, written out.
    const a = rr[i] + SAME, b = rg[i], c = rb[i], d = gg[i] + SAME, e = gb[i], f = bb[i] + SAME;
    const A = d * f - e * e, B = c * e - b * f, C = b * e - c * d, D = a * f - c * c, E = b * c - a * e, F = a * d - b * b;
    const det = a * A + b * B + c * C, u = kr[i], v = kg[i], t = kb[i];
    kr[i] = (A * u + B * v + C * t) / det;
    kg[i] = (B * u + D * v + E * t) / det;
    kb[i] = (C * u + E * v + F * t) / det;
    rest[i] = p[i] - kr[i] * mid[0][i] - kg[i] * mid[1][i] - kb[i] * mid[2][i];
  }
  const R = mean(kr), G = mean(kg), B = mean(kb), out = mean(rest);
  for (let i = 0; i < n; i++) {
    const v = R[i] * rgb[0][i] + G[i] * rgb[1][i] + B[i] * rgb[2][i] + out[i];
    out[i] = Math.min(1, Math.max(0, (v - 0.35) / 0.4));
  }
  return out;
}

/** An outline let out by about `by` pixels, or taken in for less than 0. */
export function letOut(alpha: Float32Array, w: number, h: number, by: number): Float32Array {
  const far = Math.abs(by), r = Math.max(1, Math.ceil(far)), soft = blur(blur(alpha, w, h, r), w, h, r);
  // Twice blurred, an edge is a ramp as long as both squares, each half of it a parabola: how high it is `far` along, and how steep.
  const wide = 2 * r + 1, low = (wide - far) ** 2 / (2 * wide * wide), slope = (wide - far) / (wide * wide), level = by > 0 ? low : 1 - low;
  // Drawn again a pixel and a half wide.
  return soft.map(v => Math.min(1, Math.max(0, (v - level) / slope / 1.5 + 0.5)));
}

/** The mask of a thing to be taken away, with what would be left of its rim: any bit of `alpha` that is on its own once
 *  the thing is gone and lies no more than `near` pixels from it. */
export function withRim(mask: Float32Array, alpha: Float32Array, w: number, h: number, near: number): Float32Array {
  const round = blur(mask, w, h, near), out = Float32Array.from(mask), seen = new Uint8Array(w * h);
  const left = (i: number) => alpha[i] * (1 - mask[i]) > 0.03;
  for (let i = 0; i < seen.length; i++) {
    if (seen[i] || !left(i)) continue;
    const bit = flood([i], seen, w, left);
    if (bit.every(j => round[j] > 0)) for (const j of bit) out[j] = 1;
  }
  return out;
}

/** The least a thing may be of the biggest one to be one of its own, and of the whole; and the most there may be, past
 *  which they are a pattern or a text and belong together. */
const LEAST_THING = 0.08, LEAST_SHARE = 0.002, MOST_THINGS = 12;

/**
 * The separate things in a cut-out, by how solid each cell is: for every cell the number of the thing it goes with,
 * from 0, the nearest one's where there is nothing. Null for a single thing.
 */
export function things(alpha: Float32Array, w: number, h: number): { of: Int16Array, n: number } | null {
  // A gap of a cell or two is no gap.
  const near = blur(alpha.map(v => Number(v > 0.35)), w, h, 1), seen = new Uint8Array(w * h);
  const all: number[][] = [];
  for (let i = 0; i < seen.length; i++) if (!seen[i] && near[i] > 0) all.push(flood([i], seen, w, j => near[j] > 0));
  const size = Math.max(0, ...all.map(t => t.length)), big = all.filter(t => t.length >= size * LEAST_THING && t.length >= w * h * LEAST_SHARE);
  if (big.length < 2 || big.length > MOST_THINGS) return null;
  // Out from all of them at once, so a soft edge and the crumbs beside a thing go with it.
  const of = new Int16Array(w * h).fill(-1), queue: number[] = [];
  big.forEach((t, k) => { for (const i of t) { of[i] = k; queue.push(i); } });
  for (const i of queue) {
    const x = i % w;
    for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < of.length && of[j] < 0) { of[j] = of[i]; queue.push(j); }
  }
  return { of, n: big.length };
}
