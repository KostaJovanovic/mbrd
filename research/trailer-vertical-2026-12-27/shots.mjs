// The film, off the real app into shots/take.mkv: one take on one board, with one finger and then two. What
// happens starts on the frames in edit.json. The touches are real ones and the app answers them itself: it
// glides after a flick, carries the card, zooms under a pinch. Only where each finger goes is worked out here.
//   node research/trailer-vertical-2026-12-27/shots.mjs [first last]      ROUGH=1 for a small, quick one

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { EASE, H, HERE, W, done, lerpView, open } from './film.mjs';
import { AT, board, ids, place } from './scenes.mjs';

const edit = JSON.parse(readFileSync(join(HERE, 'edit.json')));
const NEAR = 1.85;
const at = (name, zoom = NEAR) => ({ ...place(...AT[name]), zoom });
/** A board point on the screen, under a view. */
const seen = (p, v) => [W / 2 + (p.x - v.x) * v.zoom, H / 2 - (p.y - v.y) * v.zoom];
const under = ([x, y], v) => ({ x: v.x + (x - W / 2) / v.zoom, y: v.y - (y - H / 2) / v.zoom });

const { items: cards } = await board();
const s = await open('/');
await s.load(join(HERE, 'boards', 'board.mbrd'));
// At 10% the app draws a line round every card, a cut-out too. The last three lines are one cut-out: no box round them.
await s.page.evaluate(() => { const c = new CSSStyleSheet(); c.replaceSync('.item[data-bare]::after { box-shadow: none !important; }'); document.adoptedStyleSheets = [...document.adoptedStyleSheets, c]; });
// Every picture is seen once at both ends of the zoom before the film starts, so that none loads in it.
for (const v of [at('all', 0.1), at('all', 0.3), at('sideways'), at('row'), at('in'), at('out', 5), at('scroll')]) { await s.setView(v); await s.settle(50, 10); await s.sharp(); }
const log = [], path = [];
let f = 0;
const run = async (n, more = {}) => { await s.run(n, { ...more, each: async p => { f++; await more.each?.(p); const v = await s.view(); path[f] = [v.x, v.y, v.zoom].map(n => +n.toFixed(3)); } }); };
const until = async (to, more) => { if (to < f) throw new Error(`frame ${to} is past: ${f}`); await run(to - f, more); };
const note = async what => { const v = await s.view(); log.push({ f, what, x: +v.x.toFixed(1), y: +v.y.toFixed(1), zoom: +v.zoom.toFixed(3) }); };
const down = async (...p) => { await s.down(...p); f++; };
const up = async () => { await s.up(); f++; };

/** Throw the board so that it comes to rest on `to`: the finger speeds up, holds its speed, lets go. A glide goes on for 0.34 s times
 * its speed (GLIDE_TAU, canvas/viewport.ts), nearly there soon and quite there late: `by` is the frames it has. */
async function flick(from, to, by = 99, rise = 7, hold = 6) {
  const v = await s.view(), share = 1 - Math.exp(-by / 20.4), way = [(v.x - to.x) * v.zoom, (to.y - v.y) * v.zoom];
  await down(from);
  const speed = way.map(d => d / (0.34 * 60 * share + rise / 2 + hold)); // px a frame
  const n = rise + hold, far = i => (i < rise ? i * i / rise / 2 : rise / 2 + (i - rise));
  await run(n, { move: p => [[0, 1].map(k => from[k] + speed[k] * far(p * n))] });
  await up();
}
/** Two fingers from the board's view now to `to`. They start `half` to either side of `mid`, and stay on what they touched. */
async function pinch(to, n, mid, half, ease = EASE.soft) {
  const v = await s.view(), on = [-1, 1].map(k => under([mid[0] + k * half[0], mid[1] + k * half[1]], v));
  await down(...on.map(p => seen(p, v)));
  await run(n - 2, { move: p => { const w = lerpView(v, to, ease(p)); return on.map(q => seen(q, w)); } });
  await up();
}

