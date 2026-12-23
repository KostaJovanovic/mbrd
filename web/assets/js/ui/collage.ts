// The Collage letters pop-up (Settings, the Debug fold): a short word as a
// scrapbook collage, each letter a crooked piece of coloured paper covered in
// cut-outs. ui/collage-pack.ts does the sums; this loads the pictures, draws and
// wires the box. Nothing is fetched before the first opening, and the decoded
// sheets (about 50 MB) go when it closes. The board's own wallpaper pictures
// (ui/wallpaper.ts) are cut-outs here too, and one added here is one of them.
// Works in the packing's cells throughout.

import { el, makeEl, reducedMotion, shuffle } from '../util.ts';
import { cue } from '../cuelume/engine.ts';
import { canvasBlocked, runCommand, toast } from '../notify.ts';
import { canvasReads, surface, surfaceToBlob, type Surface } from '../canvas/surface.ts';
import { onTouch } from '../canvas/viewport.ts';
import { filesFrom, importFiles } from '../import/drop.ts';
import { getAsset } from '../storage/assets.ts';
import { saveBlob } from '../storage/storage.ts';
import type { Point } from '../geometry.ts';
import { tickSlider } from './controls.ts';
import { openModal } from './dialog.ts';
import { menuButton, openAnchored, type MenuEntry } from './menu.ts';
import { addPicturesAside, ownPictures } from './wallpaper.ts';
import { PIECE_SHEETS, type PieceBox } from './collage-pieces.ts';
import {
  GRAIN, deal, dress, fatten, lettersOf, pack, scrapFor, seeded, snip,
  type Laid, type Mask, type Piece, type Snips,
} from './collage-pack.ts';

type Sheet = keyof typeof PIECE_SHEETS;
const MIXED = 'mixed', NONE = 'none', OWN = 'own';

/** What a letter is made of: the sheets, and how much likelier a flower head, or a picture of one's own, is than what goes round it. */
const KINDS: Record<string, { label: string, sheets: readonly (Sheet | typeof OWN)[], bloom: number }> = {
  flowers: { label: 'Flowers', sheets: ['flowers'], bloom: 1.5 },
  autumn: { label: 'Autumn', sheets: ['autumn'], bloom: 1 },
  stones: { label: 'Stones', sheets: ['stones'], bloom: 1 },
  own: { label: 'Yours', sheets: [OWN], bloom: 1 },
  everything: { label: 'Everything', sheets: ['flowers', 'autumn', 'stones', OWN], bloom: 1.35 },
};
/** The papers, as the colour the one white sheet is multiplied by. */
const PAPERS: Record<string, { label: string, tint: string }> = {
  white: { label: 'White', tint: '#fdf8ec' },
  mustard: { label: 'Mustard', tint: '#f8c822' },
  green: { label: 'Green', tint: '#89cc67' },
  pink: { label: 'Pink', tint: '#e8a1a3' },
  blue: { label: 'Blue', tint: '#185ae5' },
};
const SCRAP = '#ffffff';

/** Fraunces, an em in cells. Set at 9 px and scaled up: the font draws its sturdiest letters for that size. */
const EM = 490, SET_PX = 9, FONT = `480 ${SET_PX}px Fraunces`;
/** Clear cells round a letter, for the pieces that hang over its edge, and the room added between two. */
const PAD = 16, TRACK = 9;
/** The finished picture: a letter this high, and never wider than this. */
const HIGH = 1000, WIDE = 4096;
/** The long side a picture of one's own is kept at: the biggest piece at HIGH is drawn a little smaller. */
const OWN_PX = 256;
/** How long the packing runs before the page gets its turn. A turn costs 4 ms even when nothing wants it. */
const SLICE_MS = 24;
/** How long Shuffle is held before it runs on, and how long each arrangement then shows. */
const HOLD_MS = 300, WHIRL_MS = 33, WHIRL_CALM_MS = 400;

const newSeed = () => Math.floor(Math.random() * 1e6);
/** The choices, kept until the page is reloaded. `size` is the biggest pieces' long side in cells. */
const chosen = { word: 'mbrd', seed: newSeed(), kind: MIXED, paper: MIXED, scraps: true, size: 40 };

