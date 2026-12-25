// Collage letters: a word or a sentence as a scrapbook collage, each letter a crooked
// piece of coloured paper covered in cut-outs. ui/collage-pack.ts does the sums, in
// workers (ui/collage-worker.ts), so every letter comes at once; this loads the
// pictures, draws and wires the box. Two places show it, the pop-up in the app (ui/collage-box.ts) and the page at /collage
// (ui/collage-page.ts), and what differs between them is a CollageHost, so
// nothing here may know of a board. Nothing is fetched before wireCollage(), and
// the decoded sheets are about 50 MB. Works in the packing's cells throughout.

import { clamp, el, hasOwn, isRecord, makeEl, reducedMotion, shuffle } from '../util.ts';
import { cue } from '../cuelume/engine.ts';
import { runCommand, toast } from '../notify.ts';
import { readPrefJSON, writePref } from '../prefs.ts';
import { surface, surfaceToBlob, type Surface } from '../canvas/surface.ts';
import { platform } from '../platform/platform.ts';
import { tickSlider } from './controls.ts';
import { cutMenu } from './cut-editor.ts';
import { menuButton, openAnchored, type MenuEntry } from './menu.ts';
import { attachZoomPan } from './zoom-pan.ts';
import { PIECE_SHEETS, type PieceBox } from './collage-pieces.ts';
import {
  GRAIN, bigFor, deal, dress, fatten, lettersOf, linesOf, scrapFor, seeded, cutPaper,
  type Laid, type Mask, type Piece, type Snips,
} from './collage-pack.ts';
import type { Answer, Ask } from './collage-worker.ts';

type Sheet = keyof typeof PIECE_SHEETS;
const MIXED = 'mixed', NONE = 'none', OWN = 'own';

/** What the pop-up and the page each do their own way. */
export type CollageHost = {
  /** The pictures of one's own, each under a name nothing else has. */
  own(): readonly string[];
  picture(name: string): Blob;
  /** Take in more, asked for when none are given. True once there are new ones. */
  add(files?: readonly File[]): Promise<boolean>;
  /** Put the brush on one. True once it is changed, under another name. */
  edit(name: string): Promise<boolean>;
  /** Take one away. Answers what brings it back. */
  remove(name: string): (() => void) | undefined;
  dropped(data: DataTransfer): Promise<readonly File[]>;
  /** The last button's work, on the picture as it is being written, and what makes it again. */
  finish(file: Promise<File>, recipe: Recipe): Promise<void>;
};
let host: CollageHost;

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
  black: { label: 'Black', tint: '#2b2624' },
};
const SCRAP = '#ffffff';

/** Fraunces, an em in cells, and Lora for the Cyrillic it has none of. Set at 9 px and scaled up: Fraunces draws its sturdiest letters for that size. */
const EM = 490, SET_PX = 9;
/** Lora only goes from 400 to 700, so past either end Cyrillic stays as it is there. */
const fontNow = () => `${chosen.weight} ${SET_PX}px Fraunces, Lora`;
/** Clear cells round a letter, for the pieces that hang over its edge, and the room added between two. */
const PAD = 16, TRACK = 9;
/** From one line to the next, and how much wider than high the lines are broken to be: the box's own shape. */
const LINE = 540, RATIO = 16 / 9;
/** The finished picture: a line this high, and never wider or higher than this. */
const HIGH = 1000, WIDE = 4096;
/** The long side a picture of one's own is kept at: the biggest piece at HIGH is drawn a little smaller. */
const OWN_PX = 256;
/** How long the painting runs before the page gets its turn. A turn costs 4 ms even when nothing wants it. */
const SLICE_MS = 24;
/** The most letters packed at the same time. */
const CREW = 8;
/** How long Shuffle is held before it runs on, and how long each arrangement then shows. */
const HOLD_MS = 300, WHIRL_MS = 33, WHIRL_CALM_MS = 400;

