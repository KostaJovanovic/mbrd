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

test('undo takes back a chosen wallpaper and its switch, colours included', async ({ app }) => {
  const now = () => app.evaluate(() => {
    const { piece, middle } = window.mbrd.board.wallpaper;
    return { piece, middle, accent: window.mbrd.board.settings.appearance.vars['--accent'] };
  });
  await app.evaluate(() => window.mbrd.cmds.wallpaperChoose());
  const tile = name => app.locator(`#wallpaper-picker .wp-grid button[data-piece="${name}"]`);
  const start = await now();
  await tile('blue-1').click();
  await app.evaluate(() => document.getElementById('opt-wallpaper-match').click());
  const blue = await now();
  expect(blue.piece).toBe('blue-1');
  expect(blue.accent).toBeTruthy();
  await tile('green-1').click();
  const green = await now();
  expect(green.accent).not.toBe(blue.accent);

  await app.evaluate(() => window.mbrd.cmds.undo());
  expect(await now()).toEqual(blue);
  await app.evaluate(() => window.mbrd.cmds.redo());
  expect(await now()).toEqual(green);
  await app.evaluate(() => { window.mbrd.cmds.undo(); window.mbrd.cmds.undo(); });
  expect((await now()).piece).toBe(start.piece);
  expect((await now()).middle).toBe(start.middle);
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

const cuts = app => app.locator('#cutouts-grid button[data-id]');
/** Give the box, open already, pictures to cut out. */
async function add(app, files) {
  const [chooser] = await Promise.all([app.waitForEvent('filechooser'), app.locator('.cutouts-add').click()]);
  await chooser.setFiles(files);
}
/** Cut pictures out into the box, and make a wallpaper of those. */
async function upload(app, files) {
  await app.locator('#wallpaper-picker .wp-box').click();
  const had = await cuts(app).count();
  await add(app, files);
  await expect(cuts(app)).toHaveCount(had + files.length, { timeout: 60_000 });
  await app.locator('#cutouts-wallpaper').click();
}
const customs = page => page.evaluate(() => window.mbrd.board.wallpaper.customs.map(c => [c.n, c.parts.length]));

test('cut-outs become wallpapers only when asked, and outlive them', async ({ app }) => {
  test.setTimeout(120_000);
  const [one, two, three] = await pictures(app, 3);
  await app.evaluate(() => window.mbrd.cmds.wallpaperChoose());
  await upload(app, [one, two]);
  await expect.poll(() => customs(app), { timeout: 60_000 }).toEqual([[1, 2]]);
  await expect(app.getByRole('dialog')).toHaveCount(0); // nothing is asked
  expect(await chosen(app)).toBe('custom-1');
  await expect(app.locator('#wallpaper-picker .wp-custom')).toHaveText(['Custom 1']);
  await expect(app.locator('#wallpaper .wp-side:not(.is-leaving) .wp-photo')).toHaveCount(4);

  await upload(app, [three]);
  await expect.poll(() => customs(app), { timeout: 60_000 }).toEqual([[1, 2], [2, 1]]);
  expect(await chosen(app)).toBe('custom-2');

  // The menu on each: Remove leaves the one on screen alone, and Edit goes to the one it is on.
  const pick = async (n, row) => { await app.locator(`#wallpaper-picker [data-piece="custom-${n}"]`).click({ button: 'right' }); await app.locator('#ctx-menu').getByText(row).click(); };
  await pick(1, 'Remove');
  await app.locator('#ask-go').click();
  await expect.poll(() => customs(app)).toEqual([[2, 1]]);
  expect(await chosen(app)).toBe('custom-2');
  await app.locator('#toast button').click();
  expect(await customs(app)).toEqual([[1, 2], [2, 1]]);
  await pick(1, 'Edit');
  await expect(app.locator('#wallpaper-editor > div:first-child button')).toHaveCount(2);
  expect(await chosen(app)).toBe('custom-1');
  await app.keyboard.press('Escape');
  // From a built-in one too, which is not copied on its way out.
  await app.locator('#wallpaper-picker [data-piece="orange-1"]').evaluate(tile => tile.click());
  await expect(app.locator('#wallpaper .wp-side:not(.is-leaving) .wp-photo[src*="orange-1"]').first()).toBeAttached();
  await pick(2, 'Edit');
  await expect(app.locator('#wallpaper-editor > div:first-child button')).toHaveCount(1);
  expect([await chosen(app), await customs(app)]).toEqual(['custom-2', [[1, 2], [2, 1]]]);
  await app.keyboard.press('Escape');

  // The three chosen since, each a step of its own, and then the one that was added.
  for (const back of ['orange-1', 'custom-1', 'custom-2']) {
    await app.evaluate(() => window.mbrd.cmds.undo());
    expect([await chosen(app), await customs(app)]).toEqual([back, [[1, 2], [2, 1]]]);
  }
  await app.evaluate(() => window.mbrd.cmds.undo());
  expect(await customs(app)).toEqual([[1, 2]]);
  // The button at the foot is there only for one of the board's own.
  const remove = app.locator('#wallpaper-picker .wp-remove');
  await app.locator('#wallpaper-picker [data-piece="orange-1"]').evaluate(tile => tile.click());
  await expect(remove).toBeHidden();
  await app.locator('#wallpaper-picker [data-piece="custom-1"]').click();
  await remove.click();
  await app.keyboard.press('Escape'); // no, and the chooser stays
  await expect(app.locator('#ask')).toBeHidden();
  await expect(app.locator('#wallpaper-picker')).toHaveClass(/is-up/);
  expect(await customs(app)).toEqual([[1, 2]]);
  await remove.click();
  await app.locator('#ask-go').click();
  await expect.poll(() => customs(app)).toEqual([]);
  expect(await chosen(app)).toBeNull();
  await expect(remove).toBeHidden();
  await app.locator('#wallpaper-picker .wp-box').click();
  await expect(cuts(app)).toHaveCount(3);
});

test('the box groups, deletes and brings back, and is the same after a reload', async ({ app }) => {
  test.setTimeout(120_000);
  await app.evaluate(() => window.mbrd.cmds.wallpaperChoose());
  await app.locator('#wallpaper-picker .wp-box').click();
  await add(app, await pictures(app, 3));
  await expect(cuts(app)).toHaveCount(3, { timeout: 60_000 });
  expect(await customs(app)).toEqual([]);
  await expect(app.locator('#cutouts-count')).toHaveText('3 selected');
  await app.locator('#cutouts-all').click();
  await cuts(app).nth(0).click();
  await cuts(app).nth(1).click({ modifiers: ['Shift'] });
  await expect(app.locator('#cutouts-count')).toHaveText('2 selected');
  await app.locator('#cutouts-group').click();
  await app.locator('#ctx-menu').getByText('New group').click();
  await app.locator('#ask-field').fill('Leaves');
  await app.keyboard.press('Enter');
  const leaves = app.locator('#cutouts-groups button', { hasText: 'Leaves' });
  await leaves.click();
  await expect(cuts(app)).toHaveCount(2);
  await app.locator('#cutouts-all').click();
  await app.keyboard.press('Delete');
  await expect(cuts(app)).toHaveCount(0);
  await app.locator('#toast button').click();
  await expect(cuts(app)).toHaveCount(2);

  await app.reload();
  await app.waitForFunction(() => !!window.mbrd?.cmds && !document.getElementById('splash'));
  await app.evaluate(() => window.mbrd.cmds.wallpaperChoose());
  await app.locator('#wallpaper-picker .wp-box').click();
  await expect(cuts(app)).toHaveCount(3);
  await leaves.click();
  await expect(cuts(app)).toHaveCount(2);
  // The one on show has a menu, and goes without its cut-outs.
  await leaves.click();
  await app.locator('#ctx-menu').getByText('Delete group').click();
  await expect(leaves).toHaveCount(0);
  await expect(cuts(app)).toHaveCount(3);
});

const onScreen = page => page.evaluate(() => [...document.querySelectorAll('#wallpaper .wp-left img')].map(i => { const r = i.getBoundingClientRect(); return [r.x, r.y, r.width].map(Math.round); }));
const parts = page => page.evaluate(() => window.mbrd.board.wallpaper.customs[0]?.parts.map(p => ({ ...p })));

/** The chooser with a wallpaper of `n` pictures of its own, and the editor over it. */
async function edit(app, n) {
  await app.evaluate(() => window.mbrd.cmds.wallpaperChoose());
  await upload(app, await pictures(app, n));
  await expect.poll(() => customs(app), { timeout: 60_000 }).toEqual([[1, n]]);
  await app.waitForTimeout(2500);
  await app.locator('#wallpaper-picker .wp-edit').click();
  await expect(app.locator('#wallpaper-editor > div:first-child button')).toHaveCount(n);
}
const frame = (app, i) => app.locator('#wallpaper-editor > div:first-child button').nth(i);
const handle = app => app.locator('.we-handle');
const undoButton = app => app.locator('.wp-history [data-history=undo]');
const middle = async loc => { const b = await loc.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
async function drag(app, from, dx, dy) {
  await app.mouse.move(from.x, from.y); await app.mouse.down();
  await app.mouse.move(from.x + dx / 2, from.y + dy / 2); await app.mouse.move(from.x + dx, from.y + dy); await app.mouse.up();
}

test('the editor moves, sizes, turns, flips, copies, reorders and removes, each an undo', async ({ app }) => {
  test.setTimeout(120_000);
  await edit(app, 2);
  const at = async i => (await parts(app))[i].at;
  const id = (await parts(app))[1].asset;
  await drag(app, await middle(frame(app, 1)), 60, 30);
  const moved = await at(1);
  expect(moved).toHaveLength(4);
  await expect(app.locator('#wallpaper .wp-left img.is-on')).toHaveCount(1);
  // The handle away from the picture's middle is bigger, and round it a turn.
  let mid = await middle(frame(app, 1)), h = await middle(handle(app));
  await drag(app, h, (h.x - mid.x) * 0.5, (h.y - mid.y) * 0.5);
  const sized = await at(1);
  expect(sized[2]).toBeGreaterThan(moved[2] * 1.2);
  expect(sized[3], 'and only that').toBe(0);
  mid = await middle(frame(app, 1)); h = await middle(handle(app));
  const [x, y] = [h.x - mid.x, h.y - mid.y], a = Math.PI / 6;
  await drag(app, h, x * Math.cos(a) - y * Math.sin(a) - x, x * Math.sin(a) + y * Math.cos(a) - y);
  const turned = (await at(1))[3];
  expect(turned).toBeGreaterThan(5);
  await app.keyboard.press(']');
  expect((await at(1))[3]).toBeCloseTo(turned + 5, 0);
  // The wheel sizes it, a run of it one step.
  mid = await middle(frame(app, 1));
  const small = (await at(1))[2];
  await app.mouse.move(mid.x, mid.y); await app.mouse.wheel(0, 100); await app.mouse.wheel(0, 100);
  await expect.poll(async () => (await at(1))[2]).toBeLessThan(small * 0.9);
  // The picture is where its frame is.
  const box = await frame(app, 1).boundingBox();
  const near = async () => Math.min(...(await onScreen(app)).map(p => Math.max(...[box.x, box.y, box.width].map((v, i) => Math.abs(v - p[i])))));
  expect(await near()).toBeLessThan(1.5);

  await app.locator('[data-do=flip]').click();
  expect((await parts(app))[1].flip).toBe(true);
  await app.locator('[data-do=front]').click();
  expect((await parts(app))[0].asset).toBe(id);
  // The right side is the left turned over: a drag towards the middle is the same move.
  const before = (await at(0))[0];
  const left = await middle(frame(app, 0));
  await drag(app, { x: 1280 - left.x, y: left.y }, -40, 0);
  await expect(app.locator('#wallpaper .wp-right img.is-on')).toHaveCount(1);
  expect((await at(0))[0]).toBeGreaterThan(before + 20);
  // A key held is one step.
  await app.keyboard.down('ArrowLeft'); await app.keyboard.down('ArrowLeft'); await app.keyboard.up('ArrowLeft');
  await app.keyboard.press('Control+d');
  expect(await customs(app)).toEqual([[1, 3]]);
  await expect(app.locator('#wallpaper .wp-side:not(.is-leaving) .wp-photo')).toHaveCount(6);
  await app.keyboard.press('Delete');
  expect(await customs(app)).toEqual([[1, 2]]);
  // Before the copy is on screen it is still the copy that goes, and only that.
  await expect(app.locator('#wallpaper .wp-side:not(.is-leaving) .wp-photo')).toHaveCount(4);
  await frame(app, 0).focus();
  const alone = await parts(app);
  await app.evaluate(() => {
    const press = (key, ctrlKey = false) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey, bubbles: true, cancelable: true }));
    press('d', true); press('d', true); press('Delete');
  });
  expect(await customs(app)).toEqual([[1, 3]]);
  await app.keyboard.press('Control+z'); await app.keyboard.press('Control+z'); await app.keyboard.press('Control+z');
  expect(await parts(app)).toEqual(alone);

  // Undo from the keys and the panel, eleven steps back to where the app had put them.
  await app.keyboard.press('Control+z');
  for (let i = 0; i < 10; i++) await undoButton(app).click();
  expect((await parts(app)).map(p => !!p.at)).toEqual([false, false]);
  await expect(app.locator('#wallpaper .wp-side:not(.is-leaving) .wp-photo')).toHaveCount(4);

  // Escape takes back a drag, then steps out of the editor, and the chooser stays.
  const p = await middle(frame(app, 1));
  await app.mouse.move(p.x, p.y); await app.mouse.down(); await app.mouse.move(p.x + 50, p.y + 50);
  await app.keyboard.press('Escape'); await app.mouse.up();
  expect((await parts(app)).map(q => !!q.at)).toEqual([false, false]);
  await app.keyboard.press('Escape');
  await expect(app.locator('#wallpaper-editor')).toHaveCount(0);
  await expect(app.locator('#wallpaper-picker')).toHaveClass(/is-up/);
});

