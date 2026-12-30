// Two editors, one Y.Text. Local edits on the block model; remote ones reparse, keeping blocks the change did not touch.
import { createRequire } from 'node:module';
const A = 'file:///J:/Projekti/mbrd-multiplayer/web/assets/js/ui/editor/';
const M = await import(A + 'model.ts'), D = await import(A + 'markdown.ts');
const Y = createRequire('J:/cache/temp/yjs/package.json')('yjs');
const { insertText, deleteRange, splitBlock, blockText, isText, toggleMark, setHeading, toggleList, joinBackward, withRoom, clampPos } = M;
let seed = +process.argv[2] || 1; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32; const ri = n => Math.floor(rnd() * n);
const START = '# Plan\n\nFirst words here, with **bold** ones.\n\n- one\n- two\n- three\n\n> quoted line\n\n```js\nlet a = 1;\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\nLast paragraph _of_ the file.\n';
const span = (a, b) => { let p = 0, q = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++; while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++; return [p, q]; };
const key = b => { const { before, was, read, ...r } = b; return JSON.stringify([r, before]); };
const empty = b => b.kind === 'p' && !blockText(b);
/** `next` is the shared text as read: its untouched blocks are the ones on screen, so most compare by identity. */
function takeRemote(doc, next) {
  const o = doc.blocks, n = next.blocks, same = (a, b) => a === b || key(a) === key(b), twin = new Map();
  let i = 0, j = 0; const head = [];
  while (i < o.length) { if (empty(o[i]) && !(j < n.length && empty(n[j]))) { head.push(o[i++]); continue; } if (j < n.length && same(o[i], n[j])) { twin.set(n[j], o[i]); head.push(n[j]); i++; j++; } else break; }
  let p = o.length, q = n.length; const tail = [];
  while (p > i) { if (empty(o[p - 1]) && !(q > j && empty(n[q - 1]))) { tail.unshift(o[--p]); continue; } if (q > j && same(o[p - 1], n[q - 1])) { twin.set(n[q - 1], o[p - 1]); tail.unshift(n[--q]); p--; } else break; }
  return { doc: { ...next, blocks: [...head, ...n.slice(j, q), ...tail] }, i, twin };
}
const stats = { edits: 0, remote: 0, lossy: 0, caretMoved: 0, caretChecked: 0, keptBlocks: 0, blocks: 0, drift: 0 };
const lossy = new Map(); const slow = [];
class Ed {
  constructor(name) { this.name = name; this.y = new Y.Doc(); this.t = this.y.getText('t'); this.out = []; this.y.on('update', (u, o) => { if (o !== 'net') this.out.push(u); }); }
  open() { this.read = D.parseMarkdown(this.t.toString()); this.doc = withRoom(this.read); this.at = { b: 0, o: 0 }; }
  put(e, what) { if (!e) return; this.doc = e.doc; this.at = e.to; const was = this.t.toString(), now = D.serializeDoc(this.doc); stats.edits++;
    if (was !== now) { this.read = D.rereadMarkdown(this.read, now); const [p, q] = span(was, now); this.y.transact(() => { if (was.length - q > p) this.t.delete(p, was.length - q - p); if (now.length - q > p) this.t.insert(p, now.slice(p, now.length - q)); }, 'me'); }
    // Would reading it back lose anything the writer sees?
    const back = D.serializeDoc(D.parseMarkdown(now)); if (back !== now) { stats.lossy++; lossy.set(what, (lossy.get(what) ?? 0) + 1); } }
  edit() { const texts = this.doc.blocks.map((b, i) => [b, i]).filter(([b]) => isText(b) || b.kind === 'code'); if (!texts.length) return;
    if (rnd() < .3) { const [b, i] = texts[ri(texts.length)]; this.at = { b: i, o: ri(blockText(b).length + 1) }; }
    this.at = clampPos(this.doc, this.at); const { at, doc } = this, r = rnd();
    if (r < .62) this.put(insertText(doc, at, at, 'abcdef ghij,.*_`#-'[ri(18)]), 'type');
    else if (r < .74 && at.o > 0) this.put(deleteRange(doc, { b: at.b, o: at.o - 1 }, at), 'delete');
    else if (r < .84) this.put(splitBlock(doc, at, at), 'enter');
    else if (r < .88 && at.o === 0) this.put(joinBackward(doc, at), 'join');
    else if (r < .92) { const L = blockText(doc.blocks[at.b]).length; if (L > 2) this.put(toggleMark(doc, { b: at.b, o: 0 }, { b: at.b, o: ri(L) + 1 }, 'b'), 'bold'); }
    else if (r < .96) this.put(setHeading(doc, at, at, 2), 'heading'); else this.put(toggleList(doc, at, at, 'bullet'), 'list'); }
  recv(u) { const was = this.t.toString(); Y.applyUpdate(this.y, u, 'net'); const now = this.t.toString(); if (was === now) return; stats.remote++;
    const b = this.doc.blocks[this.at.b], pre = blockText(b).slice(0, this.at.o); const t0 = performance.now(); this.read = D.rereadMarkdown(this.read, now); const r = takeRemote(this.doc, this.read); slow.push(performance.now() - t0);
    const old = new Set(this.doc.blocks); stats.blocks += r.doc.blocks.length; stats.keptBlocks += r.doc.blocks.filter(x => old.has(x) || r.twin.has(x)).length;
    let at; const here = r.doc.blocks.findIndex(x => x === b || r.twin.get(x) === b);
    if (here >= 0) at = { b: here, o: this.at.o }; else { // the caret's own block changed: same words before it
      const cand = r.doc.blocks.map((x, i) => [x, i]).filter(([x, i]) => !old.has(x) && !r.twin.has(x)); let best = null, score = -1;
      const words = blockText(b); for (const [x, i] of cand) { const [p, q] = span(words, blockText(x)); if (p + q > score) { score = p + q; best = [x, i, p, q]; } }
      if (best) { const len = blockText(best[0]).length; at = { b: best[1], o: this.at.o <= best[2] ? this.at.o : Math.max(best[2], len - (words.length - this.at.o)) }; } else at = clampPos(r.doc, this.at); }
    stats.caretChecked++; const post = blockText(b).slice(this.at.o); this.doc = r.doc.blocks.length ? r.doc : withRoom(D.parseMarkdown('')); this.at = clampPos(this.doc, at);
    const nb = blockText(this.doc.blocks[this.at.b] ?? { kind: 'rule' }); if (!(nb.slice(0, this.at.o).endsWith(pre.slice(-4)) || nb.slice(this.at.o).startsWith(post.slice(0, 4)))) stats.caretMoved++;
    if (D.serializeDoc(this.doc) !== now) stats.drift++; }
}
const until = performance.now() + 12000; let runs = 0, diverged = 0;
while (performance.now() < until && runs < 400) { runs++; const a = new Ed('a'), b = new Ed('b'); a.t.insert(0, START); b.recv = Ed.prototype.recv; Y.applyUpdate(b.y, Y.encodeStateAsUpdate(a.y), 'net'); a.out = []; b.out = []; a.open(); b.open();
  for (let s = 0; s < 60; s++) { for (const e of [a, b]) if (rnd() < .8) e.edit(); if (rnd() < .5) for (const u of a.out.splice(0)) b.recv(u); if (rnd() < .5) for (const u of b.out.splice(0)) a.recv(u); }
  for (const u of a.out.splice(0)) b.recv(u); for (const u of b.out.splice(0)) a.recv(u); if (a.t.toString() !== b.t.toString()) diverged++; }
