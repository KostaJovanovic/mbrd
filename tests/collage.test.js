// The sums behind the Collage letters pop-up (ui/collage-pack.ts): which letters
// it takes, that Mixed never puts two alike side by side, and that the packing
// keeps its pieces apart and in the letter. The drawing needs a browser and is
// checked by looking.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { WEB } from './helpers.js';
import { collagePage } from '../tools/gen-shell.mjs';
import {
  GRAIN, bigFor, deal, dress, fatten, lettersOf, linesOf, pack, scrapFor, seeded, snip,
} from '../web/assets/js/ui/collage-pack.ts';
import { readRecipe } from '../web/assets/js/ui/collage.ts';
import { PIECE_SHEETS } from '../web/assets/js/ui/collage-pieces.ts';

/** A cut-out covering the cells of the GRAIN grid that `has` says yes to. */
function piece(kind, rgb, has) {
  const pts = [];
  for (let y = 0; y < GRAIN; y++) for (let x = 0; x < GRAIN; x++) {
    const X = (x + .5) / GRAIN - .5, Y = (y + .5) / GRAIN - .5;
    if (has(X, Y)) pts.push([X, Y]);
  }
  // Shuffled, as the app's are: the packing may read only the first of them.
  const rnd = seeded(1);
  pts.sort(() => rnd() - .5);
  return { kind, rgb, like: 1, pts: Float32Array.from(pts.flat()) };
}

const PIECES = Array.from({ length: 24 }, (_, i) => piece(`kind-${i % 12}`, [i * 10, 200 - i * 8, (i * 53) % 255],
  i % 2 ? (x, y) => Math.hypot(x, y) < .5 : (x, y) => Math.abs(x) < .12 + i / 100 && Math.abs(y) < .5));

/** A capital L with a 60-cell stem and a 30-cell foot. */
const L = (() => {
  const w = 180, h = 220, cells = new Uint8Array(w * h);
  for (let y = 20; y < 200; y++) for (let x = 20; x < 160; x++) cells[y * w + x] = +(x < 80 || y >= 170);
  return { w, h, cells };
})();

test('a text is broken into the lines that let its letters be biggest', () => {
  const lines = (text, ratio = 2) => linesOf(text, line => line.length, 2, ratio);
  assert.deepEqual(lines('mbrd'), ['mbrd'], 'one word is one line, however long');
  assert.deepEqual(lines('aaaa bbbb'), ['aaaa', 'bbbb']);
  assert.deepEqual(lines('aaaa bbbb', 9), ['aaaa bbbb'], 'and one line in a wide enough picture');
  assert.deepEqual(lines('aa bb cc dd', 1.5), ['aa bb', 'cc dd'], 'evenly');
});

test('the text keeps the letters there are, in their own case, and no more than eighty', () => {
  assert.equal(lettersOf('čćžšđ'), 'čćžšđ');
  assert.equal(lettersOf('ČĆŽŠĐ'), 'ČĆŽŠĐ');
  assert.equal(lettersOf('Ko\u00A02-6!  ß '), 'Ko 2-6!  ß ');
  assert.equal(lettersOf('Љубав&ğő'), 'Љубав&ğő');
  assert.equal(lettersOf('a😀漢\u00AD\u0149b'), 'ab', 'nothing the fonts have no shape for');
  assert.equal(lettersOf('c\u030Cs\u030C'), 'čš', 'a letter typed as two is one letter');
  assert.equal(lettersOf('a'.repeat(90)), 'a'.repeat(80));
});

test('Mixed never gives two neighbours the same, and a longer word starts the same way', () => {
  for (let seed = 0; seed < 300; seed++) {
    const eight = deal(['a', 'b', 'c', 'd'], 8, seeded(seed));
    eight.forEach((v, i) => assert.notEqual(v, eight[i - 1]));
    assert.deepEqual(deal(['a', 'b', 'c', 'd'], 3, seeded(seed)), eight.slice(0, 3));
  }
});

