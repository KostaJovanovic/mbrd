// Drawer: deleted items as cards on a shelf, built with buildItem(). Three per
// shelf, a stuck pile as one slot, returned by drag. Cards mount lazily as they
// scroll into view. Draws items from a file somebody else wrote: no innerHTML.

import {
  board, bus, selection, removeItems, restoreItems, emptyTrash, select,
  canEmpty, seeBinned, together, unseenBinned, whoAmI, restoreTitleCard, isTitleHidden, titleCardShape, clipHomeId, stuckHostId, isKeepsake, baseStep,
} from '../state.ts';
import { arrange } from '../arrange/arrangements.ts';
import { capturePointerSafely, formatBytes, div, el, icon, markClosed, readToken, wasClosed } from '../util.ts';
import { buildItem, restingTilt, kindName } from '../canvas/item-dom.ts';
import { releaseCardContent, screenBoxOf } from '../canvas/items.ts';
import { baseMs, fastMs, travelMs } from '../canvas/viewport.ts';
import { startEdgePan } from '../canvas/edge-pan.ts';
import { noteWords } from '../canvas/note-model.ts';
import { toast } from '../notify.ts';
import { quality, onQuality } from '../quality.ts';
import { ask } from './dialog.ts';
import { showSheet, hideSheet } from './sheet.ts';
import type { Viewport } from '../canvas/viewport.ts';
import type { Item, TrashEntry } from '../board-model.ts';
import { shownName } from '../board-model.ts';

/** How many cards to a shelf. See the header: dealt, not reflowed. */
const PER_SHELF = 3;

/** A card's box on a shelf, screen px: three fit a 320px window after padding and gaps. */
const SLOT_W = 84;
const SLOT_H = 90;

/** The same, for the copy that follows the pointer - larger, because it is one. */
const GHOST_W = 132;
const GHOST_H = 132;

/** A world-space box in the sense the CSS uses: left, top and a size. */
type Box = { l: number, t: number, w: number, h: number };

/**
 * What a pile takes up, in CSS coordinates (world y points up, so negated).
 * Every item's box: a sticker on a corner hangs half off its host.
 */
function pileBox(pile: Pile): Box {
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
  for (const { item } of pile) {
    l = Math.min(l, item.x - item.w / 2);
    r = Math.max(r, item.x + item.w / 2);
    t = Math.min(t, -item.y - item.h / 2);
    b = Math.max(b, -item.y + item.h / 2);
  }
  return { l, t, w: Math.max(1, r - l), h: Math.max(1, b - t) };
}

/**
 * Size a stage to hold one pile. The pile is scaled, not resized, or a caption
 * and a note's font would clip instead of shrinking. Written mounted or not, so
 * shelves do not jump.
 */
function standPile(stage: HTMLElement, box: Box, boxW: number, boxH: number) {
  const k = Math.min(boxW / box.w, boxH / box.h);
  stage.style.width = (box.w * k).toFixed(1) + 'px';
  stage.style.height = (box.h * k).toFixed(1) + 'px';
  stage.style.setProperty('--pile-w', box.w.toFixed(1) + 'px');
  stage.style.setProperty('--pile-h', box.h.toFixed(1) + 'px');
  stage.style.setProperty('--card-k', k.toFixed(4));
}

/** placeBox() (canvas/items.ts) with the pile's corner subtracted, `--half-*` included. */
function placeInPile(el: HTMLElement, item: Item, box: Box) {
  el.style.left = (item.x - item.w / 2 - box.l).toFixed(2) + 'px';
  el.style.top = (-item.y - item.h / 2 - box.t).toFixed(2) + 'px';
  el.style.width = item.w.toFixed(2) + 'px';
  el.style.height = item.h.toFixed(2) + 'px';
  el.style.setProperty('--half-min', (Math.min(item.w, item.h) / 2).toFixed(2) + 'px');
  el.style.setProperty('--half-w', (item.w / 2).toFixed(2) + 'px');
  el.style.setProperty('--half-h', (item.h / 2).toFixed(2) + 'px');
  if (item.rot) el.style.transform = `rotate(${-item.rot}deg)`;
}

/** How far a press may wander and still be a click. */
const TAP_SLOP = 4;

let vp: Viewport | null = null;
/** The corner button. Static markup in index.html; null on a page without it. */
let button: HTMLElement | null = null;

