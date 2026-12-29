// Smoke test of the real Electron app: write, relaunch, check. No fixed sleeps,
// except to see that a menu stays open;
// timeouts are ceilings. Native dialogs are hand checks. Pages are found by
// URL: the window's contents is the title bar, the board a view in it, the menu
// panel a hidden window.

import { test, expect, _electron as electron } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { mkdir, mkdtemp, readdir, readFile, rename as rename_, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// __dirname not import.meta.url: package is CJS (preload cannot be ESM).
const DESKTOP = resolve(__dirname, '..');

/** What these tests read of an item. */
type Card = { id: string, type: string, name: string, x: number, y: number, w: number, h: number, meta: Record<string, unknown>, asset: { hash?: string } | null };

/** The subset of window.mbrd this file drives (board + cmds). */
declare global {
  interface Window {
    mbrd?: {
      board: { title: string, items: Card[] };
      cmds: Record<string, (...given: string[]) => string | null | void>
        & { addStickerAt: (shape: string, at: { x: number, y: number }) => void };
    };
  }
  /** In the main process: what was dragged out, and what was opened elsewhere. */
  var seen: { drag: string[], open: string };
}

/** Fresh userData per run so the test and real boards never mix. */
async function launch(userData: string, errors: string[] = []): Promise<ElectronApplication> {
  // Playwright wants Record<string, string>; filter out undefined values.
  const env = Object.fromEntries(
    Object.entries(process.env).filter((pair): pair is [string, string] => pair[1] !== undefined));
  // Electron-based editors set this, making the binary boot as plain Node.
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: [DESKTOP, `--user-data-dir=${userData}`], env });
  // Attached here, or an error during the boot is over before anyone listens.
  const watch = (page: Page) => {
    page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
    page.on('pageerror', err => errors.push(String(err)));
  };
  app.windows().forEach(watch);
  app.on('window', watch);
  return app;
}

// protocol.ts's APP_INDEX and APP_CHROME. Written out: importing protocol.ts
// here would import Electron into the test runner.
const BOARD_URL = 'app://mbrd/index.html';
const BAR_URL = 'app://mbrd/__chrome/titlebar.html';
const PANEL_URL = 'app://mbrd/__chrome/panel.html';

/** The page whose URL starts with `prefix`, once there is one. */
async function pageAt(app: ElectronApplication, prefix: string): Promise<Page> {
  const find = () => app.windows().find(p => p.url().startsWith(prefix));
  await expect.poll(() => !!find(), { timeout: 60_000, message: `a page at ${prefix}` }).toBe(true);
  const page = find();
  if (!page) throw new Error(`the page at ${prefix} went away`);
  return page;
}

/** window.mbrd exists before start() shows the board, so wait for a card: the
 *  stored board's or a first run's title card. */
async function ready(app: ElectronApplication) {
  const page = await pageAt(app, BOARD_URL);
  await page.waitForFunction(() => (window.mbrd?.board.items.length ?? 0) > 0, undefined, { timeout: 60_000 });
  return page;
}

test('a board written on one run comes back on the next', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'mbrd-smoke-'));

  try {
    // Run one.
    let app = await launch(userData);
    let page = await ready(app);

    // Title is in board.json — surviving a relaunch proves the store round trip.
    await page.evaluate(() => {
      window.mbrd!.board.title = 'Smoke test board';
    });
    await stick(page);

    const noted = await page.evaluate(() => window.mbrd!.board.items.length);
    expect(noted, 'a card was added').toBeGreaterThan(0);

    // Close (not kill) — tests the flush-before-close handler in main.
    await app.close();

    // Every board is a file. A run given --user-data-dir keeps the boards
    // folder in it (boards.ts), so the test writes nothing into Documents.
    const made = (await readdir(join(userData, 'boards'))).filter(n => n.endsWith('.mbrd'));
    expect(made.length, 'the board is a file in the boards folder').toBeGreaterThan(0);

    // Run two.
    app = await launch(userData);
    page = await ready(app);

    const restored = await page.evaluate(() => ({
      title: window.mbrd!.board.title,
      items: window.mbrd!.board.items.length,
    }));

    expect(restored.title, 'the board came back by name').toBe('Smoke test board');
    expect(restored.items, 'and with what was on it').toBeGreaterThan(0);

    await app.close();
  } finally {
    await rm(userData, { recursive: true, force: true }).catch(() => {});
  }
});

