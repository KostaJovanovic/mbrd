// The editor for a board's own wallpaper: each picture taken hold of on the
// window's edge and moved, sized, turned, flipped, put before or behind the
// others, or removed, on either side, since the right is the left turned over.
// It lies over the board and under the buttons, its tools in the chooser's
// panel (ui/wallpaper-picker.ts). Every change is one undo step.

import { board, bus } from '../state.ts';
import { capturePointerSafely, clamp, icon } from '../util.ts';
import type { WallpaperPart } from '../board-model.ts';
import { chosenWallpaper, ownWallpaperOnScreen, phoneShaped, previewOwnWallpaper, removeCustomWallpaper, setWallpaper } from './wallpaper.ts';

type Stage = NonNullable<ReturnType<typeof ownWallpaperOnScreen>>;
type Placed = Stage['parts'][number];
/** The least and most a part's width may be, in the sheet's units. */
const LEAST = 40, MOST = 1600;
/** A turn this near to straight is straight, in degrees. */
const STRAIGHT = 3;
/** What one press on Rotate turns, in degrees. */
const TURN = 15;

let panel: HTMLElement | null = null;
let layer: HTMLElement | null = null;
let stage: Stage | null = null;
/** The asset of the part taken hold of last, which the tools act on. */
let chosen = '';
let again: ReturnType<typeof setTimeout> | undefined;

export function initWallpaperEditor(chooser: HTMLElement) {
  panel = chooser;
  panel.querySelector('.wp-tools')?.addEventListener('click', e => {
    const tool = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-do]')?.dataset.do : '';
    if (tool) act(tool);
  });
  // An undo, or a tool of the panel's own.
  bus.on('settings', (key: unknown) => { if (key === 'wallpaper' && layer) requestAnimationFrame(redraw); });
  addEventListener('resize', () => { if (layer) requestAnimationFrame(redraw); }, { passive: true });
}

export function openWallpaperEditor() {
  if (layer || !panel || !ownWallpaperOnScreen()) return;
  layer = document.createElement('div');
  layer.id = 'wallpaper-editor';
  layer.append(document.createElement('div'), document.createElement('div'));
  layer.addEventListener('pointerdown', onPress);
  layer.addEventListener('focusin', e => {
    const id = e.target instanceof HTMLElement ? e.target.dataset.asset : '';
    if (id) choose(id);
  });
  layer.addEventListener('keydown', onKey);
  panel.before(layer);
  panel.classList.add('is-editing');
  chosen = '';
  redraw();
}

/** Put it away, and answer whether it was up. */
export function closeWallpaperEditor(): boolean {
  if (!layer) return false;
  layer.remove();
  layer = stage = null;
  panel?.classList.remove('is-editing');
  previewOwnWallpaper();
  return true;
}

/** The parts as the board has them, and a frame over each on both sides. */
function redraw() {
  if (!layer) return;
  stage = ownWallpaperOnScreen();
  if (!stage) {
    // A picture an undo brought back is still loading; any other wallpaper has nothing to edit.
    if (!chosenWallpaper().startsWith('custom-') || phoneShaped()) { closeWallpaperEditor(); return; }
    for (const side of layer.children) side.replaceChildren();
    clearTimeout(again);
    again = setTimeout(redraw, 100);
    return;
  }
  // Laid out by hand from here on, so what is on screen is where the frames are.
  previewOwnWallpaper(stage.parts);
  if (!stage.parts.some(p => p.asset === chosen)) chosen = stage.parts[0].asset;
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.asset : '';
  // The first is on top, so it is drawn last, as on the edges.
  const order = [...stage.parts].reverse();
  for (const [s, side] of [...layer.children].entries()) {
    side.replaceChildren(...order.map(({ asset }) => {
      const frame = document.createElement('button');
      frame.type = 'button';
      frame.dataset.asset = asset;
      frame.setAttribute('aria-label', `Picture ${(stage?.parts.findIndex(p => p.asset === asset) ?? 0) + 1}`);
      // The right side is the same pictures again.
      if (s) { frame.tabIndex = -1; frame.setAttribute('aria-hidden', 'true'); }
      // Enough of them that some are always inside the window, however it is turned.
      for (const at of ['nw', 'ne', 'sw', 'se', 'w', 'e']) {
        const el = document.createElement('span');
        el.dataset.grip = at.length > 1 ? 'size' : 'turn';
        el.dataset.at = at;
        if (at.length === 1) el.append(icon('i-reload'));
        frame.append(el);
      }
      return frame;
    }));
  }
  if (focused) layer.querySelector<HTMLElement>(`[data-asset="${focused}"]`)?.focus({ preventScroll: true });
  place();
}

/** The frames put over their pictures. */
function place() {
  if (!layer || !stage) return;
  const { scale, top, shapes, parts } = stage;
  for (const frame of layer.querySelectorAll('button')) {
    const i = parts.findIndex(p => p.asset === frame.dataset.asset);
    if (i < 0) continue;
    const [x, y, w, turn] = parts[i].at;
    frame.classList.toggle('is-on', parts[i].asset === chosen);
    Object.assign(frame.style, {
      left: `${x * scale}px`, top: `${y * scale + top}px`, width: `${w * scale}px`, height: `${w / shapes[i] * scale}px`, rotate: `${turn}deg`,
    });
  }
}

function choose(asset: string) {
  chosen = asset;
  place();
}

