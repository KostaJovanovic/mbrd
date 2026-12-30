// rereadMarkdown(): reading only round a change has to give exactly what
// reading the whole file does, whatever the change opens, closes or joins, and
// it has to stay quick on a long file, since it runs on every letter a friend types.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseMarkdown, rereadMarkdown, serializeDoc } from '../web/assets/js/ui/editor/markdown.ts';

const PIECES = ['# Head\n', 'Some words\n', '\n', '\n', '- one\n', '  - two\n', '    more\n', '1. first\n', '> said\n', '```\n', '  ```js\n', '~~~\n',
  '---\n', '===\n', '%%\n', '%% a %%\n', '%% open\n', 'end %%\n', '$$\n', '$$ x $$\n', 'x $$\n', '| a | b |\n', '|---|---|\n', '<div>\n', '[a]: b\n',
  '    code\n', '- [ ] job\n', '**bold** _it_\n', 'a', ' ', '-', '#', '`', '%', '$', 'mixed\r\n', '...\n'];

/** A document as values: its blocks without the link each keeps to itself. */
const values = d => ({ ...d, blocks: d.blocks.map(({ was: _was, ...b }) => b) });

function random(seed) {
  let s = seed;
  return n => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return Math.floor((s / 2 ** 32) * n); };
}

test('a change read on its own is the whole file read again', () => {
  const ri = random(11);
  const some = n => Array.from({ length: n }, () => PIECES[ri(PIECES.length)]).join('');
  for (let round = 0; round < 1500; round++) {
    let src = some(4 + ri(24));
    let doc = parseMarkdown(src);
    for (let k = 0; k < 8; k++) {
      const at = ri(src.length + 1);
      const from = src;
      src = src.slice(0, at) + (ri(3) ? some(1 + ri(3)) : '') + src.slice(at + (ri(2) ? ri(12) : 0));
      doc = rereadMarkdown(doc, src);
      const why = JSON.stringify([from, src]);
      assert.deepEqual(values(doc), values(parseMarkdown(src)), why);
      assert.equal(serializeDoc(doc), src, why);
    }
  }
});

test('blocks away from the change are the same objects', () => {
  const src = Array.from({ length: 50 }, (_, i) => `Paragraph ${i}.`).join('\n\n') + '\n';
  const was = parseMarkdown(src);
  const blocks = was.blocks.slice();
  const now = rereadMarkdown(was, src.replace('Paragraph 20.', 'Paragraph 20, longer.\n\nAnd a new one.'));
  assert.equal(now.blocks.length, 51);
  assert.ok(blocks.filter(b => !now.blocks.includes(b)).length <= 2, 'only the blocks at the change are new');
});

test('a document already used up is read whole, not wrongly', () => {
  const was = parseMarkdown('a\n\nb\n\nc\n');
  rereadMarkdown(was, 'new\n\na\n\nb\n\nc\n');
  assert.deepEqual(values(rereadMarkdown(was, 'a\n\nb!\n\nc\n')), values(parseMarkdown('a\n\nb!\n\nc\n')));
});
