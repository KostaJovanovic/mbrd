// The wallpaper chooser: a panel at the foot of the window with a small picture
// of every wallpaper, the sidebar shut and the board zoomed out so far that the
// edges show the whole of the one chosen. The choice is the board's
// (ui/wallpaper.ts); the small pictures are fetched as they are scrolled to. On a
// phone it is a sheet with one row, and the corners it covers are lifted over it.

import { board, bus } from '../state.ts';
import type { Point } from '../geometry.ts';
import { travelMs, type Viewport } from '../canvas/viewport.ts';
import { close as closeSidebar } from './sidebar.ts';
import { addWallpaperPictures, chosenWallpaper, setChosenWallpaper, phoneShaped, wallpaperFamily } from './wallpaper.ts';
import { customLayout, customNumber, photoURL, piecesFrom } from './wallpaper-pieces.ts';
import { PHOTOS } from './wallpaper-photos.ts';
import { assetURL } from '../storage/assets.ts';

/** The zoom at which each side has all the room it ever gets (edgeShare()). */
const WHOLE_ZOOM = 0.6;

let vp: Viewport | null = null;
let panel: HTMLElement | null = null;
let grid: HTMLElement | null = null;
/** Fetches each small picture as it is scrolled to. */
let seen: IntersectionObserver | null = null;
/** The view to go back to, and the one this went to: moved from there by hand, it is left alone. */
let before: { pan: Point, zoom: number } | null = null;
let went: { pan: Point, zoom: number } | null = null;

export function initWallpaperPicker(viewport: Viewport) {
  vp = viewport;
  panel = document.getElementById('wallpaper-picker');
  grid = panel?.querySelector('.wp-grid') ?? null;
  grid?.addEventListener('click', e => {
    const tile = e.target instanceof Element ? e.target.closest<HTMLElement>('button') : null;
    if (tile) setChosenWallpaper(tile.dataset.piece ?? '');
  });
  // Capture, so an open chooser has the arrows before the board, which moves by them.
  addEventListener('keydown', onArrow, true);
  panel?.querySelector('.wp-add')?.addEventListener('click', () => { void addWallpaperPictures(); });
  panel?.querySelector('.wp-done')?.addEventListener('click', () => closeWallpaperPicker());
  bus.on('settings', (key: unknown) => { if (key === 'wallpaper') { drawCustoms(); mark(); } });
  // Another board, or a tour, takes the view for itself.
  bus.on('board:load', () => closeWallpaperPicker(false));
  bus.on('tour:at', () => closeWallpaperPicker(false));
}

const isOpen = () => !!panel && !panel.hidden && panel.classList.contains('is-up');

