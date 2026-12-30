// Multi-step board commands behind commands.ts: save cooldown, reset size,
// clear everything, rearrange, nudge, reload, restart, scale. Never wired to
// elements directly; vp is injected by initBoardActions().

import { shuffle, isRecord } from '../util.ts';
import { toast } from '../notify.ts';
import { formatLength, scaleFrom, MM_PER_INCH } from '../measure.ts';
import { ask } from './dialog.ts';
import {
  board, bus, selection, setSetting, byId, commit, isDirty,
  snapshotGeom, applyGeom, commitGeom, baseStep,
  recheckBoardGeometry, placeMobileItems,
  isRider, stuckTo, stuckPlacement, isFence, isLocked, fenceOf, fenceBox, fenceFollowers,
  declareOp, undoAction, arrangedBy,
  type GeomPatch,
} from '../state.ts';
import { latticeBox, itemBounds, pointInItem, rotatedExtents, pictureBox } from '../geometry.ts';
import { conformAll, cardRatio, isPicture } from '../canvas/picture-shape.ts';
import { travelMs } from '../canvas/viewport.ts';
import { repaintGround, forgetLookInk } from '../canvas/ground.ts';
import { barHeight, resetItems, seenPlaces, slideFrom } from '../canvas/items.ts';
import { resetWeb } from '../canvas/web.ts';
import { resetModels } from '../canvas/model.ts';
import { flushNoteEdit, noteFloor } from '../canvas/notes.ts';
import { flushEditor } from './viewer.ts';
import { getAsset } from '../storage/assets.ts';
import { saveBoard, exportBoard, autosave, clearAllData } from '../storage/storage.ts';
import { leaveHosting } from './live-host.ts';
import { defaultSize, measureSize } from '../canvas/renderers.ts';
import { arrange, blockUnder, mobileOrder, splitArrangement } from '../arrange/arrangements.ts';
import { nudgeApart } from '../arrange/nudge.ts';
import type { Obstacle } from '../arrange/arrangements.ts';
import { syncBoardMode } from './board-view.ts';
import { readFacts } from './card-facts.ts';
import { TITLE_ID, type Item } from '../board-model.ts';
import type { Bounds, Box, Point } from '../geometry.ts';
import type { Viewport } from '../canvas/viewport.ts';
import { platform } from '../platform/platform.ts';

type RearrangeOptions = {
  /** A shape in place of the board's own; with no `by`, in no order. */
  name?: string;
  by?: string;
  center?: Point;
  /** A fence to lay out inside, at the size it already is. */
  within?: string;
  label?: string;
};

/** A fence's room for cards: inside its margin and under its name plate. */
function fenceRoom(fence: Item) {
  const pad = baseStep();
  const plate = barHeight(fence.id);
  const x0 = fence.x - fence.w / 2 + pad, x1 = fence.x + fence.w / 2 - pad;
  // World y points up: the plate is along the top edge.
  const y0 = fence.y - fence.h / 2 + pad, y1 = fence.y + fence.h / 2 - plate - pad;
  return { x0, x1, y0: Math.min(y0, y1), y1: Math.max(y0, y1) };
}

/**
 * Pull laid-out cards in towards the middle of `room` until every one is
 * inside it, keeping their order. Spots only, never sizes: a fence too small
 * for its cards gets them overlapping rather than shrunk or spilled out.
 */
function squeezeInto(laid: { w: number, h: number }[], spots: Point[], room: { x0: number, x1: number, y0: number, y1: number }) {
  const axis = (lo: number, hi: number, at: (i: number) => number, half: (i: number) => number, put: (i: number, v: number) => void) => {
    let c0 = Infinity, c1 = -Infinity, reach = 0;
    spots.forEach((_, i) => { c0 = Math.min(c0, at(i)); c1 = Math.max(c1, at(i)); reach = Math.max(reach, half(i)); });
    // The span the centres may use so the widest card still clears both walls.
    const free0 = lo + reach, free1 = hi - reach;
    const mid = (lo + hi) / 2;
    const span = c1 - c0;
    if (c0 >= free0 && c1 <= free1) return;
    const k = span > 0 ? Math.max(free1 - free0, 0) / span : 0;
    const from = (c0 + c1) / 2;
    spots.forEach((_, i) => put(i, mid + (Math.min(k, 1)) * (at(i) - from)));
  };
  axis(room.x0, room.x1, i => spots[i].x, i => laid[i].w / 2, (i, v) => { spots[i].x = v; });
  axis(room.y0, room.y1, i => spots[i].y, i => laid[i].h / 2, (i, v) => { spots[i].y = v; });
}

let vp: Viewport | null = null;

