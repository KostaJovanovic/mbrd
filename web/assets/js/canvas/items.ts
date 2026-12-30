// Mounts board items into #world. Culling keeps the DOM proportional
// to what is on screen, not board size. item-dom.ts builds the tree;
// this owns the node map, culling, pooling, placement and selection.

import {
  board, byId, selection, bus, renameItem, setFontText, visualStackOrder, travelling, isFence,
  rolledAway, rolledFences,
  isFiltered, isPinned, isSticky, settlesIn, setItemsShut, setItemsLocked, startSettling, tagFilter,
} from '../state.ts';
import { quality } from '../quality.ts';
import { animMs, editInline, icon, readToken, toHex } from '../util.ts';
import { copyHex } from '../clipboard.ts';
import { itemRadius, rotatedExtents } from '../geometry.ts';
import type { Bounds } from '../geometry.ts';
import type { Item } from '../board-model.ts';
import { TITLE_ID, shownName } from '../board-model.ts';
import type { Viewport } from './viewport.ts';
import { baseMs, cullMargin, fastMs, reducedMotion } from './viewport.ts';
import {
  buildContent, fontFamilyOf, paintStyleTileFaces, releaseImages, retitleContent,
} from './renderers.ts';
import {
  addMarks, buildItem, buildRing, buildShadow, buildTitleControls, buildLook, farKind, itemAccessibleName,
  resetTilt, restingTilt, retilt, setGrips, wantsHead, writeFit, writeAdjust, writeFenceLook, writeNoteTint,
  writeMissing, fillCaption, fitCaption,
} from './item-dom.ts';
import { markLang } from './note-model.ts';
import { POSTER_TIME } from './video.ts';
import { clearDisplay } from './display.ts';
import { releasePlayers } from './audio.ts';
import { flyOut, cancelExit } from './exit-anim.ts';
import { releaseStills } from './stills.ts';
import { releaseTransports } from './transport.ts';
import { releaseModels } from './model.ts';
import { cutTinySoon, hidePlaceholders, placeholdersUp, placePlaceholders, showPlaceholders } from './placeholders.ts';
import * as spatial from './spatial.ts';

// Re-exported: renderers.ts, ui/ and tests ask this module for them.
export { farKind, itemAccessibleName, wantsHead };

/** Past this many items in one delete they vanish with no fly-out. */
const EXIT_ANIM_CAP = 12;

/** id -> element, including elements currently detached by culling. */
const nodes = new Map<string, HTMLElement>();
/** id -> lightweight geometry twin painted below the complete item stack. */
const shadows = new Map<string, HTMLElement>();
/** id -> selection ring painted above the complete item stack. See paintRing(). */
const rings = new Map<string, HTMLElement>();
/** id -> the other people who have the card picked, each with their colour and
 *  their ring while the card is on the board. See setTheirs(). */
const theirs = new Map<string, Map<string, { color: string, ring: HTMLElement | null }>>();
/** Every ring on a card. */
const ringsOf = (id: string) => [rings.get(id), ...[...theirs.get(id)?.values() ?? []].map(pick => pick.ring)];
/** id -> the lean a card was dealt, so one the cull took comes back as it hung. */
const dealt = new Map<string, string>();
// Set together by initItems(), so one being set means all are (hence the `!`).
let worldEl: HTMLElement | null = null;
let shadowLayerEl: HTMLElement | null = null;
let faceLayerEl: HTMLElement | null = null;   // #web-plane, for the fences' twins
let ringLayerEl: HTMLElement | null = null;
let vp: Viewport | null = null;

/** The ids carrying the hover lift: what travelling([id]) would drag, so a
 *  card's notes lift with it and a fence's cards with its name plate. */
let lastHoverId: string | null = null;
let hoverGroup = new Set<string>();
function setHoverLift(id: string, on: boolean) {
  const card = nodes.get(id);
  mark(id, 'is-hover', on, card);
  // The caption shows on hover, so that is when whether it fits is worth asking.
  if (on && card) fitCaption(card);
  // Same frame as the card, so the ring runs the card's transition with it.
  if (ringLayerEl) paintRing(id);
}

/** A class on a card and on its shadow twin together. */
function mark(id: string, cls: string, on: boolean, el = nodes.get(id)) {
  el?.classList.toggle(cls, on);
  shadows.get(id)?.classList.toggle(cls, on);
}

/** The same for every mounted card, then the rings, which copy the classes. */
function markAll(cls: string, test: (id: string) => boolean) {
  for (const [id, el] of nodes) mark(id, cls, test(id), el);
  refreshRings();
}

/** Most cards a rearrangement slides; past it the board simply changes. */
const SLIDE_CAP = 80;

/** Where the on-screen cards stand, read before a rearrangement for slideFrom().
 *  Empty past SLIDE_CAP. */
export function seenPlaces(ids: readonly string[]): Map<string, { x: number, y: number }> {
  const out = new Map<string, { x: number, y: number }>();
  if (typeof innerWidth !== 'number') return out;
  for (const id of ids) {
    const el = nodes.get(id);
    const item = byId(id);
    if (!el?.isConnected || !item) continue;
    const r = el.getBoundingClientRect();
    if (r.right < 0 || r.bottom < 0 || r.left > innerWidth || r.top > innerHeight) continue;
    out.set(id, { x: item.x, y: item.y });
    if (out.size > SLIDE_CAP) return new Map();
  }
  return out;
}

/** Slide the cards seenPlaces() found to where the model now has them.
 *  `transform` only, so it composes with left/top and lift, lean and grow. */
export function slideFrom(was: ReadonlyMap<string, { x: number, y: number }>, ms: number) {
  if (!(ms > 0) || !was.size) return;
  const step = Math.min(30, 240 / was.size);
  let i = 0;
  for (const [id, from] of was) {
    const item = byId(id);
    const el = nodes.get(id);
    if (!item || !el || typeof el.animate !== 'function') continue;
    // World y runs up and the page's runs down - see place().
    const dx = from.x - item.x, dy = item.y - from.y;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue;
    const opts = { duration: ms, delay: i++ * step, easing: 'cubic-bezier(0.77, 0, 0.175, 1)', fill: 'backwards' as const };
    for (const node of [el, shadows.get(id), ...ringsOf(id)]) {
      // Over the node's own inline transform (the card's rot and device snap),
      // or a turned card would stand up straight for the length of the slide.
      const rest = node?.style.transform || 'none';
      const from = `translate(${dx}px, ${dy}px)${rest === 'none' ? '' : ' ' + rest}`;
      node?.animate([{ transform: from }, { transform: rest }], opts);
    }
  }
}

/** Mark cards as carried (.is-dragging) for a drag. The end leaves .is-dropping
 *  on for --dur-base, so the way down can ease differently (quality.css). */
export function setDragging(ids: readonly string[], on: boolean) {
  for (const id of ids) {
    clearTimeout(dropping.get(id));
    dropping.delete(id);
    const els = [nodes.get(id), shadows.get(id)];
    for (const el of els) {
      el?.classList.toggle('is-dragging', on);
      el?.classList.toggle('is-dropping', !on);
    }
    if (on) continue;
    dropping.set(id, setTimeout(() => {
      dropping.delete(id);
      for (const el of els) el?.classList.remove('is-dropping');
      refreshRings();
    }, baseMs()));
  }
  refreshRings();
}
/** The cards still on their way down from a drag, and the timer that ends it. */
const dropping = new Map<string, ReturnType<typeof setTimeout>>();
/** The card a finger holds, shrinking towards the long-press menu; null lets
 *  it spring back. */
let pressingId: string | null = null;
export function setPressing(id: string | null) {
  if (id === pressingId) return;
  for (const was of [pressingId, id]) {
    if (!was) continue;
    mark(was, 'is-pressing', was === id);
    if (ringLayerEl) paintRing(was);
  }
  pressingId = id;
}

/** Told the hovered group (canvas/web.ts lifts its connections). A callback,
 *  not a bus event: it fires on pointer moves. */
let hoverWatcher: ((group: Set<string>) => void) | null = null;
export function onHoverItem(fn: (group: Set<string>) => void) { hoverWatcher = fn; }

function setHoverGroup(id: string | null) {
  if (id === lastHoverId) return;
  // The pin badge is asked for on hover, not at build: pinning changes without
  // either item being rebuilt. Hovered item only, not the group.
  const was = lastHoverId ? nodes.get(lastHoverId) : undefined;
  if (was) showPin(was, 'is-pinned', false);
  clearTimeout(settleWatch);
  lastHoverId = id;
  paintPinBadge(id);
  const next = new Set(id ? travelling([id]) : []);
  for (const gid of hoverGroup) if (!next.has(gid)) setHoverLift(gid, false);
  for (const gid of next) if (!hoverGroup.has(gid)) setHoverLift(gid, true);
  hoverGroup = next;
  hoverWatcher?.(hoverGroup);
}

/** Write the pin badge onto the hovered item, and come back if it is still
 *  settling, so a resting pointer sees it pin. One timer at a time. */
