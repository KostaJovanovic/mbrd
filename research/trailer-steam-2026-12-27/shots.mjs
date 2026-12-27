// Every shot of the film, off the real app into shots/<name>.mkv. A beat is 30 frames (120 bpm), a sixteenth
// 7.5: what happens in a shot happens on that grid, and sound.py puts its sounds there.
//   node research/trailer-steam-2026-12-27/shots.mjs [name ...]      ROUGH=1 for small, quick ones

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EASE, H, HERE, W, done, open } from './film.mjs';

const board = name => join(HERE, 'boards', `${name}.mbrd`);
const clamp = t => Math.min(1, Math.max(0, t));
const mixed = (a, b, k) => a + (b - a) * k;
/** The app's own way of moving a card (slideFrom() in canvas/items.ts). */
const smooth = t => (t < 0.5 ? 8 * t ** 4 : 1 - (-2 * t + 2) ** 4 / 2);
/** Away at once, and long in stopping. */
const away = t => 6 * t ** 2 - 8 * t ** 3 + 3 * t ** 4;
/** Between two views: the zoom by ratio, and the point that both have in the same place held still. */
const between = (a, b, k) => {
  const zoom = a.zoom * (b.zoom / a.zoom) ** k, r = Math.abs(Math.log(a.zoom / b.zoom)) < 1e-3 ? k : (1 / zoom - 1 / a.zoom) / (1 / b.zoom - 1 / a.zoom);
  return { x: mixed(a.x, b.x, r), y: mixed(a.y, b.y, r), zoom };
};

/** A rule for the page, for as long as it is filmed. */
const css = (s, rules) => s.page.evaluate(r => { const c = new CSSStyleSheet(); c.replaceSync(r); document.adoptedStyleSheets = [...document.adoptedStyleSheets, c]; }, rules);
const still = async (s, view, n = 60) => { await s.setView(view); await s.settle(n, 12); await s.sharp(); await s.settle(40, 4); };

/**
 * The film's words: one line over the picture, which is dimmed flat behind it, as the app dims a board behind
 * a dialog. `lines` are [text, first frame, last frame, how dark].
 */
async function lines(s, list) {
  await css(s, `#film-line { position: fixed; inset: 0; z-index: 90; display: grid; place-items: center; pointer-events: none; opacity: 0; }
    #film-line p { margin: 0; font: 700 74px/1 'Vollkorn', serif; letter-spacing: -0.01em; color: #fff; white-space: nowrap; }
    #menu-btn, #drawer-dock, #corner, #toolbar { opacity: var(--film-bars, 1) !important; transition: none !important; }
    #undid, #saved, #toast { visibility: hidden !important; }`);
  await s.page.evaluate(() => { const d = document.createElement('div'); d.id = 'film-line'; d.append(document.createElement('p')); document.body.append(d); return document.fonts.load("700 74px 'Vollkorn'"); });
  s.words = async f => {
    const now = list.find(([, a, b]) => f >= a && f < b);
    await s.page.evaluate(v => {
      const d = document.getElementById('film-line'), p = d.firstChild;
      if (!v) { d.style.opacity = 0; return; }
      const [text, k, grow, dark] = v;
      if (p.textContent !== text) p.textContent = text;
      d.style.opacity = k; d.style.background = `rgb(0 0 0 / ${dark})`; p.style.transform = `scale(${grow})`;
    }, now ? [now[0], Math.min(now[1] <= 0 ? 1 : EASE.out(clamp((f - now[1] + 1) / 6)), clamp((now[2] - f) / 7)), 1 + 0.035 * (f - now[1]) / (now[2] - now[1]), now[3] ?? 0.46] : null);
  };
  await s.words(0);
}
const bars = (s, k) => s.page.evaluate(k => document.documentElement.style.setProperty('--film-bars', k), k);

