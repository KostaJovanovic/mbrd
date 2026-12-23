// The wallpaper chooser: arrows choose the pictures while the board under it
// keeps its view, and pictures of one's own become numbered wallpapers. Nothing
// moves once the pictures are in.

import { Buffer } from 'node:buffer';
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

/** Pictures of one shape on a plain ground, which the model can cut out, as files to upload. */
const pictures = (page, n) => page.evaluate(async n => {
  const out = [];
  for (let i = 0; i < n; i++) {
    const c = Object.assign(document.createElement('canvas'), { width: 400, height: 400 });
    const g = c.getContext('2d');
    g.fillStyle = '#eee'; g.fillRect(0, 0, 400, 400);
    g.fillStyle = ['#c03020', '#2050a0', '#208040'][i % 3]; g.beginPath(); g.ellipse(200, 200, 90 + i * 12, 130, 0, 0, 7); g.fill();
    out.push(c.toDataURL('image/png').split(',')[1]);
  }
  return out;
}, n).then(all => all.map((b64, i) => ({ name: `p${i}.png`, mimeType: 'image/png', buffer: Buffer.from(b64, 'base64') })));

async function upload(app, files) {
  const [chooser] = await Promise.all([app.waitForEvent('filechooser'), app.locator('#wallpaper-picker .wp-add').click()]);
  await chooser.setFiles(files);
}
const customs = page => page.evaluate(() => window.mbrd.board.wallpaper.customs.map(c => [c.n, c.parts.length]));

test('uploads become Custom 1, add to it, and start Custom 2 from another', async ({ app }) => {
  test.setTimeout(120_000);
  const [one, two, three] = await pictures(app, 3);
  await app.evaluate(() => window.mbrd.cmds.wallpaperChoose());
  await upload(app, [one]);
  await expect.poll(() => customs(app), { timeout: 60_000 }).toEqual([[1, 1]]);
  await expect(app.getByRole('dialog')).toHaveCount(0); // nothing is asked
  expect(await chosen(app)).toBe('custom-1');
  await expect(app.locator('#wallpaper-picker .wp-custom')).toHaveText(['Custom 1']);
  await expect(app.locator('#wallpaper .wp-side:not(.is-leaving) .wp-photo')).toHaveCount(2);

  await upload(app, [two]);
  await expect.poll(() => customs(app), { timeout: 60_000 }).toEqual([[1, 2]]);
  await app.locator('#wallpaper-picker .wp-grid button').nth(3).click();
  await upload(app, [three]);
  await expect.poll(() => customs(app), { timeout: 60_000 }).toEqual([[1, 2], [2, 1]]);
  expect(await chosen(app)).toBe('custom-2');

  await app.evaluate(() => window.mbrd.cmds.undo());
  expect(await customs(app)).toEqual([[1, 2]]);
  await app.evaluate(() => { document.querySelector('#wallpaper-picker [data-piece="custom-1"]').click(); window.mbrd.cmds.wallpaperRemove(); });
  expect(await customs(app)).toEqual([]);
  expect(await chosen(app)).toBeNull();
});

test('the wallpaper is still once it is in', async ({ app }) => {
  await app.evaluate(() => { document.documentElement.dataset.quality = 'full'; window.mbrd.cmds.wallpaperChoose(); });
  await app.locator('#wallpaper-picker .wp-grid button').nth(5).click();
  await expect(app.locator('#wallpaper .wp-piece').first()).toBeAttached();
  await app.waitForTimeout(3500);
  const at = () => app.evaluate(() => [...document.querySelectorAll('#wallpaper img')].map(i => { const r = i.getBoundingClientRect(); return [r.x, r.y, r.width]; }));
  const before = await at();
  expect(before.length).toBeGreaterThan(0);
  await app.waitForTimeout(1500);
  expect(await at()).toEqual(before);
  expect(await app.evaluate(() => document.getElementById('wallpaper').getAnimations({ subtree: true }).length)).toBe(0);
});