const newSeed = () => Math.floor(Math.random() * 1e6);
/** The seed the next Shuffle takes, known before it is pressed so its letters can be packed by then. */
let coming = newSeed();
/** What a letter's packing came from: its seed, which letter it was, and the kind of its pieces. */
type Origin = readonly [seed: number, i: number, kind: string];
/**
 * All that makes a collage, kept for the next time (KEPT) and on a card on the board. `size` is the biggest
 * pieces' long side in cells in a short word, `weight` the font's. `held` is by letter: the packings a held
 * Shuffle stopped at, whose arrangement stays while the seed says which pictures lie in it.
 */
export type Recipe = {
  word: string, seed: number, kind: string, paper: string, scraps: boolean, size: number, weight: number,
  held: Readonly<Record<string, Origin>>,
};
const KEPT = 'mbrd.collage';
/** The choices as they are now. */
const chosen: Recipe = { word: 'mbrd', seed: newSeed(), kind: MIXED, paper: MIXED, scraps: true, size: 40, weight: 480, held: {} };

/** The words of a text, tidied. */
const wordsOf = (typed: string) => lettersOf(typed).trim().replace(/ +/g, ' ');

/** A recipe out of a file or the browser's store, where anything may be written, or null when it is none. */
export function readRecipe(raw: unknown): Recipe | null {
  if (!isRecord(raw) || typeof raw.word !== 'string') return null;
  const whole = (v: unknown, lo: number, hi: number, or: number) => (typeof v === 'number' && Number.isFinite(v) ? clamp(Math.round(v), lo, hi) : or);
  const known = (v: unknown, list: Record<string, unknown>) => (typeof v === 'string' && hasOwn(list, v) ? v : null);
  const word = wordsOf(raw.word) || 'mbrd', from = isRecord(raw.held) ? raw.held : {};
  const held = [...new Set(word)].flatMap(char => {
    const [seed, i, kind] = Array.isArray(from[char]) ? from[char] : [], is = known(kind, KINDS);
    return is ? [[char, [whole(seed, 0, 1e6, 0), whole(i, 0, 80, 0), is]] as const] : [];
  });
  return {
    word, seed: whole(raw.seed, 0, 1e6, 0), kind: known(raw.kind, KINDS) ?? MIXED,
    paper: raw.paper === NONE ? NONE : known(raw.paper, PAPERS) ?? MIXED, scraps: raw.scraps !== false,
    size: whole(raw.size, 24, 56, 40), weight: whole(raw.weight, 120, 900, 480), held: Object.fromEntries(held),
  };
}

// ---------------------------------------------------------------------------
// The pictures
// ---------------------------------------------------------------------------

type Stock = { sheets: Record<Sheet, ImageBitmap>, paper: ImageBitmap, papers: Map<string, HTMLCanvasElement> };
/** One of a sheet's, or a picture of its own. */
type Cut = Piece & { from: Sheet | Surface['canvas'], box: PieceBox };

let stock: Promise<Stock> | null = null;
/** Every cut-out as the packing sees it, read off the sheets once. */
let cuts: Record<Sheet, Cut[]> | null = null;
/** The pictures of one's own, and every one read so far by its name: null for one that cannot be. */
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
  const names = host.own();
  await Promise.all(names.filter(name => !ownRead.has(name)).map(async name => {
    ownRead.set(name, await readOwn(name).catch(() => null));
  }));
  own = names.flatMap(name => ownRead.get(name) ?? []);
}

async function readOwn(name: string): Promise<Cut | null> {
  const img = await createImageBitmap(host.picture(name));
  const k = Math.min(1, OWN_PX / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * k)), h = Math.max(1, Math.round(img.height * k)), face = surface(w, h);
  if (face) {
    face.ctx.imageSmoothingQuality = 'high';
    face.ctx.drawImage(img, 0, 0, w, h);
  }
  img.close();
  const cut = face && read(face.canvas, face.canvas, [[name, 0, 0, w, h, 1]])[0];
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
/** One letter as it was packed. */
type Made = { laid: Laid[], cut: Cutting };
/** The letters made or being made, by all that decides one, the seed first, so typing on keeps those before. */
const packed = new Map<string, Promise<Made | null>>();
/** The last packing of each letter at each size and weight, for a held Shuffle to put other pictures in. */
const slots = new Map<string, { laid: Laid[], pieces: Cut[], by: Origin }>();
/** The biggest pieces' long side in the text there is now. */
const bigNow = () => bigFor(chosen.size, lettersNow().length);
const slot = (char: string) => [char, bigNow(), chosen.weight].join();
/** One scrap for each cut-out, `UNIT` cells long, and one paper for each shape, for when there is no time to cut every one. */
const scrapsCut = new WeakMap<PieceBox, Path2D>(), papersCut = new WeakMap<Mask, Path2D>(), UNIT = 30;

