// Pure layout engine: each layout is (items, opts) => [{x, y}, ...], same order as input.
// `name` is the shape, `by` (SORTS) what the cards go into it by.
// `spacing` is edge-to-edge gap in world units, shared by all layouts.
// `seed` permits variation; without one, layouts are deterministic.
// MOBILE_ARRANGEMENTS further down are orders, not shapes: (items, opts) => items.

import { cellInset, rotatedExtents } from '../geometry.ts';
import { oklch, parseHex } from '../color.ts';
import { hasOwn, mulberry32, shuffle } from '../util.ts';
import { packColumns } from './columns.ts';

/** Position in world units. */
export type Point = { x: number, y: number };

/** Existing box on the board that new items must avoid. */
export type Obstacle = { x: number, y: number, w: number, h: number };

/** Rectangle + position + the fields order-based layouts sort on. */
export type ArrangeItem = {
  x: number,
  y: number,
  w: number,
  h: number,
  id?: string,
  type?: string,
  name?: string,
  meta?: {
    mtime?: unknown, taken?: unknown, size?: unknown, tags?: unknown, tone?: unknown, hex?: unknown,
  } | null,
};

/** Half-extents: rectangle plus half a gap. */
type Box = { hw: number, hh: number };

/** Placed box in slide coordinates. */
type Placed = Box & Point;

/** Bounding box of a laid block. */
type Extent = { x0: number, x1: number, y0: number, y1: number };

// Leading space cannot collide with real tags and sorts before all of them.
const UNTAGGED = ' untagged';

// Alphabetically first tag, or UNTAGGED. Sorts rather than trusting input, and
// avoids importing board-model.ts to stay below state.
function firstTag(it: ArrangeItem): string {
  const raw = it.meta?.tags;
  if (!Array.isArray(raw)) return UNTAGGED;
  let best: string | undefined;
  for (const t of raw) {
    if (typeof t === 'string' && t && (best === undefined || t < best)) best = t;
  }
  return best ?? UNTAGGED;
}

export const ARRANGEMENTS = [
  { id: 'spiral',  label: 'Spiral' },       // default for new boards
  { id: 'free',    label: 'Free (no layout)' },
  { id: 'grid',    label: 'Grid rings' },
  { id: 'masonry', label: 'Masonry' },
  { id: 'scatter', label: 'Random scatter' },
];

/** What the cards go into a shape by. MOBILE_ARRANGEMENTS uses the same ids. */
export const SORTS = [
  { id: '',         label: 'Nothing' },
  { id: 'colour',   label: 'Colour' },
  { id: 'light',    label: 'Light to dark' },
  { id: 'date',     label: 'Date taken' },
  { id: 'added',    label: 'Date added' },
  { id: 'type',     label: 'Type' },
  { id: 'tag',      label: 'Tag' },
  { id: 'filesize', label: 'File size' },
];

/** Whether a shape has an order to put cards in: Free keeps places, Scatter is chance. */
export const takesOrder = (name: string) => name !== 'free' && name !== 'scatter';

// Shape and sort were one list once: older boards and recorded steps still say these.
const LEGACY: Record<string, { name: string, by: string }> = {
  type: { name: 'grid', by: 'type' },
  tag: { name: 'grid', by: 'tag' },
  date: { name: 'masonry', by: 'date' },
};

/** A Desktop arrangement as its shape and its sort, whichever way it was stored. */
export const splitArrangement = (name: string, by = '') =>
  (hasOwn(LEGACY, name) ? LEGACY[name] : { name, by });

export type ArrangeOpts = {
  name?: string,
  /** An id from SORTS. Ignored by a shape with no order (takesOrder()). */
  by?: string,
  center?: Point,
  spacing?: number,
  /** Snap lattice cell size, 0 for none. */
  cellStep?: number,
  seed?: number,
  obstacles?: Obstacle[],
  /** Masonry only: the width the block should fit, which sets the column count. */
  width?: number,
  /** Cut the top off the discs (spiral, scatter), so the block has a flat top
   *  edge to hang under something. The other shapes have one already. */
  flatTop?: boolean,
};

/** ArrangeOpts with defaults filled in. `across`: masonry fills one column after
 *  another, so an order reads left to right. */
type Laying = ArrangeOpts & { center: Point, spacing: number, across?: boolean };

/** Items in, one position per item out, same order. */
type Layout = (items: ArrangeItem[], o: Laying) => Point[];