export function initBoardActions(viewport: Viewport) {
  vp = viewport;
  // The first change after a Save: there is something to save again.
  bus.on('board', () => { if (saveReadyAt && isDirty()) resetSave(); });
}

// ---------------------------------------------------------------------------
// Save, and the cooldown in front of it
// ---------------------------------------------------------------------------

// Save cooldown: the button shows time-since-save instead of allowing repeats,
// until the board changes. Autosave is unaffected; only the manual button is rate-limited.
const SAVE_COOLDOWN_MS = 30_000;
let saveReadyAt = 0;
let saveTick = 0;
let saving = false;

export async function saveWithCooldown() {
  if (saving || saveReadyAt > Date.now()) return;
  saving = true;
  paintSave();
  let ok = false;
  try {
    ok = await saveBoard();
  } catch (err) {
    console.warn('[mbrd] save failed', err);
    ok = false;
  } finally {
    saving = false;
  }
  // Changed again while the save was finishing: no wait either.
  if (!ok || isDirty()) { paintSave(); return; }
  saveReadyAt = Date.now() + SAVE_COOLDOWN_MS;
  clearInterval(saveTick);
  saveTick = setInterval(paintSave, 1000);
  paintSave();
}

export function resetSave() {
  saveReadyAt = 0;
  clearInterval(saveTick);
  saveTick = 0;
  paintSave();
}

/** Rename a panel button and leave its icon (buildButtons() in ui/panel.ts). */
function relabel(btn: HTMLElement, text: string) {
  (btn.querySelector('.btn-label') ?? btn).textContent = text;
}

function paintSave() {
  const btn = document.querySelector<HTMLButtonElement>('[data-cmd="save"]');
  if (!btn) return;
  if (saving) {
    btn.disabled = true;
    relabel(btn, 'Saving…');
    return;
  }
  const left = Math.ceil((saveReadyAt - Date.now()) / 1000);
  if (left <= 0) {
    clearInterval(saveTick);
    saveTick = 0;
    btn.disabled = false;
    relabel(btn, 'Save');
    btn.removeAttribute('title');
    return;
  }
  btn.disabled = true;
  // Count up: "how stale" is more useful than "how long until enabled".
  relabel(btn, `Saved ${SAVE_COOLDOWN_MS / 1000 - left}s ago`);
  btn.title = 'Everything is already written. Edits keep saving on their own.';
}

// ---------------------------------------------------------------------------
// Clear everything - the countdown in front of the dialog
// ---------------------------------------------------------------------------

// Three presses before the dialog opens; 10s idle resets the count.
const CLEAR_PRESSES = 3;
const CLEAR_IDLE_MS = 10000;

let clearLeft = 0;
let clearTimer = 0;

export function armClear() {
  if (clearLeft > 0) clearLeft -= 1;
  else clearLeft = CLEAR_PRESSES;

  clearTimeout(clearTimer);
  if (clearLeft <= 0) {
    resetClear();
    return leaveHosting(clearAllData);
  }
  clearTimer = setTimeout(resetClear, CLEAR_IDLE_MS);
  paintClear();
  return undefined;
}

function resetClear() {
  clearLeft = 0;
  clearTimeout(clearTimer);
  clearTimer = 0;
  paintClear();
}

function paintClear() {
  const btn = document.querySelector<HTMLButtonElement>('[data-cmd="clear-data"]');
  if (!btn) return;
  if (clearLeft <= 0) {
    relabel(btn, 'Clear everything');
    btn.removeAttribute('title');
    delete btn.dataset.arming;
    return;
  }
  relabel(btn, `Press ${clearLeft} more time${clearLeft === 1 ? '' : 's'}`);
  btn.title = 'Then it will ask, and then it will wipe this browser’s copy.';
  btn.dataset.arming = '';
}

// ---------------------------------------------------------------------------
// Size, scale, and putting the board back together
// ---------------------------------------------------------------------------

/**
 * Close a fence around what is in it, in one undo step. Contents are driven:
 * membership is measured from the edges. Applied twice, because the name
 * plate's height follows the fence's new width.
 */
export function fitFence(id: string) {
  const fence = byId(id);
  if (!fence || !isFence(fence)) return;
  if (isLocked(fence)) { toast('That fence is anchored'); return; }
  const inside = fenceFollowers([id]).map(byId).filter((it): it is Item => !!it);
  const box = fenceBox(null, itemBounds(inside), baseStep());
  if (!box) { toast('There is nothing in that fence to fit'); return; }
  const before = snapshotGeom([id]);
  applyGeom([{ id, ...box }]);
  const plate = barHeight(id);
  // World y points up, so the extra height all goes above and nothing moves.
  if (plate > 0) applyGeom([{ id, x: box.x, y: box.y + plate / 2, w: box.w, h: box.h + plate }]);
  if (!commitGeom('Fit fence', before, [id, ...inside.map(it => it.id)])) {
    toast('That fence already fits');
  }
}

