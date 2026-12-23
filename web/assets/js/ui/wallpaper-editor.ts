// The editor for a board's own wallpaper: each picture taken hold of where it
// can be seen, not by its box, and moved, sized, turned, flipped, copied, put
// before or behind the others or removed, on either side, since the right is
// the left turned over. It lies over the faded board with the app's buttons
// away, its tools in the chooser's panel (ui/wallpaper-picker.ts) and in a
// right-click menu. Each change is one undo step.

import { board, bus, byId, redo, undo } from '../state.ts';
import { capturePointerSafely, clamp, icon } from '../util.ts';
import { MAX_CUSTOM_PARTS, type WallpaperPart } from '../board-model.ts';
import type { Point } from '../geometry.ts';
import { itemIdFromEvent } from '../canvas/items.ts';
import { canvasReads, surface } from '../canvas/surface.ts';
import { toast } from '../notify.ts';
import { isMenuOpen, openAnchored, type MenuEntry } from './menu.ts';
import { addWallpaperCard, addWallpaperPictures, chosenWallpaper, ownWallpaperOnScreen, phoneShaped, previewOwnWallpaper, removeCustomWallpaper, setWallpaper } from './wallpaper.ts';
import { reach } from './wallpaper-pieces.ts';

type Stage = NonNullable<ReturnType<typeof ownWallpaperOnScreen>>;
type Placed = Stage['parts'][number];
type Place = Placed['at'];
/** The least and most a part's width may be, in the sheet's units. */
const LEAST = 40, MOST = 1600;
/** A turn this near to straight is straight, in degrees; and what Shift keeps to, and a press on Rotate turns. */
const STRAIGHT = 3, TURN = 15;
/** How near an edge of the window a picture lies against it, and how much of one always stays in sight, in px. */
const SNAP = 8, IN_SIGHT = 48;
/** The long side of the small copy a picture's see-through parts are read from, and how solid counts as picture. */
const MASK_SIDE = 96, SOLID = 40;
/** The cursors for a grip pulled along 0, 45, 90 and 135 degrees. */
const PULLS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
/** Where each grip is on its picture: the corners size, the sides turn. Enough that some are always inside the window. */
const GRIPS: readonly (readonly [number, number])[] = [[-1, -1], [1, -1], [-1, 1], [1, 1], [-1, 0], [1, 0]];

let panel: HTMLElement | null = null;
let layer: HTMLElement | null = null;
let stage: Stage | null = null;
/** The frames, a list for each side, in the order of the parts. */
let frames: HTMLElement[][] = [];
/** Which part the tools act on, counted from the top one; -1 for none. */
let chosen = 0;
/** Which one the pointer is over. */
let over = -1;
let again: ReturnType<typeof setTimeout> | undefined;
/** Takes back the drag in hand. */
let stopDrag: (() => void) | null = null;
/** What a key held down has been doing, not saved yet. */
let nudged = '';

export function initWallpaperEditor(chooser: HTMLElement) {
  panel = chooser;
  panel.querySelector('.wp-tools')?.addEventListener('click', e => {
    const tool = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-do], [data-history]')?.dataset : undefined;
    if (tool?.do) act(tool.do);
    else if (tool?.history === 'undo') undo();
    else if (tool?.history === 'redo') redo();
  });
  // An undo, a picture added, or a tool of the panel's own.
  bus.on('settings', (key: unknown) => { if (key === 'wallpaper' && layer) requestAnimationFrame(redraw); });
  addEventListener('resize', () => { if (layer) requestAnimationFrame(redraw); }, { passive: true });
  // Capture: ahead of the board, whose keys would act on cards nobody can see.
  addEventListener('keydown', onKey, true);
  addEventListener('keyup', saveNudge, true);
}

