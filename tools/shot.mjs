// The app in a headless browser, for one-off checks, pictures and timings.
// Serves web/ on a free port, opens it in the installed Edge (no download) and
// waits for the board by condition, never by a fixed sleep. Import openApp(),
// or run it for a picture: node tools/shot.mjs out.png [#bench]
// Playwright comes from desktop/node_modules, as in tools/smoke.mjs.

import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { serve } from './web-server.mjs';

const require = createRequire(new URL('../desktop/package.json', import.meta.url));

/** `page` is ready to use and gives up on any wait after 8 s; call close() in a
 *  finally. `context` is Playwright's: viewport, deviceScaleFactor, hasTouch. */
export async function openApp({ hash = '', context = {} } = {}) {
  const { chromium } = require('playwright');
  const server = await serve();
  let browser;
  const close = async () => { await browser?.close(); server.close(); };
  try {
    browser = await chromium.launch({ channel: 'msedge' });
    const page = await (await browser.newContext({ viewport: { width: 1600, height: 900 }, ...context })).newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror', err => console.error('page error:', err.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/${hash}`);
    await page.waitForFunction(() => !!window.mbrd?.board && !document.getElementById('splash')
      && window.mbrd.board.items.length > 0);
    return { page, close };
  } catch (err) {
    await close();
    throw err;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [out, hash] = process.argv.slice(2);
  if (!out) throw new Error('Say where the picture goes: node tools/shot.mjs out.png [#bench]');
  const { page, close } = await openApp({ hash });
  try { await page.screenshot({ path: out }); } finally { await close(); }
}
