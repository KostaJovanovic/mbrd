// One's own cut-outs put right by hand: a brush rubs out what the model left of
// the background, or brings back what it took, from the photo kept beside the
// cut-out. For the wallpaper editor and both places of Collage letters, so
// nothing here knows of a board: it takes pictures and answers one. The layer
// drawn on is the cut-out itself, and the photo lies faint under it.

import { el, makeEl } from '../util.ts';
import { canvasBlocked, toast } from '../notify.ts';
import { canvasReads, surfaceToPicture } from '../canvas/surface.ts';
import type { Point } from '../geometry.ts';
import { tickSlider } from './controls.ts';
import { ask, openModal } from './dialog.ts';
import { isMenuOpen, openAnchored } from './menu.ts';
import { subject, trim, type Box, type Photo } from './wallpaper-cut.ts';
import { attachZoomPan } from './zoom-pan.ts';

/** The cut-out as it was left, and where in its photo it lay before and lies now. */
export type Edited = { blob: Blob, was: Box, now: Box };

/** One go of the brush: whether it brings back, how wide it is and where it went, in the photo's px. */
type Stroke = { back: boolean, wide: number, pts: Point[] };

/** Whether the brush's slider has its tick yet: the block is there for good, and opened again and again. */
let ticks = false;

/** The menu on the small picture of a cut-out of one's own. */
export function cutMenu(tile: HTMLElement, edit: () => void, remove: () => void) {
  // A finger's hold can say it twice, by the clock and by the system.
  if (isMenuOpen()) return;
  openAnchored(tile.getBoundingClientRect(), [
    { label: 'Edit…', icon: 'i-pen', action: edit },
    { label: 'Delete', icon: 'i-delete', danger: true, action: remove },
  ], { label: 'Cut-out', owner: tile, focus: true });
}

/** Whether a picture is a WebP that moves, which has more than the one frame to put right. */
async function moves(blob: Blob) {
  const head = new Uint8Array(await blob.slice(0, 21).arrayBuffer());
  return String.fromCharCode(...head.slice(8, 16)) === 'WEBPVP8X' && !!(head[20] & 2);
}

function layer(w: number, h: number) {
  const canvas = makeEl('canvas');
  canvas.width = w;
  canvas.height = h;
  return { canvas, ctx: canvas.getContext('2d')! };
}

