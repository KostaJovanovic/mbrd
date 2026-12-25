// The cleaning simulator's arithmetic: the matchers that open it, the mess/tool
// table, the jet's grid and tank, the glove, cobwebs, the robot and polaroid.
// Pure modules only (ui/clean/mess.ts, konami.ts, art.ts); the drawing is
// checked by playing it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  konamiMatcher, KONAMI, tapMatcher, TAPS, TAP_GAP_MS, TAP_SPAN_MS,
} from '../web/assets/js/ui/clean/konami.ts';
import {
  MESS, TOOLS, GRIMES, DEBRIS, GRIME_FOR, grimesFor, TUNING, yieldsTo, planTracks,
  makeField, coverage, fieldClear, fieldClearHeld, stamp,
  fullTank, tankStep, tankPower, bulkOf, handRoom,
  gapBetween, trioWebs, spreadOf, webCards, webHolds, trianglesOverlap,
  planBoard, cardClean, tally, jetShape, SUBS, wearShare, WEAR_MAX, wearOf,
  toolWork, toolWanted, toolShare, peelFor, thumbLayout,
  printTurn, toPrint, fromPrint, robotTurn, robotJob, mopPath, MOP_PATTERNS, MOP_INSET,
} from '../web/assets/js/ui/clean/mess.ts';
import { crust, crustAt, crustMask, webCore, bootAt } from '../web/assets/js/ui/clean/art.ts';

/**
 * Deterministic PRNG. Warmed up, because an xorshift seeded with a small integer
 * gives first values that are strongly correlated across seeds.
 */
function rng(seed = 1) {
  let h = (seed >>> 0) || 1;
  const next = () => {
    h ^= h << 13; h ^= h >>> 17; h ^= h << 5; h >>>= 0;
    return h / 0x100000000;
  };
  for (let i = 0; i < 8; i++) next();
  return next;
}

const box = (id, x, y, w = 100, h = 100) => ({ id, x, y, w, h });
const feedAll = (feed, keys) => keys.map(k => feed(k));

const CLEAN_TS = readFileSync(
  fileURLToPath(new URL('../web/assets/js/ui/clean/clean.ts', import.meta.url)), 'utf8');

// ---------------------------------------------------------------------------
// One run must not reach the next
//
// The mode is a module, so a second session runs through the same variables. No
// DOM harness, so these read the source as text.
// ---------------------------------------------------------------------------

/** The names declared in clean.ts's marked session-state block. */
function sessionState() {
  const block = CLEAN_TS.split('---- session state')[1]?.split('---- end session state')[0];
  assert.ok(block, 'the session-state block in clean.ts has lost its markers');
  return [...block.matchAll(/^let (\w+)/gm)].map(m => m[1]);
}

/** A function's body in clean.ts, to its closing brace at column 0. */
function bodyOf(signature) {
  const from = CLEAN_TS.indexOf(signature);
  assert.ok(from > 0, `${signature} is gone from clean.ts`);
  return CLEAN_TS.slice(from, CLEAN_TS.indexOf('\n}', from));
}

/** A body plus the no-argument helpers it calls: teardown may delegate. */
function withHelpers(signature) {
  let text = bodyOf(signature);
  for (const [, name] of text.matchAll(/^\s*(\w+)\(\);/gm)) {
    const at = CLEAN_TS.indexOf(`function ${name}(`);
    if (at > 0) text += CLEAN_TS.slice(at, CLEAN_TS.indexOf('\n}', at));
  }
  return text;
}

test('no session state survives into the next run', () => {
  // Cleared on the way out or set on the way in. `on` is the flag they turn.
  const out = withHelpers('export function stopClean(');
  const back = withHelpers('export function startClean(');
  const missed = sessionState().filter(name =>
    name !== 'on'
    && !new RegExp(`\\b${name}\\s*=[^=]`).test(out)
    && !new RegExp(`\\b${name}\\s*=[^=]`).test(back));
  assert.deepEqual(missed, [],
    'carried into the next run - clear it in stopClean() or set it in startClean()');
});

