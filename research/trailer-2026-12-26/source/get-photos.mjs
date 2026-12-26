// Download the trailer's photos: Unsplash pictures through picsum.photos, by the ids in
// sets.json, cropped to a mix of shapes. Writes photos/<set>-<id>.jpg and photos.json,
// which names the photographer, page and licence of every one.
//   node research/trailer-2026-12-26/source/get-photos.mjs
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url));
mkdirSync(join(HERE, 'photos'), { recursive: true });
const sets = JSON.parse(readFileSync(join(HERE, 'sets.json')));
const list = [];
for (let p = 1; p <= 10; p++) list.push(...await (await fetch(`https://picsum.photos/v2/list?page=${p}&limit=100`)).json());
const by = new Map(list.map(x => [+x.id, x]));
const SHAPES = [[1200, 800], [900, 1200], [1200, 900], [1000, 1000], [1200, 675], [800, 1200]];
const jobs = Object.entries(sets).flatMap(([set, ids]) => ids.map((id, i) => ({ set, id, i })));
const out = {};
await Promise.all(Array.from({ length: 12 }, async () => {
  for (let j; (j = jobs.shift());) {
    const x = by.get(j.id), name = `${j.set}-${j.id}.jpg`, to = join(HERE, 'photos', name);
    if (!x) { console.log('not listed', j.id); continue; }
    const [w, h] = SHAPES[(j.i + j.id) % SHAPES.length];
    if (!existsSync(to)) {
      const r = await fetch(`https://picsum.photos/id/${j.id}/${w}/${h}.jpg`);
      if (!r.ok) { console.log('failed', name, r.status); continue; }
      writeFileSync(to, Buffer.from(await r.arrayBuffer()));
    }
    out[name] = { photographer: x.author, page: x.url, from: `https://picsum.photos/id/${j.id}`, licence: 'Unsplash License (free commercial use, no attribution needed)', w, h };
  }
}));
writeFileSync(join(HERE, 'photos.json'), JSON.stringify(Object.fromEntries(Object.entries(out).sort()), null, 1) + '\n');
console.log(Object.keys(out).length, 'photos');