/** Film up to frame `to` of the shot: the camera on `view(f)`, the words on their frames. */
async function until(s, to, view, more = {}) {
  s.f ??= 0;
  const n = Math.round(to) - s.f;
  if (n > 0) await s.run(n, { ...more, each: async () => { const f = s.f++; if (view) await s.setView(view(f)); await s.words?.(f); await more.also?.(f); } });
}
const cut = async s => { await s.cut(); await s.close(); };
const idOf = (s, name) => s.page.evaluate(n => window.mbrd.board.items.find(i => i.name === n).id, name);
const mid = (s, id) => s.page.evaluate(id => { const i = window.mbrd.board.items.find(i => i.id === id), { vp } = window.mbrd, p = vp.toScreen(i.x, i.y); return [p.x + vp.left, p.y + vp.top]; }, id);
/** Press and let go, two frames in all. */
const tap = async (s, view) => { s.mouse.down = true; const a = s.input('mousePressed', s.mouse.x, s.mouse.y, { buttons: 1 }); await until(s, s.f + 1, view); await a; s.mouse.down = false; const b = s.input('mouseReleased', s.mouse.x, s.mouse.y, { button: 'left' }); await until(s, s.f + 1, view); await b; };

/** The fjord filling the whole frame, creeping closer: how the film opens and how its last act does. */
const FULL = 3.75;
const creep = (f, k = 1) => 1 + 0.045 * k * f / 120;

