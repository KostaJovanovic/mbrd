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
  // A ring drawn on the card paints at the card's depth, so a card stacked
  // higher covered the outline of a selected one. The layer has to exist, sit
  // over the item stack (the raised title card's 100000 included) and refuse the
  // pointer so the grips under it still take presses.
  const html = await readFile(new URL('web/index.html', root), 'utf8');
  const css = appCss();
  assert.match(html, /<div id="item-rings" aria-hidden="true"><\/div>/);
  assert.match(css, /#item-rings\s*\{[^}]*z-index:\s*1000000;/s);
  assert.match(css, /#item-rings\s*\{[^}]*pointer-events:\s*none;/s);
  assert.doesNotMatch(css, /\.item\.is-selected::before\s*\{[^}]*border-width:\s*calc/s);
});

test('the fence band is sunk below the underlay its cards cast onto', async () => {
  // A fence left in the item stack painted out the shadow of every card
  // inside it, since the shadow underlay sits below the item layer so no card
  // casts across another. Ground goes under the shadows; both underlays
  // refuse the pointer so passing beneath them is free.
  const css = appCss();
  assert.match(css, /#web\s*\{[^}]*pointer-events:\s*none;/s);
  assert.match(css, /#item-shadows\s*\{[^}]*pointer-events:\s*none;/s);
});
