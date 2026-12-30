// A document's text changed by somebody else under this editor
// (ui/editor/together.ts): what is on the page writes the very text that came,
// and places are found in both.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mulberry32 } from '../web/assets/js/util.ts';
import { laidOut, offsetOf, posAt, take } from '../web/assets/js/ui/editor/together.ts';
import { parseDoc } from '../web/assets/js/ui/editor/markdown.ts';
import { parseFountain } from '../web/assets/js/ui/editor/fountain.ts';
import { blockText, insertText, splitBlock, withRoom } from '../web/assets/js/ui/editor/model.ts';

const MD = '# Winter list\n\nGloves, *two* pairs, and **one** hat.\nA second line.\n\n- [ ] Boots\n- [x] Scarf\n  - wool\n\n> Cold.\n\n```js\nlet a = 1;\n```\n\nThe end.\n';
const FOUNTAIN = 'INT. KITCHEN - DAY\n\nThe kettle boils.\n\nANA\n(quietly)\nIs it cold?\n\nKOSTA\nVery.\n';
const PLAIN = 'one\n\n\ntwo\r and more\nthree\n';
const open = (text, sort) => (sort === 'screen' ? parseFountain(text) : parseDoc(text, sort === 'plain'));

test('the text of a page is the text it was read from, and each block knows its lines', () => {
  for (const [text, sort] of [[MD, 'markdown'], [FOUNTAIN, 'screen'], [PLAIN, 'plain'], ['﻿a\r\n\r\nb\r\n', 'markdown']]) {
    const doc = open(text, sort), laid = laidOut(doc, sort);
    assert.equal(laid.text, text);
    doc.blocks.forEach((b, n) => {
      const own = text.slice(...laid.at[n]);
      for (const word of blockText(b).split(/\s+/)) assert.ok(own.toUpperCase().includes(word.toUpperCase()), `${word} in ${own}`);
      assert.ok(!/^\r?\n|\n$/.test(own) || !blockText(b), JSON.stringify(own));
    });
  }
});

test('a place on the page is one in the file, and back', () => {
  for (const [text, sort] of [[MD, 'markdown'], [FOUNTAIN, 'screen'], [PLAIN, 'plain']]) {
    const doc = open(text, sort), laid = laidOut(doc, sort);
    doc.blocks.forEach((b, n) => {
      for (let o = 0; o <= blockText(b).length; o++) assert.deepEqual(posAt(doc, laid, offsetOf(doc, laid, { b: n, o })), { b: n, o });
    });
  }
  const doc = open(MD, 'markdown'), laid = laidOut(doc, 'markdown');
  assert.equal(offsetOf(doc, laid, { b: 1, o: 'Gloves, two'.length }), MD.indexOf('two') + 3);
  assert.deepEqual(posAt(doc, laid, MD.indexOf('Scarf')), { b: 3, o: 0 });
});

test('a caret stays by its word while others write above it, in its line and below', () => {
  const put = (text, at, more) => text.slice(0, at) + more + text.slice(at);
  const doc = withRoom(open(MD, 'markdown')), laid = laidOut(doc, 'markdown'), at = posAt(doc, laid, MD.indexOf('hat.'));
  for (const [where, more] of [[MD.indexOf('Gloves'), 'Warm '], [0, 'New first.\n\n'], [MD.indexOf('Boots'), 'Old '], [MD.indexOf('A second'), '**More.** ']]) {
    const now = put(MD, where, more), { doc: next, place } = take(doc, now, 'markdown', null);
    assert.equal(laidOut(next, 'markdown').text, now);
    assert.equal(blockText(next.blocks[place(at).b]).slice(place(at).o, place(at).o + 4), 'hat.', more);
  }
});

test('a line just opened with Enter is still there when somebody else writes', () => {
  const doc = open('One.\n\nTwo.\n', 'markdown'), split = splitBlock(doc, { b: 0, o: 4 }, { b: 0, o: 4 });
  assert.equal(laidOut(split.doc, 'markdown').text, 'One.\n\nTwo.\n');
  const { doc: next, place } = take(split.doc, 'One.\n\nTwo, and three.\n', 'markdown', null);
  assert.deepEqual(next.blocks.map(blockText), ['One.', '', 'Two, and three.']);
  assert.deepEqual(place(split.from), { b: 1, o: 0 });
});

test('the space just typed after a heading stays while others write', () => {
  const doc = open('# Head\n\nOne.\n', 'markdown'), typed = insertText(doc, { b: 0, o: 4 }, { b: 0, o: 4 }, ' ');
  assert.equal(laidOut(typed.doc, 'markdown').text, '# Head \n\nOne.\n');
  const { doc: next, place } = take(typed.doc, '# Head \n\nOne, two.\n', 'markdown', null);
  assert.equal(blockText(next.blocks[0]), 'Head ');
  assert.deepEqual(place(typed.from), { b: 0, o: 5 });
  assert.equal(laidOut(insertText(next, { b: 0, o: 5 }, { b: 0, o: 5 }, 'x').doc, 'markdown').text, '# Head x\n\nOne, two.\n');
});

test('the file keeps its own way of writing marks, letter by letter', () => {
  const text = '# Head\n\nGloves, *two* pairs, and **one** hat.\n';
  let read = open(text, 'markdown'), doc = withRoom(read), now = text;
  for (const [after, more] of [['pairs', ' of wool'], ['hat', ' or two'], ['and', ' only']]) {
    let o = blockText(doc.blocks[1]).indexOf(after) + after.length;
    for (const c of more) {
      doc = insertText(doc, { b: 1, o }, { b: 1, o }, c).doc;
      o++;
      now = laidOut(doc, 'markdown').text.replace('# Head', '# Headx');
      ({ doc, read } = take(doc, now, 'markdown', read));
    }
  }
  assert.equal(now.split('\n')[2], 'Gloves, *two* pairs of wool, and only **one** hat or two.');
});

test('a screenplay’s mark typed before its words is one line, not two', () => {
  for (const mark of ['@', '>', '!', '#', '~', '=']) {
    const now = `Hi.\n\n${mark}A\n`;
    assert.equal(laidOut(take(withRoom(open(`Hi.\n\n${mark}\n`, 'screen')), now, 'screen', null).doc, 'screen').text, now);
  }
});

test('any change of anybody’s leaves the page writing the same text', () => {
  for (const [text, sort] of [[MD, 'markdown'], [FOUNTAIN, 'screen'], [PLAIN, 'plain']]) for (let seed = 1; seed <= 60; seed++) {
    const rnd = mulberry32(seed);
    let read = open(text, sort), doc = withRoom(read), now = text;
    for (let i = 0; i < 30; i++) {
      if (rnd() < 0.5) {
        const at = Math.floor(rnd() * (now.length + 1)), gone = rnd() < 0.4 ? Math.floor(rnd() * 6) : 0;
        now = now.slice(0, at) + ['a', ' ', '\n', '\n\n', '# ', '- ', '**', '`', 'word', '(x)'][Math.floor(rnd() * 10)] + now.slice(at + gone);
        ({ doc, read } = take(doc, now, sort, read));
      } else {
        const b = Math.floor(rnd() * doc.blocks.length), block = doc.blocks[b], at = { b, o: Math.floor(rnd() * (blockText(block).length + 1)) };
        if (block.kind === 'rule' || block.kind === 'raw') continue;
        doc = (rnd() < 0.8 ? insertText(doc, at, at, 'ok') : splitBlock(doc, at, at)).doc;
        now = laidOut(doc, sort).text;
      }
      assert.equal(laidOut(doc, sort).text, now, `${sort} ${seed} ${i}`);
    }
  }
});
