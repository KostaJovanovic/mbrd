// The whole board as one small picture, already drawn, shown in place of the
// cards while a finger moves a zoomed-out view. The browser then has nothing to
// build or draw during the gesture, only one layer to scale. A copy of every
// card's own elements under the board's own rules, so it looks as the cards do;
// kept up to date while nothing moves, and never touched while something does.
// Touch screens in Chromium only. Unwired (viewport.ts's `mini` null), the board
// moves as it did before this. research/miniature-2026-12-23.md has the numbers.

import { board, bus, byId } from '../state.ts';
import { itemInRect, itemRadius } from '../geometry.ts';
import type { Bounds } from '../geometry.ts';
import type { Item } from '../board-model.ts';
import { surface, surfaceToBlob } from './surface.ts';
import { captureStills } from './stills.ts';
import { writeFit } from './item-dom.ts';
import { ensureMounted, filling, markPicture, nodeFor, placeBox, rankOf, setZ, sync } from './items.ts';
import { carried, farZoom, onTouch } from './viewport.ts';
import type { Mini, Viewport } from './viewport.ts';

/** The most the picture may take, in screenfuls of pixels. A WebView is given
 *  about twenty for everything it draws, and cards go missing past that. */
const SCREENS = 6;
/** Larger than this is no use: the cards are themselves again from 55% up. */
const SCALE_MAX = 0.5;
/** Smaller than this a board is too wide for one picture to be worth showing. */
const SCALE_MIN = 0.05;
/** Past this many cards the copy costs more to keep than it saves. */
const CARDS_MAX = 600;
/** How soft the picture may be in place of cards that are sharp. A pan is looked
 *  at, and a zoom-out sharpens it with every frame. */
const SOFT = 1.35;
const SOFT_OUT = 2;
/** And how far a zoom-in may stretch it before the cards are drawn afresh. */
const STRETCH = 4;
/** How far a zoom-out may come before the picture takes over without the cards drawn afresh on the way (_pin). */
const RUN_UP = 2.2;
/** How long one turn of upkeep may take, in ms. */
const TURN_MS = 6;
/** Cards out of view built for their picture, in one turn. */
const FETCH = 4;
/** Changes a gesture may still take in as it starts. */
const LATE = 12;
/** A card is copied once it has been left alone this long: it is filled in over several turns as it is built. */
const QUIET_MS = 250;
/** And one built again looks as its picture has it, whatever it changes in this long. */
const FRESH_MS = 1500;
/** How long after a card last moved it may still be moving. */
const STILL_MS = 100;
/** The longest a view that has stopped waits for its cards' pictures. */
const LAND_MS = 700;
/** How much of the window it fills while out of sight. */
const PARKED = 0.6;
/** Frames the picture stays up over cards just shown, while they are drawn. */
const OVERLAP = 4;
/** And a card built only for its picture, for its own to load. */
const FETCH_MS = 4000;

/**
 * The scale the picture is drawn at: a board of `w` by `h` world units in at
 * most SCREENS of `screen` device pixels, at `dpr` of them to a CSS one. 0 when
 * that is too small to be worth it.
 */
export function miniScale(w: number, h: number, screen: number, dpr: number): number {
  const s = Math.min(SCALE_MAX, Math.sqrt(SCREENS * screen / Math.max(1, w * h)) / dpr);
  return s >= SCALE_MIN ? s : 0;
}

/** How far a picture drawn at `scale` is from sharp at `zoom`: 1 is sharp. Shrunk is kinder than stretched. */
const softness = (zoom: number, scale: number) => Math.max(zoom / scale, scale / zoom / 2, 1);

/**
 * Whether the picture, drawn at `scale`, is good enough at `zoom` to stand in
 * for cards drawn at `pinned`: near sharp, or the sharper of the two.
 */
export const pictureWins = (zoom: number, pinned: number, scale: number, out: boolean) =>
  softness(zoom, scale) <= (out ? SOFT_OUT : SOFT) || softness(zoom, pinned) > softness(zoom, scale) * 1.2;