function glyph(char: string): Glyph {
  const had = glyphs.get(char);
  if (had) return had;
  const ruler = surface(1, 1), k = EM / SET_PX;
  if (!ruler) throw new Error('no canvas');
  ruler.ctx.font = fontNow();
  const m = ruler.ctx.measureText(char);
  // Measured in whole pixels of 9, so roomy: the box is taken from the ink itself.
  const px = Math.ceil(m.actualBoundingBoxLeft * k) + PAD, py = Math.ceil(m.actualBoundingBoxAscent * k) + PAD;
  const across = px + Math.ceil(m.actualBoundingBoxRight * k) + PAD, down = py + Math.ceil(m.actualBoundingBoxDescent * k) + PAD;
  const face = surface(across, down, { read: true });
  if (!face) throw new Error('no canvas');
  face.ctx.setTransform(k, 0, 0, k, px, py);
  face.ctx.font = fontNow();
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

/** How a letter's paper and the scrap under each of its pieces are cut, and how far off that scrap lies. */
type Cutting = { paper: Path2D, scraps: { path: Path2D, x: number, y: number }[] };
const cuttingOf = ({ paper, scraps }: Answer): Cutting => ({ paper: trace(paper), scraps: scraps.map(({ cut, x, y }) => ({ path: trace([cut]), x, y })) });

/** The thin shadow of paper lying on paper. Shadows are set in the picture's own pixels, `k` to a cell. */
function shade(ctx: CanvasRenderingContext2D, k: number, blur: number, drop: number, alpha: number) {
  // Under half a pixel there is nothing to see, and in a held sentence they are most of the work.
  if (blur * k < .4) return;
  ctx.shadowColor = `rgb(40 32 30 / ${alpha})`;
  ctx.shadowBlur = blur * k;
  ctx.shadowOffsetY = drop * k;
}

/** The shadow of a scrap turned by `turn`, as shade() would have it: a rim and a middle, for a real blur under each of a thousand scraps takes Firefox a second. */
function shadeScrap(ctx: CanvasRenderingContext2D, k: number, path: Path2D, turn: number, cell: number) {
  if (k < .4) return;
  ctx.save();
  // Straight down on the paper, whichever way the scrap is turned.
  ctx.translate(Math.sin(turn) * .6 / cell, Math.cos(turn) * .6 / cell);
  ctx.fillStyle = ctx.strokeStyle = 'rgb(40 32 30 / .21)';
  ctx.lineWidth = 1 / cell;
  ctx.stroke(path);
  ctx.fill(path);
  ctx.restore();
}

/** Paint a packed letter with its box's corner at the origin. With no `cut` there is no time for it: the paper and each scrap are ones cut before. */
function paint(ctx: CanvasRenderingContext2D, k: number, from: Stock, fat: Mask, pieces: Cut[], laid: Laid[],
  paper: string, scraps: boolean, rnd: () => number, cut: Cutting | null) {
  const sheet = paper === NONE ? '' : paperIn(ctx, from, PAPERS[paper].tint, rnd), white = scraps ? paperIn(ctx, from, SCRAP, rnd) : '';
  if (sheet) {
    // Cut by a seed of their own, here and below, to come out the same when the collage is opened again.
    const shape = cut?.paper ?? papersCut.get(fat) ?? trace(cutPaper(fat, seeded(1)));
    if (!cut) papersCut.set(fat, shape);
    ctx.save();
    shade(ctx, k, 2, .85, .4);
    ctx.fillStyle = sheet;
    ctx.fill(shape, 'evenodd');
    ctx.restore();
  }
  for (const [i, { piece, x, y, size, turn }] of laid.entries()) {
    const p = pieces[piece], [, sx, sy, sw, sh] = p.box, long = size * (scraps ? .9 : 1), s = long / Math.max(sw, sh);
    const img = typeof p.from === 'string' ? from.sheets[p.from] : p.from;
    const draw = () => ctx.drawImage(img, sx, sy, sw, sh, -sw * s / 2, -sh * s / 2, sw * s, sh * s);
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(turn);
    if (scraps) {
      ctx.save();
      const path = cut?.scraps[i].path ?? scrapsCut.get(p.box) ?? trace([scrapFor(p, UNIT, 2.7, seeded(1))]), cell = cut ? 1 : long / UNIT;
      if (cut) ctx.translate(cut.scraps[i].x, cut.scraps[i].y); else scrapsCut.set(p.box, path);
      ctx.scale(cell, cell);
      shadeScrap(ctx, k, path, turn, cell);
      ctx.fillStyle = white;
      ctx.fill(path);
      ctx.restore();
    } else shade(ctx, k, 1, .6, .3);
    draw();
    ctx.restore();
  }
}

// ---------------------------------------------------------------------------
// The word
// ---------------------------------------------------------------------------

/** Counts up with every change, so a word overtaken by a newer one stops. */
let run = 0;

/** A letter waiting for a worker. It is `done` with null when nobody wants it any more. */
type Job = { ask: Omit<Ask, 'pieces'>, pieces: readonly Cut[], done: (answer: Answer | null) => void, lost: (why: Error) => void };
/** A worker, the sets of pieces it has been sent, and what it is at. */
type Hand = { worker: Worker, knows: Set<string>, job: Job | null };
const crew: Hand[] = [], waiting: Job[] = [];

/** Give the letters waiting to the workers with nothing to do, taking on more while there may be more. */
function work() {
  while (waiting.length) {
    let hand = crew.find(one => !one.job);
    if (!hand) {
      // One core is left for the page.
      if (crew.length >= Math.max(1, Math.min(CREW, navigator.hardwareConcurrency - 1))) return;
      hand = { worker: new Worker('./assets/collage-worker.js'), knows: new Set(), job: null };
      crew.push(hand);
    }
    const its = hand, job = waiting.shift()!, { set } = job.ask;
    its.job = job;
    its.worker.onmessage = ({ data }: MessageEvent<Answer>) => { its.job = null; job.done(data); work(); };
    its.worker.onerror = e => job.lost(new Error(e.message || 'the packing did not load'));
    // Only what the packing reads: a picture of one's own is a canvas, which no worker can be sent.
    const pieces = its.knows.has(set) ? null : job.pieces.map(({ kind, rgb, like, pts }) => ({ kind, rgb, like, pts }));
    its.knows.add(set);
    its.worker.postMessage({ ...job.ask, pieces } satisfies Ask);
  }
}

/** Forget the letters still waiting. */
const dropWaiting = () => { for (const { done } of waiting.splice(0)) done(null); };

/** Let the workers go. The next letter takes on new ones. */
function dismiss() {
  dropWaiting();
  for (const { worker, job } of crew.splice(0)) {
    worker.terminate();
    job?.done(null);
  }
}

/** Let the page have a go. */
const turn = () => new Promise(resolve => { setTimeout(resolve); });

/** The cut-outs, the papers and the font, there and ready. */
async function supplies() {
  stock ??= takeStock();
  const [from] = await Promise.all([stock, document.fonts.load(fontNow(), chosen.word), takeOwn()]);
  return from;
}

/** What it is made of. With no pictures of one's own there are no letters of them either. */
const kindNow = () => (chosen.kind === OWN && !host.own().length ? MIXED : chosen.kind);

/** The letters there are to make: a space is none. */
const lettersNow = () => [...chosen.word].filter(char => char !== ' ');

/** What each letter is made of and lies on, under one seed. */
function look(seed: number) {
  const { paper } = chosen, kind = kindNow(), letters = lettersNow();
  return {
    kinds: kind === MIXED ? deal(Object.keys(KINDS).filter(k => k !== OWN || own.length), letters.length, seeded(seed)) : letters.map(() => kind),
    papers: paper === MIXED ? deal(Object.keys(PAPERS), letters.length, seeded(seed + 1)) : letters.map(() => paper),
  };
}

/**
 * Put the picture up, and over it, until it is zoomed, a copy the size it is seen at:
 * the browser shrinks a canvas this big roughly, and small letters turn to gravel.
 * Before it is `done` only the copy: there is no big one yet.
 */
function show(mount: HTMLElement, canvas: HTMLCanvasElement, done: boolean) {
  const k = Math.min(1, devicePixelRatio * Math.min(mount.clientWidth / canvas.width, mount.clientHeight / canvas.height));
  let small = canvas;
  // By halves, for Firefox: in one go it skips pixels as the page does.
  for (let much = Math.max(1, 2 ** Math.floor(Math.log2(1 / k))); much >= 1; much /= 2) {
    const next = makeEl('canvas', 'collage-small'), ctx = next.getContext('2d')!;
    next.width = Math.max(1, Math.round(canvas.width * k * much));
    next.height = Math.max(1, Math.round(canvas.height * k * much));
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(small, 0, 0, next.width, next.height);
    if (small !== canvas) scrap(small);
    small = next;
  }
  small.ariaHidden = 'true';
  for (const old of mount.querySelectorAll('canvas')) scrap(old);
  mount.replaceChildren(...done ? [canvas, small] : [small]);
}

/** Give a canvas's memory back now. A sentence's is 40 MB, and left to the collector they pile up. */
const scrap = (canvas: HTMLCanvasElement) => { canvas.width = canvas.height = 0; };

/** A canvas for the word, no bigger than `wide` and `high`, and how to put one of its letters on it. */
function easel(from: Stock, wide: number, high: number) {
  const { word, scraps } = chosen, letters = lettersNow(), shapes = letters.map(glyph);
  const ruler = surface(1, 1)!;
  ruler.ctx.font = fontNow();
  const across = (text: string) => ruler.ctx.measureText(text).width * EM / SET_PX + text.length * TRACK;
  const lines = linesOf(word, across, LINE, RATIO);
  // Measured as one line up to each letter, so the font's own kerning holds. Each line is centred.
  const spots = lines.flatMap((line, n) => [...line].map((char, i) => ({ char, x: across(line.slice(0, i)) - across(line) / 2, y: n * LINE })))
    .filter(({ char }) => char !== ' ');
  const lefts = shapes.map((g, i) => spots[i].x - g.x), tops = shapes.map((g, i) => spots[i].y - g.y);
  const left = Math.min(...lefts), top = Math.min(...tops);
  const w = Math.max(...shapes.map((g, i) => lefts[i] + g.mask.w)) - left, h = Math.max(...shapes.map((g, i) => tops[i] + g.mask.h)) - top;
  const k = Math.min(HIGH * lines.length / h, wide / w, high / h);
  const canvas = makeEl('canvas');
  canvas.width = Math.round(w * k);
  canvas.height = Math.round(h * k);
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', word);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no canvas');
  ctx.imageSmoothingQuality = 'high';

  return {
    canvas, letters,
    clear() {
      ctx.resetTransform();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    },
    put(i: number, pieces: Cut[], laid: Laid[], paper: string, cut: Cutting | null) {
      ctx.setTransform(k, 0, 0, k, (lefts[i] - left) * k, (tops[i] - top) * k);
      paint(ctx, k, from, shapes[i].fat, pieces, laid, paper, scraps, seeded(chosen.seed * 103 + i), cut);
    },
  };
}