let settleWatch = 0;
function paintPinBadge(id: string | null) {
  const it = id ? byId(id) : undefined;
  const el = id ? nodes.get(id) : undefined;
  if (el) showPin(el, 'is-pinned', isPinned(it));
  const left = settlesIn(it);
  // +50ms, so the callback lands the far side of the comparison rather than on
  // the exact millisecond it turns over.
  if (left) settleWatch = setTimeout(() => paintPinBadge(id), left + 50);
}

/** Show the pin badge for hover (`is-pinned`) or selection (`is-pin-sel`): two
 *  classes, so a leaving pointer does not take a selected note's badge. */
function showPin(el: HTMLElement, why: 'is-pinned' | 'is-pin-sel', on: boolean) {
  el.classList.toggle(why, on);
  if (!on || el.querySelector(':scope > .item-pin')) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'item-badge item-pin';
  btn.setAttribute('aria-label', 'Unpin for ten seconds');
  btn.title = 'Unpin for ten seconds';
  el.append(btn);
}

/** What holdBadges() has written on, to be cleared when the view rests. */
const heldBadges = new Set<HTMLElement>();

/** Keep the corner badges one size on screen while the board is zoomed: --iz is
 *  written only when the view settles. The rings too, for the gap they leave. */
function holdBadges() {
  const k = vp!.moving ? 1 / (vp!.zoom * vp!._iz) : 1;
  if (Math.abs(k - 1) < 0.001) {
    for (const el of heldBadges) el.style.removeProperty('--badge-k');
    heldBadges.clear();
    return;
  }
  for (const id of lastHoverId ? [...selection, lastHoverId] : selection) {
    const el = nodes.get(id);
    if (!el || !(el.hasAttribute('data-locked') || el.matches('.is-pinned, .is-pin-sel'))) continue;
    for (const part of [...el.querySelectorAll<HTMLElement>(':scope > .item-badge'), rings.get(id)]) {
      if (!part) continue;
      part.style.setProperty('--badge-k', k.toFixed(4));
      heldBadges.add(part);
    }
  }
}

/** An item's box in the cull index: the circumscribed square, matching sync()'s
 *  precise test, so a turned card is never dropped early. */
const cullBox = (item: Item) => {
  const r = itemRadius(item) + 2;
  return { id: item.id, x: item.x, y: item.y, w: 2 * r, h: 2 * r };
};

/** What an 'items' announcement carries, and what reconcile() reads too. */
type ItemsDelta = { added?: string[]; removed?: string[] };

/** Update the cull index from a delta, or rebuild it without one. Never on a
 *  pan or zoom. */
function reindex(delta?: ItemsDelta) {
  if (delta && (delta.added || delta.removed)) {
    for (const id of delta.removed || []) spatial.remove(id);
    for (const id of delta.added || []) {
      const item = byId(id);
      if (item) spatial.update(id, cullBox(item));
    }
  } else {
    spatial.rebuild(board.items.map(cullBox));
  }
}

export function initItems(world: HTMLElement, viewport: Viewport) {
  worldEl = world;
  shadowLayerEl = world.querySelector('#item-shadows');
  faceLayerEl = viewport.plane;
  ringLayerEl = world.querySelector('#item-rings');
  vp = viewport;
  // Card buttons, delegated once. The callbacks are wired later, so each row
  // reads its own when pressed.
  const buttons: [string, (id: string) => void][] = [
    ['.tour-mark', id => tourMarks?.press(id)],
    ['.card-unpack', id => unpacker?.(id)],       // Unzip, or Open on a folder card
    ['.card-retry', id => retrier?.(id)],
    ['.spotless-song', id => songDealer?.(id)],
  ];
  world.addEventListener('click', e => {
    const t = e.target instanceof Element ? e.target : null;
    for (const [selector, press] of buttons) {
      const hit = t?.closest(selector);
      if (!hit) continue;
      const id = itemIdFromEvent(hit);
      if (id) press(id);
      return;
    }
    // A style tile's swatch copies its colour as the palette has it now.
    const swatch = t?.closest<HTMLElement>('.style-tile-swatch');
    if (swatch) {
      const hex = swatchHexNow(swatch);
      if (hex) copyHex(hex);
      return;
    }
    // The corner badges are buttons, so canvas/input.ts never drags from one.
    const badge = t?.closest('.item-badge') ?? pickedBadgeAt(e.clientX, e.clientY);
    if (!badge) return;
    const id = itemIdFromEvent(badge);
    if (!id) return;
    // The anchor comes off for good, as the menu's Unanchor does.
    if (badge.classList.contains('item-shut')) { setItemsShut([id], false); return; }
    if (badge.classList.contains('item-locked')) { setItemsLocked([id], false); return; }
    // The pin lets go for one settle window (sticky.ts).
    startSettling([id]);
    paintPinBadge(id);
    paintGrips();
  });
  // A swatch's hex is written on hover or focus, so it follows the palette.
  const showHex = (e: Event) => {
    const swatch = e.target instanceof Element ? e.target.closest<HTMLElement>('.style-tile-swatch') : null;
    const hex = swatch?.querySelector('.style-tile-hex');
    if (swatch && hex) hex.textContent = swatchHexNow(swatch) || '';
  };
  world.addEventListener('pointerover', showHex);
  world.addEventListener('focusin', showHex);
  // Every pointerover, so leaving a tour number says null.
  world.addEventListener('pointerover', e => {
    const mark = e.target instanceof Element ? e.target.closest('.tour-mark:not(.is-add)') : null;
    tourMarks?.hover?.(mark ? itemIdFromEvent(mark) : null);
  });
  // paintGrips() on both: a delete, undo, drop, nudge or Unstick changes what a
  // sticky is fixed to without touching the selection.
  bus.on('items', delta => {
    reconcile(delta);
    reindex(delta);
    // No delta is a wholesale change - a load or a Timeline replay.
    if (!delta) redrawChanged();
    sync();
    paintGrips();
    if (delta?.added) enterAdded(delta.added.filter(id => !delta.removed?.includes(id)));
  });
  bus.on('geom', ids => {
    for (const id of ids) {
      // A moved card must change cells in the index, or the next cull misses it.
      const item = placeNode(id);
      spatial.update(id, item && cullBox(item));
    }
    sync();
    paintGrips();
  });
  bus.on('item', id => rebuild(id));
  // The board-wide fit default (and snap, which fitMode reads) rewrites data-fit
  // only, with no rebuild.
  const refit = () => {
    for (const [id, el] of nodes) {
      const item = byId(id);
      if (item && (item.type === 'image' || item.type === 'video')) writeFit(el, item);
    }
  };
  bus.on('settings', key => {
    if (key === 'mediaFit' || key === 'snap') refit();
  });
  // A layout switch brings the other layout's snap with it, unannounced.
  bus.on('layout', refit);
  // A style tile's swatches follow the palette by themselves; its two face names
  // are text, so they are rewritten here (a rebuild would drop its pictures).
  const refreshTiles = () => {
    for (const [id, el] of nodes) {
      if (byId(id)?.type === 'style-tile') paintStyleTileFaces(el);
    }
  };
  bus.on('settings', key => { if (key === 'appearance') refreshTiles(); });
  bus.on('fonts', refreshTiles);
  bus.on('items', cutTinySoon);
  bus.on('item', cutTinySoon);
  // A layout switch moves every card with 'layout' alone, so the index must be
  // rebuilt before the next cull.
  bus.on('layout', () => { reindex(); sync(); });
  bus.on('selection', paintSelection);
  bus.on('filter', paintFilter);
  // A tag written while a filter is up arrives as 'item'. Only that card: a
  // command on N cards sends N of these.
  bus.on('item', id => {
    if (!tagFilter.size) return;
    mark(id, 'is-filtered', isFiltered(byId(id)));
    if (ringLayerEl) paintRing(id);
  });
  // A roll is an 'item' write, and membership changes with arrivals and moves.
  bus.on('item', paintRolled);
  bus.on('items', paintRolled);
  bus.on('geom', paintRolled);
  bus.on('layout', paintRolled);
  // The shadow twin is in its own layer, out of reach of CSS :hover, so hover
  // is mirrored onto it here.
  world.addEventListener('pointerover', e => {
    // A finger's pointerover is the press, not a hover: lifting on it makes the
    // card jump under the finger.
    if (e.pointerType === 'touch') return;
    setHoverGroup(itemIdFromEvent(e.target));
    swellMark(e.target);
  });
  world.addEventListener('pointerout', e => {
    if (!itemIdFromEvent(e.relatedTarget)) setHoverGroup(null);
    swellMark(e.relatedTarget);
  });
  // The per-frame hot path. cullProfile times it for mbrd.perf, which does not
  // wrap it otherwise. resnap() must run after syncView(): a card just mounted
  // has no snapped transform yet. Rings and grips wait for the settling frame.
  vp.onChange(() => {
    if (!vp!.moving) { refreshRings(); gripsNear(); }
    else for (const ring of rings.values()) oweMarks(ring);
    holdBadges();
    if (!cullProfile.on) { syncView(); placePlaceholders(vp!); resnap(); return; }
    const t = performance.now();
    syncView();
    placePlaceholders(vp!);
    resnap();
    cullProfile.ms += performance.now() - t;
    cullProfile.runs++;
  });
  reconcile();
  reindex();
  sync();
}

