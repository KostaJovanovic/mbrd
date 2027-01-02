// Board snapshot: composites every item onto a canvas, exports JPEG, SVG or a
// hand-written one-page PDF. On Chromium an export draws cards from their DOM
// (ui/capture.ts); elsewhere, and for thumbnails, a painter per type. `detail`
// is 'full' or 'thumb', one parameter so the two can't disagree. ExportOpts below
// is filled by ui/export-options.ts.

import { extOf, formatBytes, isRecord, str } from '../util.ts';
// Not util.ts's: a picture has the board's own look, whatever the page is forced to.
import { pictureRoot, pictureToken as readToken, readyPictureRoot } from '../picture-root.ts';
import {
  board, adjustFilter, itemCrop, itemFaded, itemFlip, itemRotate, itemMatte, childOf, childFace,
  isRolled, rolledAway, rolledFences,
} from '../state.ts';
import { itemBounds, PRINT_MAT, PRINT_CHIN } from '../geometry.ts';
import { assetURL, getAsset } from '../storage/assets.ts';
import { paperMm, toUnits, clampScale, MM_PER_INCH } from '../measure.ts';
import { connMeta } from '../board-model.ts';
import { CLEARANCE, routeConnection, obstaclesFor, pathData } from '../web-route.ts';
import type { RouteOpts } from '../web-route.ts';
// The lattice's policy, shared with the live grid: mark spacing, major
// frequency and weight, which tier draws crosses. Only the *drawing* is
// restated below - a mismatched major-mark cadence would be two different grids.
import { boardGridStep, MAJOR, MAJOR_WEIGHT, harshGrid } from '../canvas/grid.ts';
import { cutout } from '../canvas/matte.ts';
import { grainUrl } from '../canvas/grain.ts';
import { surface } from '../canvas/surface.ts';
import { daubOf, fitMode, swatchHex, swatchInk } from '../canvas/renderers.ts';
import { bareHost } from '../canvas/links.ts';
import { isPrint } from '../canvas/picture-shape.ts';
import { noteWords, normalizeNoteRich, richLines, NOTE_FONTS } from '../canvas/note-model.ts';
import type { NoteFont } from '../canvas/note-model.ts';
import { drawCaptured, captureCards, rootAttrs } from './capture.ts';
import { boardSvg as boardSvgText } from './capture-css.ts';
import type { SvgCard } from './capture-css.ts';
import { tiltOf } from '../canvas/items.ts';
import { readDrawing, outline, INK_VAR } from '../canvas/strokes.ts';
import { currentTier } from '../canvas/drawing.ts';
import { describeExt } from '../import/formats.ts';
import { pixelHash } from '../style-tile.ts';
import { STICKER_SPRITE, STICKER_VIEWBOX } from '../stickers/catalogue.ts';
import type { Item, ItemType } from '../board-model.ts';
import { encodeJpeg } from './jpeg.ts';

/** Which of the two jobs a render is for - see the head of this file. */
export type Detail = 'full' | 'thumb';

/**
 * The side of the box the sticker paths are drawn in, as a number - derived
 * from the viewBox string the five renderers already share, not written twice.
 */
const STICKER_GRID = +STICKER_VIEWBOX.split(' ')[2] || 256;

/** The thumbnail's frame of clear board around the outermost items, in world
 *  units. An export measures its own margin in millimetres - see ExportOpts. */
const MARGIN = 48;
/** The longest edge the output is allowed to reach, so a huge board still fits. */
const MAX_EDGE = 8000;

/** Which file: a JPEG, a one-page PDF or an SVG. */
export type ExportKind = 'image' | 'pdf' | 'svg';

/**
 * One export, as the box settles it (held for the session in
 * ui/export-options.ts). `ppi` is the whole resolution question, since
 * settings.scale says how many world units make a millimetre.
 */
export interface ExportOpts {
  /** Dots per inch of real board, or of the page `paper` names. */
  ppi: number;
  /** A sheet to fit the board on, by its PAPERS id (measure.ts), turned to suit the
   *  board; '' or absent is a page the board's own size. The PDF's alone. */
  paper?: string;
  /** JPEG quality, 0..1 - the image and the picture inside the PDF both. */
  quality: number;
  /** Clear board around the outermost items, in millimetres of board or of `paper`. */
  margin: number;
  /** Draw the connections between cards. */
  web: boolean;
  /** Draw the paper sheet's outline, where the board shows one. */
  sheet: boolean;
  /** Draw the board's lattice. */
  grid: boolean;
  /** Draw the paper's texture - the board's own tile, under everything. */
  grain: boolean;
  /** Lean the cards as the board leans them; off stands them all up. */
  tilt: boolean;
  /** Draw the cards' shadows, as the board's underlay does. */
  shadows: boolean;
    /** Draw only these items, framed on them; null is the whole board. Filtered in
     *  planRender(). */
  only?: readonly string[] | null;
}

/**
 * 300 ppi is what print wants. Texture and lattice off: a sheet handed over is
 * about what is on the board. Quality 97, 4:4:4 (ui/jpeg.ts).
 */
export const EXPORT_DEFAULTS: ExportOpts = {
  ppi: 300,
  quality: 0.97,
  margin: 10,
  web: true,
  sheet: true,
  grid: false,
  grain: false,
  tilt: true,
  shadows: true,
};

/** Canvas pixels per world unit, and its inverse. The ppi rule, both ways. */
export const pixelsPerUnit = (ppi: number, scale: unknown) =>
  (ppi > 0 ? ppi : EXPORT_DEFAULTS.ppi) / MM_PER_INCH / clampScale(scale);
export const ppiOf = (pxPerUnit: number, scale: unknown) =>
  pxPerUnit * clampScale(scale) * MM_PER_INCH;

/**
 * Most pixels a canvas may hold. iOS Safari past 16,777,216 draws nothing, with
 * no error. A round 16M, since both sides round up after scaling.
 */
const MAX_AREA = 16_000_000;

/** null until asked. true where a canvas past MAX_AREA actually draws. */
let bigCanvas: boolean | null = null;

/**
 * Whether this engine draws a canvas larger than MAX_AREA. Probed lazily, once:
 * WebKit hands back a context that draws nothing, so paint a pixel and read it,
 * then collapse to 0x0 to free the memory.
 */
function drawsPastArea(): boolean {
  if (bigCanvas !== null) return bigCanvas;
  bigCanvas = false;
  const side = Math.ceil(Math.sqrt(MAX_AREA)) + 8;   // comfortably past the ceiling
  let probe: HTMLCanvasElement | null = null;
  try {
    probe = document.createElement('canvas');
    probe.width = side;
    probe.height = side;
    const ctx = probe.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, 1, 1);
      bigCanvas = ctx.getImageData(0, 0, 1, 1).data[3] > 0;
    }
  } catch { /* unreadable is untrustworthy: the cap stands */ } finally {
    if (probe) { probe.width = 0; probe.height = 0; }
  }
  return bigCanvas;
}

/**
 * The scale a board of this size needs to become a canvas, under the edge cap and
 * `areaCap` (Infinity except on WebKit). `want` is the requested pixels per world
 * unit; both caps still bind. Pure, exported for the test.
 */
export function exportScale(
  worldW: number,
  worldH: number,
  maxEdge = MAX_EDGE,
  areaCap = MAX_AREA,
  want = 1,
): number {
  const byEdge = maxEdge / Math.max(worldW, worldH);
  const byArea = Math.sqrt(areaCap / (worldW * worldH));
  return Math.min(want, byEdge, byArea);
}

/** The area budget: probed only if the edge cap alone would pass MAX_AREA. */
function areaBudget(worldW: number, worldH: number, maxEdge: number, want = 1): number {
  const byEdge = Math.min(want, maxEdge / Math.max(worldW, worldH));
  const wanted = worldW * byEdge * worldH * byEdge;
  if (wanted <= MAX_AREA) return MAX_AREA;   // never reached; the edge cap already binds
  return drawsPastArea() ? Infinity : MAX_AREA;
}

/** Everything on the board that is a thing rather than a hint to the person or the TV, and
 *  not hidden in a rolled-up fence; a fence at the size it is drawn, which on the grid is
 *  past its box (fences.css). */
const drawable = () => {
  const out = 2 * (parseFloat(readToken('--fence-out')) || 0);
  const rolled = rolledFences();
  return board.items.filter(i => i.type !== 'ghost' && i.type !== 'tv' && !rolledAway(i, rolled))
    .map(i => (out && i.type === 'fence' ? { ...i, w: i.w + out, h: i.h + out } : i));
};

function loadImage(url: string | null): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    if (!url) { resolve(null); return; }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function roundRect(
  ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number,
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

// ---------------------------------------------------------------------------
// The look, resolved once per render
// ---------------------------------------------------------------------------

/** Tokens and flags read once per render: readToken() is a style flush, and a
 *  board has hundreds of cards. */
type Look = {
  detail: Detail;
  ink: string;
  ink2: string;
  ink3: string;
  paper: string;
  /** A card's face, --paper-card, and the hairline round it. */
  card: string;
  border: string;
  /** The quieter paper a pill or a well sits on. */
  paper2: string;
  rule: string;
  display: string;
  body: string;
  mono: string;
  /** A note's title size and its corner, world units, resolved. */
  noteTitle: number;
  noteRadius: number;
  /** The most a card leans, in degrees - see leanOf(). */
  lean: number;
  /** The underlay's shadows, cards and notes apart, as the twins wear them. */
  shadows: Shadows | null;
  /** A card's corner radius, world units - the resolved --radius. */
  radius: number;
  /** The lattice's two inks, and whether it is drawn as crosses. */
  grid: { minor: string, major: string, harsh: boolean } | null;
  /** The web's own stroke and base weight, in world units. */
  web: { line: string, weight: number } | null;
  /** Whether the paper sheet's outline is drawn, where the board shows one. */
  sheet: boolean;
  grain: number;
};

/** One layer of a CSS box-shadow, lengths in world units. */
type ShadowLayer ={ color: string, x: number, y: number, blur: number, spread: number };

type Shadows = {
  card: ShadowLayer[];
  note: ShadowLayer[];
  /** The twins' corner radii, world units: --radius and --note-radius. */
  radius: number;
  noteRadius: number;
};

/**
 * A computed box-shadow as layers, exported for the test. Split on commas outside
 * parentheses; the colour is passed through as the engine wrote it
 * (`color(srgb ...)` on Chromium). Inset layers are dropped.
 */
export function parseShadows(value: string): ShadowLayer[] {
  if (!value || value === 'none') return [];
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) { parts.push(value.slice(start, i)); start = i + 1; }
  }
  parts.push(value.slice(start));
  return parts.flatMap(part => {
    if (/\binset\b/.test(part)) return [];
    const color = part.match(/[a-z-]+\([^()]*\)/i)?.[0] ?? part.match(/\b(transparent|black|white)\b/i)?.[0];
    if (!color) return [];
    // offset-x, offset-y, blur, spread - the order computed values use.
    const n = [...part.replace(color, '').matchAll(/(-?[\d.]+)px/g)].map(m => +m[1]);
    if (n.length < 2) return [];
    return [{ color, x: n[0], y: n[1], blur: n[2] || 0, spread: n[3] || 0 }];
  });
}

