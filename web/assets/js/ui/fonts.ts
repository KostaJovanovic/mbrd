// Custom fonts that travel inside the .mbrd. Dropped .woff2 files become menu
// entries, stored as hashed assets. Family name is rebuilt from filename (never
// taken raw — it lands in a CSS declaration). Registration is undone on board
// switch because document.fonts is per-document, not per-board.

import { board, bus, setSetting } from '../state.ts';
import { addFile, assetURL } from '../storage/assets.ts';
import { icon, isFamily, makeEl } from '../util.ts';
import { toast } from '../notify.ts';
import { reportCaught } from '../errors.ts';
import { allow, fileKey, mb } from '../consent.ts';
import { addFontCard } from '../import/drop.ts';
import { PLAYFAIR_STACK, FRAUNCES_STACK } from '../layout-settings.ts';
import { MAX_FONTS, MAX_FONT_AXES } from '../board-schema.ts';
import type { FontAxis, FontSpec } from '../board-model.ts';
import type { Viewport } from '../canvas/viewport.ts';
import type { MenuEntry } from './menu.ts';

// Set by initFonts(), so a dropped face can land a specimen card at view centre.
let vp: Viewport | null = null;

/**
 * A ceiling per face and per board. 4MB passes any reasonable woff2; a 200MB CJK
 * .ttf would otherwise be packed into every save without anyone being told, so it
 * asks. Eight faces is a cap on menu space.
 */
const MAX_BYTES = 4 * 1024 * 1024;

/**
 * hash -> { face, family }. Family is kept, since `face.family` returns the CSS
 * serialisation, quoted when it has a space.
 */
const live = new Map<string, { face: FontFace, family: string }>();

/**
 * One face the font menus offer: what to call it, what the masthead stores, the
 * stack to set it in (what a look stores) - and, for the bundled ones that state
 * them, an opening size and the axes its own file declares.
 */
type HeaderFace = {
  label: string,
  value: string,
  stack: string,
  size?: number,
  axes?: FontAxis[],
};

// Every stack ships or is a system face (offline-first), and travels in the .mbrd: under 160 chars.
const BUILTIN_HEADER_FACES: HeaderFace[] = [
  { label: 'Default', value: '', stack: '' },
  // The bundled serifs go before the system ones: headerFontAxes() takes the first
  // name it finds in a stack, and Vollkorn's own ends in Iowan Old Style.
  {
    label: 'Vollkorn',
    value: 'Vollkorn',
    stack: '"Vollkorn", Georgia, serif',
    axes: [{ tag: 'wght', min: 400, default: 700, max: 900 }],
  },
  {
    label: 'Source Serif 4',
    value: 'Source Serif 4',
    stack: '"Source Serif 4", Georgia, serif',
    axes: [
      { tag: 'wght', min: 200, default: 700, max: 900 },
      { tag: 'opsz', min: 8, default: 60, max: 60 },
    ],
  },
  {
    label: 'Playfair',
    value: 'Playfair',
    stack: PLAYFAIR_STACK,
        // Its own opening size (not a floor): a Didone reads smaller at the same %.
    size: 15,
        // The shipped subset's fvar verbatim, opsz to 1200. wdth's default is 100,
        // not the file's 112.5, so opening the panel doesn't move the masthead.
    axes: [
      { tag: 'wght', min: 300, default: 700, max: 900 },
      { tag: 'wdth', min: 87.5, default: 100, max: 112.5 },
      { tag: 'opsz', min: 5, default: 72, max: 1200 },
    ],
  },
  {
    label: 'Fraunces',
    value: 'Fraunces',
    stack: FRAUNCES_STACK,
        // `default` is the masthead's opening position, not the fvar default
        // (opsz 9, wght 900). min/max are the file's.
    axes: [
      { tag: 'wght', min: 100, default: 700, max: 900 },
      { tag: 'opsz', min: 9, default: 72, max: 144 },
    ],
  },
  {
    label: 'Iowan Old Style',
    value: 'Iowan Old Style',
    stack: '"Iowan Old Style", Palatino, serif',
  },
  {
    label: 'Palatino',
    value: 'Palatino Linotype',
    stack: '"Palatino Linotype", "Book Antiqua", Palatino, serif',
  },
  { label: 'Georgia', value: 'Georgia', stack: 'Georgia, "Times New Roman", serif' },
  {
    label: 'Times New Roman',
    value: 'Times New Roman',
    stack: '"Times New Roman", Times, serif',
  },
  {
    label: 'Geist',
    value: 'Geist',
    stack: '"Geist", system-ui, sans-serif',
        // The file's real range; keep in step with the @font-face descriptor.
    axes: [{ tag: 'wght', min: 100, default: 700, max: 900 }],
  },
  {
    label: 'IBM Plex Sans',
    value: 'IBM Plex Sans',
    stack: '"IBM Plex Sans", system-ui, sans-serif',
    axes: [
      { tag: 'wght', min: 100, default: 700, max: 700 },
      { tag: 'wdth', min: 75, default: 100, max: 100 },
    ],
  },
  {
    label: 'Unbounded',
    value: 'Unbounded',
    stack: '"Unbounded", system-ui, sans-serif',
    axes: [{ tag: 'wght', min: 200, default: 700, max: 900 }],
  },
  {
    label: 'Overused Grotesk',
    value: 'Overused Grotesk',
    stack: '"Overused Grotesk", system-ui, sans-serif',
    axes: [{ tag: 'wght', min: 200, default: 700, max: 900 }],
  },
  { label: 'Helvetica', value: 'Helvetica Neue', stack: '"Helvetica Neue", Helvetica, Arial, sans-serif' },
  // Not 'system-ui': headerFontAxes() would find that in every dropped face's stack.
  { label: 'System sans', value: 'System sans', stack: 'system-ui, -apple-system, "Segoe UI", sans-serif' },
];