// ---------------------------------------------------------------------------
// The pictures
// ---------------------------------------------------------------------------

type Stock = { sheets: Record<Sheet, ImageBitmap>, paper: ImageBitmap, papers: Map<string, HTMLCanvasElement> };
/** One of a sheet's, or a picture of its own. */
type Cut = Piece & { from: Sheet | Surface['canvas'], box: PieceBox };

let stock: Promise<Stock> | null = null;
/** Every cut-out as the packing sees it, read off the sheets once. */
let cuts: Record<Sheet, Cut[]> | null = null;
/** The board's own, and every one read so far by its hash: null for one that cannot be. */
let own: Cut[] = [];
const ownRead = new Map<string, Cut | null>();

async function picture(name: string) {
  const res = await fetch(`assets/img/collage/${name}.avif`);
  if (!res.ok) throw new Error(`${name}.avif: ${res.status}`);
  return createImageBitmap(await res.blob());
}

async function takeStock(): Promise<Stock> {
  const [flowers, autumn, stones, paper] = await Promise.all(['flowers', 'autumn', 'stones', 'paper'].map(picture));
  const sheets = { flowers, autumn, stones };
  const sheet = (name: Sheet) => read(name, sheets[name], PIECE_SHEETS[name]);
  cuts ??= { flowers: sheet('flowers'), autumn: sheet('autumn'), stones: sheet('stones') };
  return { sheets, paper, papers: new Map() };
}

async function takeOwn() {
  const hashes = ownPictures();
  await Promise.all(hashes.filter(hash => !ownRead.has(hash)).map(async hash => {
    ownRead.set(hash, await readOwn(hash).catch(() => null));
  }));
  own = hashes.flatMap(hash => ownRead.get(hash) ?? []);
}

async function readOwn(hash: string): Promise<Cut | null> {
  const img = await createImageBitmap(getAsset(hash)!.blob);
  const k = Math.min(1, OWN_PX / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k)), face = surface(w, h);
  if (face) {
    face.ctx.imageSmoothingQuality = 'high';
    face.ctx.drawImage(img, 0, 0, w, h);
  }
  img.close();
  const cut = face && read(face.canvas, face.canvas, [[hash, 0, 0, w, h, 1]])[0];
  return cut?.pts.length ? cut : null;
}

/** The cells each cut-out of a picture covers, and its mean colour, from a drawing of it GRAIN across. */
function read(from: Cut['from'], img: CanvasImageSource, boxes: readonly PieceBox[]): Cut[] {
  const face = surface(GRAIN, GRAIN * boxes.length);
  if (!face) throw new Error('no canvas');
  for (const [i, [, x, y, w, h]] of boxes.entries()) {
    const k = GRAIN / Math.max(w, h);
    face.ctx.drawImage(img, x, y, w, h, (GRAIN - w * k) / 2, GRAIN * i + (GRAIN - h * k) / 2, w * k, h * k);
  }
  const { data } = face.ctx.getImageData(0, 0, GRAIN, GRAIN * boxes.length);
  return boxes.map((box, i) => {
    const at: number[] = [], rgb = [0, 0, 0];
    for (let c = 0; c < GRAIN * GRAIN; c++) {
      const px = (i * GRAIN * GRAIN + c) * 4;
      if (data[px + 3] < 110) continue;
      at.push(c);
      for (let k = 0; k < 3; k++) rgb[k] += data[px + k];
    }
    shuffle(at, seeded(i));
    const pts = Float32Array.from(at.flatMap(c => [(c % GRAIN + .5) / GRAIN - .5, (Math.floor(c / GRAIN) + .5) / GRAIN - .5]));
    return { from, box, kind: box[0], rgb: rgb.map(v => v / at.length), like: 1, pts };
  });
}

/** Everything a letter of one kind may be made of. */
const piecesFor = (kind: string): Cut[] => KINDS[kind].sheets.flatMap(sheet =>
  (sheet === OWN ? own : cuts![sheet]).map(cut => (cut.box[5] ? { ...cut, like: KINDS[kind].bloom } : cut)));