test('the window boots with no error in the renderer', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'mbrd-smoke-'));
  // CSP violations surface as console errors — cheapest check that the policy works.
  const errors: string[] = [];
  const app = await launch(userData, errors);
  await ready(app);

  // Headless runners have no audio device — not this app's problem.
  const real = errors.filter(e => !/AudioContext|audio device/i.test(e));
  expect(real, 'nothing failed on the way up').toEqual([]);

  await app.close();
  await rm(userData, { recursive: true, force: true }).catch(() => {});
});

test('the title bar is its own page, and draws the menus', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'mbrd-smoke-'));
  const app = await launch(userData);
  await ready(app);
  const bar = await pageAt(app, BAR_URL);

  // Four titles means the chrome preload, the menu-model IPC and the bar's
  // script all ran under the CSP.
  await expect(bar.locator('.tb-menu')).toHaveCount(4, { timeout: 30_000 });
  // The board's furniture is not in the bar, and the bar is not in the board.
  expect(await bar.evaluate(() => !!document.getElementById('sidebar')), 'no board in the bar').toBe(false);

  await app.close();
  await rm(userData, { recursive: true, force: true }).catch(() => {});
});

test('a menu opens under the pointer and closes behind it, and a click keeps it', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'mbrd-smoke-'));
  const app = await launch(userData);
  await ready(app);
  const bar = await pageAt(app, BAR_URL);
  const panel = await pageAt(app, PANEL_URL);
  const titles = bar.locator('.tb-menu-title');
  await expect(titles).toHaveCount(4, { timeout: 30_000 });
  await expect(bar.locator('html.win-focused')).toHaveCount(1);
  // Not the window's own visibility: on Windows a closed panel stays shown, clear.
  const open = () => panel.locator('#panel:not(.is-blank)').count();
  const away = () => bar.mouse.move(600, 10);

  await titles.nth(0).hover();
  await expect.poll(open, { message: 'pointing opens it' }).toBe(1);
  const first = await panel.locator('#panel').innerText();
  await titles.nth(1).hover();
  await expect.poll(() => panel.locator('#panel').innerText(), { message: 'the next title switches' }).not.toBe(first);
  await away();
  await expect.poll(open, { message: 'leaving closes it' }).toBe(0);

  // From the title onto the list, which is another window.
  await titles.nth(0).hover();
  await expect.poll(open).toBe(1);
  await away();
  await panel.mouse.move(40, 20);
  await bar.waitForTimeout(600);
  expect(await open(), 'it stays while the pointer is on the list').toBe(1);
  await panel.mouse.move(-5, -5);
  await expect.poll(open).toBe(0);

  await titles.nth(0).click();
  await expect.poll(open).toBe(1);
  await away();
  await bar.waitForTimeout(600);
  expect(await open(), 'a clicked menu stays').toBe(1);

  await app.close();
  await rm(userData, { recursive: true, force: true }).catch(() => {});
});

test('the store is a directory of files, and the board is in it', async () => {
  // Verifies the store is real files in userData, not Chromium's IndexedDB.
  const userData = await mkdtemp(join(tmpdir(), 'mbrd-smoke-'));
  const app = await launch(userData);
  const page = await ready(app);
  await stick(page);
  await app.close();

  const session = await stat(join(userData, 'store', 'kv', 'session'));
  expect(session.size, 'a snapshot landed on disk as a file').toBeGreaterThan(0);

  await rm(userData, { recursive: true, force: true }).catch(() => {});
});

