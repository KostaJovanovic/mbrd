// What is on each demo board. boards.mjs packs these; shots.mjs opens and films them.
//   node research/trailer-steam-2026-12-27/scenes.mjs [name ...]     writes boards/*.mbrd and credits.json

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CUTS, at, blue, blues, clip, cropped, cutout, door, fence, hero, laid, make, note, photo, photos, reseed, rnd, sets, shape, shuffled, sofa, sticker, swatch, tune, used, wide } from './boards.mjs';
import { HERE, sharp } from './film.mjs';

/** Every pair of neighbours in a list. */
const chain = items => items.slice(1).map((it, i) => [items[i].id, it.id]);
/** Cards one under another, each `w` wide, `top` being the upper edge of the first. */
const column = (x, top, w, list, gap = 18) => list.map(it => { if (it.type !== 'note' && it.type !== 'swatch') { it.h = Math.round(it.h * w / it.w); it.w = w; } at(it, x, Math.round(top - it.h / 2)); top -= it.h + gap; return it; });
const named = (it, name) => Object.assign(it, { name });

/** The photo the film opens on and comes back to: twice as wide as it is high, on every board it is on. */
const FJORD = [300, 147];
/** What the quest is: the photo, and the note under it. */
const quest = async () => [at(await wide('fjord', ...FJORD, 'Fjord'), 0, 0), at(hero(['This blue.', 'But a sofa.'], 1, 200, 92), 0, -138)];

/** The living room: the quest in the middle, and everything gathered for it round about. */
async function living() {
  reseed(5);
  const start = await quest();
  const items = [...start,
    ...column(-262, 250, 190, [named(photo('home', 625), 'Dining end'), await sofa('orange', 190, 0, 'Marmalade'), note('# Light\nmorning, from\nthe left', 3, 190, 116), named(photo('home', 305), 'By the window')]),
    ...column(262, 250, 190, [await sofa('green', 190, 0, 'The Vicar'), shape('Lamp', 190), named(photo('home', 834), 'Three frames'), named(photo('home', 163), 'Outside corner')]),
    ...column(-474, 300, 200, [named(photo('home', 1059), 'Shelf'), swatch('#2f6fa8', 200, 100), await sofa('red', 200, 0, 'Big Red'), named(photo('green', 530), 'Something green'), await sofa('pink', 200, 0, 'Peaches')]),
    ...column(474, 300, 200, [named(photo('home', 42), 'The long table'), await sofa('yellow', 200, 0, 'Custard'), tune('Sunday record', 200), named(photo('warm', 210), 'That wall'), named(photo('objects', 39), 'Records')]),
    ...column(-690, 260, 200, [await sofa('royal', 200, 0, 'The Admiral'), named(photo('arch', 954), 'Stairs'), named(photo('travel', 946), 'Green door'), swatch('#e0702c', 200, 90)]),
    ...column(690, 260, 200, [named(photo('sea', 1041), 'Swell'), named(photo('home', 1068), 'Blue wall'), await sofa('gold', 200, 0, 'The Baron'), named(photo('flowers', 106), 'Fabric?')]),
    ...column(0, 236, 230, [clip('lavender', 230)]),
    at(swatch('#1f4f86', 92, 96), -104, -262), at(swatch('#3f7fc0', 92, 96), 0, -262), at(swatch('#8fb9e0', 92, 96), 104, -262),
  ];
  return { name: 'Living room', items, view: { x: 0, y: 0, zoom: 0.7 } };
}

/** The same quest with nothing gathered yet. The files are dropped on it. */
const bare = async () => ({ name: 'Living room', items: await quest(), view: { x: 0, y: -40, zoom: 0.9 } });

/** Eight sofas to choose from. */
async function fighters() {
  const roster = [['red', 'Big Red'], ['yellow', 'Custard'], ['green', 'The Vicar'], ['magenta', 'The Aunt'], ['orange', 'Marmalade'], ['black', 'Midnight'], ['pink', 'Peaches'], ['blue', 'The Duke']];
  const items = [];
  for (const [i, [file, name]] of roster.entries()) items.push(at(await sofa(file, 208, 150, name), (i % 4 - 1.5) * 226, i < 4 ? 92 : -106));
  return { name: 'The candidates', items, whimsy: 0, palette: 'neutral', dark: true, view: { x: 0, y: 0, zoom: 1 } };
}

