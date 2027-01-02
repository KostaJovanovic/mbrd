// The pictures, by the last commit of their group in patch-notes.md. Run some or all:
//   node research/patch-pictures-2027-01-02/scenes.mjs 18 47 ...
// Each group's pictures land in out/ as <commit>-<what>.webp, 880 by 550.

import { C, F, FENCE, L, MODEL, N, P, S, SRC, STL, T, TUNE, VIDEO, closeAll, open, rows, sharp, strips } from './lib.mjs';

const PAINT = N('# Paint\nthe blue of the door, not of the water', 0, 0, 1, 210, 200);
const SHORE = N('# Bring back\nflat stones and one good shell', 0, 0, 3, 210, 200);
const WIKI = L('https://en.wikipedia.org/wiki/Lighthouse', 'Lighthouse', 0, 0);
/** The sea board: photos, notes, a link and a sound, with room for a title. */
const SEA = (more = []) => rows([
  [P('sea-1050'), P('sea-870'), ...(more.title ? [T(0, 0, 360, 130)] : []), P('sea-1069'), P('travel-77')],
  [TUNE(0, 0), PAINT, P('sea-49'), P('sea-846'), ...(more.mid ?? [])],
  [P('dusk-867'), SHORE, P('sea-909'), ...(more.low ?? [WIKI]), P('sea-626')],
]);
const quiet = s => s.hide('#toast, .toast, #scale-bar');

const scenes = {
  async 18() {
    const s = await open(18);
    await s.board({ items: SEA() }); await quiet(s);
    await s.shot('18-board');
    await s.close();
    await levels(18, '18-whimsy', { items: SEA() }, { x: -40, y: -20, zoom: 1.1 });
  },
  async 47() {
    const s = await open(47);
    await s.board({ items: rows([[P('sea-1050'), STL('Jug', 0, 0), P('travel-77')], [STL('Lamp', 0, 0), P('sea-49'), STL('Shell', 0, 0), TUNE(0, 0)]]) }); await quiet(s);
    await s.shot('47-models');
    await s.cmd('find'); await s.rest(500);
    await s.page.keyboard.type('sea'); await s.rest(600);
    await s.shot('47-find', { w: 760, y: 260 });
    await s.close();
  },
  async 51() {
    const strip = [];
    for (const [i, set] of [['flowers-696', 'flowers-360', 'warm-553', 'flowers-976'], ['green-189', 'green-940', 'green-306', 'green-935'], ['sea-1050', 'sea-846', 'sea-870', 'sea-49']].entries()) {
      const s = await open(51, { w: 560, h: 1040, scale: 1.5 });
      await s.board({ items: rows(set.map(p => [P(p)]), { high: 230 }) }); await quiet(s);
      await s.rest(1200);
      strip.push(await s.peek(`palette${i}`));
      await s.close();
    }
    await strips('51-palette', strip);
  },
  async 60() {
    const s = await open(60);
    await s.board({ items: [
      N('# Packing\n- wool socks\n- the good knife\n- film for the camera', -250, 20, 1, 220, 220), N('# Late October\nThe coat has been through two winters since. So has one acorn, and a leaf.', 0, 20, 2, 220, 220),
      N('# Bring back\nflat stones and **one** good shell', 250, 20, 3, 220, 220)] }, { x: 0, y: 0, zoom: 1.4 }); await quiet(s);
    await s.shot('60-notes', { w: 1100 });
    await s.close();
  },
  async 75() {
    const s = await open(75, { phone: true });
    await s.peek('a');
    await s.board({ items: rows([[P('sea-1050')], [P('sea-846')], [P('sea-49')]]) });
    await s.peek('b');
    await s.close();
  },
  async 90() {
    const s = await open(90);
    await s.peek('a');
    await s.close();
  },
  async 105() {
    const s = await open(105);
    await s.board({ items: rows([
      [P('sea-1050'), P('sea-870'), P('sea-1069'), P('travel-77'), P('sea-13'), P('green-189')], [P('sea-49'), P('travel-947'), P('sea-846'), P('dusk-867'), P('flowers-696'), P('sea-640')],
      [P('sea-909'), P('sea-609'), P('sea-626'), P('green-306'), P('flowers-152'), P('warm-553')], [P('snow-906'), P('green-434'), P('home-431'), P('animals-1062'), P('green-977'), P('night-901')]], { gap: 24 }) }); await quiet(s);
    await s.shot('105-photos');
    await s.close();
  },
  async 112() {
    const s = await open(112);
    await s.board({ items: SEA() }); await quiet(s);
    await s.peek('a');
    await s.cmd('credits'); await s.rest(600); await s.peek('credits');
    await s.close();
  },
  async 122() {
    const s = await open(122);
    await s.board({ items: [FENCE('Shore', -330, 20, 560, 420), FENCE('Colours', 250, 20, 440, 420),
      P('sea-1050', -460, 90, 250), P('sea-846', -190, 90, 230), SHOREAT(-460, -100), P('sea-609', -200, -90, 240), C('#2f4858', 130, 80), C('#e9c46a', 290, 80), C('#c2553a', 130, -100), C('#4f6d4a', 290, -100)] }); await quiet(s);
    await s.peek('a');
    await s.cmd('addSwatch'); await s.rest(700); await s.peek('b');
    await s.close();
  },
  async 128() {
    const s = await open(128);
    await s.board({ items: SEA({ title: 1 }) }); await quiet(s);
    await s.cmd('feed'); await s.rest(1200); await s.peek('feed');
    await s.cmd('feed'); await s.rest(600); await s.cmd('playlist'); await s.rest(800); await s.peek('playlist');
    await s.cmd('library'); await s.rest(800); await s.peek('library');
    await s.close();
  },
  async 130() {
    const s = await open(130);
    await s.board({ items: SEA({ title: 1 }), joins: [[5, 6], [6, 7]] }); await quiet(s);
    await s.peek('a');
    await s.close();
  },
};

const SHOREAT = (x, y) => ({ ...SHORE, x, y, h: 170 });

/** The same place at Softish, the middle and Harsh, side by side. */
async function levels(n, name, board, view, opts = {}) {
  const files = [];
  for (const whimsy of [0, 1, 2]) {
    const s = await open(n, { w: 560, h: 1040, scale: 1.5, whimsy, ...opts });
    await s.board(board, view); await quiet(s);
    files.push(await s.peek(`whimsy${whimsy}`));
    await s.close();
  }
  await strips(name, files);
}

const want = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(scenes);
const queue = [...want];
await Promise.all(Array.from({ length: 5 }, async () => {
  while (queue.length) {
    const n = queue.shift(), t0 = Date.now();
    try { await scenes[n](); console.log(n, 'ok', Date.now() - t0); } catch (e) { console.log(n, 'FAILED', e.message.split('\n').slice(0, 4).join(' | ').slice(0, 400)); }
  }
}));
await closeAll();
process.exit(0);