slow.sort((p, q) => p - q);
console.log(JSON.stringify({ runs, diverged, ...stats, lossy: Object.fromEntries(lossy), remoteMs: [slow[slow.length >> 1], slow[Math.floor(slow.length * .99)]].map(v => +v.toFixed(2)) }));
// A long file: one letter from somebody else, and one of one's own.
for (const paras of [1200, 2400]) {
  let big = Array.from({ length: paras }, (_, i) => `Paragraph ${i} with some *ordinary* words in it, and **more** of them after that.`).join('\n\n') + '\n';
  let read = D.parseMarkdown(big), doc = read; const theirs = [], mine = [];
  for (let i = 0; i < 60; i++) {
    big = big.replace(/Paragraph (6\d\d)( |x)/, 'Paragraph $1x$2'); let t = performance.now(); read = D.rereadMarkdown(read, big); doc = takeRemote(doc, read).doc; theirs.push(performance.now() - t);
    const at = { b: 3, o: 4 }; doc = insertText(doc, at, at, 'x').doc; t = performance.now(); big = D.serializeDoc(doc); read = D.rereadMarkdown(read, big); mine.push(performance.now() - t);
    if (big !== D.serializeDoc(D.parseMarkdown(big))) throw new Error('changed');
  }
  const mid = a => a.sort((p, q) => p - q)[a.length >> 1].toFixed(2) + ' (worst ' + a.at(-1).toFixed(1) + ')';
  console.log((big.length / 1024 | 0) + ' KB: their letter', mid(theirs), 'ms, own letter', mid(mine), 'ms');
}
