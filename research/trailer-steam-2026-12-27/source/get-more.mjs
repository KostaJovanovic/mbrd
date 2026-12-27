// Download what this film adds: the museum sofas (CC0, Wikimedia Commons) and the landscapes that fill the
// whole frame, large (Unsplash through picsum.photos). Writes sofas/, wide/ and more.json with every page and licence.
//   node research/trailer-steam-2026-12-27/source/get-more.mjs
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
for (const d of ['sofas', 'wide']) mkdirSync(join(HERE, d), { recursive: true });
const agent = { headers: { 'user-agent': 'trailer-research/1.0' } };

/** Commons titles, by our own short names. */
const SOFAS = {
  blue: 'Sofa (part of a set) MET DP110975.jpg', royal: 'Sofa (part of a set) MET DT8613.jpg', orange: 'Sofa MET ADA3129.jpg', green: 'Sofa MET DP105064.jpg',
  magenta: 'Sofa MET DP221862.jpg', black: 'Sofa MET DP254170.jpg', moss: 'Sofa MET DP324567.jpg', yellow: 'Sofa MET DT4501.jpg', red: 'Sofa MET RRP Couch Ret.jpg',
  gold: 'Sofa-saam 1929.8.401.jpg', pink: 'Sofa-saam 1970.301.jpg', rose: 'Sofa MET CT 33361.jpg', mint: 'Sofa MET 49N 242AR5.jpg',
};

const out = {};
for (const [name, title] of Object.entries(SOFAS)) {
  const api = new URL('https://commons.wikimedia.org/w/api.php');
  api.search = new URLSearchParams({ action: 'query', format: 'json', titles: `File:${title}`, prop: 'imageinfo', iiprop: 'url|extmetadata', iiurlwidth: '1280' });
  const info = Object.values((await (await fetch(api, agent)).json()).query.pages)[0].imageinfo?.[0];
  if (!info) throw new Error(`not on Commons: ${title}`);
  const licence = info.extmetadata.LicenseShortName.value;
  if (licence !== 'CC0') throw new Error(`${title}: ${licence}`);
  const to = join(HERE, 'sofas', `${name}.jpg`);
  if (!existsSync(to)) {
    const r = await fetch(info.thumburl, agent);
    if (!r.ok) throw new Error(`${title}: ${r.status}`);
    writeFileSync(to, Buffer.from(await r.arrayBuffer()));
  }
  // Commons asks for few requests at a time.
  await new Promise(ok => setTimeout(ok, 4000));
  out[`sofas/${name}.jpg`] = { title, page: info.descriptionurl, licence };
}

const WIDE = { fjord: 1015, peak: 327, desert: 829, ocean: 1041, forest: 666, stars: 537, storm: 1019 };
for (const [name, id] of Object.entries(WIDE)) {
  const info = await (await fetch(`https://picsum.photos/id/${id}/info`, agent)).json();
  const to = join(HERE, 'wide', `${name}.jpg`);
  if (!existsSync(to)) writeFileSync(to, Buffer.from(await (await fetch(`https://picsum.photos/id/${id}/2400/1350.jpg`, agent)).arrayBuffer()));
  out[`wide/${name}.jpg`] = { photographer: info.author, page: info.url, licence: 'Unsplash License (free commercial use, no attribution needed)', original: `${info.width}x${info.height}` };
}
writeFileSync(join(HERE, 'more.json'), JSON.stringify(out, null, 1) + '\n');
console.log(Object.keys(out).length, 'pictures');
