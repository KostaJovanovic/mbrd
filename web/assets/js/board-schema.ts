// .mbrd board schema: normalizeBoard() reads untrusted JSON into a valid board
// (cannot throw), serializeBoard() writes the live board back out. Pure data
// transforms — nothing here mutates board state. Below state.ts in the layer
// graph (does not import it).

import { clamp, isFamily, isHash, isRecord } from './util.ts';
import { serializeTimeline, docFingerprint } from './timeline.ts';
import { clampScale, PAPERS } from './measure.ts';
import { splitAppearance } from './layout-settings.ts';
import {
  board, makeItem, dedupeIds, cleanBoardTitle, cloneSettings, layoutSettingsOf, isJoinEnd,
  settingsFor, MAX_ITEMS, TRASH_LIMIT, MOBILE_COLUMNS, MOBILE_APPEARANCE_VARS,
  DEFAULT_SETTINGS, DEFAULT_MOBILE_HEADER, DEFAULT_WALLPAPER, MAX_CUSTOM_PARTS, mobileColumnCount,
  normalizeConnections, normalizeAudioOrder, normalizeTour,
} from './board-model.ts';
import type {
  Board, BoardSettings, FontAxis, FontSpec, Geometry, Item,
  LayoutMode, MobileHeader, Wallpaper, WallpaperPart,
} from './board-model.ts';
import type { Look } from './layout-settings.ts';
import {
  captureLayout, captureLayoutSettings, completeLayout, geometryOf, layoutMap,
  normalizeLayout,
} from './layout.ts';
import { isSticky, stuckTo } from './sticky.ts';
import { fenceOf } from './fences.ts';
import { atTop, childDocs, reachable, topDoc } from './board-tree.ts';
import type { BoardDoc } from './board-tree.ts';

// ---------------------------------------------------------------------------
// Reading a board
// ---------------------------------------------------------------------------

// Builds a valid board from untrusted data. Cannot throw — every bad field degrades to its default.
export function normalizeBoard(data: unknown): Omit<Board, 'settings' | 'arrangement' | 'layoutMode'> {
  const src: Record<string, unknown> = isRecord(data) ? data : {};
  const rawSettings: Record<string, unknown> = isRecord(src.settings) ? src.settings : {};
  const desktopSettings = normalizeSettings(rawSettings, 'desktop');
  // Zero spacing: top-level settings are Desktop; pre-Mobile files had no gap.
  const mobileSettings = { ...normalizeSettings(rawSettings, 'mobile'), spacing: 0 };
  const { shared: sharedAppearance } = splitAppearance(desktopSettings.appearance);
  const items = (Array.isArray(src.items) ? src.items : [])
    .filter(isRecord)
    .slice(0, MAX_ITEMS);
  const trash: Record<string, unknown>[] = (Array.isArray(src.trash) ? src.trash : [])
    .filter((t: unknown) => isRecord(t) && isRecord(t.item))
    .slice(0, TRASH_LIMIT);
  // Shared id space across live board and bin — restored items must not collide.
  const ids = new Set<string>();
  const normalizedItems = dedupeIds(items.map(makeItem), ids);
  // SAFETY: the filter above kept only entries whose item passes isRecord().
  const trashItems = dedupeIds(trash.map(t => makeItem(t.item as Record<string, unknown>)), ids);
  // Items that can never be connection endpoints (stickers, ghosts) — prune them.
  const joinEnds = new Set<string>();
  for (const it of normalizedItems) if (isJoinEnd(it)) joinEnds.add(it.id);
  for (const it of trashItems) if (isJoinEnd(it)) joinEnds.add(it.id);
  const rawLayouts: Record<string, unknown> = isRecord(src.layouts) ? src.layouts : {};
  const desktopRecord = layoutRecord(rawLayouts.desktop);
  const mobileRecord = layoutRecord(rawLayouts.mobile);
  const desktop = normalizeLayout(desktopRecord.items, normalizedItems);
  const mobile = normalizeLayout(mobileRecord.items, normalizedItems);
  const desktopById = layoutMap(desktop);
  const legacyArrangement = typeof src.arrangement === 'string' && src.arrangement
    ? src.arrangement : 'spiral';
  const rawView: { pan?: Record<string, unknown>, zoom?: unknown } = isRecord(src.view)
    ? { pan: isRecord(src.view.pan) ? src.view.pan : undefined, zoom: src.view.zoom }
    : {};

  return {
    title: cleanBoardTitle(src.title) || 'Untitled board',
    view: {
      pan: { x: Number(rawView.pan?.x) || 0, y: Number(rawView.pan?.y) || 0 },
      zoom: Number(rawView.zoom) || 1,
    },
    // Fallback: pre-move files store this under settings.mobileHeader.
    mobileHeader: normalizeMobileHeader(src.mobileHeader ?? rawSettings.mobileHeader),
    titleHidden: !!src.titleHidden,
    mediaFit: normalizeMediaFit(src.mediaFit),
    paletteSources: normalizePaletteSources(src.paletteSources),
    wallpaper: normalizeWallpaper(src.wallpaper),
    sharedAppearance,
    layoutSettings: {
      desktop: desktopRecord.settings
        ? normalizeLayoutSettings(desktopRecord.settings, 'desktop', desktopSettings)
        : layoutSettingsOf(desktopSettings),
      mobile: mobileRecord.settings
        ? normalizeLayoutSettings(mobileRecord.settings, 'mobile', mobileSettings)
        : layoutSettingsOf(mobileSettings),
    },
    arrangements: {
      desktop: desktopRecord.arrangement || legacyArrangement,
      mobile: mobileRecord.arrangement || legacyArrangement,
    },
    layouts: {
      desktop: normalizedItems.map(it => desktopById.get(it.id) || geometryOf(it)),
      mobile,
    },
    items: normalizedItems,
    trash: trashItems.map((item, i) => ({ item, at: Number(trash[i].at) || 0 })),
    connections: normalizeConnections(src.connections, joinEnds),
    // Pruned to board + bin ids so binned tracks survive restore.
    audioOrder: normalizeAudioOrder(src.audioOrder, ids),
    tour: normalizeTour(src.tour, ids),
    // Only a literal true counts: a file that omits it is a board with no music
    // yet, and ui/playlist.ts sets it quietly when an older board holds some.
    hadMusic: src.hadMusic === true,
    // Same rule: absent is a child that follows the look above it.
    ownLook: src.ownLook === true,
    extra: unknownKeys(src),
  };
}

