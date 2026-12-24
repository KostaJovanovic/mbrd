// The wallpaper editor's tray (ui/wallpaper-editor.ts): the app's own cut-outs
// by kind, and the board's own pictures, in one row at the foot of the window.
// A press puts one where it was drawn to go; dragged out, it lands where it is
// let go. Each small picture is the piece itself, fetched as it is scrolled to.
// The board's own have a menu, to be edited or deleted.

import { icon } from '../util.ts';
import { assetURL } from '../storage/assets.ts';
import type { WallpaperPart } from '../board-model.ts';
import { cutMenu } from './cut-editor.ts';
import { ownPictures, stockPart, wallpaperFamily } from './wallpaper.ts';
import { photoURL, piecesFrom, TRAY, trayOf } from './wallpaper-pieces.ts';
import { PHOTOS } from './wallpaper-photos.ts';

const YOURS = 'Yours';
/** A picture of one's own, put in: the side of a square of its area, in the sheet's units. */
const OWN_SIDE = 260;
/** How far a tile is pulled before it is in the hand, in px. */
const PULL = 6;

/** What the editor does with a piece: `at` is where on the window it was let go. */
type Hooks = {
  add: () => void,
  edit: (asset: string) => void,
  remove: (asset: string) => void,
  scale: () => number,
  put: (part: Promise<WallpaperPart>, w: number, shape: number, at?: { x: number, y: number }) => void,
};

let hooks: Hooks | null = null;
let row: HTMLElement | null = null, tabs: HTMLElement | null = null;
let kind: string = TRAY[0];
let seen: IntersectionObserver | null = null;
/** Lets go of the piece in hand without putting it anywhere. */
let letGo: (() => void) | null = null;
/** A drag ends in a click on the tile it came from, which is not a press. */
let dragged = false;

export function initTray(panel: HTMLElement, wired: Hooks) {
  hooks = wired;
  row = panel.querySelector('.wp-tray');
  tabs = panel.querySelector('.wp-kinds');
  tabs?.append(...[...TRAY, YOURS].map(name => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.textContent = name;
    tab.addEventListener('click', () => { kind = name; fillTray(); row?.scrollTo({ left: 0 }); });
    return tab;
  }));
  row?.addEventListener('pointerdown', onPress);
  row?.addEventListener('click', e => {
    const tile = tileOf(e);
    if (tile && !dragged) put(tile);
    dragged = false;
  });
  row?.addEventListener('contextmenu', e => {
    e.preventDefault();
    letGo?.();
    const tile = tileOf(e), asset = tile?.dataset.asset;
    if (tile && asset) cutMenu(tile, () => wired.edit(asset), () => wired.remove(asset));
  });
  // A wheel goes along the row, there being nothing above or below it.
  row?.addEventListener('wheel', e => {
    if (!row || e.ctrlKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
    e.preventDefault();
    row.scrollLeft += e.deltaY * (e.deltaMode ? 16 : 1);
  }, { passive: false });
}

/** The tiles of the kind chosen. Asked for again when the board's own pictures change. */
export function fillTray() {
  if (!row) return;
  for (const tab of tabs?.children ?? []) tab.setAttribute('aria-pressed', String(tab.textContent === kind));
  const tiles = kind === YOURS ? [plus(), ...ownPictures().map(hash => tile(assetURL(hash) ?? '', 'Your picture', { asset: hash }))]
    : piecesFrom(wallpaperFamily()).filter(photo => trayOf(photo) === kind)
      .flatMap(photo => PHOTOS[photo][2].map((_, i) => tile(photoURL(photo, i), PHOTOS[photo][0], { photo, i: String(i) })));
  row.replaceChildren(...tiles);
  seen?.disconnect();
  const watch = seen = new IntersectionObserver(entries => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting || !(target instanceof HTMLImageElement)) continue;
      target.src = target.dataset.src ?? '';
      watch.unobserve(target);
    }
  }, { root: row, rootMargin: '0px 200px' });
  for (const img of row.querySelectorAll('img')) watch.observe(img);
}

/** The board's own changed: only their row shows it. */
export const refillTray = () => { if (kind === YOURS) fillTray(); };

/** Whether a piece was in the hand; it is let go. */
export function emptyHand(): boolean {
  if (!letGo) return false;
  letGo();
  return true;
}

function tile(src: string, name: string, data: Record<string, string>): HTMLElement {
  const button = document.createElement('button'), img = document.createElement('img');
  button.type = 'button';
  button.title = name;
  Object.assign(button.dataset, data);
  img.dataset.src = src;
  img.alt = name;
  img.draggable = false;
  img.decoding = 'async';
  button.append(img);
  return button;
}

function plus(): HTMLElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'wp-plus';
  button.title = 'Add your own…';
  button.setAttribute('aria-label', button.title);
  button.append(icon('i-plus'));
  return button;
}

const tileOf = (e: Event) => (e.target instanceof Element ? e.target.closest<HTMLElement>('button') : null);

/** How wide a tile's piece goes in, in the sheet's units, and its shape; null until its picture is there. */
function sizeOf(tile: HTMLElement): { w: number, shape: number } | null {
  const img = tile.querySelector('img');
  if (!img?.naturalWidth) return null;
  const { photo, i } = tile.dataset, shape = img.naturalWidth / img.naturalHeight;
  return { shape, w: photo ? PHOTOS[photo][2][Number(i)][2] : OWN_SIDE * Math.sqrt(shape) };
}

function put(tile: HTMLElement, at?: { x: number, y: number }) {
  if (tile.classList.contains('wp-plus')) { hooks?.add(); return; }
  const size = sizeOf(tile), { photo, i, asset = '' } = tile.dataset;
  if (size) hooks?.put(photo ? stockPart(photo, Number(i)) : Promise.resolve({ asset }), size.w, size.shape, at);
}

function onPress(e: PointerEvent) {
  dragged = false;
  const tile = tileOf(e), size = tile && sizeOf(tile);
  if (!tile || !size || e.button || letGo) return;
  const done = new AbortController(), { signal } = done;
  let ghost: HTMLImageElement | null = null;
  letGo = () => { done.abort(); ghost?.remove(); letGo = null; };
  const move = (p: PointerEvent) => {
    if (p.pointerId !== e.pointerId) return;
    if (!ghost) {
      if (Math.hypot(p.clientX - e.clientX, p.clientY - e.clientY) < PULL) return;
      ghost = document.createElement('img');
      ghost.className = tile.dataset.photo ? 'wp-ghost is-stock' : 'wp-ghost';
      ghost.alt = '';
      ghost.src = tile.querySelector('img')?.src ?? '';
      ghost.style.width = `${size.w * (hooks?.scale() ?? 1)}px`;
      document.body.append(ghost);
      dragged = true;
    }
    // On the right half everything is turned over.
    ghost.style.transform = `translate(${p.clientX}px, ${p.clientY}px) translate(-50%, -50%)${p.clientX > innerWidth / 2 ? ' scaleX(-1)' : ''}`;
  };
  addEventListener('pointermove', move, { signal });
  addEventListener('pointerup', p => {
    if (p.pointerId !== e.pointerId) return;
    const out = !!ghost && !document.elementFromPoint(p.clientX, p.clientY)?.closest('#wallpaper-picker');
    letGo?.();
    if (out) put(tile, { x: p.clientX, y: p.clientY });
  }, { signal });
  // A finger along the row scrolls it, which takes the pointer away.
  addEventListener('pointercancel', p => { if (p.pointerId === e.pointerId) letGo?.(); }, { signal });
}
