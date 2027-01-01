// The pop-up under a real pointer, into hover.mp4: over the title card everybody spreads out,
// over a person only that one stops. Needs live.html (draw.mjs) and ffmpeg.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(new URL('../../desktop/package.json', import.meta.url))('playwright');
const FPS = 30, here = n => fileURLToPath(new URL(n, import.meta.url));
const browser = await chromium.launch({ channel: 'msedge' });
try {
  const page = await browser.newPage({ viewport: { width: 620, height: 640 } });
  page.on('pageerror', e => console.log('PAGE ERROR', e.message));
  await page.addInitScript(() => { window.ORBIT_STILL = true; });
  await page.goto(new URL('live.html', import.meta.url).href);
  await page.evaluate(async () => {
    const all = document.querySelector('.om-all');
    document.body.style.cssText = 'margin:0;background:#f0f0f0';
    all.style.cssText += ';padding:30px 80px';
    window.box = orbitMock.popup({ kind: 'letters', n: 6, waiting: false });
    all.replaceChildren(box);
    box.seek(2);
    window.dot = document.createElement('div');
    dot.innerHTML = '<svg width="22" height="26" viewBox="0 0 22 26"><path d="M2 1v19l5-4.6 3.2 7.6 3.6-1.5-3.2-7.4H18z" fill="#111" stroke="#fff" stroke-width="1.6"/></svg>';
    dot.style.cssText = 'position:fixed;left:0;top:0;z-index:99;pointer-events:none';
    document.body.append(dot);
    await document.fonts.ready;
  });
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-c:v', 'mjpeg', '-r', String(FPS), '-i', '-', '-c:v', 'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', here('hover.mp4')], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((ok, no) => { ff.on('close', c => (c ? no(new Error(`ffmpeg ${c}`)) : ok())); });
  let x = 590, y = 600;
  const tick = async () => {
    await page.mouse.move(x, y);
    await page.evaluate(([x, y, dt]) => { box.step(dt); dot.style.transform = `translate(${x}px, ${y}px)`; }, [x, y, 1 / FPS]);
    ff.stdin.write(await page.screenshot({ type: 'jpeg', quality: 95 }));
  };
  const wait = async s => { for (let i = 0; i < s * FPS; i++) await tick(); };
  /** Towards something that may be moving: where it is is asked again every frame. */
  const go = async (find, s = 0.7) => {
    const x0 = x, y0 = y, all = Math.round(s * FPS);
    for (let i = 1; i <= all; i++) {
      const k = i / all, e = k * k * (3 - 2 * k), [tx, ty] = Array.isArray(find) ? find : await page.evaluate(f => { const r = document.querySelector(f).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, find);
      x = x0 + (tx - x0) * e; y = y0 + (ty - y0) * e;
      await tick();
    }
  };
  const person = n => `.om-stage > .om-p:nth-of-type(${n})`;
  const facts = () => page.evaluate(() => ({ card: document.querySelector('.om-who').classList.contains('is-on'), at: [...document.querySelectorAll('.om-p')].map(p => p.style.transform.match(/-?[\d.]+/g).slice(0, 2).map(Number)), tags: [...document.querySelectorAll('.om-p > span')].map(s => `${s.textContent}${s.querySelector('svg') ? ' (viewer)' : ''}`) }));
  await wait(1.5);
  await go('.om-card'); await wait(1.4);
  const even = await facts(); await wait(0.3); const even2 = await facts();
  console.log('spread stands still:', JSON.stringify(even.at) === JSON.stringify(even2.at) || Math.max(...even.at.flatMap((p, i) => [Math.abs(p[0] - even2.at[i][0]), Math.abs(p[1] - even2.at[i][1])])).toFixed(3));
  await go(person(4)); await wait(0.6); console.log('card open:', (await facts()).card);
  await go('.om-who button:first-child', 0.5); await wait(0.2); await page.mouse.click(x, y); await wait(0.9);
  console.log((await facts()).tags.join(', '));
  await go([590, 600]); await wait(1.5); console.log('card closed:', !(await facts()).card);
  await go(person(2), 0.8);
  const a = await facts(); await wait(1.8); const b = await facts();
  console.log('moved while one is held:', a.at.map((p, i) => Math.round(Math.hypot(p[0] - b.at[i][0], p[1] - b.at[i][1]))).join(' '), 'card', b.card);
  await go([590, 600]); await wait(1);
  ff.stdin.end();
  await done;
  // By touch, moving by itself: a tap spreads them, a second one lets them go.
  const hand = await browser.newPage({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  hand.on('pageerror', e => console.log('PAGE ERROR', e.message));
  await hand.goto(new URL('live.html', import.meta.url).href);
  const mix = () => hand.evaluate(() => Number(document.querySelector('.om-stage').style.getPropertyValue('--even')));
  await hand.evaluate(() => document.querySelector('.om-card').dispatchEvent(new PointerEvent('click', { bubbles: true, pointerType: 'touch' })));
  await hand.waitForFunction(() => Number(document.querySelector('.om-stage').style.getPropertyValue('--even')) > 0.99);
  await hand.locator('.om-p').nth(3).tap();
  await hand.waitForFunction(() => document.querySelector('.om-who').classList.contains('is-on'));
  await hand.locator('.om-who button:last-child').tap();
  console.log('touch: spread', (await mix()).toFixed(2), 'people after Remove', await hand.locator('.om-p').count());
} finally { await browser.close(); }