const SHOTS = {
  // The fjord is a photo card. A note says what is wanted. Then the board they are both on.
  async open() {
    const s = await open('/');
    await s.load(board('living'));
    await lines(s, [['A vast open world.', 0, 84, 0.16], ['It is a mood board.', 268, 346, 0.46]]);
    await bars(s, 0);
    const read = { x: 0, y: -55, zoom: 1.9 }, all = { x: 0, y: 8, zoom: 0.72 };
    await still(s, all, 90);
    await still(s, read, 40);
    await still(s, { x: 0, y: 0, zoom: FULL }, 60);
    s.roll('open');
    const view = f => {
      if (f < 84) return { x: 0, y: 0, zoom: FULL * creep(f) };
      const at = { x: 0, y: 0, zoom: FULL * creep(84) };
      if (f < 238) { const k = smooth(clamp((f - 84) / 64)), v = between(at, read, k); return { ...v, zoom: v.zoom * (1 - 0.025 * clamp((f - 140) / 98)) }; }
      return between({ ...read, zoom: read.zoom * 0.975 }, { ...all, zoom: all.zoom * (1 - 0.03 * clamp((f - 290) / 70)) }, smooth(clamp((f - 238) / 62)));
    };
    await until(s, 364, view, { also: f => bars(s, clamp((f - 246) / 24)) });
    await cut(s);
  },

  // Files dropped on the page, three times, more each time. Each lands with the app's own animation.
  async gather() {
    const s = await open('/');
    await s.load(board('bare'));
    await lines(s, [['Gather everything.', 0, 66]]);
    await s.page.evaluate(() => { window.mbrd.vp.fit = () => {}; });
    const SRC = join(HERE, 'source'), jpg = (dir, file, name) => ({ path: join(SRC, dir, `${file}.jpg`), name: `${name}.jpg`, type: 'image/jpeg' });
    const heaps = [
      [jpg('sofas', 'orange', 'Marmalade'), jpg('sofas', 'green', 'The Vicar'), jpg('photos', 'home-625', 'Dining end'), { path: join(SRC, 'made', 'Lamp.ply'), name: 'Lamp.ply', type: '' }],
      [jpg('sofas', 'red', 'Big Red'), jpg('photos', 'home-834', 'Three frames'), { path: join(SRC, 'clips', 'lavender.webm'), name: 'Lavender.webm', type: 'video/webm' }, jpg('photos', 'home-1059', 'Shelf'), jpg('sofas', 'yellow', 'Custard'), { path: join(SRC, 'made', 'Vase.ply'), name: 'Vase.ply', type: '' }, jpg('photos', 'home-305', 'By the window'), jpg('photos', 'warm-210', 'That wall')],
      [...[['sofas', 'pink', 'Peaches'], ['photos', 'home-42', 'The long table'], ['sofas', 'royal', 'The Admiral'], ['photos', 'green-530', 'Something green'], ['photos', 'home-1068', 'Blue wall'], ['photos', 'travel-946', 'Green door'], ['sofas', 'gold', 'The Baron'], ['photos', 'arch-954', 'Stairs'], ['photos', 'objects-39', 'Records'],
        ['photos', 'flowers-106', 'Fabric'], ['photos', 'sea-1041', 'Swell'], ['sofas', 'magenta', 'The Aunt'], ['photos', 'home-163', 'Outside corner'], ['photos', 'home-248', 'Cactus'], ['photos', 'warm-133', 'Garage'], ['sofas', 'black', 'Midnight'], ['photos', 'sea-716', 'Deep'], ['photos', 'objects-1082', 'Piano']].map(a => jpg(...a))],
    ];
    const cam = f => between({ x: 0, y: -46, zoom: 1.25 * creep(Math.min(f, 80)) }, { x: 0, y: -20, zoom: 0.4 }, EASE.soft(clamp((f - 80) / 205)));
    await still(s, cam(0));
    s.roll('gather');
    const count = () => s.page.evaluate(() => window.mbrd.board.items.length);
    for (const [i, at] of [90, 150, 210].entries()) {
      const had = await count();
      // Held over the page for a moment, which the app answers with "let it fall".
      await until(s, at - (i ? 14 : 26), cam);
      await s.drop(heaps[i], W / 2, H / 2, true);
      await until(s, at - 1, cam);
      await s.page.evaluate(() => window.__drop());
      // Files are read in real time, with the film standing still.
      await s.instant(n => window.mbrd.board.items.length >= n, had + heaps[i].length, 30_000).catch(async () => console.log(`  heap ${i}: ${await count() - had} of ${heaps[i].length}`));
      await s.page.evaluate(() => { window.mbrd.selection.clear(); return window.__wait(400); });
    }
    await until(s, 304, cam, { also: () => s.page.evaluate(() => window.__wait(6)) });
    console.log('  cards', JSON.stringify(await s.page.evaluate(() => { const i = window.mbrd.board.items; return [i.length, Math.min(...i.map(i => i.x)), Math.max(...i.map(i => i.x)), Math.min(...i.map(i => i.y)), Math.max(...i.map(i => i.y))]; })));
    await cut(s);
  },

  // Eight sofas, each picked with a click. The last one stays.
  async choose() {
    const s = await open('/');
    await s.load(board('fighters'));
    await lines(s, [['Choose your fighter.', 0, 62]]);
    const duke = await idOf(s, 'The Duke');
    const at = await s.page.evaluate(id => { const i = window.mbrd.board.items.find(i => i.id === id); return [i.x, i.y]; }, duke);
    const cam = f => between({ x: 0, y: 14, zoom: 1.0 * creep(Math.min(f, 178), 0.5) }, { x: at[0], y: at[1], zoom: 2.25 * creep(Math.max(0, f - 240)) }, smooth(clamp((f - 184) / 56)));
    await still(s, cam(0));
    s.mouse = { x: 40, y: 330, down: false, on: false };
    s.roll('choose');
    await until(s, 62, cam);
    s.mouse.on = true;
    for (const [i, name] of ['Big Red', 'Custard', 'The Vicar', 'The Aunt', 'Peaches', 'Midnight', 'Marmalade', 'The Duke'].entries()) {
      const to = await mid(s, await idOf(s, name)), f = i < 7 ? 75 + 15 * i : 180;
      await until(s, f, cam, { to: [to[0] + 14, to[1] + 16], ease: EASE.soft });
      await tap(s, cam);
      await until(s, f + 5, cam);
    }
    await until(s, 304, cam, { also: f => { if (f === 200) s.mouse.on = false; } });
    await cut(s);
  },

  // The chosen one, turned by hand.
  async champion() {
    const s = await open('/');
    await s.load(board('champion'));
    await lines(s, []);
    const cam = f => ({ x: 0, y: 0, zoom: 0.8 * creep(f, 1.4) });
    await still(s, cam(0));
    const id = await s.page.evaluate(() => window.mbrd.board.items[0].id);
    await s.page.evaluate(id => { window.mbrd.cmds.rotateModel(id); }, id);
    await s.settle(620, 0);
    // Turned away first, so that it comes round to its front.
    const back = [690, 262], front = [330, 292];
    s.mouse = { x: front[0], y: front[1], down: false, on: true };
    await s.settle(5);
    await s.down();
    await s.run(40, { to: back, ease: EASE.linear });
    s.roll('champion');
    await until(s, 100, cam, { to: front, ease: t => 1 - (1 - t) ** 1.8 });
    await until(s, 124, cam);
    await cut(s);
  },

  // The Join tool: two lines by hand, then the rest at once.
  async join() {
    const s = await open('/');
    await s.load(board('allies'));
    await lines(s, [['Join forces.', 0, 62]]);
    const cam = f => ({ x: 0, y: 12, zoom: 0.87 * creep(f, 0.8) });
    await still(s, cam(0));
    const [duke, lamp, rug] = await Promise.all(['The Duke', 'Lamp.ply', 'Rug'].map(n => idOf(s, n)));
    s.mouse = { x: 520, y: 330, down: false, on: false };
    await s.cmd('connect').catch(() => {});
    await s.settle(20, 4);
    s.roll('join');
    await until(s, 56, cam);
    s.mouse.on = true;
    const pick = async (id, f) => {
      const to = await mid(s, id);
      await until(s, f, cam, { to, ease: EASE.soft });
      // Shift keeps the tool in hand for the next pair.
      s.mouse.down = true; const a = s.input('mousePressed', s.mouse.x, s.mouse.y, { modifiers: 8, buttons: 1 }); await until(s, s.f + 1, cam); await a;
      s.mouse.down = false; const b = s.input('mouseReleased', s.mouse.x, s.mouse.y, { modifiers: 8, button: 'left' }); await until(s, s.f + 1, cam); await b;
    };
    await pick(duke, 72); await pick(lamp, 90); await pick(lamp, 102); await pick(rug, 120);
    await until(s, 134, cam, { to: await s.spot('#toolbar [data-cmd="connect"]') });
    await until(s, 148, cam);
    const row = await s.page.evaluate(() => { const r = [...document.querySelectorAll('#ctx-menu button, #ctx-menu [role^="menuitem"]')].find(b => b.textContent.trim().startsWith('Join everything'))?.getBoundingClientRect(); return r && [r.x + 60, r.y + r.height / 2]; });
    if (!row) throw new Error('no Join everything');
    await until(s, 164, cam, { to: row });
    await tap(s, cam);
    await until(s, 178, cam);
    s.mouse.on = false;
    await until(s, 244, cam);
    await cut(s);
  },

  // Light or dark, on the beat, with the sidebar's own switch.
  async side() {
    const s = await open('/');
    await s.load(board('living'));
    // Its crossfade is a view transition, which stands still under the film's clock, so the app's own fade does it.
    await s.page.evaluate(() => { document.startViewTransition = undefined; document.getElementById('menu-btn').click(); });
    await lines(s, [['Pick a side.', 0, 62]]);
    await s.settle(40, 8);
    await s.page.evaluate(() => { [...document.querySelectorAll('#sidebar [role="tab"]')].find(b => /Look/.test(b.textContent))?.click(); });
    await s.settle(60, 8);
    await s.page.evaluate(() => document.activeElement?.blur());
    const cam = f => ({ x: -130 + 20 * f / 240, y: 0, zoom: 0.8 * creep(f, 1.2) });
    await still(s, cam(0));
    const [x, y] = await s.page.evaluate(() => { const i = document.getElementById('opt-dark'), r = (i.closest('label') ?? i).getBoundingClientRect(); return [r.right - 22, r.y + r.height / 2]; });
    s.mouse = { x: x + 180, y: y + 110, down: false, on: false };
    s.roll('side');
    await until(s, 54, cam);
    s.mouse.on = true;
    await until(s, 74, cam, { to: [x, y] });
    for (const f of [75, 120, 165]) { await until(s, f, cam); await tap(s, cam); }
    await until(s, 244, cam);
    await cut(s);
  },

  // A board card opens another board, and one in that another, three times: the camera never stops going in.
  async worlds() {
    const s = await open('/');
    await s.load(board('worlds'));
    await lines(s, [['Enter other worlds.', 0, 62]]);
    await css(s, '#board-path { visibility: hidden !important; }');
    // Been in and out once, so that every board card has its picture, as the app takes it on the way out.
    const enter = name => s.page.evaluate(n => { const i = window.mbrd.board.items.find(i => i.type === 'board'); if (i.name !== n) throw new Error(i.name); window.mbrd.cmds.openBoard(i.id); }, name);
    const wall = { x: 0, y: 0, zoom: 0.72 };
    for (const name of ['Kitchen', 'Garden', 'Holiday']) { await enter(name); await still(s, wall, 90); }
    for (let i = 2; i >= 0; i--) {
      const was = await s.page.evaluate(() => window.mbrd.board.title);
      await s.cmd('leaveBoard');
      await s.until(t => window.mbrd.board.title !== t, was);
      await s.settle(60, 10);
    }
    // The middle of the picture on the board card, which is where the camera goes.
    const door = await s.page.evaluate(() => { const r = document.querySelector('.board-peek').getBoundingClientRect(), { vp } = window.mbrd, p = vp.toWorld?.(r.x + r.width / 2 - vp.left, r.y + r.height / 2 - vp.top); return p ? { x: p.x, y: p.y } : null; }) ?? { x: 0, y: 12 };
    console.log('  door', JSON.stringify(door));
    const start = { x: 0, y: 0, zoom: 1 }, deep = { ...door, zoom: 5 };
    await still(s, start, 90);
    s.mouse = { x: 640, y: 420, down: false, on: false };
    s.roll('worlds');
    const first = f => (f < 78 ? { ...start, zoom: creep(f) } : between({ ...start, zoom: creep(78) }, deep, EASE.in(clamp((f - 78) / 42))));
    await until(s, 56, first);
    s.mouse.on = true;
    await until(s, 72, first, { to: [W / 2 + 10, H / 2 + 6] });
    await tap(s, first);
    await tap(s, first);
    s.mouse.on = false;
    // The double click has asked for the board. It is opened when the camera is through the frame.
    await until(s, 120, first);
    for (const [i, name] of ['Kitchen', 'Garden', 'Holiday'].entries()) {
      const out = s.out; s.out = null;
      if (await s.page.evaluate(n => window.mbrd.board.title !== n, name)) await enter(name);
      const from = 120 + 60 * i, last = i === 2;
      const cam = f => (last ? between(wall, { x: 0, y: 6, zoom: 1.12 * creep(Math.max(0, f - from - 60)) }, EASE.out(clamp((f - from) / 70))) : between(wall, deep, clamp((f - from) / 60) ** 1.7));
      await still(s, cam(from), 60);
      s.out = out;
      await until(s, last ? 304 : from + 60, cam);
    }
    await cut(s);
  },

  // A board made a step at a time, then its Timeline dragged back to nothing and forward again.
  async time() {
    const s = await open('/', { prefs: { 'mbrd.timeline': '1' } });
    await s.load(board('bare'));
    await lines(s, [['Turn back time.', 0, 62]]);
    const SRC = join(HERE, 'source'), view = { x: 0, y: -92, zoom: 0.5 };
    await still(s, view);
    const steps = [['sofas', 'orange', -330, 110], ['photos', 'home-625', 330, 110], ['sofas', 'green', 330, -60], ['photos', 'home-834', -330, -60], ['photos', 'home-305', -560, 40], ['sofas', 'yellow', 560, 110], ['photos', 'home-1068', 560, -60],
      ['sofas', 'red', -330, -220], ['photos', 'home-42', 330, -220], ['photos', 'warm-210', 0, 160], ['sofas', 'pink', 560, -220], ['photos', 'green-530', -560, -190], ['photos', 'sea-1041', 0, -260], ['sofas', 'royal', -690, 130], ['photos', 'travel-946', 700, 0]];
    for (const [dir, file, x, y] of steps) {
      const had = await s.page.evaluate(() => window.mbrd.board.items.length);
      await s.setView(view);
      await s.drop([{ path: join(SRC, dir, `${file}.jpg`), name: `${file}.jpg`, type: 'image/jpeg' }], ...await s.screen(x, y));
      await s.until(n => window.mbrd.board.items.length > n, had);
      await s.settle(14, 10);
    }
    await s.page.evaluate(() => { window.mbrd.selection.clear(); document.activeElement?.blur(); });
    await s.settle(620, 0);
    await still(s, view);
    // Fifteen steps alike are one mark. Pressed, it opens to show each.
    await s.page.evaluate(() => document.querySelector('.tl-track [data-run]').click());
    await s.settle(60, 8);
    await s.page.evaluate(() => document.activeElement?.blur());
    const rail = await s.page.evaluate(() => { const m = document.querySelector('.tl-marker').getBoundingClientRect(), t = [...document.querySelectorAll('.tl-track [role="option"]')].map(o => { const r = o.getBoundingClientRect(); return r.x + r.width / 2; }); return { x: m.x + m.width / 2, y: m.y + m.height / 2, first: t[0], n: t.length }; });
    console.log('  rail', JSON.stringify(rail));
    const cam = f => ({ ...view, zoom: view.zoom * creep(f, 0.6) });
    // Pictures are read again in real time as their cards come back.
    const read = () => s.page.evaluate(() => window.__wait(45));
    s.mouse = { x: rail.x + 90, y: rail.y - 90, down: false, on: false };
    s.roll('time');
    await until(s, 54, cam);
    s.mouse.on = true;
    await until(s, 72, cam, { to: [rail.x, rail.y - 7] });
    s.mouse.down = true; const a = s.input('mousePressed', s.mouse.x, s.mouse.y, { buttons: 1 }); await until(s, 75, cam); await a;
    await until(s, 165, cam, { to: [rail.first - 16, rail.y - 7], ease: EASE.soft, also: read });
    await until(s, 180, cam);
    await until(s, 240, cam, { to: [rail.x + 4, rail.y - 7], ease: EASE.soft, also: read });
    s.mouse.down = false; const b = s.input('mouseReleased', s.mouse.x, s.mouse.y, { button: 'left' }); await until(s, s.f + 1, cam); await b;
    await until(s, 304, cam, { to: [rail.x + 60, rail.y - 120], ease: EASE.soft });
    await cut(s);
  },

  // The last act, in one take: the fjord again, out to the whole of it, dark and light on the bar, down to the note, and out once more.
  async boss() {
    const s = await open('/');
    await s.load(board('boss'));
    await lines(s, [['The final boss.', 8, 116, 0.16]]);
    await css(s, `#film-room { position: fixed; left: 0; right: 0; top: 84px; z-index: 89; margin: 0; text-align: center; font: 600 52px/1 'Vollkorn', serif; color: var(--ink); opacity: 0; pointer-events: none; }`);
    await s.page.evaluate(() => { const p = document.createElement('p'); p.id = 'film-room'; p.textContent = 'There is always more room.'; document.body.append(p); });
    const [fjord, note] = await s.page.evaluate(() => ['Fjord', 'Will it fit through the door?'].map(n => { const i = window.mbrd.board.items.find(i => i.name === n); return { x: i.x, y: i.y, w: i.w }; }));
    const full = FULL * 300 / fjord.w, whole = { x: 0, y: 265, zoom: 0.112 }, door = { x: note.x - 62, y: note.y + 6, zoom: 2 }, small = { x: 0, y: 560, zoom: 0.1 };
    const cam = f => {
      if (f < 120) return { x: fjord.x, y: fjord.y, zoom: full * creep(f) };
      if (f < 540) return between({ x: fjord.x, y: fjord.y, zoom: full * creep(120) }, { ...whole, zoom: whole.zoom * (1 - 0.05 * clamp((f - 330) / 210)) }, away(clamp((f - 120) / 200)));
      if (f < 690) return between({ ...whole, zoom: whole.zoom * 0.95 }, { ...door, zoom: door.zoom * creep(Math.max(0, f - 600), 1.2) }, smooth(clamp((f - 540) / 60)));
      return between({ ...door, zoom: door.zoom * creep(90, 1.2) }, small, smooth(clamp((f - 690) / 66)));
    };
    // Every card drawn once at each size it is seen at.
    for (const f of [540, 330, 250, 200, 170, 600, 840]) await still(s, cam(f), 120);
    await bars(s, 0);
    await still(s, cam(0), 120);
    // The app's own fade between light and dark, as in side().
    await s.page.evaluate(() => { document.startViewTransition = undefined; });
    s.roll('boss');
    await until(s, 844, cam, { also: async f => {
      if (f === 359 || f === 479) await s.page.evaluate(() => document.getElementById('opt-dark').click());
      // The app puts so many cards back on the board a frame. It gets five frames to one of the film's here, as on a faster
      // screen, or most of the sofa comes in late.
      if (f > 690 && f < 775) for (let i = 0; i < 4; i++) { await s.frame(); await s.page.evaluate(() => window.__wait(4)); }
      await bars(s, clamp((f - 150) / 30));
      await s.page.evaluate(k => { const p = document.getElementById('film-room'); p.style.opacity = k; p.style.translate = `0 ${(1 - k) * 14}px`; }, EASE.out(clamp((f - 744) / 16)));
    } });
    await cut(s);
  },

  // The name in the app's Collage letters, on a board with nothing on it but its flowers.
  async end() {
    const s = await open('/');
    await s.load(board('end'));
    const letters = [0, 1, 2, 3, 4, 5].map(i => `data:image/webp;base64,${readFileSync(join(HERE, 'source', 'made', `mbrd-${i}.webp`)).toString('base64')}`);
    await s.page.evaluate(async letters => {
      const end = document.createElement('div');
      end.id = 'film-end';
      end.innerHTML = `${letters.map(() => '<img>').join('')}<p>An infinite mood board.</p><p>mbrd.valjdakosta.com</p><p>Free. No account.</p><p>In your browser, and on Windows, macOS, Linux and Android.</p>`;
      document.body.append(end);
      [...end.querySelectorAll('img')].forEach((i, k) => { i.src = letters[k]; });
      await Promise.all([...end.querySelectorAll('img')].map(i => i.decode()));
    }, letters);
    await css(s, `#film-end { position: fixed; inset: 0; z-index: 80; pointer-events: none; text-align: center; font-family: 'Vollkorn', serif; color: var(--ink); }
      #film-end img { position: absolute; left: 50%; top: 62px; width: 540px; margin-left: -270px; visibility: hidden; }
      #film-end p { position: absolute; left: 0; right: 0; margin: 0; opacity: 0; line-height: 1.2; }
      #film-end p:nth-of-type(1) { top: 258px; font-size: 34px; font-weight: 600; }
      #film-end p:nth-of-type(2) { top: 326px; font-size: 44px; font-weight: 700; }
      #film-end p:nth-of-type(3) { top: 396px; font-size: 27px; font-weight: 500; }
      #film-end p:nth-of-type(4) { top: 440px; font-size: 22px; font-weight: 500; }
      #menu-btn, #drawer-dock, #corner, #toolbar { visibility: hidden; } #undid, #saved, #toast { visibility: hidden !important; }`);
    await still(s, { x: 0, y: 0, zoom: 0.94 }, 120);
    s.roll('end');
    // Ten times a second, as on the app's loading screen, then on the beat.
    const swaps = [...Array.from({ length: 5 }, (_, i) => 6 * i), ...Array.from({ length: 11 }, (_, i) => 30 + 30 * i)];
    await until(s, 424, f => ({ x: 0, y: 0, zoom: 0.94 - 0.05 * EASE.out(clamp(f / 300)) }), { also: f => s.page.evaluate(([n, ...lines]) => {
      document.querySelectorAll('#film-end img').forEach((i, k) => { i.style.visibility = k === n ? 'visible' : 'hidden'; });
      document.querySelectorAll('#film-end p').forEach((p, k) => { const v = lines[k]; p.style.opacity = v; p.style.translate = `0 ${(1 - v) * 14}px`; });
    }, [(swaps.filter(at => at <= f).length - 1) % 6, ...[30, 60, 90, 120].map(at => EASE.out(clamp((f - at + 1) / 12)))]) });
    await cut(s);
  },
};

