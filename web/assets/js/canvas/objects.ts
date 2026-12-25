// The object brush's eyes: a photo read once by SlimSAM (canvas/matte-worker.js),
// and then the thing in it that a scribble is on, as a see-through mask that keeps
// to the photo's own edges (canvas/outline.ts). For the cut-out editor
// (ui/cut-editor.ts). The model is 14 MB, in web/assets/vendor/slimsam, and is
// fetched and held only while a photo is open.

import type { Point } from '../geometry.ts';
import { WORKER_URL } from './matte.ts';
import { CELLS, pickOutline, snapTo, touched } from './outline.ts';
import { surface, type Surface } from './surface.ts';

/** The square the model reads a photo in. */
const SIDE = 1024;
/** The most points of a scribble it is asked about, and the most pixels of its answer worked on. */
const MOST_POINTS = 12, MOST_PIXELS = 800_000;

/** A mask, and where on the photo it lies. */
export type Found = { mask: Surface['canvas'], x: number, y: number, w: number, h: number };
export type Objects = {
  /** Settles once the photo is read: false when it could not be. */
  ready: Promise<boolean>;
  /** The thing the points are on, or null. They are in the photo's own pixels. */
  find(points: readonly Point[]): Promise<Found | null>;
  close(): void;
};

type Answer = { read?: true, maps?: Float32Array, sure?: Float32Array, error?: string };

/** Points spread evenly along a scribble, its two ends among them. */
export function spread(points: readonly Point[], most = MOST_POINTS): Point[] {
  const far = [0];
  for (let i = 1; i < points.length; i++) far.push(far[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  const all = far[far.length - 1], n = Math.min(most, points.length);
  if (!all || n < 2) return points.slice(0, 1);
  return Array.from({ length: n }, (_, i) => points[far.findIndex(d => d >= all * i / (n - 1) - 1e-6)]);
}

/** Begin reading a photo. Whoever asks closes it, which lets go of the model. */
export function readObjects(photo: HTMLCanvasElement): Objects {
  const { width: w, height: h } = photo, k = SIDE / Math.max(w, h);
  const waiting = new Map<number, (answer: Answer) => void>();
  let worker: Worker | null = null, last = 0;
  const lose = () => { for (const done of waiting.values()) done({ error: 'lost' }); waiting.clear(); };
  const ask = (message: { photo: Uint8ClampedArray } | { points: Float32Array }, move: Transferable[]) => new Promise<Answer>(done => {
    if (!worker) { done({ error: 'closed' }); return; }
    waiting.set(++last, done);
    worker.postMessage({ id: last, ...message }, move);
  });

  const read = async () => {
    const face = surface(SIDE, SIDE, { read: true });
    if (!face) return false;
    face.ctx.drawImage(photo, 0, 0, w * k, h * k);
    const { data } = face.ctx.getImageData(0, 0, SIDE, SIDE);
    worker = new Worker(new URL(WORKER_URL, document.baseURI).href, { type: 'module' });
    worker.onmessage = ({ data: { id, ...answer } }: MessageEvent<Answer & { id: number }>) => {
      waiting.get(id)?.(answer);
      waiting.delete(id);
    };
    worker.onerror = worker.onmessageerror = lose;
    const { error } = await ask({ photo: data }, [data.buffer]);
    if (error && error !== 'closed') console.warn('[mbrd] the object brush could not read the photo:', error);
    return !error;
  };
  const ready = read().catch(() => false);

  const find = async (points: readonly Point[]): Promise<Found | null> => {
    const some = spread(points.filter(p => p.x >= 0 && p.y >= 0 && p.x < w && p.y < h));
    if (!some.length || !(await ready)) return null;
    const { maps, sure } = await ask({ points: Float32Array.from(some.flatMap(p => [p.x * k, p.y * k])) }, []);
    if (!maps || !sure) return null;
    const cell = SIDE / CELLS / k, seeds = points.flatMap(p => (p.x < 0 || p.y < 0 || p.x >= w || p.y >= h ? [] : [Math.floor(p.y / cell) * CELLS + Math.floor(p.x / cell)]));
    const map = pickOutline(maps, sure, seeds), keep = touched(map, seeds);
    return keep && finish(photo, map, keep, cell);
  };
  return { ready, find, close: () => { worker?.terminate(); worker = null; lose(); } };
}

/** The cells kept as a mask on the photo, its edges the photo's. */
function finish(photo: HTMLCanvasElement, map: Float32Array, keep: Uint8Array, cell: number): Found | null {
  let [x0, y0, x1, y1] = [CELLS, CELLS, 0, 0];
  const small = surface(CELLS, CELLS), rough = small?.ctx.createImageData(CELLS, CELLS);
  if (!small || !rough) return null;
  keep.forEach((on, i) => {
    if (!on) return;
    const x = i % CELLS, y = Math.floor(i / CELLS);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    // A gap that was closed has no say of its own.
    rough.data[i * 4 + 3] = Math.max(128, 255 / (1 + Math.exp(-2 * map[i])));
  });
  small.ctx.putImageData(rough, 0, 0);
  // With room round it for the edge to be found in.
  const x = Math.max(0, Math.floor((x0 - 3) * cell)), y = Math.max(0, Math.floor((y0 - 3) * cell));
  const w = Math.min(photo.width, Math.ceil((x1 + 4) * cell)) - x, h = Math.min(photo.height, Math.ceil((y1 + 4) * cell)) - y;
  const k = Math.min(1, Math.sqrt(MOST_PIXELS / (w * h))), wide = Math.max(1, Math.round(w * k)), high = Math.max(1, Math.round(h * k));
  const face = surface(wide, high, { read: true }), under = surface(wide, high, { read: true });
  if (!face || !under) return null;
  under.ctx.drawImage(photo, x, y, w, h, 0, 0, wide, high);
  face.ctx.drawImage(small.canvas, x / cell, y / cell, w / cell, h / cell, 0, 0, wide, high);
  const mask = face.ctx.getImageData(0, 0, wide, high), soft = new Float32Array(wide * high);
  for (let i = 0; i < soft.length; i++) soft[i] = mask.data[i * 4 + 3] / 255;
  snapTo(under.ctx.getImageData(0, 0, wide, high).data, soft, wide, high).forEach((v, i) => { mask.data[i * 4 + 3] = v * 255; });
  face.ctx.putImageData(mask, 0, 0);
  return { mask: face.canvas, x, y, w, h };
}
