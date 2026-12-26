// Films the README's pictures and GIFs (.github/readme/) off the real app, headless.
//   node research/readme-media-2026-12-26/make.mjs <drop|timeline|looks|zoom|collage|stills|board> ...
// The filming itself, and the Unsplash photos, are the trailer's (../trailer-2026-12-26):
// run its source/get-photos.mjs, source/get-clips.mjs and scenes.mjs first. `board` packs
// tools/screenshot-board.mbrd, which tools/gen-screenshots.mjs shoots. Raw films go to TEMP.
// Needs desktop/node_modules, ffmpeg and Edge.

import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeZip } from '../../web/assets/js/storage/zip.ts';
import { HERE as TRAILER, ROOT, done, open, sharp } from '../trailer-2026-12-26/film.mjs';

const PHOTOS = join(TRAILER, 'source', 'photos');
const INFO = JSON.parse(readFileSync(join(TRAILER, 'source', 'photos.json')));
const OUT = join(ROOT, '.github', 'readme');
const RAW = join(tmpdir(), 'readme-media');
mkdirSync(OUT, { recursive: true });
mkdirSync(RAW, { recursive: true });
const VIEW = { w: 1100, h: 688, prefs: { 'mbrd.timeline': '0' } };

// --- Boards ------------------------------------------------------------------

