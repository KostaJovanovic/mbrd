// The version a commit reads as, before and after a crown, which is also the
// semver its installers carry, and the list save.bat appends to, which must
// stay the one line its regex finds.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { versionLabel, RELEASE_COMMITS, COMMIT_COUNT, VERSION } from '../web/assets/js/version.js';
import { semver } from '../desktop/scripts/version.mjs';
import { ROOT, read } from './helpers.js';

test('a crown moves the first number, and the commit count never starts again', () => {
  assert.equal(versionLabel(5, [700]), '0.0.5');
  assert.equal(versionLabel(699, [700]), '0.0.699');
  assert.equal(versionLabel(700, [700]), '1.0.700');
  assert.equal(versionLabel(701, [700]), '1.0.701');
  assert.equal(versionLabel(903, [700, 900]), '2.0.903');
});

test('the app and the installers name the same version', () => {
  assert.equal(semver(versionLabel()), versionLabel());
  assert.throws(() => semver('1.0'), /major/);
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
