import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { appCss } from './helpers.js';

import {
  Viewport, mobileZoom, mobileHeaderHeight,
} from '../web/assets/js/canvas/viewport.ts';
import { axesVisible } from '../web/assets/js/canvas/grid.ts';
import { sheetBox, mastShift } from '../web/assets/js/canvas/mobile-frame.ts';
import { webVisible } from '../web/assets/js/canvas/web.ts';
import { setSetting } from '../web/assets/js/state.ts';
import {
  createMobileSliderFocus,
  panelFillsScreen,
} from '../web/assets/js/ui/sidebar.ts';
import { SIDEWAYS } from '../web/assets/js/util.ts';

const saved = {};

before(() => {
  for (const key of ['ResizeObserver', 'addEventListener', 'requestAnimationFrame', 'cancelAnimationFrame']) {
    saved[key] = globalThis[key];
  }
  globalThis.ResizeObserver = class {
    observe() {}
  };
  globalThis.addEventListener = () => {};
  globalThis.requestAnimationFrame = () => 1;
  globalThis.cancelAnimationFrame = () => {};
});

after(() => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete globalThis[key];
    else globalThis[key] = value;
  }
});

/** Where the board's top edge comes to rest: the pad plus the masthead. */
const topEdgeY = (viewWidth = 360, boardWidth = 384) =>
  32 + mobileHeaderHeight(boardWidth * mobileZoom(viewWidth, boardWidth));
const assertNear = (actual, expected, message) =>
  assert.ok(Math.abs(actual - expected) < 1e-9,
    message || `${actual} should be approximately ${expected}`);

const style = () => ({ setProperty() {} });
const element = (width = 360, height = 720) => ({
  style: style(),
  classList: { add() {}, remove() {}, toggle() {} },
  getBoundingClientRect: () => ({ left: 0, top: 0, width, height }),
});

test('Mobile zoom fits the selected board width and never enlarges it', () => {
  assert.equal(mobileZoom(360, 384), 328 / 384);
  assert.equal(mobileZoom(360, 512), 328 / 512);
  assert.equal(mobileZoom(1000, 384), 1);
});

test('the scripts and the three sheets agree on what a phone held sideways is', () => {
  const css = appCss();
  assert.equal(css.split(`@media ${SIDEWAYS} {`).length - 1, 1, 'landscape.css');
  assert.equal(css.split(`@media (max-width: 700px), ${SIDEWAYS} {`).length - 1, 2, 'mobile.css and editor.css');
});

