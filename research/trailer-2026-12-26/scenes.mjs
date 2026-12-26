// What is on each demo board. boards.mjs packs these; shots.mjs opens and films them.
//   node research/trailer-2026-12-26/scenes.mjs     writes boards/*.mbrd

import { pathToFileURL } from 'node:url';
import { CUTS, make, at, clip, cutout, fence, hues, laid, note, photo, photos, reseed, rnd, sets, shape, shuffled, sticker, swatch, title, tune, words } from './boards.mjs';

/** Every pair of neighbours in a list. */
const chain = items => items.slice(1).map((it, i) => [items[i].id, it.id]);
const mixed = (n, from = 0) => { const all = Object.entries(sets).filter(([set]) => set !== 'more').flatMap(([set, ids]) => ids.map(id => [set, id])); reseed(77); return shuffled(all).slice(from, from + n).map(([s, id]) => photo(s, id)); };

/** One calm board with room for a note, colours, a clip and a tune (shot 2). The last six are what lands. */
function summer() {
  reseed(5);
  const w = 240, items = [
    title('Slow summer', -552, 296, w, 96),
    at(photo('travel', 947), -552, 120, 0, w), at(photo('flowers', 106), -552, -138, 0, w), at(photo('sea', 609), -552, -330, 0, w),
    at(photo('home', 1068), -288, 260, 0, w), at(photo('warm', 855), -288, -232, 0, w),
    at(photo('sea', 124), 240, -280, 0, w), at(photo('travel', 257), -24, -362, 0, w), at(photo('home', 429), 504, 220, 0, w), at(photo('green', 844), 504, -30, 0, w), at(photo('dusk', 867), 504, -270, 0, w),
  ];
  const lands = [
    at(note('# Breakfast outside\nbread, butter,\nthe good cups', 2, w, 226), -288, 20),
    at(clip('lavender', 504), 108, 150), at(tune('Porch tune', w), -24, -88),
    at(swatch('#e8b423', 74, 96), 157, -58), at(swatch('#4f7fa8', 74, 96), 240, -58), at(swatch('#7d9b57', 74, 96), 323, -58),
  ];
  return { name: 'Slow summer', items: [...items, ...lands], view: { x: -24, y: 0, zoom: 0.92 } };
}

/** Cards standing apart, to be joined (shot 3). */
function trip() {
  reseed(9);
  const c = [
    at(note('# Day one\nthe night train,\nwindow seat', 1, 220, 180), -520, 170), at(photo('travel', 193), -160, 190, 0, 280), at(photo('travel', 308), 190, 60, 0, 270),
    at(note('# Day two\nstairs, then\nmore stairs', 4, 220, 180), 510, 210), at(photo('travel', 397), 540, -140, 0, 290), at(photo('sea', 211), 160, -230, 0, 280),
    at(photo('travel', 164), -220, -150, 0, 270), at(note('# Bring\none bag, a book,\nno plans', 3, 220, 180), -560, -160),
  ];
  return { name: 'The long way south', items: c, view: { x: 0, y: 10, zoom: 0.95 } };
}

/** A heap (shot 4). */
function pile() {
  reseed(31);
  const items = [...mixed(58, 20), note('# Too many\nand I like\nall of them', 1), note('Which one is\nthe cover?', 2), note('# Keep\nthe blue ones', 4), swatch('#e8b423'), swatch('#cf5b3c'), swatch('#2f6d8a')];
  // One width, so that Arrange can close the gaps.
  for (const it of items) { if (it.type !== 'swatch') it.h = Math.round(it.h * 224 / it.w); it.w = 224; }
  // The notes lie under the photos: one on top would stick to its photo and go where that goes.
  const heap = shuffled(items);
  heap.sort((a, b) => (a.type === 'note' ? 0 : 1) - (b.type === 'note' ? 0 : 1));
  heap.forEach((it, n) => { const i = it.type === 'note' ? 58 + n * 2 : n - 2, a = i * 2.4, r = 62 * Math.sqrt(i) + rnd() * 70; at(it, Math.round(Math.cos(a) * r * 1.5), Math.round(Math.sin(a) * r * 0.8)); });
  return { name: 'Everything so far', items: heap, view: { x: 0, y: 0, zoom: 0.62 }, settings: { spacing: 20 } };
}

