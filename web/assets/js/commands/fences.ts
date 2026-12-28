// Fence commands: draw a region from a band or the menu, and take one away.
// Membership is measured (fences.ts), not stored. Desktop only: fences have no
// Mobile geometry to measure against.

import { toast } from '../notify.ts';
import {
  addItems, anchorQuietly, arrangedBy, baseStep, board, byId, fenceAt, fenceBox, fenceFollowers, fenceOf,
  isFence, isFurniture, isRider, nextFenceName, select, selection, startFresh,
  isRolled, setFenceRolled, setFenceTint, commit, lastCommand, takeBack, removeItems,
} from '../state.ts';
import { itemBounds, MAX_SIZE, MIN_SIZE } from '../geometry.ts';
import type { Bounds } from '../geometry.ts';
import type { Item } from '../board-model.ts';
import { editItemName } from '../canvas/items.ts';
import { openFencePrompt } from '../ui/fence-prompt.ts';
import { arrangeCards, rearrange } from '../ui/board-actions.ts';
import { canWatchFolder, stopWatchingFolder, watchFolder, watchedFolder } from '../ui/watched.ts';
import { canvasOnly } from './view.ts';

const fenced = (): Item[] =>
  board.items.filter(i => selection.has(i.id) && !isFurniture(i));

/**
 * The one fence all these items share, or null. Suppresses the fence
 * offer when a band only selected part of a region that already exists.
 */
export function sharedFence(items: Item[]): Item | null {
  if (!items.length) return null;
  const first = fenceOf(items[0]);
  return first && items.every(it => fenceOf(it)?.id === first.id) ? first : null;
}

function fenceable(): boolean {
  if (board.layoutMode !== 'mobile') return true;
  canvasOnly('Fences are a canvas thing');
  return false;
}

const wouldFence = (rect: Bounds | null) => fenceBox(rect, itemBounds(fenced()), baseStep());

// A clamped fence would be smaller than what it was drawn to hold.
const tooFar = (box: { w: number, h: number }) => box.w > MAX_SIZE || box.h > MAX_SIZE;

// z goes below the enclosed cards so raising the fence carries them correctly.
// Answers the new fence's id.
function addFence(rect: Bounds | null): string | null {
  const inside = fenced();
  const box = wouldFence(rect);
  if (!box || tooFar(box)) return null;
  const under = inside.length ? inside : board.items.filter(i => !isFurniture(i));
  const [fence] = addItems([{
    type: 'fence',
    name: nextFenceName(),
    x: box.x, y: box.y, w: box.w, h: box.h,
    z: Math.min(0, ...under.map(i => i.z || 0)) - 1,
  }], 'Add a fence');
  return fence?.id ?? null;
}

// Free for now so it can be moved into place, then anchored so presses inside
// do not drag it (the fresh clock in sticky.ts).
function welcomeFence(id: string) {
  startFresh(id, () => anchorQuietly(id));
  select([id]);
  requestAnimationFrame(() => editItemName(id));
}

function drawFence(rect: Bounds | null): void {
  const box = wouldFence(rect);
  if (box && tooFar(box)) { offerGather(); return; }
  const id = addFence(rect);
  if (id) welcomeFence(id);
}

function offerGather() {
  toast('Those are too far apart to fence where they are', '',
    { label: 'Gather and fence', run: gatherAndFence });
}

/** Gather the selection (masonry) and fence it as one undo step: both halves
 *  commit, then are withdrawn and committed again together. */
function gatherAndFence() {
  if (!fenceable()) return;
  const items = fenced().map(i => byId(i.id)).filter(it => !!it);
  if (!items.length) return;
  const was = lastCommand();
  rearrange(items, { name: 'masonry', label: 'Gather' });
  const gathered = lastCommand();
  const id = addFence(null);
  const made = lastCommand();
  if (!id || !made || made === gathered) {
    if (gathered !== was) takeBack(gathered);
    toast('Even gathered, those will not fit in one fence');
    return;
  }
  if (gathered && gathered !== was) {
    takeBack(made);
    takeBack(gathered);
    commit('Gather and fence',
      () => { gathered.redo(); made.redo(); },
      () => { made.undo(); gathered.undo(); },
      gathered.weight + made.weight);
  }
  welcomeFence(id);
}

export function fenceCommands() {
  return {
    fenceSelection: () => {
      if (!fenceable()) return;
      if (!fenced().length) {
        toast('Pick a card to fence');
        return;
      }
      drawFence(null);
    },
    gatherAndFence: () => gatherAndFence(),
    canWatchFolder,
    watchedFolder,
    watchFolder: (id: string) => { void watchFolder(id); },
    stopWatchingFolder: (id: string) => { void stopWatchingFolder(id); },

    // Ctrl+Shift+G: remove the fence round each picked card, leaving what was
    // in it where it was and picked.
    unfenceSelection: () => {
      if (!fenceable()) return;
      const gone = new Set<string>();
      for (const id of selection) {
        const it = byId(id);
        const fence = isFence(it) ? it : fenceOf(it);
        if (fence) gone.add(fence.id);
      }
      if (!gone.size) {
        toast('Nothing picked is in a fence');
        return;
      }
      const inside = fenceFollowers(gone).filter(id => {
        const it = byId(id);
        return !!it && !gone.has(id) && !isRider(it);
      });
      removeItems(gone, gone.size === 1 ? 'Remove a fence' : `Remove ${gone.size} fences`);
      select(inside);
    },

    // No offer for a tiny empty band, or for part of an existing fence.
    fencePrompt: (x: number, y: number, rect: Bounds) => {
      if (board.layoutMode === 'mobile') return;
      const inside = fenced();
      const count = inside.length;
      if (!count && (rect.x1 - rect.x0 < MIN_SIZE || rect.y1 - rect.y0 < MIN_SIZE)) return;
      if (sharedFence(inside)) return;
      openFencePrompt(x, y, count, () => {
        if (fenceable()) drawFence(rect);
      });
    },

    fenceUnder: (at: { x: number; y: number }) => {
      if (board.layoutMode === 'mobile') return null;
      return fenceAt(at.x, at.y)?.id ?? null;
    },

    isFenceItem: (id: string) => isFence(byId(id)),

    /** The fence's colour: a note sheet 1-4, or 0 for the plain well. */
    fenceTintOf: (id: string) => {
      const fence = byId(id);
      const tint = isFence(fence) ? fence.meta?.tint : 0;
      return typeof tint === 'number' ? tint : 0;
    },
    setFenceTint: (id: string, tint: number) => setFenceTint(id, tint),

    isRolledFence: (id: string) => isRolled(byId(id)),
    setFenceRolled: (id: string, rolled: boolean) => setFenceRolled(id, rolled),

    // The fence keeps its size: what does not fit overlaps.
    rearrangeFence: (id: string) => {
      const fence = byId(id);
      if (!isFence(fence)) return;
      if (!fenceable()) return;
      const held = new Set(fenceFollowers([id]));
      // In the board's own order, which is what Date added reads.
      const inside = board.items.filter(it => held.has(it.id));
      if (inside.filter(i => !isRider(i)).length < 2) {
        toast('Put two or more cards in it first');
        return;
      }
      return arrangeCards(inside, {
        name: 'masonry',
        by: arrangedBy(),
        within: id,
        label: 'Rearrange fence',
      });
    },
  };
}
