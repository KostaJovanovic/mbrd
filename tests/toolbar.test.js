// The toolbar's own decisions: the pure functions behind Add a link and the
// connector tool.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { linkTyped } from '../web/assets/js/canvas/links.ts';
import { connectStep } from '../web/assets/js/ui/toolbar.ts';

// Add a link

test('a typed address keeps whatever scheme it came with', () => {
  assert.equal(linkTyped('https://example.com/a?b=1')?.href, 'https://example.com/a?b=1');
  assert.equal(linkTyped('http://example.com/')?.href, 'http://example.com/');
});

test('a bare domain gets https, because there is no second reading of it', () => {
  // The one place that guesses a scheme: the user typed into a link box.
  // linkURL() refuses a bare domain elsewhere.
  assert.equal(linkTyped('example.com')?.href, 'https://example.com/');
  assert.equal(linkTyped('www.example.com/things')?.href, 'https://www.example.com/things');
});

test('a scheme this cannot open is refused rather than rewritten', () => {
  // A link card becomes an iframe or an anchor, so mailto and javascript must
  // never get through.
  for (const bad of ['ftp://example.com', 'mailto:a@b.c', 'javascript://example.com/']) {
    assert.equal(linkTyped(bad), null, `${bad} should not become a card`);
  }
});

test('text that is not an address at all is refused', () => {
  for (const bad of ['', '   ', 'have a look at this', 'https://', '://x']) {
    assert.equal(linkTyped(bad), null, `${JSON.stringify(bad)} should not become a card`);
  }
});

// The connector tool, mbrd's only mode

test('the first press picks an end and joins nothing', () => {
  assert.deepEqual(connectStep(null, 'a'),
    { pick: 'a', connect: null, refused: false, disarm: false });
});

test('the second press on another card joins the pair and clears the pick', () => {
  assert.deepEqual(connectStep('a', 'b'),
    { pick: null, connect: ['a', 'b'], refused: false, disarm: true });
});

test('pressing the card you just picked is how you change your mind', () => {
  // The pick must be droppable without Escape.
  assert.deepEqual(connectStep('a', 'a'),
    { pick: null, connect: null, refused: false, disarm: false });
});

test('empty canvas drops the pick and joins nothing', () => {
  assert.deepEqual(connectStep('a', null),
    { pick: null, connect: null, refused: false, disarm: false });
  assert.deepEqual(connectStep(null, null),
    { pick: null, connect: null, refused: false, disarm: false });
});

test('a card no line can reach is refused, and costs nothing', () => {
  // The draw path refuses stickers, so a tap must too, and leave the pick alone.
  assert.deepEqual(connectStep('a', 'sticker', false),
    { pick: 'a', connect: null, refused: true, disarm: false });
  assert.deepEqual(connectStep(null, 'sticker', false),
    { pick: null, connect: null, refused: true, disarm: false });
});

test('an unjoinable end is refused before the same-card case', () => {
  // A sticker can never have been picked, so this is not "change my mind".
  assert.deepEqual(connectStep('s', 's', false),
    { pick: 's', connect: null, refused: true, disarm: false });
});

test('Shift on the completing press keeps the tool armed', () => {
  // For drawing several lines in a row.
  assert.deepEqual(connectStep('a', 'b', true, true),
    { pick: null, connect: ['a', 'b'], refused: false, disarm: false });
});

test('Shift changes nothing about a press that was not a pair', () => {
  // Shift is read on every press, so elsewhere it must be inert.
  for (const [from, id, joinable] of
    [[null, 'a', true], ['a', 'a', true], ['a', null, true], ['a', 'sticker', false]]) {
    assert.deepEqual(connectStep(from, id, joinable, true), connectStep(from, id, joinable),
      `Shift is only about staying armed - ${JSON.stringify([from, id])} must not read it`);
  }
});
