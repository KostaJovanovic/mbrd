// The move from the old address to mbrd.app (ui/moving.ts), with both addresses answered
// from web/ and a bundle built here with MOVING on. What must hold: every board and the
// settings arrive, the old address keeps its own, and it only sends people on afterwards.
// Needs the root's npm install, for esbuild.

import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { test as base, expect, note, items, cmd } from './harness.js';

const OLD = 'https://mbrd.valjdakosta.com/', NEW = 'https://mbrd.app/';
const WEB = fileURLToPath(new URL('../web/', import.meta.url));

const test = base.extend({
  bundle: [async ({}, use) => {
    const { build } = await import('esbuild');
    const { outputFiles } = await build({
      entryPoints: [WEB + 'assets/js/main.ts'], bundle: true, format: 'esm', target: 'es2022', write: false,
      plugins: [{
        name: 'moving-on',
        setup: b => b.onLoad({ filter: /cloud[\\/]config\.ts$/ }, async ({ path }) => {
          const text = await readFile(path, 'utf8');
          const on = text.replace(/MOVING: boolean = \w+/, 'MOVING: boolean = true');
          if (!on.includes('MOVING: boolean = true')) throw new Error('config.ts has no MOVING to turn on');
          return { contents: on, loader: 'ts' };
        }),
      }],
    });
    await use(outputFiles[0].text);
  }, { scope: 'worker' }],
  sites: async ({ context, bundle }, use) => {
    // The policy the host sends: the move must work under it.
    const policy = /^ {2}Content-Security-Policy: (.*)/m.exec(await readFile(WEB + '_headers', 'utf8'))[1].trim();
    for (const site of [OLD, NEW]) {
      await context.route(site + '**', async route => {
        const { pathname } = new URL(route.request().url());
        if (pathname === '/assets/app.js') return route.fulfill({ contentType: 'text/javascript', body: bundle });
        // Off the disk: asked of the test server, one of these hundreds now and then hangs up.
        const path = WEB + (pathname === '/' ? 'index.html' : pathname.slice(1));
        if (!existsSync(path)) return route.fulfill({ status: 404 });
        return route.fulfill({ path, headers: { 'content-security-policy': policy } });
      });
    }
    await use(context);
  },
});
test.use({ serviceWorkers: 'block' });
test.skip(({ browserName }) => browserName === 'webkit', 'Playwright WebKit on Windows stores no Blob in IndexedDB');

const booted = page => page.waitForFunction(() => !!window.mbrd?.board && !document.getElementById('splash')
  && window.mbrd.board.items.length > 0);
const notes = async page => (await items(page)).filter(i => i.type === 'note' && !i.id.startsWith('__')).map(i => i.id);
/** What the browser's store answers to `how` (an IDBObjectStore method) at this address. */
const stored = (page, store, how, ...args) => page.evaluate(([store, how, args]) => new Promise((ok, fail) => {
  const open = indexedDB.open('mbrd');
  open.onerror = () => fail(open.error);
  open.onsuccess = () => {
    const req = open.result.transaction(store).objectStore(store)[how](...args);
    req.onsuccess = () => { open.result.close(); ok(req.result); };
    req.onerror = () => fail(req.error);
  };
}), [store, how, args]);
/** The boards kept, by id. The same store has their earlier versions, under `snap`. */
const shelf = async page => (await stored(page, 'library', 'getAllKeys')).filter(k => !k.startsWith('snap')).sort();

/** Two boards at the old address, the second on screen. `#stay` keeps its question away. */
async function twoBoards(page) {
  await page.goto(OLD + '#stay');
  await booted(page);
  const first = await note(page, 0, 0, 'first');
  await cmd(page, 'new');
  const second = await note(page, 0, 0, 'second');
  await page.evaluate(() => localStorage.setItem('mbrd.wheelMode', 'zoom'));
  await expect.poll(async () => ((await stored(page, 'kv', 'get', 'session'))?.board?.items ?? []).map(i => i.id),
    { timeout: 30_000 }).toContain(second);
  await page.goto('about:blank');
  return { first, second };
}