/** What the photos are called on the board; Softish prints it under them. */
const NAMES = {
  'sea-1050': 'cliffs', 'sea-870': 'lighthouse', 'sea-1069': 'jellyfish', 'travel-77': 'jetty', 'sea-13': 'shingle', 'sea-49': 'white town',
  'travel-947': 'terrace', 'sea-846': 'green wave', 'dusk-867': 'old pier', 'sea-640': 'tideline', 'sea-909': 'swell', 'sea-609': 'pebbles',
  'sea-626': 'headland', 'flowers-696': 'tulips', 'flowers-360': 'lilies', 'flowers-106': 'blossom', 'green-306': 'water lily',
  'green-530': 'terrarium', 'flowers-82': 'cherry', 'green-940': 'succulents', 'flowers-152': 'petunia', 'flowers-976': 'morning tulips',
  'green-189': 'after rain', 'flowers-798': 'daisy', 'green-935': 'frog',
};
const MADE = join(TRAILER, 'source', 'made'), CLIPS = join(TRAILER, 'source', 'clips');
const P = name => ({ photo: name });
const N = (text, tint, w = 220, h = 200) => ({ type: 'note', name: text.split('\n')[0].replace(/^#+ /, ''), w, h, meta: { text, tint } });
const C = hex => ({ type: 'swatch', name: hex.toUpperCase(), w: 128, h: 160, meta: { hex } });
/** A card of a file. `pic` is the picture it shows, [the meta key, its path]: a PDF's first page. */
const F = (type, path, name, w, h, mime, meta = {}, pic = null) => ({ type, path, name, w, h, pic, meta: { mime, ...meta } });
const L = (url, name, w = 270, h = 135) => ({ type: 'link', name, w, h, meta: { url } });
const jelly = w => F('video', join(CLIPS, 'jelly.webm'), 'Deep water.webm', w, w * 9 / 16, 'video/webm', { duration: 8 });
const lavender = w => F('video', join(CLIPS, 'lavender.webm'), 'Lavender.webm', w, w * 9 / 16, 'video/webm', { duration: 8 });
const tune = (w = 270) => F('audio', join(MADE, 'tune.wav'), 'Porch tune.wav', w, 157, 'audio/wav', { duration: 16 });
/** A clip small enough to commit. */
const small = c => {
  const to = join(RAW, `small-${c.name}`);
  if (spawnSync('ffmpeg', ['-y', '-v', 'error', '-t', '3', '-i', c.path, '-vf', 'scale=640:-2', '-an', '-c:v', 'libvpx-vp9', '-crf', '38', '-b:v', '0', to], { stdio: 'inherit' }).status) throw new Error(to);
  return { ...c, path: to, meta: { ...c.meta, duration: 3 } };
};
const face = (file, family, w = 270, h = 176) => ({ ...F('font', join(ROOT, 'web', 'assets', 'fonts', file), family, w, h, 'font/woff2', { text: 'Aa Bb Cc' }), asset: { family } });
/** An archive of these photos. */
async function archive(name, photos, w = 270) {
  const zip = await writeZip(photos.map(p => ({ name: `${p}.jpg`, data: readFileSync(join(PHOTOS, `${p}.jpg`)), compress: false })));
  writeFileSync(join(RAW, name), Buffer.from(await zip.arrayBuffer()));
  return F('archive', join(RAW, name), name, w, 192, 'application/zip');
}
const tile = (...shots) => ({ type: 'style-tile', name: 'Style tile', w: 270, h: 340, meta: { shots } });
const SPACE = h => ({ space: true, h });
const shape = (name, w = 250) => F('model', join(MADE, `${name}.ply`), `${name}.ply`, w, w, 'model/ply');
const words = (name, text, w = 270, h = 280) => { writeFileSync(join(RAW, name), text); return F('text', join(RAW, name), name, w, h, 'text/markdown'); };

/** A one-page PDF made here, with the picture of it a card shows. */
async function leaflet(name, title, lines, colour) {
  const { chromium } = createRequire(join(ROOT, 'desktop', 'package.json'))('playwright');
  const browser = await chromium.launch({ channel: 'msedge' });
  const page = await browser.newPage({ viewport: { width: 420, height: 594 }, deviceScaleFactor: 1.5 });
  await page.setContent(`<style>@page { size: 420px 594px; margin: 0 } body { margin: 0; width: 420px; height: 594px; box-sizing: border-box; padding: 40px;
    background: #fbfaf6; color: #20242a; font: 17px/1.75 Georgia } h1 { font: 700 46px/1 Georgia; margin: 0 0 22px } svg { width: 340px; display: block; margin: 0 0 24px }</style>
    <h1>${title}</h1><svg viewBox="0 0 340 150"><rect width="340" height="150" fill="#eef0e8"/><path d="M12 128 C 60 60, 90 140, 140 84 S 220 20, 256 70 S 310 60, 326 22" fill="none" stroke="${colour}" stroke-width="4" stroke-dasharray="9 7"/>
    <circle cx="12" cy="128" r="7" fill="${colour}"/><circle cx="326" cy="22" r="7" fill="${colour}"/></svg>${lines.map(l => `<div>${l}</div>`).join('')}`);
  const pdf = join(RAW, name), thumb = join(RAW, `${name}.jpg`);
  await page.pdf({ path: pdf, width: '420px', height: '594px', printBackground: true });
  await page.screenshot({ path: thumb, type: 'jpeg', quality: 86 });
  await browser.close();
  // An image card that draws its preview, as an import makes it.
  return F('image', pdf, name, 250, 354, 'application/pdf', {}, ['preview', thumb]);
}

/**
 * Pack a board. Either `rows` of cards about `high` tall, each row centred, or `cols` of cards
 * `wide` across, each column centred; two cards in an array share a column's width. x, y are a
 * card's middle, y up. `px` shrinks the photos to that width.
 */
async function pack(to, { title, rows, cols, high = 300, wide = 280, gap = 30, look, stickers = [], joins = [], fences = [], piece = null, px = 0 }) {
  const entries = new Map(), items = [], ids = {};
  let z = 0, seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
  const add = (path, bytes) => {
    const hash = createHash('sha256').update(bytes).digest('hex');
    entries.set(`assets/${hash}.${path.split('.').pop()}`, bytes);
    return hash;
  };
  const put = (type, x, y, w, h, name, extra) => {
    const id = type === 'title' ? '__title__' : `${type}${z}`;
    items.push({ id, type, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), rot: 0, z: type === 'fence' ? -9 : ++z, name, asset: null, meta: {}, ...extra });
    return id;
  };
  const card = async (c, x, y, w, h) => {
    if (c.space) return;
    if (c.title) { put('title', x, y, w, h, title); return; }
    const path = c.photo ? join(PHOTOS, `${c.photo}.jpg`) : c.path, type = c.photo ? 'image' : c.type;
    if (!path) { ids[c.name] = put(type, x, y, w, h, c.name, { meta: c.meta }); return; }
    const bytes = c.photo && px ? await sharp(path).resize({ width: px }).jpeg({ quality: 80, mozjpeg: true }).toBuffer() : readFileSync(path);
    const name = c.photo ? `${NAMES[c.photo] ?? c.photo}.jpg` : c.name;
    ids[c.photo ?? name] = put(type, x, y, w, h, name, { asset: { hash: add(path, bytes), embedded: true, ...c.asset },
      meta: { mime: 'image/jpeg', ...c.meta, ext: path.split('.').pop(), size: bytes.length, origName: name, sized: true, ...(c.pic ? { [c.pic[0]]: add(c.pic[1], readFileSync(c.pic[1])) } : {}) } });
  };
  const ratio = c => INFO[`${c.photo}.jpg`].w / INFO[`${c.photo}.jpg`].h;
  for (const [r, row] of (rows ?? []).entries()) {
    const across = c => (c.photo ? high * ratio(c) : c.title ? 420 : c.w);
    let x = -(row.reduce((s, c) => s + across(c) + gap, -gap)) / 2;
    const y = ((rows.length - 1) / 2 - r) * (high + gap);
    for (const c of row) {
      await card(c, x + across(c) / 2, y + (c.title ? 0 : rnd() * 26), across(c), c.photo ? high : c.title ? 150 : c.h);
      x += across(c) + gap;
    }
  }
  for (const [i, col] of (cols ?? []).entries()) {
    const down = (c, w) => (Array.isArray(c) ? Math.max(...c.map(one => down(one, (w - gap / 2) / 2))) : c.photo ? w / ratio(c) : c.title ? 130 : c.type === 'video' ? w * 9 / 16 : c.h);
    const x = (i - (cols.length - 1) / 2) * (wide + gap);
    let y = col.reduce((s, c) => s + down(c, wide) + gap, -gap) / 2;
    for (const c of col) {
      const h = down(c, wide), half = (wide - gap / 2) / 2;
      if (Array.isArray(c)) for (const [k, one] of c.entries()) await card(one, x + (k - 0.5) * (half + gap / 2), y - h / 2, half, h);
      else await card(c, x, y - h / 2, wide, h);
      y -= h + gap;
    }
  }
  for (const [name, tint, ...on] of fences) {
    const at = on.map(k => items.find(i => i.id === ids[k])), lo = k => Math.min(...at.map(i => i[k[0]] - i[k[1]] / 2)), hi = k => Math.max(...at.map(i => i[k[0]] + i[k[1]] / 2));
    const l = lo('xw') - 16, r = hi('xw') + 16, b = lo('yh') - 16, t = hi('yh') + 46;
    put('fence', (l + r) / 2, (b + t) / 2, r - l, t - b, name, { meta: { tint } });
  }
  for (const [mark, on, dx, dy, rot] of stickers) {
    const at = items.find(i => i.id === ids[on]);
    put('sticker', at.x + dx * at.w / 2, at.y + dy * at.h / 2, 92, 92, mark, { rot, meta: { shape: `s-${mark}` } });
  }
  for (const it of items) if (it.type === 'style-tile') it.meta.shots = it.meta.shots.map(name => ids[name]);
  const now = new Date(Date.UTC(2026, 8, 12)).toISOString();
  const board = {
    title, view: { pan: { x: 0, y: 0 }, zoom: 0.5 },
    settings: { grid: true, axes: false, snap: false, hud: false, gridStyle: 'dots', gridStep: 64, spacing: 32, appearance: look },
    items, layouts: { desktop: items.map(({ id, x, y, w, h, rot, z }) => ({ id, x, y, w, h, rot, z })) },
    connections: joins.map(([a, b]) => [ids[a], ids[b]]),
    wallpaper: { show: true, middle: false, harsh: false, tone: false, piece, customs: [] },
  };
  const zip = await writeZip([
    ['mimetype', Buffer.from('application/vnd.mbrd+zip')],
    ['manifest.json', Buffer.from(JSON.stringify({ format: 'mbrd', version: 1, app: 'mbrd readme', created: now, modified: now, title, requires: [] }))],
    ['board.json', Buffer.from(JSON.stringify(board))], ...entries,
  ].map(([name, data]) => ({ name, data, compress: false })));
  writeFileSync(to, Buffer.from(await zip.arrayBuffer()));
  return to;
}

const COAST = {
  title: 'By the sea', gap: 64, piece: 'blue-2',
  rows: [
    [P('sea-1050'), P('sea-870'), { title: 1 }, P('sea-1069'), L('https://en.wikipedia.org/wiki/Lighthouse', 'Lighthouse'), P('travel-77')],
    [tune(), N('# Paint\nthe blue of the door, not of the water', 1), P('sea-49'), jelly(480), C('#e9c46a'), P('sea-846')],
    [P('dusk-867'), P('sea-640'), P('sea-909'), N('# Bring back\nflat stones and one good shell', 3), shape('Shell', 270), P('sea-626')],
  ],
  stickers: [['star', 'sea-1050', -0.86, 0.86, -9], ['heart', 'sea-846', 0.84, 0.8, 8]],
  joins: [['Paint', 'sea-49'], ['Bring back', 'Shell.ply']],
};
const GARDEN = {
  title: 'Garden',
  rows: [
    [P('flowers-696'), P('flowers-360'), { title: 1 }, P('flowers-106'), P('green-306')],
    [words('Planting.md', '- [x] tulips\n- [x] cherry\n- [ ] ferns by the wall\n- [ ] something for the frog\n\nWater in the **morning**, never at noon.\n', 250), lavender(500), shape('Jug', 240), C('#e2725b'), P('flowers-152')],
    [P('flowers-976'), P('green-189'), L('https://www.pinterest.com/search/pins/?q=cottage%20garden', 'Cottage gardens', 290, 145), P('green-940'), N('# Shade\nferns by the wall', 4), P('green-935')],
  ],
  stickers: [['heart', 'flowers-696', -0.86, 0.84, -8], ['star', 'flowers-152', 0.86, 0.82, 10]],
  joins: [['Shade', 'green-940']],
  look: { whimsy: 0, palette: 'tea-rose', vars: {} },
};
const NIGHT = {
  title: 'After dark',
  rows: [
    [P('night-901'), P('arch-893'), { title: 1 }, P('night-1022'), P('night-683')],
    [L('https://www.youtube.com/watch?v=FG0fTKAqZ5g', 'All Alone in the Night', 400, 225), P('night-967'), N('# Light\none lamp per frame', 1), shape('Knot', 260), P('arch-953')],
    [P('night-1042'), L('https://open.spotify.com/playlist/37i9dQZF1DWZeKCadgRdKQ', 'Deep Focus', 300, 170), C('#2de0a7'), C('#5b2a86'), P('night-537'), P('dusk-888'), P('arch-1081')],
  ],
  joins: [['All Alone in the Night', 'night-967']],
  look: { whimsy: 2, palette: 'orca', vars: {}, dark: true },
};
/** The one tools/gen-screenshots.mjs shoots. */
const CABIN = async () => ({
  title: 'Cabin trip', px: 720, wide: 280, gap: 28, look: { palette: 'neutral', vars: {}, whimsy: 1, auto: false },
  cols: [
    [{ title: 1 }, P('green-434'), await leaflet('Route.pdf', 'The way up', ['Leave by nine', 'Bread and cheese in the village', 'Left at the red barn', 'Key under the third stone'], '#c2553a')],
    [P('snow-906'), small(lavender(280)), P('home-431'), N('# Late October\nwood, wool and low light', 1, 280, 170)],
    [L('https://en.wikipedia.org/wiki/Log_cabin', 'Log cabin', 280, 140), P('home-1059'), P('animals-1062'), shape('Lamp', 230)],
    [P('warm-553'), tune(280), SPACE(6), [C('#c2553a'), C('#e9b44c')], [C('#4f6d4a'), C('#2f4858')], L('https://www.youtube.com/watch?v=aqz-KE-bpKQ', 'Big Buck Bunny', 280, 170)],
    [words('Packing.md', '- [x] wool socks\n- [x] the good knife\n- [ ] film for the camera\n- [ ] coffee, *lots*\n\n> Ask Mira about the blanket.\n', 280, 240), P('objects-531'), face('playfair-latin.woff2', 'Playfair', 280), L('https://open.spotify.com/playlist/37i9dQZF1DX4E3UdUs7fUx', 'Afternoon Acoustic', 280, 160)],
    [P('green-977'), tile('snow-906', 'warm-553', 'home-431'), await archive('Last year.zip', ['snow-1036'], 280)],
  ],
  fences: [['Palette', 2, '#C2553A', '#E9B44C', '#4F6D4A', '#2F4858']],
  stickers: [['star', 'snow-906', -0.84, 0.78, -9], ['heart', 'animals-1062', 0.7, 0.8, 8]],
  joins: [['Late October', 'animals-1062'], ['Log cabin', 'snow-906']],
});

// --- Films -------------------------------------------------------------------

/** Film every third frame (20 a second), to a lossless file in TEMP. */
function roll(s, name) {
  const file = join(RAW, `${name}.mkv`);
  const ff = spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', '20', '-c:v', 'png', '-i', '-',
    '-c:v', 'libx264rgb', '-preset', 'veryfast', '-qp', '0', '-threads', '4', file], { stdio: ['pipe', 'inherit', 'inherit'] });
  const real = s.constructor.prototype.frame, skip = Buffer.from('skip');
  let n = 0;
  s.frame = async function (take) {
    if (!take || n++ % 3 === 0) return real.call(this, take);
    await real.call(this, false);
    return skip;
  };
  const ended = new Promise((ok, no) => ff.on('exit', c => (c ? no(new Error(`ffmpeg ${c}`)) : ok())));
  const stdin = { write: b => b === skip || ff.stdin.write(b), once: (e, f) => ff.stdin.once(e, f), end: () => ff.stdin.end() };
  s.out = { name, ff: { stdin }, ended, frames: 0, began: Date.now() };
}