/** A letter's arrangement in the pictures this seed gives the `i`th letter. */
const dressed = (had: { laid: Laid[], pieces: Cut[] }, i: number, pieces: Cut[]) => dress(had.laid, had.pieces, pieces, seeded(chosen.seed * 107 + i));

/** A letter packed as `by` says, or null when nobody waited for it. */
async function packing(char: string, by: Origin) {
  const [seed, i, kind] = by, { weight } = chosen, big = bigNow(), pieces = piecesFor(kind), place = slot(char);
  const set = [kind, ...(KINDS[kind].sheets.includes(OWN) ? own.map(cut => cut.kind) : [])].join();
  const key = [seed, char, i, big, weight, set].join();
  let making = packed.get(key);
  if (!making) {
    const { mask, fat } = glyph(char);
    making = new Promise((done, lost) => {
      waiting.push({
        ask: { mask, fat, set, big, seed: seed * 101 + i }, pieces,
        // Forgotten at once when nothing came of it, or the next to ask would wait for it.
        done: answer => { if (!answer) packed.delete(key); done(answer && { laid: answer.laid, cut: cuttingOf(answer) }); },
        lost: why => { packed.delete(key); lost(why); },
      });
    });
    packed.set(key, making);
    work();
  }
  const made = await making;
  if (!made) return null;
  slots.set(place, { laid: made.laid, pieces, by });
  return { ...made, pieces };
}