/** The window element, or null when it is closed. */
let win: HTMLElement | null = null;
/** The scrolling region inside it. */
let body: HTMLElement | null = null;
/** Restore all and Empty, and the Special switch, repainted as the bin changes. */
let all: HTMLElement | null = null;
let specialBtn: HTMLButtonElement | null = null;
/** The window's name, which says which of the two shelves is on show. */
let titleEl: HTMLElement | null = null;
/** Special holds what cannot be thrown away (isKeepsake(), trash.ts). Session only. */
let special = false;

let ghost: HTMLElement | null = null;

/**
 * A host entry and everything stuck to it, host first then riders by
 * z-order (how the board stacks them). A pile of one is the ordinary case.
 */
type Pile = TrashEntry[];

/**
 * One pile's place on a shelf. `stage` is the box that holds the built cards and
 * keeps the slot's height whether or not any are in it - see mount().
 */
type Slot = { pile: Pile, el: HTMLElement, stage: HTMLElement, live: boolean };
let slots: Slot[] = [];

/** Which slots have scrolled in and are waiting for a frame to be built in. */
let pending: Slot[] = [];
let building = 0;
let watcher: IntersectionObserver | null = null;

export function initDrawer(viewport: Viewport) {
  vp = viewport;
  button = el('drawer-btn');
  if (!button) return;

  button.addEventListener('click', () => {
    // Two roles depending on selection: with one, this is delete-with-a-
    // picture-on-it; with none, it opens what's already been deleted.
    if (selection.size) {
      closeDrawer();
      removeItems([...selection]);
      return;
    }
    if (win) closeDrawer(); else openDrawer();
  });

  bus.on('board:load', () => { closeDrawer(); paintButton(); });
  bus.on('trash', () => { paintButton(); if (win) { paintHead(); fill(); } });
  bus.on('selection', paintButton);

  // Escape closes it, unless a modal <dialog> is open: that closes only after
  // this listener has run, and the key is its own.
  addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !win || e.defaultPrevented || wasClosed(e)) return;
    if (document.querySelector('dialog[open]')) return;
    markClosed(e);
    closeDrawer();
  });

  // A full bin drops its oldest to make room (TRASH_LIMIT in board-model.ts); say
  // so, since those entries are past getting back by any other means.
  bus.on('trash:evicted', n => toast(
    n === 1 ? 'Drawer full, so the oldest item was dropped' : `Drawer full, so the ${n} oldest items were dropped`));
  // And the warning before the first of those: the bin is exactly full.
  bus.on('trash:full', () => toast('Drawer full. The next delete drops the oldest item for good'));
  // Counts files only: notes and stickers had no bytes. See emptyTrash().
  bus.on('trash:purged', ({ items, bytes }) => toast(
    `Deleted ${items} ${items === 1 ? 'file' : 'files'} for good${bytes ? `, ${formatBytes(bytes)} freed` : ''}`));

  // Quality is read when the shelves are built, so rebuild.
  onQuality(() => { if (win) fill(); });

  paintButton();
}

// ---------------------------------------------------------------------------
// The window
// ---------------------------------------------------------------------------

function openDrawer() {
  if (win) return;
  win = div('drawer-window');
  win.id = 'drawer-window';
  win.setAttribute('role', 'dialog');
  win.setAttribute('aria-label', 'Drawer');

  const head = div('sheet-head');
  const title = div('sheet-title');

  specialBtn = document.createElement('button');
  specialBtn.type = 'button';
  specialBtn.className = 'drawer-special';
  specialBtn.textContent = 'Special';
  specialBtn.addEventListener('click', () => {
    special = !special;
    paintHead();
    fill();
    body?.scrollTo({ top: 0 });
  });

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'sheet-btn sheet-close';
  close.setAttribute('aria-label', 'Close the drawer');
  close.append(icon('i-close'));
  close.addEventListener('click', () => closeDrawer());

  head.append(title, specialBtn, close);
  titleEl = title;

  body = div('drawer-body');
  body.addEventListener('pointerdown', startDrag);
  body.addEventListener('keydown', restoreByKey);
  all = allRows();
  win.append(head, body, all);

  document.body.append(win);
  special = false;
  paintHead();
  fill();
  // Their names are on the shelves now, so the mark has done its work.
  seeBinned();
  button?.setAttribute('aria-expanded', 'true');
  showSheet(win);
}