export function nodeFor(id: string) { return nodes.get(id); }

/** Every card with a node on the board now, for a change that cannot name what
 *  it will move (undo, redo) to hand seenPlaces(). Bounded by the screen. */
export function mountedIds(): string[] {
  const out: string[] = [];
  for (const [id, el] of nodes) if (el.isConnected) out.push(id);
  return out;
}

/** The one card wearing each of these marks, moved by latch(). */
const worn: Record<'stick' | 'pick' | 'aim', string | null> = { stick: null, pick: null, aim: null };

function latch(key: keyof typeof worn, id: string | null, put: (el: HTMLElement, on: boolean) => void) {
  const was = worn[key];
  if (id === was) return;
  const old = was ? nodes.get(was) : undefined;
  if (old) put(old, false);
  worn[key] = id;
  const now = id ? nodes.get(id) : undefined;
  if (now) put(now, true);
}

/** Ring the card a dragged item or sticker would stick to; null clears it. */
export function showStickTarget(host: { id: string } | null | undefined) {
  latch('stick', host?.id ?? null, (el, on) => el.classList.toggle('is-stick-target', on));
}

/** Subscribe to view changes (pan/zoom); returns the unsubscribe. */
export function onViewChange(fn: (vp: Viewport) => void) { return vp?.onChange(fn); }

// ---- the tour mark -------------------------------------------------------
// The stop number or "+" on a card while the tour editor is open. Drawn here so
// a card rebuilt after the cull gets it again; injected from ui/.

/** `markFor` answers the stop number, 0 for "+" (not on the tour), null for no
 *  mark. */
export type TourMarks = {
  markFor(id: string): number | null,
  press(id: string): void,
  /** The pointer is on this card's number, or on no number at all (null). */
  hover?(id: string | null): void,
};

let tourMarks: TourMarks | null = null;

/** Cards wearing a mark, so build() pays one Set lookup, not a querySelector
 *  per card built. A stale id is harmless. */
const marked = new Set<string>();

let unpacker: ((id: string) => void) | null = null;

/** Unzip and Open (import/unpack.ts), injected: canvas/ may not import import/.
 *  Unwired, the button does nothing; so for the two below. */
export function setUnpack(fn: ((id: string) => void) | null) {
  unpacker = fn;
}

let retrier: ((id: string) => void) | null = null;

/** Retry on a named picture card (retryPicture() in import/drop.ts). */
export function setRetryPicture(fn: ((id: string) => void) | null) {
  retrier = fn;
}

let songDealer: ((id: string) => void) | null = null;

/** The Spotless card's song button (ui/clean/clean.ts). */
export function setSpotlessSong(fn: ((id: string) => void) | null) {
  songDealer = fn;
}

/** Wire the editor up, or `null` to take every mark off. See paintTourMarks(). */
export function setTourMarks(marks: TourMarks | null) {
  tourMarks = marks;
  paintTourMarks();
}

/** Re-mark every mounted card, when the tour list changes under them. */
export function paintTourMarks() {
  for (const [id, el] of nodes) applyTourMark(el, id);
}

/** The cards a tour points at get `is-spot` (item-chrome.css says what that
 *  looks like), and connections fade round them as round a hovered card. */
let spot: Set<string> | null = null;
export function setSpot(ids: Iterable<string> | null) {
  spot = ids ? new Set(ids) : null;
  // Twins too: an unfaded shadow reads as a slab where the card was.
  markAll('is-spot', id => !!spot?.has(id));
  hoverWatcher?.(spot ?? hoverGroup);
}

/** One card's mark, put on, changed or taken off. */
function applyTourMark(el: HTMLElement, id: string) {
  const n = tourMarks ? tourMarks.markFor(id) : null;
  if (n === null) {
    if (!marked.has(id)) return;
    el.querySelector(':scope > .tour-mark')?.remove();
    marked.delete(id);
    return;
  }
  const had = el.querySelector<HTMLButtonElement>(':scope > .tour-mark');
  const mark = had ?? document.createElement('button');
  if (!had) {
    // A real <button> on purpose: input.ts never drags from one (pressIntent),
    // and a keyboard can reach it.
    mark.type = 'button';
    mark.className = 'tour-mark';
    // Number and cross, swapped by CSS. Both built at once, so nothing under the
    // pointer is replaced between a press and its click.
    const num = document.createElement('span');
    num.className = 'tour-mark-n';
    mark.append(num);
    mark.append(icon('i-close', 'tour-mark-x'));
    el.append(mark);
  }
  marked.add(id);
  mark.classList.toggle('is-add', n === 0);
  // Non-null: every mark this function makes has one.
  const num = mark.querySelector('.tour-mark-n')!;
  const text = n === 0 ? '+' : String(n);
  // Write only on change: this runs for every card a pan builds.
  if (num.textContent !== text) num.textContent = text;
  mark.title = n === 0 ? 'Put this card on the tour' : `Stop ${n} - press to take it off`;
  mark.setAttribute('aria-label', mark.title);
}

/** An item's box in client coordinates, computed rather than measured: the note
 *  toolbar asks every view frame, and measuring would flush layout. */
export function screenBoxOf(item: Item | null | undefined) {
  if (!vp || !item) return null;
  const { hw, hh } = rotatedExtents(item);
  const halfW = hw * vp.zoom, halfH = hh * vp.zoom;
  const c = vp.toScreen(item.x, item.y);
  const cx = vp.left + c.x, cy = vp.top + c.y;
  return {
    cx, cy,
    left: cx - halfW, right: cx + halfW,
    top: cy - halfH, bottom: cy + halfH,
  };
}

/** The viewport's client rectangle, from the Viewport's cache (no layout flush). */
export function viewportClientRect() {
  if (!vp) return null;
  return {
    left: vp.left, top: vp.top,
    right: vp.left + vp.width, bottom: vp.top + vp.height,
  };
}

/** The first end of a connection being drawn; build() puts the mark back. */
export function setConnectPick(id: string | null | undefined) {
  latch('pick', id || null, (el, on) => el.toggleAttribute('data-pick', on));
}

/** The card the draft line aims at. Not put back by build(): the pointer is not
 *  on a culled card. */
export function setConnectAim(id: string | null | undefined) {
  latch('aim', id || null, (el, on) => el.toggleAttribute('data-aim', on));
}

/** Light a hovered card's lines' cards; the rest step back (items.css). One
 *  root class and an attribute on the few lit, never a loop over every card:
 *  this runs on every pointer crossing. */
let liftedIds: Set<string> = new Set();

export function setBoardLift(ids: Set<string> | null | undefined): void {
  const next = ids?.size ? ids : null;
  if (liftedIds.size === (next?.size || 0)) {
    let same = true;
    if (next) for (const id of next) if (!liftedIds.has(id)) { same = false; break; }
    if (same) return;
  }
  for (const id of liftedIds) {
    if (next?.has(id)) continue;
    nodeFor(id)?.removeAttribute('data-lit');
    shadows.get(id)?.removeAttribute('data-lit');
  }
  if (next) {
    for (const id of next) {
      if (liftedIds.has(id)) continue;
      nodeFor(id)?.setAttribute('data-lit', '');
      shadows.get(id)?.setAttribute('data-lit', '');
    }
  }
  liftedIds = next ? new Set(next) : new Set();
  document.documentElement.classList.toggle('board-lifted', !!next);
}

/** The lean a card was dealt, as a fraction of `--tilt-max` (not item.rot). A
 *  string read, never computed style: web.ts asks per card per drag frame.
 *  Culled cards answer too, or lines would re-route as cards leave. */
export function tiltOf(id: string) {
  const el = nodeFor(id);
  if (!el) {
    const had = dealt.get(id);
    const item = had ? byId(id) : null;
    return item ? parseFloat(restingTilt(item, had)) : 0;
  }
  return parseFloat(el.style.getPropertyValue('--item-tilt')) || 0;
}

/** A style tile swatch's colour as `#rrggbb`, read off its token now. */
const swatchHexNow = (swatch: HTMLElement) => toHex(readToken(swatch.dataset.token || ''));

/** The item id owning a DOM node, or null for canvas chrome. */
export function itemIdFromEvent(target: EventTarget | null): string | null {
  const el = target instanceof Element ? target.closest<HTMLElement>('.item') : null;
  return el ? el.dataset.id ?? null : null;
}

/** Throw a node away for good: media elements free their buffers when the
 *  source goes, not when the last reference does. */
function discard(el: HTMLElement) {
  // Blur first: a card being written in can be removed by its own blur, and a
  // throw from removing it again would stop resetItems() halfway.
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && el.contains(focused)) focused.blur();
  // Release before removing: Chromium never frees an <img> whose src is taken
  // off after it left the document.
  releaseCardContent(el);
  el.remove();
  discardProbe?.(el);
}

/** Told of every card thrown away, for the benchmark's leak check (perf/bench.ts). */
let discardProbe: ((el: HTMLElement) => void) | null = null;
export function setDiscardProbe(fn: ((el: HTMLElement) => void) | null) {
  discardProbe = fn;
}

