// Write web/assets/img/og.jpg, the 1200x630 picture every link preview shows: a bed of
// the Collage letters' flowers from edge to edge, with the name in white over it.
// Headless Edge draws it, with sharp and Playwright from desktop/node_modules. A JPEG,
// as a PNG of this many flowers is past the 300 KB WhatsApp takes. Output is committed.
// Some apps crop it to the square in its middle, x 285-915, and the name has to fit in that.
//
//   node tools/gen-og.mjs

import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PIECE_SHEETS } from '../web/assets/js/ui/collage-pieces.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = join(ROOT, 'web', 'assets');
const OUT = join(ASSETS, 'img', 'og.jpg');
const W = 1200, H = 630, BUDGET = 300 * 1024;

const require = createRequire(join(ROOT, 'desktop', 'package.json'));
const sharp = require('sharp');
const { chromium } = require('playwright');

const sheet = sharp(join(ASSETS, 'img', 'collage', 'flowers.avif')).ensureAlpha();
const { data, info } = await sheet.clone().raw().toBuffer({ resolveWithObject: true });

/** Each cut-out with its mean colour, as hue, saturation and value. */
const pieces = PIECE_SHEETS.flowers.map(([, x, y, w, h, head]) => {
  const sum = [0, 0, 0];
  let n = 0;
  for (let j = y; j < y + h; j += 4) for (let i = x; i < x + w; i += 4) {
    const at = (j * info.width + i) * 4;
    if (data[at + 3] <= 200) continue;
    for (const c of [0, 1, 2]) sum[c] += data[at + c];
    n++;
  }
  const [r, g, b] = sum.map(c => c / n / 255), max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  const hue = 60 * (!d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4);
  return { x, y, w, h, head, hue, sat: max && d / max, val: max };
});
const leaves = pieces.filter(p => p.hue > 70 && p.hue < 170);
// No white flowers: the name is white.
const flowers = pieces.filter(p => (p.head || p.w > 190) && !(p.sat < .22 && p.val > .6));

// The picture was chosen by eye, so this seed, and the order it is drawn on in, stay.
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

/** A cut-out about cx, cy, `long` on its long side. */
function put(p, cx, cy, long, turn, filter) {
  const k = long / Math.max(p.w, p.h);
  return `<i style="left:${cx - p.w * k / 2}px;top:${cy - p.h * k / 2}px;width:${p.w * k}px;height:${p.h * k}px;`
    + `background-position:${-p.x * k}px ${-p.y * k}px;background-size:${info.width * k}px;rotate:${turn}deg;filter:${filter}"></i>`;
}

const spots = [];
for (let y = -10; y < 700; y += 62) for (let x = -10; x < 1260; x += 74) {
  spots.push([x + rnd() * 34 - 17 + (y / 62 % 2) * 30, y + rnd() * 30 - 15]);
}
spots.sort(() => rnd() - .5);
const under = spots.map(([x, y]) => put(leaves[Math.floor(rnd() * leaves.length)], x, y, 150, rnd() * 360, 'brightness(.6)'));
const over = spots.map(([x, y], i) => put(flowers[(i * 7) % flowers.length], x, y, 108 + rnd() * 40, rnd() * 70 - 35, 'drop-shadow(0 2px 5px #0007)'));

const inline = (type, bytes) => `url(data:${type};base64,${bytes.toString('base64')})`;
const html = `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Vollkorn; src: ${inline('font/woff2', await readFile(join(ASSETS, 'fonts', 'vollkorn-latin.woff2')))}; font-weight: 400 900; }
body { margin: 0; height: ${H}px; overflow: hidden; background: #14261c; }
i { position: absolute; background-image: ${inline('image/png', await sheet.png().toBuffer())}; }
b { position: absolute; left: 0; right: 0; top: 205px; text-align: center; font: 800 200px/1 Vollkorn; letter-spacing: -.02em; color: #fff; text-shadow: 0 3px 22px #000a; }
</style>${under.join('')}${over.join('')}<b>mbrd.</b>`;

// Without the flag the letters get coloured edges, meant for a screen.
const browser = await chromium.launch({ channel: 'msedge', executablePath: process.env.EDGE, args: ['--disable-lcd-text'] });
try {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  const { size } = await sharp(await page.screenshot()).jpeg({ quality: 85, mozjpeg: true, chromaSubsampling: '4:4:4' }).toFile(OUT);
  console.log(`og.jpg -> ${OUT} (${Math.round(size / 1024)} KB)`);
  if (size > BUDGET) console.warn(`over the ${BUDGET / 1024} KB budget`);
} finally {
  await browser.close();
}
