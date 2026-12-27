// Every shot of the film, off the real app into shots/<name>.mkv. A beat is 36 frames (100 bpm), a
// sixteenth 9: what happens in a shot happens on that grid, and sound.py puts its sounds there.
//   node research/trailer-cinetic-2026-12-27/shots.mjs [name ...]      ROUGH=1 for small, quick ones

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EASE, HERE, done, open } from './film.mjs';
import { LOOKS } from './scenes.mjs';

const edit = JSON.parse(readFileSync(join(HERE, 'edit.json')));
const board = name => join(HERE, 'boards', `${name}.mbrd`);
const clamp = t => Math.min(1, Math.max(0, t));
/** Where the camera stands on "see it.": the end of the trip, every look, and the start of the heap. */
const NEAR = 1.5, WIDE = 1.02;
/** From the dial on it draws back, one long breath out, `f` counted from there: at 120% the flowers start to come in at the sides. */
const lookView = f => ({ x: 0, y: 0, zoom: NEAR * (WIDE / NEAR) ** ((1 - Math.cos(Math.PI * clamp((f - 60) / 516))) / 2) });
/** The window the app is filmed in: small, so that its buttons and words are large in the picture. */
const WINDOW = { w: 960, h: 540 };
const app = () => open('/', WINDOW);
/** The app's own way of moving a card (slideFrom() in canvas/items.ts). */
const smooth = t => (t < 0.5 ? 8 * t ** 4 : 1 - (-2 * t + 2) ** 4 / 2);

/** A rule for the page, for as long as it is filmed. */
const css = (s, rules) => s.page.evaluate(r => { const c = new CSSStyleSheet(); c.replaceSync(r); document.adoptedStyleSheets = [...document.adoptedStyleSheets, c]; }, rules);
/** Undo stands in for cards being put down, and Delete for the board being cleared, so what they say of themselves stays out. */
const quiet = s => css(s, '#undid, #toast { visibility: hidden !important; }');
const still = async (s, view, n = 60) => { await s.setView(view); await s.settle(n, 10); await s.sharp(); await s.settle(30, 3); };

/** Frames up to `to` of the shot, the camera on `view(f)`. */
const until = async (s, clock, to, view, more = {}) => {
  const n = to - clock.f;
  if (n > 0) await s.run(n, { ...more, each: async () => { clock.f++; if (view) await s.setView(view(clock.f)); await more.also?.(clock.f); } });
};

/** The frames of the typed letters. */
const KEYS = [4, 8, 12, 16, 23, 28, 33, 40];
const clamp2 = t => Math.min(1, Math.max(-1, t));
/** Out from the note and along the trip, to "see it.". */
const TRIP = f => {
  const p = clamp((f - 62) / 506), along = EASE.soft(p) * 0.45 + p * p * (3 - 2 * p) * 0.55;
  return { x: -1120 + 1120 * along, y: 14 * (1 - along), zoom: 2.5 + (1.32 - 2.5) * smooth(clamp((f - 44) / 116)) + (NEAR - 1.32) * EASE.soft(clamp((f - 396) / 172)) };
};

