// The S box: its ranking (ui/palette-match.ts), and that no desktop menu-bar
// command is missing from it (its other sources are read at open).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { ROOT, WEB, read } from './helpers.js';
import { fold, flatten, score, rank, dedupe, rowKey, parsePoint, boardQuery, boardScore, typedCommand, WORDS } from '../web/assets/js/ui/palette-match.ts';

const run = () => {};
const row = (label, path = ['Board'], weight = 2, extra = {}) =>
  ({ entry: { label, action: run }, path, weight, key: rowKey(path, label), ...extra });

test('folding drops case, accents and punctuation', () => {
  assert.equal(fold('Align & distribute'), 'align and distribute');
  assert.equal(fold('Café — Crème…'), 'cafe creme');
});

test('every word typed has to start a word of the name, its place or another name for it', () => {
  assert.ok(score('snap', 'Snap to grid') > 0);
  assert.ok(score('to gr', 'Snap to grid') > 0);
  assert.equal(score('snap zebra', 'Snap to grid'), 0);
  // Not a loose subsequence: these letters are in the name, in order, and that is not enough.
  assert.equal(score('nptg', 'Snap to grid'), 0);
  // Its place counts, for less than its name.
  assert.ok(score('picture', 'Fill the cells', ['Selection', 'Picture']) > 0);
  assert.ok(score('fill', 'Fill the cells') > score('picture', 'Fill the cells', ['Selection', 'Picture']));
});

test('initials, other names and American spelling find the row', () => {
  assert.ok(score('sg', 'Snap to grid') > 0);
  assert.ok(score('group', 'Fence these 3') > 0);
  assert.ok(score('lock', 'Anchor these') > 0);
  assert.ok(score('color', 'Colour') > 0);
  assert.ok(score('center', 'Align centre') > 0);
  assert.ok(score('crop', 'Edit picture…') > 0);
  assert.ok(score('notes', 'Add a note here') > 0, 'a plural finds its singular');
});

test('a name that starts with the query beats one that only contains its words', () => {
  const rows = [row('Show axes'), row('Show grid'), row('Snap to grid')];
  assert.equal(rank(rows, 'grid')[0].entry.label, 'Show grid');
  assert.equal(rank(rows, 'snap')[0].entry.label, 'Snap to grid');
});

test('the selection outranks the settings on an equal match', () => {
  const rows = [row('Reset size', ['Settings'], 1), row('Reset size', ['Selection'], 3)];
  assert.deepEqual(rank(rows, 'reset').map(r => r.path[0]), ['Selection', 'Settings']);
});

test('an empty query is what was used last, then the nearest rows in their own order', () => {
  const rows = [row('Paste', ['Board'], 2), row('Select all', ['Board'], 2), row('Credits', ['Help'], 1.2)];
  const used = [rowKey(['Help'], 'Credits')];
  assert.deepEqual(rank(rows, '', used).map(r => r.entry.label), ['Credits', 'Paste', 'Select all']);
  // Used before, and typed for: ahead of an equal match never used.
  const two = [row('Show grid', ['Board'], 2), row('Show axes', ['Board'], 2)];
  assert.equal(rank(two, 'show', [rowKey(['Board'], 'Show axes')])[0].entry.label, 'Show axes');
});

test('folds are laid out flat under their name, and what a menu hides stays hidden', () => {
  const rows = flatten([
    { label: 'Open', action: run },
    { label: 'Gone', hidden: true, action: run },
    { sep: true },
    { label: 'Showing 3 of 9', disabled: true },
    { label: 'Picture', sub: [{ label: 'Edit picture…', action: run }, { label: 'Fill the cells', action: run }] },
    { label: 'Spacing', range: { min: 0, max: 200, step: 4, get: () => 0, set: run } },
  ], ['Selection'], 3);
  assert.deepEqual(rows.map(r => [r.entry.label, r.path.join('/'), !!r.choice]), [
    ['Open', 'Selection', false],
    ['Edit picture…', 'Selection/Picture', true],
    ['Fill the cells', 'Selection/Picture', true],
    ['Spacing', 'Selection', false],
  ]);
});

test('one row per command, the nearest kept; a choice keeps its parent', () => {
  const kept = dedupe([
    row('Snap to grid', ['Settings', 'Board', 'Arrange'], 1),
    row('Snap to grid', ['Board'], 2),
    row('Warm', ['Selection', 'Colour'], 3, { choice: true }),
    row('Warm', ['Tools', 'Note'], 1.5, { choice: true }),
  ]);
  assert.deepEqual(kept.map(r => `${r.entry.label} ${r.path.join('/')}`),
    ['Snap to grid Board', 'Warm Selection/Colour', 'Warm Tools/Note']);
});