/**
 * Every top-level board.json key this build reads or writes, whatever it does
 * with it. `versions` is withdrawn, and listed so an old file's copy is dropped
 * rather than carried for ever.
 */
const KNOWN_KEYS = new Set([
  'title', 'view', 'mobileHeader', 'titleHidden', 'mediaFit', 'paletteSources', 'wallpaper',
  'settings', 'arrangement', 'items', 'layouts', 'trash', 'connections',
  'audioOrder', 'tour', 'timeline', 'hadMusic', 'ownLook', 'versions',
  // The boards inside this one, and a child's picture of itself: the tree's
  // (board-tree.ts), never carried as an unknown key.
  'boards', 'thumb',
]);

/**
 * The keys this build does not know, kept to be written back by
 * serializeBoard(): a field a newer build added survives a save from this one.
 * Only builds from here on do this - an older one still drops what it does not
 * know. The values are untrusted and nothing reads them. `__proto__` is
 * skipped, since JSON.parse makes it an own key and assigning it would set the
 * bag's prototype instead.
 */
function unknownKeys(src: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(src)) {
    if (!KNOWN_KEYS.has(key) && key !== '__proto__') out[key] = value;
  }
  return out;
}

// Raw layout profile from a file, before validation.
type FiledLayout = { items: unknown[], settings: unknown, arrangement: string };

function layoutRecord(raw: unknown): FiledLayout {
  if (Array.isArray(raw)) return { items: raw, settings: null, arrangement: '' };
  if (!isRecord(raw)) return { items: [], settings: null, arrangement: '' };
  return {
    items: Array.isArray(raw.items) ? raw.items : [],
    settings: isRecord(raw.settings) ? raw.settings : null,
    arrangement: typeof raw.arrangement === 'string' && raw.arrangement
      ? raw.arrangement : '',
  };
}