test('a built-in wallpaper is edited as a copy, and is itself again when nothing was done to it', async ({ app }) => {
  await app.evaluate(() => window.mbrd.cmds.wallpaperChoose());
  await app.locator('#wallpaper-picker [data-piece="orange-1"]').evaluate(tile => tile.click());
  const left = () => app.evaluate(() => [...document.querySelectorAll('#wallpaper .wp-side:not(.is-leaving) img')].map(i => { const r = i.getBoundingClientRect(); return [r.x, r.y, r.width]; }));
  await app.waitForTimeout(3500);
  const open = async () => { await app.locator('.wp-edit').click(); await expect(app.locator('#wallpaper-editor')).toHaveCount(1); };
  const before = await left();
  await open();
  await app.waitForTimeout(1200);
  const n = before.length / 2;
  expect(await customs(app)).toEqual([[1, n]]);
  expect((await parts(app)).every(p => p.stock && p.at)).toBe(true);
  // The view goes further out for it, which may bring the whole in from the edge, but turns and sizes nothing.
  (await left()).forEach((r, i) => { expect(Math.abs(r[1] - before[i][1])).toBeLessThan(1); expect(Math.abs(r[2] - before[i][2])).toBeLessThan(1); });
  await app.keyboard.press('Escape');
  expect(await customs(app)).toEqual([]);
  expect(await chosen(app)).toBe('orange-1');
  await expect(app.locator('#wallpaper .is-leaving')).toHaveCount(0);

  await open();
  await app.locator('.wp-kinds button', { hasText: 'Stones' }).click();
  const tile = app.locator('.wp-tray button').first();
  await expect.poll(() => tile.evaluate(b => b.firstElementChild.naturalWidth)).toBeGreaterThan(0);
  // Dropped on the panel it is let go; out of it, it lands where it was dropped.
  const from = await middle(tile);
  await drag(app, from, 80, 10);
  expect(await customs(app)).toEqual([[1, n]]);
  await drag(app, from, 1000 - from.x, 300 - from.y);
  await expect.poll(() => customs(app)).toEqual([[1, n + 1]]);
  await expect(app.locator('.wp-ghost')).toHaveCount(0);
  await expect(app.locator('#wallpaper .wp-right img.is-on')).toHaveCount(1);
  const at = await middle(frame(app, 0));
  expect(Math.hypot(at.x - 280, at.y - 300)).toBeLessThan(10);
  await tile.click();
  await expect.poll(() => customs(app)).toEqual([[1, n + 2]]);
  await app.keyboard.press('Escape');
  await expect(app.locator('#wallpaper-editor')).toHaveCount(0);
  expect(await chosen(app)).toBe('custom-1');
  await app.evaluate(() => { window.mbrd.cmds.undo(); window.mbrd.cmds.undo(); });
  expect(await customs(app)).toEqual([]);
  expect(await chosen(app)).toBe('orange-1');
});

