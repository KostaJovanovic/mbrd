// The board, the selection and command-based undo/redo. Every change to the
// board goes through here and emits an event, so renderer, HUD and sidebar stay
// in sync without knowing each other.

import { isHash, isRecord, itemHashes, META_HASH_KEYS, ORIGINAL_HASH_KEYS, uid } from './util.ts';
import { toast } from './notify.ts';
import { takesOrder } from './arrange/arrangements.ts';
import { latticeBox, itemBounds } from './geometry.ts';
import { splitAppearance, mergeAppearance } from './layout-settings.ts';
import {
  normalizeBoard, normalizeFonts, normalizeMediaFit, normalizeMobileHeader, normalizeWallpaper, sameWallpaper,
  normalizePaletteSources, serializeLevel,
} from './board-schema.ts';

export { serializeBoard } from './board-schema.ts';

import { isGuestBoard, resetGhostLatch } from './onboarding.ts';

export {
  GHOST_IDS, NOTFOUND_IDS, tapeFor, hasContent, hasGhosts, isNotFoundBoard,
  leaveNotFoundBoard, ensureGhostCards, dismissGhosts, resetGhostLatch,
  reseedGhostCards, isBenchBoard, markBenchBoard, markGuestBoard, notUsersBoard,
} from './onboarding.ts';

import {
  clipboardOnBoardLoad, copyItems as copyExactly, itemCount, itemsIn, linksAmong, pasteCopies, relink,
  clippedBoards, clippedItems, takeItems,
} from './clipboard.ts';

export { clipboardBounds, clipboardHasOurs, clipboardSize, setClipboardCarry } from './clipboard.ts';

/** Copy, with what a drag would carry and the lines between. */
export const copyItems = (ids: Iterable<string>) => copyExactly(travelling(ids));

/** Whether any of these may be copied, cut or duplicated - see copyable(). */
export const canCopyItems = (ids: Iterable<string>) => itemsIn(ids).length > 0;

import { removeItems } from './trash.ts';

export {
  removeItems, restoreItems, emptyTrash, canEmpty, isOccupied, seeBinned, unseenBinned, setAssetPurge, freezeClip, clipHomeId,
  stuckHostId, isKeepsake, lostToMakeRoom,
} from './trash.ts';
import { bus, selection, markDirty, resetDirty, select, setTagFilter, resetMultiSelect } from './board-store.ts';
import { commit, commitFolded, undo, clearHistory, dropStacks, undoAction } from './history.ts';
import type { Command } from './history.ts';
import {
  setChildren, childDoc, childDocs as docsHeld, childCount, putChild, pushLevel, popLevel, boardPath, atTop, topDoc,
  swapping, levelSwap, MAX_DEPTH, MAX_CHILD_BOARDS, CHILD_ID, cloneChild, docsOf, otherLevels, putTop,
} from './board-tree.ts';
import type { BoardDoc, Docs } from './board-tree.ts';
import { split } from './comment-model.ts';
import type { Thread } from './comment-model.ts';
export { boardPath, atTop, levelSwap };
import { adoptTimeline, rewriteRecorded, docFingerprint, FOREIGN, layDelta } from './timeline.ts';
import type { Combined } from './combine.ts';

export {
  isLooking, timelinePlaying, setTimelinePlaying,
  timelineSteps, timelineAt, timelineStale, timelineHashes, goTo,
  nameStep, declareOp, registerOp, editStep, stepEditable, sealRun,
  timelineBytes, trimmable, trimTimeline, TRIM_BYTES, TRIM_DAYS, deleteStep, deleteAhead,
  deleteStepUndoably, stepCards, serializeTimeline, describeStep,
} from './timeline.ts';

export { bus, selection, markDirty, select, setTagFilter, commit, undo, undoAction };
export { isDirty, clearSelection, deselect, tagFilter, isMultiSelect, setMultiSelect } from './board-store.ts';
export { redo, historyState, historyDepth, historyWeight, lastCommand, takeBack, asOneStep } from './history.ts';
export type { Command };

/** Forget the history, undo included. Dirty, so the next save drops the ledger. */
export function deleteTimeline() {
  clearHistory();
  markDirty();
  bus.emit('timeline');
}

/**
 * Drop the bytes of earlier versions and keep the history: each recorded hash
 * becomes what the card holds now, and a field the card no longer has goes.
 * Call discardOriginals() first. The undo stack goes (dropStacks()), since its
 * closures assume those bytes.
 */
export function replaceOldVersions(doomed: Set<string>): number {
  if (!doomed.size) return 0;
  const now = new Map<string, Item>();
  for (const item of board.items) now.set(item.id, item);
  for (const entry of board.trash) now.set(entry.item.id, entry.item);
  const count = rewriteRecorded(rec => remapRecorded(rec, now, doomed));
  if (count) { dropStacks(); markDirty(); }
  return count;
}

/** The meta keys that name a file, `was` and `wasCover` included. */
const RECORDED_HASH_KEYS = [...META_HASH_KEYS, ...ORIGINAL_HASH_KEYS];

/** One recorded item, with today's files in place of the doomed ones. Null
 *  when it names none of them - rewriteRecorded() leaves those untouched. */
function remapRecorded(
  rec: Record<string, unknown>, now: Map<string, Item>, doomed: Set<string>,
): Record<string, unknown> | null {
  const live = now.get(typeof rec.id === 'string' ? rec.id : '');
  const fresh = (hash: unknown): hash is string =>
    typeof hash === 'string' && !!hash && !doomed.has(hash);
  let changed = false;

  // The picture itself. With no card to ask, the reference goes rather than
  // dangles - the renderer draws a card with no file, not a broken one.
  let asset = rec.asset;
  if (isRecord(asset) && typeof asset.hash === 'string' && doomed.has(asset.hash)) {
    const hash = live?.asset?.hash;
    asset = fresh(hash) ? { ...asset, hash } : null;
    changed = true;
  }

  const meta = isRecord(rec.meta) ? { ...rec.meta } : null;
  if (meta) {
    for (const key of RECORDED_HASH_KEYS) {
      if (typeof meta[key] !== 'string' || !doomed.has(meta[key])) continue;
      const hash = live?.meta?.[key];
      if (fresh(hash)) meta[key] = hash;
      else delete meta[key];
      changed = true;
    }
    // A folder card's listing, matched by path: the one thing about an entry
    // that survives a re-import. An entry with no match is dropped, the same
    // answer as a field the card no longer has.
    const files = Array.isArray(meta.files) ? meta.files : null;
    if (files?.some(f => isRecord(f) && typeof f.hash === 'string' && doomed.has(f.hash))) {
      const byPath = new Map<string, string>();
      const listed = Array.isArray(live?.meta?.files) ? live.meta.files : [];
      for (const f of listed) {
        if (isRecord(f) && typeof f.path === 'string' && fresh(f.hash)) byPath.set(f.path, f.hash);
      }
      meta.files = files.flatMap(f => {
        if (!isRecord(f) || typeof f.hash !== 'string' || !doomed.has(f.hash)) return [f];
        const hash = byPath.get(typeof f.path === 'string' ? f.path : '');
        return hash ? [{ ...f, hash }] : [];
      });
      changed = true;
    }
  }

  if (!changed) return null;
  const out: Record<string, unknown> = { ...rec, asset };
  if (meta) out.meta = meta;
  return out;
}

import {
  NOTE_MAX, cleanBoardTitle, mobileColumnCount, board, TITLE_ID, byId, topZ, makeItem, isContent,
  noteNameOf, cloneSettings, layoutSettingsOf, dropIdIndex, isTv, MAX_CONNECTIONS, pairKey, normalizeAudioOrder,
  itemCrop, itemAdjust, itemFlip, itemRotate, itemMatte, itemTags, cleanTag, TAGS_PER_ITEM, isFurniture, isMine, whoAmI,
} from './board-model.ts';
import type { Connection, Item, ItemMeta, MobileHeader, TrashEntry } from './board-model.ts';
import type { MergePlan } from './merge.ts';

export {
  NOTE_MAX, cleanBoardTitle, mobileColumnCount, board, TITLE_ID, byId, topZ, makeItem, isContent,
  MAX_CONNECTIONS, pairKey, itemCrop, itemAdjust, itemFlip, itemRotate, itemMatte, itemTags, cleanTag,
  TAGS_PER_ITEM,
};
export {
  NOTE_SHEET_MAX, DEFAULT_MOBILE_HEADER, DEFAULT_SETTINGS, BOARD_MODES, BOARD_TITLE_MAX, MOBILE_COLUMNS,
  MOBILE_TOP_ROWS, MOBILE_MIN_ROWS, MOBILE_BOTTOM_ROWS, MOBILE_APPEARANCE_VARS, cleanBoardTitleDraft,
  defaultBoardTitle, isDefaultTitle, isFurniture, isJoinEnd, isTv, trackTitle, CONN_DIRECTIONS, CONN_STYLES,
  isLocked, isMine, lockedAway, setMe, setTogether, together, whoAmI, isFiltered, adjustFilter, flipTransform, itemBare, itemFaded, boardTags, TAG_MAX, MIN_CROP,
} from './board-model.ts';

export {
  areConnected, connectedTo, toggleConnection, addConnections, clearConnections,
  removeConnectionsOf, updateConnection, connectionMeta,
} from './connections.ts';

import { stuckTo, wouldStick, restick, seedSticks, isRider, hostUnder, isSticky } from './sticky.ts';

import { isFence, fenceOf, refenceArrivals, seedFences, rolledFences, rolledAway } from './fences.ts';

import { stickerTint } from './stickers/catalogue.ts';

import {
  activateLayoutSettings, applyGeom, baseStep, commitGeom, completeLayout, fitBoardMode, placeMobileItems, repackMobileBoard, snapAll, snapshotGeom, travelling, unsnapAll, writeLayout,
  type SnapMove,
} from './layout.ts';

export type { SnapMove };

export { raiseSelection, lowerSelection, stackOrder, visualStackOrder, stackLayerIds, selectionHasStackOverlap } from './stacking.ts';

export {
  setBoardMode, mobileBoardTop, mobileBoardBottom, mobileBoardWorldWidth, setLatticeShape,
  mobileBoardWidth, recheckBoardGeometry, snapMove,
} from './layout.ts';

export { baseStep, snapshotGeom, applyGeom, commitGeom, placeMobileItems, travelling };
export type { GeomPatch } from './layout.ts';

export { stuckTo, wouldStick, restick, isRider, isSticky };
export {
  STICK_MIN, offHost, stuckPlacement, stuckFollowers, isPinned, dragRoot,
  startSettling, isSettling, settlesIn, SETTLE_MS, startFresh,
} from './sticky.ts';

export { isFence, fenceOf, rolledFences, rolledAway };
export {
  fenceAt, fenceFollowers, refence, refenceAround,
  fenceBox, nextFenceName, mobileRuns, isRolled,
} from './fences.ts';



/** Injected by main.ts — asset registry is above state in the layer graph. */
type AssetNameLookup = (hash: string) => string | undefined;

let assetName: AssetNameLookup = () => undefined;
export function setAssetNameLookup(fn: AssetNameLookup | null | undefined) {
  assetName = typeof fn === 'function' ? fn : () => undefined;
}


