// An app icon is one id in five places: APP_ICONS (ui/app-icon.ts), the art in
// tools/app-icons/, a PNG for the page, an .ico for Windows, and an alias with its
// own pictures on Android. One missing is silent: the page, the window or the
// phone just keeps another icon. Checked both ways, so a removed one leaves nothing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { ROOT, read } from './helpers.js';
import { APP_ICONS, DEFAULT_APP_ICON } from '../web/assets/js/ui/app-icon.ts';

const others = APP_ICONS.map(i => i.id).sort();
const ids = [...others, DEFAULT_APP_ICON].sort();
const names = (dir, ext) => readdirSync(join(ROOT, dir)).filter(f => f.endsWith(ext)).map(f => f.slice(0, -ext.length)).sort();

test('every app icon has its art, its PNG and its .ico, and there are no others', () => {
  assert.ok(!others.includes(DEFAULT_APP_ICON), 'the default is what none chosen gives, not a choice');
  // The pattern desktop/app-icon.ts and chrome/titlebar.ts hold an id to.
  for (const id of ids) assert.match(id, /^[a-z-]{1,40}$/);
  // The default's plainer art for 32 px and less besides, and a browser tab's.
  assert.deepEqual(names('tools/app-icons', '.webp'), [...ids, `${DEFAULT_APP_ICON}-small`, `${DEFAULT_APP_ICON}-tab`].sort());
  for (const file of ['icon-tab.png', 'favicon.ico']) assert.ok(existsSync(join(ROOT, 'web/assets/img', file)), file);
  assert.deepEqual(names('web/assets/img/app-icons', '.png'), others);
  assert.deepEqual(names('desktop/icons', '.ico'), [...others, 'icon'].sort());
});

test('every app icon has a launcher alias on Android, with only the default on', () => {
  const main = 'mobile/android/app/src/main';
  const aliases = [...read(join(ROOT, main, 'AndroidManifest.xml')).matchAll(/<activity-alias([^>]*)>([\s\S]*?)<\/activity-alias>/g)]
    .map(([, head, body]) => ({
      name: /android:name="([^"]+)"/.exec(head)?.[1],
      icon: /android:icon="@mipmap\/([^"]+)"/.exec(head)?.[1],
      target: /android:targetActivity="([^"]+)"/.exec(head)?.[1],
      on: /android:enabled="true"/.test(head),
      launcher: body.includes('android.intent.category.LAUNCHER'),
    }));
  const under = id => id.replaceAll('-', '_');
  assert.deepEqual(aliases.map(a => a.name).sort(), ['.MainActivity', ...others.map(id => `.Icon_${under(id)}`)].sort());
  assert.deepEqual(aliases.filter(a => a.on).map(a => a.name), ['.MainActivity']);
  for (const a of aliases) {
    assert.ok(a.launcher, `${a.name} is not in the launcher`);
    assert.ok(existsSync(join(ROOT, main, 'java/com/valjdakosta/mbrd', `${a.target?.slice(1)}.java`)), `${a.name} opens ${a.target}, which is no class here`);
  }
  for (const id of others) {
    const name = `icon_${under(id)}`;
    assert.equal(aliases.find(a => a.name === `.Icon_${under(id)}`)?.icon, name);
    for (const file of [`mipmap-anydpi-v26/${name}.xml`, `mipmap-xxxhdpi/${name}.webp`, `mipmap-xxxhdpi/${name}_foreground.webp`, `mipmap-xxxhdpi/${name}_monochrome.webp`]) {
      assert.ok(existsSync(join(ROOT, main, 'res', file)), `no ${file} - run npm run icons in mobile/`);
    }
  }
});
