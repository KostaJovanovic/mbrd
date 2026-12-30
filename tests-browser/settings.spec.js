// Every setting in the side panel applies: each checkbox, range and picker,
// worked by hand, changes what the app keeps (the board's settings, the
// stored preferences) or what the page draws (the root element's attributes
// and custom properties). A control that changes none of them does nothing.

import { test, expect, boot, sticker, frames } from './harness.js';

/** Everything a setting could reasonably write, as one comparable string. */
const state = page => page.evaluate(() => {
  const root = document.documentElement;
  const board = window.mbrd.board;
  return JSON.stringify({
    settings: board.settings,
    arrangement: board.arrangement,
    look: board.sharedAppearance,
    wallpaper: board.wallpaper,
    title: board.mobileHeader,
    mode: board.layoutMode,
    stored: Object.fromEntries(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)])),
    attrs: [...root.attributes].map(a => `${a.name}=${a.value}`).sort(),
    body: document.body.className,
  });
});

/** Which control a locator is, for the failure message. */
const nameOf = control => control.evaluate(el => el.id || el.getAttribute('aria-label')
  || el.closest('label, .row, [class*="row"]')?.textContent?.trim().slice(0, 60) || el.outerHTML.slice(0, 80));

async function openTab(page, tab) {
  const toggle = page.locator('#menu-btn');
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await page.locator(`#tab-${tab}`).click();
  const panel = page.locator(`#panel-${tab}`);
  await expect(panel).toBeVisible();
  // Every fold open, so the advanced rows are reachable too.
  for (const fold of await panel.locator('details:not([open]) > summary').all()) {
    if (await fold.isVisible()) await fold.click();
  }
  return panel;
}

test('a new board is Dynamic, in Neutral until it has three pictures', async ({ app }) => {
  const look = () => app.evaluate(() => {
    const { style, dataset } = document.documentElement;
    return [document.getElementById('opt-palette').dataset.value, style.getPropertyValue('--accent') ? 'pictures' : dataset.palette];
  });
  const pick = async name => {
    await app.locator('#opt-palette').click();
    await app.getByRole('menuitemcheckbox', { name }).or(app.getByRole('menuitemradio', { name })).click();
  };
  // A picture of one colour, dropped on the board.
  const drop = colour => app.evaluate(async colour => {
    const canvas = new OffscreenCanvas(64, 64), ctx = canvas.getContext('2d');
    ctx.fillStyle = colour;
    ctx.fillRect(0, 0, 64, 64);
    const data = new DataTransfer();
    data.items.add(new File([await canvas.convertToBlob()], `${colour}.png`, { type: 'image/png' }));
    document.getElementById('viewport').dispatchEvent(new DragEvent('drop', { dataTransfer: data, clientX: 640, clientY: 330, bubbles: true, cancelable: true }));
  }, colour);
  const pictures = () => app.evaluate(() => window.mbrd.board.items.filter(i => i.type === 'image').length);

  await openTab(app, 'look');
  expect(await look()).toEqual(['dynamic', 'neutral']);
  await pick('Papyrus');
  await expect.poll(look).toEqual(['papyrus', 'papyrus']);
  // No pictures to take colours from, so not Papyrus still.
  await pick('Dynamic');
  await expect.poll(look).toEqual(['dynamic', 'neutral']);
  await pick('Neutral');
  await expect.poll(look).toEqual(['neutral', 'neutral']);
  await pick('Dynamic');

  for (const [n, colour] of ['crimson', 'orange'].entries()) {
    await drop(colour);
    await expect.poll(pictures).toBe(n + 1);
  }
  expect(await look()).toEqual(['dynamic', 'neutral']);
  await drop('teal');
  await expect.poll(look).toEqual(['dynamic', 'pictures']);

  // Pictures still being read when another palette is picked do not colour that one.
  await app.evaluate(() => {
    const read = createImageBitmap;
    window.reads = 0;
    window.createImageBitmap = async (...given) => {
      await new Promise(resolve => { setTimeout(resolve, 700); });
      try { return await read(...given); } finally { window.reads++; }
    };
  });
  await pick('Neutral');
  await pick('Dynamic');
  await pick('Papyrus');
  await expect.poll(() => app.evaluate(() => window.reads)).toBe(3);
  await app.waitForTimeout(300);
  expect(await look()).toEqual(['papyrus', 'papyrus']);
});

