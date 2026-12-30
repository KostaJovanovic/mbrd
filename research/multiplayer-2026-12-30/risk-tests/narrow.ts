// Experiment: lay a Delta touching only the cards it names.
import { board, byId, dropIdIndex } from 'APP/board-model.ts';
import { bus, selection } from 'APP/board-store.ts';
import { restick } from 'APP/sticky.ts';
import { refence } from 'APP/fences.ts';
const PLACE = ['x','y','w','h','rot','z'];
const same = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);
function lay(held: any, from: any, to: any, deep = true) {
  for (const k of new Set([...Object.keys(from ?? {}), ...Object.keys(to)])) {
    if (same(from?.[k], to[k])) continue;
    if (!(k in to)) delete held[k];
    else if (deep && k === 'meta' && held.meta && from?.meta) lay(held.meta, from.meta, to.meta, false);
    else held[k] = to[k];
  }
}
export function layNarrow(d: any) {
  const mode = board.layoutMode, other = mode === 'desktop' ? 'mobile' : 'desktop';
  const added: string[] = [], removed: string[] = [], faces: string[] = [], moved: string[] = [];
  for (const [id, [from, to]] of Object.entries<any>(d.items?.changed ?? {})) {
    const live: any = byId(id);
    if (to == null) { if (live) removed.push(id); continue; }
    if (!live) { if (from == null) { const it = JSON.parse(to); const at = d[mode]?.changed[id]?.[1] ?? d[other]?.changed[id]?.[1];
      if (at) { const p = JSON.parse(at); for (const k of PLACE) it[k] = p[k]; if (p.presnap) it.meta = { ...it.meta, presnap: p.presnap }; }
      board.items.push(it); added.push(id); } continue; }
    lay(live, from && JSON.parse(from), JSON.parse(to)); faces.push(id);
  }
  if (removed.length) { const gone = new Set(removed); board.items = board.items.filter(i => !gone.has(i.id));
    for (const id of removed) selection.delete(id); }
  if (d.items?.order) { const rank = new Map(d.items.order[1].map((id: string, i: number) => [id, i])); board.items.sort((a, b) => ((rank.get(a.id) ?? 1e9) as number) - ((rank.get(b.id) ?? 1e9) as number)); }
  if (added.length || removed.length) dropIdIndex();
  for (const [id, [from, to]] of Object.entries<any>(d[mode]?.changed ?? {})) {
    const live: any = byId(id); if (!live || to == null || added.includes(id)) continue;
    const f = from ? JSON.parse(from) : {}, t = JSON.parse(to);
    for (const k of PLACE) if (f[k] !== t[k]) live[k] = t[k];
    if (!same(f.presnap, t.presnap)) { live.meta = { ...live.meta }; if (t.presnap) live.meta.presnap = t.presnap; else delete live.meta.presnap; }
    moved.push(id);
  }
  for (const [id, [, to]] of Object.entries<any>(d[other]?.changed ?? {})) {
    const list: any[] = board.layouts[other], at = list.findIndex(g => g.id === id);
    if (to == null) { if (at >= 0) list.splice(at, 1); } else if (at >= 0) list[at] = JSON.parse(to); else list.push(JSON.parse(to));
  }
  if (d.trash) { const t = new Map<string, any>(board.trash.map(e => [e.item.id, e]));
    for (const [id, [, to]] of Object.entries<any>(d.trash.changed)) if (to == null) t.delete(id); else t.set(id, JSON.parse(to));
    const order: string[] = d.trash.order?.[1] ?? [...t.keys()];
    board.trash = [...new Set([...order, ...t.keys()])].flatMap(id => t.get(id) ?? []); }
  for (const [f, [, to]] of Object.entries<any>(d.rest ?? {})) (board as any)[f] = JSON.parse(to);
  if (moved.length && mode === 'desktop') { restick(moved); refence(moved); }
  if (added.length || removed.length) bus.emit('items', { added, removed });
  if (moved.length) bus.emit('geom', moved);
  for (const id of faces) bus.emit('item', id);
  if (d.trash) bus.emit('trash'); if (d.rest?.connections) bus.emit('connections'); if (d.rest) bus.emit('board');
}
