// One renderer per item type: classification, a default size, and the DOM
// inside a card. A new type is one entry in RENDERERS and one branch in
// classify().

import { extOf, baseName, div, formatBytes, hasOwn, icon, isRecord, svgEl } from '../util.ts';
import { luminance, oklch, parseHex } from '../color.ts';
import { colourName } from '../colour-words.ts';
import { shownHash, type Item, type ItemType } from '../board-model.ts';
import { assetURL, getAsset, heldPreview, readText } from '../storage/assets.ts';
import { noPreview } from '../notify.ts';
import {
  byId, bus, markDirty, board, isDefaultTitle, itemCrop, itemRotate, itemMatte,
  setSwatchHex, baseStep, noteDisplay, childOf, childFace,
} from '../state.ts';
import { bakeDisplayFor } from '../optimize/picture.ts';
import { blobDimensions } from '../image-header.ts';
import { latticeBox } from '../geometry.ts';
import {
  describeExt, formatName, PHOTO_EXTS, AUDIO_EXTS, VIDEO_EXTS, SVG_EXTS,
} from '../import/formats.ts';
import { registerPlayer } from './audio.ts';
import { buildTransport } from './transport.ts';
import { clock } from '../media/transport.ts';
import { buildVideoPlayer, POSTER_TIME } from './video.ts';
import { rationsDecoders } from './viewport.ts';
import { embedFor, embedFloor, embedOffer } from './embed.ts';
import { bareHost, linkURL, smartLinkName } from './links.ts';
import { brandFor, siteName } from './brands.ts';
import type { Brand } from './brands.ts';
import { buildModelCard } from './model.ts';
import { buildGhostCard } from './ghosts.ts';
import { ensureDisplay, displayURLReady, bakedServes } from './display.ts';
import { landCopy } from './hires.ts';
import { meshKind } from '../mesh.ts';
import { faceName, pixelHash, TILE_SWATCHES } from '../style-tile.ts';
import { buildSpotlessCard, SPOTLESS_SIZE } from './spotless.ts';
import { drawingArt } from './drawing.ts';
import { buildTv } from './tv.ts';
import { normalizeNoteRich, applyNoteStyle, buildNoteLine, blockRuns, markLang } from './note-model.ts';
import type { NoteRichInput } from './note-model.ts';
import {
  stickerArt, DEFAULT_SHAPE, stickerShape, stickerTint,
} from '../stickers/catalogue.ts';

/** Text a card shows (readText()'s default); longer is marked clipped. */
const TEXT_PREVIEW = 20000;

/** A meta value as a string, or ''. */
const metaStr = (v: unknown): string => (typeof v === 'string' ? v : '');

/** A card's box in world units - what defaultSize() and fitToBox() answer. */
export type Size = { w: number; h: number };

/** measureSize()'s answer. `measured` is set only when the box is the file's
 *  own shape (import/drop.ts reads it). */
export type MeasuredSize = Size & { decodable: boolean; measured?: boolean; natural?: Size };

const TEXT_EXT = new Set([
  'txt', 'md', 'markdown', 'rst', 'log', 'csv', 'tsv', 'json', 'xml', 'yml', 'yaml',
  'ini', 'cfg', 'conf', 'toml', 'js', 'mjs', 'ts', 'jsx', 'tsx', 'css', 'scss',
  'html', 'htm', 'py', 'rb', 'rs', 'go', 'c', 'h', 'cpp', 'hpp', 'cs',
  'java', 'kt', 'swift', 'php', 'sh', 'bat', 'ps1', 'sql', 'srt', 'vtt', 'fountain',
  // LaTeX, which the editor previews (ui/latex-doc.ts), and the bibliography beside it.
  'tex', 'latex', 'ltx', 'bib',
]);

/** Extensions rendered as Markdown, by the viewer, the Feed and the card. */
export const MARKDOWN = new Set(['md', 'markdown', 'mdown', 'mkd']);

/** Markdown drawing, injected by main.ts (canvas/ may not import ui/). Unwired,
 *  a .md card shows its source. */
export type MarkdownRenderer = (src: string) => DocumentFragment;

let renderMd: MarkdownRenderer | null = null;

export function setMarkdownRenderer(fn: MarkdownRenderer | null | undefined) {
  renderMd = typeof fn === 'function' ? fn : null;
}

/** The one hook that reaches the network: a player card's title and cover,
 *  fetched when played (canvas/embed-meta.ts). Unwired it is a no-op. */
export type EmbedEnrich = (item: Item) => void;

export let enrichEmbedCard: EmbedEnrich = () => {};

export function setEmbedEnrich(fn: EmbedEnrich | null | undefined) {
  enrichEmbedCard = typeof fn === 'function' ? fn : () => {};
}

/** The faint provider watermark, stretched to fill on both axes (fitMark).
 *  Upper-cased here: text-transform is unreliable on SVG text. */