// Reset selected items to their born-at size (measureSize, not pixel dims).
// Centres and rotations are kept. Async because it reads bytes for aspect.
// A fence's own size is the one its contents give it - see fitFence().
export async function resetSize() {
  for (const f of board.items.filter(i => selection.has(i.id) && isFence(i) && !isLocked(i))) fitFence(f.id);
  // Locked items must not move.
  const items = board.items.filter(i => selection.has(i.id) && !isFence(i) && !isLocked(i));
  if (!items.length) return;

  const step = baseStep();
  const sized = await Promise.all(items.map(async it => {
    const blob = getAsset(it.asset?.hash)?.blob;
    // SAFETY: measureSize() reads the type and bytes. Its one name read, in isSvgImage(), goes
    // through extOf(), which takes the absent name of a Blob as ''.
    const size = blob
      ? await measureSize(it.type, blob as File).catch(() => defaultSize(it.type))
      : defaultSize(it.type);
    // A photograph's born-at size is its picture's; its card's may be a print's.
    const card = isPicture(it) ? cardRatio(it) : null;
    let { w, h } = card ? pictureBox(size, card) : size;
    w = Math.round(w);
    h = Math.round(h);
    // A note's floor is its own text, at the proposed width.
    if (it.type === 'note') h = Math.max(h, noteFloor(it.id, w));
    const own = board.settings.snap ? latticeBox({ ...it, w, h }, step) : { w, h };
    return { id: it.id, w: own.w, h: own.h };
  }));

  // By id: a card may have been deleted while the files were read.
  const sizes = new Map(sized.map(s => [s.id, s]));
  const before = snapshotGeom(items.map(i => i.id));
  if (!before.length) return;
  const after = before.map(g => ({ ...g, ...sizes.get(g.id) }));
  // Tested before applying, so no empty undo step; said, so it does not look broken.
  if (before.every((g, i) => g.w === after[i].w && g.h === after[i].h)) {
    toast(before.length === 1 ? 'That is already its own size' : 'Those are already their own size');
    return;
  }
  applyGeom(after);
  commitGeom(before.length === 1 ? 'Reset size' : `Reset ${before.length} sizes`,
    before, before.map(g => g.id));
}

/** The board-wide Fill switch: a picture on the grid crops to its cells or fits inside. Changes no box. */
export function setMediaFit(fill: boolean) {
  const prev = board.mediaFit;
  const next = fill ? 'cover' : 'contain';
  if (prev === next) return;
  commit(fill ? 'Fill grid cells' : 'Fit in grid cells',
    () => setSetting('mediaFit', next), () => setSetting('mediaFit', prev));
}

/** Set the board's scale from the real width of one item. Always width, so the question keeps one shape. */
export async function scaleFromItem() {
  if (selection.size !== 1) {
    toast('Select one item whose real width you know');
    return;
  }
  const it = byId([...selection][0]);
  if (!it) return;
  const { scale, units } = board.settings;
  const unit = units === 'imperial' ? 'inches' : 'centimetres';
  const answer = await ask({
    title: 'How wide is it really?',
    body: `Right now “${it.name || 'this item'}” measures ` +
      `${formatLength(it.w, scale, units)}. Say what it is in real life, in ${unit}, ` +
      'and the whole board is measured from it.',
    field: { value: '', placeholder: units === 'imperial' ? 'e.g. 31.5' : 'e.g. 80' },
    cancel: 'Cancel',
    go: 'Set the scale',
  });
  if (answer === 'cancel' || answer == null) return;
  const said = parseFloat(answer.replace(',', '.'));
  if (!(said > 0)) { toast('That is not a width', 'error'); return; }
  const mm = said * (units === 'imperial' ? MM_PER_INCH : 10);
  setSetting('scale', scaleFrom(it.w, mm));
  toast(`Measured from ${it.name || 'that item'}`);
}

/** The repair path: rebuild the live board, keeping its state and history. */
export function reloadBoard() {
  flushNoteEdit();
  recheckBoardGeometry();
  forgetLookInk();
  resetModels();
  resetItems();
  // The 'items' emit below keeps a stored route while its ends have not moved.
  resetWeb();
  syncBoardMode();
  bus.emit('items');
  bus.emit('selection');
  bus.emit('settings', 'reload');
  repaintGround(vp!);
  vp!.apply();
  toast('Board reloaded');
  // Last, and not awaited: it reads pictures back off the disk.
  void conformAll(true);
}