/** What `read` finds out from a hidden element: the browser resolves the tokens. */
function measured<T>(read: (probe: HTMLElement) => T): T {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:absolute;left:-9999px;top:0;width:100px;height:100px';
  pictureRoot().ownerDocument.body.appendChild(probe);
  const found = read(probe);
  probe.remove();
  return found;
}

/** The underlay's shadows (`.item-shadow` in canvas.css), or null. Computed
 *  values, since the `color-mix()` stacks come back unresolved otherwise. */
function readShadows(): Shadows | null {
  return measured(probe => {
    const read = (shadow: string, radius: string) => {
      probe.style.boxShadow = `var(${shadow})`;
      probe.style.borderRadius = `var(${radius})`;
      const cs = getComputedStyle(probe);
      return { layers: parseShadows(cs.boxShadow), radius: parseFloat(cs.borderTopLeftRadius) || 0 };
    };
    const card = read('--item-shadow', '--radius');
    const note = read('--note-shadow', '--note-radius');
    if (!card.layers.length && !note.layers.length) return null;
    return { card: card.layers, note: note.layers, radius: card.radius, noteRadius: note.radius };
  });
}

/** A length token resolved to world units, the way readShadows() resolves it. */
const readLength = (value: string, prop: 'borderRadius' | 'fontSize' = 'borderRadius') => measured(probe => {
  probe.style[prop] = value;
  const cs = getComputedStyle(probe);
  return parseFloat(prop === 'fontSize' ? cs.fontSize : cs.borderTopLeftRadius) || 0;
});

/**
 * Whether the board leans its cards at all right now - the question the
 * export box asks before offering to stand them up.
 */
export const boardTilts = () => maxLean() > 0;

/** Whether the board's cards cast shadows at this look - some whimsy tiers draw none. */
export const boardShadows = () => readShadows() !== null;

/**
 * A card's lean in degrees: `--item-tilt` (dealt per card, on the node) times
 * `--tilt-max`, zero at Harsh, on a snapped board or with Tilt cards off.
 */
function maxLean(): number {
  if (document.documentElement.dataset.whimsy === '2' || board.settings.snap
    || board.settings.tilt === false) return 0;
  return Math.abs(parseFloat(readToken('--tilt-max'))) || 0;
}

/** An option can leave a mark out, never add one the board isn't wearing. A
 *  thumbnail uses the settings alone. */
function readLook(detail: Detail, opts: ExportOpts): Look {
  const full = detail === 'full';
  const grain = parseFloat(readToken('--grain'));
  return {
    detail,
    ink: readToken('--ink') || '#222',
    ink2: readToken('--ink-2') || '#555',
    ink3: readToken('--ink-3') || '#8a8578',
    paper: readToken('--paper') || '#f4f1ea',
    card: readToken('--paper-card') || readToken('--paper-2') || '#fbfaf6',
    border: readToken('--item-border') || readToken('--rule') || '#d8d3c6',
    paper2: readToken('--paper-2') || '#e9e5db',
    rule: readToken('--rule-2') || '#d8d3c6',
    display: readToken('--font-display') || 'system-ui, sans-serif',
    body: readToken('--font-body') || 'system-ui, sans-serif',
    mono: readToken('--font-mono') || 'ui-monospace, Consolas, monospace',
    // cards.css's --note-t-title, which is declared on the note itself.
    noteTitle: readLength('calc(var(--t-title) * 0.76)', 'fontSize') || 17,
    noteRadius: readLength('var(--note-radius)'),
    lean: full && opts.tilt ? maxLean() : 0,
    shadows: full && opts.shadows ? readShadows() : null,
    radius: readLength('var(--radius)'),
    grid: full && opts.grid && board.settings.grid ? {
      minor: readToken('--grid-minor') || 'rgba(0,0,0,0.08)',
      major: readToken('--grid-major') || 'rgba(0,0,0,0.14)',
      // harshGrid(), not a bare '2': the crosses tier is canvas/grid.ts's
      // constant, not a second spelling of it here.
      harsh: harshGrid(),
    } : null,
    web: full && opts.web && board.settings.web ? {
      line: readToken('--web-line') || '#9a9384',
      weight: parseFloat(readToken('--web-weight')) || 2,
    } : null,
    sheet: full ? opts.sheet : true,
    grain: full && opts.grain && Number.isFinite(grain) ? grain : 0,
  };
}

/**
 * How far a card is turned on the canvas, in degrees: its own rotation, then
 * the lean it's resting at - both in the canvas's y-down sense, so item.rot
 * is negated where the lean (a CSS rotation) already matches.
 */
const turnOf = (it: Item, look: Look) =>
  -(it.rot || 0) + (it.type === 'fence' ? 0 : tiltOf(it.id) * look.lean);

/** Whether a card casts a shadow: not stickers, fences, drawings, cut-outs, a
 *  faded sticky (noTwin() in canvas/items.ts) or a stroke of paint (items.css).
 *  Archives and folders do. */
const casts = (it: Item) => it.type !== 'sticker' && it.type !== 'fence' && it.type !== 'drawing'
  && !(it.type === 'swatch' && document.documentElement.dataset.whimsy === '0')
  &&it.meta?.bare !== true && !(it.type === 'note' && itemFaded(it));

/**
 * Every shadow before any card, as the board's underlay, so none falls across a
 * card behind. Each is a box of the card's size, filled far off canvas with its
 * shadow thrown back, the only way to honour a negative spread. The throw goes
 * through the transform because shadow offsets ignore it.
 */
function paintShadows(
  ctx: CanvasRenderingContext2D, look: Look, items: Item[], project: Project, scale: number,
  W: number, H: number,
) {
  const s = look.shadows;
  if (!s) return;
  const away = (W + H) * 2 + 1000;
  for (const it of items) {
    if (!casts(it)) continue;
    const note = it.type === 'note';
    const layers = note ? s.note : s.card;
    if (!layers.length) continue;
    const r0 = (note ? s.noteRadius : s.radius) * scale;
    const w = it.w * scale;
    const h = cardHeight(it, w, it.h * scale);
    const at = project(it.x, it.y);
    ctx.save();
    ctx.translate(at.x, at.y);
    const turn = turnOf(it, look);
    if (turn) ctx.rotate(turn * Math.PI / 180);
    const m = ctx.getTransform();
    ctx.fillStyle = '#000';
    for (const layer of layers) {
      const spread = layer.spread * scale;
      const bw = w + spread * 2;
      const bh = h + spread * 2;
      if (!(bw > 0 && bh > 0)) continue;
      const lx = layer.x * scale + away;
      const ly = layer.y * scale;
      ctx.shadowColor = layer.color;
      ctx.shadowBlur = layer.blur * scale;
      ctx.shadowOffsetX = m.a * lx + m.c * ly;
      ctx.shadowOffsetY = m.b * lx + m.d * ly;
      roundRect(ctx, -bw / 2 - away, -bh / 2, bw, bh, Math.max(0, r0 + spread));
      ctx.fill();
    }
    ctx.restore();
  }
}

/** Clear pixels round a staged card, so its edge is sampled against nothing. */
const STAGE_PAD = 2;
/** How much larger a turned card is staged than it is drawn, and the most pixels that may cost. */
const STAGE_OVER = 2;
const STAGE_MAX = 16_000_000;

/** Size the stage (one per render) for a w x h card, which clears it, and return
 *  a context with the origin at the card's centre, or null. */
function setStage(stage: HTMLCanvasElement, w: number, h: number): CanvasRenderingContext2D | null {
  // Whole pixels either side of the centre, so the centre is where the
  // painter and drawImage() both think it is.
  stage.width = Math.ceil(w / 2 + STAGE_PAD) * 2;
  stage.height = Math.ceil(h / 2 + STAGE_PAD) * 2;
  const sctx = stage.getContext('2d');
  sctx?.translate(stage.width / 2, stage.height / 2);
  return sctx;
}

// ---------------------------------------------------------------------------
// Stickers
// ---------------------------------------------------------------------------

// The sprite's sticker paths by shape id, fetched once as text for Path2D: an
// <img> of the SVG would taint the canvas. A failure draws nothing. One part is
// a path's data and how the sprite paints it.
type ShapePart = { d: string, ink: boolean, evenodd: boolean };

let shapePaths: Map<string, ShapePart[]> | null = null;
async function stickerPaths() {
  if (shapePaths) return shapePaths;
  shapePaths = new Map();
  try {
    const text = await (await fetch(STICKER_SPRITE)).text();
    for (const [, id, chunk] of text.matchAll(/<symbol id="([^"]+)"([\s\S]*?)<\/symbol>/g)) {
      // Every <path> in the symbol, not only the first: a duotone shape is a
      // body *and* an outline over it, painted differently, per the sprite's
      // own convention (no fill = paper, `fill="currentColor"` = ink).
      const parts = [...chunk.matchAll(/<path([^>]*)\/>/g)].map(([, attrs]) => ({
        d: attrs.match(/\sd="([^"]+)"/)?.[1] || '',
        ink: /\sfill="currentColor"/.test(attrs),
        evenodd: attrs.includes('fill-rule="evenodd"'),
      })).filter(p => p.d);
      if (parts.length) shapePaths.set(id, parts);
    }
  } catch { /* offline, or the sprite is not cached: the stickers go unpainted */ }
  return shapePaths;
}