/** The chosen one, in three dimensions. */
const champion = () => ({ name: 'The champion', items: [at(shape('Sofa', 480), 0, 0)], dark: true, whimsy: 0, view: { x: 0, y: 0, zoom: 1 } });

/** Cards standing apart, to be joined. */
async function allies() {
  reseed(9);
  // Twelve about the sofa, so that every line there is runs past it or to it.
  const c = [
    at(await sofa('blue', 250, 0, 'The Duke'), 0, -6), at(shape('Lamp', 150), 300, 110), at(note('# Rug\nsomething warm', 1, 180, 100), 296, -60),
    at(named(photo('home', 834), 'Three frames'), -10, 158, 0, 190), at(named(photo('home', 1068), 'Blue wall'), -272, 126, 0, 180), at(named(photo('home', 305), 'By the window'), -270, -84, 0, 120),
    at(named(photo('warm', 1032), 'Wool?'), 110, -186, 0, 118), at(swatch('#e0702c', 110, 92), -110, -188), at(named(photo('home', 1059), 'Shelf'), -446, 60, 0, 130), at(swatch('#2f6fa8', 110, 92), -440, -110), at(named(photo('home', 42), 'The long table'), 448, 40, 0, 130), at(named(photo('objects', 39), 'Records'), 440, -120, 0, 130),
  ];
  return { name: 'The living room', items: c, whimsy: 0, palette: 'tearose', dark: true, view: { x: 0, y: 10, zoom: 0.95 } };
}

/** Boards inside boards: the house, a room of it, a shelf in that, and the cup on it. */
async function worlds() {
  reseed(12);
  const ring = async (list, child, name, spec) => {
    const w = 176, spots = [[-390, 166], [-195, 166], [0, 166], [195, 166], [390, 166], [-390, 0], [-195, 0], [195, 0], [390, 0], [-390, -166], [-195, -166], [0, -166], [195, -166], [390, -166]];
    const items = list.map((it, i) => at(cropped(it, w, 140), ...spots[i]));
    if (child) items.push(at(door(child, name, 176, 140), 0, 0));
    return { ...spec, items };
  };
  const p = (set, ...ids) => ids.map(id => photo(set, id));
  const sofas = []; for (const n of ['orange', 'green', 'royal', 'yellow']) sofas.push(await sofa(n, 176));
  const top = await ring([...sofas, ...p('home', 625, 834, 1059, 42, 1068, 305), ...p('arch', 954), ...p('travel', 946), ...p('warm', 210), ...p('objects', 39)], 'kitchen', 'Kitchen', { name: 'Home' });
  const inside = {
    kitchen: await ring([...p('home', 431, 755, 1060, 999, 835, 429, 225, 292, 312, 488, 1080, 889, 766, 163)], 'garden', 'Garden', { name: 'Kitchen', palette: 'papyrus', whimsy: 0, ownLook: true }),
    garden: await ring([...p('green', 400, 530, 631, 704, 844, 940, 958, 189), ...p('flowers', 152, 360, 696, 976, 106, 698)], 'sea', 'Holiday', { name: 'Garden', palette: 'absinthe', whimsy: 0, ownLook: true }),
    sea: await ring([...p('sea', 49, 124, 716, 846, 853, 870, 871, 875, 881, 909, 913, 1015, 1069, 1050)], null, '', { name: 'Holiday', palette: 'orca', whimsy: 0, ownLook: true }),
  };
  inside.sea.items.push(at(cropped(photo('sea', 581), 176, 140), 0, 0));
  return { ...top, inside, view: { x: 0, y: 0, zoom: 1 } };
}