/** What each is called in .github/readme/. A picture made anew gets a new name: GitHub and browsers keep the old one. */
const FILES = { drop: 'dropped-files', timeline: 'board-timeline', looks: 'board-looks', zoom: 'zooming-out', garden: 'flower-board', night: 'dark-board' };
/** The film as a GIF: one palette for all of it, and only what moved in each frame. */
function gif(name, { width = 880, colours = 200, crop = '', fps = 20 } = {}) {
  const to = join(OUT, `${FILES[name] ?? name}.gif`);
  const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-i', join(RAW, `${name}.mkv`), '-filter_complex',
    `[0]${crop ? `crop=${crop},` : ''}fps=${fps},scale=${width}:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=${colours}:stats_mode=full[p];`
    + '[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle', '-loop', '0', to], { stdio: 'inherit' });
  if (r.status) throw new Error(`gif ${name}`);
  console.log(`${name}.gif ${(statSync(to).size / 1e6).toFixed(1)} MB`);
}

async function still(s, name, width = 1760) {
  await s.settle(60, 10);
  await s.sharp();
  await s.settle(10);
  const to = join(OUT, `${FILES[name] ?? name}.jpg`);
  await sharp(await s.frame(true)).resize({ width }).jpeg({ quality: 84, mozjpeg: true }).toFile(to);
  console.log(`${name}.jpg ${Math.round(statSync(to).size / 1024)} KB`);
}
const fit = async s => { await s.cmd('fit'); await s.settle(60, 6); };

