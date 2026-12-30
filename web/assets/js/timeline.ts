// Step ledger: every board change as a reversible JSON diff. Sealed (replay
// exactly) unless a step carries an `op`. Both layouts are kept apart, so one
// history serves the Canvas and the Feed. Below state.ts — may never import it.

import { board, byId, dropIdIndex, isFurniture, isTv, layoutSettingsOf, together, TV_ID, unmarkNoteLine } from './board-model.ts';
import type { Board, Geometry, Item, LayoutMode } from './board-model.ts';
import { bus, selection, markDirty } from './board-store.ts';
import { heldHashes, isRecord, uid } from './util.ts';

// ---------------------------------------------------------------------------
// The shape of a snapshot, and of the difference between two
// ---------------------------------------------------------------------------

/** Items as id → JSON string. Keyed so a nudge diff is one item, not the whole array. */
type Keyed = Record<string, string>;

/**
 * The board as comparable text. A card's place (x, y, w, h, rot, z, presnap) is
 * kept per layout in `desktop` and `mobile`, not in `items`, so one history
 * replays on both.
 */
export type Snap = {
  items: Keyed,
  itemOrder: string[],
  desktop: Keyed,
  mobile: Keyed,
  trash: Keyed,
  trashOrder: string[],
  /** Everything else, whole-field, because all of it is small. */
  rest: Record<string, string>,
};

/** Per-id `[before, after]` pairs (null = absent). Reversible by reading the other side. */
type KeyedDelta = {
  changed: Record<string, [string | null, string | null]>,
  /** Recorded only when the order itself moved. */
  order?: [string[], string[]],
};

/** The difference between two snapshots. Absent sections did not change. */
export type Delta = {
  items?: KeyedDelta,
  desktop?: KeyedDelta,
  mobile?: KeyedDelta,
  trash?: KeyedDelta,
  rest?: Record<string, [string, string]>,
};

/** A rule, and the layout it was run in: run again in the other, it would place that one's cards. */
type Op = { name: string, params: Record<string, unknown>, mode: LayoutMode };

/** One thing that was done, as data. */
export type Step = {
  id: string,
  at: number,
  label: string,
  /** Merge key: same cards + same fields = one step. Empty never merges. */
  run: string,
  /** User-given landmark name (replaces saved-version copies). */
  name?: string,
  /** Marked when replay threw — skipped, not deleted, so the strip shows it. */
  broken?: boolean,
  /** The rule (name + params) for editable steps. Sealed steps have only `delta`;
   *  an op step also carries *why*, so changing a param re-runs the computation. */
  op?: Op,
  delta: Delta,
};

/** Step as serialized: five core fields + optional `name`. `op`/`broken` are session-only. */
type SerializedStep = Pick<Step, 'id' | 'at' | 'label' | 'run' | 'delta'> & { name?: string };

/** Board fields beyond the four keyed lists. Not `versions` (too big), not the
 *  live copies restore() remakes, not `layoutMode`. Exported for
 *  tests/timeline-drift.test.js. */
export const REST_FIELDS = [
  'title', 'view', 'sharedAppearance', 'layoutSettings', 'arrangements',
  'mobileHeader', 'titleHidden', 'mediaFit', 'paletteSources', 'connections',
  'audioOrder', 'tour',
] as const;

/** 2: places per layout (see Snap). An unversioned ledger would replay every
 *  card into the wrong place, so adoptTimeline() drops it. */
const LEDGER_VERSION = 2;

/** Type-checked cast — every REST_FIELDS name is a board key. */
type RestField = typeof REST_FIELDS[number];
type RestBag = Record<RestField, unknown>;

// ---------------------------------------------------------------------------
// Snapshot, restore, diff, apply
// ---------------------------------------------------------------------------

const keyed = (list: { id: string }[]): [Keyed, string[]] => {
  const out: Keyed = {};
  const order: string[] = [];
  for (const entry of list) {
    out[entry.id] = JSON.stringify(entry);
    order.push(entry.id);
  }
  return [out, order];
};

/** The layout that is not on screen. */
const otherOf = (mode: LayoutMode): LayoutMode => (mode === 'desktop' ? 'mobile' : 'desktop');

/** The fields a layout owns. The rest of a card is the same in both layouts. */
const PLACE_KEYS = ['x', 'y', 'w', 'h', 'rot', 'z'] as const;
const PLACE = new Set<string>(PLACE_KEYS);

/** A card without its place, which belongs to a layout (see Snap). */
export function placeless(item: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(item)) {
    if (PLACE.has(key)) continue;
    if (key === 'meta' && isRecord(value) && 'presnap' in value) {
      const meta = { ...value };
      delete meta.presnap;
      out.meta = meta;
    } else {
      out[key] = value;
    }
  }
  return out;
}

/** A card's place in the live layout, in the shape a stored layout holds it
 *  (geometryOf() in layout.ts), so the two compare as text. */
export function placeOf(item: Item): Geometry {
  const place: Geometry = {
    id: item.id, x: item.x, y: item.y, w: item.w, h: item.h, rot: item.rot, z: item.z,
  };
  const memo: unknown = item.meta?.presnap;
  const { x, y, w, h }: Record<string, unknown> = isRecord(memo) ? memo : {};
  if (typeof x === 'number' && typeof y === 'number'
    && typeof w === 'number' && typeof h === 'number') place.presnap = { x, y, w, h };
  return place;
}

/** A card given its place back, out of a stored layout's text. */
function placed(item: Item, text: string | undefined): Item {
  if (typeof text !== 'string') return item;
  const place: unknown = JSON.parse(text);
  if (!isRecord(place)) return item;
  for (const key of PLACE_KEYS) {
    const value = place[key];
    if (typeof value === 'number') item[key] = value;
  }
  if (isRecord(place.presnap)) item.meta = { ...item.meta, presnap: { ...place.presnap } };
  return item;
}

/** The board as it stands, as text. */
export function snapshot(): Snap {
  const mode = board.layoutMode;
  const items: Keyed = {};
  const itemOrder: string[] = [];
  const live: Keyed = {};
  for (const item of board.items) {
    // The TV is no part of a board's history: it comes and goes by itself.
    if (isTv(item)) continue;
    items[item.id] = JSON.stringify(placeless(item));
    live[item.id] = JSON.stringify(placeOf(item));
    itemOrder.push(item.id);
  }
  // board.layouts is the truth for the layout off screen. The live layout's
  // entry there is written only at a switch, so its places come off the cards.
  const [stored] = keyed(board.layouts[otherOf(mode)].filter(g => g.id !== TV_ID));
  // Keyed by the item's id, not the entry's - a TrashEntry has no id of its own.
  const trash: Keyed = {};
  const trashOrder: string[] = [];
  for (const entry of board.trash) {
    trash[entry.item.id] = JSON.stringify(entry);
    trashOrder.push(entry.item.id);
  }
  const rest: Record<string, string> = {};
  for (const field of REST_FIELDS) rest[field] = JSON.stringify(board[field]);
  // The same for settings: the live layout's are in `settings`.
  rest.layoutSettings = JSON.stringify({
    ...board.layoutSettings, [mode]: layoutSettingsOf(board.settings),
  });
  return {
    items,
    itemOrder,
    desktop: mode === 'desktop' ? live : stored,
    mobile: mode === 'mobile' ? live : stored,
    trash,
    trashOrder,
    rest,
  };
}

