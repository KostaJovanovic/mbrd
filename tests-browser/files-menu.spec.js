// The Files tool's menu: a voice note recorded into a sound card, off Chromium's
// pretend microphone. And a copied picture card, whose picture goes on the
// system clipboard and pastes back as the card.

import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { test, expect, items, frames } from './harness.js';

const ICON = new URL('../web/assets/img/icon-192.png', import.meta.url);

test.skip(({ browserName }) => browserName !== 'chromium', 'the pretend microphone and clipboard permission are Chromium\'s');

test.use({
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  permissions: ['clipboard-read', 'clipboard-write', 'microphone'],
});

const cards = async page => (await items(page)).filter(i => !i.id.startsWith('__'));

test('hovering Files offers a voice note, which lands as a sound with a length', async ({ app }) => {
  await app.hover('#toolbar [data-cmd="add-files"]');
  await app.click('#ctx-menu >> text=Voice note');
  await expect(app.locator('#ask-title')).toHaveText('Recording');
  await expect(app.locator('#ask-body')).toHaveText('0:02', { timeout: 8000 });
  await app.click('#ask-go');
  await expect.poll(async () => (await cards(app)).filter(i => i.type === 'audio').length, { timeout: 15_000 }).toBe(1);
  const seconds = await app.evaluate(async () => {
    const it = window.mbrd.board.items.find(i => i.type === 'audio');
    const src = document.querySelector(`[data-id="${it.id}"] audio`)?.src;
    const el = new Audio(src);
    await new Promise((done, fail) => { el.onloadedmetadata = done; el.onerror = () => fail(new Error('no sound')); });
    return el.duration;
  });
  expect(seconds).toBeGreaterThan(1.5);
  expect(seconds).toBeLessThan(6);
});

test('a discarded voice note can be kept after all', async ({ app }) => {
  await app.evaluate(() => { void window.mbrd.cmds.addVoiceNote(); });
  await expect(app.locator('#ask-body')).toHaveText('0:01', { timeout: 8000 });
  await app.keyboard.press('Escape');
  await expect(app.locator('#toast')).toContainText('Voice note discarded');
  expect((await cards(app)).filter(i => i.type === 'audio')).toHaveLength(0);
  await app.click('#toast button:has-text("Keep it")');
  await expect.poll(async () => (await cards(app)).filter(i => i.type === 'audio').length, { timeout: 15_000 }).toBe(1);
});

test('a copied picture is a picture to other apps, and the same card here', async ({ app }) => {
  const choosing = app.waitForEvent('filechooser');
  await app.evaluate(() => { void window.mbrd.cmds.addFiles(); });
  await (await choosing).setFiles([{ name: 'icon.png', mimeType: 'image/png', buffer: Buffer.from(await readFile(ICON)) }]);
  await expect.poll(async () => (await cards(app)).filter(i => i.type === 'image').length).toBe(1);
  await frames(app);
  await app.evaluate(() => { document.activeElement?.blur(); });
  await app.keyboard.press('Control+c');
  await expect.poll(() => app.evaluate(async () => {
    const [it] = await navigator.clipboard.read();
    return it.types.join();
  })).toBe('image/png');
  await app.keyboard.press('Control+v');
  await expect.poll(async () => (await cards(app)).filter(i => i.type === 'image').length).toBe(2);
  // The card, name and file, and not a new picture out of the clipboard.
  const [a, b] = await app.evaluate(() => window.mbrd.board.items.filter(i => i.type === 'image')
    .map(i => ({ name: i.name, hash: i.asset.hash })));
  expect(b).toEqual(a);

  // A different picture from elsewhere is a new card.
  await app.evaluate(async () => {
    const c = document.createElement('canvas');
    c.width = c.height = 192;
    c.getContext('2d').fillRect(0, 0, 192, 192);
    const png = await new Promise(done => c.toBlob(done, 'image/png'));
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
  });
  await app.keyboard.press('Control+v');
  await expect.poll(async () => (await cards(app)).filter(i => i.type === 'image').length).toBe(3);
  const last = await app.evaluate(() => window.mbrd.board.items.filter(i => i.type === 'image').at(-1).asset.hash);
  expect(last).not.toBe(a.hash);
});
