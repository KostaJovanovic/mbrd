// Two devices' edits to one board (combine.ts), laid on the live board as a
// sync does it (layCombined() in state.ts). Every document goes through
// serializeBoard(), so what a save rewrites by itself must not read as an edit.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  board, addItems, addConnections, removeItems, setTitle, renameBoard, setSetting, setNoteContent, setBoardMode, setItemThumb, retypeItem, renameItem,
  setAppearance, undo, redo, byId, loadBoard, serializeBoard, layCombined, commitGeom, snapshotGeom, applyGeom,
} from '../web/assets/js/state.ts';
import { combine } from '../web/assets/js/combine.ts';
import { timelineSteps, goTo } from '../web/assets/js/timeline.ts';
import { fresh, photo, note } from './state-fixtures.js';

const copy = () => JSON.parse(JSON.stringify(serializeBoard()));

beforeEach(() => {
  setBoardMode('desktop');
  fresh();
});

function move(id, dx) {
  const before = snapshotGeom([id]);
  applyGeom([{ ...before[0], x: before[0].x + dx }]);
  commitGeom('Move', before);
}

/** `there` and `here` are done to the same board on two devices; then combined. */
function apart(there, here) {
  const base = copy();
  loadBoard(structuredClone(base));
  there();
  const theirs = copy();
  loadBoard(structuredClone(base));
  here();
  return combine(base, copy(), theirs);
}

function two() {
  const [a, b] = addItems([photo({ x: 0, y: 0 }), note({ x: 900, y: 0, meta: { text: 'first' } })]);
  return [a.id, b.id];
}

test('edits to different cards are combined, in one step that undo takes back', () => {
  const [a, b] = two();
  let made;
  const both = apart(() => {
    move(a, 400);
    [made] = addItems([note({ x: 0, y: 900, meta: { text: 'theirs' } })]);
  }, () => {
    setNoteContent(b, null, 'mine');
    addItems([note({ x: 900, y: 900, meta: { text: 'also mine' } })]);
  });
  assert.ok(both);
  const steps = timelineSteps().length;
  const mine = byId(a).x;
  assert.equal(layCombined(both), true);
  assert.equal(byId(a).x, mine + 400);
  assert.equal(byId(b).meta.text, 'mine');
  assert.equal(byId(made.id).meta.text, 'theirs');
  assert.equal(board.items.filter(i => i.type === 'note').length, 3);
  assert.equal(timelineSteps().length, steps + 1);

  undo();
  assert.equal(byId(a).x, mine);
  assert.equal(byId(made.id), undefined);
  assert.equal(byId(b).meta.text, 'mine', 'only what came from the other device');
  redo();
  assert.equal(byId(a).x, mine + 400);
  assert.ok(byId(made.id));
  goTo(steps);
  assert.equal(byId(made.id), undefined);
  goTo(steps + 1);
  assert.ok(byId(made.id));
});

test('a card moved there and rewritten here takes both', () => {
  const [, b] = two();
  const was = byId(b).x;
  layCombined(apart(() => move(b, 400), () => setNoteContent(b, null, 'mine')));
  assert.equal(byId(b).x, was + 400);
  assert.equal(byId(b).meta.text, 'mine');
});

test('a card turned into another kind is turned back after a combine', () => {
  const [, note] = two();
  const file = retypeItem(note, { type: 'text', name: 'a.md' });
  const base = copy(), theirs = copy();
  theirs.items.find(it => it.id === file.id).name = 'theirs.md';
  assert.equal(layCombined(combine(base, copy(), theirs)), true);
  undo();
  undo();
  assert.ok(byId(note), 'the note is back');
  assert.equal(byId(file.id), undefined);
});

test('the same card changed on both is left to a person', () => {
  const [a, b] = two();
  assert.equal(apart(() => setNoteContent(b, null, 'theirs'), () => setNoteContent(b, null, 'mine')), null);
  assert.equal(apart(() => move(a, 400), () => move(a, 800)), null);
  assert.equal(apart(() => removeItems([b]), () => setNoteContent(b, null, 'mine again')), null);
  assert.equal(apart(() => move(a, 400), () => removeItems([a])), null);
});