/** The app at `scale` with a board of ours open and in view. */
async function ready(name, board, scale, more = {}) {
  const s = await open('/', { ...VIEW, scale, ...more });
  await s.load(await pack(join(RAW, `${name}.mbrd`), board));
  await fit(s);
  return s;
}
/** Its crossfade is a view transition, which stands still under the film's clock, so the app's own fade does it. */
const dark = s => s.page.evaluate(() => { document.startViewTransition = undefined; document.getElementById('opt-dark').click(); });

const SHOTS = {
  async board() {
    const to = await pack(join(ROOT, 'tools', 'screenshot-board.mbrd'), await CABIN());
    console.log(`screenshot-board.mbrd ${(statSync(to).size / 1e6).toFixed(1)} MB`);
  },

  async stills() {
    for (const [name, b] of Object.entries({ garden: GARDEN, night: NIGHT })) {
      const s = await ready(name, b, 2);
      const v = await s.view();
      await s.setView({ ...v, zoom: v.zoom * 0.94 });
      await still(s, name);
      await s.close();
    }
  },

  // A pile of files dropped on an empty board, then put in order.
  async drop() {
    const s = await ready('drop', { title: 'Summer', rows: [[{ title: 1 }, N('# So far\neverything we liked', 1), C('#e76f51')]] }, 1);
    await s.setView({ x: 0, y: 0, zoom: 0.3 });
    await s.settle(60, 6);
    const photo = n => ({ path: join(PHOTOS, `${n}.jpg`), name: `${n}.jpg`, type: 'image/jpeg' });
    const file = c => ({ path: c.path, name: c.name, type: c.meta.mime });
    const files = [photo('sea-1050'), file(jelly(1)), photo('flowers-360'), photo('travel-164'), file(await archive('Old photos.zip', ['travel-77'])), photo('home-1080'), photo('travel-77'),
      file(await leaflet('Ferry.pdf', 'Ferry times', ['Mainland 8.10', 'Island 9.40', 'Island 17.20', 'Mainland 18.50'], '#1f6f9f')), photo('sea-846'),
      file(shape('Shell')), photo('warm-133'), photo('dusk-867'), file(words('To do.md', '- [x] tent\n- [ ] ferry\n- [ ] oranges\n')), photo('warm-517'),
      photo('home-429'), photo('dusk-705'), photo('sea-870'), photo('flowers-798')];
    const had = await s.page.evaluate(() => window.mbrd.board.items.length);
    roll(s, 'drop');
    await s.run(30);
    await s.drop(files, VIEW.w / 2, VIEW.h / 2);
    const wait = () => s.page.evaluate(() => window.__wait(12));
    for (let i = 0; i < 12; i++) {
      await s.run(15, { each: wait });
      if (await s.page.evaluate(n => window.mbrd.board.items.length >= n, had + files.length)) break;
    }
    await s.run(45, { each: wait });
    await s.page.evaluate(() => dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await s.run(20);
    for (const [shape, frames] of [['scatter', 70], ['grid', 120]]) {
      await s.cmd('arrangeAs', shape);
      await s.run(6);
      await s.cmd('fit');
      await s.run(frames);
    }
    await s.cut();
    await s.close();
    gif('drop');
  },

  // A board made a step at a time, played back from the start, then the playhead dragged.
  async timeline() {
    const s = await ready('timeline', { title: 'By the sea', piece: 'blue-2', look: { palette: 'neutral', vars: {}, whimsy: 1, auto: false },
      rows: [[{ title: 1 }, N('# Paint\nthe blue of the door', 1)]] }, 1, { prefs: { 'mbrd.timeline': '1' } });
    const steps = () => s.page.evaluate(() => document.querySelectorAll('.tl-track [role="option"]').length);
    const step = async act => {
      const had = await s.page.evaluate(() => window.mbrd.board.items.length);
      await act();
      await s.until(n => window.mbrd.board.items.length > n, had);
      await s.settle(12, 10);
    };
    const view = { x: 0, y: 0, zoom: 0.5 };
    const file = (c, x, y) => async () => s.drop([c.photo ? { path: join(PHOTOS, `${c.photo}.jpg`), name: `${NAMES[c.photo]}.jpg`, type: 'image/jpeg' } : { path: c.path, name: c.name, type: c.meta.mime }], ...await s.screen(x, y));
    const link = (url, x, y) => async () => s.page.evaluate(([url, x, y]) => {
      const data = new DataTransfer();
      data.setData('text/uri-list', url);
      for (const type of ['dragover', 'drop']) dispatchEvent(new DragEvent(type, { dataTransfer: data, clientX: x, clientY: y, bubbles: true, cancelable: true }));
    }, [url, ...await s.screen(x, y)]);
    // A colour lands in the middle of the view.
    const colour = (hex, x, y) => async () => { await s.setView({ x, y, zoom: view.zoom }); await s.cmd('addSwatchOf', hex); };
    // The corners first, so that the view hardly moves while it plays.
    for (const act of [file(P('sea-870'), -700, 330), file(P('travel-77'), 700, -330), file(P('sea-49'), 700, 330), file(P('dusk-867'), -700, -330), file(P('sea-1050'), -350, 330),
      file(jelly(1), 0, 330), link('https://en.wikipedia.org/wiki/Lighthouse', 350, 330), file(P('sea-1069'), -700, 0), colour('#1f5f8b', -450, 0), file(P('sea-909'), 0, -330),
      file(await leaflet('Ferry.pdf', 'Ferry times', ['Mainland 8.10', 'Island 9.40', 'Island 17.20', 'Mainland 18.50'], '#1f6f9f'), 700, 0), file(shape('Shell'), -350, -330),
      colour('#e9c46a', 480, 0), file(P('sea-846'), 350, -330)]) {
      await s.setView(view);
      await step(act);
    }
    await s.cmd('arrangeAs', 'grid');
    await s.settle(60, 4);
    await s.cmd('setWhimsy', 0);
    await s.page.evaluate(() => dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    await fit(s);
    // The web's one reminder to save a copy comes after so many edits: had now, and not in the film.
    for (let i = 0; i < 60 && !await s.page.evaluate(() => /only in this browser/.test(document.body.innerText)); i++) { await s.cmd(i % 2 ? 'redo' : 'undo'); await s.settle(20, 2); }
    await s.cmd('redo');
    // The messages of all that, gone.
    await s.settle(500, 1);
    await s.sharp();
    console.log(`${await steps()} marks`);
    s.mouse.x = VIEW.w / 2; s.mouse.y = VIEW.h - 150; s.mouse.on = true;
    // The bars hide from a mouse at rest.
    await s.run(40, { to: [VIEW.w / 2 + 30, VIEW.h - 160] });
    roll(s, 'timeline');
    await s.run(20);
    await s.run(36, { to: await s.spot('.tl-play') });
    await s.click();
    await s.run(30, { to: [VIEW.w / 2, VIEW.h - 90] });
    for (let i = 0; i < 40 && await s.page.evaluate(() => document.documentElement.classList.contains('is-replaying')); i++) await s.run(12);
    await s.run(50);
    const [x, y] = await s.spot('.tl-marker');
    await s.run(30, { to: [x, y] });
    await s.down();
    await s.run(75, { to: [x * 0.4, y] });
    await s.run(20);
    await s.run(60, { to: [x + 6, y] });
    await s.up();
    await s.run(50);
    await s.cut();
    await s.close();
    gif('timeline', { width: 800, colours: 144, fps: 15 });
  },

  // One board from Middle to Harsh to Softish, whose wallpaper is up before the dark comes.
  async looks() {
    const s = await ready('looks', COAST, 1);
    roll(s, 'looks');
    await s.run(50);
    await s.cmd('setWhimsy', 2);
    await s.run(85);
    await s.cmd('setWhimsy', 0);
    await s.run(120);
    await dark(s);
    await s.run(130);
    await dark(s);
    await s.cmd('setWhimsy', 1);
    await s.run(55);
    await s.cut();
    await s.close();
    gif('looks');
  },

  // From one photo out to all of them.
  async zoom() {
    const all = Object.keys(INFO).map(n => n.replace('.jpg', ''));
    // Shuffled, so that the sets do not lie in bands.
    let seed = 5;
    for (let i = all.length - 1; i > 0; i--) { seed = (seed * 16807) % 2147483647; const j = seed % (i + 1); [all[i], all[j]] = [all[j], all[i]]; }
    const rows = Array.from({ length: 11 }, (_, r) => all.slice(r * 19, r * 19 + 19).map(P));
    const others = [L('https://en.wikipedia.org/wiki/Camera_obscura', 'Camera obscura', 360, 180), N('# Later\nprint the good ones', 1), C('#1f5f8b'), shape('Vase', 280),
      L('https://www.pinterest.com/search/pins/?q=contact%20sheet', 'Contact sheets', 360, 180), C('#e07a4f'), tune(), N('# Light\nmornings only', 3), shape('Hills', 290),
      L('https://www.youtube.com/watch?v=FG0fTKAqZ5g', 'All Alone in the Night', 400, 225), C('#5d7f4a'), L('https://open.spotify.com/playlist/37i9dQZF1DWZeKCadgRdKQ', 'Deep Focus', 340, 180)];
    // Every other card once a row, and the first four beside the title.
    rows.forEach((row, r) => { for (const k of [2, 7, 12, 17]) row.splice(k + (r * 5) % 3, 1, { ...others[(r * 4 + k) % others.length] }); });
    rows[5].splice(8, 0, { title: 1 }, others[0], P('green-1039'), others[1], others[8]);
    const s = await ready('zoom', { title: 'Everything', rows }, 1);
    const far = await s.view();
    const at = await s.page.evaluate(() => { const i = window.mbrd.board.items.findLast(i => i.name === 'green-1039.jpg'); return { x: i.x, y: i.y }; });
    const near = { ...at, zoom: 1.3 };
    await s.setView(near);
    await s.settle(120, 10);
    await s.sharp();
    roll(s, 'zoom');
    await s.run(24);
    await s.run(140, { cam: { x: far.x, y: far.y, zoom: far.zoom * 0.98 } });
    await s.run(50);
    await s.cut();
    await s.close();
    gif('zoom', { width: 720, colours: 128, fps: 15 });
  },

  // The letters of /collage, as Save picture gives them.
  async collage() {
    const pics = [];
    for (const kind of ['flowers', 'autumn', 'stones']) {
      const s = await open('/collage.html', { ...VIEW, scale: 1, prefs: { 'mbrd.collage': JSON.stringify({ word: kind, seed: 7, kind, paper: 'mixed', scraps: true }) } });
      for (let i = 0; i < 3; i++) {
        if (i) await s.page.evaluate(() => { for (const c of document.querySelectorAll('#collage-mount canvas')) c.dataset.old = 1; document.getElementById('collage-shuffle').click(); });
        await s.until(() => document.querySelectorAll('#collage-mount canvas:not([data-old])').length === 2);
        const url = await s.page.evaluate(() => document.querySelector('#collage-mount canvas').toDataURL());
        pics.push(await sharp(Buffer.from(url.split(',')[1], 'base64')).resize(820, 220, { fit: 'contain', background: '#fff' }).flatten({ background: '#fff' })
          .extend({ top: 20, bottom: 20, left: 30, right: 30, background: '#fff' }).png().toBuffer());
      }
      await s.close();
    }
    pics.forEach((p, i) => writeFileSync(join(RAW, `letters-${i}.png`), p));
    const r = spawnSync('ffmpeg', ['-y', '-v', 'error', '-framerate', '2.5', '-i', join(RAW, 'letters-%d.png'), '-c:v', 'libx264rgb', '-qp', '0', join(RAW, 'collage.mkv')], { stdio: 'inherit' });
    if (r.status) throw new Error('collage');
    gif('collage', { colours: 256, fps: 2.5 });
  },
};

for (const name of process.argv.slice(2)) await SHOTS[name]();
done();