export function closeDrawer() {
  if (!win) return;
  const node = win;
  win = null;
  body = null;
  all = null;
  specialBtn = null;
  titleEl = null;
  special = false;
  // Handed back here: the element stays in the document through the slide-out.
  clearShelves();
  hideSheet(node);
  button?.setAttribute('aria-expanded', 'false');
}

/** The two faces of the corner button, named so tests/icons.test.js reads both.
 *  With something selected the press deletes it, so the button says so. */
const DRAWER_FACE = 'i-drawer';
const DELETE_FACE = 'i-delete';

function paintButton() {
  if (!button) return;
  const entries = board.trash;
  button.classList.toggle('has-things', entries.length > 0);
  // Written only on a change: replacing it on every selection event would
  // restart the hover transition.
  const face = selection.size ? DELETE_FACE : DRAWER_FACE;
  if (button.dataset.face !== face) {
    button.dataset.face = face;
    button.replaceChildren(icon(face));
  }
  // The button's state is colour alone, so the name spells it out.
  // Somebody else threw out what this person added.
  const theirs = selection.size ? 0 : unseenBinned().length;
  button.classList.toggle('has-news', theirs > 0);
  const name = selection.size
    ? `Delete ${selection.size} selected ${selection.size === 1 ? 'item' : 'items'}`
    : entries.length
    ? `Drawer, ${entries.length} ${entries.length === 1 ? 'item' : 'items'}${theirs ? `, ${theirs} of yours put there by somebody else` : ''}`
    // Not "empty", which is also what the Empty button does.
    : 'Drawer, nothing in it';
  button.setAttribute('aria-label', name);
  button.title = name;
}

// ---------------------------------------------------------------------------
// The shelves
// ---------------------------------------------------------------------------

/** What the drawer is holding, either side of the switch. Keepsakes are absent
 *  from the shelves - there is exactly one place each of them is. */
const binned = () => board.trash.filter(t => !isKeepsake(t.item));
const keepsakes = () => board.trash.filter(t => isKeepsake(t.item));

/** How many things are in the Special half, the title card included. */
const specialCount = () => keepsakes().length + (isTitleHidden() ? 1 : 0);

/** The window's name, the switch, and the rows under the shelves. */
function paintHead() {
  // An empty Special shelf has no switch and cannot be on show.
  const n = specialCount();
  if (!n) special = false;
  if (titleEl) titleEl.textContent = special ? 'Special' : 'Drawer';
  win?.classList.toggle('is-special', special);
  if (specialBtn) {
    specialBtn.hidden = !n;
    specialBtn.classList.toggle('is-on', special);
    specialBtn.setAttribute('aria-pressed', String(special));
    specialBtn.title = special
      ? 'Back to what was thrown away'
      : `${n} ${n === 1 ? 'thing' : 'things'} kept for good`;
    specialBtn.setAttribute('aria-label', specialBtn.title);
  }
  if (all) all.hidden = special || !binned().length;
}

/** Build the body. Rebuilt whole: one entry leaving reshuffles every later shelf. */
function fill() {
  if (!body) return;
  clearShelves();
  body.replaceChildren();
  if (special) { fillSpecial(); return; }

  const entries = binned();

  if (!entries.length) {
    const none = div('drawer-none');
    none.textContent = 'Nothing thrown away yet.';
    body.append(none);
    return;
  }

  const stacked = piles(entries);
  for (let i = 0; i < stacked.length; i += PER_SHELF) {
    const shelf = div('drawer-shelf');
    for (const pile of stacked.slice(i, i + PER_SHELF)) {
      const slot = makeSlot(pile);
      slots.push(slot);
      shelf.append(slot.el);
    }
    body.append(shelf);
  }

  const hint = div('drawer-hint');
  hint.textContent = 'Drag a card back onto the board.';
  body.append(hint);

  watch();
}

/** Restore all and Empty, outside the scroller so both stay in reach. */
function allRows() {
  const rows = div('drawer-all btn-row');
  const restore = document.createElement('button');
  restore.type = 'button';
  restore.append(icon('i-restore'), 'Restore all');
  restore.addEventListener('click', () => land(binned().map(t => t.item.id), viewMiddle()));

  const empty = document.createElement('button');
  empty.type = 'button';
  empty.className = 'danger';
  empty.append(icon('i-delete'), 'Empty');
  empty.title = 'Throw it all out. The files go for good';
  empty.addEventListener('click', confirmEmpty);

  rows.append(restore, empty);
  return rows;
}