/**
 * Ranges for a tag whose bounds can't be read (WOFF2 only; a file's own always
 * win). Registered tags first, then published custom-axis ranges, leaning wide.
 */
const AXIS_FALLBACKS = {
  wght: { min: 100, default: 400, max: 900 },
  wdth: { min: 25, default: 100, max: 200 },
  opsz: { min: 5, default: 14, max: 1200 },
  slnt: { min: -20, default: 0, max: 0 },
  ital: { min: 0, default: 0, max: 1 },
  CASL: { min: 0, default: 0, max: 1 },
  CRSV: { min: 0, default: 0.5, max: 1 },
  MONO: { min: 0, default: 0, max: 1 },
  GRAD: { min: -200, default: 0, max: 150 },
  SOFT: { min: 0, default: 0, max: 100 },
  WONK: { min: 0, default: 0, max: 1 },
  FLAR: { min: 0, default: 0, max: 100 },
  VOLM: { min: 0, default: 0, max: 100 },
  ROND: { min: 0, default: 0, max: 100 },
  BLED: { min: 0, default: 0, max: 100 },
  EDPT: { min: 0, default: 100, max: 200 },
  EHLT: { min: 0, default: 12, max: 24 },
  ELGR: { min: 1, default: 1, max: 2 },
  ELSH: { min: 0, default: 0, max: 100 },
  XTRA: { min: 323, default: 468, max: 603 },
  XOPQ: { min: 27, default: 96, max: 175 },
  YOPQ: { min: 25, default: 79, max: 135 },
  YTAS: { min: 649, default: 750, max: 854 },
  YTDE: { min: -305, default: -203, max: -98 },
  YTFI: { min: 560, default: 738, max: 788 },
  YTLC: { min: 416, default: 514, max: 570 },
  YTUC: { min: 528, default: 712, max: 760 },
};

// Quoted, with a fallback behind it: a face that fails to paint for any reason
// lands on the body stack rather than the browser's default serif.
const stackFor = (family: string) => `"${family}", system-ui, sans-serif`;

/** The panel's list of dropped faces, each with a remove control. */
let fontListHost: HTMLElement | null = null;

export function initFonts(viewport: Viewport | null = null) {
  vp = viewport;
  fontListHost = document.getElementById('appearance-fonts');
  bus.on('fonts:add', files => { addFontFiles(files).catch(err => reportCaught(err, 'adding a font')); });
  // A board load replaces the faces wholesale, the same way it replaces the
  // items. Not awaited: the menus repaint when each face resolves.
  bus.on('board:load', () => { syncFonts().catch(() => {}); });
  bus.on('layout', () => { syncFonts().catch(() => {}); });
  // syncFonts() and every add/remove end in bus.emit('fonts'); the list follows it.
  bus.on('fonts', renderFontList);
  syncFonts().catch(() => {});
  renderFontList();
}