test('a chooser shut before the editor is ready opens no editor, and a built-in one chosen in it is no error', async ({ app }) => {
  const tile = name => app.locator(`#wallpaper-picker [data-piece="${name}"]`).evaluate(t => t.click());
  const onEdges = name => expect(app.locator(`#wallpaper .wp-side:not(.is-leaving) .wp-photo[src*="${name}"]`).first()).toBeAttached();
  await app.evaluate(() => window.mbrd.cmds.wallpaperChoose());
  await expect(app.locator('#wallpaper-picker')).toHaveClass(/is-up/);
  await tile('orange-1');
  await onEdges('orange-1');
  await app.evaluate(() => {
    document.querySelector('#wallpaper-picker .wp-edit').click();
    dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  });
  await expect(app.locator('#wallpaper-picker')).toBeHidden();
  await app.waitForTimeout(500); // the pictures' own fetch, which used to end in the editor
  await expect(app.locator('#wallpaper-editor')).toHaveCount(0);
  expect(await customs(app)).toEqual([]);

  await app.evaluate(() => window.mbrd.cmds.wallpaperChoose());
  await expect(app.locator('#wallpaper-picker')).toHaveClass(/is-up/);
  await app.locator('#wallpaper-picker .wp-edit').click();
  await expect(app.locator('#wallpaper-editor > div:first-child button').first()).toBeAttached();
  await tile('blue-1');
  await onEdges('blue-1');
  await expect(app.locator('#wallpaper-editor')).toHaveCount(0);
});

