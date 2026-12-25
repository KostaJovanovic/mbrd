// TIFF to meta.preview through vendored UTIF.js and pako in a worker, loaded on
// demand. The original stays untouched; failure leaves a named card.

import { extOf } from '../util.ts';
import { oversize, isOversize } from '../consent.ts';
import { workerJobs } from './worker-jobs.ts';

/** Worker path, resolved against index.html's <base>. */
const WORKER_URL = './assets/js/import/tiff-worker.js';

/** Generous timeout — large scans are tens of seconds of JS. Backstop against
 * a dead worker, not a limit on honest decodes. */
const DECODE_MS = 120_000;

/** Plain TIFFs only — TIFF-based RAWs have a JPEG preview that preview.ts
 *  reads far more cheaply. */
const TIFF_EXTS = new Set(['tif', 'tiff']);

/** Whether this file is one to try, by name and by its own first bytes. */
export function isTiffFile(file: File): boolean {
  const ext = extOf(file.name);
  return TIFF_EXTS.has(ext) || (file.type || '').toLowerCase() === 'image/tiff';
}

const run = workerJobs(WORKER_URL, DECODE_MS);

/** Decode the TIFF to a WebP File, or null. Returns File (not Blob) to match
 * prepareFile()'s interface. `lift` bypasses the pixel ceiling (Oversize). */
export async function tiffRaster(file: File, lift = false): Promise<File | null> {
  try {
    const bytes = await file.arrayBuffer();
    const reply = await run({ bytes, lift });
    if (reply.pixels) {
      throw oversize('pixels', `This scan is ${reply.w}x${reply.h} - `
        + `${Math.round(reply.pixels / 1e6)} megapixels, past the `
        + `${Math.round(MAX_PIXELS / 1e6)} a decode is normally given.`);
    }
    if (!reply.blob) return null;
    return new File([reply.blob], baseName(file.name) + '.webp', { type: reply.blob.type || 'image/webp' });
  } catch (err) {
    // Oversize = liftable ceiling; everything else = decode failure (named card).
    if (isOversize(err)) throw err;
    console.warn('[mbrd] tiff: could not decode', file.name, err);
    return null;
  }
}

/** The worker's ceiling, repeated here for the sentence above. Kept in step by
 *  tests/vendor.test.js, which reads the number out of both files. */
const MAX_PIXELS = 64 * 1024 * 1024;

/** The name without its extension, so a `scan.tif` becomes a `scan.webp`. */
const baseName = (name: string) => name.replace(/\.[^./\\]*$/, '') || 'page';