/** The board's own faces in the Look tab, each with a remove button. */
function renderFontList() {
  if (!fontListHost) return;
  const faces = [...live.entries()]
    .map(([hash, e]) => ({ hash, family: e.family }))
    .sort((a, b) => a.family.localeCompare(b.family));
  fontListHost.replaceChildren();
  fontListHost.hidden = faces.length === 0;
  for (const { hash, family } of faces) {
    const row = makeEl('div', 'font-row');
    const name = makeEl('span', 'font-row-name');
    name.textContent = family;
    name.style.fontFamily = stackFor(family);
    const rm = makeEl('button', 'font-row-remove');
    rm.type = 'button';
    rm.setAttribute('aria-label', `Remove ${family}`);
    rm.title = 'Remove this face';
    rm.append(icon('i-close'));
    rm.addEventListener('click', () => removeFont(hash));
    row.append(name, rm);
    fontListHost.append(row);
  }
}

/** Take a dropped face off the board; a look pointing at it falls back. */
function removeFont(hash: string) {
  const list = fontList();
  if (!list.some(f => f.hash === hash)) return;
  setSetting('fonts', list.filter(f => f.hash !== hash));
  syncFonts().catch(() => {});
}

/** The board's own faces: only those registered, or a menu row would silently do nothing. */
const ownFaces = (): HeaderFace[] => [...live.values()]
  .map(({ family }) => ({ label: family, value: family, stack: stackFor(family) }));