// Put a finished layout under a point as one block: centred on `x`, top edge at
// `top` (world y is up). `relay` lays it out again about a shifted centre so it
// still clears obstacles; a layout that changes shape gets a few tries, then a
// plain shift. Rearrange uses it for "keep cards below the title card", with
// ArrangeOpts.flatTop.
export function blockUnder(
  items: readonly (ArrangeItem & { rot?: number })[], spots: Point[], x: number, top: number,
  relay: (dx: number, dy: number) => Point[],
): Point[] {
  const miss = (at: Point[]) => {
    let x0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    at.forEach((p, k) => {
      const { hw, hh } = rotatedExtents(items[k]);
      x0 = Math.min(x0, p.x - hw);
      x1 = Math.max(x1, p.x + hw);
      y1 = Math.max(y1, p.y + hh);
    });
    return { dx: x - (x0 + x1) / 2, dy: top - y1 };
  };
  let mx = 0, my = 0;
  for (let tries = 0; tries < 4; tries++) {
    const { dx, dy } = miss(spots);
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return spots;
    mx += dx;
    my += dy;
    spots = relay(mx, my);
  }
  const { dx, dy } = miss(spots);
  return spots.map(p => ({ x: p.x + dx, y: p.y + dy }));
}

// Y is negated in and out so layouts can work top-down; `free` is exempt.
export function arrange(items: ArrangeItem[], opts: ArrangeOpts = {}): Point[] {
  const o = { center: { x: 0, y: 0 }, spacing: 12, ...opts };
  // hasOwn guards against inherited keys from untrusted .mbrd input.
  const { name: asked, by } = splitArrangement(o.name || 'grid', o.by);
  const name = hasOwn(LAYOUTS, asked) ? asked : 'grid';
  const fn = takesOrder(name) && hasOwn(SORT, by) ? sorted(name, by) : LAYOUTS[name];
  if (!items.length) return [];
  // `free` skips negation but still respects obstacles.
  if (name === 'free') {
    const loose = fn(items, o);
    return o.obstacles?.length ? avoidObstacles(items, loose, o) : loose;
  }
  // Reserve whole-cell footprints so snapping cannot cause overlap.
  const step = o.cellStep ?? 0;
  const laid = step > 0 ? items.map(it => toCells(it, step)) : items;
  const out = fn(laid, { ...o, center: { x: o.center.x, y: -o.center.y } });
  const world = out.map(p => ({ x: p.x, y: -p.y }));
  return o.obstacles?.length ? avoidObstacles(laid, world, o) : world;
}

/** Push new items outward along their rays until they clear all obstacles. */
function avoidObstacles(items: ArrangeItem[], world: Point[], o: Laying): Point[] {
  const c = o.center;
  const boxes = items.map(it => roomFor(it, o.spacing));
  const laid = clearGround(boxes);
  for (const r of o.obstacles ?? []) lay(laid, { x: r.x - c.x, y: r.y - c.y, hw: r.w / 2, hh: r.h / 2 });
  return world.map((p, i) => {
    const box = boxes[i];
    const dx = p.x - c.x, dy = p.y - c.y;
    const from = Math.hypot(dx, dy);
    const dir = from < 1e-6 ? { x: 0, y: -1 } : { x: dx / from, y: dy / from };
    const at = slideOut(dir, box, laid, from);
    lay(laid, { ...box, x: at.x, y: at.y });
    return { x: c.x + at.x, y: c.y + at.y };
  });
}

/** Grow item to whole-cell footprint so snapping preserves non-overlap. */
function toCells(it: ArrangeItem, step: number): ArrangeItem {
  const gap = 2 * cellInset(step);
  const cells = (v: number) => Math.max(Math.round((v + gap) / step), 1);
  return { ...it, w: cells(it.w) * step, h: cells(it.h) * step };
}

/** Shake radius for `free` rearrange, as a fraction of item size. */
const FREE_SHAKE = 0.5;

/** Gutter between clusters, as a multiple of `spacing`. */
const BLOCK_GAP = 3;

/** Width-to-height target for masonry. */
const MASONRY_ASPECT = 1.4;

/** Directions a colour wheel's card may try either side of its own, and the step between. */
const WHEEL_TRIES = 3;
const WHEEL_STEP = Math.PI / 36;

/** Fan half-width and number of directions tried per spiral card. */
const SPIRAL_SWEEP = Math.PI / 2;
const SPIRAL_TRIES = 7;

/** With flatTop, how far above the centre the cut runs, as a share of the
 *  disc's radius: the top edge is then 76% of the widest row. */
const FLAT_TOP = 0.65;
/** Golden angles a spiral card may skip for landing in the cut-off cap, and
 *  the downward directions tried if every one of them did. */
const FLAT_SKIPS = 32;
const FLAT_TRIES = 13;
/** Draws a scatter card gets to land below the cut before it is mirrored. */
const FLAT_DRAWS = 16;

