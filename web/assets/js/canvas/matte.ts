// Background removal via U^2-Netp salient-object model (4.4 MB, wasm backend,
// runs in matte-worker.js). cutout() makes the non-subject pixels transparent.
// Used by display.ts (baked into display copy) and snapshot.ts (export).
// Every failure degrades to "the picture, uncut" — nothing here throws.
// An installed app has a better model once it has downloaded it
// (platform.native.matteFine); this one is used until then.
// Model is vendored (web/assets/vendor/u2netp) so the feature works offline.

import { canvasReads, surface, type Surface } from './surface.ts';
import { platform, isDesktop } from '../platform/platform.ts';
import { serial } from '../util.ts';

/** Pinned versions — tests/vendor.test.js checks these against the vendored files. */
export const ORT_VERSION = '1.23.0';
export const MODEL_NAME = 'u2netp';

/** Document-relative worker path. Must stay a literal — tests/csp.test.js reads it. */
export const WORKER_URL = './assets/js/canvas/matte-worker.js';

/** The side of the square each model reads. Fixed in the graph, not a choice. */
const SIDE = 320, FINE_SIDE = 1024;

/** The share of a picture the better model has to be sure of before that is a subject. */
const LEAST_SUBJECT = 0.002;

/** ImageNet normalisation stats — must match training or the mask is subtly wrong everywhere. */
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

/** Generous timeout — first job pays for fetch + parse + wasm compile on a slow phone. */
const JOB_TIMEOUT_MS = 90_000;

type Pending = {
  resolve: (mask: Float32Array | null) => void,
  timer: ReturnType<typeof setTimeout>,
};

let worker: Worker | null = null;
let spawnFailed = false;
let nextId = 1;
const pending = new Map<number, Pending>();

/** Serial queue — wasm inference is single-threaded and each job holds a tensor.
 *  It outlives a failure, so one bad picture does not stall the rest. */
const inTurn = serial();

/** Cheap sync check: can we offer the button? Worker + canvas reads + no prior spawn failure. */
export function matteAvailable(): boolean {
  // Shell uses native matte — no worker needed, but still needs canvas reads.
  if (isDesktop()) return canvasReads();
  if (typeof Worker !== 'function' || spawnFailed) return false;
  return canvasReads();
}

/** Make non-subject pixels transparent, in place. Answers the name of the model that did it, or '' if nothing was done. */
export function cutout(face: Surface, w: number, h: number): Promise<string> {
  if (w < 1 || h < 1 || !matteAvailable()) return Promise.resolve('');
  return inTurn(() => run(face, w, h)).catch(() => '');
}

/** The best model there is to use now. Sets off no download. */
export async function matteModel(): Promise<string> {
  const { model, ready } = await platform.native.matteFine(false);
  return ready ? model : MODEL_NAME;
}

/** Fetch the better model and wait for it, telling how much has come. Settles
 *  at once where there is none, and when it cannot be had. */
export async function awaitFineMatte(onShare: (share: number) => void): Promise<void> {
  let at = await platform.native.matteFine(true);
  while (!at.ready && at.share !== null) {
    onShare(at.share);
    await new Promise(resolve => setTimeout(resolve, 500));
    at = await platform.native.matteFine(false);
  }
}

async function run(face: Surface, w: number, h: number): Promise<string> {
  // Asking sets off the download too, so the first cut-out is what fetches it.
  const fine = await platform.native.matteFine(true);
  if (fine.ready) {
    const input = preprocess(face, w, h, FINE_SIDE);
    const mask = input && await platform.native.matte(input);
    if (mask) return hasSubject(mask) && applyMask(face, w, h, mask, FINE_SIDE) ? fine.model : '';
  }
  const input = preprocess(face, w, h, SIDE);
  if (!input) return '';
  // Shell's native matte first (faster); falls back to the web worker.
  const mask = (await platform.native.matte(input)) ?? await ask(input);
  if (!mask) return '';
  spread(mask);
  return applyMask(face, w, h, mask, SIDE) ? MODEL_NAME : '';
}

/** Whether the better model found anything. Its map is a probability, so a picture with no subject is near 0 all over. */
export function hasSubject(map: Float32Array): boolean {
  let sure = 0;
  for (const v of map) if (v > 0.5) sure++;
  return sure > map.length * LEAST_SUBJECT;
}

/** u2netp's map is confidence and not probability: its own least and most become 0 and 1. */
export function spread(map: Float32Array) {
  let lo = Infinity, hi = -Infinity;
  for (const v of map) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const span = hi - lo;
  for (let i = 0; i < map.length; i++) map[i] = span > 0 ? (map[i] - lo) / span : 1;
}

