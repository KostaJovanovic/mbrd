// The editor for the wallpaper at the window's edges: each picture is taken hold
// of by its own shape and moved, sized and turned by one round handle or the
// wheel, on either side, since the right is the left turned over. What else can
// be done to it stands beside it, and new pieces come from the tray
// (ui/wallpaper-tray.ts) in the chooser's panel. A built-in wallpaper is edited
// as a copy (ownTheWallpaper()). Each change is one undo step.

import { board, bus, byId, redo, undo } from '../state.ts';
import { capturePointerSafely, clamp, icon } from '../util.ts';
import { MAX_CUSTOM_PARTS, type WallpaperPart } from '../board-model.ts';
import type { Point } from '../geometry.ts';
import { itemIdFromEvent } from '../canvas/items.ts';
import { canvasReads, surface } from '../canvas/surface.ts';
import { runCommand, toast } from '../notify.ts';
import { isMenuOpen, openAnchored, type MenuEntry } from './menu.ts';
import {
  addPieces, addToWallpaper, cardSource, chosenWallpaper, editPicture, holdPieces, letGoOfCopy, ownTheWallpaper,
  ownWallpaperOnScreen, phoneShaped, placed, previewOwnWallpaper, removeCustomWallpaper, setChosenWallpaper, setWallpaper, wallpaperUp,
} from './wallpaper.ts';
import { openCutouts } from './cutout-box.ts';
import { growAbout, reach } from './wallpaper-pieces.ts';
import { emptyHand, initTray, openTray, refillTray } from './wallpaper-tray.ts';

type Stage = NonNullable<ReturnType<typeof ownWallpaperOnScreen>>;
type Placed = Stage['parts'][number];
type Place = Placed['at'];
/** The least and most a part's width may be, in the sheet's units. */
const LEAST = 40, MOST = 1600;
/** A turn this near to straight is straight, in degrees; and what Shift keeps to, and Rotate turns. */
const STRAIGHT = 3, TURN = 15;
/** What the handle lets pass before it sizes (as a logarithm) or turns (in degrees), so one can be done without the other. */
const SLACK = 0.03, SLACK_TURN = 4;
/** A wheel's px as a size and as a turn: a notch is about a tenth, or five degrees. It is one step until it rests this long. */
const WHEEL = 0.001, WHEEL_TURN = 0.05, WHEEL_REST_MS = 350;
/** How near an edge of the window a picture lies against it, and how much of one always stays in sight, in px. */
const SNAP = 8, IN_SIGHT = 48;
/** The clear px round the handle and the tools, and between the tools and their picture. */
const EDGE = 12, BESIDE = 16;
/** The long side of the small copy a picture's see-through parts are read from, and how solid counts as picture. */
const MASK_SIDE = 96, SOLID = 40;
/** The cursors for a handle pulled along 0, 45, 90 and 135 degrees. */
const PULLS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
/** Which ways from its middle a picture's outline is looked for, for the handle. */
const WAYS: readonly Point[] = [[1, 1], [1, -1], [1, 0], [0, 1], [0, -1], [-1, 1], [-1, -1], [-1, 0]].map(([x, y]) => ({ x: x / 2, y: y / 2 }));
const TOOLS: readonly (readonly [string, string, string])[] = [
  ['flip', 'i-flip-h', 'Flip'], ['front', 'i-front', 'To front'], ['back', 'i-back', 'To back'],
  ['copy', 'i-duplicate', 'Duplicate'], ['remove', 'i-delete', 'Remove'],
];

let panel: HTMLElement | null = null;
let layer: HTMLElement | null = null;
let handle: HTMLElement | null = null, tools: HTMLElement | null = null;
let stage: Stage | null = null;
/** A button over each picture on the left, for Tab and a screen reader, in the order of the parts. */
let frames: HTMLElement[] = [];
/** Which part the tools act on, counted from the top one, or -1; and which side it is worked on, 0 the left. */
let chosen = 0, side = 0;
/** Where on its picture the handle is, as shares of its size from its middle. */
let grip: Point = WAYS[0];
/** Which one the pointer is over, and on which side. */
let over = -1, overSide = 0;
let again: ReturnType<typeof setTimeout> | undefined;
let opening = false;
/** Takes back the drag in hand. */
let stopDrag: (() => void) | null = null;
/** What a key held down or a turning wheel has been doing, not saved yet. */
let nudged = '';
let rest: ReturnType<typeof setTimeout> | undefined;