/** A board out of normalizeBoard() as a snapshot, for combine.ts to compare. */
export function snapshotOf(doc: Omit<Board, 'settings' | 'arrangement' | 'layoutMode'>): Snap {
  const cards = doc.items.filter(it => !isTv(it));
  const places = (mode: LayoutMode) => keyed(doc.layouts[mode].filter(g => g.id !== TV_ID))[0];
  return {
    items: Object.fromEntries(cards.map(it => [it.id, JSON.stringify(placeless(it))])),
    itemOrder: cards.map(it => it.id),
    desktop: places('desktop'),
    mobile: places('mobile'),
    trash: Object.fromEntries(doc.trash.map(entry => [entry.item.id, JSON.stringify(entry)])),
    trashOrder: doc.trash.map(entry => entry.item.id),
    rest: Object.fromEntries(REST_FIELDS.map(field => [field, JSON.stringify(doc[field])])),
  };
}

/** restore()'s half that layout.ts does: live settings and every card's live
 *  place. It is told which cards stand elsewhere than before and what their boxes
 *  were. Injected, since layout.ts reaches this module through history.ts. */
type Settle = (moved: Item[], was: Item[]) => void;
let settle: Settle | null = null;
export function setSettle(fn: Settle | null) { settle = fn; }

/** Put a snapshot back on the board, wholesale, in the layout on screen. */
export function restore(snap: Snap) {
  const mode = board.layoutMode;
  const here = snap[mode];
  const there = snap[otherOf(mode)];
  const was = new Map(board.items.map(it => [it.id, it]));
  // A card with no place in this layout yet takes the other one's, as a live
  // card does at a switch, and settle() then finds it a place here.
  const tv = board.items.filter(isTv);
  // Its live place is on the card, as every card's is.
  const tvAt = (which: LayoutMode) => (which === mode ? tv.map(placeOf) : board.layouts[which].filter(g => g.id === TV_ID));
  const tvPlaces = { desktop: tvAt('desktop'), mobile: tvAt('mobile') };
  board.items = [...snap.itemOrder.map(id => placed(JSON.parse(snap.items[id]), here[id] ?? there[id])), ...tv];
  // A replay announces nothing until done, so drop byId()'s index now or an op
  // writes to an object no longer on the board.
  dropIdIndex();
  board.layouts.desktop = [...Object.keys(snap.desktop).map(id => JSON.parse(snap.desktop[id])), ...tvPlaces.desktop];
  board.layouts.mobile = [...Object.keys(snap.mobile).map(id => JSON.parse(snap.mobile[id])), ...tvPlaces.mobile];
  board.trash = snap.trashOrder.map(id => JSON.parse(snap.trash[id]));
  for (const field of REST_FIELDS) {
    if (snap.rest[field] == null) continue;
    // RestBag lets one loop cover all field types without per-field casts.
    const live: RestBag = board;
    live[field] = JSON.parse(snap.rest[field]);
  }
  const moved = board.items.filter(it => {
    const old = was.get(it.id);
    return !old || PLACE_KEYS.some(key => old[key] !== it[key]);
  });
  settle?.(moved, moved.flatMap(it => was.get(it.id) ?? []));
}

function keyedDelta(before: Keyed, after: Keyed,
                    beforeOrder?: string[], afterOrder?: string[]): KeyedDelta | undefined {
  const changed: Record<string, [string | null, string | null]> = {};
  let any = false;
  for (const id of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = before[id] ?? null;
    const b = after[id] ?? null;
    if (a === b) continue;
    changed[id] = [a, b];
    any = true;
  }
  const moved = beforeOrder && afterOrder &&
    (beforeOrder.length !== afterOrder.length ||
     beforeOrder.some((id, at) => id !== afterOrder[at]));
  if (!any && !moved) return undefined;
  const out: KeyedDelta = { changed };
  if (moved) out.order = [beforeOrder!, afterOrder!];
  return out;
}

/** What it would take to get from one snapshot to another, or null for nothing. */
export function diff(before: Snap, after: Snap): Delta | null {
  const out: Delta = {};
  const items = keyedDelta(before.items, after.items, before.itemOrder, after.itemOrder);
  if (items) out.items = items;
  const desktop = keyedDelta(before.desktop, after.desktop);
  if (desktop) out.desktop = desktop;
  const mobile = keyedDelta(before.mobile, after.mobile);
  if (mobile) out.mobile = mobile;
  const trash = keyedDelta(before.trash, after.trash, before.trashOrder, after.trashOrder);
  if (trash) out.trash = trash;
  const rest: Record<string, [string, string]> = {};
  let anyRest = false;
  for (const field of REST_FIELDS) {
    if (before.rest[field] === after.rest[field]) continue;
    rest[field] = [before.rest[field], after.rest[field]];
    anyRest = true;
  }
  if (anyRest) out.rest = rest;
  return Object.keys(out).length ? out : null;
}

/** Merge only the fields that differ between `from` and `to` into `held`. Top-level keys only. */
function mergeChanged(
  held: unknown, from: Record<string, unknown>, to: Record<string, unknown>,
): Record<string, unknown> {
  // SAFETY: spreading a non-object contributes no keys → empty `next` for absent items.
  const next = { ...(held as Record<string, unknown>) };
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (JSON.stringify(from[key]) === JSON.stringify(to[key])) continue;
    if (key in to) next[key] = to[key];
    else delete next[key];
  }
  return next;
}

/** One step folded into the one before it. See Step.run. */
export function mergeDelta(first: Delta, second: Delta): Delta {
  const out: Delta = {};
  for (const section of KEYED_SECTIONS) {
    const a = first[section];
    const b = second[section];
    if (!a && !b) continue;
    if (!a) { out[section] = b; continue; }
    if (!b) { out[section] = a; continue; }
    const changed: Record<string, [string | null, string | null]> = { ...a.changed };
    for (const id of Object.keys(b.changed)) {
      // Earliest before, latest after — the whole of collapsing a run.
      const from = changed[id] ? changed[id][0] : b.changed[id][0];
      changed[id] = [from, b.changed[id][1]];
    }
    // A card moved out and back is not a change.
    for (const id of Object.keys(changed)) {
      if (changed[id][0] === changed[id][1]) delete changed[id];
    }
    const merged: KeyedDelta = { changed };
    if (a.order || b.order) {
      merged.order = [(a.order || b.order!)[0], (b.order || a.order!)[1]];
    }
    if (Object.keys(changed).length || merged.order) out[section] = merged;
  }
  if (first.rest || second.rest) {
    const rest: Record<string, [string, string]> = { ...(first.rest || {}) };
    for (const field of Object.keys(second.rest || {})) {
      const pair = second.rest![field];
      rest[field] = [rest[field] ? rest[field][0] : pair[0], pair[1]];
    }
    for (const field of Object.keys(rest)) {
      if (rest[field][0] === rest[field][1]) delete rest[field];
    }
    if (Object.keys(rest).length) out.rest = rest;
  }
  return out;
}

// ---------------------------------------------------------------------------
// The ledger
// ---------------------------------------------------------------------------

let steps: Step[] = [];
/** How many steps are on the board. steps[0 .. marker-1] have been applied. */
let at = 0;
/** The board before step 0. Every replay starts here. */
let base: Snap = snapshot();
/** Steps folded into `base` over the ledger's life, so steps[0] is number
 *  `folded`: the file's pieces count by it (timelineFiles() in storage/mbrd.ts). */
let folded = 0;
/** Full snapshots at intervals for bounded backward travel. In-memory only (too large to store). */
const CHECKPOINT_EVERY = 50;
let checkpoints = new Map<number, Snap>();

/** Whether the steps still describe the board they claim to. See fingerprint(). */
let stale = false;

