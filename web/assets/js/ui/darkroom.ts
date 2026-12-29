// The darkroom: crop, turn, mirror, grade and cut out one picture. All five live
// in the item's meta and never touch the asset bytes, so Reset is exact and
// Ctrl+Z works. `rect` is in source coordinates; toDisplay()/toSource() map to
// and from the turned, mirrored display.

import {
  byId, itemAdjust, itemCrop, itemFlip, itemMatte, itemRotate,
  setItemAdjust, setItemCrop, setItemFlip, setItemMatte, setItemRotate, MIN_CROP,
  isLocked, snapshotGeom, applyGeom, commitGeom, commit, lastCommand, takeBack,
} from '../state.ts';
import type { Command } from '../state.ts';
import { assetURL } from '../storage/assets.ts';
import { shownHash } from '../board-model.ts';
import { cutout, matteAvailable } from '../canvas/matte.ts';
import { surface } from '../canvas/surface.ts';
import { capturePointerSafely, markClosed } from '../util.ts';
import { ask } from './dialog.ts';

/** The crop rectangle, as fractions of the source. */
type Rect = { x: number, y: number, w: number, h: number };

/** The whole picture: what an uncropped item is editing when it opens. */
const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 };

/** The three dials, and the neutral value each starts from. */
const GRADE = ['brightness', 'contrast', 'saturation'] as const;
type Grade = Record<typeof GRADE[number], number>;
const NEUTRAL: Grade = { brightness: 1, contrast: 1, saturation: 1 };

/** The two mirrors and their buttons: `x` is left-right, `y` top-bottom. */
const FLIPS = [
  { axis: 'x', id: 'dk-flip-x' },
  { axis: 'y', id: 'dk-flip-y' },
] as const;
type Flip = { x: boolean, y: boolean };
const UNFLIPPED: Flip = { x: false, y: false };

/** The two turn buttons and how far each moves. */
const TURNS = [
  { id: 'dk-turn-l', by: 270 },
  { id: 'dk-turn-r', by: 90 },
] as const;
/** Clockwise, in degrees: 0, 90, 180 or 270. */
type Turn = 0 | 90 | 180 | 270;

/** Long edge of the background preview, not the model's input (SIDE in
 *  canvas/matte.ts). */
const PREVIEW_MAX = 512;

// Taken once in initDarkroom(); read with `!` past that guard.
let dlg: HTMLDialogElement | null = null;
let img: HTMLImageElement | null = null;
let plate: HTMLElement | null = null;
let frame: HTMLElement | null = null;
let cutCanvas: HTMLCanvasElement | null = null;
const dials: Partial<Record<typeof GRADE[number], HTMLInputElement>> = {};
const mirrors: Partial<Record<keyof Flip, HTMLButtonElement>> = {};
let cutBtn: HTMLButtonElement | null = null;

/** Which item is open, and the five edits as they stand right now. */
let openId = '';
/** Whether a grip is already being dragged - see onGrab(). */
let grabbing = false;
let rect: Rect = { ...FULL };
let grade: Grade = { ...NEUTRAL };
let flip: Flip = { ...UNFLIPPED };
let turn: Turn = 0;
let matte = false;
/**
 * The pressed crop shape, as `data-ratio` spells it ('original', '4:5'), or
 * null for a free crop. Held through every grip drag until pressed again.
 */
let shape: string | null = null;
const shapeBtns: HTMLButtonElement[] = [];
/** The five edits as the picture had them when the dialog opened. */
let start: { rect: Rect, grade: Grade, flip: Flip, turn: Turn, matte: boolean } =
  { rect: { ...FULL }, grade: { ...NEUTRAL }, flip: { ...UNFLIPPED }, turn: 0, matte: false };
/** The discard question is up - a second Escape must not ask it twice. */
let leaving = false;
/** Everything the preview was last drawn from: paint() runs on every pointermove,
 *  so an unchanged key skips the model. */
let cutoutKey = '';
/** Which cut-out run is current: a run that finishes late drops its mask. */
let cutoutRun = 0;

/**
 * The eight handles, named the same as the board's own resize grips
 * (resizeHandleAction in canvas/input.ts) so `nw` means the same thing in both.
 */
const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'] as const;
type Handle = typeof HANDLES[number] | 'move';

