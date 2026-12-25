// The settings table: ids are unique, buttons name real commands, nothing
// Desktop-only reaches a phone, no heading is empty. Only the pure decisions;
// ui/panel.ts's DOM is not tested.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { appCss } from './helpers.js';
import {
  ICONS, LIVE_ICONS, TABS, SECTIONS, controlVisible, controlEnabled, sectionVisible,
} from '../web/assets/js/ui/settings-schema.ts';
import { board } from '../web/assets/js/state.ts';
import { stubCommands } from './stub-commands.js';

const DESKTOP = { mobile: false };
const MOBILE = { mobile: true };

const allControls = () => SECTIONS.flatMap(s => s.controls.map(c => [s, c]));
const byId = id => allControls().find(([, c]) => c.id === id)?.[1];

test('every section belongs to a tab that exists', () => {
  const tabs = new Set(TABS.map(t => t.id));
  for (const s of SECTIONS) {
    assert.ok(tabs.has(s.tab), `section ${s.id} is filed under an unknown tab ${s.tab}`);
  }
});

test('no id is used twice', () => {
  // Every one of these is looked up by getElementById somewhere, so a
  // duplicate is a control that silently loses its wiring to another.
  const seen = new Map();
  for (const [s, c] of allControls()) {
    if (!c.id) continue;
    assert.equal(seen.has(c.id), false, `${c.id} appears in both ${seen.get(c.id)} and ${s.id}`);
    seen.set(c.id, s.id);
  }
});

test('every button names a command that exists', () => {
  // The panel reaches the app through one delegated listener on
  // data-cmd, so a typo is a button that silently does nothing.
  //
  // Asked of the real object, with the `in` check the panel does.
  const cmds = stubCommands();
  const camel = s => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  let checked = 0;
  for (const [, c] of allControls()) {
    for (const b of c.buttons || []) {
      if (!b.cmd) continue;
      checked++;
      const key = camel(b.cmd);
      assert.ok(key in cmds, `data-cmd="${b.cmd}" has no cmds.${key}`);
    }
  }
  // Or the loop could pass having checked nothing.
  assert.ok(checked > 5, `only ${checked} data-cmd buttons found in the schema`);
});

test('every row in the open has an icon, and every icon has a row', () => {
  // A row without one starts further left than its neighbours. Rows in a
  // fold or a reveal run are set in instead, and a switch has only words.
  const rows = new Set();
  for (const s of SECTIONS) {
    if (s.controls.some(c => c.advanced)) rows.add(`fold:${s.id}`);
    for (const c of s.controls) {
      if (c.advanced || c.reveal || c.group || ['text', 'hint'].includes(c.type)) continue;
      for (const key of c.buttons ? c.buttons.map(b => b.cmd) : [c.id]) rows.add(key);
    }
  }
  assert.deepEqual([...rows].sort(), Object.keys(ICONS).sort());
});

test('an icon that shows its setting has a drawing for every state', () => {
  // A state past the end of `swap` leaves the last drawing up, silently.
  const was = board.settings;
  const look = { palette: '', vars: {} };
  try {
    for (const on of [false, true]) {
      for (const whimsy of [undefined, 0, 1, 2]) {
        board.settings = { ...was, tilt: on, axes: on, snap: on, web: on, paperLandscape: on,
          spacing: on ? 200 : 0, appearance: { ...look, dark: on, whimsy } };
        for (const [key, live] of Object.entries(LIVE_ICONS)) {
          assert.ok(key in ICONS, `${key} has a state and no icon`);
          const state = live.state();
          if (live.swap) assert.ok(live.swap[state], `${key} has no drawing for state ${state}`);
          else assert.ok(state >= 0 && state <= 2, `${key} is at ${state}`);
        }
      }
    }
  } finally {
    board.settings = was;
  }
});

