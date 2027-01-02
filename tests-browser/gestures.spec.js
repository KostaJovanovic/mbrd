// Canvas gestures with a mouse, wheel and keyboard: move, the slop that keeps
// a click a click, Alt-copy, marquee, pan by middle and right press, zoom about
// the cursor, resize grips, nudging and the Escape chain. Positions are read
// back through window.mbrd; the input is real.

import {
  test, expect, sticker, note, item, items, view, selected, toClient, drag, frames, cmd, boot,
} from './harness.js';

test('a dragged card moves by the pointer and comes back on one undo', async ({ app }) => {
  const id = await sticker(app, -200, -150);
  const at = await toClient(app, -200, -150);
  const { zoom } = await view(app);
  await drag(app, at, { x: at.x + 120, y: at.y + 60 });
  const moved = await item(app, id);
  expect(moved.x).toBeCloseTo(-200 + 120 / zoom, 0);
  // World y runs up, screen y down.
  expect(moved.y).toBeCloseTo(-150 - 60 / zoom, 0);
  await cmd(app, 'undo');
  expect(await item(app, id)).toMatchObject({ x: -200, y: -150 });
});

test('a swatch says its number once, and a name of its own under it', async ({ app }) => {
  await cmd(app, 'addSwatchOf', '#3f6f69');
  const { id } = (await items(app)).at(-1);
  const card = app.locator(`#world .item[data-id="${id}"]`);
  const number = card.locator('.swatch-hex');
  await expect(number).toHaveText('#3F6F69');
  await expect(card.locator('.item-label')).toBeHidden();
  const at = await card.boundingBox();
  await app.mouse.click(at.x + at.width / 2, at.y + at.height / 3);
  await app.keyboard.press('F2');
  await app.keyboard.press('ControlOrMeta+a');
  await app.keyboard.type('Front door');
  await app.keyboard.press('Enter');
  const plate = card.locator('.item-label');
  await expect(plate).toHaveText('Front door');
  const [over, under] = [await number.boundingBox(), await plate.boundingBox()];
  expect(over.y + over.height).toBeLessThanOrEqual(under.y + 1);
});

test('a double-clicked swatch opens with its colour to copy, and Escape shuts it', async ({ app }) => {
  await app.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { window.copied = t; } } });
  });
  await cmd(app, 'addSwatchOf', '#3f6f69');
  const { id } = (await items(app)).at(-1);
  const at = await app.locator(`#world .item[data-id="${id}"]`).boundingBox();
  await app.mouse.dblclick(at.x + at.width / 2, at.y + at.height / 3);
  const box = app.locator('#swatch-box');
  await expect(box.locator('.swatch-alone .swatch-hex')).toHaveText('#3F6F69');
  const shape = await box.locator('.swatch-card').evaluate(n => [n.offsetWidth, n.offsetHeight]);
  expect(shape[0], 'square, whatever its shape on the board').toBe(shape[1]);
  await box.getByRole('button', { name: 'rgb(63, 111, 105)' }).click();
  expect(await app.evaluate(() => window.copied)).toBe('rgb(63, 111, 105)');
  await expect(box.locator('#toast')).toContainText('Copied rgb(63, 111, 105)');
  await box.getByRole('button', { name: 'Change colour' }).click();
  await app.locator('#pick-hex').fill('#E4572E');
  await app.locator('#pick-go').click();
  await expect(box.locator('.swatch-alone .swatch-hex')).toHaveText('#E4572E');
  await expect(box.getByRole('button', { name: 'rgb(228, 87, 46)' })).toBeVisible();
  await expect(app.locator(`#world .item[data-id="${id}"] .swatch-hex`)).toHaveText('#E4572E');
  await app.keyboard.press('Escape');
  await expect(box).toHaveCount(0);
  await expect(app.locator('#toast'), 'back on the page').toHaveCount(1);
});