test('the panel fills the screen from 600px down, narrower than the phone layout', () => {
  assert.equal(panelFillsScreen(query => ({ matches: query === '(max-width: 600px)' })), true);
  assert.equal(panelFillsScreen(query => ({ matches: query === '(max-width: 700px)' })), false);
  // Script and sheet must ask the same width.
  const css = appCss();
  const at = css.indexOf('@media (max-width: 600px) {\n  /* And with the panel open');
  assert.ok(at > 0, 'the full-screen panel has its own 600px block');
  const block = css.slice(at, css.indexOf('\n}\n', at));
  assert.match(block, /#sidebar,\s*#header-panel \{\s*inset: 0;/);
  assert.match(block, /#sidebar\.is-open ~ #corner/);
});

test('Mobile sidebar isolates a range only for the active pointer gesture', () => {
  const classes = () => {
    const values = new Set();
    return {
      add: value => values.add(value),
      remove: value => values.delete(value),
      contains: value => values.has(value),
    };
  };
  const root = { classList: classes() };
  const range = {
    classList: classes(),
    matches: selector => selector === 'input[type="range"]',
  };
  const button = { matches: () => false };
  const focus = createMobileSliderFocus(root, {
    isMobile: () => true,
  });

  assert.equal(focus.begin(button, 4), false, 'non-range controls are untouched');
  assert.equal(focus.begin(range, 4), true);
  assert.equal(root.classList.contains('is-slider-focus'), true);
  assert.equal(range.classList.contains('is-slider-active'), true);
  assert.equal(focus.end(9), false, 'another pointer cannot finish the gesture');
  assert.equal(focus.end(4), true);
  assert.equal(root.classList.contains('is-slider-focus'), false,
    'release restores the sidebar without a hold');
  assert.equal(range.classList.contains('is-slider-active'), false);

  assert.equal(focus.begin(range, 5), true);
  focus.clear();
  assert.equal(root.classList.contains('is-slider-focus'), false);
  assert.equal(range.classList.contains('is-slider-active'), false);
});

test('sidebar slider focus is disabled above the Mobile breakpoint', () => {
  const root = { classList: { add() {}, remove() {} } };
  const range = {
    classList: { add() {}, remove() {} },
    matches: () => true,
  };
  const focus = createMobileSliderFocus(root, { isMobile: () => false });
  assert.equal(focus.begin(range, 1), false);
});

test('the Mobile sheet keeps its write cache, takes no shadow and rounds only a real edge', async () => {
  const [grid, frame] = await Promise.all([
    readFile(new URL('../web/assets/js/canvas/grid.ts', import.meta.url), 'utf8'),
    readFile(new URL('../web/assets/js/canvas/mobile-frame.ts', import.meta.url), 'utf8'),
  ]);
  assert.match(frame, /if \(next === lastSheet\) return;/);
  // A spread shadow on the sheet repaints the whole window on every scroll.
  assert.doesNotMatch(appCss().match(/#mobile-board-frame\s*\{([^}]+)\}/)?.[1] || '', /box-shadow/);
  assert.match(grid, /topRadius:\s*r\.top\s*>=\s*0\s*\?\s*'var\(--radius\)'\s*:\s*'0px'/);
  assert.match(grid, /bottomRadius:\s*r\.bottom\s*<=\s*vp\.height\s*\?\s*'var\(--radius\)'\s*:\s*'0px'/);
});

test('the Mobile sheet is clipped to the window and rounds only a real edge', () => {
  const W = 390, H = 800;
  // A long board: top edge below the masthead, bottom edge far off screen.
  const atTop = sheetBox({ left: 16, width: 358, top: 260, bottom: 4000 }, W, H);
  assert.deepEqual(
    [atTop.x, atTop.y, atTop.w, atTop.h], [16, 260, 358, 540],
    'at the top stop the sheet starts at the board edge and runs off the bottom');
  assert.equal(atTop.topRadius, 'var(--radius)');
  assert.equal(atTop.bottomRadius, '0px', 'the far edge is off screen and stays square');

  // Mid-board the box is the window, so the caller writes nothing.
  const mid = sheetBox({ left: 16, width: 358, top: -900, bottom: 3100 }, W, H);
  assert.deepEqual([mid.x, mid.y, mid.w, mid.h], [16, 0, 358, H]);
  assert.equal(mid.topRadius, '0px');
  assert.equal(mid.bottomRadius, '0px');
  assert.deepEqual(
    sheetBox({ left: 16, width: 358, top: -1200, bottom: 2800 }, W, H), mid,
    'two different scroll positions in the middle of a board are one box');

  // At the bottom stop the far edge is back on screen and rounds again.
  const atBottom = sheetBox({ left: 16, width: 358, top: -3200, bottom: 700 }, W, H);
  assert.deepEqual([atBottom.x, atBottom.y, atBottom.w, atBottom.h], [16, 0, 358, 700]);
  assert.equal(atBottom.topRadius, '0px');
  assert.equal(atBottom.bottomRadius, 'var(--radius)');

  // A board scrolled entirely past the window has no box, not a negative one.
  const gone = sheetBox({ left: 16, width: 358, top: -4000, bottom: -300 }, W, H);
  assert.equal(gone.h, 0);
});

test('the Mobile masthead is written only while it is on screen', () => {
  const H = 800, headerH = 240;
  const top = mastShift({ top: 260 }, headerH, H);
  assert.equal(top.visible, true);
  assert.equal(top.y, 20, 'the band stands on the board edge, its own height above it');

  // Board top above the window: the band is further up, not written.
  assert.equal(mastShift({ top: -1 }, headerH, H).visible, false);
  assert.equal(mastShift({ top: 0 }, headerH, H).visible, false);

  // A short board on a tall window, not yet reaching it.
  assert.equal(mastShift({ top: H + headerH + 1 }, headerH, H).visible, false);
  assert.equal(mastShift({ top: H + headerH - 1 }, headerH, H).visible, true);
});

test('no view frame writes an inherited custom property onto #viewport', async () => {
  // A custom property on #viewport during a pan restyles every mounted card.
  // --iz goes to #world, and only on settle.
  const viewport = await readFile(
    new URL('../web/assets/js/canvas/viewport.ts', import.meta.url), 'utf8');
  const paint = viewport.match(/_paint\(\)\s*\{[\s\S]*?\n  \}/)?.[0] || '';
  assert.ok(paint, 'could not find Viewport._paint()');
  assert.doesNotMatch(paint, /this\.el\.style\.setProperty/);
  assert.doesNotMatch(viewport, /--mobile-board-(top|bottom|left|width)/);
});

test('a pan comes to rest with every card the same distance from the pixel grid', () => {
  const vp = new Viewport(element(801, 600), { ...element(801, 600), style: style() });
  vp.zoom = 0.37;
  const at = () => { const p = vp.toScreen(123.4, -56.7); return [p.x, p.y].map(n => (n - Math.floor(n)).toFixed(6)); };
  vp.pan = { x: 0.3, y: -7.9 };
  vp._seat();
  const first = at();
  for (const [x, y] of [[41.7, 12.2], [-3.14, 88.8]]) {
    const pan = { ...(vp.pan = { x, y }) };
    vp._seat();
    assert.deepEqual(at(), first, 'or every card is nudged afresh after every pan');
    assert.ok(Math.hypot(vp.pan.x - pan.x, vp.pan.y - pan.y) * vp.zoom <= Math.SQRT1_2 + 1e-9, 'half a pixel each way at most');
  }
});

test('a moving view is carried by the compositor in Chromium, and put back as one transform', () => {
  const was = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const agent = userAgent => Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent } });
  const live = new Set();
  const moved = () => ({ ...element(800, 601), style: style(), animate: () => {
    const hold = { pause() {}, cancel: () => live.delete(hold) };
    live.add(hold);
    return hold;
  } });
  const move = () => {
    const [world, plane] = [moved(), moved()];
    const vp = new Viewport(element(800, 601), world, plane);
    vp.pan = { x: -20, y: 10 };
    vp.zoom = 0.5;
    vp._paint();
    clearTimeout(vp._still);
    return { vp, world, plane };
  };
  try {
    agent('Mozilla/5.0 Chrome/145.0.0.0 Safari/537.36');
    const { vp, world, plane } = move();
    assert.equal(live.size, 2, 'the board and the lines: one left out brings the layer sort back');
    assert.equal(world.style.translate, '10.000px 5.000px');
    assert.equal(world.style.scale, '0.5');
    assert.equal(plane.style.top, '0px');
    assert.equal(plane.style.translate, 'calc(400px + 10.000px) calc(301px + 5.000px)', 'the middle, rounded as the browser rounds it');

    vp._settle();
    clearTimeout(vp._still);
    assert.equal(live.size, 0, 'nothing is held at rest');
    for (const el of [world, plane]) {
      assert.equal(el.style.transform, 'translate(10.000px, 5.500px) scale(0.5)', 'at rest the origin is on a whole pixel: 300.5 + 5.5');
      assert.equal(el.style.translate + el.style.scale, '');
    }
    assert.equal(plane.style.top, '');

    agent('Mozilla/5.0 Gecko/20100101 Firefox/145.0');
    assert.equal(move().world.style.transform, 'translate(10.000px, 5.000px) scale(0.5)');
    assert.equal(live.size, 0, 'another engine moves the board as it always has');
  } finally {
    if (was) Object.defineProperty(globalThis, 'navigator', was); else delete globalThis.navigator;
  }
});

test('a pinch never switches the far-away look on its way, however late its first frame', () => {
  const vp = new Viewport(element(800, 600), { ...element(800, 600), style: style(), querySelector: () => null });
  vp.zoom = 0.65;
  vp._paint();
  vp._settle();
  const flips = [];
  vp._rungs = z => flips.push(z);
  vp.pinchTo(400, 300, 0.2);
  vp._paint();
  clearTimeout(vp._still);
  assert.deepEqual(flips, [], 'or every text card loses its text mid-zoom');
  vp._settle();
  clearTimeout(vp._still);
  assert.deepEqual([...new Set(flips)], [0.2], 'and catches up once the view stands still');
});

test('only a pinch out holds new cards back, and only until it pauses', () => {
  const vp = new Viewport(element(800, 600), { ...element(800, 600), style: style(), querySelector: () => null });
  const after = move => { move(); clearTimeout(vp._still); return vp.pinchingOut; };
  vp.zoom = 0.5;
  assert.equal(after(() => vp.zoomAt(400, 300, 0.9)), false, 'a wheel notch fills in as it goes');
  assert.equal(after(() => vp.pinchTo(400, 300, 0.6)), false, 'in');
  assert.equal(after(() => vp.pinchTo(400, 300, 0.4)), true, 'out');
  assert.equal(after(() => vp.pinchTo(400, 300, 0.41)), true, 'a jitter inwards is still the zoom out');
  assert.equal(after(() => vp.panByScreen(5, 0)), false, 'a pan fills in');
  assert.equal(after(() => vp.zoomAt(400, 300, 0.9, true)), true, 'a touchpad pinch');
  assert.equal(after(() => vp._settle()), false, 'the pause');
});

test('on a phone the board is laid out four times over and shown as large as ever', () => {
  // Chromium stores a moving board at no less than its own size, and the
  // WebView ran out of memory: cards blinked out all through a zoom out.
  const was = Object.getOwnPropertyDescriptor(globalThis, 'navigator'), media = globalThis.matchMedia;
  const agent = userAgent => Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { userAgent } });
  try {
    agent('Mozilla/5.0 (Linux; Android 16) Chrome/145.0.0.0 Mobile Safari/537.36');
    globalThis.matchMedia = () => ({ matches: true, addEventListener() {} });
    const world = { ...element(800, 601), style: style() };
    const vp = new Viewport(element(800, 601), world);
    vp.pan = { x: -20, y: 10 };
    vp.zoom = 0.5;
    vp._place();
    assert.ok(!world.style.zoom, 'a WebView before 128 measures a zoomed card in its own units');
    world.currentCSSZoom = 1;
    vp._place();
    assert.equal(world.style.zoom, '4');
    assert.equal(world.style.transform, 'translate(2.50000px, 1.25000px) scale(0.125)', 'four of each is 10px, 5px and 0.5');
    assert.equal(vp._hint(), 'transform');
    vp.zoom = 1;
    assert.equal(vp._hint(), 'opacity', 'held past here it would be stored at four times life');
    vp.zoom = 1 - 1e-9;
    assert.equal(vp._hint(), 'opacity', 'and a hair under too, once Chromium has rounded it');
    vp.pan = { x: 8e6, y: 0 };
    vp._place();
    assert.equal(world.style.zoom, '', 'further out than the browser can lay out four times over');
  } finally {
    globalThis.matchMedia = media;
    if (was) Object.defineProperty(globalThis, 'navigator', was); else delete globalThis.navigator;
  }
});

