// One's own cut-outs put right by hand: what the model left of the background is
// taken away, or what it took is brought back, from the photo kept beside the
// cut-out. Object takes the whole thing a scribble is on (canvas/objects.ts), Brush
// what it goes over, and Edge the line all round. For the box (ui/cutout-box.ts)
// and the wallpaper editor, so nothing here knows of a board: it takes pictures
// and answers one. The photo is under it, seen only while bringing back.

import { el, makeEl } from '../util.ts';
import { canvasBlocked, toast } from '../notify.ts';
import { readObjects, type Found, type Objects } from '../canvas/objects.ts';
import { letOut, withRim } from '../canvas/outline.ts';
import { canvasReads, surfaceToPicture } from '../canvas/surface.ts';
import { onTouch } from '../canvas/viewport.ts';
import type { Point } from '../geometry.ts';
import { tickSlider } from './controls.ts';
import { ask, openModal } from './dialog.ts';
import { subject, trim, type Box, type Photo } from './wallpaper-cut.ts';
import { attachZoomPan } from './zoom-pan.ts';

/** The cut-out as it was left, and where in its photo it lay before and lies now. */
export type Edited = { blob: Blob, was: Box, now: Box };

/** One go of the brush: whether it brings back, how wide it is and where it went, in the photo's px. */
type Stroke = { back: boolean, wide: number, pts: Point[] };
/** One thing taken away or brought back whole, `cut` being the photo in its shape. */
type Thing = Found & { back: boolean, cut: Found['mask'] };

/** How wide a scribble over a thing is drawn, in the screen's px, and how much room is left round the piece at the start. */
const SCRIBBLE = 10, ROOM = 1.25;
/** How far from a thing taken away a leftover bit is still its rim, as a share of the photo's long side. */
const RIM = 0.02;

/** Whether the sliders have their tick yet: the block is there for good, and opened again and again. */
let ticks = false;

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