test('a press that wanders less than the slop is a click, not a move', async ({ app }) => {
  const id = await sticker(app, 0, -150);
  await cmd(app, 'selectAll');
  await app.keyboard.press('Escape');
  const at = await toClient(app, 0, -150);
  await drag(app, at, { x: at.x + 2, y: at.y + 1 }, { steps: 2 });
  expect(await item(app, id)).toMatchObject({ x: 0, y: -150 });
  expect(await selected(app)).toEqual([id]);
});

test('Alt-drag leaves the card and drops a copy, undone in one step', async ({ app }) => {
  const id = await sticker(app, -100, -150);
  const before = (await items(app)).length;
  const at = await toClient(app, -100, -150);
  await drag(app, at, { x: at.x + 150, y: at.y }, { modifiers: ['Alt'] });
  const after = await items(app);
  expect(after.length).toBe(before + 1);
  expect(await item(app, id)).toMatchObject({ x: -100, y: -150 });
  const copy = after.find(it => it.type === 'sticker' && it.id !== id);
  expect(copy.x).toBeGreaterThan(-100 + 100);
  await cmd(app, 'undo');
  expect((await items(app)).length).toBe(before);
});

test('an undo in the middle of an Alt-drag takes the copy only', async ({ app }) => {
  const id = await sticker(app, -100, -150);
  const other = await sticker(app, 250, -150);
  const at = await toClient(app, -100, -150);
  await app.keyboard.down('Alt');
  await app.mouse.move(at.x, at.y);
  await app.mouse.down();
  await app.mouse.move(at.x + 150, at.y, { steps: 6 });
  await cmd(app, 'undo');
  await app.mouse.move(at.x + 180, at.y, { steps: 3 });
  await app.mouse.up();
  await app.keyboard.up('Alt');
  await frames(app);
  expect((await items(app)).filter(it => it.type === 'sticker').map(it => it.id)).toEqual([id, other]);
});

test('a shift-drag over empty board selects what it encloses', async ({ app }) => {
  const a = await sticker(app, -250, -200);
  const b = await sticker(app, -100, -200);
  const c = await sticker(app, 250, -200);
  await app.keyboard.press('Escape');
  await drag(app, await toClient(app, -320, -120), await toClient(app, -30, -280), { modifiers: ['Shift'] });
  const got = await selected(app);
  expect(got).toEqual(expect.arrayContaining([a, b]));
  expect(got).not.toContain(c);
});

test('a double click held and dragged selects what it encloses, and opens nothing', async ({ app }) => {
  const a = await sticker(app, -250, -200);
  const b = await sticker(app, -100, -200);
  const c = await sticker(app, 250, -200);
  const swipe = async (from, to) => {
    await app.mouse.move(from.x, from.y);
    await app.mouse.down();
    await app.mouse.up();
    await app.mouse.down();
    await app.mouse.move(from.x + 40, from.y - 20, { steps: 4 });
    await app.mouse.move(to.x, to.y, { steps: 8 });
    await frames(app);
    expect(await app.locator('#marquee').isVisible()).toBe(true);
    await app.mouse.up();
    await frames(app);
  };
  const before = await view(app);
  await app.keyboard.press('Escape');
  // Let go on b: the dblclick that ends the drag must not open it.
  await swipe(await toClient(app, -320, -120), await toClient(app, -100, -200));
  expect((await selected(app)).sort()).toEqual([a, b].sort());
  expect(await app.locator('dialog[open]').count()).toBe(0);

  // Again inside a fence, off its bar: the first click picks it, and it neither moves nor joins in.
  await app.keyboard.press('Escape');
  await cmd(app, 'selectAll');
  await cmd(app, 'fenceSelection');
  const fence = (await items(app)).find(it => it.type === 'fence');
  expect(fence, 'a fence was made').toBeTruthy();
  await app.keyboard.press('Escape');
  await app.keyboard.press('Escape');
  await swipe(await toClient(app, -320, -150), await toClient(app, -30, -280));
  const got = await selected(app);
  expect(got).toEqual(expect.arrayContaining([a, b]));
  expect(got).not.toContain(c);
  expect(got).not.toContain(fence.id);
  expect(await item(app, fence.id)).toMatchObject({ x: fence.x, y: fence.y });
  expect(await view(app)).toEqual(before);

  // And with a group picked, which the first click puts down.
  await app.keyboard.press('Escape');
  await cmd(app, 'selectAll');
  await swipe(await toClient(app, 320, -40), await toClient(app, 200, -220));
  expect(await selected(app)).toEqual([c]);
});

