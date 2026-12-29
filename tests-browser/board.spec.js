// The board as a whole: a left drag on open board pans, snapping rounds a drop
// to the lattice, Escape unwinds one layer at a time, cards culled off screen
// come back as they were, and Rearrange keeps the cards under the title card.

import {
  test, expect, added, sticker, note, item, items, view, selected, toClient, drag, frames, settle, cmd,
} from './harness.js';

test('a left drag on open board pans', async ({ app }) => {
  await sticker(app, -300, -150);
  const before = await view(app);
  const from = await toClient(app, 250, -50);
  await drag(app, from, { x: from.x - 90, y: from.y + 30 });
  const after = await view(app);
  expect(after.x).toBeCloseTo(before.x + 90 / before.zoom, 0);
  expect(after.y).toBeCloseTo(before.y + 30 / before.zoom, 0);
});

test('a board that opens fades in from the middle out', async ({ app }) => {
  const cards = await app.evaluate(async () => {
    const seen = new Map();
    void window.mbrd.cmds.exampleBoard();
    const until = performance.now() + 20_000;
    while (seen.size < 50 && performance.now() < until) {
      await new Promise(requestAnimationFrame);
      for (const el of document.querySelectorAll('#world .item[data-id^="ex-"]')) {
        if (!seen.has(el.dataset.id) && Number(getComputedStyle(el).opacity) > 0.5) seen.set(el.dataset.id, performance.now());
      }
    }
    const { pan } = window.mbrd.vp;
    return window.mbrd.board.items.filter(i => seen.has(i.id))
      .map(i => ({ far: Math.hypot(i.x - pan.x, i.y - pan.y), at: seen.get(i.id) }))
      .sort((a, b) => a.far - b.far);
  });
  expect(cards.length).toBeGreaterThanOrEqual(50);
  const mean = list => list.reduce((sum, c) => sum + c.at, 0) / list.length;
  const quarter = Math.floor(cards.length / 4);
  expect(mean(cards.slice(0, quarter))).toBeLessThan(mean(cards.slice(-quarter)) - 50);
  await expect.poll(() => app.evaluate(() => [...document.querySelectorAll('#world .item')]
    .filter(el => el.getAnimations().length || getComputedStyle(el).opacity === '0').length)).toBe(0);
});

test('with snapping on, a drop moves a card by whole cells', async ({ app }) => {
  await app.evaluate(() => window.mbrd.cmds.setSetting('snap', true));
  const id = await note(app, 0, -150, 'snap');
  const start = await item(app, id);
  const step = await app.evaluate(() => window.mbrd.board.settings.gridStep || 64);
  const at = await toClient(app, start.x, start.y);
  const landed = [];
  for (const [dx, dy] of [[100, 0], [37, 81], [-150, -20]]) {
    await drag(app, at, { x: at.x + dx, y: at.y + dy });
    landed.push(await item(app, id));
    await cmd(app, 'undo');
    await settle(app);
  }
  // The card may start off the lattice, so compare drops with each other.
  for (const it of landed.slice(1)) {
    expect(Math.abs((it.x - landed[0].x) % step)).toBeCloseTo(0, 6);
    expect(Math.abs((it.y - landed[0].y) % step)).toBeCloseTo(0, 6);
  }
  expect(new Set(landed.map(it => `${it.x},${it.y}`)).size, 'three different cells').toBe(3);
});

test('a cancelled note edit leaves the card, and what the next Save stores, as they were', async ({ app }) => {
  const id = await note(app, 0, -150, 'hello');
  const text = () => app.evaluate(id => window.mbrd.board.items.find(i => i.id === id).meta.text, id);
  const sheet = app.locator(`#world .item[data-id="${id}"] .note-rich`);
  const it = await item(app, id);
  for (const way of ['#compose-cancel', '#compose-go']) {
    const at = await toClient(app, it.x, it.y);
    await app.mouse.dblclick(at.x, at.y);
    await app.locator('#compose[open]').waitFor();
    if (way === '#compose-cancel') await app.keyboard.type(' JUNK');
    await app.locator(way).click();
    await app.waitForFunction(() => !document.querySelector('#compose[open]'));
    await expect(sheet).toHaveText('hello');
    expect(await text()).toBe('# hello');
  }
});