function normalizeLayoutSettings(raw: unknown, mode: LayoutMode, fallback: BoardSettings): BoardSettings {
  const source: Record<string, unknown> = isRecord(raw) ? raw : {};
  const base = settingsFor(layoutSettingsOf(fallback), {});
  const baseLook = base.appearance || {};
  const sourceLook: Record<string, unknown> = isRecord(source.appearance)
    ? source.appearance : {};
  return layoutSettingsOf(normalizeSettings({
    ...base,
    ...source,
    appearance: {
      ...baseLook,
      ...sourceLook,
      vars: { ...(baseLook.vars || {}), ...(sourceLook.vars || {}) },
    },
  }, mode));
}

// Allowed ranges for numeric settings. Unknown keys are dropped.
const NUMERIC: Record<string, [number, number]> = {
  gridStep: [1, 4096],
  spacing: [0, 4096],
  scale: [1e-6, 1e6],
  mobileColumns: [1, 64],
};

function cleanSettings(settings: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, fallback] of Object.entries(DEFAULT_SETTINGS)) {
    if (!(key in settings)) continue;
    const value = settings[key];
    if (typeof fallback === 'boolean') {
      if (typeof value === 'boolean') out[key] = value;
      continue;
    }
    if (typeof fallback === 'number') {
      const range = NUMERIC[key];
      if (typeof value === 'number' && Number.isFinite(value)
        && (!range || (value >= range[0] && value <= range[1]))) out[key] = value;
      continue;
    }
    if (typeof fallback === 'string') {
      if (typeof value === 'string') out[key] = value;
      continue;
    }
    // appearance and fonts, both re-derived below from `raw` rather than from
    // this - carried through so the code under it reads what it always read.
    out[key] = value;
  }
  return out;
}

/**
 * A Look as it comes out of a file, with the three optional keys written only
 * when the file said something about them.
 *
 * Absence is the point and is why this is four statements rather than one
 * literal: `auto` and `derived` are provenance, and a look that has never said
 * either must not grow a `false` here - withProvenance() in the look model
 * reads the absence. `whimsy` is the same distinction for a different reason:
 * the key missing means "inherit", where a zero means "off".
 *
 * The one assertion at the end marks a gap rather than papering over one, and
 * it is the same gap the old `as Look` marked. `palette` is held to a string
 * and `auto`/`derived` to one value each, but `whimsy` and every value inside
 * `vars` are carried from the file exactly as they arrived, where Look declares
 * them a number and strings. What actually holds them is downstream - ui/look.ts
 * admits a token value only if it matches its alphabet, which is where a value
 * out of somebody's file meets the CSSOM. FiledLook is that difference written
 * down, so the assertion is between two named types instead of being spelled
 * `any`.
 */
type FiledLook = {
  whimsy?: unknown,
  palette: string,
  vars: Record<string, unknown>,
  auto?: boolean,
  derived?: boolean,
  dark?: boolean,
};

function filedLook(appearance: Record<string, unknown>, vars: Record<string, unknown>): Look {
  const look: FiledLook = {
    palette: typeof appearance.palette === 'string' ? appearance.palette : '',
    vars,
  };
  if (appearance.whimsy != null) look.whimsy = appearance.whimsy;
  if (appearance.auto === false) look.auto = false;
  if (appearance.derived === true && Object.keys(vars).length) look.derived = true;
  // Only `true` means dark; anything else in the file is the light default.
  if (appearance.dark === true) look.dark = true;
  // SAFETY: every difference between FiledLook and Look is a value this
  // function deliberately did not check, and the paragraph above names each one
  // and says which module does check it.
  return look as Look;
}

