// The chip over the marked connection line: arrows, dash, label, remove, More.
// Moved on every paint and view change, rebuilt only for another line: a
// rebuild replays the entrance and drops keyboard focus.

import { icon } from '../util.ts';
import { activeConnectionAnchor, onActiveConnectionMove } from '../canvas/web.ts';
import type { Viewport } from '../canvas/viewport.ts';
import type { ConnDir, ConnStyle, ConnMeta } from '../board-model.ts';
import { CONN_DIRECTIONS, CONN_STYLES } from '../board-model.ts';

/** A pair of card ids, which is what a connection is. */
interface Conn {
  a: string;
  b: string;
}

/** The commands this chip presses. Declared here: commands.ts imports this module. */
export interface ConnChipCommands {
  activeConnection?: () => Conn | null;
  connectionStyle: (a: string, b: string) => ConnMeta | null;
  setConnectionStyle: (a: string, b: string, patch: ConnMeta) => boolean;
  editConnectionLabel: (a: string, b: string) => void;
  deleteActiveConnection: () => boolean;
  contextMenu: (x: number, y: number, id: string | null, count: number) => void;
}

const DIR_ICON = {
  none: 'i-connect', fwd: 'i-arrow-fwd', back: 'i-arrow-back', both: 'i-arrow-both',
} satisfies Record<ConnDir, string>;
const DIR_TITLE = {
  none: 'No arrows', fwd: 'Arrow one end', back: 'Arrow other end', both: 'Arrows both ends',
} satisfies Record<ConnDir, string>;
const STYLE_ICON = {
  solid: 'i-line-solid', dashed: 'i-line-dashed', dotted: 'i-line-dotted',
} satisfies Record<ConnStyle, string>;
const STYLE_TITLE = {
  solid: 'Solid line', dashed: 'Dashed line', dotted: 'Dotted line',
} satisfies Record<ConnStyle, string>;

let cmds: ConnChipCommands | null = null;
let vp: Viewport | null = null;
let node: HTMLDivElement | null = null;
/** The chip's own size, measured once per build - see place(). */
let size = { w: 0, h: 0 };
/** The line the chip is built for: its two card ids. */
let pair = '';
/** The two cycling buttons and the label button, repainted in place. */
let dirBtn: HTMLButtonElement | null = null;
let styleBtn: HTMLButtonElement | null = null;
let labelBtn: HTMLButtonElement | null = null;
/** Where the line's midpoint last landed on screen, for the menu this opens. */
let anchor = { x: 0, y: 0 };

export function initConnChip(commands: ConnChipCommands, viewport: Viewport | null): void {
  cmds = commands;
  vp = viewport;
  // Both are needed: a pan or zoom inside the culled rectangle does not repaint.
  onActiveConnectionMove(syncConnChip);
  vp?.onChange(syncConnChip);
  addEventListener('resize', syncConnChip);
}

/** Show, move or hide the chip from what the board says. Cheap with no line marked. */
export function syncConnChip(): void {
  if (!cmds || !vp) return;
  const conn = cmds.activeConnection?.();
  const at = conn ? activeConnectionAnchor() : null;
  if (!conn || !at) { closeConnChip(); return; }

  const meta: ConnMeta = cmds.connectionStyle(conn.a, conn.b) || {};
  const next = `${conn.a}\0${conn.b}`;
  if (next !== pair) { build(conn); pair = next; }
  paint(meta.dir || 'none', meta.style || 'solid', !!meta.label);
  place(at);
}

/** A chip playing its exit, kept so a new one can take its id at once. */
let leaving: HTMLDivElement | null = null;
/** Fallback for the exit, when animationend never comes (a hidden tab). */
const LEAVE_MS = 400;
/** Whether the chip has been placed since it was built - see place(). */
let placed = false;

/** Take the chip away. Nothing to remember: the next one is built from the board. */
function closeConnChip(): void {
  if (node) leave(node);
  node = null;
  pair = '';
  dirBtn = styleBtn = labelBtn = null;
}

/** Out the way it came, as every menu-cloth panel goes (ctx-out, menu.css).
 *  Inert at once, so nothing is pressed on a chip that is already closed. */
function leave(el: HTMLDivElement): void {
  flushLeaving();
  leaving = el;
  el.setAttribute('inert', '');
  el.classList.add('is-leaving');
  const done = () => {
    clearTimeout(timer);
    el.remove();
    if (leaving === el) leaving = null;
  };
  const timer = setTimeout(done, LEAVE_MS);
  el.addEventListener('animationend', done, { once: true });
}