test('no timer in the mode escapes the tracked helper', () => {
  // A bare setTimeout is a callback that can outlive the session it belongs to.
  // The one inside later() is the helper itself.
  const bare = [...CLEAN_TS.matchAll(/^[^\n]*\bsetTimeout\(/gm)]
    .map(m => m[0].trim())
    .filter(line => !line.startsWith('const id = setTimeout('));
  assert.deepEqual(bare, [], 'use later(), which stopClean() can clear');
});

test('the ending has no timer that closes it', () => {
  const end = bodyOf('function finish(');
  assert.equal(/stopClean\(\)/.test(end), false,
    'the ending must not close itself - Done and Escape are the only ways out');
});

// ---------------------------------------------------------------------------
// One finger, two fingers, and a finger whose up never came
//
// Read from the source too. Broken, the tools look dead on a phone and the
// board pans instead.
// ---------------------------------------------------------------------------

test('the pointer count is the map size and never a tally of its own', () => {
  // A separate count drifts, and then every press is a second finger.
  assert.equal(/pointers\s*(\+\+|--|\+=|-=)/.test(CLEAN_TS), false,
    'pointers is counted by hand again - it is fingers.size');
  assert.equal(/pointers\s*=\s*Math\.max/.test(CLEAN_TS), false,
    'the old decrement is back');
  const writes = [...CLEAN_TS.matchAll(/pointers = fingers\.size/g)].length;
  assert.ok(writes >= 2, `the count is written from the map ${writes} times, want the down and the up`);
});

test('a primary press throws away a pointer whose up never came', () => {
  // A lost pointerup is ordinary on a phone, and a primary press is the one
  // moment the map is known to be wrong.
  const down = CLEAN_TS.slice(CLEAN_TS.indexOf("node.addEventListener('pointerdown'"));
  const head = down.slice(0, down.indexOf('pointers = fingers.size'));
  assert.match(head, /e\.isPrimary/, 'nothing prunes the map on a fresh gesture');
  assert.match(head, /fingers\.clear\(\)/, 'the stale pointers are kept');
  assert.match(head, /endStroke\(\)/,
    'a `panning` left standing is read before `drawing` - the press would still pan');
});

test('two fingers zoom as well as pan', () => {
  // A phone has no other way to zoom here.
  const pinch = bodyOf('function pinchTo(');
  assert.match(pinch, /panByScreen\(/, 'the pinch does not carry the board');
  assert.match(pinch, /zoomAt\(/, 'the pinch does not zoom');
  const move = CLEAN_TS.slice(CLEAN_TS.indexOf("node.addEventListener('pointermove'"));
  assert.match(move.slice(0, move.indexOf('\n  });')), /pointers > 1\) \{ pinchTo\(\)/,
    'a second finger no longer reaches the pinch');
});

test('a release is heard wherever it lands, not only on the glass', () => {
  // Chrome sends a pinch's second pointerup to #viewport, the glass's parent,
  // where a listener on the glass never hears it.
  const wired = bodyOf('export function initClean(');
  assert.match(wired, /addEventListener\('pointerup', liftPointer, true\)/,
    'the release is bound to the glass again, or not at all');
  assert.match(wired, /addEventListener\('pointercancel', liftPointer, true\)/,
    'a cancelled gesture leaves its pointer in the map');
  // Page-level and permanent, so it must ignore presses that are not the mode's.
  const body = bodyOf('function liftPointer(');
  assert.match(body, /if \(!on \|\| !fingers\.delete\(e\.pointerId\)\) return;/,
    'the window listener acts on presses that were never the mode\'s');
});

test('the glass releases its pointers through the guarded helper', () => {
  // Firefox answers hasPointerCapture() true, then throws InvalidPointerId on
  // release. Use canvas/input.ts's guarded helper, not a second one.
  assert.match(CLEAN_TS, /releasePointerSafely\(catcher, e\.pointerId\)/,
    'the glass no longer releases through the helper');
  assert.equal(/\.releasePointerCapture\(/.test(CLEAN_TS), false,
    'a bare releasePointerCapture is back in clean.ts');
  // setPointerCapture throws for a pointer that already left.
  assert.match(CLEAN_TS, /capturePointerSafely\(node, e\.pointerId\)/,
    'the glass takes capture bare again');
});

test('the page keeps its cursor where no tool is drawn in its place', () => {
  // Under touch no tool is drawn, so hiding the cursor leaves no pointer at all.
  const both = bodyOf('function showCursor(') + bodyOf('function byTouch(');
  assert.equal(/classList\.add\('is-clean-holding'\)/.test(both), false,
    'the cursor is hidden unconditionally again');
  assert.match(both, /toggle\('is-clean-holding', !touching\)/,
    'nothing ties the hidden cursor to there being a drawing');
});

test('no :has() on the root, which every DOM change on the page would ask again', () => {
  // A :has() on :root is asked again on every DOM change and restyles every
  // card, even with an id in the argument. A class the script sets is free.
  const dir = fileURLToPath(new URL('../web/assets/css/', import.meta.url));
  const found = [];
  for (const name of readdirSync(dir).filter(n => n.endsWith('.css'))) {
    const css = readFileSync(join(dir, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of css.matchAll(/(?::root|\bhtml)[^\s,{>+~]*:has\(/g)) found.push(`${name}: ${m[0]}`);
  }
  assert.deepEqual(found, [], 'a root :has() restyles the board on every DOM change');
});

// ---------------------------------------------------------------------------
// konami
// ---------------------------------------------------------------------------

test('the code fires on its last key and not before', () => {
  const feed = konamiMatcher();
  const got = feedAll(feed, KONAMI);
  assert.deepEqual(got.slice(0, -1), Array(KONAMI.length - 1).fill(false));
  assert.equal(got.at(-1), true);
});

test('it re-arms, so a second run fires again', () => {
  const feed = konamiMatcher();
  feedAll(feed, KONAMI);
  assert.equal(feedAll(feed, KONAMI).at(-1), true);
});

test('caps lock does not throw away nine correct presses', () => {
  const feed = konamiMatcher();
  const shouted = KONAMI.map(k => (k.length === 1 ? k.toUpperCase() : k));
  assert.equal(feedAll(feed, shouted).at(-1), true);
});

test('a wrong key restarts the run', () => {
  const feed = konamiMatcher();
  feedAll(feed, ['ArrowUp', 'ArrowUp', 'ArrowDown', 'x']);
  assert.equal(feedAll(feed, KONAMI).at(-1), true);
});

test('a third ArrowUp is a failed third press and a good first one', () => {
  // Prefix rewind: the extra ↑ leaves the matcher at one, not zero.
  const feed = konamiMatcher();
  const got = feedAll(feed, ['ArrowUp', ...KONAMI]);
  assert.equal(got.at(-1), true);
});

test('a half-finished run is carried, not timed out', () => {
  const feed = konamiMatcher();
  feedAll(feed, KONAMI.slice(0, 9));
  assert.equal(feed('a'), true);
});

// ---------------------------------------------------------------------------
// the tap, which is the way in where there is no keyboard
// ---------------------------------------------------------------------------

test('seven quick taps open it and six do not', () => {
  const tap = tapMatcher();
  const got = Array.from({ length: TAPS }, (_, i) => tap(i * 200));
  assert.deepEqual(got.slice(0, -1), Array(TAPS - 1).fill(false));
  assert.equal(got.at(-1), true);
});

test('it re-arms, so a second run of taps fires again', () => {
  const tap = tapMatcher();
  for (let i = 0; i < TAPS; i++) tap(i * 200);
  const again = Array.from({ length: TAPS }, (_, i) => tap(5000 + i * 200));
  assert.equal(again.at(-1), true);
});

test('a long gap restarts the run', () => {
  const tap = tapMatcher();
  for (let i = 0; i < TAPS - 1; i++) tap(i * 100);
  // One slow tap, and the six before it are gone.
  assert.equal(tap((TAPS - 1) * 100 + TAP_GAP_MS + 50), false);
  const got = Array.from({ length: TAPS - 1 }, (_, i) => tap(9000 + i * 100));
  assert.deepEqual(got, Array(TAPS - 1).fill(false),
    'the gap did not restart the run - it fired one tap early');
});

test('a patient drum inside the gap still runs out of the window', () => {
  // Each tap is inside the gap, but the run overruns the window.
  const tap = tapMatcher();
  const step = TAP_GAP_MS - 50;
  assert.ok((TAPS - 1) * step > TAP_SPAN_MS, 'the fixture no longer overruns the window');
  const got = Array.from({ length: TAPS }, (_, i) => tap(i * step));
  assert.deepEqual(got, Array(TAPS).fill(false), 'a slow drum opened it');
});

// ---------------------------------------------------------------------------
// the table
// ---------------------------------------------------------------------------

test('there are three tools and every mess names one of them', () => {
  const ids = TOOLS.map(t => t.id);
  assert.equal(ids.length, 3, 'the bar is three tools you hold, not a mode switch');
  for (const [kind, def] of Object.entries(MESS)) {
    assert.ok(ids.includes(def.tool), `${kind} wants a tool that is not in the bar: ${def.tool}`);
    const takers = ids.filter(id => yieldsTo(kind, id));
    assert.deepEqual(takers, [def.tool], `${kind} is taken by ${takers.length} tools`);
  }
});

test('every tool in the bar has something to do', () => {
  for (const { id } of TOOLS) {
    const mine = Object.keys(MESS).filter(k => MESS[k].tool === id);
    assert.ok(mine.length > 0, `${id} has no mess of its own`);
  }
});

test('every piece of debris has a bulk and every grime a depth', () => {
  for (const [kind, def] of Object.entries(MESS)) {
    if (def.family === 'debris') {
      assert.ok(def.bulk >= 1, `${kind} takes no room in the hand`);
      assert.equal(TUNING.depth[kind], undefined, `${kind} is debris and should have no depth`);
      continue;
    }
    if (def.family !== 'field') continue;
    assert.equal(typeof TUNING.depth[kind], 'number',
      `${kind} has no depth, so it would clear in one pass`);
    assert.ok(TUNING.depth[kind] >= 1, `${kind} has a depth below one`);
  }
});

test('the deal lists name only things the table knows', () => {
  for (const kind of GRIMES) assert.equal(MESS[kind].family, 'field', `${kind} is not a grime`);
  for (const kind of DEBRIS) assert.equal(MESS[kind].family, 'debris', `${kind} is not debris`);
  // Every list in GRIME_FOR too, so a kind cannot be given to a card type it is
  // not a field for.
  for (const [type, list] of Object.entries(GRIME_FOR)) {
    assert.ok(list.length, `${type} resolves to nothing`);
    for (const kind of list)
      assert.equal(MESS[kind].family, 'field', `${type} may be dealt ${kind}, which is not a grime`);
  }
  // Every kind is reachable through GRIMES, GRIME_FOR or DEBRIS.
  const dealtFields = new Set([...GRIMES, ...Object.values(GRIME_FOR).flat()]);
  for (const [kind, def] of Object.entries(MESS)) {
    if (def.family === 'field') assert.ok(dealtFields.has(kind), `${kind} is never dealt`);
    if (def.family === 'debris') assert.ok(DEBRIS.includes(kind), `${kind} is never dealt`);
  }
});

test('every card type resolves to grimes, and an unknown one still gets some', () => {
  // A card type without a rule is still not a clean card.
  for (const type of Object.keys(GRIME_FOR))
    assert.ok(grimesFor(type).length, `${type} resolves to nothing`);
  assert.deepEqual(grimesFor(undefined), GRIMES);
  assert.deepEqual(grimesFor('sticker'), GRIMES, 'an unlisted type falls back to the caked three');
});

test('no card type is dealt only one kind of grime', () => {
  // Weighted, never exclusive.
  for (const [type, list] of Object.entries(GRIME_FOR))
    assert.ok(new Set(list).size >= 3, `${type} can only ever be dealt ${new Set(list).size} kinds`);
});

test('a note is dealt paper grime far more often than limescale', () => {
  // The table is weights, so check a share over many deals.
  const boxes = Array.from({ length: 12 }, (_, i) =>
    ({ id: `n${i}`, x: i * 400, y: 0, w: 200, h: 200, type: 'note' }));
  let paper = 0;
  let caked = 0;
  for (let seed = 1; seed <= 60; seed++)
    for (const card of planBoard(boxes, rng(seed)).cards)
      for (const kind of card.fields) {
        if (kind === 'coffee' || kind === 'ink') paper++;
        if (kind === 'lime' || kind === 'dirt' || kind === 'rust' || kind === 'tar') caked++;
      }
  // A clear majority, not a landslide.
  assert.ok(paper > caked * 1.4, `notes got ${paper} paper grimes and ${caked} caked`);
  assert.ok(caked > 0, 'a note must still be able to get limescale, or the table is exclusive');
});

// ---------------------------------------------------------------------------
// coverage
// ---------------------------------------------------------------------------

test('a field that was dealt nothing is already clean', () => {
  const f = makeField('lime', () => false);
  assert.equal(coverage(f), 0);
  assert.equal(fieldClear(f), true);
});

test('a full field starts at 1 and clears at the threshold, not at zero', () => {
  const f = makeField('lime', () => true);
  assert.equal(coverage(f), 1);
  assert.equal(fieldClear(f), false);
  // Take everything but a hair under the threshold's worth of cells.
  const keep = Math.floor(f.total * (1 - TUNING.clearAt));
  f.left = keep;
  assert.equal(fieldClear(f), true, 'the last specks must dissolve on their own');
  f.left = keep + Math.ceil(f.total * 0.02);
  assert.equal(fieldClear(f), false);
});

test('a held jet clears at a stricter share than a released one', () => {
  // Between clearAt and holdAt a crust goes on release; past holdAt it goes
  // under a running jet.
  assert.ok(TUNING.holdAt > TUNING.clearAt,
    'the held rule must be the stricter of the two, or it would take work out of the hand');
  const f = makeField('lime', () => true);
  // In the gap: gone on the release, still there under a running jet.
  f.left = Math.floor(f.total * (1 - (TUNING.clearAt + TUNING.holdAt) / 2));
  assert.equal(fieldClear(f), true);
  assert.equal(fieldClearHeld(f), false);
  // Past the stricter one: gone either way.
  f.left = Math.floor(f.total * (1 - TUNING.holdAt));
  assert.equal(fieldClearHeld(f), true, 'a card must finish without the trigger coming up');
  assert.equal(fieldClear(f), true);
});

test('a stamp takes the cells it covers and no others', () => {
  const f = makeField('lime', () => true);
  const took = stamp(f, 0.5, 0.5, 0.25, 0.25);
  assert.ok(took > 0);
  assert.equal(f.left, f.total - took);
  const grid = TUNING.grid;
  const at = (x, y) => f.cells[Math.floor(y * grid) * grid + Math.floor(x * grid)];
  assert.equal(at(0.5, 0.5), 0, 'the centre survived the stroke');
  assert.equal(at(0.02, 0.02), SUBS, 'a corner was taken by a stroke in the middle');
});

test('stamping the same place twice takes nothing the second time', () => {
  const f = makeField('lime', () => true);
  stamp(f, 0.5, 0.5, 0.3, 0.3);
  assert.equal(stamp(f, 0.5, 0.5, 0.3, 0.3), 0);
});

test('a deep field thins under one pass and only goes on the last', () => {
  // One pass over a card must not be a clean card.
  const f = makeField('tar', () => true, TUNING.grid, 3);
  assert.equal(stamp(f, 0.5, 0.5, 0.3, 0.3, 1), 0, 'a first pass finished cells');
  assert.equal(f.left, f.total, 'a first pass must thin, not clear');
  assert.equal(stamp(f, 0.5, 0.5, 0.3, 0.3, 1), 0);
  assert.ok(stamp(f, 0.5, 0.5, 0.3, 0.3, 1) > 0, 'the third pass must finish them');
});

test('a shielded cell is left alone and counts for nothing', () => {
  // Debris shields the crust under it, so the glove comes before the jet.
  const grid = TUNING.grid;
  const f = makeField('lime', () => true, grid, 1);
  const half = i => (i % grid) < grid / 2;
  const took = stamp(f, 0.5, 0.5, 0.5, 0.5, 99, half);
  assert.ok(took > 0, 'the shield covered everything');
  for (let i = 0; i < f.cells.length; i++)
    if (half(i)) assert.equal(f.cells[i], SUBS, `shielded cell ${i} was taken`);
  assert.equal(f.left, f.total - took, 'the count and the grid disagree');
  // And with nothing shielded the same stroke takes strictly more.
  const open = makeField('lime', () => true, grid, 1);
  assert.ok(stamp(open, 0.5, 0.5, 0.5, 0.5, 99, null) > took);
});

test('a bite smaller than a pass thins the crust rather than skipping it', () => {
  // The grid counts sub-units of a pass so a weak jet is weak, not
  // intermittent.
  const f = makeField('lime', () => true, TUNING.grid, 1);
  const cell = () => f.cells[Math.floor(TUNING.grid / 2) * TUNING.grid + Math.floor(TUNING.grid / 2)];
  const full = cell();
  assert.equal(stamp(f, 0.5, 0.5, 0.3, 0.3, 0.05), 0, 'a fifth of a pass finished a cell');
  const once = cell();
  assert.ok(once < full, 'a fifth of a pass did nothing at all');
  assert.ok(once > full * 0.9, 'a fifth of a pass took most of the cell');
  // And it takes every time.
  stamp(f, 0.5, 0.5, 0.3, 0.3, 0.05);
  assert.ok(cell() < once, 'the second stamp was a dud');
});

test('no single touch of the jet may clear its own disc', () => {
  // The share is spread over an ellipse of some forty cells; a share of 1 cuts
  // a hard-edged hole.
  for (const before of [0, 0.001, 0.05, 0.3, 0.7, 1]) {
    for (const bite of [0.001, 0.05, 0.5, 1, 99]) {
      const share = wearShare(before, bite);
      assert.ok(share > 0, `nothing taken at ${before}/${bite}`);
      assert.ok(share <= WEAR_MAX, `${share} at ${before}/${bite} clears the disc`);
    }
  }
});

test('worn crust never sits in the band where it cannot be seen', () => {
  // Linear wear leaves crust too faint to see for half its life. The crust's
  // opacity is read from clean.css so it cannot go stale.
  const css = readFileSync(new URL('../web/assets/css/clean.css', import.meta.url), 'utf8');
  const settled = /\.clean-grime\.clean-settled\s*\{[^}]*?opacity:\s*([\d.]+)/.exec(css);
  assert.ok(settled, 'clean.css no longer says what a settled crust is worth');
  const GRIME_OPACITY = Number(settled[1]);
  const FLOOR = 0.4;
  // Per stamp: a point gets many overlapping touches in one pass.
  const DABS_PER_PASS = 8;
  for (const [kind, depth] of Object.entries(TUNING.depth)) {
    const bite = 1 / (depth * DABS_PER_PASS);
    let alpha = 1;
    let left = 1;
    while (left > 0.02) {
      alpha *= 1 - wearShare(left, bite);
      left -= bite;
      const seen = alpha * GRIME_OPACITY;
      // The last sixth must fall through the faint band; a jump is a hard edge.
      if (left > 0.16) {
        assert.ok(seen >= FLOOR, `${kind} fell to ${seen.toFixed(2)} at ${left.toFixed(2)} left`);
      }
    }
    // Then it leaves, with no film behind.
    for (let i = 0; i < DABS_PER_PASS; i++) alpha *= 1 - wearShare(0, bite);
    assert.ok(alpha * GRIME_OPACITY < 0.02, `${kind} left ${(alpha * GRIME_OPACITY).toFixed(3)} behind`);
  }
});


test('a zero radius is a no-op rather than a divide by zero', () => {
  const f = makeField('lime', () => true);
  assert.equal(stamp(f, 0.5, 0.5, 0, 0), 0);
  assert.equal(f.left, f.total);
});

test('the wear is read off the whole disc, not off the cell under the nozzle', () => {
  // One clean cell under the nozzle must not read as "nothing left": that is
  // the maximum erase, over its dirty neighbours.
  const span = 2 * SUBS;
  const f = makeField('lime', () => true, 32, 2);
  // A cell's centre: 0.5 is a boundary between four on a 32 grid.
  const mid = 16.5 / 32;
  stamp(f, mid, mid, 0.02, 0.02, 99);
  assert.equal(f.total - f.left, 1, 'the fixture should have cleared exactly one cell');

  const wear = wearOf(f, mid, mid, 0.15, 0.15, 0.11, span);
  assert.ok(wear.before > 0.9,
    `a disc of untouched crust read ${wear.before.toFixed(3)} left`);
  assert.ok(wearShare(wear.before, wear.taken) < WEAR_MAX / 2,
    'one bare cell must not authorise the maximum erase over its neighbours');
});

test('holding the jet still on a cleaned spot does not wash away what is round it', () => {
  // tick() stamps every frame even with a still hand; the paint must not run
  // ahead of the grid and leave invisible crust still counted dirty.
  const span = 2 * SUBS;
  const f = makeField('lime', () => true, 32, 2);
  const mid = 16.5 / 32;
  stamp(f, mid, mid, 0.02, 0.02, 99);

  let alpha = 1;
  for (let frame = 0; frame < 60; frame++) {
    const wear = wearOf(f, mid, mid, 0.15, 0.15, 0.11, span);
    alpha *= 1 - wearShare(wear.before, wear.taken);
    stamp(f, mid, mid, 0.15, 0.15, 0.11);
  }
  // Paint and count must agree on the way down.
  const left = wearOf(f, mid, mid, 0.15, 0.15, 0, span).before;
  assert.ok(alpha >= left * 0.5,
    `the paint ran ahead of the grid: ${alpha.toExponential(2)} visible, ${left.toFixed(3)} still counted`);
});

test('the shield keeps the crust under a piece of debris from being washed through it', () => {
  const span = SUBS;
  const f = makeField('lime', () => true, 32, 1);
  const grid = 32;
  // Everything in the left half is under something.
  const skip = i => (i % grid) < grid / 2;
  const wear = wearOf(f, 0.5, 0.5, 0.2, 0.2, 1, span, skip);
  assert.ok(wear.before > 0.9, 'the crust is all still there');
  assert.ok(wear.taken > 0.3 && wear.taken < 0.7,
    `a half-shielded disc gave up ${wear.taken.toFixed(3)} of a pass`);
  assert.ok(wearShare(wear.before, wear.taken) < wearShare(wear.before, 1),
    'a shielded disc must erase less than a bare one');
});

test('a disc with nothing left in it erases outright', () => {
  // Once the crust is gone, the last of it must leave.
  const f = makeField('lime', () => true, 32, 1);
  stamp(f, 0.5, 0.5, 0.3, 0.3, 99);
  const wear = wearOf(f, 0.5, 0.5, 0.15, 0.15, 1, SUBS);
  assert.deepEqual(wear, { before: 0, taken: 0 });
  assert.equal(wearShare(wear.before, wear.taken), WEAR_MAX);
});

// ---------------------------------------------------------------------------
// the crust
// ---------------------------------------------------------------------------

test('a dealt crust covers nearly the whole card', () => {
  // 85% is the floor, TUNING.cover the target. Rust is held with the spills.
  const grid = TUNING.grid;
  let worst = 1;
  let sum = 0;
  for (let seed = 1; seed <= 40; seed++) {
    for (const kind of ['lime', 'dirt', 'tar']) {
      const f = makeField(kind, crustMask(crust(kind, rng(seed))), grid, 1);
      const share = f.total / (grid * grid);
      worst = Math.min(worst, share);
      sum += share;
    }
  }
  assert.ok(worst >= 0.85, `a crust covered only ${(worst * 100).toFixed(1)}% of its card`);
  const mean = sum / 120;
  assert.ok(Math.abs(mean - TUNING.cover) < 0.05,
    `crusts average ${(mean * 100).toFixed(1)}%, and TUNING.cover says ${TUNING.cover * 100}%`);
});

test('the middle of a card is always under the crust, and outside it is not', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const c = crust('lime', rng(seed));
    assert.equal(crustAt(c, 0.5, 0.5), 1, `seed ${seed} left a hole in the middle`);
    assert.equal(crustAt(c, 0.5, -0.4) < 0.35, true, 'the crust reached off the card');
  }
});

test('a spill has a shape, and a caked grime does not', () => {
  // Coffee and ink leave much of the card showing; lime, dirt, tar and film
  // cover it; rust advances from one side and leaves some bare.
  const grid = TUNING.grid;
  const share = (kind, seed) =>
    makeField(kind, crustMask(crust(kind, rng(seed))), grid, 1).total / (grid * grid);
  for (let seed = 1; seed <= 30; seed++) {
    for (const kind of ['lime', 'dirt', 'tar', 'film'])
      assert.ok(share(kind, seed) >= 0.99,
        `${kind} covered only ${(share(kind, seed) * 100).toFixed(1)}% - it should be edge to edge`);
    const rust = share('rust', seed);
    assert.ok(rust >= 0.55 && rust < 0.97, `rust covered ${(rust * 100).toFixed(1)}% of its card`);
    for (const kind of ['coffee', 'ink']) {
      const s = share(kind, seed);
      assert.ok(s > 0.2 && s < 0.8, `${kind} covered ${(s * 100).toFixed(1)}% of its card`);
    }
  }
});

test('a spill is in one place on the card rather than sprayed over it', () => {
  // The cells must hold together, not speckle.
  const grid = TUNING.grid;
  for (let seed = 1; seed <= 20; seed++) {
    const c = crust('coffee', rng(seed));
    // The covered cells' spread about their own middle, as a share of the card.
    let n = 0; let mx = 0; let my = 0;
    const on = [];
    for (let iy = 0; iy < grid; iy++)
      for (let ix = 0; ix < grid; ix++) {
        const x = (ix + 0.5) / grid; const y = (iy + 0.5) / grid;
        if (crustAt(c, x, y) < 0.35) continue;
        on.push([x, y]); mx += x; my += y; n++;
      }
    assert.ok(n > 0, `seed ${seed} dealt a coffee ring with nothing in it`);
    mx /= n; my /= n;
    let far = 0;
    for (const [x, y] of on) far = Math.max(far, Math.hypot(x - mx, y - my));
    assert.ok(far < 0.75, `seed ${seed} spread its spill ${far.toFixed(2)} across the card`);
  }
});

test('a spill is see-through in the middle and darkest at its edge', () => {
  // Read off crustAt(), the shape the surface paints: a tide line without a
  // matching mask would wash off wrong.
  const c = crust('coffee', rng(3));
  const grid = TUNING.grid;
  let interior = 0; let rim = 0; let iN = 0; let rN = 0;
  for (let iy = 0; iy < grid; iy++)
    for (let ix = 0; ix < grid; ix++) {
      const x = (ix + 0.5) / grid; const y = (iy + 0.5) / grid;
      const t = crustAt(c, x, y);
      if (t <= 0) continue;
      // A cell is on the rim if any neighbour is off the spill.
      const edge = [[1, 0], [-1, 0], [0, 1], [0, -1]]
        .some(([dx, dy]) => crustAt(c, x + dx / grid, y + dy / grid) <= 0);
      if (edge) { rim += t; rN++; } else { interior += t; iN++; }
    }
  assert.ok(iN > 0 && rN > 0, 'the spill has no inside or no edge');
  assert.ok(rim / rN < interior / iN,
    'the spill is not thinner at its edge, so crustAt is not describing a blot');
});

// ---------------------------------------------------------------------------
// the tank
// ---------------------------------------------------------------------------

const drain = (ms, from = fullTank()) => tankStep(from, ms, true);

test('the jet runs at full pressure for the whole of the full stretch', () => {
  assert.equal(tankPower(fullTank()), 1);
  assert.equal(tankPower(drain(TUNING.tank.fullMs)), 1, 'it faded early');
});

test('and is empty at the end of the fade, having weakened all the way down', () => {
  const { fullMs, fadeMs } = TUNING.tank;
  assert.equal(tankPower(drain(fullMs + fadeMs)), 0);
  const half = tankPower(drain(fullMs + fadeMs / 2));
  assert.ok(half > 0.35 && half < 0.65, `halfway through the fade reads ${half}`);
});

test('the fade is monotone - it never comes back on its own', () => {
  const { fullMs, fadeMs } = TUNING.tank;
  let was = 2;
  for (let ms = 0; ms <= fullMs + fadeMs; ms += 100) {
    const now = tankPower(drain(ms));
    assert.ok(now <= was + 1e-9, `pressure rose while spraying, at ${ms}ms`);
    was = now;
  }
});

test('an empty tank is full again after the refill, and not before', () => {
  const { fullMs, fadeMs, refillMs } = TUNING.tank;
  const empty = drain(fullMs + fadeMs);
  assert.equal(tankStep(empty, refillMs, false).level, 1);
  assert.ok(tankStep(empty, refillMs * 0.5, false).level < 1);
});

test('a short burst costs a short rest', () => {
  // It refills from wherever it was, not only from empty.
  const { refillMs } = TUNING.tank;
  const used = drain(2000);
  assert.ok(used.level < 1);
  const back = tankStep(used, refillMs * (1 - used.level) + 1, false);
  assert.equal(back.level, 1);
});

test('holding the trigger on an empty tank neither drains nor fills', () => {
  const { fullMs, fadeMs } = TUNING.tank;
  const empty = drain(fullMs + fadeMs);
  assert.equal(empty.level, 0);
  assert.equal(tankStep(empty, 3000, true).level, 0);
});

// ---------------------------------------------------------------------------
// the hand
// ---------------------------------------------------------------------------

test('the glove holds a handful and then no more', () => {
  const full = Array(TUNING.handful).fill('crumbs');
  assert.equal(bulkOf(full), TUNING.handful);
  assert.equal(handRoom(full, 'crumbs'), false, 'a sixth crumb went in');
  assert.equal(handRoom(full.slice(1), 'crumbs'), true);
});

test('paper takes two of the five', () => {
  assert.equal(bulkOf(['paper']), 2);
  const nearly = Array(TUNING.handful - 1).fill('leaves');
  assert.equal(handRoom(nearly, 'leaves'), true, 'the last single space was refused');
  assert.equal(handRoom(nearly, 'paper'), false, 'paper went into a one-piece gap');
});

// ---------------------------------------------------------------------------
// cobwebs
// ---------------------------------------------------------------------------

test('the gap is between edges, and touching cards read zero', () => {
  assert.equal(gapBetween(box('a', 0, 0), box('b', 100, 0)), 0);
  assert.equal(gapBetween(box('a', 0, 0), box('b', 150, 0)), 50);
  assert.equal(gapBetween(box('a', 0, 0), box('b', 0, 0)), 0, 'overlapping cards are not apart');
});

/** A grid of cards, close enough together that every neighbouring trio is a
 *  candidate. 120 apart with 100-wide cards is a 20 gap. */
const cluster = (n, step = 120) =>
  Array.from({ length: n }, (_, i) => box(`c${i}`, (i % 4) * step, Math.floor(i / 4) * step));

test('two cards alone are never a web', () => {
  assert.deepEqual(trioWebs([box('a', 0, 0), box('b', 120, 0)], rng()), []);
});

test('cards beyond the reach get no web at all', () => {
  const far = TUNING.webGap + 500;
  const spread = [box('a', 0, 0), box('b', far, 0), box('c', 0, far)];
  assert.deepEqual(trioWebs(spread, rng()), []);
});

test('all three of a web are close to each other, not passed along a chain', () => {
  // A chain's closing strand would cross the board.
  const chain = [box('a', 0, 0), box('b', 120, 0), box('c', 120, 0 + TUNING.webGap + 400)];
  assert.deepEqual(trioWebs(chain, rng()), []);

  for (const w of trioWebs(cluster(9), rng(5))) {
    const boxes = webCards(w).map(id => cluster(9).find(b => b.id === id));
    for (let i = 0; i < 3; i++)
      for (let j = i + 1; j < 3; j++)
        assert.ok(gapBetween(boxes[i], boxes[j]) <= TUNING.webGap,
          `${boxes[i].id} and ${boxes[j].id} are not close`);
  }
});

test('a web is never spun on three cards in a row or three in a heap', () => {
  // A triangle with no area draws as one strand doubled over.
  const row = [box('a', 0, 0), box('b', 120, 0), box('c', 240, 0)];
  assert.deepEqual(trioWebs(row, rng()), [], 'three in a row is not a web');
  const heap = [box('a', 0, 0), box('b', 4, 3), box('c', 2, 6)];
  assert.deepEqual(trioWebs(heap, rng()), [], 'three in a heap is not a web');
});

test('every web that is spun is big enough to be worth drawing', () => {
  const boxes = cluster(12);
  const byId = new Map(boxes.map(b => [b.id, b]));
  const webs = trioWebs(boxes, rng(11));
  assert.ok(webs.length, 'a tight grid of twelve should carry webs');
  for (const w of webs) {
    const [a, b, c] = webCards(w).map(id => byId.get(id));
    assert.ok(spreadOf(a, b, c) >= TUNING.webArea,
      `${w.a}/${w.b}/${w.c} spans ${spreadOf(a, b, c)}, under the floor`);
  }
});

/** A scattered board: a grid is too regular to carry more than a web or two. */
function scatter(n, seed) {
  const r = rng(seed);
  return Array.from({ length: n }, (_, i) =>
    ({ id: `c${i}`, x: r() * 1400, y: r() * 900, w: 160 + r() * 160, h: 120 + r() * 160 }));
}

test('the biggest webs are the ones that survive the cap', () => {
  // Biggest first: the closest trio has the least room between its cards.
  const boxes = scatter(30, 4);
  const byId = new Map(boxes.map(b => [b.id, b]));
  const spreads = trioWebs(boxes, rng(2)).map(w => {
    const [a, b, c] = webCards(w).map(id => byId.get(id));
    return spreadOf(a, b, c);
  });
  assert.ok(spreads.length > 1, `a thirty-card board carried ${spreads.length} webs`);
  for (let i = 1; i < spreads.length; i++)
    assert.ok(spreads[i] <= spreads[i - 1], 'a smaller web was taken before a bigger one');
});

test('a busy board still gets webs, and not so many that it is a net', () => {
  // Floor and ceiling: refusing every web would take the duster off the bar.
  let total = 0;
  for (let seed = 1; seed <= 12; seed++) total += trioWebs(scatter(30, seed), rng(seed)).length;
  const per = total / 12;
  assert.ok(per >= 2, `a thirty-card board averages ${per.toFixed(1)} webs`);
  assert.ok(per <= 9, `a thirty-card board averages ${per.toFixed(1)} webs, which is a net`);
});

test('no card is webbed to itself and no trio appears twice', () => {
  const webs = trioWebs(cluster(8), rng(7));
  const seen = new Set();
  for (const w of webs) {
    const ids = webCards(w);
    assert.equal(new Set(ids).size, 3, `${ids.join('/')} names a card twice`);
    const key = [...ids].sort().join('~');
    assert.equal(seen.has(key), false, `the trio ${key} appeared twice`);
    seen.add(key);
  }
});

test('no card carries more than one web', () => {
  // Or a tight cluster becomes a net.
  const count = new Map();
  for (const w of trioWebs(cluster(12, 110), rng(3)))
    for (const id of webCards(w)) count.set(id, (count.get(id) ?? 0) + 1);
  for (const [id, n] of count)
    assert.equal(n, 1, `${id} carries ${n} webs`);
});

test('two webs never lie on top of one another', () => {
  // Sharing no card is not enough: two trios can interlock. Dense grids are
  // the likeliest case.
  for (const [n, step] of [[9, 110], [12, 120], [16, 130], [16, 100]]) {
    for (let seed = 1; seed <= 12; seed++) {
      const boxes = cluster(n, step);
      const byId = new Map(boxes.map(b => [b.id, b]));
      const tris = trioWebs(boxes, rng(seed)).map(w => {
        const [a, b, c] = webCards(w).map(id => byId.get(id));
        const gx = (a.x + b.x + c.x) / 3;
        const gy = (a.y + b.y + c.y) / 3;
        return [a, b, c].map(p => ({
          x: gx + (p.x - gx) * TUNING.webRoom,
          y: gy + (p.y - gy) * TUNING.webRoom,
        }));
      });
      for (let i = 0; i < tris.length; i++)
        for (let j = i + 1; j < tris.length; j++)
          assert.equal(trianglesOverlap(tris[i], tris[j]), false,
            `${n}@${step} seed ${seed}: webs ${i} and ${j} overlap`);
    }
  }
});

test('the separating-axis test is not simply answering no to everything', () => {
  // A check that always said "apart" would pass the test above.
  const tri = p => p;
  const a = tri([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 100 }]);
  assert.equal(trianglesOverlap(a, a), true, 'a triangle must overlap itself');
  assert.equal(trianglesOverlap(a, tri([{ x: 40, y: 20 }, { x: 140, y: 20 }, { x: 90, y: 120 }])), true,
    'two triangles that plainly cross');
  assert.equal(trianglesOverlap(a, tri([{ x: 400, y: 0 }, { x: 500, y: 0 }, { x: 450, y: 100 }])), false,
    'two triangles far apart');
  // The case bounding boxes get wrong: boxes overlap, triangles do not.
  assert.equal(trianglesOverlap(
    tri([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 0, y: 100 }]),
    tri([{ x: 100, y: 100 }, { x: 20, y: 100 }, { x: 100, y: 20 }]),
  ), false, 'boxes may overlap where the triangles do not');
});

// ---------------------------------------------------------------------------
// the middle of a web
// ---------------------------------------------------------------------------

/** A three-sided frame as clean.ts hands it over. */
const FRAME = [
  { ax: 0, ay: 0, bx: 390, by: 60, sag: 60 },
  { ax: 400, ay: 66, bx: 190, by: 336, sag: 52 },
  { ax: 176, ay: 340, bx: -6, by: 10, sag: 58 },
];

/** A point `t` along one side's drawn curve, the same quadratic art.ts bends. */
const onSide = (s, t) => {
  const k = 1 - t;
  return {
    x: k * k * s.ax + 2 * k * t * ((s.ax + s.bx) / 2) + t * t * s.bx,
    y: k * k * s.ay + 2 * k * t * ((s.ay + s.by) / 2 + s.sag) + t * t * s.by,
  };
};

/** Distance from a point to a side's curve. 400 samples keep the gaps under the
 *  callers' tolerance. */
function nearestOnSide(side, p) {
  let best = Infinity;
  for (let i = 0; i <= 400; i++) {
    const q = onSide(side, i / 400);
    best = Math.min(best, Math.hypot(q.x - p.x, q.y - p.y));
  }
  return best;
}

test('the middle of a web is drawn as numbers and not as NaN', () => {
  // One NaN in a `d` and the browser silently drops the whole path.
  const { d, hub, spokes, drop } = webCore(FRAME);
  assert.ok(d.length > 0, 'the middle drew nothing at all');
  for (const n of d.match(/-?\d+(\.\d+)?/g) ?? [])
    assert.ok(Number.isFinite(Number(n)), `${n} is not a number`);
  assert.ok(Number.isFinite(hub.x) && Number.isFinite(hub.y), 'the hub is not a point');
  assert.equal(spokes.length, drop.length);
  for (const s of spokes) assert.ok(Number.isFinite(s.x) && Number.isFinite(s.y));
});

test('every radius lands on the frame, not near it', () => {
  // A radius is tied to the drawn thread, which sags, not to the straight line
  // between corners.
  const { spokes } = webCore(FRAME);
  assert.ok(spokes.length >= 12, `only ${spokes.length} radii`);
  for (const s of spokes) {
    const best = Math.min(...FRAME.map(side => nearestOnSide(side, s)));
    assert.ok(best < 1, `a radius landed ${best.toFixed(1)} from the frame`);
  }
});

test('the radii land all the way round the frame, not bunched on one side', () => {
  const { spokes } = webCore(FRAME);
  // At least three on each side: a web anchored to one edge is a curtain.
  for (const side of FRAME) {
    const near = spokes.filter(s => nearestOnSide(side, s) < 1);
    assert.ok(near.length >= 3, `one side took only ${near.length} radii`);
  }
});

test('the hub hangs below the middle of the frame', () => {
  const { hub } = webCore(FRAME);
  let cy = 0;
  for (const s of FRAME) cy += s.ay + s.by;
  assert.ok(hub.y > cy / 6, 'the hub does not hang');
});

test('a web is spun once: the same frame always draws the same middle', () => {
  // Re-rolling here would change a web's shape when nothing touched it.
  assert.equal(webCore(FRAME).d, webCore(FRAME).d);
  const moved = [{ ...FRAME[0], ax: 10 }, FRAME[1], FRAME[2]];
  assert.notEqual(webCore(FRAME).d, webCore(moved).d);
});

test('the spiral is a spiral and never closes into rings', () => {
  const { d } = webCore(FRAME);
  const runs = d.match(/M/g)?.length ?? 0;
  // Radii, spiral, hub, loose threads and specks, less the gaps.
  assert.ok(runs > 60, `the middle drew ${runs} runs, which is radii and little else`);
  assert.ok(d.includes('Q'), 'nothing in the middle curves, so nothing in it sags');
});

test('a web holds all three of its cards back, and letting go frees all three', () => {
  const web = { a: 'a', b: 'b', c: 'c' };
  for (const id of ['a', 'b', 'c']) {
    assert.equal(webHolds(web, id), true);
    assert.equal(cardClean({ id, fields: [], debris: [] }, [web]), false, `${id} should be held`);
    assert.equal(cardClean({ id, fields: [], debris: [] }, []), true, `${id} should be free`);
  }
  assert.equal(webHolds(web, 'd'), false, "someone else's web is not its problem");
});

// ---------------------------------------------------------------------------
// muddy tracks
// ---------------------------------------------------------------------------

/** A board wide enough to walk across. */
const walkable = n => Array.from({ length: n }, (_, i) =>
  box(`c${i}`, (i % 4) * 300, Math.floor(i / 4) * 300, 200, 200));

test('a small board is never walked across', () => {
  // A trail inside one screen reads as litter.
  for (let seed = 1; seed <= 20; seed++)
    for (let n = 0; n < TUNING.trackCards; n++)
      assert.deepEqual(planTracks(walkable(n), rng(seed)), [],
        `${n} cards got a trail`);
});

test('about half of big boards get a trail, and it is never endless', () => {
  let with_ = 0;
  for (let seed = 1; seed <= 80; seed++) {
    const t = planTracks(walkable(9), rng(seed));
    if (!t.length) continue;
    with_++;
    assert.ok(t.length >= 4, `a trail of only ${t.length} prints is not a walk`);
    assert.ok(t.length <= TUNING.trackMax, `a trail of ${t.length} prints is a job`);
  }
  assert.ok(with_ > 20 && with_ < 70, `${with_} of 80 boards got a trail`);
});

test('the prints are numbers, and alternate feet', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const t = planTracks(walkable(9), rng(seed));
    if (!t.length) continue;
    for (const p of t) {
      for (const v of [p.x, p.y, p.rot])
        assert.ok(Number.isFinite(v), `seed ${seed} planted a print at ${p.x},${p.y} facing ${p.rot}`);
      assert.ok(p.side === 1 || p.side === -1, `side ${p.side}`);
    }
    // Feet alternate.
    for (let i = 1; i < t.length; i++)
      assert.notEqual(t[i].side, t[i - 1].side, `seed ${seed} put two ${t[i].side} feet in a row`);
  }
});

test('the prints are evenly spaced however hard the walk bends', () => {
  // Stepped by arc length: stepping in `t` bunches prints in the bends.
  for (let seed = 1; seed <= 40; seed++) {
    const t = planTracks(walkable(9), rng(seed));
    if (t.length < 3) continue;
    const gaps = [];
    for (let i = 1; i < t.length; i++) gaps.push(Math.hypot(t[i].x - t[i - 1].x, t[i].y - t[i - 1].y));
    const lo = Math.min(...gaps);
    const hi = Math.max(...gaps);
    assert.ok(hi < lo * 2.2, `seed ${seed} spaced its prints ${lo.toFixed(0)} to ${hi.toFixed(0)} apart`);
  }
});

test('the walk crosses the board rather than starting in the middle of it', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const boxes = walkable(9);
    const t = planTracks(boxes, rng(seed));
    if (!t.length) continue;
    let x0 = Infinity; let x1 = -Infinity;
    for (const b of boxes) { x0 = Math.min(x0, b.x - b.w / 2); x1 = Math.max(x1, b.x + b.w / 2); }
    assert.ok(t[0].x < x0, `seed ${seed} began its walk inside the board`);
    assert.ok(t[t.length - 1].x > x1, `seed ${seed} ended its walk inside the board`);
  }
});