// ---------------------------------------------------------------------------
// Item mutations (all undoable)
// ---------------------------------------------------------------------------

export function addItems(
  items: Record<string, unknown>[],
  label = 'Add',
  options: { avoidOverlap?: boolean, links?: readonly Connection[], unbin?: readonly TrashEntry[] } = {},
) {
  // Lines between the arrivals (Duplicate, Paste), in the same step: undo takes
  // the cards, and a second commit for their lines would be a step that undid
  // nothing visible once they were gone.
  const room = Math.max(0, MAX_CONNECTIONS - board.connections.length);
  const links = (options.links ?? []).slice(0, room);
  // Bin entries the arrivals replace - a cut landing (pasteItems()), in the
  // same step for the same reason. Undo puts each back at its own place.
  const unbin = new Set(options.unbin ?? []);
  let unbinned: { entry: TrashEntry, index: number }[] = [];
  // Assign ascending z — a batch all reading topZ() would land flat.
  // Explicit z is honoured (loadBoard, bin restore need exact positions).
  let z = topZ();
  let added = items.map(partial =>
    makeItem(partial.z != null ? partial : { ...partial, z: ++z }));
  if (options.avoidOverlap && board.layoutMode === 'mobile') {
    added = placeMobileItems(added);
  } else {
    added = added.map(item => fitBoardMode(onLattice(item)));
  }
  // Fence membership recalc in redo — undo is a removal, which self-heals.
  commit(label,
    () => { const fresh = added.filter(a => !byId(a.id));
            board.items.push(...fresh);
            refenceArrivals(added);
            bus.emit('items', { added: fresh.map(a => a.id), removed: [] });
            if (links.length) {
              board.connections = [...board.connections, ...links];
              bus.emit('connections');
            }
            if (unbin.size) {
              unbinned = [];
              board.trash.forEach((entry, index) => { if (unbin.has(entry)) unbinned.push({ entry, index }); });
              board.trash = board.trash.filter(entry => !unbin.has(entry));
              if (unbinned.length) bus.emit('trash');
            } },
    () => { // Ascending, so each lands at the index it was taken from.
            for (const { entry, index } of unbinned) board.trash.splice(index, 0, entry);
            if (unbinned.length) bus.emit('trash');
            const ids = new Set(added.map(a => a.id));
            board.items = board.items.filter(i => !ids.has(i.id));
            ids.forEach(id => selection.delete(id));
            bus.emit('items', { added: [], removed: [...ids] }); bus.emit('selection');
            if (links.length) {
              board.connections = board.connections.filter(c => !ids.has(c[0]) && !ids.has(c[1]));
              bus.emit('connections');
            } },
    added.length + links.length);
  return added;
}

/** One card out and what it held in, as one undo step (import/unpack.ts). It
 *  skips the bin. The caller places the new cards. */
export function replaceItem(id: string, items: Record<string, unknown>[], label: string) {
  const index = board.items.findIndex(i => i.id === id);
  if (index < 0) return [];
  const card = board.items[index];
  let z = topZ();
  const added = items.map(partial => fitBoardMode(onLattice(makeItem({ ...partial, z: ++z }))));
  commit(label,
    () => { board.items = board.items.filter(i => i.id !== id);
            selection.delete(id);
            const fresh = added.filter(a => !byId(a.id));
            board.items.push(...fresh);
            refenceArrivals(added);
            bus.emit('items', { added: fresh.map(a => a.id), removed: [id] });
            bus.emit('selection'); },
    () => { const ids = new Set(added.map(a => a.id));
            board.items = board.items.filter(i => !ids.has(i.id));
            ids.forEach(i => selection.delete(i));
            board.items.splice(Math.min(index, board.items.length), 0, card);
            refenceArrivals([card]);
            bus.emit('items', { added: [id], removed: [...ids] });
            bus.emit('selection'); },
    added.length + 1);
  return added;
}

/** Snap a new item on a snapped board, with a presnap memo for unsnapAll(). A
 *  sticky that would attach stays at its stick point. */
function onLattice(it: Item): Item {
  if (!board.settings.snap) return it;
  // A drawing lands where it was drawn: snapped, the sketch would jump from
  // under the pen by up to half a step as the stroke ended.
  if (it.type === 'drawing') return it;
  if (isSticky(it) && !it.meta?.loose && wouldStick(it, it.id, it)) return it;
  const box = latticeBox(it, baseStep());
  if (box.x === it.x && box.y === it.y && box.w === it.w && box.h === it.h) return it;
  return {
    ...it,
    x: box.x, y: box.y, w: box.w, h: box.h,
    meta: it.meta?.presnap
      ? it.meta
      : { ...it.meta, presnap: { x: it.x, y: it.y, w: it.w, h: it.h } },
  };
}

// Title card geometry — 4 grid cells wide, 3:2 aspect (matches MOBILE_HEADER_ASPECT).
const TITLE_SIZE = Object.freeze({ w: 256, h: 171 });
// Top-centre above origin.
const TITLE_DEFAULT_POS = Object.freeze({ x: 0, y: 244 });

function makeTitleItem(at: { x?: number, y?: number } | null = null) {
  return makeItem({
    id: TITLE_ID,
    type: 'title',
    x: at?.x ?? TITLE_DEFAULT_POS.x,
    y: at?.y ?? TITLE_DEFAULT_POS.y,
    w: TITLE_SIZE.w,
    h: TITLE_SIZE.h,
    // Anchored by default — clicks pass through to pan, Rearrange skips it.
    // Only for new cards; boards from files keep whatever they saved.
    meta: { locked: true },
  });
}

/** Hydrate the title card if not hidden and not already present. No undo. */
export function ensureTitleCard() {
  if (board.titleHidden) return;
  if (board.items.some(i => i.type === 'title')) return;
  board.items.push(makeTitleItem());
  dropIdIndex();
}

/** Whether the Desktop title card is currently thrown away (bin shows its button). */
export const isTitleHidden = () => !!board.titleHidden;

/** A throwaway title card, to draw it in the drawer while it is hidden. */
export const titleCardShape = (): Item => makeTitleItem();

/** Reset the title card to top-centre. Undoable, no-op if already there. */
export function resetTitlePosition() {
  const item = board.items.find(i => i.type === 'title');
  if (!item) return;
  if (item.x === TITLE_DEFAULT_POS.x && item.y === TITLE_DEFAULT_POS.y) return;
  const before = snapshotGeom([item.id]);
  applyGeom([{ id: item.id, x: TITLE_DEFAULT_POS.x, y: TITLE_DEFAULT_POS.y,
               w: item.w, h: item.h, rot: item.rot, z: item.z }]);
  commitGeom('Reset title position', before, [item.id]);
}

/** Restore the title card from the bin, at a drop point or where it belongs.
 *  Undoable. `at` is a world point - the drawer drags it back like any card. */
export function restoreTitleCard(at: { x: number, y: number } | null = null) {
  if (!board.titleHidden && board.items.some(i => i.type === 'title')) return;
  const item = makeTitleItem(at);
  commit('Restore title',
    () => { board.titleHidden = false;
            if (!board.items.some(i => i.id === item.id)) board.items.push(item);
            bus.emit('items', { added: [item.id], removed: [] });
            bus.emit('trash'); },
    () => { board.titleHidden = true;
            board.items = board.items.filter(i => i.id !== item.id);
            selection.delete(item.id);
            bus.emit('items', { added: [], removed: [item.id] });
            bus.emit('selection'); bus.emit('trash'); });
}

/** Offset copies, with what travels with them (see copyItems()). */
export function duplicateItems(ids: Iterable<string>, offset = { x: 28, y: -28 }) {
  const src = itemsIn(travelling(ids));
  if (!src.length) return [];
  const from = src.map(i => i.id);
  const { items, links } = relink(src, from, linksAmong(from), offset.x, offset.y);
  return addItems(carryChildren(ofMine(items)), items.length > 1 ? `Duplicate ${items.length} items` : 'Duplicate',
    { links });
}

/** A copy is whoever's makes it, and nobody's lock is on it. A guest's are tagged by
 *  the owner's machine (live/rules.ts). */
function ofMine<T extends { meta: ItemMeta }>(items: T[]): T[] {
  for (const { meta } of items) { delete meta.by; delete meta.lock; }
  return items;
}

/**
 * Give each copied board card its own copy of the board inside, under new ids.
 * `from` holds documents that are not this file's. Before the step commits, so
 * a redo puts back the same copy.
 */
function carryChildren<T extends { type: string, meta: ItemMeta }>(items: T[], from: Docs | null = null): T[] {
  for (const it of items) {
    const old = childOf(it);
    if (!old) continue;
    const fresh = cloneChild(old, from);
    if (fresh) it.meta.board = fresh;
  }
  return items;
}

/** Alt+drag's copy: no offset. Returns original to copy, paired by the stacking
 *  order itemsIn() and addItems() keep. */
export function duplicateInPlace(ids: Iterable<string>): Map<string, string> {
  const list = [...ids];
  const src = itemsIn(travelling(list));
  const made = duplicateItems(list, { x: 0, y: 0 });
  const out = new Map<string, string>();
  src.forEach((it, i) => { if (made[i]) out.set(it.id, made[i].id); });
  return out;
}

// ---------------------------------------------------------------------------
// Clipboard commands that touch the board (cut + paste)
// ---------------------------------------------------------------------------

/**
 * The last cut: pasting it takes its entries out of the bin, since a moved card
 * is not a deleted one. Matched by entry, so a later delete stays.
 */
let lastCut: { clip: readonly unknown[], entries: TrashEntry[] } | null = null;

/** Copy then delete. Cut items go to the bin (recoverable) until pasted. */
export function cutItems(ids: Iterable<string>) {
  // takeItems() instead of copyItems() to avoid a double-toast. travelling()
  // for the same set a copy takes: a paste that brought the notes back while
  // the cut left them on the board would be the notes twice.
  const src = itemsIn(travelling(ids));
  const text = takeItems(src);
  if (!text) return '';
  const doomed = src.map(i => i.id);
  const entries = removeItems(doomed, doomed.length > 1 ? `Cut ${doomed.length} items` : 'Cut');
  lastCut = { clip: clippedItems(), entries };
  toast(`Cut ${itemCount(doomed.length)} to the bin`, '', undoAction());
  return text;
}

/** Paste the internal clipboard. `at` optionally centres the group. */
export function pasteItems(at: { x: number, y: number } | null = null) {
  const { items: copies, links } = pasteCopies(at);
  if (!copies.length) return [];
  // takeItems() makes a new array on every copy or cut, so identity says
  // nothing else was copied since. Entries already gone are skipped by addItems.
  const unbin = lastCut && lastCut.clip === clippedItems() ? lastCut.entries : [];
  // What was cut is moved, and stays whose it was.
  const added = addItems(carryChildren(unbin.length ? copies : ofMine(copies), clippedBoards()),copies.length > 1 ? `Paste ${copies.length} items` : 'Paste',
    { links, unbin });
  // Said even though the copies are visible: a paste fanned out from an
  // original off the edge of the screen can put every copy somewhere you are
  // not looking, and then a working paste and a dead key look the same.
  toast(`Pasted ${itemCount(added.length)}`);
  return added;
}


