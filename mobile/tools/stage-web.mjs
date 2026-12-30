// Stage web/ into mobile/www/ for `cap sync`, plus mbrd-files.txt, mbrd-csp.json
// and the bridge bundle in the Android assets. Refuses a bundle older than its
// sources. Run from mobile/: node tools/stage-web.mjs

import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { parsePolicy } from '../../desktop/csp.mts';

const MOBILE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT = resolve(MOBILE, '..');
const WEB = join(ROOT, 'web');
const OUT = join(MOBILE, 'www');
const ASSETS = join(MOBILE, 'android', 'app', 'src', 'main', 'assets');

/** The `extraResources` filter of desktop/electron-builder.yml: no benches, web
 * updater (sw.js), source map or .well-known. Paths are '/'-separated, relative to web/. */
function excluded(rel) {
  if (rel.split('/')[0] === '.well-known') return true;
  if (!rel.includes('/')) return /^lab.*\.html$/.test(rel) || rel === 'sw.js';
  return /^assets\/lab-[^/]*\.js$/.test(rel) || rel === 'assets/app.js.map';
}

/** Every file under `dir`, as paths relative to `base`, '/'-separated. */
function walk(dir, base = dir, found = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, base, found);
    else found.push(relative(base, path).split(sep).join('/'));
  }
  return found;
}

function fail(message) {
  console.error(`stage-web: ${message}`);
  process.exit(1);
}

if (!existsSync(join(WEB, 'index.html'))) fail(`${WEB} has no index.html. Is this the repository?`);

// Nothing here builds app.js, so a newer .ts would be missing from the APK.
const bundle = join(WEB, 'assets', 'app.js');
if (!existsSync(bundle)) fail('web/assets/app.js is missing. Run `npm run build` at the root first.');
const built = statSync(bundle).mtimeMs;
const sources = join(WEB, 'assets', 'js');
const newer = walk(sources).filter(rel => rel.endsWith('.ts') && statSync(join(sources, rel)).mtimeMs > built);
if (newer.length) {
  fail(`web/assets/app.js is older than ${newer.length} source file(s), web/assets/js/${newer[0]} first. `
    + 'Run `npm run build` at the root first.');
}

rmSync(OUT, { recursive: true, force: true });
cpSync(WEB, OUT, {
  recursive: true,
  filter: src => !excluded(relative(WEB, src).split(sep).join('/')),
});

// A test build that opens boards together through an introducer on the PC, over
// `adb reverse`: MBRD_MEET=ws://localhost:6290. Unset, as in a release, nothing changes.
const meet = process.env.MBRD_MEET ?? '';
if (meet) {
  if (!/^ws:\/\/localhost:\d+$/.test(meet)) fail(`MBRD_MEET is for a local introducer (ws://localhost:PORT), not ${meet}`);
  const page = join(OUT, 'index.html');
  writeFileSync(page, readFileSync(page, 'utf8').replace('<head>', `<head>\n<meta name="mbrd-meet" content="${meet}">`));
  console.log(`stage-web: TEST BUILD, boards meet at ${meet}`);
}

const staged = walk(OUT).sort();
// The Android Gradle plugin unpacks .gz assets and drops the extension. If one
// appears, store it as <name>.gz.anr and map it in the router (plan §5.8).
const zipped = staged.filter(rel => rel.endsWith('.gz'));
if (zipped.length) fail(`web/${zipped[0]} is a .gz file, which Android would unpack. See plan §5.8.`);
const bytes = staged.reduce((sum, rel) => sum + statSync(join(OUT, rel)).size, 0);
console.log(`stage-web: ${staged.length} files, ${(bytes / 1048576).toFixed(1)} MB -> mobile/www`);

if (!existsSync(join(MOBILE, 'android'))) {
  console.log('stage-web: no android/ project yet. Run `npx cap add android` in mobile/, then stage again');
  process.exit(0);
}
mkdirSync(ASSETS, { recursive: true });
writeFileSync(join(ASSETS, 'mbrd-files.txt'), staged.join('\n') + '\n');

// The policy the desktop sends, through the desktop's parser. tests/csp.test.js
// holds this file against a fresh parse.
const policy = parsePolicy(readFileSync(join(WEB, '_headers'), 'utf8'));
if (!policy.value) fail('web/_headers has no /* Content-Security-Policy, and the app would run with none.');
if (meet) policy.value = policy.value.replace('connect-src ', `connect-src ${meet} `);
writeFileSync(join(ASSETS, 'mbrd-csp.json'), JSON.stringify(policy) + '\n');

// The wrapper is outside esbuild, which would drop the MBRD_BOOT comment that
// MbrdShell.java replaces with the boot JSON.
const bridge = await build({
  entryPoints: [join(MOBILE, 'bridge', 'mbrd-bridge.ts')],
  bundle: true,
  format: 'iife',
  platform: 'browser',
  // capacitor.config.json's minWebViewVersion.
  target: 'chrome110',
  write: false,
  logLevel: 'warning',
});
const code = bridge.outputFiles[0].text;
writeFileSync(join(ASSETS, 'mbrd-bridge.js'),
  '// Built by mobile/tools/stage-web.mjs from mobile/bridge/. Do not edit.\n'
  + '(function () {\n'
  + "'use strict';\n"
  + 'if (window.mbrdDesktop) return;\n'
  + 'const MBRD_BOOT = /*MBRD_BOOT*/{};\n'
  + code
  + '})();\n');
console.log('stage-web: mbrd-files.txt, mbrd-csp.json, mbrd-bridge.js -> mobile/android/app/src/main/assets');