/** Stale, and the board has a card the steps never saw: saving does not make it good. */
let foreign = false;

/** Steps ahead that undo stepped over, which a new step replaces. Those past
 *  them were reached on the Timeline and are kept (recordStep()). */
let undone = 0;

/** The step the next one may fold into. Null once the marker has moved, so a
 *  change made after a trip back starts a step of its own, never rewrites an old one. */
let lastPlaced: Step | null = null;

// ---------------------------------------------------------------------------
// Drift: what the board did outside the ledger
// ---------------------------------------------------------------------------

/**
 * The board the ledger stands on at `at`, as text. Some writes make no step
 * (rename, settings, look, fonts, tour, playlist, camera, thumbnails), so
 * absorbDrift() writes their difference into every stored board before anything
 * records or replays, or a trip back and forward loses them.
 */
let synced: Snap = base;

/** A value as JSON.parse() hands it back. */
type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

const isJsonObject = (v: JsonValue | undefined): v is { [key: string]: JsonValue } =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** `held` with the leaves that differ from `from` to `to`. Deep, so a thumbnail
 *  in `meta` does not carry a later `meta.text` back. */
function mergeDeep(held: JsonValue | undefined, from: JsonValue, to: JsonValue): JsonValue {
  if (!isJsonObject(held) || !isJsonObject(from) || !isJsonObject(to)) return to;
  const next = { ...held };
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (JSON.stringify(from[key]) === JSON.stringify(to[key])) continue;
    if (key in to) next[key] = mergeDeep(held[key], from[key] ?? null, to[key]);
    else delete next[key];
  }
  return next;
}

/** mergeDeep() over stored text. */
function mergeText(held: string, from: string, to: string): string {
  try {
    return JSON.stringify(mergeDeep(JSON.parse(held), JSON.parse(from), JSON.parse(to)));
  } catch {
    return to;
  }
}

/** mergeText() for a place: all or nothing, and only where the card still stood
 *  at `from`. A save during a drag sees the half-way place as drift, and it must
 *  not reach a past where the card was somewhere else. */
function mergePlace(held: string, from: string, to: string): string {
  try {
    const [h, f, t]: unknown[] = [JSON.parse(held), JSON.parse(from), JSON.parse(to)];
    if (!isRecord(h) || !isRecord(f) || !isRecord(t)) return held;
    return changedFields(from, to).every(key => JSON.stringify(h[key]) === JSON.stringify(f[key]))
      ? JSON.stringify(mergeChanged(h, f, t)) : held;
  } catch {
    return held;
  }
}

const KEYED_SECTIONS = ['items', 'desktop', 'mobile', 'trash'] as const;

/** What other people on the board did since the last step, as their step is to be
 *  called; null for nothing. See othersDid(). */
let others: string | null = null;

/** Somebody else's change is about to be laid on the board. It is no drift: it
 *  becomes a step of its own, under `label`, before anything else is recorded. */
export function othersDid(label: string) {
  if (others !== label) flushOthers();
  others = label;
}

/** Write that step now, as `label`. */
export function othersDone(label: string) {
  if (others === null) return;
  others = label;
  flushOthers();
}

function flushOthers(live?: Snap) {
  if (others === null) return;
  const label = others;
  others = null;
  // Only what a guest can change; the camera and the settings stay drift.
  const now = live ?? snapshot();
  const after = { ...now, rest: { ...synced.rest, title: now.rest.title, connections: now.rest.connections } };
  const delta = diff(synced, after);
  if (!delta) return;
  synced = after;
  // The steps ahead of a trip back are kept, as recordStep() keeps them.
  const ahead = steps.splice(at);
  ahead.splice(0, undone);
  undone = 0;
  for (const key of checkpoints.keys()) if (key > at) checkpoints.delete(key);
  place(label, delta, null, after);
  if (ahead.length) layAhead(ahead, after);
  forgetBytes();
}

/** Write what the board did outside the ledger into every stored board. */
function absorbDrift(live: Snap = snapshot()) {
  flushOthers(live);
  // With no step yet, the board before step 0 is the board now. That is how the
  // title card, which the app seeds after a load and records nothing for, is on
  // the board at every point of the history rather than gone on the first trip.
  if (!steps.length) {
    base = live;
    synced = live;
    checkpoints = new Map();
    return;
  }
  const drift = diff(synced, live);
  synced = live;
  if (!drift) return;
  const stored = [base, ...checkpoints.values()];
  for (const section of KEYED_SECTIONS) {
    const part = drift[section];
    if (!part) continue;
    const merge = section === 'desktop' || section === 'mobile' ? mergePlace : mergeText;
    for (const id of Object.keys(part.changed)) {
      const [from, to] = part.changed[id];
      // A change to a card that exists on both sides. An add or a removal
      // outside the ledger has no place in the past.
      if (from == null || to == null) continue;
      for (const snap of stored) {
        const held = snap[section][id];
        if (held != null) snap[section][id] = merge(held, from, to);
      }
      // A step that brings the card into being, or back, writes it whole.
      for (const step of steps) {
        const changed = step.delta[section]?.changed;
        const pair = changed?.[id];
        if (!changed || !pair || (pair[0] != null && pair[1] != null)) continue;
        changed[id] = [
          pair[0] == null ? null : merge(pair[0], from, to),
          pair[1] == null ? null : merge(pair[1], from, to),
        ];
      }
    }
  }
  for (const [field, [from, to]] of Object.entries(drift.rest || {})) {
    for (const snap of stored) {
      const held = snap.rest[field];
      snap.rest[field] = held == null ? to : mergeText(held, from, to);
    }
  }
  forgetBytes();
}

/** For history.ts, before an undo or redo runs: write the drift down while
 *  the board still stands where the ledger says it does. */
export function settleDrift() {
  if (!replaying) absorbDrift();
}

/** For history.ts, after an undo or redo ran: the closure moved the board
 *  along the ledger, so the board now is what the ledger describes. */
export function ledgerMoved() {
  if (!replaying) synced = snapshot();
}

// ---------------------------------------------------------------------------
// Ops: the steps that carry a rule
// ---------------------------------------------------------------------------

/** How to re-run a rule. Injected (not imported) — this module is below the commands.
 *  A runner writes to the board but does NOT commit (the rebuild already measures). */
type OpRunner = (params: Record<string, unknown>) => void;
const OPS = new Map<string, OpRunner>();

export function registerOp(name: string, run: OpRunner) {
  OPS.set(name, run);
}

/** Whether a step can be edited, which is to say whether its rule is runnable here. */
export const stepEditable = (step: Step) =>
  !!step.op && step.op.mode === board.layoutMode && OPS.has(step.op.name);

/** Op for the next commit. Narrow window: cleared on every recordStep(), committed or not. */
let pendingOp: Op | null = null;

export function declareOp(name: string, params: Record<string, unknown>) {
  pendingOp = { name, params, mode: board.layoutMode };
}

/** Withdraw a declaration whose change recorded nothing, or the next step
 *  takes a rule it did not run. */
export function dropOp() {
  pendingOp = null;
}

/** True during rebuild — suppresses recording steps about replaying steps. */
let replaying = false;

/** For history.ts — suppresses undo entries during rebuild. */
export const isReplaying = () => replaying;

/** While Play runs, commit() refuses edits and a press pans (set by
 *  ui/timeline-view.ts). */
let playing = false;
/** A guest who may only look at somebody else's board (ui/live-guest.ts) edits as
 *  little as Play does; so does any guest until the board is there. */
