// Desktop and Mobile layout profiles, the Mobile column pack, geometry writes
// (snapshotGeom/applyGeom/commitGeom) and the board-wide snap sweep. One module
// because placeMobileItems and completeLayout are mutually recursive.

import {
  itemBounds, latticeBox, cellInset, MIN_SIZE, MAX_SIZE,
} from './geometry.ts';
import { isRecord } from './util.ts';
import { splitAppearance } from './layout-settings.ts';
import { arrange, mobileArrangement, mobileOrder } from './arrange/arrangements.ts';
import { bus, markDirty } from './board-store.ts';
import { commit, commitFolded, dropStacks } from './history.ts';
import type { Command } from './history.ts';
import { setSettle, dropOp } from './timeline.ts';
import {
  board, byId, BOARD_MODES, DEFAULT_SETTINGS, MOBILE_TOP_ROWS,
  MOBILE_MIN_ROWS, MOBILE_BOTTOM_ROWS, mobileColumnCount,
  cloneSettings, layoutSettingsOf, settingsFor, defaultLayoutSettings, isLocked,
} from './board-model.ts';
// Types only.
import type { Geometry, Item, LayoutMode, ItemMeta } from './board-model.ts';
import type { Box } from './geometry.ts';

/** Where an item was before the lattice took it. */
export type Presnap = { x: number, y: number, w: number, h: number };

/** One item's geometry snapshot: GEOM_KEYS fields + presnap memo + loose flag. */
export type GeomSnap = {
  id: string,
  x: number, y: number, w: number, h: number, rot: number, z: number,
  presnap: Presnap | null,
  loose: boolean,
};

/** Partial geometry patch. presnap is unknown because applyGeom() validates via usableMemo(). */
export type GeomPatch =
  { id: string } & Partial<Omit<GeomSnap, 'id' | 'presnap'>> & { presnap?: unknown };
import {
  isRider, attachRiders, stuckPlacement, restick, stuckFollowers, startSettling, nudgeFresh,
} from './sticky.ts';
import { isFence, refence, refenceAround, mobileRuns, fenceFollowers } from './fences.ts';

/** A geometry snapshot entry as a plain rectangle, for the containment tests. */
const boxOf = (g: { x: number, y: number, w: number, h: number, rot?: number }): Box =>
  ({ x: g.x, y: g.y, w: g.w, h: g.h, rot: g.rot || 0 });

/** The four fields snapping moves, and the four a presnap memo remembers. */
const SNAP_KEYS = ['x', 'y', 'w', 'h'] as const;

const MOBILE_PACK_EPSILON = 1e-9;

/** Half the gap around a card: cellInset + half the user spacing. Additive so spacing 0 matches the pre-setting layout. */
function mobileSeam(step: number, spacing = 0) {
  return cellInset(step) + Math.max(0, spacing || 0) / 2;
}

/** Number of Mobile grid cells needed to contain one unrotated side. */
function mobileCellSpan(side: number, step: number, maximum = Number.POSITIVE_INFINITY, spacing = 0) {
  const seam = 2 * mobileSeam(step, spacing);
  return Math.min(
    Math.max(Math.ceil((side + seam) / step - MOBILE_PACK_EPSILON), 1),
    maximum,
  );
}

/** First full grid row below every item that is staying where it is. */
function mobilePackStartRow(obstacles: Item[], step: number) {
  const bounds = itemBounds(obstacles);
  if (!bounds) return 0;
  return Math.max(
    0,
    Math.ceil((MOBILE_TOP_ROWS * step - bounds.y0) / step - MOBILE_PACK_EPSILON),
  );
}

/** Mark the cells an existing (non-packed) item occupies. Inverse of the placement arithmetic, seam included. */
function claimBlocked(
  occupied: Set<number>, box: Item, step: number, columns: number, spacing: number,
) {
  const bounds = itemBounds([box]);
  if (!bounds) return;
  const inset = mobileSeam(step, spacing);
  const c0 = Math.max(0, Math.floor(
    (bounds.x0 - inset) / step + columns / 2 + MOBILE_PACK_EPSILON));
  const c1 = Math.min(columns - 1, Math.ceil(
    (bounds.x1 + inset) / step + columns / 2 - MOBILE_PACK_EPSILON) - 1);
  const r0 = Math.max(0, Math.floor(
    MOBILE_TOP_ROWS - (bounds.y1 + inset) / step + MOBILE_PACK_EPSILON));
  const r1 = Math.ceil(
    MOBILE_TOP_ROWS - (bounds.y0 - inset) / step - MOBILE_PACK_EPSILON) - 1;
  for (let row = r0; row <= r1; row++) {
    for (let col = c0; col <= c1; col++) occupied.add(row * columns + col);
  }
}

/** Row-major first-fit. Obstacles set the first free row; blockers hold only
 *  their cells (anchored cards survive a Rearrange). */
