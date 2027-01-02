// The three pictures of v1.1: a real board hosted in one browser and joined from others, through
// the version's own local introducer. Needs its tools/ and introducer/ unpacked beside web/:
//   git archive <hash> web tools introducer | tar x -C J:/cache/temp/mbrd-old/1150
import { spawn } from 'node:child_process';
import { OUT, browserOf, shotOf } from './lib.mjs';

const N = process.argv[2] ?? '1150', PORT = 6291, URL_ = `http://localhost:${PORT}/`;
const server = spawn(process.execPath, ['tools/meet-server.mjs', String(PORT)], { cwd: `J:/cache/temp/mbrd-old/${N}`, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise(ok => server.stdout.once('data', ok));
const browser = await browserOf();
const peek = (p, n) => p.screenshot({ path: `J:/cache/temp/peek/v11-${n}.png`, scale: 'css' });
const look = JSON.stringify({ whimsy: 0 });
async function person(url, prefs = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'] });
  await ctx.addInitScript(p => { for (const [k, v] of Object.entries(p)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v); }, { 'mbrd.appearance': look, 'mbrd.timeline': '0', ...prefs });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', e => console.log('  page error', e.message.slice(0, 160)));
  await page.goto(url);
  return page;
}
const answer = async (page, name) => {
  await page.locator('#ask-field').waitFor({ state: 'visible' });
  await page.locator('#ask-field').fill(name);
  await page.locator('#ask-go').click();
};
try {
  const host = await person(URL_);
  await host.waitForFunction(() => !!window.mbrd?.cmds && !document.getElementById('splash'), null, { timeout: 15000 });
  await host.evaluate(() => { void window.mbrd.cmds.exampleBoard(); });
  await host.waitForFunction(() => window.mbrd.board.items.length > 8, null, { timeout: 15000 });
  await host.waitForTimeout(1500);
  await host.evaluate(() => { void window.mbrd.cmds.host(); });
  await answer(host, 'Kata');
  await host.waitForTimeout(1500);
  await peek(host, 'hosting');
  await host.locator('button:visible', { hasText: 'Link to edit' }).first().click();
  await host.waitForTimeout(600);
  const link = await host.evaluate(() => navigator.clipboard.readText());
  console.log('link', link.replace(/#.*/, '#...'));
  await host.keyboard.press('Escape'); await host.waitForTimeout(500);
  const join = async name => { const p = await person(link); await p.waitForTimeout(800); await answer(p, name); return p; };
  const guests = [];
  for (const name of ['Ana', 'Marko']) { guests.push(await join(name)); await host.locator('button:visible', { hasText: 'Allow' }).first().click(); await host.waitForTimeout(1500); }
  await Promise.all([join('Mira'), join('Zoe')]);
  await host.waitForTimeout(1500); await peek(host, 'waiting');
  await shotOf(host, 'v1.1-allow', { x: 1280, y: 0, w: 560 });
  await peek(guests[0], 'ana');
  globalThis.people = { host, guests };
  await (await import('./together-more.mjs').catch(() => ({}))).default?.({ host, guests, peek, shotOf });
} catch (e) { console.log('FAILED', e.message.split('\n').slice(0, 4).join(' | ')); }
await browser.close(); server.kill(); process.exit(0);
