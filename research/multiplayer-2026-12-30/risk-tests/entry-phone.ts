import 'APP/main.ts';
import { snapshot, diff, layDelta } from 'APP/timeline.ts';
import * as state from 'APP/state.ts';
import { planStandardBoard, DEFAULT_SEED } from 'APP/perf/bench-board.ts';
import { putAsset } from 'APP/storage/assets.ts';
import { layNarrow } from './narrow.ts';
async function buildStandardBoard(pics: string[]) {
  state.markBenchBoard(); const plan: any = planStandardBoard(DEFAULT_SEED); let n = 0;
  const blobs = pics.map(p => new Blob([Uint8Array.from(atob(p), c => c.charCodeAt(0))], { type: 'image/jpeg' }));
  const items = plan.cards.map((c: any, i: number) => { const at = { id: 'bench-' + i, x: c.x, y: c.y, w: c.w, h: c.h, rot: c.rot };
    if (c.kind === 'note') return { ...at, type: 'note', name: c.text.slice(0, 40), meta: { text: c.text, tint: c.tint } };
    if (c.kind === 'swatch') return { ...at, type: 'swatch', name: c.hex, meta: { hex: c.hex } }; if (c.kind === 'sticker') return { ...at, type: 'sticker', name: c.shape, meta: { shape: c.shape } };
    const hash = (++n).toString(16).padStart(64, 'a'); putAsset(hash, blobs[n % 8], { mime: 'image/jpeg', ext: 'jpg', name: 'p.jpg' }); return { ...at, type: 'image', name: 'p' + n, asset: { hash, embedded: true }, meta: { mime: 'image/jpeg', ext: 'jpg', display: hash, thumb: hash, sized: true } }; });
  state.loadBoard({ title: 'Benchmark', items, connections: plan.connections.map(([a, b]: any) => ['bench-' + a, 'bench-' + b]) });
}
(window as any).x = { snapshot, diff, layDelta, layNarrow, buildStandardBoard, ...state };
