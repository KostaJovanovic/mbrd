// The step ledger: what gets written down and what collapses into one step.
// The key check is that replay and undo produce the same board.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  board, addItems, removeItems, restoreItems, renameItem, undo, redo, byId,
  setBoardMode, snapshotGeom, commitGeom, lastCommand, takeBack, loadBoard,
  historyDepth, historyState, renameBoard, commitHeader, setSetting, commitAppearance,
  serializeBoard, snapMove, deleteTimeline,
} from '../web/assets/js/state.ts';
import {
  timelineSteps, timelineAt, timelineStale, timelineHashes, replayTo, goTo,
  serializeTimeline, fingerprint, registerOp, declareOp, editStep, stepEditable,
  trimmable, trimTimeline, adoptTimeline, deleteStep, deleteAhead,
} from '../web/assets/js/timeline.ts';
import { cellsOf } from '../web/assets/js/ui/timeline-view.ts';
import { packBoard, unpackBoard, withoutOriginals } from '../web/assets/js/storage/mbrd.ts';
import { putAsset } from '../web/assets/js/storage/assets.ts';
import { realHash } from './helpers.js';
import { fresh, photo, note } from './state-fixtures.js';

beforeEach(() => {
  setBoardMode('desktop');
  fresh();
});

/** Move a card the way a finished drag does: mutate, then close the gesture. */
function move(id, dx, dy) {
  const before = snapshotGeom([id]);
  const item = byId(id);
  item.x += dx;
  item.y += dy;
  commitGeom('Move', before, [id]);
}

const labels = () => timelineSteps().map(s => s.label);

// ---------------------------------------------------------------------------
// What gets written down
// ---------------------------------------------------------------------------

test('a change lands one step on the ledger', () => {
  assert.equal(timelineSteps().length, 0);
  addItems([photo({ x: 0, y: 0 })]);
  assert.equal(timelineSteps().length, 1);
  assert.equal(timelineAt(), 1);
});

test('a fresh board starts the ledger over', () => {
  addItems([photo({ x: 0, y: 0 })]);
  fresh();
  assert.equal(timelineSteps().length, 0);
  assert.equal(timelineAt(), 0);
});

test('the step records both sides, so it can be walked either way', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  const [step] = timelineSteps().slice(-1);
  const pair = step.delta.desktop.changed[a.id];
  assert.equal(JSON.parse(pair[0]).x, 0);
  assert.equal(JSON.parse(pair[1]).x, 40);
});

// ---------------------------------------------------------------------------
// Runs: what makes two changes one step
// ---------------------------------------------------------------------------

test('moving the same card twice with nothing in between is one step', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 10, 0);
  move(a.id, 10, 0);
  move(a.id, 10, 0);
  // One for the add, one for all three moves - twelve arrow-key taps are
  // twelve commits and one intention; the strip shows the intention.
  assert.deepEqual(labels(), ['Add', 'Move']);
});

test('the collapsed step keeps the first position and the last', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 10, 0);
  move(a.id, 10, 0);
  const [step] = timelineSteps().slice(-1);
  const pair = step.delta.desktop.changed[a.id];
  assert.equal(JSON.parse(pair[0]).x, 0);
  assert.equal(JSON.parse(pair[1]).x, 20);
});

test('moving one card and then another is two steps', () => {
  const [a, b] = addItems([photo({ x: 0, y: 0 }), photo({ x: 500, y: 0 })]);
  move(a.id, 10, 0);
  move(b.id, 10, 0);
  assert.deepEqual(labels(), ['Add', 'Move', 'Move']);
});

test('moving a card and then renaming it is two steps', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 10, 0);
  renameItem(a.id, 'Renamed');
  // Same card, different fields, two intentions - folding them together
  // would hide one behind the other.
  assert.equal(timelineSteps().length, 3);
});

test('a run that ends where it started leaves no step at all', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  move(a.id, -40, 0);
  // Not a step with nothing in it - no step. A dot for an action with no
  // effect is worse than no dot.
  assert.deepEqual(labels(), ['Add']);
});

test('a run closes when something else happens in between', () => {
  const [a, b] = addItems([photo({ x: 0, y: 0 }), photo({ x: 500, y: 0 })]);
  move(a.id, 10, 0);
  move(b.id, 10, 0);
  move(a.id, 10, 0);
  // The middle move is the something else. A run only ever merges with the
  // step immediately before it.
  assert.deepEqual(labels(), ['Add', 'Move', 'Move', 'Move']);
});

test('an add is never folded into the move that follows it', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 10, 0);
  // A card arriving has nothing on the before side of its pair - collapsing
  // "added" into "moved" would lose the add.
  assert.deepEqual(labels(), ['Add', 'Move']);
});

test('one card dragged about is one step, whichever way each drag went', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  // The first drag also raises the card, and a drag straight across leaves y.
  const before = snapshotGeom([a.id]);
  Object.assign(byId(a.id), { x: 40, y: 30, z: 9 });
  commitGeom('Move', before, [a.id]);
  move(a.id, 50, 0);
  move(a.id, 0, 40);
  assert.deepEqual(labels(), ['Add', 'Move']);
  goTo(1);
  assert.deepEqual([byId(a.id).x, byId(a.id).y], [0, 0]);
  goTo(2);
  assert.deepEqual([byId(a.id).x, byId(a.id).y, byId(a.id).z], [90, 70, 9]);
});

test('a card moved and then resized is two steps', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 10, 10);
  for (const patch of [{ w: 400 }, { x: 20, w: 420, h: 300 }]) {
    const before = snapshotGeom([a.id]);
    Object.assign(byId(a.id), patch);
    commitGeom('Resize', before, [a.id]);
  }
  assert.deepEqual(labels(), ['Add', 'Move', 'Resize']);
});

