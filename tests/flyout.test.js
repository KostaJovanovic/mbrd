// The toolbar's hover flyouts. Pointer behaviour is not testable here; this
// checks that the table names real buttons, rows match their catalogues, and
// asking a note for a colour changes nothing else.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { WEB, JS, read } from './helpers.js';
import { FLYOUTS, arrangeEntries, noteEntries, colourEntries, computedHex } from '../web/assets/js/ui/flyout.ts';
import { ARRANGEMENTS, SORTS } from '../web/assets/js/arrange/arrangements.ts';
import { addNote } from '../web/assets/js/import/drop.ts';
import { NOTE_TINTS } from '../web/assets/js/canvas/note-model.ts';
import { fresh } from './state-fixtures.js';

const html = read(join(WEB, 'index.html'));

/** The toolbar and nothing else on the page. */
const bar = html.match(/<div id="toolbar"[\s\S]*?\n<\/div>/)?.[0] ?? '';

test('every button the table names is a button on the bar', () => {
  assert.ok(bar, 'no #toolbar found in index.html - has the markup moved?');
  const keys = Object.keys(FLYOUTS);
  assert.ok(keys.length >= 3, `only ${keys.length} flyouts`);
  for (const cmd of keys) {
    assert.match(
      bar, new RegExp(`data-cmd="${cmd}"`),
      `FLYOUTS names "${cmd}" and the toolbar has no such button`,
    );
  }
});