export function initDarkroom() {
    // SAFETY: each id is asserted only for its tag and stays `| null`, tested, so a
    // page without it leaves the darkroom uninitialised.
  dlg = document.getElementById('darkroom') as HTMLDialogElement | null;
  if (!dlg) return;
  // SAFETY: as above - #darkroom-image is the <img> the crop is drawn over;
  // read via `img!` only after this assignment and the dialog guard.
  img = document.getElementById('darkroom-image') as HTMLImageElement | null;
  plate = document.getElementById('darkroom-plate');
  frame = document.getElementById('darkroom-frame');
  // SAFETY: as above - #darkroom-cutout is the <canvas> the background preview
  // is drawn on, and the null survives to every use below.
  cutCanvas = document.getElementById('darkroom-cutout') as HTMLCanvasElement | null;
  // Intrinsic ratio lets a quarter turn lay out without measuring (.dk-quarter
  // in dialog.css). Read on load, not open(): naturalWidth is still 0 right
  // after src is set.
  img?.addEventListener('load', () => { writeRatio(); paint(); });
  for (const key of GRADE) {
    // SAFETY: as above - `dk-brightness` and its two siblings are <input> in
    // index.html, null kept and tested rather than asserted away.
    const el = document.getElementById(`dk-${key}`) as HTMLInputElement | null;
    if (!el) continue;
    dials[key] = el;
    // 'input', not 'change': the picture is the readout, not a form field.
    el.addEventListener('input', () => {
            // Not `|| 1`: 0 is a real value (saturation 0 is greyscale).
      const n = Number(el.value);
      grade = { ...grade, [key]: Number.isFinite(n) ? n : 1 };
      paint();
    });
  }
  // SAFETY: as above - `dk-cutout` is a <button> in index.html.
  cutBtn = document.getElementById('dk-cutout') as HTMLButtonElement | null;
  if (cutBtn) {
        // Hidden, not disabled, when the model can never run.
    if (!matteAvailable()) cutBtn.hidden = true;
    cutBtn.addEventListener('click', () => {
      matte = !matte;
      writeDials();
      paint();
    });
  }
  for (const { axis, id } of FLIPS) {
    // SAFETY: as above - FLIPS names two <button> ids from index.html, and the
    // null survives to the next line.
    const el = document.getElementById(id) as HTMLButtonElement | null;
    if (!el) continue;
    mirrors[axis] = el;
    // A toggle, not a verb: pressing twice puts it back. writeDials() writes
    // aria-pressed, so the button and `flip` can't disagree.
    el.addEventListener('click', () => {
      flip = { ...flip, [axis]: !flip[axis] };
      writeDials();
      paint();
    });
  }
  for (const { id, by } of TURNS) {
    document.getElementById(id)?.addEventListener('click', () => {
            // SAFETY: 0/90/180/270 plus 90 or 270, mod 360, is one of the same four.
      turn = ((turn + by) % 360) as Turn;
      // A held shape is a shape on screen, so a quarter turn fits it again.
      fitShape();
      writeRatio();
      paint();
    });
  }
  for (const el of dlg.querySelectorAll<HTMLButtonElement>('.dk-ratios [data-ratio]')) {
    shapeBtns.push(el);
    el.addEventListener('click', () => {
      shape = shape === el.dataset.ratio ? null : el.dataset.ratio || null;
      fitShape();
      writeDials();
      paint();
    });
  }
  for (const name of HANDLES) {
    const h = document.createElement('div');
    h.className = 'dk-handle';
    h.dataset.h = name;
    frame?.append(h);
  }
  frame?.addEventListener('pointerdown', onGrab);
  document.getElementById('darkroom-close')?.addEventListener('click', () => void leave());
  document.getElementById('darkroom-cancel')?.addEventListener('click', () => void leave());
  // Escape is taken at keydown: the browser lets a page refuse `cancel` once a
  // press or click only, so the third Escape would close over the edits.
  dlg.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    markClosed(e);
    void leave();
  });
  // Android's Back, held back while there is something to lose.
  dlg.addEventListener('cancel', e => {
    if (!edited()) return;
    e.preventDefault();
    void leave();
  });
  document.getElementById('darkroom-apply')?.addEventListener('click', apply);
  // Reset puts every edit back to neutral in the dialog only, without writing -
  // Cancel still has to be able to leave the item untouched.
  document.getElementById('darkroom-reset')?.addEventListener('click', () => {
    rect = { ...FULL };
    grade = { ...NEUTRAL };
    flip = { ...UNFLIPPED };
    turn = 0;
    matte = false;
    shape = null;
    writeDials();
    writeRatio();
    paint();
  });
  // `img?.`, not `img!`: only `dlg` was null-checked above, so a page with the
  // dialog but no picture must still run the openId reset on close.
  dlg.addEventListener('close', () => { openId = ''; grabbing = false; img?.removeAttribute('src'); });
}

