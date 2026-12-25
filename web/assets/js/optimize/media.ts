// Extract a poster frame from videos the browser cannot decode, via ffmpeg wasm.
// The core case is H.265 from phones. Fetched from CDN on demand (~32 MB),
// single-threaded (no SharedArrayBuffer — that would need COOP/COEP and break
// embeds), run in a worker. Degrades to null (no poster) on any failure.

import { extOf } from '../util.ts';
import { sha256 } from '../crypto.ts';
import { platform, isDesktop } from '../platform/platform.ts';

// Where the core lives. The single-threaded UMD build, which media-worker.js
// loads through importScripts (ESM would need a module worker; threads need
// COOP/COEP). Not vendored: the wasm is over the deploy host's 25 MiB per file.
const CORE_DIR = 'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/umd/';
const CORE_JS = CORE_DIR + 'ffmpeg-core.js';
const CORE_WASM = CORE_DIR + 'ffmpeg-core.wasm';

// The two files as @ffmpeg/core 0.12.6 published them. The worker runs them on
// the app's origin, with every board in this browser within reach, so the CDN
// must serve exactly these bytes. From jsDelivr and the npm tarball:
// `sha256sum ffmpeg-core.js ffmpeg-core.wasm`. A new CORE_DIR needs both again.
export const CORE_SHA256 = {
  js: 'a34873964b0f62aec516bac75e3aa9086ec3535d4d07f0269aa94ea748b6cb71',
  wasm: '2390efa7fb66e7e42dbae15427571a5ffc96b829480904c30f471f0a78967f61',
};

/** Roughly what it weighs, for the sentence in the dialog. */
const MEDIA_MB = 32;

// One run of the encoder. `bytes` is an ArrayBuffer-backed view because its
// buffer goes in the transfer list.
type RunJob = {
  type: 'run',
  inName: string,
  out: string,
  bytes: Uint8Array<ArrayBuffer>,
  argv: string[],
};

/** What comes back: the id it answers, and either the frame or a complaint. */
type WorkerReply = {
  id: number,
  bytes?: Uint8Array<ArrayBuffer>,
  error?: string,
};

/** A job parked in `pending`, waiting for that reply or for its clock. */
type PendingJob = {
  resolve: (reply: WorkerReply) => void,
  reject: (err: unknown) => void,
  timer: number,
};

let worker: Worker | null = null;
let ready: Promise<void> | null = null;
let present: boolean | null = null;

// Every in-flight job, id -> { resolve, reject, timer }, so a dead worker can
// settle all of them (killWorker()).
const pending = new Map<number, PendingJob>();

// A single job's ceiling, for a worker gone silent. Generous: it must not fire
// on a long, healthy single-threaded encode.
const JOB_TIMEOUT_MS = 15 * 60_000;

// The boot's ceiling. A stalled core download fires neither 'ready' nor an
// error: importScripts blocks the worker's message loop. Long enough for 32 MB
// on a slow connection. The probe gets a tenth.
export const BOOT_TIMEOUT_MS = 120_000;
const PROBE_TIMEOUT_MS = 12_000;

// Reject every pending job, drop the worker and reset `ready`, so the next call
// spawns a fresh one.
function killWorker(err: unknown) {
  for (const job of pending.values()) { clearTimeout(job.timer); job.reject(err); }
  pending.clear();
  if (worker) { try { worker.terminate(); } catch { /* already gone */ } }
  worker = null;
  ready = null;
}

// Whether the encoder can be reached, without downloading it. A ranged GET, not
// HEAD, which proxies often refuse or strip of CORS. `no-store` keeps the one
// byte from being cached as the whole core. Only `true` is cached: a failure is
// usually transient.
export async function mediaAvailable(): Promise<boolean> {
  if (present === true) return true;
  try {
    // Timed, because this runs during an import. AbortSignal.timeout is feature
    // tested: it arrived in Safari 16.0, and calling it where missing would read as
    // "unreachable".
    const probe: RequestInit = { headers: { Range: 'bytes=0-0' }, cache: 'no-store' };
    if (typeof AbortSignal?.timeout === 'function') {
      probe.signal = AbortSignal.timeout(PROBE_TIMEOUT_MS);
    }
    const res = await fetch(CORE_JS, probe);
    present = res.ok || res.status === 206;
  } catch {
    present = false;
  }
  return present;
}

/** The long edge of an extracted poster frame. A card, not a screening. */
const FRAME_MAX_SIDE = 1280;