const LAYOUTS: Record<string, Layout> = {
  /** Unseeded: identity. Seeded: shake each item off its position. May overlap. */
  free(items, o) {
    const rnd = variation(o);
    if (!rnd) return items.map(i => ({ x: i.x, y: i.y }));
    return items.map(i => {
      const reach = (Math.max(i.w, i.h) + o.spacing) * FREE_SHAKE;
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(rnd()) * reach;
      return { x: i.x + r * Math.cos(a), y: i.y + r * Math.sin(a) };
    });
  },

  /** Square spiral of cells, filling ring by ring outward from centre. */
  grid(items, o) {
    const pos = lattice(ringCells(items.length, o), items, o.spacing);
    return pos.map(p => ({ x: o.center.x + p.x, y: o.center.y + p.y }));
  },

  /** Golden-angle phyllotaxis. Angles from the sequence, radius from slideOut(). */
  spiral(items, o) {
    const { placed, cut } = disc(items, o);
    return about(o.center, placed, cut);
  },

  /** Columns, each item dropped into the currently shortest one. */
  masonry(items, o) {
    // Variation: add or remove a column.
    const rnd = variation(o);
    let cols = Math.max(1, Math.round(Math.sqrt(items.length * MASONRY_ASPECT)));
    if (o.width && o.width > 0) {
      // As many columns of the average card as the width holds. A column is as wide as
      // its widest card, so a mixed set can still run over; the caller decides.
      const avg = items.reduce((s, it) => s + it.w + o.spacing, 0) / items.length;
      cols = Math.max(1, Math.floor(o.width / avg));
    } else if (rnd) cols = reflow(cols, items.length, rnd);
    cols = Math.min(cols, items.length);

    const { spots, height: tallest } = o.across
      ? fillColumns(items, cols, o.spacing)
      : packColumns(items, { cols, gap: o.spacing });

    // Each column is as wide as its widest item.
    const widths = new Array<number>(cols).fill(0);
    items.forEach((it, i) => {
      const c = spots[i].col;
      widths[c] = Math.max(widths[c], it.w + o.spacing);
    });
    const placed = items.map((it, i) => ({ c: spots[i].col, y: spots[i].top + it.h / 2 }));

    const mid: number[] = [];
    let edge = 0;
    for (const w of widths) { mid.push(edge + w / 2); edge += w; }
    return placed.map(p => ({
      x: o.center.x + mid[p.c] - edge / 2,
      y: o.center.y + p.y - tallest / 2,
    }));
  },

  /** Loose scatter in a disc whose area grows with item count. */
  scatter(items, o) {
    const area = items.reduce((s, i) => s + (i.w + o.spacing) * (i.h + o.spacing), 0);
    // With a flat top, the disc grows by the cap it loses, so the cards fit below the cut.
    const t = FLAT_TOP;
    const kept = o.flatTop ? 1 - (Math.acos(t) - t * Math.sqrt(1 - t * t)) / Math.PI : 1;
    const R = Math.sqrt(area / (Math.PI * kept));
    const rnd = mulberry32(o.seed ?? (items.length * 2654435761 >>> 0));
    const boxes = items.map(it => roomFor(it, o.spacing));
    const cut = o.flatTop ? Math.max(FLAT_TOP * R, tallestHalf(boxes)) : Infinity;
    const laid = clearGround(boxes), { placed } = laid;
    for (const box of boxes) {
      let r = 0;
      let dir = { x: 1, y: 0 };
      let at = dir;
      // With a flat top, a spot that lands in the cut-off cap, or slides into
      // it, is drawn again, so the cards spread evenly over what is left.
      for (let draws = 0; draws < FLAT_DRAWS; draws++) {
        const a = rnd() * Math.PI * 2;
        r = Math.sqrt(rnd()) * R;   // sqrt keeps the density even across the disc
        if (r * Math.sin(a) + box.hh > cut) continue;
        dir = { x: Math.cos(a), y: Math.sin(a) };
        // Slide outward only, never back towards the middle.
        at = slideOut(dir, box, laid, r);
        if (at.y + box.hh <= cut) break;
      }
      // Still past the cut: the last spot mirrored below the centre line.
      if (at.y + box.hh > cut) at = slideOut({ x: dir.x, y: -Math.abs(dir.y) }, box, laid, r);
      lay(laid, { ...box, x: at.x, y: at.y });
    }
    if (cut < Infinity) liftToCut(placed, cut);
    return about(o.center, placed, cut);
  },
};

/** The last flat-topped spiral, about no centre yet. */
let lastCut: { key: string, cut: number, placed: Placed[] } = { key: '', cut: 0, placed: [] };