test('a rule run again on the same cards is one step, though some held still', () => {
  const [a, b] = addItems([photo({ x: 0, y: 0 }), photo({ x: 500, y: 0 })]);
  const ids = [a.id, b.id];
  const rule = (name, moves) => {
    const before = snapshotGeom(ids);
    declareOp(name, { ids });
    for (const [id, patch] of moves) Object.assign(byId(id), patch);
    commitGeom(name, before, ids);
  };
  rule('arrange', [[a.id, { x: 5, y: 5 }], [b.id, { x: 9, y: 9 }]]);
  rule('arrange', [[b.id, { x: 90, y: 90 }]]);
  assert.deepEqual(labels(), ['Add', 'arrange']);
  // Left and then top keeps both: each step has one edge to change.
  rule('align', [[a.id, { x: 1 }]]);
  rule('align', [[a.id, { y: 1 }]]);
  assert.deepEqual(labels(), ['Add', 'arrange', 'align', 'align']);
});

// ---------------------------------------------------------------------------
// The strip: like steps in a row as one mark, and a date where a day starts
// ---------------------------------------------------------------------------

const NOON = new Date().setHours(12, 0, 0, 0);
const add = (n, at = NOON, extra = {}) => Array.from({ length: n }, (_, i) => ({ id: `${at}-${i}`, at, label: 'Add', ...extra }));
const drawn = (...args) => cellsOf(...args).map(c =>
  (c.kind === 'step' ? c.position : c.kind === 'day' ? 'day' : `${c.kind} ${c.from}-${c.to}`));

test('three like steps in a row are one mark, two are not', () => {
  assert.deepEqual(drawn(add(2), 0, [2], null), [1, 2]);
  assert.deepEqual(drawn(add(3), 0, [3], null), ['run 1-3']);
  assert.deepEqual(drawn([...add(3), { id: 'm', at: NOON, label: 'Move' }], 100, [104], null), ['run 101-103', 104]);
});

test('a run parts where the playhead stands, and opens to its steps', () => {
  const steps = add(8);
  assert.deepEqual(drawn(steps, 0, [6], null), ['run 1-6', 7, 8]);
  assert.deepEqual(drawn(steps, 0, [0], null), ['run 1-8']);
  assert.deepEqual(drawn(steps, 0, [6], steps[0].id), ['close 1-8', 1, 2, 3, 4, 5, 6, 7, 8]);
});

test('a named step stands alone, and a new day starts under its date', () => {
  const named = [...add(3), { ...add(1)[0], name: 'Sent to Ana' }, ...add(3)];
  assert.deepEqual(drawn(named, 0, [7], null), ['run 1-3', 4, 'run 5-7']);
  const before = NOON - 864e5;
  assert.deepEqual(drawn([...add(3, before), ...add(3)], 0, [6], null), ['day', 'run 1-3', 'day', 'run 4-6']);
  assert.deepEqual(drawn(add(3, before), 0, [3], null), ['day', 'run 1-3'], 'an old board says when');
});

test('repeated renames of the same card collapse', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  renameItem(a.id, 'One');
  renameItem(a.id, 'Two');
  renameItem(a.id, 'Three');
  // Same shape as a colour slider dragged across its range: one field
  // written over and over, one thing the person meant.
  assert.deepEqual(labels(), ['Add', 'Rename']);
});

// ---------------------------------------------------------------------------
// The marker
// ---------------------------------------------------------------------------

test('undo and redo move the marker without adding steps', () => {
  addItems([photo({ x: 0, y: 0 })]);
  addItems([note({ x: 300, y: 0 })]);
  assert.equal(timelineAt(), 2);
  undo();
  assert.equal(timelineAt(), 1);
  assert.equal(timelineSteps().length, 2);
  redo();
  assert.equal(timelineAt(), 2);
  assert.equal(timelineSteps().length, 2);
});

test('doing something new after an undo drops what the undo took', () => {
  addItems([photo({ x: 0, y: 0 })]);
  addItems([note({ x: 300, y: 0 })]);
  undo();
  addItems([photo({ x: 600, y: 0 })]);
  // Truncation, the way undo behaves everywhere. A trip on the Timeline
  // inserts instead - the tests below.
  assert.equal(timelineSteps().length, 2);
  assert.equal(timelineAt(), 2);
});

test('an edit from a point on the Timeline keeps the steps ahead', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  const [b] = addItems([note({ x: 300, y: 0 })]);
  goTo(1);
  const [c] = addItems([photo({ x: 600, y: 0 })]);
  // Inserted at the marker; the later steps stay ahead of it.
  assert.deepEqual(labels(), ['Add', 'Add', 'Move', 'Add']);
  assert.equal(timelineAt(), 2);
  assert.equal(byId(a.id).x, 0, 'the board stays where the edit was made');
  goTo(timelineSteps().length);
  assert.equal(byId(a.id).x, 40);
  assert.ok(byId(b.id));
  assert.ok(byId(c.id), 'the card added in the past reaches the present');
});

test('a later step keeps what it changed, and only that', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  goTo(1);
  renameItem(a.id, 'Early');
  move(a.id, 0, 99);
  goTo(timelineSteps().length);
  // The later move wrote x and nothing else, so the name and the y from the
  // past both survive it.
  assert.equal(byId(a.id).x, 40);
  assert.equal(byId(a.id).y, 99);
  assert.equal(byId(a.id).name, 'Early');
});

test('a card deleted in the past stays deleted, whatever came after', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  const [b] = addItems([photo({ x: 300, y: 0 })]);
  move(a.id, 40, 0);
  goTo(2);
  removeItems([a.id]);
  goTo(timelineSteps().length);
  // apply() alone would have written the moved card back whole.
  assert.ok(!byId(a.id), 'the later move brought the card back');
  assert.ok(byId(b.id));
});