/** Hand back everything a card's contents hold. For discard(), rebuild() and
 *  ui/drawer.ts: whatever a renderer starts holding is released here. */
export function releaseCardContent(el: Element) {
  releasePlayers(el);
  for (const m of el.querySelectorAll<HTMLMediaElement>('video, audio')) {
    m.pause();
    m.removeAttribute('src');
    m.load?.();   // releases what was buffered
  }
  releaseImages(el);      // decodes are freed when src goes
  releaseStills(el);      // frozen-GIF object URLs must be revoked
  releaseTransports(el);  // selection subscriptions
  releaseModels(el);      // size observers holding a parsed mesh
}

/** Whether a detached node can be dropped and rebuilt unnoticed: not when media
 *  is playing or scrubbed. */
function disposable(el: HTMLElement) {
  for (const m of el.querySelectorAll<HTMLMediaElement>('video, audio')) {
    // POSTER_TIME, not zero: desktop videos mount at the poster fragment.
    if (!m.paused || m.currentTime > POSTER_TIME) return false;
  }
  // An embed cannot say whether it plays, and discarding it would also drop the
  // Watch consent, which is stored nowhere else.
  if (el.querySelector('iframe')) return false;
  return true;
}

/** Whether this node must not be detached at all: removing a playing media
 *  element pauses it, and removing an iframe destroys it. rebuild() asks too. */
function sounding(el: Element) {
  for (const m of el.querySelectorAll<HTMLMediaElement>('video, audio')) {
    if (!m.paused) return true;
  }
  return !!el.querySelector('iframe');
}

/** Let go of one item's node and shadow, mounted or merely cached. */
function dropNode(id: string, el = nodes.get(id)) {
  if (!el) return;
  discard(el);
  nodes.delete(id);
  shadows.get(id)?.remove();
  shadows.delete(id);
  paintRing(id);
}

/** Drop cached nodes for items that are gone: by the delta, else by diffing the
 *  board. */
function reconcile(delta?: ItemsDelta) {
  // A card back inside its own exit (an undo straight after a delete) takes
  // its ghost with it, or the ghost falls on top of it.
  for (const id of delta?.added || []) cancelExit(id);
  if (delta && delta.removed) {
    // Only a delete names removed ids, so a board swap never animates. flyOut
    // clones before the discard. An id in both lists was rebuilt, not deleted.
    if (delta.removed.length <= EXIT_ANIM_CAP) {
      for (const id of delta.removed) {
        const el = delta.added?.includes(id) ? null : nodes.get(id);
        if (el) flyOut(el, vp?.zoom);
      }
    }
    for (const id of delta.removed) dropNode(id);
  } else {
    const live = new Set(board.items.map(i => i.id));
    for (const [id, el] of nodes) if (!live.has(id)) dropNode(id, el);
  }
  worldEl!.classList.toggle('is-empty', board.items.length === 0);
}

/** Grow arriving cards in (a delta's `added` only, not loads or culls). The
 *  keyframe has no end, and `scale` leaves the card's `transform` alone. */
function enterAdded(ids: readonly string[]) {
  if (!quality.anim || ids.length > EXIT_ANIM_CAP || typeof innerWidth !== 'number') return;
  const ms = fastMs();
  if (!(ms > 0)) return;
  const opts = { duration: ms, easing: readToken('--ease') || 'ease-out' };
  // Reduced motion keeps the fade and drops the growth, as fastMs() is meant.
  const from = reducedMotion() ? { opacity: 0, offset: 0 } : { opacity: 0, scale: '0.94', offset: 0 };
  for (const id of ids) {
    const el = nodes.get(id);
    if (el?.parentElement !== worldEl || typeof el.animate !== 'function') continue;
    const r = el.getBoundingClientRect();
    if (r.right < 0 || r.bottom < 0 || r.left > innerWidth || r.top > innerHeight) continue;
    for (const node of [el, shadows.get(id), ...ringsOf(id)]) {
      node?.animate([from], opts);
    }
  }
}

/** A board is opening: what is built now fades in, the middle of the view first. */
let opening = false;
/** Cards built since the last enterOpened(), and whether one is on its way. */
let opened: string[] = [];
let entering = false;
/** When the middle's fade began. A card that is late moves it, and so the rest. */
let wave = 0;
/** Settles as the last card so far starts to fade: none goes before a nearer one. */
let turn = Promise.resolve();
/** Every fade of this opening, each paused until its turn. */
let fades: Animation[] = [];

/** How much later the corners of the view start than its middle, in fades. */
const SPREAD = 1.5;

/** Fade the board in: as it loads, and again when the splash leaves, for what was
 *  built under it. */
export function openItems() {
  for (const fade of fades) fade.cancel();
  fades = [];
  turn = Promise.resolve();
  opening = true;
  wave = performance.now();
  noteOpened(...nodes.keys());
}

/** In a microtask, since a board is framed only after its first cards are built. */
function noteOpened(...ids: string[]) {
  opened.push(...ids);
  if (entering) return;
  entering = true;
  queueMicrotask(enterOpened);
}

function enterOpened() {
  const ids = opened;
  opened = [];
  entering = false;
  if (!catchUp) opening = false;
  const ms = quality.anim ? animMs() : 0;
  if (!ms) return;
  const hold = (...els: (Element | null | undefined)[]) => {
    const held = els.flatMap(el => el?.animate?.([{ opacity: 0, offset: 0 }],
      { duration: ms, easing: readToken('--ease') || 'ease-out', fill: 'backwards' }) ?? []);
    for (const fade of held) fade.pause();
    fades.push(...held);
    return held;
  };
  const start = (held: Animation[], late: number) => {
    if (!held.some(fade => fade.playState === 'paused')) return;   // another board opened
    const wait = wave + late * ms * SPREAD - performance.now();
    if (wait < 0) wave -= wait;
    for (const fade of held) {
      fade.effect?.updateTiming({ delay: Math.max(0, wait) });
      fade.play();
    }
  };
  const v = vp!.visibleRect(0);
  const x = (v.x0 + v.x1) / 2, y = (v.y0 + v.y1) / 2;
  const reach = Math.hypot(v.x1 - x, v.y1 - y);
  const cards = ids.flatMap(id => {
    const item = byId(id), el = nodes.get(id);
    return item && el && touches(item, v) ? [{ id, el, late: Math.min(1, Math.hypot(item.x - x, item.y - y) / reach) }] : [];
  }).sort((a, b) => a.late - b.late);
  for (const { id, el, late } of cards) {
    const held = hold(el, shadows.get(id));
    // Not before its picture can be drawn, or the photo pops in on its own after.
    const pic = pictureOf(el), drawn = pic && whenDrawn(pic);
    turn = turn.then(() => drawn).then(() => start(held, late));
  }
  // The lines last, with cards at both their ends.
  const lines = hold(faceLayerEl?.querySelector('#web'));
  turn = turn.then(() => start(lines, 1));
}

/** Milliseconds a frame may spend building cards while the view moves, on top
 *  of the quality.build count: twelve cards took 30ms on a Galaxy S10. */
const BUILD_MS = 4;

/** Set when a sync ran out of budget, so the next frame knows to carry on. */
let catchUp = 0;

/** While the view moves, detach at most this often (ms). A throttle, not a
 *  skip: an endless pan would otherwise grow the mounted set without limit. */
const DETACH_MS = 120;
let lastDetach = 0;
/** A detach the throttle put off, collected on the settling frame. */
let detachOwed = false;

/** The padded rect the last sync mounted against. While the visible rect stays
 *  inside it, a view change does nothing. Item changes call sync() directly. */
let syncedRect: Bounds | null = null;

/** How many times wider than needed the covered rect may get (zooming in) before
 *  cards are let go: two, so a small zoom in and back rebuilds nothing. */
const SHED = 2;

/** Zoomed in so far that most of what is mounted is off screen
 *  (research/performance-2026-12-23.md). */
function shed() {
  if (!syncedRect) return false;
  const need = vp!.visibleRect(cullMargin(vp));
  return syncedRect.x1 - syncedRect.x0 > SHED * (need.x1 - need.x0);
}

/** World units past the screen before a move lets a card go: much further out
 *  than it mounts, so a swaying pan does not discard and rebuild a rim of cards. */
const keepMargin = (v: Viewport) =>
  Math.max(cullMargin(v), Math.max(v.width, v.height) / 2 / v.zoom);

/** Whether an item reaches into `r`, by circumscribed radius: no trig, and
 *  erring outwards is free where erring inwards pops in. */
function touches(item: Item, r: Bounds) {
  const half = itemRadius(item) + 2;
  return item.x + half >= r.x0 && item.x - half <= r.x1 &&
         item.y + half >= r.y0 && item.y - half <= r.y1;
}

/** The cards in `r` with no node yet, the lowest first, for showPlaceholders(). */
function unbuilt(r: Bounds) {
  const rolled = rolledFences();
  return [...spatial.queryRect(r)].flatMap(id => {
    const item = nodes.has(id) && !arriving.has(id) ? null : byId(id);
    return item && item.type !== 'title' && touches(item, r) && !rolledAway(item, rolled) ? [item] : [];
  }).sort((a, b) => (stackIndex.get(a.id) ?? 0) - (stackIndex.get(b.id) ?? 0));
}