/** A camera move over a board: from, to, frames, its words, and something to press on the way. */
const move = (name, file, from, to, n, { ease = EASE.out, words = [], before } = {}) => {
  SHOTS[name] = async () => {
    const s = await open('/');
    await s.load(board(file));
    await lines(s, words);
    await still(s, to, 60);
    await still(s, from, 60);
    if (before) await before(s);
    s.roll(name);
    await until(s, n + 4, f => between(from, to, ease(clamp(f / n))));
    await cut(s);
  };
};
move('woods', 'forest', { x: -420, y: 260, zoom: 0.62 }, { x: 120, y: -60, zoom: 1.02 }, 120, { ease: EASE.soft, words: [['Explore every biome.', 0, 76]] });
move('desert', 'desert', { x: 420, y: 330, zoom: 0.95 }, { x: -260, y: -140, zoom: 0.8 }, 60, { ease: EASE.soft });
move('deep', 'ocean', { x: -100, y: 420, zoom: 1.15 }, { x: 60, y: -120, zoom: 0.7 }, 60, { ease: EASE.soft });
move('north', 'snow', { x: -380, y: -100, zoom: 0.85 }, { x: 300, y: 60, zoom: 1.0 }, 60, { ease: EASE.soft });
move('night', 'night', { x: 0, y: 0, zoom: 1.5 }, { x: 0, y: 0, zoom: 0.62 }, 60);
move('city', 'concrete', { x: -500, y: 240, zoom: 1.0 }, { x: 60, y: 120, zoom: 0.68 }, 30);
move('meadow', 'herbarium', { x: 0, y: 0, zoom: 1.2 }, { x: 0, y: 0, zoom: 0.5 }, 30);
move('locals', 'beasts', { x: 100, y: -120, zoom: 1.4 }, { x: 100, y: 0, zoom: 0.72 }, 30);
move('paint', 'paint', { x: -420, y: 180, zoom: 1.3 }, { x: 200, y: -80, zoom: 0.8 }, 30);
// A heap put in order by one press of Arrange, seen from its first frame.
move('order', 'heap', { x: 0, y: 0, zoom: 0.62 }, { x: 0, y: 0, zoom: 0.5 }, 30, { before: async s => { await s.page.evaluate(() => { window.mbrd.vp.fit = () => {}; }); await s.cmd('arrangeAs', 'grid'); } });

const wanted = process.argv.slice(2);
for (const name of wanted.length ? wanted : Object.keys(SHOTS)) {
  if (!SHOTS[name]) throw new Error(`no shot called ${name}`);
  await SHOTS[name]();
}
done();
process.exit(0);
