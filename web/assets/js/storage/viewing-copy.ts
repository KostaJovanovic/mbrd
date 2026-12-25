// The viewing copy a share link can send: display copies, poster frames, no bin
// or history. Pure; the packer carries only what the copy still names.

import type { Item } from '../board-model.ts';
import { reachable } from '../board-tree.ts';
import type { BoardDoc } from '../board-tree.ts';
import { isRecord } from '../util.ts';
import type { PackedBoard } from './mbrd.ts';

/** An asset hash out of `meta`, or '' for anything that is not one. */
const hashIn = (v: unknown): string => (typeof v === 'string' ? v : '');

/**
 * The board as a recipient views it; `held` keeps a card off a smaller picture
 * that is not here. Photos use meta.display (crop is fractional, so it still
 * applies), clips their meta.cover; bin and history go, inner boards too. The
 * input is not changed.
 */
export function viewingCopy<T extends PackedBoard>(data: T, held: (hash: string) => boolean): T {
  const copy: T = { ...data, items: data.items.map(item => lighter(item, held)), trash: [] };
  delete copy.timeline;
  if (data.boards) {
    const inner: Record<string, BoardDoc> = {};
    for (const [id, doc] of Object.entries(data.boards)) {
      // The packer skips one with no list of items too.
      if (!isRecord(doc) || !Array.isArray(doc.items)) continue;
      // SAFETY: a child is a board document like the top's, its items checked above.
      inner[id] = viewingCopy(doc as PackedBoard, held);
    }
    copy.boards = reachable(copy, inner);
  }
  return copy;
}

function lighter(item: Item, held: (hash: string) => boolean): Item {
  const meta = item.meta || {};
  const own = item.asset?.hash;
  if (item.type === 'image') {
    const display = hashIn(meta.display);
    if (!display || display === own || !held(display)) return item;
    return { ...item, asset: { hash: display }, meta: { ...meta } };
  }
  if (item.type === 'video') {
    const poster = hashIn(meta.cover);
    if (!poster || !held(poster)) return item;
    return { ...item, type: 'image', asset: { hash: poster }, meta: { ...meta } };
  }
  return item;
}