/** Can this item be taken into the darkroom? Photographs with bytes here. Not
 *  GIFs (a canvas freezes them) or SVGs (no pixels). */
export function canEditPicture(id: string): boolean {
  const it = byId(id);
  if (!it || it.type !== 'image' || !it.asset?.hash) return false;
  if (it.meta?.gif || String(it.meta?.ext || '').toLowerCase() === 'gif') return false;
    // shownHash(), not asset.hash: on an old board a .heic or .dng sits there, with
    // the drawable picture at meta.preview.
  const shown = shownHash(it);
  return !!shown && !!assetURL(shown);
}

/** Open the darkroom on one picture. */
export function openDarkroom(id: string) {
  const it = byId(id);
  if (!dlg || typeof dlg.showModal !== 'function' || !it || !canEditPicture(id)) return;
  openId = id;
  rect = itemCrop(it) || { ...FULL };
  grade = itemAdjust(it) || { ...NEUTRAL };
  flip = itemFlip(it) || { ...UNFLIPPED };
  turn = itemRotate(it) || 0;
  matte = itemMatte(it);
  shape = null;
  start = { rect: { ...rect }, grade: { ...grade }, flip: { ...flip }, turn, matte };
    // Drop the last picture's preview and any run in flight.
  cutoutKey = '';
  cutoutRun++;
  dlg?.classList.remove('dk-busy');
    // The full-size original, not the display copy, which already has the edits
    // applied. See canEditPicture() for why not asset.hash.
  const shown = shownHash(it);
  img!.src = (shown ? assetURL(shown) : null) || '';
  img!.alt = it.name || '';
  writeDials();
  writeRatio();
  paint();
  dlg.showModal();
}

/** The sliders and toggles, set from `grade`, `flip` and `matte`. */
function writeDials() {
  for (const key of GRADE) {
    const el = dials[key];
    if (el) el.value = String(grade[key]);
  }
  for (const { axis } of FLIPS) {
    mirrors[axis]?.setAttribute('aria-pressed', flip[axis] ? 'true' : 'false');
  }
  // Same reasoning as the mirrors: a state, not an action, written once here.
  cutBtn?.setAttribute('aria-pressed', matte ? 'true' : 'false');
  for (const el of shapeBtns) {
    el.setAttribute('aria-pressed', el.dataset.ratio === shape ? 'true' : 'false');
  }
}

/** Whether anything differs from what the picture had when it opened. */
function edited(): boolean {
  if (!openId) return false;
  const r = start.rect;
  return rect.x !== r.x || rect.y !== r.y || rect.w !== r.w || rect.h !== r.h
    || GRADE.some(k => grade[k] !== start.grade[k])
    || flip.x !== start.flip.x || flip.y !== start.flip.y
    || turn !== start.turn || matte !== start.matte;
}

/**
 * Close, asking first when that would throw edits away. Apply is offered as
 * well, since a close that meant "done" is the likelier slip.
 */
async function leave() {
  if (!dlg?.open || leaving) return;
  if (!edited()) { dlg.close(); return; }
  leaving = true;
  const answer = await ask({
    title: 'Throw away these edits?',
    body: 'The picture goes back to how it was when you opened it.',
    go: 'Throw away',
    keep: 'Apply',
    cancel: 'Keep editing',
  });
  leaving = false;
  if (!dlg.open) return;
  if (answer === 'go') dlg.close();
  else if (answer === 'keep') apply();
}

/**
 * The frame reshaped to the pressed shape, as large as the picture allows, about
 * its centre. In shown pixels, so 4:5 stays 4:5 after a quarter turn.
 */