function normalizeSettings(raw: unknown, mode: LayoutMode): BoardSettings {
  const settings: Record<string, unknown> = isRecord(raw) ? raw : {};
  const appearance: Record<string, unknown> = isRecord(settings.appearance)
    ? settings.appearance : {};
  // Both halves named before they are merged, so that "mobile starts from a
  // different floor" and "the file may carry nothing" are two readable facts
  // rather than two ternaries inside a literal.
  const floor = mode === 'mobile' ? MOBILE_APPEARANCE_VARS : {};
  const filed = isRecord(appearance.vars) ? appearance.vars : {};
  const vars = { ...floor, ...filed };
  // A sheet id has to be a string before it can be one of PAPERS - and anything
  // that is not one fails the same lookup it always failed, arriving at the
  // same empty string.
  const paper = typeof settings.paper === 'string' ? settings.paper : '';
  const paperId = PAPERS.some(p => p.id === paper) ? paper : '';
  return {
    ...DEFAULT_SETTINGS,
    snap: mode === 'mobile',
    ...cleanSettings(settings),
    mobileColumns: mode === 'mobile'
      ? mobileColumnCount(settings.mobileColumns ?? MOBILE_COLUMNS)
      : DEFAULT_SETTINGS.mobileColumns,
    // Which keys survive a file, and which values are checked here rather than
    // downstream: see filedLook() above.
    appearance: filedLook(appearance, vars),
    // Both names and hashes become declarations or asset paths downstream.
    fonts: normalizeFonts(settings.fonts),
    scale: clampScale(settings.scale),
    units: settings.units === 'imperial' ? 'imperial' : 'metric',
    belowTitle: settings.belowTitle === 'on' || settings.belowTitle === 'off'
      ? settings.belowTitle : 'auto',
    // A size, always - `paperShow` is what says whether it is drawn. Every
    // file written before that split says "no sheet" by leaving `paper` empty,
    // and has no flag to read, so the flag is recovered from the id and the id
    // falls back to the default. A board that had A4 up opens with A4 up; one
    // that had none opens with none, still remembering A4.
    paper: paperId || DEFAULT_SETTINGS.paper,
    paperShow: settings.paperShow == null ? paperId !== '' : !!settings.paperShow,
    paperLandscape: !!settings.paperLandscape,
    paperResize: !!settings.paperResize,
  };
}

/**
 * The faces a board carries, reduced to the ones it may.
 *
 * `{ hash, family }` and nothing else - the hash names bytes in the asset store
 * and the family becomes a CSS family name, so a bad one of either is a bad
 * declaration or a dangling reference. Filtered entry by entry rather than
 * rejected wholesale, which is how everything else in this function behaves: a
 * board carrying four faces and one broken record should open with four.
 *
 * Capped, because this list is walked by the packer and registered against the
 * document, and neither wants a thousand entries out of a hand-written file.
 */
export function normalizeFonts(raw: unknown): FontSpec[] {
  if (!Array.isArray(raw)) return [];
  const out: FontSpec[] = [];
  const seen = new Set<string>();
  for (const f of raw) {
    if (!isRecord(f)) continue;
    if (!isHash(f.hash) || seen.has(f.hash) || !isFamily(f.family)) continue;
    seen.add(f.hash);
    const font: FontSpec = { hash: f.hash, family: f.family };
    const axes = normalizeFontAxes(f.axes);
    // One or the other, never both. `variable` says only "this file has an
    // fvar", which is all a bracketless .woff2 can be asked - its axes are
    // behind Brotli. It exists so ui/fonts.ts can still declare a weight range
    // wide enough to reach the axis instead of defaulting to a flat 400; with
    // real axes present that range comes from them and this would be a second
    // source for the same fact.
    if (axes.length) font.axes = axes;
    else if (f.variable === true) font.variable = true;
    out.push(font);
    if (out.length >= MAX_FONTS) break;
  }
  return out;
}

/** Variable axes a font record may carry from its OpenType `fvar` table. */
function normalizeFontAxes(raw: unknown): FontAxis[] {
  if (!Array.isArray(raw)) return [];
  const out: FontAxis[] = [];
  const seen = new Set<string>();
  for (const axis of raw) {
    const spec: Record<string, unknown> = isRecord(axis) ? axis : {};
    const tag = typeof spec.tag === 'string' ? spec.tag : '';
    const min = Number(spec.min), max = Number(spec.max), fallback = Number(spec.default);
    if (!/^[A-Za-z0-9 ]{4}$/.test(tag) || seen.has(tag)) continue;
    if (![min, max, fallback].every(Number.isFinite) || !(max > min)) continue;
    seen.add(tag);
    out.push({ tag, min, default: clamp(fallback, min, max), max });
    if (out.length >= MAX_FONT_AXES) break;
  }
  return out;
}

/** The Mobile title style, held to values its controls and CSS can represent. */
/** The board-wide media fit, defaulting to fit (contain) - fill is opt-in. */
export function normalizeMediaFit(value: unknown) {
  return value === 'cover' ? 'cover' : 'contain';
}

/**
 * How many pictures the palette reads: [1, 24], or 0 for every one of them.
 *
 * Zero is past the top of the dial rather than below its bottom - the slider's
 * last stop reads "Every photo" - and it is stored as 0 because a number cannot
 * say "all" and the alternative was a second key saying it instead. 24 is the
 * highest *count* the sampler defaults to (MAX_SOURCES); asking for all of them
 * lifts that, which is the whole of what this option does.
 */
