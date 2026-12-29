// The wallpaper chooser: a panel at the foot of the window with a small picture
// of every wallpaper, the sidebar shut and the board zoomed out so far that the
// edges show the whole of the one chosen. The choice is the board's
// (ui/wallpaper.ts); the small pictures are fetched as they are scrolled to. On a
// phone it is a sheet with one row, and the corners it covers are lifted over it.
// While it is open a press on a picture card cuts that picture out, and files
// dropped or pasted, into the box of cut-outs (ui/cutout-box.ts) that wallpapers
// are made from; while one is edited, into that one too. Edit swaps the small
// pictures for the editor's tools (ui/wallpaper-editor.ts).

import { board, bus, byId, undoAction } from '../state.ts';
import type { Point } from '../geometry.ts';
import { travelMs, type Viewport } from '../canvas/viewport.ts';
import { itemIdFromEvent } from '../canvas/items.ts';
import { close as closeSidebar } from './sidebar.ts';
import { closeWallpaperEditor, initWallpaperEditor, openWallpaperEditor, wallpaperSpot } from './wallpaper-editor.ts';
import { addToWallpaper, cardSource, chosenWallpaper, removeCustomWallpaper, setChosenWallpaper, phoneShaped, wallpaperFamily } from './wallpaper.ts';
import { fromFiles, openCutouts } from './cutout-box.ts';
import { ask } from './dialog.ts';
import { openAnchored } from './menu.ts';
import { customLayout, customNumber, photoName, photoURL, piecesFrom } from './wallpaper-pieces.ts';
import { assetURL } from '../storage/assets.ts';
import { filesFrom } from '../import/drop.ts';
import { toast } from '../notify.ts';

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
  grid?.addEventListener('contextmenu', e => {
    e.preventDefault();
    const tile = e.target instanceof Element ? e.target.closest<HTMLElement>('.wp-custom') : null;
    if (tile) customMenu(tile, tile.dataset.piece ?? '');
  });
  // Capture, so an open chooser has the arrows before the board, which moves by them.
  addEventListener('keydown', onArrow, true);
  panel?.querySelector('.wp-box')?.addEventListener('click', () => { void openCutouts(); });
  panel?.querySelector('.wp-close')?.addEventListener('click', () => closeWallpaperPicker());
  // The editor's own way back to the small pictures; it has no head.
  panel?.querySelector('.wp-done')?.addEventListener('click', () => closeWallpaperEditor());
  if (panel) initWallpaperEditor(panel);
  panel?.querySelector('.wp-edit')?.addEventListener('click', edit);
  panel?.querySelector('.wp-remove')?.addEventListener('click', () => { void remove(chosenWallpaper()); });
  addEventListener('resize', mark, { passive: true });
  // Capture, on the window: ahead of the board, which would pick the card up.
  addEventListener('pointerdown', onCardPress, true);
  addEventListener('dblclick', e => { if (pictureUnder(e)) e.stopPropagation(); }, true);
  // Capture again: ahead of the board's own drop and paste (import/drop.ts).
  for (const type of ['dragenter', 'dragover', 'dragleave', 'drop'] as const) addEventListener(type, onDrag, true);
  addEventListener('paste', onPaste, true);
  bus.on('settings', (key: unknown) => { if (key === 'wallpaper') { drawCustoms(); mark(); } });
  // Another board, or a tour, takes the view for itself.
  bus.on('board:load', () => closeWallpaperPicker(false));
  bus.on('tour:at', () => closeWallpaperPicker(false));
}

/** The editor on the wallpaper chosen. */
function edit() {
  // The whole of each side has to show to be put anywhere on it.
  if (vp && vp.zoom > WHOLE_ZOOM) travel({ pan: { ...vp.pan }, zoom: WHOLE_ZOOM });
  void openWallpaperEditor();
}

/** A phone's corners are picked out of the whole, which is laid out on a wider window. */
const editable = () => !vp?.isMobile && !phoneShaped();

/** One of the board's own taken away once that is sure, with the way back. */
async function remove(name: string) {
  const called = `Custom ${customNumber(name)}`;
  if (await ask({ title: `Remove ${called}?`, body: 'Its cut-outs stay in Your cut-outs.', go: 'Remove' }) !== 'go') return;
  removeCustomWallpaper(name);
  toast(`${called} removed`, '', undoAction());
}

/** The menu on one of the board's own. */
function customMenu(tile: HTMLElement, name: string) {
  openAnchored(tile.getBoundingClientRect(), [
    { label: 'Edit', icon: 'i-pen', hidden: !editable(), action: () => { setChosenWallpaper(name); edit(); } },
    { label: 'Remove', icon: 'i-delete', danger: true, action: () => { void remove(name); } },
  ], { label: `Custom ${customNumber(name)}`, owner: tile, focus: true });
}

const isOpen = () => !!panel &&!panel.hidden && panel.classList.contains('is-up');

/** The picture card under a press while the chooser is up, and the editor is not. */
function pictureUnder(e: MouseEvent) {
  if (!isOpen() || panel?.classList.contains('is-editing') || e.button !== 0) return null;
  const item = byId(itemIdFromEvent(e.target) ?? '');
  return item?.type === 'image' && item.asset ? item : null;
}