/** Cards built over their stand-in and not shown yet, by id: see arrive(). */
const arriving = new Map<string, HTMLElement>();

/**
 * Keep a card just built hidden until its picture can be drawn, so the blurred
 * copy under it stays until then: a photo went white between the two. A second
 * at most, for a picture that is missing or still being cut out.
 */
function arrive(id: string, el: HTMLElement) {
  const pic = pictureOf(el);
  if (!pic) return;
  arriving.set(id, el);
  el.classList.add('is-arriving');
  void whenDrawn(pic).then(() => {
    if (arriving.get(id) !== el) return;
    arriving.delete(id);
    el.classList.remove('is-arriving');
    // The last one, and every card is built: the drawing under them can go.
    if (!arriving.size && syncedRect && !catchUp) hidePlaceholders();
  });
}

/** The picture a card shows at this zoom, if it has one. */
function pictureOf(el: HTMLElement) {
  const pics = [...el.querySelectorAll<HTMLImageElement>('.item-body img')];
  const far = worldEl?.classList.contains('is-thumbs');
  return pics.find(p => p.src && p.classList.contains('still') === far) ?? pics[0];
}

/** Settles once a picture can be drawn, or after a second without it. */
const whenDrawn = (pic: HTMLImageElement) => new Promise<void>(done => {
  const show = () => {
    // Drawn with its card and not a frame after: see swap() in hires.ts.
    pic.decoding = 'sync';
    // decode() answers up to 50ms before the load event that marks a thumbnail,
    // and until marked the card shows its big picture, not drawn yet.
    if (pic.dataset.thumb === '' && pic.complete && pic.naturalWidth) pic.classList.add('is-ready');
    done();
  };
  // decode() fails when a sharper copy takes the first one's place, which has
  // loaded by then or fires these.
  pic.decode().then(show, () => {
    if (pic.src && pic.complete) { show(); return; }
    pic.addEventListener('load', show, { once: true });
    pic.addEventListener('error', show, { once: true });
  });
  setTimeout(show, 1000);
});

/** The view moved. Re-mount only if the screen has left what we last covered. */
function syncView() {
  if (!worldEl) return;
  // The settling frame must pass the guard when a detach is owed or a zoom in
  // left cards behind: it is the last frame offered.
  const collecting = !vp!.moving && (detachOwed || shed());
  if (syncedRect && !collecting) {
    const v = vp!.visibleRect(0);
    if (v.x0 >= syncedRect.x0 && v.x1 <= syncedRect.x1 &&
        v.y0 >= syncedRect.y0 && v.y1 <= syncedRect.y1) return;
  }
  if (cullProfile.on) cullProfile.fullSyncs++;
  // No restack: looking around cannot change stacking.
  sync(false, true);
}

/**
 * Mount everything inside the padded viewport, detach everything outside it.
 * `restack` is false for view changes; `viewPath` lets the detach pass be
 * throttled (DETACH_MS). Separate, since a deleted item left on screen is worse
 * than a stale z-order.
 */
export function sync(restack = true, viewPath = false) {
  if (!worldEl) return;
  const r = vp!.visibleRect(cullMargin(vp));
  syncedRect = r;
  let built = 0;
  let owed = false;
  const started = vp!.moving ? performance.now() : Infinity;
  // The mount pass visits only cells near the viewport, the detach pass only
  // what is mounted.
  const onScreen = new Set<string>();
  const fresh: Item[] = [];
  for (const id of spatial.queryRect(r)) {
    const item = byId(id);
    if (!item) continue;
    // The title card is handled once, below.
    if (item.type === 'title') continue;
    if (!touches(item, r)) continue;   // in a shared cell, but its box misses the screen
    onScreen.add(id);
    const el = nodes.get(id);
    if (!el) { fresh.push(item); continue; }
    if (!el.isConnected) worldEl.append(el);
    hangTwin(id);
  }
  // From the middle out: the index gives them by its cells, left to right.
  const x = (r.x0 + r.x1) / 2, y = (r.y0 + r.y1) / 2;
  const off = (i: Item) => (i.x - x) ** 2 + (i.y - y) ** 2;
  // Only a new node is rationed; re-attaching a detached one is one append.
  for (const item of fresh.sort((a, b) => off(a) - off(b))) {
    // A pinch out builds nothing until it pauses: the maintainer's call, a
    // smooth zoom over a filled edge. A wheel's notches still fill in as they
    // go. With no covered rect the settling frame comes back for these.
    // Until then a stand-in is where each one goes (placeholders.ts).
    if (viewPath && vp!.pinchingOut) { syncedRect = null; break; }
    if (built >= quality.build || (built && performance.now() - started > BUILD_MS)) { owed = true; break; }
    built++;
    const node = build(item);
    // A node built without a restack takes its rank from the last one.
    node.style.zIndex = String(stackIndex.get(item.id) ?? 0);
    if (placeholdersUp()) arrive(item.id, node);
    worldEl.append(node);
    hangTwin(item.id);
  }
  // The view moved on before the rest was built: what a pan brings later just shows.
  if (!owed && !entering) opening = false;
  if (!syncedRect) showPlaceholders(vp!, unbuilt);
  else if (!owed && !arriving.size) hidePlaceholders();
  // The title card stays mounted whatever the pan, so ui/mobile-header.ts can
  // always style it. Desktop only: Mobile's title is the masthead.
  if (board.layoutMode !== 'mobile') {
    // byId(), not a scan of the board: this runs every frame of a zoom out.
    const found = byId(TITLE_ID);
    const title = found?.type === 'title' ? found : null;
    if (title) {
      onScreen.add(title.id);
      const node = nodes.get(title.id) || build(title);
      if (!node.isConnected) worldEl.append(node);
      hangTwin(title.id);
    }
  }
  // Detach pass over what is mounted. A node is discarded, or kept detached for
  // its media state, or left in place if detaching would stop it (sounding()).
  // Keeping every node would hold memory for everything ever visited.
  // Throttled only on the view path while moving (DETACH_MS).
  const now = performance.now();
  if (!viewPath || !vp?.moving || now - lastDetach >= DETACH_MS) {
    lastDetach = now;
    detachOwed = false;
    const keep = vp!.visibleRect(keepMargin(vp!));
    for (const [id, el] of nodes) {
      if (onScreen.has(id) || !el.isConnected) continue;
      const near = byId(id);
      if (near && near.type !== 'title' && viewPath && touches(near, keep)) continue;
      // A card lifted out of #world (the note composer's #compose-mount) is not
      // the cull's: discarding it blanks the sheet and leaves a duplicate card.
      if (el.parentElement !== worldEl) continue;
      // Before the shadow goes, so card and shadow stay in step.
      if (sounding(el)) continue;
      shadows.get(id)?.remove();
      if (disposable(el)) {
        discard(el);
        nodes.delete(id);
        shadows.delete(id);
      } else {
        el.remove();
      }
    }
  } else {
    detachOwed = true;
  }
  if (restack) paintStack();
  // Come back for the rest, never with two frames queued.
  if (owed) {
    if (!catchUp) catchUp = requestAnimationFrame(() => { catchUp = 0; sync(restack, viewPath); });
  } else if (catchUp) {
    cancelAnimationFrame(catchUp);
    catchUp = 0;
  }
}

/** Cull timing for mbrd.perf: view frames (`runs`), how many ran a full sync,
 *  and total `ms`. Off by default. */
export const cullProfile = { on: false, ms: 0, runs: 0, fullSyncs: 0,
  reset() { this.ms = 0; this.runs = 0; this.fullSyncs = 0; } };

/** What is mounted now, for the memory readout: image decodes are counted at
 *  natural size x 4 bytes. Never on a hot path. */
export function viewStats() {
  let mounted = 0, videos = 0, imgs = 0, imgBytes = 0;
  for (const el of nodes.values()) {
    if (!el.isConnected) continue;
    mounted++;
    videos += el.getElementsByTagName('video').length;
    for (const im of el.getElementsByTagName('img')) {
      if (im.naturalWidth) { imgBytes += im.naturalWidth * im.naturalHeight * 4; imgs++; }
    }
  }
  return { mounted, cached: nodes.size - mounted, videos, imgs, imgBytes };
}

/** Force-mount an item regardless of culling (used while dragging). */
export function ensureMounted(id: string) {
  const item = byId(id);
  if (!item) return null;
  const had = nodes.get(id);
  const el = had || build(item);
  if (!el.isConnected) worldEl!.append(el);
  hangTwin(id);
  // Only a new card lacks a rank, and each pass orders the whole board.
  if (!had) paintStack();
  return el;
}

/**
 * How tall this item's caption plate is, in world units. Zero if it has none.
 * Measured, since the size is a CSS clamp(); offsetHeight is already in world
 * units. rearrange() leaves this room under a fence's name.
 */
export function barHeight(id: string) {
  // No page to measure in a test with no browser: no plate.
  if (typeof document === 'undefined') return 0;
  const el = ensureMounted(id);
  const bar = el?.querySelector<HTMLElement>(':scope > .item-bar');
  return bar ? bar.offsetHeight : 0;
}