/** Where every piece of every letter lies under a seed, as the rest is chosen now, or null when overtaken. */
async function arrange(seed: number) {
  const { kinds, papers } = look(seed), held = seed === chosen.seed ? chosen.held : {};
  dropWaiting();
  const all = await Promise.all(lettersNow().map(async (char, i) => {
    // From the packing itself each time: changed again and again, the pictures would fit worse and worse.
    // One of pictures of one's own is no use on a board without any.
    const was: Origin | undefined = held[char], from = was && piecesFor(was[2]).length ? was : null;
    const made = await packing(char, from ?? [seed, i, kinds[i]]), paper = papers[i];
    if (!made || !from) return made && { ...made, paper };
    const pieces = piecesFor(kinds[i]);
    return { laid: dressed(made, i, pieces), cut: null, pieces, paper };
  }));
  const there = all.filter(one => one !== null);
  return there.length === all.length ? there : null;
}

/** Make the word as it is chosen now, every letter shown at once. Answers the picture, or null when overtaken. */
async function make(mount: HTMLElement): Promise<HTMLCanvasElement | null> {
  const mine = ++run;
  if (!chosen.word) { mount.replaceChildren(); return null; }
  const from = await supplies();
  if (mine !== run) return null;
  const all = await arrange(chosen.seed);
  if (!all || mine !== run) return null;

  const painted = async (wide: number, high: number) => {
    const { canvas, put } = easel(from, wide, high);
    let until = performance.now() + SLICE_MS;
    for (const [i, { pieces, laid, paper, cut }] of all.entries()) {
      put(i, pieces, laid, paper, cut);
      if (performance.now() < until) continue;
      await turn();
      if (mine !== run) { scrap(canvas); return null; }
      until = performance.now() + SLICE_MS;
    }
    return canvas;
  };
  // First the size it is seen at: the big one takes several times as long to paint.
  const small = await painted(mount.clientWidth * devicePixelRatio, mount.clientHeight * devicePixelRatio);
  if (!small) return null;
  show(mount, small, false);
  scrap(small);
  // On screen before the big one is begun, which in Firefox would hold it up.
  await new Promise(requestAnimationFrame);
  await turn();
  if (mine !== run) return null;
  const canvas = await painted(WIDE, WIDE);
  if (!canvas) return null;
  show(mount, canvas, true);
  // Whatever goes wrong here goes wrong again when it is asked for, and is said then.
  arrange(coming).catch(dismiss);
  return canvas;
}