test('a control that can be set can also be read', () => {
  // Except the external ones, where another module owns both halves,
  // and the decorative ones, which aren't controls at all.
  for (const [s, c] of allControls()) {
    if (c.external || !c.set) continue;
    assert.equal(typeof c.get, 'function', `${c.id || s.id} writes a value it cannot read back`);
  }
});

test('Tilt cards greys at Harsh and stays live on the other two tiers', () => {
  // Harsh stands every card square in quality.css, so the box there would
  // change nothing. Greyed rather than hidden, so the row does not jump.
  const [section, tilt] = allControls().find(([, c]) => c.id === 'opt-tilt');
  const was = board.settings.appearance;
  try {
    for (const [whimsy, live] of [[0, true], [1, true], [2, false]]) {
      board.settings.appearance = { ...was, whimsy };
      assert.equal(controlEnabled(tilt, section, DESKTOP), live, `whimsy ${whimsy}`);
    }
  } finally {
    board.settings.appearance = was;
  }
  assert.equal(tilt.get(), true, 'on by default');
});

test('Mobile is shown the arrangement it has and nothing it has not', () => {
  // None of these does anything on Mobile (no sheet, the Feed packs at a fixed
  // gap, no scale bar), so they are absent, not disabled.
  const was = board.settings.paperShow;
  // Without a sheet the paper rows are absent on Desktop too.
  board.settings.paperShow = true;
  for (const id of ['opt-paper', 'paper-orient', 'opt-paper-resize', 'paper-hint', 'opt-units',
    'opt-web', 'spacing', 'opt-snap', 'opt-tilt', 'opt-grid', 'opt-axes', 'opt-hud']) {
    assert.equal(controlVisible(byId(id), MOBILE), false, `${id} should be absent on Mobile`);
    assert.equal(controlVisible(byId(id), DESKTOP), true, `${id} should be present on Desktop`);
  }
  board.settings.paperShow = was;
});

test('the settings that are not about a layout are in both', () => {
  for (const id of ['opt-whimsy', 'opt-palette', 'opt-quality', 'board-title']) {
    assert.equal(controlVisible(byId(id), MOBILE), true, `${id} missing on Mobile`);
    assert.equal(controlVisible(byId(id), DESKTOP), true, `${id} missing on Desktop`);
  }
});

test('cropping photos to the grid is offered only where there is a grid', () => {
  const was = board.settings.snap;
  board.settings.snap = true;
  assert.equal(controlVisible(byId('opt-mediafit'), DESKTOP), true, 'on a snapped Desktop board');
  assert.equal(controlVisible(byId('opt-mediafit'), MOBILE), false, 'the Feed has no grid');
  board.settings.snap = false;
  assert.equal(controlVisible(byId('opt-mediafit'), DESKTOP), false, 'off the grid a card is its picture');
  board.settings.snap = was;
});

test('no tab can show a heading with nothing under it', () => {
  for (const ctx of [DESKTOP, MOBILE]) {
    for (const s of SECTIONS) {
      if (!sectionVisible(s, ctx)) continue;
      const shown = s.controls.filter(c => controlVisible(c, ctx));
      assert.ok(shown.length, `${s.id} is visible with no visible control`);
    }
    // Every tab still has something in it, in both layouts.
    for (const t of TABS) {
      assert.ok(SECTIONS.some(s => s.tab === t.id && sectionVisible(s, ctx)), `tab ${t.id} is empty when mobile=${ctx.mobile}`);
    }
  }
});

test('each section keeps something above its fold', () => {
  // Or it is a heading you must open to find out it is empty.
  for (const s of SECTIONS) {
    if (s.fold) continue;
    assert.ok(s.controls.some(c => !c.advanced), `${s.id} is nothing but a fold`);
  }
});