/** A stack's name in the menus. One no face here has - a board from elsewhere - goes by its first family. */
export const faceName = (stack: string) => [...BUILTIN_HEADER_FACES, ...ownFaces()].find(f => f.stack === stack)?.label
  ?? stack.split(',')[0].replace(/["']/g, '').trim();

/** What Default is called: with the face it falls to, `stack`. */
export const defaultName = (stack: string) => `Default (${faceName(stack)})`;

/**
 * The rows of every font menu: Default, which falls to `fallback`, then the sans
 * faces beside the serifs, then the board's own, whose files do not say which
 * they are. Each part A to Z, each row in its own face, so the list is the comparison.
 */
export function faceMenu(fallback: string, chosen: (face: HeaderFace) => boolean,
  pick: (face: HeaderFace) => void): MenuEntry[] {
  const row = (face: HeaderFace): MenuEntry => ({
    label: face.label,
    font: face.stack,
    check: chosen(face),
    action: () => pick(face),
  });
  const rows = (faces: HeaderFace[]) => faces.sort((a, b) => a.label.localeCompare(b.label)).map(row);
  const [first, ...faces] = BUILTIN_HEADER_FACES;
  const isSans = (face: HeaderFace) => face.stack.endsWith('sans-serif');
  return [
    { ...row(first), label: defaultName(fallback), font: fallback },
    { cols: [
      [{ label: 'Sans', disabled: true }, ...rows(faces.filter(isSans))],
      [{ label: 'Serif', disabled: true }, ...rows(faces.filter(face => !isSans(face)))],
    ] },
    { sep: true },
    ...rows(ownFaces()),
  ];
}

/** A safe CSS stack for one value stored in `board.mobileHeader.font`. */
export function headerFontStack(value: string) {
  if (!value) return '';
  const builtin = BUILTIN_HEADER_FACES.find(face => face.value === value);
  if (builtin) return builtin.stack;
  return live.size && [...live.values()].some(entry => entry.family === value)
    ? stackFor(value)
    : '';
}

/**
 * The size a face asks to open at, or null to keep whatever is set. Null for
 * "Default" and every dropped face - only a bundled face (Playfair) states one.
 */
export function headerFontSize(value: string) {
  if (!value) return null;
  return BUILTIN_HEADER_FACES.find(face => face.value === value)?.size ?? null;
}

/**
 * Variable axes belonging to a header face.
 *
 * An empty value follows the current display face, so the computed stack is
 * used only to decide which bundled descriptor applies.
 */
export function headerFontAxes(value: string, computedStack = ''): FontAxis[] {
  const chosen = value || computedStack;
  const builtin = BUILTIN_HEADER_FACES.find(face =>
    face.value && chosen.toLowerCase().includes(face.value.toLowerCase()));
  if (builtin) return (builtin.axes || []).map(axis => ({ ...axis }));
  const own = (board.settings.fonts || []).find(font =>
    font.family === value ||
    (!value && computedStack.toLowerCase().includes(font.family.toLowerCase())));
  return Array.isArray(own?.axes) ? own.axes.map(axis => ({ ...axis })) : [];
}

/** A non-variable family's two honest cuts; more would snap to these. */
const STATIC_WEIGHTS = Object.freeze([
  Object.freeze({ value: 400, label: 'Regular' }),
  Object.freeze({ value: 700, label: 'Bold' }),
]);

/**
 * The weights a face offers without a `wght` axis. Empty: no control (variable,
 * or a dropped face that is one static instance).
 */
export function headerFontWeights(value: string, computedStack = '') {
  if (headerFontAxes(value, computedStack).some(axis => axis.tag === 'wght')) return [];
  const own = (board.settings.fonts || []).find(font =>
    font.family === value ||
    (!value && computedStack.toLowerCase().includes(font.family.toLowerCase())));
  if (own) return [];
  return STATIC_WEIGHTS.map(weight => ({ ...weight }));
}

/** Axis tags carried in the conventional `Family[opsz,wght].woff2` filename. */
export function axesFromFilename(filename: unknown): FontAxis[] {
  const tags = String(filename || '').match(/\[([^\]]+)\]/)?.[1]?.split(',') || [];
  const seen = new Set<string>();
  const axes: FontAxis[] = [];
  for (const raw of tags) {
    const tag = raw.trim();
    if (!/^[A-Za-z0-9 ]{4}$/.test(tag) || seen.has(tag)) continue;
    seen.add(tag);
        // SAFETY: the assertion is the lookup only; the `|| {...}` covers a tag
        // AXIS_FALLBACKS lacks. `tag` is held to four characters above.
    axes.push({ tag, ...(AXIS_FALLBACKS[tag as keyof typeof AXIS_FALLBACKS] || { min: 0, default: 0, max: 100 }) });
  }
  return axes;
}

/**
 * Read a font's OpenType `fvar` table.
 *
 * SFNT/OTF tables are direct slices. WOFF may deflate each table independently;
 * WOFF2 transforms the entire stream and has no browser decoder API, so its
 * normal bracketed filename is the honest fallback.
 */
export async function fontAxes(file: File | null | undefined): Promise<FontAxis[]> {
  const fallback = axesFromFilename(file?.name);
  if (!file?.arrayBuffer) return fallback;
  try {
    const bytes = await tableBytes(await file.arrayBuffer(), 'fvar');
    return (bytes && parseFvar(bytes)) || fallback;
  } catch {
    return fallback;
  }
}

/**
 * Is this a variable font? WOFF2's table directory is uncompressed, so `fvar`
 * can be seen without decoding. register() needs it for the weight descriptor.
 */
export async function fontIsVariable(file: File | null | undefined) {
  if (!file?.arrayBuffer) return false;
  try {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (bytes.length < 12) return false;
    return tagAt(bytes, 0) === 'wOF2'
      ? woff2HasFvar(bytes, new DataView(buffer))
      : !!findTable(buffer, 'fvar');
  } catch {
    return false;
  }
}

/** WOFF2's fixed header, before the table directory starts. */
const WOFF2_HEADER = 48;
/**
 * The three of WOFF2's 63 known tags this needs: `fvar`, and `glyf`/`loca`, whose
 * transform flag reads backwards (one length or two; wrong desyncs the walk).
 * Index 63 spells the tag out.
 */
const WOFF2_TAGS = { glyf: 10, loca: 11, fvar: 47, escape: 63 };

function woff2HasFvar(bytes: Uint8Array, view: DataView) {
  if (bytes.length < WOFF2_HEADER) return false;
  const numTables = view.getUint16(12);
  if (!numTables) return false;
  let at = WOFF2_HEADER;
  for (let i = 0; i < numTables; i++) {
    if (at >= bytes.length) return false;
    const flags = bytes[at++];
    const known = flags & 0x3F;
    let tag = '';
    if (known === WOFF2_TAGS.escape) {
      if (at + 4 > bytes.length) return false;
      tag = tagAt(bytes, at);
      at += 4;
    }
    if (known === WOFF2_TAGS.fvar || tag === 'fvar') return true;
    // glyf/loca are transformed at version 0, untouched at 3; every other
    // table is the reverse. A transformed entry carries a second length.
    const paired = known === WOFF2_TAGS.glyf || known === WOFF2_TAGS.loca ||
      tag === 'glyf' || tag === 'loca';
    const version = flags >> 6;
    at = skipBase128(bytes, at);
    if (paired ? version === 0 : version !== 0) at = skipBase128(bytes, at);
    if (at < 0) return false;
  }
  return false;
}

/** Step over one UIntBase128, or -1 if what is there is not a valid one. */
function skipBase128(bytes: Uint8Array, at: number) {
  if (at < 0 || at >= bytes.length) return -1;
    // A leading 0x80 encodes a leading zero, which the format forbids.
  if (bytes[at] === 0x80) return -1;
  for (let i = 0; i < 5; i++) {
    if (at >= bytes.length) return -1;
    if (!(bytes[at++] & 0x80)) return at;
  }
  return -1;
}

/**
 * Find one SFNT/WOFF table by tag, returning its bytes and whether they are
 * deflated (WOFF only). WOFF2 is `null` - its table data is one Brotli stream
 * with no browser decoder - and so is a directory that does not fit its own
 * header. Every offset is bounds-checked before the slice: this walks a file
 * the app did not write.
 */
function findTable(buffer: ArrayBuffer, want: string) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  if (bytes.length < 12) return null;
  const magic = tagAt(bytes, 0);
  if (magic === 'wOF2') return null;
  if (magic === 'wOFF') {
    if (bytes.length < 44) return null;
    const count = view.getUint16(12);
    if (count > 128 || 44 + count * 20 > bytes.length) return null;
    for (let i = 0; i < count; i++) {
      const at = 44 + i * 20;
      if (tagAt(bytes, at) !== want) continue;
      const offset = view.getUint32(at + 4);
      const length = view.getUint32(at + 8);
      const original = view.getUint32(at + 12);
      if (!tableFits(bytes, offset, length) || original > 1024 * 1024) return null;
      return {
        bytes: bytes.slice(offset, offset + length),
        compressed: length < original,
      };
    }
    return null;
  }

  const count = view.getUint16(4);
  if (count > 128 || 12 + count * 16 > bytes.length) return null;
  for (let i = 0; i < count; i++) {
    const at = 12 + i * 16;
    if (tagAt(bytes, at) !== want) continue;
    const offset = view.getUint32(at + 8);
    const length = view.getUint32(at + 12);
    if (!tableFits(bytes, offset, length) || length > 1024 * 1024) return null;
    return { bytes: bytes.slice(offset, offset + length), compressed: false };
  }
  return null;
}

