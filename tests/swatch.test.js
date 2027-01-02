// The swatch, and research/docs/mbrd-format.md's promise that an unknown `type`
// is kept and written back. No DOM, so the renderer is not tested.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  board, byId, addItems, undo, redo, serializeBoard, setSwatchHex, setBoardMode,
} from '../web/assets/js/state.ts';
import {
  daubOf, swatchHex, swatchInk, SWATCH_DEFAULT, defaultSize, hasRenderer,
} from '../web/assets/js/canvas/renderers.ts';
import { contrast } from '../web/assets/js/color.ts';
import { colourFormats } from '../web/assets/js/ui/swatch-box.ts';
import { fresh } from './state-fixtures.js';

beforeEach(() => {
  setBoardMode('desktop');
  fresh();
});

const swatch = (props = {}) => ({
  type: 'swatch', w: 128, h: 148, name: '#AABBCC', meta: { hex: '#aabbcc' }, ...props,
});

// ---------------------------------------------------------------------------
// The colour, held to what it has to be
// ---------------------------------------------------------------------------

test('a swatch colour is six lowercase hex digits or the default', () => {
  // `<input type="color">` takes nothing else, and it reaches a custom property.
  assert.equal(swatchHex('#AABBCC'), '#aabbcc', 'case is normalised, not rejected');
  assert.equal(swatchHex('  #aabbcc  '), '#aabbcc');
  assert.equal(swatchHex('#f00'), '#ff0000', 'the short form is folded out, not refused');
  assert.equal(swatchHex('#ABC'), '#aabbcc');
});

test('anything that is not a colour falls back rather than reaching the card', () => {
  // `meta` is open. A named colour is valid CSS but the picker cannot show it.
  for (const bad of ['red', 'rgb(1,2,3)', '#gggggg', '#12345', 'aabbcc', '', null, undefined, 42, {}]) {
    assert.equal(swatchHex(bad), SWATCH_DEFAULT, `${JSON.stringify(bad)} should fall back`);
  }
});

test('the default is a grey, which is the app declining to pick a colour', () => {
  const [r, g, b] = [1, 3, 5].map(i => parseInt(SWATCH_DEFAULT.slice(i, i + 2), 16));
  assert.equal(r, g);
  assert.equal(g, b, `${SWATCH_DEFAULT} should be neutral - see SWATCH_DEFAULT`);
});

test('what is written on a swatch is readable on every grey', () => {
  for (let v = 0; v < 256; v++) {
    const hex = '#' + v.toString(16).padStart(2, '0').repeat(3);
    assert.ok(contrast(hex, swatchInk(hex)) >= 3, `${swatchInk(hex)} on ${hex}`);
  }
});

test('swatches added in a row never repeat a stroke, and the example board has all four', () => {
  // A palette's ids count by one; swatches added singly take two each.
  for (const step of [1, 2]) {
    const daubs = Array.from({ length: 40 }, (_, i) => daubOf(`i${(i * step).toString(36)}-abc123`));
    for (let i = 1; i < 40; i++) assert.notEqual(daubs[i], daubs[i - 1], `step ${step}: ${daubs.join()}`);
    for (let i = 0; i < 32; i++) assert.equal(new Set(daubs.slice(i, i + 8)).size, 4, `step ${step}: ${daubs.join()}`);
  }
  assert.match(addItems([swatch()])[0].id, /^i[0-9a-z]+-/, 'the shape daubOf() reads');
  const shown = ['pink', 'green', 'yellow', 'sage'].map(name => daubOf(`ex-${name}`));
  assert.deepEqual([...shown].sort(), [1, 2, 3, 4]);
});

test('a colour is written right in each format, greys included', () => {
  const of = hex => Object.fromEntries(colourFormats(hex));
  assert.deepEqual(of('#3f6f69'), {
    HEX: '#3F6F69', RGB: 'rgb(63, 111, 105)', HSL: 'hsl(173, 28%, 34%)', HSB: '173°, 43%, 44%',
    // Edge's own oklch(from #3f6f69 l c h): 0.50566 0.0534389 185.43.
    CMYK: '43%, 0%, 5%, 56%', OKLCH: 'oklch(50.6% 0.053 185.4)',
  });
  assert.deepEqual(of('#000000'), {
    HEX: '#000000', RGB: 'rgb(0, 0, 0)', HSL: 'hsl(0, 0%, 0%)', HSB: '0°, 0%, 0%',
    CMYK: '0%, 0%, 0%, 100%', OKLCH: 'oklch(0% 0 0)',
  });
  assert.deepEqual(of('#ffffff'), {
    HEX: '#FFFFFF', RGB: 'rgb(255, 255, 255)', HSL: 'hsl(0, 0%, 100%)', HSB: '0°, 0%, 100%',
    CMYK: '0%, 0%, 0%, 0%', OKLCH: 'oklch(100% 0 0)',
  });
  assert.equal(of('#ff0000').HSL, 'hsl(0, 100%, 50%)');
});

