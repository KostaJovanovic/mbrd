// The words between the shots: a plain board, or black, where they light up one by one, a word to
// each half beat. Every cut of edit.json with a `title` gets its own shots/<shot>.mkv.
// One with `picture` also leaves its last frame as source/made/<picture>.png, a card for a board.
//   node research/trailer-2026-12-26/titles.mjs

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GPU, HERE, KEEP, ROOT, SHOTS, sharp, shell } from './film.mjs';

const { chromium } = createRequire(join(ROOT, 'desktop', 'package.json'))('playwright');
const edit = JSON.parse(readFileSync(join(HERE, 'edit.json')));
const BEAT = 3600 / edit.bpm, PAST = 1.06;
const data = (type, ...path) => `url(data:${type};base64,${readFileSync(join(ROOT, 'web', 'assets', ...path)).toString('base64')})`;

const browser = await chromium.launch({ executablePath: shell(), args: GPU });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.setContent(`<style>
@font-face { font-family: Vollkorn; src: ${data('font/woff2', 'fonts', 'vollkorn-latin.woff2')}; font-weight: 400 900; }
body { margin: 0; overflow: hidden; --ink: 28 28 28; }
#back { position: absolute; inset: -60px; background: #f5f5f5; }
#back::before { content: ''; position: absolute; inset: 0; background: ${data('image/webp', 'img', 'paper-grain.webp')} 0 0 / 768px; mix-blend-mode: multiply; opacity: .8; }
#back::after { content: ''; position: absolute; inset: 0; background: radial-gradient(circle, rgb(28 28 28 / .15) 2.4px, transparent 3px) 0 0 / 90px 90px; }
.dark { --ink: 255 255 255; }
.dark #back { background: #121212; }
.dark #back::before, .dark #back::after { display: none; }
#words { position: absolute; inset: 0; display: flex; justify-content: center; align-items: center; gap: .25em; padding-bottom: 14px; font: 500 128px/1 Vollkorn; letter-spacing: -.02em; will-change: transform; }
</style><div id="back"></div><div id="words"></div>`);

for (const c of edit.cuts.filter(c => c.title)) {
  const frames = Math.round(c.beats * BEAT) + 6, first = (c.wait ?? 0) * BEAT;
  await page.evaluate(({ title, dark }) => {
    document.body.className = dark ? 'dark' : '';
    document.getElementById('words').replaceChildren(...title.split(' ').map(w => Object.assign(document.createElement('span'), { textContent: w })));
  }, c);
  await page.evaluate(() => document.fonts.ready);
  const last = Math.round(c.beats * BEAT) - 1;
  // It never stands quite still. One the next shot moves out from is moving out already.
  const size = f => (c.picture ? 1.03 - 0.03 * f / frames : 0.985 + 0.03 * f / frames);
  const ff = spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', '60', '-c:v', 'png', '-i', '-',
    '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv444p', ...KEEP, join(SHOTS, `${c.shot}.mkv`)], { stdio: ['pipe', 'inherit', 'inherit'] });
  const ended = new Promise(ok => ff.on('exit', ok));
  for (let f = 0; f < frames; f++) {
    await page.evaluate(({ f, frames, first, half, size }) => {
      const ease = t => 1 - (1 - Math.min(1, Math.max(0, t))) ** 3;
      document.getElementById('words').style.transform = `scale(${size})`;
      document.getElementById('back').style.transform = `scale(${1 + 0.02 * f / frames})`;
      [...document.querySelectorAll('#words span')].forEach((w, i) => {
        const lit = ease((f - first - i * half + 1) / 9);
        w.style.color = `rgb(var(--ink) / ${0.2 * ease((f + 4) / 10) + 0.8 * lit})`;
      });
    }, { f, frames, first, half: BEAT / 2, size: size(f) });
    let shot; // on the GPU the first picture of a page often fails, and the next one is fine
    for (let tries = 5; !shot;) try { shot = await page.screenshot(); } catch (e) { if (!--tries) throw e; }
    if (!ff.stdin.write(shot)) await new Promise(ok => ff.stdin.once('drain', ok));
  }
  ff.stdin.end();
  await ended;
  if (c.picture) {
    // Twice the size, and a little smaller in its frame: the card's round corners stay off the screen (PAST in shots.mjs).
    const big = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });
    await big.setContent(await page.content());
    await big.evaluate(k => { document.getElementById('words').style.transform = `scale(${k})`; for (const w of document.querySelectorAll('#words span')) w.style.color = 'rgb(var(--ink))'; }, size(last) / PAST);
    await big.evaluate(() => document.fonts.ready);
    await sharp(await big.screenshot()).png().toFile(join(HERE, 'source', 'made', `${c.picture}.png`));
    await big.close();
  }
  console.log(`${c.shot}: ${frames} frames, "${c.title}"`);
}
await browser.close();
process.exit(0);