test('What Changed shows the changelog in the board window, and the board comes back', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'mbrd-smoke-'));
  const app = await launch(userData);
  const board = await ready(app);
  // Visible only: the hidden menu panel is built late.
  const windows = () => app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().filter(w => w.isVisible()).length);
  // Wait for that panel before the baseline: main.ts builds it as it first
  // shows the window, after ready() returns, so an early count reads 0.
  await expect.poll(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length),
    { timeout: 60_000, message: 'the hidden menu panel is built' }).toBeGreaterThan(1);
  const before = await windows();
  await board.evaluate(() => {
    window.mbrd!.board.title = 'Changelog trip';
    window.mbrd!.cmds.addNote();
  });

  // Drive the command programmatically — menu rows cannot be pressed by Playwright.
  await board.evaluate(() => { window.mbrd!.cmds.patchNotes(); });
  const notes = board.frameLocator('#site-page iframe');
  // The protocol handler resolved the extensionless /patch to patch.html.
  await expect(notes.locator('h1')).toHaveText('Patch notes');
  // Over the board, under the same bar: no window more than before.
  expect(await windows(), 'no second window').toBe(before);
  await pageAt(app, BAR_URL);

  // "Back to the board" (href="/"): the board never left.
  await notes.locator('a.pn-row[href="/"]').click();
  await expect(board.locator('#site-page')).toHaveCount(0);
  const back = await board.evaluate(() => ({
    title: window.mbrd!.board.title,
    items: window.mbrd!.board.items.length,
  }));
  expect(back.title, 'the board is still the same one').toBe('Changelog trip');
  expect(back.items, 'and with its note').toBeGreaterThan(0);

  // The board under the changelog is still there to answer the flush of a close.
  await board.evaluate(() => { window.mbrd!.cmds.patchNotes(); });
  await expect(notes.locator('h1')).toHaveText('Patch notes');
  const closing = Date.now();
  await app.close();
  expect(Date.now() - closing, 'the window closed without the 60 s wait').toBeLessThan(5_000);

  await rm(userData, { recursive: true, force: true }).catch(() => {});
});

test('the panel offers Check for updates, and not Get the app', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'mbrd-smoke-'));
  const app = await launch(userData);
  const board = await ready(app);

  // A row the `when` test hides carries `hidden` on its .btn-row.
  const rows = await board.evaluate(() => {
    const shown = (cmd: string) => {
      const row = document.querySelector(`[data-cmd="${cmd}"]`)?.closest<HTMLElement>('.btn-row');
      return !!row && !row.hidden;
    };
    return { check: shown('check-updates'), get: shown('get-app') };
  });
  expect(rows.check, 'Check for updates is in the panel').toBe(true);
  expect(rows.get, 'Get the app is not').toBe(false);

  await app.close();
  await rm(userData, { recursive: true, force: true }).catch(() => {});
});

/** The board pages, in the order their windows were made. */
const boards = (app: ElectronApplication) => app.windows().filter(p => p.url().startsWith(BOARD_URL));
const named = (page: Page) => page.evaluate(() => window.mbrd!.board.title);
/** A command with what it takes. */
const run = (page: Page, cmd: string, ...args: string[]) =>
  page.evaluate(({ cmd, args }) => { window.mbrd!.cmds[cmd](...args); }, { cmd, args });
const rename = (page: Page, title: string) => run(page, 'renameBoard', title);
/** Something on the board, without which it gets no file. */
const stick = (page: Page) => page.evaluate(() => { window.mbrd!.cmds.addStickerAt('star', { x: 0, y: -200 }); });
const filesIn = async (userData: string) =>
  (await readdir(join(userData, 'boards'))).filter(n => n.endsWith('.mbrd')).sort();