/** The spiral's cards about no centre yet, with its flat edge at `cut`. */
function disc(items: ArrangeItem[], o: Laying): { placed: Placed[], cut: number } {
  // Variation: rotate the whole spiral.
  const rnd = variation(o);
  const phase = rnd ? rnd() * Math.PI * 2 : 0;
  const boxes = items.map(it => roomFor(it, o.spacing));
  if (!o.flatTop) return { placed: phyllotaxis(boxes, phase, Infinity), cut: Infinity };
  // blockUnder() asks for the same disc again about another centre, and the
  // centre is the last thing added.
  const key = JSON.stringify([phase, boxes]);
  if (lastCut.key !== key) {
    // Cut against the disc this spiral makes, which packs looser than its cards'
    // area suggests.
    const whole = phyllotaxis(boxes, phase, Infinity);
    const reach = Math.max(...whole.map(p => Math.hypot(p.x, p.y) + p.hh));
    const cut = Math.max(FLAT_TOP * reach, tallestHalf(boxes));
    lastCut = { key, cut, placed: phyllotaxis(boxes, phase, cut) };
  }
  return lastCut;
}

// --- Sorted ---

/** A shape with its cards put in by something: in order, in blocks, or as a colour wheel. */
function sorted(name: string, by: string): Layout {
  const shape = LAYOUTS[name];
  return (items, o) => {
    // Inside a fence (`width`) there is no room for blocks side by side.
    if ((by === 'type' || by === 'tag') && !o.width) {
      return clustered(items, o, by === 'tag' ? firstTag : typeOf, shape);
    }
    if (by === 'colour' && name !== 'masonry') return wheel(items, o, name);
    const order = SORT[by](items);
    const spots = shape(order.map(i => items[i]), { ...o, across: by === 'colour' });
    const out = new Array<Point>(items.length);
    order.forEach((i, k) => { out[i] = spots[k]; });
    return out;
  };
}

/**
 * A round shape as a colour wheel: each hue in its own slice, cards with no
 * colour at the heart. The shape is laid as it comes, then its slots are dealt
 * out again: the inner ones to the greys, the rest by angle.
 */
function wheel(items: ArrangeItem[], o: Laying, name: string): Point[] {
  const order = SORT.colour(items);
  const hued = order.filter(i => (toneOf(items[i])?.hue ?? -1) >= 0);
  const plain = order.slice(hued.length);
  /** The slots from the middle out, and the item each one goes to. */
  const deal = (slots: Point[]) => {
    const near = slots.map((_, k) => k)
      .sort((a, b) => Math.hypot(slots[a].x, slots[a].y) - Math.hypot(slots[b].x, slots[b].y));
    const round = near.slice(plain.length)
      .sort((a, b) => Math.atan2(slots[a].y, slots[a].x) - Math.atan2(slots[b].y, slots[b].x));
    const to = new Array<number>(slots.length);
    plain.forEach((i, k) => { to[near[k]] = i; });
    hued.forEach((i, k) => { to[round[k]] = i; });
    return { near, to };
  };
  const out = new Array<Point>(items.length);

  if (name === 'grid') {
    const cells = ringCells(items.length, o);
    const { to } = deal(cells.map(([x, y]) => ({ x, y })));
    const pos = lattice(cells, to.map(i => items[i]), o.spacing);
    to.forEach((i, k) => { out[i] = { x: o.center.x + pos[k].x, y: o.center.y + pos[k].y }; });
    return out;
  }

  const { placed, cut } = disc(items, o);
  const { near, to } = deal(placed);
  const boxes = items.map(it => roomFor(it, o.spacing));
  const laid = clearGround(boxes);
  // Along its slot's own ray, but the radius is found again: the slot was cut to
  // another card's size.
  for (const k of near) {
    const box = boxes[to[k]];
    const a = Math.atan2(placed[k].y, placed[k].x);
    // Past the flat edge, the ray leans down until the card clears it.
    const down = Math.cos(a) < 0 ? 1 : -1;
    let best: Point | null = null;
    for (let lean = 0; !best && lean <= Math.PI; lean += WHEEL_STEP) {
      for (let t = -WHEEL_TRIES; t <= WHEEL_TRIES; t++) {
        const b = a + down * lean + t * WHEEL_STEP;
        const at = slideOut({ x: Math.cos(b), y: Math.sin(b) }, box, laid);
        if (at.y + box.hh > cut) continue;
        if (!best || Math.hypot(at.x, at.y) < Math.hypot(best.x, best.y)) best = at;
      }
    }
    // Never null: straight down always clears the cut, which stands above tallestHalf().
    lay(laid, { ...box, x: best!.x, y: best!.y });
  }
  if (cut < Infinity) liftToCut(laid.placed, cut);
  about(o.center, laid.placed, cut).forEach((p, k) => { out[to[near[k]]] = p; });
  return out;
}

/** Columns filled one after another to an even height. Answers as packColumns() does. */
function fillColumns(items: ArrangeItem[], cols: number, gap: number) {
  const share = items.reduce((s, it) => s + it.h + gap, 0) / cols;
  const heights = new Array<number>(cols).fill(0);
  let run = 0;
  const spots = items.map(it => {
    const col = Math.min(cols - 1, Math.floor((run + (it.h + gap) / 2) / share));
    const top = heights[col];
    heights[col] += it.h + gap;
    run += it.h + gap;
    return { col, top };
  });
  return { spots, height: Math.max(...heights) - gap };
}