test('a note being written is saved when the app goes to the background, and stays open', async ({ app }) => {
  const texts = () => app.evaluate(() => window.mbrd.board.items.filter(i => i.type === 'note').map(i => i.meta.text));
  const away = async () => {
    await app.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
      delete document.visibilityState;
    });
    await frames(app);
    await expect(app.locator('#compose[open]')).toHaveCount(1);
  };
  const open = () => app.evaluate(() => window.mbrd.cmds.addNoteAt({ x: 0, y: -150 }));
  await open();
  await app.locator('#compose[open]').waitFor();
  await away();
  await app.keyboard.type('half');
  await away();
  expect(await texts()).toEqual(['# half']);
  await app.keyboard.type(' done');
  await away();
  // A change of the note from elsewhere leaves the words being typed alone.
  await app.evaluate(() => window.mbrd.bus.emit('item', window.mbrd.board.items.find(i => i.type === 'note').id));
  await app.keyboard.type(' now');
  await app.locator('#compose-go').click();
  await app.waitForFunction(() => !document.querySelector('#compose[open]'));
  expect(await texts()).toEqual(['# half done now']);
  await expect(app.locator('#world .item[data-type="note"] .note-rich')).toHaveText('half done now');
  // One step back is the note as it landed, blank: the saves in between left none.
  await cmd(app, 'undo');
  await cmd(app, 'undo');
  expect(await texts()).toEqual([]);

  await open();
  await app.locator('#compose[open]').waitFor();
  await app.keyboard.type('never mind');
  await away();
  await app.locator('#compose-cancel').click();
  await app.waitForFunction(() => !document.querySelector('#compose[open]'));
  expect(await texts()).toEqual([]);
  expect(await app.evaluate(() => window.mbrd.board.trash.length)).toBe(0);
});

test('a name being typed outlives a change of its card', async ({ app }) => {
  const [id] = (await added(app, () => cmd(app, 'addSwatchOf', '#336699'))).filter(id => !id.startsWith('__'));
  await app.waitForFunction(() => !document.querySelector('#world .item[data-id^="__ghost"]'));
  await app.keyboard.press('F2');
  const label = app.locator(`#world .item[data-id="${id}"].is-editing .item-label`);
  await label.waitFor();
  await app.keyboard.type('typed');
  await app.evaluate(id => window.mbrd.bus.emit('item', id), id);
  await app.keyboard.type(' whole');
  await app.keyboard.press('Enter');
  expect(await app.evaluate(id => window.mbrd.board.items.find(i => i.id === id).name, id)).toBe('typed whole');
});

test('selected cards that come back on screen have their outlines', async ({ app }) => {
  await cmd(app, 'exampleBoard');
  await cmd(app, 'fit');
  await cmd(app, 'selectAll');
  await settle(app);
  const { zoom } = await view(app);
  await app.evaluate(() => window.mbrd.vp.setView({ x: 0, y: 0 }, 4));
  const count = () => app.evaluate(() => ({
    cards: document.querySelectorAll('#world > .item.is-selected').length,
    rings: document.querySelectorAll('#item-rings .item-ring').length,
  }));
  await expect.poll(async () => (await count()).cards).toBeLessThan(30);
  // A pinch out builds nothing until it stops, and then no view frame follows.
  await app.evaluate(async zoom => {
    const { vp } = window.mbrd;
    for (let k = 1; k <= 6; k++) { vp.pinchTo(640, 400, 4 + (zoom - 4) * k / 6); await new Promise(requestAnimationFrame); }
    vp.settleZoom(640, 400);
  }, zoom);
  await expect.poll(async () => (await count()).cards).toBeGreaterThan(50);
  await frames(app, 10);
  const { cards, rings } = await count();
  expect(rings).toBeGreaterThanOrEqual(cards);
});

test('Escape closes the menu first and keeps the selection, then clears it', async ({ app }) => {
  const id = await note(app, 0, -150, 'esc');
  const at = await toClient(app, 0, -150);
  await app.mouse.click(at.x, at.y);
  await app.mouse.click(at.x, at.y, { button: 'right' });
  await expect(app.locator('#ctx-menu')).toBeVisible();
  await app.keyboard.press('Escape');
  await expect(app.locator('#ctx-menu')).toBeHidden();
  expect(await selected(app)).toEqual([id]);
  await app.keyboard.press('Escape');
  await frames(app);
  expect(await selected(app)).toEqual([]);
});

test('a card culled off screen comes back as it was', async ({ app }) => {
  const id = await note(app, 0, -150, 'still here');
  const card = app.locator(`#world .item[data-id="${id}"]`);
  await expect(card).toHaveCount(1);
  const home = await view(app);
  await app.evaluate(() => window.mbrd.vp.setView({ x: 200_000, y: 200_000 }));
  await expect(card).toHaveCount(0, { timeout: 10_000 });
  await app.evaluate(v => window.mbrd.vp.setView({ x: v.x, y: v.y }, v.zoom), home);
  await expect(card).toHaveCount(1);
  await expect(card).toContainText('still here');
  expect(await item(app, id)).toMatchObject({ x: 0, y: -150 });
});

