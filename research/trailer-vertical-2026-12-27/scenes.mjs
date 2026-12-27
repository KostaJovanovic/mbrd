// The film's one board. Its cards stand in columns and rows, and from far away the columns and rows are the
// letters m b r d: the feed the film starts in is the stem of the b. boards.mjs packs the file.
//   node research/trailer-vertical-2026-12-27/scenes.mjs     writes boards/board.mbrd

import { pathToFileURL } from 'node:url';
import { at, clip, cropped, cutout, hero, make, shape } from './boards.mjs';

// The letters are laid out in cells, 3 board units each, y down, 0 at the foot of the ascenders' tops.
const UNIT = 3, MID = [443, 265], GAP = 2;
/** A cell on the board. */
export const place = (x, y) => ({ x: (x - MID[0]) * UNIT, y: (MID[1] - y) * UNIT });
/** A column's width, the space inside a letter, and between two. */
const COL = 62, IN = 60, OUT = 32;
/** Where the short letters begin, and where all of them stand. */
const TOP = 336, FOOT = 536;
const M = 0, B = M + 3 * COL + 2 * IN + OUT, R = B + 2 * COL + IN + OUT, D = R + 2 * COL + OUT;
/** The middles the camera goes to. */
export const AT = { scroll: [B + COL / 2, 69], sideways: [B + COL / 2, 361], row: [B + COL + IN + 27, 393], in: [R + COL / 2, 398], out: [R + 45, 424], all: [443, 544], slot: [B + COL + IN + COL / 2, TOP + 33] };

export const ids = {};
export async function board() {
  const items = [], named = {};
  /** A card over the cells x to x + w, y to y + h. [set, id, where] is a photo, cut there. */
  const put = async (what, x, y, w, h) => {
    const cw = (w - GAP) * UNIT, ch = (h - GAP) * UNIT;
    const it = Array.isArray(what) ? await cropped(what[0], what[1], cw, ch, what[2]) : Object.assign(what, { w: cw, h: ch });
    items.push(at(it, ...Object.values(place(x + w / 2, y + h / 2))));
    return it;
  };
  /** A column of cards from `y` down: [card, height], the last one as high as is left to `to`. */
  const column = async (x, y, to, cards) => { for (const [what, h = to - y] of cards) { await put(what, x, y, COL, h); y += h; } };

  // m
  await column(M, TOP - 8, FOOT, [[['green', 306], 48], [['green', 844], 50], [['green', 631], 62], [['green', 977]]]);
  await put(['green', 189], M + COL, TOP, IN, 44);
  await column(M + COL + IN, TOP - 2, FOOT, [[['green', 107], 46], [['flowers', 89], 60], [['green', 803], 44], [['green', 704]]]);
  await put(['green', 498], M + 2 * COL + IN, TOP, IN, 44);
  await column(M + 2 * (COL + IN), TOP + 6, FOOT, [[['green', 434], 52], [['green', 940], 48], [['green', 18], 46], [['green', 1039]]]);
  // b: the way the film goes, down the stem and off to the side
  named.scroll = hero('You only ever scroll up.', 1, 0, 0, 1.8);
  named.sideways = hero('Try sideways.', 3, 0, 0, 1.8);
  await column(B, 0, FOOT, [
    [['warm', 859], 40], [named.scroll, 58], [['sea', 1069], 44], [['home', 429], 36], [['night', 901], 40], [['flowers', 360], 38],
    [['travel', 308], 42], [['animals', 433], 38], [named.sideways, 50], [['sea', 846], 44], [['objects', 531], 50], [['sea', 871]],
  ]);
  await put(clip('lavender'), B + COL, TOP + 4, IN, 40);
  await put(['sea', 1015], B + COL, FOOT - 42, IN, 42);
  // The photo that the finger moves lies on the vase, under its own place.
  await put(shape('Vase'), B + COL + IN, TOP + 54, COL, 54);
  await column(B + COL + IN, TOP + 108, FOOT - 10, [[['sea', 870], 40], [['sea', 875]]]);
  named.pier = await put(['dusk', 867], B + COL + IN - 3, TOP + 62, COL, 42);
  // r
  await put(['animals', 1062], R, TOP, COL, 36);
  named.in = await put(hero('Or in.', 2, 0, 0, 1.8), R, TOP + 36, COL, 38);
  await put(['sea', 881, 'left'], R, TOP + 74, COL, 56);
  await put(['warm', 517], R, TOP + 130, COL, 70);
  await put(['warm', 1032], R + COL, TOP + 2, COL, 46);
  // d
  await column(D, TOP + 12, FOOT - 10, [[['dusk', 888], 48], [['night', 828], 46], [['dusk', 865], 42], [['dusk', 788]]]);
  await put(['dusk', 950], D + COL, TOP + 4, IN, 40);
  await put(['night', 223], D + COL, FOOT - 42, IN, 42);
  await column(D + COL + IN, 0, FOOT, [
    [['night', 1022], 42], [['night', 537], 58], [['dusk', 715], 40], [['night', 959], 46], [['dusk', 866], 40], [['night', 967], 44], [['flowers', 152], 42],
    [['night', 683], 38], [['dusk', 721], 46], [['night', 56], 44], [['flowers', 698], 50], [['sea', 913]],
  ]);

  // On the photo under "Or in.", a note as small as the app makes them (48 units, MIN_SIZE), and under it all the last lines.
  const tiny = at(hero('Or out.', 1, 48, 48, .7), ...Object.values(place(...AT.out)));
  items.push(tiny, at(cutout('end', 2700), 0, place(0, FOOT + 200).y));
  console.log(`${items.length} cards; ${JSON.stringify({ M, B, R, D, end: D + 2 * COL + IN })}`);
  ids.pier = named.pier.id;
  return { name: 'Everything I saved', whimsy: 0, palette: 'orca', items, top: [named.pier, tiny], view: { x: 0, y: 0, zoom: 0.1 } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await make({ board });
