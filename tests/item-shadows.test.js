import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { appCss } from './helpers.js';

const root = new URL('../', import.meta.url);

test('board item shadows are mirrored into one layer below every item', async () => {
  const html = await readFile(new URL('web/index.html', root), 'utf8');
  const css = appCss();

  assert.match(html, /<div id="item-shadows" aria-hidden="true"><\/div>/);
  assert.match(css, /#item-shadows\s*\{[^}]*z-index:\s*-1;/s);
  assert.match(css, /#web\s*\{[^}]*z-index:\s*-2;/s);
  assert.match(css, /\.item-shadow\s*\{[^}]*box-shadow:\s*var\(--item-shadow\);/s);
  assert.match(css, /\.item\s*\{[^}]*box-shadow:\s*none;/s);
});

test('selection rings are mirrored into one layer above every item', async () => {
  // A ring on the card itself is covered by higher cards. The layer sits over
  // the stack (the title card's 100000 too) and lets presses through to grips.
  const html = await readFile(new URL('web/index.html', root), 'utf8');
  const css = appCss();
  assert.match(html, /<div id="item-rings" aria-hidden="true"><\/div>/);
  assert.match(css, /#item-rings\s*\{[^}]*z-index:\s*1000000;/s);
  assert.match(css, /#item-rings\s*\{[^}]*pointer-events:\s*none;/s);
  assert.doesNotMatch(css, /\.item\.is-selected::before\s*\{[^}]*border-width:\s*calc/s);
});

test('the fence band is sunk below the underlay its cards cast onto', async () => {
  // A fence in the item stack would paint out the shadows inside it, and one
  // drawn in #world at all would hide the lines that go into it.
  const css = appCss();
  assert.match(css, /#web-plane ~ #world \.item\[data-type="fence"\][^{]*\{ background: none; \}/);
  // The plane goes off with the last line, but never from under a fence.
  assert.match(css, /#web-plane\.no-lines:not\(:has\(> \.item-shadow[^{]*\{ display: none; \}/);
  assert.match(await readFile(new URL('web/index.html', root), 'utf8'), /id="web-plane"[\s\S]*id="world"/);
  assert.match(css, /#web\s*\{[^}]*pointer-events:\s*none;/s);
  assert.match(css, /#item-shadows\s*\{[^}]*pointer-events:\s*none;/s);
});