// Past this, only the head of the file is sent. The core is a 32-bit wasm build
// with a 2 GB heap, and MEMFS holds an input whole and contiguous: a 700 MB AVI
// never finishes allocating. A poster is frame one, and containers put header
// and first frames at the front. An MP4 with `moov` at the end gets no poster.
// 256 MB clears phone HEVC clips and leaves the decoder room.
const WHOLE_FILE_MAX = 256 * 1024 ** 2;

// How much of an oversized clip is sent. Generous: a header plus one frame is a
// few megabytes even at 4K.
const HEAD_BYTES = 64 * 1024 ** 2;

/** The shell's own first frame, or null - also when the file is too large to
 *  read into one buffer, so the wasm path's head slice still gets its turn. */
async function nativeFirstFrame(file: File): Promise<Blob | null> {
  let bytes: ArrayBuffer;
  try {
    bytes = await file.arrayBuffer();
  } catch {
    return null;
  }
  return platform.native.firstFrame(bytes, file.name);
}

// The first frame of a clip this browser cannot open (mostly H.265). The clip
// itself is untouched. Null when anything is not right (no core, unreadable
// file, unsupported format), and `say` tells the user which. Where video draws
// blank (canvas/poster.ts) this is the only route to a picture. A failed boot
// is said and re-thrown. Large clips are read from the front (WHOLE_FILE_MAX).
export async function firstFrame(file: File, say: (msg: string) => void = () => {}): Promise<Blob | null> {
  // The desktop's native ffmpeg first: fast and offline. Before mediaAvailable(),
  // which would probe the CDN. Only asked where a shell is wired, since it reads
  // the whole file into one buffer.
  const native = isDesktop() ? await nativeFirstFrame(file) : null;
  if (native) return native;

  if (!(await mediaAvailable())) {
    say('The video tools could not be reached - no network, or the CDN is blocked here');
    return null;
  }
  if (!ready) {
    say(`Loading the media decoder (${MEDIA_MB} MB, once)…`);
    // A failed boot must not stay as a rejected `ready`, or nothing ever respawns.
    // Cleared here, not inside spawn(): a promise executor runs before the
    // assignment, which would overwrite it. Guarded on identity so a stale failure
    // cannot clear a newer worker.
    const boot = withBootTimeout(spawn())
      .catch(err => { if (ready === boot) ready = null; throw err; });
    ready = boot;
  }
  // Re-thrown, not null: a worker that cannot be built or never boots is a fault
  // in the app, and tests/media.test.js holds this to rejecting.
  try {
    await ready;
  } catch (err) {
    say('The video tools did not load: ' + (err instanceof Error ? err.message : String(err)));
    throw err;
  }

  const ext = extOf(file.name);
  const inName = 'in' + (ext ? '.' + ext : '');
  // ffmpeg picks its demuxer by extension, so a slice is named like the original.
  // The slice is taken per attempt, because the buffer is transferred.
  const partial = file.size > WHOLE_FILE_MAX;
  const source = partial ? file.slice(0, HEAD_BYTES) : file;
  // JPEG first, a tenth the size. A core may lack mjpeg; png is always there.
  // The default Huffman tables: working out better ones at this quality writes
  // past the core's memory, and the png after it fails as well.
  const attempts = [
    { out: 'frame.jpg', type: 'image/jpeg', codec: 'mjpeg', extra: ['-huffman', 'default', '-q:v', '3'] },
    { out: 'frame.png', type: 'image/png', codec: 'png', extra: [] },
  ];

  /** Why the last writer produced nothing, for the line at the end. */
  let last = 'no reason given';
  for (const attempt of attempts) {
    // Read again per attempt: the bytes are transferred, so the first buffer is
    // detached.
    let bytes;
    try {
      bytes = new Uint8Array(await source.arrayBuffer());
    } catch (err) {
      say('The clip could not be read back for the video tools - '
        + (err instanceof Error ? err.message : String(err)));
      return null;
    }
    let res: WorkerReply | null = null;
    let trouble = '';
    try {
      res = await ask({
        type: 'run',
        inName,
        out: attempt.out,
        bytes,
        argv: [
          '-i', inName,
          // One frame, no sound, no attached pictures - just the picture stream.
          '-frames:v', '1', '-an', '-map', '0:v:0',
          '-vf', `scale='min(${FRAME_MAX_SIDE},iw)':-2:flags=lanczos`,
          '-c:v', attempt.codec, ...attempt.extra,
          '-f', 'image2', attempt.out,
        ],
      });
    } catch (err) {
      // Try the next writer, keeping the complaint in case the last one fails too.
      trouble = err instanceof Error ? err.message : String(err);
    }
    if (res?.bytes?.byteLength) return new Blob([res.bytes], { type: attempt.type });
    last = trouble || `it wrote no ${attempt.codec} frame`;
  }
  // Say which end was read: a head-only read with no frame may be an MP4 without
  // faststart, not a clip with no picture.
  say('The video tools could not pull a frame from this '
    + (partial ? `clip’s first ${Math.round(HEAD_BYTES / 1024 ** 2)} MB - ` : 'clip - ') + last);
  return null;
}