let looking = false;
export const timelinePlaying = () => playing || looking;
export const isLooking = () => looking;
export function setLooking(on: boolean) { looking = on; }
export function setTimelinePlaying(on: boolean) { playing = on; }

/** Drop undo/redo stacks. Injected by history.ts (layering: this module cannot import it). */
let dropStacks: (() => void) | null = null;
export function setStackDropper(fn: (() => void) | null) { dropStacks = fn; }

/** How many steps a file may carry, before trimming is offered. */
const TIMELINE_STEP_CAP = 20000;

export const timelineSteps = () => steps;
export const timelineAt = () => at;
export const timelineStale = () => stale;

/** Start over with the board as it stands. Called wherever undo stacks are cleared. */
export function resetTimeline() {
  steps = [];
  at = 0;
  base = snapshot();
  folded = 0;
  synced = base;
  others = null;
  checkpoints = new Map();
  stale = false;
  foreign = false;
  undone = 0;
  lastPlaced = null;
  forgetBytes();
}

/** What the last recordStep() saw change, for history.ts: a run's step holds more. */
let recorded: Delta | null = null;
export const lastRecorded = () => recorded;

/** The step of this id, wherever it is. */
export const stepDelta = (id: string | null | undefined): Delta | null => steps.find(step => step.id === id)?.delta ?? null;

/** Record a step from `before` to now. Same cards + same fields = merged into one step. */
export function recordStep(label: string, before: Snap): Step | null {
  // Cleared regardless — a declaration must not outlive its mutation.
  const op = pendingOp;
  pendingOp = null;
  recorded = null;
  // During rebuild — a step about replaying a step would be spurious.
  if (replaying) return null;
  // First the drift since the last step, or this step's `before` carries it
  // and the past does not.
  absorbDrift(before);
  const after = snapshot();
  // Whatever happens below, the ledger ends up describing this board.
  synced = after;
  const delta = diff(before, after);
  recorded = delta;
  if (!delta) return null;
  // What undo stepped over goes. The rest ahead is laid back after this step,
  // so an edit in the past costs no later work.
  const ahead = steps.splice(at);
  ahead.splice(0, undone);
  undone = 0;
  if (ahead.length) {
    for (const key of checkpoints.keys()) if (key > at) checkpoints.delete(key);
  }
  const step = place(label, delta, op, after);
  if (ahead.length) layAhead(ahead, after);
  if (steps.length > TIMELINE_STEP_CAP) foldOldest(steps.length - TIMELINE_STEP_CAP);
  return step;
}

/** Put a new difference on the end of the ledger, or fold it into the step before. */
function place(
  label: string, delta: Delta, op: Step['op'] | null, after: Snap,
): Step | null {
  // Collapse on rule + subject. See runKey().
  const run = runKey(label, delta, op);
  const prev = steps[steps.length - 1];
  if (run && prev && prev === lastPlaced && prev.run === run) {
    prev.delta = mergeDelta(prev.delta, delta);
    prev.at = Date.now();
    prev.label = label;
    // The latest params: they produced the end of the merged difference.
    if (op) prev.op = op;
    // A run that folded back to nothing is not a step - stops "moved it and
    // moved it back" leaving a dot behind.
    if (!Object.keys(prev.delta).length) {
      steps.pop();
      checkpoints.delete(at);
      at = steps.length;
      lastPlaced = null;
      return null;
    }
    // **A checkpoint on this mark now describes a board that never existed**:
    // this branch changed what the last step in the run does without
    // Refresh the checkpoint — a merged step changed the board without changing the count.
    if (checkpoints.has(at)) checkpoints.set(at, after);
    return prev;
  }
  const step: Step = { id: uid('s'), at: Date.now(), label, run, delta };
  if (op) step.op = op;
  steps.push(step);
  at = steps.length;
  lastPlaced = step;
  if (at % CHECKPOINT_EVERY === 0) checkpoints.set(at, after);
  return step;
}

/** Re-append steps, each rewritten against the board before it. `from` (the
 *  marker's board) is not changed. */
function layAhead(ahead: Step[], from: Snap) {
  const snap = copySnap(from);
  for (const step of ahead) {
    try {
      step.delta = layOnto(snap, step.delta, true);
      step.broken = false;
    } catch {
      // A step read from a file can be any shape. Kept and marked, as a
      // replay marks one.
      step.broken = true;
    }
    steps.push(step);
    if (steps.length % CHECKPOINT_EVERY === 0) checkpoints.set(steps.length, copySnap(snap));
  }
  forgetBytes();
}

/** The steps of a stored history that lie ahead of its marker, each against the
 *  board (`from`) somebody has changed since (live/levels.ts). */
export function aheadOf(from: Snap, ahead: readonly unknown[]): unknown[] {
  const snap = copySnap(from);
  return ahead.filter(isRecord).map(step => {
    try {
      // SAFETY: adoptTimeline()'s own shape; one that is not throws, and is kept as it is.
      return { ...step, delta: layOnto(snap, step.delta as Delta, true) };
    } catch { return step; }
  });
}

/** A snapshot that shares no container with `snap`. The text inside is immutable. */
const copySnap = (snap: Snap): Snap => ({
  items: { ...snap.items },
  itemOrder: [...snap.itemOrder],
  desktop: { ...snap.desktop },
  mobile: { ...snap.mobile },
  trash: { ...snap.trash },
  trashOrder: [...snap.trashOrder],
  rest: { ...snap.rest },
});

/** A stored entry by id. By type, so a name like `constructor` finds nothing. */
const entryOf = (map: Keyed, id: string): string | null =>
  (typeof map[id] === 'string' ? map[id] : null);

/** A step's change merged into stored text: only the top-level fields it changed.
 *  Writing the whole object would let the next step quietly put back old values
 *  (a position, a setting) alongside its own change. */
function mergeTopText(held: string, from: string, to: string): string {
  try {
    const [h, f, t]: unknown[] = [JSON.parse(held), JSON.parse(from), JSON.parse(to)];
    return isRecord(h) && isRecord(f) && isRecord(t) ? JSON.stringify(mergeChanged(h, f, t)) : to;
  } catch {
    return to;
  }
}

/**
 * Lay one step onto a stored board and return the difference it made; every
 * replay goes through here. `strict` (a history it was not recorded on) drops a
 * change to a missing card, so one deleted in the past stays deleted.
 */
function layOnto(snap: Snap, delta: Delta, strict = false): Delta {
  const out: Delta = {};
  for (const section of KEYED_SECTIONS) {
    const part = delta[section];
    if (!part) continue;
    const held = snap[section];
    const changed: KeyedDelta['changed'] = {};
    for (const [id, [from, to]] of Object.entries(part.changed)) {
      const was = entryOf(held, id);
      if (strict && from != null && to != null && was == null) continue;
      const now = to == null ? null : was == null || from == null ? to : mergeTopText(was, from, to);
      if (now === was) continue;
      if (now == null) delete held[id];
      else held[id] = now;
      changed[id] = [was, now];
    }
    const next: KeyedDelta = { changed };
    const orderKey = section === 'items' ? 'itemOrder' : section === 'trash' ? 'trashOrder' : null;
    if (orderKey) {
      const was = snap[orderKey];
      // The step's own order first, then everything it does not mention.
      const now: string[] = [];
      const placed = new Set<string>();
      for (const id of [...(part.order ? part.order[1] : was), ...was, ...Object.keys(held)]) {
        if (placed.has(id) || entryOf(held, id) == null) continue;
        placed.add(id);
        now.push(id);
      }
      if (now.length !== was.length || now.some((id, i) => id !== was[i])) {
        next.order = [was, now];
        snap[orderKey] = now;
      }
    }
    if (Object.keys(changed).length || next.order) out[section] = next;
  }
  const rest: Record<string, [string, string]> = {};
  for (const [field, [from, to]] of Object.entries(delta.rest || {})) {
    const was = snap.rest[field];
    const now = was == null ? to : mergeTopText(was, from, to);
    if (now === was) continue;
    snap.rest[field] = now;
    rest[field] = [was, now];
  }
  if (Object.keys(rest).length) out.rest = rest;
  return out;
}

