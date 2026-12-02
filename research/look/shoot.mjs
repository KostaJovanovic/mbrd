// Screenshots every look option for the blind pick (index.html).
// Each option in options/*.css is injected into index.html before the app
// boots, so the canvas reads its colours from the start; the look (Whimsy,
// palette, dark) is seeded into the stored appearance the same way. Nothing
// under web/ changes: the page is served from disk through ctx.route.
//
//   node research/look/shoot.mjs              all options, every setting
//   node research/look/shoot.mjs font         one test only
//   node research/look/shoot.mjs --reshuffle  new blind letters (new key.json)
//
// Writes shots/<test>/<letter>/w<0-2>-<light|dark>-<board|list>.jpg (gitignored),
// shots/report.json (fonts, clipped text, contrast per shot), and blind.js and
// key.json beside this file. Needs desktop/node_modules (Playwright) and Edge.

import { createRequire } from 'node:module';
import { readFile, writeFile, readdir, mkdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const WEB = path.join(ROOT, 'web');
const require = createRequire(path.join(ROOT, 'desktop/package.json'));
const pw = require('playwright');

const args = process.argv.slice(2);
const reshuffle = args.includes('--reshuffle');
const only = args.find(a => !a.startsWith('--'));

const TESTS = {
  colour: 'Colour',
  font: 'Fonts',
  label: 'Small headings',
  edge: 'Shadows and edges',
};
const WHIMSY = [0, 1, 2];
const SCHEMES = ['light', 'dark'];
const VIEW = { width: 1440, height: 900 };
const WORKERS = 3;
const PALETTE_NAMES = { absinthe: 'Absinthe', tearose: 'Tea rose', orca: 'Orca' };

const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2',
  '.wasm': 'application/wasm', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json',
};

// ---- the options --------------------------------------------------------

