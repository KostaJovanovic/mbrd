// The tour's mutations: which cards a board's tour stops at, in what order,
// with what said at each. Base layer beside connections.ts and trash.ts, and
// re-exported by state.ts, which stays the only door. Must never import
// state.ts (tests/layers.test.js). Playing a tour is ui/tour.ts, editing one
// is ui/tour-edit.ts; this is only the list.

import { board, isFurniture, normalizeTour } from './board-model.ts';
import type { Item, TourStop } from './board-model.ts';
import { bus, markDirty } from './board-store.ts';
import { commit } from './history.ts';
import { stuckTo } from './sticky.ts';

/** Board and bin ids: a binned card keeps its place in the tour and playlist,
 *  as board-schema.ts writes them. */
export const filedIds = () => new Set([
  ...board.items.map(i => i.id),
  ...board.trash.map(t => t.item.id),
]);

/**
 * Set the tour, off the undo stack like setAudioOrder(). Pruned to board and
 * bin, so a restored card keeps its stop; stops() in ui/tour.ts skips binned
 * ones when playing.
 */
export function setTour(stops: unknown) {
  board.tour = normalizeTour(stops, filedIds());
  markDirty();
  bus.emit('tour', board.tour);
}

/** Every card the tour already stops at, whichever stop it is in. */
const tourCards = () => new Set(board.tour.flatMap(stop => stop.cards));

/**
 * May this be a stop? Not furniture, not anything stuck to a host (the stop is
 * the host). stuckTo(), not isPinned(): no ten-second settling here. A card that
 * becomes stuck keeps its place and is skipped.
 */
export function canTour(item: Item | null | undefined): boolean {
  return !!item && !isFurniture(item) && !stuckTo(item);
}

/**
 * One new stop holding the selection, in board order. Untourable cards and ones
 * already on the tour (a card is at one stop) are left out. Returns how many.
 */
export function addTourStop(ids: Iterable<string>): number {
  const wanted = new Set(ids);
  if (!wanted.size) return 0;
  const already = tourCards();
  const cards = board.items
    .filter(i => wanted.has(i.id) && !already.has(i.id) && canTour(i))
    .map(i => i.id);
  if (!cards.length) return 0;
  setTour([...board.tour, { cards }]);
  return cards.length;
}

/** Take cards (not stops) off the tour; emptied stops go. */
export function removeTourCards(ids: Iterable<string>) {
  const wanted = new Set(ids);
  if (!wanted.size) return;
  if (!board.tour.some(stop => stop.cards.some(id => wanted.has(id)))) return;
  setTour(dropFromTour(board.tour, wanted));
}

/** Delete one stop, as an undo step (the only tour edit that is one). Cards
 *  stay. */
export function removeTourStop(index: number): boolean {
  const stop = board.tour[index];
  if (!stop) return false;
  // Only this stop moves, never a captured whole tour: the other tour edits are
  // off the stack, and writing a copy back would undo them with it. A card is at
  // one stop, so its cards find the stop again wherever the list has moved it.
  const cards = new Set(stop.cards);
  commit('Remove stop',
    () => setTour(dropFromTour(board.tour, cards)),
    () => {
      const held = tourCards();
      const back = { ...stop, cards: stop.cards.filter(id => !held.has(id)) };
      if (!back.cards.length) return;
      const at = Math.min(index, board.tour.length);
      setTour([...board.tour.slice(0, at), back, ...board.tour.slice(at)]);
    });
  return true;
}

/** One stop per card, in place; the caption stays on the first. */
export function splitTourStop(index: number) {
  const stop = board.tour[index];
  if (!stop || stop.cards.length < 2) return;
  const pieces: TourStop[] = stop.cards.map((id, i) => (
    i === 0 && stop.caption ? { cards: [id], caption: stop.caption } : { cards: [id] }
  ));
  setTour([...board.tour.slice(0, index), ...pieces, ...board.tour.slice(index + 1)]);
}

/** Merge a stop with the next, keeping both orders and the first caption. */
export function joinTourStops(index: number) {
  const a = board.tour[index];
  const b = board.tour[index + 1];
  if (!a || !b) return;
  const caption = a.caption || b.caption;
  const joined: TourStop = caption
    ? { cards: [...a.cards, ...b.cards], caption }
    : { cards: [...a.cards, ...b.cards] };
  setTour([...board.tour.slice(0, index), joined, ...board.tour.slice(index + 2)]);
}

/** Move a stop. `to` is its final index, so remove before inserting. */
export function moveTourStop(from: number, to: number) {
  const stop = board.tour[from];
  if (!stop) return;
  const rest = board.tour.filter((_, i) => i !== from);
  const at = Math.min(Math.max(Math.trunc(to) || 0, 0), rest.length);
  rest.splice(at, 0, stop);
  setTour(rest);
}

/** A stop's caption, normalised by setTour() as a file's is. */
export function setTourCaption(index: number, caption: string) {
  const stop = board.tour[index];
  if (!stop) return;
  const next: TourStop[] = board.tour.map((s, i) => (i === index ? { ...s, caption } : s));
  setTour(next);
}

/** The tour without these cards; emptied stops go (both halves of mergeBoard()). */
export function dropFromTour(tour: TourStop[], ids: Set<string>): TourStop[] {
  return tour
    .map(stop => ({ ...stop, cards: stop.cards.filter(id => !ids.has(id)) }))
    .filter(stop => stop.cards.length);
}
