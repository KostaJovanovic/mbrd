// Renders manifest.json's two screenshots (web/assets/img/screenshot-wide.png
// and -narrow.png) and the README's first one (.github/readme/first-board.jpg): drops
// tools/screenshot-board.mbrd on headless Edge at the dev server and shoots.
// The board's photos are Unsplash's, and research/readme-media-2026-12-26/make.mjs
// packs it. Needs the dev server and desktop/node_modules.
//
//   node tools/gen-screenshots.mjs [http://127.0.0.1:6273/]
// EDGE may name another Chromium to drive.

import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const IMG = join(HERE, '..', 'web', 'assets', 'img');
const URL_ = process.argv[2] || 'http://127.0.0.1:6273/';

const require = createRequire(join(HERE, '..', 'desktop', 'package.json'));
const sharp = require('sharp');
const { chromium } = require('playwright');

const mbrd = await readFile(join(HERE, 'screenshot-board.mbrd'));

// --- Drive the browser -------------------------------------------------------

// One browser and one empty profile per shot. The app opens on the canvas
// unless the address asks for the Feed, on a phone too.
async function shoot({ w, h, scale, mobile, out }) {
  const browser = await chromium.launch({ channel: 'msedge', executablePath: process.env.EDGE });
  try {
    const page = await browser.newPage({
      viewport: { width: w, height: h }, deviceScaleFactor: scale, isMobile: mobile, hasTouch: mobile,
    });
    // The Timeline's bar would take a row of the board.
    await page.addInitScript(() => localStorage.setItem('mbrd.timeline', '0'));
    await page.goto(URL_ + (mobile ? '#feed' : ''));
    await page.waitForFunction(() => !!window.mbrd?.cmds, null, { timeout: 20_000 });
    await page.waitForTimeout(1500);
    // A lone .mbrd dropped on an empty board opens as that board.
    await page.evaluate(({ b64, x, y }) => {
      const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], 'Cabin_weekend.mbrd', { type: 'application/vnd.mbrd+zip' }));
      dispatchEvent(new DragEvent('drop', { dataTransfer: dt, clientX: x, clientY: y, bubbles: true, cancelable: true }));
    }, { b64: mbrd.toString('base64'), x: w / 2, y: h / 2 });
    await page.waitForTimeout(2500);
    if (!mobile) await page.evaluate(() => window.mbrd.cmds.fit());
    await page.waitForTimeout(2500);
    const shot = sharp(await page.screenshot());
    const bytes = await (out.endsWith('.jpg') ? shot.jpeg({ quality: 84, mozjpeg: true })
      : shot.png({ palette: true, colours: 256, dither: 1, effort: 10, compressionLevel: 9 })).toBuffer();
    await writeFile(out, bytes);
    console.log(`${out} (${Math.round(bytes.length / 1024)} KB)`);
  } finally {
    await browser.close();
  }
}

// The sizes manifest.json declares. The phone is 360x640 at 2x, as one is.
await shoot({ w: 1280, h: 800, scale: 1, mobile: false, out: join(IMG, 'screenshot-wide.png') });
await shoot({ w: 1280, h: 800, scale: 2, mobile: false, out: join(HERE, '..', '.github', 'readme', 'first-board.jpg') });
await shoot({ w: 360, h: 640, scale: 2, mobile: true, out: join(IMG, 'screenshot-narrow.png') });
