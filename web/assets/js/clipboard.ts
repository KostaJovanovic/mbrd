// The in-memory clipboard: items share asset hashes, and an injected carry
// holds their bytes so a copy survives a board switch; a summary goes to the
// system clipboard. Paste and cut commit in state.ts. Base layer.

import { toast } from './notify.ts';
import { itemBounds } from './geometry.ts';
import { board } from './board-model.ts';
import type { Connection, Item } from './board-model.ts';
import { copyText, uid } from './util.ts';
import { subtreeOf, docsHashes } from './board-tree.ts';
import type { Docs } from './board-tree.ts';

/** A colour to the system clipboard, said in a toast when it lands. */
export function copyHex(hex: string) {
  void copyText(hex).then(ok => { if (ok) toast(`Copied ${hex}`); });
}

/** Not the title card or the TV (singletons), nor the earned cleaning card
 *  (canvas/spotless.ts). */
export const copyable = (i: Item) => i.type !== 'title' && i.type !== 'tv' && i.type !== 'card';

/** Items for a copy-shaped operation, z-sorted, the uncopyable left out. */
export function itemsIn(ids: Iterable<string>) {
  const set = ids instanceof Set ? ids : new Set(ids);
  return board.items
    .filter(i => set.has(i.id) && copyable(i))
    .sort((a, b) => (a.z || 0) - (b.z || 0));
}

/** An item before it is placed on a board — id and z are filled in by makeItem(). */
export type ItemDraft = Omit<Item, 'id' | 'z'>;

/** A draft without id or z. The asset by hash; meta deep-cloned (crop, adjust,
 *  rich are nested). */
export function cloneItem(i: ItemDraft, dx = 0, dy = 0): ItemDraft {
  return {
    type: i.type,
    x: i.x + dx,
    y: i.y + dy,
    w: i.w, h: i.h, rot: i.rot,
    name: i.name,
    asset: i.asset ? { ...i.asset } : null,
    meta: structuredClone(i.meta),
  };
}

/** The lines that run between two of these cards, and none that leave the set. */
export function linksAmong(ids: readonly string[]): Connection[] {
  const set = new Set(ids);
  return board.connections.filter(c => set.has(c[0]) && set.has(c[1]));
}

/** A draft that already has the id it will be added under. */
type IdDraft =ItemDraft & { id: string };

/**
 * A group with fresh ids, lines re-pointed; `from[i]` is what `drafts[i]`
 * copies. meta references to another card are re-pointed, or dropped when it
 * stayed behind (planMerge() does the same).
 */
export function relink(
  drafts: readonly ItemDraft[], from: readonly string[], links: readonly Connection[],
  dx = 0, dy = 0,
): { items: IdDraft[], links: Connection[] } {
  const now = new Map(from.map(id => [id, uid()]));
  const items = drafts.map((d, i) => {
    const copy: IdDraft = { ...cloneItem(d, dx, dy), id: now.get(from[i]) ?? uid() };
    for (const key of ['stuckTo', 'fence']) {
      const ref = copy.meta[key];
      if (typeof ref !== 'string') continue;
      const to = now.get(ref);
      if (to) copy.meta[key] = to;
      else delete copy.meta[key];
    }
    return copy;
  });
  return {
    items,
    links: links.flatMap((c): Connection[] => {
      const a = now.get(c[0]), b = now.get(c[1]);
      if (!a || !b) return [];
      const meta = c[2];
      return [meta ? [a, b, structuredClone(meta)] : [a, b]];
    }),
  };
}

/**
 * Holds the copied cards' bytes, since a board load empties the registry:
 * `hold` at copy, `restore` before paste. Injected (storage/ is above). Unwired,
 * a board load empties the clipboard. The Blobs live until the next copy.
 */
type ByteCarry = {
  /** `more` is hashes past the cards' own: every file the boards inside a
   *  copied board card name. */
  hold: (items: readonly ItemDraft[], more?: readonly string[]) => HeldBytes,
  restore: (held: HeldBytes) => void,
};

/** One file's bytes as the carry keeps them - the registry's own fields,
 *  restated here because storage/ is above this module. */
type HeldAsset ={ blob: Blob, mime?: string, ext?: string, name?: string };

/** What `hold` answers and `restore` takes: the bytes, by hash. */
type HeldBytes =ReadonlyMap<string, HeldAsset>;