// The biomes, and the boards that flash past.
const board = (name, make, spec) => () => { reseed(21); return { name, items: make(), ...spec }; };
const forest = board('The woods', () => laid([...photos('green', 21, 230), ...[15, 28, 70, 81, 190, 229, 324, 471, 518, 543, 560, 568].map(i => photo('more', i, 230))], 'masonry', { x: 0, y: 0 }, 22, { wide: 220, width: 1700 }), { palette: 'absinthe', whimsy: 0 });
const desert = board('The desert', () => laid([...[59, 167, 184, 261, 564, 525, 553, 796, 829, 902, 924, 943, 1016, 1032, 855, 210, 546, 110, 112, 791, 247].map(i => photo('warm', i, 230)), ...[141, 170, 185, 196, 222, 270, 344, 413, 544, 92, 109].map(i => photo('more', i, 230))], 'masonry', { x: 0, y: 0 }, 22, { wide: 220, width: 1700 }), { palette: 'papyrus', whimsy: 0 });
const ocean = board('The deep', () => laid([...photos('sea', 25, 230), clip('jelly', 460)], 'masonry', { x: 0, y: 0 }, 22, { wide: 220, width: 1700 }), { palette: 'orca', whimsy: 0 });
const night = board('After dark', () => laid([...photos('night', 12, 230), ...photos('dusk', 9, 230), ...[120, 149, 232, 351, 352, 391, 220, 242].map(i => photo('more', i, 230))], 'masonry', { x: 0, y: 0 }, 22, { wide: 220, width: 1700 }), { palette: 'orca', dark: true });
const snow = board('The north', () => laid([...photos('snow', 12, 230), ...[121, 235, 327, 377, 443, 465, 558, 559, 572, 296, 231, 256].filter(i => i !== 256).map(i => photo('more', i, 230))], 'masonry', { x: 0, y: 0 }, 22, { wide: 220, width: 1700 }));
function concrete() {
  reseed(8);
  const cells = photos('arch', 23, 256).map(p => { [p.w, p.h] = p.w > p.h * 1.2 ? [384, 256] : p.h > p.w * 1.2 ? [256, 384] : [256, 256]; return p; });
  const items = [], tall = [0, 0, 0, 0, 0, 0, 0], across = [256, 384, 256, 256, 384, 256, 256];
  [...cells, ...['#0b0b0b', '#e4002b', '#b9bdc1', '#5b5f63', '#f4c400'].map(c => swatch(c))].forEach(p => {
    const c = tall.indexOf(Math.min(...tall)), h = p.type === 'swatch' ? 128 : p.h;
    items.push(Object.assign(p, { w: across[c], h, x: across.slice(0, c).reduce((a, b) => a + b, 0) + across[c] / 2 - 1024, y: 704 - tall[c] - h / 2 }));
    tall[c] += h;
  });
  return { name: 'The city', whimsy: 2, items };
}
function herbarium() {
  const items = CUTS.map((n, i) => { const a = i * 0.43 + 0.6, r = 60 + i * 15; return at(cutout(n, 170), Math.round(Math.cos(a) * r * 1.42), Math.round(-Math.sin(a) * r * 0.86)); });
  return { name: 'The meadow', items, settings: { grid: false } };
}
const paint = board('Paint', () => {
  const out = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 15; x++) out.push(at(swatch(hsl(x * 24, 72 - y * 4, 86 - y * 9.2), 128, 128), (x - 7) * 128, (3.5 - y) * 128));
  return out;
}, { whimsy: 2 });
const beasts = board('The locals', () => laid(photos('animals', 13, 260), 'grid', { x: 0, y: 0 }, 20), { palette: 'papyrus' });
const heap = board('Everything', () => {
  const items = shuffled([...photos('home', 25, 200), ...photos('objects', 13, 200), ...photos('arch', 20, 200)]);
  items.forEach((it, i) => { it.h = Math.round(it.h * 200 / it.w); it.w = 200; const a = i * 2.4, r = 60 * Math.sqrt(i); at(it, Math.round(Math.cos(a) * r * 1.5 + rnd() * 50), Math.round(Math.sin(a) * r * 0.8 + rnd() * 50)); });
  return items;
}, { settings: { spacing: 14 } });

