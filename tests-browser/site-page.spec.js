// The patch notes and the privacy page over the board: the board is never loaded
// again on the way back, whichever way back is taken.

import { test, expect } from './harness.js';

const mark = page => page.evaluate(() => { window.__sameLoad = true; });
const same = page => page.evaluate(() => window.__sameLoad === true && !document.getElementById('splash'));

for (const [name, title] of [['patch', 'Patch notes'], ['privacy', 'Privacy']]) {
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