/** Open the brush over a cut-out. With no photo, only what is rubbed out can come back. Null when nothing was changed. */
export async function editCut(cut: Blob, photo: Photo | null): Promise<Edited | null> {
  // SAFETY: each is what index.html's #cut-editor block, which /collage has a copy of, says it is.
  const dlg = el('cut-editor') as HTMLDialogElement, button = (id: string) => el(`cut-${id}`) as HTMLButtonElement;
  // SAFETY: the <input type=range> of the same block.
  const size = el('cut-size') as HTMLInputElement;
  const stage = el('cut-stage')!, note = el('cut-note')!;
  if (!canvasReads()) { canvasBlocked(); return null; }
  if (await moves(cut)) { toast('A moving cut-out can only be deleted'); return null; }
  if (!ticks) { tickSlider(size); ticks = true; }

  const [start, whole] = await Promise.all([createImageBitmap(cut), createImageBitmap(photo?.blob ?? cut)]);
  const was: Box = { x: photo?.x ?? 0, y: photo?.y ?? 0, w: start.width, h: start.height };
  const under = layer(whole.width, whole.height), face = layer(whole.width, whole.height), { canvas, ctx } = face;
  under.ctx.drawImage(whole, 0, 0);
  const paint = ctx.createPattern(under.canvas, 'no-repeat')!;
  ctx.lineCap = 'round';

  /** One step of a stroke. Bringing back takes away first and then adds, which at a soft edge comes to exactly the photo and never more. */
  const dab = ({ back, wide, pts }: Stroke, i: number) => {
    const to = pts[i], from = pts[i - 1];
    for (const op of back ? ['destination-out', 'lighter'] as const : ['destination-out'] as const) {
      ctx.globalCompositeOperation = op;
      ctx.fillStyle = ctx.strokeStyle = op === 'lighter' ? paint : '#000';
      ctx.lineWidth = wide;
      ctx.beginPath();
      if (from) {
        ctx.moveTo(from.x, from.y);
        ctx.lineTo(to.x, to.y);
        ctx.stroke();
      } else {
        ctx.arc(to.x, to.y, wide / 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  };
  const strokes: Stroke[] = [], undone: Stroke[] = [];
  let back = false;
  const mark = () => {
    button('undo').disabled = !strokes.length;
    button('redo').disabled = !undone.length;
    button('rub').setAttribute('aria-pressed', String(!back));
    button('back').setAttribute('aria-pressed', String(back));
    note.hidden = true;
  };
  const redraw = () => {
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(start, was.x, was.y);
    for (const stroke of strokes) stroke.pts.forEach((_, i) => dab(stroke, i));
    mark();
  };
  const step = (from: Stroke[], to: Stroke[]) => {
    const stroke = from.pop();
    if (stroke) to.push(stroke);
    redraw();
  };
  redraw();

  const view = makeEl('div', 'cut-view'), ring = makeEl('div', 'cut-ring');
  view.append(under.canvas, canvas);
  ring.hidden = true;
  stage.replaceChildren(view, ring);
  const zoom = attachZoomPan(view, stage, true);

  /** The pointer on the photo, and how many of its px a screen's is. */
  const spot = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect(), k = Math.min(r.width / canvas.width, r.height / canvas.height) || 1;
    return { x: (e.clientX - r.left - (r.width - canvas.width * k) / 2) / k, y: (e.clientY - r.top - (r.height - canvas.height * k) / 2) / k, px: 1 / k };
  };
  const showRing = (e: PointerEvent) => {
    const r = stage.getBoundingClientRect();
    ring.hidden = e.pointerType === 'touch' || e.type === 'pointerleave';
    ring.style.width = ring.style.height = `${size.value}px`;
    ring.style.left = `${e.clientX - r.left}px`;
    ring.style.top = `${e.clientY - r.top}px`;
  };

  let made: Edited | null = null, asking = false;
  const apply = async (close: () => void) => {
    if (!strokes.length) { close(); return; }
    const found = subject(face), small = found && trim(face, found.box);
    const blob = small && await surfaceToPicture(small, 0.9, { jpeg: false });
    if (!found || !blob) { note.hidden = false; return; }
    made = { blob, was, now: found.box };
    close();
  };
  const leave = async (close: () => void) => {
    if (asking) return;
    asking = true;
    const answer = strokes.length ? await ask({
      title: 'Throw away these edits?', body: 'The cut-out goes back to how it was when you opened it.',
      go: 'Throw away', keep: 'Apply', cancel: 'Keep editing',
    }) : 'go';
    asking = false;
    if (answer === 'go') close(); else if (answer === 'keep') await apply(close);
  };

  await openModal(dlg, (signal, close) => {
    const press = (id: string, act: () => void) => button(id).addEventListener('click', act, { signal });
    press('rub', () => { back = false; mark(); });
    press('back', () => { back = true; mark(); });
    press('undo', () => step(strokes, undone));
    press('redo', () => step(undone, strokes));
    press('apply', () => { void apply(close); });
    press('cancel', () => { void leave(close); });
    press('close', () => { void leave(close); });
    dlg.addEventListener('cancel', e => { if (e.target !== dlg) return; e.preventDefault(); void leave(close); }, { signal });
    dlg.addEventListener('keydown', e => {
      const key = e.key.toLowerCase();
      if (!(e.ctrlKey || e.metaKey) || (key !== 'z' && key !== 'y')) return;
      e.preventDefault();
      if (key === 'y' || e.shiftKey) step(undone, strokes); else step(strokes, undone);
    }, { signal });

    const down = new Set<number>();
    let stroke: Stroke | null = null;
    view.addEventListener('pointerdown', e => {
      showRing(e);
      if (e.button) return;
      down.add(e.pointerId);
      if (down.size > 1) {
        // A second finger makes it a pinch, and the first had not meant to draw.
        if (stroke) { strokes.pop(); stroke = null; redraw(); }
        return;
      }
      const { px, ...at } = spot(e);
      strokes.push(stroke = { back, wide: +size.value * px, pts: [at] });
      undone.length = 0;
      dab(stroke, 0);
      mark();
    });
    view.addEventListener('pointermove', e => {
      showRing(e);
      if (!stroke || !down.has(e.pointerId)) return;
      const { x, y } = spot(e);
      dab(stroke, stroke.pts.push({ x, y }) - 1);
    });
    view.addEventListener('pointerleave', showRing);
    for (const end of ['pointerup', 'pointercancel'] as const) view.addEventListener(end, e => {
      down.delete(e.pointerId);
      stroke = null;
    });
    // The right button moves the picture, as it does the board, and the middle one with it.
    view.addEventListener('contextmenu', e => e.preventDefault());
    view.addEventListener('mousedown', e => { if (e.button) e.preventDefault(); });
  }, { hold: () => strokes.length > 0 });

  zoom.detach();
  stage.replaceChildren();
  start.close();
  whole.close();
  // Two photos' worth, given back now and not when the collector comes round.
  for (const { canvas: old } of [under, face]) old.width = old.height = 0;
  return made;
}