test('a print is a sole of lugs inside a rim, not a blob and not a barcode', () => {
  const g = 60;
  const at = (ix, iy) => bootAt((ix + 0.5) / g, (iy + 0.5) / g);
  let pressed = 0;
  for (let iy = 0; iy < g; iy++)
    for (let ix = 0; ix < g; ix++) if (at(ix, iy) > 0.4) pressed++;
  const share = pressed / (g * g);
  assert.ok(share > 0.1 && share < 0.5, `the lugs and rim cover ${(share * 100).toFixed(0)}% of the box`);
  for (let iy = 0; iy < g; iy++)
    for (let ix = 0; ix < g; ix++) {
      const v = at(ix, iy);
      assert.ok(v >= 0 && v <= 1, `density ${v} at ${ix},${iy}`);
    }
  assert.equal(bootAt(0.5, -0.2), 0, 'the print reached outside its box');
  assert.equal(bootAt(1.4, 0.5), 0, 'the print reached outside its box');
  // The arch: a gap right across, between forefoot and heel.
  for (let ix = 0; ix < g; ix++)
    assert.equal(bootAt((ix + 0.5) / g, 0.6), 0, 'the boot has no arch');
  // Tread, along the middle of the forefoot: lugs and grooves both.
  const spine = Array.from({ length: 30 }, (_, i) => bootAt(0.5, 0.1 + i * 0.013));
  assert.ok(spine.some(v => v > 0.7) && spine.some(v => v < 0.3), 'the forefoot has no lugs');
  // The rim holds the edges; bars cut edge to edge read as a barcode.
  for (let iy = Math.round(0.12 * g); iy < Math.round(0.5 * g); iy++) {
    const row = Array.from({ length: g }, (_, ix) => at(ix, iy));
    assert.ok(row.some(v => v > 0.4), `row ${iy} of the forefoot is cut right across`);
  }
});

