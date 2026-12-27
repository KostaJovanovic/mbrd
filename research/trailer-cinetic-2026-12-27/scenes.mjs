// What is on the film's two boards. boards.mjs packs them; shots.mjs opens and films them.
//   node research/trailer-cinetic-2026-12-27/scenes.mjs     writes boards/*.mbrd

import { pathToFileURL } from 'node:url';
import { at, clip, hero, make, note, photo, reseed, rnd, sets, shape, shuffled, swatch, tune } from './boards.mjs';

/** Every pair of neighbours in a list. */
const chain = items => items.slice(1).map((it, i) => [items[i].id, it.id]);

const CALLED = { 478: 'The path', 49: 'The island', 193: 'Facade', 211: 'Low tide', 870: 'Lighthouse', 164: 'Old town', 308: 'Side street', 1041: 'Swell', 322: 'Quiet', 875: 'Cove at noon' };

/**
 * The trip: a line of cards from "Plan it," to "see it.", which lies at 0, 0. The seven on the
 * line come first in the list, and shots.mjs lands them by it. The looks are this same board, dressed otherwise.
 */
function route({ typed = false, ...look } = {}) {
  reseed(9);
  // The photos close enough to be read get the name that fits them.
  const p = (set, id, x, y, w) => Object.assign(at(photo(set, id), x, y, 0, w), CALLED[id] && { name: CALLED[id] });
  // For the first shot "Plan it," is still empty: it is typed there.
  const plan = at(hero(typed ? 'Plan it,' : '', 1), -1120, 14), see = at(hero('see it.', 2), 0, 0);
  const way = [
    plan,
    p('green', 478, -932, -30, 128),
    at(note('# Day one\nthe night train,\nwindow seat', 3, 124, 98), -744, 34),
    p('travel', 308, -558, -28, 112),
    at(clip('lavender', 142), -370, 30),
    p('sea', 49, -182, -26, 110),
    see,
  ];
  // Round them, joined to nothing. The last eleven are out of sight until the looks draw back.
  const loose = [
    p('travel', 193, -866, 140, 86), p('warm', 517, -808, -134, 112), at(swatch('#e8b423', 76, 84), -712, 148), at(swatch('#4f7fa8', 76, 84), -624, 148),
    p('sea', 211, -650, -148, 128), p('sea', 870, -512, 140, 83), p('travel', 947, -472, -146, 140),
    p('travel', 164, -380, 146, 120), p('sea', 1050, -320, -144, 120), p('home', 1068, -240, 122, 128),
    p('sea', 1041, -176, -142, 136), at(shape('Vase', 100), -92, 120), p('travel', 322, -10, -116, 134),
    p('sea', 973, 40, 118, 136), p('travel', 397, 180, 4, 140), at(note('# Bring\none bag, a book,\nno plans', 4, 118, 96), 142, -112),
    p('sea', 875, 190, 118, 130), at(tune('Porch tune', 150), 288, -132),
    p('home', 429, 340, 36, 122), p('sea', 13, 336, 158, 88), p('dusk', 867, 462, 96, 104), p('home', 431, 468, -58, 128), p('green', 434, 420, -196, 104),
    p('flowers', 152, 210, 236, 124), p('warm', 791, 62, 226, 136), p('home', 885, -90, 238, 124), p('travel', 1040, 268, -236, 120), p('sea', 640, 142, -236, 84), p('warm', 859, 40, -240, 88),
  ];
  if (!typed) return { name: 'The long way south', whimsy: 0, auto: true, items: [plan] };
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
  const W = 128, H = 84;
  const pool = shuffled(['travel', 'sea', 'warm', 'home', 'dusk', 'flowers', 'green', 'animals', 'snow'].flatMap(k => sets[k].map(id => [k, id])));
  // One size, so that the grid has no holes: the photos fill their cards.
  const cards = pool.slice(0, 68).map(([k, id]) => Object.assign(photo(k, id), { w: W, h: H }));
  const small = [note('# Day one\nthe night train', 3, W, H), note('# Bring\none bag, a book', 4, W, H), note('# Day two\nmore stairs', 1, W, H),
    note('Which one is\nthe cover?', 2, W, H), note('# Keep\nthe blue ones', 4, W, H), ...['#e8b423', '#cf5b3c', '#2f6d8a', '#7d9b57'].map(c => swatch(c, W, H))];
  const see = hero('see it.', 2), plan = hero('Plan it,', 1), sorted = hero('Sorted.', 3);
  // Photos next to the sentence, and the other notes farther out.
  const rest = [...cards.splice(0, 21), ...shuffled([...cards, ...small])];
  const items = [see, plan, ...rest.splice(0, 3), sorted, ...rest];
  const mine = new Set([see, plan, sorted]);
  let n = 0;
  for (const it of items) {
    if (it.type === 'note') it.meta.stuckTo = null; // or Arrange would leave it on the photo under it
    if (mine.has(it)) continue;
    const i = n++ + 1.2, a = i * 2.4, r = 36 * Math.sqrt(i) + rnd() * 36;
    at(it, Math.round(Math.cos(a) * r * 1.62), Math.round(Math.sin(a) * r * 0.88), 0);
  }
  at(see, 0, 0); at(plan, 366, -146); at(sorted, -372, 122);
  return { name: 'Everything so far', whimsy: 0, palette: 'orca', items, view: { x: 0, y: 0, zoom: 1 }, arrangement: 'grid', settings: { spacing: 12, arrangeBy: 'added' }, top: [plan, see, sorted] };
}

const scenes = { route: () => route({ typed: true }), 'route-empty': () => route(), heap, ...Object.fromEntries(Object.entries(LOOKS).map(([k, look]) => [k, () => route({ typed: true, auto: false, ...look })])) };
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await make(scenes);
