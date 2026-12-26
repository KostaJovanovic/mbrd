// The version a commit reads as, before and after a crown, and the semver its
// installers carry: the two must say the same number (1.005 is 1.5.0), and the
// list save.bat appends to must stay the one line its regex finds.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { versionLabel, RELEASE_COMMITS, COMMIT_COUNT, VERSION } from '../web/assets/js/version.js';
import { semver } from '../desktop/scripts/version.mjs';
import { ROOT, read } from './helpers.js';

test('until 1.0 launches, every commit is 1.0', () => {
  assert.equal(versionLabel(963, []), '1.0');
  assert.equal(versionLabel(1200, []), '1.0');
});

test('a crowned commit reads X.0, the ones after it count up in three digits', () => {
  assert.equal(versionLabel(5, [700]), '0.05');
  assert.equal(versionLabel(699, [700]), '0.699');
  assert.equal(versionLabel(700, [700]), '1.0');
  assert.equal(versionLabel(701, [700]), '1.001');
  assert.equal(versionLabel(812, [700]), '1.112');
  assert.equal(versionLabel(900, [700, 900]), '2.0');
  assert.equal(versionLabel(903, [700, 900]), '2.003');
});

test('the app and the installers name the same version', () => {
  assert.equal(semver(versionLabel(705, [700])), '1.5.0');
  assert.equal(semver(versionLabel(700, [700])), '1.0.0');
  assert.equal(semver(versionLabel(663, [700])), '0.663.0');
});

test('the stamped label is what versionLabel says for the stamped count', () => {
  assert.equal(VERSION, versionLabel(COMMIT_COUNT));
});

test('the crowned list is ascending and on the one line save.bat rewrites', () => {
  assert.deepEqual([...RELEASE_COMMITS].sort((a, b) => a - b), RELEASE_COMMITS);
  assert.equal(new Set(RELEASE_COMMITS).size, RELEASE_COMMITS.length);
  const src = read(join(ROOT, 'web', 'assets', 'js', 'version.js'));
  assert.match(src, /^export const RELEASE_COMMITS = \[[\d, ]*\];$/m);
  assert.match(read(join(ROOT, 'save.bat')), /export const RELEASE_COMMITS = \\\[\(\[\\d, \]\*\)\\\];/);
});
