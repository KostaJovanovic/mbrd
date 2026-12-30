import { mountEditor } from 'APP/ui/editor/view.ts';
import { parseMarkdown, rereadMarkdown, serializeDoc } from 'APP/ui/editor/markdown.ts';
import { blockText, isText } from 'APP/ui/editor/model.ts';
import * as Y from 'YJS';
const key = (b: any) => { const { before, was, read, ...r } = b; return JSON.stringify([r, before]); };
const empty = (b: any) => b.kind === 'p' && !blockText(b);
const span = (a: string, b: string) => { let p = 0, q = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++; while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++; return [p, q]; };
function merge(doc: any, next: any) { const o = doc.blocks, n = next.blocks, twin = new Map(), same = (a: any, b: any) => a === b || key(a) === key(b); let i = 0, j = 0; const head: any[] = [], tail: any[] = [];
  while (i < o.length) { if (empty(o[i]) && !(j < n.length && empty(n[j]))) { head.push(o[i++]); continue; } if (j < n.length && same(o[i], n[j])) { twin.set(o[i], n[j]); head.push(n[j]); i++; j++; } else break; }
  let p = o.length, q = n.length; while (p > i) { if (empty(o[p - 1]) && !(q > j && empty(n[q - 1]))) { tail.unshift(o[--p]); continue; } if (q > j && same(o[p - 1], n[q - 1])) { twin.set(o[p - 1], n[q - 1]); tail.unshift(n[--q]); p--; } else break; }
  return { doc: { ...next, blocks: [...head, ...n.slice(j, q), ...tail] }, twin }; }
function place(old: any, r: any, at: any) { const b = old.blocks[at.b], t = r.twin.get(b) ?? b, k = r.doc.blocks.indexOf(t); if (k >= 0) return { b: k, o: at.o };
  const olds = new Set(r.twin.values()), w = blockText(b); let best: any = null; r.doc.blocks.forEach((x: any, n: number) => { if (olds.has(x) || old.blocks.includes(x)) return; const [p, q] = span(w, blockText(x)); if (!best || p + q > best.s) best = { s: p + q, n, p, len: blockText(x).length }; });
  return best ? { b: best.n, o: at.o <= best.p ? at.o : Math.max(best.p, best.len - (w.length - at.o)) } : { b: Math.min(at.b, r.doc.blocks.length - 1), o: 0 }; }
(window as any).start = (text: string | null, id: number) => { document.body.replaceChildren(); const y = new Y.Doc(); y.clientID = id; const t = y.getText('t'); const w: any = window; w.ms = [];
  const send = (u: Uint8Array, o: any) => { if (o !== 'net') w.relay(btoa(String.fromCharCode(...u))); }; y.on('update', send);
  let ed: any, read: any; const held: string[] = []; w.hold = true; w.open = () => { read = parseMarkdown(t.toString()); ed = mountEditor({ text: t.toString(), plain: false, label: 'x', onChange: () => { const a = t.toString(), b = ed.text(); if (a === b) return; const [p, q] = span(a, b); y.transact(() => { t.delete(p, a.length - q - p); t.insert(p, b.slice(p, b.length - q)); }); read = rereadMarkdown(read, b); } } as any); document.body.append(ed.el); ed.el.addEventListener('compositionend', () => setTimeout(() => { for (const s of held.splice(0)) w.recv(s); })); ed.focus(); };
  if (text != null) { t.insert(0, text); w.open(); }
  w.recv = (s: string) => { if (w.hold && ed?.composing()) { held.push(s); return; } const was = t.toString(); Y.applyUpdate(y, Uint8Array.from(atob(s), c => c.charCodeAt(0)), 'net'); const now = t.toString(); if (!ed || was === now) return; const q = performance.now(); ed.take((d: any, from: any, to: any) => { read = rereadMarkdown(read, now); const r = merge(d, read); return { ...r, from: place(d, r, from), to: place(d, r, to) }; }); w.ms.push(performance.now() - q); };
  w.state = () => ({ shared: t.toString(), shown: ed.text(), page: [...document.querySelectorAll('.ed-b')].map(e => e.textContent).join('\n') }); };
(window as any).longFile = (src: string) => { let read: any = parseMarkdown(src), doc = read; const a: number[] = [], b: number[] = []; for (let i = 0; i < 15; i++) { src = src.replace(/Paragraph 6(\d\d)/, 'Paragraph 6$1x'); let q = performance.now(); read = rereadMarkdown(read, src); doc = merge(doc, read).doc; a.push(performance.now() - q); q = performance.now(); parseMarkdown(src); b.push(performance.now() - q); } const m = (v: number[]) => v.sort((x, y) => x - y)[7].toFixed(1) + ' (worst ' + v[14].toFixed(1) + ')'; return { read: m(a), whole: m(b) }; };