/** Build, register, shadow, place and mark one card. The lean is dealt here so
 *  card and twin share it. Every mark is re-applied: a culled card is new. */
function build(item: Item) {
  const tilt = restingTilt(item, dealt.get(item.id));
  // A bare '0' is a type or a size that hangs straight, and takes no lean.
  if (tilt !== '0') dealt.set(item.id, tilt);
  const el = buildItem(item, tilt, item.id === worn.pick);

  nodes.set(item.id, el);
  drawnFrom.set(el, item);
  drawnSource.set(el, sourceOf(item));
  if (wantsTwin(item)) {
    const twin = buildShadow(item, tilt);
    placeBox(twin, item);
    shadows.set(item.id, twin);
  }
  if (item.type === 'title') buildTitleControls(el);
  if (item.type === 'tv') buildLook(el);
  place(el, item);
  // Grips on paintGrips()'s terms.
  if (selection.has(item.id)) {
    mark(item.id, 'is-selected', true, el);
    setGrips(el, !isPinned(item), selection.size <= GRIPS_AT_ONCE);
  }
  if (isFiltered(item)) mark(item.id, 'is-filtered', true, el);
  if (rolledAway(item, rolledNow)) mark(item.id, 'is-rolled-away', true, el);
  if (cleanOut(item.id)) mark(item.id, 'is-clean-out', true, el);
  applyTourMark(el, item.id);
  if (spot?.has(item.id)) mark(item.id, 'is-spot', true, el);
  if (opening) noteOpened(item.id);
  return el;
}

/** Types with no twin in #item-shadows: the twin is a rounded box, and their
 *  silhouette is not. They cast their own shadows in CSS. */
const NO_TWIN = new Set(['title', 'ghost', 'sticker', 'archive', 'folder', 'drawing', 'tv']);

/** A fence always: its twin is its face, not a shadow (buildShadow()). No shadow
 *  setting means no other twin at all, and none for a cut-out (meta.bare) or a
 *  faded note, whose twin would show through the paper as a grey block. */
function wantsTwin(item: Item): boolean {
  if (isFence(item)) return true;
  return quality.shadows && !NO_TWIN.has(item.type) && item.meta?.bare !== true
    && !(item.type === 'note' && item.meta?.faded === true);
}

/** Put an item's twin in its layer, if it has one and it is not there, and the
 *  ring of a selected card that was away when the rings were last painted. */
function hangTwin(id: string) {
  if (ringLayerEl && ((selection.has(id) && !rings.has(id)) || theirs.has(id))) paintRing(id);
  const twin = shadows.get(id);
  if (!twin || twin.isConnected) return;
  const face = isFence(byId(id));
  // The faces stack among themselves, under the lines (paintStack()).
  if (face) twin.style.zIndex = String(stackIndex.get(id) ?? UNDERLAY_Z - 1);
  (face ? faceLayerEl : shadowLayerEl)?.append(twin);
}

/** Add or remove an existing card's twin, since bare and faded change on a live
 *  card. The lean is read off the card: dealing again gives another angle. */
function syncTwin(el: HTMLElement, item: Item) {
  const had = shadows.get(item.id);
  const wants = wantsTwin(item);
  if (had && !wants) {
    had.remove();
    shadows.delete(item.id);
    return;
  }
  if (had || !wants) return;
  const twin = buildShadow(item, el.style.getPropertyValue('--item-tilt'));
  placeBox(twin, item);
  shadows.set(item.id, twin);
  // Mounted now; the next frame's pass would flicker.
  hangTwin(item.id);
}

/** The item each card was drawn from. A Timeline replay brings new item objects
 *  with no delta, and redrawChanged() rebuilds the cards that differ. */
const drawnFrom = new WeakMap<HTMLElement, Item>();

/** What a card's body plays (asset, player address); the item changes in place,
 *  so this is the only record of what was built. */
const drawnSource = new WeakMap<HTMLElement, string>();
export const sourceOf = (item: Pick<Item, 'asset' | 'meta'>) =>
  `${item.asset?.hash ?? ''}\n${typeof item.meta?.url === 'string' ? item.meta.url : ''}`;

/** Same drawn parts, compared by value: a replay hands back copies. */
export const sameFace = (a: Item, b: Item) => a.type === b.type && a.name === b.name
  && JSON.stringify(a.asset ?? null) === JSON.stringify(b.asset ?? null)
  && JSON.stringify(a.meta ?? null) === JSON.stringify(b.meta ?? null);

/** Rebuild every card whose item is a new object with a different face. */
function redrawChanged() {
  for (const [id, el] of nodes) {
    const was = drawnFrom.get(el);
    const now = byId(id);
    if (!now || now === was) continue;
    if (was && sameFace(was, now)) drawnFrom.set(el, now);
    else rebuild(id);
  }
}

/** The content a card's body is waiting to show, by body. */
const landing = new WeakMap<Element, Element>();

/** Give a photograph just read (import/fill.ts) its picture, keeping the small
 *  copy up until the new <img> has loaded, or the card blinks white. */
function landRead(id: string, el: HTMLElement, body: Element, item: Item) {
  const next = document.createElement('div');
  next.dataset.landing = '';
  next.append(buildContent(item));
  landing.set(body, next);
  const land = () => {
    // Built again or culled while the picture loaded: this one is nobody's.
    if (landing.get(body) !== next || nodes.get(id) !== el) return releaseCardContent(next);
    landing.delete(body);
    releaseCardContent(body);
    body.replaceChildren(...next.childNodes);
  };
  const pic = next.querySelector('img');
  if (!pic?.src || pic.complete) return land();
  pic.addEventListener('load', land, { once: true });
  pic.addEventListener('error', land, { once: true });
}

/** Cards that changed while they were typed in. */
const heldBack = new WeakSet<Element>();

/** The typing is over: draw what rebuild() held back. */
export function endTyping(id: string) {
  const el = nodes.get(id);
  if (!el) return;
  el.classList.remove('is-editing');
  if (heldBack.delete(el)) rebuild(id);
}

/** Rebuild one item's content in place (note edits, renames). */
function rebuild(id: string) {
  const el = nodes.get(id);
  const item = byId(id);
  if (!el || !item) return;
  drawnFrom.set(el, item);
  const body = el.querySelector('.item-body')!;
  // Being typed in: the words are in these very nodes, so they wait for the end.
  const typing = el.classList.contains('is-editing');
  if (typing) heldBack.add(el);
  // A playing clip or open player keeps its body unless what it plays changed.
  else if (sounding(body) && drawnSource.get(el) === sourceOf(item)) {
    retitleContent(body, item);
  } else {
    // Release the old content before replacing it, as discard() does.
    if (body.querySelector('img[data-unread]')) landRead(id, el, body, item);
    else {
      landing.delete(body);
      releaseCardContent(body);
      body.replaceChildren(buildContent(item));
    }
    drawnSource.set(el, sourceOf(item));
  }
  // What build() writes on the outer element, which changes on an 'item' too.
  writeFit(el, item);
  writeAdjust(el, item);
  if (isFence(item)) for (const node of [el, shadows.get(id)]) if (node) writeFenceLook(node, item);
  if (item.type === 'note') writeNoteTint(el, item);
  writeMissing(el, item);
  syncTwin(el, item);
  paintRing(id);   // reads the lock and roll written above
  // The caption is patched in place, so the bar's handle keeps keyboard focus.
  const label = el.querySelector<HTMLElement>('.item-bar > .item-label');
  if (label && !typing) fillCaption(label, item);
  // The headline too: a note's name changes on every edit.
  const head = el.querySelector<HTMLElement>(':scope > .far-head');
  if (head) {
    const line = head.querySelector<HTMLElement>('.fh-name')!;
    line.textContent = shownName(item);
    markLang(line, line.textContent);
    head.querySelector('.fh-kind')!.textContent = farKind(item);
    head.hidden = !item.name;
  }
  el.setAttribute('aria-label', itemAccessibleName(item));
}

/** Everything but a note has a name you can get at: nothing draws a note's. */
export const canRenameItem = (id: string) => {
  const type = byId(id)?.type;
  return !!type && type !== 'note';
};

/** Rename inline, on whichever is visible: a card's .card-name or the caption
 *  plate. The edit shows the whole filename, so no extension goes missing. */
export function editItemName(id: string) {
  // Bound twice, here and at `field`, so the closures see the narrowed types.
  const named = byId(id);
  if (!named || !canRenameItem(id)) return;
  const item = named;
  const el = ensureMounted(id);
  const body = el?.querySelector('.item-body');
  if (!body) return;

  const shown = el!.querySelector<HTMLElement>('.card-name')
    || el!.querySelector<HTMLElement>('.item-label');
  if (!shown) return;
  const field = shown;
  // A nameless picture's caption is hidden: shown for the edit.
  const wasHidden = field.hidden;
  field.hidden = false;

  el!.classList.add('is-editing');
  editInline(field, {
    seed: item.name,
    commit: (typed, keep) => {
      el!.classList.remove('is-editing');
      // Restore first: an unchanged name fires no rebuild.
      field.textContent = item.name;
      if (wasHidden && !item.name) field.hidden = true;
      const wasName = item.name;
      // Escape must not reach renameItem(): empty there means "restore the
      // original filename". A name is one line.
      if (keep) renameItem(id, typed.replace(/\s+/g, ' '));
      // Nothing changed: rebuild to show the stem again (baseName).
      if (item.name === wasName) rebuild(id);
    },
  });
}

