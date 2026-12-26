// The version a commit reads as, before and after a crown, which is also the
// semver its installers carry, and the two lists save.bat appends to, which must
// each stay the one line its regex finds.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { versionLabel, RELEASE_COMMITS, MIDDLE_COMMITS, COMMIT_COUNT, VERSION } from '../web/assets/js/version.js';
import { semver } from '../desktop/scripts/version.mjs';
import { ROOT, read } from './helpers.js';

test('the last number counts commits, and starts again at each full and middle release', () => {
  const at = n => versionLabel(n, [700, 900], [750, 800, 950]);
  assert.equal(at(5), '0.0.5');
  assert.equal(at(699), '0.0.699');
  assert.equal(at(700), '1.0.0');
  assert.equal(at(701), '1.0.1');
  assert.equal(at(750), '1.1.0');
  assert.equal(at(812), '1.2.12');
  assert.equal(at(900), '2.0.0', 'a full release starts the middle number again');
  assert.equal(at(953), '2.1.3');
});

test('the 1.0 release is 1.0.0, as its installers say', () => {
  assert.equal(versionLabel(RELEASE_COMMITS[0]), '1.0.0');
});

test('the app and the installers name the same version', () => {
  assert.equal(semver(versionLabel()), versionLabel());
  assert.throws(() => semver('1.0'), /major/);
});

test('the stamped label is what versionLabel says for the stamped count', () => {
  assert.equal(VERSION, versionLabel(COMMIT_COUNT));
});

test('both lists are ascending and each on the one line save.bat rewrites', () => {
  const src = read(join(ROOT, 'web', 'assets', 'js', 'version.js'));
  const bat = read(join(ROOT, 'save.bat'));
  for (const [name, list] of Object.entries({ RELEASE_COMMITS, MIDDLE_COMMITS })) {
    assert.deepEqual([...new Set(list)].sort((a, b) => a - b), list);
    assert.match(src, new RegExp(`^export const ${name} = \\[[\\d, ]*\\];$`, 'm'));
    assert.ok(bat.includes(`set "CROWN=${name}"`), `save.bat never appends to ${name}`);
  }
  assert.match(bat, /export const %CROWN% = \\\[\(\[\\d, \]\*\)\\\];/);
});