export function packMobileGrid(
  items: Item[], obstacles: Item[], step: number, columns: number, spacing = 0,
  blockers: Item[] = [],
): Item[] {
  // Integer key (row * columns + col) instead of template strings — collision-free and fast.
  const occupied = new Set<number>();
  const startRow = mobilePackStartRow(obstacles, step);
  const inset = mobileSeam(step, spacing);
  for (const held of blockers) claimBlocked(occupied, held, step, columns, spacing);
  const open = (col: number, row: number, cols: number, rows: number) => {
    for (let y = row; y < row + rows; y++) {
      for (let x = col; x < col + cols; x++) {
        if (occupied.has(y * columns + x)) return false;
      }
    }
    return true;
  };
  const claim = (col: number, row: number, cols: number, rows: number) => {
    for (let y = row; y < row + rows; y++) {
      for (let x = col; x < col + cols; x++) occupied.add(y * columns + x);
    }
  };
  /** Any free cell at all in this row - the weakest test, for the floor below. */
  const anyOpen = (row: number) => {
    for (let x = 0; x < columns; x++) if (!occupied.has(row * columns + x)) return true;
    return false;
  };

  // Floor optimization: skip rows that are completely full. A floor, not a
  // cursor — a narrow card may still fit a gap above the last placement.
  let floor = startRow;
  return items.map(item => {
    const cols = mobileCellSpan(item.w, step, columns, spacing);
    const rows = mobileCellSpan(item.h, step, Number.POSITIVE_INFINITY, spacing);
    let row = floor;
    let col = 0;
    let found = false;
    while (!found) {
      for (col = 0; col <= columns - cols; col++) {
        if (open(col, row, cols, rows)) {
          found = true;
          break;
        }
      }
      if (!found) {
        // Row fully occupied — advance the floor.
        if (row === floor && !anyOpen(row)) floor = row + 1;
        row++;
      }
    }
    claim(col, row, cols, rows);
    const left = (-columns / 2 + col) * step;
    const top = (MOBILE_TOP_ROWS - row) * step;
    return {
      ...item,
      // Anchor to the cell seam, not the centre — deterministic and keeps the box inside its cells.
      x: left + inset + item.w / 2,
      y: top - inset - item.h / 2,
      rot: 0,
    };
  });
}

/** A fence on Mobile: a full-width band, one row deep. Sized to fitMobile's content width so the clamp is a no-op. */
function bandBox(fence: Item, step: number, columns: number, spacing: number): Item {
  const inset = mobileSeam(step, spacing);
  return {
    ...fence,
    w: Math.max(MIN_SIZE, mobileBoardWidth(step, columns) - 2 * inset),
    h: Math.max(MIN_SIZE, step - 2 * inset),
    rot: 0,
  };
}

/** One pack per fence run, each below the last. Returns in the caller's order
 *  (placeMobileItems pairs by index). */
function packRuns(
  items: Item[], obstacles: Item[], step: number, columns: number, spacing: number,
  blockers: Item[] = [],
): Item[] {
  const runs = mobileRuns(items);
  if (runs.length === 1 && !runs[0].band) {
    return packMobileGrid(items, obstacles, step, columns, spacing, blockers);
  }
  const placed: Item[] = [];
  const behind = [...obstacles];
  for (const run of runs) {
    if (run.band) {
      const [band] = packMobileGrid(
        [bandBox(run.band!, step, columns, spacing)], behind, step, columns, spacing,
        blockers);
      if (band) { placed.push(band); behind.push(band); }
    }
    const got = packMobileGrid(run.items, behind, step, columns, spacing, blockers);
    placed.push(...got);
    behind.push(...got);
  }
  const found = new Map(placed.map(item => [item.id, item]));
  return items.map(item => found.get(item.id)).filter((item): item is Item => !!item);
}

/** Fit and pack into the Mobile column, snapped and unsnapped separately; the
 *  presnap memo keeps the unsnapped place. */
export function placeMobileItems(
  items: Item[],
  obstacles: Item[] = board.items,
  options: {
    step?: number, snap?: boolean, preserveSize?: boolean,
    columns?: number, spacing?: number, blockers?: Item[],
  } = {},
): Item[] {
  const step = options.step && options.step > 0 ? options.step : baseStep();
  const snap = options.snap ?? board.settings.snap;
  const preserveSize = options.preserveSize === true;
  const columns = mobileColumnCount(options.columns ?? board.settings.mobileColumns);
  const spacing = Math.max(0, options.spacing ?? board.settings.spacing ?? 0);
  // Anchored cards hold their own cells (see packMobileGrid). Title/ghost filtered out as below.
  const blockers = (options.blockers || [])
    .filter(it => it.type !== 'title' && it.type !== 'ghost');
  // Title card has no Mobile geometry; hints are leaving. Neither should set the pack floor.
  obstacles = obstacles.filter(it => it.type !== 'title' && it.type !== 'ghost');
  const clean = (item: Item) => {
    const presnap = usableMemo(item.meta?.presnap);
    const { presnap: _oldPresnap, ...meta } = item.meta || {};
    const source = presnap ? { ...item, ...presnap } : item;
    return fitMobile({ ...source, meta, rot: 0 }, true, step, columns, spacing);
  };
  const rawItems = items.map(clean);
  const unsnapped = (item: Item) => {
    const pre = usableMemo(item.meta?.presnap);
    return fitMobile(pre ? { ...item, ...pre } : item, false, step, columns, spacing);
  };
  const rawObstacles = obstacles.map(unsnapped);
  // Blockers are measured at their final position — unsnapped pass uses presnap.
  const rawBlockers = blockers.map(unsnapped);
  const raw = packRuns(rawItems, rawObstacles, step, columns, spacing, rawBlockers);
  if (!snap) return raw;

  const liveItems = preserveSize
    ? items.map((item: Item) => {
        const { presnap: _oldPresnap, ...meta } = item.meta || {};
        return fitMobile({ ...item, meta, rot: 0 }, true, step, columns, spacing);
      })
    : rawItems.map((item: Item) => {
        const box = latticeBox(item, step);
        return fitMobile({ ...item, w: box.w, h: box.h }, false, step, columns, spacing);
      });
  const liveObstacles = obstacles.map((item: Item) => fitMobile(item, false, step, columns, spacing));
  const liveBlockers = blockers.map((item: Item) => fitMobile(item, false, step, columns, spacing));
  return packRuns(
    liveItems, liveObstacles, step, columns, spacing, liveBlockers,
  ).map((item, index) => ({
    ...item,
    meta: {
      ...item.meta,
      presnap: {
        x: raw[index].x,
        y: raw[index].y,
        w: raw[index].w,
        h: raw[index].h,
      },
    },
  }));
}

