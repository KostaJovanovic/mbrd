// Opens an old version of the app (its web/ folder, unpacked by versions.sh) in a headless
// browser, puts a board on it, and takes pictures of it for the patch notes. The scenes are in
// scenes.mjs. The photos and files are the trailer's (../trailer-2026-12-26/source).

import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeZip } from '../../web/assets/js/storage/zip.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(HERE, '..', '..');
const require = createRequire(join(ROOT, 'desktop', 'package.json'));
export const sharp = require('sharp');
const { chromium } = require('playwright');

export const SRC = join(ROOT, 'research', 'trailer-2026-12-26', 'source');
const OLD = process.env.MBRD_OLD || 'J:/cache/temp/mbrd-old';
export const OUT = join(HERE, 'out');
mkdirSync(OUT, { recursive: true });
const INFO = JSON.parse(readFileSync(join(SRC, 'photos.json')));

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.avif': 'image/avif', '.woff2': 'font/woff2', '.wasm': 'application/wasm' };

/** One version's web/ folder on a port of its own. */
function serve(n) {
  const web = normalize(join(OLD, String(n), 'web'));
  if (!existsSync(web)) throw new Error(`version ${n} is not unpacked: bash versions.sh ${n}`);
  const server = createServer((req, res) => {
    let file = normalize(join(web, decodeURIComponent(new URL(req.url, 'http://x').pathname)));
    if (!file.startsWith(web)) { res.writeHead(403).end(); return; }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!extname(file) && existsSync(`${file}.html`)) file += '.html';
    if (!existsSync(file)) { res.writeHead(404).end(); return; }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  return new Promise(ok => server.listen(0, '127.0.0.1', () => ok(server)));
}

// Playwright's headless shell: headless Edge draws no AVIF, and the wallpaper is AVIF.
function shell() {
  const at = process.env.PLAYWRIGHT_BROWSERS_PATH || 'J:/cache/ms-playwright';
  const dir = readdirSync(at).filter(d => d.startsWith('chromium_headless_shell')).sort().pop();
  return join(at, dir, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe');
}
let browser = null;
export const browserOf = async () => (browser ??= await chromium.launch({ executablePath: shell(), args: ['--hide-scrollbars', '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] }));
export const closeAll = async () => { await browser?.close(); browser = null; };

// --- A board file --------------------------------------------------------------

/** What the photos are called on the board. */
const NAMES = { 'sea-1050': 'cliffs', 'sea-870': 'lighthouse', 'sea-1069': 'jellyfish', 'travel-77': 'jetty', 'sea-13': 'shingle', 'sea-49': 'white town',
  'travel-947': 'terrace', 'sea-846': 'green wave', 'dusk-867': 'old pier', 'sea-640': 'tideline', 'sea-909': 'swell', 'sea-609': 'pebbles', 'sea-626': 'headland',
  'flowers-696': 'tulips', 'flowers-360': 'lilies', 'flowers-106': 'blossom', 'green-306': 'water lily', 'flowers-152': 'petunia', 'flowers-976': 'morning tulips',
  'green-189': 'after rain', 'green-940': 'succulents', 'green-935': 'frog', 'warm-553': 'bench', 'snow-906': 'matterhorn', 'green-434': 'lake', 'home-431': 'coffee',
  'animals-1062': 'pug', 'green-977': 'mushroom', 'night-901': 'aurora' };

// x, y are a card's middle, y up, as in the app. A photo takes its height from its width.
export const P = (name, x, y, w = 280, more = {}) => ({ photo: name, x, y, w, ...more });
export const N = (text, x, y, tint = 1, w = 220, h = 200) => ({ type: 'note', name: text.split('\n')[0].replace(/^#+ /, ''), x, y, w, h, meta: { text, tint } });
export const C = (hex, x, y, w = 128, h = 160) => ({ type: 'swatch', name: hex.toUpperCase(), x, y, w, h, meta: { hex } });
export const L = (url, name, x, y, w = 270, h = 135) => ({ type: 'link', name, x, y, w, h, meta: { url } });
export const F = (type, path, name, x, y, w, h, mime, meta = {}) => ({ type, path, name, x, y, w, h, meta: { mime, ...meta } });
export const T = (x, y, w = 420, h = 150) => ({ type: 'title', x, y, w, h });
export const S = (mark, x, y, rot = 0, size = 92) => ({ type: 'sticker', name: mark, x, y, w: size, h: size, rot, meta: { shape: `s-${mark}` } });
export const FENCE = (name, x, y, w, h, meta = {}) => ({ type: 'fence', name, x, y, w, h, meta });
export const TUNE = (x, y, w = 270) => F('audio', join(SRC, 'made', 'tune.wav'), 'Porch tune.wav', x, y, w, 157, 'audio/wav', { duration: 16 });
export const MODEL = (name, x, y, w = 250) => F('model', join(SRC, 'made', `${name}.ply`), `${name}.ply`, x, y, w, w, 'model/ply');
export const VIDEO = (name, x, y, w = 420) => F('video', join(SRC, 'clips', `${name}.webm`), `${name[0].toUpperCase()}${name.slice(1)}.webm`, x, y, w, w * 9 / 16, 'video/webm', { duration: 8 });

export async function pack({ title = 'By the sea', items, joins = [], look, settings = {}, extra = {}, manifest = {} }) {
  const entries = new Map(), out = [];
  let z = 0;
  for (const c of items) {
    const file = c.photo ? join(SRC, 'photos', `${c.photo}.jpg`) : c.path;
    const { photo, path, ...it } = c;
    const info = photo && INFO[`${photo}.jpg`];
    const name = c.name ?? (photo ? `${NAMES[photo] ?? photo.split('-')[0]}.jpg` : title);
    const item = { id: c.type === 'title' ? '__title__' : `i${z}`, type: photo ? 'image' : c.type, rot: 0, z: c.type === 'fence' ? -9 : ++z, asset: null, ...it, name, meta: { ...c.meta } };
    if (c.type === 'title') item.name = title;
    if (photo) item.h = c.h ?? Math.round(c.w * info.h / info.w);
    if (file) {
      const bytes = photo ? await sharp(file).resize({ width: 1200, withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer() : readFileSync(file);
      const hash = createHash('sha256').update(bytes).digest('hex'), ext = file.split('.').pop();
      entries.set(`assets/${hash}.${ext}`, bytes);
      item.asset = { hash, embedded: true };
      item.meta = { ...(photo ? { mime: 'image/jpeg' } : {}), ...item.meta, ext, size: bytes.length, origName: name, sized: true };
    }
    out.push(item);
  }
  const id = key => (typeof key === 'number' ? out[key].id : out.find(i => i.name === key).id);
  const now = new Date(Date.UTC(2026, 8, 12)).toISOString();
  const board = {
    title, view: { pan: { x: 0, y: 0 }, zoom: 0.6 },
    settings: { grid: true, axes: false, snap: false, hud: false, gridStyle: 'dots', gridStep: 64, spacing: 32, ...(look ? { appearance: look } : {}), ...settings },
    items: out, connections: joins.map(([a, b]) => [id(a), id(b)]), ...extra,
  };
  const zip = await writeZip([
    ['mimetype', Buffer.from('application/vnd.mbrd+zip')],
    ['manifest.json', Buffer.from(JSON.stringify({ format: 'mbrd', version: 1, app: 'mbrd', created: now, modified: now, title, requires: [], ...manifest }))],
    ['board.json', Buffer.from(JSON.stringify(board))], ...entries,
  ].map(([name, data]) => ({ name, data, compress: false })));
  return Buffer.from(await zip.arrayBuffer());
}

// --- The app -------------------------------------------------------------------

/**
 * Version `n`, up and empty. `whimsy` 0 is Softish, 1 the middle, 2 Harsh. `phone` is a
 * 390 by 844 screen with touch. `prefs` go into localStorage before the app starts.
 */
export async function open(n, { w = 1280, h = 800, scale = 2, whimsy = 1, look = {}, phone = false, dark = false, prefs = {}, path = '/', timeline = false } = {}) {
  await browserOf();
  const server = await serve(n);
  const ctx = await browser.newContext({
    viewport: phone ? { width: 390, height: 844 } : { width: w, height: h }, deviceScaleFactor: phone ? 3 : scale,
    isMobile: phone, hasTouch: phone, colorScheme: dark ? 'dark' : 'light', serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'],
  });
  await ctx.addInitScript(p => { for (const [k, v] of Object.entries(p)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v); },
    { 'mbrd.appearance': JSON.stringify({ whimsy, ...look }), 'mbrd.timeline': timeline ? '1' : '0', ...prefs });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message.slice(0, 160)));
  await page.goto(`http://127.0.0.1:${server.address().port}${path}`);
  const s = new App(n, page, ctx, server, errors);
  if (path.startsWith('/') && !path.includes('.html') && !path.startsWith('/patch')) {
    await page.waitForFunction(() => !!window.mbrd?.cmds && !document.getElementById('splash'), null, { timeout: 15000 });
  }
  await s.rest(700);
  return s;
}

/** App.shot() for any page. */
export async function shotOf(page, name, { x, y, w } = {}) {
  const size = page.viewportSize();
  w = Math.min(w ?? size.width, size.width, size.height * 1.6);
  const h = w / 1.6;
  const left = Math.max(0, Math.min(size.width - w, (x ?? size.width / 2) - w / 2));
  const top = Math.max(0, Math.min(size.height - h, (y ?? size.height / 2) - h / 2));
  const png = await page.screenshot({ clip: { x: left, y: top, width: w, height: h } });
  await sharp(png).resize(880, 550, { fit: 'cover' }).webp({ quality: 86 }).toFile(join(OUT, `${name}.webp`));
}

class App {
  constructor(n, page, ctx, server, errors) { Object.assign(this, { n, page, ctx, server, errors }); }
  rest(ms = 500) { return this.page.waitForTimeout(ms); }
  eval(fn, arg) { return this.page.evaluate(fn, arg); }
  cmd(name, ...args) { return this.page.evaluate(([n, a]) => { void window.mbrd.cmds[n](...a); }, [name, args]); }

  /** Files dropped on the page: [{ name, type, body: Buffer } or { path, name, type }]. */
  async drop(files, x, y) {
    const size = this.page.viewportSize();
    const list = files.map(f => ({ name: f.name, type: f.type ?? '', b64: (f.body ?? readFileSync(f.path)).toString('base64') }));
    await this.page.evaluate(({ list, x, y }) => {
      const dt = new DataTransfer();
      for (const f of list) dt.items.add(new File([Uint8Array.from(atob(f.b64), c => c.charCodeAt(0))], f.name, { type: f.type, lastModified: 1789000000000 }));
      const at = document.elementFromPoint(x, y) ?? window;
      for (const type of ['dragenter', 'dragover', 'drop']) at.dispatchEvent(new DragEvent(type, { dataTransfer: dt, clientX: x, clientY: y, bubbles: true, cancelable: true }));
    }, { list, x: x ?? size.width / 2, y: y ?? size.height / 2 });
  }

  /** Open a board made by pack(), and look at it: `view` is { x, y, zoom }, or the whole board. */
  async board(spec, view) {
    const count = spec.items.length;
    await this.drop([{ name: 'board.mbrd', type: 'application/vnd.mbrd+zip', body: await pack(spec) }]);
    await this.page.waitForFunction(c => window.mbrd.board.items.length >= c - 1, count, { timeout: 15000 });
    await this.rest(900);
    if (view) await this.view(view); else { await this.cmd('fit'); await this.rest(900); }
    await this.sharp();
  }
  async view({ x = 0, y = 0, zoom = 1 }) {
    await this.page.evaluate(v => {
      const { vp } = window.mbrd;
      if (vp.setView) vp.setView({ x: v.x, y: v.y }, v.zoom);
      else { vp.pan.x = v.x; vp.pan.y = v.y; vp.zoom = v.zoom; }
    }, { x, y, zoom });
    await this.rest(700);
  }
  /** Every picture on screen decoded. */
  async sharp() {
    await this.page.evaluate(() => Promise.race([new Promise(ok => setTimeout(ok, 2500)), Promise.all([...document.images].filter(i => i.src).map(i => i.decode().catch(() => {})))]));
    await this.rest(300);
  }
  /** A card's box on screen, by its name. */
  async card(name) {
    return this.page.evaluate(name => {
      const it = window.mbrd.board.items.find(i => i.name === name || i.name?.startsWith(name));
      const el = it && (document.querySelector(`[data-id="${it.id}"]`) ?? document.getElementById(it.id));
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { id: it.id, x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height, left: r.left, top: r.top };
    }, name);
  }
  async box(sel) { return this.page.locator(sel).first().boundingBox(); }
  async rightClick(x, y) { await this.page.mouse.click(x, y, { button: 'right' }); await this.rest(500); }
  /** Press what carries this text or label, wherever it is. */
  async press(text, sel = 'button, [role^=menuitem], label, summary, a') {
    await this.page.locator(sel).filter({ hasText: text, visible: true }).first().click();
    await this.rest(500);
  }
  /** Hide furniture that is not what the picture is about. */
  hide(css) { return this.page.addStyleTag({ content: `${css} { visibility: hidden !important }` }); }

  /**
   * A picture 880 by 550. `at` is its middle and `w` its width, in the page's pixels; without
   * them the whole window. `name` is the file's.
   */
  shot(name, at) { return shotOf(this.page, name, at); }
  /** The whole window as it is, to find things in. */
  async peek(name = 'peek') { const to = `J:/cache/temp/peek/${this.n}-${name}.png`; mkdirSync(dirname(to), { recursive: true }); await this.page.screenshot({ path: to, scale: 'css' }); return to; }
  /** The whole phone screen in full detail, for strips(). */
  async tall(name) { const to = `J:/cache/temp/peek/${this.n}-${name}-tall.png`; await this.page.screenshot({ path: to }); return to; }
  /** Every animation stopped where it is, so that a picture can be taken half way through one. */
  async freeze(at) { await this.page.evaluate(at => { for (const a of document.getAnimations()) { a.pause(); if (at != null) a.currentTime = at * (a.effect.getComputedTiming().endTime || 0); } }, at); }
  async close() { await this.ctx.close(); this.server.closeAllConnections(); this.server.close(); }
}

// --- Layouts and odds and ends ---------------------------------------------------

const ratioOf = name => { const i = INFO[`${name}.jpg`]; return i.w / i.h; };
/** Cards in rows, each row centred on the board. A photo is `high` tall; x and y are set here. */
export function rows(list, { high = 220, gap = 36, x = 0, y = 0 } = {}) {
  const out = [];
  for (const [r, row] of list.entries()) {
    const wide = c => (c.photo ? high * ratioOf(c.photo) : c.w);
    let at = x - row.reduce((s, c) => s + wide(c) + gap, -gap) / 2;
    for (const c of row) {
      const w = wide(c);
      out.push({ ...c, x: Math.round(at + w / 2), y: Math.round(y + ((list.length - 1) / 2 - r) * (high + gap)), w: Math.round(w), ...(c.photo ? { h: high } : {}) });
      at += w + gap;
    }
  }
  return out;
}

/** A model as .stl, for the versions that do not read a coloured .ply. */
export function STL(name, x, y, w = 230) {
  const [head, body] = readFileSync(join(SRC, 'made', `${name}.ply`), 'latin1').split('end_header\n');
  const nv = +head.match(/vertex (\d+)/)[1], lines = body.trim().split('\n').map(l => l.trim().split(/\s+/).map(Number));
  const v = lines.slice(0, nv), f = lines.slice(nv), b = Buffer.alloc(84 + f.length * 50);
  b.writeUInt32LE(f.length, 80);
  f.forEach((t, i) => t.slice(1, 4).forEach((k, j) => [0, 1, 2].forEach(a => b.writeFloatLE(v[k][a], 84 + i * 50 + 12 + j * 12 + a * 4))));
  const to = `J:/cache/temp/${name}.stl`;
  writeFileSync(to, b);
  return F('model', to, `${name}.stl`, x, y, w, w, 'model/stl');
}

/** Pictures side by side in one, each cut to an equal strip: the same place in several looks. */
export async function strips(name, files, position = 'centre') {
  const gap = 6, w = Math.floor((880 - gap * (files.length - 1)) / files.length);
  const parts = await Promise.all(files.map(async (f, i) => ({ input: await sharp(f).resize(w, 550, { fit: 'cover', position }).toBuffer(), left: i * (w + gap), top: 0 })));
  await sharp({ create: { width: 880, height: 550, channels: 3, background: '#ffffff' } }).composite(parts).webp({ quality: 86 }).toFile(join(OUT, `${name}.webp`));
}
