// Icons are <symbol>s in web/assets/icons.svg. A misspelled name is a blank
// hole, not an error, so references and symbols are checked both ways.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { WEB, JS, read, walk } from './helpers.js';

const sprite = read(join(WEB, 'assets', 'icons.svg'));
const html = read(join(WEB, 'index.html'));
const menu = read(join(JS, 'ui', 'menu.ts'));

/** Every id the sprite defines. Reads the whole tag: attribute order varies. */
const defined = new Set(
  [...sprite.matchAll(/<symbol\b([^>]*)>/g)]
    .map(m => (/\bid="([^"]+)"/.exec(m[1]) ?? [])[1])
    .filter(Boolean));

/** Icons asked for by <use href> in markup or a string, or a whole sprite URL
 *  in quotes, over every module. `i-` only, to skip class names like
 *  `al-center`. */
const iconNames = (text, where) => [
  ...[...text.matchAll(/href="assets\/icons\.svg#([^"]+)"/g)],
  ...[...text.matchAll(/'assets\/icons\.svg#(i-[a-z0-9-]+)'/g)],
].map(m => [m[1], where]);

/**
 * True when `at` in `src` sits in a comment: a line that opens with `//`, `/*`
 * or the `*` of a block comment, or a line whose `//` comes before `at`. A `//`
 * right after `:` is a URL and does not count.
 */
function inComment(src, at) {
  const start = src.lastIndexOf('\n', at - 1) + 1;
  const before = src.slice(start, at);
  return /^\s*(\/\/|\/\*|\*)/.test(before) || /(^|[^:])\/\//.test(before);
}

/** Every quoted `i-…` literal outside comments: tables, constants and helper
 *  arguments name icons too. */