/** The white sheet in one colour, as a pattern the size it has in a letter HIGH high. */
function paperIn(ctx: CanvasRenderingContext2D, from: Stock, tint: string, rnd: () => number) {
  let sheet = from.papers.get(tint);
  if (!sheet) {
    sheet = makeEl('canvas');
    sheet.width = from.paper.width;
    sheet.height = from.paper.height;
    const face = sheet.getContext('2d')!;
    face.drawImage(from.paper, 0, 0);
    face.globalCompositeOperation = 'multiply';
    face.fillStyle = tint;
    face.fillRect(0, 0, sheet.width, sheet.height);
    from.papers.set(tint, sheet);
  }
  const fill = ctx.createPattern(sheet, 'repeat')!;
  fill.setTransform(new DOMMatrix().translate(rnd() * 200, rnd() * 200).scale(.25));
  return fill;
}

// ---------------------------------------------------------------------------
// One letter
// ---------------------------------------------------------------------------

/** A letter's shape, the same as fat as its paper, and where the pen stood in it. */
type Glyph = { mask: Mask, fat: Mask, x: number, y: number };
const glyphs = new Map<string, Glyph>();
/** The letters already packed, by all that decides one, so typing on keeps those before. */
const packed = new Map<string, Laid[]>();
/** The last arrangement of each letter at each size, for a held Shuffle to put other pictures in. */
const slots = new Map<string, { laid: Laid[], pieces: Cut[] }>();
/** One scrap for each cut-out, `UNIT` cells long, for when there is no time to cut every one. */
const scrapsCut = new WeakMap<PieceBox, Path2D>(), UNIT = 30;

function glyph(char: string): Glyph {
  const had = glyphs.get(char);
  if (had) return had;
  const ruler = surface(1, 1), k = EM / SET_PX;
  if (!ruler) throw new Error('no canvas');
  ruler.ctx.font = FONT;
  const m = ruler.ctx.measureText(char);
  // Measured in whole pixels of 9, so roomy: the box is taken from the ink itself.
  const px = Math.ceil(m.actualBoundingBoxLeft * k) + PAD, py = Math.ceil(m.actualBoundingBoxAscent * k) + PAD;
  const across = px + Math.ceil(m.actualBoundingBoxRight * k) + PAD, down = py + Math.ceil(m.actualBoundingBoxDescent * k) + PAD;
  const face = surface(across, down);
  if (!face) throw new Error('no canvas');
  face.ctx.setTransform(k, 0, 0, k, px, py);
  face.ctx.font = FONT;
  face.ctx.fillText(char, 0, 0);
  const { data } = face.ctx.getImageData(0, 0, across, down);
  let [x0, y0, x1, y1] = [across, down, 0, 0];
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 128) continue;
    const x = (i >> 2) % across, y = Math.floor((i >> 2) / across);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const w = x1 - x0 + 1 + PAD * 2, h = y1 - y0 + 1 + PAD * 2, cells = new Uint8Array(w * h);
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    cells[(y - y0 + PAD) * w + x - x0 + PAD] = +(data[(y * across + x) * 4 + 3] > 127);
  }
  const mask = { w, h, cells }, made = { mask, fat: fatten(mask, 3), x: px - x0 + PAD, y: py - y0 + PAD };
  glyphs.set(char, made);
  return made;
}

const trace = (cuttings: readonly Snips[]) => {
  const path = new Path2D();
  for (const cut of cuttings) {
    cut.forEach(([x, y], i) => (i ? path.lineTo(x, y) : path.moveTo(x, y)));
    path.closePath();
  }
  return path;
};

/** The thin shadow of paper lying on paper. Shadows are set in the picture's own pixels, `k` to a cell. */
function shade(ctx: CanvasRenderingContext2D, k: number, blur: number, drop: number, alpha: number) {
  ctx.shadowColor = `rgb(40 32 30 / ${alpha})`;
  ctx.shadowBlur = blur * k;
  ctx.shadowOffsetY = drop * k;
}