/** Shuffle on and on, until something else is asked for. The seed it is left at is the one to make. */
async function whirl(mount: HTMLElement) {
  const mine = ++run;
  if (!chosen.word) return;
  const from = await supplies();
  if (mine !== run) return;
  // Held before some letter was ever made: there is nothing yet to put other pictures in.
  if (lettersNow().some(char => !slots.has(slot(char)))) await arrange(chosen.seed);
  if (mine !== run) return;
  // One pixel to a CSS pixel: nothing stays long enough to look closer.
  const { canvas, letters, clear, put } = easel(from, mount.clientWidth, mount.clientHeight);
  const rest = reducedMotion() ? WHIRL_CALM_MS : WHIRL_MS;
  for (let last = -rest; ;) {
    const now = await new Promise<number>(resolve => { requestAnimationFrame(resolve); });
    if (mine !== run) return;
    // A millisecond's grace, or a frame that comes a hair early costs a whole one.
    if (now - last < rest - 1) continue;
    last = now;
    chosen.seed = newSeed();
    const { kinds, papers } = look(chosen.seed);
    clear();
    for (const [i, char] of letters.entries()) {
      const pieces = piecesFor(kinds[i]);
      put(i, pieces, dressed(slots.get(slot(char))!, i, pieces), papers[i], null);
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
    spent = false;
    timer = setTimeout(() => { on = spent = true; held(); }, HOLD_MS);
  };
  const up = () => {
    clearTimeout(timer);
    if (!on) return;
    on = false;
    letGo();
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
  // The click a hold ends in is not a press; the next one is. By its own turn and not by
  // the clock: a menu that opens on the hold takes the focus, and the finger is still down.
  btn.addEventListener('click', () => { if (!spent) pressed(); spent = false; });
}

/** Back to the whole word, from wherever it was zoomed to. */
let fitView = () => {};

/** Stop, and let the pictures go, until the word is next made. */
export async function clearCollage(): Promise<void> {
  run++;
  fitView();
  document.querySelector('.collage-view')?.replaceChildren();
  dismiss();
  const held = stock;
  stock = null;
  await held?.then(({ sheets, paper }) => { for (const img of [...Object.values(sheets), paper]) img.close(); }, () => {});
}

/** Wire the #collage block, once. Answers what makes the word as it is chosen now, or as a recipe says. */
export function wireCollage(its: CollageHost): (recipe?: Recipe | null) => void {
  host = its;
  Object.assign(chosen, readRecipe(readPrefJSON(KEPT)));
  // SAFETY: each is what index.html's #collage block, which /collage has a copy of, says it is.
  const dlg = el('collage') as HTMLDialogElement, button = (id: string) => el(id) as HTMLButtonElement;
  // SAFETY: the inputs of the same block.
  const [word, scraps, size, weight] = ['word', 'scraps', 'size', 'weight'].map(id => el(`collage-${id}`) as HTMLInputElement);
  const well = el('collage-mount')!, note = el('collage-note')!, put = button('collage-put'), save = button('collage-save');
  let done: HTMLCanvasElement | null = null;

  // Zoomed and not the canvas in it, which every change replaces.
  const mount = makeEl('div', 'collage-view');
  well.append(mount);
  fitView = attachZoomPan(mount, well).reset;
  // Two fingers are a pinch, even where one would scroll the box.
  mount.addEventListener('touchstart', e => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });

  const unmade = () => {
    done = null;
    put.disabled = save.disabled = true;
  };
  const failed = (err: unknown) => {
    console.error(err);
    // Asked for again by the next change, so a lost connection is not for good.
    stock = null;
    dismiss();
    toast('The collage could not be made', 'error');
  };
  const redo = () => {
    unmade();
    writePref(KEPT, JSON.stringify(chosen));
    make(mount).then(canvas => {
      if (!canvas) return;
      done = canvas;
      put.disabled = save.disabled = false;
    }, failed);
  };
  const file = async () => {
    const blob = done && await surfaceToBlob({ canvas: done, ctx: done.getContext('2d')! }, 'image/png', 1);
    if (!blob) throw new Error('the picture could not be written');
    return new File([blob], `${chosen.word.replace(/[\\/:*?"<>|]/g, '_')}.png`, { type: 'image/png' });
  };

  const fill = () => {
    word.value = chosen.word;
    note.hidden = true;
    scraps.checked = chosen.scraps;
    size.value = String(chosen.size);
    weight.value = String(chosen.weight);
  };
  fill();
  word.addEventListener('input', e => {
    // Letters still being composed are not to be tidied from under the keyboard.
    if (e instanceof InputEvent && e.isComposing) return;
    const kept = lettersOf(word.value), typed = word.value.normalize('NFC');
    note.hidden = typed.startsWith(kept) && typed.length <= kept.length;
    if (word.value !== kept) word.value = kept;
    const words = wordsOf(kept);
    if (words === chosen.word) return;
    chosen.word = words;
    // Another word is another shape, and the letter being typed may be out of sight.
    fitView();
    redo();
  });
  const madeOf = wirePicker(button('collage-kind'), () => [[MIXED, 'Mixed'], ...Object.entries(KINDS)
    .filter(([id]) => id !== OWN || host.own().length).map(([id, k]) => [id, k.label] as const)],
  kindNow, value => { chosen.kind = value; chosen.held = {}; redo(); }, [{ sep: true }, { label: 'Add your own…', action: () => { void add(); } }]);
  const tiles = el('collage-own')!;
  const drawOwn = () => {
    const names = host.own();
    tiles.hidden = !names.length;
    tiles.replaceChildren(...names.map((name, i) => {
      const tile = makeEl('button'), img = makeEl('img'), url = URL.createObjectURL(host.picture(name));
      tile.type = 'button';
      tile.setAttribute('aria-label', `Edit cut-out ${i + 1}`);
      img.alt = '';
      img.draggable = false;
      for (const end of ['load', 'error']) img.addEventListener(end, () => URL.revokeObjectURL(url));
      img.src = url;
      tile.append(img);
      const edit = () => runCommand(host.edit(name).then(changed => { if (changed) ownChanged(); }), 'Editing the cut-out');
      const menu = () => cutMenu(tile, edit, () => {
        const back = host.remove(name);
        ownChanged();
        toast('Cut-out deleted', '', back && { label: 'Undo', run: () => { back(); ownChanged(); } });
      });
      // Held as well as right-clicked: an iPhone's hold is no contextmenu.
      wireHold(tile, edit, menu, () => {});
      tile.addEventListener('contextmenu', menu);
      return tile;
    }));
  };
  const ownChanged = () => {
    madeOf();
    drawOwn();
    if (dlg.open) redo();
  };
  const add = async (files?: readonly File[]) => {
    if (!(await host.add(files))) return;
    chosen.kind = OWN;
    chosen.held = {};
    ownChanged();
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
    well.classList.toggle('is-drop', on);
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
    if (type === 'drop') void host.dropped(data).then(take);
  });
  dlg.addEventListener('paste', e => {
    const files = [...e.clipboardData?.files ?? []];
    if (!files.length) return;
    e.preventDefault();
    e.stopPropagation();
    take(files);
  });
  const onPaper = wirePicker(button('collage-paper'), () => [[MIXED, 'Mixed'], ...Object.entries(PAPERS).map(([id, p]) => [id, p.label] as const), [NONE, 'None']],
    () => chosen.paper, value => { chosen.paper = value; redo(); });
  scraps.addEventListener('change', () => { chosen.scraps = scraps.checked; redo(); });
  size.addEventListener('input', () => { chosen.size = +size.value; chosen.held = {}; redo(); });
  tickSlider(size);
  weight.addEventListener('input', () => {
    chosen.weight = +weight.value;
    chosen.held = {};
    // Shapes are kept by letter alone, and cut again in no time: not one set for every weight.
    glyphs.clear();
    redo();
  });
  tickSlider(weight);
  wireHold(button('collage-shuffle'), () => {
    cue('pick');
    chosen.seed = coming;
    chosen.held = {};
    coming = newSeed();
    // No seed comes back, and a sentence's letters are 2 MB.
    for (const key of packed.keys()) if (!key.startsWith(`${chosen.seed},`)) packed.delete(key);
    redo();
  }, () => { unmade(); whirl(mount).catch(failed); }, () => {
    if (!dlg.open) return;
    // What it stopped at stays, only sharp.
    chosen.held = Object.fromEntries(lettersNow().flatMap(char => { const had = slots.get(slot(char)); return had ? [[char, had.by]] : []; }));
    redo();
  });
  save.addEventListener('click', () => runCommand(file().then(f => platform.files.write({ name: f.name }, f)).catch(err => {
    // The save window was closed without a choice.
    if (!(err instanceof Error && err.name === 'AbortError')) throw err;
  }), 'Save picture'));
  put.addEventListener('click', () => runCommand(host.finish(file(), { ...chosen }), put.textContent));
  return recipe => {
    if (recipe) {
      Object.assign(chosen, recipe);
      glyphs.clear();
      fitView();
      fill();
      onPaper();
    }
    ownChanged();
  };
}