test('two quick drags on empty board both pan', async ({ app }) => {
  await sticker(app, 0, -150);
  const before = await view(app);
  const at = await toClient(app, 250, -50);
  for (let i = 0; i < 2; i++) await drag(app, at, { x: at.x + 8, y: at.y }, { steps: 4 });
  expect((await view(app)).x).toBeCloseTo(before.x - 16 / before.zoom, 0);
  expect(await selected(app)).toEqual([]);
});

test('Escape clears the selection, and a click on empty board does too', async ({ app }) => {
  await sticker(app, 0, -150);
  await cmd(app, 'selectAll');
  expect((await selected(app)).length).toBeGreaterThan(0);
  await app.keyboard.press('Escape');
  await frames(app);
  expect(await selected(app)).toEqual([]);
  await cmd(app, 'selectAll');
  const empty = await toClient(app, 250, -50);
  expect(await app.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('#viewport, .item')?.id,
    empty), 'the point is open board').toBe('viewport');
  await app.mouse.click(empty.x, empty.y);
  await frames(app);
  expect(await selected(app)).toEqual([]);
});

for (const button of ['middle', 'right']) {
  test(`a ${button} drag pans the view and moves no card`, async ({ app }) => {
    const id = await sticker(app, 0, -150);
    const before = await view(app);
    const at = await toClient(app, 0, -150);
    await drag(app, at, { x: at.x + 80, y: at.y + 40 }, { button });
    const after = await view(app);
    expect(after.x).toBeCloseTo(before.x - 80 / before.zoom, 0);
    expect(after.y).toBeCloseTo(before.y + 40 / before.zoom, 0);
    expect(await item(app, id)).toMatchObject({ x: 0, y: -150 });
    // A right drag that panned opens no menu at the end of it.
    expect(await app.locator('.ctx-menu:visible, .menu:visible').count()).toBe(0);
  });
}

test('a right click that does not move opens the card menu', async ({ app }) => {
  await sticker(app, 0, -150);
  const at = await toClient(app, 0, -150);
  await app.mouse.click(at.x, at.y, { button: 'right' });
  await expect(app.locator('[role="menu"]:visible').first()).toBeVisible();
  await app.keyboard.press('Escape');
  await expect(app.locator('[role="menu"]:visible')).toHaveCount(0);
});

/** A cube as an STL, dropped on the board and being turned; its id and the middle of its stage. */
async function liveModel(app) {
  const id = (await app.evaluate(async () => {
    const quads = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]];
    const at = n => `vertex ${n & 1} ${(n >> 1) & 1} ${n >> 2}`;
    const facet = c => `facet normal 0 0 0\nouter loop\n${c.map(at).join('\n')}\nendloop\nendfacet`;
    const stl = `solid c\n${quads.flatMap(([a, b, c, d]) => [facet([a, b, c]), facet([a, c, d])]).join('\n')}\nendsolid c\n`;
    const data = new DataTransfer();
    data.items.add(new File([stl], 'cube.stl'));
    document.getElementById('viewport').dispatchEvent(new DragEvent('drop', { dataTransfer: data, clientX: 640, clientY: 330, bubbles: true, cancelable: true }));
    while (!window.mbrd.board.items.some(i => i.type === 'model' && i.meta?.shot)) await new Promise(requestAnimationFrame);
    const { id } = window.mbrd.board.items.find(i => i.type === 'model');
    window.mbrd.selection.has(id) || window.mbrd.cmds.selectAll();
    window.mbrd.cmds.rotateModel(id);
    return id;
  }));
  const stage = app.locator(`.item[data-id="${id}"] .is-loaded canvas.model-stage`);
  await expect(stage).toBeVisible();
  await frames(app, 4);
  const box = await stage.boundingBox();
  return { id, at: { x: box.x + box.width / 2, y: box.y + box.height / 2 } };
}