/** `meta` with one key set, in its old place, or taken out for `undefined`. */
function withMeta(meta: ItemMeta | undefined, key: string, value: unknown): ItemMeta {
  if (value !== undefined) return { ...meta, [key]: value };
  const { [key]: _drop, ...rest } = meta || {};
  return rest;
}

/**
 * A swatch's `meta.hex` and its name, which is the number unless it was given one
 * of its own, as one step (search and the clipboard read names). Six hex digits or nothing: the same gate as
 * canvas/renderers.ts, which is above this file.
 */
export function setSwatchHex(id: string, hex: unknown) {
  const it = byId(id);
  if (!it || it.type !== 'swatch') return;
  const next = String(hex ?? '').trim().toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(next)) return;
  const prevHex = it.meta?.hex;
  const prevName = it.name;
  if (prevHex === next) return;
  const write = (value: unknown, name: string) => {
    const item = byId(id);
    if (!item) return;
    // Undefined is a real previous value: a hand-written file may carry no hex.
    item.meta = withMeta(item.meta, 'hex', value);
    item.name = name;
    bus.emit('item', id);
  };
  const own = prevName && prevName.toLowerCase() !== String(prevHex).toLowerCase();
  commit('Recolour swatch',
    () => write(next, own ? prevName : next.toUpperCase()),
    () => write(prevHex, prevName));
}

/** Field by field, not JSON.stringify: key order, and it runs on every commit. */
function sameRich(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!isRecord(a) || !isRecord(b)) return false;
  if (a.font !== b.font || a.size !== b.size || a.valign !== b.valign) return false;
  const x = a.blocks;
  const y = b.blocks;
  if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length) return false;
  return x.every((block: unknown, i) => {
    const other: unknown = y[i];
    return isRecord(block) && isRecord(other) && block.tag === other.tag &&
      block.align === other.align && block.text === other.text && block.wash === other.wash &&
      sameRuns(block.runs, other.runs);
  });
}

/** Two lines' runs, field by field - a restyle changes these and nothing else. */
function sameRuns(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  return a.every((run: unknown, i) => {
    const other: unknown = b[i];
    return isRecord(run) && isRecord(other) && run.text === other.text && run.title === other.title &&
      run.font === other.font && run.size === other.size && run.wash === other.wash;
  });
}

/** The only writer of a note's words: `meta.rich` and its flattened `meta.text`
 *  as one step, capped at NOTE_MAX. `rich` arrives normalised. */
export function setNoteContent(id: string, rich: unknown, text: unknown) {
  const it = byId(id);
  if (!it || it.type !== 'note') return;
  // Its own binding rather than back over the parameter, so the pair below
  // writes the capped string rather than whatever arrived.
  const next = String(text ?? '').slice(0, NOTE_MAX);
  const prevRich = it.meta.rich;
  const prevText = it.meta.text;
  const prevName = it.name;
  if (prevText === next && sameRich(prevRich, rich)) return;
  const write = (t: string, r: unknown, nm: string) => {
    const x = byId(id);
    if (!x) return;
    const m = x.meta;
    m.text = t;
    if (r === undefined) delete m.rich;
    else m.rich = r;
    x.name = nm;
    bus.emit('item', id);
  };
  // `text` has been through String() above, so it is one; the two previous
  // values came off the item's meta, which is unknown per key by design.
  const wasText = typeof prevText === 'string' ? prevText : '';
  const wasName = typeof prevName === 'string' ? prevName : '';
  commit('Edit note',
    () => write(next, rich, noteNameOf(next)),
    () => write(wasText, prevRich, wasName));
}

/**
 * The text editor's save: same id, new bytes. The timeline keeps the old ones;
 * meta.was is the optimizer's and would offer them for deletion. `session` is
 * what the last save returned: while still on top of the undo stack, this save
 * folds into it.
 */
export function setItemText(id: string, hash: unknown, session: Command | null = null): Command | null {
  const it = byId(id);
  if (!it || !isHash(hash) || !it.asset?.hash || it.asset.hash === hash) return session;
  const was = { ...it.asset };
  const now = { ...it.asset, hash };
  const write = (asset: typeof was) => {
    const x = byId(id);
    if (!x) return;
    x.asset = { ...asset };
    bus.emit('item', id);
  };
  return commitFolded(session, 'Edit document', () => write(now), () => write(was));
}

/** A type change: a fresh id, so the renderer rebuilds the node. Position and z
 *  carry over unless `next` says otherwise; selection follows. */
export function retypeItem(
  id: string, next: Record<string, unknown>, label = 'Change item',
) {
  const old = byId(id);
  if (!old) return null;
  const item = makeItem({ x: old.x, y: old.y, rot: old.rot, z: old.z, ...next });
  const swap = (out: Item, into: Item) => {
    // By id: a combined edit from another device replaces the objects.
    const at = board.items.findIndex(it => it.id === out.id);
    if (at < 0) return;
    board.items.splice(at, 1, into);
    if (selection.delete(out.id)) selection.add(into.id);
    carryRelations(out.id, into.id);
    bus.emit('items', { added: [into.id], removed: [out.id] });
    bus.emit('selection');
  };
  commit(label, () => swap(old, item), () => swap(item, old));
  return item;
}

/** Move connections, tour, playlist and stuck notes to the new id: the save
 *  prunes a relation whose id is gone. */
function carryRelations(from: string, to: string) {
  const swap = (id: string) => (id === from ? to : id);
  board.connections = board.connections.map(c => {
    if (c[0] !== from && c[1] !== from) return c;
    // SAFETY: each branch rebuilds the arm c has - length > 2 means c[2] is its ConnMeta.
    return (c.length > 2 ? [swap(c[0]), swap(c[1]), c[2]] : [swap(c[0]), swap(c[1])]) as Connection;
  });
  board.tour = board.tour.map(stop =>
    (stop.cards.includes(from) ? { ...stop, cards: stop.cards.map(swap) } : stop));
  board.audioOrder = board.audioOrder.map(swap);
  for (const it of board.items) {
    if (it.meta?.stuckTo === from) it.meta = { ...it.meta, stuckTo: to };
  }
  bus.emit('connections');
  bus.emit('audioOrder', board.audioOrder);
  bus.emit('tour', board.tour);
}

/** An empty name restores meta.origName, the asset's name or the current one;
 *  `blank` keeps it empty (an untitled document). */
export function renameItem(id: string, name: unknown, { blank = false } = {}) {
  const it = byId(id);
  if (!it) return;
  const orig = typeof it.meta?.origName === 'string' ? it.meta.origName : '';
  const next = String(name ?? '').trim() || (blank ? '' :
               orig ||
               (it.asset?.hash ? assetName(it.asset.hash) : '') || it.name);
  if (it.name === next) return;
  const prev = it.name;
  commit('Rename',
    () => { byId(id)!.name = next; bus.emit('item', id); },
    () => { byId(id)!.name = prev; bus.emit('item', id); });
}

/** One undoable write to one `meta` key; null removes it. Old and new both pass
 *  `valid`, so the no-op check holds on hand-written files. */
function patchMeta<T>(
  id: string,
  key: string,
  raw: unknown,
  label: string | ((next: T) => string),
  validate: (value: unknown) => T,
  same: (a: T, b: T) => boolean = Object.is,
) {
  const it = byId(id);
  if (!it) return;
  const next = validate(raw);
  const prev = validate(it.meta?.[key]);
  if (same(next, prev)) return;
  const write = (value: unknown) => {
    const item = byId(id);
    if (!item) return;
    item.meta = withMeta(item.meta, key, value ?? undefined);
    bus.emit('item', id);
  };
  commit(typeof label === 'function' ? label(next) : label,
    () => write(next), () => write(prev));
}

/** A validator over a closed set: the value, or null for anything else. */
const oneOf = (...allowed: unknown[]) =>
  (value: unknown) => (allowed.includes(value) ? value : null);

/** Set or remove an item's cover picture. Only the reference is undoable. */
export function setItemCover(id: string, hash: unknown) {
  patchMeta(id, 'cover', hash,
    next => (next ? 'Set picture' : 'Remove picture'),
    value => (isHash(value) ? value : null));
}

/** `url` arrives parsed (commands.ts editLink). The fetched title and cover go
 *  in the same step: setEmbedMeta() only fills a card without a title. */
export function setLinkURL(id: string, url: unknown) {
  const it = byId(id);
  if (!it) return;
  const valid = (value: unknown) => (typeof value === 'string' && value ? value : null);
  const next = valid(url);
  const prev = valid(it.meta?.url);
  if (next === prev) return;
  const was = { url: prev, title: it.meta?.title, art: it.meta?.art };
  const write = (fields: Record<string, unknown>) => {
    const item = byId(id);
    if (!item) return;
    const { url: _url, title: _title, art: _art, ...rest } = item.meta || {};
    item.meta = rest;
    for (const [key, value] of Object.entries(fields)) if (value != null) item.meta[key] = value;
    bus.emit('item', id);
  };
  commit('Edit link', () => write({ url: next }), () => write(was));
}

/** Set the custom specimen text on a font card, or clear it back to the face's
 *  own name. Undoable - the words are a choice. Empty (or all whitespace) drops
 *  the key, so the renderer falls back to the family name. */
export function setFontText(id: string, text: unknown) {
  patchMeta(id, 'text', text, 'Edit specimen',
    value => (typeof value === 'string' && value.trim() ? value : null));
}

/** Attach a zoomed-out thumbnail. Not undoable (derived data, not a choice). */
export function setItemThumb(id: string, hash: unknown) {
  const it = byId(id);
  if (!it || !isHash(hash) || it.meta?.thumb === hash) return;
  it.meta = { ...it.meta, thumb: hash };
  bus.emit('item', id);
  markDirty();
}

/**
 * Record a photo's display copy (meta.display), for boards saved without one.
 * No event and no dirty flag, so scrolling an old board never edits it; the
 * next save carries it (itemHashes()).
 */
export function noteDisplay(id: string, hash: unknown) {
  const it = byId(id);
  if (!it || !isHash(hash) || it.meta?.display === hash) return;
  it.meta = { ...it.meta, display: hash };
}

/** Record what was read off a card's picture to arrange it by (ui/card-facts.ts). Quiet, as noteDisplay(). */
export function noteFacts(id: string, facts: { tone?: [number, number, string], taken?: number }) {
  const it = byId(id);
  if (it) it.meta = { ...it.meta, ...facts };
}

/** What each file that landed unread turned out to be, by its stand-in id. */
const filled = new Map<string, { hash: string | null, meta: Record<string, unknown>, picture: boolean }>();

/** A card, or a recorded copy of one, given its file's own id. False when it holds no stand-in. */
function fillCard(it: { type?: unknown, asset?: unknown, meta?: unknown }): boolean {
  const got = isRecord(it.asset) && typeof it.asset.hash === 'string' ? filled.get(it.asset.hash) : undefined;
  if (!got) return false;
  it.asset = got.hash ? { ...(isRecord(it.asset) ? it.asset : null), hash: got.hash } : null;
  if (!got.hash || !got.picture) it.type = 'generic';
  it.meta = { ...(isRecord(it.meta) ? it.meta : null), ...got.meta };
  return true;
}