function flushLeaving(): void {
  leaving?.remove();
  leaving = null;
}

function build(conn: Conn): void {
  node?.remove();
  flushLeaving();
  placed = false;
  node = document.createElement('div');
  node.id = 'conn-chip';
  // Not a toolbar and not a menu: a small group of buttons about one thing.
  // Named so a screen reader says what it is before it says what is in it.
  node.setAttribute('role', 'group');
  node.setAttribute('aria-label', 'Connection');

  const set = (patch: ConnMeta) => cmds!.setConnectionStyle(conn.a, conn.b, patch);
  // Read at the press, not at the build: the chip outlives a change now.
  const now = () => cmds!.connectionStyle(conn.a, conn.b) || {};
  // The icon is the current state; a press walks to the next.
  const nextIn = <T>(ring: readonly T[], now: T): T => ring[(ring.indexOf(now) + 1) % ring.length];

  // Placeholder faces: paint() runs straight after, before the frame is drawn.
  dirBtn = button(DIR_ICON.none, DIR_TITLE.none,
    () => set({ dir: nextIn(CONN_DIRECTIONS, now().dir || 'none') }));
  styleBtn = button(STYLE_ICON.solid, STYLE_TITLE.solid,
    () => set({ style: nextIn(CONN_STYLES, now().style || 'solid') }));
  labelBtn = button('i-style', 'Add a label', () => cmds!.editConnectionLabel(conn.a, conn.b));
  node.append(
    dirBtn,
    styleBtn,
    labelBtn,
    // Opened at the line, not the chip: the menu hit-tests the point it is given.
    button('i-more', 'More', () => cmds!.contextMenu(anchor.x, anchor.y, null, 0)),
    button('i-delete', 'Remove connection', () => cmds!.deleteActiveConnection(), true),
  );

  // Measured once here: a read in place() would flush layout every frame of a pan.
  node.style.visibility = 'hidden';
  document.body.append(node);
  const rect = node.getBoundingClientRect();
  size = { w: rect.width, h: rect.height };
  node.style.visibility = '';
}

function button(name: string, title: string, action: () => void, danger = false): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.title = title;
  b.setAttribute('aria-label', title);
  if (danger) b.className = 'is-danger';
  b.append(icon(name));
  b.addEventListener('click', () => action());
  return b;
}

/** Show the line's current settings on the chip, without rebuilding it. */
function paint(dir: ConnDir, style: ConnStyle, labelled: boolean): void {
  relabel(dirBtn, DIR_ICON[dir], DIR_TITLE[dir]);
  relabel(styleBtn, STYLE_ICON[style], STYLE_TITLE[style]);
  relabel(labelBtn, 'i-style', labelled ? 'Change label' : 'Add a label');
}

/** One button's icon and name, rewritten only when they changed. */
function relabel(b: HTMLButtonElement | null, name: string, title: string): void {
  if (!b || (b.dataset.icon === name && b.title === title)) return;
  b.dataset.icon = name;
  b.title = title;
  b.setAttribute('aria-label', title);
  b.replaceChildren(icon(name));
}

/**
 * Put the chip above the line's middle: flipped below, not clamped, when there
 * is no room, or it lands under the pointer. Clamped sideways.
 */
function place(at: { x: number; y: number }): void {
  if (!node) return;
  const p = vp!.toScreen(at.x, at.y);
  anchor = { x: p.x, y: p.y };
  const gap = 16;
  const pad = 8;
  let y = p.y - gap - size.h;
  const above = y >= pad;
  if (!above) y = p.y + gap;
  const x = Math.min(Math.max(pad, p.x - size.w / 2), innerWidth - size.w - pad);
  node.style.left = Math.round(x) + 'px';
  node.style.top = Math.round(y) + 'px';
  // The entrance grows out of the line, from the edge that faces it. Decided at
  // the first placing only: a flip during a pan would change the animation's
  // name, and a new name replays the entrance.
  if (!placed) {
    placed = true;
    const ox = size.w > 0 ? Math.round(Math.max(0, Math.min(100, ((p.x - x) / size.w) * 100))) : 50;
    node.style.transformOrigin = `${ox}% ${above ? '100%' : '0%'}`;
    node.classList.toggle('is-above', above);
  }
  // Hidden when the line is off screen, despite the clamp. Visibility, not
  // `hidden`: display:none and back would replay the entrance.
  const off = p.x < -pad || p.y < -pad
    || p.x > innerWidth + pad || p.y > innerHeight + pad;
  node.style.visibility = off ? 'hidden' : '';
}