/**
 * Start the page over: the refresh an installed phone app does not have. The
 * undo history goes with it, unlike reloadBoard().
 *
 * Autosave first (a reload does not run its debounce), and a failed save asks
 * before going. `quiet` is the update's reload (ui/web-update.ts): a failed
 * save there asks nothing and goes nowhere.
 */
export async function restartApp({ quiet = false }: { quiet?: boolean } = {}): Promise<boolean> {
  flushNoteEdit();
  await flushEditor();
  // A rejection is a failed autosave too, and gets the same dialog.
  const stored = await autosave().catch(err => {
    console.warn('[mbrd] autosave failed before restart', err);
    return false;
  });
  if (!stored && quiet) return false;
  if (!stored) {
    const answer = await ask({
      title: 'Restart anyway?',
      body: 'This board could not be stored in this browser, so reloading the '
        + 'page would come back to the last snapshot that was. Export it to a '
        + 'file first if you want to keep what is on screen.',
      keep: board.items.length ? 'Export first' : '',
      cancel: 'Cancel',
      go: 'Restart anyway',
    });
    if (answer === 'cancel') return false;
    if (answer === 'keep') return (await exportBoard()) ? restartApp() : false;
  }
  // A reload in a page, a process relaunch in the shell.
  platform.relaunch();
  return true;
}

// ---------------------------------------------------------------------------
// Rearrange
// ---------------------------------------------------------------------------

/**
 * A card staying put, as arrange() reads one: the box a turned card covers.
 * `step` is the lattice, or 0. Obstacles are measured on it too, or snapping a
 * result afterwards could round it back into an overlap.
 */
function obstacleBox(item: Item, step: number): Obstacle {
  const box = step > 0 ? latticeBox(item, step) : item;
  const { hw, hh } = rotatedExtents({ ...box, rot: item.rot });
  return { x: box.x, y: box.y, w: 2 * hw, h: 2 * hh };
}

/**
 * The toast's Undo for a move, sliding the cards back the way they came as
 * the Undo command does. history.ts builds the button but may not reach
 * canvas/, so the slide is wrapped round it here.
 */
function slidUndo(ids: readonly string[]) {
  const action = undoAction();
  if (!action) return undefined;
  return {
    ...action,
    run: () => {
      const seen = seenPlaces(ids);
      action.run();
      slideFrom(seen, travelMs());
    },
  };
}

/**
 * The title card, if Rearrange is to keep every card below it. The setting is
 * 'on', 'off' or 'auto', which follows the title card's anchor. Desktop only.
 */
export function titleAbove(): Item | null {
  if (board.layoutMode === 'mobile' || board.titleHidden) return null;
  const title = byId(TITLE_ID);
  if (!title || title.type !== 'title') return null;
  const want = board.settings.belowTitle;
  const on = want === 'on' || (want !== 'off' && isLocked(title));
  return on ? title : null;
}

/** Whether Rearrange keeps cards below the title card - the setting's checkbox. */
export const keepsBelowTitle = () => !!titleAbove();

/**
 * Take down, card by card, what a Free layout leaves above `limit` (world y runs
 * up). Moving it as a block (blockUnder()) would carry the whole board off.
 */
function keepBelow(laid: Item[], spots: Point[], limit: number) {
  spots.forEach((p, k) => {
    const over = p.y + rotatedExtents(laid[k]).hh - limit;
    if (over > 0) p.y -= over;
  });
  return spots;
}

/**
 * rearrange(), once what the cards go by has been read off their pictures: at
 * once when it is all on them already, else a promise.
 */
export function arrangeCards(items: Item[], options: RearrangeOptions = {}): Promise<void> | void {
  const reading = readFacts(items, options.by ?? arrangedBy());
  if (!reading) { rearrange(items, options); return; }
  // By id: a card may have gone meanwhile, or the whole board.
  const ids = new Set(items.map(it => it.id));
  return reading.then(() => rearrange(board.items.filter(it => ids.has(it.id)), options));
}

/**
 * Lay `items` out again. A subset relays about its own centre (not the
 * origin) and the view stays put. Options: name and by (layout override),
 * center, within (fence to lay out inside, at its own size), label.
 */