/**
 * Merge key: same cards + same kind of change = one run. Not the raw fields: a
 * drag straight across changes x, the next one x and y, and the first drag of a
 * card also raises it (z), and all three are one card being moved.
 */
function runKey(label: string, delta: Delta, op: Step['op'] | null): string {
  const ids = new Set<string>();
  const fields = new Set<string>();
  for (const section of KEYED_SECTIONS) {
    const keyedPart = delta[section];
    if (!keyedPart) continue;
    // An arriving/departing card is never part of a run — would hide the add.
    if (keyedPart.order) return '';
    for (const id of Object.keys(keyedPart.changed)) {
      const pair = keyedPart.changed[id];
      if (pair[0] == null || pair[1] == null) return '';
      ids.add(section + ':' + id);
      for (const field of changedFields(pair[0], pair[1])) fields.add(field);
    }
  }
  // The whimsy puts cards on or off the grid only where it crosses Harsh, so the
  // cards say nothing about whether it is the same dial being turned.
  const look = delta.rest?.sharedAppearance;
  if (look) {
    const turned = changedFields(...look).sort();
    return `look|${turned.includes('whimsy') ? 'whimsy' : turned.join(',')}`;
  }
  for (const field of Object.keys(delta.rest || {})) fields.add('rest.' + field);
  if (!ids.size && !fields.size) return '';
  const key = (names: Iterable<string>) => [...names].sort().join(',');
  const sized = fields.has('w') || fields.has('h');
  // A drag the grid put back where it was still raised the card.
  const placed = fields.has('x') || fields.has('y') || label === 'Move';
  // What comes along with a new place, some times and not others.
  if (sized || placed) for (const field of ['z', 'presnap', 'meta.loose']) fields.delete(field);
  // A rule keeps x and y apart, or Align top would replace the Align left before
  // it. Its cards are those it was given: a Rearrange leaves some where they were.
  if (op) return `op:${op.name}|${op.mode}|${Array.isArray(op.params.ids) ? key(op.params.ids.map(String)) : key(ids)}|${key(fields)}`;
  if (sized || placed) {
    for (const field of ['x', 'y', 'w', 'h']) fields.delete(field);
    fields.add(sized ? 'size' : 'place');
    // Coming loose from the card it was stuck to is part of the move.
    if (fields.size === 1) for (const id of ids) if (id.startsWith('items:')) ids.delete(id);
  }
  return `${key(ids)}|${key(fields)}`;
}

/** Which top-level keys differ between two serialised records. */
function changedFields(before: string, after: string): string[] {
  let a: unknown;
  let b: unknown;
  try {
    a = JSON.parse(before);
    b = JSON.parse(after);
  } catch { return ['?']; }
  if (!isRecord(a) || !isRecord(b)) return ['?'];
  const out: string[] = [];
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (JSON.stringify(a[key]) === JSON.stringify(b[key])) continue;
    const loosed = key === 'meta' && String(changedFields(JSON.stringify(a.meta ?? {}), JSON.stringify(b.meta ?? {}))) === 'loose';
    out.push(loosed ? 'meta.loose' : key);
  }
  return out;
}

/** Note that undo/redo moved the board — they tell this module which way, not the reverse. */
export function markerBack() {
  if (at <= 0) return;
  at -= 1;
  undone += 1;
  lastPlaced = null;
}

export function markerForward() {
  if (at >= steps.length) return;
  at += 1;
  undone = Math.max(0, undone - 1);
  lastPlaced = null;
}

/** Whether `id` is the step just behind the marker, which an undo takes back. */
export const stepBehind = (id: string | null | undefined) =>
  !!id && at > 0 && steps[at - 1].id === id;

/** Whether `id` is the step just ahead of the marker, which a redo puts back. */
export const stepAhead = (id: string | null | undefined) =>
  !!id && at < steps.length && steps[at].id === id;

/** After an undo or redo inside a run (history.ts): the step behind the marker
 *  ends where the board does. */
export function runMoved() {
  if (replaying || !at) return;
  const step = steps[at - 1];
  const live = snapshot();
  for (const section of KEYED_SECTIONS) {
    const part = step.delta[section];
    if (!part) continue;
    for (const [id, [from]] of Object.entries(part.changed)) {
      const now = entryOf(live[section], id);
      if (now === from) delete part.changed[id];
      else part.changed[id] = [from, now];
    }
    if (!Object.keys(part.changed).length && !part.order) delete step.delta[section];
  }
  const rest = step.delta.rest;
  for (const field of Object.keys(rest || {})) {
    const from = rest![field][0];
    const now = live.rest[field];
    if (now === from) delete rest![field];
    else rest![field] = [from, now];
  }
  if (rest && !Object.keys(rest).length) delete step.delta.rest;
  // The rule's params made the run's last change, which this one no longer
  // ends on: sealed, the step replays what the board shows.
  delete step.op;
  for (const key of checkpoints.keys()) if (key >= at) checkpoints.delete(key);
  forgetBytes();
}

/** Drop the step `id` behind the marker when its command is withdrawn, and lay
 *  the steps ahead back onto the board the undo left. */
export function dropLastStep(id: string | null) {
  if (!at || !id || steps[at - 1].id !== id) return;
  const ahead = steps.splice(at - 1).slice(1);
  for (const key of checkpoints.keys()) if (key >= at) checkpoints.delete(key);
  at -= 1;
  lastPlaced = null;
  if (ahead.length) layAhead(ahead, snapshot());
  forgetBytes();
}

/** End the run: the next step starts one of its own. */
export function sealRun() { lastPlaced = null; }

/** The steps just behind the marker named in `ids`, as one step called `label`.
 *  Its id, or null when together they changed nothing. */
export function foldSteps(ids: ReadonlySet<string>, label: string): string | null {
  let from = at;
  while (from > 0 && ids.has(steps[from - 1].id)) from -= 1;
  if (from === at) return null;
  const delta = steps.slice(from, at).map(step => step.delta).reduce(mergeDelta);
  const made: Step[] = Object.keys(delta).length ? [{ id: uid('s'), at: Date.now(), label, run: '', delta }] : [];
  steps.splice(from, at - from, ...made);
  for (const key of checkpoints.keys()) if (key > from) checkpoints.delete(key);
  at = from + made.length;
  lastPlaced = null;
  forgetBytes();
  return made[0]?.id ?? null;
}

/**
 * Remove a step as if never done; later ones are re-laid strictly. The board
 * changes only if it was behind the marker. False on a stale history or no step.
 */