test('the toasts are back on the page after letters are made from the box', async ({ app }) => {
  test.setTimeout(120_000);
  await app.evaluate(() => window.mbrd.cmds.wallpaperChoose());
  await app.locator('#wallpaper-picker .wp-box').click();
  await add(app, await pictures(app, 1));
  await expect(cuts(app)).toHaveCount(1, { timeout: 60_000 });
  await app.locator('#cutouts-letters').click();
  await expect(app.locator('#collage #toast')).toHaveCount(1);
  await app.keyboard.press('Escape');
  await expect(app.locator('body > #toast')).toHaveCount(1);
});

test('a right-click in the editor has a menu for the picture, and one for the empty board', async ({ app }) => {
  test.setTimeout(120_000);
  await edit(app, 2);
  const menu = app.locator('#ctx-menu');
  const at = await middle(frame(app, 1));
  await app.mouse.click(at.x, at.y, { button: 'right' });
  await expect(menu).toContainText('Flip upside down');
  await menu.getByText('Flip upside down').click();
  const one = (await parts(app))[1];
  expect([one.flip, Math.abs(one.at[3])]).toEqual([true, 180]);
  await app.mouse.click(700, 60, { button: 'right' });
  await expect(menu).not.toContainText('Duplicate');
  await menu.getByText('Arrange again').click();
  expect((await parts(app)).map(p => !!p.at)).toEqual([false, false]);
});