export function openWallpaperEditor() {
  if (layer || !panel || !ownWallpaperOnScreen()) return;
  layer = document.createElement('div');
  layer.id = 'wallpaper-editor';
  layer.addEventListener('pointerdown', onPress);
  layer.addEventListener('pointermove', onHover);
  layer.addEventListener('pointerleave', () => { over = -1; place(); });
  layer.addEventListener('contextmenu', onMenu);
  layer.addEventListener('focusin', e => {
    const i = frames[0].findIndex(frame => frame === e.target);
    if (i >= 0 && i !== chosen) choose(i);
  });
  panel.before(layer);
  panel.classList.add('is-editing');
  document.documentElement.classList.add('is-wallpaper-edit');
  chosen = 0;
  over = -1;
  redraw();
}

/** Put it away, and answer whether it was up. With a drag in hand that alone is taken back. */
export function closeWallpaperEditor(): boolean {
  if (!layer) return false;
  if (stopDrag) { stopDrag(); return true; }
  saveNudge();
  layer.remove();
  layer = stage = null;
  frames = [];
  masks.clear();
  clearTimeout(again);
  panel?.classList.remove('is-editing');
  document.documentElement.classList.remove('is-wallpaper-edit');
  previewOwnWallpaper();
  return true;
}

/** A point of the window on the sheet, one on the right half turned over to the left. Undefined with no editor up. */
export function wallpaperSpot(clientX: number, clientY: number): Point | undefined {
  if (!layer || !stage) return undefined;
  return { x: Math.min(clientX, innerWidth - clientX) / stage.scale, y: (clientY - stage.top) / stage.scale };
}

// ---------------------------------------------------------------------------
// The frames
// ---------------------------------------------------------------------------

/** The parts as the board has them, and a frame for each on both sides. */
function redraw() {
  if (!layer || stopDrag) return;
  const had = stage?.parts.length ?? 0;
  const next = ownWallpaperOnScreen();
  if (!next) {
    // A picture just added or brought back is still loading; any other wallpaper has nothing to edit.
    if (!chosenWallpaper().startsWith('custom-') || phoneShaped()) { closeWallpaperEditor(); return; }
    clearTimeout(again);
    again = setTimeout(redraw, 60);
    return;
  }
  stage = next;
  const { parts } = next;
  // Laid out by hand from here on, so what is on screen is where the frames are.
  previewOwnWallpaper(parts);
  // A new one goes on top, and is the one to place.
  if (had && parts.length > had) chosen = 0;
  chosen = Math.min(chosen, parts.length - 1);
  const focused = layer.contains(document.activeElement);
  frames = [0, 1].map(s => parts.map((_, i) => frame(i, parts.length, !!s)));
  layer.replaceChildren(...frames.map(list => {
    const side = document.createElement('div');
    side.append(...list);
    return side;
  }));
  if (focused) frames[0][chosen]?.focus({ preventScroll: true });
  place();
}

/** A frame to look at and to reach with Tab; what is pressed is worked out by under(), and only its grips take a press. */
function frame(i: number, count: number, right: boolean): HTMLElement {
  const el = document.createElement('button');
  el.type = 'button';
  el.setAttribute('aria-label', `Picture ${i + 1} of ${count}`);
  // The right side is the same pictures again.
  if (right) { el.tabIndex = -1; el.setAttribute('aria-hidden', 'true'); }
  GRIPS.forEach(([, down], g) => {
    const grip = document.createElement('span');
    grip.dataset.grip = String(g);
    if (!down) grip.append(icon('i-reload'));
    el.append(grip);
  });
  return el;
}

/** The frames put over their pictures, and the tools told whether there is anything to act on. */
function place() {
  if (!stage) return;
  const { scale, top, shapes, parts } = stage;
  frames.forEach((list, s) => list.forEach((el, i) => {
    if (!parts[i]) return;
    const [x, y, w, turn] = parts[i].at;
    el.classList.toggle('is-on', i === chosen);
    el.classList.toggle('is-over', i === over && i !== chosen);
    Object.assign(el.style, {
      left: `${x * scale}px`, top: `${y * scale + top}px`, width: `${w * scale}px`, height: `${w / shapes[i] * scale}px`, rotate: `${turn}deg`,
    });
    if (i !== chosen) return;
    el.querySelectorAll<HTMLElement>('[data-grip]').forEach((grip, g) => {
      const [across, down] = GRIPS[g];
      if (!down) return;
      const pull = Math.atan2(down, across * shapes[i]) * 180 / Math.PI + turn;
      grip.style.cursor = PULLS[((Math.round((s ? 180 - pull : pull) / 45) % 4) + 4) % 4];
    });
  }));
  for (const tool of panel?.querySelectorAll<HTMLButtonElement>('.wp-tools [data-do]') ?? []) {
    tool.disabled = tool.dataset.do !== 'add' && chosen < 0;
  }
}