/** Edit a font card's specimen inline: the fitted SVG is swapped for an
 *  editable line and rebuild() puts it back. Empty text clears meta.text. */
export function editFontText(id: string) {
  const found = byId(id);
  if (!found || found.type !== 'font') return;
  const item = found;
  const mounted = ensureMounted(id);
  if (!mounted) return;
  const host = mounted;
  const box = host.querySelector<HTMLElement>('.font-specimen');
  if (!box) return;

  const custom = typeof item.meta?.text === 'string' ? item.meta.text : '';
  const field = document.createElement('div');
  field.className = 'font-edit';
  box.replaceChildren(field);
  host.classList.add('is-editing');
  editInline(field, {
    seed: custom || fontFamilyOf(item),
    clean: text => text.replace(/[\r\n]+/g, ' '),
    commit: (typed, keep) => {
      host.classList.remove('is-editing');
      // setFontText() trims and drops an empty value.
      if (keep) setFontText(id, typed.replace(/\s+/g, ' ').trim());
      // Restores the specimen on Escape or an unchanged commit too.
      rebuild(id);
    },
    // The card is culled and rebuilt on any 'items' emit.
    watch: check => bus.on('items', check),
    // The double-click that opens this is still settling.
    nextFrame: true,
  });
}

// World y points up, CSS top down, so y and rotation are negated here and in
// viewport.ts only.
function place(el: HTMLElement, item: Item) {
  placeBox(el, item);
  el.style.zIndex = String(Math.round(item.z));
}

/** Apply the outer geometry shared by an item and its shadow twin. */
function placeBox(el: HTMLElement, item: Item) {
  el.style.left = (item.x - item.w / 2).toFixed(2) + 'px';
  el.style.top = (-item.y - item.h / 2).toFixed(2) + 'px';
  el.style.width = item.w.toFixed(2) + 'px';
  el.style.height = item.h.toFixed(2) + 'px';
  // --half-min: CSS cannot read the capped border-radius the ring must trace
  // (--own-radius, canvas.css). --half-w/-h: caps on how far grab boxes lap
  // onto a small card, per axis (--grip-lap-x/-y, items.css).
  el.style.setProperty('--half-min', (Math.min(item.w, item.h) / 2).toFixed(2) + 'px');
  el.style.setProperty('--half-w', (item.w / 2).toFixed(2) + 'px');
  el.style.setProperty('--half-h', (item.h / 2).toFixed(2) + 'px');
  el.style.transform = itemTransform(item);
}

/* The device-pixel snap. A card's edges fall between device pixels, so its
   one-pixel border draws heavier on some sides. Each card is nudged under a
   pixel and scaled under 0.1% onto whole pixels.
   - In `transform`, which nothing transitions (translate/rotate/scale are
     animated, items.css). Compositor only, no layout.
   - Only while the board is still: resnap() runs on the settling frame.
   - Not for a rotated item: no offset can align a leaning edge.
   - Presentation only: saved geometry and resize maths read item.x/y/w/h. */

/** The move and scale that put the drawn box on device pixels, or null. */
function deviceSnap(item: Item) {
  if (!vp || item.rot) return null;
  const dpr = globalThis.devicePixelRatio || 1;
  const k = vp.zoom * dpr;                    // world px -> device px
  const w = item.w * k, h = item.h * k;       // the drawn size, in device px
  if (!(k > 0) || !(w >= 1) || !(h >= 1)) return null;
  // Top-left in window device pixels: the device grid is the screen's.
  const p = vp.toScreen(item.x - item.w / 2, item.y + item.h / 2);
  const ax = (vp.left + p.x) * dpr;
  const ay = (vp.top + p.y) * dpr;
  // Round the size first, so both edges come out whole.
  const W = Math.max(1, Math.round(w));
  const H = Math.max(1, Math.round(h));
  // Scale is about the centre, so the growth is split between both edges.
  return {
    dx: (Math.round(ax) - ax + (W - w) / 2) / k,
    dy: (Math.round(ay) - ay + (H - h) / 2) / k,
    sx: W / w,
    sy: H / h,
  };
}

/** The `transform` an item wears: its own rotation, and the snap under it. */
function itemTransform(item: Item) {
  const rot = item.rot ? `rotate(${-item.rot}deg)` : '';
  const s = deviceSnap(item);
  if (!s) return rot;
  return `translate(${s.dx.toFixed(3)}px, ${s.dy.toFixed(3)}px)`
       + ` scale(${s.sx.toFixed(5)}, ${s.sy.toFixed(5)})${rot ? ' ' + rot : ''}`;
}

/** Re-snap every mounted card once the view stops. Called every view frame; the
 *  moving guard makes that free. */
function resnap() {
  if (!worldEl || !vp || vp.moving) return;
  for (const [id, el] of nodes) {
    if (!el.isConnected) continue;
    // Not a card the note composer holds (canvas/notes.ts): the snap would
    // overwrite the dialog's scale.
    if (el.parentElement !== worldEl) continue;
    const item = byId(id);
    if (!item) continue;
    const t = itemTransform(item);
    if (el.style.transform !== t) el.style.transform = t;
    // Same correction for the twin.
    const shadow = shadows.get(id);
    if (shadow && shadow.style.transform !== t) shadow.style.transform = t;
  }
}

/** id -> z-index from the last restack, for nodes mounted on a view change. */
let stackIndex = new Map<string, number>();

// #web's z-index (canvas.css). Fences sink below it: in #world under the
// shadows, and their faces under the lines beside #web in #web-plane.
const UNDERLAY_Z = -2;

/** Write effective z-order (visualStackOrder(), sticky chains as one layer) to
 *  every node: one layer moving changes the rank of all it crosses. */
function paintStack() {
  const order = visualStackOrder();
  // Fences go below the shadow underlay, or their paper covers the shadows of
  // the cards on them. The underlays take no pointer. visualStackOrder() puts
  // the fences first, largest furthest back.
  const band = order.findIndex(id => !isFence(byId(id)));
  const fences = band < 0 ? order.length : band;
  const ranks = stackRanks(order.slice(fences), stackIndex, id => isSticky(byId(id)));
  order.slice(0, fences).forEach((id, index) => {
    ranks.set(id, index - fences + UNDERLAY_Z);
    shadows.get(id)?.style.setProperty('z-index', String(ranks.get(id)));
  });
  stackIndex = ranks;
  for (const [id, el] of nodes) el.style.zIndex = String(stackIndex.get(id) ?? 0);
}

/** Room left under the notes, for the cards that arrive or are picked up. */
const NOTE_GAP = 1000;
/** Ranks are dealt afresh past this, well under the raised title card (100000)
 *  and the rings (1000000) in canvas.css. */
const RANK_MAX = 50_000;

/** A rank per id rising along `order`, keeping old ranks where possible: every
 *  rank written restyles its card. */
export function stackRanks(order: string[], was: ReadonlyMap<string, number>, isNote: (id: string) => boolean): Map<string, number> {
  const ranks = new Map<string, number>();
  let z = -1;
  let notes = false;
  for (const id of order) {
    const had = was.get(id);
    const note = isNote(id);
    if (had !== undefined && had > z) z = had;
    else z += had === undefined && note && !notes ? NOTE_GAP : 1;
    notes ||= note;
    ranks.set(id, z);
  }
  return z > RANK_MAX && was.size ? stackRanks(order, new Map(), isNote) : ranks;
}

/** Place a node and its shadow, and hand back the item it resolved for reuse. */
function placeNode(id: string) {
  const el = nodes.get(id);
  const shadow = shadows.get(id);
  const item = byId(id);
  if (el && item) {
    // Not place(): writing the raw z, then restacking, restyles unmoved cards.
    placeBox(el, item);
    // A resize can push a card past the size a lean allows; the twin follows.
    const tilt = retilt(el, item);
    if (tilt !== null) {
      if (tilt !== '0') dealt.set(id, tilt);
      shadow?.style.setProperty('--item-tilt', tilt);
    }
  }
  if (shadow && item) placeBox(shadow, item);
  return item;
}

function paintSelection() {
  for (const [id, el] of nodes) {
    const on = selection.has(id);
    // Removal only; paintGrips() decides who gets grips.
    if (!on) { setGrips(el, false); showPin(el, 'is-pin-sel', false); }
    mark(id, 'is-selected', on, el);
  }
  paintGrips();
}

/**
 * Resize handles on the selection, minus pinned items. The refusal itself is in
 * input.ts's pressIntent(), never only in this paint. Walks the selection, not
 * every node: it runs every frame of a drag. The timer drops the grips when a
 * stuck item pins (SETTLE_MS, sticky.ts), which nothing announces.
 */