function fitShape() {
  if (!shape) return;
  const nw = img?.naturalWidth || 0;
  const nh = img?.naturalHeight || 0;
  if (!nw || !nh) return;
  if (shape === 'original') { rect = { ...FULL }; return; }
  const [a, b] = shape.split(':').map(Number);
  if (!(a > 0) || !(b > 0)) return;
  const quarter = turn === 90 || turn === 270;
  const dw = quarter ? nh : nw;
  const dh = quarter ? nw : nh;
  // The shape in fractions of the shown picture: w/h there is (a/b) * dh/dw.
  const k = (a / b) * (dh / dw);
  const w = k >= 1 ? 1 : k;
  const h = k >= 1 ? 1 / k : 1;
  const d = toDisplay(rect);
  const cx = d.x + d.w / 2;
  const cy = d.y + d.h / 2;
  rect = fromDisplay({ x: clamp01(cx - w / 2, w), y: clamp01(cy - h / 2, h), w, h });
}

/**
 * The plate's shape for a quarter turn: `.dk-quarter` and `--dk-ar` (dialog.css).
 * A 180 is not a quarter, hence never `!!turn`.
 */
function writeRatio() {
  if (!plate) return;
  const quarter = turn === 90 || turn === 270;
  const nw = img?.naturalWidth || 0;
  const nh = img?.naturalHeight || 0;
  plate.classList.toggle('dk-quarter', quarter && nw > 0 && nh > 0);
  if (quarter && nw > 0 && nh > 0) plate.style.setProperty('--dk-ar', String(nh / nw));
  else plate.style.removeProperty('--dk-ar');
}

/** A source rectangle as drawn: turned, then mirrored (paint()'s order). A
 *  quarter turn right lands source (u, v) at (1-v, u). */
function toDisplay(r: Rect): Rect {
  return flipped(turned(r, turn));
}

/** toDisplay() undone: mirror first (it is its own inverse), then the turn back. */
function fromDisplay(d: Rect): Rect {
  // SAFETY: `turn` is one of the four quarters, so 360 - turn mod 360 is too.
  return turned(flipped(d), ((360 - turn) % 360) as Turn);
}

/** A rectangle turned clockwise by `by`. */
function turned(r: Rect, by: Turn): Rect {
  return by === 90 ? { x: 1 - r.y - r.h, y: r.x, w: r.h, h: r.w }
    : by === 180 ? { x: 1 - r.x - r.w, y: 1 - r.y - r.h, w: r.w, h: r.h }
      : by === 270 ? { x: r.y, y: 1 - r.x - r.w, w: r.h, h: r.w }
        : r;
}

/** A rectangle mirrored on whichever axes `flip` names. */
function flipped(d: Rect): Rect {
  return {
    x: flip.x ? 1 - d.x - d.w : d.x,
    y: flip.y ? 1 - d.y - d.h : d.y,
    w: d.w,
    h: d.h,
  };
}

/** A drag delta mapped back to source: toDisplay() undone, mirror first. */
function toSource(dx: number, dy: number): [number, number] {
  const ux = flip.x ? -dx : dx;
  const uy = flip.y ? -dy : dy;
  if (turn === 90) return [uy, -ux];
  if (turn === 180) return [-ux, -uy];
  if (turn === 270) return [-uy, ux];
  return [ux, uy];
}

/** Everything the dialog draws, from all five edits. */
function paint() {
  const pc = (n: number) => `${(n * 100).toFixed(4)}%`;
  frame!.hidden = false;
    // The frame sits over the displayed picture; `rect` stays in source coordinates.
  const shown = toDisplay(rect);
  frame!.style.left = pc(shown.x);
  frame!.style.top = pc(shown.y);
  frame!.style.width = pc(shown.w);
  frame!.style.height = pc(shown.h);
  img!.style.filter =
    `brightness(${grade.brightness}) contrast(${grade.contrast}) saturate(${grade.saturation})`;
    // Only the picture transforms; the frame is a sibling. Read right to left: turn
    // first, then mirror. Written even at neutral, or a flip back leaves a stale one.
    // The translate is read off .dk-quarter, not `turn`: writeRatio() withholds the
    // class until the picture decodes, or it would jump on load.
  const centre = plate?.classList.contains('dk-quarter') ? 'translate(-50%, -50%) ' : '';
  img!.style.transform =
    `${centre}scale(${flip.x ? -1 : 1}, ${flip.y ? -1 : 1}) rotate(${turn}deg)`;
  paintCutout();
  // The readouts beside the dials, as whole percentages - which is what the
  // numbers mean and is shorter to read than 1.14.
  for (const key of GRADE) {
    const out = dlg!.querySelector<HTMLOutputElement>(`output[for="dk-${key}"]`);
    if (out) out.textContent = `${Math.round(grade[key] * 100)}%`;
  }
}

