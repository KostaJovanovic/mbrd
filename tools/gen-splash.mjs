// Write the boot cover's word: "mbrd" in Collage letters, each picture made of other
// things, one under the other in web/assets/img/splash-light.webp and -dark.webp.
// The dark one has the white scraps. Made by the /collage page itself, in Playwright's
// Firefox, so run `npm run build` first. Needs desktop/node_modules.
// FRAMES and a picture's shape are also in .splash-word (base.css).
//
//   node tools/gen-splash.mjs

import { createRequire } from 'node:module';
import { join } from 'node:path';
import { deal, seeded } from '../web/assets/js/ui/collage-pack.ts';
import { ROOT, serve } from './web-server.mjs';

const require = createRequire(join(ROOT, 'desktop', 'package.json'));
const sharp = require('sharp');
const { firefox } = require('playwright');

const WORD = 'mbrd', FRAMES = 6, WIDE = 680, CREW = 4;

/** Seeds whose letters are each made of something else than in the picture before, the last one's before the first included. */
function seeds() {
  // As look() in ui/collage.ts deals them out.
  const kinds = seed => deal(['flowers', 'autumn', 'stones', 'everything'], WORD.length, seeded(seed));
  const other = (a, b) => kinds(a).every((kind, i) => kind !== kinds(b)[i]);
  const out = [1];
  for (let seed = 2; out.length < FRAMES; seed++) {
    if (other(seed, out.at(-1)) && (out.length < FRAMES - 1 || other(seed, out[0]))) out.push(seed);
  }
  return out;
}

const server = await serve(), browser = await firefox.launch();
try {
  const picture = async (seed, scraps) => {
    const page = await (await browser.newContext()).newPage();
    await page.addInitScript(recipe => localStorage.setItem('mbrd.collage', recipe),
      JSON.stringify({ word: WORD, seed, kind: 'mixed', paper: 'none', scraps, size: 40, weight: 700 }));
    await page.goto(`http://127.0.0.1:${server.address().port}/collage.html`);
    // Two canvases: the finished one, and its small copy over it.
    const done = await page.waitForFunction(() => {
      const all = document.querySelectorAll('#collage-mount canvas');
      return all.length === 2 && all[0].toDataURL();
    }, null, { timeout: 90_000 });
    const png = Buffer.from((await done.jsonValue()).split(',')[1], 'base64');
    await page.close();
    return sharp(png).resize({ width: WIDE }).png().toBuffer();
  };
  const jobs = [false, true].flatMap(scraps => seeds().map(seed => ({ seed, scraps }))), made = [], left = [...jobs.entries()];
  await Promise.all(Array.from({ length: CREW }, async () => {
    for (let job; (job = left.shift());) made[job[0]] = await picture(job[1].seed, job[1].scraps);
  }));
  const { height } = await sharp(made[0]).metadata();
  for (const [n, name] of ['light', 'dark'].entries()) {
    const info = await sharp({ create: { width: WIDE, height: height * FRAMES, channels: 4, background: '#0000' } })
      .composite(made.slice(n * FRAMES, (n + 1) * FRAMES).map((input, i) => ({ input, left: 0, top: i * height })))
      .webp({ quality: 50, alphaQuality: 50, effort: 6 }).toFile(join(ROOT, 'web', 'assets', 'img', `splash-${name}.webp`));
    console.log(`splash-${name}.webp`, `${WIDE}x${height}`, 'a picture', Math.round(info.size / 1024), 'KB');
  }
} finally {
  await browser.close();
  server.close();
}