export function initWallpaperEditor(chooser: HTMLElement) {
  panel = chooser;
  initTray(panel, {
    add: () => act('add'),
    scale: () => stage?.scale ?? 1, put,
  });
  panel.querySelector('.wp-history')?.addEventListener('click', e => {
    const which = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-history]')?.dataset.history : '';
    if (which) saveNudge();
    if (which === 'undo') undo(); else if (which === 'redo') redo();
  });
  // An undo, a picture added, or a tool.
  bus.on('settings', (key: unknown) => {
    if (key !== 'wallpaper' || !layer) return;
    catchUp();
    requestAnimationFrame(() => { redraw(); refillTray(); });
  });
  addEventListener('resize', () => { if (layer) requestAnimationFrame(redraw); }, { passive: true });
  // Capture: ahead of the board, whose keys would act on cards nobody can see.
  addEventListener('keydown', onKey, true);
  addEventListener('keyup', saveNudge, true);
}

/** Wait for a wallpaper that can be edited, the switch turned on for it and a built-in one copied. */
async function ready(): Promise<boolean> {
  if (!wallpaperUp()) setChosenWallpaper(chosenWallpaper());
  for (let n = 0; n < 60 && panel?.classList.contains('is-up') && !phoneShaped(); n++) {
    if (await ownTheWallpaper()) {
      // The chooser was shut while the pictures came: the editor over nothing has no way out.
      if (panel.classList.contains('is-up')) return true;
      letGoOfCopy();
      return false;
    }
    await new Promise(resolve => { setTimeout(resolve, 50); });
  }
  return false;
}

export async function openWallpaperEditor() {
  if (layer || opening || !panel) return;
  opening = true;
  try {
    if (!(await ready())) return;
  } catch (err) {
    console.error(err);
    toast('The wallpaper could not be opened for editing', 'error');
    return;
  } finally {
    opening = false;
  }
  layer = document.createElement('div');
  layer.id = 'wallpaper-editor';
  handle = document.createElement('div');
  handle.className = 'we-handle';
  tools = document.createElement('div');
  tools.className = 'we-tools';
  tools.setAttribute('role', 'toolbar');
  tools.setAttribute('aria-label', 'Picture');
  tools.append(...TOOLS.map(([tool, glyph, name]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.do = tool;
    button.title = name;
    button.setAttribute('aria-label', name);
    button.append(icon(glyph));
    button.addEventListener('click', () => act(tool));
    return button;
  }));
  layer.addEventListener('pointerdown', onPress);
  layer.addEventListener('pointermove', onHover);
  layer.addEventListener('pointerleave', () => { over = -1; place(); });
  layer.addEventListener('contextmenu', onMenu);
  layer.addEventListener('wheel', onWheel, { passive: false });
  layer.addEventListener('focusin', e => {
    const i = frames.findIndex(frame => frame === e.target);
    if (i >= 0 && i !== chosen) choose(i);
  });
  panel.before(layer);
  panel.classList.add('is-editing');
  document.documentElement.classList.add('is-wallpaper-edit');
  chosen = -1;
  over = -1;
  void openTray();
  redraw();
}

/** Put it away, and answer whether it was up. With a drag in hand that alone is taken back. */
export function closeWallpaperEditor(): boolean {
  if (!layer) return false;
  if (emptyHand()) return true;
  if (stopDrag) { stopDrag(); return true; }
  saveNudge();
  chosen = over = -1;
  place();
  layer.remove();
  layer = handle = tools = stage = null;
  frames = [];
  masks.clear();
  clearTimeout(again);
  panel?.classList.remove('is-editing');
  document.documentElement.classList.remove('is-wallpaper-edit');
  letGoOfCopy();
  previewOwnWallpaper();
  return true;
}