export function rearrange(items: Item[], options: RearrangeOptions = {}) {
  if (!items.length) return;
  const whole = items.length === board.items.filter(it => it.type !== 'tv').length;
  const mobile = board.layoutMode === 'mobile';

  // A stuck note is not laid out: it rides its host and keeps its place on it.
  const riders = items.filter(isRider);
  // A fenced card rides its fence the same way, so membership (measured, not
  // stored) survives. Only a fence that is itself in this set carries. Read
  // before anything moves: fenceOf() measures live geometry.
  const parentOf = new Map(items.map(it => [it.id, fenceOf(it)?.id ?? null]));
  const inSet = new Set(items.map(it => it.id));
  // Not on mobile, whose packer needs every card in its list. Anchored cards
  // too: a fence that moves carries everything in it.
  const carried = mobile ? [] : items.filter(it => {
    const parent = parentOf.get(it.id);
    return !isRider(it) && parent != null && inSet.has(parent);
  });
  const carriedIds = new Set(carried.map(it => it.id));
  // Locked cards, the TV and a title the layout keeps below (titleAbove()) stay put.
  // Excluded here, not by the callers, so `whole` still reads off the full list.
  const title = options.within ? null : titleAbove();
  const stays = (it: Item) => isLocked(it) || it.type === 'tv' || it.id === title?.id;
  const free = items.filter(it => !isRider(it) && !stays(it) && !carriedIds.has(it.id));
  const beforeAll = snapshotGeom(items.map(i => i.id));
  // Read before anything moves, for the slide below.
  const seen = seenPlaces(items.map(i => i.id));
  if (!free.length) return;

  // What the layout keeps off: cards standing still, or carried by a fence that
  // is. An anchored card in a fence that moves goes with the fence.
  const held = new Set(board.items.filter(it => stays(it) && !carriedIds.has(it.id)).map(it => it.id));
  for (let grew = true; grew;) {
    grew = false;
    for (const it of carried) {
      const parent = parentOf.get(it.id);
      if (held.has(it.id) || !parent || !held.has(parent)) continue;
      held.add(it.id);
      grew = true;
    }
  }
  // A fence around what is being laid out is the room, not an obstacle.
  const around = new Set<string>();
  for (const it of items) {
    for (let f = fenceOf(it); f && !around.has(f.id); f = fenceOf(f)) around.add(f.id);
  }
  // Riders are never obstacles: a note sits on its host, so counting one would
  // wall off the card it is stuck to with a box that is already inside it.
  const anchored = board.items.filter(it =>
    held.has(it.id) && !isRider(it) && !around.has(it.id));

  const host = options.within ? byId(options.within) : null;
  const room = host && isFence(host) ? fenceRoom(host) : null;
  const at = room ? { x: (room.x0 + room.x1) / 2, y: (room.y0 + room.y1) / 2 }
    : options.center ?? (whole ? { x: 0, y: 0 } : middleOf(free));
  const before = snapshotGeom(free.map(i => i.id));
  const { name, by } = splitArrangement(options.name || board.arrangement,
    options.by ?? (options.name || mobile ? '' : arrangedBy()));
  // The shuffle changes who gets which slot and the seed where the slots are,
  // so a second press does something. Cards that go by something keep the
  // board's own order, which settles their ties.
  const order = free.map((_, i) => i);
  if (!by) shuffle(order);

  // On a snapped board sizes go to the lattice too, before the layout, which
  // sizes slots from w and h. Sizes only: latticeBox()'s position is the old one.
  const step = baseStep();
  const snapDesktop = board.settings.snap && !mobile;
  // A fence keeps its size: rounding could drop a card near its edge out of it.
  const sized = snapDesktop
    ? free.map(it => {
        if (isFence(it)) return { w: it.w, h: it.h };
        const b = latticeBox(it, step);
        return { w: b.w, h: b.h };
      })
    : null;
  const laid = order.map(i => (sized ? { ...free[i], ...sized[i] } : free[i]));
  const seed = (Math.random() * 0xffffffff) >>> 0;

  let placed: Item[];
  if (mobile) {
    // A column: the arrangement only orders the cards, so `free`, not the shuffled `laid`.
    placed = mobileOrder(free, { name: board.arrangement, seed });
    const moving = new Set(free.map(item => item.id));
    // Riders are not obstacles - they overlap their host and would wall it off.
    const obstacles = whole ? [] : board.items.filter(item =>
      !moving.has(item.id) && !isRider(item) && !held.has(item.id));
    // Blockers hold their cells and the pack flows round them; obstacles set the
    // first row it may use (packMobileGrid()). Sizes are kept as they show, never
    // rebuilt from meta.presnap.
    placed = placeMobileItems(placed, obstacles, { preserveSize: true, blockers: anchored });
  } else {
    // Hung under the title as one block (blockUnder()); Free keeps it an obstacle.
    const block = !!title && name !== 'free';
    const avoid = block ? anchored.filter(item => item.id !== title.id) : anchored;
    const lay = (dx: number, dy: number) => arrange(laid, {
      name,
      by,
      center: { x: at.x + dx, y: at.y + dy },
      spacing: board.settings.spacing,
      // Whole cells, so the snap below cannot round two cards into an overlap.
      cellStep: snapDesktop ? step : 0,
      seed,
      obstacles: avoid.map(item => obstacleBox(item, snapDesktop ? step : 0)),
      width: room ? room.x1 - room.x0 : undefined,
      flatTop: block,
    });
    let spots = lay(0, 0);
    if (room) squeezeInto(laid, spots, room);
    if (title) {
      // One grid step under the title card's foot: close enough to read as the
      // title's, and on the lattice the snap below rounds to.
      const foot = title.y - rotatedExtents(title).hh;
      spots = block
        ? blockUnder(laid, spots, title.x, foot - step, lay)
        : keepBelow(laid, spots, foot - board.settings.spacing);
    }
    placed = laid.map((item, slot) => ({
      ...item,
      x: spots[slot].x,
      y: spots[slot].y,
    }));
  }
  // Undo the shuffle: each spot goes to the item that was in that slot.
  const target: Item[] = new Array(free.length);
  if (mobile) {
    const byItem = new Map(placed.map(item => [item.id, item]));
    // placeMobileItems() answers for every item it was handed.
    free.forEach((item, i) => { target[i] = byItem.get(item.id)!; });
  } else {
    order.forEach((itemIndex, slot) => { target[itemIndex] = placed[slot]; });
  }
  applyGeom(before.map((g, i) => {
    const memo = target[i].meta?.presnap;
    // The intersection: latticeBox() below wants x and y, which GeomPatch leaves optional.
    const at: GeomPatch & { x: number, y: number } = { ...g, x: target[i].x, y: target[i].y };
    // Mobile carries size and memo too. applyGeom() keeps the memo when `presnap`
    // is absent and forgets it when null.
    if (mobile) {
      at.w = target[i].w;
      at.h = target[i].h;
      at.rot = target[i].rot;
      at.presnap = isRecord(memo) ? { ...memo } : null;
    }
    if (!sized) return at;
    // Again, now for the position. A fence takes that and declines the size.
    const box = latticeBox({ ...at, ...sized[i] }, step);
    return isFence(free[i])
      ? { ...at, x: box.x, y: box.y }
      : { ...at, ...box };
  }));

  // Carry fenced cards by their fence's translation, in passes so a fence inside
  // a fence moves before its own contents.
  if (carried.length) {
    const beforeById = new Map(beforeAll.map(g => [g.id, g]));
    const pending = new Set(carriedIds);
    for (let grew = true; grew && pending.size;) {
      grew = false;
      for (const it of carried) {
        if (!pending.has(it.id)) continue;
        // Non-null by the filter that built `carried`.
        const fenceId = parentOf.get(it.id)!;
        if (pending.has(fenceId)) continue;        // its fence has not moved yet
        const src = beforeById.get(fenceId);
        const now = byId(fenceId);
        const was = beforeById.get(it.id);
        if (src && now && was) {
          applyGeom([{ id: it.id, x: was.x + (now.x - src.x), y: was.y + (now.y - src.y) }]);
        }
        pending.delete(it.id);
        grew = true;
      }
    }
  }

  carryRiders(riders, beforeAll);

  // Declared so the history strip can replay it under another arrangement
  // (registerLayoutOps() in commands.ts). Not inside a fence: the op carries no
  // `within`. Below, only the free items are driven: riders and fenced cards
  // were carried and must not look for a new host.
  if (!options.within) {
    declareOp('arrange', {
      ids: items.map(i => i.id),
      name,
      by,
    });
  }
  const done = commitGeom(options.label || (whole ? 'Rearrange' : `Rearrange ${items.length} items`),
    beforeAll, free.map(g => g.id), mobile ? { preservePresnap: true } : {});
  if (done) toast(`Rearranged ${free.length} item${free.length === 1 ? '' : 's'}`, '', slidUndo(items.map(i => i.id)));
  slideFrom(seen, travelMs());
  // A whole-board layout rebuilds about the origin, so the view follows. Not for
  // Free, whose shake a flight would hide.
  if (whole && (mobile || board.arrangement !== 'free')) vp!.fit(board.items, 80, travelMs());
}

