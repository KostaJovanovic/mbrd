// Sticker pad: a fixed panel of shapes, dragged or tapped onto the board.
// Favourites are app-wide (localStorage), not in the .mbrd; the last category is
// session-only. Nothing touches `document` at import time.

import { readPrefJSON, writePref } from '../prefs.ts';
import { capturePointerSafely, div, heldSideways, icon, makeEl, markClosed, readToken, releasePointerSafely } from '../util.ts';
import { bus, wouldStick, byId } from '../state.ts';
import { queryAround } from '../canvas/spatial.ts';
import { defaultSize } from '../canvas/renderers.ts';
import { showStickTarget } from '../canvas/items.ts';
import { startEdgePan } from '../canvas/edge-pan.ts';
import { registerPanel, panelShown, panelHidden } from './panel-stack.ts';
import { showSheet, hideSheet } from './sheet.ts';
import {
  STICKERS, STICKER_CATEGORIES, stickerArt, stickerShape,
} from '../stickers/catalogue.ts';
import type { Sticker } from '../stickers/catalogue.ts';
import type { Viewport } from '../canvas/viewport.ts';
import { baseMs, fastMs, travelMs } from '../canvas/viewport.ts';

/** Handed in, not imported: commands.ts imports this module. */
export interface StickerCommands {
  addStickerAt: (shape: string, at: { x: number, y: number }) => void;
}

const FAV_ICON =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.9 9.8 5.6 13.9 6.2 10.9 9.1 11.6 13.2 8 11.3 4.4 13.2 5.1 9.1 2.1 6.2 6.2 5.6z"/></svg>';

/** Where the picks live. Prefixed like every other preference this app writes. */
const FAV_KEY = 'mbrd.stickerFavourites';

/** How far a press has to travel before it is a drag rather than a tap. */
const DRAG_SLOP = 5;

let vp: Viewport | null = null;
let cmds: StickerCommands | null = null;
let win: HTMLElement | null = null;        // the window element, or null when closed
let body: HTMLElement | null = null;       // the scrolling region inside it

/** The category last placed from, so the next open lands where you left off. */
let lastCategory = STICKER_CATEGORIES[0][0];

/** `{ shape, tint }` while a tile is armed and waiting for a tap on the board. */
let armed: { shape: string, tint: number } | null = null;

/** The tile drag in flight: the ghost element and what it is carrying. */
type TileDrag = {
  entry: Sticker,
  el: HTMLElement,
  id: number,
  x: number,
  y: number,
  ghost: HTMLElement | null,
  /** Where on the tile it was taken hold of, from the tile's middle: the ghost keeps it under the finger. */
  grab: { x: number, y: number },
};
let drag: TileDrag | null = null;

