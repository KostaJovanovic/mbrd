// The arithmetic of a frame reading: percentiles, the display's own beat, the
// tail counted in it, and the compact series a benchmark file carries. Pure -
// no DOM, no clock - so the view profiler and the benchmark read gaps one way,
// and npm test can pin that way without a browser.

import { crc32 } from '../bytes.ts';

/** The value at fraction `p` of a sorted list, or 0 for an empty one. */
export function pct(sorted: readonly number[], p: number): number {
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0;
}

// How far a gap may be off a whole number of the display's beats, in frames.
// Missed refreshes give multiples; anything else is counted separately.
const OFF_BEAT = 0.25;
/** Below this a gap is a normal frame and no question is being asked of it. */
const A_FRAME = 1.15;

type FrameStats = {
  sorted: number[], median: number,
  base: number, twos: number, overs: number, off: number,
};

// The reading of a run of frame gaps, in ms. The beat is the 5th percentile, not
// the median: panels change refresh rate on their own, which drags a median.
// Two-beat gaps are kept apart from three or more, since a drop from 120 to 60 Hz
// looks like one missed refresh. `off` is gaps that are not whole beats (a third
// refresh rate); it overlaps `twos` and `overs` by design.
export function frameStats(gaps: readonly number[], beat = 0): FrameStats {
  const sorted = [...gaps].sort((a, b) => a - b);
  const median = pct(sorted, 0.5) || 0;
  // `beat`, when given, is one measured elsewhere: see summariseGaps().
  const base = beat || pct(sorted, 0.05) || median;
  const twos = base ? gaps.filter(g => g >= base * 1.5 && g < base * 2.5).length : 0;
  const overs = base ? gaps.filter(g => g >= base * 2.5).length : 0;
  const off = base ? gaps.filter(g => {
    const f = g / base;
    return f > A_FRAME && Math.abs(f - Math.round(f)) > OFF_BEAT;
  }).length : 0;
  return { sorted, median, base, twos, overs, off };
}

/** A number rounded to `places` decimals, as a number - what a JSON file wants. */
export const round = (n: number, places = 1) => {
  const k = 10 ** places;
  return Math.round(n * k) / k;
};

/** The frame half of a scenario's summary. Every figure a plain number. */
export type GapSummary = {
  n: number,
  fps: number,
  beatMs: number,
  twoBeatPct: number,
  threePlusPct: number,
  offBeatPct: number,
  p50: number, p95: number, p99: number, worst: number,
};

// The summary of a run of gaps, counted in its own beat, or in `beat` for a
// stretch that never reached the display's rate, where its own would hide every
// drop (perf/bench.ts, rebeat()).
export function summariseGaps(gaps: readonly number[], beat = 0): GapSummary {
  const { sorted, median, base, twos, overs, off } = frameStats(gaps, beat);
  const share = (k: number) => (gaps.length ? round(100 * k / gaps.length) : 0);
  return {
    n: gaps.length,
    fps: median ? round(1000 / median) : 0,
    beatMs: round(base, 2),
    twoBeatPct: share(twos),
    threePlusPct: share(overs),
    offBeatPct: share(off),
    p50: round(median),
    p95: round(pct(sorted, 0.95)),
    p99: round(pct(sorted, 0.99)),
    worst: round(pct(sorted, 1)),
  };
}

// Frame timestamps as the file carries them: the first, then every gap, in tenths
// of a millisecond (rAF is no finer). Rounded per timestamp, so error does not
// accumulate.
export function encodeSeries(times: readonly number[]): { t0: number, d: number[] } {
  if (!times.length) return { t0: 0, d: [] };
  const tenths = times.map(t => Math.round(t * 10));
  const d: number[] = [];
  for (let i = 1; i < tenths.length; i++) d.push(tenths[i] - tenths[i - 1]);
  return { t0: tenths[0] / 10, d };
}

/** The inverse of encodeSeries(), to within the tenth it rounded to. */
export function decodeSeries({ t0, d }: { t0: number, d: readonly number[] }): number[] {
  const out = [t0];
  let at = Math.round(t0 * 10);
  for (const step of d) { at += step; out.push(at / 10); }
  return out;
}

/** Gaps between consecutive timestamps. */
export function gapsOf(times: readonly number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < times.length; i++) out.push(times[i] - times[i - 1]);
  return out;
}

// The gaps worth scoring, those ending after the warm-up: an adaptive panel idles
// at 24 Hz and takes a few frames to come back up.
export function scoredGaps(times: readonly number[], warmupMs: number): number[] {
  if (!times.length) return [];
  const from = times[0] + warmupMs;
  const out: number[] = [];
  for (let i = 1; i < times.length; i++) if (times[i] > from) out.push(times[i] - times[i - 1]);
  return out;
}

// The spread of one figure across repeats: min, max and range as a share of the
// mean.
export function spread(values: readonly number[]) {
  if (!values.length) return { min: 0, max: 0, rangePct: 0 };
  const min = Math.min(...values), max = Math.max(...values);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return { min, max, rangePct: mean ? round(100 * (max - min) / mean) : 0 };
}

/** The whole standard board comes out of one of these and its seed. */
export { mulberry32 } from '../util.ts';
export { crc32 };

// --- One base picture, many assets ---

// A JPEG with a comment segment holding `text` after its start marker: different
// bytes, hash and decode, with identical pixels. Refuses anything not starting
// with SOI.
export function jpegWithComment(jpeg: Uint8Array, text: string): Uint8Array {
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error('not a JPEG');
  const body = new TextEncoder().encode(text);
  if (body.length > 0xfffd) throw new Error('comment too long for one segment');
  const len = body.length + 2;
  const out = new Uint8Array(jpeg.length + 4 + body.length);
  out.set(jpeg.subarray(0, 2), 0);
  out.set([0xff, 0xfe, len >> 8, len & 0xff], 2);
  out.set(body, 6);
  out.set(jpeg.subarray(2), 6 + body.length);
  return out;
}

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

// The PNG twin of jpegWithComment(): an ancillary tEXt chunk after IHDR, with a
// real CRC.
export function pngWithText(png: Uint8Array, text: string): Uint8Array {
  if (png.length < 33 || PNG_SIG.some((b, i) => png[i] !== b)) throw new Error('not a PNG');
  // IHDR is always first and always 13 bytes: 8 signature + 4 length + 4 type + 13 + 4 CRC.
  const at = 33;
  const data = new TextEncoder().encode('mbrd-bench\0' + text);
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  chunk.set([0x74, 0x45, 0x58, 0x74], 4);   // tEXt
  chunk.set(data, 8);
  view.setUint32(8 + data.length, crc32(chunk.subarray(4, 8 + data.length)));
  const out = new Uint8Array(png.length + chunk.length);
  out.set(png.subarray(0, at), 0);
  out.set(chunk, at);
  out.set(png.subarray(at), at + chunk.length);
  return out;
}