test('a section that is all fold is all fold', () => {
  // buildSection() puts a non-`advanced` control above the fold, which in a
  // fold section with no h2 puts a bare row over its own summary.
  for (const s of SECTIONS) {
    if (!s.fold) continue;
    assert.equal(s.title, undefined, `${s.id} is a fold and a heading both`);
    for (const c of s.controls) {
      assert.ok(c.advanced || c.belowFold,
        `${c.id || c.type} in ${s.id} would be drawn above that section's own summary`);
    }
  }
  // Paper is a heading, not a fold: its rows are what the tab is opened for.
  assert.deepEqual(SECTIONS.filter(s => s.fold).map(s => s.id), ['app-icon', 'debug']);
  const paper = SECTIONS.find(s => s.id === 'real-size');
  assert.equal(paper.title, 'Paper');
  assert.equal(paper.controls.some(c => c.advanced), false,
    'a heading with every row folded under it is the fold it stopped being');
});

test('Clear everything is the last row of the tab, under the Debug fold', () => {
  // Outside the fold so it shows with Debug shut, and the last control of
  // the last section, so nothing is ever drawn below it.
  const tab = SECTIONS.filter(s => s.tab === 'system');
  const debug = tab.at(-1);
  assert.equal(debug.id, 'debug');
  const last = debug.controls.at(-1);
  assert.equal(last.belowFold, true);
  assert.equal(last.advanced, undefined, 'advanced would sink it back into the fold');
  assert.deepEqual(last.buttons.map(b => b.cmd), ['clear-data']);
});

// --- The Paper section's shape ---------------------------------------------
// A button raises the sheet, and the rows about it are absent while it is down.

const paperSection = () => SECTIONS.find(s => s.id === 'real-size');

const rowName = c => c.id ?? c.buttons?.[0]?.cmd ?? c.type;

test('the section is one button until there is a sheet, then all of it', () => {
  const paper = paperSection();
  const was = board.settings.paperShow;
  // Everything but the button that raises the sheet - the scale half included.
  const rows = paper.controls.filter(c => c.id !== 'paper-show');

  board.settings.paperShow = false;
  for (const c of rows) {
    assert.equal(controlVisible(c, DESKTOP), false, `${rowName(c)} is on screen over no sheet`);
  }
  assert.equal(controlVisible(paper.controls.find(c => c.id === 'paper-show'), DESKTOP), true,
    'the button that raises a sheet went down with the rows it raises');

  board.settings.paperShow = true;
  for (const c of rows) {
    assert.equal(controlVisible(c, DESKTOP), true, `${rowName(c)} did not come back with the sheet`);
    // Absence, not disabling.
    assert.equal(controlEnabled(c, paper, DESKTOP), true, `${rowName(c)} came back greyed`);
  }
  board.settings.paperShow = was;
});

test('the whole section comes down on Mobile, and nothing there misses it', () => {
  // Mobile cannot raise a sheet and no Mobile surface reads settings.units.
  const paper = paperSection();
  const was = board.settings.paperShow;

  for (const flag of [false, true]) {
    board.settings.paperShow = flag;
    assert.equal(sectionVisible(paper, MOBILE), false,
      `Paper is on screen on Mobile with paperShow ${flag}`);
    for (const c of paper.controls) {
      assert.equal(controlVisible(c, MOBILE), false, `${rowName(c)} reaches a phone`);
    }
  }

  // Desktop keeps the heading with the sheet down.
  board.settings.paperShow = false;
  assert.equal(sectionVisible(paper, DESKTOP), true);
  board.settings.paperShow = was;
});

// --- Reveal runs -----------------------------------------------------------
// `reveal` rows share one box whose height slides (slideBox, ui/panel.ts).
// Breaking a run loses the movement silently.

test('every reveal run is consecutive and agrees on when it is there', () => {
  for (const s of SECTIONS) {
    let head = null;
    for (const c of s.controls) {
      if (!c.reveal) { head = null; continue; }
      const name = `${s.id}/${c.id ?? c.type}`;
      // `advanced` would move the row into the fold's box.
      assert.notEqual(c.advanced, true, `${name} is both reveal and advanced`);
      // Without a `when` the box never shuts.
      assert.equal(typeof c.when, 'function', `${name} reveals but is always there`);
      if (!head) head = c;
      // One predicate per run, or a row changes the height with no movement.
      else assert.equal(c.when, head.when, `${name} does not share its run's when`);
    }
  }
});