/** A Softish board that takes its colours from its photos: three sets in the same seven places, of which one is out at a time (shot 5). */
function colours() {
  reseed(3);
  const spots = [[-400, 60], [-135, 90], [135, 80], [400, 55], [-300, -225], [0, -215], [300, -230]];
  const lay = (set, list) => list.map((id, i) => { const p = at(photo(set, id, 230), ...spots[i]); const k = 270 / p.h; if (k < 1) { p.w = Math.round(p.w * k); p.h = 270; } return p; });
  const items = [title('Next room', 0, 335, 380, 110), at(note('# Try\nthe sea, the desert,\nthe greenhouse', 1, 200, 160), -520, 315), at(note('# Colours\nfrom the photos', 2, 200, 160), 520, 315),
    ...lay('sea', [875, 881, 1041, 49, 913, 909, 1015]), ...lay('warm', [564, 525, 829, 1016, 902, 184, 924]), ...lay('green', [631, 940, 704, 844, 958, 530, 803])];
  return { name: 'Next room', whimsy: 0, auto: true, items, view: { x: 0, y: 0, zoom: 0.8 } };
}

/** A full board in the app's own Spiral, wound out from its name past the edges of the screen (shot 1). */
function full() {
  reseed(1234);
  const pool = shuffled(Object.entries(sets).filter(([k]) => !['more', 'arch', 'night', 'snow'].includes(k)).flatMap(([k, ids]) => ids.map(id => [k, id])));
  // Of many orders of the photos, the one whose spiral covers most of the screen. What falls outside it is left out.
  const W = 640 / 0.46, H = 360 / 0.46, seen = it => Math.abs(it.x) < W + it.w / 2 && Math.abs(it.y) < H + it.h / 2;
  const cover = it => Math.max(0, Math.min(W, it.x + it.w / 2) - Math.max(-W, it.x - it.w / 2)) * Math.max(0, Math.min(H, it.y + it.h / 2) - Math.max(-H, it.y - it.h / 2));
  let items = [], best = 0;
  for (let i = 0; i < 300; i++) {
    const all = laid([title('Slow summer', 0, 0, 256, 150), ...shuffled(pool).slice(0, 120).map(([k, id]) => photo(k, id, 236))], 'spiral', { x: 0, y: 0 }, 7), much = all.reduce((sum, it) => sum + cover(it), 0);
    if (much > best) [items, best] = [all.filter(seen), much];
  }
  console.log(`full: ${items.length} cards cover ${Math.round(best / W / H * 25)}%`);
  return { name: 'Slow summer', auto: true, items, arrangement: 'spiral', view: { x: 0, y: 0, zoom: 0.46 }, settings: { spacing: 7 } };
}

/** A Softish board that is full already, for the dark switch (shot 5). */
function garden() {
  reseed(15);
  const items = laid([...photos('flowers', 11, 230), ...photos('green', 7, 230), note('# May\npeonies first', 1), note('# Ask\nabout the ferns', 3)], 'masonry', { x: 170, y: 0 }, 26, { wide: 230, width: 1300 });
  return { name: 'Garden', whimsy: 0, palette: 'tearose', items, view: { x: -90, y: 0, zoom: 0.62 } };
}

/** The app's cut-outs in the order of the rainbow, wound in a spiral. */
function herbarium() {
  const items = CUTS.map((n, i) => { const it = cutout(n, 190), a = i * 0.43 + 0.6, r = 215 + i * 14.5; return at(it, Math.round(Math.cos(a) * r * 1.42), Math.round(-Math.sin(a) * r * 0.86), 0); });
  return { name: 'Pressed flowers', items: [title('Pressed', 0, 0, 260, 120), ...items], view: { x: 0, y: 0, zoom: 0.5 }, settings: { grid: false } };
}