let gripWatch = 0;
function paintGrips() {
  clearTimeout(gripWatch);
  let soonest = 0;
  const now = selection.size <= GRIPS_AT_ONCE;
  for (const id of selection) {
    const it = byId(id);
    const el = nodes.get(id);
    const pinned = isPinned(it);
    if (el) { setGrips(el, !pinned, now); showPin(el, 'is-pin-sel', pinned); }
    const left = settlesIn(it);
    if (left && (!soonest || left < soonest)) soonest = left;
  }
  // +50ms lands past the turnover, not on it.
  if (soonest) gripWatch = setTimeout(paintGrips, soonest + 50);
  // Last, since the rings copy the grips.
  refreshRings();
  gripsNear();
}

/** The most selected cards that get their handles straight away. */
const GRIPS_AT_ONCE = 24;
/** How near the pointer has to be, in screen pixels: the 40 a finger's corner
 *  target reaches out of its card (--grip-corner, mobile.css) and some to spare,
 *  so the handles are there before the pointer is. */
const GRIPS_REACH = 56;

/** Build the handles a large selection still owes, on the cards by the pointer
 *  (or press). True when some were built, so a press can hit-test again. */
export function gripsNear(at = vp?.cursor): boolean {
  if (!at || !vp || selection.size <= GRIPS_AT_ONCE || worldEl?.classList.contains('zoom-no-resize')) return false;
  const p = vp.toWorld(at.x, at.y);
  const reach = GRIPS_REACH / vp.zoom;
  let built = false;
  for (const id of spatial.queryRect({ x0: p.x - reach, y0: p.y - reach, x1: p.x + reach, y1: p.y + reach })) {
    const el = nodes.get(id);
    const item = byId(id);
    if (!item || el?.dataset.grips !== '0') continue;
    const far = itemRadius(item) + reach;
    if (Math.abs(item.x - p.x) > far || Math.abs(item.y - p.y) > far) continue;
    setGrips(el, true);
    built = true;
  }
  return built;
}

/** A picked item's corner badge under this screen point, whatever lies over it:
 *  a fence is below every card, and a sticker's empty corner would take the press. */
export function pickedBadgeAt(x: number, y: number): Element | null {
  for (const node of document.elementsFromPoint(x, y)) {
    const badge = node.closest('.item.is-selected > .item-badge');
    if (badge) return badge;
  }
  return null;
}

/** What a card says on itself that its ring's rules read. Classes go across too:
 *  every `is-` state the card wears, from the drag lift to the roll. */
const RING_ATTRS = ['data-type', 'data-locked', 'data-bare', 'data-grips', 'data-hint', 'data-shut'] as const;

/** Sync one card's selection rings, twins in #item-rings above the whole stack
 *  so nothing covers them: this person's while it is selected, and one for each
 *  other person who has it picked. Only while the card is on the board. */
function paintRing(id: string) {
  const el = nodes.get(id);
  const item = byId(id);
  const here = el && item && el.parentElement === worldEl ? el : null;
  const own = !!here && selection.has(id);
  let ring = rings.get(id);
  if (own && here && item) {
    const fresh = !ring;
    ring ??= buildRing();
    rings.set(id, ring);
    dressRing(ring, here, item, fresh);
  } else {
    ring?.remove();
    rings.delete(id);
  }
  // One outside the other, where a card has several.
  let nth = own ? 1 : 0;
  for (const pick of theirs.get(id)?.values() ?? []) {
    if (!here || !item) { pick.ring?.remove(); pick.ring = null; continue; }
    const fresh = !pick.ring;
    pick.ring ??= buildRing();
    pick.ring.style.setProperty('--select', pick.color);
    pick.ring.style.setProperty('--ring-n', String(nth++));
    dressRing(pick.ring, here, item, fresh, ' is-theirs');
  }
}

/** Another person's picks, all of them; none takes their rings away. */
export function setTheirs(who: string, color: string, ids: readonly string[]) {
  const want = new Set(ids);
  for (const [id, picks] of theirs) {
    const pick = picks.get(who);
    if (!pick || want.has(id)) continue;
    pick.ring?.remove();
    picks.delete(who);
    if (!picks.size) theirs.delete(id);
    if (ringLayerEl) paintRing(id);
  }
  for (const id of want) {
    const picks = theirs.get(id) ?? new Map<string, { color: string, ring: HTMLElement | null }>();
    theirs.set(id, picks);
    picks.set(who, { color, ring: picks.get(who)?.ring ?? null });
    if (ringLayerEl) paintRing(id);
  }
}

/** Make a ring what its card is now. Runs per drag frame, so unchanged writes
 *  are skipped. Another person's (`kind`) has no corner marks: nothing here
 *  resizes by it. */
function dressRing(ring: HTMLElement, el: HTMLElement, item: Item, fresh: boolean, kind = '') {
  // A ring for a hover-lifted card is born lifted, so both settle together.
  if (fresh && el.classList.contains('is-hover') && !el.classList.contains('is-dragging')) {
    ringLayerEl!.append(ring);
    ring.className = 'item-ring is-hover';
    placeBox(ring, item);
    ring.style.setProperty('--item-tilt', el.style.getPropertyValue('--item-tilt'));
    void getComputedStyle(ring).scale;   // commit the lifted start before the classes below
  }
  if (!kind) oweMarks(ring);
  let cls = 'item-ring' + kind;
  for (const c of el.classList) if (c.startsWith('is-')) cls += ' ' + c;
  if (ring.className !== cls) ring.className = cls;
  for (const name of RING_ATTRS) {
    const v = el.getAttribute(name);
    if (v === null) ring.removeAttribute(name);
    else if (ring.getAttribute(name) !== v) ring.setAttribute(name, v);
  }
  const tilt = el.style.getPropertyValue('--item-tilt');
  if (ring.style.getPropertyValue('--item-tilt') !== tilt) ring.style.setProperty('--item-tilt', tilt);
  placeBox(ring, item);
  // Appended last, so a new ring goes in finished (fewer style recalcs).
  if (!ring.isConnected) ringLayerEl!.append(ring);
}

/** A ring's corner marks, once the zoom shows them (checked per view frame). */
function oweMarks(ring: HTMLElement) {
  if (!ring.firstChild && !worldEl!.classList.contains('zoom-no-resize')) addMarks(ring);
}

/** Repaint every ring. Exported: a gesture and the note editor change card
 *  classes after the last repaint. */
export function refreshRings() {
  if (!ringLayerEl) return;
  for (const id of rings.keys()) if (!selection.has(id)) paintRing(id);
  for (const id of selection) paintRing(id);
  for (const id of theirs.keys()) if (!selection.has(id)) paintRing(id);
}

/** Swell the hovered corner mark: the grip is on the card, the mark in the ring
 *  layer, so CSS :hover cannot reach it. */
function swellMark(target: EventTarget | null) {
  if (!ringLayerEl) return;
  for (const m of ringLayerEl.querySelectorAll('.ring-mark.is-swell')) m.classList.remove('is-swell');
  const grip = target instanceof Element ? target.closest<HTMLElement>('.grip:not(.grip-edge)') : null;
  const id = grip && itemIdFromEvent(grip);
  if (id) rings.get(id)?.querySelector(`.ring-mark[data-g="${grip.dataset.g}"]`)?.classList.add('is-swell');
}

/** Dim what the tag filter does not show; the card stays usable (tagFilter,
 *  board-store.ts). */
function paintFilter() {
  markAll('is-filtered', id => isFiltered(byId(id)));
}

/** The rolled-up fences as of the last paintRolled(), read again at build. */
let rolledNow: Set<string> = new Set();

/** Hide what rolled-up fences hold. The cards stay mounted, so the fence still
 *  carries them. */
function paintRolled() {
  const next = rolledFences();
  if (!next.size && !rolledNow.size) return;
  rolledNow = next;
  markAll('is-rolled-away', id => rolledAway(byId(id), next));
}

/** The cards the cleaning game dealt a mess to, while it is up and left some
 *  out; null otherwise. Read again at build. */
let cleanPlay: Set<string> | null = null;

const cleanOut = (id: string) => !!cleanPlay && !cleanPlay.has(id);

/** Hide every card the cleaning game left out, or show all with null. The set is
 *  the cards in play, so one panned in later is hidden too (build()). */
export function setCleanPlay(ids: Set<string> | null) {
  if (!ids && !cleanPlay) return;
  cleanPlay = ids;
  markAll('is-clean-out', cleanOut);
}

/** Repaint every mounted node from scratch - used after loading a board. */
export function resetItems() {
  for (const el of nodes.values()) discard(el);
  nodes.clear();
  for (const twin of shadows.values()) twin.remove();
  arriving.clear();
  shadows.clear();
  rings.clear();
  for (const picks of theirs.values()) for (const pick of picks.values()) pick.ring = null;
  ringLayerEl?.replaceChildren();
  // The id latches too, or the rebuilt card under the pointer never gets is-hover.
  lastHoverId = null;
  hoverGroup = new Set();
  worn.stick = worn.pick = worn.aim = null;
  clearDisplay();   // display copies of the old board (canvas/display.ts)
  resetTilt();      // a fresh bag of leans
  dealt.clear();
  reconcile();
  reindex();
  sync();
}