test('a second window has a board of its own, and one board is never in both', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'mbrd-smoke-'));
  try {
    const app = await launch(userData);
    const first = await ready(app);
    await rename(first, 'First');
    await stick(first);
    await expect.poll(() => filesIn(userData)).toEqual(['First.mbrd']);

    await first.evaluate(() => { window.mbrd!.cmds.newWindow(); });
    await expect.poll(() => boards(app).length, { timeout: 60_000 }).toBe(2);
    const second = boards(app).find(p => p !== first)!;
    await second.waitForFunction(() => (window.mbrd?.board.items.length ?? 0) > 0, undefined, { timeout: 60_000 });
    expect(await named(second), 'a new board, not the one on screen').not.toBe('First');
    await rename(second, 'Second');
    await stick(second);
    await expect.poll(() => filesIn(userData)).toEqual(['First.mbrd', 'Second.mbrd']);
    expect(await named(first), 'the first window kept its own').toBe('First');

    // The store's record is one for both windows, and names the last to save.
    const reload = async (page: Page) => {
      const loaded = page.waitForEvent('load');
      await app.evaluate(({ webContents }, url) => {
        // Flushed first, as Ctrl+R does (reloadBoard() in main.ts).
        for (const wc of webContents.getAllWebContents()) if (wc.getURL() === url) wc.send('app:close-requested');
      }, page.url());
      await page.evaluate(() => { location.reload(); });
      await loaded;
      await page.waitForFunction(() => (window.mbrd?.board.items.length ?? 0) > 0, undefined, { timeout: 60_000 });
    };
    await reload(first);
    expect(await named(first), 'each window comes back to its own board').toBe('First');
    await reload(second);
    expect(await named(second)).toBe('Second');

    // Asked for in the first window, the second one's board stays where it is.
    await first.evaluate(() => { window.mbrd!.cmds.library(); });
    const card = first.locator('.library-card', { hasText: 'Second' });
    await expect(card.locator('.library-when')).toHaveText('In another window');
    await card.locator('.library-open').click();
    await expect.poll(() => app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getFocusedWindow()?.getTitle() ?? '')).toContain('Second');
    expect(await named(first)).toBe('First');

    // A closed window's page goes with it, and its microphone and sound.
    const pages = () => app.evaluate(({ webContents }, url) =>
      webContents.getAllWebContents().filter(wc => wc.getURL().startsWith(url)).length, BOARD_URL);
    await first.evaluate(() => { window.mbrd!.cmds.newWindow(); });
    await expect.poll(pages, { timeout: 60_000 }).toBe(3);
    const third = boards(app).find(p => p !== first && p !== second)!;
    await third.waitForFunction(() => (window.mbrd?.board.items.length ?? 0) > 0, undefined, { timeout: 60_000 });
    await rename(third, 'Third');
    await stick(third);
    await expect.poll(() => filesIn(userData)).toEqual(['First.mbrd', 'Second.mbrd', 'Third.mbrd']);
    await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find(w => w.getTitle().includes('Third'))!.close(); });
    await expect.poll(pages).toBe(2);
    await rm(join(userData, 'boards', 'Third.mbrd'));

    // Both boards are written when the app quits, and neither over the other.
    await stick(second);
    const counts = [await first.evaluate(() => window.mbrd!.board.items.length), await second.evaluate(() => window.mbrd!.board.items.length)];
    await app.close();
    expect(await filesIn(userData)).toEqual(['First.mbrd', 'Second.mbrd']);

    const again = await launch(userData);
    const page = await ready(again);
    const title = await named(page);
    expect(['First', 'Second']).toContain(title);
    expect(await page.evaluate(() => window.mbrd!.board.items.length)).toBe(counts[title === 'First' ? 0 : 1]);
    await again.close();
  } finally {
    await rm(userData, { recursive: true, force: true }).catch(() => {});
  }
});

test('Stay on Top, See-through and Click Through turn on and off', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'mbrd-smoke-'));
  const app = await launch(userData);
  const page = await ready(app);
  const state = () => app.evaluate(({ BrowserWindow, globalShortcut }) => {
    const win = BrowserWindow.getAllWindows().find(w => w.getTitle().endsWith('- mbrd'))!;
    return { top: win.isAlwaysOnTop(), opacity: win.getOpacity(), wayBack: ['CmdOrCtrl+Alt+M', 'CmdOrCtrl+Alt+Shift+M'].some(k => globalShortcut.isRegistered(k)) };
  });
  await run(page, 'stayOnTop');
  await expect.poll(state).toEqual({ top: true, opacity: 1, wayBack: false });
  await run(page, 'stayOnTop');
  await run(page, 'seeThrough50');
  await expect.poll(state).toEqual({ top: false, opacity: 0.5, wayBack: false });
  await run(page, 'clickThrough');
  // Over the others, or the first click would put it behind what was clicked.
  await expect.poll(state).toEqual({ top: true, opacity: 0.5, wayBack: true });
  await run(page, 'clickThrough');
  await run(page, 'seeThrough50');
  await expect.poll(state).toEqual({ top: false, opacity: 1, wayBack: false });
  await app.close();
  await rm(userData, { recursive: true, force: true }).catch(() => {});
});

/** A square picture of one colour, as a file's bytes. */
const picture = (page: Page, colour: string, side = 64) => page.evaluate(async ([c, n]) => {
  const canvas = new OffscreenCanvas(Number(n), Number(n));
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = String(c);
  ctx.fillRect(0, 0, Number(n), Number(n));
  return [...new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer())];
}, [colour, String(side)]).then(bytes => Buffer.from(bytes));

