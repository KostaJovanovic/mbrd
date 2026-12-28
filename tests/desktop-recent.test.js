// The list behind the taskbar's Recent boards (desktop/recent-list.mts).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { noted, readRecent, RECENT_MAX } from '../desktop/recent-list.mts';

const a = { path: 'C:\\b\\A.mbrd', title: 'A' };
const b = { path: 'C:\\b\\B.mbrd', title: 'B' };

test('a board opened again moves to the top, and is there once', () => {
  assert.deepEqual(noted([a, b], b, true), [b, a]);
  assert.deepEqual(noted([a, b], { path: 'c:\\B\\b.mbrd', title: 'B' }, true).length, 2);
  const list = [a, b];
  assert.equal(noted(list, { ...a }, true), list, 'an edit to the board on top changes nothing');
  assert.equal(noted(list, { ...a, title: 'New name' }, true)[0].title, 'New name');
});

test('the list has a limit, and a broken file is an empty list', () => {
  const many = Array.from({ length: 30 }, (_, i) => ({ path: `/${i}`, title: `${i}` }));
  assert.equal(noted(many, a, true).length, RECENT_MAX);
  assert.deepEqual(readRecent('{'), []);
  assert.deepEqual(readRecent('[{"path":1},null,{"path":"/x","title":"X"}]'), [{ path: '/x', title: 'X' }]);
});