const files = (await readdir(path.join(HERE, 'options'))).filter(f => f.endsWith('.css')).sort();
const options = [];
for (const f of files) {
  const id = f.replace(/\.css$/, '');
  const test = id.split('-')[0];
  if (!TESTS[test]) throw new Error(`${f}: no test named "${test}"`);
  const css = await readFile(path.join(HERE, 'options', f), 'utf8');
  const look = JSON.parse(css.match(/@look (\{.*?\})/)?.[1] ?? '{}');
  const stacks = [...css.matchAll(/(?:font-family|--font-[\w-]+)\s*:\s*([^;]+)/g)].map(m => m[1]).join(',');
  const families = [...new Set([...stacks.matchAll(/"([^"]+)"/g)].map(m => m[1]))]
    .filter(n => !/^(Georgia|Segoe UI)$/.test(n));
  options.push({ id, test, css, look, families, bold: id.includes('-bold-') });
}
for (const t of Object.keys(TESTS)) {
  const mine = options.filter(o => o.test === t);
  if (mine.length < 5) throw new Error(`${t}: ${mine.length} options, needs 5 or more`);
  if (mine.filter(o => o.bold).length !== 1) throw new Error(`${t}: needs exactly one bold option`);
}

// ---- the blind letters ----------------------------------------------------

const keyPath = path.join(HERE, 'key.json');
let key = existsSync(keyPath) && !reshuffle ? JSON.parse(await readFile(keyPath, 'utf8')) : {};
for (const t of Object.keys(TESTS)) {
  const ids = options.filter(o => o.test === t).map(o => o.id);
  const had = key[t] ?? {};
  // Kept only while it names exactly these options; anything else reshuffles the test.
  const same = Object.values(had).length === ids.length && ids.every(id => Object.values(had).includes(id));
  if (same) continue;
  const shuffled = [...ids].sort(() => Math.random() - 0.5);
  key[t] = Object.fromEntries(shuffled.map((id, i) => [String.fromCharCode(65 + i), id]));
}
const letterOf = id => {
  const t = id.split('-')[0];
  return Object.entries(key[t]).find(([, v]) => v === id)[0];
};
await writeFile(keyPath, JSON.stringify(key, null, 2) + '\n');
await writeFile(path.join(HERE, 'blind.js'),
  '// Written by shoot.mjs. Letters only: which option is which is in key.json, which this page never loads.\n'
  + 'window.BLIND = ' + JSON.stringify({
    // The board list carries none of the small headings, so for that test it is one screen eight times.
    tests: Object.entries(TESTS).map(([id, title]) => ({ id, title, letters: Object.keys(key[id]).sort(),
      views: id === 'label' ? ['board'] : ['board', 'list'] })),
    whimsy: WHIMSY, schemes: SCHEMES, views: ['board', 'list'],
  }, null, 2) + ';\n');

// ---- shooting -----------------------------------------------------------

// The same for every option. Setting the look records Timeline steps, and a
// palette option takes one more than a CSS option does: shown, the count of
// them would tell the blind which kind of option it is looking at. Hidden, the
// strip is as the example board opens, with its first step only.
const fontsCss = await readFile(path.join(HERE, 'fonts.css'), 'utf8')
  + '\n#timeline-strip .tl-step:not(:first-child) { display: none !important; }\n';
const indexHtml = await readFile(path.join(WEB, 'index.html'), 'utf8');

async function serve(ctx, opt) {
  const html = indexHtml.replace('</head>',
    '<link rel="stylesheet" href="/look/fonts.css">\n<link rel="stylesheet" href="/look/option.css">\n</head>');
  await ctx.route('http://mbrd.test/**', async route => {
    let p = decodeURIComponent(new URL(route.request().url()).pathname);
    if (p === '/' || p === '/index.html') return route.fulfill({ status: 200, body: html, contentType: 'text/html' });
    if (p === '/look/fonts.css') return route.fulfill({ status: 200, body: fontsCss, contentType: 'text/css' });
    if (p === '/look/option.css') return route.fulfill({ status: 200, body: opt.css, contentType: 'text/css' });
    const file = p.startsWith('/look-fonts/') ? path.join(HERE, 'fonts', path.basename(p)) : path.join(WEB, p);
    try {
      await route.fulfill({ status: 200, body: await readFile(file), contentType: TYPES[path.extname(file)] || 'application/octet-stream' });
    } catch { await route.fulfill({ status: 404, body: '' }); }
  });
}

/** What the page can say about itself: fonts, clipped labels, contrast. */
function inspect(families) {
  const fonts = families.map(f => {
    const faces = [...document.fonts].filter(ff => ff.family.replace(/"/g, '') === f);
    return { family: f, faces: faces.length, loaded: faces.filter(ff => ff.status === 'loaded').length };
  });
  const clipped = [];
  for (const el of document.querySelectorAll('#sidebar *, #library *')) {
    if (!el.firstChild || el.children.length || !el.textContent.trim()) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || r.bottom < 0 || r.top > innerHeight) continue;
    if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== 'visible') {
      clipped.push(`${el.tagName.toLowerCase()}.${[...el.classList].join('.')}: ${el.textContent.trim().slice(0, 40)}`);
    }
  }
  const probe = document.createElement('i');
  document.body.append(probe);
  const rgb = token => {
    probe.style.color = `var(${token})`;
    const c = getComputedStyle(probe).color;
    // A mixed colour comes back as color(srgb r g b), in 0..1.
    const n = c.replace(/^color\(srgb/, '').match(/[\d.]+/g).slice(0, 3).map(Number);
    return c.startsWith('color(') ? n.map(v => v * 255) : n;
  };
  const lum = c => {
    const [r, g, b] = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => { const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((p, q) => q - p); return +((x + 0.05) / (y + 0.05)).toFixed(2); };
  const contrast = {
    ink: ratio('--ink', '--paper'),
    ink3: ratio('--ink-3', '--paper'),
    accentText: ratio('--accent-text', '--paper'),
    accentFg: ratio('--accent-fg', '--accent'),
  };
  probe.remove();
  return { fonts, clipped, contrast };
}

/** Until nothing animates: a look change cross-fades through a snapshot of the
 *  page, and a picture taken during it is blurred and scaled. */
async function settle(page) {
  await page.waitForFunction(() => document.getAnimations().every(a => a.playState !== 'running'
    || a.effect?.getComputedTiming().iterations === Infinity), null, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(250);
}

async function shoot(browser, opt, w, scheme) {
  const dir = path.join(HERE, 'shots', opt.test, letterOf(opt.id));
  await mkdir(dir, { recursive: true });
  const ctx = await browser.newContext({ viewport: VIEW, serviceWorkers: 'block' });
  await serve(ctx, opt);
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto('http://mbrd.test/');
  await page.waitForFunction(() => window.mbrd?.cmds, null, { timeout: 30000 });
  await page.waitForTimeout(1200);
  // The example board: notes, swatches, a fence, a join. It opens in its own
  // look, so the look is set after it, through the Look tab as a person would.
  await page.evaluate(() => window.mbrd.cmds.exampleBoard());
  await page.waitForFunction(() => document.querySelectorAll('#world .item').length > 0, null, { timeout: 30000 });
  await page.waitForTimeout(1500);
  await page.click('#menu-btn');
  await page.waitForTimeout(500);
  await page.click('#tab-look');
  if (opt.look.palette) {
    await page.click('#opt-palette');
    await page.locator('#ctx-menu').getByText(PALETTE_NAMES[opt.look.palette], { exact: true }).click();
  }
  if (scheme === 'dark') await page.click('#opt-dark');
  await page.evaluate(l => window.mbrd.cmds.setWhimsy(l), w);
  // The Board tab for the picture: the Look tab names the palette.
  await page.click('#tab-board');
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(1800);
  const got = await page.evaluate(() => ({ ...document.documentElement.dataset }));
  if (got.whimsy !== String(w) || (got.scheme === 'dark') !== (scheme === 'dark')
      || (opt.look.palette && got.palette !== opt.look.palette)) {
    throw new Error(`${opt.id} w${w} ${scheme}: the look did not take (${JSON.stringify(got)})`);
  }
  const base = `w${w}-${scheme}`;
  await page.mouse.move(1430, 600);
  await page.evaluate(() => document.fonts.ready);
  await settle(page);
  const board = await page.evaluate(inspect, opt.families);
  await page.screenshot({ path: path.join(dir, `${base}-board.jpg`), type: 'jpeg', quality: 88 });
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.mbrd.cmds.library());
  await page.waitForTimeout(900);
  await page.evaluate(() => document.fonts.ready);
  await settle(page);
  const list = await page.evaluate(inspect, opt.families);
  await page.screenshot({ path: path.join(dir, `${base}-list.jpg`), type: 'jpeg', quality: 88 });
  await ctx.close();
  return { option: opt.id, letter: letterOf(opt.id), whimsy: w, scheme, board, list, errors };
}

const jobs = [];
for (const opt of options) {
  if (only && opt.test !== only) continue;
  for (const w of WHIMSY) for (const s of SCHEMES) jobs.push([opt, w, s]);
}
if (!only) await rm(path.join(HERE, 'shots'), { recursive: true, force: true });
else await rm(path.join(HERE, 'shots', only), { recursive: true, force: true });

const browser = await pw.chromium.launch({ channel: 'msedge' });
const results = [];
let next = 0, done = 0;
await Promise.all(Array.from({ length: WORKERS }, async () => {
  while (next < jobs.length) {
    const [opt, w, s] = jobs[next++];
    for (let attempt = 1; ; attempt++) {
      try { results.push(await shoot(browser, opt, w, s)); break; }
      catch (e) {
        if (attempt === 2) { results.push({ option: opt.id, whimsy: w, scheme: s, failed: String(e) }); break; }
      }
    }
    if (++done % 12 === 0 || done === jobs.length) console.log(`${done}/${jobs.length}`);
  }
}));
await browser.close();

// ---- the report ---------------------------------------------------------

const reportPath = path.join(HERE, 'shots', 'report.json');
const old = only && existsSync(reportPath) ? JSON.parse(await readFile(reportPath, 'utf8')).shots : [];
const shots = [...old.filter(r => !r.option.startsWith(only + '-')), ...results]
  .sort((a, b) => a.option.localeCompare(b.option) || a.whimsy - b.whimsy || a.scheme.localeCompare(b.scheme));

// A label clipped here and not in the current look at the same setting is new.
const baseline = new Map(shots.filter(r => r.option.endsWith('-current') && !r.failed)
  .map(r => [`${r.option.split('-')[0]}|${r.whimsy}|${r.scheme}`, r]));
const problems = [];
for (const r of shots) {
  if (r.failed) { problems.push(`${r.option} w${r.whimsy} ${r.scheme}: FAILED ${r.failed}`); continue; }
  for (const e of r.errors) problems.push(`${r.option} w${r.whimsy} ${r.scheme}: page error ${e}`);
  const b = baseline.get(`${r.option.split('-')[0]}|${r.whimsy}|${r.scheme}`);
  for (const view of ['board', 'list']) {
    for (const f of r[view].fonts) {
      if (!f.loaded) problems.push(`${r.option} w${r.whimsy} ${r.scheme} ${view}: font "${f.family}" not loaded (${f.faces} faces)`);
    }
    const before = new Set(b?.[view].clipped ?? []);
    for (const c of r[view].clipped) if (!before.has(c)) problems.push(`${r.option} w${r.whimsy} ${r.scheme} ${view}: newly clipped ${c}`);
  }
  // Below the floor, and below what the current look manages at the same setting
  // (Softish's pastel accent is under 3 on purpose, and that is not news).
  const c = r.board.contrast, was = b?.board.contrast ?? {};
  const floor = { ink: 7, ink3: 2.5, accentText: 3, accentFg: 3 };
  for (const [k, min] of Object.entries(floor)) {
    if (c[k] < min && !(c[k] >= (was[k] ?? Infinity) - 0.2)) {
      problems.push(`${r.option} w${r.whimsy} ${r.scheme}: contrast ${k} ${c[k]} (current look ${was[k] ?? '?'})`);
    }
  }
}
await writeFile(reportPath, JSON.stringify({ problems, shots }, null, 2) + '\n');
console.log(`${shots.length} settings shot; ${problems.length} problems`);
for (const p of problems) console.log('  ' + p);