/** Black and white, on the grid. */
function concrete() {
  reseed(8);
  const cells = photos('arch', 23, 256).map((p, i) => { [p.w, p.h] = p.w > p.h * 1.2 ? [384, 256] : p.h > p.w * 1.2 ? [256, 384] : [256, 256]; return p; });
  // Set by hand on the 64 grid, edge to edge: columns 256 or 384 wide.
  const items = [], tall = [0, 0, 0, 0, 0, 0, 0], across = [256, 384, 256, 256, 384, 256, 256];
  [...cells, ...['#0b0b0b', '#e4002b', '#b9bdc1', '#5b5f63', '#f4c400'].map(c => swatch(c))].forEach(p => {
    const c = tall.indexOf(Math.min(...tall)), h = p.type === 'swatch' ? 128 : p.h;
    items.push(Object.assign(p, { w: across[c], h, x: across.slice(0, c).reduce((a, b) => a + b, 0) + across[c] / 2 - 1024, y: 704 - tall[c] - h / 2 }));
    tall[c] += h;
  });
  return { name: 'Concrete', whimsy: 2, items, view: { x: 0, y: 0, zoom: 0.6 } };
}

/** Pots and shapes to turn. */
function shapes() {
  const s = ['Vase', 'Knot', 'Lamp', 'Shell', 'Jug', 'Hills'].map((n, i) => at(shape(n, 330), (i % 3 - 1) * 360, i < 3 ? 185 : -185));
  return { name: 'Shapes', items: s, view: { x: 0, y: 0, zoom: 0.92 }, palette: 'neutral' };
}

const board = (name, make, spec) => () => { reseed(21); return { name, items: make(), ...spec }; };
const night = board('After dark', () => laid([...photos('night', 11, 260), ...photos('dusk', 8, 260), sticker('s-moon', 120)], 'masonry', { x: 0, y: 0 }, 24, { wide: 260, width: 1450 }), { dark: true, palette: 'orca', view: { x: 0, y: 0, zoom: 0.62 } });
const kitchen = board('Sunday lunch', () => laid([...photos('home', 25, 225), note('# Lunch\nsoup, bread,\nsomething green', 1), note('# Buy\nlemons\nhoney\nfigs', 3), note('Six chairs.\nWe need eight.', 2)], 'spiral', { x: 0, y: 0 }, 20), { palette: 'papyrus', whimsy: 0, view: { x: 0, y: 0, zoom: 0.62 } });
const zoo = board('Neighbours', () => laid([...photos('animals', 13, 260), sticker('s-heart', 130), sticker('s-star', 120), note('# This one\nis called Ruth', 2)], 'grid', { x: 0, y: 0 }, 22), { palette: 'absinthe', view: { x: 0, y: 0, zoom: 0.72 } });
const paint = board('Paint', () => {
  const out = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 15; x++) out.push(at(swatch(hsl(x * 24, 72 - y * 4, 86 - y * 9.2), 128, 128), (x - 7) * 128, (3.5 - y) * 128));
  return out;
}, { whimsy: 2, view: { x: 0, y: 0, zoom: 0.72 } });
const south = board('South', () => laid([...photos('warm', 23, 240), ...photos('travel', 9, 240)], 'spiral', { x: 0, y: 0 }, 18), { palette: 'papyrus', view: { x: 0, y: 0, zoom: 0.6 } });
const water = board('Water', () => laid([...photos('sea', 26, 240), at(clip('jelly', 480), 0, 0)], 'masonry', { x: 0, y: 0 }, 26, { wide: 240, width: 1900 }), { palette: 'orca', whimsy: 0, view: { x: 0, y: 0, zoom: 0.62 } });
function story() {
  reseed(4);
  const items = [], joins = [];
  [['One', 'snow'], ['Two', 'travel'], ['Three', 'dusk']].forEach(([name, set], r) => {
    const y = (1 - r) * 300, row = photos(set, 5, 200).map((p, i) => at(p, -600 + i * 300, y, 0, 230));
    row.forEach(p => { const k = Math.min(1, 200 / p.h); p.w = Math.round(p.w * k); p.h = Math.round(p.h * k); });
    items.push(fence(name, 0, y, 1560, 270, r + 1), ...row);
    joins.push(...chain(row));
  });
  return { name: 'Short film', items, joins, view: { x: 0, y: 0, zoom: 0.72 } };
}

