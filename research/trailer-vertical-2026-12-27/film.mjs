// Films the real app frame by frame. Chromium's headless shell draws a frame only when told to
// (HeadlessExperimental.beginFrame), and CLOCK below replaces the page's timers and clocks, so
// 1/60 s passes for the app however long a frame takes to draw. Used by shots.mjs.
// Copied from research/trailer-cinetic-2026-12-27/film.mjs, so that this folder stands on its own. Here the
// window is a phone's (touch, 360 by 640), and the input is one finger or two: finger(), pinch().

import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '../../tools/web-server.mjs';

export const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(HERE, '..', '..');
const require = createRequire(join(ROOT, 'desktop', 'package.json'));
export const sharp = require('sharp');
const { chromium } = require('playwright');

/** ROUGH=1 films at a third of the size. 360 by 640 is a phone's own shape and size, three pixels to one. */
export const ROUGH = !!process.env.ROUGH;
export const W = 360, H = 640, SCALE = ROUGH ? 1 : 3;
export const SHOTS = join(HERE, ROUGH ? 'shots-rough' : 'shots');
mkdirSync(SHOTS, { recursive: true });

// Any headless shell in Playwright's folder will do: Edge draws no AVIF headless, and the
// wallpaper and the Collage are AVIF.
export function shell() {
  const at = process.env.PLAYWRIGHT_BROWSERS_PATH || 'J:/cache/ms-playwright';
  const dir = readdirSync(at).filter(d => d.startsWith('chromium_headless_shell')).sort().pop();
  const exe = join(at, dir, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
  if (!existsSync(exe)) throw new Error(`no headless shell at ${exe}`);
  return exe;
}

/** Draw on the graphics card. Edge would too, but only the headless shell takes beginFrame. */
export const GPU = ['--enable-gpu', '--ignore-gpu-blocklist', '--enable-gpu-rasterization', '--use-angle=d3d11', '--disable-lcd-text'];
/** Frames kept close to lossless, written and read by the card (NVENC, NVDEC). */
export const KEEP = ['-c:v', 'hevc_nvenc', '-preset', 'p4', '-rc', 'constqp', '-qp', ROUGH ? '20' : '6', '-pix_fmt', 'yuv444p',
  '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];

/** Runs in the page before the app: every clock and timer stands still until __tick(ms). */
const CLOCK = () => {
  const real = { set: setTimeout.bind(window), Date };
  const epoch = Date.UTC(2026, 8, 12, 9, 0, 0);
  let now = 1000, ids = 1;
  const timers = new Map();
  let raf = new Map();
  const add = (fn, ms, args, every) => {
    const id = ids++;
    timers.set(id, { at: now + Math.max(+ms || 0, every ? 1 : 0), fn, args, every: every ? Math.max(+ms || 0, 1) : 0, id });
    return id;
  };
  const drop = id => { timers.delete(id); };
  window.setTimeout = (fn, ms, ...args) => add(fn, ms, args, false);
  window.setInterval = (fn, ms, ...args) => add(fn, ms, args, true);
  window.clearTimeout = window.clearInterval = drop;
  window.requestAnimationFrame = fn => { const id = ids++; raf.set(id, fn); return id; };
  window.cancelAnimationFrame = id => { raf.delete(id); };
  window.requestIdleCallback = fn => add(() => fn({ didTimeout: false, timeRemaining: () => 12 }), 1, [], false);
  window.cancelIdleCallback = drop;
  performance.now = () => now;
  class FakeDate extends real.Date {
    constructor(...a) { if (a.length) super(...a); else super(epoch + now); }
    static now() { return epoch + Math.floor(now); }
  }
  window.Date = FakeDate;
  Object.defineProperty(Event.prototype, 'timeStamp', { get: () => now });
  let seed = 20261226;
  Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;

  // Media: "playing" is a flag, and each tick seeks to the next moment.
  const live = new Set(), M = HTMLMediaElement.prototype;
  const nativePause = M.pause;
  M.play = function () {
    if (!live.has(this)) { live.add(this); this.dispatchEvent(new Event('play')); this.dispatchEvent(new Event('playing')); }
    return Promise.resolve();
  };
  M.pause = function () { nativePause.call(this); if (live.delete(this)) this.dispatchEvent(new Event('pause')); };
  Object.defineProperty(M, 'paused', { get() { return !live.has(this); } });
  window.__seek = async ms => {
    await Promise.all([...live].map(m => new Promise(ok => {
      if (!m.duration || m.seeking) { ok(); return; }
      const to = m.currentTime + ms / 1000;
      if (m.tagName === 'VIDEO') { m.addEventListener('seeked', ok, { once: true }); real.set(ok, 400); } else ok();
      m.currentTime = to % m.duration;
    })));
  };

  const run = async (fn, args) => { try { fn(...args); } catch (e) { console.error(e); } await null; };
  window.__tick = async (ms, frame = true) => {
    const to = now + ms;
    for (let guard = 0; guard < 5000; guard++) {
      let next = null;
      for (const t of timers.values()) if (t.at <= to && (!next || t.at < next.at)) next = t;
      if (!next) break;
      now = Math.max(now, next.at);
      if (next.every) next.at += next.every; else timers.delete(next.id);
      await run(next.fn, next.args);
    }
    now = to;
    if (!frame) return;
    const batch = raf;
    raf = new Map();
    for (const fn of batch.values()) await run(fn, [now]);
  };
  window.__wait = ms => new Promise(ok => real.set(ok, ms));
};

/** Runs in the page once it is up: a plain dot under each finger, in the top layer so that a dialog cannot cover it. */
const DOTS = () => {
  const p = document.createElement('div');
  p.id = 'film-touch';
  p.popover = 'manual';
  p.style.cssText = 'position:fixed;inset:auto;left:0;top:0;margin:0;padding:0;border:0;background:none;overflow:visible;width:0;height:0;pointer-events:none;';
  for (let i = 0; i < 2; i++) {
    const d = document.createElement('i');
    d.style.cssText = 'position:absolute;left:-23px;top:-23px;width:46px;height:46px;box-sizing:border-box;border-radius:50%;background:rgba(20,20,20,.34);border:2.5px solid rgba(255,255,255,.95);opacity:0;';
    p.append(d);
  }
  document.documentElement.append(p);
  p.showPopover();
  let shown = 0;
  /** `list` is [x, y, how much of it is there] for each finger. */
  window.__dots = list => {
    const open = document.querySelectorAll('dialog[open], [popover]:popover-open').length;
    if (open !== shown) { p.hidePopover(); p.showPopover(); shown = document.querySelectorAll('dialog[open], [popover]:popover-open').length; }
    [...p.children].forEach((d, i) => {
      const [x, y, on] = list[i] ?? [0, 0, 0];
      d.style.transform = `translate(${x}px,${y}px) scale(${1.25 - 0.25 * on})`;
      d.style.opacity = on;
    });
  };
};

export const EASE = {
  linear: t => t,
  inOut: t => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2),
  soft: t => (1 - Math.cos(Math.PI * t)) / 2,
  out: t => 1 - (1 - t) ** 3,
  in: t => t ** 3,
};

let server = null;
/** The app, up and on a clean profile. `path` may be '/collage.html'. */
export async function open(path = '/', { w = W, h = H, scale = SCALE * W / w, prefs = {}, agent } = {}) {
  server ??= await serve(0);
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({
    executablePath: shell(),
    args: [...GPU, '--deterministic-mode', '--enable-begin-frame-control', '--run-all-compositor-stages-before-draw',
      // No slop: on the move that passes it Chromium hands the page two moves in one frame and none in the next.
      '--touch-slop-distance=0', '--hide-scrollbars', `--force-device-scale-factor=${scale}`, `--window-size=${w},${h}`],
  });
  const ctx = await browser.newContext({ viewport: null, serviceWorkers: 'block', ...(agent ? { userAgent: agent } : {}) });
  await ctx.addInitScript(CLOCK);
  await ctx.addInitScript(p => { for (const [k, v] of Object.entries(p)) localStorage.setItem(k, v); }, { 'mbrd.timeline': '0', 'mbrd.quality': 'full', ...prefs });
  // Files for the boards and the drops, straight from disk.
  await ctx.route('**/__disk/**', r => {
    const file = decodeURIComponent(new URL(r.request().url()).pathname.slice('/__disk/'.length));
    return r.fulfill({ body: readFileSync(file) });
  });
  const page = await ctx.newPage();
  // What makes it a phone to the app (onSmallScreen(), canvas/viewport.ts): a finger points, and 640px or less.
  const touch = await ctx.newCDPSession(page);
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const { gpu } = await (await browser.newBrowserCDPSession()).send('SystemInfo.getInfo');
  if (gpu.featureStatus.rasterization !== 'enabled_force' || gpu.featureStatus.gpu_compositing !== 'enabled') throw new Error(`not drawing on the card: ${JSON.stringify(gpu.featureStatus)}`);
  const cdp = await ctx.newCDPSession(page);
  const s = new Set_(browser, page, cdp);
  page.on('pageerror', e => console.log('  page error:', e.message.slice(0, 200)));
  page.on('console', m => { if (m.type() === 'error' && !/Service Worker|sw:|ERR_/.test(m.text())) console.log('  console:', m.text().slice(0, 200)); });
  await page.goto(origin + path, { waitUntil: 'commit' });
  await page.waitForLoadState('load');
  if (path === '/') {
    await s.until(() => !!window.mbrd?.board && window.mbrd.board.items.length > 0 && !document.getElementById('splash'));
  }
  await s.settle(30);
  await page.evaluate(DOTS);
  if (!await page.evaluate(() => matchMedia('(pointer: coarse) and (max-width: 640px)').matches)) throw new Error('the app does not take this for a phone');
  return s;
}

export function done() { server?.close(); server = null; }

class Set_ {
  // An hour ahead of the computer's own clock: behind it, Chromium moves CSS animations on by real time.
  t = Number(process.hrtime.bigint() / 1_000_000n) + 3.6e6;
  out = null;
  /** Where the fingers are, [x, y] each, and how much of their dots is seen. */
  fingers = [];
  seen = 0;
  pressed = false;
  constructor(browser, page, cdp) { Object.assign(this, { browser, page, cdp }); }

  /** One frame of 1/60 s. `take` answers its picture. */
  async frame(take = false) {
    this.t += 1000 / 60;
    await this.page.evaluate(ms => window.__tick?.(ms).then(() => window.__seek(ms)), 1000 / 60);
    const r = await this.cdp.send('HeadlessExperimental.beginFrame', {
      frameTimeTicks: this.t, interval: 1000 / 60,
      ...(take ? { screenshot: { format: 'png', optimizeForSpeed: true } } : {}),
    });
    return take ? Buffer.from(r.screenshotData ?? '', 'base64') : null;
  }

  /** Unfilmed frames, with real time between them for what decodes in the background. */
  async settle(n = 30, real = 8) {
    for (let i = 0; i < n; i++) { await this.frame(); if (real) await this.page.evaluate(ms => window.__wait(ms), real); }
  }

  /** Unfilmed frames until `test` holds in the page. */
  async until(test, arg, limit = 40_000) {
    const end = Date.now() + limit;
    while (!(await this.page.evaluate(test, arg).catch(() => false))) {
      if (Date.now() > end) throw new Error(`never: ${test}`);
      await this.settle(2);
    }
  }

  /** Wait in real time only, so that something read from disk lands on this very frame. */
  async instant(test, arg, limit = 20_000) {
    const end = Date.now() + limit;
    while (!(await this.page.evaluate(test, arg))) {
      if (Date.now() > end) throw new Error(`never: ${test}`);
      await this.page.evaluate(async () => { await window.__wait(3); await window.__tick(0.01, false); });
    }
  }

  /** Every picture on screen decoded, in real time. */
  async sharp() {
    await this.page.evaluate(() => Promise.race([window.__wait(1500), Promise.all([...document.images]
      .filter(i => i.src && i.getBoundingClientRect().width).map(i => i.decode().catch(() => {})))]));
  }

  roll(name) {
    const file = join(SHOTS, `${name}.mkv`);
    const ff = spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', '60', '-c:v', 'png', '-i', '-',
      '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv444p', ...KEEP, file], { stdio: ['pipe', 'inherit', 'inherit'] });
    this.out = { name, ff, frames: 0, began: Date.now(), ended: new Promise((ok, no) => ff.on('exit', c => (c ? no(new Error(`ffmpeg ${c}`)) : ok()))) };
  }

  async cut() {
    const { ff, ended, name, frames, began } = this.out;
    this.out = null;
    ff.stdin.end();
    await ended;
    console.log(`${name}: ${frames} frames, ${(frames / 60).toFixed(2)} s, drawn in ${Math.round((Date.now() - began) / 1000)} s`);
  }

  /** Real touches, not waited for: the page answers them with the next frame. */
  input(type) {
    return this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : this.fingers.map(([x, y], id) => ({ x, y, id })) }).catch(e => console.log('  touch:', e.message));
  }

  /** `n` frames. `move` answers where the fingers are, and `cam` the board's view, both for 0..1; `each` is called before every frame. */
  async run(n, { move, cam, each } = {}) {
    for (let i = 1; i <= n; i++) {
      const p = i / n;
      let sent = null;
      if (move) { this.fingers = move(p); if (this.pressed) sent = this.input('touchMove'); }
      if (cam) await this.setView(cam(p));
      if (each) await each(p, i);
      // A photo that has been put on the board shows once it is decoded: here in real time, so within the frame.
      await this.page.evaluate(async () => { for (let i = 0; i < 80 && document.querySelector('.is-arriving'); i++) await window.__wait(4); });
      // The dot is there two frames after the touch and goes over ten once it lifts.
      this.seen = this.pressed ? Math.min(1, this.seen + 0.5) : Math.max(0, this.seen - 0.1);
      await this.page.evaluate(l => window.__dots?.(l), this.fingers.map(([x, y]) => [x, y, this.seen]));
      // Nothing changed on screen answers no picture: the last one stands.
      let png = await this.frame(!!this.out);
      if (this.out && !png.length) png = this.out.last ?? Buffer.alloc(0);
      if (this.out) {
        if (!png.length) continue;
        if (!this.out.ff.stdin.write(png)) await new Promise(ok => this.out.ff.stdin.once('drain', ok));
        this.out.last = png;
        this.out.frames++;
      }
      await sent;
    }
  }

  async down(...at) { this.fingers = at; this.pressed = true; const p = this.input('touchStart'); await this.run(1); await p; }
  async up() { this.pressed = false; const p = this.input('touchEnd'); await this.run(1); await p; }

  view() { return this.page.evaluate(() => ({ x: window.mbrd.vp.pan.x, y: window.mbrd.vp.pan.y, zoom: window.mbrd.vp.zoom })); }
  setView(v) { return this.page.evaluate(v => window.mbrd.vp.setView({ x: v.x, y: v.y }, v.zoom), v); }
  cmd(name, ...args) { return this.page.evaluate(([n, a]) => { void window.mbrd.cmds[n](...a); }, [name, args]); }
  /** The middle of an element, on screen. */
  spot(sel) { return this.page.evaluate(q => { const r = document.querySelector(q).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, sel); }
  /** A board point on screen. */
  screen(x, y) { return this.page.evaluate(([x, y]) => { const { vp } = window.mbrd, p = vp.toScreen(x, y); return [p.x + vp.left, p.y + vp.top]; }, [x, y]); }

  /** Drop files from disk on the page at a point, as a drag from a folder does. */
  async drop(files, x, y, over = false) {
    await this.page.evaluate(async ({ files, x, y, over }) => {
      const dt = new DataTransfer();
      for (const f of files) {
        const blob = await (await fetch(`/__disk/${encodeURIComponent(f.path)}`)).blob();
        dt.items.add(new File([blob], f.name, { type: f.type, lastModified: 1789000000000 }));
      }
      const fire = type => dispatchEvent(new DragEvent(type, { dataTransfer: dt, clientX: x, clientY: y, bubbles: true, cancelable: true }));
      if (over) { fire('dragenter'); fire('dragover'); window.__drop = () => fire('drop'); return; }
      fire('dragover'); fire('drop');
    }, { files, x, y, over });
  }

  /** Open a packed board (boards.mjs), and wait until it is drawn. */
  async load(path, name = 'board.mbrd') {
    const was = await this.page.evaluate(() => window.mbrd.board.title);
    await this.drop([{ path, name, type: 'application/vnd.mbrd+zip' }], W / 2, H / 2);
    await this.until(t => window.mbrd.board.title !== t, was);
    await this.settle(60, 12);
    await this.sharp();
    await this.settle(150, 2);
  }

  async still(file) { const b = await this.frame(true); await sharp(b).toFile(file); }
  close() { return this.browser.close(); }
}

/** A view between two, the zoom by ratio and the point under the middle steady with it. */
export function lerpView(a, b, k) {
  const zoom = a.zoom * (b.zoom / a.zoom) ** k;
  // pan is the board point in the middle, which moves with 1/zoom when a zoom is about a fixed point.
  const r = Math.abs(Math.log(a.zoom / b.zoom)) < 1e-3 ? k : (1 / zoom - 1 / a.zoom) / (1 / b.zoom - 1 / a.zoom);
  return { x: a.x + (b.x - a.x) * r, y: a.y + (b.y - a.y) * r, zoom };
}