/**
 * The background preview, in the same steps as canvas/display.ts so the two can't
 * disagree. The mirror happens here because a canvas has no CSS transform.
 * Fire-and-forget: every early exit shows the plain <img>.
 */
function paintCutout() {
  const cv = cutCanvas;
  if (!cv) return;
  const nw = img?.naturalWidth || 0;
  const nh = img?.naturalHeight || 0;
  if (!matte || !nw || !nh) {
    cv.hidden = true;
    cutoutKey = '';
    // Bumped on the way out too, so a run in flight when the button is switched
    // off cannot un-hide the canvas when it lands - nor take the busy mark off.
    cutoutRun++;
    dlg?.classList.remove('dk-busy');
    return;
  }
    // Not grade: a compositor filter, so it can't change what the model saw.
  const key = `${rect.x},${rect.y},${rect.w},${rect.h}|${turn}|${flip.x}${flip.y}`;
  if (key === cutoutKey && !cv.hidden) return;
  const sx = Math.round(rect.x * nw);
  const sy = Math.round(rect.y * nh);
  const sw = Math.max(1, Math.round(rect.w * nw));
  const sh = Math.max(1, Math.round(rect.h * nh));
  const scale = Math.min(1, PREVIEW_MAX / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale));
  const h = Math.max(1, Math.round(sh * scale));
  const quarter = turn === 90 || turn === 270;
  const dw = quarter ? h : w;
  const dh = quarter ? w : h;
  const face = surface(dw, dh);
  if (!face) { cv.hidden = true; cutoutKey = ''; return; }
  if (turn) {
    face.ctx.translate(dw / 2, dh / 2);
    face.ctx.rotate(turn * Math.PI / 180);
    face.ctx.drawImage(img!, sx, sy, sw, sh, -w / 2, -h / 2, w, h);
    face.ctx.setTransform(1, 0, 0, 1, 0, 0);
  } else {
    face.ctx.drawImage(img!, sx, sy, sw, sh, 0, 0, w, h);
  }
  // Claimed before the await so a later run always wins on finish order. Key
  // claimed here too, so an identical request while this runs waits for it.
  const mine = ++cutoutRun;
  cutoutKey = key;
    // Busy on the dialog, not the button: the picture is what's waiting.
  dlg?.classList.add('dk-busy');
  cutout(face, dw, dh).then(ok => {
    if (mine !== cutoutRun) return;
    dlg?.classList.remove('dk-busy');
    if (!ok) { cv.hidden = true; cutoutKey = ''; return; }
    cv.width = dw;
    cv.height = dh;
    const ctx = cv.getContext('2d');
    if (!ctx) { cv.hidden = true; cutoutKey = ''; return; }
    ctx.clearRect(0, 0, dw, dh);
    // Mirror applied on the way in, not as a CSS transform on the element -
    // that would flip the checkerboard too, and the checkerboard is furniture.
    ctx.setTransform(flip.x ? -1 : 1, 0, 0, flip.y ? -1 : 1, flip.x ? dw : 0, flip.y ? dh : 0);
    ctx.drawImage(face.canvas, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    cv.hidden = false;
  });
}

