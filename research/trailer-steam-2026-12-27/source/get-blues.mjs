// More photos for the giant sofa: goes through everything picsum.photos has that sets.json does not use, keeps the
// ones whose middle is blue or teal or a warm brown or orange, and writes blues/<id>.jpg and blues.json (page and licence of each).
//   node research/trailer-steam-2026-12-27/source/get-blues.mjs
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const sharp = createRequire(join(HERE, '..', '..', '..', 'desktop', 'package.json'))('sharp');
mkdirSync(join(HERE, 'blues'), { recursive: true });
const have = new Set(Object.values(JSON.parse(readFileSync(join(HERE, 'sets.json')))).flat());
const list = [];
for (let p = 1; p <= 10; p++) list.push(...await (await fetch(`https://picsum.photos/v2/list?page=${p}&limit=100`)).json());
const jobs = list.filter(x => !have.has(+x.id)), out = {};
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let x; (x = jobs.shift());) {
    const to = join(HERE, 'blues', `${x.id}.jpg`);
    const small = await fetch(`https://picsum.photos/id/${x.id}/60/60.jpg`);
    if (!small.ok) continue;
    const { data: [r, g, b] } = await sharp(Buffer.from(await small.arrayBuffer())).resize(1, 1).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    if (!(b > r + 14 && b > g - 8) && !(r > b + 60)) continue;
    if (!existsSync(to)) {
      const full = await fetch(`https://picsum.photos/id/${x.id}/500/500.jpg`);
      if (!full.ok) continue;
      writeFileSync(to, Buffer.from(await full.arrayBuffer()));
    }
    out[x.id] = { photographer: x.author, page: x.url, licence: 'Unsplash License (free commercial use, no attribution needed)', w: 500, h: 500 };
  }
}));
writeFileSync(join(HERE, 'blues.json'), JSON.stringify(out, null, 1) + '\n');
console.log(Object.keys(out).length, 'photos of', list.length);