/** Reflow the live Mobile board after its column count or its gap changes. */
export function repackMobileBoard() {
  if (!board.items.length) return;
  const ordered = [...board.items].sort((a, b) =>
    b.y - a.y || a.x - b.x || a.id.localeCompare(b.id));
  const before = snapshotGeom(ordered.map(item => item.id));
  // Riders follow their host, not the pack. Title card excluded.
  // Anchored cards are blockers (hold their cells) and are not packed.
  const held = ordered.filter(it => !isRider(it) && it.type !== 'title' && isLocked(it));
  const heldIds = new Set(held.map(it => it.id));
  const packable = ordered.filter(it =>
    !isRider(it) && it.type !== 'title' && !heldIds.has(it.id));
  const riders = ordered.filter(isRider);
  const target = new Map(
    placeMobileItems(packable, [], { blockers: held }).map(item => [item.id, item]),
  );
  attachRiders(riders, target, (note, hostSrc, hostDst) => {
    const at = stuckPlacement(note, hostSrc, hostDst);
    return { ...note, x: at.x, y: at.y };
  });
  applyGeom(before.map(geometry => {
    const item = target.get(geometry.id);
    if (!item) return geometry;          // a rider whose host vanished: leave it
    return {
      ...geometry,
      x: item.x,
      y: item.y,
      w: item.w,
      h: item.h,
      rot: item.rot,
      // Validated through usableMemo().
      presnap: usableMemo(item.meta?.presnap),
    };
  }));
  commitGeom('Reflow the Mobile board', before, ordered.map(item => item.id), {
    preservePresnap: true,
  });
}

/** The stored grid step (not the zoom-dependent on-screen one). Exported for main.ts's Rearrange. */
export function baseStep() {
  return board.settings.gridStep > 0 ? board.settings.gridStep : 64;
}

const GEOM_KEYS = ['x', 'y', 'w', 'h', 'rot', 'z'] as const;

/** Fit a patched copy to the live board mode, then copy `keys` back, so an
 *  out-of-range value never lands on the item. */
function fitOnto(it: Item, patch: Partial<Pick<Item, GeomKey>>, keys: readonly GeomKey[]): void {
  // SAFETY: fitBoardMode() returns its input on Desktop and a spread of it with new numbers
  // on Mobile. Neither adds or removes a key, so the copy of an Item made here stays an Item.
  const next = fitBoardMode({ ...it, ...patch }) as Item;
  for (const key of keys) it[key] = next[key];
}

/** The keys either list may name, all numbers, so one assignment serves. */
type GeomKey = 'x' | 'y' | 'w' | 'h' | 'rot' | 'z';

/** Write or forget the presnap memo. Copied: it comes off a snapshot the
 *  history still holds. */
function writePresnap(it: Item, presnap: Presnap | null | undefined): void {
  if (presnap) it.meta = { ...it.meta, presnap: { ...presnap } };
  else forgetPresnap(it);
}

/** The fixed width of the Mobile board in world units. */
export function mobileBoardWidth(
  step = baseStep(),
  columns = mobileColumnCount(),
) {
  return mobileColumnCount(columns) * step;
}

/** The Mobile width from the Mobile profile's own settings, whatever is on
 *  screen: the Desktop title card must cap its font as the masthead does. */
export function mobileBoardWorldWidth() {
  const profile = profileOf('mobile');
  return mobileColumnCount(profile.mobileColumns) * profile.step;
}

/** One layout's own step and gap, whichever layout is on screen. */
function profileOf(mode: LayoutMode) {
  const profile = board.layoutSettings[mode] || defaultLayoutSettings(mode);
  return {
    mobileColumns: profile.mobileColumns,
    snap: profile.snap,
    step: profile.gridStep > 0 ? profile.gridStep : DEFAULT_SETTINGS.gridStep,
    spacing: Math.max(0, profile.spacing || 0),
  };
}

/** The highest world-space edge of the Mobile board. */
export function mobileBoardTop(step = baseStep()) {
  return MOBILE_TOP_ROWS * step;
}

/** The Mobile board's lower edge: at least 25 rows, and 15 clear rows below the
 *  lowest item. */
export function mobileBoardBottom(items = board.items) {
  const step = baseStep();
  const minimum = mobileBoardTop() - MOBILE_MIN_ROWS * step;
  const bounds = itemBounds(items);
  return bounds ? Math.min(minimum, bounds.y0 - MOBILE_BOTTOM_ROWS * step) : minimum;
}

/** An Item or a Geometry record, which carries no `meta`. */
type GeomSource = Geometry & { meta?: ItemMeta };

export const geometryOf = (it: GeomSource): Geometry => {
  // SAFETY: the cast is the loop below it - GEOM_KEYS names exactly the fields
  // a Geometry has beyond its id, so the object is complete by the next line.
  // A key added to Geometry and not to GEOM_KEYS is what this would not catch,
  // which is why the two are written next to each other.
  const out = { id: it.id } as Geometry;
  for (const key of GEOM_KEYS) out[key] = it[key];
  const presnap = usableMemo(it.meta?.presnap);
  if (presnap) out.presnap = { ...presnap };
  return out;
};

