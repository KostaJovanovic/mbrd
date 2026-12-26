// Four thumbnails for YouTube, from the trailer's own photos and the app's Collage letters, to
// choose from. Writes thumbnails/<name>.jpg, 1280x720. Needs desktop/node_modules and scenes.mjs run once.
//   node research/trailer-2026-12-26/thumbnail.mjs [name ...]

import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { serve } from '../../tools/web-server.mjs';
import { CUTS, MADE, hues, photo, reseed, rnd, sets, shuffled } from './boards.mjs';
import { GPU, HERE, ROOT, pointerFile, sharp, shell } from './film.mjs';

const { chromium, firefox } = createRequire(join(ROOT, 'desktop', 'package.json'))('playwright');
const OUT = join(HERE, 'thumbnails'), WORD = join(MADE, 'thumb-word.png');
mkdirSync(OUT, { recursive: true });

/** "mbrd" in the app's Collage letters, made by its own page, as tools/gen-splash.mjs does. */
async function word() {
  const server = await serve(0), browser = await firefox.launch();
  const page = await browser.newPage();
  await page.addInitScript(r => localStorage.setItem('mbrd.collage', r), JSON.stringify({ word: 'mbrd', seed: 4, kind: 'flowers', paper: 'none', scraps: true, size: 40, weight: 700 }));
  await page.goto(`http://127.0.0.1:${server.address().port}/collage.html`);
  const done = await page.waitForFunction(() => { const all = document.querySelectorAll('#collage-mount canvas'); return all.length === 2 && all[0].toDataURL(); }, null, { timeout: 90_000 });
  // Backed with white, cut a little outside the letters like a sticker, or they are lost on photos.
  const flat = await sharp(Buffer.from((await done.jsonValue()).split(',')[1], 'base64')).trim().resize(1700).extend({ top: 40, bottom: 40, left: 40, right: 40, background: '#0000' }).png().toBuffer();
  const size = await sharp(flat).metadata();
  const grown = await sharp(await sharp(flat).extractChannel(3).blur(11).threshold(26).png().toBuffer()).blur(5).threshold(110).blur(1).extractChannel(0).raw().toBuffer();
  const back = await sharp({ create: { width: size.width, height: size.height, channels: 3, background: '#fff' } }).joinChannel(grown, { raw: { width: size.width, height: size.height, channels: 1 } }).png().toBuffer();
  await sharp(back).composite([{ input: flat }]).png().toFile(WORD);
  await browser.close();
  server.close();
}
if (!existsSync(WORD)) await word();
const { width, height } = await sharp(WORD).metadata();

const url = f => pathToFileURL(f).href;
const all = Object.entries(sets).filter(([k]) => k !== 'more').flatMap(([k, ids]) => ids.map(id => photo(k, id)));
const rainbow = (await hues([...all, ...sets.more.map(id => photo('more', id))])).filter(c => c.s > 0.3 && c.v > 0.3).sort((a, b) => (a.h + 20) % 360 - (b.h + 20) % 360).map(c => c.it);
/** A card by its middle, `w` wide, with any more CSS. */
const card = (it, x, y, w, more = '') => { const h = w * it.h / it.w; return `<img class="card" src="${url(it.file)}" style="left:${x - w / 2}px;top:${y - h / 2}px;width:${w}px;height:${h}px;${more}">`; };
const letters = (x, y, w, more = '') => `<img src="${url(WORD)}" style="left:${x - w / 2}px;top:${y - w * height / width / 2}px;width:${w}px;${more}">`;
/** Columns from edge to edge, `n` cards tall. */
function columns(list, x0, n, wide, gap, count, top) {
  const out = [];
  for (let c = 0, k = 0; c < count; c++) for (let y = top[c % top.length], i = 0; i < n; i++, k++) {
    const it = list[k % list.length], h = wide * it.h / it.w;
    out.push(card(it, x0 + c * (wide + gap) + wide / 2, y + h / 2, wide)); y += h + gap;
  }
  return out.join('');
}