/** How many pictures a Dynamic palette reads, on a board nobody has told otherwise. */
export const DEFAULT_PALETTE_SOURCES = 12;

export function normalizePaletteSources(value: unknown) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return DEFAULT_PALETTE_SOURCES;
  return n === 0 ? 0 : Math.max(1, Math.min(24, n));
}

/**
 * The wallpaper record, held to the values ui/wallpaper.ts reads. Absent is
 * the default - on at Softish, off at Middle and Harsh, the built-in pieces -
 * and so is anything that is not a record. `show` is off only for a literal
 * false, `middle` and `harsh` on only for a literal true. The piece only for
 * something shaped like a piece's name: whether it names one this version has is
 * ui/wallpaper.ts's to ask, below this layer, and a name from a newer version is
 * kept rather than dropped on the next save. `asset`, the one picture a board
 * could have before `customs`, becomes its first.
 */
export function normalizeWallpaper(raw: unknown): Wallpaper {
  const w: Record<string, unknown> = isRecord(raw) ? raw : {};
  const customs: Wallpaper['customs'] = [];
  for (const c of Array.isArray(w.customs) ? w.customs : []) {
    if (!isRecord(c) || typeof c.n !== 'number' || !Number.isInteger(c.n) || c.n < 1 || c.n > 999) continue;
    const parts = (Array.isArray(c.parts) ? c.parts : []).flatMap(wallpaperPart).slice(0, MAX_CUSTOM_PARTS);
    if (parts.length && !customs.some(o => o.n === c.n)) customs.push({ n: c.n, parts });
  }
  const old = isHash(w.asset) && !customs.length ? w.asset : null;
  if (old) customs.push({ n: 1, parts: [{ asset: old }] });
  return {
    show: w.show !== false,
    middle: w.middle === true,
    harsh: w.harsh === true,
    tone: w.tone === true,
    piece: old ? 'custom-1' : typeof w.piece === 'string' && /^[a-z]{1,24}-\d{1,3}$/.test(w.piece) ? w.piece : null,
    customs,
  };
}

/** A place by hand is four numbers near the sheet, or none. A bare hash is a part with none. */
function wallpaperPart(raw: unknown): WallpaperPart[] {
  const p: Record<string, unknown> = isRecord(raw) ? raw : { asset: raw };
  if (!isHash(p.asset)) return [];
  const [x, y, w, turn] = Array.isArray(p.at) && p.at.length === 4 && p.at.every(Number.isFinite) ? p.at.map(Number) : [];
  const to = (v: number, lo: number, hi: number) => Math.round(Math.min(hi, Math.max(lo, v)) * 10) / 10;
  const from = isRecord(p.photo) ? p.photo : {}, px = (v: unknown) => clamp(Math.round(Number(v)) || 0, 0, 1e4);
  return [{
    asset: p.asset,
    ...(w > 0 && { at: [to(x, -2000, 2000), to(y, -2000, 3000), to(w, 10, 3000), to(turn, -180, 180)] satisfies WallpaperPart['at'] }),
    ...(p.flip === true && { flip: true as const }),
    ...(p.stock === true && { stock: true as const }),
    ...(p.stock === true && typeof p.from === 'string' && /^[a-z]{1,24}-\d{1,3}-\d{1,3}$/.test(p.from) && { from: p.from }),
    ...(isHash(from.asset) && { photo: { asset: from.asset, x: px(from.x), y: px(from.y) } }),
  }];
}

/** Whether a wallpaper record says anything a file has to carry. */
const wallpaperSaysSomething = (w: Wallpaper) => !sameWallpaper(w, DEFAULT_WALLPAPER);

/** The two records agree on every value. */
export const sameWallpaper = (a: Wallpaper, b: Wallpaper) =>
  a.show === b.show && a.middle === b.middle && a.harsh === b.harsh && a.tone === b.tone && a.piece === b.piece
  && JSON.stringify(a.customs) === JSON.stringify(b.customs);