test('the Paper rows are one run behind the button that raises them', () => {
  const paper = paperSection();
  // The button stays outside the box, or there is nothing to press.
  assert.equal(paper.controls[0].id, 'paper-show');
  assert.equal(paper.controls[0].reveal, undefined);
  assert.equal(paper.controls.slice(1).every(c => c.reveal === true), true,
    'a row after the button is outside the box and will not move with it');
});

test('the hint measures the sheet and never explains it', () => {
  const was = { show: board.settings.paperShow, resize: board.settings.paperResize };
  const text = byId('paper-hint').text;

  board.settings.paperShow = true;
  board.settings.paperResize = false;
  assert.match(text(DESKTOP), /px, centred on 0,0\./);
  assert.doesNotMatch(text(DESKTOP), /Outlines a sheet/);
  // The invitation prints only where the corners will answer it.
  assert.doesNotMatch(text(DESKTOP), /Drag a corner/);
  board.settings.paperResize = true;
  assert.match(text(DESKTOP), /Drag a corner/);

  board.settings.paperResize = was.resize;
  board.settings.paperShow = was.show;
});

test('a row that depends on another sits right under it', () => {
  // Each changes with the row above it, which must be on screen.
  for (const [id, parent] of [['opt-tilt', 'opt-whimsy'], ['opt-palette-sources', 'opt-palette'],
    ['opt-mediafit', 'opt-snap']]) {
    const { controls } = SECTIONS.find(s => s.controls.some(c => c.id === id));
    assert.equal(controls[controls.findIndex(c => c.id === id) - 1].id, parent, id);
    assert.equal(byId(id).advanced, undefined, `${id} is in a fold`);
  }
  const look = SECTIONS.find(s => s.id === 'appearance').controls;
  const at = id => look.findIndex(c => c.id === id);
  assert.equal(at('opt-wallpaper-match'), at('opt-wallpaper-tone') + 1, 'with the wallpaper rows');
});

test('the typeface tip is a (?) on the row it explains, in both layouts', () => {
  // A tip is drawn onto the control before it (buildSection, ui/panel.ts), so
  // both must be on the same side of the fold.
  const look = SECTIONS.find(s => s.id === 'appearance');
  const i = look.controls.findIndex(c => c.id === 'type-hint');
  assert.equal(look.controls[i - 1].id, 'appearance-type', 'the row it belongs to');
  assert.equal(look.controls[i - 1].advanced, look.controls[i].advanced);
  const tip = look.controls[i];
  assert.equal(typeof tip.tip, 'string', 'the (?) needs a name to be read out as');
  assert.equal(tip.html, undefined, 'a tip is prose, painted as text');
  // A phone cannot drop, so it is told to use Add.
  assert.match(tip.text(DESKTOP), /^Drop a \.woff2/);
  assert.match(tip.text(MOBILE), /Add, then Files/);
});

test('the palette source dial has one stop past its highest count', async () => {
  // The last stop is "Every photo", stored as 0 (normalizePaletteSources(),
  // state.ts). The table and ui/appearance.ts must agree on it.
  const { MAX_SOURCES } = await import('../web/assets/js/ui/pigments.ts');
  assert.equal(byId('opt-palette-sources').max, MAX_SOURCES + 1);
  // The panel gets this stop injected, not imported.
  const { ALL_SOURCES_STOP } = await import('../web/assets/js/ui/picture-palette.ts');
  assert.equal(ALL_SOURCES_STOP, MAX_SOURCES + 1);
  const controls = await readFile(
    new URL('../web/assets/js/ui/appearance-controls.ts', import.meta.url), 'utf8');
  assert.match(controls, /n >= d\.ALL_SOURCES_STOP \? 0 : n/, 'the top stop stores zero');
});