/** One table's bytes, inflated if it was deflated; null when there is none to read. */
async function tableBytes(buffer: ArrayBuffer, want: string): Promise<Uint8Array | null> {
  const found = findTable(buffer, want);
  if (!found?.compressed) return found?.bytes ?? null;
  if (typeof DecompressionStream !== 'function') return null;
  const stream = new Blob([found.bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function parseFvar(bytes: Uint8Array) {
  if (bytes.length < 16) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offset = view.getUint16(4);
  const count = view.getUint16(8);
  const size = view.getUint16(10);
  if (!count || size < 20 || offset + count * size > bytes.length) return null;
  const axes: FontAxis[] = [];
  // Read up to the cap instead of refusing a font with more axes. The table still
  // has to fit its declared length.
  for (let i = 0; i < Math.min(count, MAX_FONT_AXES); i++) {
    const at = offset + i * size;
    const tag = tagAt(bytes, at);
    const min = fixed(view.getInt32(at + 4));
    const fallback = fixed(view.getInt32(at + 8));
    const max = fixed(view.getInt32(at + 12));
    if (!/^[A-Za-z0-9 ]{4}$/.test(tag) || !(max > min)) continue;
    axes.push({ tag, min, default: Math.max(min, Math.min(max, fallback)), max });
  }
  return axes.length ? axes : null;
}

const tableFits = (bytes: Uint8Array, offset: number, length: number) =>
  Number.isSafeInteger(offset) && Number.isSafeInteger(length) &&
  offset >= 0 && length >= 0 && offset + length <= bytes.length;
const tagAt = (bytes: Uint8Array, at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
const fixed = (value: number) => value / 65536;

/**
 * A filename reduced to a CSS family name. The bracket group (variable axes) goes
 * entirely: "Inter-Regular (1).woff2" becomes "Inter Regular 1".
 */
export function familyFor(filename: unknown) {
  const stem = String(filename || '').replace(/\.[^.]*$/, '');
  const cleaned = stem
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/[[\]()_-]+/g, ' ')
    .replace(/[^A-Za-z0-9 ]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
    .trim();
  return isFamily(cleaned) ? cleaned : 'Custom face';
}

/**
 * The face's own family name, or null. nameID 16 (typographic) beats 1, and a
 * Windows/Unicode record beats a Mac one. Cleaned to what isFamily() accepts,
 * since it lands in CSS.
 */
function familyFromNameTable(bytes: Uint8Array): string | null {
  if (bytes.length < 6) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = view.getUint16(2);
  const storage = view.getUint16(4);
  if (!count || 6 + count * 12 > bytes.length) return null;
  let best: { score: number, value: string } | null = null;
  for (let i = 0; i < count; i++) {
    const rec = 6 + i * 12;
    const platform = view.getUint16(rec);
    const nameID = view.getUint16(rec + 6);
    if (nameID !== 1 && nameID !== 16) continue;
    const length = view.getUint16(rec + 8);
    const start = storage + view.getUint16(rec + 10);
    if (!length || start + length > bytes.length) continue;
    const cleaned = cleanFamily(decodeNameString(platform, bytes.subarray(start, start + length)));
    if (!cleaned) continue;
    const score = (nameID === 16 ? 2 : 0) + (platform === 3 || platform === 0 ? 1 : 0);
    if (!best || score > best.score) best = { score, value: cleaned };
  }
  return best?.value || null;
}

/** Windows (3) and Unicode (0) name strings are UTF-16BE; a Mac (1) string is a
 *  byte run whose ASCII range covers every Latin family name that matters. */
function decodeNameString(platform: number, bytes: Uint8Array): string {
  if (platform === 3 || platform === 0) {
    let out = '';
    for (let i = 0; i + 1 < bytes.length; i += 2) out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    return out;
  }
  return String.fromCharCode(...bytes);
}

/** To what isFamily() accepts: separators to spaces, everything else dropped,
 *  capped at 40. Shared by the name-table read and the filename fallback. */
function cleanFamily(raw: string): string | null {
  const cleaned = raw
    .replace(/[^A-Za-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40)
    .trim();
  return isFamily(cleaned) ? cleaned : null;
}

/** The family for a dropped file: its `name` table if readable (not in WOFF2),
 *  else the filename. */
export async function familyFrom(file: File | null | undefined): Promise<string> {
  const fallback = familyFor(file?.name);
  if (!file?.arrayBuffer) return fallback;
  try {
    const buffer = await file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    if (bytes.length < 12 || tagAt(bytes, 0) === 'wOF2') return fallback;
    const data = await tableBytes(buffer, 'name');
    return (data && familyFromNameTable(data)) || fallback;
  } catch {
    return fallback;
  }
}

// Serialized: each drop reads the list, awaits, then writes it back, so two
// drops would clobber each other.
let fontAddQueue = Promise.resolve();
function addFontFiles(files: Iterable<File>) {
  fontAddQueue = fontAddQueue.then(() => runAddFontFiles(files), () => runAddFontFiles(files));
  return fontAddQueue;
}

async function runAddFontFiles(files: Iterable<File>) {
  let added = 0;
  // Cascade so several faces dropped at once do not stack on one point.
  let placed = 0;
  const at = vp ? vp.centreWorld() : null;
  for (const file of files) {
    const list = fontList();
    if (list.length >= MAX_FONTS) {
      toast(`A board can carry ${MAX_FONTS} faces`);
      break;
    }
        // Offered, not refused. Declined, the next file is tried.
    if (file.size > MAX_BYTES && !await allow(
      fileKey(file),
      `${file.name} - ${mb(file.size)}`,
      [{
        ceiling: 'font-bytes',
        what: `This face is ${mb(file.size)}, past the ${mb(MAX_BYTES)} one is packed into a board at.`,
      }],
      'Add it',
    )) {
      continue;
    }
    const [hash, axes] = await Promise.all([addFile(file), fontAxes(file)]);
    // Same bytes, already here - dropping a face twice isn't an error.
    if (list.some(f => f.hash === hash)) continue;

    const family = uniqueFamily(await familyFrom(file), list);
        // Only asked without a wght axis, sparing a second parse.
    const variable = axes.some(a => a.tag === 'wght') ? false : await fontIsVariable(file);
    if (!(await register(hash, family, axes, variable))) {
      toast(`${file.name} is not a font this browser can read`, 'error');
      continue;
    }
        // `variable` is stored only when there are no axes to imply it.
    setSetting('fonts', [...list, {
      hash,
      family,
      ...(axes.length ? { axes } : variable ? { variable: true } : {}),
    }]);
    added++;
        // A specimen card, only for a face that registered.
    if (at) {
      addFontCard({ x: at.x + placed * 28, y: at.y + placed * 28 }, hash, family);
      placed++;
    }
  }
  if (!added) return;
  // Two signals, because two different things changed: the menus have new
  // entries, and the board now has bytes in it that were not there before.
  bus.emit('fonts');
  toast(added === 1 ? 'Face added' : `${added} faces added`);
}

/** Make the registered set match the board, removals included, or the last
 *  board's faces stay in the menus. One run after another: two at once load a
 *  face twice, and the copy not remembered never leaves the page. */
let fontSyncQueue = Promise.resolve();
export function syncFonts() {
  fontSyncQueue = fontSyncQueue.then(runSyncFonts, runSyncFonts);
  return fontSyncQueue;
}

async function runSyncFonts() {
  const want = fontList();
  const keep = new Set(want.map(f => f.hash));
  for (const hash of [...live.keys()]) {
    if (keep.has(hash)) continue;
    // The key came out of this same map a line above.
    document.fonts.delete(live.get(hash)!.face);
    live.delete(hash);
  }
  for (const { hash, family, axes, variable } of want) {
    await register(hash, family, axes, variable);
  }
  bus.emit('fonts');
}

/** The board's font list, already held to shape by normalizeBoard(). */
const fontList = () =>
  Array.isArray(board.settings.fonts) ? board.settings.fonts : [];

/** Register one face with the document; idempotent. uniqueFamily() keeps two
 *  files from sharing a family name. */
async function register(hash: string, family: string, axes: FontAxis[] = [], variable = false) {
  if (live.has(hash)) return true;
  const url = assetURL(hash);
  if (!url) return false;
  try {
        // Loaded before added, so a non-font rejects here. No weight descriptor means
        // 400 flat, which pins a variable font and fakes bold: 1 1000 when the axes
        // are unreadable.
    const weight = axes.find(axis => axis.tag === 'wght');
    const descriptors = weight
      ? { weight: `${Math.max(1, weight.min)} ${Math.min(1000, weight.max)}` }
      : variable ? { weight: '1 1000' } : {};
    const face = new FontFace(family, `url("${url}")`, descriptors);
    await face.load();
    document.fonts.add(face);
    live.set(hash, { face, family });
    return true;
  } catch {
    return false;
  }
}

/** "Inter", "Inter 2", "Inter 3" - so two files never share a family. */
function uniqueFamily(want: string, list: FontSpec[]) {
  const taken = new Set(list.map(f => f.family));
  if (!taken.has(want)) return want;
  for (let n = 2; n <= MAX_FONTS + 1; n++) {
    const tryName = `${want} ${n}`.slice(0, 40).trim();
    if (!taken.has(tryName) && isFamily(tryName)) return tryName;
  }
  return want;
}
