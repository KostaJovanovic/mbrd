// Save, New, Save leaves two rows in the Boards list, one current. Save on the
// web writes the browser's own copy, which the shelf never reads.

import { test, before } from 'node:test';
import assert from 'node:assert/strict';

import { memoryStore } from './helpers.js';
import { setStoreBackend } from '../web/assets/js/storage/idb.ts';
import { loadBoard, addItems, leaveNotFoundBoard } from '../web/assets/js/state.ts';
import { newBoard, listBoards, ensureCurrentOnShelf, setFlushEdits } from '../web/assets/js/storage/storage.ts';
import { getLibraryBoard } from '../web/assets/js/storage/library.ts';
import { unpackBoard } from '../web/assets/js/storage/mbrd.ts';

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

test('what is still being typed is on the board that is filed', async () => {
  const { id } = (await listBoards()).find(r => r.current);
  setFlushEdits(async () => { addItems([{ type: 'note', name: 'typed', meta: { text: 'typed' } }]); });
  assert.equal(await newBoard(), true);
  setFlushEdits(null);
  const filed = await unpackBoard(await getLibraryBoard(id));
  assert.deepEqual(filed.board.items.map(i => i.name).sort(), ['two', 'typed']);
});
