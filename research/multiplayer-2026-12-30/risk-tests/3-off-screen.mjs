const A = 'file:///J:/Projekti/mbrd-multiplayer/web/assets/js/';
const S = await import(A + 'state.ts'), T = await import(A + 'timeline.ts'), B = await import(A + 'board-schema.ts'), N = await import('./narrow-node.ts'), G = await import(A + 'board-tree.ts');
let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32, ri = n => Math.floor(rnd() * n), pick = a => a[ri(a.length)];
const DER = new Set(['stuckTo', 'fence', 'presnap', 'loose']);
const canon = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).filter(([q]) => !DER.has(q)).sort(([a], [b]) => a < b ? -1 : 1)) : x);
const norm = s => { const o = {}; for (const sec of ['items', 'desktop', 'mobile', 'trash']) o[sec] = Object.fromEntries(Object.entries(s[sec]).sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => [k, canon(JSON.parse(v))])); o.itemOrder = s.itemOrder; o.trashOrder = s.trashOrder; o.rest = Object.fromEntries(Object.entries(s.rest).filter(([k]) => k !== 'view').map(([k, v]) => [k, canon(JSON.parse(v))])); return o; };
const where = (a, b, skip = []) => { const out = []; for (const k of Object.keys(a)) { if (skip.includes(k)) continue; if (JSON.stringify(a[k]) === JSON.stringify(b[k])) continue; if (Array.isArray(a[k])) { out.push(k); continue; } for (const q of new Set([...Object.keys(a[k]), ...Object.keys(b[k])])) if (a[k][q] !== b[k][q]) out.push(k + '.' + (k === 'rest' ? q : 'card')); } return [...new Set(out)]; };
const items = (n, p) => Array.from({ length: n }, (_, i) => i % 7 === 6 ? { id: p + i, type: 'fence', name: 'F' + i, x: i * 90, y: 0, w: 500, h: 400 } : { id: p + i, type: i % 3 ? 'note' : 'image', name: 'c' + i, x: (i % 8) * 230, y: (i >> 3) * 230, w: 200, h: 200, z: i, meta: i % 3 ? { text: 'n' + i } : {} });
let n = 0;
const edit = () => { const ids = S.board.items.filter(i => i.type !== 'title').map(i => i.id); if (!ids.length) return; const id = pick(ids), r = rnd(), it = S.byId(id);
  if (r < .4) { const g = S.snapshotGeom([id]); it.x += ri(400) - 200; it.y += ri(400) - 200; S.commitGeom('Move', g, [id]); }
  else if (r < .55) S.renameItem(id, 'name' + n++);
  else if (r < .7) S.addItems([{ type: 'note', x: ri(900), y: ri(900), w: 100, h: 100, meta: { text: 'new' + n++ } }]);
  else if (r < .8) S.removeItems([id]); else if (r < .87 && S.board.trash.length) S.restoreItems([pick(S.board.trash).item.id]);
  else if (r < .93) S.renameBoard('Board ' + n++); else if (S.setNoteContent && it.type === 'note') S.setItemText?.(id, 'words ' + n++); };
// A: narrow lay = the board the edit made
let bad = 0, seen = new Map(), tries = 0; const start = { title: 'T', items: items(40, 'a') };
for (let round = 0; round < 60; round++) { S.loadBoard(start); for (let k = 0; k < 12; k++) { const from = S.serializeBoard(), s0 = T.snapshot(); edit(); const s1 = T.snapshot(), d = T.diff(s0, s1); if (!d) continue; tries++;
  const back = {}; for (const sec of ['items', 'desktop', 'mobile', 'trash']) if (d[sec]) { back[sec] = { changed: Object.fromEntries(Object.entries(d[sec].changed).map(([i, [a, b]]) => [i, [b, a]])) }; if (d[sec].order) back[sec].order = [d[sec].order[1], d[sec].order[0]]; } if (d.rest) back.rest = Object.fromEntries(Object.entries(d.rest).map(([f, [a, b]]) => [f, [b, a]]));
  N.layNarrow(back); const w0 = where(norm(s0), norm(T.snapshot())); N.layNarrow(d); const w1 = where(norm(s1), norm(T.snapshot())); const w = [...w0.map(q => 'back ' + q), ...w1]; if (w.length) { bad++; for (const q of w) seen.set(q, (seen.get(q) ?? 0) + 1); } } }