test('one seed packs one way', () => {
  const once = pack(L, PIECES, 40, seeded(7));
  assert.deepEqual(pack(L, PIECES, 40, seeded(7)), once);
  assert.notDeepEqual(pack(L, PIECES, 40, seeded(8)), once);
});

test('pieces keep off each other, stay mostly in the letter and cover most of it', () => {
  const laid = pack(L, PIECES, 40, seeded(3));
  const over = new Uint8Array(L.w * L.h);
  for (const { piece: p, x, y, size, turn } of laid) {
    const { pts } = PIECES[p], own = new Set();
    let outside = 0;
    for (let k = 0; k < pts.length; k += 2) {
      const X = Math.round(x + (pts[k] * Math.cos(turn) - pts[k + 1] * Math.sin(turn)) * size);
      const Y = Math.round(y + (pts[k] * Math.sin(turn) + pts[k + 1] * Math.cos(turn)) * size);
      own.add(Y * L.w + X);
    }
    for (const i of own) { over[i]++; outside += +!L.cells[i]; }
    assert.ok(outside / own.size < .25, `a piece hangs ${Math.round(outside / own.size * 100)}% out of the letter`);
  }
  const covered = over.reduce((n, v, i) => n + +(v > 0 && L.cells[i] === 1), 0) / L.cells.reduce((a, b) => a + b);
  const twice = over.reduce((n, v) => n + +(v > 1), 0) / over.reduce((n, v) => n + +(v > 0), 0);
  assert.ok(twice < .01, `${(twice * 100).toFixed(1)}% of the pieces lies over another`);
  assert.ok(covered > .5, `only ${Math.round(covered * 100)}% of the letter is covered`);
});

test('with overlap the same pieces lie on top, and more under them close the gaps', () => {
  const apart = pack(L, PIECES, 40, seeded(3)), laid = pack(L, PIECES, 40, seeded(3), true);
  assert.ok(laid.length > apart.length);
  assert.deepEqual(laid.slice(-apart.length), apart);
  const seen = new Uint8Array(L.w * L.h);
  for (const { piece: p, x, y, size, turn } of laid) {
    const { pts } = PIECES[p];
    let out = 0;
    for (let k = 0; k < pts.length; k += 2) {
      const i = Math.round(y + (pts[k] * Math.sin(turn) + pts[k + 1] * Math.cos(turn)) * size) * L.w
        + Math.round(x + (pts[k] * Math.cos(turn) - pts[k + 1] * Math.sin(turn)) * size);
      seen[i] = 1;
      out += +!L.cells[i];
    }
    assert.ok(out / (pts.length / 2) < .3, 'and stay mostly in the letter');
  }
  const share = seen.reduce((n, v, i) => n + v * L.cells[i], 0) / L.cells.reduce((a, b) => a + b);
  assert.ok(share > .95, `${Math.round(share * 100)}% of the letter is covered`);
});

test('pieces grow with the text, and the biggest there can be still pack', () => {
  assert.equal(bigFor(40, 4), 40);
  assert.ok(bigFor(40, 18) > 40 && bigFor(40, 60) > bigFor(40, 18));
  // Past what cover() has hairs for it throws.
  const w = 300, cells = new Uint8Array(w * w);
  for (let y = 20; y < 280; y++) cells.fill(1, y * w + 20, y * w + 280);
  for (let seed = 0; seed < 5; seed++) assert.ok(pack({ w, h: w, cells }, PIECES, bigFor(56, 80), seeded(seed)).length > 5);
});