test('a point typed is read as x then y', () => {
  assert.deepEqual(parsePoint('100 -250'), { x: 100, y: -250 });
  assert.deepEqual(parsePoint('move to 12.5, 40'), { x: 12.5, y: 40 });
  assert.deepEqual(parsePoint('go 0,0'), { x: 0, y: 0 });
  assert.equal(parsePoint('snap to grid'), null);
  assert.equal(parsePoint('100'), null);
});

test('open or board and a name asks for a saved board', () => {
  assert.equal(boardQuery('open mood'), 'mood');
  assert.equal(boardQuery('Board mood wall'), 'mood wall');
  assert.equal(boardQuery('open '), '', 'every board, before a name is typed');
  assert.equal(boardQuery('open'), null);
  assert.equal(boardQuery('opening night'), null);
  assert.ok(boardScore('', 'Mood wall') > 0);
  assert.ok(boardScore('wall', 'Mood wall') > 0);
  assert.equal(boardScore('kitchen', 'Mood wall'), 0);
  // "open board plans": Plans answers, and a board really called that answers better.
  assert.ok(boardScore('board plans', 'Plans') > 0);
  assert.ok(boardScore('board plans', 'Board plans') > boardScore('board plans', 'Plans'));
});

test('a command word and what is typed after it', () => {
  const is = (text, verb, rest) => assert.deepEqual(typedCommand(text), verb && { verb, rest }, text);
  is('new kitchen', 'new', 'kitchen');
  is('new board kitchen', 'new', 'kitchen');
  is('Note Buy  paint ', 'note', 'Buy  paint');
  is('go to sofa', 'go', 'sofa');
  is('#E07A3F', 'colour', '#e07a3f');
  is('#e07', 'colour', '#e07');
  is('link example.com/a?b=c', 'link', 'example.com/a?b=c');
  is('zoom 150%', 'zoom', '150');
  is('spacing 24 px', 'spacing', '24');
  is('letters hello you', 'letters', 'hello you');
  for (const word of WORDS) assert.equal(typedCommand(`${word} 1.5`)?.verb, word);
  // These two have a list to pick from before anything is typed.
  is('go ', 'go', '');
  is('tag ', 'tag', '');
  is('go', null);
  // Not one: no words after it, a longer word, a number or an address that is none, a colour that is a word.
  for (const text of ['note', 'note ', 'notes for later', 'zoom to fit', 'spacing wide', 'link two cards', 'fee', '#12345']) is(text, null);
});

test('a recent row is known by its key, whatever count its label carries today', () => {
  assert.equal(rowKey(['3 selected'], 'Rearrange these 3'), rowKey(['12 selected'], 'Rearrange these 12'));
});

test('every command on the desktop menu bar is in the box', () => {
  // Found in ui/palette.ts, the panel, the toolbar, or `elsewhere` below.
  const bar = [...read(join(ROOT, 'desktop', 'menu.ts')).matchAll(/\bcmd: '(\w+)'/g)].map(m => m[1]);
  assert.ok(bar.length >= 20, `only ${bar.length} commands read off desktop/menu.ts`);
  const palette = read(join(WEB, 'assets', 'js', 'ui', 'palette.ts'));
  const schema = read(join(WEB, 'assets', 'js', 'ui', 'settings-schema.ts'));
  const html = read(join(WEB, 'index.html'));
  const camel = s => s.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  const reached = new Set([
    ...[...palette.matchAll(/\bcmd: '(\w+)'/g)].map(m => m[1]),
    ...[...schema.matchAll(/\bcmd: '([\w-]+)'/g)].map(m => camel(m[1])),
    ...[...html.matchAll(/data-cmd="([\w-]+)"/g)].map(m => camel(m[1])),
  ]);
  const elsewhere = {
    undo: 'the Undo button (#history-ctl)',
    redo: 'the Redo button (#history-ctl)',
    selectAll: 'the board menu',
    deleteSelection: 'the card menu',
    fit: 'the Zoom to fit button (#zoom-ctl)',
    recenter: 'the Back to 0,0 button (#zoom-ctl)',
    timeline: 'Show timeline, in the panel',
  };
  const missing = bar.filter(cmd => !reached.has(cmd) && !elsewhere[cmd]);
  assert.deepEqual(missing, [], 'on the menu bar and nowhere in the S box');
});
