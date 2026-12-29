// A hung decode worker (import/tiff.ts, import/heif.ts): the timeout must end
// it, or every later file queues behind it, and the next file gets a new one.

import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

import { tiffRaster } from '../web/assets/js/import/tiff.ts';
import { heifPicture } from '../web/assets/js/import/heif.ts';
import { workerJobs } from '../web/assets/js/import/worker-jobs.ts';

/** Every Worker made, and whether it was ended. None of them ever answers. */
const made = [];
class SilentWorker {
  constructor(url) { this.url = url; this.ended = false; made.push(this); }
  postMessage() {}
  terminate() { this.ended = true; }
}

/** Let the awaits before the postMessage (file.arrayBuffer() and the like) run. */
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setImmediate(r)); };

async function hangThenRetry(t, start) {
  made.length = 0;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const first = start();
  await settle();
  assert.equal(made.length, 1, 'the first file did not reach a worker');
  t.mock.timers.tick(120_000);
  assert.equal(await first, null, 'a hung decode is a named card');
  assert.ok(made[0].ended, 'the hung worker was left running');

  const second = start();
  await settle();
  assert.equal(made.length, 2, 'the next file queued behind the hung worker');
  t.mock.timers.tick(120_000);
  await second;
}

test('a TIFF decode that never answers ends its worker, and the next file gets a new one', async t => {
  globalThis.Worker = SilentWorker;
  const warn = mock.method(console, 'warn', () => {});
  const file = () => new File([new Uint8Array(64)], 'scan.tif', { type: 'image/tiff' });
  await hangThenRetry(t, () => tiffRaster(file()));
  warn.mock.restore();
  delete globalThis.Worker;
});

test('each decode is timed on its own, not with the ones queued before it', async t => {
  /** One job after another, 50 s each. */
  let free = Promise.resolve();
  globalThis.Worker = class {
    postMessage({ id }) {
      free = free.then(() => new Promise(done => setTimeout(done, 50_000)))
        .then(() => this.onmessage({ data: { id, w: 1, h: 1, blob: new Blob(['x']) } }));
    }
    terminate() {}
  };
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const run = workerJobs('worker.js', 120_000);
  const all = Promise.allSettled([1, 2, 3, 4].map(() => run({ bytes: new ArrayBuffer(8) })));
  for (let i = 0; i < 4; i++) { await settle(); t.mock.timers.tick(50_000); }
  assert.deepEqual((await all).map(r => r.status), Array(4).fill('fulfilled'));
  delete globalThis.Worker;
});

test('a libheif decode that never answers ends its worker, and the next file gets a new one', async t => {
  globalThis.Worker = SilentWorker;
  globalThis.OffscreenCanvas ??= class {};
  const warn = mock.method(console, 'warn', () => {});
  // An ftyp with the heic brand and nothing else: enough to be sent to the
  // decoder, and VideoDecoder is absent here, so it is libheif that is asked.
  const bytes = new Uint8Array(64);
  bytes.set([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63]);
  const file = () => new File([bytes], 'photo.heic');
  await hangThenRetry(t, () => heifPicture(file()));
  warn.mock.restore();
  delete globalThis.Worker;
});