function providerMark(provider: string) {
  const svg = svgEl('svg', { preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  const t = svgEl('text');
  t.textContent = provider.toUpperCase();
  svg.append(t);
  // An SVG keeps an intrinsic height and sits short of `inset`, so a div is the box.
  const box = div('embed-mark');
  box.append(svg);
  fitMark(svg, t);
  return box;
}

/** The watermark as the brand's logo, stretched the same way (brands.ts mark). */
function providerLogoMark(brand: Brand) {
  const svg = svgEl('svg', { preserveAspectRatio: 'none', viewBox: '0 0 24 24', 'aria-hidden': 'true' });
  svg.append(svgEl('path', { d: brand.path, fill: 'currentColor' }));
  const box = div('embed-mark');
  box.append(svg);
  return box;
}

/** A font card's specimen, fitted with "meet" so the face is not distorted. */
function fontSpecimenMark(text: string, family: string) {
  const svg = svgEl('svg', { preserveAspectRatio: 'xMidYMid meet', 'aria-hidden': 'true' });
  const t = svgEl('text');
  t.textContent = text;
  // The family passed isFamily() before it was stored.
  if (family) t.style.fontFamily = `"${family}", system-ui, sans-serif`;
  svg.append(t);
  const box = div('font-specimen');
  box.append(svg);
  fitMark(svg, t);
  return box;
}

// Lazy and guarded: tests have no canvas.
let markCtx: CanvasRenderingContext2D | null | undefined;
function measureCtx(): CanvasRenderingContext2D | null {
  if (markCtx !== undefined) return markCtx;
  try { markCtx = document.createElement('canvas').getContext('2d'); }
  catch { markCtx = null; }
  return markCtx;
}

/**
 * Set the viewBox to the word's ink box. Width is the tighter of two readings,
 * because each is wrong in one direction: Firefox's getBBox is the advance box,
 * and canvas actualBoundingBox runs wide on a variable face (it ignores the
 * optical size). Height is the canvas cap band about the baseline at y=0.
 */
function fitOne(svg: SVGSVGElement, t: SVGTextElement) {
  const ctx = measureCtx();
  const word = t.textContent || '';
  if (!ctx || !word) return;
  let b: DOMRect;
  try { b = t.getBBox(); } catch { return; }
  if (!(b.width > 0)) return;
  const cs = getComputedStyle(t);
  if (!cs.fontSize || cs.fontSize === '0px') return;
  ctx.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const m = ctx.measureText(word);
  const left = Math.max(b.x, -m.actualBoundingBoxLeft);
  const right = Math.min(b.x + b.width, m.actualBoundingBoxRight);
  const top = -m.actualBoundingBoxAscent;
  const width = right - left;
  const height = m.actualBoundingBoxAscent + m.actualBoundingBoxDescent;
  if (width > 0 && height > 0)
    svg.setAttribute('viewBox', `${left} ${top} ${width} ${height}`);
}

function fitMark(svg: SVGSVGElement, t: SVGTextElement) {
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => fitOne(svg, t));
  else fitOne(svg, t);
  document.fonts?.ready.then(() => fitOne(svg, t)).catch(() => {});
}

/** Re-fit mounted watermarks after a look change: the display face changes and
 *  nothing rebuilds the card. */
export function refitEmbedMarks() {
  for (const box of document.querySelectorAll('.embed-mark')) {
    const svg = box.querySelector('svg');
    const t = box.querySelector('text');
    if (svg && t) fitMark(svg, t);
  }
}

/** Files that become an archive card with Unzip (import/archive.ts). */
export const ARCHIVE_EXTS = new Set(['zip', 'tar', 'tgz', 'gz', '7z', 'rar']);

/** Item type for a dropped file, MIME first, extension as fallback. */
export function classify(file: File): ItemType {
  const mime = (file.type || '').toLowerCase();
  const ext = extOf(file.name);
  if (mime.startsWith('image/') || SVG_EXTS.has(ext)) return 'image';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  // Before the text branch: .obj and .gltf often arrive as text/plain.
  if (meshKind(file.name)) return 'model';
  if (mime.startsWith('text/') || mime === 'application/json') return 'text';
  // By extension alone: archive MIMEs vary, and a .docx is a ZIP too.
  if (ARCHIVE_EXTS.has(ext)) return 'archive';
  // .jxl, .avif and others often arrive with an empty file.type.
  if (PHOTO_EXTS.has(ext)) return 'image';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (TEXT_EXT.has(ext)) return 'text';
  return 'generic';
}

/** Starting size in world units; media refine it once they load. */
export function defaultSize(type: string): Size {
  switch (type) {
    case 'image':   return { w: 256, h: 192 };
    case 'video':   return { w: 288, h: 162 };
    case 'audio':   return { w: 264, h: 157 };
    case 'text':    return { w: 300, h: 360 };
    case 'model':   return { w: 224, h: 224 };
    case 'note':    return { w: 160, h: 160 };
    // Fixed, not a share of what it lands on; above MIN_SIZE (48).
    case 'sticker': return { w: 72, h: 72 };
    // The card grid floor (CARD_FLOOR_CELLS, geometry.ts).
    case 'link':    return { w: 256, h: 128 };
    // 3:2; matches TITLE_SIZE in state.ts.
    case 'title':   return { w: 256, h: 171 };
    // Matches GHOSTS in state.ts.
    case 'ghost':   return { w: 256, h: 192 };
    case 'swatch':  return { w: 128, h: 148 };
    case 'font':    return { w: 200, h: 176 };
    case 'style-tile': return { w: 256, h: 328 };
    case 'card':    return { ...SPOTLESS_SIZE };
    // As tv.ts puts it on a board.
    case 'tv':      return { w: 256, h: 192 };
    // Room for the one button above the caption plate.
    case 'archive':
    case 'folder':  return { w: 200, h: 192 };
    default:        return { w: 200, h: 112 };
  }
}

/** A new swatch is grey: no colour chosen yet. */
export const SWATCH_DEFAULT = '#8a8a8a';

/** Write a style tile's face names; canvas/items.ts calls it again on a look
 *  change. Safe on any card. */
export function paintStyleTileFaces(root: HTMLElement): void {
  for (const face of root.querySelectorAll<HTMLElement>('.style-tile-face')) {
    const token = face.dataset.token || '';
    face.textContent = (token && faceName(token)) || 'Default';
  }
}

/** A swatch's colour as lowercase `#rrggbb` (what a colour input takes). From a
 *  .mbrd, so checked, not trusted; `#f00` is expanded. */
export function swatchHex(raw: unknown): string {
  const s = String(raw ?? '').trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return '#' + s.slice(1).replace(/./g, c => c + c);
  return SWATCH_DEFAULT;
}

/** Which of the four strokes (--daub-1 to 4, items.css) a swatch is at Softish, the
 *  same one wherever it is drawn. Ids count up (uid()), by one in a palette and by two
 *  for swatches added singly, and either way no two in a row are alike: each four
 *  starts one further on. Any other id is hashed. */
export function daubOf(id: string): number {
  const made = /^i([0-9a-z]+)-/.exec(id);
  if (made) {
    const n = parseInt(made[1], 36);
    return (n + Math.floor(n / 4)) % 4 + 1;
  }
  return ([...id].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) >>> 2) % 4 + 1;
}

/** What is written on a swatch's colour: near-black, or white on a dark one. */
export const swatchInk = (hex: string) => luminance(...parseHex(hex)) > 0.3 ? '#1b1b1b' : '#ffffff';

/**
 * A file's size, measured before it becomes an item, since arranging reserves a
 * cell per item. Undecodable files get the placeholder. `natural` is pixel
 * dimensions, which makeThumb() needs.
 */
export async function measureSize(type: string, file: File): Promise<MeasuredSize> {
  const box = defaultSize(type);
  if (type !== 'image' && type !== 'video') return { ...box, decodable: true };
  // SVG is measured from its markup: no decode bomb, and Firefox cannot decode
  // a viewBox-only SVG, which would turn it into a named card.
  if (type === 'image' && isSvgImage(file)) {
    const natural = await svgSize(file).catch(() => null);
    return natural
      ? { ...fitToBox('image', natural.w, natural.h), measured: true, decodable: true, natural }
      : { ...box, decodable: true };
  }
  try {
    const natural = type === 'image' ? await imageSize(file) : await videoSize(file);
    // Undecodable (HEIC, JXL, RAW) falls back to a named card.
    if (!natural) return { ...box, decodable: false };
    return { ...fitToBox(type, natural.w, natural.h), measured: true, decodable: true, natural };
  } catch {
    return { ...box, decodable: false };
  }
}

