// The Android shell's own checks, read as text: no JDK or Android SDK runs in
// this suite. Each holds one rule a crafted file with an XSS would test first,
// since it can call every plugin and fetch every route directly.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { ROOT, read } from './helpers.js';

const APP = join(ROOT, 'mobile', 'android', 'app', 'src', 'main');
const JAVA = join(APP, 'java', 'com', 'valjdakosta', 'mbrd');
const skip = !existsSync(JAVA) && 'mobile/ is absent from this checkout';

test('Capacitor\'s file and content routes answer 404 before any origin branch', { skip }, () => {
  const client = read(join(JAVA, 'MbrdWebViewClient.java'));
  const intercept = /WebResourceResponse intercept\([\s\S]*?\n {4}\}/.exec(client)[0];
  const refused = intercept.indexOf('if (path.startsWith("/_capacitor_")) return status(404);');
  assert.ok(refused > 0, 'no 404 for /_capacitor_');
  // http://app and the live-reload server reach Capacitor's server through
  // these branches, which serve the two routes on every host they know.
  for (const branch of ['bridge.getServerUrl()', 'boolean appOrigin', 'bridge.getLocalServer()']) {
    const at = intercept.indexOf(branch);
    assert.ok(at > refused, `${branch} comes before the 404`);
  }
  assert.equal([...intercept.matchAll(/_capacitor_/g)].length, 1);
});

test('the FileProvider hands out only the share folder and the camera\'s', { skip }, () => {
  // Wider, "Open with" on a URI of the app's own provider made mbrd read a
  // file the sending app could not, and hand it to the page.
  const paths = read(join(APP, 'res', 'xml', 'file_paths.xml')).replace(/<!--[\s\S]*?-->/g, '');
  const entries = [...paths.matchAll(/<([a-z-]+-path)\b([^>]*)\/>/g)];
  assert.deepEqual(entries.map(e => [e[1], / path="([^"]+)"/.exec(e[2])[1]]),
    [['cache-path', 'mbrd-share/'], ['cache-path', 'mbrd-camera/']]);
  const shell = read(join(JAVA, 'MbrdShell.java'));
  assert.match(shell, /new File\(ctx\.getCacheDir\(\), "mbrd-share"\)/, 'share() stages where the provider looks');
  const client = read(join(JAVA, 'MbrdChromeClient.java'));
  assert.match(client, /new File\(ctx\.getCacheDir\(\), "mbrd-camera"\)/, 'and so does the camera');
});

test('a row of the app icon or a widget names a board in the folder, and nothing else', { skip }, () => {
  // Any app can send that intent, and the name in it becomes a path.
  const files = read(join(JAVA, 'MbrdFiles.java'));
  const named = /static JSObject folderBoard\([\s\S]*?\n {4}\}/.exec(files)[0];
  const checked = named.indexOf('MbrdNames.isFolderBoard(dir, file)');
  assert.ok(checked > named.indexOf('new File(dir, name).getCanonicalFile()'), 'the canonical path is what is checked');
  assert.ok(named.indexOf('fileResult(file)') > checked, 'and before the page gets it');
  const shell = read(join(JAVA, 'MbrdShell.java'));
  assert.match(/private void fromHome\([\s\S]*?\n {4}\}/.exec(shell)[0], /command\.put\("name", "addNote"\)/, 'the command is written here, never read from the intent');
});

test('every launcher entry carries the share sheet\'s boards, and the rows match them', { skip }, () => {
  // Android reads the file from the entry that is on, so one alias without it
  // loses the boards for whoever wears that icon.
  const manifest = read(join(APP, 'AndroidManifest.xml'));
  const aliases = [...manifest.matchAll(/<activity-alias[\s\S]*?<\/activity-alias>/g)].map(m => m[0]);
  assert.ok(aliases.length > 1);
  for (const alias of aliases) {
    assert.match(alias, /<meta-data android:name="android\.app\.shortcuts" android:resource="@xml\/share_targets" \/>/, /name="([^"]+)"/.exec(alias)[1]);
  }
  const targets = read(join(APP, 'res', 'xml', 'share_targets.xml'));
  const category = /<category android:name="([^"]+)"/.exec(targets)[1];
  assert.ok(read(join(JAVA, 'MbrdHome.java')).includes(`"${category}"`), 'the rows have the category the target asks for');
});

test('an import names its files off the UI thread', { skip }, () => {
  // Up to 500 provider queries on the UI thread were an ANR on a slow provider.
  const files = read(join(JAVA, 'MbrdFiles.java'));
  const done = /private void importDone\([\s\S]*?\n {4}\}/.exec(files)[0];
  const off = done.indexOf('IO.execute(');
  assert.ok(off > 0, 'importDone() hands the work to IO');
  assert.ok(done.indexOf('displayName(') > off, 'every name is read on IO');
});

test('an incoming file on the app\'s own provider is refused', { skip }, () => {
  const shell = read(join(JAVA, 'MbrdShell.java'));
  const deliver = /boolean deliver\(Intent intent\) \{[\s\S]*?\n {4}\}/.exec(shell)[0];
  assert.match(deliver, /ContentResolver\.SCHEME_CONTENT\.equals\(u\.getScheme\(\)\) && !isOwn\(ctx, u\)/);
  const isOwn = /private static boolean isOwn\([\s\S]*?\n {4}\}/.exec(shell)[0];
  assert.match(isOwn, /ctx\.getPackageName\(\) \+ "\.fileprovider"/);
  assert.match(isOwn, /resolveContentProvider\(authority, 0\)/);
});