const quotedIconNames = (src, where) =>
  [...src.matchAll(/(['"`])(i-[a-z0-9-]+)\1/g)]
    .filter(m => !inComment(src, m.index))
    .map(m => [m[2], where]);

const referenced = [
  ...iconNames(html, 'index.html'),
  ...walk(JS, ['.js', '.ts']).flatMap(rel => {
    const src = read(join(WEB, rel));
    return [...iconNames(src, rel), ...quotedIconNames(src, rel)];
  }),
];

test('the sprite defines something for every icon the app asks for', () => {
  // Guards the guard: a regex that matched nothing would let anything through.
  assert.ok(defined.size > 30, `only ${defined.size} symbols found - has the sprite moved?`);
  assert.ok(referenced.length > 40, `only ${referenced.length} references found`);

  const missing = referenced.filter(([name]) => !defined.has(name));
  assert.deepEqual(missing, [], `no <symbol> for: ${missing.map(m => m.join(' in ')).join(', ')}`);
});

test('the sprite carries nothing nobody asks for', () => {
  const asked = new Set(referenced.map(([name]) => name));
  const orphans = [...defined].filter(id => !asked.has(id));
  assert.deepEqual(orphans, [], `unreferenced symbols: ${orphans.join(', ')}`);
});

test('no comment in the sprite holds two hyphens in a row', () => {
  // SVG is XML: `--` in a comment silently takes down the whole sprite.
  for (const [, inner] of sprite.matchAll(/<!--([\s\S]*?)-->/g)) {
    assert.ok(!inner.includes('--'), `two hyphens inside a comment: "${inner.trim().slice(0, 48)}"`);
  }
});

/** The only symbols allowed a bigger box: the cleaning tools are illustrations
 *  drawn large. Named one by one, so another has to be added here. */
const CLEAN_BOX = new Set([
  'i-clean-glove', 'i-clean-glove-held', 'i-clean-washer', 'i-clean-duster',
  'i-clean-can', 'i-clean-can-lid',
]);

test('every symbol is drawn to the same box', () => {
  // A different box scales to a different weight. Attributes in either order.
  const symbols = [...sprite.matchAll(/<symbol\b([^>]*)>/g)]
    .map(([, attrs]) => ({
      id: (/\bid="([^"]+)"/.exec(attrs) ?? [])[1],
      box: (/\bviewBox="([^"]+)"/.exec(attrs) ?? [])[1],
    }));
  assert.equal(symbols.length, defined.size, 'a symbol the attribute scan cannot see');
  for (const { id, box } of symbols) {
    assert.ok(id, `a symbol with no id: viewBox ${box}`);
    assert.equal(box, CLEAN_BOX.has(id) ? '0 0 48 48' : '0 0 16 16',
      `${id} is drawn in ${box}`);
  }
});

test('the bigger box is not a door somebody walked through', () => {
  // A stale entry would let another 48-box symbol slip in.
  const stale = [...CLEAN_BOX].filter(id => !defined.has(id));
  assert.deepEqual(stale, [], `on the 48-box list but not in the sprite: ${stale.join(', ')}`);
});

test('the sprite is in the service worker shell', () => {
  // Or an offline app opens with every button blank (SHELL, web/sw.js).
  const sw = readFileSync(join(WEB, 'sw.js'), 'utf8');
  assert.match(sw, /'\.\/assets\/icons\.svg'/);
});

test('no icon is drawn twice', () => {
  // Two drawings of one thing drift.
  const shapes = [...sprite.matchAll(/<symbol\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/symbol>/g)]
    .map(([, id, body]) => [id, body.replace(/<!--[\s\S]*?-->/g, '').replace(/\s+/g, ' ').trim()]);
  const seen = new Map();
  for (const [id, body] of shapes) {
    const twin = seen.get(body);
    assert.equal(twin, undefined, `${id} is the same drawing as ${twin}`);
    seen.set(body, id);
  }
});

test('the right-click menu offers an icon on every entry', () => {
  // Every row has an icon. Checked per entry: equal totals could hide one
  // missing.
  const labels = [...menu.matchAll(/\blabel:/g)];
  assert.ok(labels.length > 25, `only ${labels.length} entries found - has menu.ts moved?`);

  /** The `{ ... }` that immediately encloses this offset. */
  const enclosing = at => {
    let depth = 0, open = -1;
    for (let i = at; i >= 0; i--) {
      if (menu[i] === '}') depth++;
      else if (menu[i] === '{') { if (depth === 0) { open = i; break; } depth--; }
    }
    if (open === -1) return null;
    depth = 0;
    for (let i = open; i < menu.length; i++) {
      if (menu[i] === '{') depth++;
      else if (menu[i] === '}' && --depth === 0) return menu.slice(open, i + 1);
    }
    return null;
  };

  const bare = [];
  for (const m of labels) {
    const entry = enclosing(m.index);
    assert.ok(entry, `could not find the object literal around menu.ts:${m.index}`);
    if (!/\bicon:\s*'/.test(entry)) {
      bare.push((/\blabel:\s*'([^']*)'/.exec(entry) ?? [, `at offset ${m.index}`])[1]);
    }
  }
  assert.deepEqual(bare, [], `these menu entries draw a row with no icon: ${bare.join(', ')}`);
});

test('the padlock keeps its switch outside the shadow tree', () => {
  // No selector reaches into a <use>, so the swap is two wrappers; merging them
  // makes chrome.css match nothing.
  assert.match(html, /class="ico lock-open"[^>]*><use href="assets\/icons\.svg#i-lock-open"/);
  assert.match(html, /class="ico lock-shut"[^>]*><use href="assets\/icons\.svg#i-lock-shut"/);
});

test('nothing draws an icon inline any more', () => {
  // Except the origin mark, whose rings quality.css picks by tier.
  const markup = html.replace(/<!--[\s\S]*?-->/g, '');
  const inline = [...markup.matchAll(/<svg\b[^>]*>/g)].map(m => m[0]);
  const strays = inline.filter(tag => !tag.includes('class="ico') && !tag.includes('id="origin-mark"'));
  assert.deepEqual(strays, [], `inline icons left in index.html: ${strays.join(' ')}`);
});