test('washing a print lands where the jet is, not opposite it', () => {
  // toPrint() inverts the CSS rotation. Off by half a turn, washing the toe
  // cleans the heel.
  const t = { x: 300, y: -120, w: 44, h: 90 };
  for (const rot of [0, 0.7, Math.PI / 2, 2.4, -1.1]) {
    const a = printTurn(rot);
    for (const [u, v] of [[0.2, 0.1], [0.8, 0.9], [0.5, 0.25]]) {
      const bx = (u - 0.5) * t.w;
      const by = (v - 0.5) * t.h;
      // CSS rotate(a) in the layer's y-down frame, then layer to world.
      const sx = bx * Math.cos(a) - by * Math.sin(a);
      const sy = bx * Math.sin(a) + by * Math.cos(a);
      const back = toPrint({ ...t, rot }, t.x + sx, t.y - sy);
      assert.ok(Math.abs(back.u - u) < 1e-9 && Math.abs(back.v - v) < 1e-9,
        `rot ${rot}: (${u}, ${v}) came back as (${back.u.toFixed(3)}, ${back.v.toFixed(3)})`);
    }
  }
});

test('the board is not spotless while a print is still on the floor', () => {
  const cards = [clean('a'), clean('b')];
  assert.equal(tally(cards, [], 0, false, 3).done, false, 'footprints must hold the board back');
  assert.equal(tally(cards, [], 0, false, 0).done, true);
  // The count in the bar stays cards.
  assert.deepEqual(
    { clean: tally(cards, [], 0, false, 3).clean, total: tally(cards, [], 0, false, 3).total },
    { clean: 2, total: 2 },
  );
});

