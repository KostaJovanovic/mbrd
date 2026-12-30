// Ghost cards for empty boards (onboarding hints) and 404 boards.
// Board hydration only — no commit, no history, no undo.
// Ghost cards are stripped by serializeBoard() and never saved.

import { latticeBox } from './geometry.ts';
import { bus, selection } from './board-store.ts';
import { board, makeItem, isContent, dropIdIndex } from './board-model.ts';
import {
  baseStep, captureLayout, mobileBoardWidth, placeMobileItems,
} from './layout.ts';

export const GHOST_IDS = Object.freeze([
  '__ghost_drop__', '__ghost_move__', '__ghost_formats__', '__ghost_whimsy__',
]);

const DIAL_HINT = 'whimsy';

// All positions are whole grid-step multiples so snapping does not move them.
// mspan/mrows: Mobile column fraction and row count.
type GhostSpec = {
  id: string, hint: string,
  x: number, y: number, w: number, h: number,
  mspan: number, mrows: number,
  tape?: boolean,
};

const HINT_GHOSTS: readonly GhostSpec[] = Object.freeze([
  { id: GHOST_IDS[0], hint: 'drop', x: -320, y:   96, w: 256, h: 192, mspan: 0.5, mrows: 2 },
  { id: GHOST_IDS[1], hint: 'move', x:  -64, y: -160, w: 256, h: 192, mspan: 0.5, mrows: 2 },
  { id: GHOST_IDS[2], hint: 'formats', x:  320, y:  -32, w: 256, h: 192, mspan: 0.5, mrows: 2 },
  // Untaped — a working control, not a scrap to write on.
  { id: GHOST_IDS[3], hint: 'whimsy', x: 0, y: 32, w: 256, h: 64,
    mspan: 1, mrows: 2, tape: false },
]);

// 404 board: one explanatory card + one link back.
export const NOTFOUND_IDS = Object.freeze([
  '__ghost_gone__', '__ghost_back__',
]);

const NOTFOUND: readonly GhostSpec[] = Object.freeze([
  // The big one. Seven cells by four rather than the hint's four by three,
  // because it carries a number set at sixty-odd pixels (see the data-hint rule
  // in items.css) over a paragraph, and a hint's box fits neither.
  { id: NOTFOUND_IDS[0], hint: 'gone', x: -160, y: -64, w: 448, h: 256, mspan: 1, mrows: 3 },
  // The small one, and the only card in either set you press rather than read.
  // Full width on Mobile as well: the card you act on does not share a row, the
  // same call the dial makes at the top of the hints' column.
  { id: NOTFOUND_IDS[1], hint: 'back', x:  256, y: -96, w: 256, h: 192, mspan: 1, mrows: 2 },
]);

/**
 * The tape holding a hint down at Softish: one or two strips on different edges.
 * Rolled once and kept on the item, since a culled card's node is rebuilt. `pos`
 * is a percentage along the edge; lengths are world px. `rand` for tests.
 * Never the left edge: that is the torn one, and tape would lie over its holes.
 */
const TAPE_EDGES = ['top', 'right', 'bottom'];

export function tapeFor(rand = Math.random) {
  // Two often enough to be a pattern, one often enough that the trio is not a
  // set of matching parcels.
  const count = rand() < 0.45 ? 2 : 1;
  const edges = [...TAPE_EDGES];
  const out = [];
  for (let i = 0; i < count; i++) {
    // Different edges, so two strips on one card never sit on top of each other.
    const edge = edges.splice(Math.floor(rand() * edges.length), 1)[0];
    out.push({
      edge,
      pos: Math.round(24 + rand() * 52),
      rot: Math.round((rand() * 18 - 9) * 10) / 10,
      len: Math.round(56 + rand() * 42),
    });
  }
  return out;
}

export function hasContent() {
  return board.items.some(isContent);
}

export const hasGhosts = () => board.items.some(i => i.type === 'ghost');

/**
 * What a narrow screen frames on a board that still shows the welcome cards:
 * the title card and the first hint, not all four, which at phone width leaves
 * the writing too small to read. Empty when this is not that board.
 */
export function welcomeFrame() {
  const first = board.items.find(i => i.id === GHOST_IDS[1]);
  const title = board.items.find(i => i.type === 'title');
  return first && title ? [title, first] : [];
}

// Undo must not re-show ghosts — once dismissed, stays dismissed for the session.
let ghostsDismissed = false;

// Not-found cards must survive content drops — they are the only way back.
let notFoundBoard = false;

export const isNotFoundBoard = () => notFoundBoard;

export function leaveNotFoundBoard() {
  notFoundBoard = false;
}

// The benchmark's standard board (perf/bench-board.ts, booted at #bench): made
// up on the spot and thrown away, so it must never reach the user's file, their
// shelf or their session slot. No way back to false - the way off it is a
// navigation, which starts a new document.
let benchBoard = false;

