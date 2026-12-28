// Build the small Windows updates from an unpacked app: installers of a few
// megabytes with the app's own code and pages, for a copy that has the rest
// already (update-parts.mjs says how it knows). update.nsi is what they do.
// Run after electron-builder: node scripts/small-updates.mjs [unpacked] [out]

import { spawnSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LEAVES_OUT, PARTS_FILE } from './update-parts.mjs';

const DESKTOP = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
// electron-builder's own makensis, already fetched for the full installer.
const { getMakeNsisPath } = require('app-builder-lib/out/toolsets/windows.js');
const { UUID } = require('builder-util-runtime');
const { extractFile } = require('@electron/asar');

const unpacked = resolve(process.argv[2] ?? join(DESKTOP, 'out', 'win-unpacked'));
const out = resolve(process.argv[3] ?? join(DESKTOP, 'out'));
const resources = join(unpacked, 'resources');
const web = join(resources, 'web');

const { version } = JSON.parse(extractFile(join(resources, 'app.asar'), 'package.json').toString());
const parts = JSON.parse(await readFile(join(resources, PARTS_FILE), 'utf8'));
const appId = /^appId: (\S+)$/m.exec(await readFile(join(DESKTOP, 'electron-builder.yml'), 'utf8'))[1];
// The uninstall key the full installer writes: NsisTarget.js makes it this way.
const guid = UUID.v5(appId, UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3'));

const makensis = await getMakeNsisPath();
const stage = join(out, 'small-update');
for (const [i, dirs] of LEAVES_OUT.entries()) {
  await rm(stage, { recursive: true, force: true });
  await mkdir(stage, { recursive: true });
  await cp(join(resources, 'app.asar'), join(stage, 'app.asar'));
  await cp(web, join(stage, 'web'), {
    recursive: true,
    filter: path => !dirs.includes(relative(web, path).replaceAll('\\', '/')),
  });
  // The folders left out, one macro call each, for update.nsi to loop over.
  const list = join(out, 'small-update.nsh');
  const calls = dirs.map(dir => `  !insertmacro \${STEP} "${dir.replaceAll('/', '\\')}"\n`).join('');
  await writeFile(list, `!macro eachKept STEP\n${calls}!macroend\n`);

  const file = join(out, `mbrd-Windows-update-${version}-${parts[i]}.exe`);
  const run = spawnSync(makensis.path, [
    '-V2', '-WX', `-DVERSION=${version}`, `-DSTAGE=${stage}`, `-DLIST=${list}`, `-DOUT=${file}`,
    `-DUNINSTALL_KEY=Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${guid}`,
    join(DESKTOP, 'update.nsi'),
  ], { stdio: 'inherit', env: { ...process.env, ...makensis.env } });
  if (run.status !== 0) throw run.error ?? new Error(`makensis exited ${run.status}`);
  await rm(list);
  console.log(`[small-updates] ${file} (${((await stat(file)).size / 1048576).toFixed(1)} MB)`);
}
await rm(stage, { recursive: true, force: true });