test('one of your own is edited with the brush, in the wallpaper and the box at once, and the box puts more in', async ({ app }) => {
  test.setTimeout(120_000);
  await edit(app, 2);
  await app.locator('.wp-kinds button', { hasText: 'Yours' }).click();
  const own = app.locator('.wp-tray button:not(.wp-plus)'), menu = app.locator('#ctx-menu');
  await expect(own).toHaveCount(2);
  const was = await parts(app);
  expect(was.every(p => p.photo), 'the photo is kept beside each').toBe(true);

  const i = 1, tile = was[i].asset, at = await middle(frame(app, i));
  await app.mouse.click(at.x, at.y, { button: 'right' });
  await menu.getByText('Edit cut-out…').click();
  await expect(app.locator('#cut-stage')).toBeVisible();
  const stage = await app.locator('#cut-stage').boundingBox();
  // One scribble with Object takes all of it, and Undo brings it back.
  await drag(app, { x: stage.x + stage.width / 2 - 30, y: stage.y + stage.height / 2 }, 60, 20);
  await expect(app.locator('#cut-undo')).toBeEnabled({ timeout: 60_000 });
  await app.locator('#cut-apply').click();
  await expect(app.locator('#cut-note')).toHaveText('Nothing is left of it');
  await app.locator('#cut-undo').click();
  // The top half of it brushed away.
  await app.locator('#cut-brush').click();
  await app.locator('#cut-size').fill('120');
  for (let y = 20; y < stage.height / 2 - 60; y += 60) await drag(app, { x: stage.x + 100, y: stage.y + y }, stage.width - 200, 0);
  await app.locator('#cut-apply').click();
  await expect.poll(async () => (await parts(app))[i].asset).not.toBe(tile);
  const now = (await parts(app))[i];
  expect(now.photo.asset, 'and is the same one after').toBe(was[i].photo.asset);
  expect(now.photo.y).toBeGreaterThan(was[i].photo.y + 20);
  await expect.poll(() => own.evaluateAll(all => all.map(t => t.dataset.own))).toContain(now.asset);
  await expect(own).toHaveCount(2);

  // From the box over the editor, into the wallpaper there; and what is deleted in the box stays in it.
  await app.locator('.wp-plus').click();
  await expect(app.locator('#cutouts-wallpaper')).toHaveText('Add to wallpaper');
  await cuts(app).first().click();
  await app.locator('#cutouts-wallpaper').click();
  await expect.poll(() => customs(app)).toEqual([[1, 3]]);
  await app.locator('.wp-plus').click();
  await app.locator('#cutouts-all').click();
  await app.locator('#cutouts-delete').click();
  await expect(cuts(app)).toHaveCount(0);
  await app.locator('#cutouts-close').click();
  await expect(own).toHaveCount(0);
  expect(await customs(app)).toEqual([[1, 3]]);
  await undoButton(app).click(); await undoButton(app).click();
  expect(await parts(app)).toEqual(was);
});

