import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const W = 'J:/Projekti/mbrd-multiplayer/';
const { build } = createRequire(W + 'package.json')('esbuild');
const swap = (file, pairs) => ({ name: file, setup(b) { b.onLoad({ filter: new RegExp(file) }, a => { let s = readFileSync(a.path, 'utf8').replaceAll('\r\n', '\n'); for (const [x, y] of pairs) { if (s.split(x).length !== 2) throw new Error('not once: ' + x); s = s.replace(x, y); } return { loader: 'ts', contents: s }; }); } });
const o = { bundle: true, target: 'es2022', logLevel: 'error', alias: { APP: W + 'web/assets/js', YJS: 'J:/cache/temp/yjs/node_modules/yjs' } };
// The bench board without the bench run, which would be measuring at the same time.
await build({ ...o, entryPoints: ['entry-phone.ts'], minify: true, format: 'iife', outfile: 'app-phone.js', plugins: [swap('assets[\\\\/]js[\\\\/]main\\.ts$', [['if (benchPage) void started.then(() => benchView.boot());', '']])] });
await build({ ...o, entryPoints: ['ed-phone.ts'], format: 'iife', outfile: 'ed-phone.js', plugins: [swap('editor[\\\\/]view\\.ts$', [['  return {\n    el: root,', `  return {
    composing: () => composing,
    take: (fn: any) => { const [a, z] = range(); const r = fn(doc, a, z); for (const el of blockEls()) { const t = r.twin.get(shown.get(el)); if (t) shown.set(el, t); } doc = r.doc; render(); setSel(r.from, r.to); },
    el: root,`]])] });