const DESIGNS = {
  // The letters lie on a wall of photos that runs through the rainbow.
  async letters() {
    const wide = 262, gap = 16, count = 10, rows = 8, list = [];
    for (let c = 0; c < count; c++) for (let r = 0; r < rows; r++) list.push(rainbow[Math.floor((c + r / rows) / count * rainbow.length)]);
    return `<body class="board"><div class="wall">${columns(list, 0, rows, wide, gap, count, [-60, -210, -120, -270])}</div>${letters(960, 540, 1800, 'rotate:-6deg;filter:drop-shadow(0 16px 26px #000a)')}`;
  },
  // A heap on the left, the same cards in columns on the right, and the pointer between.
  async sorted() {
    reseed(5);
    const mixed = shuffled(all), heap = mixed.slice(0, 70).map(it => card(it, rnd() * 1080 - 90, rnd() * 1200 - 60, 300, `rotate:${rnd() * 70 - 35}deg`));
    const { arrow } = await pointers();
    return `<body class="board"><div class="half">${heap.join('')}</div><div class="tidy">${columns(Array.from({ length: 24 }, (_, i) => rainbow[Math.floor(i / 24 * rainbow.length)]), 14, 6, 226, 14, 4, [-60, -150, -20, -110])}</div>
      <b style="left:40px;top:690px;font-size:290px">Mess.</b><b style="right:36px;top:690px;font-size:290px">Sorted.</b>
      <img src="${arrow.src}" style="left:${930 - arrow.x * 420}px;top:${300 - arrow.y * 420}px;width:420px;filter:drop-shadow(0 10px 18px #0009)">`;
  },
  // A floor of photos without an end, and the letters over it.
  async endless() {
    const wide = 300, gap = 22, count = 30, rows = 18, list = [];
    for (let c = 0; c < count; c++) for (let r = 0; r < rows; r++) list.push(rainbow[Math.floor(Math.min(1, Math.max(0, (c - 9 + r / rows) / 12)) * (rainbow.length - 1))]);
    return `<body class="night"><div class="floor"><div>${columns(list, -count * (wide + gap) / 2, rows, wide, gap, count, [0, -120, -50, -170])}</div></div>
      <div class="far"></div>${letters(960, 400, 1720, 'filter:drop-shadow(0 26px 30px #000c)')}`;
  },
  // Everything flies out of the name.
  async burst() {
    reseed(9);
    const n = 64, golden = Math.PI * (3 - Math.sqrt(5)), mixed = shuffled(rainbow), parts = [];
    for (let i = 0; i < n; i++) {
      const p = (i + 2) / n, a = i * golden, r = 250 + 900 * p ** 0.75, x = 960 + Math.cos(a) * r * 1.15, y = 540 + Math.sin(a) * r * 0.72;
      const turn = `transform:perspective(900px) rotateY(${Math.cos(a) * 38}deg) rotateX(${-Math.sin(a) * 38}deg) rotate(${rnd() * 24 - 12}deg);filter:blur(${Math.max(0, p - 0.72) * 14}px) brightness(${0.8 + 0.3 * p})`;
      if (i % 4 === 3) parts.push(`<img src="${url(join(MADE, `${CUTS[(i * 5) % CUTS.length]}.webp`))}" style="left:${x - 130 * (0.5 + p)}px;top:${y - 130 * (0.5 + p)}px;width:${260 * (0.5 + p)}px;${turn}">`);
      else parts.push(card(mixed[i], x, y, 130 + 330 * p, turn));
    }
    return `<body class="night">${parts.join('')}<b style="left:0;right:0;text-align:center;top:270px;font-size:520px">mbrd.</b>`;
  },
};
let held;
const pointers = async () => (held ??= { arrow: await pointerFile('C:/Windows/Cursors/Posys Cursor Black/Posy Black default.cur') });

const font = readFileSync(join(ROOT, 'web', 'assets', 'fonts', 'vollkorn-latin.woff2')).toString('base64');
const CSS = `@font-face { font-family: Vollkorn; src: url(data:font/woff2;base64,${font}); font-weight: 400 900; }
body { margin: 0; width: 1920px; height: 1080px; overflow: hidden; position: relative; }
.board { background: radial-gradient(circle, #1c1c1c26 2.6px, transparent 3.2px) 0 0 / 80px 80px #f4f4f4; }
.night { background: #0b0b0c; }
img, b, .half, .tidy, .floor, .far { position: absolute; }
.card { object-fit: cover; border-radius: 16px; box-shadow: 0 3px 12px #0005; }
b { font: 800 300px/.8 Vollkorn; letter-spacing: -.03em; color: #fff; text-shadow: 0 6px 10px #000c, 0 0 50px #000b, 0 0 110px #0009; }
.half { inset: 0 960px 0 0; overflow: hidden; } .tidy { left: 960px; top: 0; width: 960px; height: 1080px; overflow: hidden; background: #f4f4f4; }
.floor { inset: 330px 0 0; perspective: 900px; perspective-origin: 50% 0; }
.floor div { position: absolute; left: 960px; top: 750px; transform-origin: 0 0; transform: rotateX(66deg) translateY(-4300px); }
.far { inset: 0 0 auto; height: 760px; background: linear-gradient(#0b0b0c 45%, transparent); }
.wall { position: absolute; left: -430px; top: -170px; rotate: -6deg; }`;

const browser = await chromium.launch({ executablePath: shell(), args: GPU });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
const wanted = process.argv.slice(2);
for (const name of wanted.length ? wanted : Object.keys(DESIGNS)) {
  const file = join(OUT, `${name}.html`);
  writeFileSync(file, `<!doctype html><meta charset="utf-8"><style>${CSS}</style>${await DESIGNS[name]()}`);
  await page.goto(url(file));
  await page.evaluate(() => Promise.all([document.fonts.ready, ...[...document.images].map(i => i.decode())]));
  let shot; // on the GPU the first picture of a page often fails, and the next one is fine
  for (let tries = 5; !shot;) try { shot = await page.screenshot(); } catch (e) { if (!--tries) throw e; }
  await sharp(shot).resize(1280, 720).jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toFile(join(OUT, `${name}.jpg`));
  console.log(name);
}
await browser.close();
process.exit(0);
