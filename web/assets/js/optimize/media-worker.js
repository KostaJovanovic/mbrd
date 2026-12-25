// The worker the vendored ffmpeg core runs in. A classic worker, because the
// core is an Emscripten bundle that expects importScripts and defines a global
// factory. Messages:
//   { type: 'boot', js, wasm }               -> { type: 'ready', ok }
//   { type: 'run', id, inName, out, argv, bytes } -> { id, bytes } | { id, error }

let core = null;

// `boot` brings the core as bytes, never as a URL: optimize/media.ts fetched
// them and checked both against CORE_SHA256, since this worker runs on the
// app's origin, every board in the browser included. This fetches nothing.
self.onmessage = async e => {
  const msg = e.data || {};
  if (msg.type === 'boot') {
    if (typeof msg.js !== 'string' || !(msg.wasm instanceof ArrayBuffer)) {
      return self.postMessage({ type: 'ready', ok: false, error: 'the core did not come as checked bytes' });
    }
    return boot(msg.js, msg.wasm);
  }
  if (msg.type === 'run') return run(msg);
};

async function boot(js, wasmBinary) {
  try {
    // The checked text, run as importScripts runs a file: at global scope,
    // where the UMD core defines its factory.
    const url = URL.createObjectURL(new Blob([js], { type: 'text/javascript' }));
    try { importScripts(url); } finally { URL.revokeObjectURL(url); }
    // The wasm as bytes: otherwise the UMD core resolves ffmpeg-core.wasm against
    // the worker's origin and dies on a dev server's HTML page.
    core = await self.createFFmpegCore({ wasmBinary });
    self.postMessage({ type: 'ready', ok: true });
  } catch (err) {
    self.postMessage({ type: 'ready', ok: false, error: String(err?.message || err) });
  }
}

function run({ id, inName, out, argv, bytes }) {
  if (!core) return self.postMessage({ id, error: 'core not started' });
  try {
    core.FS.writeFile(inName, new Uint8Array(bytes));
    try { core.FS.unlink(out); } catch { /* first run: nothing to remove */ }

    // Exit codes are unreliable across core builds, so test for a non-empty output.
    const args = ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', ...argv];
    // The core wants reset() between runs.
    try { core.exec(...args); } finally { core.reset?.(); }

    let result = null;
    try {
      const data = core.FS.readFile(out);
      if (data?.length) result = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
    } catch { /* the run produced nothing */ }

    // Or every input and output stays in the wasm heap until the tab closes.
    cleanup([inName, out]);
    self.postMessage(result ? { id, bytes: result } : { id, bytes: null }, result ? [result] : []);
  } catch (err) {
    cleanup([inName, out]);
    self.postMessage({ id, error: String(err?.message || err) });
  }
}

function cleanup(names) {
  for (const n of names) {
    try { core.FS.unlink(n); } catch { /* already gone */ }
  }
}
