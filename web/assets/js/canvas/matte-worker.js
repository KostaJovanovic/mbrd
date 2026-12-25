// u2netp off the main thread: a tensor in, a saliency map or an `error` out. A
// module worker (ONNX Runtime is ESM), exempt from the CSP in web/_headers to
// compile wasm. One thread: threads need COOP/COEP, which breaks the embeds.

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

self.onmessage = async (e) => {
  const { id, input } = e.data || {};
  try {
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