test('nobody with an empty browser is kept at the old address', async ({ sites }) => {
  const page = await sites.newPage();
  await page.goto(OLD + '?x=1#feed');
  await page.waitForURL(NEW + '?x=1#feed');
  await booted(page);
});

test('every board and the settings move, and the old address keeps its own', async ({ sites }) => {
  const page = await sites.newPage();
  const { first, second } = await twoBoards(page);
  await page.goto(OLD);
  await booted(page);
  const tab = sites.waitForEvent('page');
  await page.locator('#ask[open] #ask-go').click();
  const there = await tab;
  await page.waitForURL(NEW, { timeout: 40_000 });
  await booted(page);
  expect(there.isClosed()).toBe(true);
  expect(await notes(page), 'the board that was on screen is on screen').toEqual([second]);
  const came = await shelf(page);
  expect(came).toHaveLength(2);
  expect(await page.evaluate(() => localStorage.getItem('mbrd.wheelMode'))).toBe('zoom');
  // The other one opens, with what was on it.
  await cmd(page, 'library');
  await page.locator('#library .library-card:not(.is-current) .library-open').first().click();
  await expect.poll(() => notes(page)).toEqual([first]);

  // From now on the old address only sends on, and #stay still opens what is there.
  await page.goto(OLD + '?x=1');
  await page.waitForURL(NEW + '?x=1');
  await page.goto('about:blank');
  await page.goto(OLD + '#stay');
  await booted(page);
  expect(await notes(page)).toEqual([second]);
  expect(await shelf(page), 'the same boards, under the same ids').toEqual(came);
});

test('boards on no list move too, for somebody the first version sent on without them', async ({ sites }) => {
  const page = await sites.newPage();
  const { first, second } = await twoBoards(page);
  await page.goto(OLD + '#stay');
  await booted(page);
  // The board on screen is emptied, its cards in the bin, and the list is gone.
  await page.evaluate(id => { window.mbrd.selection.add(id); }, second);
  await cmd(page, 'deleteSelection');
  await expect.poll(async () => (await stored(page, 'kv', 'get', 'session'))?.board?.items?.some(i => i.id === second), { timeout: 30_000 }).toBeFalsy();
  await page.goto(OLD + 'robots.txt');
  await page.evaluate(() => new Promise(ok => {
    localStorage.setItem('mbrd.moved', '1');
    const open = indexedDB.open('mbrd');
    open.onsuccess = () => {
      const t = open.result.transaction('kv', 'readwrite');
      t.objectStore('kv').delete('library-index');
      t.oncomplete = () => { open.result.close(); ok(); };
    };
  }));
  await page.goto(OLD);
  await page.locator('#ask[open] #ask-go').click();
  await page.waitForURL(NEW, { timeout: 40_000 });
  await booted(page);
  expect(await notes(page), 'the board that came is on screen').toEqual([first]);
  // The list it was on had its picture too; the board carries its own.
  await cmd(page, 'new');
  await page.evaluate(() => new Promise(ok => {
    const open = indexedDB.open('mbrd');
    open.onsuccess = () => {
      const kv = open.result.transaction('kv', 'readwrite').objectStore('kv');
      const list = kv.get('library-index');
      list.onsuccess = () => { kv.put(list.result.map(row => ({ ...row, thumb: null })), 'library-index'); };
      kv.transaction.oncomplete = () => { open.result.close(); ok(); };
    };
  }));
  await cmd(page, 'library');
  await expect(page.locator('#library .library-card:not(.is-current) .library-thumb img')).toHaveCount(1);
});