/** The finished board of shot 8: every photo there is, in close columns by colour, light at the top. */
async function everything() {
  reseed(42);
  const wide = 330, gap = 26, columns = 34;
  const all = Object.entries(sets).flatMap(([set, ids]) => ids.map(id => photo(set, id)));
  const others = [...CUTS.map(n => cutout(n, 300)), ...['Vase', 'Knot', 'Shell', 'Jug', 'Lamp'].map(n => shape(n)),
    ...Array.from({ length: 48 }, (_, i) => swatch(hsl(i * 7.5, 62, 36 + (i % 4) * 13), 330, 190))];
  const seen = await hues(others.filter(o => o.file && o.type === 'image')), tones = await hues(all);
  // Greys go to the left of the reds, so that the whole reads as one rainbow.
  const place = ({ h, s, v }) => (s < 0.13 ? -60 + v * 40 : (h + 20) % 360);
  const list = [...tones, ...seen, ...others.filter(o => o.type === 'swatch').map((it, i) => ({ it, h: i * 7.5, s: 1, v: (i % 4) / 4 })),
    ...others.filter(o => o.type === 'model').map((it, i) => ({ it, h: 40 + i * 60, s: 1, v: 0.5 }))].sort((a, b) => place(a) - place(b));
  for (const { it } of list) { if (it.type !== 'swatch') it.h = Math.round(it.h * wide / it.w); it.w = wide; }
  // As many cards to a column as make every column about as tall.
  const each = list.reduce((sum, { it }) => sum + it.h + gap, 0) / columns, items = [];
  let c = 0, col = [];
  const flush = () => {
    const high = col.reduce((sum, { it }) => sum + it.h + gap, -gap);
    let y = high / 2;
    for (const { it } of col.sort((a, b) => b.v - a.v)) { items.push(at(it, Math.round((c - (columns - 1) / 2) * (wide + gap)), Math.round(y - it.h / 2))); y -= it.h + gap; }
    c++; col = [];
  };
  let sum = 0;
  for (const one of list) { col.push(one); sum += one.it.h + gap; if (sum >= each * (c + 1) && c < columns - 1) flush(); }
  flush();
  // The words of the screen before take the place of the wide photo nearest the middle.
  const { it: old } = tones.filter(({ it }) => it.w > it.h * 1.3).sort((a, b) => Math.hypot(a.it.x, a.it.y) - Math.hypot(b.it.x, b.it.y))[0], sign = words(wide), more = (sign.h - old.h) / 2;
  for (const it of items) if (it.x === old.x && it !== old) it.y += Math.sign(it.y - old.y) * more;
  items[items.indexOf(old)] = at(sign, old.x, old.y);
  return { name: 'Everything', items, view: { x: 0, y: 0, zoom: 0.1 } };
}

function hsl(h, s, l) {
  const f = n => { const k = (n + h / 30) % 12, a = s / 100 * Math.min(l / 100, 1 - l / 100); return Math.round(255 * (l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); };
  return `#${f(0)}${f(8)}${f(4)}`;
}

const scenes = {
  summer, trip, pile, full,
  colours,
  garden, herbarium, concrete, shapes, night, kitchen, zoo, paint, south, water, story, everything,
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await make(scenes);
export default scenes;