test('the same change on both is no question', () => {
  const [, b] = two();
  const both = apart(() => setNoteContent(b, null, 'same'), () => setNoteContent(b, null, 'same'));
  assert.ok(both);
  assert.equal(layCombined(both), false);
});

test('a card thrown away there goes to the bin here', () => {
  const [a, b] = two();
  layCombined(apart(() => removeItems([a]), () => setNoteContent(b, null, 'mine')));
  assert.equal(byId(a), undefined);
  assert.deepEqual(board.trash.map(t => t.item.id), [a]);
  undo();
  assert.ok(byId(a));
  assert.equal(board.trash.length, 0);
});

test('a card thrown away on both is in the bin once', () => {
  const [a] = two();
  const both = apart(() => removeItems([a]), () => { removeItems([a]); board.trash[0].at += 5000; });
  assert.ok(both);
  layCombined(both);
  assert.equal(board.trash.length, 1);
});

test('what a device works out for itself is no edit', () => {
  const [a] = two();
  const both = apart(() => setItemThumb(a, 'a'.repeat(64)), () => setItemThumb(a, 'b'.repeat(64)));
  assert.ok(both);
  assert.equal(layCombined(both), false);
  // Nor is an original kept for Undo, which the shared copy does not name.
  const edited = apart(() => renameItem(a, 'theirs'), () => { byId(a).meta.was = 'c'.repeat(64); });
  assert.ok(edited);
  layCombined(edited);
  assert.equal(byId(a).name, 'theirs');
});

test('lines from both are kept, and settings key by key', () => {
  const [a, b] = two();
  const [c] = addItems([photo({ x: 1800, y: 0 })]);
  const grid = !board.settings.grid;
  layCombined(apart(() => {
    addConnections([[a, b]]);
    setSetting('grid', grid);
  }, () => {
    addConnections([[b, c.id]]);
    setAppearance({ ...board.settings.appearance, palette: 'forest' });
  }));
  assert.equal(board.connections.length, 2);
  assert.equal(board.settings.grid, grid);
  assert.equal(board.settings.appearance.palette, 'forest');
});

test('a rename there comes over, and two different ones are a question', () => {
  two();
  layCombined(apart(() => renameBoard('Theirs'), () => {}));
  assert.equal(board.title, 'Theirs');
  assert.equal(apart(() => setTitle('One'), () => setTitle('Two')), null);
});

test('a board inside this one: changed there it is taken, on both it is a question', () => {
  two();
  const child = text => ({ title: 'In', items: [{ id: 'n', type: 'note', x: 0, y: 0, w: 100, h: 100, meta: { text } }], view: { zoom: 1 } });
  addItems([{ type: 'board', x: 0, y: 900, w: 300, h: 200, name: 'In', meta: { board: 'child1' } }]);
  const base = { ...copy(), boards: { child1: child('a') } };
  const looked = { ...child('a'), view: { zoom: 3 } };
  assert.deepEqual(Object.keys(combine(base, { ...base, boards: { child1: looked } }, { ...base, boards: { child1: child('b') } }).boards), ['child1']);
  assert.equal(combine(base, { ...base, boards: { child1: child('c') } }, { ...base, boards: { child1: child('b') } }), null);
});

test('on the Feed a card from the other device finds a place of its own', () => {
  two();
  const base = copy();
  loadBoard(structuredClone(base));
  const [made] = addItems([note({ x: 0, y: 900, meta: { text: 'theirs' } })]);
  const theirs = copy();
  loadBoard(structuredClone(base));
  setBoardMode('mobile');
  const [own] = addItems([note({ x: 0, y: 0, meta: { text: 'mine' } })]);
  layCombined(combine(base, copy(), theirs));
  const [x, y] = [byId(made.id), byId(own.id)];
  assert.ok(x && y);
  for (const p of board.items) {
    for (const q of board.items) {
      if (p.id >= q.id) continue;
      const apartBy = Math.abs(p.x - q.x) >= (p.w + q.w) / 2 - 1 || Math.abs(p.y - q.y) >= (p.h + q.h) / 2 - 1;
      assert.ok(apartBy, `${p.type} and ${q.type} overlap`);
    }
  }
});
