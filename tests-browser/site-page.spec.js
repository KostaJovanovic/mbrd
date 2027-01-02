// The patch notes and the privacy page over the board: the board is never loaded
// again on the way back, whichever way back is taken.

import { test, expect } from './harness.js';

const mark = page => page.evaluate(() => { window.__sameLoad = true; });
const same = page => page.evaluate(() => window.__sameLoad === true && !document.getElementById('splash'));

test('Back works before the page has all of its fonts', async ({ app }) => {
  await app.route('**/*.woff2', () => {}); // never answered, so the frame never says it has loaded
  await mark(app);
  await app.evaluate(() => document.querySelector('.side-foot a[href="patch"]').click());
  await app.frameLocator('#site-page iframe').locator('.pn-row[href="/"]').click();
  await expect(app.locator('#site-page')).toHaveCount(0);
  expect(await same(app)).toBe(true);
});

test('an address opens the month its release is folded in', async ({ app }) => {
  await app.goto('/patch#r-the-viewer');
  await expect(app.locator('.pn-month details:has(#r-the-viewer)')).toHaveAttribute('open');
  await expect(app.locator('#r-the-viewer')).toBeInViewport();
});

for (const [name, title] of [['patch', 'Patch notes'], ['privacy', 'Privacy']]) {
  test(`${name}: flowers and paper texture at Full only`, async ({ app }) => {
    for (const [level, shown] of [['light', false], ['balanced', false], ['full', true]]) {
      await app.evaluate(level => localStorage.setItem('mbrd.quality', JSON.stringify({ level, over: {} })), level);
      await app.goto(`/${name}`);
      await expect(app.locator('.pn-grain')).toBeVisible({ visible: shown });
      // Full is not asked: a browser that cannot read AVIF lays none there either.
      if (!shown) await expect(app.locator('.pn-drift > div')).toHaveCount(0);
    }
  });

  test(`${name}: every way back keeps the board`, async ({ app }) => {
    await mark(app);
    const box = app.locator('#site-page'), page = app.frameLocator('#site-page iframe');
    const at = app.url();
    const open = async () => {
      await app.evaluate(name => document.querySelector(`.side-foot a[href="${name}"]`).click(), name);
      await expect(page.locator('h1')).toHaveText(title);
      await expect.poll(() => app.evaluate(() => document.activeElement?.tagName)).toBe('IFRAME');
    };
    const backs = [
      () => page.locator('.pn-row[href="/"]').click(),
      () => app.keyboard.press('Escape'),
      () => app.goBack(),
    ];
    for (const back of backs) {
      await open();
      await back();
      await expect(box).toHaveCount(0);
      // The entry its own Back used is gone too, before the next one opens.
      await expect.poll(() => app.evaluate(() => history.state?.mbrdPage ?? null)).toBe(null);
      expect(await same(app), 'the board was not loaded again').toBe(true);
      expect(app.url()).toBe(at);
    }
  });
}