/** Open the brush over a cut-out. With no photo, only what is taken away can come back. Null when nothing was changed. */
export async function editCut(cut: Blob, photo: Photo | null): Promise<Edited | null> {
  // SAFETY: each is what index.html's #cut-editor block, which /collage has a copy of, says it is.
  const dlg = el('cut-editor') as HTMLDialogElement, button = (id: string) => el(`cut-${id}`) as HTMLButtonElement;
  // SAFETY: the <input type=range>s of the same block.
  const [size, edge] = ['cut-size', 'cut-edge'].map(id => el(id) as HTMLInputElement);
  const stage = el('cut-stage')!, note = el('cut-note')!;
  if (!canvasReads()) { canvasBlocked(); return null; }
  if (await moves(cut)) { toast('A moving cut-out can only be deleted'); return null; }
  if (!ticks) { tickSlider(size); tickSlider(edge); ticks = true; }
  edge.value = '0';

  const [start, whole] = await Promise.all([createImageBitmap(cut), createImageBitmap(photo?.blob ?? cut)]);
  const was: Box = { x: photo?.x ?? 0, y: photo?.y ?? 0, w: start.width, h: start.height };
  const under = layer(whole.width, whole.height), face = layer(whole.width, whole.height), trail = layer(whole.width, whole.height), { canvas, ctx } = face;
  under.ctx.drawImage(whole, 0, 0);
  const paint = ctx.createPattern(under.canvas, 'no-repeat')!;
  ctx.lineCap = trail.ctx.lineCap = trail.ctx.lineJoin = 'round';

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
  const put = ({ back, mask, cut: shape, x, y, w, h }: Thing) => {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.drawImage(mask, x, y, w, h);
    if (!back) return;
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(shape, x, y);
  };
  /** A thing with the photo cut in its shape, for when it is to be brought back; and to be taken away, with its rim. */
  const thing = (found: Found, back: boolean): Thing => {
    if (!back) return { ...rimmed(found), back, cut: found.mask };
    const { canvas: shape, ctx: on } = layer(found.w, found.h);
    on.drawImage(found.mask, 0, 0, found.w, found.h);
    on.globalCompositeOperation = 'source-in';
    on.drawImage(under.canvas, -found.x, -found.y);
    return { ...found, back, cut: shape };
  };
  const rimmed = (found: Found): Found => {
    const near = Math.round(Math.max(canvas.width, canvas.height) * RIM), x = Math.max(0, found.x - near), y = Math.max(0, found.y - near);
    const w = Math.min(canvas.width, found.x + found.w + near) - x, h = Math.min(canvas.height, found.y + found.h + near) - y;
    // No finer than it needs to be: a rim is a few px of hundreds.
    const k = Math.min(1, 700 / Math.max(w, h)), wide = Math.ceil(w * k), high = Math.ceil(h * k), mask = layer(wide, high), now = layer(wide, high);
    mask.ctx.drawImage(found.mask, (found.x - x) * k, (found.y - y) * k, found.w * k, found.h * k);
    now.ctx.drawImage(canvas, x, y, w, h, 0, 0, wide, high);
    const px = mask.ctx.getImageData(0, 0, wide, high), solid = ({ data }: ImageData) => Float32Array.from({ length: wide * high }, (_, i) => data[i * 4 + 3] / 255);
    const thingAlone = solid(px), all = withRim(thingAlone, solid(now.ctx.getImageData(0, 0, wide, high)), wide, high, Math.max(1, Math.round(near * k)));
    // Only the rim from here, and the thing itself as finely as it was found.
    all.forEach((v, i) => { px.data[i * 4 + 3] = v > thingAlone[i] ? 255 : 0; });
    mask.ctx.putImageData(px, 0, 0);
    const out = layer(w, h);
    out.ctx.drawImage(mask.canvas, 0, 0, w, h);
    out.ctx.drawImage(found.mask, found.x - x, found.y - y, found.w, found.h);
    return { mask: out.canvas, x, y, w, h };
  };
  /** Move the line all round in or out, over all that was done. */
  const shiftEdge = () => {
    const by = +edge.value * Math.max(canvas.width, canvas.height) / 1600, found = by ? subject(face)?.box : null;
    if (!found) return;
    const pad = Math.ceil(Math.abs(by)) * 2 + 2, x = Math.max(0, found.x - pad), y = Math.max(0, found.y - pad);
    const w = Math.min(canvas.width, found.x + found.w + pad) - x, h = Math.min(canvas.height, found.y + found.h + pad) - y;
    const px = ctx.getImageData(x, y, w, h), alpha = new Float32Array(w * h), mask = layer(w, h);
    for (let i = 0; i < alpha.length; i++) alpha[i] = px.data[i * 4 + 3] / 255;
    letOut(alpha, w, h, by).forEach((v, i) => { px.data[i * 4 + 3] = v * 255; });
    mask.ctx.putImageData(px, 0, 0);
    // The photo in that shape: what is let out was see-through here.
    mask.ctx.globalCompositeOperation = 'source-in';
    mask.ctx.drawImage(under.canvas, -x, -y);
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(mask.canvas, x, y);
  };

  const strokes: (Stroke | Thing)[] = [], undone: (Stroke | Thing)[] = [];
  /** The scribbles whose thing is still being looked for. */
  const looking: Point[][] = [];
  let back = false, seenAll = false, snap = !onTouch(), over = false;
  /** What finds things in the photo, once it was asked to read that. */
  const eyes: { on: Objects | null } = { on: null };
  const changed = () => strokes.length > 0 || edge.value !== '0';
  const say = (text: string) => { note.textContent = text; note.hidden = !text; };
  const mark = () => {
    button('undo').disabled = !strokes.length;
    button('redo').disabled = !undone.length;
    for (const [id, on] of [['rub', !back], ['back', back], ['object', snap], ['brush', !snap]] as const) button(id).setAttribute('aria-pressed', String(on));
    size.disabled = snap;
    under.canvas.classList.toggle('is-seen', back);
  };
  const redraw = () => {
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(start, was.x, was.y);
    for (const stroke of strokes) {
      if ('pts' in stroke) stroke.pts.forEach((_, i) => dab(stroke, i));
      else put(stroke);
    }
    shiftEdge();
    mark();
  };
  const step = (from: (Stroke | Thing)[], to: (Stroke | Thing)[]) => {
    const stroke = from.pop();
    if (stroke) to.push(stroke);
    say('');
    redraw();
  };
  redraw();

  const view = makeEl('div', 'cut-view'), ring = makeEl('div', 'cut-ring');
  trail.canvas.className = 'cut-trail';
  view.append(under.canvas, canvas, trail.canvas);
  ring.hidden = true;
  stage.replaceChildren(view, ring, note);
  const zoom = attachZoomPan(view, stage, true);

  /** Object, or Brush. The photo is read the first time a thing in it is wanted. */
  const pick = (object: boolean) => {
    snap = object;
    mark();
    if (!object || eyes.on) return;
    say('Reading the photo…');
    eyes.on = readObjects(under.canvas);
    void eyes.on.ready.then(ok => {
      if (over) return;
      if (note.textContent === 'Reading the photo…') say('');
      if (ok) return;
      snap = false;
      button('object').disabled = true;
      say('Whole things cannot be picked here, only brushed');
      mark();
    });
  };
  let work = Promise.resolve();
  /** The thing under a scribble taken away or brought back, once it is found. */
  const take = (pts: Point[], bringing: boolean) => {
    looking.push(pts);
    work = work.then(async () => {
      const found = await eyes.on?.find(pts).catch(() => null);
      if (over) return;
      looking.splice(looking.indexOf(pts), 1);
      drawTrail();
      if (!found) { if (await eyes.on?.ready) say('No clear outline there. Try the brush'); return; }
      strokes.push(thing(found, bringing));
      undone.length = 0;
      redraw();
    });
  };
  const drawTrail = () => {
    const { ctx: on } = trail;
    on.clearRect(0, 0, canvas.width, canvas.height);
    on.strokeStyle = getComputedStyle(dlg).getPropertyValue('--accent');
    on.lineWidth = SCRIBBLE * perPx();
    for (const pts of looking) {
      on.beginPath();
      on.moveTo(pts[0].x, pts[0].y);
      for (const { x, y } of pts) on.lineTo(x, y);
      on.stroke();
    }
  };

  /** How many of the photo's px one of the screen's is. */
  const perPx = () => { const r = canvas.getBoundingClientRect(); return Math.max(canvas.width / r.width, canvas.height / r.height) || 1; };
  /** The pointer on the photo. */
  const spot = (e: PointerEvent): Point => {
    const r = canvas.getBoundingClientRect(), px = perPx();
    return { x: (e.clientX - r.left - r.width / 2) * px + canvas.width / 2, y: (e.clientY - r.top - r.height / 2) * px + canvas.height / 2 };
  };
  const showRing = (e: PointerEvent) => {
    const r = stage.getBoundingClientRect();
    ring.hidden = e.pointerType === 'touch' || e.type === 'pointerleave';
    ring.style.width = ring.style.height = `${snap ? SCRIBBLE : size.value}px`;
    ring.style.left = `${e.clientX - r.left}px`;
    ring.style.top = `${e.clientY - r.top}px`;
  };

  let made: Edited | null = null, asking = false;
  const apply = async (close: () => void) => {
    await work;
    if (over) return;
    if (!changed()) { close(); return; }
    const found = subject(face), small = found && trim(face, found.box);
    const blob = small && await surfaceToPicture(small, 0.9, { jpeg: false });
    if (!found || !blob) { say('Nothing is left of it'); return; }
    made = { blob, was, now: found.box };
    close();
  };
  const leave = async (close: () => void) => {
    if (asking) return;
    asking = true;
    const answer = changed() ? await ask({
      title: 'Throw away these edits?', body: 'The cut-out goes back to how it was when you opened it.',
      go: 'Throw away', keep: 'Apply', cancel: 'Keep editing',
    }) : 'go';
    asking = false;
    if (answer === 'go') close(); else if (answer === 'keep') await apply(close);
  };

  const shut = openModal(dlg, (signal, close) => {
    const press = (id: string, act: () => void) => button(id).addEventListener('click', act, { signal });
    button('object').disabled = false;
    press('rub', () => { back = false; mark(); });
    press('back', () => {
      back = true;
      mark();
      // What is missing may be anywhere in the photo, so the first time all of it is shown.
      if (!seenAll) zoom.reset();
      seenAll = true;
    });
    press('object', () => pick(true));
    press('brush', () => { pick(false); say(''); });
    press('undo', () => step(strokes, undone));
    press('redo', () => step(undone, strokes));
    press('apply', () => { void apply(close); });
    press('cancel', () => { void leave(close); });
    press('close', () => { void leave(close); });
    let frame = 0;
    edge.addEventListener('input', () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(redraw); }, { signal });
    dlg.addEventListener('cancel', e => { if (e.target !== dlg) return; e.preventDefault(); void leave(close); }, { signal });
    dlg.addEventListener('keydown', e => {
      const key = e.key.toLowerCase();
      if (!(e.ctrlKey || e.metaKey) || (key !== 'z' && key !== 'y')) return;
      e.preventDefault();
      if (key === 'y' || e.shiftKey) step(undone, strokes); else step(strokes, undone);
    }, { signal });

    const down = new Set<number>();
    let stroke: Stroke | null = null, scribble: Point[] | null = null;
    view.addEventListener('pointerdown', e => {
      showRing(e);
      if (e.button) return;
      down.add(e.pointerId);
      if (down.size > 1) {
        // A second finger makes it a pinch, and the first had not meant to draw.
        if (stroke) { strokes.pop(); stroke = null; redraw(); }
        if (scribble) { looking.pop(); scribble = null; drawTrail(); }
        return;
      }
      const at = spot(e);
      if (note.textContent !== 'Reading the photo…') say('');
      if (snap) {
        looking.push(scribble = [at]);
        drawTrail();
        return;
      }
      strokes.push(stroke = { back, wide: +size.value * perPx(), pts: [at] });
      undone.length = 0;
      dab(stroke, 0);
      mark();
    });
    view.addEventListener('pointermove', e => {
      showRing(e);
      if (!down.has(e.pointerId)) return;
      if (scribble) { scribble.push(spot(e)); drawTrail(); }
      if (stroke) dab(stroke, stroke.pts.push(spot(e)) - 1);
    });
    view.addEventListener('pointerleave', showRing);
    for (const end of ['pointerup', 'pointercancel'] as const) view.addEventListener(end, e => {
      down.delete(e.pointerId);
      // The edge is moved over the stroke as well once it is done.
      if (stroke && edge.value !== '0') redraw();
      if (scribble) { looking.pop(); take(scribble, back); }
      stroke = scribble = null;
    });
    // The right button moves the picture, as it does the board, and the middle one with it.
    view.addEventListener('contextmenu', e => e.preventDefault());
    view.addEventListener('mousedown', e => { if (e.button) e.preventDefault(); });
  }, { hold: changed });
  if (snap) pick(true);
  const k = 1 / perPx();
  zoom.zoomOn({ x: (was.x + was.w / 2 - canvas.width / 2) * k, y: (was.y + was.h / 2 - canvas.height / 2) * k, w: was.w * k * ROOM, h: was.h * k * ROOM });
  await shut;

  over = true;
  eyes.on?.close();
  say('');
  zoom.detach();
  stage.replaceChildren(note);
  start.close();
  whole.close();
  // Three photos' worth, given back now and not when the collector comes round.
  for (const { canvas: old } of [under, face, trail]) old.width = old.height = 0;
  return made;
}