// ---------------------------------------------------------------------------
// Nudge
// ---------------------------------------------------------------------------

/** Most clearance a nudge leaves between cards. Spacing is a layout's rule,
 *  and a wide one would turn a nudge into a spread. */
const NUDGE_GAP_MAX = 24;

/** Closer than this to an edge is on it: float noise from the lattice. */
const EDGE = 0.01;

type Walls = (Box & { fixed: true })[];

/** Four boxes round a region, for its cards to be pushed back off. The gap is
 *  given back, so a card may still lie right at the edge. Too thick to be put past. */
function wallsOf({ x0, y0, x1, y1 }: Bounds, gap: number): Walls {
  const T = 1e6, x = (x0 + x1) / 2, y = (y0 + y1) / 2, out = T / 2 + gap;
  const wall = (cx: number, cy: number): Walls[number] => ({ x: cx, y: cy, w: T, h: T, fixed: true });
  return [wall(x0 - out, y), wall(x1 + out, y), wall(x, y0 - out), wall(x, y1 + out)];
}

/**
 * Push overlapping cards apart by as little as it takes. Riders and locks behave
 * as in rearrange(). A fence stays where it is if it can: it moves only off an
 * anchored card or another fence, and loose cards make way for it. Innermost
 * fence first, each growing only when its cards have no room left in it (never
 * shrinking, never if locked) before its parent clears it. `scope` narrows what may move: a selection, or everything inside
 * one fence.
 */
