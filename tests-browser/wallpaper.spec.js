// The wallpaper chooser from the keyboard: arrows choose the pictures, the board
// under it keeps its view, and the arrows are the board's again once it is shut.

import { test, expect } from './harness.js';

const chosen = page => page.evaluate(() => window.mbrd.board.wallpaper.piece);
const pan = page => page.evaluate(() => ({ ...window.mbrd.vp.pan }));

test('arrows choose in the wallpaper chooser', async ({ app }) => {
  await app.evaluate(() => window.mbrd.cmds.wallpaperChoose());
  await expect(app.locator('#wallpaper-picker.is-up')).toBeVisible();
  const tiles = app.locator('#wallpaper-picker .wp-grid button');
  const names = await tiles.evaluateAll(all => all.map(t => t.dataset.piece));
  const row = await tiles.evaluateAll(all => all.filter(t => t.offsetTop === all[0].offsetTop).length);
  await app.waitForTimeout(900); // the view's own way out, before it is held still
  const before = await pan(app);

  await app.keyboard.press('ArrowLeft'); // nothing before the first
  expect(await chosen(app)).toBeNull();
  await app.keyboard.press('ArrowRight');
  expect(await chosen(app)).toBe(names[1]);
  await app.keyboard.press('ArrowDown');
  expect(await chosen(app)).toBe(names[1 + row]);
  await app.keyboard.press('ArrowDown');
  await app.keyboard.press('ArrowDown');
  const at = tiles.nth(1 + 3 * row);
  await expect(at).toHaveAttribute('aria-pressed', 'true');
  await expect(at).toBeFocused();
  await expect(at).toBeInViewport({ ratio: 0.99 }); // scrolled to
  await app.keyboard.press('ArrowUp');
  await app.keyboard.press('ArrowLeft');
  expect(await chosen(app)).toBe(names[2 * row]);

  // Still so after a press on the empty board took the focus.
  await app.evaluate(() => document.activeElement?.blur());
  await app.keyboard.press('ArrowRight');
  expect(await chosen(app)).toBe(names[2 * row + 1]);
  expect(await pan(app)).toEqual(before);

  await app.keyboard.press('Escape');
  await expect(app.locator('#wallpaper-picker')).toBeHidden();
  await app.keyboard.press('ArrowRight');
  expect(await chosen(app)).toBe(names[2 * row + 1]);
});