/** Paint a packed letter with its box's corner at the origin. In a `hurry`, each scrap is the one cut before. */
function paint(ctx: CanvasRenderingContext2D, k: number, from: Stock, fat: Mask, pieces: Cut[], laid: Laid[],
  paper: string, scraps: boolean, rnd: () => number, hurry: boolean) {
  if (paper !== NONE) {
    ctx.save();
    shade(ctx, k, 2, .85, .4);
    ctx.fillStyle = paperIn(ctx, from, PAPERS[paper].tint, rnd);
    ctx.fill(trace(snip(fat, 3.8, 1.6, 40, rnd)), 'evenodd');
    ctx.restore();
  }
  const white = scraps ? paperIn(ctx, from, SCRAP, rnd) : '';
  for (const { piece, x, y, size, turn } of laid) {
    const p = pieces[piece], [, sx, sy, sw, sh] = p.box, long = size * (scraps ? .9 : 1), s = long / Math.max(sw, sh);
    const img = typeof p.from === 'string' ? from.sheets[p.from] : p.from;
    const draw = () => ctx.drawImage(img, sx, sy, sw, sh, -sw * s / 2, -sh * s / 2, sw * s, sh * s);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(turn);
    shade(ctx, k, 1, .6, scraps ? .42 : .3);
    // Under its scrap a piece shows only where it hangs over, which a moment does not miss.
    if (!scraps || !hurry) draw();
    if (scraps) {
      ctx.save();
      ctx.translate(rnd() * 1.6 - .8, rnd() * 1.6 - .8);
      ctx.fillStyle = white;
      if (hurry) {
        const had = scrapsCut.get(p.box) ?? trace([scrapFor(p, UNIT, 2.7, rnd)]);
        scrapsCut.set(p.box, had);
        ctx.scale(long / UNIT, long / UNIT);
        ctx.fill(had);
      } else ctx.fill(trace([scrapFor(p, long, 2.7, rnd)]));
      ctx.restore();
      ctx.shadowColor = 'transparent';
      draw();
    }
    ctx.restore();
  }
}

// ---------------------------------------------------------------------------
// The word
// ---------------------------------------------------------------------------

/** Counts up with every change, so a word overtaken by a newer one stops. */
let run = 0;

/** Run the packing in slices. Null when a newer word has taken over. */
async function settle(packing: Generator<void, Laid[]>, mine: number): Promise<Laid[] | null> {
  for (;;) {
    const until = performance.now() + SLICE_MS;
    do {
      const step = packing.next();
      if (step.done) return step.value;
    } while (performance.now() < until);
    await new Promise(resolve => { setTimeout(resolve); });
    if (mine !== run) return null;
  }
}

/** The cut-outs, the papers and the font, there and ready. */
async function supplies() {
  stock ??= takeStock();
  const [from] = await Promise.all([stock, document.fonts.load(FONT, chosen.word), takeOwn()]);
  return from;
}

/** What it is made of. A board with no pictures of its own has no letters of them either. */
const kindNow = () => (chosen.kind === OWN && !ownPictures().length ? MIXED : chosen.kind);

/** What each letter is made of and lies on, under the seed there is now. */
function look() {
  const { word, seed, paper } = chosen, kind = kindNow(), letters = [...word];
  return {
    kinds: kind === MIXED ? deal(Object.keys(KINDS).filter(k => k !== OWN || own.length), letters.length, seeded(seed)) : letters.map(() => kind),
    papers: paper === MIXED ? deal(Object.keys(PAPERS), letters.length, seeded(seed + 1)) : letters.map(() => paper),
  };
}

/** A canvas for the word, no wider than `wide`, and how to put one of its letters on it. */
function easel(from: Stock, wide: number) {
  const { word, scraps } = chosen, letters = [...word], shapes = letters.map(glyph);
  const ruler = surface(1, 1)!;
  ruler.ctx.font = FONT;
  // Measured as one word up to each letter, so the font's own kerning holds.
  const lefts = letters.map((_, i) => ruler.ctx.measureText(word.slice(0, i)).width * EM / SET_PX + i * TRACK - shapes[i].x);
  const left = Math.min(...lefts), top = Math.min(...shapes.map(g => -g.y));
  const w = Math.max(...shapes.map((g, i) => lefts[i] + g.mask.w)) - left, h = Math.max(...shapes.map(g => g.mask.h - g.y)) - top;
  const k = Math.min(HIGH / h, wide / w);
  const canvas = makeEl('canvas');
  canvas.width = Math.round(w * k);
  canvas.height = Math.round(h * k);
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', word);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  ctx.imageSmoothingQuality = 'high';

  return {
    canvas, letters, shapes,
    clear() {
      ctx.resetTransform();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    },
    put(i: number, pieces: Cut[], laid: Laid[], paper: string, hurry = false) {
      ctx.setTransform(k, 0, 0, k, (lefts[i] - left) * k, (-shapes[i].y - top) * k);
      paint(ctx, k, from, shapes[i].fat, pieces, laid, paper, scraps, seeded(chosen.seed * 103 + i), hurry);
    },
  };
}

