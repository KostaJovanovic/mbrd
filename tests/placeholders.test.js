// What stands for the cards a pinch out has not built (canvas/placeholders.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Viewport } from '../web/assets/js/canvas/viewport.ts';
import { cutTiny, hidePlaceholders, placePlaceholders, showPlaceholders } from '../web/assets/js/canvas/placeholders.ts';
import { board } from '../web/assets/js/state.ts';
import { putAsset } from '../web/assets/js/storage/assets.ts';

/** The module makes one canvas and keeps it, so both tests share it. */
let ctx;
const canvas = { style: {}, setAttribute() {}, getContext: () => ctx };

test('a rectangle stays where its card goes as the zoom falls, on one drawing until the view outgrows it', () => {
  let at;
  ctx = { setTransform(...m) { at = m; }, fillRect() {} };
  // The view's own arithmetic, without the page its constructor measures.
  const vp = Object.assign(Object.create(Viewport.prototype), {
    pan: { x: 0, y: 0 }, zoom: 1, width: 800, height: 600, world: { before() {} },
  });
  const was = [globalThis.document, globalThis.getComputedStyle];
  globalThis.document = { createElement: () => canvas };
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '#ccc' });
  try {
    const card = { id: 'a', type: 'note', x: 700, y: -400, w: 200, h: 100, rot: 0 };
    let drawn = 0;
    const show = zoom => {
      vp.zoom = zoom;
      showPlaceholders(vp, () => { drawn++; return [card]; });
      placePlaceholders(vp);
      const [x, y] = canvas.style.translate.split(' ').map(parseFloat), scale = +canvas.style.scale;
      const want = vp.toScreen(card.x, card.y);
      assert.ok(Math.hypot(x + at[4] * scale - want.x, y + at[5] * scale - want.y) < 0.01, `at ${zoom}`);
      assert.ok(Math.abs(at[0] * scale - zoom) < 1e-9, 'and as large');
    };
    show(1);
    show(0.6);
    assert.equal(drawn, 1);
    show(0.4);
    assert.equal(drawn, 2);
    hidePlaceholders();
    assert.equal(canvas.hidden, true);
    show(0.4);
    assert.equal(drawn, 3, 'the next pinch draws its own');
  } finally {
    hidePlaceholders();
    [globalThis.document, globalThis.getComputedStyle] = was;
  }
});

test('a photo stands as its small copy, cropped, turned and mirrored as its card shows it', async () => {
  // A canvas that keeps the matrix and says where a drawn picture's corner lands.
  let m, landed;
  const by = (a, b, c, d, e, f) => {
    const [A, B, C, D, E, F] = m;
    m = [A * a + C * b, B * a + D * b, A * c + C * d, B * c + D * d, A * e + C * f + E, B * e + D * f + F];
  };
  ctx = {
    setTransform(...n) { m = n; }, translate(x, y) { by(1, 0, 0, 1, x, y); }, scale(x, y) { by(x, 0, 0, y, 0, 0); },
    rotate(a) { by(Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0); }, fillRect() { landed = null; },
    drawImage(_pic, sx, sy, sw, sh, x, y) { landed = { from: [sx, sy, sw, sh], to: [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]] }; },
  };
  const was = [globalThis.document, globalThis.getComputedStyle, globalThis.createImageBitmap, board.items];
  globalThis.document = { createElement: () => canvas, documentElement: { dataset: {} } };
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '#ccc' });
  globalThis.createImageBitmap = async () => ({ width: 16, height: 8 });
  const hash = 'a'.repeat(64);
  putAsset(hash, new Blob(['x'], { type: 'image/webp' }));
  const show = async (meta, w, h) => {
    const card = { id: 'p', type: 'image', x: 0, y: 0, w, h, rot: 0, meta: { thumb: hash, ...meta } };
    board.items = [card];
    await cutTiny();
    hidePlaceholders();
    const vp = Object.assign(Object.create(Viewport.prototype), {
      pan: { x: 0, y: 0 }, zoom: 2, width: 800, height: 600, world: { before() {} },
    });
    showPlaceholders(vp, () => [card]);
    // One pixel to a unit, the card's centre at the middle of the canvas.
    return landed && { from: landed.from, to: landed.to.map((v, i) => Math.round(v - [400, 300][i])) };
  };
  try {
    assert.deepEqual(await show({}, 160, 80), { from: [0, 0, 16, 8], to: [-80, -40] });
    assert.deepEqual((await show({}, 80, 80)).from, [4, 0, 8, 8], 'the middle of it, where the card is narrower');
    const right = { x: 0.5, y: 0, w: 0.5, h: 1 };
    assert.deepEqual(await show({ crop: right }, 80, 80), { from: [8, 0, 8, 8], to: [-40, -40] });
    // A quarter turn takes the top left corner to the top right, and a mirror brings it back.
    assert.deepEqual(await show({ rotate: 90 }, 80, 160), { from: [0, 0, 16, 8], to: [40, -80] });
    assert.deepEqual((await show({ rotate: 90, flip: { x: true } }, 80, 160)).to, [-40, -80]);
    assert.equal(await show({ matte: true }, 160, 80), null, 'a cut-out stays a rectangle');
  } finally {
    hidePlaceholders();
    [globalThis.document, globalThis.getComputedStyle, globalThis.createImageBitmap, board.items] = was;
  }
});