/** A point of the window on the sheet, one on the right half turned over to the left. Undefined with no editor up. */
export function wallpaperSpot(clientX: number, clientY: number): Point | undefined {
  if (!layer || !stage) return undefined;
  return { x: Math.min(clientX, innerWidth - clientX) / stage.scale, y: (clientY - stage.top) / stage.scale };
}

// ---------------------------------------------------------------------------
// What is chosen
// ---------------------------------------------------------------------------

/** The board's parts taken over at once. A copy is on screen only once its picture has loaded (redraw()), and a key
 *  pressed before that would save the list from before it. Not for a picture new to the editor, whose shape is not known yet. */
function catchUp() {
  if (!stage || stopDrag) return;
  const { n, parts, shapes, imgs } = stage;
  const own = board.wallpaper.customs.find(c => c.n === n)?.parts ?? [];
  const from = own.map(p => parts.findIndex(q => q.asset === p.asset));
  if (!from.length || from.includes(-1)) return;
  if (own.length > parts.length) chosen = 0;
  chosen = Math.min(chosen, own.length - 1);
  const now = from.map(i => shapes[i]);
  stage = { ...stage, shapes: now, imgs: imgs.map(list => from.map(i => list[i])), parts: placed(own, now) };
}

/** The parts as the board has them. */
function redraw() {
  if (!layer || !handle || !tools || stopDrag) return;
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
  // Laid out by hand from here on, so what is on screen is what is taken hold of.
  previewOwnWallpaper(parts);
  // A new one goes on top, and is the one to place.
  if (had && parts.length > had) chosen = 0;
  chosen = Math.min(chosen, parts.length - 1);
  const focused = frames.some(frame => frame === document.activeElement);
  frames = parts.map((_, i) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.setAttribute('aria-label', `Picture ${i + 1} of ${parts.length}`);
    return el;
  });
  const list = document.createElement('div');
  list.append(...frames);
  layer.replaceChildren(list, tools, handle);
  if (focused) frames[chosen]?.focus({ preventScroll: true });
  place();
}

/** The outline on the chosen picture, and its handle and tools put where they can be reached. */
function place() {
  if (!stage || !handle || !tools) return;
  const { scale, top, shapes, parts, imgs } = stage;
  imgs.forEach((list, s) => list.forEach((img, i) => {
    img.classList.toggle('is-on', i === chosen && s === side);
    img.classList.toggle('is-over', i === over && s === overSide && !(i === chosen && s === side));
  }));
  parts.forEach(({ at: [x, y, w, turn] }, i) => {
    if (frames[i]) Object.assign(frames[i].style, { left: `${x * scale}px`, top: `${y * scale + top}px`, width: `${w * scale}px`, height: `${w / shapes[i] * scale}px`, rotate: `${turn}deg` });
  });
  const part = parts[chosen];
  handle.hidden = tools.hidden = !part;
  if (!part) return;
  const shape = shapes[chosen], along = side ? 'right' : 'left', other = side ? 'left' : 'right';
  const foot = panel?.getBoundingClientRect(), roof = foot ? foot.top - EDGE : innerHeight;
  /** Clear of the window's edges, and of the panel where that is under it. `x` is from the side worked on. */
  const clear = (x: number, y: number, w: number, h: number) => {
    const left = clamp(x, EDGE, innerWidth - EDGE - w);
    const under = !!foot && left + w > foot.left - EDGE && left < foot.right + EDGE;
    return { left, top: clamp(y, EDGE, (under ? roof : innerHeight - EDGE) - h) };
  };
  const px = (n: number) => `${n.toFixed(1)}px`;

  const root = rootOf(part.at, shape), rx = root.x * scale, ry = root.y * scale + top;
  const seat = (g: Point): Point => { const p = outOf(part.at, shape, g); return { x: p.x * scale, y: p.y * scale + top }; };
  // As far from what it turns about as can be reached, and left there while it is in the hand.
  if (!stopDrag) {
    const worth = (g: Point) => {
      const p = seat(g), c = clear(p.x, p.y, 0, 0), sheet = outOf(part.at, shape, g);
      // Not where another picture lies over it, which it would seem to belong to.
      const hidden = parts.findIndex((_, i) => i === chosen || solid(i, sheet)) < chosen;
      return Math.hypot(p.x - rx, p.y - ry) - 20 * Math.hypot(c.left - p.x, c.top - p.y) - (hidden ? 1e4 : 0);
    };
    grip = WAYS.map(way => rim(chosen, way)).filter(g => !!g).reduce((best, g) => (worth(g) > worth(best) ? g : best), rim(chosen, WAYS[0]) ?? WAYS[0]);
  }
  const held = seat(grip), spot = clear(held.x, held.y, 0, 0);
  handle.style[along] = px(spot.left);
  handle.style[other] = '';
  handle.style.top = px(spot.top);
  const pull = Math.atan2(held.y - ry, held.x - rx) * 180 / Math.PI;
  handle.style.cursor = PULLS[((Math.round((side ? 180 - pull : pull) / 45) % 4) + 4) % 4];

  if (stopDrag) return;
  const r = shown(chosen), high = tools.offsetHeight, seen = [Math.max(0, r.top * scale + top), Math.min(innerHeight, r.foot * scale + top)];
  const by = clear(r.right * scale + BESIDE, (seen[0] + seen[1] - high) / 2, tools.offsetWidth, high);
  tools.style[along] = px(by.left);
  tools.style[other] = '';
  tools.style.top = px(by.top);
  for (const tool of tools.querySelectorAll<HTMLButtonElement>('[data-do]')) {
    tool.disabled = tool.dataset.do === 'front' ? !chosen : tool.dataset.do === 'back' && chosen === parts.length - 1;
  }
}