test('on the grid a fence is drawn round the cards along its edge', async ({ app }) => {
  await cmd(app, 'exampleBoard');
  // Close enough that a border rounded to a device pixel is not a unit out.
  await app.evaluate(() => {
    const { x, y } = window.mbrd.board.items.find(i => i.type === 'fence');
    window.mbrd.vp.setView({ x, y }, 3);
  });
  // How far the border stands out from the box the board has for it, each side in world units.
  const out = () => app.evaluate(() => {
    const { vp, board } = window.mbrd, it = board.items.find(i => i.type === 'fence');
    const r = document.querySelector(`#world .item[data-id="${it.id}"] .fence-card`).getBoundingClientRect();
    const a = vp.toScreen(it.x - it.w / 2, it.y + it.h / 2), z = vp.toScreen(it.x + it.w / 2, it.y - it.h / 2);
    return [a.x + vp.left - r.left, a.y + vp.top - r.top, r.right - z.x - vp.left, r.bottom - z.y - vp.top]
      .map(d => Math.round(d / vp.zoom) + 0);
  });
  await app.evaluate(() => window.mbrd.cmds.setWhimsy(1));
  await expect.poll(out).toEqual([0, 0, 0, 0]);
  await app.evaluate(() => window.mbrd.cmds.setWhimsy(2));
  // Under the 5 between two cards, or it would go under the ones outside.
  await expect.poll(out).toEqual([4, 4, 4, 4]);
});

// Firefox aims a paste at the text last chosen, here in the box that has just closed.
test('a collage put on the board can be copied and pasted at once', async ({ app }) => {
  await app.evaluate(() => { void window.mbrd.cmds.collage(); });
  await app.locator('#collage-put:enabled').click({ timeout: 30_000 });
  const images = async () => (await items(app)).filter(i => i.type === 'image').length;
  await expect.poll(images).toBe(1);
  await expect(app.locator('#collage')).toBeHidden();
  await app.keyboard.press('Control+c');
  await app.keyboard.press('Control+v');
  await expect.poll(images).toBe(2);
});

test('switching Canvas and Feed plays no exit or entrance on the hint cards',async ({ app }) => {
  await settle(app);
  for (const mode of ['mobile', 'desktop']) {
    const played = await app.evaluate(mode => {
      window.mbrd.cmds.setBoardMode(mode);
      return {
        mode: window.mbrd.board.layoutMode,
        exits: document.querySelectorAll('#exit-layer .exit-anim').length,
        entrances: document.getAnimations().filter(a => !(a instanceof CSSAnimation)
          && !(a instanceof CSSTransition) && a.effect?.target?.closest?.('.item[data-type="ghost"]')).length,
      };
    }, mode);
    expect(played).toEqual({ mode, exits: 0, entrances: 0 });
    await frames(app, 4);
  }
  await expect(app.locator('#world .item[data-type="ghost"]')).toHaveCount(4);
});

for (const mode of ['desktop', 'mobile']) {
  test(`the hint card's rows pick files, ask for a link and start a note (${mode})`, async ({ app }) => {
    await app.evaluate(mode => window.mbrd.cmds.setBoardMode(mode), mode);
    await settle(app);
    const row = name => app.locator(mode === 'mobile' ? '#mobile-feed' : '#world').getByRole('button', { name });
    const choosing = app.waitForEvent('filechooser');
    await row('Drop files anywhere').click();
    await choosing;
    await row('Add a link').click();
    const link = app.locator('dialog[open] input[type="url"]');
    await expect(link).toBeVisible();
    await app.keyboard.press('Escape');
    await expect(link).toBeHidden();
    await row('Write a note').click();
    await expect.poll(async () => (await items(app)).map(i => i.type), 'a note, and the hints gone').toEqual(['title', 'note']);
  });
}

test('zooming in lets go of the cards it leaves off screen, and zooming out brings them back', async ({ app }) => {
  const ids = [];
  for (let k = 0; k < 24; k++) ids.push(await sticker(app, -3000 + (k % 8) * 850, -1500 + Math.floor(k / 8) * 1500));
  const cards = app.locator('#world .item[data-type="sticker"]');
  await cmd(app, 'fit');
  await expect(cards, 'the whole board is in view').toHaveCount(ids.length);
  const wide = await view(app);
  const other = await note(app, 2900, 1500, 'leaning');
  const lean = () => app.locator(`#world .item[data-id="${other}"]`).evaluate(el => el.style.getPropertyValue('--item-tilt'));
  const hung = await lean();
  // The centre of the board, so the view stays inside what the fit covered.
  await app.evaluate(v => window.mbrd.vp.setView({ x: v.x, y: v.y }, 1), wide);
  await expect.poll(() => cards.count(), 'only what is near the view stays').toBeLessThan(ids.length / 2);
  await expect(app.locator(`#world .item[data-id="${other}"]`)).toHaveCount(0);
  await app.evaluate(v => window.mbrd.vp.setView({ x: v.x, y: v.y }, v.zoom), wide);
  await expect(cards).toHaveCount(ids.length);
  expect(await lean(), 'a card comes back leaning as it did').toBe(hung);
});

