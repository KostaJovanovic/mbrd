// Render tools/og.html into web/assets/img/og.png, the 1200x630 link-preview card.
// Headless Edge draws it with the app's own fonts inlined, and sharp (from
// desktop/node_modules, like gen-app-icons.mjs) packs it into a palette PNG:
// WhatsApp drops a preview image much over 300 KB. Output is committed.

import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const FONTS = join(HERE, '..', 'web', 'assets', 'fonts');
const OUT = join(HERE, '..', 'web', 'assets', 'img', 'og.png');
const W = 1200, H = 630;
const BUDGET = 300 * 1024;

const require = createRequire(join(HERE, '..', 'desktop', 'package.json'));
const sharp = require('sharp');
const { chromium } = require('playwright');

// Data URIs: the page is set as a string, so it has no folder to load from.
const face = async (family, file, style = 'normal') =>
  `@font-face { font-family: '${family}'; font-style: ${style}; font-weight: 100 900; ` +
  `src: url(data:font/woff2;base64,${(await readFile(join(FONTS, file))).toString('base64')}) format('woff2'); }`;
const fonts = (await Promise.all([
  face('Fraunces', 'fraunces-latin.woff2'),
  face('Fraunces', 'fraunces-latin-italic.woff2', 'italic'),
  face('Geist', 'geist-latin.woff2'),
  face('Geist Mono', 'geist-mono-latin.woff2'),
])).join('\n');

const browser = await chromium.launch({ channel: 'msedge', executablePath: process.env.EDGE });
try {
  const page = await browser.newPage({ viewport: { width: W, height: H } });
  await page.setContent((await readFile(join(HERE, 'og.html'), 'utf8')).replace('/*FONTS*/', fonts));
  await page.evaluate(() => document.fonts.ready);
  const png = await sharp(await page.screenshot())
    .png({ palette: true, colours: 256, dither: 1, effort: 10, compressionLevel: 9 })
    .toBuffer();
  await writeFile(OUT, png);
  const kb = Math.round(png.length / 1024);
  console.log(`og.png -> ${OUT} (${kb} KB)`);
  if (png.length > BUDGET) console.warn(`over the ${BUDGET / 1024} KB budget`);
} finally {
  await browser.close();
}