/**
 * The last boss: a sofa out of cards, on a grid of 220. A letter is a part of it: b the back, s the seat,
 * a an arm, u the base, l a leg, p the pillow, and B and U the folds between the cushions. The fjord takes two of the seat's places.
 */
const SOFA = [
  '......bbbbbbbbbbbbbbbbbbbbbb......',
  '.....bbbbbbbBBbbbbbbBBbbbbbbb.....',
  '.....bbbbbbbBBbbbbbbBBbbbbbbb.....',
  '.aaa.bbbbbbbBBbbbbbbBBbbbbbbb.aaa.',
  'aaaaabbpppbbBBbbbbbbBBbbbbbbbaaaaa',
  'aaaaabppppbbBBbbbbbbBBbbbbbbbaaaaa',
  'aaaaabpppppbBBbbbbbbBBbbbbbbbaaaaa',
  'aaaaasppppssUUssssssUUsssssssaaaaa',
  'aaaaassppsssUUssssssUUsssssssaaaaa',
  'aaaaaUUUUUUUUUUUUUUUUUUUUUUUUaaaaa',
  'aaaaauuuuuuuuuuuuuuuuuuuuuuuuaaaaa',
  'aaaaauuuuuuuuuuuuuuuuuuuuuuuuaaaaa',
  '..ll..........................ll..',
  '..ll..........................ll..',
];
const PITCH = 220, SIDE = 206;
export const cell = (c, r) => ({ x: (c - (SOFA[0].length - 1) / 2) * PITCH, y: ((SOFA.length - 1) / 2 - r) * PITCH });
/** Where the fjord lies in it: this place and the next. */
const HOME = [16, 8];
async function boss() {
  reseed(3);
  // What colour each part wants to be, and light at the top of it, dark at the foot.
  const WANT = { b: [74, 128, 186], s: [138, 186, 224], a: [40, 84, 136], B: [38, 76, 122], U: [30, 58, 98], u: [26, 50, 86], l: [104, 66, 40], p: [226, 120, 40] };
  const all = Object.entries(sets).flatMap(([set, ids]) => ids.map(id => [set, id])).filter(([, id]) => ![1015, 1069].includes(id));
  const pool = await Promise.all(all.map(async ([set, id]) => {
    const file = join(HERE, 'source', 'photos', `${set}-${id}.jpg`);
    const { data } = await sharp(file).resize(3, 3, { fit: 'cover' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const mean = [0, 1, 2].map(k => { let t = 0; for (let i = 0; i < 9; i++) t += data[i * 3 + k]; return t / 9; });
    return { set, id, mean, times: 0, last: [] };
  }));
  // Left out: a flag, a statue, brands and faces.
  for (const id of Object.keys(blues).filter(id => ![580, 818, 30, 45, 160, 96, 823, 778, 65, 815, 373, 464].includes(+id))) {
    const { data } = await sharp(join(HERE, 'source', 'blues', `${id}.jpg`)).resize(1, 1).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    pool.push({ set: null, id, mean: [...data], times: 0, last: [] });
  }
  const far = (a, b) => 2 * (a[0] - b[0]) ** 2 + 3 * (a[1] - b[1]) ** 2 + 2.4 * (a[2] - b[2]) ** 2;
  const places = [];
  SOFA.forEach((row, r) => [...row].forEach((k, c) => { if (k !== '.' && !(r === HOME[1] && (c === HOME[0] || c === HOME[0] + 1))) places.push({ k, c, r }); }));
  const items = [], counts = { photo: 0, swatch: 0 };
  for (const { k, c, r } of shuffled(places)) {
    const want = WANT[k].map(v => v * (1.06 - 0.02 * (r % 7)));
    let best = null, least = Infinity;
    for (const p of pool) {
      if (p.times >= 4 || p.last.some(([x, y]) => Math.hypot(x - c, y - r) < 6)) continue;
      const d = far(p.mean, want) * (1 + 0.35 * p.times);
      if (d < least) [best, least] = [p, d];
    }
    const { x, y } = cell(c, r);
    // Where no photo is near enough, a plain colour card stands in.
    if (!best || least > 9000) { const hex = `#${want.map(v => Math.round(Math.min(255, v * (0.9 + rnd() * 0.2))).toString(16).padStart(2, '0')).join('')}`; items.push(at(swatch(hex, SIDE, SIDE), x, y)); counts.swatch++; continue; }
    best.times++; best.last.push([c, r]);
    items.push(at(best.set ? cropped(photo(best.set, best.id), SIDE, SIDE) : blue(best.id, SIDE), x, y));
    counts.photo++;
  }
  const a = cell(...HOME);
  items.push(at(await wide('fjord', SIDE * 2 + (PITCH - SIDE), Math.round((SIDE * 2 + PITCH - SIDE) * FJORD[1] / FJORD[0]), 'Fjord'), a.x + PITCH / 2, a.y));
  const foot = cell(31, 13);
  items.push(at(hero(['Will it fit', 'through the door?'], 1, 300, 136), foot.x + 292, foot.y - 24));
  console.log(`boss: ${items.length} cards, ${counts.photo} photos of ${pool.filter(p => p.times).length} kinds, ${counts.swatch} colours`);
  return { name: 'The final boss', items, view: { x: 0, y: 0, zoom: 0.13 }, settings: { spacing: 14 } };
}

/** The last board: nothing on it but its flowers. The words come from shots.mjs. */
const end = () => ({ name: 'mbrd', items: [at(sticker('s-heart', 20), 0, 4000)], palette: 'orca', whimsy: 0, settings: { grid: false }, view: { x: 0, y: 0, zoom: 1 } });

function hsl(h, s, l) {
  const f = n => { const k = (n + h / 30) % 12, a = s / 100 * Math.min(l / 100, 1 - l / 100); return Math.round(255 * (l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))).toString(16).padStart(2, '0'); };
  return `#${f(0)}${f(8)}${f(4)}`;
}

const scenes = { living, bare, fighters, champion, allies, worlds, forest, desert, ocean, night, snow, concrete, herbarium, paint, beasts, heap, boss, end };
const wanted = process.argv.slice(2);
await make(Object.fromEntries(Object.entries(scenes).filter(([k]) => !wanted.length || wanted.includes(k))));
if (!wanted.length) {
  // Whose pictures these are: only the ones on the film's boards, and those shots.mjs drops on them while it films.
  const dropped = [...readFileSync(join(HERE, 'shots.mjs'), 'utf8').matchAll(/'(sofas|photos)', '([a-z]+(?:-\d+)?)'/g)].map(m => `${m[1]}/${m[2]}.jpg`);
  const files = new Set([...used(), ...dropped]), sizes = JSON.parse(readFileSync(join(HERE, 'source', 'photos.json'))), extra = JSON.parse(readFileSync(join(HERE, 'source', 'more.json'))), clips = JSON.parse(readFileSync(join(HERE, 'source', 'clips.json')));
  writeFileSync(join(HERE, 'credits.json'), JSON.stringify({
    sofas_and_landscapes: Object.fromEntries(Object.entries(extra).filter(([k]) => files.has(k))),
    photos: Object.fromEntries(Object.entries(sizes).filter(([k]) => files.has(`photos/${k}`)).map(([k, { photographer, page, licence }]) => [k, { photographer, page, licence }])),
    photos_in_the_giant_sofa: Object.fromEntries(Object.entries(blues).filter(([id]) => files.has(`blues/${id}.jpg`)).map(([id, { photographer, page, licence }]) => [`${id}.jpg`, { photographer, page, licence }])),
    clips: clips.filter(c => files.has(`clips/${c.name}.webm`)).map(({ name, page, licence }) => ({ name, page, licence })),
    made: "The 3D sofa, lamp and other shapes and the tune (boards.mjs), the pointer (film.mjs), the letters of the name (letters.mjs, with the app's own Collage page) and all of the film's sound (sound.py) are made by the scripts in this folder. The cut-out flowers and stones are the app's own wallpaper pictures.",
    fonts: 'Vollkorn, Geist and Fraunces, as the app ships them: SIL Open Font License, listed in .github/THIRD-PARTY.md.',
  }, null, 1) + '\n');
}
process.exit(0);