/** The way back from into(): a share of a part's size from its middle, on the sheet. */
function outOf([x, y, w, turn]: Place, shape: number, p: Point): Point {
  const h = w / shape, a = turn * Math.PI / 180, dx = p.x * w, dy = p.y * h;
  return { x: x + w / 2 + dx * Math.cos(a) - dy * Math.sin(a), y: y + h / 2 + dx * Math.sin(a) + dy * Math.cos(a) };
}

function choose(i: number, on = side) {
  chosen = i;
  side = on;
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
    const img = stage.imgs[0][i];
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

/** Whether a pixel of a part's small copy is picture. */
const picture = (mask: NonNullable<Mask>, x: number, y: number) => mask.data[(y * mask.w + x) * 4 + 3] > SOLID;

/** Where a part's outline is on the way in from `way`, on its box, to its middle; null when there is no picture on it. */
function rim(i: number, way: Point): Point | null {
  const mask = maskOf(i), over = stage?.parts[i].flip ? -1 : 1;
  if (!mask) return way;
  for (let k = 1; k > 0; k -= 0.02) {
    const p = { x: way.x * k, y: way.y * k };
    if (picture(mask, Math.min(mask.w - 1, Math.floor((p.x * over + 0.5) * mask.w)), Math.min(mask.h - 1, Math.floor((p.y + 0.5) * mask.h)))) return p;
  }
  return null;
}

/** How far a part reaches on the sheet, its see-through edges left out. */
function shown(i: number): { right: number, top: number, foot: number } {
  if (!stage) return { right: 0, top: 0, foot: 0 };
  const { at, flip } = stage.parts[i], shape = stage.shapes[i], mask = maskOf(i);
  if (!mask) return reach([at[0], at[1], at[2], at[2] / shape], at[3]);
  const r = { right: -Infinity, top: Infinity, foot: -Infinity };
  for (let y = 0; y < mask.h; y += 2) for (let x = 0; x < mask.w; x += 2) {
    if (!picture(mask, x, y)) continue;
    const p = outOf(at, shape, { x: ((x + 0.5) / mask.w - 0.5) * (flip ? -1 : 1), y: (y + 0.5) / mask.h - 0.5 });
    r.right = Math.max(r.right, p.x);
    r.top = Math.min(r.top, p.y);
    r.foot = Math.max(r.foot, p.y);
  }
  return r;
}

/** Whether there is picture there, or within a little of it, so a thin stem can be caught. */
function solid(i: number, p: Point): boolean {
  const at = into(i, p);
  if (!stage || Math.abs(at.x) > 0.5 || Math.abs(at.y) > 0.5) return false;
  const mask = maskOf(i);
  if (!mask) return true;
  const u = Math.floor((at.x * (stage.parts[i].flip ? -1 : 1) + 0.5) * mask.w), v = Math.floor((at.y + 0.5) * mask.h);
  for (let y = Math.max(0, v - 2); y <= Math.min(mask.h - 1, v + 2); y++) {
    for (let x = Math.max(0, u - 2); x <= Math.min(mask.w - 1, u + 2); x++) if (picture(mask, x, y)) return true;
  }
  return false;
}

/** The picture there: the chosen one if it is, though another lies over it, or else the top one; or -1. */
function under(p: Point): number {
  if (!stage) return -1;
  return chosen >= 0 && solid(chosen, p) ? chosen : stage.parts.findIndex((_, n) => solid(n, p));
}

/** The picture card on the board under the pointer. */
function cardUnder(e: MouseEvent) {
  const hit = document.elementsFromPoint(e.clientX, e.clientY).find(el => el.closest('.item'));
  const item = byId(itemIdFromEvent(hit ?? null) ?? '');
  return item?.type === 'image' && item.asset ? item : null;
}

const sideOf = (e: MouseEvent) => Number(e.clientX > innerWidth / 2);
/** Whether an event is on the handle or the tools, and not on the pictures under them. */
const onOwn = (e: Event) => e.target instanceof Element && !!e.target.closest('.we-tools, .we-handle');

function onHover(e: PointerEvent) {
  if (stopDrag || !layer || e.pointerType === 'touch') return;
  const p = onOwn(e) ? undefined : wallpaperSpot(e.clientX, e.clientY);
  const i = p ? under(p) : -1, on = sideOf(e);
  layer.style.cursor = i >= 0 ? 'grab' : p && cardUnder(e) ? 'copy' : '';
  if (i !== over || on !== overSide) { over = i; overSide = on; place(); }
}

// ---------------------------------------------------------------------------
// Changing a part
// ---------------------------------------------------------------------------

/** The window's top and foot on the sheet. */
const bounds = ({ scale, top }: Stage) => ({ roof: -top / scale, floor: (innerHeight - top) / scale });

/** A place with some of the picture always left in the window's half, to be taken hold of again. */
function hold([x, y, width, turn]: Place, shape: number): Place {
  if (!stage) return [x, y, width, turn];
  const { roof, floor } = bounds(stage), w = clamp(width, LEAST, MOST), see = IN_SIGHT / stage.scale;
  const r = reach([x, y, w, w / shape], turn);
  const dx = Math.max(0, see - r.right) + Math.min(0, innerWidth / 2 / stage.scale - see - r.left);
  const dy = Math.max(0, see + roof - r.foot) + Math.min(0, floor - see - r.top);
  return [x + dx, y + dy, w, ((turn + 180) % 360 + 360) % 360 - 180];
}

/** Against the window's side, its top or its foot, when it is nearly there. */
function snapped([x, y, w, turn]: Place, shape: number): Place {
  if (!stage) return [x, y, w, turn];
  const { roof, floor } = bounds(stage), near = SNAP / stage.scale;
  const r = reach([x, y, w, w / shape], turn);
  return [
    Math.abs(r.left) < near ? x - r.left : x,
    Math.abs(r.foot - floor) < near ? y + floor - r.foot : Math.abs(r.top - roof) < near ? y + roof - r.top : y,
    w, turn,
  ];
}

/** Which of the window's edges a part comes in over: it grows from there, and is not to come loose from it. */
function edgesOf(at: Place, shape: number) {
  const r = reach([at[0], at[1], at[2], at[2] / shape], at[3]);
  const { roof, floor } = stage ? bounds(stage) : { roof: -Infinity, floor: Infinity };
  return { side: r.left <= 1, foot: r.foot >= floor - 1, top: r.foot < floor - 1 && r.top <= roof + 1 };
}

/** What a part is sized and turned about: the edges it comes in over, or its middle. */
function rootOf(at: Place, shape: number): Point {
  const on = edgesOf(at, shape), { roof, floor } = stage ? bounds(stage) : { roof: 0, floor: 0 };
  return { x: on.side ? 0 : at[0] + at[2] / 2, y: on.foot ? floor : on.top ? roof : at[1] + at[2] / shape / 2 };
}

/** A part grown `k` times and turned `by` degrees from where it was, still in over the edges it came in over. */
function grown(from: Place, shape: number, k: number, by: number): Place {
  if (!stage) return from;
  const { roof, floor } = bounds(stage), on = edgesOf(from, shape);
  const [x, y, w, turn] = growAbout(from, shape, rootOf(from, shape), clamp(k, LEAST / from[2], MOST / from[2]), by);
  const r = reach([x, y, w, w / shape], turn);
  return [
    x - (on.side ? Math.max(0, r.left) : 0),
    y + (on.foot ? Math.max(0, floor - r.foot) : on.top ? Math.min(0, roof - r.top) : 0), w, turn,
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
  const { n, parts: known } = stage;
  // A picture put in a moment ago is still loading, and this list, from before it, would take it out again.
  if (board.wallpaper.customs.some(c => c.n === n && c.parts.some(p => !known.some(q => q.asset === p.asset)))) { redraw(); return; }
  const round = (v: number) => Math.round(v * 10) / 10;
  const kept = parts.map((p): WallpaperPart => (p.at ? { ...p, at: [round(p.at[0]), round(p.at[1]), round(p.at[2]), round(p.at[3])] } : p));
  setWallpaper({ ...board.wallpaper, customs: board.wallpaper.customs.map(c => (c.n === n ? { n, parts: kept } : c)) }, label);
}

/** Less the first `slack` of it either way. */
const past = (v: number, slack: number) => Math.sign(v) * Math.max(0, Math.abs(v) - slack);

function onPress(e: PointerEvent) {
  if (e.button !== 0 || stopDrag || !layer || !stage || (e.target instanceof Element && e.target.closest('.we-tools'))) return;
  // Taken here, so nothing on the page is selected by the drag.
  e.preventDefault();
  saveNudge();
  const { scale, top, shapes } = stage;
  const gripped = e.target === handle, on = gripped ? side : sideOf(e);
  /** The pointer on the sheet, by the side the press was on for as long as it lasts. */
  const spot = (p: PointerEvent): Point => ({ x: (on ? innerWidth - p.clientX : p.clientX) / scale, y: (p.clientY - top) / scale });
  const from = spot(e), i = gripped ? chosen : under(from);
  const card = i < 0 ? cardUnder(e) : null;
  over = -1;
  choose(i, on);
  if (i >= 0) frames[i]?.focus({ preventScroll: true });
  else if (!card) return;

  const before = stage.parts, start = before[i]?.at ?? [0, 0, 1, 0], shape = shapes[i] ?? 1;
  const root = rootOf(start, shape), arm = Math.hypot(from.x - root.x, from.y - root.y) || 1;
  const angle = (p: Point) => Math.atan2(p.y - root.y, p.x - root.x) * 180 / Math.PI;
  let moved = false;
  const target = layer, done = new AbortController();
  capturePointerSafely(target, e.pointerId);
  const finish = (keep: boolean) => {
    done.abort();
    stopDrag = null;
    target.classList.remove('is-moving', 'is-sizing');
    if (stage && moved) {
      if (keep) save(gripped ? 'Resize a wallpaper picture' : 'Move a wallpaper picture', stage.parts);
      else { stage.parts = before; previewOwnWallpaper(before); }
      place();
    }
    holdPieces(false);
  };
  stopDrag = () => finish(false);
  holdPieces(true);
  target.addEventListener('pointermove', move => {
    if (move.pointerId !== e.pointerId || i < 0) return;
    if (!moved && Math.hypot(move.clientX - e.clientX, move.clientY - e.clientY) < 3) return;
    if (!moved) target.classList.add(gripped ? 'is-sizing' : 'is-moving');
    moved = true;
    const to = spot(move);
    if (!gripped) {
      const at: Place = [start[0] + to.x - from.x, start[1] + to.y - from.y, start[2], start[3]];
      // Ctrl to put it just short of an edge.
      pose(i, move.ctrlKey || move.metaKey ? at : snapped(at, shape));
      return;
    }
    const k = Math.exp(past(Math.log(Math.max(0.01, Math.hypot(to.x - root.x, to.y - root.y) / arm)), SLACK));
    const turn = start[3] + past(((angle(to) - angle(from) + 540) % 360 + 360) % 360 - 180, SLACK_TURN), near = Math.round(turn / 90) * 90;
    const kept = move.shiftKey ? Math.round(turn / TURN) * TURN : turn !== start[3] && Math.abs(turn - near) < STRAIGHT ? near : turn;
    pose(i, grown(start, shape, k, kept - start[3]));
  }, { signal: done.signal });
  const end = (up: PointerEvent) => {
    if (up.pointerId !== e.pointerId) return;
    const pressed = up.type === 'pointerup' && Math.hypot(up.clientX - e.clientX, up.clientY - e.clientY) < 8;
    finish(up.type === 'pointerup');
    // A press on a picture on the board puts it in.
    const source = card && pressed && cardSource(card);
    if (source) void addToWallpaper([source], from);
  };
  target.addEventListener('pointerup', end, { signal: done.signal });
  target.addEventListener('pointercancel', end, { signal: done.signal });
}

/** Over a picture the wheel sizes it, and with Shift turns it. */
function onWheel(e: WheelEvent) {
  // Never the browser's own zoom, which Ctrl or a pinch would be.
  e.preventDefault();
  const p = wallpaperSpot(e.clientX, e.clientY);
  if (!stage || !p || stopDrag || onOwn(e)) return;
  const i = under(p);
  if (i < 0) return;
  if (i !== chosen) saveNudge();
  choose(i, sideOf(e));
  const { at } = stage.parts[i], d = (e.deltaY || e.deltaX) * (e.deltaMode ? 16 : 1);
  nudge(e.shiftKey ? 'Turn a wallpaper picture' : 'Resize a wallpaper picture',
    grown(at, stage.shapes[i], e.shiftKey ? 1 : Math.exp(-d * WHEEL), e.shiftKey ? d * WHEEL_TURN : 0));
  clearTimeout(rest);
  rest = setTimeout(saveNudge, WHEEL_REST_MS);
}

/** A small change to the chosen one, saved with those after it. */
function nudge(label: string, at: Place) {
  if (nudged && nudged !== label) saveNudge();
  pose(chosen, at);
  nudged = label;
}

/** What a key or the wheel has done, as one step for as long as it went on. */
function saveNudge() {
  clearTimeout(rest);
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
  const part = stage.parts[chosen], shape = stage.shapes[chosen];
  if (ctrl && key === 'd') { e.preventDefault(); if (part && !e.repeat) act('copy'); return; }
  if (ctrl || e.altKey || !part) return;
  const step = e.shiftKey ? 25 : 5, [x, y, w, t] = part.at;
  const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[key];
  const size = { '+': 1.05, '=': 1.05, '-': 1 / 1.05 }[key];
  const turn = { '[': -5, ']': 5 }[key];
  if (key === 'Delete' || key === 'Backspace') { if (!e.repeat) act('remove'); }
  else if (by) nudge('Move a wallpaper picture', [x + by[0], y + by[1], w, t]);
  else if (size) nudge('Resize a wallpaper picture', grown(part.at, shape, size, 0));
  else if (turn) nudge('Turn a wallpaper picture', grown(part.at, shape, 1, turn));
  else return;
  e.preventDefault();
}

// ---------------------------------------------------------------------------
// The tray, the tools and the menu
// ---------------------------------------------------------------------------

/** A piece from the tray: where it was let go, or else where it was drawn to lie, a little off its twin there. */
function put(coming: Promise<WallpaperPart>, w: number, shape: number, at?: Point) {
  saveNudge();
  const spot = at && wallpaperSpot(at.x, at.y);
  coming.then(part => {
    if (!stage) return;
    let place: Place = spot ? snapped([spot.x - w / 2, spot.y - w / shape / 2, w, 0], shape) : part.at ?? [170 - w / 2, 450 - w / shape / 2, w, 0];
    while (!spot && stage.parts.some(p => Math.hypot(p.at[0] - place[0], p.at[1] - place[1]) < 5)) place = [place[0] + 40, place[1] + 40, w, 0];
    if (at) side = Number(at.x > innerWidth / 2);
    addPieces([{ ...part, at: hold(place, shape) }]);
  }).catch((err: unknown) => {
    console.error(err);
    toast('That piece could not be fetched', 'error');
  });
}

/** The brush over one of the board's own cut-outs. */
function edit(asset: string) {
  saveNudge();
  runCommand(editPicture(asset), 'Editing the cut-out');
}

function act(tool: string) {
  saveNudge();
  // The box, which puts what is chosen there in this wallpaper.
  if (tool === 'add') { void openCutouts().then(refillTray); return; }
  if (!stage) return;
  const { parts, shapes } = stage;
  if (tool === 'arrange') {
    save('Arrange the wallpaper again', parts.map(({ at: _, ...part }) => part));
    return;
  }
  const part = parts[chosen];
  if (!part) return;
  const others = parts.filter(p => p !== part);
  const [x, y, w, t] = part.at;
  const change = (label: string, next: Placed) => save(label, parts.map(p => (p === part ? next : p)));
  const turned = (label: string, dt: number, from = part) => change(label, { ...from, at: hold([x, y, w, t + dt], shapes[chosen]) });
  const { flip, ...rest } = part;
  const flipped: Placed = flip ? rest : { ...rest, flip: true };
  if (tool === 'edit') edit(part.asset);
  else if (tool === 'flip') change('Flip a wallpaper picture', flipped);
  // Turned over and half way round is upside down.
  else if (tool === 'flip-y') turned('Flip a wallpaper picture', 180, flipped);
  else if (tool === 'turn') turned('Turn a wallpaper picture', TURN);
  else if (tool === 'straight') turned('Straighten a wallpaper picture', -t);
  else if (tool === 'front') { chosen = 0; save('Bring a wallpaper picture to the front', [part, ...others]); }
  else if (tool === 'back') { chosen = others.length; save('Send a wallpaper picture to the back', [...others, part]); }
  else if (tool === 'copy') {
    if (parts.length >= MAX_CUSTOM_PARTS) toast(`A wallpaper holds ${MAX_CUSTOM_PARTS} pictures`, 'error');
    else save('Duplicate a wallpaper picture', [{ ...part, at: hold([x + 40, y + 40, w, t], shapes[chosen]) }, ...parts]);
  } else if (tool === 'remove') {
    chosen = -1;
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
  const focused = frames.findIndex(el => el === e.target);
  const p = wallpaperSpot(e.clientX, e.clientY);
  const i = focused >= 0 ? focused : p ? under(p) : -1;
  choose(i, focused >= 0 ? 0 : sideOf(e));
  if (i >= 0) frames[i].focus({ preventScroll: true });
  const row = (label: string, tool: string, glyph: string, more: Partial<MenuEntry> = {}): MenuEntry => ({ label, icon: glyph, action: () => act(tool), ...more });
  const last = stage.parts.length - 1;
  const rows: MenuEntry[] = i < 0 ? [
    row('Your cut-outs…', 'add', 'i-cut-out'),
    row('Arrange again', 'arrange', 'i-rearrange'),
  ] : [
    row('Edit cut-out…', 'edit', 'i-pen', { hidden: !!stage.parts[i].stock }),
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