export function normalizeLayout(raw: unknown, items: Item[]): Geometry[] {
  if (!Array.isArray(raw)) return [];
  const ids = new Set(items.map(it => it.id));
  const seen = new Set<unknown>();
  const out: Geometry[] = [];
  for (const entry of raw) {
    // One key at a time, out of a file: `raw` is whatever board.json carried.
    if (!isRecord(entry)) continue;
    const value = entry;
    if (typeof value.id !== 'string' || !ids.has(value.id) || seen.has(value.id)) continue;
    // Number() rather than the unary +, which is the same conversion said in a
    // way that takes an `unknown` - and every one of these came out of a file.
    if (!GEOM_KEYS.every(key => Number.isFinite(Number(value[key])))) continue;
    const w = Math.min(Math.max(Number(value.w), MIN_SIZE), MAX_SIZE);
    const h = Math.min(Math.max(Number(value.h), MIN_SIZE), MAX_SIZE);
    // The memo as usableMemo() reads it: the same four numbers the spread used
    // to copy, minus anything else a hand-written file put beside them.
    const presnap = usableMemo(value.presnap);
    const geometry: Geometry = {
      id: value.id,
      x: Number(value.x), y: Number(value.y), w, h,
      rot: Number(value.rot), z: Number(value.z),
    };
    // Assigned rather than spread, because the key must be *absent* and not
    // present-and-undefined: writeLayout() tells the two apart.
    if (presnap) geometry.presnap = presnap;
    out.push(geometry);
    seen.add(value.id);
  }
  return out;
}

export function layoutMap(layout: Geometry[] | null | undefined): Map<string, Geometry> {
  return new Map((layout || []).map(geometry => [geometry.id, geometry]));
}

/** An item or its Geometry record: completeLayout() fits saved records. */
type Fittable = { type?: string, x: number, y: number, w: number, h: number };

/** Keep an item inside the selected-width Mobile strip. */
export function fitMobile<T extends Fittable>(
  it: T,
  scaleHeight = false,
  step = baseStep(),
  columns = mobileColumnCount(),
  spacing = 0,
) {
  // Not the title card: completeLayout() parks it above the top edge, and the
  // clamp below would drag it back.
  if (it.type === 'title') return { ...it };
  const width = mobileBoardWidth(step, columns);
  // The seam the packer will actually leave, gap included - otherwise a card
  // fitted to the full strip is exactly as wide as the columns it claims, and
  // the gap has nowhere to come from but the far edge of the board.
  const inset = mobileSeam(step, spacing);
  const contentWidth = Math.max(MIN_SIZE, width - 2 * inset);
  const oldWidth = Math.min(Math.max(Number.isFinite(it.w) ? it.w : MIN_SIZE, MIN_SIZE), MAX_SIZE);
  const ratio = oldWidth > contentWidth ? contentWidth / oldWidth : 1;
  const w = Math.min(oldWidth, contentWidth);
  const h0 = Math.min(Math.max(Number.isFinite(it.h) ? it.h : MIN_SIZE, MIN_SIZE), MAX_SIZE);
  const h = scaleHeight ? Math.max(MIN_SIZE, h0 * ratio) : h0;
  const half = w / 2;
  const x = Math.min(
    Math.max(Number.isFinite(it.x) ? it.x : 0, -width / 2 + inset + half),
    width / 2 - inset - half,
  );
  const y0 = Number.isFinite(it.y) ? it.y : 0;
  const y = Math.min(y0, mobileBoardTop(step) - inset - h / 2);
  return { ...it, x, y, w, h };
}

export const fitBoardMode = <T extends Fittable>(it: T, scaleHeight = false) =>
  board.layoutMode === 'mobile'
    ? fitMobile(it, scaleHeight, baseStep(), mobileColumnCount(), board.settings.spacing)
    : it;

/** Give every live item geometry in one profile. New ones are placed so
 *  switching never drops a card on another. */