/** An arrow chooses the picture beside the one the board has, or above or below it. */
function onArrow(e: KeyboardEvent) {
  if (!isOpen() || !panel || !grid || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  // Not a dialog's or a text field's.
  if (e.target !== document.body && !(e.target instanceof Node && panel.contains(e.target))) return;
  const tiles = [...grid.querySelectorAll<HTMLElement>('button')];
  const row = tiles.filter(t => t.offsetTop === tiles[0].offsetTop).length;
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -row, ArrowDown: row }[e.key];
  if (!step) return;
  e.preventDefault();
  e.stopPropagation();
  const at = tiles.findIndex(t => t.getAttribute('aria-pressed') === 'true');
  const next = at < 0 ? tiles[0] : tiles[at + step];
  if (!next) return;
  setChosenWallpaper(next.dataset.piece ?? '');
  next.focus({ preventScroll: true });
  next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

export function openWallpaperPicker() {
  if (!panel || !grid || !vp || isOpen()) return;
  grid.replaceChildren(tile(''), ...piecesFrom(wallpaperFamily()).map(tile));
  drawnCustoms = '';
  drawCustoms();
  before = { pan: { ...vp.pan }, zoom: vp.zoom };
  // The middle of what the sidebar leaves, read before it shuts: its own pan
  // back would be cut short by the zoom.
  const room = vp.room();
  const middle = vp.toWorld((room.left + room.right) / 2, (room.top + room.bottom) / 2);
  closeSidebar();
  went = null;
  // A phone's corners look the same at every zoom, so the view stays; a Feed goes up to its title.
  if (phoneShaped()) document.getElementById('mobile-feed')?.scrollTo({ top: 0, behavior: 'smooth' });
  else if (!vp.isMobile) {
    before.pan = { x: middle.x, y: middle.y };
    went = { pan: middle, zoom: Math.min(vp.zoom, WHOLE_ZOOM) };
    travel(went);
  }
  panel.hidden = false;
  document.documentElement.style.setProperty('--wp-sheet', `${panel.offsetHeight}px`);
  // By hand and not loading="lazy", which takes a screenful past the window and
  // so all of them. A row ahead of the scroll.
  seen?.disconnect();
  const watch = seen = new IntersectionObserver(entries => {
    for (const { isIntersecting, target } of entries) {
      if (!isIntersecting || !(target instanceof HTMLImageElement)) continue;
      target.src = target.dataset.src ?? '';
      watch.unobserve(target);
    }
  }, { root: grid, rootMargin: '110px' });
  for (const img of grid.querySelectorAll('img')) watch.observe(img);
  mark();
  // A frame for the transition to have somewhere to start from.
  requestAnimationFrame(() => {
    panel?.classList.add('is-up');
    const on = grid?.querySelector<HTMLElement>('[aria-pressed="true"]');
    on?.scrollIntoView({ block: 'nearest', inline: 'center' });
    on?.focus({ preventScroll: true });
  });
}

/** Shut it, and answer whether it was open, for Escape. */
export function closeWallpaperPicker(back = true): boolean {
  if (!isOpen() || !panel || !vp) return false;
  const held = document.activeElement;
  if (held instanceof HTMLElement && panel.contains(held)) held.blur();
  panel.classList.remove('is-up');
  setTimeout(() => { if (panel && !isOpen()) panel.hidden = true; }, 200);
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-3;
  if (back && before && went && near(vp.zoom, went.zoom) && near(vp.pan.x, went.pan.x) && near(vp.pan.y, went.pan.y)) travel(before);
  return true;
}

/** To a view whether or not the zoom is locked: the lock is on the hand, and this puts it back after. */
function travel(to: { pan: Point, zoom: number }) {
  if (!vp) return;
  const locked = vp.zoomLocked;
  vp.zoomLocked = false;
  vp.viewTo(to.pan, to.zoom, travelMs());
  vp.zoomLocked = locked;
}

/** One small picture, or with no name the palette's pick. */
function tile(name: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.piece = name;
  if (!name) { button.textContent = 'Auto'; return button; }
  const img = document.createElement('img');
  img.dataset.src = photoURL(name);
  img.alt = '';
  button.title = PHOTOS[name][0];
  button.setAttribute('aria-label', PHOTOS[name][0]);
  button.append(img);
  return button;
}

/** The board's own as the tiles last showed them. */
let drawnCustoms = '';

/** A tile for each of the board's own wallpapers, after Auto, made again when they change. */
function drawCustoms() {
  const { customs } = board.wallpaper;
  if (!grid || panel?.hidden && drawnCustoms || JSON.stringify(customs) === drawnCustoms) return;
  drawnCustoms = JSON.stringify(customs);
  for (const old of grid.querySelectorAll('.wp-custom')) old.remove();
  grid.firstElementChild?.after(...customs.map(({ n, parts }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'wp-custom';
    button.dataset.piece = `custom-${n}`;
    const sheet = document.createElement('div');
    const imgs = parts.map(hash => { const img = document.createElement('img'); img.alt = ''; img.src = assetURL(hash) || ''; return img; });
    void Promise.allSettled(imgs.map(img => img.decode())).then(() => {
      const { parts: at } = customLayout(imgs.map(img => img.naturalWidth / img.naturalHeight || 1));
      imgs.forEach((img, i) => Object.assign(img.style, { left: `${at[i][0] / 6}%`, top: `${at[i][1] / 10}%`, width: `${at[i][2] / 6}%`, height: `${at[i][3] / 10}%` }));
    });
    sheet.append(...imgs.reverse());
    const name = document.createElement('span');
    name.textContent = `Custom ${n}`;
    button.append(sheet, name);
    return button;
  }));
  grid.querySelector(`[data-piece="custom-${customNumber(chosenWallpaper())}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

/** The ring on the one the board has. */
function mark() {
  if (!grid || panel?.hidden) return;
  const on = chosenWallpaper();
  for (const button of grid.querySelectorAll<HTMLElement>('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.piece === on));
  }
}