console.log('A narrow lay equals the edit:', tries - bad, 'of', tries, Object.fromEntries(seen));
// B: an edit laid on a stored document = the same edit made on screen
const top = (h, f, t) => { const o = { ...h }; for (const k of new Set([...Object.keys(f), ...Object.keys(t)])) { if (JSON.stringify(f[k]) === JSON.stringify(t[k])) continue; if (!(k in t)) delete o[k]; else if (k === 'meta' && h.meta && f.meta) o.meta = top(h.meta, f.meta, t.meta); else o[k] = t[k]; } return o; };
const P = ['x', 'y', 'w', 'h', 'rot', 'z'];
function layDoc(doc, d) { const s = T.snapshotOf(B.normalizeBoard(doc));
  for (const sec of ['items', 'desktop', 'mobile', 'trash']) for (const [id, [f, t]] of Object.entries(d[sec]?.changed ?? {})) { if (t == null) delete s[sec][id]; else if (s[sec][id] == null) { if (f == null) s[sec][id] = t; } else s[sec][id] = f == null ? t : JSON.stringify(top(JSON.parse(s[sec][id]), JSON.parse(f), JSON.parse(t))); }
  const ord = (o, was, held) => [...new Set([...(o ? o[1] : was), ...was, ...Object.keys(held)])].filter(i => held[i] != null);
  const io = ord(d.items?.order, s.itemOrder, s.items), to = ord(d.trash?.order, s.trashOrder, s.trash); const R = {}; for (const [f, [, t]] of Object.entries(d.rest ?? {})) R[f] = JSON.parse(t);
  const out = { ...doc, items: io.map(id => { const it = JSON.parse(s.items[id]), g = JSON.parse(s.desktop[id] ?? s.mobile[id] ?? '{}'); for (const k of P) if (k in g) it[k] = g[k]; if (g.presnap) it.meta = { ...it.meta, presnap: g.presnap }; return it; }), trash: to.map(id => JSON.parse(s.trash[id])),
    layouts: { desktop: { ...doc.layouts?.desktop, items: Object.values(s.desktop).map(x => JSON.parse(x)) }, mobile: { ...doc.layouts?.mobile, items: Object.values(s.mobile).map(x => JSON.parse(x)) } } };
  for (const f of ['title', 'connections', 'tour', 'audioOrder', 'titleHidden', 'mediaFit', 'paletteSources', 'mobileHeader']) if (f in R) out[f] = R[f];
  if (doc.timeline) { const steps = [...doc.timeline.steps.slice(0, doc.timeline.at), { id: 's' + Math.random().toString(36).slice(2), at: Date.now(), label: 'Ana: edit', run: '', delta: d }]; out.timeline = { ...doc.timeline, steps, at: steps.length, fingerprint: T.docFingerprint(out) }; }
  return out; }
const kid = { id: 'kc', type: 'board', name: 'Kid', x: 0, y: 0, w: 320, h: 240, meta: { board: 'kid' } };
let ok = 0, all = 0, stale = 0, ms = []; const why = new Map();
for (let round = 0; round < 60; round++) { S.loadBoard({ title: 'Top', items: [kid], boards: { kid: { title: 'Kid', items: items(40, 'k') } } });
  S.enterBoard('kid'); edit(); S.leaveBoard(); const before = structuredClone(G.childDoc('kid')); S.enterBoard('kid'); const ds = [];
  for (let k = 0; k < 15; k++) { const a = T.snapshot(); edit(); const d = T.diff(a, T.snapshot()); if (d) ds.push(d); } const live = norm(T.snapshot()); S.leaveBoard();
  let doc = before; for (const d of ds) { const t = performance.now(); doc = layDoc(doc, d); ms.push(performance.now() - t); }
  G.putChild('kid', JSON.parse(JSON.stringify(doc))); S.board.items.find(i => i.id === 'kc').name = doc.title; S.enterBoard('kid'); all++; const w = where(live, norm(T.snapshot())); if (!w.length) ok++; for (const q of w) why.set(q, (why.get(q) ?? 0) + 1); if (T.timelineStale()) stale++;
  const len = T.timelineSteps().length; if (round === 0) console.log('history steps carried:', len); S.leaveBoard(); }
ms.sort((a, b) => a - b); console.log('B off-screen equals on-screen:', ok, 'of', all, Object.fromEntries(why), 'history unusable:', stale, 'ms per edit', ms[ms.length >> 1].toFixed(2));
// one 489-card document
S.loadBoard({ title: 'Big', items: items(489, 'b') }); let doc = JSON.parse(JSON.stringify(S.serializeBoard())); const a = T.snapshot(); const g = S.snapshotGeom(['b3']); S.byId('b3').x += 50; S.commitGeom('Move', g, ['b3']); const d = T.diff(a, T.snapshot()); const tt = []; for (let i = 0; i < 11; i++) { const t = performance.now(); layDoc(doc, d); tt.push(performance.now() - t); } console.log('489-card document, ms per edit:', tt.sort((x, y) => x - y)[5].toFixed(1));