test('a recipe comes back as it was written, and a broken one comes back usable', () => {
  const recipe = { word: 'Ko 2', seed: 77, kind: 'stones', paper: 'none', scraps: false, overlap: true, size: 48, weight: 720, held: { K: [5, 0, 'autumn'], o: [5, 1, 'group-g1-ab'] }, picks: ['a'.repeat(64)] };
  assert.deepEqual(readRecipe(JSON.parse(JSON.stringify(recipe))), recipe);
  for (const kind of ['picked', 'group-g1-ab']) assert.equal(readRecipe({ ...recipe, kind }).kind, kind);
  for (const none of [null, undefined, 'mbrd', [], {}, { word: 4 }]) assert.equal(readRecipe(none), null);
  assert.deepEqual(readRecipe({
    word: ` a😀  b${'c'.repeat(200)}`, seed: 1e300, kind: 'constructor', paper: '__proto__', size: -4, weight: 'x',
    held: { a: [NaN, -3, 'flowers'], b: [1, 2, 'toString'], z: [1, 2, 'flowers'], c: 'no' }, picks: ['no', 4],
  }), {
    word: `a b${'c'.repeat(75)}`, seed: 1e6, kind: 'mixed', paper: 'mixed', scraps: true, overlap: false, size: 24, weight: 480,
    held: { a: [0, 0, 'flowers'] }, picks: [],
  });
});

test('no picture comes twice while there are others to use', () => {
  const laid = pack(L, PIECES, 60, seeded(5));
  const first = laid.slice(0, 20).map(b => b.piece);
  assert.equal(new Set(first).size, first.length);
});

test('a held Shuffle changes the pictures and leaves the arrangement', () => {
  const laid = pack(L, PIECES, 40, seeded(3)), others = PIECES.slice(0, 10);
  const now = dress(laid, PIECES, others, seeded(1));
  assert.deepEqual(now.map(({ x, y, size }) => [x, y, size]), laid.map(({ x, y, size }) => [x, y, size]));
  assert.ok(now.every(b => others[b.piece]), 'only pictures of the set asked for');
  assert.notDeepEqual(dress(laid, PIECES, others, seeded(2)), now);
});

test('a few pictures of one\'s own, or only one, still fill a letter, and each gets its turn', () => {
  for (const n of [1, 4]) {
    const few = PIECES.slice(0, n), laid = pack(L, few, 40, seeded(3));
    const area = laid.reduce((sum, b) => sum + few[b.piece].pts.length / 2 * (b.size / GRAIN) ** 2, 0) / L.cells.reduce((a, b) => a + b);
    assert.ok(area > .6, `${Math.round(area * 100)}% from ${n}`);
    // Over many frames: a single one may well be short of a picture.
    const frames = Array.from({ length: 20 }, (_, s) => dress(laid, few, few, seeded(s))).flat();
    const times = few.map((_, i) => frames.filter(b => b.piece === i).length);
    assert.ok(times.every(t => t > frames.length / n / 4), `held: ${times}`);
  }
});

test('the scissors keep a hole, and cut in few straight snips', () => {
  const w = 120, cells = new Uint8Array(w * w);
  for (let y = 0; y < w; y++) for (let x = 0; x < w; x++) {
    const r = Math.hypot(x - 60, y - 60);
    cells[y * w + x] = +(r < 50 && r > 25);
  }
  const cuts = snip(fatten({ w, h: w, cells }, 3), 4, 1.5, 40, seeded(1));
  assert.equal(cuts.length, 2, 'the outside and the hole of an o');
  for (const cut of cuts) assert.ok(cut.length >= 5 && cut.length <= 16, `${cut.length} snips`);
});

test('a scrap is a little bigger than its piece all round', () => {
  const cut = scrapFor(PIECES[1], 40, 3, seeded(1));
  for (const [x, y] of cut) {
    const r = Math.hypot(x, y);
    assert.ok(r > 20 && r < 26, `a corner ${r.toFixed(1)} cells from the middle of a 20-cell disc`);
  }
});

test('web/collage.html is the pop-up of index.html, as tools/gen-shell.mjs writes it', () => {
  const page = name => readFileSync(join(WEB, name), 'utf8');
  assert.equal(page('collage.html'), collagePage(page('index.html')), 'run node tools/gen-shell.mjs');
});

test('the sheets are there, and stay out of the service worker\'s install list', () => {
  const sw = readFileSync(join(WEB, 'sw.js'), 'utf8');
  for (const name of [...Object.keys(PIECE_SHEETS), 'paper']) {
    assert.ok(existsSync(join(WEB, 'assets/img/collage', `${name}.avif`)), name);
  }
  assert.ok(!sw.includes('img/collage'), 'two megabytes nobody asked for at install');
});