test('the palette menu carries Dynamic, and it is the only way to ask for it', async () => {
  // One control, so no checkbox can overrule the palette the menu names.
  const options = byId('opt-palette').options();
  assert.equal(options[0].label, 'Dynamic', 'first, above the named palettes');
  assert.deepEqual(options.map(o => o.label),
    ['Dynamic', 'Neutral', 'Papyrus', 'Absinthe', 'Tea rose', 'Orca']);
  assert.equal(SECTIONS.flatMap(s => s.controls).some(c => c.id === 'opt-auto-palette'),
    false, 'the checkbox it replaced is gone, not merely hidden');

  // One string in two files that do not import each other: this table and
  // ui/appearance-controls.ts.
  const controls = await readFile(
    new URL('../web/assets/js/ui/appearance-controls.ts', import.meta.url), 'utf8');
  const owned = controls.match(/DYNAMIC = '([a-z0-9-]+)'/)[1];
  assert.equal(options[0].value, owned, 'the menu offers a value the panel answers to');
  // Never a palette name: a [data-palette] block for it would clash silently.
  const tokens = await readFile(
    new URL('../web/assets/css/tokens.css', import.meta.url), 'utf8');
  assert.doesNotMatch(tokens, new RegExp(`\\[data-palette=["']?${owned}`));

  // Each named palette needs a block in tokens.css, or its row has no chips
  // (paletteSwatches, ui/palettes.ts). Dynamic has none, and Papyrus is `:root`.
  for (const { value, label } of options) {
    if (value === 'papyrus' || value === owned) continue;
    assert.match(tokens, new RegExp(`\\[data-palette=["']?${value}["']?\\]`),
      `${label} is offered by the panel but tokens.css declares no block for it`);
  }
});

test('a pigment picked by hand reads as Custom, which the menu does not offer', async () => {
  // Custom is a state, never an offered row; any palette leaves it.
  const palette = byId('opt-palette');
  const options = palette.options();
  assert.equal(typeof palette.unlisted, 'function',
    'without this the picker draws an empty box for a value it cannot name');
  assert.equal(palette.unlisted('custom'), 'Custom');
  assert.equal(palette.unlisted(''), '', 'every other value is the menu\'s to name');
  assert.equal(options.some(o => o.label === 'Custom' || o.value === 'custom'), false,
    'Custom is a state the control is put into, never one it offers');

  // Again one string in two files.
  const controls = await readFile(
    new URL('../web/assets/js/ui/appearance-controls.ts', import.meta.url), 'utf8');
  assert.equal(controls.match(/CUSTOM = '([a-z0-9-]+)'/)[1], 'custom');
  // And never a palette name.
  const tokens = await readFile(
    new URL('../web/assets/css/tokens.css', import.meta.url), 'utf8');
  assert.doesNotMatch(tokens, /\[data-palette=["']?custom/);
});

test('the whimsy stops keep the id the stylesheet sets them by', async () => {
  // Each stop's name is a specimen of its tier's face, pinned by CSS to
  // #whimsy-stop-labels; the builder's default id would match nothing.
  assert.equal(byId('opt-whimsy').stopsId, 'whimsy-stop-labels');
  const css = appCss();
  assert.match(css, /#whimsy-stop-labels span:nth-child\(1\)/);
});

test('quality reads the live flags rather than a copy', async () => {
  const { quality, initQuality, setQualityLevel } = await import('../web/assets/js/quality.ts');
  initQuality(null);
  assert.equal(byId('q-shadows').get(), quality.shadows);
  setQualityLevel('light');
  assert.equal(byId('q-shadows').get(), false, 'the checkbox follows the dial');
  assert.equal(byId('q-sharpness').get(), '1024');
  initQuality(null);
});