export const isBenchBoard = () => benchBoard;

export function markBenchBoard() {
  benchBoard = true;
}

// Somebody else's board, looked at from a link (ui/live-guest.ts). The same: it
// must leave nothing here, and the way off it is a navigation.
let guestBoard = false;

export const isGuestBoard = () => guestBoard;

export function markGuestBoard() {
  guestBoard = true;
}

/** The board is not the user's (not-found, bench or a guest's): writers ask this first. */
export const notUsersBoard = () => notFoundBoard || benchBoard || guestBoard;

// Seed ghost cards if the board is empty. Returns seeded ids ([] if none).
export function ensureGhostCards({ notFound = false } = {}) {
  // A guest sees the owner's, where the owner has them.
  if (guestBoard || ghostsDismissed || hasContent() || hasGhosts()) return [];
  notFoundBoard = notFound;
  const GHOSTS = notFound ? NOTFOUND : HINT_GHOSTS;
  const seeded = GHOSTS.map(g => g.id);
  const step = baseStep();
  // Packed into the column on Mobile: the positions above are for Desktop, and a
  // phone never switches mode, so completeLayout() would not place them.
  if (board.layoutMode === 'mobile') {
    // Sized against the column rather than carried over from Desktop: the dial
    // takes the whole width, the hints half of it, and both are two rows tall.
    // placeMobileItems() takes it from here - it fits, packs and (if the Mobile
    // profile is snapped, which it is by default) lays each one on the lattice.
    const width = mobileBoardWidth(step);
    // The dial goes first, under the masthead, which is where it sits on Desktop
    // too - directly below the title card. The packer takes the order it is
    // given, and a stable sort keeps the three hints in reading order behind it.
    const order = [...GHOSTS].sort((a, b) =>
      Number(b.hint === DIAL_HINT) - Number(a.hint === DIAL_HINT));
    const fresh = order.map(g => makeItem({
      id: g.id, type: 'ghost', x: 0, y: 0, w: width * g.mspan, h: g.mrows * step,
      meta: { hint: g.hint, span: g.mspan, tape: g.tape === false ? [] : tapeFor() },
    }));
    board.items.push(...placeMobileItems(fresh));
    return seeded;
  }
  for (const g of GHOSTS) {
    // On the lattice, at the board's own step. No presnap memo: hints are never
    // saved.
    const box = board.settings.snap ? latticeBox(g, step) : g;
    board.items.push(makeItem({
      id: g.id, type: 'ghost', x: box.x, y: box.y, w: box.w, h: box.h,
      // `span` travels even on the Desktop path, where nothing reads it. A board
      // seeded on a laptop is opened on a phone, and the Feed is what needs the
      // number - deriving it back out of a Desktop box would mean guessing at
      // the column width the hint was never sized against. See fillHint().
      meta: { hint: g.hint, span: g.mspan, tape: g.tape === false ? [] : tapeFor() },
    }));
  }
  return seeded;
}

/** Remove the ghosts, without a commit; returns their ids to animate out. */
export function dismissGhosts() {
  ghostsDismissed = true;
  const gone = board.items.filter(i => i.type === 'ghost').map(i => i.id);
  if (!gone.length) return gone;
  board.items = board.items.filter(i => i.type !== 'ghost');
  let dropped = false;
  for (const id of gone) if (selection.delete(id)) dropped = true;
  bus.emit('items', { added: [], removed: gone });
  if (dropped) bus.emit('selection');
  return gone;
}

/**
 * Reset the latch for a board that is arriving. `content` is whether that board
 * has any of its own - a board with things on it is dismissed before it is even
 * drawn, so its first edit does not try to sweep hints that were never there.
 */
export function resetGhostLatch(content = false) {
  ghostsDismissed = !!content;
}

/**
 * Mint the hints again for the live layout: they are in no layout profile, so a
 * switch would carry strip-width cards onto the canvas. Leaves the dismissed
 * latch alone. Returns the ids now on the board.
 */
export function reseedGhostCards() {
  if (!hasGhosts()) return [];
  const gone = board.items.filter(i => i.type === 'ghost').map(i => i.id);
  board.items = board.items.filter(i => i.type !== 'ghost');
  for (const id of gone) selection.delete(id);
  dropIdIndex();
  const seeded = ensureGhostCards();
  // The ids are stable - HINT_GHOSTS names them - so the profile just written by
  // completeLayout() is still holding the places these cards had a moment ago,
  // under the same ids. Recapturing the live layout is what puts the fresh ones
  // in; it is a no-op for everything else on the board, since writeLayout() has
  // just handed every other item exactly what this would write back.
  captureLayout();
  bus.emit('items', { added: seeded, removed: gone });
  return seeded;
}
