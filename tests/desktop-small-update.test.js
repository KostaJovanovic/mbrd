// The small Windows updates: which one an installed copy takes, and what makes
// it take the full installer instead. A wrong yes here is an app missing files.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import { ROOT, read } from './helpers.js';
import { SMALL_ASSET, smallUpdate } from '../desktop/small-update.mts';
import { fingerprints, writeParts } from '../desktop/scripts/update-parts.mjs';

const CODE = 'aaaaaaaaaaaa';
const WEB = 'bbbbbbbbbbbb';
const file = (version, part) => ({ name: `mbrd-Windows-update-${version}-${part}.exe` });
const full = { name: 'mbrd-Windows-1.0.40.exe' };

test('the smallest update that fits is taken', () => {
  const release = [full, file('1.0.40', WEB), file('1.0.40', CODE)];
  assert.equal(smallUpdate(release, '1.0.40', [CODE, WEB]), release[2]);
  assert.equal(smallUpdate(release, '1.0.40', ['cccccccccccc', WEB]), release[1]);
});

test('a copy with other parts, or none listed, takes no small update', () => {
  const release = [full, file('1.0.40', CODE), file('1.0.39', WEB)];
  assert.equal(smallUpdate(release, '1.0.40', ['cccccccccccc', WEB]), undefined);
  for (const parts of [undefined, null, {}, 'aaaaaaaaaaaa', [], [null, 7]]) {
    assert.equal(smallUpdate(release, '1.0.40', parts), undefined);
  }
});

test('no pattern that looks for the full installer finds a small update', () => {
  const updates = read(join(ROOT, 'desktop', 'updates.ts'));
  const page = read(join(ROOT, 'web', 'assets', 'js', 'ui', 'get-app.ts'));
  const installer = new RegExp(/INSTALLER_ASSET = \/(.+)\/;/.exec(updates)[1]);
  const link = new RegExp(/system: 'windows'.*name: \/(.+)\/ \}/.exec(page)[1]);
  const { name } = file('1.0.40', '123456789012');
  assert.match(name, SMALL_ASSET);
  assert.doesNotMatch(name, installer);
  assert.doesNotMatch(name, link);
  assert.doesNotMatch(full.name, SMALL_ASSET);
});

test('a fingerprint changes with what its update leaves out, and with nothing else', async t => {
  const app = mkdtempSync(join(tmpdir(), 'mbrd-parts-'));
  t.after(() => rmSync(app, { recursive: true, force: true }));
  const put = (path, text) => {
    mkdirSync(dirname(join(app, path)), { recursive: true });
    writeFileSync(join(app, path), text);
  };
  put('mbrd.exe', '1');
  put('ffmpeg.dll', '1');
  put('resources/app.asar', '1');
  put('resources/web/index.html', '1');
  put('resources/web/assets/img/a.avif', '1');
  put('resources/web/assets/vendor/v.wasm', '1');
  const [code, web] = await fingerprints(app, '45.0.0');
  assert.notEqual(code, web);

  put('mbrd.exe', '2');
  put('resources/app.asar', '2');
  put('resources/web/index.html', '2');
  put('resources/web/assets/new.js', '2');
  await writeParts(app, '45.0.0');
  assert.deepEqual(JSON.parse(readFileSync(join(app, 'resources/web/update-parts.json'), 'utf8')), [code, web]);
  assert.deepEqual(await fingerprints(app, '45.0.0'), [code, web], 'the list itself is not a part');

  put('resources/web/assets/img/b.avif', '1');
  const [code2, web2] = await fingerprints(app, '45.0.0');
  assert.notEqual(code2, code, 'a new picture needs the larger small update');
  assert.equal(web2, web);

  put('ffmpeg.dll', '2');
  assert.notEqual((await fingerprints(app, '45.0.0'))[1], web, 'a new library needs the full installer');
  assert.notEqual((await fingerprints(app, '46.0.0'))[1], (await fingerprints(app, '45.0.0'))[1]);
});

test('a small update that did not take is followed by the full installer', () => {
  const updates = read(join(ROOT, 'desktop', 'updates.ts'));
  const start = updates.slice(updates.indexOf('function runInstaller('));
  assert.ok(start.indexOf('writeFileSync(smallFile()') < start.indexOf('spawn('), 'noted before it starts');
  assert.match(updates, /smallFile\(\), 'utf8'\)\)\?\.version === rel\.version\) return undefined;/);
});

test('the one list of packed files is the top-level one', () => {
  // Under win:, mac: or linux: it packs the whole desktop folder, boards in
  // portable/data included, and the build still passes.
  const builder = read(join(ROOT, 'desktop', 'electron-builder.yml'));
  assert.match(builder, /^files:$/m);
  assert.doesNotMatch(builder, /^ +files:/m);
});