export function completeLayout(mode: LayoutMode): Geometry[] {
  const map = layoutMap(board.layouts[mode]);
  if (mode === 'mobile') {
    // The inactive profile's own gap, not the live board's. This runs while
    // Desktop is on screen, where board.settings.spacing is Desktop's 12.
    const { step, spacing, snap, mobileColumns } = profileOf('mobile');
    const columns = mobileColumnCount(mobileColumns);
    const known = [];
    const missing = [];
    // A fenced board is packed whole every time, from Desktop membership:
    // appending would leave a new fence alone at the bottom. The cost is that
    // hand-arranged Mobile positions do not survive a trip to Desktop.
    const fenced = board.items.some(isFence);
    // A stuck note rides its host: not packed, not an obstacle.
    const riders = [];
    for (const it of board.items) {
      // Mobile never mounts the title card (the masthead is the title), so it is
      // parked above the top edge: left in place, its unseen box is an obstacle.
      if (it.type === 'title') {
        map.set(it.id, geometryOf({
          ...it, x: 0, y: mobileBoardTop(step) + step + it.h / 2, rot: 0,
        }));
        continue;
      }
      if (isRider(it)) { riders.push(it); continue; }
      const saved = fenced ? null : map.get(it.id);
      if (!saved) {
        missing.push(it);
        continue;
      }
      const presnap = saved.presnap;
      const geometry = geometryOf(fitMobile(saved, false, step, columns, spacing));
      // A copy, not the saved memo itself, and only when there is one - see the
      // note on the same pattern in completeLayout().
      if (presnap) geometry.presnap = { ...presnap };
      map.set(it.id, geometry);
      known.push({
        ...it,
        ...geometry,
        meta: geometry.presnap
          ? { ...it.meta, presnap: { ...geometry.presnap } }
          : it.meta,
      });
    }
    const packed = placeMobileItems(missing, known, {
      step,
      snap,
      columns,
      spacing,
    });
    for (const item of packed) map.set(item.id, geometryOf(item));
    const stranded = attachRiders(riders, map, (note, hostSrc, hostDst) => {
      const at = stuckPlacement(note, hostSrc, hostDst);
      return geometryOf({ ...fitMobile(note, false, step, columns, spacing), x: at.x, y: at.y });
    });
    // A rider whose host never resolved - deleted, or a stuck-to-stuck cycle -
    // is packed after all, so it is at least visible somewhere.
    if (stranded.size) {
      const rest = riders.filter(r => stranded.has(r.id));
      const extra = placeMobileItems(rest, [...known, ...packed], {
        step, snap, columns, spacing,
      });
      for (const item of extra) map.set(item.id, geometryOf(item));
    }
    // Non-null: the loop above gives every item a record - the title card, each
    // rider, every saved card and every packed one - and the stranded pass just
    // above covers the riders it could not place against a host.
    const out = board.items.map(item => map.get(item.id)!);
    board.layouts.mobile = out;
    return out;
  }

  // Desktop: an item with no geometry here is placed, not copied off the live
  // board, which still holds the Mobile column fit.
  const known = [];
  const missing = [];
  const riders = [];
  for (const it of board.items) {
    const saved = map.get(it.id);
    if (saved) { known.push({ ...it, ...saved }); continue; }
    // Furniture places itself: the title card and fences are not packed.
    if (it.type === 'title' || isFence(it)) {
      map.set(it.id, geometryOf(it));
      known.push(it);
      continue;
    }
    // A note stuck to something rides its host here exactly as it does on Mobile,
    // rather than taking a slot of its own in the wall.
    if (isRider(it)) { riders.push(it); continue; }
    missing.push(it);
  }

  if (missing.length) {
    const { step, spacing, snap } = profileOf('desktop');
    // In the Feed's order, the sequence scrolled through on the phone.
    const ordered = mobileOrder(missing, { name: board.arrangements.mobile });
    // The Feed's masonry (packColumns in arrange/columns.ts), below what is
    // placed; saved positions are never touched.
    const bounds = known.length ? itemBounds(known) : null;
    const center = bounds
      ? { x: (bounds.x0 + bounds.x1) / 2, y: bounds.y0 - spacing - step }
      : { x: 0, y: 0 };
    const spots = arrange(ordered, {
      name: 'masonry',
      center,
      spacing,
      cellStep: snap ? step : 0,
      obstacles: known,
    });
    ordered.forEach((it, i) => {
      const at = spots[i];
      if (at) map.set(it.id, geometryOf({ ...it, x: at.x, y: at.y }));
    });
  }

  // Riders last, so their hosts have somewhere to be first.
  const stranded = attachRiders(riders, map, (note, hostSrc, hostDst) => {
    const at = stuckPlacement(note, hostSrc, hostDst);
    return geometryOf({ ...note, x: at.x, y: at.y });
  });
  // A rider whose host never resolved - deleted, or a stuck-to-stuck cycle - is
  // left where it is, which is at least somewhere. The Mobile branch packs it
  // instead; here there is no packer running by then and one note at the live
  // coordinates is a smaller wrong than none.
  for (const note of riders) {
    if (stranded.has(note.id) && !map.has(note.id)) map.set(note.id, geometryOf(note));
  }

  const out = [];
  for (const it of board.items) {
    let geometry = map.get(it.id);
    // Everything above should have set one; this is the backstop, not the path.
    if (!geometry) geometry = geometryOf(it);
    out.push(geometry);
  }
  board.layouts[mode] = out;
  return out;
}

export function captureLayout(mode = board.layoutMode) {
  board.layouts[mode] = board.items.map(geometryOf);
}

/** Save the active layout's private settings and refresh the shared look. */
export function captureLayoutSettings(mode = board.layoutMode) {
  const { shared } = splitAppearance(board.settings.appearance);
  // Through the live settings rather than a bare `{ appearance }`: cloneSettings
  // takes a whole settings record and only the deep copy of the look is read
  // back out, which is what this line always wanted from it.
  board.sharedAppearance = cloneSettings({ ...board.settings, appearance: shared }).appearance;
  board.layoutSettings[mode] = layoutSettingsOf(board.settings);
  board.arrangements[mode] = board.arrangement;
}

/** Make one layout's settings and arrangement the live compatibility surface. */
export function activateLayoutSettings(mode: LayoutMode) {
  if (mode === 'mobile') {
    // The one key that has to be pinned, now that showing a sheet and choosing
    // a size are two settings: with this false nothing is drawn, so the size
    // and the orientation under it are inert rather than wrong, and the Mobile
    // profile keeps whichever sheet the board would put up if it went back.
    board.layoutSettings.mobile.paperShow = false;
    board.layoutSettings.mobile.paperResize = false;
    // Spacing is not pinned: a column can have gaps (zero is only the default).
  }
  const fonts = (board.layoutSettings.desktop.fonts || [])
    .map(font => ({ ...font }));
  board.layoutSettings.desktop.fonts = fonts.map(font => ({ ...font }));
  board.layoutSettings.mobile.fonts = fonts.map(font => ({ ...font }));
  const profile = board.layoutSettings[mode] || defaultLayoutSettings(mode);
  board.layoutSettings[mode] = cloneSettings(profile);
  board.settings = settingsFor(profile, board.sharedAppearance);
  // Older boards carry a shape such as `spiral` for Mobile, which a column
  // cannot make: mobileArrangement() answers with the nearest order. The stored
  // id is not rewritten.
  const stored = board.arrangements[mode];
  board.arrangement = mode === 'mobile'
    ? mobileArrangement(stored)
    : (stored || 'spiral');
}

export function writeLayout(layout: Geometry[]) {
  const map = layoutMap(layout);
  const ids: string[] = [];
  for (const it of board.items) {
    const saved = map.get(it.id);
    if (!saved) continue;
    fitOnto(it, saved, GEOM_KEYS);
    writePresnap(it, saved.presnap);
    ids.push(it.id);
  }
  // Walked over board.items rather than over the layout, so an id in the file
  // that is on no card is skipped rather than looked up and dropped - and the
  // event carries the ids in board order.
  if (ids.length) bus.emit('geom', ids);
}