/** A sticker as items.css draws it: paper body, inked outline over it. Both are
 *  filled paths. */
async function drawSticker(ctx: CanvasRenderingContext2D, it: Item, w: number, h: number) {
  const shape = it.meta?.shape;
  // A shape that is not a string is not in the sprite either: same silent way
  // out as one the sprite doesn't carry.
  if (typeof shape !== 'string') return;
  const parts = (await stickerPaths()).get(shape);
  if (!parts) return;
  const tint = Math.trunc(Number(it.meta?.tint)) || 1;
  const ink = readToken(`--sticker-${tint}`) || readToken('--sticker-1') || '#31261b';
  const bodyInk = readToken('--sticker-body') || readToken('--paper-card') || '#fdfdfa';
  ctx.save();
  ctx.translate(-w / 2, -h / 2);
  ctx.scale(w / STICKER_GRID, h / STICKER_GRID);
  for (const part of parts) {
    ctx.fillStyle = part.ink ? ink : bodyInk;
    ctx.fill(new Path2D(part.d), part.evenodd ? 'evenodd' : 'nonzero');
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// The items, one painter per kind
// ---------------------------------------------------------------------------

// What a painter gets: origin at the card's centre, rotation applied.
type Paint = {
  ctx: CanvasRenderingContext2D;
  it: Item;
  w: number;
  h: number;
  look: Look;
  /** World units to canvas pixels, for anything measured in the board's own units. */
  scale: number;
};

type Painter = (p: Paint) => void | Promise<void>;

/** Painters by item type, as RENDERERS in canvas/renderers.ts; paintMedia is the
 *  fallback for anything with pixels or a name. */
const PAINTERS: Partial<Record<ItemType, Painter>> = {
  sticker: p => drawSticker(p.ctx, p.it, p.w, p.h),
  drawing: paintDrawing,
  board: paintBoardCard,
  swatch: paintSwatch,
  fence: paintFence,
  note: paintNote,
  title: paintTitle,
  link: paintLink,
  text: paintText,
};

/** A board inside this one, as renderers.ts board(). */
async function paintBoardCard(p: Paint) {
  const { ctx, it, w, h, look, scale } = p;
  const img = await loadImage(childFace(childOf(it))?.thumb ?? null);
  if (!img) return paintMedia(p);
  ctx.save();
  cardFace(ctx, w, h, look, scale);
  const pad = 8 * scale;
  const size = Math.max(9, 13 * scale);
  const foot = size * 1.8;
  const pw = w - 2 * pad, ph = h - pad - foot;
  ctx.save();
  roundRect(ctx, -w / 2 + pad, -h / 2 + pad, pw, ph, Math.min(look.radius * scale * 0.5, pw / 2, ph / 2));
  ctx.clip();
  // Contained, centred in the window, as the card's object-fit does it.
  const k = Math.min(pw / img.naturalWidth, ph / img.naturalHeight);
  const iw = img.naturalWidth * k, ih = img.naturalHeight * k;
  ctx.drawImage(img, -iw / 2, -h / 2 + pad + (ph - ih) / 2, iw, ih);
  ctx.restore();
  if (look.detail === 'full') {
    ctx.fillStyle = look.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `500 ${size}px ${look.display}`;
    ctx.fillText((it.name || 'Untitled board').slice(0, 120), 0, h / 2 - foot / 2, pw);
  }
  ctx.restore();
}

/** A drawing's outlines (canvas/drawing.ts), highlighters first and multiplied
 *  (screened on dark), as cards.css. */
function paintDrawing({ ctx, it, w, h }: Paint) {
  const { strokes, space } = readDrawing(it.meta);
  const k = Math.min(w / space[0], h / space[1]);
  const tier = currentTier();
  const dark = pictureRoot().dataset.scheme === 'dark';
  ctx.save();
  ctx.scale(k, k);
  ctx.translate(-space[0] / 2, -space[1] / 2);
  for (const pass of ['highlighter', 'pen'] as const) {
    for (const s of strokes) {
      if (s.tool !== pass) continue;
      const o = outline(s, tier);
      if (!o.d) continue;
      const ink = readToken(INK_VAR[s.ink]) || '#31261b';
      ctx.globalAlpha = pass === 'highlighter' ? 0.4 : 1;
      ctx.globalCompositeOperation = pass === 'highlighter' ? (dark ? 'screen' : 'multiply') : 'source-over';
      const path = new Path2D(o.d);
      if (o.kind === 'fill') {
        ctx.fillStyle = ink;
        ctx.fill(path);
      } else {
        ctx.strokeStyle = ink;
        ctx.lineWidth = o.width;
        ctx.lineCap = o.cap;
        ctx.lineJoin = o.join;
        ctx.stroke(path);
      }
    }
  }
  ctx.restore();
}

/** A card's face as items.css draws it. */
function cardFace(ctx: CanvasRenderingContext2D, w: number, h: number, look: Look, scale: number) {
  const r = Math.min(look.radius * scale, w / 2, h / 2);
  ctx.fillStyle = look.card;
  roundRect(ctx, -w / 2, -h / 2, w, h, r);
  ctx.fill();
  const hair = Math.max(1, scale);
  ctx.strokeStyle = look.border;
  ctx.lineWidth = hair;
  roundRect(ctx, -w / 2 + hair / 2, -h / 2 + hair / 2, w - hair, h - hair, Math.max(0, r - hair / 2));
  ctx.stroke();
}

/** Clip to a card's face, for what is written on it. */
function clipFace(ctx: CanvasRenderingContext2D, w: number, h: number, look: Look, scale: number) {
  roundRect(ctx, -w / 2, -h / 2, w, h, Math.min(look.radius * scale, w / 2, h / 2));
  ctx.clip();
}

/** The card's height, which differs only for the title: a 3:2 card centred in a
 *  taller item box (.title-card). */
const cardHeight = (it: Item, w: number, h: number) =>
  it.type === 'title' ? Math.min(h, w * 2 / 3) : h;

/** The board's name as the title card sets it - lines, face, size, placement. */
type TitleSet = {
  lines: string[];
  font: string;
  color: string;
  opacity: number;
  /** Letter spacing and line height as fractions of the font size. */
  tracking: number;
  leading: number | null;
  /** Font size as a fraction of the card's width. */
  size: number;
  stretch: number;
  offset: number;
};

/** The name's lines as the screen broke them (`text-wrap: balance` can't be
 *  measured on a canvas): a Range walks the characters. */
function liveLines(node: HTMLElement): string[] | null {
  const text = node.firstChild;
  if (!(text instanceof Text) || !text.data) return null;
  const range = document.createRange();
  const lines: string[] = [];
  let line = '';
  let top = NaN;
  for (let i = 0; i < text.data.length; i++) {
    range.setStart(text, i);
    range.setEnd(text, i + 1);
    const r = range.getBoundingClientRect();
    if (r.height > 0 && Number.isFinite(top) && r.top - top > r.height / 2) {
      lines.push(line.trim());
      line = '';
    }
    if (r.height > 0 && (!Number.isFinite(top) || r.top - top > r.height / 2)) top = r.top;
    line += text.data[i];
  }
  if (line.trim()) lines.push(line.trim());
  // The card clamps at four rows (-webkit-line-clamp).
  return lines.slice(0, 4);
}

/** The name's setting, read off the mounted card (ui/mobile-header.ts writes it
 *  inline), or null when not mounted. */
function readTitleSet(it: Item): TitleSet | null {
  const node = document.querySelector<HTMLElement>(`.item[data-id="${CSS.escape(it.id)}"] .title-name`);
  const card = node?.parentElement;
  if (!node || !card || !(card.offsetWidth > 0)) return null;
  const cs = getComputedStyle(node);
  const px = parseFloat(cs.fontSize) || 0;
  if (!(px > 0)) return null;
  const lines = liveLines(node);
  if (!lines?.length) return null;
  const lh = parseFloat(cs.lineHeight);
  const ls = parseFloat(cs.letterSpacing);
  return {
    lines,
    font: `${cs.fontStyle} ${cs.fontWeight} {SIZE}px ${cs.fontFamily}`,
    // The name is in --ink, which under Force dark mode is not the picture's.
    color: pictureRoot() === document.documentElement ? cs.color : readToken('--ink'),
    opacity: parseFloat(cs.opacity) || 1,
    tracking: Number.isFinite(ls) ? ls / px : 0,
    leading: Number.isFinite(lh) ? lh / px : null,
    size: px / card.offsetWidth,
    stretch: parseFloat(cs.getPropertyValue('--mobile-title-stretch')) || 1,
    offset: parseFloat(cs.getPropertyValue('--mobile-title-offset')) || 0,
  };
}

/** The title card as canvas.css draws it: the board's name (board.title, not the
 *  item's) on a centred 3:2 card. */
function paintTitle({ ctx, it, w, h, look, scale }: Paint) {
  const ch = cardHeight(it, w, h);
  ctx.save();
  cardFace(ctx, w, ch, look, scale);
  if (!board.title) { ctx.restore(); return; }

  clipFace(ctx, w, ch, look, scale);
  const set = readTitleSet(it);
  const size = (set?.size ?? 0.13) * w;
  ctx.font = set ? set.font.replace('{SIZE}', String(size)) : `700 ${size}px ${look.display}`;
  ctx.fillStyle = set?.color ?? look.ink;
  ctx.globalAlpha = set?.opacity ?? 1;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${(set?.tracking ?? 0) * size}px`;
  const lines = set?.lines ?? [board.title];
  const m = ctx.measureText('Hg');
  const ascent = m.fontBoundingBoxAscent || size * 0.8;
  const descent = m.fontBoundingBoxDescent || size * 0.2;
  // `line-height: normal` is the face's own ascent and descent.
  const lh = set?.leading ? set.leading * size : ascent + descent;
  const boxH = lines.length * lh + size * 0.65;
  const boxTop = -boxH / 2;
  ctx.translate(0, ch * (set?.offset ?? 0) / 100);
  const origin = boxTop + boxH * 0.52;
  ctx.translate(0, origin);
  ctx.scale(1, set?.stretch ?? 1);
  ctx.translate(0, -origin);
  const half = (lh - ascent - descent) / 2;
  lines.forEach((line, i) => {
    ctx.fillText(line, 0, boxTop + size * 0.2 + i * lh + half + ascent);
  });
  ctx.restore();
}

const painterFor = (it: Item): Painter => PAINTERS[it.type] || paintMedia;

/** One card: captured from its DOM where possible, else its painter. */
async function drawCard(p: Paint) {
  if (p.look.detail === 'full' && await drawCaptured(p.ctx, p.it, p.w, p.h)) return;
  await painterFor(p.it)(p);
}

/** A swatch as items.css draws it at each Whimsy level, sized by its shorter side. */
async function paintSwatch({ ctx, it, w, h, look, scale }: Paint) {
  const hex = swatchHex(it.meta?.hex);
  const tier = document.documentElement.dataset.whimsy;
  const u = Math.min(w, h) / 100;
  const r = Math.min(look.radius * scale, w / 2, h / 2);
  const daub = tier === '0'
    ? await loadImage(/^url\("(.*)"\)$/.exec(readToken(`--daub-${daubOf(it.id)}`))?.[1] ?? null) : null;
  ctx.save();
  if (!daub) {
    ctx.fillStyle = hex;
    roundRect(ctx, -w / 2, -h / 2, w, h, r);
    ctx.fill();
  }
  ctx.textBaseline = 'middle';
  if (daub) {
    const pw = w - 2 * u, ph = h - 2 * u;
    const ink = document.createElement('canvas');
    ink.width = Math.max(1, Math.round(pw));
    ink.height = Math.max(1, Math.round(ph));
    const ix = ink.getContext('2d')!;
    ix.drawImage(daub, 0, 0, ink.width, ink.height);
    ix.globalCompositeOperation = 'source-in';
    ix.fillStyle = hex;
    ix.fillRect(0, 0, ink.width, ink.height);
    ctx.drawImage(ink, -pw / 2, -ph / 2, pw, ph);
    ctx.fillStyle = swatchInk(hex);
    ctx.font = `${11 * u}px ${look.body}`;
    ctx.textAlign = 'center';
    ctx.fillText(hex.toUpperCase(), 0, h * 0.37 - 6 * u);
  } else if (tier === '2') {
    const size = Math.min(w * 0.4, h * 0.35);
    ctx.fillStyle = swatchInk(hex);
    ctx.font = `700 ${size}px ${look.body}`;
    ctx.textAlign = 'left';
    for (const i of [0, 1, 2]) {
      ctx.fillText(hex.slice(1 + i * 2, 3 + i * 2).toUpperCase(),
        -w / 2 + 7 * u, h / 2 - 5 * u - size * 0.865 * (2.5 - i));
    }
  } else {
    const gap = 6.25 * u, tall = 23.5 * u;
    ctx.fillStyle = look.card;
    roundRect(ctx, -w / 2 + gap, h / 2 - gap - tall, w - gap * 2, tall, Math.max(r * 0.3, r - gap));
    ctx.fill();
    ctx.fillStyle = look.ink;
    ctx.font = `${10.2 * u}px ${look.body}`;
    ctx.textAlign = 'left';
    ctx.fillText(hex.toUpperCase(), -w / 2 + gap + 8 * u, h / 2 - gap - tall / 2);
  }
  ctx.restore();
}

/** The site's own name out of an address - www. and the scheme gone. */
const hostOf = (url: unknown) => {
  try { return bareHost(new URL(String(url))); } catch { return ''; }
};

/** A link: its picture, else the card cards.css draws. */
async function paintLink(p: Paint) {
  if (pixelHash(p.it)) { await paintMedia(p); return; }
  const { ctx, it, w, h, look, scale } = p;
  const host = hostOf(it.meta?.url) || (it.name || '').trim();
  ctx.save();
  cardFace(ctx, w, h, look, scale);
  if (!host) { ctx.restore(); return; }
  clipFace(ctx, w, h, look, scale);
  const word = host.split('.').slice(-2, -1)[0] || host;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let size = Math.min(h * 0.38, w * 0.9);
  ctx.font = `700 ${size}px ${look.display}`;
  const wide = ctx.measureText(word).width;
  if (wide > w * 0.86) size *= w * 0.86 / wide;
  ctx.font = `700 ${size}px ${look.display}`;
  ctx.fillStyle = look.ink;
  ctx.globalAlpha = 0.1;
  ctx.fillText(word, 0, -h * 0.06);
  ctx.globalAlpha = 1;
  const t = Math.min(12 * scale, h * 0.09);
  ctx.font = `500 ${t}px ${look.body}`;
  const label = host.length > 40 ? host.slice(0, 39) + '…' : host;
  const pillW = Math.min(w * 0.86, ctx.measureText(label).width + t * 3.2);
  const pillH = t * 2;
  const py = h / 2 - pillH - t * 0.9;
  ctx.fillStyle = look.paper2;
  roundRect(ctx, -pillW / 2, py, pillW, pillH, pillH / 2);
  ctx.fill();
  // The globe: a circle, its equator and one meridian.
  const gx = -pillW / 2 + t * 1.15, gy = py + pillH / 2, gr = t * 0.42;
  ctx.strokeStyle = look.ink2;
  ctx.lineWidth = Math.max(0.75, t * 0.09);
  ctx.beginPath();
  ctx.arc(gx, gy, gr, 0, Math.PI * 2);
  ctx.moveTo(gx - gr, gy);
  ctx.lineTo(gx + gr, gy);
  ctx.moveTo(gx + gr * 0.45, gy - gr * 0.9);
  ctx.ellipse(gx, gy, gr * 0.45, gr, 0, -Math.PI / 2, Math.PI * 1.5);
  ctx.stroke();
  ctx.fillStyle = look.ink2;
  ctx.textAlign = 'left';
  ctx.fillText(label, gx + gr + t * 0.5, gy, pillW - t * 2.4);
  ctx.restore();
}

/** A text file: name, then its source in the mono face. */
async function paintText(p: Paint) {
  const { ctx, it, w, h, look, scale } = p;
  ctx.save();
  cardFace(ctx, w, h, look, scale);
  clipFace(ctx, w, h, look, scale);
  const pad = Math.min(14 * scale, Math.min(w, h) * 0.1);
  const name = (it.name || '').trim();
  let y = -h / 2 + pad;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  if (name) {
    const size = 13 * scale;
    ctx.fillStyle = look.ink;
    ctx.font = `600 ${size}px ${look.display}`;
    ctx.fillText(name, -w / 2 + pad, y, w - pad * 2);
    y += size * 1.7;
  }
  const blob = it.asset?.hash ? getAsset(it.asset.hash)?.blob : null;
  let body = '';
  try { body = blob ? await blob.slice(0, 4096).text() : ''; } catch { body = ''; }
  if (body) {
    const size = 10.5 * scale;
    ctx.fillStyle = look.ink2;
    ctx.font = `400 ${size}px ${look.mono}`;
    const lh = size * 1.45;
    wrapText(ctx, body.replace(/\r/g, '').replace(/\t/g, '  '), w - pad * 2, lh,
      { x: -w / 2 + pad, y, lines: Math.floor((h / 2 - pad - y) / lh) });
  }
  ctx.restore();
}

/** A fence: its face and its name along the top, a black tag at Harsh, as
 *  fences.css draws them. The cloth's weave and stitching are left out. Rolled up,
 *  only the bar its name is on. */
function paintFence({ ctx, it, w, h, look, scale }: Paint) {
  const tier = document.documentElement.dataset.whimsy;
  const tint = Number(it.meta?.tint) || 0;
  ctx.save();
  ctx.fillStyle = readToken(tint ? `--fence-${tint}` : '--fence') || look.card;
  const rolled = isRolled(it);
  // The label's clamp(), in world units.
  const size = Math.min(24, Math.max(10.5, it.w * 0.02)) * scale;
  const tall = rolled ? Math.min(h, Math.max(22 * scale, size * 2.5)) : h;
  const r = look.radius * (tier === '0' || rolled ? 1 : 1.4) * scale;
  roundRect(ctx, -w / 2, -h / 2, w, tall, Math.min(r, w / 2, tall / 2));
  ctx.fill();
  if (tier === '2' || rolled) {
    ctx.strokeStyle = look.border;
    ctx.lineWidth = Math.max(1, scale);
    ctx.stroke();
  }

  const name = (it.name || '').slice(0, 80);
  if (name && look.detail === 'full') {
    ctx.font = `500 ${size}px ${look.body}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const tag = tier === '2';
    // Clear of the stitching, which a rolled one has none of.
    const sewn = tier === '0' && !rolled;
    const inset = size * (tag ? 0.7 : sewn ? 1.3 : 1);
    const room = w - inset * 2;
    const mid = -h / 2 + size * (tag ? 1 : sewn ? 1.68 : 1.38);
    if (tag) {
      ctx.fillStyle = look.ink;
      ctx.fillRect(-w / 2, -h / 2, Math.min(ctx.measureText(name).width, room) + inset * 2, size * 2);
    }
    ctx.fillStyle = tag ? look.card : look.ink;
    ctx.fillText(name, -w / 2 + inset, mid, room);
  }
  ctx.restore();
}

/**
 * A note: paper and plain text, via noteWords(). The rich model is not laid out;
 * that would be a second text engine. Not flattenNoteRich() (writes `#`) or
 * it.name (first line only).
 */
function paintNote({ ctx, it, w, h, look, scale }: Paint) {
  ctx.fillStyle = readToken(`--note-${(Number(it.meta?.tint) || 1)}`) || '#fff7d6';
  roundRect(ctx, -w / 2, -h / 2, w, h, Math.min(look.noteRadius * scale, w / 2, h / 2));
  // Low opacity: the paper alone and the words solid, as cards.css draws it.
  const alpha = ctx.globalAlpha;
  if (itemFaded(it)) ctx.globalAlpha = alpha * (parseFloat(readToken('--note-fade')) || 60) / 100;
  ctx.fill();
  ctx.globalAlpha = alpha;

    // Lines as cards.css .note-rich sets them, one style a line (its first run's).
  const rich = normalizeNoteRich(isRecord(it.meta?.rich) ? it.meta.rich : null, it.meta?.text ?? noteWords(it.meta));
  const lines = richLines(rich).map(runs => ({
    text: runs.map(r => r.text).join(''),
    title: runs.length > 0 && runs.every(r => r.title),
    font: runs[0]?.font ?? rich.font,
    size: runs[0]?.size ?? rich.size,
  })).filter((l, i, all) => l.text.trim() || (i > 0 && i < all.length - 1));
  if (!lines.some(l => l.text.trim())) return;
  const faceOf = (f: NoteFont) => (f === 'sheet' ? look.display : NOTE_FONTS[f]);
  // --note-pad: a sixth of half the shorter side, between 9 and 20.
  const pad = Math.min(20, Math.max(9, Math.min(it.w, it.h) / 2 * 0.167)) * scale;
  const maxW = w - pad * 2;
  ctx.save();
  roundRect(ctx, -w / 2, -h / 2, w, h, 0);
  ctx.clip();
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  const set = lines.map(l => {
    const px = (l.title ? look.noteTitle : 13) * l.size * scale;
    const font = `${l.title ? 700 : 400} ${px}px ${faceOf(l.font)}`;
    ctx.font = font;
    const rows: string[] = [];
    for (const para of l.text.split('\n')) {
      let row = '';
      for (const word of para.split(/(\s+)/)) {
        const trial = row + word;
        if (row.trim() && ctx.measureText(trial).width > maxW) { rows.push(row.trimEnd()); row = word.trimStart(); }
        else row = trial;
      }
      rows.push(row);
    }
    return { ...l, font, px, lh: px * (l.title ? 1.2 : 1.4), rows };
  });
  const gap = 8 * scale;
  const total = set.reduce((n, l) => n + l.rows.length * l.lh, 0) + gap * (set.length - 1);
  const room = h - pad * 2;
  let y = -h / 2 + pad + (rich.valign === 'middle' ? Math.max(0, (room - total) / 2)
    : rich.valign === 'bottom' ? Math.max(0, room - total) : 0);
  // The dark's own: a note is light paper there (tokens.css, 3c).
  const ink = readToken('--note-ink') || look.ink, ink2 = readToken('--note-ink-2') || look.ink2;
  for (const l of set) {
    ctx.font = l.font;
    ctx.fillStyle = l.title ? ink : ink2;
    for (const row of l.rows) {
      if (y + l.lh > h / 2 - pad + l.lh * 0.25) break;
      ctx.fillText(row, -w / 2 + pad, y + (l.lh - l.px) / 2, maxW);
      y += l.lh;
    }
    y += gap;
  }
  ctx.restore();
}

/**
 * Everything else: the picture, else a card with name and kind. The picture
 * honours meta.crop, flip, rotate, matte, adjust (adjustFilter(), the card's own
 * string) and fitMode().
 */
async function paintMedia({ ctx, it, w, h, look, scale }: Paint) {
  const hash = pixelHash(it);
  const raw = hash ? await loadImage(assetURL(hash)) : null;
  // The picture to draw, and the rectangle of it to take: normally the file
  // and its crop; on a matted card, a knocked-out copy whose whole area is
  // the region. See prepare().
  const img = raw && await prepare(it, raw);
  if (img) {
    // A cut-out is drawn without its rounded clip as well as without its card
    // - the clip is a corner radius on a box a cut-out was told not to have.
    const bare = it.meta?.bare === true;
    // The tier's corner, square at Harsh, as every card wears it.
    const radius = Math.min(look.radius * scale, w / 2, h / 2);
    ctx.save();
    if (!bare) {
      roundRect(ctx, -w / 2, -h / 2, w, h, radius);
      ctx.clip();
    }
    const contain = fitMode(it) === 'contain';
    // A Softish print: the card is the mat, and the picture sits in a window
    // above the chin - the same cut quality.css makes, off the same numbers.
    const print = isPrint(it);
    const m = Math.min(w, h);
    const mat = print ? PRINT_MAT * m : 0, chin = print ? PRINT_CHIN * m : 0;
    const pw = w - 2 * mat, ph = h - mat - chin;
    // The card behind a print or a contained picture, so letterboxed bands are
    // the card, not a hole. Never behind a cut-out - those bands are the empty
    // rectangle it exists to remove.
    if ((print || contain) && !bare) {
      ctx.fillStyle = look.card;
      ctx.fillRect(-w / 2, -h / 2, w, h);
    }
    ctx.translate(0, (mat - chin) / 2);
    // The mirror is not gated on `detail` the way the grade below is: a grade
    // is a shade nobody can name at thumbnail size, but which way a
    // photograph faces is legible at any size.
    const flip = itemFlip(it);
    if (flip) ctx.scale(flip.x ? -1 : 1, flip.y ? -1 : 1);
    // The quarter turn, inside the mirror and outside the fit - the order the
    // three compose everywhere else. Box swapped for a quarter turn so the
    // rotation lands on the card's own w x h; 180 needs no swap.
    const rot = itemRotate(it);
    if (rot) ctx.rotate(rot * Math.PI / 180);
    const quarter = rot === 90 || rot === 270;
    const bw = quarter ? ph : pw, bh = quarter ? pw : ph;
    // The letterbox as the board draws it where blur is on: the picture again,
    // blurred and dimmed, under the whole one (.pic-well in items.css).
    if (contain && !bare && look.detail === 'full') {
      ctx.save();
      ctx.beginPath();
      ctx.rect(-bw / 2, -bh / 2, bw, bh);
      ctx.clip();
      ctx.filter = `blur(${m * 0.06}px) brightness(0.72) saturate(1.1)`;
      drawFitted(ctx, img, it, bw * 1.3, bh * 1.3, 'cover');
      ctx.restore();
    }
    const filter = look.detail === 'full' ? adjustFilter(it) : null;
    if (filter) ctx.filter = filter;
    drawFitted(ctx, img, it, bw, bh);
    if (filter) ctx.filter = 'none';
    ctx.restore();
    // A print's name is on its chin. Every other picture's plate shows only
    // under the pointer (media.css), so a still picture of the board has none.
    if (look.detail === 'full' && print) printCaption(ctx, it, w, h, chin, look, scale);
    return;
  }

  // No picture: a card face with its name, which covers audio without art,
  // archives and any named file card.
  ctx.save();
  cardFace(ctx, w, h, look, scale);
  const label = (it.name || '').slice(0, 120);
  if (!label) { ctx.restore(); return; }
  clipFace(ctx, w, h, look, scale);
  const size = Math.max(11, Math.min(w, h) * 0.11);
  ctx.fillStyle = look.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `500 ${size}px ${look.display}`;
  wrapText(ctx, label, w * 0.86, Math.max(12, Math.min(w, h) * 0.13));
  // The line under the name: size and kind, both from formatBytes() and
  // describeExt(), so it's the card's own sentence, not a second opinion.
  if (look.detail === 'full') {
    const kicker = describeCard(it);
    if (kicker) {
      ctx.fillStyle = look.ink3;
      ctx.font = `400 ${Math.max(9, size * 0.62)}px ${look.body}`;
      ctx.textBaseline = 'bottom';
      ctx.fillText(kicker, 0, h / 2 - size * 0.7, w * 0.86);
    }
  }
  ctx.restore();
}

/** "1.4 MB · MP3", the way canvas/renderers.ts builds the same line. */
function describeCard(it: Item): string {
  const asset = it.asset && getAsset(it.asset.hash);
  // meta.ext first, filename second - the order the real card reads them in.
  const ext = (str(it.meta?.ext) || extOf(it.name) || '').replace(/^\./, '');
  const known = describeExt(ext);
  const what = ext ? ext.toUpperCase() : (known ? known.label : str(it.meta?.mime));
  return [asset && formatBytes(asset.size), what].filter(Boolean).join(' · ');
}

/** A print's name centred on its chin (quality.css, .item-label). */
function printCaption(
  ctx: CanvasRenderingContext2D, it: Item, w: number, h: number, chin: number,
  look: Look, scale: number,
) {
  const name = (it.name || '').trim();
  if (!name) return;
  const m = Math.min(w, h);
  const size = Math.min(Math.max(11 * scale, m * 0.045), 20 * scale);
  if (size < 5) return;
  ctx.save();
  ctx.fillStyle = look.ink;
  ctx.font = `500 ${size}px ${look.display}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name, 0, h / 2 - chin / 2, w - 2 * PRINT_MAT * m);
  ctx.restore();
}

/** A picture ready to draw: the source, its size, and whether the crop is spent. */
type Ready = {
  src: CanvasImageSource, iw: number, ih: number, cropped: boolean,
};

/** Long edge a cut-out is masked at for export. Bounds the composite canvas; the
 *  model reads 320x320 (canvas/matte.ts). */
const MATTE_EXPORT_MAX = 2048;

/**
 * The picture as drawn, background removed if it is. A matted card is cropped
 * first (the model answers about what it is shown); the turn is left to the
 * context. Any declined step falls back to the plain picture.
 */
async function prepare(it: Item, img: HTMLImageElement): Promise<Ready | null> {
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  if (!iw || !ih) return null;
  const plain: Ready = { src: img, iw, ih, cropped: false };
  if (!itemMatte(it)) return plain;
  const crop = itemCrop(it);
  const sx = crop ? Math.round(crop.x * iw) : 0;
  const sy = crop ? Math.round(crop.y * ih) : 0;
  const sw = Math.max(1, crop ? Math.round(crop.w * iw) : iw);
  const sh = Math.max(1, crop ? Math.round(crop.h * ih) : ih);
  const scale = Math.min(1, MATTE_EXPORT_MAX / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale));
  const h = Math.max(1, Math.round(sh * scale));
  const face = surface(w, h);
  if (!face) return plain;
  face.ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  if (!await cutout(face, w, h)) return plain;
  return { src: face.canvas, iw: w, ih: h, cropped: true };
}

/**
 * A prepared picture into the w x h box, crop first then object-fit, as
 * canvas/display.ts bakes it. `cropped` means the crop is already taken.
 */
function drawFitted(
  ctx: CanvasRenderingContext2D, img: Ready, it: Item, w: number, h: number,
  mode = fitMode(it),
) {
  const { src, iw, ih } = img;
  if (!iw || !ih) return;
  const crop = img.cropped ? null : itemCrop(it);
  const sx0 = crop ? crop.x * iw : 0;
  const sy0 = crop ? crop.y * ih : 0;
  const sw0 = crop ? crop.w * iw : iw;
  const sh0 = crop ? crop.h * ih : ih;

  if (mode === 'contain') {
    const s = Math.min(w / sw0, h / sh0);
    const dw = sw0 * s, dh = sh0 * s;
    ctx.drawImage(src, sx0, sy0, sw0, sh0, -dw / 2, -dh / 2, dw, dh);
    return;
  }
  // Cover: fill the card and take the overflow off the middle of the crop.
  const s = Math.max(w / sw0, h / sh0);
  const sw = w / s, sh = h / s;
  ctx.drawImage(src, sx0 + (sw0 - sw) / 2, sy0 + (sh0 - sh) / 2, sw, sh, -w / 2, -h / 2, w, h);
}

/** Long edge of a picture handed to another app: encoding a bigger PNG takes seconds. */
const CARD_PICTURE_MAX = 4096;

/** A picture card's picture on its own, as the card shows it (crop, turn, mirror,
 *  grade, cut-out) but at the file's own size. Null when it cannot be drawn. */
export async function cardPicture(it: Item): Promise<HTMLCanvasElement | null> {
  const raw = await loadImage(assetURL(pixelHash(it) ?? ''));
  const img = raw && await prepare(it, raw);
  if (!img) return null;
  const crop = img.cropped ? null : itemCrop(it);
  const pw = img.iw * (crop?.w ?? 1), ph = img.ih * (crop?.h ?? 1);
  const scale = Math.min(1, CARD_PICTURE_MAX / Math.max(pw, ph));
  const w = Math.max(1, Math.round(pw * scale)), h = Math.max(1, Math.round(ph * scale));
  const rot = itemRotate(it) ?? 0;
  const quarter = rot === 90 || rot === 270;
  const canvas = document.createElement('canvas');
  canvas.width = quarter ? h : w;
  canvas.height = quarter ? w : h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(canvas.width / 2, canvas.height / 2);
  // Mirror outside the turn, as paintMedia() composes them.
  const flip = itemFlip(it);
  if (flip) ctx.scale(flip.x ? -1 : 1, flip.y ? -1 : 1);
  ctx.rotate(rot * Math.PI / 180);
  ctx.filter = adjustFilter(it) ?? 'none';
  drawFitted(ctx, img, it, w, h, 'cover');
  return canvas;
}

/** Wrapped lines, centred by default; `at` gives a top-left and a line budget. */
function wrapText(
  ctx: CanvasRenderingContext2D, text: string, maxWidth: number, lineHeight: number,
  at?: { x: number, y: number, lines: number },
) {
  const cap = at ? Math.max(1, at.lines) : 6;
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/)) {
      const trial = line ? line + ' ' + word : word;
      if (ctx.measureText(trial).width > maxWidth && line) { lines.push(line); line = word; }
      else line = trial;
      if (lines.length >= cap) break;
    }
    if (lines.length >= cap) break;
    lines.push(line);
  }
  const shown = lines.slice(0, cap);
  if (at) {
    shown.forEach((l, i) => ctx.fillText(l, at.x, at.y + i * lineHeight, maxWidth));
    return;
  }
  const top = -(shown.length - 1) * lineHeight / 2;
  shown.forEach((l, i) => ctx.fillText(l, 0, top + i * lineHeight));
}

// ---------------------------------------------------------------------------
// The board surface: the lattice, the sheet, the web, the stock
// ---------------------------------------------------------------------------

/** World point -> canvas point, for a given render's frame. */
type Project = (x: number, y: number) => { x: number, y: number };

/** The lattice: paintGrid() needs a live viewport, so only its pure half is
 *  shared. Marks, not lines, which moire: crosses at Harsh, else dots. */
function paintGrid(
  ctx: CanvasRenderingContext2D, look: Look, project: Project,
  world: { x0: number, y0: number, x1: number, y1: number }, scale: number,
) {
  const g = look.grid;
  if (!g) return;
  const step = boardGridStep(board.settings.gridStep, null, false);
  if (!(step > 0)) return;
  const drawn = step * scale;
  // Below a couple of pixels a lattice is a grey wash, and a grey wash over a
  // moodboard is dirt. The real one coarsens with zoom; this has none, so it
  // simply stops.
  if (drawn < 4) return;

  // Rounded outward to the lattice, so marks land on the board's own
  // coordinates rather than the export's frame.
  const x0 = Math.floor(world.x0 / step) * step;
  const y0 = Math.floor(world.y0 / step) * step;
  ctx.save();
  for (let wx = x0; wx <= world.x1; wx += step) {
    for (let wy = y0; wy <= world.y1; wy += step) {
      const major = Math.round(wx / step) % MAJOR === 0 && Math.round(wy / step) % MAJOR === 0;
      const p = project(wx, wy);
      const r = (major ? MAJOR_WEIGHT : 1) * Math.max(1, scale);
      ctx.fillStyle = major ? g.major : g.minor;
      if (g.harsh) {
        // A registration cross, the mark the plain tier draws.
        const arm = r * 3;
        ctx.fillRect(p.x - arm, p.y - r / 2, arm * 2, r);
        ctx.fillRect(p.x - r / 2, p.y - arm, r, arm * 2);
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

/** The paper sheet's outline, centred on the origin (canvas/paper.ts). */
function paintPaper(
  ctx: CanvasRenderingContext2D, look: Look, project: Project, scale: number,
) {
  const s = board.settings;
  // A sheet put away is not in the picture either — `paper` still names a size
  // while it is down, so the id alone no longer answers this. Nor is one the
  // export box was asked to leave out (look.sheet).
  const mm = s.paperShow && look.sheet ? paperMm(s.paper, s.paperLandscape) : null;
  if (!mm) return;
  const w = toUnits(mm.w, s.scale), h = toUnits(mm.h, s.scale);
  if (!(w > 0 && h > 0)) return;
  const a = project(-w / 2, h / 2);
  const b = project(w / 2, -h / 2);
  ctx.save();
  ctx.strokeStyle = look.rule;
  ctx.lineWidth = Math.max(1, scale);
  ctx.setLineDash([6 * Math.max(1, scale), 5 * Math.max(1, scale)]);
  ctx.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
  ctx.restore();
}

/**
 * The connections, routed by the screen's own router. It works y-down, so boxes
 * go in with `-y` and points are flipped back. Arrowheads and labels are plain.
 */
function paintWeb(
  ctx: CanvasRenderingContext2D, look: Look, items: Item[],
  project: Project, scale: number,
) {
  const web = look.web;
  if (!web || !board.connections.length) return;
  const boxes = new Map(items
    .filter(i => i.type !== 'fence' && i.type !== 'sticker' && i.type !== 'ghost')
    .map(i => [i.id, {
      id: i.id, x: i.x, y: -i.y, w: i.w, h: i.h,
      rot: -(i.rot || 0) + tiltOf(i.id) * look.lean,
    }]));
  const fences = items
    .filter(i => i.type === 'fence' && i.meta?.rolled !== true)
    .map(i => ({ id: i.id, x: i.x, y: -i.y, w: i.w, h: i.h, rot: 0 }));
  // The whimsy tier's own routing shape, the translation look() makes in
  // canvas/web.ts - restated because that one reads the live viewport's grid
  // step, which there isn't one of here.
  const level = document.documentElement.dataset.whimsy;
  const soft = 8;
  const opts: RouteOpts = level === '2'
    ? { shape: 'grid', step: boardGridStep(board.settings.gridStep, null, false), clearance: CLEARANCE }
    : level === '0'
      ? { shape: 'curve', clearance: CLEARANCE + soft }
      : { shape: 'square', clearance: CLEARANCE };
  // The corner radius, the other half of look() in canvas/web.ts - a route is
  // a list of points either way, and how sharply it turns is pathData()'s question.
  // Softish is drawn as a spline instead (curved), so its radius is unused.
  const radius = level === '2' ? 0 : level === '0' ? 0 : 16;
  const curved = level === '0';

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const conn of board.connections) {
    const [aId, bId] = conn;
    const a = boxes.get(aId), b = boxes.get(bId);
    if (!a || !b) continue;
    const meta = connMeta(conn[2]);
    // Round the fences, or across one when there is no way round, as on the board.
    let routed = routeConnection(a, b, obstaclesFor(a, b, boxes.values(), fences), opts);
    if (routed.blocked && fences.length) {
      routed = routeConnection(a, b, obstaclesFor(a, b, boxes.values(), []), opts);
    }
    const points = routed.points;
    if (points.length < 2) continue;
    // Softish leaves each card square to its face; the router chose the sides.
    const ends = curved ? routed.ends : undefined;

    // The routed path arrives in layer coordinates; this transform takes it
    // to the canvas so pathData() can hand back its string untouched.
    ctx.save();
    const origin = project(0, 0);
    ctx.translate(origin.x, origin.y);
    ctx.scale(scale, scale);
    ctx.strokeStyle = meta?.color ? connColour(meta.color, web.line) : web.line;
    ctx.lineWidth = web.weight
      * (meta?.weight === 'fine' ? 0.7 : meta?.weight === 'bold' ? 2.2 : 1);
    if (meta?.style === 'dashed') ctx.setLineDash([7, 5]);
    else if (meta?.style === 'dotted') ctx.setLineDash([0.5, 5]);
    else ctx.setLineDash([]);
    ctx.stroke(new Path2D(pathData(points, radius, 0, 0, curved, ends)));
    ctx.restore();

    if (meta?.dir === 'fwd' || meta?.dir === 'both') {
      arrowHead(ctx, points[points.length - 2], points[points.length - 1], project, scale,
        meta.color ? connColour(meta.color, web.line) : web.line, web.weight);
    }
    if (meta?.dir === 'back' || meta?.dir === 'both') {
      arrowHead(ctx, points[1], points[0], project, scale,
        meta.color ? connColour(meta.color, web.line) : web.line, web.weight);
    }
    if (meta?.label && look.detail === 'full') {
      const mid = points[Math.floor(points.length / 2)];
      const p = project(mid.x, -mid.y);
      const size = Math.max(9, 12 * scale);
      ctx.font = `500 ${size}px ${look.body}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      // The halo the real label wears, drawn as a stroke under the fill - a
      // word over a routed line is unreadable without one.
      ctx.lineWidth = size * 0.35;
      ctx.strokeStyle = look.paper;
      ctx.setLineDash([]);
      ctx.strokeText(meta.label, p.x, p.y);
      ctx.fillStyle = look.ink;
      ctx.fillText(meta.label, p.x, p.y);
    }
  }
  ctx.restore();
}