export function normalizeMobileHeader(raw: unknown): MobileHeader {
  const header: Record<string, unknown> = isRecord(raw) ? raw : {};
  const axes: Record<string, number> = {};
  if (isRecord(header.axes)) {
    for (const [tag, value] of Object.entries(header.axes)) {
      if (!/^[A-Za-z0-9 ]{4}$/.test(tag) || !Number.isFinite(Number(value))) continue;
      axes[tag] = Number(value);
      if (Object.keys(axes).length >= MAX_FONT_AXES) break;
    }
  }
  return {
    // isFamily alone, where this read `header.font === '' || isFamily(...)`:
    // the empty string fails isFamily and falls to the same empty string.
    font: isFamily(header.font) ? header.font : '',
    size: clamp(Number(header.size) || DEFAULT_MOBILE_HEADER.size, 7, 24),
    // Half height to five times it. The top of that range already fills the
    // band and spills past what its overflow will show, which is a thing
    // somebody may well want on a title page; the floor is a floor because a
    // scaleY heading for 0 erases the name rather than styling it.
    stretch: clamp(Number(header.stretch) || DEFAULT_MOBILE_HEADER.stretch, 50, 500),
    // 100 is `normal` - the face's own line height. See the default above.
    leading: clamp(Number(header.leading) || DEFAULT_MOBILE_HEADER.leading, 60, 250),
    weight: clamp(Math.round(Number(header.weight) || DEFAULT_MOBILE_HEADER.weight), 1, 1000),
    // Signed, so `|| 0` cannot swallow a real value - only 0 itself falls back
    // to 0, which is where it belongs. Half the band either way is enough to sit
    // the name against the top or bottom edge; further only pushes it out under
    // the band's own overflow clip.
    offset: clamp(Number.isFinite(Number(header.offset)) ? Number(header.offset) : 0, -50, 50),
    italic: !!header.italic,
    // Absent means on, the default: every board written before this setting
    // existed wrapped its name, and !!undefined would quietly turn that off.
    wrap: header.wrap !== false,
    axes,
  };
}

/** Matches MAX_FONTS in ui/fonts.ts - the two are one limit in two layers. */
const MAX_FONTS = 8;
/**
 * Matches MAX_AXES in ui/fonts.ts. 32, up from 16: the parametric families are
 * the reason - Roboto Flex ships thirteen axes and Amstelvar more than twenty,
 * and a limit that truncated them was cutting off exactly the fonts a variable
 * axis panel exists for. Still a bound rather than none, since this is what a
 * hand-made .mbrd is held to on the way in.
 */
const MAX_FONT_AXES = 32;

// ---------------------------------------------------------------------------
// Writing a board
// ---------------------------------------------------------------------------

/**
 * The whole file's board: the top board, with every board inside it under
 * `boards` by id, from wherever in the tree the board on screen is. What every
 * save, autosave and sync writes. The packer (storage/mbrd.ts) takes `boards`
 * out to `boards/<id>/`; board.json itself never carries the key. Only the
 * children a board card still reaches are written - see reachable().
 */
export function serializeBoard(): ReturnType<typeof serializeLevel> & { boards?: Record<string, BoardDoc> } {
  const live = serializeLevel();
  const all = childDocs(live);
  // SAFETY: topDoc() is non-null exactly while a child is on screen (board-tree.ts),
  // and is a document serializeLevel() wrote when the top board was left.
  const root = atTop() ? live : topDoc() as ReturnType<typeof serializeLevel>;
  const docs = all ? reachable(root, all) : {};
  return Object.keys(docs).length ? { ...root, boards: docs } : root;
}