test('an edit after a trip back starts its own step', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  addItems([note({ x: 300, y: 0 })]);
  goTo(2);
  move(a.id, 40, 0);
  // Same card and field as step two, but folding into it would lose the
  // board step two was, with the card at 40.
  assert.deepEqual(labels(), ['Add', 'Move', 'Move', 'Add']);
  goTo(2);
  assert.equal(byId(a.id).x, 40);
});

test('undo after an edit in the past takes only that edit with the next one', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  goTo(1);
  addItems([note({ x: 300, y: 0 })]);
  undo();
  renameItem(a.id, 'Instead');
  // The undone add goes, as after any undo. The move the Timeline went back
  // past stays.
  assert.deepEqual(labels(), ['Add', 'Rename', 'Move']);
  assert.equal(timelineAt(), 2);
});

test('taking back an edit made in the past keeps the steps ahead', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  goTo(1);
  addItems([note({ x: 300, y: 0 })]);
  assert.equal(takeBack(lastCommand()), true);
  assert.deepEqual(labels(), ['Add', 'Move']);
  assert.equal(timelineAt(), 1);
  goTo(2);
  assert.equal(byId(a.id).x, 40);
});

test('a replay after an edit in the past starts from a checkpoint that has it', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  const [b] = addItems([photo({ x: 300, y: 0 })]);
  // Past CHECKPOINT_EVERY (50), so the trip forward starts from a mark.
  for (let i = 0; i < 30; i += 1) { move(a.id, 10, 0); move(b.id, 10, 0); }
  assert.ok(timelineSteps().length > 50, 'the fixture needs a checkpoint ahead');
  goTo(2);
  renameItem(b.id, 'Early');
  goTo(timelineSteps().length);
  // A mark recorded before the edit would replay a board without the name.
  assert.equal(byId(b.id).name, 'Early');
  assert.equal(byId(a.id).x, 300);
  assert.equal(byId(b.id).x, 600);
});

// ---------------------------------------------------------------------------
// The two layouts
// ---------------------------------------------------------------------------

test('switching between the Canvas and the Feed keeps the history', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  const top = timelineSteps().length;
  setBoardMode('mobile');
  assert.equal(timelineSteps().length, top);
  assert.equal(timelineAt(), top);
  // The closures hold the Canvas's places, so they go, and undo walks the ledger.
  assert.equal(historyDepth().undo, 0);
  setBoardMode('desktop');
  assert.equal(byId(a.id).x, 40);
  goTo(1);
  assert.equal(byId(a.id).x, 0);
  goTo(top);
  assert.equal(byId(a.id).x, 40);
});

test('a move is a place in one layout, and a trip in the other leaves it alone', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  setBoardMode('mobile');
  const tile = () => ({ x: byId(a.id).x, y: byId(a.id).y });
  const feed = tile();
  renameItem(a.id, 'Named on the Feed');
  goTo(1);
  // The Canvas move is not the Feed's to replay.
  assert.deepEqual(tile(), feed);
  assert.notEqual(byId(a.id).name, 'Named on the Feed');
  goTo(timelineSteps().length);
  assert.equal(byId(a.id).name, 'Named on the Feed');
  setBoardMode('desktop');
  assert.equal(byId(a.id).x, 40);
  assert.equal(byId(a.id).name, 'Named on the Feed');
});

test('undo after a switch takes back a whole step from the ledger', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  renameItem(a.id, 'Before the switch');
  setBoardMode('mobile');
  assert.equal(undo(), true);
  assert.equal(timelineAt(), 1);
  assert.notEqual(byId(a.id).name, 'Before the switch');
});

test('a history written before the layouts were kept apart is not read', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  const old = serializeTimeline();
  assert.equal(old.version, 2);
  delete old.version;
  // Each place on its card: read as this version, every card would land wrong.
  adoptTimeline(old);
  assert.equal(timelineSteps().length, 0);
});

// ---------------------------------------------------------------------------
// The header
// ---------------------------------------------------------------------------

test('renaming the board is a step, and a run of renames is one', () => {
  addItems([photo({ x: 0, y: 0 })]);
  const first = board.title;
  renameBoard('One');
  renameBoard('Two');
  assert.deepEqual(labels(), ['Add', 'Rename board']);
  // Undo is finer than the strip, as it is for moves.
  assert.equal(undo(), true);
  assert.equal(board.title, 'One');
  redo();
  goTo(1);
  assert.equal(board.title, first);
  goTo(2);
  assert.equal(board.title, 'Two');
});

test('a header slider drag is one step, from where it started', () => {
  addItems([photo({ x: 0, y: 0 })]);
  const start = board.mobileHeader;
  // What the panel does: every tick written live, one commit on release.
  setSetting('mobileHeader', { ...start, stretch: 110 });
  setSetting('mobileHeader', { ...start, stretch: 120 });
  commitHeader(board.mobileHeader, start);
  commitHeader({ ...board.mobileHeader, stretch: 130 });
  assert.deepEqual(labels(), ['Add', 'Edit header']);
  assert.equal(board.mobileHeader.stretch, 130);
  goTo(1);
  assert.equal(board.mobileHeader.stretch, start.stretch);
  goTo(2);
  assert.equal(board.mobileHeader.stretch, 130);
});

test('a whimsy change is a step, and a run of them keeps the last', () => {
  addItems([photo({ x: 0, y: 0 })]);
  const first = board.settings.appearance.whimsy;
  commitAppearance({ ...board.settings.appearance, whimsy: 2 });
  commitAppearance({ ...board.settings.appearance, whimsy: 0 });
  assert.deepEqual(labels(), ['Add', 'Whimsy']);
  assert.equal(board.settings.appearance.whimsy, 0);
  goTo(1);
  assert.equal(board.settings.appearance.whimsy, first);
  goTo(2);
  assert.equal(board.settings.appearance.whimsy, 0);
});

