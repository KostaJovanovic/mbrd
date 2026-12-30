import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const W = 'J:/Projekti/mbrd-multiplayer/';
const { build } = createRequire(W + 'package.json')('esbuild');
await build({ entryPoints: ['ed-entry.ts'], bundle: true, format: 'iife', target: 'es2022', outfile: 'ed.js', logLevel: 'error', alias: { APP: W + 'web/assets/js', YJS: 'J:/cache/temp/yjs/node_modules/yjs' },
  plugins: [{ name: 'hook', setup(b) { b.onLoad({ filter: /editor[\\/]view\.ts$/ }, a => { const s = readFileSync(a.path, 'utf8'), k = '  return {\n    el: root,'; const src = s.replaceAll('\r\n', '\n'); if (!src.includes(k)) throw new Error('hook'); return { loader: 'ts', contents: src.replace(k, `  return {
    take: (fn: any) => { const [a, z] = range(); const r = fn(doc, a, z); for (const el of blockEls()) { const t = r.twin.get(shown.get(el)); if (t) shown.set(el, t); } doc = r.doc; render(); setSel(r.from, r.to); },
    el: root,`) }; }); } }] });
const { chromium } = createRequire('J:/Projekti/mbrd/desktop/package.json')('playwright');
const br = await chromium.launch({ channel: 'msedge' });
try {
  const css = ['tokens', 'base', 'editor', 'viewer'].map(f => readFileSync(`${W}web/assets/css/${f}.css`, 'utf8')).join('\n');
  const pages = []; const lag = [20, 60];
  for (let i = 0; i < 2; i++) { const p = await (await br.newContext({ viewport: { width: 640, height: 620 } })).newPage(); p.on('pageerror', e => console.log('page error', i, e.message)); await p.setContent('<!doctype html><body></body>'); await p.addStyleTag({ content: css }); pages.push(p); }
  let live = 0; for (let i = 0; i < 2; i++) { let chain = Promise.resolve(); await pages[i].exposeFunction('relay', u => { live++; const due = Date.now() + lag[i]; chain = chain.then(async () => { const w = due - Date.now(); if (w > 0) await new Promise(r => setTimeout(r, w)); await pages[1 - i].evaluate(x => window.recv(x), u); live--; }); }); await pages[i].addScriptTag({ path: 'ed.js' }); }
  const text = '# Trip\n\nFirst paragraph.\n\n- milk\n- bread\n\nShared: \n\nLast paragraph.\n';
  await pages[1].evaluate(() => window.start(null, 2)); await pages[0].evaluate(t => window.start(t, 1), text);
  const settle = async () => { for (let i = 0; i < 100; i++) { await new Promise(r => setTimeout(r, 50)); if (!live) return; } }; await settle(); await pages[1].evaluate(() => window.open());
  const put = (p, words) => p.evaluate(w => { const el = [...document.querySelectorAll('.ed-b')].find(e => e.textContent.startsWith(w)); const r = document.createRange(); r.selectNodeContents(el); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }, words);
  const both = async (a, b) => { await Promise.all([pages[0].keyboard.type(a, { delay: 35 }), pages[1].keyboard.type(b, { delay: 28 })]); await settle(); return Promise.all(pages.map(p => p.evaluate(() => window.state()))); };
  const say = (what, [a, b], ...want) => console.log(what, '| same text:', a.shared === b.shared, '| each shows it:', a.shown === a.shared && b.shown === b.shared, '| same page:', a.page === b.page, '|', want.map(w => `"${w.slice(0, 18)}" ${b.shared.includes(w) ? 'whole' : 'BROKEN'}`).join(', '));
  await put(pages[0], 'First'); await put(pages[1], 'Last'); say('different paragraphs', await both(' Ana writes a whole sentence here.', ' Meanwhile another one goes in there.'), 'Ana writes a whole sentence here.', 'Meanwhile another one goes in there.');
  await put(pages[0], 'First'); await put(pages[1], 'First'); await pages[1].keyboard.press('Home'); say('same line', await both(' and at the end more', 'At the start '), 'and at the end more', 'At the start ');
  await put(pages[0], 'milk'); await put(pages[1], 'Last'); await pages[0].keyboard.press('Enter'); say('new list item while the other types', await both('eggs and **ripe** plums', ' yes'), 'eggs and **ripe** plums');
  await put(pages[0], 'Last'); await put(pages[1], 'At the start'); await pages[0].keyboard.press('Enter'); await both('', 'zz'); say('waiting on an empty line', await both('kept my place', 'yy'), 'kept my place');
  const ms = (await Promise.all(pages.map(p => p.evaluate(() => window.ms)))).flat().sort((a, b) => a - b); console.log('taking in one change: median', ms[ms.length >> 1].toFixed(1), 'ms, worst', ms.at(-1).toFixed(1), 'ms, of', ms.length);
  console.log((await pages[0].evaluate(() => window.state())).shared); await pages[0].screenshot({ path: 'ed0.png' });
} finally { await br.close(); }
