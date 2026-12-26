// Render tools/og.html into web/assets/img/og.png, the 1200x630 link-preview card.
// Headless Edge opens it from disk, and sharp (from desktop/node_modules, like
// gen-app-icons.mjs) packs it into a palette PNG: WhatsApp drops a preview image
// much over 300 KB. Output is committed.

import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, '..', 'web', 'assets', 'img', 'og.png');
const W = 1200, H = 630;
const BUDGET = 300 * 1024;

const require = createRequire(join(HERE, '..', 'desktop', 'package.json'));
const sharp = require('sharp');
const { chromium } = require('playwright');

const browser = await chromium.launch({ channel: 'msedge', executablePath: process.env.EDGE });
try {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  await page.goto(pathToFileURL(join(HERE, 'og.html')).href);
  await page.evaluate(() => document.fonts.ready);
  const { size } = await sharp(await page.screenshot())
    .png({ palette: true, colours: 256, dither: 1, effort: 10, compressionLevel: 9 })
    .toFile(OUT);
  console.log(`og.png -> ${OUT} (${Math.round(size / 1024)} KB)`);
  if (size > BUDGET) console.warn(`over the ${BUDGET / 1024} KB budget`);
} finally {
  await browser.close();
}
