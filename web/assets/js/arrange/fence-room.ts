// Room in a fence for cards that arrive by themselves (ui/watched.ts): the first
// free place inside, and once it is full the fence grows, down or else to the
// right, whichever takes in no card of the board. Pure. World y points up.

import type { Bounds } from '../geometry.ts';

type Size = { w: number, h: number };
type Box = Size & { x: number, y: number };

const meet = (a: Bounds, b: Bounds, gap: number) =>
  a.x0 < b.x1 + gap && a.x1 > b.x0 - gap && a.y0 < b.y1 + gap && a.y1 > b.y0 - gap;

/** `fence` is where its cards may lie, without the name bar and the padding. */
export function roomInFence(
  fence: Bounds, inside: readonly Bounds[], outside: readonly Bounds[], cards: readonly Size[], gap: number,
): { cards: Box[], fence: Bounds } {
  const down = place(fence, inside, cards, gap, 'down');
  // Wide enough to end up about square: many cards in a narrow fence made a strip.
  const area = [...inside.map(b => ({ w: b.x1 - b.x0, h: b.y1 - b.y0 })), ...cards].reduce((sum, c) => sum + (c.w + gap) * (c.h + gap), 0);
  const side = Math.sqrt(area);
  const tries = [
    side > fence.x1 - fence.x0 && down.fence.y0 < fence.y0 ? place(fence, inside, cards, gap, 'down', side) : down,
    down, place(fence, inside, cards, gap, 'right'),
  ];
  return tries.find(t => !outside.some(o => meet(t.fence, o, 0) && !meet(fence, o, 0))) ?? down;
}

function place(
  fence: Bounds, inside: readonly Bounds[], cards: readonly Size[], gap: number, grow: 'down' | 'right',
  wide = fence.x1 - fence.x0,
) {
  const taken = [...inside];
  const high = fence.y1 - fence.y0;
  const grown = { ...fence };
  const out: Box[] = [];
  for (const card of cards) {
    // Never wider than the fence, or taller where it is the width that grows.
    const by = Math.min(1, grow === 'down' ? wide / card.w : high / card.h);
    const w = card.w * by, h = card.h * by;
    // Against an edge or another card: any free place can be slid to one of these.
    const tops = [fence.y1, ...taken.map(t => t.y0 - gap)].filter(y => y <= fence.y1).sort((a, b) => b - a);
    const lefts = [fence.x0, ...taken.map(t => t.x1 + gap)].filter(x => x >= fence.x0).sort((a, b) => a - b);
    const spots = grow === 'down' ? tops.flatMap(y => lefts.map(x => ({ x, y }))) : lefts.flatMap(x => tops.map(y => ({ x, y })));
    const freeIn = (x1: number, y0: number) => spots.map(({ x, y }) => ({ x0: x, x1: x + w, y0: y - h, y1: y }))
      .find(b => b.x1 <= x1 + 0.01 && b.y0 >= y0 - 0.01 && !taken.some(t => meet(b, t, gap - 0.01)));
    // In the fence as it is by now, or else past its edge, where the last spot is always free.
    const b = freeIn(grown.x1, grown.y0)
      ?? (grow === 'down' ? freeIn(fence.x0 + wide, -Infinity) : freeIn(Infinity, grown.y0))!;
    taken.push(b);
    grown.x1 = Math.max(grown.x1, b.x1);
    grown.y0 = Math.min(grown.y0, b.y0);
    out.push({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2, w, h });
  }
  return { cards: out, fence: grown };
}