/** A press on the frame or a handle, delegated by `data-h`. */
function onGrab(e: PointerEvent) {
  if (!(e.target instanceof HTMLElement)) return;
    // One grab at a time, or a second finger leaves the first press's onMove bound.
  if (grabbing) return;
  grabbing = true;
    // SAFETY: `data-h` is written only here, one of HANDLES; a bad value just moves.
  const handle = sourceHandle((e.target.dataset.h || 'move') as Handle);
    // The plate's box, not the <img>'s, which keeps its pre-turn shape on a quarter
    // turn.
  const box = (plate || img!).getBoundingClientRect();
  if (!box.width || !box.height) { grabbing = false; return; }
  const from = { ...rect };
  const x0 = e.clientX;
  const y0 = e.clientY;
  e.preventDefault();
  capturePointerSafely(frame, e.pointerId);

  const onMove = (ev: PointerEvent) => {
        // The hand moves on the displayed picture; `rect` is in source coordinates.
    const [dx, dy] = toSource((ev.clientX - x0) / box.width, (ev.clientY - y0) / box.height);
    // Shift, or a pressed shape, holds the frame's proportions. Read per move,
    // so Shift can be pressed or let go partway through a drag.
    rect = handle === 'move' ? moved(from, dx, dy)
      : shape || ev.shiftKey ? kept(from, handle, dx, dy)
        : resized(from, handle, dx, dy);
    paint();
  };
  const onUp = () => {
    frame!.removeEventListener('pointermove', onMove);
    frame!.removeEventListener('pointerup', onUp);
    frame!.removeEventListener('pointercancel', onUp);
    grabbing = false;
  };
  frame!.addEventListener('pointermove', onMove);
  frame!.addEventListener('pointerup', onUp);
  frame!.addEventListener('pointercancel', onUp);
}

/** Which source letter each displayed letter is, per quarter turn. */
const TURNED: Record<number, Record<string, string>> = {
  90: { n: 'w', e: 'n', s: 'e', w: 's' },
  180: { n: 's', s: 'n', e: 'w', w: 'e' },
  270: { n: 'e', e: 's', s: 'w', w: 'n' },
};

/** n and s before e and w, which is the order HANDLES names a corner in. */
const RANK = (c: string) => (c === 'n' || c === 's' ? 0 : 1);

/** A handle renamed for the edge of the source it drives (mirror undone first,
 *  then turn, as in toSource()), so resized() stays turn-unaware. */
function sourceHandle(handle: Handle): Handle {
  if (handle === 'move') return handle;
  const swap: Record<string, string> = { w: 'e', e: 'w', n: 's', s: 'n' };
  const mirrored = [...handle].map(c =>
    ((flip.x && (c === 'w' || c === 'e')) || (flip.y && (c === 'n' || c === 's'))
      ? swap[c] : c));
  const spun = TURNED[turn] ? mirrored.map(c => TURNED[turn][c] || c) : mirrored;
    // SAFETY: both maps are closed over the four letters; the sort keeps 'sw' spelled
    // 'sw' after a turn.
  return spun.sort((a, b) => RANK(a) - RANK(b)).join('') as Handle;
}

/** The frame slid, clamped inside the picture. */
function moved(from: Rect, dx: number, dy: number): Rect {
  return {
    x: clamp01(from.x + dx, from.w),
    y: clamp01(from.y + dy, from.h),
    w: from.w,
    h: from.h,
  };
}

/** One edge or corner dragged. The opposite side stays exactly where it is. */
function resized(from: Rect, handle: Handle, dx: number, dy: number): Rect {
  let { x, y, w, h } = from;
  if (handle.includes('w')) { const nx = Math.min(from.x + dx, from.x + from.w - MIN_CROP); x = Math.max(0, nx); w = from.x + from.w - x; }
  if (handle.includes('e')) { const nr = Math.max(from.x + from.w + dx, from.x + MIN_CROP); w = Math.min(1, nr) - x; }
  if (handle.includes('n')) { const ny = Math.min(from.y + dy, from.y + from.h - MIN_CROP); y = Math.max(0, ny); h = from.y + from.h - y; }
  if (handle.includes('s')) { const nb = Math.max(from.y + from.h + dy, from.y + MIN_CROP); h = Math.min(1, nb) - y; }
  return { x, y, w, h };
}

/**
 * resized() holding `from`'s proportions. A corner follows the axis moved further;
 * an edge grip grows the other side about its centre. Scaled to fit, so it stops
 * at an edge without bending.
 */