test('a whimsy change across Harsh is one step with its snap, and one undo', () => {
  // The slider's path (ui/appearance.ts): the sweep is made live with
  // snapMove() and committed inside the whimsy's own step.
  addItems([photo({ x: 13, y: 29 }), note({ x: 307, y: 41 })]);
  const first = board.settings.appearance.whimsy;
  const place = () => board.items.map(i => `${i.x},${i.y},${i.w},${i.h}`).join(' ');
  const loose = place();
  const cross = (whimsy, snap) => {
    const from = structuredClone(board.settings.appearance);
    commitAppearance({ ...from, whimsy }, from, 'Whimsy', [snapMove(snap)]);
  };

  cross(2, true);
  assert.deepEqual(labels(), ['Add', 'Whimsy'], 'not a Snap to grid step beside it');
  assert.equal(board.settings.snap, true);
  assert.notEqual(place(), loose, 'the cards went onto the lattice');

  undo();
  assert.equal(board.settings.snap, false, 'one undo takes back the snap');
  assert.equal(board.settings.appearance.whimsy, first, 'and the look');
  assert.equal(place(), loose);
});

test('whimsy toggled in and out of Harsh folds into one step, not two a crossing', () => {
  addItems([photo({ x: 13, y: 29 }), note({ x: 307, y: 41 })]);
  const first = board.settings.appearance.whimsy;
  const cross = (whimsy, snap) => {
    const from = structuredClone(board.settings.appearance);
    commitAppearance({ ...from, whimsy }, from, 'Whimsy', [snapMove(snap)]);
  };
  for (let i = 0; i < 4; i++) {
    cross(2, true);
    cross(first, false);
  }
  cross(2, true);
  assert.deepEqual(labels(), ['Add', 'Whimsy']);
  assert.equal(board.settings.snap, true);
});

test('the whimsy dialled through every level is one step, wherever it stops', () => {
  addItems([photo({ x: 13, y: 29 }), note({ x: 307, y: 41 })]);
  commitAppearance({ ...board.settings.appearance, whimsy: 1 });
  addItems([photo({ x: 900, y: 0 })]);
  let level = 1;
  for (const next of [0, 1, 2, 1, 0, 2, 0, 1, 2]) {
    const from = structuredClone(board.settings.appearance);
    const crosses = (next === 2) !== (level === 2);
    commitAppearance({ ...from, whimsy: next }, from, 'Whimsy', crosses ? [snapMove(next === 2)] : []);
    level = next;
  }
  assert.deepEqual(labels(), ['Add', 'Whimsy', 'Add', 'Whimsy']);
  goTo(3);
  assert.deepEqual([board.settings.appearance.whimsy, board.settings.snap], [1, false]);
  goTo(4);
  assert.deepEqual([board.settings.appearance.whimsy, board.settings.snap], [2, true]);
  // Dark is another switch in the same look, so it is a step of its own.
  commitAppearance({ ...board.settings.appearance, dark: true }, undefined, 'Dark');
  assert.equal(labels().at(-1), 'Dark');
});

test('taking back a command takes back its step', () => {
  addItems([photo({ x: 0, y: 0 })]);
  const cmd = lastCommand();
  addItems([note({ x: 300, y: 0 })]);
  const withdrawn = lastCommand();
  assert.equal(takeBack(withdrawn), true);
  assert.equal(timelineSteps().length, 1);
  // Gone from both engines, so the earlier command is the top of the stack
  // again and can itself be taken back.
  assert.equal(takeBack(cmd), true);
  assert.equal(timelineSteps().length, 0);
});

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

test('a board with no history writes no timeline key', () => {
  assert.equal(serializeTimeline(), null);
  assert.equal('timeline' in serializeBoard(), false);
});

test('a board with a history writes one, and it round-trips', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  const doc = serializeBoard();
  assert.equal(doc.timeline.steps.length, 2);
  loadBoard(doc);
  assert.equal(timelineSteps().length, 2);
  assert.equal(timelineStale(), false);
});

test('a history survives a .mbrd, in its own files, and a torn one is stale', async () => {
  // R21: the packer splits the ledger out of board.json and the reader puts it
  // back, so the round trip through a file must end where the one above does.
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  const { blob } = await packBoard(serializeBoard());
  loadBoard((await unpackBoard(blob)).board);
  assert.equal(timelineSteps().length, 2);
  assert.equal(timelineAt(), 2);
  assert.equal(timelineStale(), false, 'the fingerprint still matches the board beside it');

  // The last step's line lost: the head still says two.
  const { readZip, writeZip } = await import('../web/assets/js/storage/zip.ts');
  const files = await readZip(blob);
  const body = new TextDecoder().decode(files.get('timeline/steps-0.jsonl'));
  files.set('timeline/steps-0.jsonl', new TextEncoder().encode(body.split('\n')[0] + '\n'));
  const torn = await writeZip([...files].map(([name, data]) => ({ name, data, compress: false })));
  loadBoard((await unpackBoard(torn)).board);
  assert.equal(timelineStale(), true);
});

test('a timeline that does not describe its board is marked stale', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  const doc = serializeBoard();
  // What an older build does: drop the timeline, edit, hand the board back.
  doc.items[0].x = 999;
  loadBoard(doc);
  assert.equal(timelineStale(), true);
});

/** A board saved, changed by something that kept its history as it was, and opened. */
function openForeign() {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  const doc = JSON.parse(JSON.stringify(serializeBoard()));
  doc.items.push({ ...doc.items[0], id: 'unseen', x: 900 });
  loadBoard(doc);
}

test('Undo does not take away a card the history never saw', () => {
  openForeign();
  assert.equal(timelineStale(), true);
  assert.deepEqual(historyState(), { undo: null, redo: null });
  assert.equal(undo(), false);
  assert.ok(byId('unseen'));
  // Nor after a save and a reopen, which used to sign the old steps again.
  loadBoard(JSON.parse(JSON.stringify(serializeBoard())));
  assert.equal(timelineStale(), true);
  assert.equal(undo(), false);
  assert.ok(byId('unseen'));
});

