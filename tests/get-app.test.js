// Get the app, and the ways it goes wrong without anybody noticing.
//
// It opens the latest release of KostaJovanovic/mbrd. Every release file
// carries its version, so a `releases/latest/download/<name>` link would 404
// after the next release, and it fails only on the deployed site.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { WEB, read } from './helpers.js';

const LATEST = 'https://github.com/KostaJovanovic/mbrd/releases/latest';

test('Get the app opens the latest release in the public repo', () => {
  const view = read(join(WEB, 'assets', 'js', 'commands', 'view.ts'));
  assert.ok(view.includes(`export const RELEASES = '${LATEST}';`),
    'commands/view.ts should send Get the app to releases/latest on KostaJovanovic/mbrd');
  assert.match(view, /getApp: \(\) => \{ window\.open\(RELEASES,/, 'getApp no longer opens RELEASES');
});

test('the desktop updater opens the same page', () => {
  const updates = read(join(WEB, '..', 'desktop', 'updates.ts'));
  assert.match(updates, /RELEASE_PAGE = `https:\/\/github\.com\/\$\{OWNER\}\/\$\{REPO\}\/releases\/latest`/);
  assert.match(updates, /const OWNER = 'KostaJovanovic';/);
  assert.match(updates, /const REPO = 'mbrd';/);
});

test('the workflow publishes where the updaters read', () => {
  const flow = read(join(WEB, '..', '.github', 'workflows', 'release.yml'));
  assert.match(flow, /-PmbrdUpdateFeed=https:\/\/api\.github\.com\/repos\/\$\{\{ github\.repository \}\}\/releases\/latest/);
  assert.ok(!flow.includes('mbrd-release'), 'a build goes to the old release repository');
});
