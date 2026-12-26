// Every shot of the trailer, filmed off the real app into shots/<name>.mkv, a little longer than
// it is used: edit.json says which part. A beat is 30 frames.
//   node research/trailer-2026-12-26/shots.mjs [name ...]      ROUGH=1 for small, quick ones

import { join } from 'node:path';
import { EASE, HERE, W, done, lerpView, open } from './film.mjs';

const BEAT = 30, PAST = 1.06;
// What happens in a shot happens on the music's grid, a sixteenth being 7.5 frames: sound.py puts its sounds there.
const board = name => join(HERE, 'boards', `${name}.mbrd`);
/** A row of the menu that is open. */
const row = async (s, label) => {
  const at = await s.page.evaluate(l => { const r = [...document.querySelectorAll('#ctx-menu button, #ctx-menu [role^="menuitem"]')].find(b => b.textContent.trim().startsWith(l))?.getBoundingClientRect(); return r && [r.x + 60, r.y + r.height / 2]; }, label);
  if (!at) throw new Error(`no row called ${label}`);
  return at;
};
const mid = (s, id) => s.page.evaluate(id => { const i = window.mbrd.board.items.find(i => i.id === id), p = window.mbrd.vp.toScreen(i.x, i.y); return [p.x, p.y]; }, id);
const ids = (s, type) => s.page.evaluate(t => window.mbrd.board.items.filter(i => i.type === t).map(i => i.id), type);

/** Undo and Redo only stand in for cards being dropped here, so what they say of themselves stays out. */
const quiet = s => s.page.evaluate(() => { const c = new CSSStyleSheet(); c.replaceSync('#undid, #toast { visibility: hidden !important; }'); document.adoptedStyleSheets = [...document.adoptedStyleSheets, c]; });

async function boardShot(name, file, film, how) {
  const s = await open('/', how);
  await s.load(board(file));
  s.roll(name);
  await film(s);
  await s.cut();
  await s.close();
}
/** A plain camera move over a board. */
const move = (name, file, from, to, n = 48, ease = EASE.out, before = null) => async () => {
  const s = await open('/');
  await s.load(board(file));
  await s.setView(from);
  await s.settle(60, 10);
  await s.sharp();
  await s.settle(40, 2);
  if (before) await before(s);
  s.roll(name);
  await s.run(n, { cam: to, camEase: ease });
  await s.cut();
  await s.close();
};

/** Take cards off with Delete, one step for each list, for Undo to bring back while filming. */
async function takeOff(s, steps) {
  await quiet(s);
  for (const list of steps) {
    await s.page.evaluate(list => { const { selection, cmds } = window.mbrd; selection.clear(); for (const id of list) selection.add(id); cmds.deleteSelection(); }, list);
    await s.settle(20, 4);
  }
  await s.page.evaluate(() => document.activeElement?.blur());
  // Until their messages have gone, and the board has gone back to grey.
  await s.settle(620, 0);
  await s.sharp();
}

