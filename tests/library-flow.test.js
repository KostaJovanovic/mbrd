// Save, New, Save leaves two rows in the Boards list, one current. Save on the
// web writes the browser's own copy, which the shelf never reads.

import { test, before } from 'node:test';
import assert from 'node:assert/strict';

import { memoryStore } from './helpers.js';
import { setStoreBackend } from '../web/assets/js/storage/idb.ts';
import { loadBoard, addItems, leaveNotFoundBoard } from '../web/assets/js/state.ts';
import { newBoard, listBoards, ensureCurrentOnShelf } from '../web/assets/js/storage/storage.ts';

before(() => {
  setStoreBackend(memoryStore());
});

test('a board, New, another board: the list holds both', async () => {
  loadBoard({ title: 'First', items: [] });
  leaveNotFoundBoard();
  addItems([{ type: 'note', name: 'one', meta: { text: 'one' } }]);
  assert.notEqual(await newBoard(), false);
  addItems([{ type: 'note', name: 'two', meta: { text: 'two' } }]);
  // What the list does before it draws (ui/library.ts render()).
  await ensureCurrentOnShelf();
  const rows = await listBoards();
  assert.equal(rows.length, 2, `the list holds ${rows.map(r => r.title).join(', ')}`);
  assert.deepEqual(rows.map(r => r.current).sort(), [false, true]);
  assert.ok(rows.some(r => r.title === 'First' && !r.current), 'the first board is not in the list');
});