test('a history that is locked for good can be used this session, and started again', () => {
  openForeign();
  move('unseen', 50, 0);
  assert.equal(byId('unseen').x, 950);
  assert.equal(undo(), true, 'what was done since the open can be taken back');
  assert.equal(byId('unseen').x, 900);
  assert.equal(redo(), true);
  // Delete timeline, the one row the menu keeps for it.
  deleteTimeline();
  assert.equal(timelineStale(), false);
  move('unseen', 50, 0);
  loadBoard(JSON.parse(JSON.stringify(serializeBoard())));
  assert.equal(timelineStale(), false);
  assert.equal(timelineSteps().length, 1);
  assert.equal(undo(), true);
  assert.equal(byId('unseen').x, 950);
});

/** docFingerprint() as builds up to 1.0.41 signed a board: `meta` as it stands. */
function oldSign(doc) {
  let h = 0x811c9dc5;
  for (const c of JSON.stringify(doc.items) + JSON.stringify(doc.trash)) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
  doc.timeline.fingerprint = h.toString(16);
  return doc;
}

const bytes = async (text, type, ext) => {
  const hash = await realHash(new TextEncoder().encode(text));
  putAsset(hash, new Blob([text], { type }), { ext, mime: type, name: `${text}.${ext}` });
  return { hash };
};
const viaFile = async doc => (await unpackBoard((await packBoard(doc)).blob)).board;

test('an optimised picture and measured audio reopen with the Timeline', async () => {
  const peaks = Array(64).fill(0.5);
  const [a] = addItems([
    photo({ x: 0, y: 0, asset: await bytes('small', 'image/webp', 'webp'), meta: { was: 'b'.repeat(64) } }),
    // Readings that came before the length: a file gives them back after it.
    { type: 'audio', w: 200, h: 60, asset: await bytes('song', 'audio/mpeg', 'mp3'), meta: { peaks, duration: 3 } },
  ]);
  move(a.id, 40, 0);
  const doc = serializeBoard();
  // A build up to 1.0.41 signs the document as it reads it, off a file or Drive.
  for (const read of [await viaFile(doc), JSON.parse(JSON.stringify(withoutOriginals(doc)))]) {
    assert.equal(oldSign(structuredClone(read)).timeline.fingerprint, read.timeline.fingerprint, 'an older mbrd is not locked out');
  }
  loadBoard(await viaFile(doc));
  assert.equal(timelineStale(), false);
  goTo(1);
  assert.equal(byId(a.id).x, 0);
});

test('a file signed the old way opens with its Timeline', async () => {
  const [a] = addItems([
    photo({ x: 0, y: 0, asset: await bytes('small', 'image/webp', 'webp') }),
    { type: 'audio', w: 200, h: 60, asset: await bytes('song', 'audio/mpeg', 'mp3'), meta: { duration: 3, peaks: Array(64).fill(0.5) } },
  ]);
  move(a.id, 40, 0);
  const old = oldSign(JSON.parse(JSON.stringify(serializeBoard())));
  loadBoard(await viaFile(old));
  assert.equal(timelineStale(), false);
  assert.equal(undo(), true);
  assert.equal(byId(a.id).x, 0);
});

test('an old file with an optimised picture is locked once, as before, and not for good', async () => {
  const [a] = addItems([photo({ x: 0, y: 0, asset: await bytes('small', 'image/webp', 'webp'), meta: { was: 'b'.repeat(64) } })]);
  move(a.id, 40, 0);
  loadBoard(await viaFile(oldSign(JSON.parse(JSON.stringify(serializeBoard())))));
  assert.equal(timelineStale(), true, 'its signature names what the file does not carry');
  loadBoard(await viaFile(serializeBoard()));
  assert.equal(timelineStale(), false);
});

// A stored `base` that is not a snapshot must refuse the whole ledger:
// restore() reads its fields unchecked, and a repaired one replays to a board
// nobody had.
for (const [what, base] of [
  ['an empty object', {}],
  ['no itemOrder', { items: {}, desktop: {}, mobile: {}, trash: {}, rest: {}, trashOrder: [] }],
  ['an itemOrder of numbers', { items: {}, itemOrder: [1, 2], desktop: {}, mobile: {}, trash: {}, trashOrder: [], rest: {} }],
  ['a serialised card that is not text', { items: { i1: 7 }, itemOrder: ['i1'], desktop: {}, mobile: {}, trash: {}, trashOrder: [], rest: {} }],
  ['a base that is a list', []],
  ['no base at all', undefined],
]) {
  test(`a stored timeline with ${what} is not adopted`, () => {
    const [a] = addItems([photo({ x: 0, y: 0 })]);
    move(a.id, 40, 0);
    const doc = serializeBoard();
    assert.ok(doc.timeline.steps.length >= 2, 'the fixture needs a ledger to break');
    doc.timeline.base = base;
    loadBoard(doc);
    assert.equal(timelineSteps().length, 0,
      'a base that is not a snapshot was taken as one - a replay will throw');
  });
}

test('an asset only a step names is still referenced', () => {
  const hash = 'a'.repeat(64);
  const [a] = addItems([photo({ x: 0, y: 0, asset: { hash } })]);
  removeItems([a.id]);
  // The card is in the bin, which already counted. Emptying the bin leaves
  // only the step that put it there naming those bytes - stepping back
  // through it must put the picture on the board again.
  board.trash.length = 0;
  assert.equal(timelineHashes().has(hash), true);
});

test('the hashes come out of a stored document as well as a live ledger', () => {
  const hash = 'b'.repeat(64);
  addItems([photo({ x: 0, y: 0, asset: { hash } })]);
  const doc = serializeBoard();
  assert.equal(timelineHashes(doc.timeline).has(hash), true);
});