/** A press on a picture card, let go where it began, cuts that picture out. */
function onCardPress(e: PointerEvent) {
  const item = pictureUnder(e);
  if (!item) return;
  e.stopPropagation();
  e.preventDefault();
  const done = new AbortController();
  const end = (up: PointerEvent) => {
    if (up.pointerId !== e.pointerId) return;
    done.abort();
    if (up.type === 'pointerup' && Math.hypot(up.clientX - e.clientX, up.clientY - e.clientY) < 8) void openCutouts([cardSource(item)].flatMap(card => card ?? []));
  };
  addEventListener('pointerup', end, { capture: true, signal: done.signal });
  addEventListener('pointercancel', end, { capture: true, signal: done.signal });
}

let dragEnds: ReturnType<typeof setTimeout> | undefined;

/** Files held over the window or let go there, the panel ringed meanwhile. */
function onDrag(e: DragEvent) {
  const data = e.dataTransfer;
  // The box over the chooser takes its own.
  if (!isOpen() || !data || (e.target instanceof Element && e.target.closest('dialog')) || !data.types.some(type => type === 'Files' || type === 'text/uri-list')) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  clearTimeout(dragEnds);
  const root = document.documentElement;
  if (e.type !== 'drop') {
    data.dropEffect = 'copy';
    root.classList.add('is-wallpaper-drop');
    // Said again every few hundred ms while it is over the window; no leave can be counted on.
    dragEnds = setTimeout(() => root.classList.remove('is-wallpaper-drop'), 600);
    return;
  }
  root.classList.remove('is-wallpaper-drop');
  const spot = wallpaperSpot(e.clientX, e.clientY);
  void filesFrom(data).then(({ files }) => take(files, spot));
}

function take(files: readonly File[], spot?: Point) {
  const pictures = files.filter(file => file.type.startsWith('image/'));
  if (!pictures.length) toast('Only picture files can go in a wallpaper', 'error');
  else if (panel?.classList.contains('is-editing')) void addToWallpaper(fromFiles(pictures), spot);
  else void openCutouts(fromFiles(pictures));
}

function onPaste(e: ClipboardEvent) {
  if (!isOpen() || (e.target instanceof Element && e.target.closest('input, textarea, dialog[open], [contenteditable="true"]'))) return;
  const files = [...e.clipboardData?.files ?? []];
  // Text and cards still paste on the board from the chooser, but not out of sight under the editor.
  if (!files.length && !panel?.classList.contains('is-editing')) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  take(files);
}

/** An arrow chooses the picture beside the one the board has, or above or below it. */
function onArrow(e: KeyboardEvent) {
  if (!isOpen() || !panel || !grid || panel.classList.contains('is-editing') || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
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
  // Not the board's own, which have their pictures already and would lose them.
  for (const img of grid.querySelectorAll('img[data-src]')) watch.observe(img);
  mark();
  // A frame for the transition to have somewhere to start from.
  requestAnimationFrame(() => {
    panel?.classList.add('is-up');
    // On the root as well, for the wallpaper, which comes before it in index.html.
    document.documentElement.classList.add('is-picking-wallpaper');
    const on = grid?.querySelector<HTMLElement>('[aria-pressed="true"]');
    on?.scrollIntoView({ block: 'nearest', inline: 'center' });
    on?.focus({ preventScroll: true });
  });
}

/** Shut it, and answer whether it was open, for Escape. */
export function closeWallpaperPicker(back = true): boolean {
  if (!isOpen() || !panel || !vp) return false;
  // Escape steps out of the editor first; anything else shuts both.
  if (closeWallpaperEditor()) {
    if (back) return true;
    // The first may only have let go of a piece in hand.
    while (closeWallpaperEditor()) ;
  }
  const held = document.activeElement;
  if (held instanceof HTMLElement && panel.contains(held)) held.blur();
  panel.classList.remove('is-up');
  document.documentElement.classList.remove('is-picking-wallpaper');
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

const label = (text: string) => { const el = document.createElement('span'); el.textContent = text; el.title = text; return el; };

/** One small picture over its name, or with no name the palette's pick. */
function tile(name: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.dataset.piece = name;
  const art = document.createElement('div');
  if (!name) { art.textContent = 'Auto'; button.append(art); return button; }
  const img = document.createElement('img');
  img.dataset.src = photoURL(name);
  img.alt = '';
  art.append(img);
  button.append(art, label(photoName(name)));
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
    const art = document.createElement('div'), sheet = document.createElement('div');
    const imgs = parts.map(({ asset, stock }) => { const img = document.createElement('img'); img.alt = ''; img.classList.toggle('is-stock', !!stock); img.src = assetURL(asset) || ''; return img; });
    void Promise.allSettled(imgs.map(img => img.decode())).then(() => {
      const { parts: at } = customLayout(imgs.map(img => img.naturalWidth / img.naturalHeight || 1), parts);
      imgs.forEach((img, i) => Object.assign(img.style, { left: `${at[i][0] / 6}%`, top: `${at[i][1] / 10}%`, width: `${at[i][2] / 6}%`, height: `${at[i][3] / 10}%`, rotate: `${parts[i].at?.[3] ?? 0}deg`, scale: parts[i].flip ? '-1 1' : '' }));
    });
    // A copy: turned round in place, each picture would get the place of another.
    sheet.append(...[...imgs].reverse());
    art.append(sheet);
    button.append(art, label(`Custom ${n}`));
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
  panel?.querySelector('.wp-edit')?.toggleAttribute('hidden', !editable());
  panel?.querySelector('.wp-remove')?.toggleAttribute('hidden', !customNumber(on));
}