test('an empty board that wears the last look used says so in the Look tab', async ({ app }) => {
  const rows = () => app.evaluate(() => ({
    face: document.querySelector('.ico[data-row="opt-whimsy"] use').getAttribute('href').split('#')[1],
    dark: document.getElementById('opt-dark').checked,
    wallpaper: document.getElementById('opt-wallpaper').checked,
  }));
  const softDark = { face: 'i-face-soft', dark: true, wallpaper: true };
  const panel = await openTab(app, 'look');
  await panel.locator('#opt-whimsy').focus();
  await app.keyboard.press('Home');
  await panel.locator('#opt-dark').click();
  await expect.poll(rows).toEqual(softDark);

  // Nothing on it, so it was not saved: the next start has a board with no look.
  await boot(app);
  expect(await app.evaluate(() => [document.documentElement.dataset.whimsy, window.mbrd.board.settings.appearance.whimsy ?? null])).toEqual(['0', null]);
  await openTab(app, 'look');
  expect(await rows()).toEqual(softDark);
  // The switch is the one of the level on screen.
  await panel.locator('#opt-wallpaper').click();
  await expect.poll(() => app.evaluate(() => window.mbrd.board.wallpaper.show)).toBe(false);
});

test('Ctrl+Z still undoes after a tick or a slider in the panel', async ({ app }) => {
  const panel = await openTab(app, 'look');
  const undone = async (id, use) => {
    const card = await sticker(app, 0, -150);
    const row = panel.locator(`#${id}`);
    await use(row);
    await expect(row).toBeFocused();
    // The setting may be a step of its own, before the card's.
    await expect.poll(async () => {
      await app.keyboard.press('Control+z');
      return app.evaluate(id => window.mbrd.board.items.some(i => i.id === id), card);
    }).toBe(false);
  };
  await undone('opt-grid', row => row.click());
  await undone('opt-whimsy', async row => {
    await row.focus();
    const was = await row.inputValue();
    await app.keyboard.press('ArrowLeft');
    expect(await row.inputValue(), 'the arrows stay the slider\'s').not.toBe(was);
  });
});

for (const tab of ['board', 'look', 'system']) {
  test(`every control on the ${tab} tab changes something`, async ({ app }) => {
    // A card on the board: some rows only show over a board with content.
    await sticker(app, 0, -150);
    const panel = await openTab(app, tab);
    const dead = [];
    let worked = 0;

    for (const box of await panel.locator('input[type="checkbox"]').all()) {
      if (!(await box.isVisible()) || !(await box.isEnabled())) continue;
      const before = await state(app);
      await box.click();
      await frames(app);
      if ((await state(app)) === before) dead.push(`checkbox ${await nameOf(box)}`);
      else worked++;
      // Put back, so the next control starts from the defaults.
      if (await box.isVisible() && await box.isEnabled()) await box.click();
      await frames(app);
    }

    for (const range of await panel.locator('input[type="range"]').all()) {
      if (!(await range.isVisible()) || !(await range.isEnabled())) continue;
      const before = await state(app);
      const { min, max, value } = await range.evaluate(r => ({ min: r.min, max: r.max, value: r.value }));
      await range.focus();
      await app.keyboard.press(value === max ? 'Home' : 'End');
      await frames(app);
      if ((await state(app)) === before) dead.push(`range ${await nameOf(range)} (${min}..${max} from ${value})`);
      else worked++;
    }

    // Pickers: a button with no command that opens ui/menu.ts's panel; pick a
    // row not checked. Found by what a press does, since they carry no
    // aria-haspopup to find them by.
    const menu = app.locator('#ctx-menu[role="menu"]');
    for (const picker of await panel.locator('button:not([data-cmd])').all()) {
      if (!(await picker.isVisible()) || !(await picker.isEnabled())) continue;
      const before = await state(app);
      await picker.click();
      if (!(await menu.isVisible({ timeout: 1000 }).catch(() => false))) {
        await app.waitForTimeout(300);
        if (!(await menu.isVisible())) {
          await app.keyboard.press('Escape');
          await openTab(app, tab);
          continue;
        }
      }
      const other = menu.locator('[role="menuitemcheckbox"][aria-checked="false"], [role="menuitemradio"][aria-checked="false"]');
      if (!(await other.count())) { await app.keyboard.press('Escape'); continue; }
      const name = await nameOf(picker);
      const reloads = app.waitForEvent('framenavigated', { timeout: 1500 }).then(() => true, () => false);
      // The last: the palette's first row is Dynamic, which on a board with no
      // pictures is already in force and has nothing to change.
      await other.last().click();
      // A few choices reload the app to take effect; it comes back with them.
      if (await reloads) await boot(app);
      await frames(app);
      if ((await state(app)) === before) dead.push(`picker ${name}`);
      else worked++;
      await openTab(app, tab);
    }

    test.info().annotations.push({ type: 'controls', description: `${worked} worked on ${tab}` });
    expect(worked, 'some controls were found and worked').toBeGreaterThan(0);
    expect(dead, 'controls that changed nothing').toEqual([]);
  });
}
