// The end card: the flower bed of tools/gen-og.mjs (the same seed, order and pieces) drawn at
// 1920x1080. It opens from the middle in seven rings, one to each half beat, the leaves of a ring half a
// beat before its flowers, and then the words come, a line to a beat. Writes shots/end.mkv and trailer-thumbnail.jpg.
//   node research/trailer-2026-12-26/endcard.mjs

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PIECE_SHEETS } from '../../web/assets/js/ui/collage-pieces.ts';
import { GPU, HERE, KEEP, ROOT, SHOTS, sharp, shell } from './film.mjs';

const { chromium } = createRequire(join(ROOT, 'desktop', 'package.json'))('playwright');
const ASSETS = join(ROOT, 'web', 'assets');
const K = 1.6, HALF = 15, RINGS = 7, WORDS = 8 * HALF, GROW = WORDS + 4 * HALF + 20, FRAMES = 546;

const sheet = sharp(join(ASSETS, 'img', 'collage', 'flowers.avif')).ensureAlpha();
const { data, info } = await sheet.clone().raw().toBuffer({ resolveWithObject: true });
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
const flowers = pieces.filter(p => (p.head || p.w > 190) && !(p.sat < .22 && p.val > .6));
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
// Each comes with its ring, on the half beat, some a few frames behind.
function put(p, cx, cy, long, turn, filter, late) {
  const k = long * K / Math.max(p.w, p.h), x = cx * K, y = cy * K, ring = Math.min(RINGS - 1, Math.floor(Math.hypot(x - 960, (y - 540) * 1.3) / 1200 * RINGS)), from = (ring + late) * HALF + Math.abs(turn) % 6;
  return `<i data-at="${from.toFixed(1)}" style="left:${x - p.w * k / 2}px;top:${y - p.h * k / 2}px;width:${p.w * k}px;height:${p.h * k}px;`
    + `background-position:${-p.x * k}px ${-p.y * k}px;background-size:${info.width * k}px;rotate:${turn}deg;filter:${filter}"></i>`;
}
const spots = [];
for (let y = -10; y < 700; y += 62) for (let x = -10; x < 1260; x += 74) spots.push([x + rnd() * 34 - 17 + (y / 62 % 2) * 30, y + rnd() * 30 - 15]);
spots.sort(() => rnd() - .5);
const under = spots.map(([x, y]) => put(leaves[Math.floor(rnd() * leaves.length)], x, y, 150, rnd() * 360, 'brightness(.6)', 0));
const over = spots.map(([x, y], i) => put(flowers[(i * 7) % flowers.length], x, y, 108 + rnd() * 40, rnd() * 70 - 35, 'drop-shadow(0 3px 8px #0007)', 1));

const font = async f => `url(data:font/woff2;base64,${(await readFile(join(ASSETS, 'fonts', f))).toString('base64')})`;
const html = `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: Vollkorn; src: ${await font('vollkorn-latin.woff2')}; font-weight: 400 900; }
@font-face { font-family: Geist; src: ${await font('geist-latin.woff2')}; font-weight: 100 900; }
body { margin: 0; width: 1920px; height: 1080px; overflow: hidden; background: #14261c; position: relative; }
i { position: absolute; background-image: url(data:image/png;base64,${(await sheet.png().toBuffer()).toString('base64')}); }
/* The flowers are dimmed under the words, evenly, so that white is easy to read on every one. */
#dim { position: absolute; inset: 0; background: #0c1711; }
#words { position: absolute; inset: 0; display: grid; justify-items: center; align-content: center; color: #fff; text-align: center; text-shadow: 0 3px 22px #000a; }
b { font: 800 300px/.95 Vollkorn; letter-spacing: -.02em; }
p { margin: 22px 0 0; font: 600 88px/1.1 Vollkorn; }
small { margin-top: 44px; font: 600 58px/1.2 Geist; }
small + small { margin-top: 12px; font-weight: 700; }
</style>${under.join('')}${over.join('')}<div id="dim"></div><div id="words"><b>mbrd.</b><p>Plan it, see it. Sorted.</p><small>Free. No account.</small><small>mbrd.valjdakosta.com</small></div>`;

const browser = await chromium.launch({ executablePath: shell(), args: GPU });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.setContent(html);
await page.evaluate(() => document.fonts.ready);
const ff = spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', '60', '-c:v', 'png', '-i', '-', '-vf', `scale=out_color_matrix=bt709:out_range=tv,format=yuv444p,tpad=stop_mode=clone:stop=${FRAMES - GROW}`,
  ...KEEP, join(SHOTS, 'end.mkv')], { stdio: ['pipe', 'inherit', 'inherit'] });
const ended = new Promise(ok => ff.on('exit', ok));
for (let f = 0; f < GROW; f++) {
  await page.evaluate(({ f, WORDS, HALF }) => {
    const out = t => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;
    for (const i of document.querySelectorAll('i')) i.style.scale = out((f - i.dataset.at + 1) / 16);
    document.getElementById('dim').style.opacity = 0.42 * out((f - WORDS + 8) / 20);
    [...document.getElementById('words').children].forEach((w, i) => {
      const k = out((f - WORDS - [0, 2, 4, 4][i] * HALF + 1) / 14);
      w.style.opacity = k; w.style.translate = `0 ${(1 - k) * 24}px`;
    });
  }, { f, WORDS, HALF });
  let shot; // on the GPU the first picture of a page often fails, and the next one is fine
  for (let tries = 5; !shot;) try { shot = await page.screenshot(); } catch (e) { if (!--tries) throw e; }
  ff.stdin.write(shot);
}
ff.stdin.end();
await ended;
// The same bed as the picture YouTube shows: brighter, and few words, large enough for a phone's list.
await page.evaluate(() => {
  document.getElementById('dim').style.opacity = 0.3;
  const words = document.getElementById('words'), [name, line, ...rest] = words.children;
  for (const r of rest) r.remove();
  name.style.fontSize = '560px';
  line.textContent = 'Free, infinite mood board';
  line.style.cssText = 'font-size: 138px; font-weight: 700; margin-top: 34px;';
  words.style.textShadow = '0 4px 14px #000b, 0 0 60px #0009';
});
await sharp(await page.screenshot()).resize(1280, 720).jpeg({ quality: 92, chromaSubsampling: '4:4:4' }).toFile(join(HERE, 'trailer-thumbnail.jpg'));
await browser.close();
console.log('end:', FRAMES, 'frames');
process.exit(0);