// --- Room ---

/** One block per key, each in the shape itself, blocks side by side. */
function clustered(
  items: ArrangeItem[],
  o: Laying,
  keyOf: (it: ArrangeItem) => string,
  shape: Layout,
): Point[] {
  const groups = new Map<string, number[]>();
  items.forEach((it, i) => {
    const k = keyOf(it);
    (groups.get(k) || groups.set(k, []).get(k)!).push(i);
  });
  const rnd = variation(o);
  const order = [...groups.keys()].sort();
  if (rnd) shuffle(order, rnd);

  const laid = order.map(key => {
    const idx = groups.get(key)!;
    const pos = shape(idx.map(i => items[i]), { ...o, center: { x: 0, y: 0 } });
    const box: Extent = { x0: Infinity, x1: -Infinity, y0: Infinity, y1: -Infinity };
    pos.forEach((p, n) => {
      const { hw, hh } = roomFor(items[idx[n]], o.spacing);
      box.x0 = Math.min(box.x0, p.x - hw);
      box.x1 = Math.max(box.x1, p.x + hw);
      box.y0 = Math.min(box.y0, p.y - hh);
      box.y1 = Math.max(box.y1, p.y + hh);
    });
    return { idx, pos, box };
  });
  const seam = o.spacing * BLOCK_GAP;
  const width = (b: { box: Extent }) => b.box.x1 - b.box.x0;
  const total = laid.reduce((s, b) => s + width(b), 0) + seam * (laid.length - 1);

  const out = new Array<Point>(items.length);
  let cursor = o.center.x - total / 2;
  for (const b of laid) {
    const mid = (b.box.y0 + b.box.y1) / 2;
    b.idx.forEach((itemIndex, n) => {
      out[itemIndex] = {
        x: cursor + b.pos[n].x - b.box.x0,
        y: o.center.y + b.pos[n].y - mid,
      };
    });
    cursor += width(b) + seam;
  }
  return out;
}

/**
 * Place items on integer cells with per-column widths and per-row heights.
 * Cell (0,0) is at the origin. Non-overlap is guaranteed by construction.
 */
function lattice(
  cells: [number, number][],
  items: ArrangeItem[],
  gap: number,
): Point[] {
  const colW = new Map<number, number>(), rowH = new Map<number, number>();
  let c0 = 0, c1 = 0, r0 = 0, r1 = 0;
  cells.forEach(([c, r], i) => {
    colW.set(c, Math.max(colW.get(c) || 0, items[i].w + gap));
    rowH.set(r, Math.max(rowH.get(r) || 0, items[i].h + gap));
    if (c < c0) c0 = c; else if (c > c1) c1 = c;
    if (r < r0) r0 = r; else if (r > r1) r1 = r;
  });
  const colX = track(colW, c0, c1), rowY = track(rowH, r0, r1);
  return cells.map(([c, r]) => ({ x: colX.get(c)!, y: rowY.get(r)! }));
}

/** Centre per track, walked outward from track 0. */
function track(span: Map<number, number>, lo: number, hi: number): Map<number, number> {
  const mid = new Map<number, number>();
  const first = span.get(0) || 0;
  let edge = -first / 2;
  for (let k = 0; k <= hi; k++) {
    const s = span.get(k) || 0;
    mid.set(k, edge + s / 2);
    edge += s;
  }
  edge = -first / 2;
  for (let k = -1; k >= lo; k--) {
    const s = span.get(k) || 0;
    edge -= s;
    mid.set(k, edge + s / 2);
  }
  return mid;
}

/** Half-extents including half a gap on each side. */
const roomFor = (it: ArrangeItem, gap: number): Box =>
  ({ hw: (it.w + gap) / 2, hh: (it.h + gap) / 2 });

/**
 * The boxes laid so far, also filed by direction: `sectors[k]` holds each one a
 * ray in that slice of the circle could meet, so slideOut() reads a few dozen
 * of them instead of the whole board. `hw`/`hh` are the largest box that will
 * be slid, which is how far from a laid box a ray can still meet it.
 */
type Laid = Box & { placed: Placed[], sectors: Placed[][] };

const SECTORS = 128;

/** Where a direction falls on the circle, in sectors: 0 to SECTORS inclusive. */
const turnOf = (x: number, y: number) => (Math.atan2(y, x) / (2 * Math.PI) + 0.5) * SECTORS;

/** Nothing laid yet, for sliding these boxes. */
function clearGround(boxes: Box[]): Laid {
  return {
    hw: Math.max(...boxes.map(b => b.hw)),
    hh: Math.max(...boxes.map(b => b.hh)),
    placed: [],
    sectors: Array.from({ length: SECTORS }, () => []),
  };
}