/** A letter's last arrangement in the pictures this seed gives it, or null when it has had none. */
function draft(char: string, i: number, pieces: Cut[]) {
  const had = slots.get(char + chosen.size);
  return had ? dress(had.laid, had.pieces, pieces, seeded(chosen.seed * 107 + i)) : null;
}

/**
 * Make the word as it is chosen now, shown letter by letter: over the drafts a held
 * Shuffle stopped at, when it did. Answers the picture, or null when overtaken.
 */
async function make(mount: HTMLElement, drafts: boolean): Promise<HTMLCanvasElement | null> {
  const mine = ++run, { word, seed, size } = chosen;
  if (!word) { mount.replaceChildren(); return null; }
  const from = await supplies();
  if (mine !== run) return null;

  const { canvas, letters, shapes, clear, put } = easel(from, WIDE), { kinds, papers } = look();
  const sets = kinds.map(piecesFor), sketched = letters.map((char, i) => (drafts ? draft(char, i, sets[i]) : null));
  const done: Laid[][] = [];
  for (const [i, char] of letters.entries()) {
    const key = [char, i, seed, kinds[i], size, ...(KINDS[kinds[i]].sheets.includes(OWN) ? own.map(cut => cut.kind) : [])].join();
    let laid = packed.get(key) ?? null;
    if (!laid) {
      if (i) mount.replaceChildren(canvas);
      laid = await settle(pack(shapes[i].mask, sets[i], size, seeded(seed * 101 + i)), mine);
      if (!laid) return null;
      packed.set(key, laid);
    }
    slots.set(char + size, { laid, pieces: sets[i] });
    done.push(laid);
    if (!drafts) { put(i, sets[i], laid, papers[i]); continue; }
    // Letters overlap a little, so one cannot be wiped alone.
    clear();
    for (const [j, sketch] of sketched.entries()) {
      const now = done[j] ?? sketch;
      if (now) put(j, sets[j], now, papers[j], j > i);
    }
  }
  mount.replaceChildren(canvas);
  return canvas;
}

/** Shuffle on and on, until something else is asked for. The seed it is left at is the one to make. */
async function whirl(mount: HTMLElement) {
  const mine = ++run, { size } = chosen;
  if (!chosen.word) return;
  const from = await supplies();
  if (mine !== run) return;
  // One pixel to a CSS pixel: nothing stays long enough to look closer.
  const { canvas, letters, shapes, clear, put } = easel(from, mount.clientWidth);
  const rest = reducedMotion() ? WHIRL_CALM_MS : WHIRL_MS;
  for (let last = -rest; ;) {
    const now = await new Promise<number>(resolve => { requestAnimationFrame(resolve); });
    if (mine !== run) return;
    // A millisecond's grace, or a frame that comes a hair early costs a whole one.
    if (now - last < rest - 1) continue;
    last = now;
    chosen.seed = newSeed();
    const { kinds, papers } = look();
    clear();
    let spare = true;
    for (const [i, char] of letters.entries()) {
      const pieces = piecesFor(kinds[i]);
      // Held before this letter was ever made: a loose arrangement will do, one letter to a frame.
      if (!slots.has(char + size)) {
        if (!spare) continue;
        spare = false;
        const packing = pack(shapes[i].mask, pieces, size, seeded(chosen.seed), 120);
        let step = packing.next();
        while (!step.done) step = packing.next();
        slots.set(char + size, { laid: step.value, pieces });
      }
      put(i, pieces, draft(char, i, pieces)!, papers[i], true);
    }
    if (!canvas.isConnected) mount.replaceChildren(canvas);
  }
}

