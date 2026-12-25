// The cleaning simulator's card: before and after, two lines, a song button.
// Its frames are written into `meta` (ui/clean/clean.ts) and read back through
// spotlessRects(), which trusts nothing in a file.

import type { Item } from '../board-model.ts';
import { icon, svgEl as el } from '../util.ts';

/**
 * One of the two frames. Shrinking it empties the "before" on cards already
 * made: `meta.before` is in these coordinates, and spotlessRects() drops what
 * does not fit. Reshape the face through TEXT_H instead.
 */
export const SPOTLESS_FRAME = { w: 104, h: 78, pad: 7 } as const;

const PAD = 12;
const GAP = 8;

// The two lines under the frames. TEXT_H makes the face 4:3 (240 x 180), the
// card's shape (SPOTLESS_SIZE); any other viewBox would be letterboxed.
const SAID_Y = 34;
const COUNT_Y = 58;
const TEXT_H = 78;

const FACE_W = PAD * 2 + SPOTLESS_FRAME.w * 2 + GAP;
const FACE_H = PAD + SPOTLESS_FRAME.h + TEXT_H + PAD;

/** What was on the board, as it was dealt: where each card sat in a frame, and
 *  the colour of what was on it. */
type SpotlessRect ={ x: number, y: number, w: number, h: number, colour: string };

/** More than any board the mode deals from, and small enough that a crafted
 *  file cannot make one card draw a hundred thousand rectangles. */
const MOST = 400;

/** A colour as the mode writes one - `rgb(132 100 66)` or a hex - and nothing
 *  else. It only ever reaches setAttribute(), but a file is a file. */
const COLOUR = /^(#[0-9a-f]{3,8}|rgba?\([0-9 .,%/]{1,40}\))$/i;

/** meta.before read back: every entry that is four finite numbers inside the
 *  frame and a colour, and nothing else. */
export function spotlessRects(before: unknown): SpotlessRect[] {
  if (!Array.isArray(before)) return [];
  const out: SpotlessRect[] = [];
  for (const entry of before.slice(0, MOST)) {
    if (!Array.isArray(entry) || entry.length !== 5) continue;
    const [x, y, w, h, colour] = entry;
    if (typeof colour !== 'string' || !COLOUR.test(colour)) continue;
    const nums = [x, y, w, h];
    if (!nums.every(n => typeof n === 'number' && Number.isFinite(n))) continue;
    // SAFETY: every one of the four was just checked to be a finite number.
    const [nx, ny, nw, nh] = nums as number[];
    if (nx < 0 || ny < 0 || nw <= 0 || nh <= 0) continue;
    if (nx + nw > SPOTLESS_FRAME.w + 0.01 || ny + nh > SPOTLESS_FRAME.h + 0.01) continue;
    out.push({ x: nx, y: ny, w: nw, h: nh, colour });
  }
  return out;
}

/** Who finished the board. The robot's card says something else. */
export const spotlessBy = (item: Item): 'hand' | 'robot' => (item.meta?.by === 'robot' ? 'robot' : 'hand');

/** The line on the card, and the one under the pointer. Placeholders the
 *  maintainer means to replace, kept together so that is one edit. */
export const SPOTLESS_WORDS = {
  hand: { said: 'Everything is spotless.', hover: 'I cleaned the whole board and all I got was this lousy card' },
  robot: { said: 'The future, today', hover: 'This will be cleaning in 2013' },
} as const;

const cardsSaid = (n: number) => `${n} ${n === 1 ? 'card' : 'cards'}`;

/** Far past any board the mode would deal (it cleans thirty at most), and short
 *  of a number that stops reading as a count. */
const SPOTLESS_MOST = 9999;

/** How many cards were cleaned: `said` from the file if it is in range (1e999
 *  reads as Infinity), else the drawing's own count. */
export function spotlessCount(said: unknown, drawn: number): number {
  if (typeof said !== 'number' || !Number.isFinite(said) || said < 0 || said > SPOTLESS_MOST) return drawn;
  return Math.floor(said);
}

/** One SVG for the whole face. Only the "before" colours are the item's; the
 *  rest are items.css's, so the card follows the palette. */
export function buildSpotlessCard(item: Item): HTMLElement {
  const card = document.createElement('div');
  card.className = 'card spotless-card';
  const by = spotlessBy(item);
  const words = SPOTLESS_WORDS[by];
  const rects = spotlessRects(item.meta?.before);
  const count = spotlessCount(item.meta?.cards, rects.length);

  const face = el('svg', { viewBox: `0 0 ${FACE_W} ${FACE_H}`, class: 'spotless-face', 'aria-hidden': 'true' });
  for (const [n, before] of [[0, true], [1, false]] as const) {
    const ox = PAD + n * (SPOTLESS_FRAME.w + GAP);
    face.append(el('rect', {
      x: ox, y: PAD, width: SPOTLESS_FRAME.w, height: SPOTLESS_FRAME.h, rx: 2, class: 'spotless-frame',
    }));
    for (const r of rects) {
      const box = el('rect', {
        x: (ox + r.x).toFixed(2), y: (PAD + r.y).toFixed(2),
        width: r.w.toFixed(2), height: r.h.toFixed(2),
        rx: Math.min(1.5, r.w / 4, r.h / 4).toFixed(2),
        class: before ? 'spotless-before' : 'spotless-after',
      });
      if (before) box.setAttribute('fill', r.colour);
      face.append(box);
    }
  }
  const said = el('text', { x: FACE_W / 2, y: PAD + SPOTLESS_FRAME.h + SAID_Y, class: 'spotless-said' });
  said.textContent = words.said;
  const counted = el('text', { x: FACE_W / 2, y: PAD + SPOTLESS_FRAME.h + COUNT_Y, class: 'spotless-count' });
  counted.textContent = cardsSaid(count);
  face.append(said, counted);

  const hover = document.createElement('div');
  hover.className = 'spotless-hover';
  hover.textContent = words.hover;
  card.append(face, hover, songButton());
  return card;
}

/** The mode's music, dealt under the card as an audio card of its own. The
 *  press is delegated - canvas/items.ts on the board, ui/feed.ts on the Feed -
 *  like Unzip's, so a card rebuilt by the cull carries no listener. */
function songButton() {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'spotless-song';
  button.setAttribute('aria-label', 'Put the song on the board');
  button.title = 'Put the song on the board';
  button.append(icon('i-music'));
  return button;
}

/** The card's box: four grid spaces by three, so snapping leaves it where it is. */
export const SPOTLESS_SIZE = { w: 256, h: 192 };