// ---------------------------------------------------------------------------
// counting
// ---------------------------------------------------------------------------

const clean = id => ({ id, fields: [], debris: [] });

test('a web holds all three of its cards back', () => {
  const webs = [{ a: 'a', b: 'b', c: 'c' }];
  const cards = [clean('a'), clean('b'), clean('c'), clean('d')];
  assert.deepEqual(tally(cards, webs), { clean: 1, total: 4, done: false });
  assert.deepEqual(tally(cards, []), { clean: 4, total: 4, done: true });
});

test('a loaded glove frees the cards it emptied but not the board', () => {
  // Off the cards, so they count clean; still in the hand, so not done.
  const cards = [clean('a'), clean('b')];
  assert.deepEqual(tally(cards, [], 0, true), { clean: 2, total: 2, done: false });
  assert.deepEqual(tally(cards, [], 0, false), { clean: 2, total: 2, done: true });
});

test('debris tipped out onto the board holds the board back', () => {
  const cards = [clean('a')];
  assert.equal(tally(cards, [], 3).done, false, 'a board with litter on it is not spotless');
  assert.equal(tally(cards, [], 0).done, true);
});

test('one speck of debris is enough to hold a card back', () => {
  const card = { id: 'a', fields: [], debris: [{}] };
  assert.equal(cardClean(card, []), false);
});