/**
 * A held file (holdFile()) has been read: put its hash and copies on its cards.
 * Not a step. A null `hash` would not read and its card holds nothing; a
 * `picture` no browser draws becomes a named card.
 */
export function fillHeld(id: string, hash: string | null, meta: Record<string, unknown>, picture = true) {
  filled.set(id, { hash, meta, picture });
  fillCards();
}

/** Every card on the board and in the bin. On 'items' too: an undo, a paste or
 *  another level can bring one back that was away while its file was read. */
function fillCards() {
  if (!filled.size) return;
  for (const it of [...board.items, ...board.trash.map(t => t.item)]) {
    if (!fillCard(it)) continue;
    if (byId(it.id) === it) bus.emit('item', it.id);
    markDirty();
  }
}
bus.on('items', fillCards);

/**
 * Give history, child boards and clipboard the real ids too: a stand-in left
 * there would be written to the file, or hide from emptyTrash() that a picture
 * is wanted.
 */
export function fillRecorded() {
  rewriteRecorded(rec => { const next = { ...rec }; return fillCard(next) ? next : null; });
  for (const doc of otherLevels()) {
    // The history there vouches for these very cards - see docFingerprint().
    if (fillDeep(doc) && isRecord(doc.timeline) && doc.timeline.fingerprint !== FOREIGN) {
      doc.timeline.fingerprint = docFingerprint(doc);
    }
  }
  fillDeep(clippedItems());
  fillDeep(clippedBoards());
}

/** Every card in a stored document, in place, the ones a history keeps as text included. */
function fillDeep(node: unknown): boolean {
  if (typeof node !== 'object' || node === null) return false;
  let hit = isRecord(node) && fillCard(node);
  for (const [key, value] of Object.entries(node)) {
    if (typeof value !== 'string') { hit = fillDeep(value) || hit; continue; }
    if (value[0] !== '{' || !/0{24}/.test(value)) continue;
    let card: unknown;
    try { card = JSON.parse(value); } catch { continue; }
    if (!fillDeep(card)) continue;
    Object.assign(node, { [key]: JSON.stringify(card) });
    hit = true;
  }
  return hit;
}

/** A fetched embed title and cover (canvas/embed-meta.ts). Not undoable: fetched,
 *  not chosen. */
export function setEmbedMeta(id: string, patch: { title?: unknown; art?: unknown }) {
  const it = byId(id);
  if (!it) return;
  const title = typeof patch.title === 'string' && patch.title ? patch.title : null;
  const art = isHash(patch.art) ? patch.art : null;
  const setsTitle = title !== null && it.meta?.title !== title;
  const setsArt = art !== null && it.meta?.art !== art;
  if (!setsTitle && !setsArt) return;
  const next = { ...it.meta };
  if (setsTitle) next.title = title;
  if (setsArt) next.art = art;
  it.meta = next;
  bus.emit('item', id);
  markDirty();
}

/**
 * Set a video poster (first frame) if the item has no cover. Not undoable.
 * `dangling` overrides the refusal when the existing cover hash has no bytes
 * behind it (repair path — state.ts cannot check the registry itself).
 */
export function setItemPoster(id: string, hash: unknown, dangling = false) {
  const it = byId(id);
  if (!it || !isHash(hash)) return;
  if (isHash(it.meta?.cover) && !dangling) return;
  it.meta = { ...it.meta, cover: hash };
  bus.emit('item', id);
  markDirty();
}

/**
 * One swap to an optimised copy: a hash replaces, null removes, absent leaves
 * alone. Originals go to meta.was/wasCover so the sweep keeps them for undo;
 * meta.opt stops a second run re-encoding.
 */
export type AssetSwap = {
  id: string,
  asset?: string | null,
  cover?: string | null,
  // The new asset is a plain picture that draws itself - a RAW, developed and
  // shrunk. Its stand-ins go with the old bytes, and ext/mime follow the new.
  plain?: { ext: string, mime: string },
  // Forget meta.source (the .heic or RAW decoded at import). Not kept in
  // meta.was: the card never drew it.
  dropSource?: boolean,
};

export function swapAssets(swaps: AssetSwap[] | null | undefined, label = 'Optimize board') {
  const list = (swaps || []).filter(s => s && byId(s.id));
  if (!list.length) return 0;

  const before = list.map(({ id }) => {
    const it = byId(id)!;
    return { id, asset: it.asset ? { ...it.asset } : null, meta: { ...it.meta } };
  });

  // No actual swaps → mark items as seen outside the undo stack.
  const swapping = list.some(({ id, asset, cover, dropSource }) => {
    const it = byId(id)!;
    return (isHash(asset) && it.asset?.hash && asset !== it.asset.hash) ||
           (isHash(cover) && isHash(it.meta?.cover) && cover !== it.meta.cover) ||
           (asset === null && !!it.asset) ||
           (cover === null && isHash(it.meta?.cover)) ||
           // Throwing an original away is a change, and an undoable one, even
           // on a card whose picture was already small enough to keep.
           (!!dropSource && isHash(it.meta?.source));
  });
  if (!swapping) {
    for (const { id } of list) {
      const it = byId(id);
      if (it) it.meta = { ...it.meta, opt: [...itemHashes(it)] };
    }
    markDirty();
    return 0;
  }

  const forward = () => {
    for (const { id, asset, cover, plain, dropSource } of list) {
      const it = byId(id);
      if (!it) continue;
      const meta = { ...it.meta };
      // Before the branches below, and unconditional on whether the picture
      // itself changed: a card already inside the ceiling still gives back the
      // whole weight of the file it was decoded from.
      if (dropSource) delete meta.source;
      // null = remove reference. Original pinned by `was` for undo.
      if (asset === null && it.asset?.hash) {
        if (!isHash(meta.was)) meta.was = it.asset.hash;
        it.asset = null;
      } else if (isHash(asset) && it.asset?.hash && asset !== it.asset.hash) {
        // Only the first swap records the original.
        if (!isHash(meta.was)) meta.was = it.asset.hash;
        it.asset = { ...it.asset, hash: asset };
        // The old preview and display copy stay on the undo step's before
        // side, which is what keeps their bytes (timelineHashes).
        if (plain) {
          delete meta.preview;
          delete meta.display;
          delete meta.demosaiced;
          meta.ext = plain.ext;
          meta.mime = plain.mime;
        }
      }
      if (cover === null && isHash(meta.cover)) {
        if (!isHash(meta.wasCover)) meta.wasCover = meta.cover;
        delete meta.cover;
      } else if (isHash(cover) && isHash(meta.cover) && cover !== meta.cover) {
        if (!isHash(meta.wasCover)) meta.wasCover = meta.cover;
        meta.cover = cover;
      }
      it.meta = meta;
      meta.opt = [...itemHashes(it)];
      bus.emit('item', id);
    }
  };

  const back = () => {
    for (const snap of before) {
      const it = byId(snap.id);
      if (!it) continue;
      it.asset = snap.asset ? { ...snap.asset } : null;
      it.meta = { ...snap.meta };
      bus.emit('item', snap.id);
    }
  };

  commit(label, forward, back);
  return list.length;
}

/**
 * Let go of what meta.was and meta.wasCover keep, on the board and in the bin,
 * so the next sweep can collect it. One way, off the history; the caller warns
 * first. Returns the hashes for replaceOldVersions().
 */
export function discardOriginals(): string[] {
  const gone: string[] = [];
  const strip = (it: Item | null | undefined) => {
    if (!it?.meta || (!isHash(it.meta.was) && !isHash(it.meta.wasCover))) return;
    const { was, wasCover, ...rest } = it.meta;
    if (isHash(was)) gone.push(was);
    if (isHash(wasCover)) gone.push(wasCover);
    it.meta = rest;
  };
  for (const it of board.items) strip(it);
  for (const entry of board.trash) strip(entry.item);
  if (gone.length) markDirty();
  return gone;
}

/** How many items are still holding a pre-optimisation original. */
export const originalsHeld = () =>
  board.items.filter(it => isHash(it.meta?.was) || isHash(it.meta?.wasCover)).length;

/**
 * 'z' or 'y'; anything else returns to the format's default (defaultUpAxis() in
 * mesh.ts). The still is dropped in the same commit, so the card re-reads the
 * mesh and photographs it under the new axis.
 */
export function setItemUpAxis(id: string, axis: unknown) {
  const it = byId(id);
  if (!it) return;
  const pick = oneOf('z', 'y');
  const next = pick(axis);
  const prev = pick(it.meta?.upAxis);
  if (Object.is(next, prev)) return;
  // shotInk travels with the shot both ways, or a stale still looks current.
  const shot = it.meta?.shot;
  const shotInk = it.meta?.shotInk;
  const write = (up: unknown, keep: unknown, ink: unknown) => {
    const item = byId(id);
    if (!item) return;
    const meta = { ...item.meta };
    if (up == null) delete meta.upAxis; else meta.upAxis = up;
    if (keep == null) delete meta.shot; else meta.shot = keep;
    if (ink == null) delete meta.shotInk; else meta.shotInk = ink;
    item.meta = meta;
    bus.emit('item', id);
  };
  commit('Turn model upright',
    () => write(next, null, null),
    () => write(prev, shot, shotInk));
}

/** cover or contain; changes no box (fitMode() in canvas/renderers.ts). */
export function setItemFit(id: string, fit: unknown) {
  const it = byId(id);
  if (!it || (it.type !== 'image' && it.type !== 'video')) return;
  patchMeta(id, 'fit', fit, 'Fit media', oneOf('cover', 'contain'));
}

/** A meta flag, stored only when true. The labels name the undo step. */
function setFlag(id: string, key: string, on: unknown, set: string, cleared: string) {
  patchMeta(id, key, on ? true : null,
    (next: unknown) => (next ? set : cleared),
    v => (v === true ? true : null));
}

/** Take the card paint off, for cut-outs and models. The box stays. */
export function setItemBare(id: string, bare: unknown) {
  const it = byId(id);
  if (!it || (it.type !== 'image' && it.type !== 'note' && it.type !== 'model')) return;
  setFlag(id, 'bare', bare, 'Take the card off', 'Put the card back');
}

/** Draw a sticky's paper at 60%, its words solid. Notes only. */
export function setItemFaded(id: string, faded: unknown) {
  if (byId(id)?.type !== 'note') return;
  setFlag(id, 'faded', faded, 'Low opacity', 'Full opacity');
}

/** A text document that is ASCII art, which the viewer shows unwrapped. */
export function setItemAscii(id: string, ascii: unknown) {
  if (!byId(id)?.asset?.hash) return;
  setFlag(id, 'ascii', ascii, 'ASCII art', 'Not ASCII art');
}

/** Sticker colour override. Clamped to the palette that exists. */
export function setStickerTint(id: string, tint: unknown) {
  const it = byId(id);
  if (!it || it.type !== 'sticker') return;
  patchMeta(id, 'tint', tint, 'Sticker colour',
    value => stickerTint(value, it.meta?.shape));
}

