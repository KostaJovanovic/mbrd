// Comments: what may be done to a conversation and by whom, how one is read off
// a file, and that it stays with its card.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { commented, normalizeComments, split } from '../web/assets/js/comment-model.ts';
import { board, addItems, loadBoard, serializeBoard } from '../web/assets/js/state.ts';
import { comment, placeOfThread, shareOf } from '../web/assets/js/comments.ts';

const ana = { by: 'ana', name: 'Ana', color: '#8b4fc4' }, marko = { by: 'marko', name: 'Marko', color: '#b8501c' }, owner = { by: '', name: 'Kosta', color: '#1f7a5c' };
const begun = commented([], { do: 'add', id: 't', x: 1, y: 2, said: { id: 'a', text: ' Hello ' } }, ana, 5);

test('a conversation is begun, answered, resolved and opened again', () => {
  assert.deepEqual(begun[0].said, [{ id: 'a', ...ana, at: 5, text: 'Hello' }]);
  const two = commented(begun, { do: 'answer', id: 't', said: { id: 'b', text: 'Hi' } }, marko, 6);
  assert.equal(two[0].said.length, 2);
  const done = commented(two, { do: 'resolve', id: 't', done: true }, marko, 7);
  assert.equal(done[0].done, true);
  assert.equal('done' in commented(done, { do: 'resolve', id: 't', done: false }, ana, 8)[0], false);
});

test('only its writer and the owner delete a message, and the first takes the rest', () => {
  const two = commented(begun, { do: 'answer', id: 't', said: { id: 'b', text: 'Hi' } }, marko, 6);
  assert.equal(commented(two, { do: 'delete', id: 't', said: 'a' }, marko, 7), null);
  assert.equal(commented(two, { do: 'delete', id: 't', said: 'b' }, marko, 7)[0].said.length, 1);
  assert.deepEqual(commented(two, { do: 'delete', id: 't', said: 'a' }, owner, 7), []);
});

test('nothing is said in nobody’s name, twice or with no words', () => {
  assert.equal(commented(begun, { do: 'answer', id: 't', said: { id: 'b', text: ' \n ' } }, marko, 6), null);
  assert.equal(commented(begun, { do: 'answer', id: 't', said: { id: 'a', text: 'again' } }, marko, 6), null);
  assert.equal(commented(begun, { do: 'add', id: 't', said: { id: 'c', text: 'x' } }, marko, 6), null);
  for (const raw of [null, 7, {}, { do: 'answer' }, { do: 'fly', id: 't' }]) assert.equal(commented(begun, raw, marko, 6), null);
  const forged = commented(begun, { do: 'answer', id: 't', said: { id: 'b', text: 'x', by: 'ana', name: 'Ana' } }, marko, 6);
  assert.equal(forged[0].said[1].by, 'marko');
});

test('what is broken in a file is left out', () => {
  const said = [{ id: 'a', by: 'x', name: 'N', color: 'red;}', at: 'x', text: 'ok' }, { id: '../', text: 'no' }, null];
  const [one, ...more] = normalizeComments([{ id: 't', x: 'NaN', y: Infinity, said }, { id: 't', said }, { id: 'u', on: 'gone', said }, { id: 'v', said: [] }, 4], new Set());
  assert.equal(more.length, 0);
  assert.deepEqual(one, { id: 't', x: 0, y: 0, said: [{ id: 'a', by: 'x', name: 'N', color: '#6b6b6b', at: 0, text: 'ok' }] });
});

test('one goes to another board with its card', () => {
  const list = commented(begun, { do: 'add', id: 'u', on: 'card', x: 0, y: 0, said: { id: 'c', text: 'x' } }, ana, 6);
  const [stay, go] = split(list, new Map([['card', 'fresh']]));
  assert.deepEqual([stay.map(t => t.id), go.map(t => t.on)], [['t'], ['fresh']]);
});

test('comments are saved with the board, those of a card deleted for good are not', () => {
  loadBoard({});
  const [it] = addItems([{ type: 'note', x: 10, y: 20, w: 100, h: 50, rot: 90, meta: { text: 'n' } }]);
  assert.ok(comment({ do: 'add', id: 't', on: it.id, x: 0.5, y: 0, said: { id: 'a', text: 'here' } }));
  // A quarter turn clockwise puts the right edge at the foot.
  const at = placeOfThread(board.comments[0]);
  assert.deepEqual([Math.round(at.x), Math.round(at.y)], [10, -30]);
  const back = shareOf(it, at);
  assert.ok(Math.abs(back.x - 0.5) < 1e-9 && Math.abs(back.y) < 1e-9);
  const file = JSON.parse(JSON.stringify(serializeBoard()));
  loadBoard(file);
  assert.equal(board.comments[0].said[0].text, 'here');
  loadBoard({ ...file, items: [] });
  assert.equal('comments' in serializeBoard(), false);
});