test('a card is clean once every field is past the threshold', () => {
  const f = makeField('lime', () => true);
  const card = { id: 'a', fields: [f], debris: [] };
  assert.equal(cardClean(card, []), false);
  f.left = 0;
  assert.equal(cardClean(card, []), true);
});

// ---------------------------------------------------------------------------
// what the tool in hand still owes a card - the badge at its corner
// ---------------------------------------------------------------------------

/** No pieces and no strands dealt, which is most of the cases below. */
const NONE = { debris: 0, webs: 0 };

test('each family is counted for its own tool and for no other', () => {
  const f = makeField('lime', () => true);
  const card = { id: 'a', fields: [f], debris: [{ kind: 'leaves' }], webs: 0 };
  const webs = [{ a: 'a', b: 'b', c: 'c' }];
  const dealt = { debris: 1, webs: 1 };

  assert.equal(toolWork(card, webs, 'washer', dealt).left, f.left, 'the crust is the washer\'s');
  assert.equal(toolWork(card, webs, 'glove', dealt).left, 1, 'the leaf is the glove\'s');
  assert.equal(toolWork(card, webs, 'duster', dealt).left, 1, 'the strand is the duster\'s');

  // Another family's total would start this tool's arc part-way round.
  assert.equal(toolWork(card, webs, 'duster', dealt).total, 1);
  assert.equal(toolWork(card, webs, 'glove', dealt).total, 1);
});

test('every tool answers for every card, and never owes more than it was dealt', () => {
  const f = makeField('tar', () => true);
  const cards = [
    { id: 'a', fields: [], debris: [] },
    { id: 'a', fields: [f], debris: [] },
    { id: 'a', fields: [], debris: [{ kind: 'gum' }, { kind: 'cap' }] },
  ];
  for (const card of cards) {
    for (const { id } of TOOLS) {
      const w = toolWork(card, [{ a: 'a', b: 'b', c: 'c' }], id, { debris: 2, webs: 1 });
      assert.ok(w.left >= 0 && w.total >= 0, `${id} returned a negative`);
      assert.ok(w.left <= w.total, `${id} owes ${w.left} of ${w.total}`);
    }
  }
});

test('a tool with nothing to do here is finished with the card', () => {
  // No work shows a check, not an empty ring.
  const card = { id: 'a', fields: [], debris: [] };
  const w = toolWork(card, [], 'washer', NONE);
  assert.deepEqual(w, { left: 0, total: 0 });
  assert.equal(toolWanted(w), false);
  assert.equal(toolShare(w), 1, 'no work is a closed circle, not an empty one');
});