/** A connection colour name to a value - the same five canvas.css names. */
function connColour(name: string, fallback: string) {
  const token = name === 'accent' ? '--accent'
    : name === 'warm' ? '--accent-warm'
    : name === 'leaf' ? '--leafy'
    : name === 'danger' ? '--danger'
    : '';
  return (token && readToken(token)) || fallback;
}

/** One filled triangle at `to`, pointing the way the last segment runs. */
function arrowHead(
  ctx: CanvasRenderingContext2D, from: { x: number, y: number }, to: { x: number, y: number },
  project: Project, scale: number, colour: string, weight: number,
) {
  const a = project(from.x, -from.y), b = project(to.x, -to.y);
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const size = Math.max(4, weight * 3 * scale);
  ctx.save();
  ctx.setLineDash([]);
  ctx.translate(b.x, b.y);
  ctx.rotate(angle);
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-size, size * 0.55);
  ctx.lineTo(-size, -size * 0.55);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * The paper's texture: base.css's `#grain` rule restated, TILE world units square
 * at the world origin, multiplied at 0.8 x --grain, under lattice and cards. The
 * image address comes from canvas/grain.ts, which may have turned the layer's
 * background off.
 */
const GRAIN_TILE = 512;   // world units - canvas/grain.ts's TILE, base.css's 512px
const GRAIN_ALPHA = 0.8;  // base.css: opacity calc(0.8 * var(--grain) ...)