/** The Special shelf: the hidden title card, then the cleaning cards. Neither can be emptied. */
function fillSpecial() {
  if (!body) return;
  const kept = keepsakes();
  const titleGone = isTitleHidden();

  if (!kept.length && !titleGone) {
    const none = div('drawer-none');
    none.textContent = 'Nothing kept.';
    body.append(none);
    return;
  }

  const cells: HTMLElement[] = [];
  if (titleGone) {
    const slot = titleSlot();
    slots.push(slot);
    cells.push(slot.el);
  }
  for (const entry of kept) {
    const slot = makeSlot([entry]);
    slots.push(slot);
    cells.push(slot.el);
  }
  for (let i = 0; i < cells.length; i += PER_SHELF) {
    const shelf = div('drawer-shelf');
    shelf.append(...cells.slice(i, i + PER_SHELF));
    body.append(shelf);
  }

  watch();
}

/**
 * The title card's slot. It is hidden, not binned, so it has no entry:
 * `data-title` tells the drag and Enter to call restoreTitleCard().
 */
function titleSlot(): Slot {
  const slot = makeSlot([{ item: titleCardShape(), at: 0 }]);
  slot.el.dataset.title = '1';
  delete slot.el.dataset.id;
  slot.el.setAttribute('aria-label', 'Bring back the title card');
  return slot;
}

/**
 * Gather entries into the piles they were thrown away as: hosts first, in drawer
 * order, then each rider walked up its `stuckOf` chain. Step-capped, since a
 * file may hold a cycle. Riders are sorted by z: drawer order is not stacking order.
 */
function piles(entries: TrashEntry[]): Pile[] {
  const out: Pile[] = [];
  const home = new Map<string, Pile>();
  for (const entry of entries) {
    if (stuckHostId(entry.item)) continue;
    const pile = [entry];
    home.set(entry.item.id, pile);
    out.push(pile);
  }
  const at = new Map(entries.map(e => [e.item.id, e.item]));
  for (const entry of entries) {
    let on = stuckHostId(entry.item);
    if (!on) continue;
    for (let step = 0; on && !home.has(on) && step < entries.length; step++) {
      const host = at.get(on);
      on = host ? stuckHostId(host) : null;
    }
    // A chain leading to no slot still gets the entry a slot of its own.
    const pile = on ? home.get(on) : null;
    if (pile) pile.push(entry);
    else out.push([entry]);
  }
  // The host stays first: id, age and name read pile[0].
  for (const pile of out) {
    const riders = pile.splice(1).sort((a, b) => a.item.z - b.item.z);
    pile.push(...riders);
  }
  return out;
}

/** The owner's name, for a guest: an entry says only that it was the owner. */
let owner = '';
export const setOwnerName = (name: string) => { owner = name; };
export const ownerName = () => owner;

/** Who put it there, when that was somebody else. */
const binnerOf = (entry: TrashEntry) => ((entry.by ?? '') === whoAmI() ? '' : entry.name ?? (entry.by ? 'Somebody' : owner));

function makeSlot(pile: Pile): Slot {
  const entry = pile[0];
  const item = entry.item;
  const node = div('drawer-slot');
  node.dataset.id = item.id;
  // A frozen clip has one place to go, so a click restores it.
  const home = clipHomeId(item);
  if (home) node.dataset.home = home;
  node.title = home
    ? 'Click to put it back on its card'
    : 'Drag onto the board to put it back, or press Enter';
  node.tabIndex = 0;
  node.setAttribute('role', 'button');
  const riders = pile.length - 1;
  node.setAttribute('aria-label', riders
    ? `Restore ${label(item)}, with ${riders} ${riders === 1 ? 'thing' : 'things'} stuck to it`
    : `Restore ${label(item)}`);

  const stage = div('drawer-card');
  standPile(stage, pileBox(pile), SLOT_W, SLOT_H);

  const when = div('drawer-when');
  when.textContent = ago(entry.at);

  node.append(stage, when);
  const by = binnerOf(entry);
  if (by) {
    const who = div('drawer-who');
    who.textContent = who.title = by;
    node.append(who);
  }
  return { pile, el: node, stage, live: false };
}