test('the badge fills as the jet works and is full before the field dissolves', () => {
  const f = makeField('lime', () => true);
  const card = { id: 'a', fields: [f], debris: [] };
  const share = () => toolShare(toolWork(card, [], 'washer', NONE));

  assert.equal(share(), 0);
  let last = 0;
  for (let i = 0; i < 12 && !fieldClear(f); i++) {
    stamp(f, 0.5, 0.5, 0.5, 0.5, 1);
    const now = share();
    assert.ok(now >= last, `the arc went backwards: ${last} then ${now}`);
    last = now;
  }
  assert.ok(last > 0, 'twelve passes over the whole card moved nothing');
});

test('the badge routes by the mess table and not by a family written out here', () => {
  // Whichever tool a kind names in MESS must see it, new kinds included.
  for (const kind of DEBRIS) {
    const card = { id: 'a', fields: [], debris: [{ kind }] };
    const owed = TOOLS.filter(t => toolWork(card, [], t.id, { debris: 1, webs: 0 }).left > 0);
    assert.deepEqual(owed.map(t => t.id), [MESS[kind].tool], `${kind} went to the wrong tool`);
  }
  for (const kind of GRIMES) {
    const card = { id: 'a', fields: [makeField(kind, () => true)], debris: [] };
    const owed = TOOLS.filter(t => toolWork(card, [], t.id, NONE).left > 0);
    assert.deepEqual(owed.map(t => t.id), [MESS[kind].tool], `${kind} went to the wrong tool`);
  }
});

// ---------------------------------------------------------------------------
// the jet
// ---------------------------------------------------------------------------

test('the jet is tight and hard slow, wide and light fast', () => {
  // Interpolating to t=1 is not exact in floating point.
  const near = (got, want, what) =>
    assert.ok(Math.abs(got - want) < 1e-9, `${what}: ${got} is not ${want}`);
  // The radius is read at the hand's speed and the bite at a hand jetHold times
  // slower, so a row's bite is reached jetHold times later than its radius.
  for (const row of TUNING.jet) {
    near(jetShape(row.speed).radius, row.radius, `radius at ${row.speed}`);
    near(jetShape(row.speed * TUNING.jetHold).bite, row.bite, `bite at ${row.speed * TUNING.jetHold}`);
  }
});

test('the jet curve is flat outside its rows', () => {
  const slow = TUNING.jet[0];
  const fast = TUNING.jet[TUNING.jet.length - 1];
  // No extra reward for holding perfectly still.
  assert.deepEqual(jetShape(0), { radius: slow.radius, bite: slow.bite });
  assert.deepEqual(jetShape(-5), { radius: slow.radius, bite: slow.bite });
  assert.deepEqual(jetShape(99999), { radius: fast.radius, bite: fast.bite });
});

test('radius only grows and bite only shrinks as the hand speeds up', () => {
  let last = jetShape(0);
  for (let speed = 10; speed <= 1000; speed += 10) {
    const now = jetShape(speed);
    assert.ok(now.radius >= last.radius, `radius fell at ${speed}`);
    assert.ok(now.bite <= last.bite, `bite rose at ${speed}`);
    assert.ok(Number.isFinite(now.radius) && Number.isFinite(now.bite));
    last = now;
  }
});

test('the jet interpolates between the rows rather than stepping', () => {
  const [a, b] = TUNING.jet;
  const mid = jetShape((a.speed + b.speed) / 2);
  assert.ok(mid.radius > a.radius && mid.radius < b.radius);
  assert.ok(mid.bite < a.bite && mid.bite > b.bite);
});

/** What a pass takes off: area times bite, not width times bite, because a wider
 *  jet also puts each cell under more overlapping stamps. */
const jetWork = speed => {
  const { radius, bite } = jetShape(speed);
  return radius * radius * bite;
};

test('going slowly is worth it: past an unhurried sweep the work only falls', () => {
  // jetHold lets the work climb a little from a crawl to an easy sweep, the
  // maintainer's call; from there up it falls.
  const crawl = jetWork(0);
  let peak = 0;
  for (let speed = 0; speed <= 900; speed += 5) peak = Math.max(peak, jetWork(speed));
  assert.ok(peak <= crawl * 1.15, `an easy sweep does ${(peak / crawl).toFixed(2)}x a crawl - going fast is being paid for`);
  // Faster is never meaningfully better: a plateau of about 1% (radius and
  // bite turn at different speeds), then down to about half.
  const sweep = jetWork(250 * TUNING.jetHold);
  for (let speed = 250 * TUNING.jetHold; speed <= 900; speed += 25)
    assert.ok(jetWork(speed) <= sweep * 1.02, `a sweep at ${speed} beats the ordinary one`);
  assert.ok(jetWork(900) < sweep * 0.6, 'a fast sweep is nearly as good as an ordinary one');
});

// ---------------------------------------------------------------------------
// dealing
// ---------------------------------------------------------------------------

test('every board with cards has work for the glove and for the washer', () => {
  // Not the duster: a spread-out board has no webs.
  for (let seed = 1; seed <= 40; seed++) {
    const boxes = Array.from({ length: 4 }, (_, i) => box(`c${i}`, i * 300, 0));
    const plan = planBoard(boxes, rng(seed));
    assert.ok(plan.cards.some(c => c.fields.length), `seed ${seed} dealt no grime at all`);
    assert.ok(plan.cards.some(c => c.debris.length), `seed ${seed} dealt no debris at all`);
  }
});

test('no card is left untouched', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const boxes = Array.from({ length: 6 }, (_, i) => box(`c${i}`, i * 400, 0));
    for (const card of planBoard(boxes, rng(seed)).cards)
      assert.ok(card.fields.length || card.debris.length,
        `seed ${seed} left ${card.id} clean on a dirty board`);
  }
});

test('an empty board plans nothing and asks for nothing', () => {
  const plan = planBoard([], rng());
  assert.deepEqual(plan.cards, []);
  assert.deepEqual(plan.webs, []);
});

test('a card carries one grime at most, and debris may lie on it', () => {
  // Stacked grimes read as the washer not working.
  let stacked = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const boxes = Array.from({ length: 6 }, (_, i) => box(`c${i}`, i * 400, 0));
    for (const card of planBoard(boxes, rng(seed)).cards) {
      assert.ok(card.fields.length <= 1, `seed ${seed} dealt ${card.id} ${card.fields.length} grimes`);
      if (card.fields.length && card.debris.length) stacked++;
    }
  }
  assert.ok(stacked > 0, 'debris never once landed on grime - the deal is not independent');
});

test('every dealt mess is one the table knows, and debris sits on the card', () => {
  const plan = planBoard(Array.from({ length: 6 }, (_, i) => box(`c${i}`, i * 300, 0)), rng(11));
  for (const card of plan.cards) {
    for (const kind of card.fields) assert.equal(MESS[kind].family, 'field');
    for (const d of card.debris) {
      assert.equal(MESS[d.kind].family, 'debris');
      assert.ok(d.x >= 0 && d.x <= 1 && d.y >= 0 && d.y <= 1, 'debris landed off the card');
    }
  }
});

test('gum is a single stuck thing, and paper and caps come in ones and twos', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const plan = planBoard([box('a', 0, 0)], rng(seed));
    const debris = plan.cards[0].debris;
    const count = kind => debris.filter(d => d.kind === kind).length;
    assert.ok(count('gum') <= 1, `seed ${seed} dealt ${count('gum')} pieces of gum to one card`);
    for (const kind of ['paper', 'cap', 'dust', 'tape', 'sticky'])
      assert.ok(count(kind) <= TUNING.fewPieces[1],
        `seed ${seed} dealt ${count(kind)} of ${kind} to one card`);
  }
});

// ---------------------------------------------------------------------------
// the robot
// ---------------------------------------------------------------------------

test('a bump turns the robot 45 to 160 degrees, either way', () => {
  const r = rng(5);
  const seen = { left: 0, right: 0 };
  for (let i = 0; i < 400; i++) {
    const turn = robotTurn(r);
    const deg = Math.abs(turn) * 180 / Math.PI;
    assert.ok(deg >= 45 - 1e-9 && deg <= 160 + 1e-9, `a turn of ${deg.toFixed(1)} degrees`);
    seen[turn < 0 ? 'left' : 'right']++;
  }
  assert.ok(seen.left > 100 && seen.right > 100, 'it only ever turns one way');
});

test('the robot picks up, then sweeps, then fits its mop, then washes', () => {
  assert.equal(robotJob(3, 2, 5, false), 'pick', 'webs and grime wait for the pieces');
  assert.equal(robotJob(3, 0, 5, true), 'pick', 'a handful tipped back out comes before the mop');
  assert.equal(robotJob(0, 2, 5, false), 'sweep', 'grime waits for the webs');
  assert.equal(robotJob(0, 0, 5, false), 'fit', 'no mop, no washing');
  assert.equal(robotJob(0, 0, 5, true), 'mop');
  assert.equal(robotJob(0, 0, 0, false), 'none', 'a clean board needs no mop fitted');
  assert.equal(robotJob(0, 0, 0, true), 'none');
});