export function deleteStep(index: number): boolean {
  if (refused()) return false;
  if (stale || !Number.isInteger(index) || index < 0 || index >= steps.length) return false;
  let to = at > index ? at - 1 : at;
  replayTo(index);
  const ahead = steps.splice(index).slice(1);
  for (const key of checkpoints.keys()) if (key > index) checkpoints.delete(key);
  if (ahead.length) {
    layAhead(ahead, snapshot());
    // A step left with nothing to do goes too - a move of a card this step
    // added - or it stays on the strip as a mark that does nothing. Named
    // ones stay: a name is somebody's landmark.
    for (let i = steps.length - 1; i >= index; i -= 1) {
      if (Object.keys(steps[i].delta).length || steps[i].name) continue;
      steps.splice(i, 1);
      if (i < to) to -= 1;
    }
    // layAhead() filed its checkpoints by position, which the splice moved.
    for (const key of checkpoints.keys()) if (key > index) checkpoints.delete(key);
  }
  replayTo(to);
  undone = 0;
  // Every closure on the stacks was written against the old history.
  dropStacks?.();
  forgetBytes();
  announce();
  markDirty();
  bus.emit('history');
  return true;
}

/** deleteStep() with a way back, or null. The way back works only while nothing
 *  has changed since; else it returns false. */
export function deleteStepUndoably(index: number): (() => boolean) | null {
  const kept = serializeTimeline();
  const was = snapshot();
  if (!deleteStep(index)) return null;
  const left = fingerprint() + JSON.stringify(serializeTimeline());
  return () => {
    if (fingerprint() + JSON.stringify(serializeTimeline()) !== left) return false;
    restore(was);
    adoptTimeline(kept);
    dropStacks?.();
    announce();
    markDirty();
    bus.emit('history');
    return true;
  };
}

/** The steps changed and the board did not, which no board event says to a save.
 *  Before 'history', which asks for that save. */
function ledgerChanged() {
  markDirty();
  bus.emit('timeline');
  bus.emit('history');
}

/** Delete every step past the marker; returns how many. */
export function deleteAhead(): number {
  if (refused()) return 0;
  if (stale || at >= steps.length) return 0;
  const went = steps.splice(at).length;
  for (const key of checkpoints.keys()) if (key > at) checkpoints.delete(key);
  undone = 0;
  // Redo would run a step that is gone. Undo goes too: the dropper takes both.
  dropStacks?.();
  forgetBytes();
  ledgerChanged();
  return went;
}

/** Measured byte size of the history (not estimated — wrong estimates skip or mis-trigger trim). */
let bytesFor = -1;
let bytesWas = 0;

export function timelineBytes(): number {
  // Memoised by step count — called every `history` bus event (e.g. dragged slider).
  if (bytesFor === steps.length) return bytesWas;
  const doc = serializeTimeline();
  bytesWas = doc ? JSON.stringify(doc).length : 0;
  bytesFor = steps.length;
  return bytesWas;
}

/** Forget the memo above - any wholesale change to the ledger calls this. */
const forgetBytes = () => { bytesFor = -1; };

/** Past this, the app offers to trim. It never trims without being asked. */
export const TRIM_BYTES = 2_000_000;
/** And it offers to fold away steps older than this. */
export const TRIM_DAYS = 30;

/** Whether there is enough history, old enough, to be worth offering to fold. */
export function trimmable(now = Date.now()): number {
  return foldableCount(now - TRIM_DAYS * 86_400_000);
}

/** Oldest foldable steps. Stops at a named step (saved version) and never past the marker. */
function foldableCount(before: number): number {
  let count = 0;
  // `at > 0` guards: adoptTimeline coerces missing timestamps to 0, so a step with no date is unfoldable.
  while (count < at && steps[count].at > 0 && steps[count].at < before && !steps[count].name) count += 1;
  return count;
}

/** Fold oldest steps (> TRIM_DAYS) into base. Only called from a user-pressed control. */
export function trimTimeline(now = Date.now()): number {
  const count = trimmable(now);
  if (count <= 0) return 0;
  foldOldest(count);
  ledgerChanged();
  return count;
}

/** Fold the oldest `count` steps into the starting snapshot. */
function foldOldest(count: number) {
  const take = Math.min(count, at);
  if (take <= 0) return;
  // In text, so the live board is not touched.
  const snap = copySnap(base);
  for (const step of steps.slice(0, take)) {
    // A step that cannot be laid is folded without its change, as a replay skips it.
    try { layOnto(snap, step.delta); } catch { /* skipped */ }
  }
  base = snap;
  steps = steps.slice(take);
  folded += take;
  at -= take;
  checkpoints = new Map();
  forgetBytes();
}

// ---------------------------------------------------------------------------
// Replay
// ---------------------------------------------------------------------------

/** Move the board to a point, forward from the nearest checkpoint: at most
 *  CHECKPOINT_EVERY steps. */
export function replayTo(target: number) {
  absorbDrift();
  const want = Math.max(0, Math.min(target, steps.length));
  let from = 0;
  let start = base;
  for (const [mark, saved] of checkpoints) {
    if (mark <= want && mark > from) { from = mark; start = saved; }
  }
  const snap = copySnap(start);
  for (let i = from; i < want; i += 1) {
    // Marked and skipped, never fatal - one bad step must not cost every
    // step after it, nor leave the board silently stuck halfway.
    try {
      layOnto(snap, steps[i].delta);
      steps[i].broken = false;
    } catch {
      steps[i].broken = true;
    }
    const next = i + 1;
    if (next % CHECKPOINT_EVERY === 0 && !checkpoints.has(next)) {
      checkpoints.set(next, copySnap(snap));
    }
  }
  restore(snap);
  at = want;
  lastPlaced = null;
  synced = snapshot();
}

/** Announce a wholesale board change. Selection pruned first — stale ids cause wrong toolbar state. */
function announce() {
  const live = new Set(board.items.map(i => i.id));
  let dropped = false;
  for (const id of selection) if (!live.has(id)) { selection.delete(id); dropped = true; }
  bus.emit('items');
  bus.emit('geom', [...live]);
  if (dropped) bus.emit('selection');
  bus.emit('connections');
  bus.emit('trash');
  bus.emit('board');
}

/** Lay a difference made elsewhere (combine.ts) onto the live board. Answers the
 *  way back, which is laid the same way. For inside a commit(). */
export function layDelta(delta: Delta): Delta {
  const snap = snapshot();
  const made = layOnto(snap, delta, true);
  restore(snap);
  announce();
  const back: Delta = {};
  for (const section of KEYED_SECTIONS) {
    const part = made[section];
    if (!part) continue;
    back[section] = { changed: Object.fromEntries(Object.entries(part.changed).map(([id, [was, now]]) => [id, [now, was]])) };
    if (part.order) back[section].order = [part.order[1], part.order[0]];
  }
  if (made.rest) back.rest = Object.fromEntries(Object.entries(made.rest).map(([field, [was, now]]) => [field, [now, was]]));
  return back;
}

/** Step back via replay (undo after refresh, when the session stack is empty). */
export function stepBack(): boolean {
  if (stale || at <= 0) return false;
  replayTo(at - 1);
  // Undo, though by replay: an edit from here replaces this step, as it
  // would after the closure undo.
  undone += 1;
  announce();
  return true;
}

export function stepForward(): boolean {
  if (stale || at >= steps.length) return false;
  replayTo(at + 1);
  undone = Math.max(0, undone - 1);
  announce();
  return true;
}

/** No trip and no change to the past while other people are on the board: it would
 *  take what they have done since from under them. */
function refused(): boolean {
  if (together()) bus.emit('readonly');
  return together();
}

/** Jump to a step and announce. Returns false at the current position. */
export function goTo(target: number): boolean {
  if (refused()) return false;
  const want = Math.max(0, Math.min(target, steps.length));
  if (want === at) return false;
  replayTo(want);
  // A trip on the Timeline, not an undo: an edit from here goes in before
  // the steps ahead and keeps them.
  undone = 0;
  // Undo stack described the previous board — drop it.
  dropStacks?.();
  announce();
  markDirty();
  bus.emit('history');
  return true;
}