// ---------------------------------------------------------------------------
// The box
// ---------------------------------------------------------------------------

/** A dropdown as the panel draws one (buildPicker, ui/panel.ts), with `more` under its options. Answers what redraws its face. */
function wirePicker(btn: HTMLButtonElement, options: () => readonly (readonly [value: string, label: string])[],
  now: () => string, set: (value: string) => void, more: MenuEntry[] = []) {
  const face = () => {
    const name = makeEl('span', 'field-picker-name');
    name.textContent = options().find(([value]) => value === now())?.[1] ?? '';
    btn.replaceChildren(name);
  };
  menuButton(btn, () => openAnchored(btn.getBoundingClientRect(), [...options().map(([value, label]) => ({
    label, check: value === now(), action: () => { set(value); face(); },
  })), ...more], { owner: btn, focus: true }));
  face();
  return face;
}

/** A button that does one thing pressed, and another for as long as it is held, by finger, mouse or key. */
function wireHold(btn: HTMLButtonElement, pressed: () => void, held: () => void, letGo: () => void) {
  let timer = 0, on = false, spent = false;
  const down = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { on = spent = true; held(); }, HOLD_MS);
  };
  const up = () => {
    clearTimeout(timer);
    if (!on) return;
    on = false;
    letGo();
    // The click this ends in is not a press; the next one is.
    setTimeout(() => { spent = false; });
  };
  btn.addEventListener('pointerdown', e => {
    if (e.button) return;
    btn.setPointerCapture(e.pointerId);
    down();
  });
  btn.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    if (e.repeat) e.preventDefault(); else down();
  });
  for (const end of ['pointerup', 'pointercancel', 'lostpointercapture', 'keyup', 'blur']) btn.addEventListener(end, up);
  // A long touch would open the system's menu over it.
  btn.addEventListener('contextmenu', e => { e.preventDefault(); });
  btn.addEventListener('click', () => { if (!spent) pressed(); });
}

// Wired on first open: most sessions never do.
let refresh: (() => void) | null = null;

/** Open the box. `centre` is where a picture put on the board lands. */
export async function openCollage(centre: () => Point): Promise<void> {
  // SAFETY: each is what index.html's #collage block says it is.
  const dlg = el('collage') as HTMLDialogElement | null, word = el('collage-word') as HTMLInputElement | null;
  const mount = el('collage-mount');
  if (!dlg || !word || !mount || dlg.open) return;
  if (!canvasReads()) { canvasBlocked(); return; }
  refresh ??= wire(dlg, word, mount, centre);
  const closed = openModal(dlg, () => {});
  // In the box while it is up: outside it they are under the backdrop, Cancel out of reach.
  const seat = document.createComment(''), status = [el('busy')!, el('toast')!];
  status[0].before(seat);
  dlg.append(...status);
  if (onTouch()) { dlg.tabIndex = -1; dlg.focus(); } else word.select();
  refresh();
  await closed;
  seat.replaceWith(...status);
  run++;
  mount.replaceChildren();
  const held = stock;
  stock = null;
  await held?.then(({ sheets, paper }) => { for (const img of [...Object.values(sheets), paper]) img.close(); }, () => {});
}