/** Watch the slots against the window's scrolling body, not the viewport. */
function watch() {
  watcher?.disconnect();
  if (!body) return;
  // The same at every quality stop, or cards pop on the slowest device.
  const ahead = '220px';
  watcher = new IntersectionObserver(seen => {
    for (const e of seen) {
      const slot = slots.find(s => s.el === e.target);
      if (!slot) continue;
      if (e.isIntersecting) queue(slot);
      else { drop(slot); pending = pending.filter(p => p !== slot); }
    }
  }, { root: body, rootMargin: `${ahead} 0px` });
  for (const slot of slots) watcher.observe(slot.el);
}

/** Ask for a slot to be built, quality.build per frame at most. */
function queue(slot: Slot) {
  if (slot.live || pending.includes(slot)) return;
  pending.push(slot);
  if (building) return;
  building = requestAnimationFrame(drain);
}

function drain() {
  building = 0;
  for (let n = 0; n < quality.build && pending.length; n++) {
    // SAFETY: the loop only runs while `pending` has something in it.
    mount(pending.shift()!);
  }
  if (pending.length) building = requestAnimationFrame(drain);
}

function mount(slot: Slot) {
  if (slot.live) return;
  slot.live = true;
  slot.stage.replaceChildren(buildPile(slot.pile, pileBox(slot.pile)));
}

/** The cards in one wrapper that takes the pile's scale; the drag ghost clones it. */
function buildPile(pile: Pile, box: Box) {
  const wrap = div('drawer-pile');
  for (const { item } of pile) {
    const card = buildItem(item, restingTilt(item), false);
    placeInPile(card, item, box);
    if (!quality.motion) hush(card);
    wrap.append(card);
  }
  return wrap;
}

/** Hand a slot's card back: the node, and everything its contents hold on to. */
function drop(slot: Slot) {
  if (!slot.live) return;
  slot.live = false;
  releaseCardContent(slot.stage);
  slot.stage.replaceChildren();
}

function clearShelves() {
  watcher?.disconnect();
  watcher = null;
  cancelAnimationFrame(building);
  building = 0;
  pending = [];
  for (const slot of slots) drop(slot);
  slots = [];
}

/** Drop a card's media sources, so no decoder is allocated and only the poster shows. */
function hush(card: HTMLElement) {
  for (const m of card.querySelectorAll<HTMLMediaElement>('video, audio')) {
    m.pause();
    m.removeAttribute('src');
    m.load();
  }
}

/** What this card is called, for the slot's accessible name. */
function label(item: Item): string {
  if (item.type === 'link') {
    // `meta` is open, so url is whatever the file carried; String() is the
    // coercion textContent would do anyway.
    const url = item.meta?.url;
    return item.name || (url ? String(url) : '') || 'link';
  }
  if (shownName(item)) return shownName(item);
  if (item.type === 'note') return noteWords(item.meta).split('\n')[0] || 'Empty note';
  // A nameless item stands under what it is.
  return kindName(item);
}

/** Coarse and relative - the exact minute a thing was binned is never the question. */
function ago(at: number) {
  if (!at) return '';
  const secs = Math.max(0, (Date.now() - at) / 1000);
  if (secs < 60) return 'now';
  if (secs < 3600) return Math.floor(secs / 60) + 'm';
  if (secs < 86400) return Math.floor(secs / 3600) + 'h';
  return Math.floor(secs / 86400) + 'd';
}

// ---------------------------------------------------------------------------
// Emptying it
// ---------------------------------------------------------------------------

/** Emptying is the one control that destroys bytes, so it asks first. */
async function confirmEmpty() {
  // Keepsakes are neither counted nor emptied.
  const n = binned().filter(canEmpty).length;
  if (!n) { if (binned().length) toast('Only what you added yourself can be thrown out for good'); return; }
  const answer = await ask({
    title: 'Empty the drawer?',
    body: `${n < binned().length ? `Only what you added would go, ${n} of the ${binned().length} in here` : n === 1 ? 'The one thing in here would go' : `All ${n} things in here would go`}, and the files with them. `
      + 'Undo gives back a record of what was thrown away, not the files themselves.',
    go: 'Empty it',
    danger: true,
  });
  if (answer !== 'go') return;
  emptyTrash();
}

// ---------------------------------------------------------------------------
// Taking one back out
// ---------------------------------------------------------------------------