test('past 100% on a phone an animation holds the raster, and stops with the fingers', () => {
  const frames = [], raf = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = fn => frames.push(fn);
  try {
    const el = { ...element(800, 600), animate: () => ({ playState: 'idle', play() { this.playState = 'running'; }, pause() { this.playState = 'paused'; } }) };
    const vp = new Viewport(el, { ...element(800, 600), style: style() });
    const drawn = () => { while (frames.length) frames.shift()(); };
    vp._large = 4;
    vp.zoom = 3;
    vp._pin();
    assert.equal(vp._holder.playState, 'running');
    vp.zoom = 1.9;
    vp._pin();
    assert.equal(vp._holder.playState, 'paused', 'let go to be drawn at the zoom it has reached');
    drawn();
    assert.equal(vp._holder.playState, 'running');
    vp.zoom = 0.9;
    vp._pin();
    assert.equal(vp._holder.playState, 'paused', 'the hint holds it from here');
    drawn();
    vp.zoom = 2;
    vp._pin();
    drawn();
    assert.equal(vp._holder.playState, 'running');
    vp._unpin();
    drawn();
    assert.equal(vp._holder.playState, 'paused', 'or the phone draws a still board 120 times a second');
  } finally {
    globalThis.requestAnimationFrame = raf;
  }
});