/**
 * w/h of the picture a photo or video card shows, crop and quarter turn
 * included, or null (canvas/picture-shape.ts keeps the card to it). Read off the
 * display copy or poster, else the file; not the thumbnail, whose rounding shows
 * as a band of paper.
 */
export async function pictureRatio(item: Item): Promise<number | null> {
  if (item.type !== 'image' && item.type !== 'video') return null;
  const video = item.type === 'video';
  const stills = video ? [metaStr(item.meta?.cover)] : [metaStr(item.meta?.display), shownHash(item)];
  let size: Size | null = null;
  for (const [i, hash] of stills.entries()) {
    // Our own display copy carries no EXIF turn, so its header is enough (no
    // decode). An original's header can be sideways.
    size = await naturalSize('image', hash, !video && i === 0);
    if (size) break;
  }
  if (!size && video) size = await naturalSize('video', item.asset?.hash);
  if (!size) return null;
  const crop = itemCrop(item);
  const ratio = crop ? (size.w * crop.w) / (size.h * crop.h) : size.w / size.h;
  const rot = itemRotate(item);
  return rot === 90 || rot === 270 ? 1 / ratio : ratio;
}

/** Pixel sizes by content id. A hash names its bytes, so an answer never goes stale. */
const naturalSizes = new Map<string, Size | null>();

/** Copies just decoded for a card about to be rebuilt (import/fill.ts). An async
 *  decode paints a frame without the picture even when the pixels are in hand. */
const inHand = new Set<string>();
export const noteDecoded = (hash: string) => { inHand.add(hash); };

/** A size somebody already knows, so that asking for it decodes nothing. */
export const noteNaturalSize = (hash: string, { w, h }: Size) => { naturalSizes.set(hash, { w, h }); };

async function naturalSize(
  type: string, hash: string | null | undefined, upright = false,
): Promise<Size | null> {
  if (!hash) return null;
  if (naturalSizes.has(hash)) return naturalSizes.get(hash) ?? null;
  const blob = getAsset(hash)?.blob;
  if (!blob) return null;
  // SAFETY: measureSize() reads the type and the bytes. Its one name read, in isSvgImage(), goes
  // through extOf(), which takes the absent name of a Blob as ''. resetSize() passes a Blob the same way.
  const size = (upright ? await blobDimensions(blob) : null)
    ?? (await measureSize(type, blob as File).catch(() => null))?.natural ?? null;
  naturalSizes.set(hash, size);
  return size;
}

/** An SVG, by MIME or by extension - the same either/or classify() uses. */
function isSvgImage(file: File): boolean {
  return (file.type || '').toLowerCase() === 'image/svg+xml'
    || SVG_EXTS.has(extOf(file.name));
}

/** An SVG's size from its root tag: numeric width/height, else the viewBox,
 *  else null. */