test('every mop pattern passes the mop over the whole card', () => {
  // Distance from a point to the route polyline.
  const toRoute = (path, x, y) => {
    let best = Infinity;
    for (let i = 0; i + 1 < path.length; i++) {
      const a = path[i], b = path[i + 1];
      const dx = b.x - a.x, dy = b.y - a.y;
      const len = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len));
      best = Math.min(best, Math.hypot(a.x + t * dx - x, a.y + t * dy - y));
    }
    return best;
  };
  const { radius, mopLane } = TUNING.robot;
  const inset = radius * MOP_INSET;
  assert.ok(mopLane < radius * 2, 'lanes wider than the mop leave stripes');
  for (const pattern of MOP_PATTERNS) {
    for (const [w, h] of [[256, 192], [200, 112], [72, 72], [600, 90], [48, 300]]) {
      const path = mopPath(pattern, w, h, mopLane, inset);
      assert.ok(path.length >= 2 && path.length < 2000, `${pattern} on ${w}x${h}: ${path.length} points`);
      for (const p of path) {
        assert.ok(p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h, `${pattern} leaves a ${w}x${h} card`);
      }
      // Every point on the card is under the mop somewhere along the way.
      for (let y = 0; y <= h; y += 6) {
        for (let x = 0; x <= w; x += 6) {
          assert.ok(toRoute(path, x, y) <= radius + 1e-9,
            `${pattern} on ${w}x${h} never mops (${x}, ${y})`);
        }
      }
    }
  }
});

test('a print cell found by fromPrint() is where toPrint() says it is', () => {
  // The robot drives by fromPrint() and washes by toPrint().
  const t = { x: 40, y: -120, w: 36, h: 90 };
  for (const rot of [0, 0.7, Math.PI / 2, 2.4, -1.1]) {
    for (const [u, v] of [[0.5, 0.5], [0.1, 0.9], [0.8, 0.2]]) {
      const w = fromPrint({ ...t, rot }, u, v);
      const back = toPrint({ ...t, rot }, w.x, w.y);
      assert.ok(Math.abs(back.u - u) < 1e-9 && Math.abs(back.v - v) < 1e-9,
        `rot ${rot}: (${u}, ${v}) came back as (${back.u.toFixed(3)}, ${back.v.toFixed(3)})`);
    }
  }
});

test('what a session ends cannot reach into the next one', () => {
  const src = readFileSync(new URL('../web/assets/js/ui/clean/clean.ts', import.meta.url), 'utf8');
  // Emptying an old track's src fires its error, which must not drop the next
  // session's music. The guard is the deck's identity: two elements hand over.
  assert.match(src, /const drop = \(\) => \{ if \(deck === mine\) shed\(track\); \};/, 'an old track drops the new one');
  assert.doesNotMatch(src, /catch\(\(\) => \{ deck = \[\]; \}\)/, 'a rejected play drops the new deck');
  // Anything that can outlive its element checks its deck before writing.
  for (const guarded of [/if \(deck !== mine\) return;/, /if \(deck === mine\) shed\(el\)/])
    assert.match(src, guarded, 'a stale callback writes to the running session');
  // A board swapped under the mode ends it, without a card for the new board.
  assert.match(src, /bus\.on\('board:load', \(\) => \{\s*if \(!on\) return;\s*finishing = false;\s*stopClean\(\);/,
    'a board load leaves the mode up over the wrong board');
  // And nothing is dropped or pasted onto the board while it is being cleaned.
  assert.match(src, /for \(const type of \['dragenter', 'dragover', 'drop', 'paste'\]\) addEventListener\(type, refuse, true\);/,
    'drops and pastes land on a board being cleaned');
});

test('the music never loops, and comes back in past its own opening', () => {
  const src = readFileSync(new URL('../web/assets/js/ui/clean/clean.ts', import.meta.url), 'utf8');
  // `loop` would play the file's ending (1.08s of silence) and restart on the
  // opening, so two elements hand over instead.
  assert.doesNotMatch(src, /\.loop\s*=/, 'the music is looping again - it cannot, see LOOP_START');
  const num = name => Number(new RegExp(`const ${name} = ([\\d.]+);`).exec(src)?.[1]);
  const start = num('LOOP_START');
  const end = num('LOOP_END');
  const cross = num('CROSS_MS');
  // The opening is heard once.
  assert.ok(start > 0, 'LOOP_START is at the top of the file - the opening figure repeats');
  // Before the decay at ~134s, and so before the silence that follows it.
  assert.ok(end > start && end <= 134, `LOOP_END ${end} reaches the track's ending`);
  // The track repeats every 105.70s (measured, see clean.ts); any other length
  // joins mid-phrase and no crossfade hides it.
  assert.ok(Math.abs((end - start) - 105.70) < 0.05,
    `the loop is ${(end - start).toFixed(2)}s - it has to be the track's 105.70s period`);
  // Wide enough to hide the frame clock's timing error.
  assert.ok(cross >= 1000, `a ${cross}ms crossfade is short enough to hear the handover land`);
  // Equal power: a linear fade between different music sags 3dB.
  assert.match(src, /Math\.cos\(\(t \* Math\.PI\) \/ 2\)/, 'the handover is not equal-power');
  assert.match(src, /Math\.sin\(\(t \* Math\.PI\) \/ 2\)/, 'the handover is not equal-power');
});

test('the code typed again with the mode up releases the robot', () => {
  // startClean() would refuse and let the keys fall through, and the mode's own
  // key branch must still feed the matcher.
  const cmds = readFileSync(new URL('../web/assets/js/commands.ts', import.meta.url), 'utf8');
  const feed = cmds.slice(cmds.indexOf('cleanFeed:'), cmds.indexOf('cleanTap:'));
  assert.match(feed, /cleanActive\(\)\) return releaseRobot\(\)/);
  const input = readFileSync(new URL('../web/assets/js/canvas/input.ts', import.meta.url), 'utf8');
  const active = input.slice(input.indexOf('if (cmds.cleanActive?.())'), input.indexOf('const mod = e.ctrlKey'));
  assert.match(active, /cmds\.cleanFeed\?\.\(e\.key\)/, 'the mode swallows the code before it can be matched');
});

// ---------------------------------------------------------------------------
// the polaroid
// ---------------------------------------------------------------------------

test('the polaroid fits every card inside its frame, in order', () => {
  const boxes = [box('a', 0, 0), box('b', 900, 300), box('c', -400, -700)];
  const got = thumbLayout(boxes, 104, 78, 7);
  assert.equal(got.length, boxes.length);
  for (const t of got) {
    assert.ok(t.x >= 7 - 1e-9 && t.y >= 7 - 1e-9, 'a card is in the margin');
    assert.ok(t.x + t.w <= 104 - 7 + 1e-9 && t.y + t.h <= 78 - 7 + 1e-9, 'a card is off the frame');
  }
  // World y is up and the frame's is down: the highest card is the topmost.
  assert.ok(got[1].y < got[0].y && got[0].y < got[2].y, 'the board came out upside down');
});

test('the polaroid keeps the board in proportion and centres it', () => {
  // A 2:1 card in a 4:3 frame spans the width, centred in the height.
  const [t] = thumbLayout([{ id: 'a', x: 50, y: 50, w: 200, h: 100 }], 104, 78, 7);
  assert.ok(Math.abs(t.w / t.h - 2) < 1e-9, 'the card was squashed');
  assert.ok(Math.abs(t.x - 7) < 1e-9 && Math.abs(t.x + t.w - 97) < 1e-9);
  assert.ok(Math.abs(t.y + t.h / 2 - 39) < 1e-9, 'not centred on the spare axis');
});

test('a polaroid of nothing is empty, and no card is drawn as nothing', () => {
  assert.deepEqual(thumbLayout([], 104, 78, 7), []);
  const tiny = thumbLayout([box('a', 0, 0), { id: 'b', x: 99999, y: 0, w: 1, h: 1 }], 104, 78, 7);
  for (const t of tiny) assert.ok(t.w >= 1 && t.h >= 1, 'a card vanished from the picture');
});

// ---------------------------------------------------------------------------
// tape and sticky notes
// ---------------------------------------------------------------------------

test('only stuck things peel, and tape takes a longer pull than a note', () => {
  assert.ok(peelFor('tape') > peelFor('sticky'));
  assert.ok(peelFor('sticky') > 0);
  // Everything else lifts on a touch, gum included - gum keeps its tugs.
  for (const kind of Object.keys(MESS))
    if (kind !== 'tape' && kind !== 'sticky') assert.equal(peelFor(kind), 0, `${kind} peels`);
  // Only the glove reads a pull length.
  for (const kind of Object.keys(TUNING.peelSwipe)) {
    assert.ok(kind in MESS, `peelSwipe names ${kind}, which is not a mess`);
    assert.equal(MESS[kind].tool, 'glove', `${kind} peels but is not the glove's`);
  }
});

test('a board that deals debris long enough deals tape and notes too', () => {
  // Not a rate - only that neither is a drawing nobody will ever see.
  const seen = new Set();
  for (let seed = 1; seed <= 400 && seen.size < 2; seed++) {
    for (const card of planBoard([box('a', 0, 0)], rng(seed)).cards)
      for (const d of card.debris) if (d.kind === 'tape' || d.kind === 'sticky') seen.add(d.kind);
  }
  assert.deepEqual([...seen].sort(), ['sticky', 'tape']);
});

test('a patch is one kind of debris, not a sweepings pile', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const boxes = Array.from({ length: 4 }, (_, i) => box(`c${i}`, i * 400, 0));
    for (const card of planBoard(boxes, rng(seed)).cards) {
      const kinds = new Set(card.debris.map(d => d.kind));
      assert.ok(kinds.size <= 1, `seed ${seed} gave ${card.id} ${kinds.size} kinds of debris`);
    }
  }
});