/** A part held inside the window's half: its middle never leaves what can be taken hold of. */
function hold(at: Placed['at'], shape: number): Placed['at'] {
  if (!stage) return at;
  const { scale, top } = stage;
  const w = clamp(at[2], LEAST, MOST), h = w / shape;
  const cx = clamp(at[0] + w / 2, 0, innerWidth / 2 / scale), cy = clamp(at[1] + h / 2, -top / scale, (innerHeight - top) / scale);
  return [cx - w / 2, cy - h / 2, w, ((at[3] + 180) % 360 + 360) % 360 - 180];
}

/** One part changed on screen; the board is told by save(). */
function pose(asset: string, change: (at: Placed['at'], shape: number) => Placed['at']) {
  if (!stage) return;
  const { shapes } = stage;
  stage.parts = stage.parts.map((p, i) => (p.asset === asset ? { ...p, at: hold(change(p.at, shapes[i]), shapes[i]) } : p));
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
  const frame = e.target instanceof Element ? e.target.closest<HTMLElement>('button') : null;
  const part = stage?.parts.find(p => p.asset === frame?.dataset.asset);
  if (e.button !== 0 || !layer || !stage || !frame || !part) return;
  // Taken here, so the frame keeps the focus it is given and nothing is selected.
  e.preventDefault();
  frame.focus({ preventScroll: true });
  choose(part.asset);
  const grip = e.target instanceof HTMLElement ? e.target.dataset.grip : '';
  const { scale, top, shapes } = stage;
  const right = frame.parentElement === layer.children[1];
  const start = part.at, shape = shapes[stage.parts.indexOf(part)];
  const cx = start[0] + start[2] / 2, cy = start[1] + start[2] / shape / 2;
  /** The pointer on the sheet, the right side's turned over. */
  const on = (p: PointerEvent) => ({ x: (right ? innerWidth - p.clientX : p.clientX) / scale, y: (p.clientY - top) / scale });
  const from = on(e);
  const angle = (p: { x: number, y: number }) => Math.atan2(p.y - cy, p.x - cx) * 180 / Math.PI;
  const far = (p: { x: number, y: number }) => Math.max(1, Math.hypot(p.x - cx, p.y - cy));
  let moved = false;
  const target = layer, done = new AbortController();
  capturePointerSafely(target, e.pointerId);
  target.addEventListener('pointermove', move => {
    if (move.pointerId !== e.pointerId) return;
    if (!moved && Math.hypot(move.clientX - e.clientX, move.clientY - e.clientY) < 3) return;
    moved = true;
    const to = on(move);
    pose(part.asset, () => {
      if (grip === 'size') {
        const w = clamp(start[2] * far(to) / far(from), LEAST, MOST);
        return [cx - w / 2, cy - w / shape / 2, w, start[3]];
      }
      if (grip === 'turn') {
        const turn = start[3] + angle(to) - angle(from), near = Math.round(turn / 90) * 90;
        return [start[0], start[1], start[2], Math.abs(turn - near) < STRAIGHT ? near : turn];
      }
      return [start[0] + to.x - from.x, start[1] + to.y - from.y, start[2], start[3]];
    });
  }, { signal: done.signal });
  const end = (up: PointerEvent) => {
    if (up.pointerId !== e.pointerId) return;
    done.abort();
    if (!moved || !stage) return;
    if (up.type === 'pointercancel') { redraw(); return; }
    save(grip === 'size' ? 'Resize a wallpaper picture' : grip === 'turn' ? 'Turn a wallpaper picture' : 'Move a wallpaper picture', stage.parts);
  };
  target.addEventListener('pointerup', end, { signal: done.signal });
  target.addEventListener('pointercancel', end, { signal: done.signal });
}

/** The arrows move, + and - size, [ and ] turn, Delete removes. Everything else is the board's. */
function onKey(e: KeyboardEvent) {
  if (!stage || !chosen || e.ctrlKey || e.metaKey || e.altKey) return;
  const step = e.shiftKey ? 25 : 5;
  const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
  const size = { '+': 1.05, '=': 1.05, '-': 1 / 1.05 }[e.key];
  const turn = { '[': -5, ']': 5 }[e.key];
  if (e.key === 'Delete' || e.key === 'Backspace') act('remove');
  else if (by) { pose(chosen, ([x, y, w, t]) => [x + by[0], y + by[1], w, t]); save('Move a wallpaper picture', stage.parts); }
  else if (size) { pose(chosen, ([x, y, w, t], shape) => [x - w * (size - 1) / 2, y - w / shape * (size - 1) / 2, w * size, t]); save('Resize a wallpaper picture', stage.parts); }
  else if (turn) { pose(chosen, ([x, y, w, t]) => [x, y, w, t + turn]); save('Turn a wallpaper picture', stage.parts); }
  else return;
  e.preventDefault();
  e.stopPropagation();
}

function act(tool: string) {
  const part = stage?.parts.find(p => p.asset === chosen);
  if (!stage || !part) return;
  const others = stage.parts.filter(p => p !== part);
  if (tool === 'flip') {
    const { flip, ...rest } = part;
    save('Flip a wallpaper picture', stage.parts.map(p => (p !== part ? p : flip ? rest : { ...rest, flip: true as const })));
  } else if (tool === 'turn') {
    pose(chosen, ([x, y, w, t]) => [x, y, w, t + TURN]);
    save('Turn a wallpaper picture', stage.parts);
  } else if (tool === 'front') save('Bring a wallpaper picture forward', [part, ...others]);
  else if (tool === 'back') save('Send a wallpaper picture back', [...others, part]);
  else if (tool === 'remove') {
    if (others.length) save('Remove a wallpaper picture', others);
    else removeCustomWallpaper();
  }
}