test('a board the new address cannot take keeps the person at the old one', async ({ sites }) => {
  const page = await sites.newPage();
  await twoBoards(page);
  await page.goto(OLD + 'robots.txt');
  const [id] = await shelf(page);
  await page.evaluate(id => new Promise(ok => {
    const open = indexedDB.open('mbrd');
    open.onsuccess = () => {
      const t = open.result.transaction('library', 'readwrite');
      t.objectStore('library').put(new Blob(['not a board']), id);
      t.oncomplete = () => { open.result.close(); ok(); };
    };
  }), id);
  await page.goto(OLD);
  await page.locator('#ask[open] #ask-go').click();
  await expect(page.locator('#toast')).toContainText('could not be moved', { timeout: 40_000 });
  expect(new URL(page.url()).origin + '/').toBe(OLD);
  expect(await page.evaluate(() => localStorage.getItem('mbrd.movedAll'))).toBe(null);
});

test('Find old boards at the new address brings them in beside what is there, once', async ({ sites }) => {
  const page = await sites.newPage();
  await twoBoards(page);
  // A copy of the app saved long ago, which would answer in place of the newest.
  await page.goto(OLD + 'robots.txt');
  await page.evaluate(() => caches.open('mbrd-v0.1'));
  await page.goto(NEW);
  await booted(page);
  const here = await note(page, 0, 0, 'made here');
  await page.evaluate(() => localStorage.setItem('mbrd.wheelMode', 'scroll'));
  await cmd(page, 'library');
  const card = page.locator('.library-foot button', { hasText: 'Find old boards' });
  const tab = sites.waitForEvent('page');
  await card.click();
  const there = await tab;
  await expect(page.locator('#toast')).toContainText('Brought back 2 boards', { timeout: 40_000 });
  await expect.poll(() => there.isClosed()).toBe(true);
  await expect(page.locator('#library .library-card')).toHaveCount(3);
  await expect(card, 'asked once, the card goes').toHaveCount(0);
  expect(await notes(page), 'the board on screen stays').toEqual([here]);
  expect(await page.evaluate(() => localStorage.getItem('mbrd.wheelMode')), 'and so do the settings').toBe('scroll');

  // Asked again, as in a browser that forgot: nothing comes twice.
  await page.evaluate(() => localStorage.removeItem('mbrd.askedOldSite'));
  await page.reload();
  await booted(page);
  await cmd(page, 'library');
  await card.click();
  await expect(page.locator('#toast')).toContainText('No other boards', { timeout: 40_000 });
  await expect(page.locator('#library .library-card')).toHaveCount(3);
  // The old address still has its own.
  await page.goto(OLD + '#stay');
  await booted(page);
  expect(await shelf(page)).toHaveLength(2);
  expect(await page.evaluate(() => caches.keys()), 'the saved copy went').toEqual([]);
});

test('Find old boards with an empty old address, and with its tab closed half way', async ({ sites }) => {
  const page = await sites.newPage();
  await page.goto(NEW);
  await booted(page);
  await cmd(page, 'library');
  const card = page.locator('.library-foot button', { hasText: 'Find old boards' });
  const tab = sites.waitForEvent('page');
  await card.click();
  await (await tab).close();
  await expect(page.locator('#toast')).toContainText('Nothing was lost');
  await expect(card, 'it can be tried again').toHaveCount(1);
  await card.click();
  await expect(page.locator('#toast')).toContainText('No other boards', { timeout: 40_000 });
  await expect(card).toHaveCount(0);
});

test('Not now, and a new tab closed half way, leave everything where it is', async ({ sites }) => {
  const page = await sites.newPage();
  const { second } = await twoBoards(page);
  await page.goto(OLD);
  await booted(page);
  await page.locator('#ask[open] #ask-cancel').click();
  expect(await notes(page)).toEqual([second]);
  await page.reload();
  await booted(page);
  const tab = sites.waitForEvent('page');
  await page.locator('#ask[open] #ask-go').click();
  await (await tab).close();
  await expect(page.locator('#toast')).toContainText('They are all still here');
  expect(new URL(page.url()).origin + '/').toBe(OLD);
  expect(await notes(page)).toEqual([second]);
});