test('an edit redraws only the marks it changed on the Timeline', async ({ app }) => {
  if (await app.locator('#timeline-strip').isHidden()) await cmd(app, 'timeline');
  // Two kinds in turn, since like steps in a row share a mark.
  for (let k = 0; k < 2; k++) {
    await sticker(app, k * 300, 0);
    await cmd(app, 'renameBoard', `Board ${k}`);
  }
  const mark = n => app.locator(`.tl-step[data-at="${n}"]`);
  await mark(1).evaluate(el => { el.dataset.kept = 'yes'; });
  await sticker(app, 1500, 0);
  await expect(mark(5)).toHaveClass(/is-at/);
  await expect(app.locator('.tl-step.is-at'), 'the mark before it lets go').toHaveCount(1);
  await expect(mark(1), 'and the first is the one that was there').toHaveAttribute('data-kept', 'yes');
  await cmd(app, 'undo');
  await expect(mark(4)).toHaveClass(/is-at/);
  await expect(mark(5)).toHaveClass(/is-ahead/);
  expect(await app.locator('.tl-step').evaluateAll(els => els.map(el => Number(el.dataset.at)))).toEqual([0, 1, 2, 3, 4, 5]);
});

test('like steps in a row share a mark, which says what they did and opens to them', async ({ app }) => {
  if (await app.locator('#timeline-strip').isHidden()) await cmd(app, 'timeline');
  for (let k = 0; k < 5; k++) await sticker(app, k * 300, 0);
  const run = app.locator('.tl-run'), at = () => app.locator('.tl-step[data-at]').evaluateAll(els => els.map(el => Number(el.dataset.at)));
  await expect(run).toHaveText('5');
  expect(await at()).toEqual([0, 5]);
  await run.hover();
  await expect(app.locator('.tl-tip')).toContainText('Added 5 times');
  await run.click();
  expect(await at()).toEqual([0, 1, 2, 3, 4, 5]);
  await app.locator('.tl-step[data-at="2"]').click();
  await expect(app.locator('.tl-step.is-at')).toHaveAttribute('data-at', '2');
  await app.locator('.tl-step[aria-label^="Close"]').click();
  // The playhead parts the run: two behind it, three ahead.
  expect(await at()).toEqual([0, 1, 2, 5]);
  await expect(run).toHaveClass(/is-ahead/);
});

test('Rearrange with "keep cards below the title card" hangs the block under the title', async ({ app }) => {
  await app.evaluate(() => window.mbrd.cmds.setSetting('belowTitle', 'on'));
  // Spiral, the default, is a disc: its top must be cut flat.
  expect(await app.evaluate(() => window.mbrd.board.arrangement)).toBe('spiral');
  // Cards of one size: with mixed sizes a single tall card can still reach the
  // cut alone, which the seeded shape test in tests/layout.test.js rules out.
  for (let k = 0; k < 24; k++) await sticker(app, -1200 + k * 100, -700);
  await cmd(app, 'rearrange');
  const out = await app.evaluate(() => {
    const ext = it => {
      const r = ((it.rot || 0) * Math.PI) / 180;
      const c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r));
      return { hw: (it.w * c + it.h * s) / 2, hh: (it.w * s + it.h * c) / 2 };
    };
    const title = window.mbrd.board.items.find(it => it.type === 'title');
    const cards = window.mbrd.board.items.filter(it => it.type === 'sticker');
    const tops = cards.map(it => it.y + ext(it).hh);
    const lefts = cards.map(it => it.x - ext(it).hw);
    const rights = cards.map(it => it.x + ext(it).hw);
    const top = Math.max(...tops);
    // The cards flush with the block's top, and with its bottom: the cut edge
    // has a row, the round one a card or two.
    const row = cards.filter((_, k) => tops[k] > top - 2);
    const feet = cards.map(it => it.y - ext(it).hh);
    const bottom = Math.min(...feet);
    return {
      lastRow: feet.filter(f => f < bottom + 2).length,
      foot: title.y - ext(title).hh,
      titleX: title.x,
      top,
      middle: (Math.min(...lefts) + Math.max(...rights)) / 2,
      firstRow: row.length,
      step: window.mbrd.board.settings.gridStep || 64,
    };
  });
  // Every card below the title's foot.
  expect(out.top).toBeLessThanOrEqual(out.foot);
  // The block starts one grid step under the foot, with no gap beyond that...
  expect(out.foot - out.top).toBeLessThanOrEqual(out.step * 1.5);
  // ...is centred under the title...
  expect(Math.abs(out.middle - out.titleX)).toBeLessThanOrEqual(out.step);
  // ...and its top is cut flat, not its bottom.
  expect(out.firstRow).toBeGreaterThanOrEqual(3);
  expect(out.firstRow).toBeGreaterThan(out.lastRow);
});