let carry: ByteCarry | null = null;
export function setClipboardCarry(c: ByteCarry | null) { carry = c; }

/** `from`: source ids; `links`: lines in those ids; `pastes`: fans successive
 *  pastes; `held`: their bytes; `boards`: board cards' insides at the copy. */
type Clipboard = {
  items: ItemDraft[], from: string[], links: Connection[],
  text: string, pastes: number, held: HeldBytes | null, boards: Docs,
};

const clipboard: Clipboard = { items: [], from: [], links: [], text: '', pastes: 0, held: null, boards: {} };

export const clipboardSize = () => clipboard.items.length;

/** The boards inside the copied board cards, for a paste to copy again. */
export const clippedBoards = (): Docs => clipboard.boards;

/** What is held, read-only. emptyTrash() keeps the bytes these name. */
export const clippedItems = (): readonly ItemDraft[] => clipboard.items;

/** The box the clipboard's contents were copied from, or null when it is empty. */
export const clipboardBounds = () => itemBounds(clipboard.items);

/** Empty it. */
export function clearClipboard() {
  clipboard.items = [];
  clipboard.from = [];
  clipboard.links = [];
  clipboard.text = '';
  clipboard.pastes = 0;
  clipboard.held = null;
  clipboard.boards = {};
}

/** With a carry the copy survives a new board; without one it is dropped. */
export function clipboardOnBoardLoad() {
  if (carry) clipboard.pastes = 0;
  else clearClipboard();
}

/** Whether the system clipboard still holds our summary text (no hidden token). */
export function clipboardHasOurs(systemText: string) {
  return !!clipboard.items.length && !!clipboard.text && systemText === clipboard.text;
}

/** Copy items and return the summary text for the system clipboard ('' if empty). */
export function copyItems(ids: Iterable<string>) {
  const text = takeItems(itemsIn(ids));
  if (text) toast(`Copied ${itemCount(clipboard.items.length)}`);
  return text;
}

/** Store the copy without toasting — cut calls this and toasts separately. */
export function takeItems(src: Item[]) {
  if (!src.length) return '';
  clipboard.items = src.map(i => cloneItem(i));
  clipboard.from = src.map(i => i.id);
  // Copied now, not at paste: a line removed after the copy was in the copy.
  clipboard.links = structuredClone(linksAmong(clipboard.from));
  clipboard.pastes = 0;
  clipboard.text = summarise(src);
  clipboard.boards = subtreeOf(clipboard.items);
  clipboard.held = carry ? carry.hold(clipboard.items, docsHashes(clipboard.boards)) : null;
  return clipboard.text;
}

/** "1 item" / "3 items", for the three clipboard receipts. */
export const itemCount = (n: number) => `${n} item${n === 1 ? '' : 's'}`;

/** System clipboard text: note text, link URL, or name. Fallback: bracketed count. */
function summarise(src: Item[]) {
  const lines = src.map(i => (i.type === 'note' ? i.meta.text
                            : i.type === 'link' ? i.meta.url
                            : i.name) || '').filter(Boolean);
  if (lines.length) return lines.join('\n\n');
  return `[mbrd: ${src.length} item${src.length === 1 ? '' : 's'}]`;
}

/** Offset per paste — up and right, like placing a copy on a desk. */
const PASTE_STEP = { x: 28, y: -28 };

/** Copies and lines for a paste, offset from the original, or centred on `at`
 *  when it is off screen. The caller commits them as one step. */
export function pasteCopies(at: { x: number, y: number } | null = null) {
  if (!clipboard.items.length) return { items: [], links: [] };
  const n = clipboard.pastes++;
  let dx, dy;
  if (at) {
    // n not n+1 — first paste lands on the point, subsequent ones fan out.
    // Non-null: empty list returned early above.
    const b = itemBounds(clipboard.items)!;
    dx = at.x - (b.x0 + b.x1) / 2 + n * PASTE_STEP.x;
    dy = at.y - (b.y0 + b.y1) / 2 + n * PASTE_STEP.y;
  } else {
    dx = (n + 1) * PASTE_STEP.x;
    dy = (n + 1) * PASTE_STEP.y;
  }
  // Before the copies exist, so a renderer that draws them finds their bytes.
  if (carry && clipboard.held) carry.restore(clipboard.held);
  return relink(clipboard.items, clipboard.from, clipboard.links, dx, dy);
}
