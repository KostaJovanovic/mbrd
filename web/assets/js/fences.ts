// Fence containment, by centre, on Desktop geometry only (Mobile dissolves it);
// resizing a fence re-measures. Beside sticky.ts, which measures by area.

import { pointInItem } from './geometry.ts';
import { followersOf, isRecord } from './util.ts';
import { board, byId, isFurniture, TITLE_ID } from './board-model.ts';
import type { Geometry, Item } from './board-model.ts';

/** A rectangle in world space, centred on x,y - an item's box or a fence's. */
type Box = { x: number, y: number, w: number, h: number, rot?: number };
/** The other spelling of a rectangle: two corners, as itemBounds() returns. */
type Bounds = { x0: number, y0: number, x1: number, y1: number };

/** An id and a box — what containment needs of an item. */
type Boxed = Box & { id: string };

/** A fence is an item like any other; this is the one thing that says so. */
// Generic so it narrows the type without widening to `never` in the false branch.
// isRecord() inside because callers pass items, drafts, and private box types.
export const isFence = <T>(it: T | null | undefined): it is T & { type: 'fence' } =>
  isRecord(it) && it.type === 'fence';

/** itemId -> fenceId or null. Null is a real answer — prevents re-measurement on every query. */
const fences = new Map<string, unknown>();

/** The Desktop box; measuring on Mobile would dissolve every fence. Null when
 *  Mobile is live with no Desktop record. */
function desktopBox(it: Boxed | null | undefined): Box | null {
  if (!it) return null;
  if (board.layoutMode !== 'mobile') return it;
  const record = desktopIndex().get(it.id);
  return record ? { ...it, x: record.x, y: record.y, w: record.w, h: record.h, rot: record.rot || 0 } : null;
}

/** Desktop index cache. `from` is compared by identity for staleness, never read. */
type DesktopIndex = { from: Geometry[] | null, map: Map<string, Geometry> };

let desktopCache: DesktopIndex = { from: null, map: new Map() };

/**
 * Desktop layout as a Map, rebuilt when the backing array changes identity.
 * Indexed because measure() x stackRoot() would be O(n^3) with linear find().
 */
function desktopIndex() {
  const list = board.layouts?.desktop || [];
  if (desktopCache.from !== list) {
    desktopCache = { from: list, map: new Map(list.map(g => [g.id, g])) };
  }
  return desktopCache.map;
}

const areaOf = (box: Box | null | undefined) => Math.abs((box?.w || 0) * (box?.h || 0));

/**
 * The fence this item is inside, or null. Memoised — re-measuring on every query
 * would hoover up cards as a fence is dragged past them. Furniture is excluded.
 */
export function fenceOf(it: Boxed | null | undefined): Item | null {
  if (!it || isFurniture(it)) return null;
  if (fences.has(it.id)) {
    const id = fences.get(it.id);
    if (id === null) return null;
    // A seeded record from a file need not be a string.
    const fence = typeof id === 'string' ? byId(id) : undefined;
    // Fence deleted or undone — re-measure.
    if (fence && isFence(fence)) return fence;
    fences.delete(it.id);
  }
  const fence = measure(it);
  // Unmeasurable (no Desktop record) — leave memo alone.
  if (fence === undefined) return null;
  fences.set(it.id, fence ? fence.id : null);
  return fence;
}

/** Smallest containing fence, null for none, undefined for unmeasurable.
 *  Containment requires strictly greater area, so the chain is a strict order. */
function measure(it: Boxed): Item | null | undefined {
  // Early exit — most boards have no fences, and stackRoot() asks for every item.
  if (!board.items.some(isFence)) return null;
  const box = desktopBox(it);
  if (!box) return undefined;
  const nested = isFence(it);
  return fenceAt(box.x, box.y, other => {
    if (other.id === it.id) return false;
    const rect = nested ? desktopBox(other) : null;
    return !nested || (!!rect && areaOf(rect) > areaOf(box));
  });
}

/**
 * Smallest fence at a world point, or null, among those `keep` accepts. Not
 * memoised — only called on menu open. Desktop only.
 */
export function fenceAt(x: number, y: number, keep?: (fence: Item) => boolean): Item | null {
  let best: Item | null = null;
  let bestArea = Infinity;
  for (const it of board.items) {
    if (!isFence(it) || (keep && !keep(it))) continue;
    const rect = desktopBox(it);
    if (!rect) continue;
    const area = areaOf(rect);
    if (area >= bestArea || !pointInItem(x, y, rect)) continue;
    best = it;
    bestArea = area;
  }
  return best;
}

/**
 * Clear memos for driven ids so the next query re-measures. Only for items the
 * gesture drove directly — followers carried by their fence must not re-parent.
 */
export function refence(ids: Iterable<string>) {
  for (const id of ids) fences.delete(id);
}


/** Re-measure around arriving fences: cards hold a remembered null. Removal
 *  heals itself. */
export function refenceArrivals(items: Item[] | null | undefined) {
  if (board.layoutMode === 'mobile') return;
  refenceAround((items || []).filter(isFence)
    .map(f => ({ x: f.x, y: f.y, w: f.w, h: f.h, rot: f.rot || 0 })));
}

/**
 * Clear memos for items inside any of the given boxes (old or new fence rects).
 * The union of both rectangles is exactly the set whose answer can have changed.
 */