/** Enter or Space on a slot puts the card back in the middle of the view. */
function restoreByKey(e: KeyboardEvent) {
  if (e.key !== 'Enter' && e.key !== ' ' && e.code !== 'Space') return;
  // SAFETY: listener is on the window's body, so the key's target is an
  // element; `?.` guards the rest as usual.
  const slot = (e.target as Element).closest?.<HTMLElement>('.drawer-slot');
  if (!slot) return;
  e.preventDefault();
  // The title card has no bin entry to lift out - see titleSlot().
  if (slot.dataset.title) { landTitle(viewMiddle()); return; }
  // Every other .drawer-slot is built by makeSlot(), which writes the id onto it.
  land([slot.dataset.id!], viewMiddle());
}

/** The middle of the window, on the board. */
const viewMiddle = () => vp!.toWorld(innerWidth / 2, innerHeight / 2);

function startDrag(e: PointerEvent) {
  if (e.button !== 0) return;
  // SAFETY: as in the key handler above - this listener is on the window's body,
  // so a press delivered to it landed on an element inside it.
  const slot = (e.target as Element).closest<HTMLElement>('.drawer-slot');
  if (!slot) return;
  // No bin entry behind the title card - see titleSlot().
  const isTitle = !!slot.dataset.title;
  // As above: makeSlot() writes the id onto every slot it makes.
  const id = slot.dataset.id ?? '';
  if (!isTitle && !board.trash.some(t => t.item.id === id)) return;

  // No preventDefault: the press may start a scroll (touch-action: pan-y,
  // drawer.css), so a drag straight down reads as one.
  let lifted = false;
  // For the edge pan, which is off over this window, where a drop is a cancel.
  let at = { x: e.clientX, y: e.clientY };
  let stopEdge: (() => void) | null = null;
  const overWindow = () => !!win?.contains(document.elementFromPoint(at.x, at.y));
  // The grip point, so the card does not jump to centre on the finger.
  const box = slot.getBoundingClientRect();
  const grab = { x: e.clientX - (box.left + box.width / 2), y: e.clientY - (box.top + box.height / 2) };

  const lift = (ev: PointerEvent) => {
    lifted = true;
    capturePointerSafely(slot, ev.pointerId);
    slot.classList.add('is-lifting');
    // Faded, not hidden: a drop over it is still a cancel.
    win?.classList.add('is-lifting');
    dropGhost();
    ghost = makeGhost(slot);
    if (travelMs() > 0) ghost.animate([{ scale: `${SLOT_W / GHOST_W}` }, { scale: '1' }], { duration: fastMs(), easing: ease() });
    // needsEntry: this window stands on the screen's edge.
    if (vp) {
      stopEdge = startEdgePan(vp, { point: () => (overWindow() ? null : at), needsEntry: true });
    }
  };

  const onMove = (ev: PointerEvent) => {
    at = { x: ev.clientX, y: ev.clientY };
    if (!lifted) {
      if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) <= TAP_SLOP) return;
      lift(ev);
    }
    moveGhost(ev.clientX - grab.x, ev.clientY - grab.y);
  };

  const unwire = () => {
    stopEdge?.();
    stopEdge = null;
    removeEventListener('pointermove', onMove);
    removeEventListener('pointerup', onUp);
    removeEventListener('pointercancel', onCancel);
    slot.classList.remove('is-lifting');
    win?.classList.remove('is-lifting');
  };

  const onUp = (ev: PointerEvent) => {
    unwire();

    const home = !!slot.dataset.home;

    // Letting go over the window is a cancel, except for a tap.
    if (win?.contains(document.elementFromPoint(ev.clientX, ev.clientY))) {
      if (lifted) return void dropGhost(boxOf(slot));
      // A tap restores to the middle of the view, as Enter does.
      if (!home) {
        if (isTitle) landTitle(viewMiddle());
        else land([id], viewMiddle());
        return;
      }
    }

    // Where the ghost's middle is, which is where the card's goes.
    const where = lifted ? vp!.toWorld(ev.clientX - grab.x, ev.clientY - grab.y) : vp!.toWorld(ev.clientX, ev.clientY);
    // Dropped onto the board, and there is no bin entry to take it out of.
    if (isTitle) {
      landTitle(where);
      return void dropGhost(cardBox(board.items.find(i => i.type === 'title')));
    }
    // A clip going home ignores the drop point.
    land([id], home ? null : where);
    dropGhost(cardBox(board.items.find(i => i.id === id)));
  };

  const onCancel = () => {
    unwire();
    dropGhost(boxOf(slot));
  };

  // On the window: fill() rebuilds the body on 'trash', and a detached slot
  // would take its listeners with it.
  addEventListener('pointermove', onMove);
  addEventListener('pointerup', onUp);
  addEventListener('pointercancel', onCancel);
}