/** A note sheet, 1-4: the range noteTint() reads (canvas/note-model.ts), which
 *  is above this file. */
const sheet = (value: unknown) =>
  (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 4 ? value : null);

/** A fence's colour: a sheet, or anything else to take it off. */
export function setFenceTint(id: string, tint: unknown) {
  if (!isFence(byId(id))) return;
  patchMeta(id, 'tint', tint, 'Fence colour', sheet);
}

/** A note's sheet, after it was written. */
export function setNoteTint(id: string, tint: unknown) {
  if (byId(id)?.type !== 'note') return;
  patchMeta(id, 'tint', tint, 'Note colour', sheet);
}

/** Roll a fence up to its name bar, or down again. */
export function setFenceRolled(id: string, rolled: boolean) {
  if (!isFence(byId(id))) return;
  setFlag(id, 'rolled', rolled, 'Roll up fence', 'Roll down fence');
}

/** Roll down every fence that hides this item. Find's way to a folded card. */
export function unrollFor(id: string) {
  const rolled = rolledFences();
  let fence = fenceOf(byId(id));
  for (let depth = 0; fence && depth < 64; depth++) {
    if (rolled.has(fence.id)) setFenceRolled(fence.id, false);
    fence = fenceOf(fence);
  }
}

/** Anchor or unanchor, as one step. Not ghosts, not riders. */
export function setItemsLocked(ids: Iterable<string>, locked: boolean) {
  const affected = [...new Set(ids)].filter(id => {
    const it = byId(id);
    return !!it && it.type !== 'ghost' && !isRider(it) && !!it.meta.locked !== locked;
  });
  if (!affected.length) return;
  const write = (on: boolean) => {
    for (const id of affected) {
      const it = byId(id);
      if (!it) continue;
      it.meta = withMeta(it.meta, 'locked', on ? true : undefined);
      bus.emit('item', id);
    }
  };
  const many = affected.length > 1 ? ` ${affected.length} items` : '';
  // "Anchor"/"Unanchor" — the menu's word, not the stored key (meta.locked).
  commit((locked ? 'Anchor' : 'Unanchor') + many,
    () => write(locked), () => write(!locked));
}

/** Lock or unlock cards to everybody but whoever added them and the owner, as one step
 *  (live/rules.ts, which holds it). Not the anchor. */
export function setItemsShut(ids: Iterable<string>, on: boolean) {
  const affected = shuttable(ids).filter(it => !!it.meta.lock !== on).map(it => it.id);
  if (!affected.length) return;
  const write = (locked: boolean) => {
    for (const id of affected) {
      const it = byId(id);
      if (!it) continue;
      it.meta = withMeta(it.meta, 'lock', locked ? true : undefined);
      bus.emit('item', id);
    }
  };
  const many = affected.length > 1 ? ` ${affected.length} items` : '';
  commit((on ? 'Lock' : 'Unlock') + many, () => write(on), () => write(!on));
}

/** Those whoever is here may lock: the owner any, a guest what they added. */
export const shuttable = (ids: Iterable<string>): Item[] => [...new Set(ids)].flatMap(id => byId(id) ?? [])
  .filter(it => !isFurniture(it) && (!whoAmI() || isMine(it)));

/** A drawing's box and meta, which setDrawings() writes together. */
type DrawingState = { x: number, y: number, w: number, h: number, meta: ItemMeta };

/** Strokes and the boxes they grew into, as one step (canvas/pen.ts). */
export function setDrawings(changes: { id: string, next: DrawingState }[], label: string) {
  const live = changes.filter(c => byId(c.id)?.type === 'drawing');
  if (!live.length) return;
  const prev = live.map(c => {
    // Non-null: filtered on exactly this a line up.
    const it = byId(c.id)!;
    return { id: c.id, next: { x: it.x, y: it.y, w: it.w, h: it.h, meta: it.meta } };
  });
  const write = (list: typeof live) => {
    for (const { id, next: v } of list) {
      const item = byId(id);
      if (!item) continue;
      item.x = v.x; item.y = v.y; item.w = v.w; item.h = v.h;
      item.meta = v.meta;
      bus.emit('item', id);
    }
    bus.emit('geom', list.map(c => c.id));
  };
  commit(label, () => write(live), () => write(prev));
}

/** Cards taken off the board, back at their places in the stack. Ascending. */
function putBack(places: readonly { it: Item, at: number }[]) {
  for (const { it, at } of places) board.items.splice(Math.min(at, board.items.length), 0, it);
}

/** Several cards out and one in (Combine drawings), as one step, not via the
 *  bin. It takes their highest place, their lines and their tour stops. */
export function replaceItems(ids: readonly string[], partial: Record<string, unknown>, label: string): Item | null {
  const src = ids.map(id => byId(id)).filter((it): it is Item => !!it);
  if (!src.length) return null;
  const gone = new Set(src.map(i => i.id));
  const made = fitBoardMode(makeItem({ ...partial, z: Math.max(...src.map(i => i.z || 0)) }));
  const places = src.map(it => ({ it, at: board.items.indexOf(it) })).sort((a, b) => a.at - b.at);
  const was = { connections: board.connections, tour: board.tour };
  const to = (id: string) => (gone.has(id) ? made.id : id);
  const seen = new Set<string>();
  const connections = board.connections.flatMap((c): Connection[] => {
    const a = to(c[0]), b = to(c[1]);
    if (a === b || seen.has(pairKey(a, b))) return [];
    seen.add(pairKey(a, b));
    return [c[2] ? [a, b, c[2]] : [a, b]];
  });
  const tour = board.tour.map(stop => ({ ...stop, cards: [...new Set(stop.cards.map(to))] }));
  const write = () => {
    board.items = board.items.filter(i => !gone.has(i.id));
    if (!byId(made.id)) board.items.push(made);
    board.connections = connections;
    board.tour = tour;
    refenceArrivals([made]);
    gone.forEach(id => selection.delete(id));
    bus.emit('items', { added: [made.id], removed: [...gone] });
    bus.emit('selection');
    bus.emit('connections');
    bus.emit('tour', board.tour);
  };
  const undo = () => {
    board.items = board.items.filter(i => i.id !== made.id);
    putBack(places);
    board.connections = was.connections;
    board.tour = was.tour;
    selection.delete(made.id);
    bus.emit('items', { added: [...gone], removed: [made.id] });
    bus.emit('selection');
    bus.emit('connections');
    bus.emit('tour', board.tour);
  };
  commit(label, write, undo, src.length);
  return made;
}

/** A new fence anchoring itself (sticky.ts). Not an undo step: nobody did it. */
export function anchorQuietly(id: string) {
  const it = byId(id);
  if (!it || it.meta.locked) return;
  it.meta = { ...it.meta, locked: true };
  bus.emit('item', id);
  markDirty();
}

/** Set or clear an image's crop (four fractions of the source). */
export function setItemCrop(id: string, crop: unknown) {
  const it = byId(id);
  // Images only — video has no decoded bitmap to crop outside playback.
  if (!it || it.type !== 'image') return;
  patchMeta(id, 'crop', crop, next => (next ? 'Crop' : 'Undo crop'),
    value => itemCrop({ meta: { crop: value } }), sameKeys(['x', 'y', 'w', 'h']));
}

/** Equal field by field, or both the same absence. */
const sameKeys = (keys: readonly string[]) => (a: unknown, b: unknown) =>
  (!isRecord(a) || !isRecord(b) ? a === b : keys.every(k => a[k] === b[k]));

/** Brightness/contrast/saturation. Partial: each dial writes its own key. */
export function setItemAdjust(id: string, adjust: unknown) {
  const it = byId(id);
  if (!it || (it.type !== 'image' && it.type !== 'video')) return;
  const patch = isRecord(adjust) ? adjust : {};
  const merged = adjust == null ? null : {
    ...(itemAdjust(it) || { brightness: 1, contrast: 1, saturation: 1 }),
    ...patch,
  };
  patchMeta(id, 'adjust', merged, next => (next ? 'Adjust picture' : 'Reset picture'),
    value => itemAdjust({ meta: { adjust: value } }), sameKeys(['brightness', 'contrast', 'saturation']));
}

/** Mirroring, both axes at once. Pictures only: canEditPicture() will not open
 *  the darkroom on a clip, so widen both together. */
export function setItemFlip(id: string, flip: unknown) {
  const it = byId(id);
  if (!it || it.type !== 'image') return;
  patchMeta(id, 'flip', flip, next => (next ? 'Mirror picture' : 'Unmirror picture'),
    value => itemFlip({ meta: { flip: value } }), sameKeys(['x', 'y']));
}

/** 90, 180, 270 or null (itemRotate()). Pictures only, as setItemFlip(). */
export function setItemRotate(id: string, rotate: unknown) {
  const it = byId(id);
  if (!it || it.type !== 'image') return;
  patchMeta(id, 'rotate', rotate, next => (next ? 'Turn picture' : 'Unturn picture'),
    value => itemRotate({ meta: { rotate: value } }));
}

/** Background taken out: `true` or no key. Costly downstream: canvas/matte.ts
 *  runs a neural net for the display copy and again at export. */
export function setItemMatte(id: string, matte: unknown) {
  const it = byId(id);
  if (!it || it.type !== 'image') return;
  patchMeta(id, 'matte', matte ? true : null,
    next => (next ? 'Remove background' : 'Restore background'),
    value => itemMatte({ meta: { matte: value } }));
}

/**
 * Put a developed RAW on its card as one step. `asItsFile`: the card holds a
 * picture with the sensor at meta.source, so the develop replaces the file.
 * Otherwise (older boards) the RAW is the file and this replaces the preview.
 * `demosaiced` stops the menu offering it twice.
 */
export function setItemDemosaiced(id: string, picture: {
  picture: unknown, thumb?: unknown, display?: unknown, mime?: unknown, size?: number, asItsFile?: boolean,
}) {
  const it = byId(id);
  if (!it || it.type !== 'image' || !isHash(picture.picture)) return;
  const beforeMeta: Record<string, unknown> = { ...it.meta };
  const beforeAsset = it.asset ? { ...it.asset } : null;
  const after: Record<string, unknown> = { ...it.meta, demosaiced: true };
  // Copies of the picture that was there are not copies of this one.
  delete after.thumb;
  delete after.display;
  if (isHash(picture.thumb)) after.thumb = picture.thumb;
  if (isHash(picture.display)) after.display = picture.display;
  const mime = typeof picture.mime === 'string' ? picture.mime : '';
  if (picture.asItsFile) {
    after.mime = mime;
    if (picture.size) after.size = picture.size;
    if (mime.startsWith('image/')) after.ext = mime.slice('image/'.length);
    // The card's file is the picture now; there is no stand-in left to keep.
    delete after.preview;
  } else {
    after.preview = picture.picture;
  }
  const write = (meta: typeof beforeMeta, asset: typeof beforeAsset) => {
    const item = byId(id);
    if (!item) return;
    item.meta = { ...meta };
    if (asset) item.asset = { ...asset };
    bus.emit('item', id);
  };
  // SAFETY: isHash(picture.picture) is the guard this function opens with, and
  // nothing below reassigns it.
  const afterAsset = picture.asItsFile && beforeAsset
    ? { ...beforeAsset, hash: picture.picture as string } : beforeAsset;
  commit('Demosaic',
    () => write(after, afterAsset),
    () => write(beforeMeta, beforeAsset));
}