/** Whether a string names one of the two profiles. See setBoardMode() below. */
const isLayoutMode = (v: unknown): v is LayoutMode =>
  BOARD_MODES.some(mode => mode === v);

/**
 * Switch the live profile: geometry, arrangement and settings, not content or
 * colours. The undo stack goes, since its closures would write one layout's
 * places into the other; the Timeline keeps the two apart.
 */
export function setBoardMode(mode: string | null) {
  // Unchecked input: a stored preference or a `data-cmd`.
  if (!isLayoutMode(mode) || mode === board.layoutMode) return false;
  captureLayout();
  captureLayoutSettings();
  const generated = mode === 'mobile' && !(board.layouts.mobile || []).length && board.items.length;
  board.layoutMode = mode;
  activateLayoutSettings(mode);
  writeLayout(completeLayout(mode));
  dropStacks();
  if (generated) markDirty();
  bus.emit('layout', mode);
  bus.emit('settings', 'profile');
  return true;
}

// A trip through the Timeline ends with the second half of a switch, onto the
// layout on screen. See restore() in timeline.ts.
setSettle((moved, was) => {
  // What a moved card is stuck to and fenced by is asked again. Not on Mobile,
  // where a note is packed away from its host and would lose it.
  if (board.layoutMode !== 'mobile') {
    const ids = moved.map(it => it.id);
    restick(ids);
    refence(ids);
    refenceAround([...moved, ...was].filter(isFence).map(boxOf));
  }
  activateLayoutSettings(board.layoutMode);
  writeLayout(completeLayout(board.layoutMode));
});

/**
 * The ids plus everything stuck to them or fenced by them, to a fixed point: a
 * note on a card inside a fence travels with the fence.
 */
export function travelling(ids: Iterable<string>) {
  const out = [...ids];
  // A Set beside the array: the array keeps the order, the Set keeps it linear.
  const have = new Set(out);
  for (let grew = true; grew;) {
    grew = false;
    for (const id of [...stuckFollowers(out), ...fenceFollowers(out)]) {
      if (have.has(id)) continue;
      have.add(id);
      out.push(id);
      grew = true;
    }
  }
  return out;
}

/** Geometry snapshot for a set of ids - the before/after pair of a drag. */
export function snapshotGeom(ids: Iterable<string>): GeomSnap[] {
  return [...ids].map(id => {
    const it = byId(id);
    if (!it) return null;
    // SAFETY: the cast is the loop below it, as in geometryOf() - GEOM_KEYS
    // names every number a snapshot holds, and the two fields after it fill the
    // rest, so the object is complete before anything reads it.
    const g = { id } as GeomSnap;
    for (const k of GEOM_KEYS) g[k] = it[k];
    const presnap = usableMemo(it.meta?.presnap);
    g.presnap = presnap ? { ...presnap } : null;
    // Not geometry: `loose` (sticky.ts) changes only with a move, so it rides in
    // that move's undo entry.
    g.loose = !!it.meta?.loose;
    return g;
  }).filter((g): g is GeomSnap => !!g);
}

/** Write a geometry snapshot back onto the items (live, not undoable). */
export function applyGeom(snap: GeomPatch[]) {
  const ids: string[] = [];
  for (const g of snap) {
    const it = byId(g.id);
    if (!it) continue;
    fitOnto(it, g, GEOM_KEYS);
    // `in` rather than truthiness, and that is the difference from the other
    // two: a patch that says nothing about presnap must leave it alone, where a
    // patch carrying an explicit null is asking for it to be forgotten.
    if ('presnap' in g) writePresnap(it, usableMemo(g.presnap));
    if ('loose' in g) writeLoose(it, !!g.loose);
    ids.push(g.id);
  }
  // Unguarded: a drag frame is announced even if every id has been deleted.
  bus.emit('geom', ids);
}

/** Close a drag or resize into one undo entry; `before` is the snapshot from its
 *  start. */
export function commitGeom(
  label: string,
  before: GeomSnap[],
  driven?: string[],
  options: { preservePresnap?: boolean, fold?: Command | null } = {},
): Command | null {
  let after = snapshotGeom(before.map(b => b.id));
  // Paired by id, never by index: snapshotGeom() drops a card deleted
  // mid-gesture, so `after` can be a subset.
  const wasById = new Map(before.map(b => [b.id, b]));
  // Non-null at every call: `after` was built from `before`'s own ids.
  const was = (a: GeomSnap) => wasById.get(a.id)!;
  // The undo half narrowed to the survivors, so both name the same items.
  const kept = after.map(was);
  // `loose` counts as a change: on a snapped board a drop onto a card can end
  // exactly where it began, and still needs an undo entry.
  const changed = after.some(a =>
    a.loose !== was(a).loose || GEOM_KEYS.some(k => a[k] !== was(a)[k]));
  if (!changed) {
    // Align on cards already aligned declared its rule and commits nothing.
    dropOp();
    return null;
  }
  // Placed by hand while snapping was on: this *is* where the item belongs
  // now, so it gives up its memory of where it sat before the board was laid
  // on the lattice. Turning snapping off later leaves it exactly here.
  if (board.settings.snap && !options.preservePresnap) {
    for (const a of after) {
      const b = was(a);
      // Resizing forgets the memo. A move carries it to the new centre, keeping
      // the remembered size (below). Rotation and z change no snapped box.
      if (a.w !== b.w || a.h !== b.h) forgetPresnap(byId(a.id));
      else if (a.x !== b.x || a.y !== b.y) carryPresnap(byId(a.id), a.x, a.y);
    }
    after = snapshotGeom(after.map(a => a.id));
  }
  // What the gesture held: only these re-ask where they are stuck (restick()).
  // Inside the committed pair, so undo re-asks too; the sticking memo must not
  // outlive the geometry. A resized fence re-parents cards nobody touched
  // (refenceAround(), old and new box). Desktop only: a Mobile fence is a band.
  const resized: Box[] = [];
  if (driven && board.layoutMode !== 'mobile') {
    // A Set rather than driven.includes() inside the loop over `after`: the same
    // quadratic travelling()'s header (above) warns a growing loop against.
    const drivenSet = new Set(driven);
    for (const a of after) {
      const b = was(a);
      if (!drivenSet.has(b.id) || !isFence(byId(b.id))) continue;
      if (a.w === b.w && a.h === b.h) continue;
      resized.push(boxOf(b), boxOf(a));
    }
  }
  const move = (snap: GeomSnap[]) => {
    // Only what was put down starts settling (sticky.ts); undo too. Before the
    // 'geom' it is painted on, or a note pinned until now keeps its pin.
    if (driven) startSettling(driven);
    applyGeom(snap);
    if (!driven) return;
    restick(driven);
    // And a new fence moved into place waits another ten seconds to anchor.
    nudgeFresh(driven);
    refence(driven);
    refenceAround(resized);
  };
  // Weighted: a whole-board drag is where history's memory goes. The fifth
  // argument puts the geometry back while the ledger takes its pre-image, since
  // the cards already sit at `after` and it would record an empty step; with
  // applyGeom(), so restick() and settling run once, forward. `fold` is the
  // entry this continues (a held arrow key).
  const redo = () => move(after), undo = () => move(kept);
  if (options.fold) {
    return commitFolded(options.fold, label, redo, undo, kept.length * 2, () => applyGeom(kept));
  }
  return commit(label, redo, undo, kept.length * 2, () => applyGeom(kept));
}