function lay(laid: Laid, p: Placed): void {
  laid.placed.push(p);
  const reach = Math.hypot(p.hw + laid.hw, p.hh + laid.hh);
  const far = Math.hypot(p.x, p.y);
  let first = 0, last = SECTORS - 1;
  // Otherwise it lies over the centre, where any ray may meet it.
  if (far > reach) {
    // The hair on top is for rounding: a box filed once too often costs nothing.
    const half = Math.asin(reach / far) / (2 * Math.PI) * SECTORS + 1e-6;
    const at = turnOf(p.x, p.y);
    first = Math.floor(at - half);
    last = Math.floor(at + half);
  }
  for (let k = first; k <= last; k++) laid.sectors[(k + SECTORS) % SECTORS].push(p);
}

/** Boxes this little into each other only touch: rounding, not an overlap. */
const TOUCH = 1e-6;

// Slide a box along a ray from the origin to the first clear distance. Each
// placed box bans an interval of t, and t moves past every ban, in any order.
function slideOut(dir: Point, box: Box, laid: Laid, from = 0): Point {
  const near = laid.sectors[Math.floor(turnOf(dir.x, dir.y)) % SECTORS];
  let t = from;
  for (let moved = true; moved;) {
    moved = false;
    for (const p of near) {
      // A ray along an axis divides by zero, and the infinities say the right
      // thing: always inside the box's band, or never.
      const rx = box.hw + p.hw, ry = box.hh + p.hh;
      const ax = (p.x - rx) / dir.x, bx = (p.x + rx) / dir.x;
      const ay = (p.y - ry) / dir.y, by = (p.y + ry) / dir.y;
      const lo = Math.max(Math.min(ax, bx), Math.min(ay, by));
      const hi = Math.min(Math.max(ax, bx), Math.max(ay, by));
      if (lo + TOUCH <= t && t < hi - TOUCH) { t = hi; moved = true; }
    }
  }
  return { x: dir.x * t, y: dir.y * t };
}

// --- Order ---

/** A card's colour: lightness 0-1, and hue in degrees or -1 for none. */
export type Tone = { light: number, hue: number };

/** OKLCh chroma under which a flat colour is a grey (NEUTRAL_C, ui/pigments.ts). */
const GREY_C = 0.045;

/** A colour as a Tone. `hex` is a `#rrggbb`. */
export function toneOfHex(hex: string): Tone {
  const { L, C, h } = oklch(...parseHex(hex));
  return { light: L, hue: C < GREY_C ? -1 : h };
}

/** A swatch's own colour, else the one read off the card (meta.tone, ui/card-facts.ts). */
export function toneOf(it: ArrangeItem): Tone | null {
  const { hex, tone } = it.meta ?? {};
  if (typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex)) return toneOfHex(hex);
  if (!Array.isArray(tone)) return null;
  const [light, hue]: unknown[] = tone;
  return Number.isFinite(light) && Number.isFinite(hue) ? { light: amount(light), hue: amount(hue) } : null;
}

const typeOf = (it: ArrangeItem) => it.type || 'generic';

const amount = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Item indices by a number, smallest first; ties keep the order they came in. */
function ranked(items: ArrangeItem[], key: (it: ArrangeItem) => number): number[] {
  const keys = items.map(key);
  return keys.map((_, i) => i).sort((a, b) => keys[a] - keys[b] || a - b);
}

/** Item indices with each key's cards together, untagged ones last. */
function gathered(items: ArrangeItem[], keyOf: (it: ArrangeItem) => string): number[] {
  const keys = items.map(keyOf);
  return keys.map((_, i) => i).sort((a, b) => {
    if (keys[a] === keys[b]) return a - b;
    if (keys[a] === UNTAGGED) return 1;
    if (keys[b] === UNTAGGED) return -1;
    return keys[a].localeCompare(keys[b]);
  });
}

/** SORTS as orders: items in, their indices out. */
const SORT: Record<string, (items: ArrangeItem[]) => number[]> = {
  // Round the hues, then the greys light to dark, then what has no colour to read.
  colour: items => ranked(items, it => {
    const tone = toneOf(it);
    if (!tone) return 1000;
    return tone.hue >= 0 ? tone.hue : 500 - tone.light;
  }),
  light: items => ranked(items, it => -(toneOf(it)?.light ?? -1)),
  date: items => dateOrder(items),
  // The board keeps its cards in the order they were put on it.
  added: items => items.map((_, i) => i),
  type: items => gathered(items, typeOf),
  tag: items => gathered(items, firstTag),
  filesize: items => ranked(items, it => -amount(it.meta?.size)),
};

/** Item indices oldest first, by when a photo was taken or else its file's date;
 *  undated items last; ties broken by name. */