export function initMiniature(world: HTMLElement, vp: Viewport): Mini | null {
  const rings = world.querySelector<HTMLElement>('#item-rings');
  const shadows = world.querySelector<HTMLElement>('#item-shadows');
  if (!onTouch() || typeof MutationObserver !== 'function') return null;

  const plane = document.createElement('div');
  plane.id = 'board-mini';
  plane.inert = true;
  plane.setAttribute('aria-hidden', 'true');
  // Something drawn behind every card: without it Chromium keeps cards that lie
  // apart in a layer each, 148 of them for 161 cards.
  const sheet = document.createElement('div');
  sheet.className = 'mini-sheet';
  const small = document.createElement('div');
  // The board's own id, so its rules dress the copy as well. After #world in the
  // page, so a lookup by id still finds the real one.
  const copy = document.createElement('div');
  copy.id = world.id;
  copy.className = 'zoom-far zoom-no-resize zoom-grab is-stilled';
  small.append(copy);
  plane.append(sheet, small);
  world.after(plane);
  // No hold, no picture: moved without one, the whole page is sorted again each frame.
  if (!carried(plane)) { plane.remove(); return null; }

  const pictures = new Map<string, HTMLElement>();
  /** What each picture was made from, inside and on the card itself, so one that would come out the same is left alone. */
  const made = new Map<string, string>();
  const worn = new Map<string, string>();
  /** Cards on the page that changed, and cards that are not on it and need to be for their picture. */
  const dirty = new Map<string, number>();
  const arrived = new Map<string, number>();
  /** And those where nothing changed but where they lie and how the card itself is dressed. */
  const moved = new Set<string>();
  /** Those of the first that only finished being built again, which no gesture need wait for. */
  const soft = new Set<string>();
  const missing = new Set<string>();
  /** Cards lifted off the board (the note composer), which may come back changed. */
  const away = new Set<string>();
  /** Cards built out of view for their picture, and when they are let go whatever has loaded. */
  const fetched = new Set<string>();
  let fetchedBy = 0;
  /** Each photo at the size it has here, by the address of the real one. '' while it is made, or cannot be. */
  const smaller = new Map<string, string>();
  const shrunk: string[] = [];
  /** Counted up when they are all thrown away, for one still being made. */
  let age = 0;
  let lane: Promise<void> = Promise.resolve();
  let ringsDirty = false, boundsDirty = true, restacked = false;
  let scale = 0, iz = 0;
  let box: Bounds | null = null;
  let readyAt = Infinity, movedAt = 0, lastZoom = 0;
  let turn = 0, landing = 0, leaving = 0;
  let asleep = false, seeThrough = false;

  const mini: Mini = { on: false, hiding: false, off: false, soon, move, follow, land, press };

  // -------------------------------------------------------------------------
  // Keeping it up to date
  // -------------------------------------------------------------------------

  /** Measure the board, and size the picture to it. */
  function measure() {
    boundsDirty = false;
    box = null;
    for (const it of board.items) {
      const r = itemRadius(it) + 8;
      box = box ? {
        x0: Math.min(box.x0, it.x - r), x1: Math.max(box.x1, it.x + r),
        y0: Math.min(box.y0, it.y - r), y1: Math.max(box.y1, it.y + r),
      } : { x0: it.x - r, x1: it.x + r, y0: it.y - r, y1: it.y + r };
    }
    if (!box) { scale = 0; plane.hidden = true; return; }
    const w = box.x1 - box.x0, h = box.y1 - box.y0, dpr = globalThis.devicePixelRatio || 1;
    const want = board.items.length > CARDS_MAX ? 0 : miniScale(w, h, vp.width * vp.height * dpr * dpr, dpr);
    // A new scale lays every card out again, so a board that only grew a little keeps the one it has.
    if (!want || !scale || want < scale * 0.9 || want > scale * 1.5) {
      scale = want;
      later();
      forget();
      for (const id of pictures.keys()) if (nodeFor(id)?.isConnected) dirty.set(id, 0); else missing.add(id);
      // `zoom` and not a scale: Chromium will not draw cards under a transform of
      // their own into the sheet's layer.
      small.style.zoom = String(want || 1);
    }
    sheet.style.left = `${box.x0 * scale}px`;
    sheet.style.top = `${-box.y1 * scale}px`;
    sheet.style.width = `${w * scale}px`;
    sheet.style.height = `${h * scale}px`;
    plane.hidden = !scale || asleep;
    if (!mini.on) park();
  }

  /**
   * What is drawn at one size on screen (names, hairlines) at the size it has at
   * the zoom the board rests at, so a pan from here changes none of it.
   */
  function sizeText() {
    const want = 1 / Math.min(vp.zoom, farZoom());
    if (Math.abs(want / iz - 1) < 0.08) return;
    iz = want;
    copy.style.setProperty('--iz', String(iz));
    later(250);
  }

  /** The picture needs this long to be drawn before it can be shown. */
  const later = (ms = 500) => { readyAt = Math.max(readyAt === Infinity ? 0 : readyAt, performance.now() + ms); };

  /** One card as the picture shows it: no media playing, nothing to press, nothing only a hand near it brings up. */
  function draw(el: HTMLElement, item: Item): HTMLElement | null {
    const out = el.cloneNode(true);
    if (!(out instanceof HTMLElement)) return null;
    const from = el.querySelectorAll('img, video, canvas'), to = out.querySelectorAll('img, video, canvas');
    from.forEach((m, i) => {
      const twin = to[i];
      const held = !!m.nextElementSibling?.matches('.still.is-ready');
      if (m instanceof HTMLImageElement && twin instanceof HTMLImageElement) {
        // A card near enough to be shown its original goes back to its copy here.
        // SAFETY: hires.ts keeps the copy's address on the element, and only as a string.
        const { _copyUrl } = m as HTMLImageElement & { _copyUrl?: string };
        if (m.dataset.hires === 'on' && _copyUrl) twin.src = _copyUrl;
        if (!m.dataset.gif || held) return;
      } else if (m instanceof HTMLVideoElement && (held || m.readyState < 2)) {
        twin.removeAttribute('src');
        return;
      }
      twin.replaceWith(frameOf(m, twin));
    });
    for (const gone of out.querySelectorAll('iframe, audio, source, .grip, .item-pen, .item-pin, .item-badge, .tour-mark')) gone.remove();
    for (const lane of out.querySelectorAll('.wave-lane')) lane.replaceChildren();
    if (item.type !== 'fence') out.querySelector(':scope > .item-bar')?.remove();
    dress(out, el, item);
    return out;
  }

  /** Put on `out` what the card itself wears, less what is only for a hand near it. */
  function dress(out: HTMLElement, el: HTMLElement, item: Item) {
    worn.set(item.id, wearing(el, item));
    // Through .style: the policy in web/_headers drops a style written as an attribute, and says nothing.
    out.style.cssText = el.style.cssText;
    for (const { name, value } of el.attributes) if (name !== 'style' && out.getAttribute(name) !== value) out.setAttribute(name, value);
    for (const name of out.getAttributeNames()) if (!el.hasAttribute(name)) out.removeAttribute(name);
    out.removeAttribute('data-id');
    out.removeAttribute('tabindex');
    out.classList.remove('is-hover', 'is-pressing', 'is-dragging');
    turned(out, item);
  }

  /** Less the nudge onto whole pixels, which is for the zoom the board is at and not this one (deviceSnap(), items.ts). */
  const turned = (out: HTMLElement, item: Item) => { out.style.transform = item.rot ? `rotate(${-item.rot}deg)` : ''; };

  /** The cards that only moved, and the order they all lie in: no copy to make, so all at once. */
  function catchUp() {
    for (const id of moved) {
      const el = nodeFor(id), item = byId(id), was = pictures.get(id);
      if (el?.parentElement === world && item && was) dress(was, el, item);
    }
    moved.clear();
    // What the board does to a card rather than the card to itself, which those off the page are not told.
    for (const [id, el] of pictures) { const item = byId(id); if (item) markPicture(el, item); }
    if (restacked) for (const [id, el] of pictures) setZ(el, rankOf(id));
    restacked = false;
    if (ringsDirty) redrawRings();
  }

  /** What a playing picture shows now, as a still in its place. */
  function frameOf(m: Element, twin: Element): Element {
    const still = document.createElement('canvas');
    still.className = twin.className;
    still.style.cssText = twin instanceof HTMLElement ? twin.style.cssText : '';
    const w = m instanceof HTMLVideoElement ? m.videoWidth : m instanceof HTMLImageElement ? m.naturalWidth : m instanceof HTMLCanvasElement ? m.width : 0;
    const h = m instanceof HTMLVideoElement ? m.videoHeight : m instanceof HTMLImageElement ? m.naturalHeight : m instanceof HTMLCanvasElement ? m.height : 0;
    if (!w || !h) return still;
    const k = Math.min(1, 480 / Math.max(w, h));
    still.width = Math.max(1, Math.round(w * k));
    still.height = Math.max(1, Math.round(h * k));
    if (m instanceof HTMLVideoElement || m instanceof HTMLImageElement || m instanceof HTMLCanvasElement) {
      still.getContext('2d')?.drawImage(m, 0, 0, still.width, still.height);
    }
    return still;
  }

  function drop(id: string) {
    pictures.get(id)?.remove();
    for (const held of [pictures, made, worn, dirty, arrived]) held.delete(id);
    for (const held of [missing, fetched, soft, moved, away]) held.delete(id);
  }

  function forget() {
    for (const url of smaller.values()) if (url) URL.revokeObjectURL(url);
    smaller.clear();
    age++;
    shrunk.length = 0;
    made.clear();
  }

  function clear() {
    for (const id of pictures.keys()) drop(id);
    forget();
    dirty.clear(); arrived.clear(); missing.clear(); fetched.clear(); soft.clear(); moved.clear(); away.clear();
    plane.hidden = true;
    scale = 0;
  }

  const loaded = (el: Element | undefined) => !el || [...el.querySelectorAll('img')].every(img => img.complete && (img.naturalWidth || !img.src));

  /** A card's own style less the nudge onto whole pixels, which every settle writes afresh on every card. */
  const wearing = (el: HTMLElement, item: Item) => `${el.className} ${el.style.cssText.replace(/(^|\s)transform:[^;]*;/, '')}${item.rot || 0}`;

  /**
   * Photos no larger than they are shown. Tiles of the picture are dropped
   * whenever memory runs short, and drawing one again from the real photos
   * decodes each of them whole: 25ms apiece on a Galaxy S22+, mid-zoom. Until
   * its small one is made a photo shows its thumbnail (thumbFor(), import/drop.ts).
   */
  function lighten(next: HTMLElement, item: Item) {
    const side = Math.max(item.w, item.h) * scale * (globalThis.devicePixelRatio || 1);
    for (const img of next.querySelectorAll('img')) {
      const from = img.getAttribute('src');
      if (!from?.startsWith('blob:') || img.dataset.thumb !== undefined) continue;
      const have = smaller.get(from), thumb = img.nextElementSibling;
      img.dataset.from = from;
      if (have) img.src = have;
      else if (thumb instanceof HTMLImageElement && thumb.matches('.is-ready[data-thumb]')) img.src = thumb.src;
      if (have === undefined) shrink(from, side);
    }
  }

  /** One at a time: each is held whole while it is made. */
  function shrink(from: string, side: number) {
    smaller.set(from, '');
    const mine = age;
    // Asked for at once, since the address goes with its card.
    const got = fetch(from).then(res => res.blob());
    got.catch(() => {});
    lane = lane.then(async () => {
      if (mine !== age) return;
      const whole = await createImageBitmap(await got);
      const k = Math.min(1, side / Math.max(whole.width, whole.height));
      const face = surface(Math.max(1, Math.round(whole.width * k)), Math.max(1, Math.round(whole.height * k)));
      if (face) { face.ctx.imageSmoothingQuality = 'high'; face.ctx.drawImage(whole, 0, 0, face.canvas.width, face.canvas.height); }
      whole.close();
      const small = face && await surfaceToBlob(face, 'image/webp', 0.85);
      // Cleared meanwhile: another board, or another size.
      if (!small || mine !== age) return;
      smaller.set(from, URL.createObjectURL(small));
      shrunk.push(from);
      plan();
    }).catch(() => {
      // An SVG, or an address already gone: it stays as it is shown.
    });
  }

  /** Make one card's picture again, or only move the one it has. */
  function redraw(id: string) {
    dirty.delete(id);
    soft.delete(id);
    const el = nodeFor(id), item = byId(id);
    if (!item) { drop(id); return; }
    // Lifted off the board: its picture stays as it was until it is back.
    if (el?.parentElement !== world) { away.add(id); return; }
    // Written in or playing, it changes many times a second. Asked again when that ends, by the class it drops.
    if (pictures.has(id) && (el.classList.contains('is-editing') || el.querySelector('.is-playing'))) return;
    const next = draw(el, item);
    if (!next) return;
    // A GIF is copied from its frozen twin (stills.ts), which a card just built has not got.
    if (el.querySelector('img[data-gif] + .still:not(.is-ready)')) {
      if (pictures.has(id)) return;
      captureStills(el);
    }
    const inside = next.innerHTML, was = pictures.get(id);
    if (was && made.get(id) === inside) {
      dress(was, el, item);
      return;
    }
    made.set(id, inside);
    lighten(next, item);
    pictures.set(id, next);
    if (was) was.replaceWith(next); else copy.append(next);
  }

  function redrawRings() {
    ringsDirty = false;
    copy.querySelector(':scope > #item-rings')?.remove();
    if (rings?.childElementCount) copy.append(rings.cloneNode(true));
  }

  /** Every card asked about again: the ones on the page, and the ones that are not. */
  function survey() {
    boundsDirty = restacked = true;
    for (const id of pictures.keys()) if (!byId(id)) drop(id);
    for (const { id } of board.items) {
      if (nodeFor(id)?.isConnected) dirty.set(id, 0);
      else missing.add(id);
    }
    plan();
  }

  // Not requestIdleCallback: a WebView with a GIF playing called it once a second.
  const plan = (wait = 120) => {
    turn ||= setTimeout(() => { turn = 0; upkeep(); }, wait);
  };

  function upkeep() {
    // Asked again when the view comes to rest (land()), or the look has changed.
    if (vp.moving || mini.on || asleep) return;
    if (vp.isMobile) { clear(); return; }
    if (performance.now() - movedAt < STILL_MS * 2) { plan(); return; }
    if (boundsDirty) measure();
    if (!scale) return;
    const t0 = performance.now();
    const spent = () => performance.now() - t0 > TURN_MS;
    if (dirty.size && !pictures.size) later();
    let busy = false;
    for (const [id, at] of dirty) {
      if (t0 - at < QUIET_MS) { busy = true; continue; }
      busy = false;
      redraw(id);
      if (spent()) break;
    }
    catchUp();
    for (const from of shrunk.splice(0)) {
      for (const img of copy.querySelectorAll<HTMLImageElement>(`img[data-from="${from}"]`)) img.src = smaller.get(from) || from;
    }
    if (missing.size && fetched.size < FETCH * 3 && !spent()) {
      let n = 0;
      for (const id of missing) {
        missing.delete(id);
        if (!byId(id)) { drop(id); continue; }
        if (nodeFor(id)?.isConnected) { dirty.set(id, 0); continue; }
        // On the page long enough for its picture to be taken: the change that puts it there is seen below.
        fetched.add(id);
        dirty.set(id, t0);
        ensureMounted(id);
        if (++n >= FETCH || spent()) break;
      }
      fetchedBy = t0 + FETCH_MS;
      later();
    } else if (fetched.size && ![...fetched].some(id => dirty.has(id))) {
      // Let go again once their pictures have what they show, which goes with the card if it goes first.
      if (t0 < fetchedBy && ![...fetched].every(id => loaded(pictures.get(id)))) busy = true;
      else {
        later();
        sync(false);
        // left() is told of the rest, and must know what they were here for.
        for (const id of fetched) if (nodeFor(id)?.isConnected) fetched.delete(id);
      }
    }
    if (!dirty.size) sizeText();
    seeThrough = !!world.querySelector(':scope > :is(.is-filtered, .is-spot)');
    if (dirty.size || missing.size || fetched.size) plan(busy ? QUIET_MS : 16);
  }

  new MutationObserver(records => {
    for (const r of records) {
      const t = r.target instanceof Element ? r.target : r.target.parentElement;
      if (!t) continue;
      if (t === world) {
        for (const n of r.addedNodes) {
          if (!(n instanceof HTMLElement) || !n.dataset.id) continue;
          arrived.set(n.dataset.id, performance.now());
          const stale = [missing, away].filter(held => held.delete(n.dataset.id!)).length > 0;
          if (pictures.has(n.dataset.id) && !stale) moved.add(n.dataset.id);
          else dirty.set(n.dataset.id, performance.now());
        }
        for (const n of r.removedNodes) if (n instanceof HTMLElement && n.dataset.id) left(n.dataset.id);
        continue;
      }
      if (shadows?.contains(t)) continue;
      if (rings?.contains(t)) { ringsDirty = true; continue; }
      const card = t.closest<HTMLElement>('.item'), id = card?.dataset.id;
      if (!card || !id || nodeFor(id) !== card) continue;
      const item = byId(id), now = performance.now();
      if (t === card && r.type === 'attributes' && item && pictures.has(id)) {
        if (worn.get(id) === wearing(card, item)) continue;
        moved.add(id);
        const { style } = pictures.get(id)!, is = card.style;
        if (style.zIndex !== is.zIndex) restacked = true;
        if (style.left !== is.left || style.top !== is.top || style.width !== is.width || style.height !== is.height) {
          movedAt = now;
          boundsDirty = true;
          // A card carried across the board as it pans is the real one's to show.
          if (mini.on) leave();
        }
        // A class can be the end of something redraw() was waiting out.
        if (r.attributeName === 'style') continue;
      }
      if (pictures.has(id) && now - (arrived.get(id) ?? 0) < FRESH_MS && (soft.has(id) || !dirty.has(id))) soft.add(id);
      else soft.delete(id);
      dirty.set(id, now);
    }
    if (dirty.size || moved.size || missing.size || ringsDirty) plan();
  }).observe(world, { subtree: true, childList: true, attributes: true, characterData: true });

  /** A card off the page: gone from the board, or only out of view. */
  function left(id: string) {
    if (!byId(id)) { drop(id); return; }
    const el = nodeFor(id);
    // Only put somewhere else among the cards.
    if (el?.parentElement === world) return;
    const owed = dirty.delete(id) && !soft.has(id), here = fetched.delete(id);
    soft.delete(id);
    arrived.delete(id);
    if (el?.isConnected) away.add(id);
    // Gone before its picture was taken, or before what that shows had loaded: once more. Not again
    // for one that was only here to load, or a photo that never does would have it built for ever.
    else if (owed || !pictures.has(id) || (!here && !loaded(pictures.get(id)))) missing.add(id);
  }

  const changed = (id: string) => {
    soft.delete(id);
    restacked = true;
    if (nodeFor(id)?.isConnected) return;
    missing.add(id);
    boundsDirty = true;
    plan();
  };
  bus.on('item', changed);
  bus.on('geom', ids => {
    for (const id of ids) {
      const was = pictures.get(id), item = byId(id);
      if (!was || !item || nodeFor(id)?.isConnected) { changed(id); continue; }
      // Off the page and only moved: no need to build the card to know where it went.
      placeBox(was, item);
      turned(was, item);
      worn.delete(id);
      boundsDirty = restacked = true;
    }
    plan();
  });
  bus.on('items', delta => {
    if (!delta) { survey(); return; }
    boundsDirty = restacked = true;
    for (const id of delta.removed) drop(id);
    for (const id of delta.added) changed(id);
    plan();
  });
  bus.on('layout', survey);
  for (const what of ['selection', 'filter'] as const) bus.on(what, () => plan());
  bus.on('settings', key => {
    if (key !== 'mediaFit' && key !== 'snap') return;
    for (const [id, el] of pictures) {
      const item = byId(id);
      if (item?.type === 'image' || item?.type === 'video') writeFit(el, item);
    }
  });
  bus.on('board:load', () => {
    clear();
    later();
    survey();
  });

  // A change of look repaints everything on every frame of its fade, and once is enough.
  const root = document.documentElement;
  new MutationObserver(() => {
    const now = root.classList.contains('is-fading') || root.classList.contains('is-reshaping');
    if (now === asleep) return;
    asleep = now;
    plane.hidden = now || !scale;
    if (now) leave(); else { later(); survey(); }
  }).observe(root, { attributes: true, attributeFilter: ['class'] });
  addEventListener('resize', () => { boundsDirty = true; later(); plan(); }, { passive: true });

  // -------------------------------------------------------------------------
  // Showing it
  // -------------------------------------------------------------------------

  function put(x: number, y: number, z: number) {
    plane.style.translate = `${(-x * z).toFixed(3)}px ${(y * z).toFixed(3)}px`;
    plane.style.scale = String(z / scale);
  }

  /**
   * Out of sight, but drawn: too faint to see, whole, in the middle of the window.
   * Hidden outright it would be drawn as the gesture starts instead, and so would
   * whatever part of it lay past the edge or under the toolbar.
   */
  function park() {
    mini.on = false;
    plane.style.opacity = '0.001';
    if (!box || !scale) return;
    put((box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2, PARKED * Math.min(vp.width / (box.x1 - box.x0), vp.height / (box.y1 - box.y0)));
  }

  /** The cards themselves again. */
  function show() {
    if (!mini.hiding) return;
    mini.hiding = false;
    world.style.opacity = '';
    vp._place();
  }

  function leave() {
    show();
    park();
  }

  /** Whether the picture is the board as it stands, taking in what little changed last. */
  function current(): boolean {
    const now = performance.now();
    if (mini.off || asleep || !scale || vp.isMobile || now < readyAt || now - movedAt < STILL_MS) return false;
    if (boundsDirty || missing.size) return false;
    const late = [...dirty.keys()].filter(id => !soft.has(id));
    if (late.length > LATE) return false;
    for (const id of late) redraw(id);
    catchUp();
    // Something else on the board (the cleaning's dirt, the far lands) that no picture has.
    return pictures.size > 0 && !world.querySelector(':scope > :not(.item, #item-shadows, #item-rings)');
  }

  /** Whether a zoom-out is about to be the picture's, which spares the cards a drawing on the way. */
  function soon(): boolean {
    const below = Math.min(farZoom(), scale * SOFT_OUT);
    return !mini.off && !missing.size && performance.now() > readyAt && vp.zoom > below && vp._peak <= below * RUN_UP;
  }

  /** Before each frame of a moving view: whether the picture takes over from the cards. */
  function move() {
    const z = vp.zoom, out = z < lastZoom;
    lastZoom = z;
    if (mini.on || z >= farZoom() || !pictureWins(z, vp._pinned || z, scale, out) || !current()) return;
    mini.on = mini.hiding = true;
    leaving = 0;
    plane.style.opacity = '1';
    world.style.opacity = '0';
  }

  /** Put the picture where the view is, or let the cards have it back once it is stretched too far. */
  function follow() {
    if (!mini.on) return;
    put(vp.pan.x, vp.pan.y, vp.zoom);
    if (!vp.moving) return;
    if (mini.hiding && vp.zoom > scale * STRETCH) {
      show();
      vp._reraster();
      leaving = OVERLAP;
    } else if (leaving && !--leaving) park();
  }

  /**
   * The view has stopped. The picture stays up until the cards for where it
   * stopped are built and their pictures in, so nothing is seen arriving.
   */
  function land() {
    if (!mini.on) { plan(); return; }
    cancelAnimationFrame(landing);
    const t0 = performance.now();
    // Cards already back are left to finish coming back, or the next gesture has the picture over them.
    if (mini.hiding) leaving = 0;
    const step = () => {
      if (vp.moving || !mini.on) return;
      if (leaving && !--leaving) { park(); plan(); return; }
      if (!leaving && (performance.now() - t0 > LAND_MS || !(filling() || waiting()))) {
        show();
        // Two of a card that can be seen through would show as one that is darker.
        if (seeThrough) { park(); plan(); return; }
        leaving = OVERLAP;
      }
      landing = requestAnimationFrame(step);
    };
    landing = requestAnimationFrame(step);
  }

  /**
   * A finger down while the cards are out of sight, which is also not where the
   * view is: they are put there, still unseen, and those under it built, so
   * what it landed on can be asked. True when that has to be asked again.
   */
  function press(clientX: number, clientY: number): boolean {
    if (!mini.hiding) return false;
    mini.hiding = false;
    vp._place();
    mini.hiding = true;
    const { x, y } = vp.toWorld(clientX, clientY);
    // The top few: the first may only reach here with an empty corner.
    const under = board.items.filter(it => itemInRect(it, x, y, x, y)).sort((a, b) => rankOf(b.id) - rankOf(a.id));
    for (const { id } of under.slice(0, 4)) ensureMounted(id);
    return true;
  }

  /** Whether a card in view has yet to load what it shows. */
  const waiting = () => [...world.querySelectorAll<HTMLImageElement>(':scope > .item img[src]')].some(img => !img.complete);

  survey();
  return mini;
}
