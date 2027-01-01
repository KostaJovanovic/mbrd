// Every menu opens: the card, title, empty-board and selection menus by right
// click, each of their submenus by hover, the toolbar's flyouts, and the menu
// from the keyboard. ui/menu.ts draws all of them into #ctx-menu and #ctx-child.

import { test, expect, sticker, note, toClient, frames, cmd, items, view, selected } from './harness.js';

const menu = page => page.locator('#ctx-menu[role="menu"]');
const child = page => page.locator('#ctx-child[role="menu"]');

/** Open each submenu row of the open menu in turn; its labels and how many rows it had. */
async function walkSubmenus(page) {
  const rows = menu(page).locator('[aria-haspopup="menu"]');
  const n = await rows.count();
  const seen = [];
  for (let k = 0; k < n; k++) {
    const row = rows.nth(k);
    if (!(await row.isVisible())) continue;
    await row.hover();
    await expect(child(page), `the submenu under "${await row.innerText()}"`).toBeVisible();
    expect(await child(page).locator('[role^="menuitem"]').count()).toBeGreaterThan(0);
    seen.push((await row.innerText()).trim());
  }
  return seen;
}

async function rightClick(page, x, y) {
  const at = await toClient(page, x, y);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await expect(menu(page)).toBeVisible();
  expect(await menu(page).locator('[role^="menuitem"]').count()).toBeGreaterThan(0);
}

async function closeMenu(page) {
  await page.keyboard.press('Escape');
  await expect(menu(page)).toBeHidden();
  await frames(page);
}

test('the card menu and its submenus open', async ({ app }) => {
  await note(app, 0, -150, 'menu');
  await rightClick(app, 0, -150);
  expect((await walkSubmenus(app)).length, 'a note menu has submenus').toBeGreaterThan(0);
  await closeMenu(app);
});

test('Collaborate opens a pop-up of its own, to host or to join', async ({ app, browserName }) => {
  test.skip(browserName === 'webkit', 'Playwright WebKit on Windows has no RTCPeerConnection, so nobody can host');
  await cmd(app, 'collaborate');
  const box = app.locator('#collab-box');
  await expect(box.locator('.cloud-tile')).toHaveText(['Host this board', 'Join with a code']);
  await expect(box.locator('.orbit-one')).toHaveCount(1);
  await box.getByRole('button', { name: 'Join with a code' }).click();
  await expect(box).toBeHidden();
  await expect(app.locator('#ask-title')).toHaveText('Join with a code');
});

test('Take the tour works on the press that ends a caption', async ({ app }) => {
  await note(app, 0, -150, 'stop');
  await cmd(app, 'selectAll');
  await app.evaluate(() => document.querySelector('[data-cmd="tour-edit"]').click());
  await app.locator('.tour-add').click();
  await app.locator('.tour-cap').click();
  await app.keyboard.type('The first stop');
  await app.locator('.tour-play').click();
  await expect(app.locator('html')).not.toHaveClass(/is-tour-edit/);
  expect(await app.evaluate(() => window.mbrd.board.tour[0].caption)).toBe('The first stop');
});

test('the sticker menu opens', async ({ app }) => {
  await sticker(app, 0, -150);
  await rightClick(app, 0, -150);
  await walkSubmenus(app);
  await closeMenu(app);
});

test('the title card menu opens', async ({ app }) => {
  const title = await app.evaluate(() => {
    const t = window.mbrd.board.items.find(it => it.type === 'title');
    return { x: t.x, y: t.y };
  });
  await rightClick(app, title.x, title.y);
  await walkSubmenus(app);
  await closeMenu(app);
});

test('the empty-board menu and its submenus open', async ({ app }) => {
  await sticker(app, -300, -150);
  await rightClick(app, 250, -50);
  await walkSubmenus(app);
  await closeMenu(app);
});

test('the menu for a selection of several opens', async ({ app, browserName }) => {
  // In Playwright's Firefox a pointerleave from the whole menu follows the
  // pointerenter on "Select" by 3ms, which cancels the row's 90ms dwell
  // (ui/menu.ts), so its submenu never opens. A real Firefox opens it: this is
  // the driver, not the app.
  test.skip(browserName === 'firefox', "Playwright's Firefox loses the hover on this menu");
  await note(app, -200, -150, 'one');
  await note(app, 200, -150, 'two');
  await app.evaluate(() => window.mbrd.cmds.selectAll());
  await rightClick(app, -200, -150);
  await walkSubmenus(app);
  await closeMenu(app);
});