/** Where the model is drawn on its stage: the middle of its ink and its width, in screen px. */
const drawn = (app, id) => app.evaluate(id => {
  const c = document.querySelector(`.item[data-id="${id}"] canvas.model-stage`);
  const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
  let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1;
  for (let i = 3, n = 0; i < data.length; i += 4, n++) {
    if (data[i] < 128) continue;
    const x = n % c.width, y = Math.floor(n / c.width);
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  const k = c.getBoundingClientRect().width / c.width;
  return { x: (x0 + x1) / 2 * k, y: (y0 + y1) / 2 * k, wide: (x1 - x0) * k };
}, id);

test('a right drag slides a live model under the hand, and a right click there is still the menu', async ({ app }) => {
  const { id, at } = await liveModel(app);
  const board = await view(app), from = await drawn(app, id);
  await drag(app, at, { x: at.x + 14, y: at.y - 10 }, { button: 'right' });
  const to = await drawn(app, id);
  expect(Math.abs(to.x - from.x - 14)).toBeLessThan(3);
  expect(Math.abs(to.y - from.y + 10)).toBeLessThan(3);
  expect(Math.abs(to.wide - from.wide)).toBeLessThan(3);
  expect(await view(app)).toEqual(board);
  await expect(app.locator('[role="menu"]:visible')).toHaveCount(0);
  // Windows' own menu event is swallowed for half a second after a drag.
  await app.waitForTimeout(600);
  await app.mouse.click(at.x, at.y, { button: 'right' });
  await expect(app.locator('[role="menu"]:visible').first()).toBeVisible();
  await app.keyboard.press('Escape');
  expect(await drawn(app, id)).toEqual(to);
  // Put down, the card keeps where it was slid.
  await expect(app.locator('[role="menu"]:visible')).toHaveCount(0);
  await app.mouse.click(1100, 450);
  await expect.poll(() => app.evaluate(id => window.mbrd.board.items.find(i => i.id === id).meta.view.x, id)).toBeGreaterThan(0.05);
});

test('two fingers slide a live model, one turns it, and a pad swipe slides it too', async ({ app }) => {
  const { id, at } = await liveModel(app);
  const board = await view(app), from = await drawn(app, id);
  const finger = (type, pointerId, dx, dy) => app.evaluate(({ id, type, pointerId, x, y }) => document.querySelector(`.item[data-id="${id}"] canvas.model-stage`)
    .dispatchEvent(new PointerEvent(type, { pointerId, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true })), { id, type, pointerId, x: at.x + dx, y: at.y + dy });
  await finger('pointerdown', 11, -10, 0);
  await finger('pointerdown', 12, 10, 0);
  await finger('pointermove', 11, 2, 8);
  await finger('pointermove', 12, 22, 8);
  const to = await drawn(app, id);
  expect(Math.abs(to.x - from.x - 12)).toBeLessThan(3);
  expect(Math.abs(to.y - from.y - 8)).toBeLessThan(3);
  await finger('pointerup', 12, 22, 8);
  await finger('pointermove', 11, 42, 8);
  expect(Math.abs((await drawn(app, id)).wide - to.wide)).toBeGreaterThan(0.5);
  await finger('pointerup', 11, 42, 8);
  const before = await drawn(app, id);
  await app.evaluate(({ id, at }) => { for (let n = 0; n < 4; n++) document.querySelector(`.item[data-id="${id}"] canvas.model-stage`).dispatchEvent(new WheelEvent('wheel', { deltaX: 3, deltaY: 1, clientX: at.x, clientY: at.y, bubbles: true, cancelable: true })); }, { id, at });
  expect((await drawn(app, id)).x).toBeLessThan(before.x - 5);
  expect(await view(app)).toEqual(board);
});

test('the wheel zooms about the cursor', async ({ app }) => {
  const at = { x: 900, y: 300 };
  const under = await app.evaluate(({ x, y }) => window.mbrd.vp.toWorld(x, y), at);
  const before = await view(app);
  await app.mouse.move(at.x, at.y);
  await app.mouse.wheel(0, -120);
  await expect.poll(async () => (await view(app)).zoom).toBeGreaterThan(before.zoom);
  // Settled: the zoom animates.
  await app.waitForTimeout(500);
  const still = await app.evaluate(({ x, y }) => window.mbrd.vp.toWorld(x, y), at);
  expect(still.x).toBeCloseTo(under.x, 0);
  expect(still.y).toBeCloseTo(under.y, 0);
});

test('a selected card grows from its corner grip', async ({ app }) => {
  // A note: stickers keep their aspect.
  const id = await note(app, 0, -150);
  await app.keyboard.press('Escape');
  const box = await item(app, id);
  const corner = await toClient(app, box.x + box.w / 2, box.y - box.h / 2);
  await app.mouse.click(corner.x - 20, corner.y - 20);
  await frames(app);
  const grip = app.locator(`.item[data-id="${id}"] > .grip[data-g="se"]`);
  await expect(grip).toHaveCount(1);
  const g = await grip.boundingBox();
  await drag(app, { x: g.x + g.width / 2, y: g.y + g.height / 2 },
    { x: g.x + g.width / 2 + 100, y: g.y + g.height / 2 + 60 });
  const grown = await item(app, id);
  expect(grown.w).toBeGreaterThan(box.w + 50);
  expect(grown.h).toBeGreaterThan(box.h + 20);
  await cmd(app, 'undo');
  expect(await item(app, id)).toMatchObject({ w: box.w, h: box.h });
});

test('the TV comes at four tiles by three and goes no smaller', async ({ app }) => {
  await app.evaluate(() => localStorage.setItem('mbrd.tv', '{"state":"on"}'));
  await boot(app);
  const tv = async () => (await items(app)).find(it => it.type === 'tv');
  const { id, w, h } = await tv();
  const step = await app.evaluate(() => window.mbrd.board.settings.gridStep);
  expect({ w, h }).toEqual({ w: 4 * step, h: 3 * step });
  for (const snap of [false, true]) {
    await app.evaluate(on => { window.mbrd.board.settings.snap = on; }, snap);
    const seam = snap ? 0.08 * step : 0;
    await cmd(app, 'fit');
    await app.waitForTimeout(800);
    const box = await tv();
    await app.mouse.click(...Object.values(await toClient(app, box.x, box.y)));
    await frames(app);
    const pull = async (grip, dx, dy) => {
      const g = await app.locator(`.item[data-id="${id}"] > .grip[data-g="${grip}"]`).boundingBox();
      const at = { x: g.x + g.width / 2, y: g.y + g.height / 2 };
      await drag(app, at, { x: at.x + dx, y: at.y + dy });
      return tv();
    };
    expect((await pull('nw', -120, -90)).w).toBeGreaterThan(5 * step);
    for (const [grip, dx, dy] of [['nw', 400, 300], ['w', 300, 0], ['n', 0, 300]]) {
      const small = await pull(grip, dx, dy);
      expect(small.w, `${grip}, snap ${snap}`).toBeCloseTo(4 * step - seam, 0);
      expect(small.h, `${grip}, snap ${snap}`).toBeCloseTo(3 * step - seam, 0);
    }
  }
});

test('arrow presses nudge a card and fold into one undo step', async ({ app }) => {
  const id = await sticker(app, 0, -150);
  await app.mouse.click(...Object.values(await toClient(app, 0, -150)));
  for (let k = 0; k < 4; k++) await app.keyboard.press('ArrowRight');
  await frames(app);
  const moved = await item(app, id);
  expect(moved.x).toBeGreaterThan(0);
  await cmd(app, 'undo');
  expect(await item(app, id)).toMatchObject({ x: 0, y: -150 });
});

test('Delete removes the selection and undo brings it back', async ({ app }) => {
  const id = await sticker(app, 0, -150);
  await app.mouse.click(...Object.values(await toClient(app, 0, -150)));
  await app.keyboard.press('Delete');
  await frames(app);
  expect(await item(app, id)).toBeUndefined();
  await cmd(app, 'undo');
  expect(await item(app, id)).toBeTruthy();
});

test('two selected cards connect, and the join survives undo and redo', async ({ app }) => {
  // Notes: a sticker is a mark and takes no line.
  const a = await note(app, -200, -150, 'one');
  const b = await note(app, 200, -150, 'two');
  const pa = await toClient(app, -200, -150);
  const pb = await toClient(app, 200, -150);
  await app.mouse.click(pa.x, pa.y);
  await app.keyboard.down('Shift');
  await app.mouse.click(pb.x, pb.y);
  await app.keyboard.up('Shift');
  expect((await selected(app)).sort()).toEqual([a, b].sort());
  await cmd(app, 'connectSelection');
  const joined = () => app.evaluate(([a, b]) => window.mbrd.board.connections
    .some(c => (c[0] === a && c[1] === b) || (c[0] === b && c[1] === a)), [a, b]);
  expect(await joined()).toBe(true);
  await cmd(app, 'undo');
  expect(await joined()).toBe(false);
  await cmd(app, 'redo');
  expect(await joined()).toBe(true);
});

test('a card lifted off the one it is joined to shows its line while it is still held', async ({ app }) => {
  await note(app, -200, -150, 'one');
  await note(app, 200, -150, 'two');
  await cmd(app, 'selectAll');
  await cmd(app, 'connectSelection');
  await app.keyboard.press('Escape');
  const left = await toClient(app, -200, -150);
  const right = await toClient(app, 200, -150);
  // Over 0.1: a line dims to 0.18 under its bright copy while the mouse rests on a card.
  const lines = () => app.evaluate(() => [...document.querySelectorAll('#web .web-bulk, #web .thread')]
    .filter(p => p.getAttribute('d') && p.checkVisibility() && getComputedStyle(p).opacity > 0.1).length);
  await expect.poll(lines).toBe(1);
  // On top of the other it is stuck to it, and a stuck note has no line.
  await drag(app, right, { x: left.x + 10, y: left.y + 10 });
  await expect.poll(lines).toBe(0);
  await app.mouse.move(left.x + 10, left.y + 10);
  await app.mouse.down();
  await app.mouse.move(right.x, right.y, { steps: 12 });
  await expect.poll(lines).toBe(1);
  // Held back over the other, it is as hidden as before.
  await app.mouse.move(left.x + 10, left.y + 10, { steps: 12 });
  await expect.poll(lines).toBe(0);
  await app.mouse.move(right.x, right.y, { steps: 12 });
  await app.mouse.up();
  await expect.poll(lines).toBe(1);
});

test('a middle press mid-drag still commits the move', async({ app }) => {
  const id = await sticker(app, 0, -150);
  const at = await toClient(app, 0, -150);
  await app.mouse.move(at.x, at.y);
  await app.mouse.down();
  await app.mouse.move(at.x + 100, at.y, { steps: 8 });
  await app.mouse.down({ button: 'middle' });
  await app.mouse.up({ button: 'middle' });
  await app.mouse.up();
  await frames(app);
  expect((await item(app, id)).x).toBeGreaterThan(50);
});
