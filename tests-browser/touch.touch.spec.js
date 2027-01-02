// Touch on an emulated phone (the `touch` project): pan, tap-then-drag and
// pinch. Touch events go through CDP, since Playwright's touchscreen only taps.

import { test, expect, sticker, item, view, toClient, frames } from './harness.js';

/** A CDP touch driver: each call takes a list of points, one per finger down. */
async function fingers(page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, points) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: points.map((p, id) => ({ x: p.x, y: p.y, id })),
  });
  return {
    start: points => send('touchStart', points),
    end: () => send('touchEnd', []),
    /** Glide every finger from `from` to `to` in `steps`. */
    async glide(from, to, steps = 10) {
      for (let k = 1; k <= steps; k++) {
        await send('touchMove', from.map((p, i) => ({
          x: p.x + (to[i].x - p.x) * k / steps, y: p.y + (to[i].y - p.y) * k / steps })));
        await frames(page, 1);
      }
    },
  };
}

test('a phone opens on the canvas', async ({ app }) => {
  expect(await app.evaluate(() => window.mbrd.board.layoutMode)).toBe('desktop');
});

test('a phone has a wallpaper at Full only', async ({ app }) => {
  const pieces = app.locator('#wallpaper .wp-side:not(.is-leaving) .wp-photo');
  const level = n => app.locator('#opt-quality').evaluate((el, n) => {
    el.value = n;
    for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }));
  }, String(n));
  await level(2);
  await app.locator('#opt-wallpaper').evaluate(el => el.click()); // off on a new board
  await expect(pieces.first()).toBeAttached();
  for (const n of [1, 0]) {
    await level(n);
    await expect(app.locator('#wallpaper .wp-photo')).toHaveCount(0);
    await expect(app.locator('label:has(#opt-wallpaper)')).toHaveAttribute('hidden');
    await level(2);
    await expect(pieces.first()).toBeAttached();
    await expect(app.locator('label:has(#opt-wallpaper)')).not.toHaveAttribute('hidden');
  }
});

test('a finger going sideways changes the sidebar\'s tab, and stops at both ends', async ({ app }) => {
  await app.locator('#menu-btn').click();
  await expect(app.locator('#sidebar')).toHaveCSS('opacity', '1');
  const touch = await fingers(app);
  const open = app.locator('#sidebar .side-tab.is-on');
  const swipe = async (from, dx, dy = 0) => {
    await touch.start([from]);
    await touch.glide([from], [{ x: from.x + dx, y: from.y + dy }]);
    await touch.end();
    await expect(app.locator('#sidebar .is-swiping')).toHaveCount(0);
  };
  // From the middle of a row that is a button: a swipe never presses it.
  const row = await app.locator('#panel-board [data-cmd="library"]').boundingBox();
  const at = { x: row.x + row.width / 2, y: row.y + row.height / 2 };
  await swipe(at, 120);
  await expect(open).toHaveText('Board');
  await swipe(at, -30, 200);
  await expect(open).toHaveText('Board');
  await swipe(at, -120);
  await expect(open).toHaveText('Look');

  const whimsy = app.locator('#opt-whimsy');
  const was = await whimsy.inputValue();
  const bar = await whimsy.boundingBox();
  await swipe({ x: bar.x + bar.width / 2, y: bar.y + bar.height / 2 }, was === '0' ? 120 : -120);
  await expect(open).toHaveText('Look');
  expect(await whimsy.inputValue()).not.toBe(was);

  const tabs = await app.locator('#tab-look').boundingBox();
  const strip = { x: tabs.x + tabs.width / 2, y: tabs.y + tabs.height / 2 };
  for (const [dx, name] of [[-120, 'Settings'], [-120, 'Settings'], [120, 'Look'], [120, 'Board'], [120, 'Board']]) {
    await swipe(strip, dx);
    await expect(open).toHaveText(name);
  }
  await expect(app.locator('dialog[open]')).toHaveCount(0);
  await expect(app.locator('#sidebar .side-panel:visible')).toHaveCount(1);
});