// ---------------------------------------------------------------------------
// Undo across a reload - phase 2
// ---------------------------------------------------------------------------

test('undo works on a board reopened with a history and no stack', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  const doc = serializeBoard();
  // A reload: loadBoard() clears the closure stacks, then adopts the record.
  loadBoard(doc);
  assert.equal(historyDepth().undo, 0);
  assert.equal(historyState().undo, 'Move');
  assert.equal(undo(), true);
  assert.equal(timelineAt(), 1);
  assert.equal(byId(a.id).x, 0);
  assert.equal(redo(), true);
  assert.equal(byId(a.id).x, 40);
});

test('undo on a reopened board stops at the beginning rather than lying', () => {
  addItems([photo({ x: 0, y: 0 })]);
  loadBoard(serializeBoard());
  assert.equal(undo(), true);
  assert.equal(timelineAt(), 0);
  assert.equal(undo(), false);
  assert.equal(historyState().undo, null);
});

test('the session stack answers before the record does', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 10, 0);
  move(a.id, 10, 0);
  // One step on the strip, two commits this session. Undo is the finer
  // engine while it can be, so the first press takes back ten pixels, not twenty.
  assert.equal(timelineSteps().length, 2);
  assert.equal(undo(), true);
  assert.equal(byId(a.id).x, 10);
});

// ---------------------------------------------------------------------------
// Editing a step in the past - phase 4
// ---------------------------------------------------------------------------

// A stand-in for align or arrange: a rule with a parameter that re-runs to
// a different answer when the parameter changes. The real ones need a
// viewport; this tests the machinery they hang on, not layout arithmetic.
registerOp('shift-to', params => shiftTo(String(params.id), Number(params.to)));

function shiftTo(id, to) {
  const item = byId(id);
  if (!item) throw new Error('no such card');
  const before = snapshotGeom([id]);
  declareOp('shift-to', { id, to });
  item.x = to;
  commitGeom('Shift', before, [id]);
}

// A second rule doing the same thing under another name - the only way to
// test that a rule's name keeps two runs apart, as align and arrange do.
registerOp('nudge-to', params => nudgeTo(String(params.id), Number(params.to)));

function nudgeTo(id, to) {
  const item = byId(id);
  if (!item) throw new Error('no such card');
  const before = snapshotGeom([id]);
  declareOp('nudge-to', { id, to });
  item.x = to;
  commitGeom('Nudge', before, [id]);
}

test('a rule is run again only in the layout it was run in', () => {
  const [a, b] = addItems([photo({ x: 0, y: 0 }), photo({ x: 500, y: 300 })]);
  shiftTo(a.id, 1000);
  const index = timelineSteps().length - 1;
  setBoardMode('mobile');
  assert.equal(stepEditable(timelineSteps()[index]), false);
  assert.equal(editStep(index, { to: -50 }), false);
  // A rule here does not fold into the one from the canvas, and editing it
  // lays the canvas one as it was.
  shiftTo(a.id, 40);
  shiftTo(b.id, 30);
  assert.equal(timelineSteps().length, index + 3);
  assert.equal(editStep(index + 1, { to: 60 }), true);
  setBoardMode('desktop');
  assert.equal(byId(a.id).x, 1000);
  assert.equal(stepEditable(timelineSteps()[index]), true);
});

test('a step that carries a rule says so', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  shiftTo(a.id, 100);
  const [step] = timelineSteps().slice(-1);
  assert.equal(step.op.name, 'shift-to');
  assert.equal(stepEditable(step), true);
  // An ordinary step does not - the distinction the strip draws as a lock.
  assert.equal(stepEditable(timelineSteps()[0]), false);
});

test('editing a step in the past changes what came after it', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  shiftTo(a.id, 100);
  renameItem(a.id, 'Named later');
  assert.equal(byId(a.id).x, 100);

  // Reach back into step 1 and tell it something else. Everything after it
  // replays on top of the new answer.
  assert.equal(editStep(1, { to: 250 }), true);
  assert.equal(byId(a.id).x, 250);
  // The later step is still there and still applied - a rebuild that
  // dropped it would look like it worked.
  assert.equal(byId(a.id).name, 'Named later');
});

test('a jump to a step in the past takes the session stack with it', () => {
  // goTo() moves the board by replay, so the closure stack must go too, or the
  // next undo writes one point's geometry onto another's board.
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  move(a.id, 40, 0);
  assert.ok(historyDepth().undo > 0, 'the fixture needs a session stack to lose');
  const top = timelineSteps().length;

  assert.equal(goTo(1), true);
  assert.equal(timelineAt(), 1);
  assert.equal(historyDepth().undo, 0, 'the closures from the discarded era are still there');
  // The ledger is untouched - a move through history, not an edit of it -
  // so stepping forward again is still available.
  assert.equal(timelineSteps().length, top);
  assert.equal(goTo(top), true);
  assert.equal(byId(a.id).x, 80);
});

test('a rebuild adds nothing to the ledger and leaves no stale closures', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  shiftTo(a.id, 100);
  renameItem(a.id, 'X');
  const steps = timelineSteps().length;
  editStep(1, { to: 250 });
  // The rule reruns via the command that made it, and that command commits.
  // Without commit()'s pass-through, this would be three steps longer, all
  // describing a replay.
  assert.equal(timelineSteps().length, steps);
  // A rebuild recomputes later steps, so the closures are stale; undo falls
  // through to the ledger.
  assert.equal(historyDepth().undo, 0);
  assert.equal(historyState().undo, 'Rename');
});

test('a rule that cannot run is marked and skipped, and the rest still replay', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  const [b] = addItems([photo({ x: 400, y: 0 })]);
  shiftTo(a.id, 100);
  renameItem(b.id, 'Survivor');
  // Points the rule at a nonexistent card - what an editable step naming a
  // card an earlier edit removed would do.
  assert.equal(editStep(2, { id: 'gone' }), true);
  const step = timelineSteps()[2];
  assert.equal(step.broken, true);
  // Broken, not fatal: the board still builds and the following step still ran.
  assert.equal(byId(b.id).name, 'Survivor');
  assert.equal(timelineSteps().length, 4);
});