/** Change a step's op params and rebuild everything after it. False if step has no rule. */
export function editStep(index: number, params: Record<string, unknown>): boolean {
  if (refused()) return false;
  const step = steps[index];
  if (!step || !stepEditable(step)) return false;
  step.op = { ...step.op!, params:{ ...step.op!.params, ...params } };
  rebuildFrom(index);
  return true;
}

/** Rebuild forward — re-runs op rules (unlike replayTo which trusts recorded deltas).
 *  Broken steps are skipped, not dropped. */
export function rebuildFrom(index: number) {
  const from = Math.max(0, Math.min(index, steps.length));
  replayTo(from);
  replaying = true;
  try {
    // A sealed step is laid in text, and the board is written only when a rule
    // needs it to run on, or at the end.
    let laid: Snap | null = null;
    for (let i = from; i < steps.length; i += 1) {
      const step = steps[i];
      if (stepEditable(step)) {
        if (laid) { restore(laid); laid = null; }
        const before = snapshot();
        try {
          OPS.get(step.op!.name)!(step.op!.params);
          step.broken = false;
        } catch {
          step.broken = true;
        }
        // Re-record so scrubbing back uses the new answer.
        step.delta = diff(before, snapshot()) || {};
      } else {
        laid ??= snapshot();
        try {
          // Strict and rewritten, as after an edit in the past: the rule's new
          // answer is a past this step was not recorded on.
          step.delta = layOnto(laid, step.delta, true);
          step.broken = false;
        } catch {
          step.broken = true;
        }
      }
    }
    if (laid) restore(laid);
  } finally {
    // Finally: leaving `replaying` latched silently stops all future recording.
    replaying = false;
    // A runner declares its rule, and a commit in a replay records nothing.
    pendingOp = null;
  }
  at = steps.length;
  undone = 0;
  synced = snapshot();
  // All checkpoints behind the rebuild are stale — drop them.
  checkpoints = new Map();
  // Undo stack closures captured old positions — drop them too.
  dropStacks?.();
  announce();
  markDirty();
  bus.emit('history');
}

/** Name a step, the current one by default (a landmark on the strip). False with no step there. */
export function nameStep(name: unknown, index = at - 1): boolean {
  const step = steps[index];
  if (!step || typeof name !== 'string') return false;
  const trimmed = name.trim().slice(0, 120);
  if (trimmed) step.name = trimmed;
  else delete step.name;
  ledgerChanged();
  return true;
}

/** What stepping either way would be, by name, or null for nothing there. */
export const stepBackLabel = () => (!stale && at > 0 ? steps[at - 1].label : null);
export const stepForwardLabel = () => (!stale && at < steps.length ? steps[at].label : null);

/** What a step touched: how many cards, and what to call the first of them. */
export type StepSubject = { count: number, name: string };

/** What a step touched: derived from the delta (not stored — would go stale on rebuild). */
export function describeStep(step: Step): StepSubject {
  // Cards → bin → geometry profiles, roughly the order a person recognises.
  for (const section of [step.delta.items, step.delta.trash,
                         step.delta.desktop, step.delta.mobile]) {
    const changed = section?.changed || {};
    const ids = Object.keys(changed);
    if (!ids.length) continue;
    // A move carries only a place, which has no name, so the card says it.
    return { count: ids.length, name: nameOfPair(changed[ids[0]]) || nameOf(byId(ids[0])) };
  }
  return { count: 0, name: '' };
}

/** The cards a step changed - added, edited or moved, in either layout - that
 *  are on the board now. The bin is left out: nothing there can be picked. */
export function stepCards(step: Step): string[] {
  const ids = new Set<string>();
  for (const section of [step.delta.items, step.delta.desktop, step.delta.mobile]) {
    for (const id of Object.keys(section?.changed || {})) ids.add(id);
  }
  return [...ids].filter(id => !!byId(id));
}

/** Extract a name from a stored pair. Tolerant — unparseable values yield '', not an error. */
function nameOfPair([before, after]: [string | null, string | null]): string {
  for (const raw of [after, before]) {
    if (!raw) continue;
    let value: unknown;
    try { value = JSON.parse(raw); } catch { continue; }
    const name = nameOf(value);
    if (name) return name;
  }
  return '';
}

/** What to call a card or a bin entry, or '' for anything else. */
function nameOf(value: unknown): string {
  // Bin entry is { at, item }; card is itself. One unwrap covers both.
  const rec = isRecord(value) && isRecord(value.item) ? value.item : value;
  if (!isRecord(rec)) return '';
  // A note's name is its first line, which older builds took with its mark.
  const name = typeof rec.name === 'string'
    ? (rec.type === 'note' ? unmarkNoteLine(rec.name) : rec.name).trim() : '';
  if (name) return name;
  const meta = isRecord(rec.meta) ? rec.meta : null;
  const text = typeof meta?.text === 'string' ? meta.text : '';
  const first = unmarkNoteLine(text.split('\n')[0]).trim();
  if (first) return first.length > 28 ? `${first.slice(0, 27)}...` : first;
  if (typeof rec.type === 'string' && rec.type) return rec.type;
  return '';
}

/** FNV-1a hash — synchronous, unlike crypto.subtle. */
function hashText(...parts: string[]): string {
  let hash = 0x811c9dc5;
  for (const text of parts) {
    for (let i = 0; i < text.length; i += 1) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    hash ^= 0;
  }
  return hash.toString(16);
}

/** Hash of the live board for tests. Not the file fingerprint — see docFingerprint(). */
export function fingerprint(snap: Snap = snapshot()): string {
  const parts: string[] = [];
  for (const id of snap.itemOrder) parts.push(snap.items[id]);
  for (const id of snap.trashOrder) parts.push(snap.trash[id]);
  for (const id of Object.keys(snap.desktop)) parts.push(snap.desktop[id]);
  for (const id of Object.keys(snap.mobile)) parts.push(snap.mobile[id]);
  for (const field of REST_FIELDS) parts.push(snap.rest[field] || '');
  return hashText(...parts);
}

/** Hash of the *stored* document (items + trash), not the live board.
 *  A save/load round-trip changes the live object, so hashing it would always disagree.
 *  As the packer (withoutPeaks(), storage/mbrd.ts) and the reader leave it: the
 *  optimiser's originals gone and `peaks` last, so a build that signs the document
 *  as it reads it gets the same answer. `asIs` is that build's way; only read. */
export function docFingerprint(doc: unknown, asIs = false): string {
  if (!isRecord(doc)) return '';
  const packed = (_key: string, value: unknown) => {
    if (asIs || !isRecord(value) || !isRecord(value.meta)) return value;
    const { peaks, was: _was, wasCover: _wasCover, ...meta } = value.meta;
    return { ...value, meta: peaks ? { ...meta, peaks } : meta };
  };
  return hashText(JSON.stringify(doc.items ?? [], packed), JSON.stringify(doc.trash ?? [], packed));
}

/** The fingerprint of a history that has not seen the board's cards. Matches none. */
export const FOREIGN = 'foreign';

/** Whether the board has a card the steps up to the marker do not end with. */
function unseenCards(): boolean {
  const snap = copySnap(base);
  try {
    for (const step of steps.slice(0, at)) layOnto(snap, step.delta);
  } catch {
    return true;
  }
  return board.items.some(it => !isFurniture(it) && entryOf(snap.items, it.id) == null);
}

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