test('a file dropped on the editor goes in the wallpaper where it landed, and not on the board', async ({ app }) => {
  test.setTimeout(120_000);
  await edit(app, 1);
  const cards = await app.evaluate(() => window.mbrd.board.items.length);
  const [, , file] = await pictures(app, 3);
  const drop = (x, y) => app.evaluate(([b64, x, y]) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], 'dropped.png', { type: 'image/png' }));
    for (const type of ['dragenter', 'dragover', 'drop']) document.getElementById('wallpaper-editor').dispatchEvent(new DragEvent(type, { dataTransfer: data, clientX: x, clientY: y, bubbles: true, cancelable: true }));
  }, [file.buffer.toString('base64'), x, y]);
  const first = await app.evaluate(() => document.querySelector('#wallpaper .wp-left img').src);
  await drop(200, 260);
  await expect(app.locator('#drop-overlay')).toBeHidden();
  await expect.poll(() => customs(app), { timeout: 60_000 }).toEqual([[1, 2]]);
  await expect(app.locator('#wallpaper .wp-left .wp-piece').last().locator('img')).toHaveClass(/is-on/);
  const at = await middle(frame(app, 0));
  expect(Math.hypot(at.x - 200, at.y - 260)).toBeLessThan(3);
  expect(await app.evaluate(() => window.mbrd.board.items.length)).toBe(cards);
  // The one that was there stayed there, with no entrance again.
  expect(await app.evaluate(() => document.querySelector('#wallpaper .wp-left img').src)).toBe(first);
  await expect(app.locator('#wallpaper .is-leaving')).toHaveCount(0);
});