export function refenceAround(boxes: (Box | null | undefined)[]) {
  const rects = boxes.filter((b): b is Box => !!b);
  if (!rects.length) return;
  for (const it of board.items) {
    if (isFurniture(it)) continue;
    const box = desktopBox(it);
    if (!box) continue;
    if (rects.some(rect => pointInItem(box.x, box.y, rect))) fences.delete(it.id);
  }
}

/**
 * Seed from meta.fence in the loaded board. A board opened on Mobile has no
 * Desktop geometry to measure, so the seed is the only membership source.
 */
export function seedFences() {
  fences.clear();
  // meta.fence from a file is untyped — check for furniture without assuming string.
  const furniture = new Set<unknown>([TITLE_ID, ...board.items.filter(isFurniture).map(i => i.id)]);
  for (const it of board.items) {
    if (isFurniture(it) || !it.meta || !('fence' in it.meta)) continue;
    const id = it.meta.fence ?? null;
    fences.set(it.id, id && !furniture.has(id) ? id : null);
  }
}

/** Is this a fence rolled up to its name bar (meta.rolled)? */
export const isRolled = (it: Item | null | undefined) => isFence(it) && it.meta?.rolled === true;

/** The ids of every rolled-up fence. One walk, handed to rolledAway() per card. */
export function rolledFences(): Set<string> {
  return new Set(board.items.filter(isRolled).map(f => f.id));
}

/** Hidden in a rolled fence, at any depth; the rolled fence itself shows. */
export function rolledAway(it: Boxed | null | undefined, rolled: Set<string> = rolledFences()): boolean {
  if (!it || !rolled.size) return false;
  let fence = fenceOf(it);
  // Bounded: containment is a strict order by area, so the chain cannot loop.
  for (let depth = 0; fence && depth < 64; depth++) {
    if (rolled.has(fence.id)) return true;
    fence = fenceOf(fence);
  }
  return false;
}

/**
 * The Mobile column (and the Feed) as runs `{ band, items }`: a fence's run
 * ranks by its earliest member, so fence and loose runs interleave. Nesting
 * flattens. Membership is read on Desktop geometry via byId().
 */
export function mobileRuns(items: Item[]): { band: Item | null, items: Item[] }[] {
  const rank = new Map(items.map((it, index) => [it.id, index]));
  const kids = new Map<string, Item[]>(items.filter(isFence).map(f => [f.id, []]));
  const roots: Item[] = [];
  for (const it of items) {
    const parent = fenceOf(byId(it.id) || it);
    // Non-null: guarded by has() on the same line, and nothing deletes from it.
    (parent && kids.has(parent.id) ? kids.get(parent.id)! : roots).push(it);
  }
  // Memoised — the walk is called once per comparison and would re-walk subtrees.
  const ranks = new Map<string, number>();
  const rankOf = (it: Item): number => {
    if (ranks.has(it.id)) return ranks.get(it.id)!; // Non-null: guarded by has()
    let best = rank.get(it.id) ?? 0;
    ranks.set(it.id, best);  // breaks cycles before recursion
    for (const kid of kids.get(it.id) || []) best = Math.min(best, rankOf(kid));
    ranks.set(it.id, best);
    return best;
  };
  const runs: { band: Item | null, items: Item[] }[] = [];
  const emit = (fence: Item) => {
    const members = kids.get(fence.id) || [];
    runs.push({ band: fence, items: members.filter(m => !isFence(m)) });
    for (const it of members.filter(isFence).sort((a, b) => rankOf(a) - rankOf(b))) emit(it);
  };
  // Stable sort: loose cards keep the order handed in among themselves.
  let loose: Item[] = [];
  for (const it of [...roots].sort((a, b) => rankOf(a) - rankOf(b))) {
    if (!isFence(it)) { loose.push(it); continue; }
    if (loose.length) runs.push({ band: null, items: loose });
    loose = [];
    emit(it);
  }
  if (loose.length || !runs.length) runs.push({ band: null, items: loose });
  return runs;
}

/** The stem every unnamed fence is given, numbered. */
const FENCE_NAME = 'Untitled fence';

/** Next default fence name. One past the highest in use — filling gaps would reuse old names. */
export function nextFenceName() {
  const numbered = new RegExp(`^${FENCE_NAME} (\\d+)$`, 'i');
  let top = 0;
  for (const it of board.items) {
    if (!isFence(it)) continue;
    const found = numbered.exec((it.name || '').trim());
    if (found) top = Math.max(top, +found[1]);
  }
  return `${FENCE_NAME} ${top + 1}`;
}

/** A new fence's box: the drawn rect and padded item bounds together, so it
 *  contains what the marquee caught. */
export function fenceBox(rect: Bounds | null | undefined, bounds: Bounds | null | undefined, pad: number) {
  const boxes: Bounds[] = [];
  if (rect) boxes.push(rect);
  if (bounds) {
    boxes.push({
      x0: bounds.x0 - pad, y0: bounds.y0 - pad,
      x1: bounds.x1 + pad, y1: bounds.y1 + pad,
    });
  }
  if (!boxes.length) return null;
  const x0 = Math.min(...boxes.map(b => b.x0));
  const y0 = Math.min(...boxes.map(b => b.y0));
  const x1 = Math.max(...boxes.map(b => b.x1));
  const y1 = Math.max(...boxes.map(b => b.y1));
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
}

/** What the moved fences carry, one way only: a card does not tow its fence. */
export const fenceFollowers = (ids: Iterable<string>) =>
  followersOf(ids, board.items.filter(it => !isFurniture(it)), fenceOf);