/** Drop files on the board, as a drop from a folder does. Off the middle, where a
 *  first run's hint cards lie and would take the press. */
const drop = (page: Page, name: string, file: Buffer) => page.evaluate(({ name, bytes }) => {
  const data = new DataTransfer();
  data.items.add(new File([new Uint8Array(bytes)], name));
  const at = { clientX: innerWidth * 0.2, clientY: innerHeight * 0.6, bubbles: true, cancelable: true, dataTransfer: data };
  document.getElementById('viewport')!.dispatchEvent(new DragEvent('drop', at));
}, { name, bytes: [...file] });

const cards = (page: Page, type: string) => page.evaluate(t =>
  window.mbrd!.board.items.filter(i => i.type === t).map(i => structuredClone(i)), type);

test('a card goes out as a file, and comes back changed from another program', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'mbrd-smoke-'));
  const app = await launch(userData);
  const page = await ready(app);
  // Neither the system's drag nor its Open with box can be driven from here.
  await app.evaluate(({ webContents }) => {
    const seen: typeof globalThis.seen = { drag: [], open: '' };
    globalThis.seen = seen;
    for (const wc of webContents.getAllWebContents()) {
      wc.startDrag = ({ files, icon }) => { if (!icon || typeof icon === 'string' || icon.isEmpty()) throw new Error('no icon'); seen.drag = files ?? []; };
    }
    const child = process.getBuiltinModule('node:child_process');
    // SAFETY: outside.ts only listens on what spawn gives back.
    child.spawn = ((_cmd: string, args: string[]) => { seen.open = args.join(' '); return { on: () => {} }; }) as never;
  });
  const seen = () => app.evaluate(() => globalThis.seen);
  const red = await picture(page, 'red');
  await drop(page, 'Red one.png', red);
  // A photograph lands before it is read, and has no file to give until it is.
  await expect.poll(async () => !!(await cards(page, 'image'))[0]?.asset?.hash).toBe(true);
  const [card] = await cards(page, 'image');

  // Dragged by its middle to past the window's left edge, and the card is back where it was.
  const node = page.locator(`.item[data-id="${card.id}"]`);
  await expect.poll(() => node.evaluate(el => el.getAnimations({ subtree: true }).length), { message: 'it has landed' }).toBe(0);
  const box = (await node.boundingBox())!;
  const con: string[] = []; page.on('console', m => con.push(m.type() + ' ' + m.text()));
  await page.evaluate(() => { const l: string[] = (window as any).ev = []; for (const t of ['blur','focus','pointerdown','pointerup','pointercancel','lostpointercapture','pointermove','keydown','visibilitychange','dragstart']) addEventListener(t, (e: any) => l.push(Math.round(performance.now()) + ' ' + t + ' ' + (e.clientX ?? '') + ',' + (e.clientY ?? '') + ' b' + e.buttons + ' ' + e.isTrusted + ' ' + (e.target?.id || e.target?.className || '')), true); });
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  for (const x of [200, 40, -30]) await page.mouse.move(x, 300);
  expect((await seen()).drag, 'near the edge it is still a move').toHaveLength(0);
  await page.mouse.move(-120, 300);
  await expect.poll(async () => (await seen()).drag.length, { timeout: 6000 }).toBe(1).catch(async e => { console.log('EV', JSON.stringify(await page.evaluate(() => (window as any).ev)), JSON.stringify(box), JSON.stringify(con), await page.evaluate(() => innerWidth + 'x' + innerHeight + ' sel ' + [...window.mbrd!.selection as any].length + ' toast ' + document.querySelector('#toast')?.textContent)); throw e; });
  const [out] = (await seen()).drag;
  expect(out.endsWith('Red one.png')).toBe(true);
  expect((await readFile(out)).equals(red), 'the file is the card’s own').toBe(true);
  await page.mouse.up();
  const [back] = await cards(page, 'image');
  expect([back.x, back.y]).toEqual([card.x, card.y]);

  // Elsewhere the system opens it with no program of ours to stand in for.
  if (process.platform !== 'win32') {
    await app.close();
    await rm(userData, { recursive: true, force: true }).catch(() => {});
    return;
  }
  await run(page, 'openOutside', card.id);
  await expect.poll(async () => (await seen()).open).toContain('OpenAs_RunDLL ');
  const path = (await seen()).open.split('OpenAs_RunDLL ')[1];
  // Twice, since the card is a new one after the first; and as programs save, by a rename.
  for (const colour of ['lime', 'blue']) {
    const [was] = await cards(page, 'image');
    await writeFile(path + '.tmp', await picture(page, colour));
    await rename_(path + '.tmp', path);
    await expect.poll(async () => (await cards(page, 'image'))[0].asset?.hash).not.toBe(was.asset?.hash);
    const [now] = await cards(page, 'image');
    expect({ x: now.x, y: now.y, w: now.w, h: now.h, name: now.name }).toEqual({ x: was.x, y: was.y, w: was.w, h: was.h, name: was.name });
  }
  expect(await cards(page, 'image')).toHaveLength(1);
  await app.close();
  await rm(userData, { recursive: true, force: true }).catch(() => {});
});