// ---------------------------------------------------------------------------
// The type
// ---------------------------------------------------------------------------

test('a swatch has a renderer and a box sized for a colour and a number', () => {
  assert.ok(hasRenderer('swatch'));
  const { w, h } = defaultSize('swatch');
  assert.ok(h > w, `the hex line makes it taller than it is wide, got ${w}x${h}`);
  assert.ok(w > 48, `a swatch starts below the resize floor at ${w}`);
  assert.ok(w < defaultSize('image').w, 'a swatch should not outweigh a photo');
});

test('a swatch survives serialize and reload with its colour and its name', () => {
  addItems([swatch()]);
  const written = serializeBoard();
  const out = written.items.find(i => i.type === 'swatch');
  assert.ok(out, 'the swatch reached the file');
  assert.equal(out.meta.hex, '#aabbcc');
  assert.equal(out.name, '#AABBCC');
  assert.equal(out.asset, null, 'a swatch has no bytes behind it');
});

// ---------------------------------------------------------------------------
// The promise that made adding it safe
// ---------------------------------------------------------------------------

test('a type this build has never heard of loads, keeps its meta and is written back', () => {
  // An older build meeting a new type: carried, unknown meta included.
  fresh([{ type: 'sculpture', w: 200, h: 200, name: 'thing', meta: { chisel: 'fine' } }]);
  const it = board.items.find(i => i.type === 'sculpture');
  assert.ok(it, 'an unrecognised type is still an item');
  assert.equal(it.meta.chisel, 'fine', 'unknown meta is carried untouched');
  assert.equal(hasRenderer('sculpture'), false, 'and there is nothing to draw it with');

  const out = serializeBoard().items.find(i => i.type === 'sculpture');
  assert.ok(out, 'it goes back out again');
  assert.equal(out.meta.chisel, 'fine');
});

// ---------------------------------------------------------------------------
// Recolouring
// ---------------------------------------------------------------------------

test('recolouring writes the hex and the name as one undoable step', () => {
  const [it] = addItems([swatch()]);
  setSwatchHex(it.id, '#112233');
  assert.equal(byId(it.id).meta.hex, '#112233');
  assert.equal(byId(it.id).name, '#112233'.toUpperCase(),
    'the number is the name - see setSwatchHex');

  undo();
  assert.equal(byId(it.id).meta.hex, '#aabbcc', 'one Ctrl+Z takes back both halves');
  assert.equal(byId(it.id).name, '#AABBCC');

  redo();
  assert.equal(byId(it.id).meta.hex, '#112233');
  assert.equal(byId(it.id).name, '#112233'.toUpperCase());
});

test('recolouring keeps a name somebody gave it', () => {
  const [it] = addItems([swatch({ name: 'Front door' })]);
  setSwatchHex(it.id, '#112233');
  assert.equal(byId(it.id).meta.hex, '#112233');
  assert.equal(byId(it.id).name, 'Front door');
});

test('a colour the card could not show is dropped rather than stored', () => {
  const [it] = addItems([swatch()]);
  for (const bad of ['red', '#f00', 'nonsense', '', null]) {
    setSwatchHex(it.id, bad);
    assert.equal(byId(it.id).meta.hex, '#aabbcc', `${JSON.stringify(bad)} should not land`);
  }
  // The short form too: swatchHex() folds it for the card, but it is not stored.
});

test('recolouring a swatch that arrived without a colour can be undone back to none', () => {
  // A hand-written swatch can have no hex: undo must remove the key, not set it
  // to undefined.
  const [it] = addItems([{ type: 'swatch', w: 128, h: 148, name: 'x' }]);
  setSwatchHex(it.id, '#112233');
  undo();
  assert.equal('hex' in byId(it.id).meta, false, 'the key is gone, not undefined');
  assert.equal(byId(it.id).name, 'x', 'and the name it had comes back');
});

test('only a swatch can be recoloured', () => {
  const [it] = addItems([{ type: 'note', w: 100, h: 100, meta: { text: 'n' } }]);
  setSwatchHex(it.id, '#112233');
  assert.equal(byId(it.id).meta.hex, undefined);
});