function dateOrder(items: ArrangeItem[]): number[] {
  const when = (i: number) => amount(items[i].meta?.taken) || amount(items[i].meta?.mtime);
  const named = (i: number) => items[i].name || '';
  return items.map((_, i) => i).sort((a, b) => {
    const ta = when(a), tb = when(b);
    if (!ta !== !tb) return ta ? -1 : 1;
    return ta - tb
      || named(a).localeCompare(named(b), undefined, { numeric: true })
      || a - b;
  });
}

// --- Mobile ---
// Mobile boards are packed columns, so layouts become orders: (items, opts) =>
// items. One that is also in SORTS has its id there.

export const MOBILE_ARRANGEMENTS = [
  { id: 'fit', label: 'Tight fit' },    // default -- tall items first packs best
  { id: 'free', label: 'As placed' },
  { id: 'colour', label: 'By colour' },
  { id: 'light', label: 'Light to dark' },
  { id: 'date', label: 'By date taken' },
  { id: 'added', label: 'By date added' },
  { id: 'type', label: 'By kind' },
  { id: 'tag', label: 'By tag' },
  { id: 'name', label: 'By name' },
  { id: 'filesize', label: 'By file size' },
  { id: 'shuffle', label: 'Shuffle' },
];

/** Default Mobile order. */
export const MOBILE_DEFAULT = 'fit';

/** Map a stored Desktop arrangement id to one a Mobile column can show. */
export function mobileArrangement(name?: string): string {
  if (name && MOBILE_ARRANGEMENTS.some(a => a.id === name)) return name;
  return name === 'scatter' ? 'shuffle' : MOBILE_DEFAULT;
}

/** Top-to-bottom, left-to-right. Stable sort preserves input order for ties. */
const readingOrder = <T extends ArrangeItem>(items: T[]): T[] =>
  [...items].sort((a, b) => (b.y || 0) - (a.y || 0) || (a.x || 0) - (b.x || 0));

/** Same items reordered for the packer: the objects handed in, so a caller
 *  gets back what it gave, typed as it gave it. */
type Order = <T extends ArrangeItem>(items: T[], o: ArrangeOpts) => T[];

const inOrder = <T extends ArrangeItem>(items: T[], by: string): T[] =>
  SORT[by](items).map(i => items[i]);

const ORDERS: Record<string, Order> = {
  free: items => readingOrder(items),
  fit: items => readingOrder(items).sort((a, b) => b.h - a.h || b.w - a.w),
  colour: items => inOrder(items, 'colour'),
  light: items => inOrder(items, 'light'),
  date: items => inOrder(items, 'date'),
  added: items => inOrder(items, 'added'),
  filesize: items => inOrder(items, 'filesize'),
  type: items => inOrder(readingOrder(items), 'type'),
  tag: items => inOrder(readingOrder(items), 'tag'),
  name: items => readingOrder(items)
    .sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { numeric: true })),
  shuffle: (items, o) => {
    const rnd = variation(o);
    return rnd ? shuffle([...items], rnd) : [...items];
  },
};

/** Order items for the Mobile packer. Pure; seedless calls are deterministic. */
export function mobileOrder<T extends ArrangeItem>(items: T[], opts: ArrangeOpts = {}): T[] {
  const fn = ORDERS[mobileArrangement(opts.name)];
  return items.length ? fn(items, opts) : [];
}

/** Reorder by saved id list; unknown items go last in their incoming order. Pure. */
export function applyAudioOrder<T extends { id: string }>(items: T[], order: unknown): T[] {
  if (!Array.isArray(order) || !order.length) return items.slice();
  const pos = new Map<string, number>(order.map((id: string, i: number) => [id, i]));
  const known: T[] = [];
  const fresh: T[] = [];
  for (const it of items) (pos.has(it.id) ? known : fresh).push(it);
  known.sort((a, b) => pos.get(a.id)! - pos.get(b.id)!);
  return [...known, ...fresh];
}

/** PRNG from the seed, or null for deterministic (no seed). */
function variation(o: ArrangeOpts): (() => number) | null {
  return o.seed == null ? null : mulberry32(o.seed);
}

/** Column-count offsets for variation. Never 0 -- that would be no change. */
const COL_STEPS = [-2, -1, 1, 2];

/** Shift column count by a random step, clamped to 1..n. */
function reflow(cols: number, n: number, rnd: () => number): number {
  if (n <= 1) return cols;
  const step = COL_STEPS[Math.floor(rnd() * COL_STEPS.length)];
  const moved = Math.max(1, Math.min(n, cols + step));
  if (moved !== cols) return moved; // clamp landed back? step the other way

  return cols > 1 ? cols - 1 : Math.min(n, cols + 1);
}


/** The ring pattern's first `n` cells. Variation: rotate it by a quarter turn. */
function ringCells(n: number, o: ArrangeOpts): [number, number][] {
  const rnd = variation(o);
  const turn = rnd ? Math.floor(rnd() * 4) : 0;
  return Array.from({ length: n }, (_, k) => spin(ringCell(k), turn));
}