test('a sealed step cannot be edited', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  assert.equal(editStep(1, { anything: 1 }), false);
});

test('two rules in a row are one step carrying the later rule', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  shiftTo(a.id, 100);
  shiftTo(a.id, 200);
  // Same card, same field: a run, rules included.
  assert.equal(timelineSteps().length, 2);
  const [step] = timelineSteps().slice(-1);
  // Parameters of the last press over the difference of the whole run: what
  // makes the fold sound - editing re-runs the rule settled on, and the
  // difference it replaces already spans both presses.
  assert.equal(step.op.params.to, 200);
  assert.equal(editStep(1, { to: 250 }), true);
  assert.equal(byId(a.id).x, 250);
});

test('two rules of different names over the same cards stay two steps', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  shiftTo(a.id, 100);
  nudgeTo(a.id, 200);
  // Same card, same field - only the rule's name keeps them apart. Merged,
  // the step would claim to be a nudge whose difference is half a shift.
  assert.equal(timelineSteps().length, 3);
});

test('a rule does not merge with an ordinary step that moved the same card', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  shiftTo(a.id, 100);
  move(a.id, 40, 0);
  shiftTo(a.id, 300);
  // The key prefix keeps rules apart from sealed steps, which also close a run.
  assert.equal(timelineSteps().length, 4);
});

// ---------------------------------------------------------------------------
// Trimming - phase 5
// ---------------------------------------------------------------------------

const DAY = 86_400_000;

test('nothing is foldable while the history is recent', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 10, 0);
  assert.equal(trimmable(), 0);
  assert.equal(trimTimeline(), 0);
});

test('old steps fold into the starting state and the board does not move', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  renameItem(a.id, 'Kept');
  // Age the first two. Written rather than waited for - the only way to
  // test a thirty-day rule.
  const steps = timelineSteps();
  steps[0].at = Date.now() - 60 * DAY;
  steps[1].at = Date.now() - 45 * DAY;

  assert.equal(trimmable(), 2);
  const before = fingerprint();
  assert.equal(trimTimeline(), 2);
  // The whole promise: the record gets shorter, the board is untouched. A
  // trim that moved the board would be editing somebody's work to save space.
  assert.equal(fingerprint(), before);
  assert.equal(timelineSteps().length, 1);
  assert.equal(timelineAt(), 1);
  // The folded work is still there, since it went into the starting state
  // rather than being thrown away.
  assert.equal(byId(a.id).x, 40);
});

test('a fold is counted, and the count survives the file', () => {
  // A file keeps the steps in pieces numbered over the ledger's whole life
  // (storage/mbrd.ts), so what was folded away has to be remembered: lose it
  // and every piece is renumbered, and a save writes all of them again.
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  renameItem(a.id, 'Kept');
  assert.equal('first' in serializeTimeline(), false, 'nothing folded, nothing said');
  const steps = timelineSteps();
  steps[0].at = Date.now() - 60 * DAY;
  steps[1].at = Date.now() - 45 * DAY;
  trimTimeline();
  const saved = serializeTimeline();
  assert.equal(saved.first, 2);
  adoptTimeline(JSON.parse(JSON.stringify(saved)));
  assert.equal(serializeTimeline().first, 2);
});

test('a trim never crosses a step somebody named', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  renameItem(a.id, 'Third');
  const steps = timelineSteps();
  for (const step of steps) step.at = Date.now() - 60 * DAY;
  // A saved version sits on the second step. Everything is old enough to go,
  // but the count stops short of it - folding a named point away would
  // destroy something deliberately marked.
  steps[1].name = 'Before the redesign';
  assert.equal(trimmable(), 1);
  trimTimeline();
  assert.equal(timelineSteps()[0].name, 'Before the redesign');
});

test('a trim never folds past where the board is standing', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  for (const step of timelineSteps()) step.at = Date.now() - 60 * DAY;
  undo();
  undo();
  // The marker is at the beginning, so nothing behind it can fold - a
  // starting state describing a board the marker had not reached would be
  // describing a future.
  assert.equal(timelineAt(), 0);
  assert.equal(trimmable(), 0);
});

// ---------------------------------------------------------------------------
// The one that matters
// ---------------------------------------------------------------------------

test('replaying to a point produces the board undoing to it produces', () => {
  // Marks are keyed by where the *marker* stood, not operation count - one
  // user action is not reliably one step, since a run collapses several
  // into one and an action can commit twice. Keying on the marker asks what
  // actually matters - is the board at step five the same however you got
  // there - without predicting the ledger's arithmetic.
  const start = fingerprint();
  assert.equal(timelineAt(), 0);

  let a;
  let b;
  const ops = [
    () => { [a] = addItems([photo({ x: 0, y: 0 })]); },
    () => move(a.id, 40, 0),
    () => renameItem(a.id, 'One'),
    () => { [b] = addItems([note({ x: 400, y: 0 })]); },
    () => move(b.id, 0, 30),
    () => renameItem(a.id, 'Two'),
    () => removeItems([a.id]),
    () => restoreItems([a.id]),
    () => move(b.id, 20, 0),
  ];
  const marks = new Map([[0, start]]);
  for (const op of ops) { op(); marks.set(timelineAt(), fingerprint()); }
  const top = fingerprint();
  assert.ok(timelineSteps().length >= ops.length - 1);

  // All the way back through the closures and all the way forward again -
  // the strong claim: undo not landing exactly where it started is a bug
  // this suite could not otherwise see.
  while (undo());
  assert.equal(timelineAt(), 0);
  assert.equal(fingerprint(), start, 'undone to the beginning');
  while (redo());
  assert.equal(fingerprint(), top, 'redone to the end');

  // The same journey through the records rather than the closures, crossing
  // the marks more than once. This is the assertion phase 2 leans on.
  const points = [...marks.keys()];
  for (const target of [...points, ...points.slice().reverse(), 0, points.at(-1)]) {
    replayTo(target);
    assert.equal(fingerprint(), marks.get(target), `replay to ${target}`);
  }
});

