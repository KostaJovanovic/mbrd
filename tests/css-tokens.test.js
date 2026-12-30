// The stylesheets' named scales (type, spacing, stacking) and the one font token
// no rule reads. Each failure here is silent on screen.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { JS, WEB, appCss, code } from './helpers.js';

const CSS = join(WEB, 'assets', 'css');
const sheets = () => readdirSync(CSS).filter(f => f.endsWith('.css')).sort();
const sheet = name => readFileSync(join(CSS, name), 'utf8');

/** Every line of every stylesheet, as [name, 1-based line number, text]. */
function* lines() {
  for (const name of sheets()) {
    const all = sheet(name).split('\n');
    for (let i = 0; i < all.length; i++) yield [name, i + 1, all[i]];
  }
}

// --- The type scale ---
// A bare-pixel font-size does not move with the whimsy axis. A ratchet, not a
// ban: raising the count needs a written reason.

/** Bare pixels only: em, rem, % and clamp() are relative. */
const fontLiterals = () =>
  [...lines()].filter(([, , text]) => /font-size:\s*[0-9.]+px/.test(text)).map(([n, i]) => `${n}:${i}`);

// Raise this only with the reason written at the site, in the same commit.
// 26: the comments and the chat on a phone, whose field iOS zooms to under 16px (talk.css).
const FONT_CEILING = 26;

test('no font-size literal arrives without a decision', () => {
  const found = fontLiterals();
  assert.ok(found.length <= FONT_CEILING,
    `${found.length} bare-pixel font-size values, but the ceiling is ${FONT_CEILING}.\n`
    + 'A new one is a size nobody chose. Either use a --t-* step, or write down at\n'
    + 'the site why this one is off the scale and raise FONT_CEILING here.\n\n'
    + found.join('\n'));
});

test('the font-size ceiling is not left standing above the real count', () => {

  const found = fontLiterals();
  assert.ok(FONT_CEILING - found.length < 4,
    `FONT_CEILING is ${FONT_CEILING} but only ${found.length} literals are left - lower it.`);
});

test('the four steps of the type scale are all declared', () => {
  const tokens = sheet('tokens.css');
  for (const step of ['title', 'body', 'small', 'tiny']) {
    assert.match(tokens, new RegExp(`--t-${step}:\\s*[0-9.]+px`), `--t-${step} is no longer declared`);
  }
});

// --- The spacing rhythm ---
// Gaps are 2, 4, 6, 8 or 12; 1px is a seam, as between waveform bars.

const RHYTHM = new Set([0, 1, 2, 4, 6, 8, 12]);

/** Every bare-pixel gap, row-gap and column-gap value. A declaration is
 *  checked only when every part is a plain length; var() and calc() scale. */
function gaps() {
  const out = [];
  for (const [name, i, text] of lines()) {
    for (const decl of text.matchAll(/(?:^|[\s;{])(?:row-|column-)?gap\s*:\s*([^;}]+)/g)) {
      const parts = decl[1].trim().split(/\s+/);
      if (!parts.every(p => /^\d+(\.\d+)?(px)?$/.test(p))) continue;
      for (const p of parts) out.push({ at: `${name}:${i}`, px: parseFloat(p) });
    }
  }
  return out;
}

test('every pixel gap is on the rhythm', () => {
  const found = gaps();
  // A regex that stopped matching would pass with nothing in it.
  assert.ok(found.length > 100, `only ${found.length} gaps found - has the pattern stopped matching?`);
  assert.deepEqual(found.filter(g => !RHYTHM.has(g.px)).map(g => `${g.at} ${g.px}px`), [],
    'A gap off 2/4/6/8/12. Pick the nearest step, and look at it on screen.');
});

// --- The stacking ladder ---
// In base.css because a saved board can set tokens.css's names
// (tests/appearance.test.js).

/** Bare integers allowed inside #world, never compared with --z-chrome: a
 *  selected title card or TV and the selection rings. */
const Z_EXEMPT = [
  /#world:not\(\.zoom-far\) \.item\[data-type="(title|tv)"\]\.is-selected/,
  /z-index: 1000000; \/\* #item-rings \*\//,
];

test('nothing above the board writes its own z-index', () => {
  const stray = [];
  for (const [name, i, text] of lines()) {
    const m = /z-index:\s*(-?\d+)/.exec(text);
    if (!m || Number(m[1]) < 20 || Z_EXEMPT.some(re => re.test(text))) continue;
    stray.push(`${name}:${i}  ${text.trim()}`);
  }
  assert.deepEqual(stray, [],
    'a z-index of 20 or more belongs to the ladder in base.css - use a --z-* token,\n'
    + 'or calc() off one when a surface genuinely sits a rung over its own');
});

test('every rung the ladder declares is a rung something stands on', () => {
  const declared = [...sheet('base.css').matchAll(/^\s*(--z-[a-z-]+)\s*:/gm)].map(m => m[1]);
  assert.ok(declared.length >= 9, 'the ladder should still be in base.css');
  // A declaration never contains `var(`, which tells a use from a definition.
  const all = sheets().map(sheet).join('\n');
  assert.deepEqual(declared.filter(t => !all.includes(`var(${t})`)).sort(), [],
    'declared in the ladder and read by no stylesheet');
});

test('the ladder is not a look a board file can set', () => {
  const strays = [...sheet('tokens.css').matchAll(/^\s*(--z-[a-z-]+)\s*:/gm)].map(m => m[1]);
  assert.deepEqual(strays, [],
    'declared in tokens.css, which makes it something a .mbrd file may set - the\n'
    + 'ladder belongs in base.css. See the stacking section of this file.');
});

// --- --font-serif-display ---
// No rule reads it, but it must stay: the font menus offer Playfair by name and
// a saved board may use it.

test('--font-serif-display is declared, and kept by the font menus rather than a rule', () => {
  assert.match(sheet('tokens.css'), /--font-serif-display:/,
    'the token is gone. If that was deliberate, Playfair has to leave both font menus with it');
  assert.equal([...appCss().matchAll(/var\(--font-serif-display/g)].length, 0,
    'a rule now reads this token, so it defends itself and this test can be simplified');

  // Comments stripped: a paragraph about a deleted row must not pass.
  const appearance = code(readFileSync(join(JS, 'ui', 'appearance-controls.ts'), 'utf8'));
  assert.match(appearance, /faceMenu\(/, 'the appearance menu no longer takes the faces from ui/fonts.ts');
  assert.match(readFileSync(join(JS, 'ui', 'fonts.ts'), 'utf8'), /label: 'Playfair'/,
    'Playfair is no longer offered in the font menu - if it is gone from both, --font-serif-display may go too');
});

test('a face offered by name is a face that ships', () => {
  // A menu may only offer what an @font-face loads, or picking it falls back.
  for (const face of ['Playfair', 'Vollkorn', 'Source Serif 4', 'Fraunces', 'IBM Plex Sans', 'Unbounded',
    'Overused Grotesk']) {
    assert.match(sheet('fonts.css'), new RegExp(`font-family:\\s*["']?${face}`, 'i'),
      `${face} is offered in the menus but no @font-face loads it`);
  }
});