/** Serialize for storage. Fingerprint handed in — this module never sees the document. */
export function serializeTimeline(fingerprintOf = '') {
  if (!steps.length) return null;
  // The stored `base` must carry the drift too, or a reopened board loses it.
  absorbDrift();
  const out: {
    version: number, base: typeof base, at: number, first?: number,
    fingerprint: string, steps: SerializedStep[],
  } = {
    version: LEDGER_VERSION,
    base,
    at,
    // A fresh signature over old steps would let Undo take away a card they
    // never saw, once the board is reopened.
    fingerprint: foreign ? FOREIGN : fingerprintOf,
    steps: steps.map(step => {
      // Absent key ≠ undefined — tests compare structurally.
      const out: SerializedStep = {
        id: step.id, at: step.at, label: step.label, run: step.run, delta: step.delta,
      };
      if (step.name) out.name = step.name;
      return out;
    }),
  };
  // Only once something has been folded: absent reads as 0.
  if (folded) out.first = folded;
  return out;
}

/** A map of id to serialised text, as a file claims one, or null. */
function readKeyed(raw: unknown): Keyed | null {
  if (!isRecord(raw)) return null;
  const out: Keyed = {};
  for (const [id, text] of Object.entries(raw)) {
    // restore() feeds every value to JSON.parse — a non-string would throw mid-replay.
    if (typeof text !== 'string') return null;
    out[id] = text;
  }
  return out;
}

/** A list of ids, ditto. SAFETY: `every` below checks each element is a string. */
const readOrder = (raw: unknown): string[] | null =>
  Array.isArray(raw) && raw.every(id => typeof id === 'string') ? raw as string[] : null;

/** Parse a stored `base` into a Snap. All-or-nothing — a half-populated base replays wrong. */
function readSnap(raw: unknown): Snap | null {
  if (!isRecord(raw)) return null;
  const items = readKeyed(raw.items);
  const desktop = readKeyed(raw.desktop);
  const mobile = readKeyed(raw.mobile);
  const trash = readKeyed(raw.trash);
  const rest = readKeyed(raw.rest);
  const itemOrder = readOrder(raw.itemOrder);
  const trashOrder = readOrder(raw.trashOrder);
  if (!items || !desktop || !mobile || !trash || !rest || !itemOrder || !trashOrder) return null;
  return { items, itemOrder, desktop, mobile, trash, trashOrder, rest };
}

/** Load a stored timeline. Marks it stale if the steps disagree with the board. */
export function adoptTimeline(raw: unknown, doc?: unknown) {
  resetTimeline();
  if (!isRecord(raw) || !Array.isArray(raw.steps) || raw.version !== LEDGER_VERSION) return;
  const readBase = readSnap(raw.base);
  if (!readBase) return;
  const parsed: Step[] = [];
  for (const entry of raw.steps) {
    if (!isRecord(entry) || !isRecord(entry.delta)) continue;
    // SAFETY: entry.delta checked by isRecord() above; readers narrow per section.
    const step: Step = {
      id: typeof entry.id === 'string' && entry.id ? entry.id.slice(0, 64) : uid('s'),
      at: Number.isFinite(entry.at) ? Number(entry.at) : 0,
      label: typeof entry.label === 'string' ? entry.label.slice(0, 120) : 'Change',
      run: typeof entry.run === 'string' ? entry.run.slice(0, 400) : '',
      delta: entry.delta as Delta,
    };
    // Absent, not undefined — same distinction as serializeTimeline().
    if (typeof entry.name === 'string' && entry.name) step.name = entry.name.slice(0, 120);
    parsed.push(step);
    if (parsed.length >= TIMELINE_STEP_CAP) break;
  }
  if (!parsed.length) return;
  // Cap keeps oldest (base depends on them). Dropping newest makes `stale` true.
  const truncated = Array.isArray(raw.steps) && raw.steps.length > parsed.length;
  base = readBase;
  steps = parsed;
  folded = Number.isSafeInteger(raw.first) && Number(raw.first) > 0 ? Number(raw.first) : 0;
  forgetBytes();
  at = Number.isFinite(raw.at)
    ? Math.max(0, Math.min(Number(raw.at), steps.length))
    : steps.length;
  // Against the document, not the live board. No fingerprint = pre-check file, trusted.
  const claimed = typeof raw.fingerprint === 'string' ? raw.fingerprint : '';
  stale = truncated || (!!claimed && doc !== undefined
    && claimed !== docFingerprint(doc) && claimed !== docFingerprint(doc, true));
  foreign = stale && (claimed === FOREIGN || unseenCards());
  synced = snapshot();
}

/** Rewrite recorded items in place (base + both sides of every step). Only caller: bin-empty.
 *  Without this, scrubbing back would resurrect bytes that were deleted. Checkpoints are dropped. */
export function rewriteRecorded(
  rewrite: (item: Record<string, unknown>) => Record<string, unknown> | null,
): number {
  absorbDrift();
  let count = 0;
  const redo = (text: string | null): string | null => {
    if (text == null) return text;
    let parsed: unknown;
    // Tolerant — unparseable values left as-is rather than throwing.
    try { parsed = JSON.parse(text); } catch { return text; }
    if (!isRecord(parsed)) return text;
    // Bin entry = { at, item }; card = itself. One unwrap covers both.
    const inner = isRecord(parsed.item) ? parsed.item : null;
    const next = rewrite(inner ?? parsed);
    if (!next) return text;
    count += 1;
    return JSON.stringify(inner ? { ...parsed, item: next } : next);
  };
  const sections = ['items', 'trash'] as const;
  for (const section of sections) {
    const keyedBase = base[section];
    for (const id of Object.keys(keyedBase)) {
      const next = redo(keyedBase[id]);
      if (next != null) keyedBase[id] = next;
    }
  }
  for (const step of steps) {
    for (const section of sections) {
      const part = step.delta[section];
      if (!part) continue;
      for (const id of Object.keys(part.changed)) {
        const [before, after] = part.changed[id];
        part.changed[id] = [redo(before), redo(after)];
      }
    }
  }
  if (count) {
    checkpoints = new Map();
    forgetBytes();
  }
  synced = snapshot();
  return count;
}

/** All asset hashes the steps reference (both sides — stepping back restores the before). */
export function timelineHashes(raw: unknown = serializeTimeline()): Set<string> {
  const out = new Set<string>();
  if (!isRecord(raw)) return out;
  const eat = (text: unknown) => {
    if (typeof text !== 'string') return;
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { return; }
    // Bin entry = wrapper; item = itself. Both reach heldHashes(), which
    // counts the optimiser's originals: stepping back through an optimise
    // restores them.
    const item = isRecord(parsed) && isRecord(parsed.item) ? parsed.item : parsed;
    if (!isRecord(item)) return;
    for (const hash of heldHashes(item)) out.add(hash);
  };
  const eatKeyed = (section: unknown) => {
    if (!isRecord(section) || !isRecord(section.changed)) return;
    for (const pair of Object.values(section.changed)) {
      if (!Array.isArray(pair)) continue;
      for (const half of pair) eat(half);
    }
  };
  const snapBase = raw.base;
  if (isRecord(snapBase)) {
    for (const section of ['items', 'trash']) {
      const list = snapBase[section];
      if (isRecord(list)) for (const text of Object.values(list)) eat(text);
    }
  }
  if (!Array.isArray(raw.steps)) return out;
  for (const step of raw.steps) {
    if (!isRecord(step) || !isRecord(step.delta)) continue;
    for (const section of ['items', 'trash']) eatKeyed(step.delta[section]);
  }
  return out;
}
