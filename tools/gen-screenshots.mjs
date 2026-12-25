// Render the two install-prompt screenshots manifest.json names:
// web/assets/img/screenshot-wide.png (1280x800, the canvas) and
// screenshot-narrow.png (720x1280, the Feed on a phone). Real app, real board:
// this packs a demo .mbrd, drops it on a fresh headless Edge pointed at the dev
// server, and shoots each layout. Every picture on the board is drawn below, so
// nothing needs licensing. Needs the dev server up and desktop/node_modules.
//
//   node tools/gen-screenshots.mjs [http://127.0.0.1:6273/]
// EDGE may name another Chromium to drive.

import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeZip } from '../web/assets/js/storage/zip.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const IMG = join(HERE, '..', 'web', 'assets', 'img');
const URL_ = process.argv[2] || 'http://127.0.0.1:6273/';

const require = createRequire(join(HERE, '..', 'desktop', 'package.json'));
const sharp = require('sharp');
const { chromium } = require('playwright');

// --- The pictures ----------------------------------------------------------
// Flat landscapes in the og card's manner: gradients and silhouettes.

const scene = (w, h, sky, sun, layers) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1">${sky.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join('')}</linearGradient>
<radialGradient id="g"><stop offset="0" stop-color="${sun?.[3] || '#fff'}" stop-opacity=".55"/><stop offset="1" stop-color="${sun?.[3] || '#fff'}" stop-opacity="0"/></radialGradient></defs>
<rect width="${w}" height="${h}" fill="url(#s)"/>
${sun ? `<circle cx="${sun[0]}" cy="${sun[1]}" r="${sun[2] * 3}" fill="url(#g)"/><circle cx="${sun[0]}" cy="${sun[1]}" r="${sun[2]}" fill="${sun[3]}"/>` : ''}
${layers.map(([d, c]) => `<path d="${d}" fill="${c}"/>`).join('\n')}
</svg>`;

const PICTURES = {
  'dusk-hills.jpg': scene(900, 600,
    [[0, '#3b3a63'], [0.45, '#c8687a'], [0.75, '#f2a65e'], [1, '#f7d08a']], [620, 360, 46, '#ffe3a8'], [
      ['M0 400 C 150 340, 300 380, 450 350 S 750 330, 900 380 V600 H0Z', '#6a4a6b'],
      ['M0 470 C 200 420, 380 470, 560 440 S 800 430, 900 460 V600 H0Z', '#4a3452'],
      ['M0 540 C 220 500, 460 540, 700 515 S 860 520, 900 530 V600 H0Z', '#2e2238'],
    ]),
  'sea.jpg': scene(800, 800,
    [[0, '#9cc4d6'], [0.55, '#e8dccb'], [0.56, '#5f8fa6'], [1, '#2f5b72']], [240, 330, 34, '#fff4dc'], [
      ['M0 470 Q 200 460, 400 472 T 800 468 V480 H0Z', '#7eaabd'],
      ['M0 560 Q 200 548, 400 562 T 800 556 V570 H0Z', '#4f7f96'],
      ['M0 680 Q 200 664, 400 682 T 800 674 V690 H0Z', '#3d6c84'],
    ]),
  'pines.jpg': scene(600, 800,
    [[0, '#dfe6d6'], [0.6, '#b8c7a8'], [1, '#8fa27c']], null, [
      ...[[40, 520, 90], [150, 470, 120], [260, 540, 80], [360, 450, 140], [480, 510, 100], [570, 480, 110]]
        .map(([x, y, s]) => [`M${x} ${y - s * 2.4} L${x + s * 0.55} ${y} L${x - s * 0.55} ${y}Z`, '#5d7552']),
      ...[[90, 640, 130], [230, 610, 150], [400, 650, 120], [540, 620, 140]]
        .map(([x, y, s]) => [`M${x} ${y - s * 2.4} L${x + s * 0.6} ${y} L${x - s * 0.6} ${y}Z`, '#3c5237']),
      ['M0 700 C 150 680, 400 700, 600 690 V800 H0Z', '#2d3d2a'],
    ]),
  'dunes.jpg': scene(900, 600,
    [[0, '#f4d9b8'], [0.5, '#f7e6cf'], [1, '#f7e6cf']], [700, 150, 40, '#fff8ec'], [
      ['M0 330 C 200 260, 360 300, 520 330 S 800 300, 900 320 V600 H0Z', '#e2b27e'],
      ['M0 420 C 260 350, 460 420, 640 400 S 840 380, 900 400 V600 H0Z', '#cf8f5a'],
      ['M0 520 C 180 470, 400 530, 620 500 S 820 490, 900 510 V600 H0Z', '#b06f43'],
    ]),
  'lake.jpg': scene(800, 600,
    [[0, '#cfd8e6'], [0.5, '#e9e2ea'], [0.51, '#9fb0c6'], [1, '#6f84a0']], null, [
      ['M0 300 L 150 170 L 250 250 L 380 110 L 520 240 L 620 180 L 800 300Z', '#7c8aa5'],
      ['M300 175 L 380 110 L 450 175 L 420 165 L 380 150 L 340 170Z', '#f3f1f4'],
      ['M0 300 L 800 300 V 312 H0Z', '#56657f'],
      ['M0 306 L 150 400 L 250 346 L 380 460 L 520 352 L 620 392 L 800 306Z', '#8d9bb4'],
    ]),
};

// --- The sound ---------------------------------------------------------------
// Four seconds of rain: filtered noise under a slow swell, 16 kHz mono.

function rain() {
  const rate = 16000, n = rate * 4;
  const pcm = new Int16Array(n);
  let seed = 7, lo = 0;
  for (let i = 0; i < n; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    lo += ((seed / 0x7fffffff) * 2 - 1 - lo) * 0.3;
    const t = i / n;
    const swell = 0.35 + 0.45 * Math.sin(Math.PI * t) + 0.2 * Math.sin(t * 29) * Math.sin(t * 7);
    pcm[i] = Math.round(lo * swell * 26000);
  }
  const head = Buffer.alloc(44);
  head.write('RIFF', 0); head.writeUInt32LE(36 + n * 2, 4); head.write('WAVE', 8);
  head.write('fmt ', 12); head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(rate, 24); head.writeUInt32LE(rate * 2, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36); head.writeUInt32LE(n * 2, 40);
  const res = 240, per = Math.floor(n / res), peaks = [];
  for (let k = 0; k < res; k++) {
    let sum = 0;
    for (let i = k * per; i < (k + 1) * per; i++) sum += (pcm[i] / 32768) ** 2;
    peaks.push(Math.round(Math.min(1, Math.sqrt(sum / per) * 3) * 1000) / 1000);
  }
  return { bytes: Buffer.concat([head, Buffer.from(pcm.buffer)]), peaks };
}

// --- The board -------------------------------------------------------------

const sha = b => createHash('sha256').update(b).digest('hex');
const entries = [];
const assets = {};
const addAsset = (name, bytes) => {
  const hash = sha(bytes);
  assets[name] = { hash, bytes };
  entries.push([`assets/${hash}.${name.split('.').pop()}`, bytes]);
  return hash;
};

for (const [name, svg] of Object.entries(PICTURES)) {
  addAsset(name, await sharp(Buffer.from(svg)).jpeg({ quality: 84, mozjpeg: true }).toBuffer());
}
const sound = rain();
addAsset('rain-on-the-roof.wav', sound.bytes);
entries.push([`waveforms/${assets['rain-on-the-roof.wav'].hash}.json`,
  Buffer.from(JSON.stringify({ res: sound.peaks.length, peaks: sound.peaks }))]);

let z = 0;
const item = (id, type, x, y, w, h, name, extra = {}) =>
  ({ id, type, x, y, w, h, rot: 0, z: ++z, name, asset: null, meta: {}, ...extra });
const picture = (id, file, x, y, w, h) => {
  const a = assets[file];
  return item(id, 'image', x, y, w, h, file, {
    asset: { hash: a.hash, embedded: true },
    meta: { mime: 'image/jpeg', ext: 'jpg', size: a.bytes.length, origName: file, sized: true },
  });
};
const note = (id, x, y, w, h, text, tint) => item(id, 'note', x, y, w, h, text.split('\n')[0].replace(/^#+ /, ''), { meta: { text, tint } });
const swatch = (id, x, y, hex) => item(id, 'swatch', x, y, 128, 160, hex.toUpperCase(), { meta: { hex } });

const items = [
  // Placed rather than left to seed, which would put it over the sea.
  item('__title__', 'title', -720, 250, 300, 120, 'Cabin weekend'),
  item('fence1', 'fence', 470, -250, 620, 270, 'Palette', { meta: { tint: 2 } }),
  picture('p1', 'dusk-hills.jpg', -330, 150, 480, 320),
  picture('p2', 'sea.jpg', 150, 180, 300, 300),
  picture('p3', 'pines.jpg', -700, -60, 240, 320),
  picture('p4', 'dunes.jpg', 560, 150, 420, 280),
  picture('p5', 'lake.jpg', -340, -250, 360, 270),
  note('n1', -20, -120, 240, 200, '# Late October\nwood, wool and low light. Nothing brighter than the sunset.', 1),
  note('n2', 890, -40, 220, 180, '# Ask Mira\nwhere the blanket from the lake house came from', 3),
  swatch('s1', 300, -250, '#c8687a'),
  swatch('s2', 430, -250, '#f2a65e'),
  swatch('s3', 560, -250, '#4a3452'),
  swatch('s4', 690, -250, '#5f8fa6'),
  item('a1', 'audio', 60, -310, 320, 96, 'rain-on-the-roof.wav', {
    asset: { hash: assets['rain-on-the-roof.wav'].hash, embedded: true },
    meta: { mime: 'audio/wav', ext: 'wav', size: sound.bytes.length, origName: 'rain-on-the-roof.wav', sized: true, duration: 4 },
  }),
  item('k1', 'sticker', -120, 290, 96, 96, 'Star', { rot: 9, meta: { shape: 's-star' } }),
  item('k2', 'sticker', 770, 300, 88, 88, 'Heart', { rot: -7, meta: { shape: 's-heart' } }),
];
const geometry = items.map(({ id, x, y, w, h, rot, z }) => ({ id, x, y, w, h, rot, z }));
const boardJson = {
  title: 'Cabin weekend',
  view: { pan: { x: 0, y: 0 }, zoom: 0.62 },
  settings: { grid: true, axes: false, snap: false, hud: true, gridStyle: 'dots', gridStep: 64, spacing: 32 },
  items,
  layouts: { desktop: geometry },
  connections: [['n1', 'p2'], ['n2', 'p4']],
};
const now = new Date().toISOString();
const manifest = { format: 'mbrd', version: 1, app: 'mbrd screenshots', created: now, modified: now, title: 'Cabin weekend', requires: [] };

const zip = await writeZip([
  ['mimetype', Buffer.from('application/vnd.mbrd+zip')],
  ['manifest.json', Buffer.from(JSON.stringify(manifest))],
  ['board.json', Buffer.from(JSON.stringify(boardJson))],
  ...entries,
].map(([name, data]) => ({ name, data, compress: false })));
const mbrd = Buffer.from(await zip.arrayBuffer());

// --- Drive the browser -------------------------------------------------------

// One browser and one empty profile per shot. The layout a device boots in is
// remembered per profile, so a phone shot taken after the desktop one would
// open the canvas, not the Feed.
async function shoot({ w, h, scale, mobile, out }) {
  const browser = await chromium.launch({ channel: 'msedge', executablePath: process.env.EDGE });
  try {
    const page = await browser.newPage({
      viewport: { width: w, height: h }, deviceScaleFactor: scale, isMobile: mobile, hasTouch: mobile,
    });
    await page.goto(URL_);
    await page.waitForFunction(() => !!window.mbrd?.cmds, null, { timeout: 20_000 });
    await page.waitForTimeout(1500);
    // A lone .mbrd dropped on an empty board opens as that board.
    await page.evaluate(({ b64, x, y }) => {
      const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], 'Cabin_weekend.mbrd', { type: 'application/vnd.mbrd+zip' }));
      dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: x, clientY: y, bubbles: true, cancelable: true }));
    }, { b64: mbrd.toString('base64'), x: w / 2, y: h / 2 });
    await page.waitForTimeout(4000);
    const png = await sharp(await page.screenshot())
      .png({ palette: true, colours: 256, dither: 1, effort: 10, compressionLevel: 9 })
      .toBuffer();
    await writeFile(join(IMG, out), png);
    console.log(`${out} (${Math.round(png.length / 1024)} KB)`);
  } finally {
    await browser.close();
  }
}

// The sizes manifest.json declares. The phone is 360x640 at 2x, as one is.
await shoot({ w: 1280, h: 800, scale: 1, mobile: false, out: 'screenshot-wide.png' });
await shoot({ w: 360, h: 640, scale: 2, mobile: true, out: 'screenshot-narrow.png' });
