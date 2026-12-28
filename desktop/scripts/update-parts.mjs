// Fingerprints for the small Windows updates (small-updates.mjs builds them,
// ../small-update.mts picks one). Each is a hash of every packed file that small
// update leaves out, so equal hashes mean an installed copy already has the rest.
// after-pack.cjs writes them into the package.

import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DESKTOP = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The folders of web/ each small update leaves out, the smallest update first.
 *  Both carry app.asar and the rest of web/. */
export const LEAVES_OUT = [
  ['assets/vendor', 'assets/img', 'assets/fonts', 'assets/audio'],
  ['assets/vendor'],
];

/** Inside web/, so it changes in the same rename as the pages it describes. */
export const PARTS_FILE = 'web/update-parts.json';

/** What the full installer does besides copying files, and what shapes mbrd.exe.
 *  The exe itself carries the version, so its hash is new every time. */
const SETUP = ['electron-builder.yml', 'installer.nsh', 'icons/icon.ico'];

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

/** One 12-digit hash per entry of LEAVES_OUT, for an unpacked app folder. */
export async function fingerprints(appDir, electronVersion) {
  const setup = [`electron ${electronVersion}`];
  for (const name of SETUP) setup.push(`${name} ${sha256(await readFile(join(DESKTOP, name)))}`);
  const files = [];
  for (const entry of await readdir(appDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name).slice(appDir.length + 1).replaceAll('\\', '/');
    if (path === 'mbrd.exe' || path === 'resources/app.asar') continue;
    const web = /^resources\/web\/(.+)$/.exec(path)?.[1];
    // In every small update, so in no fingerprint.
    if (web && !LEAVES_OUT[0].some(dir => web.startsWith(dir + '/'))) continue;
    files.push({ web, line: `${path} ${sha256(await readFile(join(appDir, path)))}` });
  }
  files.sort((a, b) => (a.line < b.line ? -1 : 1));
  return LEAVES_OUT.map(dirs => {
    const left = files.filter(f => !f.web || dirs.some(dir => f.web.startsWith(dir + '/')));
    return sha256([...setup, ...left.map(f => f.line)].join('\n')).slice(0, 12);
  });
}

/** Write them into the package, for updates.ts and small-updates.mjs to read. */
export async function writeParts(appDir, electronVersion) {
  await writeFile(join(appDir, 'resources', PARTS_FILE), JSON.stringify(await fingerprints(appDir, electronVersion)));
}