test('open and a name in the S box finds a saved board, Tab finishes it and Enter opens it', async ({ app }) => {
  const title = () => app.locator('#board-title').inputValue();
  const name = async text => {
    await app.evaluate(text => {
      const field = document.querySelector('#board-title');
      field.value = text;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(new Event('change', { bubbles: true }));
    }, text);
  };
  await sticker(app, 0, 0);
  await name('Kitchen ideas');
  await cmd(app, 'new');
  await sticker(app, 0, 0);
  await name('Garden');
  await cmd(app, 'palette');
  const box = menu(app).locator('input');
  await box.pressSequentially('open ki');
  await expect(menu(app).locator('.ctx-item').first()).toContainText('Kitchen ideas');
  await app.keyboard.press('Tab');
  await expect(box).toHaveValue('open Kitchen ideas');
  await app.keyboard.press('Enter');
  await expect.poll(title).toBe('Kitchen ideas');
  // The board it left is on the list, and the one on screen is not.
  await cmd(app, 'palette');
  await box.pressSequentially('board ');
  await expect(menu(app).locator('.ctx-item').first()).toContainText('Garden');
  await expect(menu(app).getByText('Kitchen ideas')).toHaveCount(0);
});

test('commands typed with their words in the S box', async ({ app }) => {
  const box = menu(app).locator('input'), first = menu(app).locator('.ctx-item').first();
  /** Type it at a point on the board, check the first row, and press Enter. */
  const type = async (text, label, at = { x: 200, y: 100 }) => {
    const p = await toClient(app, at.x, at.y);
    await cmd(app, 'palette', p.x, p.y);
    await box.pressSequentially(text);
    await expect(first, text).toContainText(label);
    await app.keyboard.press('Enter');
    await expect(menu(app)).toBeHidden();
    await frames(app);
  };
  const last = () => app.evaluate(() => { const it = window.mbrd.board.items.at(-1); return { id: it.id, type: it.type, x: it.x, y: it.y, meta: it.meta }; });

  await type('note buy paint', 'buy paint');
  const made = await last();
  expect(made).toMatchObject({ type: 'note', meta: { text: 'buy paint' } });
  expect(Math.hypot(made.x - 200, made.y - 100), 'at the pointer').toBeLessThan(2);

  await type('tag kitchen', 'A new tag');
  expect((await last()).meta.tags).toEqual(['kitchen']);
  await type('#e07a3f', '#e07a3f');
  expect(await last()).toMatchObject({ type: 'swatch', meta: { hex: '#e07a3f' } });
  await type('tag ki', 'kitchen');
  expect((await last()).meta.tags).toEqual(['kitchen']);
  await type('link example.com', 'example.com');
  expect(await last()).toMatchObject({ type: 'link', meta: { url: 'https://example.com/' } });

  await type('go paint', 'buy paint');
  expect(await selected(app)).toEqual([made.id]);
  await type('zoom 150', '150%');
  await expect.poll(async () => (await view(app)).zoom).toBe(1.5);
  await type('spacing 24', '24px');
  expect(await app.evaluate(() => window.mbrd.board.settings.spacing)).toBe(24);
  await type('rename kitchen', 'kitchen');
  await expect(app.locator('#board-title')).toHaveValue('kitchen');

  await type('letters hello', 'hello');
  await expect(app.locator('#collage[open] #collage-word')).toHaveValue('hello');
  await app.locator('#collage-close').click();
  // Nothing in hand: it says so and tags nothing.
  await app.evaluate(() => window.mbrd.selection.clear());
  await cmd(app, 'palette');
  await box.pressSequentially('tag hall');
  await expect(first).toBeDisabled();
  await app.keyboard.press('Escape');

  await type('new garden', 'garden');
  await expect(app.locator('#board-title')).toHaveValue('garden');
  expect((await items(app)).some(i => i.type === 'note')).toBe(false);
});

test('Tab in the S box finishes a word, then goes round what it takes', async ({ app }) => {
  const box = menu(app).locator('input'), hot = menu(app).locator('.ctx-item.is-hot');
  const more = menu(app).locator('.ctx-ghost > :last-child');
  const tab = async (value, key = 'Tab') => { await app.keyboard.press(key); await expect(box).toHaveValue(value); await expect(box).toBeFocused(); };
  await app.evaluate(() => {
    window.mbrd.cmds.addNoteText({ x: -200, y: 0 }, 'Sofa green');
    window.mbrd.cmds.addNoteText({ x: 200, y: 0 }, 'Sofa blue');
  });
  await cmd(app, 'palette');
  await box.pressSequentially('g');
  await expect(more).toHaveText('o ', { useInnerText: false });
  await tab('go ');
  // Newest first, round and round, and back.
  await tab('go Sofa blue');
  await tab('go Sofa green');
  await tab('go Sofa blue');
  await tab('go Sofa green', 'Shift+Tab');
  await expect(hot).toContainText('Sofa green');
  await app.keyboard.press('Enter');
  expect(await app.evaluate(() => window.mbrd.board.items.find(i => window.mbrd.selection.has(i.id)).meta.text)).toBe('Sofa green');

  // Two words begin with it: one press each.
  await cmd(app, 'palette');
  await box.pressSequentially('n');
  await tab('new ');
  await tab('note ');
  await box.pressSequentially('milk');
  await expect(hot).toContainText('milk');
  await box.fill('zoom ');
  await expect(menu(app).locator('.ctx-item').first()).toContainText('a percentage');
  // No such word: the command's own name.
  await box.fill('snap to');
  await tab('Snap to grid');
  await closeMenu(app);
});

