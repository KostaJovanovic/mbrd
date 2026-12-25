// The rectangles standing for cards a pinch out has not built (canvas/placeholders.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Viewport } from '../web/assets/js/canvas/viewport.ts';
import { hidePlaceholders, placePlaceholders, showPlaceholders } from '../web/assets/js/canvas/placeholders.ts';

test('a rectangle stays where its card goes as the zoom falls, on one drawing until the view outgrows it', () => {
  let at;
  const canvas = { style: {}, setAttribute() {}, getContext: () => ({ setTransform(...m) { at = m; }, fillRect() {} }) };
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
