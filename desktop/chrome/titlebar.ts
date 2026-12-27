// The title bar page: mark, drawn menus, board name and window buttons. The
// board is a separate view below, so everything arrives through mbrdChrome. A port of FileAnalyser's chrome/titlebar.js.

import type { ChromeBridge, MenuModel, Subject, UpdateOffer, UpdateState, WinState } from './bridge.ts';
import { followLook } from './look.ts';

declare global {
  interface Window {
    mbrdChrome?: ChromeBridge;
  }
}

type Glyph = 'min' | 'max' | 'restore' | 'close';

/* In the 16px box of web/assets/icons.svg, whose close this is. */
const SVG_NS = 'http://www.w3.org/2000/svg';
const GLYPH: Record<Glyph, [string, Record<string, string>][]> = {
  min: [['path', { d: 'M3.5 8h9' }]],
  max: [['rect', { x: '3.5', y: '3.5', width: '9', height: '9' }]],
  restore: [
    ['path', { d: 'M6 3h7v7' }],
    ['rect', { x: '3', y: '5.5', width: '7.5', height: '7.5' }],
  ],
  close: [['path', { d: 'M4 4l8 8M12 4l-8 8' }]],
};

const bridge = window.mbrdChrome;
const isMac = bridge?.platform === 'darwin';

function icon(name: Glyph, extra = ''): Element {
  const svg = document.createElementNS(SVG_NS, 'svg');
  const attrs = { class: `tb-ico ${extra}`.trim(), viewBox: '0 0 16 16', 'aria-hidden': 'true', focusable: 'false' };
  for (const [key, value] of Object.entries(attrs)) svg.setAttribute(key, value);
  for (const [tag, shape] of GLYPH[name]) {
    const part = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(shape)) part.setAttribute(key, value);
    svg.append(part);
  }
  return svg;
}

function button(cls: string, label: string, ...inner: Element[]): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `tb-btn ${cls}`;
  b.title = label;
  b.setAttribute('aria-label', label);
  b.append(...inner);
  return b;
}

/** The window's state, on <html>, for the maximise glyph and the unfocused look. */
function applyState(state: WinState): void {
  const classes = document.documentElement.classList;
  classes.toggle('win-max', state.maximized);
  classes.toggle('win-full', state.fullScreen);
  classes.toggle('win-focused', state.focused);
}

/* Each open menu is its own window (panel.ts), since the board view composites
   above this page. Main owns the panel, the bar owns which title is lit. */
let openMenu: HTMLElement | null = null;
/** Opened by a click, so it stays when the pointer leaves (main.ts). */
let pinned = false;

/* `menu-open` makes the bar no-drag, or a press on it drags the window instead
   of closing the menu. */
function markClosed(): void {
  openMenu?.classList.remove('is-open');
  openMenu = null;
  pinned = false;
  document.documentElement.classList.remove('menu-open');
}

function closeMenu(): void {
  if (!openMenu) return;
  markClosed();
  bridge?.closeMenu();
}

function showMenu(entry: HTMLElement, click: boolean): void {
  openMenu?.classList.remove('is-open');
  entry.classList.add('is-open');
  openMenu = entry;
  pinned ||= click;
  document.documentElement.classList.add('menu-open');
  // Page coordinates; only main knows where the window is.
  const box = entry.getBoundingClientRect();
  bridge?.openMenu(entry.dataset.menu ?? '', Math.round(box.left), Math.round(box.bottom), click);
}

function menuEntry(menu: MenuModel): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'tb-menu';
  wrap.dataset.menu = menu.id;
  const title = document.createElement('button');
  title.type = 'button';
  title.className = 'tb-btn tb-menu-title';
  title.textContent = menu.label;
  title.setAttribute('aria-haspopup', 'true');
  title.addEventListener('click', () => {
    if (openMenu === wrap && pinned) closeMenu();
    else showMenu(wrap, true);
  });
  // Pointing opens. Not in a window behind another app's, nor with a button held.
  wrap.addEventListener('mouseenter', e => {
    bridge?.overMenu(true);
    if (openMenu === wrap || e.buttons) return;
    if (openMenu || document.documentElement.classList.contains('win-focused')) showMenu(wrap, false);
  });
  wrap.addEventListener('mouseleave', () => bridge?.overMenu(false));
  wrap.append(title);
  return wrap;
}

// A press anywhere on the bar but the open title closes the menu. A press
// outside this window closes it through main, when the panel loses focus.
document.addEventListener('pointerdown', e => {
  if (openMenu && !(e.target instanceof Node && openMenu.contains(e.target))) closeMenu();
}, true);
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeMenu();
});

/** The Update button, shown only while updates.ts has something to say and the
 *  page's update box is closed. A press opens that box. */
function updateButton(api: ChromeBridge): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'tb-btn tb-update';
  btn.hidden = true;
  const svg = document.createElementNS(SVG_NS, 'svg');
  for (const [key, value] of Object.entries({
    width: '12', height: '12', viewBox: '0 0 12 12', 'aria-hidden': 'true', focusable: 'false',
    fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
  })) svg.setAttribute(key, value);
  const arrow = document.createElementNS(SVG_NS, 'path');
  arrow.setAttribute('d', 'M6 1.5v7M3 5.5l3 3 3-3M2 10.5h8');
  svg.append(arrow);
  const word = document.createElement('span');
  word.className = 'tb-update-word';
  word.textContent = 'Update';
  // titlebar.css sizes this box to "000%", so the button keeps one width.
  const count = document.createElement('span');
  count.className = 'tb-update-count';
  count.hidden = true;
  const figure = document.createElement('span');
  count.append(figure);
  btn.append(svg, word, count);
  btn.addEventListener('click', () => api.update());
  return btn;
}

