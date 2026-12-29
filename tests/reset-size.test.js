// Reset size (ui/board-actions.ts) reads the files first, and a card may be
// deleted meanwhile: the others keep the sizes that are theirs.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { item } from './helpers.js';
import { addItems, board, removeItems, select } from '../web/assets/js/state.ts';
import { defaultSize } from '../web/assets/js/canvas/renderers.ts';
import { resetSize } from '../web/assets/js/ui/board-actions.ts';

test('a card deleted while the sizes are read leaves the others their own', async () => {
  board.settings.snap = false;
  const [a, b, c] = addItems(['sticker', 'link', 'audio'].map((type, n) => item({ id: 'reset-' + n, type, x: n * 500, w: 500, h: 400 }))) ?? board.items.slice(-3);
  select([a.id, b.id, c.id]);
  const done = resetSize();
  removeItems([a.id]);
  await done;
  for (const it of board.items.filter(i => i.id === b.id || i.id === c.id)) {
    assert.deepEqual({ w: it.w, h: it.h }, defaultSize(it.type), it.type);
  }
});