test('a button with a flyout carries no title', () => {
  // A native tooltip would draw over the flyout; aria-label carries the text.
  for (const cmd of Object.keys(FLYOUTS)) {
    const tag = bar.match(new RegExp(`<button[^>]*data-cmd="${cmd}"[^>]*>`))?.[0] ?? '';
    assert.ok(tag, `no <button> tag for ${cmd}`);
    assert.doesNotMatch(tag, /\stitle=/, `${cmd} still has a title, which will draw over its flyout`);
    assert.match(tag, /aria-label="/, `${cmd} lost its title and gained no aria-label`);
  }
});

// ---------------------------------------------------------------------------
// The three lists
// ---------------------------------------------------------------------------

/** Just enough command surface for the builders, which read nothing else. */
const stub = (over = {}) => ({
  arrangement: () => 'spiral',
  sortedBy: () => '',
  hasSelection: () => true,
  settingNumber: () => 12,
  setSetting: () => {},
  arrangeAs: () => {},
  rearrangeSelection: () => {},
  addNote: () => {},
  addSwatch: () => {},
  addSwatchOf: () => {},
  ...over,
});

test('a pigment swatch reads a computed colour in either spelling', () => {
  assert.equal(computedHex('rgb(23, 10, 0)'), '#170a00');
  assert.equal(computedHex('rgba(255, 128, 0, 0.5)'), '#ff8000');
  // A token mixed `in srgb` computes to channels 0-1, which read as 0-255
  // made the Harsh "Ink" swatch #000000.
  assert.equal(computedHex('color(srgb 0.09 0.04 0)'), '#170a00');
  assert.equal(computedHex('color(srgb 1 .5 0 / 0.5)'), '#ff8000');
});

test('the layouts are the arrangement catalogue, in its order', () => {
  const rows = arrangeEntries(stub()).filter(e => e.check != null);
  assert.deepEqual(rows.map(r => r.label), ARRANGEMENTS.map(a => a.label));

  // What can drift is the flyout against the settings panel.
  const schema = read(join(JS, 'ui', 'settings-schema.ts'));
  const opts = /id: 'arrangement'[\s\S]*?\boptions:([\s\S]*?)\bget:/.exec(schema);
  assert.ok(opts, "no 'arrangement' control in settings-schema.ts - has it moved?");
  assert.match(opts[1], /\bARRANGEMENTS\b/,
    'the settings panel builds its arrangement rows from somewhere other than '
    + 'the catalogue, so the panel and the flyout can now offer different shapes');
});

test('exactly one layout is ticked, and it is the one the board is in', () => {
  const rows = arrangeEntries(stub({ arrangement: () => 'masonry' })).filter(e => e.check != null);
  const ticked = rows.filter(r => r.check);
  assert.equal(ticked.length, 1, 'a radio with none or two ticked is not a radio');
  assert.equal(ticked[0].label, 'Masonry');
});

test('a board set to something the catalogue does not have ticks nothing', () => {
  // A .mbrd can be edited by hand.
  const rows = arrangeEntries(stub({ arrangement: () => 'herringbone' })).filter(e => e.check != null);
  assert.equal(rows.filter(r => r.check).length, 0);
});

test('Arrange by ticks the board\'s choice, and is greyed on a layout with no order', () => {
  let asked = null;
  const row = over => arrangeEntries(stub({ sortedBy: () => 'colour', arrangeBy: id => { asked = id; }, ...over }))
    .find(e => e.label === 'Arrange by');
  const { sub, disabled } = row();
  assert.equal(disabled, false);
  assert.deepEqual(sub.map(r => r.label), SORTS.map(s => s.label));
  assert.deepEqual(sub.filter(r => r.check).map(r => r.label), ['Colour']);
  sub.at(-1).action();
  assert.equal(asked, SORTS.at(-1).id);
  for (const name of ['free', 'scatter']) assert.equal(row({ arrangement: () => name }).disabled, true, name);
});

test('Rearrange selection is absent when there is no selection', () => {
  const has = arrangeEntries(stub({ hasSelection: () => true }));
  const not = arrangeEntries(stub({ hasSelection: () => false }));
  assert.equal(has.find(e => e.label === 'Rearrange selection')?.hidden, false);
  assert.equal(not.find(e => e.label === 'Rearrange selection')?.hidden, true);
});

test('the spacing dial reads and writes the spacing setting', () => {
  let wrote = null;
  const rows = arrangeEntries(stub({
    settingNumber: key => (key === 'spacing' ? 44 : undefined),
    setSetting: (key, v) => { wrote = [key, v]; },
  }));
  const dial = rows.find(e => e.range);
  assert.ok(dial, 'no range row in the Arrange flyout');
  assert.equal(dial.range.get(), 44);
  dial.range.set(80);
  assert.deepEqual(wrote, ['spacing', 80]);
});

test('the pad offers every sheet the notes are printed on, and only those', () => {
  const rows = noteEntries(stub());
  assert.equal(rows.length, NOTE_TINTS);

  // Checked against tokens.css: catches a sheet added to one file only.
  const tokens = read(join(WEB, 'assets', 'css', 'tokens.css'));
  const sheets = new Set([...tokens.matchAll(/^\s*--note-(\d+):/gm)].map(m => Number(m[1])));
  assert.ok(sheets.size > 0, 'no --note-N tokens found - has tokens.css moved?');
  assert.deepEqual([...sheets].sort((a, b) => a - b),
    Array.from({ length: NOTE_TINTS }, (_, i) => i + 1),
    `tokens.css declares ${sheets.size} note sheets and NOTE_TINTS says ${NOTE_TINTS}`);

  for (const [i, row] of rows.entries()) {
    const named = /^var\((--note-\d+)\)$/.exec(row.swatch);
    assert.ok(named, `row ${i + 1} draws its chip as ${row.swatch}, not as a token`);
    assert.ok(tokens.includes(`${named[1]}:`), `${named[1]} is not declared in tokens.css`);
  }
});

test('picking a sheet asks for that sheet by number', () => {
  const asked = [];
  const rows = noteEntries(stub({ addNote: t => asked.push(t) }));
  for (const row of rows) row.action();
  assert.deepEqual(asked, [1, 2, 3, 4], 'the rows are one-based and in order');
});

test('the colour flyout ends with the picker it used to be', () => {
  // Any other colour still needs the picker.
  const rows = colourEntries(stub());
  const last = rows[rows.length - 1];
  assert.match(last.label, /^Pick a colour/);
  assert.equal(rows.filter(r => r.swatch).length, 5);
});

// ---------------------------------------------------------------------------
// The one behaviour underneath the feature
// ---------------------------------------------------------------------------
//
// addNote()'s third argument asks for a sheet; with two, the cycle is used.

test('a note asked for a sheet gets that sheet', () => {
  fresh();
  assert.equal(addNote({ x: 0, y: 0 }, '', 4).meta.tint, 4);
  assert.equal(addNote({ x: 0, y: 0 }, '', 1).meta.tint, 1);
});

test('a note asked for nothing still comes off the pad in order', () => {
  fresh();
  const tints = Array.from({ length: NOTE_TINTS + 1 }, () => addNote({ x: 0, y: 0 }).meta.tint);
  assert.deepEqual(tints, [1, 2, 3, 4, 1], 'the cycle is what every drop and paste gets');
});

test('a sheet the pad does not have falls back to the cycle', () => {
  // Not clamped: tints are a set, not a scale.
  fresh();
  addNote({ x: 0, y: 0 });                                   // takes tint 1
  for (const bad of [0, -1, 9, 1.5, null, undefined, 'red']) {
    fresh();
    addNote({ x: 0, y: 0 });
    assert.equal(addNote({ x: 0, y: 0 }, '', bad).meta.tint, 2, `${bad} should have cycled`);
  }
});

// ---------------------------------------------------------------------------
// The renderer the panel is drawn by
// ---------------------------------------------------------------------------

test('ui/menu.js can draw the two row kinds these lists use', () => {
  // Only these lists use `swatch` and `range`, so a tidy-up could drop them.
  const menu = read(join(JS, 'ui', 'menu.ts'));
  assert.match(menu, /entry\.swatch/, 'the renderer no longer handles a swatch row');
  assert.match(menu, /entry\.range/, 'the renderer no longer handles a range row');
  assert.match(menu, /export function openAnchored/, 'the anchored open has gone');
});

test('the spacing dial is drawn as a slider on this paper, not the browser default', () => {
  // sidebar.css and quality.css (Harsh's square thumb) keep one slider list in
  // two files; a slider missing from either looks wrong.
  const bar = /:is\(([^)]*)\)\s*input\[type="range"\]/;
  const named = css => css.match(bar)?.[1].split(',').map(s => s.trim()) ?? [];

  const sidebar = named(read(join(WEB, 'assets', 'css', 'sidebar.css')));
  assert.ok(sidebar.includes('.ctx-range'), `sidebar.css draws sliders for ${sidebar.join(', ')}`);

  const whimsy = read(join(WEB, 'assets', 'css', 'quality.css'))
    .match(/data-whimsy="2"\]\s*:is\(([^)]*)\)\s*input\[type="range"\]/)?.[1]
    .split(',').map(s => s.trim()) ?? [];
  assert.deepEqual(whimsy, sidebar, 'the whimsy override and the slider rule name different sliders');
});