const SHOTS = {
  // "Plan it," is typed in the app's note editor, and Save is pressed.
  async write() {
    const s = await app();
    await s.load(board('route-empty'));
    await still(s, TRIP(60));
    await s.cmd('editNote', await s.page.evaluate(() => window.mbrd.board.items[0].id));
    await s.settle(60, 6);
    const save = await s.page.evaluate(() => { const b = [...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim() === 'Save').getBoundingClientRect(); return [b.x + b.width / 2 + 20, b.y + b.height / 2 + 4]; });
    const from = [save[0] + 120, save[1] - 40];
    s.mouse = { x: from[0], y: from[1], down: false, on: true };
    await s.settle(10);
    s.roll('write');
    const clock = { f: 0 };
    // A hand's rhythm, with a breath before the second word.
    for (const [i, c] of [...'Plan it,'].entries()) {
      const f = KEYS[i], k = clamp((f - 23) / 20);
      await until(s, clock, f - 1, null, k ? { to: [0, 1].map(n => from[n] + (save[n] - from[n]) * EASE.soft(k)), ease: EASE.linear } : {});
      const sent = s.cdp.send('Input.insertText', { text: c });
      await until(s, clock, f, null);
      await sent;
    }
    await until(s, clock, 53, null, { to: save, ease: EASE.out });
    await s.down();
    await s.run(12);
    await s.cut();
    await s.close();
  },

  // Then the trip lands, card after card, each with its line. They are taken off first, the last one
  // first, and the app's own Undo puts them back.
  async plan() {
    const s = await app();
    await s.load(board('route'));
    await quiet(s);
    await still(s, { x: 0, y: 0, zoom: 1 });
    const cards = await s.page.evaluate(() => window.mbrd.board.items.map(i => ({ id: i.id, x: i.x, y: i.y })));
    const way = cards.slice(0, 7), loose = cards.slice(7);
    // Frame, kind, which: the seven of the way on a beat, their lines a sixteenth later, the rest between.
    const on = [[72, 1], [144, 2], [216, 3], [288, 4], [360, 5], [504, 6]].flatMap(([f, i]) => [[f, 'card', way[i]], [f + 9, 'line', i]]);
    const free = [99, 108, 171, 180, 189, 243, 252, 306, 315, 324, 378, 387, 396, 414, 423, 432, 450, 459].map((f, i) => [f, 'card', loose[i]]);
    // Those out of sight until the looks draw back come in one step.
    const score = [...on, ...free, [468, 'rest', loose.slice(free.length)]].sort((a, b) => a[0] - b[0]);
    const ids = way.map(i => i.id);
    for (const [, kind, what] of [...score].reverse()) {
      await s.page.evaluate(([kind, what, way]) => {
        const { cmds, selection } = window.mbrd;
        if (kind === 'line') { cmds.removeConnection(way[what - 1], way[what]); return; }
        selection.clear(); for (const i of [what].flat()) selection.add(i.id); cmds.deleteSelection();
      }, [kind, what, ids]);
      await s.settle(12, 4);
    }
    await s.page.evaluate(() => document.activeElement?.blur());
    await s.settle(620, 0);
    await still(s, TRIP(60), 150);
    s.mouse.on = false;
    s.roll('plan');
    const clock = { f: 60 };
    for (const [f] of score) { await until(s, clock, f - 1, TRIP); await s.cmd('undo'); }
    await until(s, clock, 582, TRIP);
    await s.cut();
    await s.close();
    // Where each was on the screen as it landed, -1 to 1, for sound.py.
    writeFileSync(join(HERE, 'landings.json'), JSON.stringify(score.filter(i => i[1] !== 'rest').map(([f, kind, what]) => {
      const v = TRIP(f), x = kind === 'line' ? (way[what].x + way[what - 1].x) / 2 : what.x;
      return [f, kind, +clamp2((x - v.x) * v.zoom / 480).toFixed(2)];
    })) + '\n');
  },

  // The Whimsy dial, by hand: scrapbook to print and back, and "see it." stays where it is.
  async dial() {
    const s = await app();
    await s.load(board('route'));
    await quiet(s);
    await still(s, lookView(0), 90);
    await s.page.evaluate(() => { document.getElementById('menu-btn').click(); });
    await s.settle(40, 8);
    await s.page.evaluate(() => { [...document.querySelectorAll('#sidebar [role="tab"]')].find(b => /Look/.test(b.textContent))?.click(); });
    await s.settle(60, 8);
    await s.page.evaluate(() => document.activeElement?.blur());
    const r = await s.page.evaluate(() => { const r = document.getElementById('opt-whimsy').getBoundingClientRect(); return [r.x, r.y + r.height / 2, r.width]; });
    const stop = k => [r[0] + 9 + (r[2] - 18) * k / 2, r[1]];
    s.mouse = { x: stop(0)[0] + 90, y: r[1] + 60, down: false, on: true };
    await s.settle(20, 4);
    s.roll('dial');
    const clock = { f: 0 }, go = (to, more) => until(s, clock, to, lookView, more);
    await go(26, { to: stop(0) });
    await s.down(); clock.f++;
    // The look changes on frames 36, 72 and 144, part of the way through each pull.
    await go(30);
    await go(42, { to: stop(1.02), ease: EASE.soft });
    await go(67);
    await go(79, { to: stop(2), ease: EASE.soft });
    await go(136);
    await go(148, { to: stop(0), ease: EASE.soft });
    await go(168);
    await s.up(); clock.f++;
    await go(222, { to: [stop(0)[0] + 60, r[1] + 60], ease: EASE.soft });
    await s.cut();
    await s.close();
  },

  // The heap, tidied by one press of Arrange, which puts the sentence in order. The board is set to
  // Grid rings by Date added. Then the rest is cleared away, and the name comes.
  async sorted() {
    const s = await app();
    await s.load(board('heap'));
    await quiet(s);
    // Arrange moves the camera too: the push in below stands in for it. And of the four ways round it
    // may turn its rings, this is the one that reads from left to right.
    await s.page.evaluate(() => { window.mbrd.vp.fit = () => {}; });
    const letters = [0, 1, 2, 3, 4, 5].map(i => `data:image/webp;base64,${readFileSync(join(HERE, 'source', 'made', `mbrd-${i}.webp`)).toString('base64')}`);
    await s.page.evaluate(async letters => {
      const end = document.createElement('div');
      end.id = 'film-end';
      end.innerHTML = `${letters.map(() => '<img>').join('')}<p>An infinite mood board.</p><p>Free. No account.</p><p>mbrd.valjdakosta.com</p>`;
      document.body.append(end);
      [...end.querySelectorAll('img')].forEach((i, k) => { i.src = letters[k]; });
      await Promise.all([...end.querySelectorAll('img')].map(i => i.decode()));
    }, letters);
    await css(s, `#film-end { position: fixed; inset: 0; z-index: 80; pointer-events: none; text-align: center; font-family: var(--font-display); color: var(--ink); }
      #film-end img { position: absolute; left: 50%; top: 50px; width: 520px; margin-left: -260px; visibility: hidden; }
      #film-end p { position: absolute; left: 0; right: 0; margin: 0; opacity: 0; }
      #film-end p:nth-of-type(1) { top: 334px; font-size: 33px; line-height: 1.2; font-weight: 600; }
      #film-end p:nth-of-type(2) { top: 383px; font-size: 27px; line-height: 1.2; font-weight: 500; }
      #film-end p:nth-of-type(3) { top: 421px; font-size: 27px; line-height: 1.2; font-weight: 500; }
      #menu-btn, #drawer-dock, #corner, #toolbar { opacity: var(--film-bars, 1) !important; transition: none !important; }`);
    await still(s, { x: 0, y: 0, zoom: 0.93 }, 90);
    await still(s, lookView(576), 60);
    s.mouse = { x: 800, y: 330, down: false, on: false };
    await s.settle(5);
    s.roll('sorted');
    const clock = { f: 0 };
    const FAR = 0.93, IN = 1.85, REST = 0.9;
    const cam = f => {
      const back = smooth(clamp(f / 62)), into = smooth(clamp((f - 156) / 84)), out = smooth(clamp((f - 356) / 76));
      const z0 = lookView(576).zoom;
      const zoom = z0 * (FAR / z0) ** back * (1 - 0.04 * clamp((f - 40) / 104) * (1 - into)) * (IN / FAR) ** into * (1 + 0.05 * clamp((f - 200) / 156)) * (REST / IN / 1.05) ** out;
      return { x: 0, y: 0, zoom };
    };
    await until(s, clock, 100, cam);
    s.mouse.on = true;
    const press = await s.spot('#toolbar [data-cmd="rearrange"]');
    // On the button and off it again before its menu of shapes would open.
    await until(s, clock, 141, cam, { to: press, ease: t => t ** 1.4 });
    await until(s, clock, 143, cam);
    await s.page.evaluate(r => { const was = Math.random; Math.random = () => { Math.random = was; return r; }; }, TURN);
    await s.down(); clock.f++; await s.setView(cam(clock.f));
    await until(s, clock, 146, cam);
    await s.up(); clock.f++;
    await until(s, clock, 178, cam, { to: [1010, 330], ease: EASE.out });
    s.mouse.on = false;
    await until(s, clock, 359, cam);
    await s.page.evaluate(() => {
      const { board, selection, cmds } = window.mbrd;
      selection.clear();
      for (const i of board.items) if (!['Plan it,', 'see it.', 'Sorted.'].includes(i.name)) selection.add(i.id);
      cmds.deleteSelection();
    });
    // The letters change ten times a second, as on the app's loading screen, and then a beat apart.
    const swaps = [...Array.from({ length: 12 }, (_, i) => 432 + 6 * i), ...Array.from({ length: 9 }, (_, i) => 504 + 36 * i)];
    const bars = f => s.page.evaluate(([o, n, ...lines]) => {
      document.documentElement.style.setProperty('--film-bars', o);
      document.querySelectorAll('#film-end img').forEach((i, k) => { i.style.visibility = k === n ? 'visible' : 'hidden'; });
      document.querySelectorAll('#film-end p').forEach((p, k) => { const v = lines[k]; p.style.opacity = v; p.style.translate = `0 ${(1 - v) * 18}px`; });
    }, [1 - clamp((f - 360) / 24), swaps.filter(at => at <= f).length ? (swaps.filter(at => at <= f).length - 1) % 6 : -1, ...[539, 575, 611].map(at => EASE.out(clamp((f - at) / 14)))]);
    await until(s, clock, edit.cuts.at(-1).frames + 4, cam, { also: f => bars(f - 1) }); // the clock counts from 1, the film from 0
    await s.cut();
    await s.close();
  },
};

// A look for each cut that names one, only as much as the edit uses, with the camera where it is by then.
let at = 0;
for (const c of edit.cuts) {
  if (LOOKS[c.shot]) {
    const from = at - 576;
    SHOTS[c.shot] = async () => {
      const s = await app();
      await s.load(board(c.shot));
      await still(s, lookView(from), 90);
      s.roll(c.shot);
      const clock = { f: from };
      await until(s, clock, from + c.frames + 4, lookView);
      await s.cut();
      await s.close();
    };
  }
  at += c.frames;
}

/** An answer of Math.random that Arrange turns its rings half way round for (mulberry32, arrange/arrangements.ts). */
const { mulberry32 } = await import('../../web/assets/js/util.ts');
let TURN = 0.1;
while (Math.floor(mulberry32((TURN * 0xffffffff) >>> 0)() * 4) !== 2) TURN += 0.01;

const wanted = process.argv.slice(2);
for (const name of wanted.length ? wanted : Object.keys(SHOTS)) {
  if (!SHOTS[name]) throw new Error(`no shot called ${name}`);
  await SHOTS[name]();
}
done();
process.exit(0);
