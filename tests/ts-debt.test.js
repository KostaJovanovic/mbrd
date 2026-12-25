// No module under web/assets/js may carry @ts-nocheck: the typecheck would
// pass over it without saying so.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { JS, WEB, read, walk } from './helpers.js';

/** The file's leading comments and blank lines. tsc honours the pragma on any
 *  of them, and every module opens with a header, so line one is not enough. */
const leadingTrivia = src => {
  let i = 0;
  for (;;) {
    while (i < src.length && /\s/.test(src[i])) i++;
    if (src.startsWith('//', i)) {
      const nl = src.indexOf('\n', i);
      i = nl === -1 ? src.length : nl + 1;
    } else if (src.startsWith('/*', i)) {
      const end = src.indexOf('*/', i + 2);
      if (end === -1) return src;
      i = end + 2;
    } else return src.slice(0, i);
  }
};

// The pragma must open the comment, so prose that names it does not count.
const PRAGMA = /^[ \t]*(?:\/\/\/?|\/\*+|\*)?[ \t]*@ts-nocheck\b/m;

test('no module carries @ts-nocheck', () => {
  const modules = walk(JS, ['.ts']);
  assert.ok(modules.length > 90, 'the module walk found almost nothing');
  assert.deepEqual(modules.filter(rel => PRAGMA.test(leadingTrivia(read(join(WEB, rel))))), []);
});