/** Two axis maps with the same tags and values, whatever order those were written in. */
const sameAxes = (a: Record<string, number>, b: Record<string, number>) => {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every(tag => a[tag] === b[tag]);
};

/** Field by field: `axes` can hold equal tags in another order, which JSON
 *  would read as a change. */
const sameHeader = (a: MobileHeader, b: MobileHeader) =>
  a.font === b.font && a.size === b.size && a.stretch === b.stretch
  && a.leading === b.leading && a.weight === b.weight && a.offset === b.offset
  && a.italic === b.italic && a.wrap === b.wrap && sameAxes(a.axes, b.axes);

/** Add or remove a tag across the selection, as one step. Undo restores each
 *  item's own list, since some may have had the tag already. */
export function setItemsTagged(ids: Iterable<string>, tag: unknown, on: boolean) {
  const clean = cleanTag(tag);
  if (!clean) return;
  const before = new Map<string, string[]>();
  for (const id of new Set(ids)) {
    const it = byId(id);
    if (!it || !isContent(it)) continue;
    const tags = itemTags(it);
    if (tags.includes(clean) === on) continue;
    if (on && tags.length >= TAGS_PER_ITEM) continue;
    before.set(id, tags);
  }
  if (!before.size) return;
  const write = (next: boolean) => {
    for (const [id, was] of before) {
      const it = byId(id);
      if (!it) continue;
      // A union: an append can write the tag twice, taking a TAGS_PER_ITEM slot.
      const tags = next
        ? [...new Set([...was, clean])].sort()
        : was.filter(t => t !== clean);
      it.meta = withMeta(it.meta, 'tags', tags.length ? tags : undefined);
      bus.emit('item', id);
    }
  };
  const many = before.size > 1 ? ` ${before.size} items` : '';
  commit((on ? 'Tag' : 'Untag') + many, () => write(on), () => write(!on));
}

// ---------------------------------------------------------------------------
// Unsticking: the two writers of meta.loose (see sticky.ts). Only the menu one
// is a history entry of its own.
// ---------------------------------------------------------------------------

/** "Unstick": flag everything given that is riding a host, as one step. */
export function unstickItems(ids: Iterable<string>) {
  // isRider, not isPinned: a note still settling can be unstuck too
  // (cmds.canUnstick asks the same).
  const affected = [...new Set(ids)].filter(id => {
    const it = byId(id);
    return !!it && isRider(it);
  });
  if (!affected.length) return;
  const write = (loose: boolean) => {
    for (const id of affected) {
      const it = byId(id);
      if (!it) continue;
      it.meta = withMeta(it.meta, 'loose', loose ? true : undefined);
    }
    // The memo still holds the host each of these was stuck to, and the flag is
    // read in front of it rather than instead of it - so putting the flag back
    // has to send the question to the measurement again.
    restick(affected);
    // Nothing moved. 'geom' is still the right announcement: what changed is
    // what travels when the host does, which is a fact about position, and it
    // is the event the renderers already listen to for exactly that.
    bus.emit('geom', affected);
  };
  commit(affected.length > 1 ? `Unstick ${affected.length} items` : 'Unstick',
    () => write(true), () => write(false));
}

/**
 * A pointer drop onto a host un-looses what it dropped (canvas/input.ts).
 *
 * Not from commitGeom(): it must run once, before the commit, or undo could
 * never restore "loose" (snapshotGeom records the flag). Not for the arrow
 * keys, which set the flag while still over the old host. No commit and no
 * 'geom': the caller does both.
 */
export function resettle(ids: Iterable<string>) {
  const cleared: string[] = [];
  for (const id of ids) {
    const it = byId(id);
    // hostUnder(), not stuckTo(): the flag being decided here is exactly what
    // stuckTo() refuses to look past.
    if (!it?.meta?.loose || !hostUnder(it)) continue;
    const { loose: _drop, ...rest } = it.meta;
    it.meta = rest;
    cleared.push(id);
  }
  if (cleared.length) restick(cleared);
  return cleared;
}

/** A model card's still and its angle. Not undoable (nobody made an edit), but
 *  dirty, since the bytes must be saved. */
export function setModelShot(
  id: string,
  { hash, ink, view }: { hash?: unknown, ink?: unknown, view?: unknown } = {},
) {
  const it = byId(id);
  if (!it || it.type !== 'model') return;
  const meta = { ...it.meta };
  if (isHash(hash)) meta.shot = hash; else delete meta.shot;
  // The board ink an uncoloured model was shaded in, so a palette change is
  // noticed. Absent: the model brought its own colours.
  if (typeof ink === 'string' && ink) meta.shotInk = ink; else delete meta.shotInk;
  if (isRecord(view)) {
    const kept: Record<string, number> = {
      yaw: Number(view.yaw) || 0,
      pitch: Number(view.pitch) || 0,
      zoom: Number(view.zoom) || 1,
    };
    // How far it is slid across the card, only when it is.
    if (Number(view.x)) kept.x = Number(view.x);
    if (Number(view.y)) kept.y = Number(view.y);
    meta.view = kept;
  }
  it.meta = meta;
  markDirty();
  bus.emit('item', id);
}

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

// Here and not beside select() in board-store.ts: it needs the item list.
export function selectAll() {
  // Not what a rolled-up fence has folded away: Delete after Ctrl+A must not
  // take cards nobody can see.
  const rolled = rolledFences();
  // Nor the TV, which goes from every board at once.
  select(board.items.filter(i => !isTv(i) && !rolledAway(i, rolled)).map(i => i.id));
}

// ---------------------------------------------------------------------------
// Settings + whole-board replacement
// ---------------------------------------------------------------------------

/** A value the board holds itself, one for both layouts. */
function putOnBoard<K extends 'mobileHeader' | 'mediaFit' | 'paletteSources' | 'wallpaper'>(
  key: K, next: (typeof board)[K], same: (a: (typeof board)[K], b: (typeof board)[K]) => boolean = Object.is,
) {
  if (same(board[key], next)) return;
  board[key] = next;
  markDirty();
  bus.emit('settings', key);
}

export function setSetting(key: string, value: unknown) {
  // Paper is Desktop-only, and this is where that is actually enforced: the
  // fixup in activateLayoutSettings() runs once, at the moment of the switch,
  // so without this a later write would put a sheet on the Mobile board.
  if (board.layoutMode === 'mobile' &&
      ['paperShow', 'paper', 'paperLandscape', 'paperResize'].includes(key)) return;
  if (key === 'mobileColumns') {
    if (board.layoutMode !== 'mobile') return;
    value = mobileColumnCount(value);
  }
  // The Feed's masthead and the Canvas title card share this one style.
  if (key === 'mobileHeader') return putOnBoard(key, normalizeMobileHeader(value), sameHeader);
  if (key === 'mediaFit') return putOnBoard(key, normalizeMediaFit(value));
  if (key === 'paletteSources') return putOnBoard(key, normalizePaletteSources(value));
  // Written whole: switches, tone and the hand pick are one record (ui/wallpaper.ts).
  if (key === 'wallpaper') return putOnBoard(key, normalizeWallpaper(value), sameWallpaper);
  if (key === 'fonts') {
    const fonts = normalizeFonts(value);
    board.settings.fonts = fonts;
    // Through the live settings rather than a bare `{ fonts }`: cloneSettings
    // takes a whole settings record and only the deep copy of the list is read
    // back out, which is all this line ever wanted from it.
    board.layoutSettings.desktop.fonts = cloneSettings({ ...board.settings, fonts }).fonts;
    board.layoutSettings.mobile.fonts = cloneSettings({ ...board.settings, fonts }).fonts;
    markDirty();
    bus.emit('settings', key);
    return;
  }
  if (key === 'appearance') {
    setAppearance(value);
    return;
  }
  // The key arrives as a bare string (see cmds.getSetting in commands.ts).
  const settings: Record<string, unknown> = board.settings;
  if (settings[key] === value) return;
  // Snapping moves the board, here because the whimsy axis flips it too. The
  // flag is written inside the geometry's command, so one undo takes both.
  if (key === 'snap') {
    // The flag the two sweeps write back is the boolean the checkbox meant,
    // which is what `value ?` was already asking of whatever arrived.
    const on = !!value;
    on ? snapAll(on) : unsnapAll(on);
    return;
  }
  settings[key] = value;
  // On Mobile the gap is baked into the packed column, so it moves now; on
  // Desktop only at the next Rearrange or import.
  if (key === 'mobileColumns' ||
      (key === 'spacing' && board.layoutMode === 'mobile')) repackMobileBoard();
  board.layoutSettings[board.layoutMode] = layoutSettingsOf(board.settings);
  markDirty();
  bus.emit('settings', key);
}

/** Split a look into the board's shared half and the active layout's own. */
function putLook(look: unknown) {
  const { shared, local } = splitAppearance(isRecord(look) ? look : {});
  // Through the live settings, as in setSetting's fonts branch above.
  board.sharedAppearance = cloneSettings({ ...board.settings, appearance: shared }).appearance;
  board.settings.appearance = mergeAppearance(board.sharedAppearance, local);
  board.layoutSettings[board.layoutMode] = layoutSettingsOf(board.settings);
}

/** Replace the shared color/whimsy half and the active layout's local look. */
export function setAppearance(appearance: unknown) {
  putLook(appearance);
  markDirty();
  bus.emit('settings', 'appearance');
}

export function setArrangement(name: string) {
  if (board.arrangement === name) return;
  board.arrangement = name;
  board.arrangements[board.layoutMode] = name;
  markDirty();
  bus.emit('settings', 'arrangement');
}

/** What the cards go in order by: the Desktop shape's own choice, or the Mobile order itself. */
export function arrangedBy(): string {
  if (board.layoutMode === 'mobile') return board.arrangement;
  return takesOrder(board.arrangement) ? board.settings.arrangeBy : '';
}

/** The Playlist's order. Saved, off the undo stack like setArrangement, with its
 *  own event so only the Playlist repaints. */
export function setAudioOrder(ids: unknown) {
  board.audioOrder = normalizeAudioOrder(ids, filedIds());
  markDirty();
  bus.emit('audioOrder', board.audioOrder);
}

// The tour's own mutations, and the board-plus-bin id union it and the
// playlist order are held to, live in tour-model.ts.
import {
  filedIds, setTour, canTour, addTourStop, removeTourCards, removeTourStop,
  splitTourStop, joinTourStops, moveTourStop, setTourCaption, dropFromTour,
} from './tour-model.ts';

export {
  setTour, canTour, addTourStop, removeTourCards, removeTourStop,
  splitTourStop, joinTourStops, moveTourStop, setTourCaption,
};

/**
 * Fold a planned merge onto the board, in one undoable step. One commit for the
 * items and relations, since the relation setters are off the undo stack and
 * would be left dangling by an undo. Relations are appended in the arriving
 * order. `weight` (commit()) is the item count. No validation: planMerge() did it.
 */
