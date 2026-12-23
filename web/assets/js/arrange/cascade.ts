// Where a new card lands when nothing says where: the wanted centre, stepped
// down and to the right (world y points up) past any card already centred there, so the one before
// stays visible at its corner. Pure; the caller passes the centres to avoid.
// Added at a pointer, a card stays at the pointer and never comes through here.

import type { Point } from './arrangements.ts';

/** Enough that each card's corner and title clear the one beneath it. */
export const CASCADE_STEP: Point = { x: 26, y: -26 };

/** `at`, moved along CASCADE_STEP until no centre in `taken` is within a step of it. */
export function cascadeFree(at: Point, taken: readonly Point[]): Point {
  const near = (p: Point, q: Point) =>
    Math.abs(p.x - q.x) < CASCADE_STEP.x && Math.abs(p.y - q.y) < -CASCADE_STEP.y;
  let spot = { x: at.x, y: at.y };
  // Bounded: a board cannot hold more cards than there are steps to try.
  for (let i = 0; i <= taken.length && taken.some(t => near(spot, t)); i++) {
    spot = { x: spot.x + CASCADE_STEP.x, y: spot.y + CASCADE_STEP.y };
  }
  return spot;
}