function choose(i: number) {
  chosen = i;
  place();
}

// ---------------------------------------------------------------------------
// What is under the pointer
// ---------------------------------------------------------------------------

type Mask = { w: number, h: number, data: Uint8ClampedArray } | null;
/** Each picture's small copy, by its asset; null where the browser gives no pixels back, and the box counts whole. */
const masks = new Map<string, Mask>();

function maskOf(i: number): Mask {
  if (!stage) return null;
  const { asset } = stage.parts[i];
  let mask = masks.get(asset);
  if (mask === undefined) {
    const img = stage.imgs[i];
    const k = MASK_SIDE / Math.max(img.naturalWidth, img.naturalHeight, 1);
    const w = Math.max(1, Math.round(img.naturalWidth * k)), h = Math.max(1, Math.round(img.naturalHeight * k));
    const face = canvasReads() ? surface(w, h) : null;
    face?.ctx.drawImage(img, 0, 0, w, h);
    mask = face ? { w, h, data: face.ctx.getImageData(0, 0, w, h).data } : null;
    masks.set(asset, mask);
  }
  return mask;
}

/** Where a point of the sheet falls in a part, as shares of its size from its middle and in its own directions. */
function into(i: number, p: Point): Point {
  if (!stage) return { x: 9, y: 9 };
  const [x, y, w, turn] = stage.parts[i].at, h = w / stage.shapes[i];
  const a = -turn * Math.PI / 180, dx = p.x - x - w / 2, dy = p.y - y - h / 2;
  return { x: (dx * Math.cos(a) - dy * Math.sin(a)) / w, y: (dx * Math.sin(a) + dy * Math.cos(a)) / h };
}

const inBox = ({ x, y }: Point) => Math.abs(x) <= 0.5 && Math.abs(y) <= 0.5;

/** Whether there is picture there, or within a little of it, so a thin stem can be caught. */
function solid(i: number, p: Point): boolean {
  const at = into(i, p);
  if (!stage || !inBox(at)) return false;
  const mask = maskOf(i);
  if (!mask) return true;
  const u = Math.floor((at.x * (stage.parts[i].flip ? -1 : 1) + 0.5) * mask.w), v = Math.floor((at.y + 0.5) * mask.h);
  for (let y = Math.max(0, v - 2); y <= Math.min(mask.h - 1, v + 2); y++) {
    for (let x = Math.max(0, u - 2); x <= Math.min(mask.w - 1, u + 2); x++) if (mask.data[(y * mask.w + x) * 4 + 3] > SOLID) return true;
  }
  return false;
}

/** The top picture there; failing that the chosen one, whose whole box is its own; or -1. */
function under(p: Point): number {
  if (!stage) return -1;
  const i = stage.parts.findIndex((_, n) => solid(n, p));
  return i < 0 && chosen >= 0 && inBox(into(chosen, p)) ? chosen : i;
}

/** The picture card on the board under the pointer. */
function cardUnder(e: MouseEvent) {
  const hit = document.elementsFromPoint(e.clientX, e.clientY).find(el => el.closest('.item'));
  const item = byId(itemIdFromEvent(hit ?? null) ?? '');
  return item?.type === 'image' && item.asset ? item : null;
}

function onHover(e: PointerEvent) {
  if (stopDrag || !layer || e.pointerType === 'touch') return;
  const p = wallpaperSpot(e.clientX, e.clientY);
  const i = p ? under(p) : -1;
  layer.style.cursor = i >= 0 ? 'move' : cardUnder(e) ? 'copy' : '';
  if (i !== over) { over = i; place(); }
}

