import { createRequire } from 'node:module';
const W = 'J:/Projekti/mbrd-multiplayer/';
const { build } = createRequire(W + 'package.json')('esbuild');
await build({ entryPoints: ['entry.ts'], bundle: true, minify: true, format: 'esm', target: 'es2022', outfile: 'app.js',
  alias: { APP: W + 'web/assets/js' }, logLevel: 'error' });
