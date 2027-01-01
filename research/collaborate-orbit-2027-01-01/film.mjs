// The picked pop-up with 3, 5 and 8 people as it moves, into letters.mp4. (moving.mp4 was
// the first round: circles, flowers and stones.) Needs live.html (draw.mjs) and ffmpeg.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(new URL('../../desktop/package.json', import.meta.url))('playwright');
const FPS = 30, SECONDS = 12, here = n => fileURLToPath(new URL(n, import.meta.url));
const browser = await chromium.launch({ channel: 'msedge' });
try {
  const page = await browser.newPage({ viewport: { width: 1480, height: 680 } });
  await page.addInitScript(() => { window.ORBIT_STILL = true; });
  await page.goto(new URL('live.html', import.meta.url).href);
  await page.evaluate(async () => {
    const all = document.querySelector('.om-all');
    document.body.style.cssText = 'margin:0;background:#f0f0f0';
    all.style.cssText += ';grid-template-columns:repeat(3,460px);gap:25px;padding:25px;align-items:center;height:680px;box-sizing:border-box';
    window.boxes = [3, 5, 8].map(n => orbitMock.popup({ kind: 'letters', n, waiting: n < 8 }));
    all.replaceChildren(...boxes);
    await document.fonts.ready;
    await Promise.all([...document.images].map(i => i.decode()));
  });
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-r', String(FPS), '-i', '-', '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', here('letters.mp4')], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((ok, no) => { ff.on('close', c => (c ? no(new Error(`ffmpeg ${c}`)) : ok())); });
  for (let i = 0; i < FPS * SECONDS; i++) {
    await page.evaluate(s => boxes.forEach(b => b.seek(s)), i / FPS);
    ff.stdin.write(await page.screenshot({ type: 'jpeg', quality: 95 }));
  }
  ff.stdin.end();
  await done;
  // And the page as it is opened by hand, moving by itself.
  const hand = await browser.newPage({ viewport: { width: 728, height: 720 } });
  hand.on('pageerror', e => console.log('PAGE ERROR', e.message));
  await hand.goto(new URL('live.html', import.meta.url).href);
  const where = () => hand.evaluate(() => document.querySelector('.om-p').style.transform);
  const a = await where(); await hand.waitForFunction(was => document.querySelector('.om-p').style.transform !== was, a);
  await hand.getByRole('button', { name: 'C Stones' }).click(); await hand.getByRole('button', { name: '8', exact: true }).click();
  await hand.screenshot({ path: process.argv[2] ?? here('live.png') });
} finally { await browser.close(); }