export function initStickerWindow(viewport: Viewport, commands: StickerCommands) {
  vp = viewport;
  cmds = commands;
  registerPanel('stickers', openStickerWindow, closeStickerWindow);

    // A board swap takes the window with it.
  bus.on('board:load', () => { disarm(); closeStickerWindow(); });

    // Capture phase, so an armed tap lands before select or pan can start.
  const surface = document.getElementById('viewport');
  surface?.addEventListener('pointerdown', e => {
    if (!armed || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const shape = armed.shape;
    disarm();
    cmds!.addStickerAt(shape, vp!.toWorld(e.clientX, e.clientY));
  }, true);

  // Escape gets out, always. Capture, before anything else reads the key - a
  // mode you cannot leave is the reason this app has never had one.
  addEventListener('keydown', e => {
    if (e.key !== 'Escape' || !armed) return;
    e.stopPropagation();
    markClosed(e);
    disarm();
  }, true);
}

// --- The window ---

/** The toolbar's Stickers button: open it if closed, close it if open. */
export function toggleStickerWindow() {
  if (win) closeStickerWindow(); else openStickerWindow();
}

function openStickerWindow() {
  if (win) return;
  win = div('sticker-window');

  const head = div('sheet-head');
  const title = div('sheet-title');
  title.textContent = 'Stickers';
  const close = makeEl('button', 'sheet-btn sheet-close');
  close.type = 'button';
  close.setAttribute('aria-label', 'Close stickers');
  close.append(icon('i-close'));
  close.addEventListener('click', () => closeStickerWindow());
  head.append(title, close);

  body = div('sticker-window-body');
  win.append(head, body);

  document.body.append(win);
  renderBody();
  panelShown('stickers');
  showSheet(win);
}

export function closeStickerWindow() {
  if (!win) return;
  const el = win;
  win = null;
  body = null;
  disarm();
  hideSheet(el);
  panelHidden('stickers');
}

// --- The grid ---

/** Favourites then every category, rebuilt whole on a toggle: a shape appears in
 *  two places. */
function renderBody() {
  if (!body) return;
  body.replaceChildren();

  const favs = favourites();
  if (favs.length) {
        // favourites() already dropped retired ids; this keeps the type honest.
    const pinned: Sticker[] = [];
    for (const id of favs) {
      const shape = stickerShape(id);
      if (shape) pinned.push(shape);
    }
    const top = div('sticker-grid');
    top.append(group('Favourites', pinned, true));
    body.append(top);
  }
  // One grid for them all, so no category leaves a short row behind it.
  const rest = div('sticker-grid');
  for (const [key, label] of STICKER_CATEGORIES) {
    const shapes = STICKERS.filter(s => s.cat === key);
    if (!shapes.length) continue;
    const one = group(label, shapes, false);
    one.dataset.cat = key;
    rest.append(one);
  }
  body.append(rest);

    // Back to the category this session last placed from, instantly. Measured
    // against the first tile, not `body`: offsetTops are relative to
    // .sticker-window, so the body's padding would leave its row clipped.
  const at = body.querySelector<HTMLElement>(`[data-cat="${lastCategory}"] .sticker-tile`);
  const first = body.querySelector<HTMLElement>('.sticker-tile');
  if (at && first && at !== first) body.scrollTop = at.offsetTop - first.offsetTop;
}

/** One category. Its name is for a screen reader only. */
function group(label: string, shapes: Sticker[], inFavourites: boolean) {
  const el = div('sticker-cat');
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', label);
  for (const s of shapes) el.append(tile(s, inFavourites));
  return el;
}

/**
 * One shape, as a tile. A div with role="button": the favourite star is a button
 * of its own, and buttons can't nest. Keyboard support is wired by hand.
 */
function tile(entry: Sticker, inFavourites: boolean) {
  const el = div('sticker-tile');
  el.dataset.shape = entry.id;
  el.setAttribute('role', 'button');
  el.setAttribute('tabindex', '0');
  el.setAttribute('aria-label', entry.name);
  el.title = entry.name;
  el.append(shapeArt(entry.id, entry.tint));

  const fav = makeEl('button', 'sticker-fav');
  fav.type = 'button';
  fav.innerHTML = FAV_ICON;
  const on = favourites().includes(entry.id);
  fav.setAttribute('aria-pressed', String(on));
  fav.setAttribute('aria-label', on ? `Unpin ${entry.name}` : `Pin ${entry.name}`);
  fav.title = on ? 'Remove from favourites' : 'Keep at the top';
  // pointerdown as well as click: the tile's own press handler is on
  // pointerdown, and without stopping it here a star press would start
  // dragging the shape out of the window.
  fav.addEventListener('pointerdown', e => e.stopPropagation());
  fav.addEventListener('click', e => { e.stopPropagation(); toggleFavourite(entry.id); });
  el.append(fav);
  if (inFavourites) el.classList.add('is-favourite');

  el.addEventListener('pointerdown', e => startTileDrag(e, entry));
  el.addEventListener('keydown', e => {
    // The star's own keys bubble through here.
    if (e.target !== el || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    arm(entry);
  });
  return el;
}

/** An <svg> showing one shape from the sprite. Tint goes on the artwork, where
 *  items.css reads it. */
function shapeArt(id: string, tint: number) {
  const svg = stickerArt(id);
  if (tint) svg.dataset.tint = String(tint);
  return svg;
}

// --- Favourites ---

/** The pinned ids, checked against the catalogue: localStorage is editable and a
 *  bad id would land in a `<use href>`. */
function favourites(): string[] {
  const raw = readPrefJSON<unknown>(FAV_KEY, []);
  if (!Array.isArray(raw)) return [];
  return raw.filter((id): id is string => typeof id === 'string' && !!stickerShape(id));
}

function toggleFavourite(id: string) {
  // A finger gets to the star through the tile, so the shape is in hand.
  disarm();
  const list = favourites();
  const i = list.indexOf(id);
  if (i >= 0) list.splice(i, 1); else list.push(id);
  writePref(FAV_KEY, JSON.stringify(list));
  renderBody();
}

// --- Tap to arm ---

/** The armed shape, or null. Read by the Mobile feed's own tap-to-place path. */
export const armedSticker = () => armed;

function arm(entry: Sticker) {
  const same = armed?.shape === entry.id;
  disarm();
  if (same) return;                       // tapping the armed tile puts it down
  armed = { shape: entry.id, tint: entry.tint };
  lastCategory = entry.cat;
    // The tile shows what is in hand; the root class loads the board's cursor.
  markArmed();
  document.documentElement.classList.add('sticker-arming');
}

export function disarm() {
  if (!armed) return;
  armed = null;
  markArmed();
  document.documentElement.classList.remove('sticker-arming');
}

function markArmed() {
  if (!win) return;
  for (const el of win.querySelectorAll<HTMLElement>('.sticker-tile')) {
    el.classList.toggle('is-armed', !!armed && el.dataset.shape === armed.shape);
  }
}

// --- Drag a tile onto the board ---

/** A press on a tile: a tap arms, and past the slop it becomes a drag. */
function startTileDrag(e: PointerEvent, entry: Sticker) {
  if (e.button !== 0) return;
  e.preventDefault();
  // SAFETY: currentTarget is the tile this listener was bound to, which is the
  // one target a handler can be sure of.
  const el = e.currentTarget as HTMLElement;
  capturePointerSafely(el, e.pointerId);
  const r = el.getBoundingClientRect();
  const grab = { x: e.clientX - (r.left + r.width / 2), y: e.clientY - (r.top + r.height / 2) };
  drag = { entry, el, id: e.pointerId, x: e.clientX, y: e.clientY, ghost: null, grab };
  // Where the pointer last was, for the edge loop, which pans the board while
  // the shape is held at an edge and asks again what it would stick to.
  let at = { x: e.clientX, y: e.clientY };
  let stopEdge: (() => void) | null = null;
  // The shape's middle, which is where it lands and what it asks to stick to.
  const mid = (x: number, y: number) => ({ x: x - grab.x, y: y - grab.y });

  const move = (ev: PointerEvent) => {
    if (!drag || ev.pointerId !== drag.id) return;
    at = { x: ev.clientX, y: ev.clientY };
    if (!drag.ghost) {
      const dx = Math.abs(ev.clientX - drag.x), dy = Math.abs(ev.clientY - drag.y);
      if (Math.hypot(dx, dy) < DRAG_SLOP) return;
      // The pad's scroll there (landscape.css); the browser cancels the press.
      if (ev.pointerType === 'touch' && dy > dx && heldSideways()) return;
            // A drag: the window leaves for good. Safe mid-gesture, since the pointer
            // listeners are on `window` and the element outlives the slide.
      closeStickerWindow();
      drag.ghost = makeGhost(entry);
      document.body.append(drag.ghost);
      // Not until the pointer has come out onto the board: the pad it came
      // from stands on the edge of the screen.
      if (vp) {
        stopEdge = startEdgePan(vp, {
          point: () => at,
          onPan: () => { const p = mid(at.x, at.y); showStickTarget(hostUnderPointer(p.x, p.y)); },
          needsEntry: true,
        });
      }
    }
    const m = mid(ev.clientX, ev.clientY);
    placeGhost(m.x, m.y);
    showStickTarget(hostUnderPointer(m.x, m.y));
  };

  const end = (ev: PointerEvent) => {
    if (!drag || ev.pointerId !== drag.id) return;
    stopEdge?.();
    const { ghost } = drag;
    const m = mid(ev.clientX, ev.clientY);
    const dropped = ev.type === 'pointerup' && ghost && overBoard(m.x, m.y);
    // Landed, it settles into the sticker's box there; let go anywhere else it
    // goes back to its tile, if the pad is still on screen, or shrinks away.
    if (ghost) settleGhost(ghost, dropped ? landingBox(m) : tileBox(drag.el));
    releasePointerSafely(drag.el, ev.pointerId);
    drag = null;
    showStickTarget(null);
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', end);
    removeEventListener('pointercancel', end);
    if (dropped) {
      lastCategory = entry.cat;
      cmds!.addStickerAt(entry.id, vp!.toWorld(m.x, m.y));
    }
    // Never moved: this was a tap, and a tap arms.
    else if (!ghost && ev.type === 'pointerup') arm(entry);
  };

    // On window, not the tile: a drag ending over the board must still be heard.
  addEventListener('pointermove', move);
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
}

function makeGhost(entry: Sticker) {
  const el = div('sticker-ghost');
  el.append(shapeArt(entry.id, entry.tint));
  return el;
}

/** Put the ghost's middle at this screen point, by `translate`: the compositor moves it, not layout. */
function placeGhost(cx: number, cy: number) {
  const g = drag?.ghost;
  if (!g) return;
  g.style.translate = `${cx - g.offsetWidth / 2}px ${cy - g.offsetHeight / 2}px`;
}

/** Where a ghost settles: a box's middle on screen, and its width. */
type GhostBox = { cx: number, cy: number, w: number };

/** The tile a shape came from, if the pad is still on screen to go back to. */
function tileBox(el: HTMLElement): GhostBox | null {
  if (!el.isConnected) return null;
  const r = el.getBoundingClientRect();
  if (!r.width || r.right < 0 || r.left > innerWidth) return null;
  return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, w: r.width };
}

/** The box a sticker dropped with its middle at `m` will have on screen. */
function landingBox(m: { x: number, y: number }): GhostBox | null {
  return vp ? { cx: m.x, cy: m.y, w: defaultSize('sticker').w * vp.zoom } : null;
}

/** Settles the ghost into `to`, fading, so it hands over to the sticker or tile.
 *  With nowhere to go it shrinks; with motion reduced it is just removed. */
function settleGhost(g: HTMLElement, to: GhostBox | null) {
  const ms = baseMs();
  if (!(travelMs() > 0) || !(ms > 1) || !g.offsetWidth) return void g.remove();
  const w = g.offsetWidth, h = g.offsetHeight;
  const from = g.style.translate || '0px 0px';
  const end = to
    ? { translate: `${to.cx - w / 2}px ${to.cy - h / 2}px`, scale: `${to.w / w}` }
    : { translate: from, scale: '0.6' };
  const opacity = getComputedStyle(g).opacity;
  g.animate([
    { translate: from, scale: '1', opacity },
    { opacity, offset: 0.6 },
    { ...end, opacity: 0 },
  ], { duration: to ? ms : fastMs(), easing: readToken('--ease') || 'ease-out', fill: 'forwards' })
    .finished.then(() => g.remove(), () => g.remove());
}

/** Is this screen point over the board rather than over the app's chrome? */
function overBoard(clientX: number, clientY: number) {
  const under = document.elementFromPoint(clientX, clientY);
  return !!under?.closest('#viewport');
}

/**
 * What the shape would stick to if let go here, or null (wouldStick()). The
 * rider is a `{ type }` stub: type is all the answer turns on.
 */
function hostUnderPointer(clientX: number, clientY: number) {
  if (!overBoard(clientX, clientY)) return null;
  const at = vp!.toWorld(clientX, clientY);
    // Every sticker is the same fixed square, until a shape gets its own size.
  const size = defaultSize('sticker');
  // No id to exclude: there is no item yet, which is the whole point of asking.
  const box = { x: at.x, y: at.y, w: size.w, h: size.h };
  const host = wouldStick(box, undefined, { type: 'sticker' }, queryAround(box));
    // byId: a host deleted between two pointer moves must not get the ring.
  return host && byId(host.id) ? host : null;
}