test('Mobile masthead title preserves a trailing space while it is edited', async () => {
  // editInline() (util.ts) sanitises textContent: innerText drops the trailing
  // space a second word needs.
  const [mod, util] = await Promise.all([
    readFile(new URL('../web/assets/js/ui/board-title.ts', import.meta.url), 'utf8'),
    readFile(new URL('../web/assets/js/util.ts', import.meta.url), 'utf8'),
  ]);
  assert.match(mod, /clean: cleanBoardTitleDraft/);
  assert.match(util, /clean!\(field\.textContent/);
  assert.doesNotMatch(util, /clean!?\(field\.innerText/);
});

// The header panel's ids are held by element-ids.test.js.
test('the header pen hides on the Playlist lens', () => {
  assert.match(appCss(),
    /\[data-feed-lens="playlist"\]\s*#mobile-header-edit-btn\s*\{\s*display:\s*none/);
});

test('a strip covered at the foot lifts what is framed above it', () => {
  const vp = new Viewport(element(1000, 800), element());
  vp.fit([{ x: 0, y: 0, w: 100, h: 100 }], 100, 0, 1, 200);
  assertNear(vp.toScreen(0, 0).y, 300, 'the middle of the 600 left over the strip');
});

test('Mobile viewport permits vertical movement only', () => {
  const vp = new Viewport(element(), element());
  vp.setBoardMode('mobile', 384, 384, -1216);
  const fixedZoom = vp.zoom;

  vp.panByScreen(80, -120);
  assert.equal(vp.pan.x, 0);
  assert.notEqual(vp.pan.y, 0);
  vp.zoomAt(100, 100, 2);
  assert.equal(vp.zoom, fixedZoom);
  vp.setView({ x: 900, y: -100 }, 10);
  assert.equal(vp.pan.x, 0);
  assert.equal(vp.pan.y, -100);
  assert.equal(vp.zoom, fixedZoom);
});

test('fitting Mobile returns to the top without fitting the whole height', () => {
  const vp = new Viewport(element(), element());
  vp.setBoardMode('mobile', 384, 384, -1216);
  vp.fit([
    { x: 0, y: -100, w: 200, h: 200 },
    { x: 0, y: -2000, w: 200, h: 200 },
  ], 80);

  assert.equal(vp.pan.x, 0);
  assertNear(vp.toScreen(0, 384).y, topEdgeY());
});

test('Mobile viewport has side gutters and finite vertical bounds', () => {
  const vp = new Viewport(element(), element());
  vp.setBoardMode('mobile', 384, 384, -1216);
  vp.fit([]);
  assertNear(vp.toScreen(0, 384).y, topEdgeY(), 'it comes to rest at the top');

  assert.equal(vp.toScreen(-192, 0).x, 16);
  assert.equal(vp.toScreen(192, 0).x, 344);
  vp.panByScreen(0, 100000);
  assertNear(vp.toScreen(0, 384).y, topEdgeY(),
    'the board cannot scroll past its top edge');
  vp.panByScreen(0, -100000);
  assert.equal(vp.toScreen(0, -1216).y, 688,
    'the board cannot scroll past its bottom edge');
});

// The rubber band.
test('a held Mobile board follows past its edge, by less and less', () => {
  const vp = new Viewport(element(), element());
  vp.setBoardMode('mobile', 384, 384, -1216);
  vp.fit([]);
  const top = vp.pan.y;

  vp.dragging = true;
  vp.panByScreen(0, 100);
  const first = vp.pan.y - top;
  assert.ok(first > 0, 'the board follows the finger past its own edge');
  assert.ok(first < 100 / vp.zoom, 'and follows it by less than the finger moved');

  vp.panByScreen(0, 100);
  const second = vp.pan.y - top - first;
  assert.ok(second > 0, 'it never stops following');
  assert.ok(second < first, 'and each hundred pixels buys less than the last');

  vp.dragging = false;
});

test('the resistance is measured from the finger, not from its own last answer', () => {
  const one = new Viewport(element(), element());
  one.setBoardMode('mobile', 384, 384, -1216);
  one.fit([]);
  one.dragging = true;
  one.panByScreen(0, 200);

  const two = new Viewport(element(), element());
  two.setBoardMode('mobile', 384, 384, -1216);
  two.fit([]);
  two.dragging = true;
  for (let i = 0; i < 20; i++) two.panByScreen(0, 10);

  assertNear(two.pan.y, one.pan.y,
    'the same drag in twenty steps and in one must land in the same place - '
    + 'damping an already damped value compounds');
  one.dragging = false;
  two.dragging = false;
});

test('nothing but a finger gets the soft edge', () => {
  const vp = new Viewport(element(), element());
  vp.setBoardMode('mobile', 384, 384, -1216);
  vp.fit([]);
  const top = vp.pan.y;
  // Wheel, trackpad and keys come through here too.
  vp.panByScreen(0, 100);
  assert.equal(vp.pan.y, top, 'the hard clamp is still the default');
});

test('letting go past the edge brings the board back', () => {
  const vp = new Viewport(element(), element());
  vp.setBoardMode('mobile', 384, 384, -1216);
  vp.fit([]);
  const top = vp.pan.y;
  vp.dragging = true;
  vp.panByScreen(0, 300);
  assert.ok(vp.pan.y > top);

  // One late frame: the curve must have arrived (SETTLE_EPS).
  const rAF = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = cb => { cb(performance.now() + 2000); return 1; };
  try {
    vp.dragging = false;
  } finally {
    globalThis.requestAnimationFrame = rAF;
  }
  assert.equal(vp.pan.y, top, 'and it settles on the edge itself, not near it');
});

test('a press that is no pan does not leave the board past its edge', () => {
  const vp = new Viewport(element(), element());
  vp.setBoardMode('mobile', 384, 384, -1216);
  vp.fit([]);
  const top = vp.pan.y;
  vp.dragging = true;
  vp.panByScreen(0, 300);
  vp.dragging = false;   // the settle starts; the stub rAF never runs it
  assert.ok(vp.pan.y > top);

  // A tap mid-settle: the board must still come home.
  const rAF = globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame = cb => { cb(performance.now() + 2000); return 1; };
  try {
    vp.onPress();
  } finally {
    globalThis.requestAnimationFrame = rAF;
  }
  assert.equal(vp.pan.y, top);
});

test('a finger taking hold stops the settle a press let run', () => {
  const vp = new Viewport(element(), element());
  vp.setBoardMode('mobile', 384, 384, -1216);
  vp.fit([]);
  vp.dragging = true;
  vp.panByScreen(0, 300);
  vp.dragging = false;
  vp.onPress();
  assert.notEqual(vp._anim, null, 'the settle runs on after the press');
  vp.dragging = true;
  assert.equal(vp._anim, null, 'and a pan that begins takes the board from it');
  vp.dragging = false;
});

test('the Mobile masthead keeps a 3:2 ratio with the board, above its top edge', () => {
  assert.equal(mobileHeaderHeight(330), 220);

  const vp = new Viewport(element(), element());
  vp.setBoardMode('mobile', 384, 384, -1216);
  vp.fit([]);
  assert.equal(vp.mobileScreenRect().width, 328);
  assertNear(vp.mobileHeaderPx(), 328 / (3 / 2));
  assertNear(vp.mobileScreenRect().width / vp.mobileHeaderPx(), 3 / 2);
  // The band stands on the top edge: its top is the viewport's head, a pad
  // down, and the board begins where it ends.
  assertNear(vp.toScreen(0, 384).y - vp.mobileHeaderPx(), 32);

  const shortVp = new Viewport(element(360, 300), element(360, 300));
  shortVp.setBoardMode('mobile', 384, 384, -1216);
  assert.equal(shortVp.mobileHeaderPx(), vp.mobileHeaderPx(),
    'screen height does not change the masthead');

  vp.setBoardMode('desktop');
  assert.equal(vp.mobileHeaderPx(), 0, 'Desktop has no masthead to make room for');
});

test('Mobile viewport follows a changing content bottom', () => {
  const vp = new Viewport(element(), element());
  vp.setBoardMode('mobile', 384, 384, -2400);
  vp.panByScreen(0, -100000);
  assert.equal(vp.toScreen(0, -2400).y, 688);

  vp.setMobileBounds(384, 384, -1216);
  assert.equal(vp.toScreen(0, -1216).y, 688,
    'shrinking content pulls an out-of-range view back to the new bottom');
});

test('Mobile suppresses Desktop spatial guides without changing their settings', () => {
  // The web is off by default, so ask for it.
  const settings = { axes: true };
  setSetting('web', true);
  assert.equal(axesVisible(settings, 'mobile'), false);
  assert.equal(webVisible('mobile'), false);
  assert.equal(settings.axes, true);
  assert.equal(axesVisible(settings, 'desktop'), true);
  assert.equal(webVisible('desktop'), true);
});

test('Mobile board mode hides the ruler and zoom controls at every screen width', async () => {
  const css = appCss();
  const rule = /:root\[data-board-mode="mobile"\] #zoom-ctl,\s*:root\[data-board-mode="mobile"\] #scale-bar \{\s*display:\s*none;\s*\}/;
  const match = css.match(rule);
  assert.ok(match, 'visibility follows the selected board mode');
  assert.ok(css.indexOf(match[0]) < css.indexOf('@media (max-width: 700px)'),
    'the rule is not limited to a phone-sized viewport');
});

test('the Playlist lens shows the player and hides the canvas, outside any width query', async () => {
  // Keyed on data-feed-lens above every @media block, or a wide tablet gets the
  // canvas. #viewport hides on the mode, not the lens.
  const css = await readFile(
    new URL('../web/assets/css/mobile.css', import.meta.url), 'utf8');
  const show = css.match(/:root\[data-board-mode="mobile"\]\[data-feed-lens="playlist"\] #mobile-playlist \{\s*display:\s*block;\s*\}/);
  // visibility, not display: display:none would collapse the fixed viewport to a
  // zero rect and a fit() on the way back to the canvas would clamp to MIN_ZOOM.
  const hide = css.match(/:root\[data-board-mode="mobile"\] #viewport \{\s*visibility:\s*hidden;\s*\}/);
  assert.ok(show, 'the playlist appears under the Playlist lens');
  assert.ok(hide, 'and the world-space canvas is hidden under it');
  // '@media (' not '@media', so a comment mentioning the word does not
  // count as the first query.
  const firstMedia = css.indexOf('@media (');
  assert.ok(css.indexOf(show[0]) < firstMedia && css.indexOf(hide[0]) < firstMedia,
    'the switch sits above every media query in mobile.css');
});

test('Fit and recenter centre in the room an open sidebar leaves', () => {
  const vp = new Viewport(element(1000, 600), element(1000, 600));
  vp.setCover(() => 300);
  vp.recenter();
  assertNear(vp.toScreen(0, 0).x, 650, 'the origin lands between the panel and the right edge');
  // 700px of room less 80px a side frames 540 units at 1:1.
  vp.fit([{ x: 500, y: 0, w: 540, h: 100 }], 80);
  assertNear(vp.zoom, 1);
  assertNear(vp.toScreen(500, 0).x, 650);
  vp.setCover(() => 0);
  vp.recenter();
  assertNear(vp.toScreen(0, 0).x, 500, 'with the panel closed the room is the window');
});

test('the feed surface is a sibling of #viewport, never a child of it', async () => {
  // Nested, the feed would take the invalidation canvas/mobile-frame.ts avoids.
  const html = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
  const viewportClose = html.indexOf('<aside id="sidebar"');
  const feedAt = html.indexOf('id="mobile-feed"');
  assert.ok(feedAt > -1, 'the feed surface is in the markup');
  assert.ok(feedAt < viewportClose, 'and it stands before the sidebar, after #viewport');

  const viewportOpen = html.indexOf('<div id="viewport">');
  const worldClose = html.indexOf('<div id="marquee" hidden></div>');
  // Found before ordered: -1 would pass the chain below.
  assert.ok(viewportOpen > -1, 'no <div id="viewport"> in the markup');
  assert.ok(worldClose > -1, 'no #marquee - the end of the viewport block has moved');
  assert.ok(viewportOpen < worldClose && worldClose < feedAt,
    'the feed div comes after the viewport block closes');
});
