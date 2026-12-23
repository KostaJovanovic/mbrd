// Background removal via native ONNX Runtime. u2netp ships with the app: the
// same model as the browser's wasm worker, but faster (DirectML/CoreML/CPU
// fallback chain), one session, created lazily. A better one (matte-models.ts)
// is downloaded on the first cut-out, kept in the data folder, and run in a
// child process. Returns null on failure — callers fall back.

import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { totalmem } from 'node:os';
import { join } from 'node:path';
import { app, utilityProcess, type UtilityProcess } from 'electron';
import { log } from '../log.ts';
import { download } from '../updates.ts';
import { FINE_SIDE, pickModel, type FineModel } from './matte-models.ts';
import type { ChildAnswer, ChildJob } from './matte-child.ts';

/** The model's fixed input square. Same constant as canvas/matte-worker.js. */
const SIDE = 320;

type Session = {
  inputNames: string[];
  outputNames: string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: Float32Array }>>;
};

let session: Promise<Session | null> | null = null;
let queue: Promise<unknown> = Promise.resolve();

// File path, not app:// — onnxruntime-node reads paths, not protocol URLs.
function modelPath(): string | null {
  const roots = app.isPackaged
    ? [join(process.resourcesPath, 'u2netp'), join(app.getAppPath(), 'web', 'assets', 'vendor', 'u2netp')]
    : [join(app.getAppPath(), '..', 'web', 'assets', 'vendor', 'u2netp'),
       join(app.getAppPath(), 'web', 'assets', 'vendor', 'u2netp')];
  for (const root of roots) {
    const path = join(root, 'u2netp.onnx');
    if (existsSync(path)) return path;
  }
  return null;
}

// Null is final — missing model or broken runtime does not get better on retry.
async function load(): Promise<Session | null> {
  const path = modelPath();
  if (!path) {
    log('warn', 'no u2netp model beside the app - the wasm worker stays');
    return null;
  }
  // Lazy — onnxruntime-node is tens of MB of native binary.
  const ort = await import('onnxruntime-node');
  const providers = process.platform === 'win32' ? ['dml', 'cpu']
    : process.platform === 'darwin' ? ['coreml', 'cpu']
      : ['cpu'];

  for (const provider of providers) {
    try {
      const made = await ort.InferenceSession.create(path, {
        executionProviders: [provider],
        graphOptimizationLevel: 'all',
        logSeverityLevel: 3,
      });
      log('info', 'matte session ready', { provider });
      const { inputNames, outputNames } = made;
      // SAFETY: runOne() feeds only float32 ort.Tensors keyed by inputNames. u2netp's outputs
      // are float32, and runOne() null-checks `data` and copies it inside its try/catch.
      const run = (feeds: Record<string, unknown>) =>
        made.run(feeds as Parameters<typeof made.run>[0]) as
          Promise<Record<string, { data: Float32Array }>>;
      return { inputNames: [...inputNames], outputNames: [...outputNames], run };
    } catch (err) {
      // Expected — no GPU, wrong driver, missing provider. cpu is the fallback.
      log('info', 'matte provider declined', { provider, err: String(err) });
    }
  }
  return null;
}

/** Whether a cut-out will be native. Answered without loading anything. */
export function available(): boolean {
  return modelPath() !== null;
}

/** One mask from one tensor, by the model that reads its size. Null means "try the next one down". Serialised. */
export async function matte(input: Float32Array): Promise<Float32Array | null> {
  const fine = input.length === 3 * FINE_SIDE * FINE_SIDE;
  if (!fine && input.length !== 3 * SIDE * SIDE) {
    log('warn', 'a matte input was neither 1x3x320x320 nor 1x3x1024x1024', { length: input.length });
    return null;
  }
  const one = () => fine ? runFine(input) : runOne(input);
  const job = queue.then(one, one);
  queue = job.catch(() => {});
  return job.catch(() => null);
}

async function runOne(input: Float32Array): Promise<Float32Array | null> {
  session ??= load();
  const sess = await session;
  if (!sess) return null;
  try {
    const ort = await import('onnxruntime-node');
    const feeds = { [sess.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIDE, SIDE]) };
    const out = await sess.run(feeds);
    // First output (d0) is the fused prediction; others are coarser side outputs.
    const map = out[sess.outputNames[0]];
    if (!map?.data) return null;
    // Copied — ORT owns and reuses the tensor buffer.
    return Float32Array.from(map.data);
  } catch (err) {
    log('warn', 'a native cut-out failed; the worker will be asked instead', err);
    return null;
  }
}