/** The word the button says in each state. The tooltip carries the sentence. */
const WORDS: Record<UpdateState, (offer: UpdateOffer) => string> = {
  available: () => 'Update',
  downloading: () => 'Downloading',
  installing: () => 'Restarting',
  manual: () => 'Update',
  failed: () => 'Retry update',
  checking: () => 'Checking for updates',
  current: () => 'Up to date',
  absent: () => 'No update for this system yet',
  dev: () => 'No updates in a dev copy',
};

/** The states in which a press does something. */
const PRESSABLE = new Set<UpdateState>(['available', 'manual', 'failed', 'downloading']);

function paintUpdate(btn: HTMLButtonElement, offer: UpdateOffer | null): void {
  btn.hidden = !offer;
  if (!offer) return;
  const word = btn.querySelector('.tb-update-word');
  if (word) word.textContent = WORDS[offer.state](offer);
  const count = btn.querySelector<HTMLElement>('.tb-update-count');
  const figure = count?.querySelector('span');
  if (count && figure) {
    count.hidden = offer.state !== 'downloading';
    figure.textContent = `${Math.round((offer.progress ?? 0) * 100)}%`;
  }
  btn.dataset.state = offer.state;
  btn.title = offer.note;
  btn.setAttribute('aria-label', offer.note);
  btn.disabled = !PRESSABLE.has(offer.state);
  btn.style.setProperty('--progress', String(offer.progress ?? 0));
}

/** The board's name and the dirty mark, forwarded by main from setDocument. */
function paintSubject(el: HTMLElement, subject: Subject): void {
  el.textContent = subject.title || 'Untitled board';
  el.toggleAttribute('data-dirty', subject.dirty);
}

function build(api: ChromeBridge): void {
  document.documentElement.classList.toggle('mac', isMac);
  const bar = document.createElement('div');
  bar.id = 'titlebar';

  // Not on macOS, where the traffic lights sit in this corner.
  const mark = document.createElement('img');
  mark.className = 'tb-mark';
  // The icon chosen in Settings (web/assets/js/ui/app-icon.ts).
  const paintMark = () => {
    const id = localStorage.getItem('mbrd.appIcon') ?? '';
    // The default too small for its flowers, as in a tab.
    mark.src = /^[a-z-]{1,40}$/.test(id) && id !== 'letter-m' ? `/assets/img/app-icons/${id}.png` : '/assets/img/icon-tab.png';
  };
  paintMark();
  addEventListener('storage', e => { if (!e.key || e.key === 'mbrd.appIcon') paintMark(); });
  mark.alt = '';
  mark.width = 16;
  mark.height = 16;
  mark.hidden = isMac;

  let menubar = document.createElement('div');
  menubar.className = 'tb-menubar';
  const subject = document.createElement('div');
  subject.className = 'tb-subject';

  // macOS keeps its own three buttons, and a second set would be one too many.
  const controls = document.createElement('div');
  controls.className = 'tb-ctl';
  controls.hidden = isMac;
  const minBtn = button('tb-min', 'Minimise', icon('min'));
  const maxBtn = button('tb-max', 'Maximise', icon('max', 'tb-ico-max'), icon('restore', 'tb-ico-restore'));
  const closeBtn = button('tb-close', 'Close', icon('close'));
  minBtn.addEventListener('click', () => api.minimize());
  maxBtn.addEventListener('click', () => api.toggleMaximize());
  closeBtn.addEventListener('click', () => api.close());
  controls.append(minBtn, maxBtn, closeBtn);
  const update = updateButton(api);

  const left = document.createElement('div');
  left.className = 'tb-side';
  left.append(mark, menubar);
  const right = document.createElement('div');
  right.className = 'tb-side';
  right.append(update, controls);
  bar.append(left, subject, right);
  document.body.append(bar);

  // The OS maximises on double-click only when it draws the frame.
  bar.addEventListener('dblclick', e => {
    if (e.target instanceof Element && e.target.closest('button')) return;
    api.toggleMaximize();
  });

  api.menuModel().then(model => {
    const next = document.createElement('div');
    next.className = 'tb-menubar';
    next.append(...model.map(menuEntry));
    menubar.replaceWith(next);
    menubar = next;
  }).catch(() => { /* no drawn menus is survivable: every entry has an accelerator */ });

  api.onState(applyState);
  // The panel is another window, so the bar cannot see it dismissed. Main says so.
  api.onMenuClosed(markClosed);
  api.onSubject(next => paintSubject(subject, next));
  api.onUpdate(next => paintUpdate(update, next));

  // --tb-h in titlebar.css; a zoom or DPI change moves it.
  const report = () => api.height(bar.getBoundingClientRect().height);
  report();
  addEventListener('resize', report);
  document.fonts.ready.then(report).catch(() => {});
  // Asks for the current state.
  api.ready();
}

followLook();

if (bridge) build(bridge);