// ---------------------------------------------------------------------------
// Changing a part
// ---------------------------------------------------------------------------

/** A place with some of the picture always left in the window's half, to be taken hold of again. */
function hold([x, y, width, turn]: Place, shape: number): Place {
  if (!stage) return [x, y, width, turn];
  const { scale, top } = stage;
  const w = clamp(width, LEAST, MOST), see = IN_SIGHT / scale;
  const r = reach([x, y, w, w / shape], turn);
  const dx = Math.max(0, see - r.right) + Math.min(0, innerWidth / 2 / scale - see - r.left);
  const dy = Math.max(0, see - top / scale - r.foot) + Math.min(0, (innerHeight - top) / scale - see - r.top);
  return [x + dx, y + dy, w, ((turn + 180) % 360 + 360) % 360 - 180];
}

/** Against the window's side, its top or its foot, when it is nearly there. */
function snapped([x, y, w, turn]: Place, shape: number): Place {
  if (!stage) return [x, y, w, turn];
  const { scale, top } = stage, near = SNAP / scale;
  const r = reach([x, y, w, w / shape], turn);
  const roof = -top / scale, floor = (innerHeight - top) / scale;
  return [
    Math.abs(r.left) < near ? x - r.left : x,
    Math.abs(r.foot - floor) < near ? y + floor - r.foot : Math.abs(r.top - roof) < near ? y + roof - r.top : y,
    w, turn,
  ];
}

/** One part changed on screen; the board is told by save(). */
function pose(i: number, at: Place) {
  if (!stage?.parts[i]) return;
  const held = hold(at, stage.shapes[i]);
  stage.parts = stage.parts.map((p, n) => (n === i ? { ...p, at: held } : p));
  previewOwnWallpaper(stage.parts);
  place();
}

function save(label: string, parts: readonly WallpaperPart[]) {
  if (!stage) return;
  const { n } = stage;
  const round = (v: number) => Math.round(v * 10) / 10;
  const kept = parts.map((p): WallpaperPart => (p.at ? { ...p, at: [round(p.at[0]), round(p.at[1]), round(p.at[2]), round(p.at[3])] } : p));
  setWallpaper({ ...board.wallpaper, customs: board.wallpaper.customs.map(c => (c.n === n ? { n, parts: kept } : c)) }, label);
}