/** Spawn the worker on first use. Not retried after failure. */
function ensureWorker(): Worker | null {
  if (worker || spawnFailed) return worker;
  try {
    const w = new Worker(new URL(WORKER_URL, document.baseURI).href, { type: 'module' });
    w.onmessage = (e: MessageEvent) => {
      const { id, mask, error } = e.data || {};
      // Boot message has no id — ignored; first real job proves the worker works.
      if (typeof id !== 'number') return;
      const job = pending.get(id);
      if (!job) return;
      pending.delete(id);
      clearTimeout(job.timer);
      // SAFETY: message comes only from our worker; it posts either `error` or `mask`.
      job.resolve(error ? null : (mask as Float32Array));
    };
    // A 404'd import fires this — settle all pending jobs and drop the worker.
    w.onerror = () => killWorker();
    w.onmessageerror = () => killWorker();
    worker = w;
  } catch {
    spawnFailed = true;
    worker = null;
  }
  return worker;
}

/** Settle everything in flight, drop the worker, and stop offering the feature. */
function killWorker() {
  spawnFailed = true;
  for (const [, job] of pending) { clearTimeout(job.timer); job.resolve(null); }
  pending.clear();
  worker?.terminate();
  worker = null;
}

/** One tensor in, one saliency map out, or null for any way of not answering. */
function ask(input: Float32Array): Promise<Float32Array | null> {
  const w = ensureWorker();
  if (!w) return Promise.resolve(null);
  const id = nextId++;
  return new Promise<Float32Array | null>(resolve => {
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve(null);
    }, JOB_TIMEOUT_MS);
    pending.set(id, { resolve, timer });
    // Transferred — 1.2 MB of floats, no further use on this side.
    w.postMessage({ id, input }, [input.buffer]);
  });
}

/** Resize to a `side` square planar NCHW tensor with ImageNet normalisation. Squashed, not letterboxed — distortion cancels on the way back. */
function preprocess(face: Surface, w: number, h: number, side: number): Float32Array | null {
  const small = surface(side, side);
  if (!small) return null;
  let px;
  try {
    small.ctx.drawImage(face.canvas, 0, 0, w, h, 0, 0, side, side);
    px = small.ctx.getImageData(0, 0, side, side);
  } catch {
    return null;
  }
  const d = px.data;
  const n = side * side;
  // u2netp divides by the largest channel value (official loader), 255 for all-black. The better ones always by 255.
  let max = 0;
  for (let i = 0; side === SIDE && i < d.length; i += 4) {
    if (d[i] > max) max = d[i];
    if (d[i + 1] > max) max = d[i + 1];
    if (d[i + 2] > max) max = d[i + 2];
  }
  if (!max) max = 255;
  // NCHW planar layout (not the interleaved RGBA from getImageData).
  const out = new Float32Array(3 * n);
  for (let p = 0; p < n; p++) {
    const i = p * 4;
    out[p] = (d[i] / max - MEAN[0]) / STD[0];
    out[n + p] = (d[i + 1] / max - MEAN[1]) / STD[1];
    out[2 * n + p] = (d[i + 2] / max - MEAN[2]) / STD[2];
  }
  return out;
}

/**
 * Stretch mask back to picture size and multiply into alpha. drawImage provides
 * bilinear interpolation. Existing alpha is preserved (multiplied, not replaced).
 */
function applyMask(face: Surface, w: number, h: number, map: Float32Array, side: number): boolean {
  const mask = surface(side, side);
  if (!mask) return false;
  let out;
  try {
    out = mask.ctx.createImageData(side, side);
  } catch {
    return false;
  }
  for (let p = 0; p < side * side; p++) {
    const a = Math.round(Math.min(1, Math.max(0, map[p])) * 255);
    const i = p * 4;
    // White with confidence in alpha. Must not be black — premultiply would bleed dark edges.
    out.data[i] = 255; out.data[i + 1] = 255; out.data[i + 2] = 255; out.data[i + 3] = a;
  }
  mask.ctx.putImageData(out, 0, 0);
  try {
    // destination-in: keep picture colour, take alpha from mask. One draw call with bilinear stretch.
    face.ctx.save();
    face.ctx.globalCompositeOperation = 'destination-in';
    face.ctx.drawImage(mask.canvas, 0, 0, side, side, 0, 0, w, h);
    face.ctx.restore();
  } catch {
    return false;
  }
  return true;
}