/** Rotate a cell by `turn` quarter-turns. */
function spin([col, row]: [number, number], turn: number): [number, number] {
  switch (turn & 3) {
    case 1:  return [-row, col];
    case 2:  return [-col, -row];
    case 3:  return [row, -col];
    default: return [col, row];
  }
}

/** Half the height of the tallest card with its gap: a cut must stay above
 *  this, or a card standing on the centre line would cross it. */
const tallestHalf = (boxes: Box[]) => Math.max(...boxes.map(b => b.hh));

// The spiral's body. `cut` is the flat edge at +y, or Infinity; about() puts it
// on top. `n` steps through the golden sequence, skipping angles that land in the
// cut-off cap rather than bending them, so the cut row is a chord.
function phyllotaxis(boxes: Box[], phase: number, cut: number): Placed[] {
  const golden = Math.PI * (3 - Math.sqrt(5));
  const laid = clearGround(boxes), { placed } = laid;
  let n = 0;
  for (const box of boxes) {
    const land = (a: number) => slideOut({ x: Math.cos(a), y: Math.sin(a) }, box, laid);
    const clear = (at: Point) => at.y + box.hh <= cut;
    const best: { at: Point | null, near: number } = { at: null, near: Infinity };
    const aim = (a: number, at = land(a)) => {
      if (!clear(at)) return;
      const r = at.x * at.x + at.y * at.y; // squared distance suffices
      if (r < best.near) { best.near = r; best.at = at; }
    };
    for (let skips = 0; !best.at && skips < FLAT_SKIPS; skips++) {
      const a = n++ * golden + phase;
      const straight = land(a);
      if (!clear(straight)) continue;
      for (let k = 0; k < SPIRAL_TRIES; k++) {
        const b = a + SPIRAL_SWEEP * (k / (SPIRAL_TRIES - 1) - 0.5);
        aim(b, b === a ? straight : undefined);
      }
    }
    // Every angle landed in the cap: any way down will do, since the cut clears the
    // tallest card on the centre line.
    for (let k = 0; !best.at && k < FLAT_TRIES; k++) aim(-Math.PI * (k + 0.5) / FLAT_TRIES);
    // SAFETY: rays are never axis-aligned here, so slideOut() always lands,
    // and the downward rays above always clear the cut.
    const landed = best.at as Point;
    lay(laid, { ...box, x: landed.x, y: landed.y });
  }
  if (cut < Infinity) liftToCut(placed, cut);
  return placed;
}

// Put an origin-laid disc about its centre. Layout space runs y the other way
// (arrange() negates it), so a cut layout is mirrored to put the cut on top.
function about(center: Point, placed: Placed[], cut: number): Point[] {
  const side = cut < Infinity ? -1 : 1;
  return placed.map(p => ({ x: center.x + p.x, y: center.y + side * p.y }));
}

// Square the top row against the cut: cards within the chord and within half
// their height of it rise to the cut or the card above. Lifting the flanks would
// grow shoulders; lifting by more would leave a hole under the row.
function liftToCut(placed: Placed[], cut: number): void {
  const reach = Math.max(...placed.map(p => Math.hypot(p.x, p.y) + p.hh));
  const chord = Math.sqrt(Math.max(0, reach * reach - cut * cut));
  const rose = new Map<Placed, number>();
  // Highest first, so a card rises to rest under one that already has.
  for (const c of [...placed].sort((a, b) => (b.y + b.hh) - (a.y + a.hh))) {
    if (Math.abs(c.x) > chord) continue;
    let y = cut - c.hh;
    let most = 2 * c.hh;
    let under = false;
    for (const p of placed) {
      if (p === c || p.y <= c.y || Math.abs(p.x - c.x) >= p.hw + c.hw) continue;
      y = Math.min(y, p.y - p.hh - c.hh);
      if (!under) most = 0;
      under = true;
      most = Math.max(most, rose.get(p) ?? 0);
    }
    y = Math.min(y, c.y + most);
    if (y > c.y) { rose.set(c, y - c.y); c.y = y; }
  }
}

/** The nth cell of a square spiral: 0 -> (0,0), then outward ring by ring. */
function ringCell(n: number): [number, number] {
  if (n === 0) return [0, 0];
  const ring = Math.ceil((Math.sqrt(n + 1) - 1) / 2);
  const side = 2 * ring;
  const prev = (side - 1) * (side - 1);       // cells enclosed by the previous ring
  let i = n - prev;
  const per = side;                            // cells per edge of this ring
  if (i < per)       return [ring, -ring + 1 + i];
  i -= per;
  if (i < per)       return [ring - 1 - i, ring];
  i -= per;
  if (i < per)       return [-ring, ring - 1 - i];
  i -= per;
  return [-ring + 1 + i, -ring];
}