export function mergeBoard(plan: MergePlan, label = 'Merge board', boards: unknown = null) {
  const { connections, audioOrder, tour } = plan;
  // planMerge() places the block beside the host in Canvas terms, which on the
  // Feed is outside the column: there the arrivals are packed below, as a drop is.
  const placed = board.layoutMode === 'mobile' ? placeMobileItems(plan.items) : plan.items;
  // A board folded in brings the boards inside it, from its own file's `boards`.
  const items = carryChildren(placed, isRecord(boards) ? docsOf(boards) : null);
  if (!items.length) return 0;
  const ids = new Set(items.map(i => i.id));
  const keys = new Set(connections.map(c => pairKey(c[0], c[1])));
  const write = () => {
    // Filtered on the way in for the reason addItems() filters: commit() runs
    // the redo half immediately and again on every redo, and an item already on
    // the board must not be pushed twice.
    const fresh = items.filter(i => !byId(i.id));
    board.items.push(...fresh);
    board.connections = board.connections
      .filter(c => !keys.has(pairKey(c[0], c[1])))
      .concat(connections);
    board.audioOrder = [...board.audioOrder.filter(id => !ids.has(id)), ...audioOrder];
    board.tour = [...dropFromTour(board.tour, ids), ...tour];
    refenceArrivals(items);
    bus.emit('items', { added: fresh.map(i => i.id), removed: [] });
    bus.emit('connections');
    bus.emit('audioOrder', board.audioOrder);
    bus.emit('tour', board.tour);
  };
  const undo = () => {
    board.items = board.items.filter(i => !ids.has(i.id));
    board.connections = board.connections.filter(c => !keys.has(pairKey(c[0], c[1])));
    board.audioOrder = board.audioOrder.filter(id => !ids.has(id));
    board.tour = dropFromTour(board.tour, ids);
    ids.forEach(id => selection.delete(id));
    bus.emit('items', { added: [], removed: [...ids] });
    bus.emit('selection');
    bus.emit('connections');
    bus.emit('audioOrder', board.audioOrder);
    bus.emit('tour', board.tour);
  };
  commit(label, write, undo, items.length);
  return items.length;
}

/**
 * Lay another device's edits onto the top board (combine.ts), as one undoable
 * step, but for what was said, which is no part of the history. False when there
 * were none.
 */
export function layCombined({ delta, wallpaper, extra, comments, boards }: Combined, label = 'Changes from another device'): boolean {
  const ids = Object.keys(boards);
  if (comments) {
    board.comments = comments;
    markDirty();
    bus.emit('comments');
    // For the others on the board (live/host.ts), after the cards they are on.
    queueMicrotask(() => bus.emit('comments:moved', ''));
  }
  if (!Object.keys(delta).length && !wallpaper && !extra && !ids.length) return !!comments;
  const was = { wallpaper: board.wallpaper, extra: board.extra, boards: ids.map(id => [id, childDoc(id)] as const) };
  const put = (to: typeof delta, look = wallpaper, more = extra) => {
    if (more) board.extra = more;
    const back = layDelta(to);
    if (look) setSetting('wallpaper', look);
    return back;
  };
  let back: typeof delta = {};
  commit(label, () => {
    for (const id of ids) putChild(id, boards[id]);
    back = put(delta);
  }, () => {
    // One that is new stays in the tree with no card naming it, and is not saved.
    for (const [id, doc] of was.boards) if (doc) putChild(id, doc);
    put(back, wallpaper && was.wallpaper, extra && was.extra);
  }, Object.keys(delta.items?.changed ?? {}).length);
  return true;
}

export function setTitle(title: unknown) {
  board.title = cleanBoardTitle(title) || 'Untitled board';
  bus.emit('board');
}

/** setTitle() for the file's own name, which is the top board's: a name
 *  picked in a save dialog from inside a child renames the top, not the child. */
export function setFileTitle(title: unknown) {
  const above = topDoc();
  if (!above) return setTitle(title);
  // A new document, or live/levels.ts would go on from the one it has read.
  putTop({ ...above, title: cleanBoardTitle(title) || 'Untitled board' });
  bus.emit('board');
}

/** Rename the board by hand: one undo, and one Timeline step for a run of
 *  renames. setTitle() stays quiet for the app's own writes (the save picker, a load). */
export function renameBoard(title: unknown) {
  const next = cleanBoardTitle(title) || 'Untitled board';
  const prev = board.title;
  if (next === prev) return;
  commit('Rename board', () => setTitle(next), () => setTitle(prev));
}

/**
 * Change the look as one step. `from` is the look before a drag began, for a
 * panel that showed the drag live: the step runs from where it started. Emits
 * 'board', which is what ui/appearance.ts repaints the look from on an undo.
 */
export function commitAppearance(next: unknown, from: unknown = structuredClone(board.settings.appearance),
  label = 'Whimsy', moves: readonly SnapMove[] = []) {
  const write = (look: unknown) => () => { setAppearance(look); bus.emit('board'); };
  // `moves` are the snap sweeps the change already made (snapMove()), so the
  // look and the cards it put on or off the lattice are one step and one undo.
  const forward = () => { write(next)(); for (const move of moves) move.redo(); };
  const back = () => { for (const move of [...moves].reverse()) move.undo(); write(from)(); };
  commit(label, forward, back, 1, back);
}

/**
 * Restyle the header - the Feed's masthead and the Canvas title card - as one
 * step. `from` is the style before a slider drag began, for a panel that wrote
 * the drag live: the step then runs from where the drag started, so a drag is
 * one step, as a move is, and a run of them folds into one on the Timeline.
 */
export function commitHeader(next: unknown, from: MobileHeader = board.mobileHeader) {
  const header = normalizeMobileHeader(next);
  const write = (value: MobileHeader) => () => setSetting('mobileHeader', value);
  if (sameHeader(from, header)) { write(header)(); return; }
  commit('Edit header', write(header), write(from), 1, write(from));
}

/**
 * Replace the whole board (open / new). normalise() builds the replacement and
 * cannot throw, then it is swapped in with nothing that can fail: `data` is
 * unvalidated, and a load has no undo, so half a board must not happen.
 */
export function loadBoard(data: unknown) {
  // A file's tree comes with it, and the board it opens at is the top.
  const dropped = setChildren(isRecord(data) ? data.boards : null);
  looksAbove.length = 0;
  if (dropped) console.warn(`[mbrd] ${dropped} board${dropped === 1 ? '' : 's'} inside this one could not be read`);
  loadLevel(data);
}

/**
 * The title the file goes by: the top board's, whichever level is on screen.
 * What names the file, its shelf row and the window - a child's title is its
 * own business and never renames the file it lives in.
 */
export function fileTitle(): string {
  const above = topDoc();
  return above && typeof above.title === 'string' ? above.title : board.title;
}

/**
 * Go into the child board `id` names: the level on screen is written into the
 * tree as it stands, history included, and the child loaded in its place.
 * False when there is no such child, the path is already MAX_DEPTH deep, or
 * the child is already on the path (two cards naming each other's boards).
 */
export function enterBoard(id: string): boolean {
  const doc = childDoc(id);
  const path = boardPath();
  if (!doc || path.length >= MAX_DEPTH || path.includes(id)) return false;
  // The card's name is the child's title: a rename made on the card from
  // above is the child's rename. See leaveBoard() for the other half.
  const named = board.items.find(i => childOf(i) === id)?.name;
  bus.emit('level:leave');
  looksAbove.push(structuredClone(board.settings.appearance));
  pushLevel(id, serializeLevel());
  swapping('in', () => {
    loadLevel(doc, true);
    // After its history is in, which then takes the name into its past too.
    if (named && named !== board.title) setTitle(named);
    // After the load, which announces itself, as one more 'settings' that the
    // panel and the stylesheet already answer.
    if (followsLook()) wearLook(looksAbove[looksAbove.length - 1]);
  });
  return true;
}

/** The look of each board above the one on screen, top first: what a child
 *  that follows wears, and what ticking the box again goes back to. */
const looksAbove: unknown[] = [];

/** Whether the board on screen takes its look from the board above it, which
 *  a board inside another does until it is given one of its own. */
export const followsLook = () => !atTop() && !board.ownLook;

/** The look, written without a step or a dirty mark: following is not an edit. */
function wearLook(look: unknown) {
  putLook(look);
  bus.emit('settings', 'appearance');
  // 'board' is what ui/appearance.ts takes the look off the board on.
  bus.emit('board');
}

/** "Same look as the board above", from the Look panel: on, the look above
 *  is put on again; off, the one being worn becomes this board's own. */
export function setFollowsLook(on: boolean) {
  if (atTop() || followsLook() === on) return;
  board.ownLook = !on;
  if (on) wearLook(looksAbove[looksAbove.length - 1]);
  markDirty();
  bus.emit('settings', 'ownLook');
}

/** A choice made in the Look panel: from here the look is this board's own,
 *  and the next visit does not put the one above back over it. */
export function claimLook() {
  if (!followsLook()) return;
  board.ownLook = true;
  bus.emit('settings', 'ownLook');
}

/** Out one level; `thumb` updates the card's picture. False at the top. */
export function leaveBoard(thumb: string | null = null): boolean {
  const here = boardPath().pop();
  if (!here) return false;
  bus.emit('level:leave');
  const kept = childDoc(here)?.thumb;
  const picture = thumb ?? (typeof kept === 'string' ? kept : null);
  const title = board.title;
  const above = popLevel({ ...serializeLevel(), thumb: picture });
  if (!above) return false;
  looksAbove.pop();
  swapping('out', () => loadLevel(above, true));
  // After the load, not in the document before it: the card is renamed by its
  // child, which is not an edit of this level and must not make the history
  // it just adopted read as describing another board.
  for (const it of board.items) {
    if (childOf(it) !== here || it.name === title) continue;
    it.name = title;
    bus.emit('item', it.id);
  }
  return true;
}

/** The names from the top board down to the one on screen, for the trail back
 *  up. One name at the top. */
export function boardTrail(): string[] {
  const path = boardPath();
  if (!path.length) return [board.title];
  const named = (doc: unknown) => (isRecord(doc) && typeof doc.title === 'string' && doc.title) || 'Untitled board';
  return [fileTitle(), ...path.slice(0, -1).map(id => named(childDoc(id))), board.title];
}

/** The child board a board card opens, or null for any other item. */
export function childOf(it: { type?: unknown, meta?: unknown } | null | undefined): string | null {
  if (it?.type !== 'board' || !isRecord(it.meta)) return null;
  const id = it.meta.board;
  return typeof id === 'string' && CHILD_ID.test(id) ? id : null;
}

const THUMB_URL = /^data:image\/(?:webp|jpeg);base64,[A-Za-z0-9+/]+=*$/;

/** What a board card shows of its child: its picture, and how many cards it
 *  holds. Null when the file has no such child - a card saying so. */