function onPress(e: PointerEvent) {
  if (e.button !== 0 || stopDrag || !layer || !stage) return;
  // Taken here, so nothing on the page is selected by the drag.
  e.preventDefault();
  saveNudge();
  const { scale, top, shapes } = stage;
  const held = e.target instanceof HTMLElement && e.target.dataset.grip ? e.target : null;
  const grip = held ? GRIPS[Number(held.dataset.grip)] : null;
  const right = held ? !!layer.lastElementChild?.contains(held) : e.clientX > innerWidth / 2;
  /** The pointer on the sheet, by the side the press was on for as long as it lasts. */
  const on = (p: PointerEvent): Point => ({ x: (right ? innerWidth - p.clientX : p.clientX) / scale, y: (p.clientY - top) / scale });
  const from = on(e);
  const i = grip ? chosen : under(from);
  const card = i < 0 ? cardUnder(e) : null;
  choose(i);
  if (i >= 0) frames[0][i]?.focus({ preventScroll: true });
  else if (!card) return;

  const before = stage.parts, start = before[i]?.at ?? [0, 0, 1, 0], shape = shapes[i] ?? 1;
  const w = start[2], h = w / shape;
  const mid = { x: start[0] + w / 2, y: start[1] + h / 2 };
  const [across, down] = grip ?? [0, 0];
  const a = start[3] * Math.PI / 180;
  // From the corner that stays put to the one in hand.
  const span = { x: across * w * Math.cos(a) - down * h * Math.sin(a), y: across * w * Math.sin(a) + down * h * Math.cos(a) };
  const angle = (p: Point) => Math.atan2(p.y - mid.y, p.x - mid.x) * 180 / Math.PI;
  let moved = false;
  const target = layer, done = new AbortController();
  capturePointerSafely(target, e.pointerId);
  const finish = (keep: boolean) => {
    done.abort();
    stopDrag = null;
    if (!stage || !moved) return;
    if (keep) save(!grip ? 'Move a wallpaper picture' : down ? 'Resize a wallpaper picture' : 'Turn a wallpaper picture', stage.parts);
    else { stage.parts = before; previewOwnWallpaper(before); place(); }
  };
  stopDrag = () => finish(false);
  target.addEventListener('pointermove', move => {
    if (move.pointerId !== e.pointerId || i < 0) return;
    if (!moved && Math.hypot(move.clientX - e.clientX, move.clientY - e.clientY) < 3) return;
    moved = true;
    const to = on(move), dx = to.x - from.x, dy = to.y - from.y;
    if (!grip) {
      const at: Place = [start[0] + dx, start[1] + dy, w, start[3]];
      // Ctrl to put it just short of an edge.
      pose(i, move.ctrlKey || move.metaKey ? at : snapped(at, shape));
    } else if (down) {
      const k = clamp(1 + (dx * span.x + dy * span.y) / (span.x ** 2 + span.y ** 2), LEAST / w, MOST / w);
      pose(i, [mid.x + span.x * (k - 1) / 2 - w * k / 2, mid.y + span.y * (k - 1) / 2 - h * k / 2, w * k, start[3]]);
    } else {
      const turn = start[3] + angle(to) - angle(from), near = Math.round(turn / 90) * 90;
      pose(i, [start[0], start[1], w, move.shiftKey ? Math.round(turn / TURN) * TURN : Math.abs(turn - near) < STRAIGHT ? near : turn]);
    }
  }, { signal: done.signal });
  const end = (up: PointerEvent) => {
    if (up.pointerId !== e.pointerId) return;
    const pressed = up.type === 'pointerup' && Math.hypot(up.clientX - e.clientX, up.clientY - e.clientY) < 8;
    finish(up.type === 'pointerup');
    // A press on a picture on the board puts it in.
    if (card && pressed) void addWallpaperCard(card, from);
  };
  target.addEventListener('pointerup', end, { signal: done.signal });
  target.addEventListener('pointercancel', end, { signal: done.signal });
}

/** What a key has moved, as one step for as long as it was held. */
function saveNudge() {
  if (!nudged || !stage) return;
  const label = nudged;
  nudged = '';
  save(label, stage.parts);
}

/** The arrows move, + and - size, [ and ] turn, Delete removes, Ctrl+D copies. The board's own keys wait. */
function onKey(e: KeyboardEvent) {
  if (!layer || !stage || isMenuOpen()) return;
  if (e.target instanceof Element && e.target.closest('dialog, input, textarea, [contenteditable="true"]')) return;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const ctrl = e.ctrlKey || e.metaKey;
  // Still the app's: undo and save, stepping out, and what presses a button.
  if (/^(Escape|Tab|Enter| |F\d+|Shift|Control|Alt|Meta|ContextMenu)$/.test(key) || (ctrl && /^[zys]$/.test(key))) return;
  e.stopPropagation();
  const part = stage.parts[chosen];
  if (ctrl && key === 'd') { e.preventDefault(); if (part && !e.repeat) act('copy'); return; }
  if (ctrl || e.altKey || !part) return;
  const step = e.shiftKey ? 25 : 5, [x, y, w, t] = part.at, h = w / stage.shapes[chosen];
  const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[key];
  const size = { '+': 1.05, '=': 1.05, '-': 1 / 1.05 }[key];
  const turn = { '[': -5, ']': 5 }[key];
  if (key === 'Delete' || key === 'Backspace') { if (!e.repeat) act('remove'); }
  else if (by) { pose(chosen, [x + by[0], y + by[1], w, t]); nudged = 'Move a wallpaper picture'; }
  else if (size) { pose(chosen, [x - w * (size - 1) / 2, y - h * (size - 1) / 2, w * size, t]); nudged = 'Resize a wallpaper picture'; }
  else if (turn) { pose(chosen, [x, y, w, t + turn]); nudged = 'Turn a wallpaper picture'; }
  else return;
  e.preventDefault();
}