test('a fence takes the new files of the folder it watches, those from while it was closed too', async () => {
  const userData = await mkdtemp(join(tmpdir(), 'mbrd-smoke-'));
  const folder = join(userData, 'shots');
  await mkdir(folder);
  let app = await launch(userData);
  let page = await ready(app);
  const red = await picture(page, 'red', 300);
  await writeFile(join(folder, 'old.png'), red);
  await drop(page, 'mine.png', red);
  await expect.poll(async () => (await cards(page, 'image')).length).toBe(1);
  await page.evaluate(() => { window.mbrd!.cmds.selectAll(); window.mbrd!.cmds.fenceSelection(); });
  await expect.poll(async () => (await cards(page, 'fence')).length).toBe(1);
  const [fence] = await cards(page, 'fence');
  await app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] });
  }, folder);
  await run(page, 'watchFolder', fence.id);
  await expect.poll(() => page.evaluate(id => window.mbrd!.cmds.watchedFolder(id), fence.id)).toBe('shots');

  const names = async () => (await cards(page, 'image')).map(c => c.name).sort();
  const inside = async () => {
    const [f] = await cards(page, 'fence');
    return (await cards(page, 'image')).every(c => Math.abs(c.x - f.x) <= f.w / 2 && Math.abs(c.y - f.y) <= f.h / 2);
  };
  await writeFile(join(folder, 'new one.png'), await picture(page, 'lime', 300));
  await expect.poll(async () => (await names()).length, { timeout: 20_000 }).toBe(2);
  expect((await names()).some(n => n.startsWith('old')), 'what was there already stays there').toBe(false);
  await expect.poll(inside).toBe(true);
  // The board is saved with it before the file counts as taken.
  await expect.poll(async () => readFile(join(userData, 'watched-folders.json'), 'utf8')).toContain('new one.png');
  const blue = await picture(page, 'blue', 300);
  await run(page, 'renameBoard', 'Watcher');
  await expect.poll(() => filesIn(userData)).toEqual(['Watcher.mbrd']);
  await app.close();

  await writeFile(join(folder, 'while closed.png'), blue);
  app = await launch(userData);
  page = await ready(app);
  // Another board the moment it lands, and back in one window: the folder and an
  // edited card catch up, and what landed is not brought again.
  await page.waitForFunction(() => {
    if (window.mbrd!.board.items.filter(i => i.type === 'image').length < 3) return false;
    window.mbrd!.cmds.new();
    return true;
  }, undefined, { timeout: 20_000 });
  await expect.poll(async () => (await names()).length).toBe(0);
  await writeFile(join(folder, 'while away.png'), await picture(page, 'white', 300));
  await page.evaluate(() => { window.mbrd!.cmds.library(); });
  await page.locator('.library-card', { hasText: 'Watcher' }).locator('.library-open').click();
  await expect.poll(async () => (await names()).length, { timeout: 20_000 }).toBe(4);
  await expect.poll(async () => readFile(join(userData, 'watched-folders.json'), 'utf8')).toContain('while away.png');
  expect(await names()).toHaveLength(4);
  await expect.poll(inside).toBe(true);
  expect(await page.evaluate(id => window.mbrd!.cmds.watchedFolder(id), fence.id)).toBe('shots');
  await app.close();
  await rm(userData, { recursive: true, force: true }).catch(() => {});
});