/** The board on screen alone, exactly as it lands in its board.json. */
export function serializeLevel() {
  captureLayout();
  captureLayoutSettings();
  // Ghost cards never reach a file. They are onboarding hints the app puts on a
  // blank board, not anything of the user's, and a .mbrd carrying three of them
  // would hand them to whoever opened it - on a board that is by then no longer
  // empty, so nothing would ever take them away again. Stripping here rather
  // than at each of the three sinks below is what keeps the format from having
  // to know the type exists at all.
  const ghost = new Set(board.items.filter(i => i.type === 'ghost').map(i => i.id));
  const real = ghost.size ? board.items.filter(i => !ghost.has(i.id)) : board.items;
  const shed = (list: Geometry[]) => (ghost.size ? list.filter(g => !ghost.has(g.id)) : list);
  const desktop = shed(completeLayout('desktop'));
  const mobile = shed(completeLayout('mobile'));
  // Every id this file will carry: the real items and the bin's - what
  // connections are pruned against, see the note beside them below - and the
  // same union narrowed to what a line may reach (isJoinEnd), for connections
  // alone. Built in one pass over real ∪ bin rather than as several intermediate
  // arrays spread into each Set.
  //
  // Two separate sets rather than a narrowing of one, because the tour may
  // legitimately stop on a sticker: three relations, two id unions, and
  // collapsing them would quietly delete somebody's tour stop to fix a
  // connection bug. Ghosts are already out of `real` - they never reach a file
  // at all - so what joinFiled removes on top is stickers, which the draw path
  // has always refused and the tap path used to allow.
  const filed = new Set<string>();
  const joinFiled = new Set<string>();
  const claim = (item: Item) => {
    filed.add(item.id);
    if (isJoinEnd(item)) joinFiled.add(item.id);
  };
  for (const item of real) claim(item);
  for (const t of board.trash) claim(t.item);
  const desktopSettings = settingsFor(board.layoutSettings.desktop, board.sharedAppearance);
  const desktopById = layoutMap(desktop);
  const itemIn = (item: Item, geometry: Geometry | undefined) => {
    const meta = { ...item.meta };
    if (geometry?.presnap) meta.presnap = { ...geometry.presnap };
    else delete meta.presnap;
    // Stamp the durable stick record. Measured now from live geometry, not read
    // from a stale field, so the file records where the note actually sits; a
    // load seeds the memo back from it. Null is a real answer and is kept.
    if (isSticky(item)) meta.stuckTo = stuckTo(item)?.id ?? null;
    // And the durable membership record, on any type rather than on one - a
    // fence nested in a bigger fence carries it too. It does the same small job
    // the stick record does, keeping a pixel of drift across a save from losing
    // a grouping somebody plainly made, and one larger one that has no
    // equivalent: a board opened straight into Mobile cannot measure membership
    // at all, since it is measured on Desktop geometry and there is none of that
    // on screen. For that board this key *is* the membership. See seedFences().
    //
    // Written only when there is one, unlike stuckTo, which keeps its null. A
    // note is one item in a hundred and a fence record would otherwise land on
    // every card on the board; `"fence": null` five hundred times is noise in a
    // format whose second promise is that you can read it. Absent means loose,
    // which is also what a fresh measurement says, so the two agree. Deleted
    // rather than left when it goes, or a card dragged out of a fence would keep
    // the stale key it arrived with.
    const fence = fenceOf(item)?.id;
    if (fence) meta.fence = fence;
    else delete meta.fence;
    return { ...item, ...(geometry || null), meta };
  };
  // The two lists a step describes, hoisted out of the literal below because
  // the timeline's fingerprint is taken over exactly these bytes - see
  // docFingerprint(). Taken over what the *file* carries rather than over the
  // live board, because a board written out and read back is not the same
  // object: coordinates round, absent keys take defaults, both layouts are
  // recomputed. Hashing the live board would make every reopened board declare
  // itself stale.
  //
  // Note that the ghosts are already shed from `real` at this point, and that
  // is right: what the fingerprint has to describe is the board a reader will
  // actually get, since that is the board the steps will be replayed against.
  const filedItems = real.map(item => serializeItem(itemIn(item, desktopById.get(item.id))));
  const filedTrash = board.trash.map(t => ({ at: t.at, item: serializeItem(t.item) }));
  const timeline = serializeTimeline(docFingerprint({ items: filedItems, trash: filedTrash }));
  const base = {
    title: board.title,
    view: { pan: { ...board.view.pan }, zoom: board.view.zoom },
    // Board-level: the one style behind the Mobile masthead and the Desktop
    // title card. Also mirrored into settings below (see desktopSettings) so a
    // reader predating the move still finds it.
    mobileHeader: normalizeMobileHeader(board.mobileHeader),
    titleHidden: !!board.titleHidden,
    mediaFit: normalizeMediaFit(board.mediaFit),
    paletteSources: normalizePaletteSources(board.paletteSources),
    // Legacy readers see the Desktop half, matching the Desktop geometry kept in
    // items. New readers use each layout record below.
    settings: { ...desktopSettings, mobileHeader: normalizeMobileHeader(board.mobileHeader) },
    arrangement: board.arrangements.desktop,
    // Desktop stays in the traditional item fields for readers predating
    // profiles. New readers take the active geometry from `layouts`.
    items: filedItems,
    layouts: {
      desktop: {
        items: desktop.map(serializeGeometry),
        settings: cloneSettings(board.layoutSettings.desktop),
        arrangement: board.arrangements.desktop,
      },
      mobile: {
        items: mobile.map(serializeGeometry),
        settings: cloneSettings(board.layoutSettings.mobile),
        arrangement: board.arrangements.mobile,
      },
    },
    // The bin travels with the board. Saving is the moment a board becomes a
    // file you might not open again for a month, and a bin that emptied itself
    // at exactly that moment would be a trapdoor rather than a safety net.
    trash: filedTrash,
    // Pruned against what this file actually holds, which is the *shed* item
    // list plus the bin. Two things fall out of that and both are meant to:
    // a connection to a hint card cannot reach a file, because ghosts are
    // stripped a few lines up and a pair naming one would dangle in every
    // reader; and a connection to a binned card is kept, because restoring
    // that card has to bring its lines back with it.
    //
    // This is the only place dangling pairs are collected. While the app is
    // running they are simply not drawn - see the note over toggleConnection().
    connections: normalizeConnections(board.connections, joinFiled),
    // The Playlist's order, pruned to the same union the connections are. An
    // empty one is written as [] rather than dropped, so a board that had its
    // playlist arranged and then cleared does not silently re-sort on reload.
    audioOrder: normalizeAudioOrder(board.audioOrder, filed),
    // And the tour, on the same terms. Written even when empty for the reason
    // above it: a board whose tour was built and then cleared must not come
    // back carrying the old one from a file that simply omitted the key.
    tour: normalizeTour(board.tour, filed),
  };
  // The step ledger, when there is one. Written in a statement of its own
  // because it has to be *omitted* rather than written as null on a board nobody
  // has changed yet, so a freshly opened and immediately saved file looks
  // exactly as it did before this feature existed - which is the difference
  // between a format that grew a key and one that grew a key that is usually
  // empty.
  //
  // Not pruned against `filed`: a step names cards this board no longer has,
  // and that is the whole of what it is for. What it *does* need is the asset
  // walk in packBoard() to know about it - see timelineHashes().
  //
  // The key is declared here and written below rather than spread in
  // conditionally, so that readers of a filed board - storage.ts asks for
  // `doc.timeline` twice - still see one type with an optional key rather than
  // a union of two shapes.
  const doc: typeof base & {
    timeline?: typeof timeline, hadMusic?: true, ownLook?: true, wallpaper?: Wallpaper,
  } = base;
  if (timeline) doc.timeline = timeline;
  // Omitted while it is the default, for the same reason: a board that never
  // touched its wallpaper saves as it did before the key existed.
  const wallpaper = normalizeWallpaper(board.wallpaper);
  if (wallpaperSaysSomething(wallpaper)) doc.wallpaper = wallpaper;
  // Omitted rather than written false, for the timeline's reason: a board with
  // no music saves exactly as it did before the key existed.
  if (board.hadMusic) doc.hadMusic = true;
  if (board.ownLook) doc.ownLook = true;
  // What a newer build wrote and this one does not know, written back after
  // everything this build owns - see unknownKeys(). A key this build writes
  // itself always wins.
  const open: Record<string, unknown> = doc;
  for (const [key, value] of Object.entries(board.extra)) {
    if (!(key in open) && !KNOWN_KEYS.has(key)) open[key] = value;
  }
  return doc;
}

const serializeItem = (i: Item) => ({
  id: i.id, type: i.type,
  x: round(i.x), y: round(i.y), w: round(i.w), h: round(i.h),
  rot: round(i.rot), z: i.z,
  name: i.name, asset: i.asset, meta: i.meta,
});

/** The memo is written only when there is one - completeLayout() reads its absence. */
const serializeGeometry = (geometry: Geometry) => {
  const out: Geometry = {
    id: geometry.id,
    x: round(geometry.x), y: round(geometry.y),
    w: round(geometry.w), h: round(geometry.h),
    rot: round(geometry.rot), z: geometry.z,
  };
  const memo = geometry.presnap;
  if (memo) {
    out.presnap = {
      x: round(memo.x), y: round(memo.y), w: round(memo.w), h: round(memo.h),
    };
  }
  return out;
};

const round = (n: number) => Math.round(n * 100) / 100;