// ---------------------------------------------------------------------------
// The downloaded model
// ---------------------------------------------------------------------------

/** How long one cut-out may take, opening the model included: ten seconds on
 *  a processor here, and a few times that on a slow one. */
const FINE_TIMEOUT_MS = { dml: 60_000, cpu: 180_000 };
/** The child is let go this long after its last picture, for its gigabytes. */
const IDLE_MS = 60_000;

const modelsDir = () => join(app.getPath('userData'), 'models');
/** The version whose BEN2 did not work here, so the next version tries again. */
const failedFile = () => join(modelsDir(), 'card-failed.json');
const finePath = (m: FineModel) => join(modelsDir(), `${m.id}.onnx`);

function cardFailed(): boolean {
  try {
    return JSON.parse(readFileSync(failedFile(), 'utf8'))?.version === app.getVersion();
  } catch {
    return false;
  }
}

/** The model for this machine, asked once and again when the card has failed. */
let picked: Promise<FineModel | null> | null = null;

const model = () => picked ??= (async () => {
  // SAFETY: getGPUInfo is typed unknown; every field is optional here and compared as a number.
  const info = await app.getGPUInfo('basic').catch(() => null) as { gpuDevice?: { vendorId?: number }[] } | null;
  const vendors = (info?.gpuDevice ?? []).map(d => d.vendorId ?? 0);
  const m = pickModel({ platform: process.platform, vendors, ram: totalmem(), cardFailed: cardFailed() });
  log('info', 'cut-out model', { model: m?.id ?? 'u2netp', vendors });
  return m;
})();

/** A whole one: the download renames into place only after its digest matched. */
function have(m: FineModel): boolean {
  try {
    return statSync(finePath(m)).size === m.bytes;
  } catch {
    return false;
  }
}

/** How far the download is, or null when none is running. */
let share: number | null = null;

/** The better model: its name, whether it is here, and how much of it is (null
 *  when it is not coming). `start` sets off the download; it never waits. */
export async function fine(start: boolean): Promise<{ model: string, ready: boolean, share: number | null }> {
  const m = await model();
  if (!m) return { model: '', ready: false, share: null };
  if (have(m)) return { model: m.id, ready: true, share: 1 };
  if (start && share === null) {
    share = 0;
    log('info', 'fetching a cut-out model', { model: m.id });
    download({ name: m.id, url: m.url, digest: m.digest }, finePath(m), got => { share = got; })
      .then(() => log('info', 'a cut-out model is here', { model: m.id }),
        err => log('info', 'the cut-out model did not download', { err: String(err) }))
      .finally(() => { share = null; });
  }
  return { model: m.id, ready: false, share };
}

let child: UtilityProcess | null = null;
let idle: ReturnType<typeof setTimeout> | null = null;

function dropChild() {
  child?.kill();
  child = null;
}

async function runFine(input: Float32Array): Promise<Float32Array | null> {
  const m = await model();
  if (!m || !have(m)) return null;
  if (idle) clearTimeout(idle);
  const answer = await askChild(m, input);
  idle = setTimeout(dropChild, IDLE_MS);
  if ('mask' in answer) return answer.mask;
  log('warn', 'the cut-out model failed', { model: m.id, err: answer.error });
  dropChild();
  // The card's model does not work here: the processor's from now on. When that fails too, the small one, for this run.
  if (m.provider === 'dml') {
    try { writeFileSync(failedFile(), JSON.stringify({ version: app.getVersion() })); } catch { /* asked again next time */ }
    picked = null;
  } else {
    picked = Promise.resolve(null);
  }
  return null;
}

/** One job to the child. A crash, or no answer in time, is an answer too. */
function askChild(m: FineModel, input: Float32Array): Promise<ChildAnswer> {
  const to = child ?? utilityProcess.fork(join(__dirname, 'matte-child.js'), [], { serviceName: 'mbrd cut-out' });
  if (!child) to.on('exit', () => { if (child === to) child = null; });
  child = to;
  return new Promise(resolve => {
    const settle = (answer: ChildAnswer) => {
      clearTimeout(timer);
      to.off('message', settle);
      to.off('exit', gone);
      resolve(answer);
    };
    const gone = (code: number) => settle({ error: `it stopped with ${code}` });
    const timer = setTimeout(() => settle({ error: 'no answer in time' }), FINE_TIMEOUT_MS[m.provider]);
    to.on('message', settle);
    to.on('exit', gone);
    to.postMessage({ path: finePath(m), provider: m.provider, logits: m.logits, input } satisfies ChildJob);
  });
}