test('a finger on a sticker takes the sticker, and its star only after a tap', async ({ app }) => {
  const placed = () => app.evaluate(() => window.mbrd.board.items.filter(i => i.type === 'sticker').length);
  const middle = async node => {
    const b = await node.boundingBox();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };
  const show = async () => {
    await app.evaluate(() => { void window.mbrd.cmds.stickers(); });
    await app.waitForFunction(() => document.querySelector('.sticker-window.is-open')?.getAnimations().length === 0);
  };
  const touch = await fingers(app);
  const tile = app.locator('[aria-label="Flags & pins"] .sticker-tile').nth(1);
  await show();
  const from = await middle(tile);
  await touch.start([from]);
  await touch.glide([from], [{ x: 200, y: 110 }]);
  await touch.end();
  await expect.poll(placed).toBe(1);

  await expect(app.locator('.sticker-window')).toHaveCount(0);
  await show();
  const at = await middle(tile);
  await app.touchscreen.tap(at.x, at.y);
  await expect(tile).toHaveClass(/is-armed/);
  await expect(app.locator('.sticker-tile.is-favourite')).toHaveCount(0);
  const star = await middle(tile.locator('.sticker-fav'));
  await app.touchscreen.tap(star.x, star.y);
  await expect(app.locator('.sticker-tile.is-favourite')).toHaveCount(1);
  await expect(app.locator('html')).not.toHaveClass(/sticker-arming/);
});

test.describe('the canvas on a phone', () => {
  test.beforeEach(async ({ app }) => {
    await app.evaluate(() => window.mbrd.cmds.setBoardMode('desktop'));
    await app.waitForFunction(() => window.mbrd.board.layoutMode === 'desktop');
    await frames(app);
  });

  test('one finger on empty board pans', async ({ app }) => {
    // A card, so the hint cards leave: their buttons take a press.
    await sticker(app, 0, 0);
    const touch = await fingers(app);
    const before = await view(app);
    const from = { x: 200, y: 600 };
    await touch.start([from]);
    await touch.glide([from], [{ x: 260, y: 500 }]);
    await touch.end();
    await frames(app);
    const after = await view(app);
    expect(after.x).not.toBeCloseTo(before.x, 0);
    expect(after.y).not.toBeCloseTo(before.y, 0);
  });

  test('a card moves under a finger once it has been tapped', async ({ app }) => {
    const id = await sticker(app, 0, -100);
    const at = await toClient(app, 0, -100);
    await app.touchscreen.tap(at.x, at.y);
    await frames(app);
    const touch = await fingers(app);
    await touch.start([at]);
    await touch.glide([at], [{ x: at.x + 60, y: at.y + 40 }]);
    await touch.end();
    await frames(app);
    const moved = await item(app, id);
    expect(moved.x).toBeGreaterThan(10);
  });

  test('two fingers pinch to zoom', async ({ app }) => {
    const touch = await fingers(app);
    const before = await view(app);
    const a = { x: 150, y: 450 };
    const b = { x: 240, y: 450 };
    await touch.start([a, b]);
    await touch.glide([a, b], [{ x: 90, y: 450 }, { x: 300, y: 450 }]);
    await touch.end();
    await app.waitForTimeout(400);
    expect((await view(app)).zoom).toBeGreaterThan(before.zoom * 1.3);
  });

  test('a finger lifted and put back mid-pinch does not throw the view', async ({ app }) => {
    // Synthetic pointer events: CDP cannot lift one finger of two (a shorter
    // point list releases nothing, and a known id only moves).
    const finger = (type, id, x, y) => app.evaluate(([type, id, x, y]) => {
      document.elementFromPoint(x, y).dispatchEvent(new PointerEvent(type, {
        pointerId: id, pointerType: 'touch', isPrimary: id === 1, clientX: x, clientY: y,
        bubbles: true, cancelable: true, composed: true, button: 0, buttons: type === 'pointerup' ? 0 : 1,
      }));
    }, [type, id, x, y]);
    await finger('pointerdown', 1, 150, 450);
    await finger('pointerdown', 2, 240, 450);
    for (let k = 1; k <= 5; k++) await finger('pointermove', 2, 240 + k * 10, 450);
    await frames(app);
    const mid = await view(app);
    await finger('pointerup', 2, 290, 450);
    await finger('pointerdown', 3, 200, 480);
    await frames(app);
    const back = await view(app);
    // The second finger landing re-seats the pinch; nothing jumps.
    expect(Math.abs(back.zoom - mid.zoom) / mid.zoom).toBeLessThan(0.02);
    expect(Math.abs(back.x - mid.x) * back.zoom).toBeLessThan(2);
    // And the new pair pinches from there.
    await finger('pointermove', 3, 200, 560);
    await frames(app);
    expect((await view(app)).zoom).toBeGreaterThan(back.zoom);
    await finger('pointerup', 3, 200, 560);
    await finger('pointerup', 1, 150, 450);
  });
});