async function paintGrain(
  ctx: CanvasRenderingContext2D, look: Look, project: Project, scale: number, W: number, H: number,
) {
  const strength = look.grain * GRAIN_ALPHA;
  if (!(strength > 0.002)) return;
  const img = await loadImage(grainUrl());
  if (!img || !img.naturalWidth) return;
  const pattern = ctx.createPattern(img, 'repeat');
  if (!pattern) return;
  const at = project(0, 0);
  const k = (GRAIN_TILE * scale) / img.naturalWidth;
  pattern.setTransform(new DOMMatrix([k, 0, 0, k, at.x, at.y]));
  ctx.save();
  ctx.globalCompositeOperation = 'multiply';
  ctx.globalAlpha = Math.min(1, strength);
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, W, H);
  ctx.restore();
}

// ---------------------------------------------------------------------------
// The render
// ---------------------------------------------------------------------------

/** Everything about the picture that is arithmetic, settled before a canvas exists. */
type Plan = {
  items: Item[];
  /** The items' own bounding box, before the margin. */
  b: { x0: number, y0: number, x1: number, y1: number };
  /** The clear frame around them, in world units. */
  margin: number;
  /** Canvas pixels per world unit, after both ceilings. */
  scale: number;
  w: number;
  h: number;
  /** World units to a millimetre of what comes out: the board's scale, or the page's. */
  per: number;
  /** What `scale` works out as in dots per inch - what was asked for, or less. */
  ppi: number;
  /** The page it was fitted on, in millimetres; null when that is the board itself. */
  page: { w: number, h: number } | null;
};