// The boot promise with a clock. On timeout the worker is killed, so the next
// call spawns afresh. The timer is cleared on success.
function withBootTimeout(booting: Promise<void>): Promise<void> {
  let timer = 0;
  const clock = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = new Error('the media decoder did not finish loading');
      killWorker(err);
      reject(err);
    }, BOOT_TIMEOUT_MS);
  });
  return Promise.race([booting, clock]).finally(() => clearTimeout(timer));
}

function spawn(): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    let w;
    // A CSP that forbids workers, or a blocked URL. firstFrame() clears `ready`.
    try { w = new Worker('./assets/js/optimize/media-worker.js'); }
    catch (err) { reject(err); return; }
    worker = w;

    // The boot handshake. Removed once, because everything after it is a job.
    const onBoot = (e: MessageEvent) => {
      if (e.data?.type !== 'ready') return;
      w.removeEventListener('message', onBoot);
      if (e.data.ok) { resolve(); return; }
      const err = new Error(e.data.error || 'core failed to start');
      reject(err);
      killWorker(err);
    };
    w.addEventListener('message', onBoot);

    // Job replies: resolve each pending job by id and clear its timeout.
    w.addEventListener('message', e => {
      const id = e.data?.id;
      if (id == null) return;
      const job = pending.get(id);
      if (!job) return;
      pending.delete(id);
      clearTimeout(job.timer);
      e.data.error ? job.reject(new Error(e.data.error)) : job.resolve(e.data);
    });

    // A crash or undeliverable message settles the boot and every job, then tears
    // the worker down so a later call respawns.
    const onDead = () => {
      const err = new Error('the media worker stopped unexpectedly');
      reject(err);            // no-op if boot already resolved
      killWorker(err);
    };
    w.addEventListener('error', onDead);
    w.addEventListener('messageerror', onDead);

    loadCore().then(
      ({ js, wasm }) => w.postMessage({ type: 'boot', js, wasm }, [wasm]),
      // Only this worker: after a boot timeout a later call may have spawned another.
      err => { reject(err); if (worker === w) killWorker(err); },
    );
  });
}

// The core's two files, fetched here rather than in the worker so the hash has
// crypto.ts's fallback where there is no crypto.subtle (a LAN dev server).
// Refused unless each matches CORE_SHA256.
export async function loadCore(): Promise<{ js: string, wasm: ArrayBuffer }> {
  const [js, wasm] = await Promise.all([checked(CORE_JS, CORE_SHA256.js), checked(CORE_WASM, CORE_SHA256.wasm)]);
  return { js: new TextDecoder().decode(js), wasm };
}

async function checked(url: string, want: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`the media decoder could not be fetched (${res.status})`);
  const bytes = await res.arrayBuffer();
  if (await sha256(bytes) !== want) throw new Error('the media decoder the CDN sent is not the one this app was built against');
  return bytes;
}

let seq = 0;
function ask(msg: RunJob): Promise<WorkerReply> {
  return new Promise<WorkerReply>((resolve, reject) => {
    if (!worker) { reject(new Error('the media worker is not running')); return; }
    const id = ++seq;
    // For a worker that neither replies nor errors: tear it down.
    const timer = setTimeout(() => {
      if (!pending.has(id)) return;
      pending.delete(id);
      const err = new Error('the media worker timed out');
      reject(err);
      killWorker(err);
    }, JOB_TIMEOUT_MS);
    pending.set(id, { resolve, reject, timer });
    try {
      // Transferred, not copied.
      worker.postMessage({ ...msg, id }, [msg.bytes.buffer]);
    } catch (err) {
      pending.delete(id);
      clearTimeout(timer);
      reject(err);
    }
  });
}
