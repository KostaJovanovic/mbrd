// What is on the film's two boards. boards.mjs packs them; shots.mjs opens and films them.
//   node research/trailer-cinetic-2026-12-27/scenes.mjs     writes boards/*.mbrd

import { pathToFileURL } from 'node:url';
import { at, clip, hero, make, note, photo, reseed, rnd, sets, shape, shuffled, swatch, tune } from './boards.mjs';

/** Every pair of neighbours in a list. */
const chain = items => items.slice(1).map((it, i) => [items[i].id, it.id]);

/**
 * The trip: a line of cards from "Plan it," to "see it.", which lies at 0, 0. `order` is how they
 * land, each with the line that leads to it. The looks are this same board, dressed otherwise.
 */
function route(look = {}) {
  reseed(9);
  const p = (set, id, x, y, w) => at(photo(set, id), x, y, 0, w);
  const plan = at(hero('Plan it,', 1), -1150, 30), see = at(hero('see it.', 2), 0, 0);
  const way = [
    plan,
    p('green', 478, -935, -62, 176),
    at(note('# Day one\nthe night train,\nwindow seat', 3, 150, 118), -738, 62),
    p('travel', 308, -560, -58, 146),
    at(clip('lavender', 190), -372, 66),
    p('sea', 49, -192, -70, 138),
    see,
  ];
  // Round them, joined to nothing.
  const loose = [
    p('travel', 193, -935, 122, 104), p('warm', 517, -742, -104, 132), at(swatch('#e8b423', 58, 74), -605, 92), at(swatch('#4f7fa8', 58, 74), -537, 92),
    p('travel', 947, -376, -78, 178), p('sea', 870, -218, 98, 104),
    p('sea', 211, -38, 134, 150), p('travel', 322, 6, -132, 168),
    at(shape('Vase', 124), 152, 118), p('travel', 397, 208, -28, 176), at(note('# Bring\none bag, a book,\nno plans', 4, 142, 112), 182, -148),
    p('sea', 973, 330, 112, 170), at(tune('Porch tune', 168), 372, -120), p('travel', 164, -392, 186, 150), p('sea', 1050, -216, -196, 150),
    p('home', 1068, 60, 250, 160), p('dusk', 715, -20, -248, 170), p('warm', 791, 420, 8, 0 || 160),
  ];
  return { name: 'The long way south', whimsy: 0, auto: true, items: [...way, ...loose], joins: chain(way), view: { x: 0, y: 0, zoom: 1 }, ...look };
}

/** The looks "see it." goes through. */
export const LOOKS = {
  'soft-tearose': { whimsy: 0, palette: 'tearose' },
  'soft-orca-dark': { whimsy: 0, palette: 'orca', dark: true },
  'soft-absinthe': { whimsy: 0, palette: 'absinthe' },
  'soft-papyrus': { whimsy: 0, palette: 'papyrus' },
  'soft-orca': { whimsy: 0, palette: 'orca' },
  'middle-neutral': { whimsy: 1, palette: 'neutral' },
  'middle-tearose-dark': { whimsy: 1, palette: 'tearose', dark: true },
  'harsh-neutral': { whimsy: 2, palette: 'neutral' },
  'harsh-neutral-dark': { whimsy: 2, palette: 'neutral', dark: true },
  'harsh-absinthe': { whimsy: 2, palette: 'absinthe' },
};

/**
 * A heap of eighty cards, with the three notes lost in it. The order of the list is the order the
 * cards were added in, and the board is set to Arrange by "Date added" in Grid rings, which fills
 * from the middle: the first card in the centre, the second beside it, and the sixth on its other side.
 */
function heap() {
  reseed(31);
  const W = 160, H = 120;
  const pool = shuffled(['travel', 'sea', 'warm', 'home', 'dusk', 'flowers', 'green', 'animals', 'snow'].flatMap(k => sets[k].map(id => [k, id])));
  // One size, so that the grid has no holes: the photos fill their cards.
  const cards = pool.slice(0, 68).map(([k, id]) => Object.assign(photo(k, id), { w: W, h: H }));
  const small = [note('# Day one\nthe night train,\nwindow seat', 3, W, H), note('# Bring\none bag, a book,\nno plans', 4, W, H), note('# Day two\nstairs, then\nmore stairs', 1, W, H),
    note('Which one is\nthe cover?', 2, W, H), note('# Keep\nthe blue ones', 4, W, H), ...['#e8b423', '#cf5b3c', '#2f6d8a', '#7d9b57'].map(c => swatch(c, W, H))];
  const see = hero('see it.', 2), plan = hero('Plan it,', 1), sorted = hero('Sorted.', 3);
  const rest = shuffled([...cards, ...small]);
  const items = [see, plan, ...rest.splice(0, 3), sorted, ...rest];
  const mine = new Set([see, plan, sorted]);
  let n = 0;
  for (const it of items) {
    if (mine.has(it)) continue;
    const i = n++ + 1.2, a = i * 2.4, r = 47 * Math.sqrt(i) + rnd() * 46;
    at(it, Math.round(Math.cos(a) * r * 1.62), Math.round(Math.sin(a) * r * 0.88), 0);
  }
  at(see, 0, 0); at(plan, 470, -196); at(sorted, -520, 160);
  return { name: 'Everything so far', whimsy: 0, palette: 'orca', items, view: { x: 0, y: 0, zoom: 1 }, arrangement: 'grid', settings: { spacing: 14, arrangeBy: 'added' }, top: [plan, see, sorted] };
}

const scenes = { route, heap, ...Object.fromEntries(Object.entries(LOOKS).map(([k, look]) => [k, () => route({ auto: false, ...look })])) };
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await make(scenes);