/** `w` by `h` world units fitted on a sheet, the long side along the long side: the
 *  world units to a millimetre of it and its margin in them. Null for no such sheet.
 *  A margin stops at a quarter of the short side, so half the sheet is board. */
export function onPaper(w: number, h: number, paper: string, margin: number) {
  const page = paperMm(paper, w > h);
  if (!page) return null;
  const edge = Math.min(Math.max(0, margin), Math.min(page.w, page.h) / 4);
  const per = Math.max(w / (page.w - edge * 2), h / (page.h - edge * 2));
  return { page, per, margin: edge * per };
}

/** The size and resolution these options give, without drawing; null on an empty
 *  board. */
function planRender(detail: Detail, opts: ExportOpts, maxEdge: number, aspect = 0): Plan | null {
  const only = opts.only ? new Set(opts.only) : null;
  // The lines follow: paintWeb() draws a connection only between two of these.
  const items = only ? drawable().filter(i => only.has(i.id)) : drawable();
  const found = itemBounds(items);
  if (!found) return null;

  // A thumbnail keeps the old flat margin and the old question - draw the
  // board at its own size, shrunk to fit. An export measures both in the
  // world: a margin in millimetres of board, a scale in dots per inch of it.
  const full = detail === 'full';
  const sheet = full && opts.paper ? onPaper(found.x1 - found.x0, found.y1 - found.y0, opts.paper, opts.margin) : null;
  const per = sheet?.per ?? board.settings.scale;
  const margin = sheet?.margin ?? (full ? toUnits(Math.max(0, opts.margin), per) : MARGIN);
  // A picture wanted in a shape (width over height): more of the board round
  // the cards, evenly on the short side, rather than the cards stretched.
  const shape = sheet ? sheet.page.w / sheet.page.h : aspect;
  const b = shape > 0 ? toAspect(found, margin, shape) : found;
  const worldW = (b.x1 - b.x0) + margin * 2;
  const worldH = (b.y1 - b.y0) + margin * 2;
  const want = full ? pixelsPerUnit(opts.ppi, per) : 1;
  const scale = exportScale(worldW, worldH, maxEdge, areaBudget(worldW, worldH, maxEdge, want), want);
  return {
    items, b, margin, scale, per,
    w: Math.max(1, Math.ceil(worldW * scale)),
    h: Math.max(1, Math.ceil(worldH * scale)),
    ppi: ppiOf(scale, per),
    page: sheet?.page ?? null,
  };
}