test('a picture that comes in while another is dragged is put in once that is let go, and both stay', async ({ app }) => {
  test.setTimeout(120_000);
  await edit(app, 1);
  await app.locator('.wp-kinds button', { hasText: 'Stones' }).click();
  const tile = app.locator('.wp-tray button').first();
  await expect.poll(() => tile.evaluate(b => b.firstElementChild.naturalWidth)).toBeGreaterThan(0);
  const [{ asset }] = await parts(app), from = await middle(frame(app, 0));
  for (const [drop, moves] of [[() => app.mouse.up(), true], [() => app.keyboard.press('Escape'), false]]) {
    const was = await parts(app), at = moves ? from : await middle(frame(app, was.findIndex(p => p.asset === asset)));
    await app.mouse.move(at.x, at.y); await app.mouse.down(); await app.mouse.move(at.x + 20, at.y); await app.mouse.move(at.x + 60, at.y + 10);
    await tile.evaluate(b => b.click());
    await app.waitForTimeout(800); // it has come in, and waits
    await app.mouse.move(at.x + 70, at.y + 10);
    await drop();
    await expect.poll(() => customs(app)).toEqual([[1, was.length + 1]]);
    await app.mouse.up();
    await expect(app.locator('#wallpaper-editor > div:first-child button')).toHaveCount(was.length + 1);
    expect(await customs(app)).toEqual([[1, was.length + 1]]);
    const now = (await parts(app)).find(p => p.asset === asset), before = was.find(p => p.asset === asset);
    if (moves) expect(now.at).not.toEqual(before.at); else expect(now.at).toEqual(before.at);
  }
});

test('a picture on the board is cut out with a press, and does not move', async ({ app }) => {
  test.setTimeout(120_000);
  const [one] = await pictures(app, 1);
  await app.evaluate(async b64 => {
    const bytes = Uint8Array.from(atob(b64), c => c.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], 'card.png', { type: 'image/png' }));
    document.getElementById('viewport').dispatchEvent(new DragEvent('drop', { dataTransfer: data, clientX: 640, clientY: 300, bubbles: true, cancelable: true }));
  }, one.buffer.toString('base64'));
  const card = app.locator('.item[data-type=image]');
  await expect(card).toHaveCount(1);
  await app.evaluate(() => window.mbrd.cmds.wallpaperChoose());
  await app.waitForTimeout(1200);
  const place = () => app.evaluate(() => { const it = window.mbrd.board.items.find(i => i.type === 'image'); return [it.x, it.y]; });
  const was = await place();
  const b = await card.boundingBox();
  await app.mouse.move(b.x + b.width / 2, b.y + 12); await app.mouse.down(); await app.mouse.move(b.x + b.width / 2 + 50, b.y + 40); await app.mouse.up();
  await expect(app.locator('#cutouts')).toBeHidden();
  await app.mouse.click(b.x + b.width / 2, b.y + 12);
  await expect(cuts(app)).toHaveCount(1, { timeout: 60_000 });
  expect(await customs(app)).toEqual([]);
  expect(await place()).toEqual(was);
});

