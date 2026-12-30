import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { serve } from 'file:///J:/Projekti/mbrd-multiplayer/tools/web-server.mjs';
const { chromium } = createRequire('J:/Projekti/mbrd/desktop/package.json')('playwright');
const server = await serve(), browser = await chromium.launch({ channel: 'msedge' });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.setDefaultTimeout(40000);
  page.on('pageerror', e => console.log('page error', e.message));
  await page.route('**/assets/app.js', r => r.fulfill({ contentType: 'text/javascript', body: readFileSync('app.js') }));
  await page.goto(`http://127.0.0.1:${server.address().port}/#bench`);
  await page.waitForFunction(() => window.mbrd?.board && window.x && !document.getElementById('splash') && window.mbrd.board.items.length > 60);
  const out = await page.evaluate(async () => {
    const x = window.x, b = x.board;
    const doc = structuredClone(x.serializeBoard()); delete doc.timeline;
    const base = doc.items.filter(i => i.type !== 'title'); const all = [...doc.items];
    for (let k = 1; k < 4; k++) for (const it of base) all.push({ ...structuredClone(it), id: it.id + '_' + k, x: it.x + (k % 2) * 4200, y: it.y + (k >> 1) * 4200 });
    x.loadBoard({ ...doc, items: all, layouts: undefined });
    window.mbrd.cmds.fit?.();
    const frame = () => new Promise(r => requestAnimationFrame(r));
    const idle = async n => { for (let i = 0; i < n; i++) await frame(); };
    await idle(150);
    const med = a => a.sort((p, q) => p - q)[a.length >> 1], r1 = v => Math.round(v * 100) / 100;
    const pic = b.items.find(i => i.type === 'image'), note = b.items.find(i => i.type === 'note');
    const kinds = {
      move: n => { const it = structuredClone(pic); return s => { const t = JSON.parse(s.desktop[pic.id]); t.x += 40 * (n % 2 ? 1 : -1); return { desktop: { changed: { [pic.id]: [s.desktop[pic.id], JSON.stringify(t)] } } }; }; },
      note: n => s => { const t = JSON.parse(s.items[note.id]); t.meta.text = 'typed ' + n; return { items: { changed: { [note.id]: [s.items[note.id], JSON.stringify(t)] } } }; },
      rename: n => s => { const t = JSON.parse(s.items[pic.id]); t.name = 'n' + n; return { items: { changed: { [pic.id]: [s.items[pic.id], JSON.stringify(t)] } } }; },
      add: n => s => { const id = 'new' + n, t = JSON.parse(s.items[note.id]); t.id = id; const p = JSON.parse(s.desktop[note.id]); p.id = id; p.x += 60; return { items: { changed: { [id]: [null, JSON.stringify(t)] }, order: [s.itemOrder, [...s.itemOrder, id]] }, desktop: { changed: { [id]: [null, JSON.stringify(p)] } } }; },
    };
    const res = { cards: b.items.length, mounted: document.querySelectorAll('.item').length };
    for (const [how, fn] of [['whole', x.layDelta], ['narrow', x.layNarrow]]) for (const [kind, mk] of Object.entries(kinds)) {
      const sync = [], fr = [];
      for (let n = 0; n < 15; n++) {
        const d = mk(n + (how === 'whole' ? 0 : 100))(x.snapshot());
        await idle(4);
        const t0 = performance.now(); fn(d); const t1 = performance.now();
        await frame(); const a = performance.now(); await frame(); const z = performance.now();
        sync.push(t1 - t0); fr.push(Math.max(z - a, a - t0));
      }
      const worst = Math.max(...sync);
      res[how + ' ' + kind] = { sync: r1(med(sync)), worst: r1(worst), frame: r1(med(fr)) };
    }
    const sd = []; for (let i = 0; i < 15; i++) { const a = x.snapshot(); const t = performance.now(); x.diff(a, x.snapshot()); sd.push(performance.now() - t); }
    res['make a delta (snapshot+diff)'] = r1(med(sd));
    return res;
  });
  console.log(JSON.stringify(out, null, 1).replace(/\{\n\s+/g, '{ ').replace(/,\n\s{2,}/g, ', ').replace(/\n\s+\}/g, ' }'));
} finally { await browser.close(); server.close(); }