/** A bounding box grown on its short side until, with `margin` round it, it
 *  is `aspect` wide for each unit tall. */
function toAspect<B extends { x0: number, y0: number, x1: number, y1: number }>(b: B, margin: number, aspect: number): B {
  const w = b.x1 - b.x0 + margin * 2;
  const h = b.y1 - b.y0 + margin * 2;
  const dx = Math.max(0, h * aspect - w) / 2;
  const dy = Math.max(0, w / aspect - h) / 2;
  return { ...b, x0: b.x0 - dx, x1: b.x1 + dx, y0: b.y0 - dy, y1: b.y1 + dy };
}

/** A place in the picture, 0 to 1 across and down. */
export type Spot = { x: number, y: number };

/** Where the file seen close says most: in the middle of the largest picture, else the title. */
export function closeSpot(opts: ExportOpts): Spot {
  const plan = planRender('full', opts, MAX_EDGE);
  const largest = (type: string) => plan?.items.filter(i => i.type === type).sort((p, q) => q.w * q.h - p.w * p.h)[0];
  const it = largest('image') ?? largest('title');
  if (!plan || !it) return { x: 0.5, y: 0.5 };
  const { b, margin, scale } = plan;
  return { x: (it.x - b.x0 + margin) * scale / plan.w, y: (b.y1 - it.y + margin) * scale / plan.h };
}

/** For the export box: pixels, dpi and whether a ceiling lowered it. */
export function exportSize(opts: ExportOpts) {
  const plan = planRender('full', opts, MAX_EDGE);
  if (!plan) return null;
  const want = pixelsPerUnit(opts.ppi, plan.per);
  return {
    w: plan.w,
    h: plan.h,
    ppi: plan.ppi,
    // A hair of slack: `want` and `scale` are the same arithmetic when
    // nothing binds, but only to the last bit of a float.
    capped: plan.scale < want * 0.9999,
  };
}

/** The fences, largest at the back, and the rest by z: the lines and shadows are
 *  painted between the two, as on the board. */
function layersOf(items: Item[]): [Item[], Item[]] {
  const byZ = [...items].sort((p, q) => (p.z || 0) - (q.z || 0));
  return [
    byZ.filter(i => i.type === 'fence').sort((p, q) => q.w * q.h - p.w * p.h),
    byZ.filter(i => i.type !== 'fence'),
  ];
}

/**
 * The board on a canvas, or null when empty. World y is up, canvas y down. A card
 * never yet on screen has no `--item-tilt` (tiltOf() gives 0) and comes out
 * straight.
 */