/** Three frames of a red block going right on white, as a GIF: 64 by 64, codes never packed tighter than a clear every 100 dots. */
function gif() {
  const u16 = n => [n & 255, n >> 8];
  const frame = shift => {
    const bytes = []; let bits = 0, held = 0;
    const put = c => { bits |= c << held; held += 8; while (held >= 8) { bytes.push(bits & 255); bits >>= 8; held -= 8; } };
    for (let i = 0; i < 64 * 64; i++) { if (i % 100 === 0) put(128); const x = i % 64, y = i >> 6; put(x > 14 + shift && x < 40 + shift && y > 14 && y < 50 ? 1 : 0); }
    put(129);
    const blocks = [];
    for (let i = 0; i < bytes.length; i += 255) blocks.push(Math.min(255, bytes.length - i), ...bytes.slice(i, i + 255));
    return [0x21, 0xf9, 4, 0, ...u16(8), 0, 0, 0x2c, 0, 0, 0, 0, ...u16(64), ...u16(64), 0, 7, ...blocks, 0];
  };
  return Buffer.from([...Buffer.from('GIF89a'), ...u16(64), ...u16(64), 0x80, 0, 0, 240, 240, 240, 200, 30, 20, ...frame(0), ...frame(4), ...frame(8), 0x3b]);
}

test('a GIF asks first, then every frame is cut out and it still moves', async ({ app }) => {
  test.setTimeout(120_000);
  await app.evaluate(() => window.mbrd.cmds.wallpaperChoose());
  const file = { name: 'run.gif', mimeType: 'image/gif', buffer: gif() };
  await app.locator('#wallpaper-picker .wp-box').click();
  await add(app, [file]);
  await expect(app.locator('#ask')).toContainText('Cut out all 3 frames?');
  await app.locator('#ask-cancel').click();
  await expect(cuts(app)).toHaveCount(0);
  await add(app, [file]);
  await app.locator('#ask-go').click();
  await expect(cuts(app)).toHaveCount(1, { timeout: 60_000 });
  await app.locator('#cutouts-wallpaper').click();
  await expect.poll(() => customs(app), { timeout: 60_000 }).toEqual([[1, 1]]);
  const made = await app.evaluate(async () => {
    const bytes = await (await fetch(document.querySelector('#wallpaper img').src)).arrayBuffer();
    const decoder = new ImageDecoder({ data: bytes, type: 'image/webp' });
    await decoder.tracks.ready;
    const { image } = await decoder.decode({ frameIndex: 1 });
    return { frames: decoder.tracks.selectedTrack.frameCount, ms: image.duration / 1000 };
  });
  expect(made).toEqual({ frames: 3, ms: 80 });
});

test('a pan pulls the wallpaper along a little, and it springs back to where it was', async ({ app }) => {
  await app.evaluate(() => { document.documentElement.dataset.quality = 'full'; window.mbrd.cmds.wallpaperChoose(); });
  await app.locator('#wallpaper-picker .wp-grid button').nth(5).click();
  await app.waitForTimeout(3500);
  const at = () => app.evaluate(() => [...document.querySelectorAll('#wallpaper img')].map(i => { const r = i.getBoundingClientRect(); return [r.x, r.y, r.right, r.bottom]; }));
  const before = await at();
  const { far: most, warp } = await app.evaluate(async () => {
    const img = document.querySelectorAll('#wallpaper img'), from = [...img].map(i => i.getBoundingClientRect());
    let far = 0, warp = 0;
    for (let n = 0; n < 30; n++) {
      window.mbrd.vp.panByScreen(20, 12);
      await new Promise(requestAnimationFrame);
      img.forEach((i, k) => { const r = i.getBoundingClientRect(); far = Math.max(far, Math.abs(r.x - from[k].x)); warp = Math.max(warp, Math.abs(r.width - from[k].width), Math.abs(r.height - from[k].height)); });
    }
    return { far, warp };
  });
  expect(warp).toBeLessThan(0.1);
  expect(most).toBeGreaterThan(3);
  expect(most).toBeLessThan(25);
  await app.waitForTimeout(2000);
  expect(await at()).toEqual(before);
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
  // Running ones: a paused one is a hold, which never plays (carried() in canvas/viewport.ts).
  expect(await app.evaluate(() => document.getElementById('wallpaper').getAnimations({ subtree: true }).filter(a => a.playState === 'running').length)).toBe(0);
});
