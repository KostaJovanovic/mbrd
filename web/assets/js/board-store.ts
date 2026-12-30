// Event bus, selection set, dirty flag — the three primitives state.ts
// stands on. Nothing here imports above it; everything is re-exported
// by state.ts. `board` itself stays out — data with defaults belongs
// in board-model.ts, not under the bus.

import type { CommentOp } from './comment-model.ts';
import { emitter } from './util.ts';

/** Every event the bus carries. void = no payload. Typed so an emit of
 *  something unlisted fails to compile. See payloads in the type below. */
export type BusEvents = {
  items: { added: string[], removed: string[] } | undefined,
  geom: string[],
  item: string,
  selection: void,
  settings: string,
  layout: string,
  lens: string,
  board: void,
  'board:load': void,
  'board:new': void,
  /** About to go into a board inside this one, or out of it. */
  'level:leave': void,
  /** Another board is being swapped in (true), and is in or was given up (false):
   *  the one on screen is filed already, so main.ts lets no edit reach it. */
  'board:swap': boolean,
  view: void,
  trash: void,
  /** A card somebody else locked was not deleted. */
  shut: void,
  'trash:evicted': number,
  /** A delete that filled the bin: the next one drops the oldest. */
  'trash:full': void,
  'trash:purged': { items: number, bytes: number },
  history: void,
  /** The Timeline was changed and the board was not: a step named, some folded in
   *  or deleted. For the saves, which count the board's own events. */
  timeline: void,
  /** An undo or redo ran, and what it was (history.ts) - for ui/hud.ts to say. */
  'history:moved': { undo: boolean, label: string },
  /** Select these cards and bring them into view - main.ts answers it, for a
   *  layer below the viewport (storage/session.ts's missing files). */
  reveal: string[],
  /** An edit refused because the Timeline is playing (history.ts commit()). */
  readonly: void,
  connections: void,
  autosaved: void,
  /** Look at the cloud now: for a newer copy, and for what is unsent (main.ts). */
  'cloud:look': void,
  /** The boards sent in the background moved on, began or ended (storage.ts). */
  'cloud:shelf': void,
  /** The browser refused a write and stopped keeping the board, or resumed. */
  'save:refused': boolean,
  filter: void,
  audioOrder: string[],
  // board-model.ts's TourStop, spelled out rather than imported: this module
  // is below that one, and even a type-only import back would be an edge to
  // tests/layers.test.js (which reads the specifier, not the keyword).
  /** The conversations on the board changed, whoever did it. */
  comments: void,
  /** This person did something to one (comments.ts): for the others on the board. */
  commented: CommentOp,
  /** Conversations went with their cards into the board of this id, which is not on screen. */
  'comments:moved': string,
  tour: { cards: string[], caption?: string }[],
  'tour:at': number,
  /** The TV went on, off or away, or changed channel (tv.ts, canvas/tv.ts). */
  tv: void,
  fonts: void,
  'fonts:add': File[],
  imported: { id: string }[],
  'feed:masthead': boolean,
};

/**
 * The one bus. Every board mutation announces on it and no subsystem calls
 * another directly.
 */
export const bus = emitter<BusEvents>();

/** Selected ids, a live Set read on every drag frame. */
export const selection = new Set<string>();

/** The announcing writes; a quiet write (loadBoard(), undo) goes to the Set.
 *  selectAll() is in state.ts, since it needs the items. */
export function select(ids: Iterable<string>, additive = false) {
  if (!additive) selection.clear();
  for (const id of ids) selection.add(id);
  bus.emit('selection');
}

export function clearSelection() {
  if (!selection.size) return;
  selection.clear();
  bus.emit('selection');
}

/** Remove one item from the current selection, leaving the rest intact. */
export function deselect(id: string) {
  if (!selection.delete(id)) return false;
  bus.emit('selection');
  return true;
}

/**
 * Touch multi-select (a finger has no Shift): a tap toggles, and pan, bare tap
 * or menu keep the selection. Ends from its menu row, Escape or a load. Not
 * saved.
 */
let multiSelect = false;

export const isMultiSelect = () => multiSelect;

export function setMultiSelect(on: boolean) {
  const next = !!on;
  if (multiSelect === next) return;
  multiSelect = next;
  // On 'selection' rather than a new event: every listener that cares about
  // one cares about the other.
  bus.emit('selection');
}

/** Quiet, for loadBoard(), which emits 'selection' itself at the end. */
export function resetMultiSelect() { multiSelect = false; }

/**
 * The tags filtered to; empty shows everything. Not saved, so a board never
 * opens faded for an unseen reason. It dims rather than hides, and a card
 * matches any of the tags.
 */
export const tagFilter = new Set<string>();

export function setTagFilter(tags: Iterable<string>) {
  const next = [...new Set(tags)].filter(Boolean).sort();
  if (next.length === tagFilter.size && next.every(t => tagFilter.has(t))) return;
  tagFilter.clear();
  for (const t of next) tagFilter.add(t);
  bus.emit('filter');
}

/** Unsaved changes. Emits only on change, so history has its own event. */
let dirty = false;
export const isDirty = () => dirty;
export function markDirty(v = true) {
  if (dirty === v) return;
  dirty = v;
  bus.emit('board');
}

/** Quiet, for loadBoard(), which emits 'board' itself. */
export function resetDirty() {
  dirty = false;
}
