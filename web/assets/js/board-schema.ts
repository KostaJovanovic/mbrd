// .mbrd board schema: normalizeBoard() reads untrusted JSON into a valid board
// (cannot throw), serializeBoard() writes the live board back out. Pure data
// transforms — nothing here mutates board state. Below state.ts in the layer
// graph (does not import it).

import { normalizeComments } from './comment-model.ts';
import type { Thread } from './comment-model.ts';
import { SORTS, splitArrangement } from './arrange/arrangements.ts';
import { clamp, isFamily, isHash, isRecord } from './util.ts';
import { serializeTimeline, docFingerprint } from './timeline.ts';
import { clampScale, PAPERS } from './measure.ts';
import { splitAppearance } from './layout-settings.ts';
import {
  board, makeItem, dedupeIds, cleanBoardTitle, cloneSettings, layoutSettingsOf, isJoinEnd, isTv,
  settingsFor, MAX_ITEMS, TRASH_LIMIT, MOBILE_COLUMNS, MOBILE_APPEARANCE_VARS,
  DEFAULT_SETTINGS, DEFAULT_MOBILE_HEADER, DEFAULT_WALLPAPER, MAX_CUSTOM_PARTS, mobileColumnCount,
  normalizeConnections, normalizeAudioOrder, normalizeTour,
} from './board-model.ts';
import type {
  Board, BoardSettings, FontAxis, FontSpec, Geometry, Item,
  LayoutMode, MobileHeader, TrashEntry, Wallpaper, WallpaperPart,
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
    // More than the bin keeps: it may run over while other people are on the board.
    .slice(0, TRASH_LIMIT * 10);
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
  const desktopLocal = desktopRecord.settings
    ? normalizeLayoutSettings(desktopRecord.settings, 'desktop', desktopSettings)
    : layoutSettingsOf(desktopSettings);
  const shape = splitArrangement(desktopRecord.arrangement || legacyArrangement, desktopLocal.arrangeBy);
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
      desktop: { ...desktopLocal, arrangeBy: shape.by },
      mobile: mobileRecord.settings
        ? normalizeLayoutSettings(mobileRecord.settings, 'mobile', mobileSettings)
        : layoutSettingsOf(mobileSettings),
    },
    arrangements: {
      desktop: shape.name,
      mobile: mobileRecord.arrangement || legacyArrangement,
    },
    layouts: {
      desktop: normalizedItems.map(it => desktopById.get(it.id) || geometryOf(it)),
      mobile,
    },
    items: normalizedItems,
    trash: trashItems.map((item, i) => ({ item, at: Number(trash[i].at) || 0, ...binnedBy(trash[i]) })),
    connections: normalizeConnections(src.connections, joinEnds),
    // Pruned to board + bin ids so binned tracks survive restore.
    audioOrder: normalizeAudioOrder(src.audioOrder, ids),
    tour: normalizeTour(src.tour, ids),
    comments: normalizeComments(src.comments, ids),
    // Only a literal true counts: a file that omits it is a board with no music
    // yet, and ui/playlist.ts sets it quietly when an older board holds some.
    hadMusic: src.hadMusic === true,
    // Same rule: absent is a child that follows the look above it.
    ownLook: src.ownLook === true,
    extra: unknownKeys(src),
  };
}

/** Who binned a card, off an entry of the bin (TrashEntry). */
export const binnedBy = (raw: Record<string, unknown>): Pick<TrashEntry, 'by' | 'name' | 'seen'> => ({
  ...(typeof raw.by === 'string' && raw.by ? { by: raw.by.slice(0, 32) } : null),
  ...(typeof raw.name === 'string' && raw.name ? { name: raw.name.slice(0, 32) } : null),
  ...(raw.seen === true ? { seen: true as const } : null),
});

/** Every board.json key this build knows. `versions` is withdrawn and listed so
 *  an old file's copy is dropped. */
const KNOWN_KEYS = new Set([
  'title', 'view', 'mobileHeader', 'titleHidden', 'mediaFit', 'paletteSources', 'wallpaper',
  'settings', 'arrangement', 'items', 'layouts', 'trash', 'connections',
  'audioOrder', 'tour', 'timeline', 'hadMusic', 'ownLook', 'comments', 'versions',
  // The boards inside this one, and a child's picture of itself: the tree's
  // (board-tree.ts), never carried as an unknown key.
  'boards', 'thumb',
]);