export function childFace(id: string | null): { thumb: string | null, count: number } | null {
  const doc = id ? childDoc(id) : undefined;
  if (!doc) return null;
  // Only the shape a thumbnail has: the card puts it in a CSS url(), and a
  // quote in it would end the string there.
  const thumb = typeof doc.thumb === 'string' && THUMB_URL.test(doc.thumb) ? doc.thumb : null;
  const items: unknown[] = Array.isArray(doc.items) ? doc.items : [];
  return { thumb, count: items.filter(i => isContent(i)).length };
}

/** Whether "New board inside" may make another: under both limits. */
export const canMakeChild = () => childCount() < MAX_CHILD_BOARDS && boardPath().length < MAX_DEPTH;

/** Size of a new board card: a photograph's, landscape. */
const BOARD_CARD = { w: 320, h: 240 };

/** Cards move between levels on the canvas only: on the Feed a card's place
 *  is the column's, and there is no beside to put it. */
const canMoveAcross =() => board.layoutMode !== 'mobile';

/** A raw document's list under `key`, made if it has none. Written in place,
 *  so an undo takes back exactly what went in. */
function docList(doc: BoardDoc, key: 'items' | 'connections'): unknown[] {
  const list = doc[key];
  if (Array.isArray(list)) return list;
  const made: unknown[] = [];
  doc[key] = made;
  return made;
}

/** Where a group lands in a document it was sent to: to the right of what is
 *  there already, so nothing arrives on top of anything; the origin when the
 *  board is empty. */
function besideContent(doc: BoardDoc, w: number) {
  let x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const raw of docList(doc, 'items')) {
    if (!isRecord(raw) || raw.type === 'title') continue;
    const x = Number(raw.x), y = Number(raw.y), hw = Number(raw.w) / 2, hh = Number(raw.h) / 2;
    if (![x, y, hw, hh].every(Number.isFinite)) continue;
    x1 = Math.max(x1, x + hw);
    y0 = Math.min(y0, y - hh);
    y1 = Math.max(y1, y + hh);
  }
  return x1 === -Infinity ? { x: 0, y: 0 } : { x: x1 + 60 + w / 2, y: (y0 + y1) / 2 };
}

/** Moves cards to the board of that id ('' is the top one) while other people are on
 *  them. Injected by live/host.ts: they are told, and there is no undo, as what was
 *  moved may be changed there by then. */
let across: ((ids: readonly string[], to: string, card: Item | null) => number) | null = null;
export function setAcross(fn: typeof across) { across = fn; }

/**
 * Move cards to another level, as one step on this board: the originals go (not
 * to the bin) and copies with new ids land in `doc`, centred by `at`. `card` is
 * put down in the same step. Lines among the group go along.
 */
function sendAcross(src: Item[], doc: BoardDoc, at: (w: number) => { x: number, y: number },
  label: string, card: Item | null = null): number {
  const box = itemBounds(src);
  if (!box || !canMoveAcross()) return 0;
  const from = src.map(i => i.id);
  const inside = Object.entries(docsHeld() ?? {}).find(([, one]) => one === doc)?.[0] ?? (doc === topDoc() ? '' : null);
  if (across && inside !== null) return across(from, inside, card);
  const to = at(box.x1 - box.x0);
  const { items: copies, links } = relink(src, from, linksAmong(from),
    to.x - (box.x0 + box.x1) / 2, to.y - (box.y0 + box.y1) / 2);
  const gone = new Set(from);
  const ended = board.connections.filter(c => gone.has(c[0]) || gone.has(c[1]));
  const places = src.map(it => ({ it, at: board.items.indexOf(it) })).sort((a, b) => a.at - b.at);
  const into = docList(doc, 'items');
  const lines = docList(doc, 'connections');
  // What is said about a card goes with it.
  const said = board.comments, saidThere = doc.comments;
  const [stay, go] = split(said, new Map(from.map((id, i) => [id, copies[i]?.id ?? id])));
  const talk = (here: Thread[], there: unknown) => {
    if (!go.length) return;
    board.comments = here;
    if (there) doc.comments = there; else delete doc.comments;
    bus.emit('comments');
  };
  // The target's history never saw them arrive, so it starts afresh; undo here
  // takes the cards back but does not restore that ledger.
  const write = () => {
    delete doc.timeline;
    board.items = board.items.filter(i => !gone.has(i.id));
    if (card && !byId(card.id)) board.items.push(card);
    board.connections = board.connections.filter(c => !gone.has(c[0]) && !gone.has(c[1]));
    into.push(...copies);
    lines.push(...links);
    talk(stay, [...(Array.isArray(saidThere) ? saidThere : []), ...go]);
    gone.forEach(id => selection.delete(id));
    bus.emit('items', { added: card ? [card.id] : [], removed: from });
    bus.emit('selection');
    bus.emit('connections');
  };
  const undo = () => {
    const made = new Set<unknown>([...copies, ...links]);
    for (const list of [into, lines]) {
      for (let i = list.length - 1; i >= 0; i--) if (made.has(list[i])) list.splice(i, 1);
    }
    if (card) board.items = board.items.filter(i => i.id !== card.id);
    putBack(places);
    board.connections = [...board.connections, ...ended];
    talk(said, saidThere);
    bus.emit('items', { added: from, removed: card ? [card.id] : [] });
    bus.emit('selection');
    bus.emit('connections');
  };
  commit(label, write, undo, src.length).across = true;
  return src.length;
}

/** What may move between levels: what a copy may take, and no hint card. */
const movable = (ids: Iterable<string>) => itemsIn(travelling(ids)).filter(i => i.type !== 'ghost');

/** Into the board a board card on this one opens, beside what it holds. Not
 *  the card itself, which cannot go inside its own board. */
export function moveIntoBoard(ids: Iterable<string>, cardId: string): number {
  const card = byId(cardId);
  const child = childOf(card);
  const doc = child ? childDoc(child) : undefined;
  if (!card || !child || !doc) return 0;
  const src = movable(ids).filter(i => i.id !== cardId);
  return sendAcross(src, doc, w => besideContent(doc, w), `Move into ${card.name || 'a board'}`);
}

/** Out to the board holding this one, beside the card that opens this one. */
export function moveUpLevel(ids: Iterable<string>): number {
  const path = boardPath();
  const here = path[path.length - 1];
  const doc = path.length > 1 ? childDoc(path[path.length - 2]) : topDoc();
  if (!here || !doc) return 0;
  const raw = docList(doc, 'items').find(it => childOf(isRecord(it) ? it : null) === here);
  const card = isRecord(raw) ? { x: Number(raw.x), y: Number(raw.y), w: Number(raw.w) } : null;
  const beside = (w: number) => (card && [card.x, card.y, card.w].every(Number.isFinite)
    ? { x: card.x + card.w / 2 + 60 + w / 2, y: card.y }
    : besideContent(doc, w));
  return sendAcross(movable(ids), doc, beside, 'Move up a level');
}

/** A new child board, already in the tree. */
function emptyChild() {
  const id = uid('b');
  const title = 'Untitled board';
  const doc: BoardDoc = { title, items: [], trash: [] };
  putChild(id, doc);
  return { id, title, doc };
}

/** The cards into a new child board, its card where they were, as one step. An
 *  undo leaves the child in the tree; a save drops it (reachable()). */
export function putInNewBoard(ids: Iterable<string>): Item | null {
  const src = movable(ids);
  const box = itemBounds(src);
  if (!box || !canMakeChild() || !canMoveAcross()) return null;
  const { id, title, doc } = emptyChild();
  const card = fitBoardMode(onLattice(makeItem({
    type: 'board', name: title, rot: 0, z: topZ() + 1, meta: { board: id },
    x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2, ...BOARD_CARD,
  })));
  return sendAcross(src, doc, () => ({ x: 0, y: 0 }), 'Put in a new board', card) ? card : null;
}

/** An empty child board and its card at `at`, as one step. */
export function newChildBoard(at: { x: number, y: number }): Item | null {
  if (!canMakeChild()) return null;
  const { id, title } = emptyChild();
  const [card] = addItems([{
    type: 'board', name: title, x: at.x, y: at.y, ...BOARD_CARD, rot: 0, meta: { board: id },
  }], 'New board inside');
  return card ?? null;
}

/** A load minus the tree. `level` is a move within one file: dirty flag,
 *  clipboard and hint latch stay. */
function loadLevel(data: unknown, level = false) {
  const layoutMode = board.layoutMode;
  const next = normalizeBoard(data);
  board.title = next.title;
  board.view = next.view;
  board.sharedAppearance = next.sharedAppearance;
  board.layoutSettings = next.layoutSettings;
  board.arrangements = next.arrangements;
  board.layouts = next.layouts;
  board.mobileHeader = next.mobileHeader;
  board.titleHidden = next.titleHidden;
  board.mediaFit = next.mediaFit;
  board.paletteSources = next.paletteSources;
  board.wallpaper = next.wallpaper;
  board.trash = next.trash;
  board.connections = next.connections;
  board.audioOrder = next.audioOrder;
  board.tour = next.tour;
  board.comments = next.comments;
  board.hadMusic = next.hadMusic;
  board.ownLook = next.ownLook;
  board.extra = next.extra;
  // The filter is about the leaving board's tags.
  setTagFilter([]);
  board.layoutMode = layoutMode;
  // A ghost from a file was never minted here and nothing would clear it. A
  // guest's are the owner's, who clears them.
  board.items = next.items.filter(i => i.type !== 'ghost' || isGuestBoard());
  // Nothing may go between the assignment and this: everything below reads
  // byId(), whose index still answers about the old board (board-model.ts).
  dropIdIndex();
  // A board arriving with content has had its hints (ensureGhostCards()), and
  // so has a child. isContent(), as hasContent() asks: fences are furniture.
  resetGhostLatch(level || board.items.some(isContent));
  // The title card is seeded by main.ts (ensureTitleCard()), so tests load
  // exactly their items. Seed before completeLayout(), which asks stuckTo().
  seedSticks();
  // And the same for fences, for a stronger version of the same reason: a board
  // opened straight into Mobile cannot measure membership at all until somebody
  // switches modes, so meta.fence is the only thing that knows. See fences.ts.
  seedFences();
  activateLayoutSettings(layoutMode);
  writeLayout(completeLayout(layoutMode));
  selection.clear();
  // Multi-select goes with the selection; 'selection' below announces both.
  resetMultiSelect();
  clearHistory();
  // After clearHistory(), which resets the ledger. adoptTimeline() checks the
  // file's timeline against the board just built.
  adoptTimeline(isRecord(data) ? data.timeline : null, data);
  // The clipboard crosses a board only with its bytes - see clipboardOnBoardLoad().
  // Not between levels, which share one assets/: every hash a copy names still
  // resolves there, and pasting a card into a child is half of what it is for.
  if (!level) {
    clipboardOnBoardLoad();
    resetDirty();
  }
  // 'board:load' is the "everything was replaced" signal - distinct from
  // 'board', which also fires for a title change or a dirty-flag flip and so
  // must never be treated as a reason to reset the view.
  bus.emit('board:load');
  bus.emit('board');
  // No delta: listeners rescan the board.
  bus.emit('items');
  bus.emit('selection');
  bus.emit('trash');
  bus.emit('connections');
}