/** The title card, back on the board. */
function landTitle(at: { x: number, y: number }) {
  restoreTitleCard(at);
  if (!board.trash.length) closeDrawer();
}

/** Put these back, select them, and shut the drawer if both halves are now empty. */
function land(ids: string[], at: { x: number, y: number } | null) {
  const back = restoreItems(ids, at ? clearOf(ids, at) : null);
  if (!back.length) return;
  select(back.map((i: Item) => i.id));
  if (!board.trash.length && !isTitleHidden()) closeDrawer();
}

/** Where each lands near `at`, clear of the cards on the board. restoreItems() places riders. */
function clearOf(ids: string[], at: { x: number, y: number }) {
  const wanted = new Set(ids);
  const coming = board.trash.filter(t => wanted.has(t.item.id)).map(t => t.item);
  const spots = arrange(coming.map(it => ({ x: it.x, y: it.y, w: it.w, h: it.h })), {
    name: 'grid', center: at, spacing: board.settings.spacing,
    cellStep: board.settings.snap ? baseStep() : 0,
    obstacles: board.items.filter(it => it.type !== 'ghost')
      .map(it => ({ x: it.x, y: it.y, w: it.w, h: it.h })),
  });
  return new Map(coming.map((it, i) => [it.id, spots[i]]));
}

/** A copy of the pile under the pointer, hushed: a cloned <video> is a second decoder. */
function makeGhost(slot: HTMLElement) {
  const node = div('drawer-ghost');
  node.id = 'drawer-ghost';
  const found = slots.find(s => s.el === slot);
  const pile = slot.querySelector<HTMLElement>('.drawer-pile');
  if (found && pile) {
    // SAFETY: cloneNode is typed to return Node regardless; a deep copy of
    // an element is still an element.
    const copy = pile.cloneNode(true) as HTMLElement;
    hush(copy);
    const stage = div('drawer-ghost-card');
    standPile(stage, pileBox(found.pile), GHOST_W, GHOST_H);
    stage.append(copy);
    node.append(stage);
  }
  document.body.append(node);
  return node;
}

/** Put the ghost's middle at this screen point, by `translate`: the compositor moves it, not layout. */
function moveGhost(cx: number, cy: number) {
  if (!ghost) return;
  ghost.style.translate = `${cx - ghost.offsetWidth / 2}px ${cy - ghost.offsetHeight / 2}px`;
}

/** Where a ghost settles: a box's middle on screen, and its width. */
type GhostBox = { cx: number, cy: number, w: number };

/** A slot's box, if it is still on screen to go back to. */
function boxOf(el: HTMLElement): GhostBox | null {
  if (!el.isConnected) return null;
  const r = el.getBoundingClientRect();
  return r.width ? { cx: r.left + r.width / 2, cy: r.top + r.height / 2, w: r.width } : null;
}

/** A card's box on screen, from the item and the camera, or null off screen. */
function cardBox(item: Item | undefined): GhostBox | null {
  const box = vp && screenBoxOf(item);
  if (!vp || !item || !box) return null;
  if (box.right < 0 || box.bottom < 0 || box.left > innerWidth || box.top > innerHeight) return null;
  return { cx: box.cx, cy: box.cy, w: item.w * vp.zoom };
}

const ease = () => readToken('--ease') || 'ease-out';

/** The ghost settles into `to` and fades; with nowhere to go, or motion reduced, it is just removed. */
function dropGhost(to: GhostBox | null = null) {
  const g = ghost;
  ghost = null;
  if (!g) return;
  const gone = () => { releaseCardContent(g); g.remove(); };
  // baseMs, not fastMs: the way home can be the width of the window.
  const ms = baseMs();
  if (!to || !(travelMs() > 0) || !(ms > 1) || !g.offsetWidth) return gone();
  const opacity = getComputedStyle(g).opacity;
  g.animate([
    { translate: g.style.translate || '0px 0px', scale: '1', opacity },
    { opacity, offset: 0.6 },
    { translate: `${to.cx - g.offsetWidth / 2}px ${to.cy - g.offsetHeight / 2}px`, scale: `${to.w / g.offsetWidth}`, opacity: 0 },
  ], { duration: ms, easing: ease(), fill: 'forwards' }).finished.then(gone, gone);
}