/** Unknown keys, written back by serializeBoard() so a newer build's field
 *  survives. `__proto__` is skipped: assigning it sets the prototype. */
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
 * A Look out of a file. Optional keys only when present: an absent `auto` or
 * `derived` is read by withProvenance(), an absent `whimsy` means inherit (0 is
 * off). `whimsy` and `vars` are carried unchecked; ui/look.ts admits each token
 * value before it reaches the CSSOM.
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
  // The floor last: it is grid values only, and a board's own are from sliders
  // that are gone (RETIRED_VARS, ui/look.ts).
  const vars = { ...filed, ...floor };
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
    arrangeBy: SORTS.find(s => s.id === settings.arrangeBy)?.id ?? '',
    // Always a size; `paperShow` says whether it is drawn. Older files say "no
    // sheet" with an empty `paper` and no flag, recovered here.
    paper: paperId || DEFAULT_SETTINGS.paper,
    paperShow: settings.paperShow == null ? paperId !== '' : !!settings.paperShow,
    paperLandscape: !!settings.paperLandscape,
    paperResize: !!settings.paperResize,
  };
}

/** The board's faces, filtered entry by entry and capped: the hash names asset
 *  bytes, the family becomes a CSS name. */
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
    // One or the other: `variable` is only for a .woff2 whose axes are behind
    // Brotli, so ui/fonts.ts still declares a wide weight range.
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

/** How many pictures a Dynamic palette reads by default. The setting is 1-24,
 *  or 0 for every photo (the slider's last stop). */
export const DEFAULT_PALETTE_SOURCES = 12;

export function normalizePaletteSources(value: unknown) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return DEFAULT_PALETTE_SOURCES;
  return n === 0 ? 0 : Math.max(1, Math.min(24, n));
}

/**
 * The wallpaper record for ui/wallpaper.ts; absent means the default (on at
 * Softish only, built-in pieces). A piece name from a newer version is kept.
 * The old single `asset` becomes the first of `customs`.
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
    // Half to five times; near 0 a scaleY erases the name.
    stretch: clamp(Number(header.stretch) || DEFAULT_MOBILE_HEADER.stretch, 50, 500),
    // 100 is `normal` - the face's own line height. See the default above.
    leading: clamp(Number(header.leading) || DEFAULT_MOBILE_HEADER.leading, 60, 250),
    weight: clamp(Math.round(Number(header.weight) || DEFAULT_MOBILE_HEADER.weight), 1, 1000),
    // Signed. Half the band either way reaches the edge; further is clipped.
    offset: clamp(Number.isFinite(Number(header.offset)) ? Number(header.offset) : 0, -50, 50),
    italic: !!header.italic,
    // Absent means on, the default: every board written before this setting
    // existed wrapped its name, and !!undefined would quietly turn that off.
    wrap: header.wrap !== false,
    axes,
  };
}

/** Fonts per board, on the way in and in the menu. */
export const MAX_FONTS = 8;
/** Axes per variable font: Roboto Flex has thirteen, Amstelvar over twenty. */
export const MAX_FONT_AXES = 32;

// ---------------------------------------------------------------------------
// Writing a board
// ---------------------------------------------------------------------------

/**
 * The whole file's board, children under `boards` by id (only those still
 * reachable()), from wherever the screen is in the tree. The packer moves them
 * to `boards/<id>/`; board.json never carries the key.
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
  // Ghost hints never reach a file: nothing would ever clear them there.
  const ghost = new Set(board.items.filter(i => i.type === 'ghost').map(i => i.id));
  const real = ghost.size ? board.items.filter(i => !ghost.has(i.id)) : board.items;
  const shed = (list: Geometry[]) => (ghost.size ? list.filter(g => !ghost.has(g.id)) : list);
  const desktop = shed(completeLayout('desktop'));
  const mobile = shed(completeLayout('mobile'));
  // Ids in this file (items and bin). joinFiled narrows to what a line may
  // reach (isJoinEnd); two sets, since a tour may stop on a sticker.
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
    // Fence membership, on any type. A board opened straight into Mobile cannot
    // measure it, so this key is the membership (seedFences()). Written only
    // when present, and deleted when gone.
    const fence = fenceOf(item)?.id;
    if (fence) meta.fence = fence;
    else delete meta.fence;
    // When it was filed, which tells a TV somebody sent from one of this
    // device's own put away since (arriveTv() in tv.ts).
    if (isTv(item)) meta.at = Date.now();
    return { ...item, ...(geometry || null), meta };
  };
  // The timeline's fingerprint (docFingerprint()) is over exactly what the file
  // carries: the live board would differ after a round trip and read as stale.
  const filedItems = real.map(item => serializeItem(itemIn(item, desktopById.get(item.id))));
  const filedTrash = board.trash.map(t => ({ at: t.at, item: serializeItem(t.item), ...binnedBy(t) }));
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
    // Pruned to what the file holds, bin included so a restored card gets its
    // lines back. The only place dangling pairs are collected.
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
  // The step ledger, omitted (not null) when empty. Not pruned against `filed`:
  // steps name cards the board no longer has (their assets: timelineHashes()).
  // Assigned below, so the type keeps one optional key.
  const doc: typeof base & {
    timeline?: typeof timeline, hadMusic?: true, ownLook?: true, comments?: Thread[], wallpaper?: Wallpaper,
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
  const comments = normalizeComments(board.comments, filed);
  if (comments.length) doc.comments = comments;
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
