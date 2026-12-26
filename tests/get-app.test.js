// Get the app, and the ways it goes wrong without anybody noticing.
//
// It links the files of KostaJovanovic/mbrd's newest release. Every file carries
// its version, so a `releases/latest/download/<name>` link would 404 after the
// next release, and it fails only on the deployed site.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { WEB, read } from './helpers.js';
import { FILES, RELEASES, fileLinks, systemOf } from '../web/assets/js/ui/get-app.ts';

const DOWNLOADS = 'https://github.com/KostaJovanovic/mbrd/releases/download';
const release = (version, names, more = {}) => ({
  ...more,
  assets: names.map(name => ({ name, browser_download_url: `${DOWNLOADS}/v${version}/${name}` })),
});

test('Get the app knows every file the workflow publishes, each once', () => {
  assert.equal(RELEASES, 'https://github.com/KostaJovanovic/mbrd/releases/latest');
  const flow = read(join(WEB, '..', '.github', 'workflows', 'release.yml'));
  const names = [...new Set([...flow.matchAll(/"(mbrd-[\w-]+-)\$VERSION(\.\w+)"/g)].map(m => `${m[1]}1.2.3${m[2]}`))];
  assert.equal(names.length, FILES.length, `release.yml publishes ${names.join(', ')}`);
  for (const name of names) assert.equal(FILES.filter(f => f.name.test(name)).length, 1, name);
});

test('each link is the newest release that has the file', () => {
  const links = fileLinks([
    release('1.3.0', ['mbrd-Windows-1.3.0.exe'], { prerelease: true }),
    release('1.2.0', ['mbrd-Windows-1.2.0.exe', 'mbrd-android-1.2.0.apk']),
    release('1.1.0', ['mbrd-Windows-1.1.0.exe', 'mbrd-mac-universal-1.1.0.dmg', 'mbrd-linux-x64-1.1.0.deb']),
    { assets: [{ name: 'mbrd-linux-x64-1.0.0.AppImage', browser_download_url: 'https://example.com/x' }] },
  ]);
  assert.deepEqual(links.map(url => url.replace(`${DOWNLOADS}/`, '')), [
    'v1.2.0/mbrd-Windows-1.2.0.exe', 'v1.1.0/mbrd-mac-universal-1.1.0.dmg', '',
    'v1.1.0/mbrd-linux-x64-1.1.0.deb', 'v1.2.0/mbrd-android-1.2.0.apk',
  ]);
});

test('the system is read off the user agent', () => {
  const mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15';
  assert.equal(systemOf('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0'), 'windows');
  assert.equal(systemOf(mac), 'mac');
  assert.equal(systemOf(mac, 5), 'ipad');
  assert.equal(systemOf('Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) Safari/604.1', 5), 'iphone');
  assert.equal(systemOf('Mozilla/5.0 (Linux; Android 10; K) Chrome/140.0', 5), 'android');
  assert.equal(systemOf('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Firefox/140.0'), 'linux');
  assert.equal(systemOf('Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) Chrome/140.0'), '');
});

test('the policy lets the page ask for them', () => {
  const policy = /^ {2}Content-Security-Policy: .*?connect-src ([^;]+);/m.exec(read(join(WEB, '_headers')));
  assert.ok(policy?.[1].split(' ').includes('https://api.github.com'), 'connect-src has no https://api.github.com');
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