const SHOTS = {
  // 1. An empty board winds out from its middle in a spiral, as far as the camera sees, and never
  // stops for breath. The photos are deleted first, the outermost before the rest, and Undo brings them back.
  async hook() {
    const s = await open('/');
    await s.load(board('full'));
    await s.setView({ x: 0, y: 0, zoom: 0.46 });
    await s.settle(120, 10);
    await s.sharp();
    const far = await s.page.evaluate(([w, h]) => window.mbrd.board.items.filter(i => i.type === 'image' && Math.abs(i.x) < w + i.w / 2 && Math.abs(i.y) < h + i.h / 2)
      .sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y)).map(i => i.id), [640 / 0.46, 360 / 0.46]);
    // On every sixteenth, then twice as often: one photo each time, and then two.
    const at = [...Array.from({ length: 8 }, (_, i) => 2 + i), ...Array.from({ length: 33 }, (_, i) => 10 + i / 2)];
    const goes = at.map((_, i) => far.slice(...[i, i + 1].map(k => Math.round(k + (far.length - at.length) * (k / at.length) ** 2))));
    console.log(`  ${far.length} photos: ${goes.map(g => g.length).join(' ')}`);
    await takeOff(s, goes.filter(g => g.length).reverse());
    await s.setView({ x: 0, y: 0, zoom: 1.15 });
    await s.settle(60, 0);
    s.roll('hook');
    let f = 0;
    const go = n => s.run(n, { each: async () => {
      f++;
      await s.setView({ x: 0, y: 0, zoom: 1.15 * (0.46 / 1.15) ** EASE.soft(Math.min(1, f / 226)) });
    } });
    for (const [i, step] of at.entries()) if (goes[i].length) { await go(Math.round(step * 7.5) - 1 - f); await s.cmd('undo'); }
    await go(250 - f);
    await s.cut();
    await s.close();
  },

  // 2. A note, colours, a clip and a tune land beside the photos, and the clip plays. They are deleted first and
  // brought back with the app's own Undo.
  kinds: () => boardShot('kinds', 'summer', async s => {
    const out = s.out; s.out = null;
    const view = { x: -24, y: -14, zoom: 0.92 };
    await s.setView(view);
    const [noteId] = await ids(s, 'note'), sw = await ids(s, 'swatch'), [video] = await ids(s, 'video'), [audio] = await ids(s, 'audio');
    await takeOff(s, [[audio], [video], ...sw.reverse().map(id => [id]), [noteId]]);
    s.mouse = { x: 900, y: 560, down: false, on: true };
    await s.settle(5);
    s.out = out;
    const back = () => s.cmd('undo');
    const cam = { x: -24, y: 4, zoom: 1.0 };
    let f = 0;
    const go = (n, more = {}) => s.run(n, { ...more, each: async () => { f++; const p = EASE.soft(Math.min(1, f / 330)); await s.setView({ x: -24, y: view.y + (cam.y - view.y) * p, zoom: view.zoom + (cam.zoom - view.zoom) * p }); } });
    const until = (at, more) => go(at - 1 - f, more);
    await until(15); await back();
    for (const at of [30, 37, 45, 60]) { await until(at); await back(); }
    await go(2);
    await until(74, { to: await mid(s, video) });
    await s.click(3); f += 5;
    // Its still picture is made in real time, and that can eat the click.
    await s.page.evaluate(() => { if (!document.querySelector('.vplayer.is-playing')) document.querySelector('.vbig').click(); });
    await go(12);
    await until(120, { to: [1010, 400], ease: EASE.soft }); await back();
    await go(130, { to: [860, 640], ease: EASE.soft });
  }),

  // 3. The Join tool, four lines by hand, then the rest at once.
  join: () => boardShot('join', 'trip', async s => {
    const out = s.out; s.out = null;
    await s.setView({ x: 0, y: 10, zoom: 0.67 });
    s.mouse = { x: 480, y: 235, down: false, on: true };
    await s.settle(30, 8);
    await s.sharp();
    const c = await s.page.evaluate(() => window.mbrd.board.items.filter(i => i.type !== 'title').map(i => i.id));
    s.out = out;
    await s.run(13, { to: await s.spot('#toolbar [data-cmd="connect"]') });
    await s.click(2);
    const pick = async (i, n) => {
      await s.run(n, { to: await mid(s, c[i]) });
      // Shift keeps the tool in hand for the next pair.
      s.mouse.down = true; const a = s.input('mousePressed', s.mouse.x, s.mouse.y, { modifiers: 8 }); await s.run(2); await a;
      s.mouse.down = false; const b = s.input('mouseReleased', s.mouse.x, s.mouse.y, { modifiers: 8, button: 'left' }); await s.run(1); await b;
    };
    for (const [a, b] of [[0, 1], [1, 2], [2, 3]]) { await pick(a, a ? 5 : 12); await pick(b, a ? 19 : 12); }
    await s.run(12, { to: await s.spot('#toolbar [data-cmd="connect"]') });
    await s.run(16);
    await s.run(9, { to: await row(s, 'Join everything') });
    await s.click(2);
    await s.run(100);
  }, { w: 912, h: 513 }),

  // 4. A heap, tidied by Arrange, twice.
  tidy: () => boardShot('tidy', 'pile', async s => {
    const out = s.out; s.out = null;
    await s.setView({ x: 0, y: 0, zoom: 0.95 });
    s.mouse = { x: 760, y: 330, down: false, on: true };
    await s.settle(40, 10);
    await s.sharp();
    // Arrange moves the camera too. The one long zoom out below stands in for it.
    await s.page.evaluate(() => { window.mbrd.vp.fit = () => {}; });
    s.out = out;
    await s.run(6);
    await s.run(16, { to: await s.spot('#toolbar [data-cmd="rearrange"]') });
    await s.run(20);
    await s.run(12, { to: await row(s, 'Masonry') });
    await s.click(3);
    await s.run(130, { to: [980, 520], ease: EASE.out, cam: { x: 0, y: 0, zoom: 0.46 }, camEase: t => 6 * t ** 2 - 8 * t ** 3 + 3 * t ** 4 });
    await s.run(20);
  }),

  // 5. A board takes its colours from the photos on it: the sea, then the desert in its place, then
  // the greenhouse. It is made backwards, for Undo to play: a set is deleted and the one that comes
  // before it pasted. The two sets never lie there together, or the colours would be a mix of both.
  async colours() {
    const s = await open('/');
    await s.load(board('colours'));
    await s.setView({ x: 0, y: 50, zoom: 0.76 });
    await quiet(s);
    const kept = await s.page.evaluate(() => {
      const { board, selection, cmds } = window.mbrd, pictures = board.items.filter(i => i.type === 'image');
      window.__sets = [0, 7, 14].map(k => structuredClone(pictures.slice(k, k + 7)));
      const remove = ids => { selection.clear(); for (const id of ids) selection.add(id); cmds.deleteSelection(); };
      window.__swap = (n, old) => {
        // Copy reads the board, so the set stands on it for that moment.
        const set = window.__sets[n], were = board.items.length;
        board.items.push(...set);
        selection.clear(); for (const i of set) selection.add(i.id);
        cmds.copy();
        board.items.length = were;
        remove(old);
        const before = new Set(board.items.map(i => i.id));
        cmds.paste({ x: 0, y: 0 });
        const now = board.items.filter(i => !before.has(i.id));
        now.forEach((i, k) => { i.x = set[k].x; i.y = set[k].y; });
        return now.map(i => i.id);
      };
      window.__remove = remove;
      remove(pictures.slice(0, 14).map(i => i.id));
      return pictures.slice(14).map(i => i.id);
    });
    await s.settle(60, 10);
    const red = await s.page.evaluate(old => window.__swap(1, old), kept);
    await s.settle(60, 10);
    const blue = await s.page.evaluate(old => window.__swap(0, old), red);
    await s.settle(60, 10);
    await s.page.evaluate(old => { window.__remove(old); window.mbrd.selection.clear(); document.activeElement?.blur(); }, blue);
    await s.settle(620, 0);
    await s.sharp();
    s.roll('colours');
    let f = 0;
    const go = n => s.run(n, { each: async () => { f++; await s.setView({ x: 0, y: 50 - 6 * f / 250, zoom: 0.76 * (0.84 / 0.76) ** EASE.soft(Math.min(1, f / 250)) }); } });
    const accent = () => s.page.evaluate(() => document.documentElement.style.getPropertyValue('--accent'));
    // A beat of grey, then a set to every two beats.
    for (const [at, undos] of [[30, 1], [90, 2], [150, 2]]) {
      await go(at - f);
      const was = await accent();
      await s.page.evaluate(n => { for (let i = 0; i < n; i++) window.mbrd.cmds.undo(); }, undos);
      // The colours are read off the photos in real time.
      await s.instant(was => { const now = document.documentElement.style.getPropertyValue('--accent'); return now && now !== was; }, was).catch(() => console.log('  no colours'));
      console.log('  colours', was || 'grey', '->', await accent());
    }
    await go(255 - f);
    await s.cut();
    await s.close();
  },

  // Light to dark, in the sidebar's Look tab.
  dark: () => boardShot('dark', 'garden', async s => {
    const out = s.out; s.out = null;
    await s.setView({ x: -60, y: 0, zoom: 0.62 });
    await s.page.evaluate(() => { document.getElementById('menu-btn').click(); });
    await s.settle(40, 8);
    await s.page.evaluate(() => { [...document.querySelectorAll('#sidebar [role="tab"]')].find(b => /Look/.test(b.textContent))?.click(); });
    await s.settle(60, 8);
    await s.page.evaluate(() => document.activeElement?.blur());
    await s.sharp();
    const [x, y] = await s.page.evaluate(() => { const i = document.getElementById('opt-dark'), r = (i.closest('label') ?? i).getBoundingClientRect(); return [r.right - 22, r.y + r.height / 2]; });
    s.mouse = { x: x + 220, y: y + 90, down: false, on: true };
    await s.settle(20, 4);
    s.out = out;
    await s.run(24, { to: [x, y] });
    await s.click(3);
    await s.run(100, { cam: { x: 40, y: 30, zoom: 0.7 }, camEase: EASE.soft });
  }, { w: 1024, h: 576 }),

  // 6. Collage letters, typed, then shuffled.
  async letters() {
    const s = await open('/collage.html', { w: 1088, h: 612, prefs: { 'mbrd.collage': JSON.stringify({ word: 'b', seed: 4, kind: 'flowers', paper: 'mixed', scraps: true, size: 40, weight: 560 }) } });
    const drawn = () => { const c = document.querySelector('.collage-view canvas'); return !!c && !document.getElementById('collage-save').disabled; };
    await s.until(drawn);
    await s.settle(30, 8);
    s.mouse = { x: 1100, y: 640, down: false, on: false };
    s.roll('letters');
    await s.run(14);
    for (const word of ['bl', 'blo', 'bloo', 'bloom']) {
      await s.page.evaluate(w => { const i = document.getElementById('collage-word'); i.focus(); i.value = w; i.dispatchEvent(new InputEvent('input', { bubbles: true })); }, word);
      await ready(s, drawn);
      await s.run(15);
    }
    await s.run(6);
    s.mouse.on = true;
    const b = await s.spot('#collage-shuffle');
    s.mouse.x = b[0] + 120; s.mouse.y = b[1] + 60;
    await s.run(22, { to: b });
    await s.down();
    await s.run(76);
    await s.up();
    await ready(s, drawn);
    await s.run(80);
    await s.cut();
    await s.close();
  },

  // 7. The peak: many boards, fast.
  herbarium: move('herbarium', 'herbarium', { x: 0, y: 0, zoom: 1.1 }, { x: 30, y: 20, zoom: 0.36 }, 60),
  concrete: move('concrete', 'concrete', { x: -560, y: 260, zoom: 1.0 }, { x: 60, y: 120, zoom: 0.76 }, 60),
  water: move('water', 'water', { x: 260, y: 60, zoom: 1.3 }, { x: 0, y: -10, zoom: 0.62 }, 60),
  night: move('night', 'night', { x: -120, y: 260, zoom: 1.05 }, { x: 60, y: 0, zoom: 0.72 }, 60),
  kitchen: move('kitchen', 'kitchen', { x: -40, y: 20, zoom: 0.4 }, { x: -20, y: 40, zoom: 0.8 }, 60),
  zoo: move('zoo', 'zoo', { x: 60, y: -160, zoom: 1.5 }, { x: 160, y: 10, zoom: 0.74 }, 60),
  paint: move('paint', 'paint', { x: -460, y: 200, zoom: 1.25 }, { x: 320, y: -140, zoom: 1.0 }, 60, EASE.soft),
  south: move('south', 'south', { x: 60, y: -420, zoom: 1.0 }, { x: 60, y: 380, zoom: 0.82 }, 60),
  story: move('story', 'story', { x: -260, y: 60, zoom: 1.05 }, { x: 60, y: 0, zoom: 0.86 }, 60),
  // The shapes, one of them turned by hand.
  shapes: () => boardShot('shapes', 'shapes', async s => {
    const out = s.out; s.out = null;
    await s.setView({ x: 0, y: 0, zoom: 0.92 });
    await s.settle(40, 10);
    const models = await ids(s, 'model');
    await s.page.evaluate(id => { const { selection } = window.mbrd; selection.clear(); void id; }, models[1]);
    s.mouse = { x: 640, y: 240, down: false, on: true };
    await turnOn(s, models[1]);
    s.out = out;
    await s.run(4);
    await s.down();
    await s.run(56, { to: [830, 262], ease: EASE.soft });
    await s.up();
    await s.run(10);
  }),

  // 8. Out from the words of the screen before, which are a picture on the board, in one move.
  async everything() {
    const s = await open('/');
    await s.load(board('everything'));
    const it = await s.page.evaluate(() => {
      const { x, y, w, id } = window.mbrd.board.items.find(i => i.name.startsWith('Never run out'));
      // That card hangs straight, and the bars come in once it is on its way.
      const c = new CSSStyleSheet();
      c.replaceSync(`[data-id="${id}"] { --item-tilt: 0 !important; }
        #menu-btn, #drawer-dock, #corner, #toolbar { opacity: var(--film-bars, 0) !important; transition: none !important; }`);
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, c];
      return { x, y, w, id };
    });
    const near = { x: it.x, y: it.y, zoom: W / it.w * PAST }, far = { x: 0, y: -60, zoom: 0.1 };
    await s.setView(near);
    await s.settle(160, 14);
    // To the pixel, so that the cut from the words to their picture is not seen.
    const off = await s.page.evaluate(id => { const r = document.querySelector(`.item[data-id="${id}"] img`).getBoundingClientRect(); return [r.x + r.width / 2 - innerWidth / 2, r.y + r.height / 2 - innerHeight / 2]; }, it.id);
    // The 1 and 0.7 are what was still left, measured between the last frame of the one and the first of the other.
    near.x += (off[0] + 1) / near.zoom; near.y -= (off[1] - 0.7) / near.zoom;
    await s.setView(near);
    await s.sharp();
    await s.settle(60, 4);
    s.roll('everything');
    // Away at once, and long in stopping.
    await s.run(BEAT * 11, { cam: k => lerpView(near, far, k), camEase: t => 6 * t ** 2 - 8 * t ** 3 + 3 * t ** 4,
      each: p => s.page.evaluate(o => document.documentElement.style.setProperty('--film-bars', o), Math.min(1, Math.max(0, p * 11 - 1))) });
    await s.run(BEAT * 2);
    await s.cut();
    await s.close();
  },
};

/** The letters packed (their workers run in real time) with the page's clock standing still between frames. */
async function ready(s, drawn) {
  const end = Date.now() + 15_000;
  await s.page.evaluate(() => window.__wait(20));
  while (!(await s.page.evaluate(drawn))) {
    if (Date.now() > end) throw new Error('the letters never came');
    await s.page.evaluate(async () => { await window.__wait(5); await window.__tick(0.05); });
  }
}

/** Wake a model so that a drag turns it, as its Rotate row does. */
async function turnOn(s, id) {
  const ok = await s.page.evaluate(id => {
    const { cmds } = window.mbrd, name = Object.keys(cmds).find(k => /^(toggle)?(turn|rotate|spin)/i.test(k));
    if (name) cmds[name](id);
    return name;
  }, id);
  console.log('  turning with', ok);
  await s.settle(620, 0);
}

const wanted = process.argv.slice(2);
for (const name of wanted.length ? wanted : Object.keys(SHOTS)) {
  if (!SHOTS[name]) throw new Error(`no shot called ${name}`);
  await SHOTS[name]();
}
done();
process.exit(0);