/**
 * Set or clear `loose`, with a restick(): sticky.ts reads the flag in front of
 * its memo. No-op when unchanged, since a drag calls this every frame.
 */
function writeLoose(it: Item, loose: boolean) {
  if (loose === !!it.meta?.loose) return;
  if (loose) it.meta = { ...it.meta, loose: true };
  else { const { loose: _drop, ...rest } = it.meta || {}; it.meta = rest; }
  restick([it.id]);
}

function forgetPresnap(it: Item | null | undefined) {
  if (!it?.meta || !('presnap' in it.meta)) return;
  const { presnap, ...rest } = it.meta;
  it.meta = rest;
}

/** Carry a presnap memo to the card's new place, keeping its size, so unsnap
 *  restores proportion without teleporting. */
function carryPresnap(it: Item | null | undefined, x: number, y: number) {
  if (!it) return;
  const pre = usableMemo(it.meta?.presnap);
  if (!pre) return;
  it.meta = { ...it.meta, presnap: { ...pre, x, y } };
}

/** A memo is four finite numbers with a size that is actually a size. */
export function usableMemo(pre: unknown): Presnap | null {
  // One key at a time and each one checked, because a memo arrives from a
  // .mbrd like everything else - see the note over unsnapAll().
  if (!isRecord(pre)) return null;
  // SNAP_KEYS' four, one at a time so typeof narrows them.
  const { x, y, w, h } = pre;
  if (typeof x !== 'number' || typeof y !== 'number'
    || typeof w !== 'number' || typeof h !== 'number') return null;
  const ok = Number.isFinite(x) && Number.isFinite(y)
    && Number.isFinite(w) && Number.isFinite(h);
  if (!ok || w < MIN_SIZE || h < MIN_SIZE || w > MAX_SIZE || h > MAX_SIZE) return null;
  return { x, y, w, h };
}

// ---------------------------------------------------------------------------
// Snapping the whole board — setting + geometry in one commit so undo
// does not leave the checkbox ticked while the board is off the lattice.
// ---------------------------------------------------------------------------

// Snapping on puts every item on the lattice at once; off puts it back from
// `meta.presnap`, which is saved with the board. The step is the base step, not
// the zoomed gridStep(), and edges land on the lattice, not centres
// (latticeBox(), shared with canvas/input.ts).

/**
 * Where a card's own shape puts it on the lattice, or null for the plain
 * latticeBox(). Injected by canvas/picture-shape.ts, which knows a picture's
 * proportion; unwired, every card snaps side by side.
 */
type LatticeShape = (it: Item, step: number) => SnapBox | null;
let latticeShape: LatticeShape = () => null;
export function setLatticeShape(fn: LatticeShape) { latticeShape = fn; }

export function snapAll(snapTo?: boolean) {
  const step = baseStep();
  const before: SnapState[] = [], after: SnapState[] = [];
  // A rider is on its host, not the lattice, and follows it below. isRider(),
  // not isPinned(): a sticker still settling must not be swept off its card.
  const riders: Item[] = [], placed = new Map<string, SnapBox>();
  const push = (it: Item, box: SnapBox, pre: unknown, memo: unknown) => {
    before.push({ id: it.id, x: it.x, y: it.y, w: it.w, h: it.h, pre });
    after.push({ id: it.id, x: box.x, y: box.y, w: box.w, h: box.h, pre: memo });
  };
  for (const it of board.items) {
    if (isRider(it)) { riders.push(it); continue; }
    const pre = it.meta?.presnap || null;
    const box = latticeShape(it, step) || latticeBox(it, step);
    placed.set(it.id, box);
    // A board snapped, unsnapped and snapped again remembers the first
    // position, not the second - the memo is of life before the lattice.
    push(it, box, pre, pre || { x: it.x, y: it.y, w: it.w, h: it.h });
  }
  const stranded = rideHosts(riders, placed);
  for (const note of riders) {
    const box = stranded.has(note.id) ? null : placed.get(note.id);
    if (!box) continue;               // host vanished, or a cycle: leave it be
    // No new memo: unsnapAll() places a rider from its host. One already there
    // is kept, for a rider that sat loose before it was stuck.
    const pre = note.meta?.presnap || null;
    push(note, box, pre, pre);
  }
  applySnapState(before, after, 'Snap to grid', snapTo);
}