function wire(dlg: HTMLDialogElement, word: HTMLInputElement, mount: HTMLElement, centre: () => Point) {
  // SAFETY: the ids asked for below are <button>s in index.html's #collage block.
  const button = (id: string) => el(id) as HTMLButtonElement;
  // SAFETY: the checkbox and the slider of the same block.
  const scraps = el('collage-scraps') as HTMLInputElement, size = el('collage-size') as HTMLInputElement;
  const note = el('collage-note')!, put = button('collage-put'), save = button('collage-save');
  let done: HTMLCanvasElement | null = null;

  const unmade = () => {
    done = null;
    put.disabled = save.disabled = true;
  };
  const failed = (err: unknown) => {
    console.error(err);
    // Asked for again by the next change, so a lost connection is not for good.
    stock = null;
    toast('The collage could not be made', 'error');
  };
  const redo = (drafts = false) => {
    unmade();
    make(mount, drafts).then(canvas => {
      if (!canvas) return;
      done = canvas;
      put.disabled = save.disabled = false;
    }, failed);
  };
  const file = async () => {
    const blob = done && await surfaceToBlob({ canvas: done, ctx: done.getContext('2d')! }, 'image/png', 1);
    if (!blob) throw new Error('the picture could not be written');
    return new File([blob], `${chosen.word}.png`, { type: 'image/png' });
  };

  word.value = chosen.word;
  scraps.checked = chosen.scraps;
  size.value = String(chosen.size);
  word.addEventListener('input', e => {
    // Letters still being composed are not to be tidied from under the keyboard.
    if (e instanceof InputEvent && e.isComposing) return;
    const kept = lettersOf(word.value), typed = word.value.normalize('NFC');
    note.hidden = typed.startsWith(kept) && typed.length <= kept.length;
    if (word.value !== kept) word.value = kept;
    if (kept === chosen.word) return;
    chosen.word = kept;
    redo();
  });
  const madeOf = wirePicker(button('collage-kind'), () => [[MIXED, 'Mixed'], ...Object.entries(KINDS)
    .filter(([id]) => id !== OWN || ownPictures().length).map(([id, k]) => [id, k.label] as const)],
  kindNow, value => { chosen.kind = value; redo(); }, [{ sep: true }, { label: 'Add your own…', action: () => { void add(); } }]);
  const add = async (files?: readonly File[]) => {
    if (!(await addPicturesAside(files))) return;
    chosen.kind = OWN;
    madeOf();
    if (dlg.open) redo();
  };
  const take = (files: readonly File[]) => {
    const pictures = files.filter(f => f.type.startsWith('image/'));
    if (pictures.length) void add(pictures);
    else toast('Only picture files can go in a collage', 'error');
  };
  // Dropped and pasted as on the wallpaper chooser (ui/wallpaper-picker.ts), and kept from the board behind.
  let dragEnds = 0;
  const ring = (on: boolean) => {
    clearTimeout(dragEnds);
    mount.classList.toggle('is-drop', on);
    // Said again every few hundred ms while it is over the window; no leave can be counted on.
    if (on) dragEnds = setTimeout(ring, 600, false);
  };
  for (const type of ['dragenter', 'dragover', 'dragleave', 'drop'] as const) dlg.addEventListener(type, e => {
    const data = e.dataTransfer;
    if (!data?.types.some(t => t === 'Files' || t === 'text/uri-list')) return;
    e.preventDefault();
    e.stopPropagation();
    data.dropEffect = 'copy';
    ring(type !== 'drop');
    if (type === 'drop') void filesFrom(data).then(({ files }) => take(files));
  });
  dlg.addEventListener('paste', e => {
    const files = [...e.clipboardData?.files ?? []];
    if (!files.length) return;
    e.preventDefault();
    e.stopPropagation();
    take(files);
  });
  wirePicker(button('collage-paper'), () => [[MIXED, 'Mixed'], ...Object.entries(PAPERS).map(([id, p]) => [id, p.label] as const), [NONE, 'None']],
    () => chosen.paper, value => { chosen.paper = value; redo(); });
  scraps.addEventListener('change', () => { chosen.scraps = scraps.checked; redo(); });
  size.addEventListener('input', () => { chosen.size = +size.value; redo(); });
  tickSlider(size);
  wireHold(button('collage-shuffle'), () => {
    cue('pick');
    chosen.seed = newSeed();
    redo();
  }, () => { unmade(); whirl(mount).catch(failed); }, () => { if (dlg.open) redo(true); });
  el('collage-close')!.addEventListener('click', () => { cue('pick'); dlg.close(); });
  save.addEventListener('click', () => runCommand(file().then(f => saveBlob(f, f.name)).catch(err => {
    // The save window was closed without a choice.
    if (!(err instanceof Error && err.name === 'AbortError')) throw err;
  }), 'Save picture'));
  put.addEventListener('click', () => runCommand(file().then(f => {
    dlg.close();
    return importFiles([f], centre());
  }), 'Put on board'));
  return () => { madeOf(); redo(); };
}
