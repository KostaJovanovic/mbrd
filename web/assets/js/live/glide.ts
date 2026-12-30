// Cards somebody else is moving glide between the places that arrive: the
// network brings them in fits, up to a fifth of a second apart. The card's own
// numbers are what glide, so its lines, shadow and ring go with it as in a drag.

import { bus, byId } from '../state.ts';
import { reducedMotion } from '../canvas/viewport.ts';
import type { Item } from '../board-model.ts';

export type Box = { x: number, y: number, w: number, h: number, rot: number };
const KEYS = ['x', 'y', 'w', 'h', 'rot'] as const;

export const boxOf = (it: Item): Box => ({ x: it.x, y: it.y, w: it.w, h: it.h, rot: it.rot });

/** Past this many a change is a rearrangement, which jumps. */
const MOST = 40;
/** The time a card takes for two thirds of the way. */
const PACE_MS = 55;

const heading = new Map<string, Box>();
let last = 0;

/** How far of what is left to go after `dt` ms, for the pointers too (ui/live-pointers.ts). */
export const nearer = (dt: number) => 1 - Math.exp(-dt / PACE_MS);

/** Put every gliding card where it is going, so a change is laid on true numbers.
 *  Answers where they were seen. */
export function holdGlides(): Map<string, Box> {
  const seen = new Map<string, Box>();
  for (const [id, to] of heading) {
    const it = byId(id);
    if (!it) { heading.delete(id); continue; }
    seen.set(id, boxOf(it));
    Object.assign(it, to);
  }
  return seen;
}

/** Take the cards back to where they were seen, and let them glide on. */
export function letGlide(seen: Map<string, Box>, moved: Map<string, Box>) {
  const from = new Map([...moved, ...seen]);
  const still = from.size > MOST || reducedMotion() || document.hidden;
  const was = heading.size;
  heading.clear();
  if (still) {
    if (seen.size) bus.emit('geom', [...seen.keys()].filter(id => byId(id)));
    return;
  }
  for (const [id, at] of from) {
    const it = byId(id);
    if (!it) continue;
    heading.set(id, boxOf(it));
    Object.assign(it, at);
  }
  if (!heading.size) return;
  bus.emit('geom', [...heading.keys()]);
  if (!was) { last = performance.now(); requestAnimationFrame(step); }
}

function step(now: number) {
  const k = nearer(Math.min(100, Math.max(1, now - last)));
  last = now;
  const ids: string[] = [];
  for (const [id, to] of heading) {
    const it = byId(id);
    if (!it) { heading.delete(id); continue; }
    ids.push(id);
    if (KEYS.every(key => Math.abs(to[key] - it[key]) < 0.3)) {
      Object.assign(it, to);
      heading.delete(id);
    } else {
      for (const key of KEYS) it[key] += (to[key] - it[key]) * k;
    }
  }
  if (ids.length) bus.emit('geom', ids);
  if (heading.size) requestAnimationFrame(step);
}