async function svgSize(file: File): Promise<Size | null> {
  // Slice before decoding: a 200 MB .svg would otherwise take 400 MB as text.
  const text = await file.slice(0, 4096).text();
  const tag = text.match(/<svg\b[^>]*>/i)?.[0] || '';
  const w = parseFloat(tag.match(/\bwidth\s*=\s*["']?\s*([\d.]+)\s*(?:px)?["'\s>]/i)?.[1] ?? '');
  const h = parseFloat(tag.match(/\bheight\s*=\s*["']?\s*([\d.]+)\s*(?:px)?["'\s>]/i)?.[1] ?? '');
  if (w > 0 && h > 0) return { w, h };
  const vb = tag.match(/\bviewBox\s*=\s*["']\s*[-\d.eE]+[\s,]+[-\d.eE]+[\s,]+([\d.eE]+)[\s,]+([\d.eE]+)/i);
  if (vb) {
    const vw = parseFloat(vb[1]);
    const vh = parseFloat(vb[2]);
    if (vw > 0 && vh > 0) return { w: vw, h: vh };
  }
  return null;
}

/** A type's box reshaped to an aspect ratio, keeping its area, so portrait and
 *  landscape weigh the same. import/drop.ts uses it for ffmpeg frames too. */
export function fitToBox(type: string, w: number, h: number): Size {
  const box = defaultSize(type);
  if (!(w > 0 && h > 0)) return box;
  const area = box.w * box.h;
  const ratio = w / h;
  return { w: Math.round(Math.sqrt(area * ratio)), h: Math.round(Math.sqrt(area / ratio)) };
}

async function imageSize(file: File): Promise<Size | null> {
  // createImageBitmap reports orientation-corrected dimensions.
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(file);
      const size = { w: bmp.width, h: bmp.height };
      bmp.close?.();
      return size;
    } catch { /* SVG and a few exotic formats: fall through to <img> */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return { w: img.naturalWidth, h: img.naturalHeight };
  } finally {
    URL.revokeObjectURL(url);
  }
}

function videoSize(file: File): Promise<Size | null> {
  const url = URL.createObjectURL(file);
  return new Promise(resolve => {
    const v = document.createElement('video');
    // Never let one unreadable file stall a whole drop.
    const done = (size: Size | null) => { clearTimeout(timer); v.removeAttribute('src'); URL.revokeObjectURL(url); resolve(size); };
    const timer = setTimeout(() => done(null), 2000);
    v.preload = 'metadata';
    v.muted = true;
    v.addEventListener('loadedmetadata', () => done(v.videoWidth ? { w: v.videoWidth, h: v.videoHeight } : null), { once: true });
    v.addEventListener('error', () => done(null), { once: true });
    v.src = url;
  });
}

/** Build the inner DOM for an item. Async content fills itself in afterwards. */
export function buildContent(item: Item) {
  const fn = RENDERERS[item.type] || RENDERERS.generic;
  const content = fn(item);
  // A chosen cover goes on any `.card`; image and video return fragments (they
  // are the picture).
  const cover = coverEl(item);
  if (cover && 'classList' in content && content.classList.contains('card')) {
    content.classList.add('has-cover');
    content.prepend(cover);
  }
  return content;
}

/** The item's cover (setItemCover(), state.ts), or null if unknown: an <img>
 *  with no src would draw a broken icon. */
function coverEl(item: Item) {
  const cover = metaStr(item.meta?.cover);
  const url = cover ? assetURL(cover) : null;
  if (!url) return null;
  const img = document.createElement('img');
  img.className = 'card-cover';
  // Decorative: the card's name is beside it.
  img.alt = '';
  img.decoding = 'async';
  img.draggable = false;
  img.src = url;
  return img;
}

/**
 * Say on the card that this engine cannot play it, keeping poster, cover, name
 * and duration. The element's error decides, not a support table. Only codes 3
 * and 4: an abort or a network error is a different fault.
 */
function markUnplayable(media: HTMLMediaElement, item: Item) {
  const code = media.error?.code || 0;
  // 3 is MEDIA_ERR_DECODE, 4 is MEDIA_ERR_SRC_NOT_SUPPORTED.
  if (code !== 3 && code !== 4) return;
  const host = media.closest<HTMLElement>('.item');
  const body = media.parentElement;
  if (!host || !body || body.querySelector('.media-dead')) return;
  host.classList.add('is-unplayable');
  const note = document.createElement('div');
  note.className = 'media-dead';
  const ext = (metaStr(item.meta?.ext) || extOf(item.name) || '').replace(/^\./, '');
  // Duration from the container header (import/containers.ts).
  const secs = item.meta?.duration;
  const words = ext ? `This browser cannot play ${ext.toUpperCase()}` : 'This browser cannot play this file';
  note.textContent = typeof secs === 'number' && secs > 0
    ? `${words} · ${clock(secs)}`
    : words;
  // Appended last: items.css needs `video + .still` adjacent.
  body.append(note);
}

/** Pictures whose card was thrown away. See releaseImages(). */
const released = new WeakSet<HTMLImageElement>();

/** Take discarded pictures off their sources for good: Chromium never frees an
 *  <img> whose src is set after it left the document. */
export function releaseImages(root: Element): void {
  for (const im of root.querySelectorAll('img')) {
    im.removeAttribute('src');
    released.add(im);
  }
}

/** A display copy (or the original) arriving late. An unmounted card with no
 *  src, or one landing (landRead(), items.ts), takes it; a released one never. */
export function landDisplay(img: HTMLImageElement, src: string | null): void {
  if (!src || released.has(img)) return;
  if (img.isConnected || !img.src || img.closest('[data-landing]')) landCopy(img, src);
}

/** The blurred copy behind a letterboxed picture (.pic-well, items.css); hidden,
 *  its background is never fetched. */
function picWell() {
  const el = document.createElement('span');
  el.className = 'pic-well';
  const haze = document.createElement('span');
  el.append(haze);
  return {
    el,
    paint: (url: string) => { if (url) haze.style.setProperty('--pic-bg', `url(${JSON.stringify(url)})`); },
  };
}

const RENDERERS = {
  image(item: Item) {
    const img = document.createElement('img');
    img.alt = item.name || '';
    img.decoding = 'async';
    img.draggable = false;
    img.addEventListener('load', () => adoptAspect(item, img.naturalWidth, img.naturalHeight), { once: true });
    // Drawn from a bounded display copy (canvas/display.ts): a whole board of
    // full-resolution decodes crashes Safari on a phone. Animated and vector
    // pictures keep the original. shownHash() picks the camera preview for
    // formats the browser cannot decode.
    const hash = shownHash(item);
    // Not read yet: the camera's small copy, never the original (a decode per
    // card of a dropped folder). Built again by import/fill.ts.
    const soon = heldPreview(hash);
    if (soon !== null) {
      const early = picWell();
      // Small, so decode it in the same frame: never a white card.
      if (soon) { img.decoding = 'sync'; img.src = soon; early.paint(soon); }
      else img.alt = '';
      // Kept up until the next picture loads: landRead() in items.ts.
      img.dataset.unread = '';
      const pair = document.createDocumentFragment();
      pair.append(early.el, img);
      return pair;
    }
    const vector = (getAsset(hash)?.mime || '').toLowerCase().includes('svg');
    // Crop, quarter turn and background removal are baked into the display copy
    // (canvas/display.ts), so nothing below deals with them.
    const crop = itemCrop(item);
    const rot = itemRotate(item);
    const matte = itemMatte(item);
    // An edited card may show only its copy: thumbnail and original are the
    // untouched file.
    const edited = !!(crop || rot || matte);
    // A copy that will not load falls back to the original, and only then warns.
    img.addEventListener('error', () => {
      const raw = hash ? assetURL(hash) : null;
      if (raw && img.src !== raw) { img.src = raw; return; }
      noPreview('card', 'this browser would not draw the picture');
    });
    if (hash && !isAnimated(item) && !vector) {
      // canvas/hires.ts swaps in the original past ~1024px, plain cards only.
      if (!edited) img.dataset.hiresHash = hash;
      // The copy carried in the .mbrd (meta.display) is uncropped, so plain
      // cards only, while the sharpness dial asks no more than it holds.
      const useBaked = !edited && bakedServes();
      // One just decoded for this card is shown whatever the dial asks.
      const own = metaStr(item.meta?.display);
      const decoded = !edited && !!own && inHand.delete(own);
      const displayHash = useBaked || decoded ? own : '';
      const baked = displayHash ? assetURL(displayHash) : null;
      const ready = displayURLReady(hash, crop, rot, matte);
      if (baked) {
        if (decoded) img.decoding = 'sync';
        img.src = baked;
      } else if (ready) {
        img.src = ready;
      } else {
        const thumbHash = metaStr(item.meta?.thumb);
        const thumb = thumbHash && assetURL(thumbHash);
        // Never on an edited card: the thumbnail is the unedited frame.
        if (thumb && !edited) img.src = thumb;
        // A copy that cannot be made falls back to the original, or the card
        // has no src at all.
        const done = (src: string | null) => landDisplay(img, src);
        if (!useBaked) {
          // A plain card offers its baked copy rather than make a sharper one
          // every session.
          const spare = edited ? '' : metaStr(item.meta?.display);
          ensureDisplay(hash, crop, rot, matte, spare).then(u => done(u || assetURL(hash)));
        } else {
          // Nothing baked (old board): one decode shows the copy and records it as
          // meta.display (noteDisplay does not dirty the board).
          bakeDisplayFor(hash).then(dhash => {
            if (dhash) noteDisplay(item.id, dhash);
            done((dhash && assetURL(dhash)) || assetURL(hash));
          });
        }
      }
    } else {
      const url = hash && assetURL(hash);
      if (url) img.src = url;
    }

    // A twin <img class="still"> that CSS shows instead when zoomed out
    // (`img:has(+ .still.is-ready)`, items.css; no twin, no swap). An
    // animation's is shot live by canvas/stills.ts; a photo's is its import
    // thumbnail (thumbFor(), import/drop.ts), never on an edited card, where it
    // would show the unedited frame.
    const animated = isAnimated(item);
    const thumbHash = metaStr(item.meta?.thumb);
    const thumb = !animated && !edited && thumbHash && assetURL(thumbHash);
    // Letterbox blur from the thumbnail, else from whatever loads first.
    const well = picWell();
    if (thumb) well.paint(thumb);
    else img.addEventListener('load', () => well.paint(img.currentSrc), { once: true });
    if (!animated && !thumb) {
      const pair = document.createDocumentFragment();
      pair.append(well.el, img);
      return pair;
    }

    if (animated) img.dataset.gif = '';
    const still = document.createElement('img');
    still.className = 'still';
    still.alt = '';
    // Sync: decoded later, the card is white for the swap frame.
    still.decoding = 'sync';
    still.draggable = false;
    // is-ready is set on load: swapping before the decode shows a blank square.
    if (thumb) {
      // Photos swap on their own rung (is-thumbs), not the GIFs'.
      still.dataset.thumb = '';
      still.addEventListener('load', () => still.classList.add('is-ready'), { once: true });
      still.src = thumb;
    }
    const pair = document.createDocumentFragment();
    pair.append(well.el, img, still);
    return pair;
  },

  /** A video with the board's transport (canvas/video.ts). Not muted or looping:
   *  playback starts from a click and a clip has sound. */
  video(item: Item) {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.playsInline = true;
    v.draggable = false;
    v.addEventListener('loadedmetadata', () => adoptAspect(item, v.videoWidth, v.videoHeight), { once: true });
    // Not once: a parked clip (iOS) fails on first tap; markUnplayable() is
    // idempotent.
    v.addEventListener('error', () => markUnplayable(v, item));
    // The poster frame from import. `poster` and `shot` are older boards' keys
    // (thumbSource(), optimize/optimize.ts); the thumbnail is the last resort.
    const posterHash = ['cover', 'poster', 'shot', 'thumb']
      .map(key => metaStr(item.meta?.[key]))
      .find(hash => hash && getAsset(hash));
    const poster = posterHash ? assetURL(posterHash) : null;
    if (poster) v.poster = poster;
    const url = item.asset?.hash ? assetURL(item.asset.hash) : null;
    if (rationsDecoders()) {
      // iOS rations video decoders, and a <video> with a src holds one: a board
      // of parked clips crashes the tab. The source is attached on first play
      // (buildVideoPlayer). rationsDecoders(), not onTouch(): an iPad with a
      // keyboard is not coarse.
      v.preload = 'none';
      if (url) v.dataset.src = url;
    } else {
      v.preload = 'metadata';
      // #t= pulls a frame as the poster. Firefox ignores media fragments, so the
      // same is asked as a seek. Either way a parked clip sits at POSTER_TIME,
      // which canvas/items.ts relies on to tell it from a played one.
      if (url) {
        v.src = url + '#t=' + POSTER_TIME;
        v.addEventListener('loadedmetadata', () => {
          if (v.currentTime === 0 && v.duration > POSTER_TIME) v.currentTime = POSTER_TIME;
        }, { once: true });
      }
    }
    // The same zoomed-out twin a photo has (items.css; not while playing).
    const twinHash = metaStr(item.meta?.thumb);
    const twinURL = twinHash && getAsset(twinHash) ? assetURL(twinHash) : null;
    let still: HTMLImageElement | null = null;
    if (twinURL) {
      still = document.createElement('img');
      still.className = 'still';
      still.alt = '';
      still.decoding = 'sync';   // see the picture's
      still.draggable = false;
      still.addEventListener('load', () => still?.classList.add('is-ready'), { once: true });
      still.src = twinURL;
    }

    // The twin goes right after the <video>: CSS pairs them with `+`.
    const pair = document.createDocumentFragment();
    const well = picWell();
    if (twinURL || poster) well.paint((twinURL || poster)!);
    pair.append(well.el, v);
    if (still) pair.append(still);
    pair.append(buildVideoPlayer(item, v));
    return pair;
  },

  /** The board's own player over a hidden <audio> (canvas/audio.ts). */
  audio(item: Item) {
    const card = cardShell(item, 'audio');
    card.classList.add('card-audio');

    const sound = document.createElement('audio');
    const url = item.asset?.hash ? assetURL(item.asset.hash) : null;
    // Parked like video; startCurrent() in canvas/playlist-queue.ts attaches the
    // source.
    if (rationsDecoders()) {
      sound.preload = 'none';
      if (url) sound.dataset.src = url;
    } else {
      sound.preload = 'metadata';
      if (url) sound.src = url;
    }
    registerPlayer(sound, item);
    sound.addEventListener('error', () => markUnplayable(sound, item));

    card.append(buildTransport(item, sound), sound);
    return card;
  },

  /** A note's styled lines: meta.rich, or meta.text parsed back for old notes
   *  (normalizeNoteRich()). canvas/notes.ts writes both halves. */
  note(item: Item) {
    const card = document.createElement('div');
    card.className = 'card';
    const rawRich = item.meta.rich;
    // SAFETY: the typeof check below guards it, and normalizeNoteRich() validates
    // block by block, reading malformed like null.
    const rich = normalizeNoteRich(
      rawRich && typeof rawRich === 'object' ? rawRich as NoteRichInput : null, item.meta.text);
    const wrap = document.createElement('div');
    wrap.className = 'note-rich';
    applyNoteStyle(wrap, rich);
    for (const block of rich.blocks) wrap.append(buildNoteLine(blockRuns(block, rich), block.align));
    card.append(wrap);
    return card;
  },

  /** A link card. Nothing is fetched (no title, favicon or preview): the board is
   *  local-first, and a request would tell the site it is linked. The address
   *  shown comes from the URL only, so a name cannot hide where it goes. */
  link(item: Item) {
    const card = document.createElement('div');
    card.className = 'card card-link';

    // Validated every render: a .mbrd can be hand-edited, and this string
    // becomes an href. A failing URL renders as inert text.
    const u = linkURL(item.meta.url);

    // A player link carries no anchor (the player has its own), which leaves the
    // whole card draggable: input.ts steps around an <a>.
    const spec = u && embedFor(u);
    if (spec) {
      card.classList.add('card-embed');
      card.dataset.provider = spec.provider;
      card.append(providerMark(spec.provider));
      // The title doubles as the drag handle once the frame eats the pointer
      // (embed.ts keeps this element on open).
      const title = document.createElement('div');
      title.className = 'embed-title';
      title.textContent = embedTitle(item, u, spec.provider);
      // Title and cover are fetched on the first press, never on display.
      card.append(title, embedOffer(item, spec, card, () => enrichEmbedCard(item)));
      return card;
    }

    // A plain link: a watermark and a chip that is the link. Marks are bundled
    // (canvas/brands.ts), never fetched favicons.
    if (u) {
      const brand = brandFor(u);
      card.classList.add('card-embed');
      card.dataset.provider = 'link';
      // A one-letter brand like X uses its logo as the watermark.
      const mark = brand?.mark
        ? providerLogoMark(brand)
        : providerMark(brand?.label ?? siteName(u));
      card.append(mark, linkChip(item, u));
      return card;
    }

    // No valid URL: inert text.
    const icon = document.createElement('div');
    icon.className = 'card-icon';
    icon.textContent = 'link';
    const name = document.createElement('div');
    name.className = 'card-name';
    name.textContent = item.name || metaStr(item.meta.url) || 'link';
    card.append(icon, name);
    return card;
  },

  /** A text file's first TEXT_PREVIEW bytes; .md (by extension) as prose. */
  text(item: Item) {
    const card = document.createElement('div');
    card.className = 'card';

    const name = document.createElement('div');
    name.className = 'card-name';
    name.textContent = baseName(item.name) || item.name || 'untitled';

    // Captured once: the element is built for this answer.
    const md = MARKDOWN.has(metaStr(item.meta.ext)) ? renderMd : null;

    // textContent, never innerHTML: .html lands here. ui/markdown.ts builds its
    // tree without innerHTML too.
    const body = document.createElement(md ? 'div' : 'pre');
    body.className = md ? 'card-md' : 'card-text';

    card.append(name, body);

    const hash = item.asset?.hash;
    if (!hash) return card;

    readText(hash, TEXT_PREVIEW).then(text => {
      // The card may have been culled meanwhile.
      if (!card.closest('.item')) return;
      if (md) body.append(md(text));
      else body.textContent = text;
      // Compare the file size, not text.length: the slice is in bytes.
      if ((getAsset(hash)?.blob.size ?? 0) > TEXT_PREVIEW) {
        const more = document.createElement('div');
        more.className = 'card-meta';
        more.textContent = `first ${formatBytes(TEXT_PREVIEW)} shown`;
        card.append(more);
      }
    }).catch(() => { body.textContent = ''; });

    return card;
  },

  model(item: Item) {
    return buildModelCard(item);
  },

  /** The Desktop title card: no `.card` shell; ui/mobile-header.ts paints its
   *  type, as it does the Mobile masthead. */
  title(_item: Item) {
    const card = document.createElement('div');
    card.className = 'title-card';
    const name = document.createElement('div');
    name.className = 'title-name';
    name.textContent = board.title;
    markLang(name, board.title);
    // Here, so a rebuilt card stays grey when unnamed.
    name.classList.toggle('is-untitled', isDefaultTitle(board.title));
    card.append(name);
    return card;
  },

  ghost: buildGhostCard,

  /**
   * A colour and its number. The well is a real <input type=color>, for the
   * keyboard: a press anywhere drags the card. `input` only repaints; only
   * `change` writes, or one pick would be a hundred undo steps.
   */
  swatch(item: Item) {
    const card = document.createElement('div');
    card.className = 'card swatch-card';
    card.dataset.daub = String(daubOf(item.id));
    const hex = swatchHex(item.meta?.hex);
    const paint = div('swatch-paint');
    const tag = div('swatch-tag');

    const well = document.createElement('input');
    well.type = 'color';
    well.className = 'swatch-well';
    well.value = hex;
    well.setAttribute('aria-label', 'Swatch colour');

    const code = document.createElement('div');
    code.className = 'swatch-hex';
    // Shown only in colourblind mode (ui/colour-vision.ts).
    const says = document.createElement('div');
    says.className = 'swatch-says';

    const show = (value: string) => {
      // A property, so items.css decides how each tier draws it.
      card.style.setProperty('--swatch', value);
      card.style.setProperty('--on-swatch', swatchInk(value));
      // In pairs, which Harsh sets one under another.
      code.replaceChildren(...value.toUpperCase().match(/#|../g)!.map(part => {
        const span = document.createElement('span');
        span.textContent = part;
        return span;
      }));
      says.textContent = colourName(oklch(...parseHex(value)));
    };
    show(hex);

    well.addEventListener('input', () => show(swatchHex(well.value)));
    well.addEventListener('change', () => setSwatchHex(item.id, well.value));

    tag.append(code, says, well);
    card.append(paint, tag);
    return card;
  },

  /** A font's specimen. asset.family is the name ui/fonts.ts registered, so the
   *  cascade resolves it when the face loads. */
  font(item: Item) {
    const card = document.createElement('div');
    card.className = 'card font-card';
    const family = fontFamilyOf(item);
    const custom = metaStr(item.meta?.text);
    // Double-click edits it (canvas/input.ts).
    const specimenText = custom || family || titleOf(item);

    card.append(fontSpecimenMark(specimenText, family));

    // Not a .card-name: it follows asset.family, not the editable title.
    if (custom && family) {
      const name = document.createElement('div');
      name.className = 'font-name';
      name.textContent = family;
      card.append(name);
    }
    return card;
  },

  /**
   * The board's look as a card. Swatches hold `var(--token)`, so they follow the
   * palette with no listener; items.ts rewrites the face names. The pictures are
   * recorded in meta.shots when the card is made; a gone one drops out.
   */
  'style-tile'(item: Item) {
    const card = document.createElement('div');
    card.className = 'card style-tile-card';

    const strip = document.createElement('div');
    strip.className = 'style-tile-strip';
    const shots = Array.isArray(item.meta?.shots) ? item.meta.shots : [];
    for (const id of shots) {
      const picture = typeof id === 'string' ? byId(id) : null;
      const hash = picture ? pixelHash(picture) : null;
      const url = hash ? assetURL(hash) : null;
      if (!url) continue;
      const shot = document.createElement('div');
      shot.className = 'style-tile-shot';
      shot.style.setProperty('--shot', `url("${url}")`);
      strip.append(shot);
    }

    // Buttons, so a press never drags; items.ts shows the hex and copies it.
    const band = document.createElement('div');
    band.className = 'style-tile-swatches';
    for (const { token, name } of TILE_SWATCHES) {
      const swatch = document.createElement('button');
      swatch.type = 'button';
      swatch.className = 'style-tile-swatch';
      swatch.dataset.token = token;
      swatch.setAttribute('aria-label', `Copy the ${name} colour`);
      const chip = document.createElement('span');
      chip.className = 'style-tile-chip';
      // A reference, not the value, so it re-resolves on paint.
      chip.style.setProperty('--chip', `var(${token})`);
      const label = document.createElement('span');
      label.className = 'style-tile-name';
      label.textContent = name;
      // Filled on hover, from the token as it is then.
      const hex = document.createElement('span');
      hex.className = 'style-tile-hex';
      swatch.append(chip, label, hex);
      band.append(swatch);
    }

    const type = document.createElement('div');
    type.className = 'style-tile-type';
    for (const token of ['--font-display', '--font-body']) {
      const face = document.createElement('div');
      face.className = 'style-tile-face';
      face.dataset.token = token;
      face.style.setProperty('--face', `var(${token})`);
      type.append(face);
    }

    card.append(strip, band, type);
    paintStyleTileFaces(card);
    return card;
  },

  card: buildSpotlessCard,

  tv: buildTv,

  /**
   * A sticker: one shape, no `.card` (so no cover). The shape goes into a
   * <use href> from an editable .mbrd, and an unknown id draws nothing, so it
   * falls back to the default shape. items.css reads the tint off the artwork.
   */
  sticker(item: Item) {
    const shape = stickerShape(item.meta?.shape) ? item.meta.shape : DEFAULT_SHAPE;
    const svg = stickerArt(String(shape));
    svg.dataset.tint = String(stickerTint(item.meta?.tint, shape));
    return svg;
  },

  /** A fence is empty: its name is the ordinary .item-bar, and only that takes
   *  presses (items.css), so dragging inside a region still pans. */
  fence(_item: Item) {
    const card = document.createElement('div');
    card.className = 'card fence-card';
    return card;
  },

  /** A tombstone for a file the emptied bin destroyed (emptyTrash(), trash.ts):
   *  history replays it. All it prints is meta.gone; no asset to ask. */
  gone(item: Item) {
    const card = document.createElement('div');
    card.className = 'card gone-card';
    card.append(binArt());

    const kicker = document.createElement('div');
    kicker.className = 'card-icon';
    const raw = item.meta?.gone;
    const gone: Record<string, unknown> = isRecord(raw) ? raw : {};
    const kind = metaStr(gone.type);
    // For 'generic', name the format by extension where known.
    const word = !kind || kind === 'generic'
      ? formatName(gone.ext) || 'file'
      : kind;
    kicker.textContent = `Deleted ${word}`;

    const name = document.createElement('div');
    name.className = 'card-name';
    name.textContent = titleOf(item);

    const meta = document.createElement('div');
    meta.className = 'card-meta';
    const ext = metaStr(gone.ext).replace(/^\./, '');
    const bytes = Number(gone.bytes);
    // cardShell()'s order. Size 0 means already missing, so print nothing.
    meta.textContent = [bytes > 0 && formatBytes(bytes), ext && ext.toUpperCase()]
      .filter(Boolean).join(' · ');

    card.append(kicker, name, meta);
    return card;
  },

  /** The pen's strokes (canvas/drawing.ts). Never from a file. */
  drawing(item: Item) {
    return drawingArt(item);
  },

  /** A board inside this one: its last picture and name, else its card count. */
  board(item: Item) {
    const card = document.createElement('div');
    card.className = 'card board-card';
    const face = childFace(childOf(item));
    const peek = document.createElement('div');
    peek.className = 'board-peek';
    if (face?.thumb) {
      // A background, so items.css's `.item-body img` rules do not reach it. A
      // data: URL checked as WebP or JPEG on read (storage/mbrd.ts).
      peek.classList.add('has-picture');
      peek.style.backgroundImage = `url("${face.thumb}")`;
    } else {
      peek.textContent = !face ? 'This board is missing from the file'
        : face.count ? `${face.count} card${face.count === 1 ? '' : 's'}` : 'Empty';
    }
    const name = document.createElement('div');
    name.className = 'card-name';
    name.textContent = item.name || 'Untitled board';
    card.append(peek, name);
    return card;
  },

  generic(item: Item) {
    const card = cardShell(item, extOf(item.name) || 'file');
    // Retry re-reads a picture the importer could not draw.
    if (isRetryable(item)) card.append(cardButton(item, 'card-retry', 'i-reload', 'Retry'));
    return card;
  },

  /** An archive: Unzip (import/unpack.ts). */
  archive(item: Item) {
    return packCard(item, 'archive', 'Unzip', null);
  },

  /** A folder: file count and Open. */
  folder(item: Item) {
    const count = Number(item.meta?.count) || 0;
    return packCard(item, 'folder', 'Open', count ? `${count} file${count === 1 ? '' : 's'}` : '');
  },
};

/** An archive's or folder's card, with one button (pressed by delegation in
 *  items.ts and ui/feed.ts). `foot` replaces the size line. */
const UNPACK = { icon: 'i-arrow-up' };

function packCard(item: Item, kind: string, verb: string, foot: string | null) {
  const card = cardShell(item, kind);
  // Folder back and front under the lettering (cards.css).
  card.classList.add('pack-card', `pack-${kind}`);
  const back = document.createElement('div');
  back.className = 'pack-back';
  const front = document.createElement('div');
  front.className = 'pack-front';
  card.prepend(back, front);
  if (foot !== null) {
    const meta = card.querySelector('.card-meta');
    if (meta) meta.textContent = foot;
  }
  card.append(cardButton(item, 'card-unpack', UNPACK.icon, verb));
  return card;
}

/** The pill under a card's name: Unzip, Open, Retry. Pressed by delegation. */
function cardButton(item: Item, cls: string, glyph: string, verb: string) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = cls;
  button.setAttribute('aria-label', `${verb} ${titleOf(item)}`);
  const word = document.createElement('span');
  word.textContent = verb;
  button.append(icon(glyph), word);
  return button;
}

/** A named card whose file is a picture, by the import's own classify(). */
export function isRetryable(item: Pick<Item, 'type' | 'name' | 'meta'>): boolean {
  if (item.type !== 'generic') return false;
  const ext = (metaStr(item.meta?.ext) || extOf(item.name || '')).replace(/^\./, '');
  return !!ext && classify(new File([], `x.${ext}`, { type: metaStr(item.meta?.mime) })) === 'image';
}

/** A tipped bin, the tombstone's picture (not an icon). Coloured by items.css. */
function binArt() {
  const svg = svgEl('svg', { class: 'gone-bin', viewBox: '0 0 24 24', 'aria-hidden': 'true' });
  svg.append(
    svgEl('path', { d: 'M6.3 9.4h11.4l-1 11.1a2.1 2.1 0 0 1-2.1 1.9H9.4a2.1 2.1 0 0 1-2.1-1.9z', class: 'gone-body' }),
    svgEl('path', { d: 'M3.9 7.4 19.3 4.3l.5 2.4L4.4 9.8z', class: 'gone-lid' }),
    svgEl('path', { d: 'M9.6 5.6 9.2 3.5a1.1 1.1 0 0 1 .9-1.3l3-.6a1.1 1.1 0 0 1 1.3.9l.4 2.1', class: 'gone-grip' }),
    svgEl('path', { d: 'M10.4 12.6v6.1M13.6 12.6v6.1', class: 'gone-ribs' }),
  );
  return svg;
}

/** For tests/renderers.test.js: a type without a renderer is silently generic. */
export const hasRenderer = (type: string) => hasOwn(RENDERERS, type);

/** The item a URL becomes (paste, or a note holding only an address). meta.url
 *  is the parser's serialisation, not the typed text. */
export function linkDraft(u: URL) {
  const size = defaultSize('link');
  // A player lands at its open size (embedFloor), per axis.
  const spec = embedFor(u);
  if (spec) {
    const floor = embedFloor(spec);
    return {
      type: 'link', name: bareHost(u), meta: { url: u.href },
      w: Math.max(size.w, floor.w), h: Math.max(size.h, floor.h),
    };
  }
  return { type: 'link', name: smartLinkName(u), w: size.w, h: size.h, meta: { url: u.href } };
}

/** A player card's top line: the fetched title, then the name, then the site. */
function embedTitle(item: Item, u: URL, provider: string): string {
  return metaStr(item.meta?.title) || item.name || bareHost(u) || provider;
}

/** Rename inside a body that rebuild() keeps (a playing clip or open player). */
export function retitleContent(root: Element, item: Item): void {
  const name = root.querySelector(':scope > .card-audio > .card-name');
  if (name) name.textContent = titleOf(item);
  const top = root.querySelector(':scope > .card-embed > .embed-title');
  const u = top ? linkURL(item.meta?.url) : null;
  const spec = u && embedFor(u);
  if (top && u && spec) top.textContent = embedTitle(item, u, spec.provider);
}


/** The chip on a plain link card: mark and address as one <a>, shaped like
 *  embed.ts's offerButton. The text is a .card-name span so rename leaves the
 *  mark. A click while editing, or a double click, must not navigate. */
function linkChip(item: Item, u: URL): HTMLAnchorElement {
  const a = document.createElement('a');
  a.className = 'embed-go';
  a.dataset.provider = 'link';
  // Properties on a real element, after linkURL()'s scheme check; never markup.
  a.href = u.href;
  a.target = '_blank';
  // noopener stops the page steering the board; noreferrer hides its address.
  a.rel = 'noopener noreferrer';
  a.draggable = false;
  a.title = u.href;
  const span = document.createElement('span');
  span.className = 'card-name';
  span.textContent = item.name || smartLinkName(u);
  a.append(linkGlyph(u), span);
  a.addEventListener('click', (e: MouseEvent) => {
    if (e.detail > 1 || a.closest('.is-editing')) e.preventDefault();
  });
  return a;
}

/** A known site's logo (brands.ts), or a globe. The Feed draws the same. */
export function linkGlyph(u: URL): SVGSVGElement {
  const brand = brandFor(u);
  const svg = svgEl('svg', { class: 'embed-brand', viewBox: '0 0 24 24', 'aria-hidden': 'true' });
  if (brand) {
    svg.append(svgEl('path', { d: brand.path, fill: brand.color || 'currentColor' }));
    return svg;
  }
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.append(
    svgEl('circle', { cx: 12, cy: 12, r: 9 }),
    svgEl('path', { d: 'M3 12h18' }),
    svgEl('ellipse', { cx: 12, cy: 12, rx: 4, ry: 9 }),
  );
  return svg;
}

/** GIF or APNG. An animated WebP cannot be told apart without parsing it. */
function isAnimated(item: Item) {
  const mime = metaStr(item.meta?.mime).toLowerCase();
  const ext = (metaStr(item.meta?.ext) || extOf(item.name) || '').toLowerCase();
  return mime === 'image/gif' || mime === 'image/apng' || ext === 'gif' || ext === 'apng';
}

/** A card's title: the stem, with separators trimmed off both ends only. */
function titleOf(item: Item) {
  const stem = baseName(item.name) || item.name || '';
  return stem.replace(/^[\s._-]+|[\s._-]+$/g, '') || stem || 'untitled';
}

/** A font card's registered family, or ''. */
export function fontFamilyOf(item: Item): string {
  const asset = item.asset;
  if (asset && 'family' in asset && typeof asset.family === 'string') return asset.family;
  return '';
}

/** Kind, name and format/size: the head of every non-visual card. */
function cardShell(item: Item, kind: string) {
  const card = document.createElement('div');
  card.className = 'card';

  const icon = document.createElement('div');
  icon.className = 'card-icon';
  icon.textContent = kind;

  const name = document.createElement('div');
  name.className = 'card-name';
  name.textContent = titleOf(item);

  const meta = document.createElement('div');
  meta.className = 'card-meta';
  const asset = item.asset && getAsset(item.asset.hash);
  // The extension (the kind is already on the card), else the family, else MIME.
  const ext = (metaStr(item.meta.ext) || extOf(item.name) || '').replace(/^\./, '');
  const known = describeExt(ext);
  const what = ext ? ext.toUpperCase() : (known ? known.label : item.meta.mime);
  meta.textContent = [asset && formatBytes(asset.size), what].filter(Boolean).join(' · ');

  card.append(icon, name, meta);
  return card;
}

/** Once, on first load, take the media's aspect at the same area (not undoable).
 *  The long side is capped at the placeholder's, so a panorama cannot grow past
 *  the cell the arrangement reserved. */
function adoptAspect(item: Item, nw: number, nh: number) {
  if (!nw || !nh) return;
  const live = byId(item.id);
  if (!live || live.meta.sized) return;
  live.meta.sized = true;

  const ratio = nw / nh;
  const area = live.w * live.h;
  const cap = Math.max(live.w, live.h);
  let w = Math.sqrt(area * ratio);
  let h = Math.sqrt(area / ratio);
  const over = Math.max(w, h) / cap;
  if (over > 1) { w /= over; h /= over; }

  // Keep a snapped board on the lattice.
  if (board.settings.snap) {
    const box = latticeBox({ x: live.x, y: live.y, w, h }, baseStep());
    w = box.w; h = box.h;
  }

  live.w = Math.round(w);
  live.h = Math.round(h);
  bus.emit('geom', [live.id]);
  markDirty();
}

/** Object-fit. Off the grid (and on the Feed) a card is its picture's shape, so
 *  cover hides a pixel of rounding instead of showing paper. On the grid:
 *  meta.fit, else board.mediaFit. Non-media is contained. */
export function fitMode(item: Item) {
  if (item.type !== 'image' && item.type !== 'video') return 'contain';
  if (!board.settings.snap || board.layoutMode === 'mobile') return 'cover';
  const own = item.meta?.fit;
  if (own === 'cover' || own === 'contain') return own;
  return board.mediaFit === 'contain' ? 'contain' : 'cover';
}
