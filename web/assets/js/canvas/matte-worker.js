// The picture models off the main thread: u2netp for canvas/matte.ts, SlimSAM for
// canvas/objects.ts. A tensor or photo in, a map or an `error` out. A module
// worker (ONNX Runtime is ESM), exempt from the CSP in web/_headers to compile
// wasm. One thread: threads need COOP/COEP, which breaks the embeds.

import * as ort from '../../vendor/onnxruntime/ort.wasm.min.mjs';

// Without this ORT looks against the document, then a CDN the CSP does not name.
ort.env.wasm.wasmPaths = new URL('../../vendor/onnxruntime/', import.meta.url).href;
// Pinned: the default probes SharedArrayBuffer and then never answers.
ort.env.wasm.numThreads = 1;
// Keep the console clean.
ort.env.logLevel = 'error';

const MODEL = new URL('../../vendor/u2netp/u2netp.onnx', import.meta.url).href;
const SIDE = 320;

// A promise, so a second job waits for the first build. A failure is forgotten.
let session = null;

function load() {
  if (!session) {
    session = (async () => {
      const res = await fetch(MODEL);
      if (!res.ok) throw new Error(`model ${res.status}`);
      const bytes = await res.arrayBuffer();
      // 'all' is load-bearing: the graph needs its Constant nodes folded.
      return ort.InferenceSession.create(bytes, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
    })();
    session.catch(() => { session = null; });
  }
  return session;
}

/**
 * The object brush's model (canvas/objects.ts), SlimSAM-77 in 8 bits: one half
 * reads a photo, which takes seconds, and the other answers for some points on
 * it, which takes a fraction of one. What was read stays here between the two.
 * Its worker is one of its own, ended with the editor, so nothing is let go here.
 */
const PHOTO_SIDE = 1024;
const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];
let decoder = null, seen = null;

async function open(name) {
  const res = await fetch(new URL(`../../vendor/slimsam/${name}.onnx`, import.meta.url).href);
  if (!res.ok) throw new Error(`model ${res.status}`);
  return ort.InferenceSession.create(await res.arrayBuffer(), { executionProviders: ['wasm'] });
}

/** Read a photo, given as RGBA in the top left of a square PHOTO_SIDE wide. */
async function readPhoto(rgba) {
  const n = PHOTO_SIDE * PHOTO_SIDE, planes = new Float32Array(3 * n);
  // Where there is no photo stays at 0, as the model was taught.
  for (let i = 0; i < n; i++) if (rgba[i * 4 + 3]) for (let c = 0; c < 3; c++) planes[c * n + i] = (rgba[i * 4 + c] / 255 - MEAN[c]) / STD[c];
  const encoder = await open('encoder');
  seen = await encoder.run({ pixel_values: new ort.Tensor('float32', planes, [1, 3, PHOTO_SIDE, PHOTO_SIDE]) });
  // Read once: what the encoder holds is most of what this worker does.
  await encoder.release();
  decoder = await open('decoder');
}

/** Three outlines for the points, x and y by turns on that square, and how sure it is of each. */
async function findObject(points) {
  const n = points.length / 2;
  const out = await decoder.run({
    ...seen,
    input_points: new ort.Tensor('float32', points, [1, 1, n, 2]),
    input_labels: new ort.Tensor('int64', new BigInt64Array(n).fill(1n), [1, 1, n]),
  });
  return { maps: Float32Array.from(out.pred_masks.data), sure: Float32Array.from(out.iou_scores.data) };
}

self.onmessage = async (e) => {
  const { id, input, photo, points } = e.data || {};
  try {
    if (photo) { await readPhoto(photo); self.postMessage({ id, read: true }); return; }
    if (points) { self.postMessage({ id, ...await findObject(points) }); return; }
    const sess = await load();
    const feeds = {
      [sess.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIDE, SIDE]),
    };
    const out = await sess.run(feeds);
    // The first output is the fused prediction; the other six are coarser.
    const map = out[sess.outputNames[0]];
    if (!map || !map.data) throw new Error('no output');
    // Copied: ORT reuses that buffer, so it must not be transferred.
    const mask = Float32Array.from(map.data);
    self.postMessage({ id, mask }, [mask.buffer]);
  } catch (err) {
    // A string: not every engine can clone a DOMException.
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};

// Posted once the imports have loaded.
self.postMessage({ ready: true });
