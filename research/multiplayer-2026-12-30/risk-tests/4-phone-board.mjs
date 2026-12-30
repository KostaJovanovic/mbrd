import { readFileSync } from 'node:fs';
import { connect, sleep } from 'file:///J:/Projekti/mbrd/research/phone-harness/cdp2.mjs';
const c0 = await connect(9333); const cap = p => Promise.race([p, new Promise((_, j) => setTimeout(j, 45000, new Error('step took over 45 s')))]);
const c = { ...c0, send: (...a) => cap(c0.send(...a)), ev: e => cap(c0.ev(e)) };
try {
  const url = await c.ev('location.href'); console.log('was at', url);
  // The test app will not let its own files be swapped, so: a page without the app, the app's markup in it, then our build.
  await c.send('Page.enable'); await c.send('Page.navigate', { url: 'https://app/patch.html' }); await sleep(1200);
  await c.ev(`(async () => { const h = await (await fetch('/index.html')).text(); history.replaceState(null, '', '/#bench'); document.open(); document.write(h.replace(/<script[^>]*src="[^"]*app\\.js"[^>]*><\\/script>/, '')); document.close(); })()`);
  await sleep(1500);
  await c.ev('(() => {' + readFileSync('app-phone.js', 'utf8') + '\n})()').catch(e => console.log('load:', e.message.slice(0, 300)));
  let up = false; for (let i = 0; i < 20 && !up; i++) { up = await c.ev('!!window.x && !document.getElementById("splash")').catch(() => false); if (!up) await sleep(300); }
  console.log('started', up, await c.ev('[location.href, !!window.x, !!window.mbrd, !!document.getElementById("splash"), document.readyState].join(" ")')); if (!await c.ev('!!window.x')) throw new Error('no build');
  console.log('generated', await c.ev(`(async () => { await x.buildStandardBoard(${readFileSync('pics.json', 'utf8')}); document.querySelector('#sidebar.is-open .sheet-close, #sidebar.is-open [aria-label*="lose"]')?.click(); return x.board.items.length + ' cards, ' + x.board.layoutMode + ', ' + innerWidth + 'x' + innerHeight; })()`));
  console.log(await c.ev(`(async () => {
    const b = x.board; x.setBoardMode('desktop'); mbrd.cmds.canvas?.();
    const doc = structuredClone(x.serializeBoard()); delete doc.timeline; const base = doc.items.filter(i => i.type !== 'title'), all = [...doc.items];
    for (let k = 1; k < 4; k++) for (const it of base) all.push({ ...structuredClone(it), id: it.id + '_' + k, x: it.x + (k % 2) * 4200, y: it.y + (k >> 1) * 4200 });
    x.loadBoard({ ...doc, items: all, layouts: undefined });
    const frame = () => new Promise(r => requestAnimationFrame(r)), idle = async n => { for (let i = 0; i < n; i++) await frame(); };
    const med = a => a.sort((p, q) => p - q)[a.length >> 1], r1 = v => Math.round(v * 10) / 10, out = [];
    for (const view of ['whole board', 'close up']) {
      if (view === 'whole board') mbrd.cmds.fit(); else mbrd.cmds.zoomToItems(b.items.filter(i => i.type === 'image').slice(0, 6).map(i => i.id)); await idle(150);
      const pic = b.items.find(i => i.type === 'image'), note = b.items.find(i => i.type === 'note');
      const kinds = { move: n => s => { const t = JSON.parse(s.desktop[pic.id]); t.x += n % 2 ? 40 : -40; return { desktop: { changed: { [pic.id]: [s.desktop[pic.id], JSON.stringify(t)] } } }; },
        note: n => s => { const t = JSON.parse(s.items[note.id]); t.meta.text = 'typed ' + n; return { items: { changed: { [note.id]: [s.items[note.id], JSON.stringify(t)] } } }; },
        add: n => s => { const id = view[0] + 'new' + n, t = JSON.parse(s.items[note.id]); t.id = id; const p = JSON.parse(s.desktop[pic.id]); p.id = id; return { items: { changed: { [id]: [null, JSON.stringify(t)] }, order: [s.itemOrder, [...s.itemOrder, id]] }, desktop: { changed: { [id]: [null, JSON.stringify(p)] } } }; } };
      out.push(view + ': ' + b.items.length + ' cards, ' + document.querySelectorAll('.item').length + ' drawn');
      for (const [how, fn] of [['today', x.layDelta], ['narrow', x.layNarrow]]) for (const [k, mk] of Object.entries(kinds)) { const t = []; for (let n = 0; n < 9; n++) { const d = mk(n + (how === 'today' ? 0 : 50))(x.snapshot()); await idle(3); const q = performance.now(); fn(d); t.push(performance.now() - q); await idle(1); } const w = Math.max(...t); out.push('  ' + how + ' ' + k + ': ' + r1(med(t)) + ' ms, worst ' + r1(w)); }
      const t = []; for (let i = 0; i < 9; i++) { const s = x.snapshot(), q = performance.now(); x.diff(s, x.snapshot()); t.push(performance.now() - q); } out.push('  making the message: ' + r1(med(t)) + ' ms');
    } return out.join('\\n'); })()`));
  await c.send('Page.captureScreenshot', { format: 'jpeg', quality: 60 }).then(async r => (await import('node:fs')).writeFileSync('phone1.jpg', Buffer.from(r.data, 'base64')));
} finally { c.close(); }
process.exit(0);