async function renderBoardCanvas(
  detail: Detail, opts: ExportOpts, maxEdge = MAX_EDGE, aspect = 0, only?: 'ground' | 'lines',
) {
  const plan = planRender(detail, opts, maxEdge, aspect);
  if (!plan) return null;
  const { items, b, margin, scale, w: W, h: H } = plan;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

    // Wait for the board's own faces: a face still loading draws nothing at all.
  if (document.fonts?.ready) {
    try { await document.fonts.ready; } catch { /* no font manager: the stack falls back */ }
  }

  await readyPictureRoot();

  const look = readLook(detail, opts);
  const project: Project = (x, y) => ({
    x: ((x - b.x0) + margin) * scale,
    y: ((b.y1 - y) + margin) * scale,
  });

  // `only` is a layer by itself for boardSvg(): the ground under everything, or the
  // lines and shadows between the fences and the cards.
  if (only !== 'lines') {
    ctx.fillStyle = look.paper;
    ctx.fillRect(0, 0, W, H);
    // On the ground, under the lattice and the cards - where the layer sits.
    await paintGrain(ctx, look, project, scale, W, H);

    paintGrid(ctx, look, project, {
      x0: b.x0 - margin, y0: b.y0 - margin, x1: b.x1 + margin, y1: b.y1 + margin,
    }, scale);
    paintPaper(ctx, look, project, scale);
  }
  const [fences, cards] = layersOf(items);
  const lines = () => {
    paintWeb(ctx, look, items, project, scale);
    paintShadows(ctx, look, cards, project, scale, W, H);
  };
  if (only === 'lines') lines();
  const stage = document.createElement('canvas');
  for (const it of only ? [] : [...fences, null, ...cards]) {
    if (!it) { lines(); continue; }
    const at = project(it.x, it.y);
    const w = it.w * scale;
    const h = it.h * scale;
    const turn = turnOf(it, look);
    ctx.save();
    ctx.translate(at.x, at.y);
    if (turn) ctx.rotate(turn * Math.PI / 180);
      // A turned card is painted upright on the stage and set down as one picture, or
      // its layers leave pale fringes. Staged at 2x so turning is a downsample, not
      // past STAGE_MAX.
    const stageIt = turn && it.type !== 'sticker' && it.type !== 'fence' && w >= 1 && h >= 1;
    const k = stageIt && w * h * STAGE_OVER * STAGE_OVER <= STAGE_MAX ? STAGE_OVER : 1;
    const sctx = stageIt ? setStage(stage, w * k, h * k) : null;
    if (sctx) {
      await drawCard({ ctx: sctx, it, w: w * k, h: h * k, look, scale: scale * k });
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(stage, -stage.width / 2 / k, -stage.height / 2 / k, stage.width / k, stage.height / k);
    } else {
      await drawCard({ ctx, it, w, h, look, scale });
    }
    ctx.restore();
  }
  // Let go of the stage's pixels - a card at 300 ppi can be tens of megabytes.
  stage.width = stage.height = 0;

  return { canvas, w: W, h: H, ppi: plan.ppi, page: plan.page };
}

/** The board as 4:4:4 JPEG bytes (ui/jpeg.ts), with the ppi written in. */
async function boardJpeg(opts: ExportOpts) {
  const shot = await renderBoardCanvas('full', opts);
  const ctx = shot?.canvas.getContext('2d');
  if (!shot || !ctx) return null;
  const pixels = ctx.getImageData(0, 0, shot.w, shot.h);
  // The export box makes one after another, and each is up to a few hundred megabytes.
  shot.canvas.width = shot.canvas.height = 0;
  const bytes = await encodeJpeg(pixels, { quality: opts.quality * 100, ppi: shot.ppi });
  return { bytes, w: shot.w, h: shot.h, ppi: shot.ppi, page: shot.page };
}

/** Where that preview's top left corner is on the board, and its pixels to a board unit. */
export function previewFrame(opts: ExportOpts, maxEdge: number) {
  const plan = planRender('full', opts, maxEdge);
  return plan && { x: plan.b.x0 - plan.margin, y: plan.b.y1 + plan.margin, scale: plan.scale };
}

/** The export box's preview: the same render held to `maxEdge`. */
export async function boardPreview(opts: ExportOpts, maxEdge: number) {
  const shot = await renderBoardCanvas('full', opts, maxEdge);
  return shot?.canvas ?? null;
}

/**
 * The board as a file, and as a picture of that file for the export box to show, or
 * null. JPEG, not PNG: an A4 at 300 ppi would be tens of MB. A PDF is one page around
 * that JPEG, so the JPEG is its picture.
 */
export async function boardFile(kind: ExportKind, opts: ExportOpts): Promise<{ file: Blob, shown: Blob } | null> {
  if (kind === 'svg') {
    const svg = await boardSvg(opts);
    return svg && { file: svg, shown: svg };
  }
  const jpeg = await boardJpeg(opts);
  if (!jpeg) return null;
  const shown = new Blob([jpeg.bytes], { type: 'image/jpeg' });
  return { shown, file: kind === 'pdf' ? buildPdf(jpeg.bytes, jpeg.w, jpeg.h, jpeg.ppi, jpeg.page) : shown };
}

/** The shape of a board card's picture, width over height. Matches the
 *  `aspect-ratio` of `.library-thumb` in library.css. */
export const CARD_ASPECT = 4 / 3;

/**
 * A small thumbnail data URL for the board list, or null. Runs on every open and
 * new, so 'thumb' skips what is invisible at 360px.
 */
export async function boardThumb(max = 360, aspect = 0) {
    // Rendered near its final size: at MAX_EDGE it passes iOS's canvas ceiling.
    // `aspect` is the board card's window shape; 0 is the board's own.
  const shot = await renderBoardCanvas('thumb', EXPORT_DEFAULTS, max * 4, aspect);
  if (!shot) return null;
  const scale = Math.min(1, max / Math.max(shot.w, shot.h));
  const tw = Math.max(1, Math.round(shot.w * scale));
  const th = Math.max(1, Math.round(shot.h * scale));
  const c = document.createElement('canvas');
  c.width = tw;
  c.height = th;
  const ctx = c.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(shot.canvas, 0, 0, tw, th);
    // WebP, then JPEG: toDataURL silently gives PNG where it can't write WebP, and
    // the shelf index holds this string.
  try {
    const webp = c.toDataURL('image/webp', 0.7);
    if (webp.startsWith('data:image/webp')) return webp;
    return c.toDataURL('image/jpeg', 0.7);
  } catch { return null; }
}

/**
 * The board as SVG, or null: the ground as one picture, the lines and shadows as
 * another over the fences, each card as markup (ui/capture.ts) or else its
 * painter's picture.
 */
async function boardSvg(opts: ExportOpts) {
  const plan = planRender('full', opts, MAX_EDGE);
  const ground = await renderBoardCanvas('full', opts, MAX_EDGE, 0, 'ground');
  const lines = await renderBoardCanvas('full', opts, MAX_EDGE, 0, 'lines');
  if (!plan || !ground || !lines) return null;
  const { items, b, margin, scale } = plan;
  const look = readLook('full', opts);
  const worldW = ground.w / scale, worldH = ground.h / scale;
  const [fences, rest] = layersOf(items);
  const captured = await captureCards([...fences, ...rest], scale);
  const cards: SvgCard[] = [];
  for (const it of [...fences, null, ...rest]) {
    if (!it) {
      cards.push({ x: worldW / 2, y: worldH / 2, w: worldW, h: worldH, turn: 0, picture: lines.canvas.toDataURL('image/png') });
      continue;
    }
    const at = { x: (it.x - b.x0) + margin, y: (b.y1 - it.y) + margin, w: it.w, h: it.h, turn: turnOf(it, look) };
    const markup = captured?.cards.get(it.id);
    if (markup) { cards.push({ ...at, markup }); continue; }
    // Painted at the export's resolution, upright; the file turns it.
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(it.w * scale));
    c.height = Math.max(1, Math.ceil(it.h * scale));
    const ctx = c.getContext('2d');
    if (!ctx) continue;
    ctx.translate(c.width / 2, c.height / 2);
    await painterFor(it)({ ctx, it, w: c.width, h: c.height, look, scale });
    cards.push({ ...at, picture: c.toDataURL('image/png') });
  }
  const mm = (units: number) => units / clampScale(board.settings.scale);
  const svg = boardSvgText({
    w: worldW, h: worldH, mmW: mm(worldW), mmH: mm(worldH), rootAttrs: rootAttrs(),
    bodyClass: captured?.bodyClass ?? '', css: captured?.css ?? '',
    ground: ground.canvas.toDataURL('image/jpeg', opts.quality), cards,
  });
  return new Blob([svg], { type: 'image/svg+xml' });
}

/** PostScript points to the inch - the PDF's one unit of length. */
const PT_PER_INCH = 72;

/**
 * A one-page PDF around one JPEG (/DCTDecode, verbatim), written by hand. The
 * page is w/ppi inches, or `page` exactly, which a printer knows by its size.
 * Exported for the test. The buffer type is named because a BlobPart may not be
 * over a SharedArrayBuffer.
 */
export function buildPdf(jpeg: Uint8Array<ArrayBuffer>, w: number, h: number, ppi: number,
  page: { w: number, h: number } | null = null) {
  // Two decimals of a point is a few thousandths of a millimetre - past it
  // the numbers are noise that some readers print in full.
  const perPx = PT_PER_INCH / (ppi > 0 ? ppi : PT_PER_INCH), perMm = PT_PER_INCH / MM_PER_INCH;
  const pw = +(page ? page.w * perMm : w * perPx).toFixed(2);
  const ph = +(page ? page.h * perMm : h * perPx).toFixed(2);
  const enc = new TextEncoder();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let len = 0;
  const offsets: number[] = [];
  const push = (data: string | Uint8Array<ArrayBuffer>) => {
    const bytes = typeof data === 'string' ? enc.encode(data) : data;
    parts.push(bytes);
    len += bytes.length;
  };
  const obj = (n: number, body: string) => {
    offsets[n] = len;
    push(`${n} 0 obj\n`);
    push(body);
    push('\nendobj\n');
  };

  // Header, with a high-byte comment so tools read the file as binary.
  push('%PDF-1.4\n');
  push(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}]`
    + ` /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);

  offsets[4] = len;
  push(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h}`
    + ` /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode`
    + ` /Length ${jpeg.length} >>\nstream\n`);
  push(jpeg);
  push('\nendstream\nendobj\n');

  // The image XObject is a unit square; this stretches it over the page.
  const content = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`;
  obj(5, `<< /Length ${content.length} >>\nstream\n${content}\nendstream`);

  const xrefAt = len;
  const count = 6;
  let xref = `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let i = 1; i < count; i++) xref += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  push(xref);
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF`);

  return new Blob(parts, { type: 'application/pdf' });
}