// ---------------------------------------------------------------------------
// The tools and the menu
// ---------------------------------------------------------------------------

function act(tool: string) {
  saveNudge();
  if (tool === 'add') { void addWallpaperPictures(); return; }
  if (!stage) return;
  const { parts, shapes } = stage;
  if (tool === 'arrange') {
    save('Arrange the wallpaper again', parts.map(({ asset, flip }) => ({ asset, ...(flip && { flip }) })));
    return;
  }
  const part = parts[chosen];
  if (!part) return;
  const others = parts.filter(p => p !== part);
  const [x, y, w, t] = part.at;
  const change = (label: string, next: Placed) => save(label, parts.map(p => (p === part ? next : p)));
  const put = (label: string, dx: number, dt: number, from = part) => change(label, { ...from, at: hold([x + dx, y, w, t + dt], shapes[chosen]) });
  const { flip, ...rest } = part;
  const flipped: Placed = flip ? rest : { ...rest, flip: true };
  if (tool === 'flip') change('Flip a wallpaper picture', flipped);
  // Turned over and half way round is upside down.
  else if (tool === 'flip-y') put('Flip a wallpaper picture', 0, 180, flipped);
  else if (tool === 'turn') put('Turn a wallpaper picture', 0, TURN);
  else if (tool === 'straight') put('Straighten a wallpaper picture', 0, -t);
  else if (tool === 'front') { chosen = 0; save('Bring a wallpaper picture to the front', [part, ...others]); }
  else if (tool === 'back') { chosen = others.length; save('Send a wallpaper picture to the back', [...others, part]); }
  else if (tool === 'copy') {
    if (parts.length >= MAX_CUSTOM_PARTS) toast(`A wallpaper holds ${MAX_CUSTOM_PARTS} pictures`, 'error');
    else save('Duplicate a wallpaper picture', [{ ...part, at: hold([x + 40, y + 40, w, t], shapes[chosen]) }, ...parts]);
  } else if (tool === 'remove') {
    if (others.length) save('Remove a wallpaper picture', others);
    else removeCustomWallpaper();
  }
}

function onMenu(e: MouseEvent) {
  e.preventDefault();
  stopDrag?.();
  saveNudge();
  if (!stage) return;
  // From the keyboard it comes at the frame that has the focus.
  const focused = frames[0].findIndex(el => el === e.target);
  const p = wallpaperSpot(e.clientX, e.clientY);
  const i = focused >= 0 ? focused : p ? under(p) : -1;
  choose(i);
  if (i >= 0) frames[0][i].focus({ preventScroll: true });
  const row = (label: string, tool: string, glyph: string, more: Partial<MenuEntry> = {}): MenuEntry => ({ label, icon: glyph, action: () => act(tool), ...more });
  const last = stage.parts.length - 1;
  const rows: MenuEntry[] = i < 0 ? [
    row('Add pictures…', 'add', 'i-picture'),
    row('Arrange again', 'arrange', 'i-rearrange'),
  ] : [
    row('Flip', 'flip', 'i-flip-h'),
    row('Flip upside down', 'flip-y', 'i-flip-v'),
    row('Rotate', 'turn', 'i-reload'),
    row('Straighten', 'straight', 'i-upright', { hidden: !stage.parts[i].at[3] }),
    { sep: true },
    row('To front', 'front', 'i-front', { hidden: i === 0 }),
    row('To back', 'back', 'i-back', { hidden: i === last }),
    { sep: true, hidden: !last },
    row('Duplicate', 'copy', 'i-duplicate', { accel: 'Ctrl+D' }),
    row('Remove', 'remove', 'i-delete', { accel: 'Del', danger: true }),
  ];
  openAnchored({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }, rows, { label: i < 0 ? 'Wallpaper' : 'Picture' });
}