test('the keyboard stays with the list of boards through its menus and a delete', async ({ app, browserName }) => {
  for (let i = 0; i < 3; i++) {
    await sticker(app, 0, 0);
    await cmd(app, 'new');
  }
  await cmd(app, 'library');
  const cards = app.locator('#library .library-card'), n = await cards.count();
  const open = i => cards.nth(i).locator('.library-open');
  await open(n - 2).focus();
  // A driven Firefox or WebKit sends the key and never the contextmenu a real one makes of it.
  if (browserName !== 'chromium') await open(n - 2).dispatchEvent('contextmenu', { clientX: 0, clientY: 0 });
  else await app.keyboard.press('Shift+F10');
  await expect(menu(app)).toBeVisible();
  await app.keyboard.press('Escape');
  await expect(menu(app)).toBeHidden();
  await expect(app.locator('#library')).toBeVisible();
  // Its button opens one the arrows walk.
  await cards.nth(n - 2).locator('[aria-haspopup="menu"], .library-more').first().focus();
  await app.keyboard.press('Enter');
  await app.keyboard.press('ArrowDown');
  await expect(menu(app).locator(':focus')).toHaveCount(1);
  await app.keyboard.press('Escape');

  await open(n - 2).focus();
  await app.keyboard.press('Delete');
  await expect(cards).toHaveCount(n - 1);
  await expect(open(n - 2)).toBeFocused();
  // Undo is off the list, and a stop of it.
  await app.keyboard.press('Tab');
  for (let i = 0; i < 40 && !(await app.evaluate(() => !!document.activeElement.closest('#toast'))); i++) await app.keyboard.press('Tab');
  await app.keyboard.press('Enter');
  await expect(cards).toHaveCount(n);
});

test('in Find, Enter presses the button that has the focus', async ({ app }) => {
  await note(app, -200, -150, 'leaf one');
  await note(app, 200, -150, 'leaf two');
  await cmd(app, 'find');
  await app.keyboard.type('leaf');
  await app.locator('#search .search-all button').focus();
  await app.keyboard.press('Enter');
  expect(await selected(app)).toHaveLength(2);
});

test('the tour editor keeps the focus on a stop that is pressed', async ({ app }) => {
  await note(app, 0, -150, 'stop');
  await cmd(app, 'selectAll');
  await app.evaluate(() => document.querySelector('[data-cmd="tour-edit"]').click());
  await app.locator('.tour-add').focus();
  await app.keyboard.press('Enter');
  await expect(app.locator('.tour-add')).toBeFocused();
  await app.locator('.tour-chip').first().focus();
  await app.keyboard.press('Enter');
  await expect(app.locator('.tour-chip').first()).toBeFocused();
});

test('a sticker is pinned from the keyboard, and not picked up', async ({ app }) => {
  await cmd(app, 'stickers');
  const tile = app.locator('.sticker-tile').first(), name = await tile.getAttribute('data-shape');
  await tile.locator('.sticker-fav').focus();
  await app.keyboard.press('Enter');
  await expect(app.locator(`.sticker-tile.is-favourite[data-shape="${name}"]`)).toHaveCount(1);
  await expect(app.locator('html')).not.toHaveClass(/sticker-arming/);
});

test('Shift+F10 opens the menu for the selected card', async ({ app }) => {
  const at = await toClient(app, 0, -150);
  await note(app, 0, -150, 'keys');
  await app.mouse.click(at.x, at.y);
  await app.keyboard.press('Shift+F10');
  await expect(menu(app)).toBeVisible();
  await closeMenu(app);
});

test('each toolbar flyout opens from a right click on its tool', async ({ app }) => {
  // FLYOUTS in ui/flyout.ts, marked for assistive tech by initFlyouts().
  const tools = app.locator('#toolbar [data-cmd][aria-haspopup="menu"]');
  const n = await tools.count();
  expect(n).toBeGreaterThanOrEqual(3);
  for (let k = 0; k < n; k++) {
    const tool = tools.nth(k);
    if (!(await tool.isVisible())) continue;
    await tool.click({ button: 'right' });
    await expect(menu(app), `the flyout of ${await tool.getAttribute('data-cmd')}`).toBeVisible();
    await closeMenu(app);
  }
});