function kept(from: Rect, handle: Handle, dx: number, dy: number): Rect {
  const free = resized(from, handle, dx, dy);
  const across = handle.includes('e') || handle.includes('w');
  const along = handle.includes('n') || handle.includes('s');
  const sx = free.w / from.w;
  const sy = free.h / from.h;
  let s = across && along ? (Math.abs(sx - 1) >= Math.abs(sy - 1) ? sx : sy) : across ? sx : sy;
  const cx = from.x + from.w / 2;
  const cy = from.y + from.h / 2;
  // Room from the side that stays put, or about the centre for the free axis.
  const roomW = handle.includes('w') ? from.x + from.w
    : handle.includes('e') ? 1 - from.x : 2 * Math.min(cx, 1 - cx);
  const roomH = handle.includes('n') ? from.y + from.h
    : handle.includes('s') ? 1 - from.y : 2 * Math.min(cy, 1 - cy);
  s = Math.min(s, roomW / from.w, roomH / from.h);
  s = Math.max(s, MIN_CROP / from.w, MIN_CROP / from.h);
  const w = from.w * s;
  const h = from.h * s;
  return {
    x: handle.includes('w') ? from.x + from.w - w : handle.includes('e') ? from.x : cx - w / 2,
    y: handle.includes('n') ? from.y + from.h - h : handle.includes('s') ? from.y : cy - h / 2,
    w, h,
  };
}

/** A position held so that a box of size `size` stays inside 0..1. */
const clamp01 = (v: number, size: number) => Math.min(Math.max(0, v), 1 - size);

/** Write every edit and close, folded into one Ctrl+Z. */
function apply() {
  const id = openId;
  if (!id) return;
  const was = itemCrop(byId(id)) || { ...FULL };
  const wasTurn = itemRotate(byId(id)) || 0;
  const full = rect.x <= 0 && rect.y <= 0 && rect.w >= 1 && rect.h >= 1;
  asOneStep('Edit picture', [
    () => setItemCrop(id, full ? null : rect),
    () => setItemRotate(id, turn || null),
        // Turn too: a quarter turn reshapes the card without touching `rect`.
    () => { if (was.w !== rect.w || was.h !== rect.h || wasTurn !== turn) refitCard(id); },
    () => setItemAdjust(id, GRADE.every(k => grade[k] === 1) ? null : grade),
    // Null rather than two falses, so flip-and-flip-again leaves no key.
    () => setItemFlip(id, flip.x || flip.y ? flip : null),
    () => setItemMatte(id, matte),
  ]);
  dlg!.close();
}

/**
 * Run each write, then fold their entries into one. A single entry keeps its own
 * label; more are taken back top first and committed together (as foldCopy() in
 * canvas/input.ts).
 */
function asOneStep(label: string, writes: (() => void)[]) {
  const made: Command[] = [];
  for (const write of writes) {
    const was = lastCommand();
    write();
    const now = lastCommand();
    if (now && now !== was) made.push(now);
  }
  if (made.length < 2) return;
  for (const cmd of [...made].reverse()) {
    // Something else on top: leave the entries as they are rather than fold
    // around it.
    if (!takeBack(cmd)) return;
  }
  commit(label,
    () => { for (const cmd of made) cmd.redo(); },
    () => { for (const cmd of [...made].reverse()) cmd.undo(); },
    made.reduce((sum, cmd) => sum + cmd.weight, 0));
}

/**
 * The card reshaped to the crop and turn, keeping its area, so crop and reverse
 * round-trips. Grown about the centre; a locked card is left alone.
 */
function refitCard(id: string) {
  const it = byId(id);
  if (!it || isLocked(it)) return;
  const nw = img!.naturalWidth;
  const nh = img!.naturalHeight;
  if (!nw || !nh || !it.w || !it.h) return;
    // Source pixels, since fractions alone don't say the shape.
  const cropped = (rect.w * nw) / (rect.h * nh);
  const aspect = turn === 90 || turn === 270 ? 1 / cropped : cropped;
  if (!Number.isFinite(aspect) || aspect <= 0) return;
  const area = it.w * it.h;
  const h = Math.max(1, Math.round(Math.sqrt(area / aspect)));
  const w = Math.max(1, Math.round(h * aspect));
  if (w === it.w && h === it.h) return;
  const before = snapshotGeom([id]);
  // x and y are the centre, so they stay.
  applyGeom([{ id, x: it.x, y: it.y, w, h, rot: it.rot, z: it.z }]);
  commitGeom('Crop', before);
}