// ---------------------------------------------------------------------------
// Where the two engines are allowed to disagree, and where they are not
// ---------------------------------------------------------------------------
//
// Undo is finer than the strip: several stack entries make one step, and the
// marker moves once per step, not per entry. The test above cannot see inside a
// run (`at` clamps at zero), so these do.

const idsOnBoard = () => board.items.map(i => i.id).sort().join(',');

test('undo inside a run leaves the marker on the run it is inside', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 10, 0);
  move(a.id, 10, 0);
  move(a.id, 10, 0);
  assert.equal(timelineSteps().length, 2, 'the three nudges are one step');
  assert.equal(timelineAt(), 2);

  undo();
  assert.equal(timelineAt(), 2, 'one nudge back is still inside the step');
  undo();
  assert.equal(timelineAt(), 2, 'and so is the second');
  undo();
  assert.equal(timelineAt(), 1, 'the whole run off takes the marker with it');
  redo();
  assert.equal(timelineAt(), 2, 'and entering it again brings it back');
});

test('a card no step touched survives a replay after a partial undo', () => {
  // Added first and never mentioned again - a card put at the top of a
  // board and left there.
  const [keep] = addItems([note({ x: 0, y: 0 })]);
  const [a] = addItems([photo({ x: 400, y: 0 })]);
  move(a.id, 10, 0);
  move(a.id, 10, 0);
  move(a.id, 10, 0);
  undo();
  undo();

  // Not the fingerprint: mid-run the board is deliberately finer than the
  // step, differing by two nudges by design. Membership must not differ at
  // all, since a run never adds or removes a card.
  const seen = idsOnBoard();
  replayTo(timelineAt());
  assert.equal(idsOnBoard(), seen, 'the replay lost a card the board still had');
  assert.ok(byId(keep.id), 'the untouched card is gone');
});

test('a run merged into a checkpointed step still replays', () => {
  // CHECKPOINT_EVERY is 50 and private to the module; this lands exactly on
  // it, since the bug is a mark filed under a step that then changed.
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  // Bounded: `while (timelineSteps().length < 49)` alone would hang rather
  // than fail if recordStep() stopped recording, taking the whole suite with it.
  for (let guard = 0; timelineSteps().length < 49; guard++) {
    assert.ok(guard < 200, `${timelineSteps().length} steps after ${guard} adds - the ledger is not growing`);
    addItems([photo({ x: 0, y: 0 })]);
  }
  move(a.id, 10, 0);
  assert.equal(timelineSteps().length, 50, 'the run should land on the mark');
  move(a.id, 10, 0);
  move(a.id, 10, 0);
  assert.equal(timelineSteps().length, 50, 'and should still be one step');

  const top = fingerprint();
  replayTo(0);
  replayTo(50);
  assert.equal(fingerprint(), top, 'the checkpoint at 50 was a step and a half old');
});

// ---------------------------------------------------------------------------
// Deleting steps
// ---------------------------------------------------------------------------

test('deleting a step behind the marker takes its change off the board and keeps the rest', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  renameItem(a.id, 'Renamed');
  assert.equal(deleteStep(1), true);
  assert.deepEqual(labels(), ['Add', 'Rename']);
  assert.equal(timelineAt(), 2);
  assert.equal(byId(a.id).x, 0, 'the deleted move is still on the board');
  assert.equal(byId(a.id).name, 'Renamed', 'the step after it was lost');
  // Undo would run closures written against the old history.
  assert.deepEqual(historyDepth(), { undo: 0, redo: 0 });
});

test('deleting an add takes the later changes to that card with it', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  const [b] = addItems([photo({ x: 500, y: 0 })]);
  move(a.id, 40, 0);
  move(b.id, 40, 0);
  deleteStep(0);
  assert.equal(byId(a.id), undefined);
  assert.equal(byId(b.id).x, 540);
  // The move of `a` had nothing left to do, so it left no mark.
  assert.deepEqual(labels(), ['Add', 'Move']);
  assert.equal(timelineAt(), 2);
});

test('deleting a step ahead of the marker leaves the board alone', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  renameItem(a.id, 'Renamed');
  goTo(1);
  const here = fingerprint();
  deleteStep(2);
  assert.equal(fingerprint(), here);
  assert.equal(timelineAt(), 1);
  assert.deepEqual(labels(), ['Add', 'Move']);
  goTo(2);
  assert.equal(byId(a.id).x, 40);
  assert.notEqual(byId(a.id).name, 'Renamed', 'the deleted rename came back');
});

test('deleting the steps ahead keeps the board and the past', () => {
  const [a] = addItems([photo({ x: 0, y: 0 })]);
  move(a.id, 40, 0);
  renameItem(a.id, 'Renamed');
  goTo(1);
  const here = fingerprint();
  assert.equal(deleteAhead(), 2);
  assert.equal(fingerprint(), here);
  assert.deepEqual(labels(), ['Add']);
  assert.equal(timelineAt(), 1);
  assert.equal(deleteAhead(), 0, 'nothing is ahead now');
  // A new edit lands after the kept step, with nothing laid back after it.
  move(a.id, 10, 0);
  assert.deepEqual(labels(), ['Add', 'Move']);
});

test('deleting refuses a position with no step', () => {
  addItems([photo({ x: 0, y: 0 })]);
  assert.equal(deleteStep(-1), false);
  assert.equal(deleteStep(1), false);
  assert.equal(timelineSteps().length, 1);
});
