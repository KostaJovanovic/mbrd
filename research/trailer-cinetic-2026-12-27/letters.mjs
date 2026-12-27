// The name in the app's Collage letters, made by its own /collage page as tools/gen-splash.mjs makes
// the loading screen's: six pictures, no two in a row of the same things. Writes source/made/mbrd-<n>.webp.
//   node research/trailer-cinetic-2026-12-27/letters.mjs

import { join } from 'node:path';
import { deal, seeded } from '../../web/assets/js/ui/collage-pack.ts';
import { HERE, done, open, sharp } from './film.mjs';

const kinds = seed => deal(['flowers', 'autumn', 'stones', 'everything'], 4, seeded(seed));
const other = (a, b) => kinds(a).every((k, i) => k !== kinds(b)[i]);
const seeds = [1];
for (let seed = 2; seeds.length < 6; seed++) if (other(seed, seeds.at(-1)) && (seeds.length < 5 || other(seed, seeds[0]))) seeds.push(seed);
for (const [n, seed] of seeds.entries()) {
  const s = await open('/collage.html', { prefs: { 'mbrd.collage': JSON.stringify({ word: 'mbrd', seed, kind: 'mixed', paper: 'none', scraps: false, size: 40, weight: 700 }) } });
  await s.until(() => { const c = document.querySelectorAll('#collage-mount canvas'); return c.length === 2 && !document.getElementById('collage-save').disabled; });
  await s.settle(60, 10);
  const png = await s.page.evaluate(() => document.querySelector('#collage-mount canvas').toDataURL());
  await sharp(Buffer.from(png.split(',')[1], 'base64')).resize({ width: 1980 }).webp({ quality: 92 }).toFile(join(HERE, 'source', 'made', `mbrd-${n}.webp`));
  await s.close();
}
done();
console.log('letters:', seeds.join(' '));
process.exit(0);