export function nudgeBoard(scope: { ids?: string[], fence?: string } = {}) {
  if (board.layoutMode === 'mobile') { toast('The feed never overlaps'); return; }
  const items = board.items.filter(it => it.type !== 'ghost' && it.type !== 'tv' && !isRider(it));
  const where = scope.fence ? 'in this fence' : scope.ids ? 'here' : 'on this board';
  if (items.length < 2) { toast(`Nothing ${where} overlaps`); return; }
  const inScope = scope.fence ? new Set(fenceFollowers([scope.fence]))
    : scope.ids ? new Set(scope.ids) : null;
  const movable = (it: Item) => !inScope || inScope.has(it.id);
  const step = baseStep();
  const snap = !!board.settings.snap;
  const gap = snap ? 0 : Math.min(board.settings.spacing, NUDGE_GAP_MAX);

  // Read once, before anything moves - fenceOf() measures live geometry.
  const parentOf = new Map(items.map(it => [it.id, fenceOf(it)?.id ?? null]));
  const groups = new Map<string | null, Item[]>();
  for (const it of items) {
    const p = parentOf.get(it.id) ?? null;
    (groups.get(p) || groups.set(p, []).get(p)!).push(it);
  }
  const depth = (id: string | null): number => {
    let d = 0;
    for (let at = id; at; at = parentOf.get(at) ?? null) d++;
    return d;
  };
  // Live boxes; a fence's move carries its contents, so they stay solved.
  const box = new Map(items.map(it => [it.id, { x: it.x, y: it.y, w: it.w, h: it.h, rot: it.rot }]));
  const carry = (id: string, dx: number, dy: number) => {
    for (const child of groups.get(id) || []) {
      const b = box.get(child.id)!;
      b.x += dx; b.y += dy;
      if (isFence(child)) carry(child.id, dx, dy);
    }
  };
  const solveBox = (it: Item) => {
    const b = box.get(it.id)!;
    const room = snap ? latticeBox(b, step) : b;
    const { hw, hh } = rotatedExtents({ ...room, rot: b.rot });
    // Solved at the lattice box; the card takes the same move.
    return { x: room.x, y: room.y, w: 2 * hw, h: 2 * hh, fixed: isLocked(it) || !movable(it) };
  };
  const push = (members: Item[], holdFences: boolean, walls: Walls) => {
    const boxes = members.map(it => {
      const b = solveBox(it);
      return { ...b, fixed: b.fixed || (holdFences && isFence(it)) };
    });
    const out = nudgeApart([...boxes, ...walls], { gap, step: snap ? step : 0 });
    members.forEach((it, k) => {
      const dx = out[k].x - boxes[k].x, dy = out[k].y - boxes[k].y;
      if (!dx && !dy) return;
      const b = box.get(it.id)!;
      b.x += dx; b.y += dy;
      if (isFence(it)) carry(it.id, dx, dy);
    });
  };
  // The fences first, off what cannot move and off each other; then they hold
  // still and the loose cards make way for them.
  const solve = (members: Item[], walls: Walls = []) => {
    if (members.some(isFence)) push(members.filter(it => isFence(it) || isLocked(it) || !movable(it)), false, walls);
    push(members, true, walls);
  };
  const moved = (it: Item) => {
    const b = box.get(it.id)!;
    return b.x !== it.x || b.y !== it.y || b.w !== it.w || b.h !== it.h;
  };

  /** The edges of `f` a card was just pushed over, and how far. Not one it hung
   *  over to begin with, or a star on the corner would stretch the fence. */
  const spill = (members: Item[], f: Bounds): Partial<Bounds> => {
    const out: Partial<Bounds> = {};
    for (const it of members.filter(moved)) {
      const was = itemBounds([it])!, now = itemBounds([box.get(it.id)!])!;
      for (const k of ['x0', 'y0'] as const) if (now[k] < f[k] - EDGE && was[k] >= f[k] - EDGE) out[k] = Math.min(out[k] ?? Infinity, now[k] - gap);
      for (const k of ['x1', 'y1'] as const) if (now[k] > f[k] + EDGE && was[k] <= f[k] + EDGE) out[k] = Math.max(out[k] ?? -Infinity, now[k] + gap);
    }
    return out;
  };

  const fences = [...groups.keys()].filter((id): id is string => id !== null)
    .sort((a, b) => depth(b) - depth(a));
  for (const id of fences) {
    const members = groups.get(id)!;
    // A fence with nothing in scope is left exactly as it is, size and all.
    if (!members.some(movable)) continue;
    const f = box.get(id)!, edge = itemBounds([f])!;
    const save = () => new Map([...box].map(([k, b]) => [k, { ...b }]));
    const load = (from: typeof box) => { for (const [k, b] of from) Object.assign(box.get(k)!, b); };
    const start = save();
    solve(members);
    let over = spill(members, edge);
    // Pushed over the edge: again between walls, for room inside, before the fence grows.
    if (Object.keys(over).length) {
      const open = save();
      load(start);
      solve(members, wallsOf(itemBounds([f, ...members.map(m => box.get(m.id)!)])!, gap));
      if (Object.keys(spill(members, edge)).length) load(open); else over = {};
    }
    if (!isLocked(byId(id))) {
      const { x0, y0, x1, y1 } = { ...edge, ...over };
      // Room for the name above a card pushed out at the top, in whole cells on the grid.
      const plate = over.y1 === undefined ? 0 : snap ? Math.ceil(barHeight(id) / step) * step : barHeight(id);
      if (Object.keys(over).length) Object.assign(f, { x: (x0 + x1) / 2, y: (y0 + y1 + plate) / 2, w: x1 - x0, h: y1 - y0 + plate });
    }
    // Pushed right out, a card is a loose one, and clears the fence with the others outside.
    const gone = members.filter(m => moved(m) && !pointInItem(box.get(m.id)!.x, box.get(m.id)!.y, f));
    if (gone.length) {
      groups.set(id, members.filter(m => !gone.includes(m)));
      groups.get(parentOf.get(id) ?? null)!.push(...gone);
    }
  }
  const top = groups.get(null) || [];
  if (top.some(movable)) solve(top);

  const changed = items.filter(moved);
  if (!changed.length) { toast(`Nothing ${where} overlaps`); return; }
  const riders = board.items.filter(isRider);
  const before = snapshotGeom([...changed, ...riders].map(it => it.id));
  const seen = seenPlaces(before.map(g => g.id));
  applyGeom(changed.map(it => {
    const b = box.get(it.id)!;
    return { id: it.id, x: b.x, y: b.y, w: b.w, h: b.h };
  }));
  carryRiders(riders, before);
  const label = scope.fence ? 'Nudge fence' : scope.ids ? 'Nudge selection' : 'Nudge board';
  const done = commitGeom(label, before, changed.map(it => it.id));
  if (done) toast(`Nudged ${changed.length} item${changed.length === 1 ? '' : 's'} apart`, '', slidUndo(before.map(g => g.id)));
  slideFrom(seen, travelMs());
}

/**
 * Stuck notes follow their hosts, which have moved, at the offset they had:
 * `before` holds the hosts' old places. In passes, so a note on a note waits.
 */
function carryRiders(riders: Item[], before: ReturnType<typeof snapshotGeom>) {
  const beforeById = new Map(before.map(g => [g.id, g]));
  const pending = new Set(riders.map(r => r.id));
  for (let grew = true; grew && pending.size;) {
    grew = false;
    for (const note of riders) {
      if (!pending.has(note.id)) continue;
      const host = stuckTo(note);
      if (!host) { pending.delete(note.id); continue; }
      if (pending.has(host.id)) continue;
      const pos = stuckPlacement(note, beforeById.get(host.id) || host, host);
      applyGeom([{ id: note.id, x: pos.x, y: pos.y }]);
      pending.delete(note.id);
      grew = true;
    }
  }
}

/** The centre of what a set of items covers. */
function middleOf(items: Item[]) {
  // The caller has returned on an empty list, the one case itemBounds() answers null.
  const b = itemBounds(items)!;
  return { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
}