s.roll('take');
await until(edit.flicks[0]);
await note('start');
const stem = [at('scroll'), 0.29, 0.6, 1].map((k, i, a) => (i ? { ...a[0], y: a[0].y + (at('sideways').y - a[0].y) * k } : k)).slice(1);
for (const [i, t] of edit.flicks.entries()) { await until(t); await flick([232 + 6 * i, 470], stem[i]); await note('flick'); }
await until(edit.sideways[0]); await note('at sideways');
await flick([296, 404], at('row'), edit.tap - edit.sideways[0] - 14); await note('swipe');
await until(edit.tap); await note('at row');
// A tap picks the photo up, as a finger has to, and then it is carried to its place.
const spot = async id => s.screen(...await s.page.evaluate(id => { const i = window.mbrd.board.items.find(i => i.id === id); return [i.x, i.y]; }, id));
const pier = await spot(ids.pier), hand = [pier[0] + 40, pier[1] + 22], slot = seen(place(...AT.slot), await s.view());
await down(hand); await run(3); await up();
await until(edit.carry[0]);
await down(hand);
await run(edit.carry[1], { move: p => { const k = EASE.soft(p); return [[hand[0] + (slot[0] - pier[0]) * k + 12 * Math.sin(Math.PI * k), hand[1] + (slot[1] - pier[1]) * k]]; } });
await run(3); await up(); await note('carried');
await until(edit.sideways[1]);
await flick([300, 470], at('in'), 70); await note('swipe');
// Escape puts the photo down for good, once it is out of the picture.
for (const type of ['keyDown', 'keyUp']) await s.cdp.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
await until(edit.in[0]);
await pinch(at('out', 5), edit.in[1], seen(place(...AT.out), await s.view()), [18, -34]); await note('in');
// Out about one point all the way, so that two pinches are one move.
const [a, b] = [at('out', 5), at('all', 0.1)], turn = 0.52;
for (const [i, [t, n]] of edit.out.entries()) {
  await until(t);
  const now = await s.view(), pivot = { x: (a.x * a.zoom - b.x * b.zoom) / (a.zoom - b.zoom), y: (a.y * a.zoom - b.y * b.zoom) / (a.zoom - b.zoom) };
  await pinch(i ? b : lerpView(a, b, turn), n, seen(pivot, now), [i ? 104 : 96, i ? -196 : -184]); await note('out');
}
await until(edit.back[0]); await note('at all');
const home = at('scroll'), far = await s.view();
for (const [i, [t, n]] of edit.back.entries()) {
  await until(t);
  const now = await s.view(), pivot = { x: (far.x * far.zoom - home.x * home.zoom) / (far.zoom - home.zoom), y: (far.y * far.zoom - home.y * home.zoom) / (far.zoom - home.zoom) };
  await pinch(i ? home : lerpView(far, home, 0.6), n, seen(pivot, now), [i ? 34 : 14, i ? -62 : -26]); await note('back');
}
await until(edit.frames + 2); await note('end');
await s.cut();
// Which cards go under the middle of the screen, and when, for sound.py: [frame, how wide it is on the screen].
const over = [];
let last = null;
path.forEach(([x, y, zoom], f) => {
  const c = cards.findLast(c => c.name !== 'end' && Math.abs(c.x - x) < c.w / 2 && Math.abs(c.y - y) < c.h / 2);
  if (c && c !== last) over.push([f, Math.round(c.w * zoom)]);
  last = c ?? last;
});
writeFileSync(join(HERE, 'passes.json'), JSON.stringify(over) + '\n');
writeFileSync(join(HERE, 'take.json'), JSON.stringify(log, null, 0).replaceAll('},', '},\n') + '\n');
console.log(log.map(l => `${l.f} ${l.what} ${l.x} ${l.y} ${l.zoom}`).join('\n'));
await s.close();
done();
process.exit(0);