/** Where one of the two sweeps decided an item goes. */
type SnapBox = { x: number, y: number, w: number, h: number };

/**
 * Put each rider in `placed` at the fraction of its host it holds; shared so
 * snap and unsnap agree. Call before anything is written: the fraction is read
 * off the live host. Returns the riders it could not place.
 */
const rideHosts = (riders: Item[], placed: Map<string, SnapBox>) =>
  attachRiders(riders, placed, (note, hostSrc, hostDst) => {
    const at = stuckPlacement(note, hostSrc, hostDst);
    return { x: at.x, y: at.y, w: note.w, h: note.h };
  });

/** Re-assert snapping after a load. Records and dirties only when a box was
 *  repaired; always makes renderers re-read. */
export function recheckBoardGeometry() {
  if (board.settings.snap) snapAll();
  const ids = board.items.map(item => item.id);
  if (ids.length) bus.emit('geom', ids);
}

/** A sweep as the two halves commit() would have taken. */
export type SnapMove = { redo: () => void, undo: () => void };

/** Set while snapMove() runs a sweep: the sweep hands its command over instead of committing it. */
let handOver: ((move: SnapMove) => void) | null = null;

/** Snap on or off now, uncommitted, so the whimsy slider can fold it into its
 *  own single step (Harsh means snapped). */
export function snapMove(on: boolean): SnapMove {
  let move: SnapMove = { redo() {}, undo() {} };
  handOver = m => { move = m; };
  try {
    if (on) snapAll(on);
    else unsnapAll(on);
  } finally {
    handOver = null;
  }
  return move;
}

/** Put back what snapAll() remembered, for everything still carrying a memo. */
export function unsnapAll(snapTo?: boolean) {
  const before: SnapState[] = [], after: SnapState[] = [];
  // As snapAll(): riders follow their hosts. One stuck while snapped has no memo.
  const riders: Item[] = [], placed = new Map<string, SnapBox>();
  for (const it of board.items) {
    if (isRider(it)) { riders.push(it); continue; }
    // Checked rather than trusted: a memo arrives from a .mbrd like everything
    // else, and a hand-edited one holding a string would write it straight onto
    // the item's geometry. A memo that does not describe a box is no memo.
    const pre = usableMemo(it.meta?.presnap);
    if (!pre) { forgetPresnap(it); continue; }
    placed.set(it.id, pre);
    before.push({ id: it.id, x: it.x, y: it.y, w: it.w, h: it.h, pre });
    after.push({ id: it.id, x: pre.x, y: pre.y, w: pre.w, h: pre.h, pre: null });
  }
  const stranded = rideHosts(riders, placed);
  for (const note of riders) {
    // A host that never moved leaves its riders alone: it has no entry in
    // `placed`, so attachRiders() strands them and there is nothing to do.
    const box = stranded.has(note.id) ? null : placed.get(note.id);
    if (!box) continue;
    before.push({ id: note.id, x: note.x, y: note.y, w: note.w, h: note.h,
                 pre: note.meta?.presnap || null });
    // A rider's memo does not survive leaving the lattice.
    after.push({ id: note.id, x: box.x, y: box.y, w: box.w, h: box.h, pre: null });
  }
  applySnapState(before, after, 'Leave the grid', snapTo);
}

/** One item in a snap sweep: box and presnap memo, carried unread. */
type SnapState = {
  id: string, x: number, y: number, w: number, h: number, pre: unknown,
};

/** The flag and its layoutSettings mirror together, so undo restores both. */
function writeSnapSetting(v: boolean) {
  board.settings.snap = v;
  board.layoutSettings[board.layoutMode] = layoutSettingsOf(board.settings);
  markDirty();
  bus.emit('settings', 'snap');
}

/**
 * The geometry and, when `snapTo` is given, the flag, as one command: undo must
 * not leave the box ticked on an unsnapped board. With nothing moved the flag
 * is still written, without history.
 */
function applySnapState(
  before: SnapState[], after: SnapState[], label: string, snapTo: boolean | undefined,
) {
  const moved = after.some((a, i) =>
    SNAP_KEYS.some(k => a[k] !== before[i][k]) || !!a.pre !== !!before[i].pre);
  const apply = (list: SnapState[], flag: boolean | undefined) => {
    if (flag !== undefined) writeSnapSetting(flag);
    writeSnapState(list);
  };
  if (handOver) {
    const back = snapTo === undefined ? undefined : !snapTo;
    const move = {
      redo: () => apply(moved ? after : [], snapTo),
      undo: () => apply(moved ? before : [], back),
    };
    move.redo();
    handOver(move);
    return;
  }
  if (!moved) {
    if (snapTo !== undefined) writeSnapSetting(snapTo);
    return;
  }
  // commit() runs its redo half itself, which is what applies `after` here.
  commit(label,
    () => apply(after, snapTo),
    () => apply(before, snapTo === undefined ? undefined : !snapTo));
}

function writeSnapState(list: SnapState[]) {
  const ids: string[] = [];
  for (const g of list) {
    const it = byId(g.id);
    if (!it) continue;
    // SNAP_KEYS, not GEOM_KEYS: snapping moves and resizes and must not touch
    // rotation or z, which is the whole reason there are two lists.
    fitOnto(it, g, SNAP_KEYS);
    // `pre` is unknown on SnapState because it arrives from a caller that took
    // it off an item's meta; usableMemo() is the same check applyGeom() runs and
    // is what turns it back into a memo or into nothing.
    writePresnap(it, usableMemo(g.pre));
    ids.push(g.id);
  }
  if (ids.length) bus.emit('geom', ids);
}

