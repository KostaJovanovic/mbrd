// The sticky relation: which note is stuck to what, and what it rides.
// state.ts is a singleton, so every case starts from an empty board.

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  loadBoard, serializeBoard, addItems, removeItems, restoreItems, byId, select,
  stuckTo, stuckFollowers, stuckPlacement, restick, STICK_MIN, snapshotGeom,
  applyGeom, commitGeom, setBoardMode, raiseSelection, lowerSelection,
  visualStackOrder, selectionHasStackOverlap, wouldStick, board, ensureTitleCard,
  ensureGhostCards, TITLE_ID, undo, redo, setItemsLocked, isLocked,
  goTo, fenceOf, rolledAway, refenceAround,
}from '../web/assets/js/state.ts';
import { overlapFraction } from '../web/assets/js/geometry.ts';
import { rebuild as rebuildIndex, queryAround } from '../web/assets/js/canvas/spatial.ts';
import { fence, fresh, note, photo } from './state-fixtures.js';

beforeEach(() => {
  setBoardMode('desktop');
  fresh();
});
// ---------------------------------------------------------------------------
// Sticky notes
// ---------------------------------------------------------------------------

test('a note over a photo is stuck to it', () => {
  const [pic] = addItems([photo({ x: 0, y: 0, w: 300, h: 300 })]);
  const [n] = addItems([note({ x: 0, y: 0, w: 80, h: 80 })]);
  assert.equal(stuckTo(byId(n.id))?.id, pic.id);
});

test('a note rides above the other items whatever the raw z says', () => {
  const [pic] = addItems([photo({ x: 0, y: 0, w: 300, h: 300 })]);
  const [other] = addItems([photo({ x: 600, y: 0, w: 200, h: 200 })]);
  const [n] = addItems([note({ x: 0, y: 0, w: 80, h: 80 })]);
  assert.equal(stuckTo(byId(n.id))?.id, pic.id);

  // A note is never buried by a picture; raw z keeps host below note.
  applyGeom([{ ...snapshotGeom([other.id])[0], x: 0 }]);
  assert.ok(pic.z < other.z && other.z < n.z);
  assert.deepEqual(visualStackOrder(), [pic.id, other.id, n.id]);
});

test('a trip on the Timeline sticks a note to what it lies on there', () => {
  const [a, b] = addItems([photo({ x: 0, y: 0 }), photo({ x: 1000, y: 0 })]);
  const [n] = addItems([note({ x: 0, y: 0, w: 80, h: 80 })]);
  assert.equal(stuckTo(byId(n.id))?.id, a.id);
  const before = snapshotGeom([n.id]);
  applyGeom([{ id: n.id, x: 1000 }]);
  commitGeom('Move', before, [n.id]);
  // Every save asks, which is what kept the later answer.
  serializeBoard();
  assert.equal(stuckTo(byId(n.id))?.id, b.id);
  goTo(2);
  assert.equal(stuckTo(byId(n.id))?.id, a.id);
  // A trip made in the Mobile layout does not measure: a note is packed away from its host there.
  goTo(3);
  assert.equal(stuckTo(byId(n.id))?.id, b.id);
  setBoardMode('mobile');
  goTo(2);
  goTo(3);
  setBoardMode('desktop');
  assert.equal(stuckTo(byId(n.id))?.id, b.id);
});

test('a trip on the Timeline takes a card out of a fence it had not reached yet', () => {
  const [f] = addItems([fence({ x: 2000, y: 0, meta: { rolled: true } })]);
  const [p] = addItems([photo({ x: 0, y: 0 })]);
  assert.equal(fenceOf(byId(p.id)), null);
  const before = snapshotGeom([p.id]);
  applyGeom([{ id: p.id, x: 2000 }]);
  commitGeom('Move', before, [p.id]);
  assert.equal(fenceOf(byId(p.id))?.id, f.id);
  goTo(2);
  assert.equal(rolledAway(byId(p.id)), false, 'the card was hidden in the fence it is not in');
  // And when the fence is what moved.
  const at = snapshotGeom([f.id]);
  applyGeom([{ id: f.id, x: 0 }]);
  commitGeom('Resize', at, [f.id]);
  refenceAround([byId(f.id)]);
  assert.equal(fenceOf(byId(p.id))?.id, f.id);
  goTo(2);
  assert.equal(fenceOf(byId(p.id)), null);
});

test('front and back move an entire sticky layer when its note is selected', () => {
  const [pic] = addItems([photo({ x: 0, y: 0, w: 300, h: 300 })]);
  const [other] = addItems([photo({ x: 600, y: 0, w: 200, h: 200 })]);
  const [n] = addItems([note({ x: 0, y: 0, w: 80, h: 80 })]);
  assert.equal(stuckTo(byId(n.id))?.id, pic.id);
  applyGeom([{ ...snapshotGeom([other.id])[0], x: 0 }]);

  select([n.id]);
  raiseSelection();
  assert.deepEqual(visualStackOrder(), [other.id, pic.id, n.id]);
  assert.ok(pic.z > other.z && n.z > pic.z, 'the host and note rose together');

  // The layer falls in raw z; the note stays in the note band.
  lowerSelection();
  assert.deepEqual(visualStackOrder(), [pic.id, other.id, n.id]);
  assert.ok(pic.z < n.z && n.z < other.z, 'the host and note fell together');
});

test('stack actions are useful only across another overlapping layer', () => {
  const [pic] = addItems([photo({ x: 0, y: 0, w: 300, h: 300 })]);
  const [n] = addItems([note({ x: 0, y: 0, w: 80, h: 80 })]);
  assert.equal(stuckTo(byId(n.id))?.id, pic.id);
  select([n.id]);
  assert.equal(selectionHasStackOverlap(), false,
    'a note covering its own host is overlap inside one layer');

  const [other] = addItems([photo({ x: 0, y: 0, w: 100, h: 100 })]);
  assert.equal(selectionHasStackOverlap(), true);
  applyGeom([{ ...snapshotGeom([other.id])[0], x: 1000 }]);
  assert.equal(selectionHasStackOverlap(), false);
});

test('a leaning card is still found overlapping', () => {
  // A sweep keyed on `w` rather than the rotated extent would drop the pair.
  const [a] = addItems([photo({ x: 0, y: 0, w: 200, h: 200, rot: 45 })]);
  // Outside a's axis-aligned half-width (100), inside its rotated one (~141).
  const [b] = addItems([photo({ x: 120, y: 0, w: 20, h: 400 })]);
  assert.ok(overlapFraction(byId(a.id), byId(b.id)) > 0,
    'the two really do overlap - if this fails the fixture moved, not the sweep');
  select([a.id]);
  assert.equal(selectionHasStackOverlap(), true);
  // Pushed clear along x, the sweep never forms the pair.
  applyGeom([{ ...snapshotGeom([b.id])[0], x: 4000 }]);
  assert.equal(selectionHasStackOverlap(), false);
});

test('overlap is found whichever order the boards items arrive in', () => {
  // The sweep sorts by left edge; add order must not matter.
  for (const first of [true, false]) {
    fresh();
    const left = { x: 0, y: 0, w: 200, h: 200 };
    const right = { x: 80, y: 0, w: 200, h: 200 };
    const [a, b] = addItems(first ? [photo(left), photo(right)] : [photo(right), photo(left)]);
    select([a.id]);
    assert.equal(selectionHasStackOverlap(), true, `selected first, order ${first}`);
    select([b.id]);
    assert.equal(selectionHasStackOverlap(), true, `selected second, order ${first}`);
  }
});

test('a note nowhere near anything is stuck to nothing', () => {
  addItems([photo({ x: 0, y: 0, w: 100, h: 100 })]);
  const [n] = addItems([note({ x: 5000, y: 5000 })]);
  assert.equal(stuckTo(byId(n.id)), null);
});

test('only notes stick', () => {
  addItems([photo({ x: 0, y: 0, w: 300, h: 300 })]);
  const [other] = addItems([photo({ x: 0, y: 0, w: 50, h: 50 })]);
  assert.equal(stuckTo(byId(other.id)), null);
});

test('a pin is stamped into the file and restored from it', () => {
  const [pic] = addItems([photo({ x: 0, y: 0, w: 300, h: 300 })]);
  const [n] = addItems([note({ x: 0, y: 0, w: 80, h: 80 })]);
  assert.equal(stuckTo(byId(n.id))?.id, pic.id);
  const saved = serializeBoard().items.find(i => i.id === n.id);
  assert.equal(saved.meta.stuckTo, pic.id, 'the pin is written down at save');

  // The stored pin wins over measurement (drift, rounding).
  loadBoard({ title: 'T', items: [
    { id: 'pic', type: 'image', x: 0, y: 0, w: 300, h: 300 },
    { id: 'n', type: 'note', x: 5000, y: 5000, w: 80, h: 80, meta: { text: 'n', stuckTo: 'pic' } },
  ] });
  assert.equal(stuckTo(byId('n'))?.id, 'pic', 'the saved pin is honoured without overlap');
});

test('a stuck note rides its host into the Mobile layout', () => {
  const [pic] = addItems([photo({ x: 0, y: 0, w: 300, h: 300 })]);
  const [n] = addItems([note({ x: 20, y: 20, w: 80, h: 80 })]);
  assert.equal(stuckTo(byId(n.id))?.id, pic.id);
  setBoardMode('mobile');
  assert.ok(overlapFraction(byId(n.id), byId(pic.id)) > STICK_MIN,
    'the note still lies on its host after the board reflows for a phone');
});

test('a note under the thing it covers is not stuck to it', () => {
  // Being stuck requires being above: a relationship nobody can see is not one.
  const [n] = addItems([note({ x: 0, y: 0, w: 80, h: 80 })]);
  addItems([photo({ x: 0, y: 0, w: 300, h: 300 })]);
  assert.equal(stuckTo(byId(n.id)), null);
});

test('the nearest thing underneath wins', () => {
  const [bottom] = addItems([photo({ x: 0, y: 0, w: 400, h: 400 })]);
  const [middle] = addItems([photo({ x: 0, y: 0, w: 300, h: 300 })]);
  const [n] = addItems([note({ x: 0, y: 0, w: 50, h: 50 })]);
  assert.equal(stuckTo(byId(n.id))?.id, middle.id);
  assert.ok(bottom.z < middle.z);
});

test('followers travel with their host', () => {
  const [pic] = addItems([photo({ x: 0, y: 0, w: 300, h: 300 })]);
  const [n] = addItems([note({ x: 0, y: 0, w: 60, h: 60 })]);
  assert.deepEqual(stuckFollowers([pic.id]), [n.id]);
});

test('sticking is transitive - a note on a note on a photo', () => {
  const [pic] = addItems([photo({ x: 0, y: 0, w: 400, h: 400 })]);
  const [n1] = addItems([note({ x: 0, y: 0, w: 100, h: 100 })]);
  const [n2] = addItems([note({ x: 0, y: 0, w: 60, h: 60 })]);
  const followers = stuckFollowers([pic.id]);
  assert.equal(followers.length, 2, 'a pile of stickies reads as one object');
  assert.ok(followers.includes(n1.id) && followers.includes(n2.id));
});

test('a stuck note rides its host as it shrinks and stays on the card', () => {
  // stuckPlacement (input.ts) keeps each rider at the same fraction of the
  // card.
  fresh();
  const hostBefore = { x: 0, y: 0, w: 300, h: 300 };
  const [pic] = addItems([photo(hostBefore)]);
  const [n] = addItems([note({ x: -120, y: 120, w: 60, h: 60 })]);
  assert.equal(stuckTo(byId(n.id))?.id, pic.id, 'note starts stuck to the card');

  // Card pulled to a third of its size; the note keeps its -0.4/+0.4 fraction.
  const hostAfter = { x: 0, y: 0, w: 100, h: 100 };
  assert.deepEqual(stuckPlacement(byId(n.id), hostBefore, hostAfter), { x: -40, y: 40 });

  // Left at (-120, 120) the note would be off a card spanning only -50..50.
  Object.assign(byId(pic.id), hostAfter);
  Object.assign(byId(n.id), stuckPlacement({ x: -120, y: 120, w: 60, h: 60 }, hostBefore, hostAfter));
  restick([pic.id, n.id]);
  assert.equal(stuckTo(byId(n.id))?.id, pic.id, 'and it is still on the card afterwards');
});

test('something already moving is not also a follower', () => {
  const [pic] = addItems([photo({ x: 0, y: 0, w: 300, h: 300 })]);
  const [n] = addItems([note({ x: 0, y: 0, w: 60, h: 60 })]);
  assert.deepEqual(stuckFollowers([pic.id, n.id]), [], 'it would be moved twice');
});

// ---- how much overlap counts ----------------------------------------------

test('a twentieth of the note over the item is enough, and less is not', () => {
  // The threshold is a fraction of the note: `d` of overlap gives d/100.
  const overlapping = d => {
    fresh();
    addItems([photo({ x: 0, y: 0, w: 200, h: 200 })]);
    const [n] = addItems([note({ x: 100 + 50 - d, y: 0, w: 100, h: 100 })]);
    return stuckTo(byId(n.id));
  };
  assert.equal(overlapping(100 * STICK_MIN + 1)?.type, 'image', 'just over should stick');
  assert.equal(overlapping(100 * STICK_MIN - 1), null, 'just under should not');
  // Exactly at the threshold is not "more than".
  assert.equal(overlapping(100 * STICK_MIN), null);
});

test('a corner overlap sticks, where a centre test would say nothing', () => {
  // 40x40 of the note is on the photo while its centre is off it.
  fresh();
  const [pic] = addItems([photo({ x: 0, y: 0, w: 200, h: 200 })]);
  const [n] = addItems([note({ x: 110, y: 110, w: 100, h: 100 })]);
  assert.equal(overlapFraction(n, pic), 0.16);
  assert.equal(stuckTo(byId(n.id))?.id, pic.id);
});

// ---- when the question is asked again --------------------------------------

test('moving the host does not re-parent the notes lying on it', () => {

  fresh();
  const [first] = addItems([photo({ x: 0, y: 0, w: 200, h: 200 })]);
  const [second] = addItems([photo({ x: 600, y: 0, w: 200, h: 200 })]);
  const [n] = addItems([note({ x: 0, y: 0, w: 80, h: 80 })]);
  assert.equal(stuckTo(byId(n.id))?.id, first.id, 'stuck to the one it was put on');

  const before = snapshotGeom([second.id]);
  applyGeom([{ ...before[0], x: 0, y: 0 }]);
  commitGeom('Move', before, [second.id]);

  // A fresh measurement would now hand the note to `second`.
  assert.ok(second.z > first.z);
  assert.equal(stuckTo(byId(n.id))?.id, first.id, 'the pile stayed the pile');
});

test('moving the note itself asks again', () => {
  fresh();
  const [first] = addItems([photo({ x: 0, y: 0, w: 200, h: 200 })]);
  const [second] = addItems([photo({ x: 600, y: 0, w: 200, h: 200 })]);
  const [n] = addItems([note({ x: 0, y: 0, w: 80, h: 80 })]);
  assert.equal(stuckTo(byId(n.id))?.id, first.id);

  const before = snapshotGeom([n.id]);
  applyGeom([{ ...before[0], x: 600, y: 0 }]);
  commitGeom('Move', before, [n.id]);
  assert.equal(stuckTo(byId(n.id))?.id, second.id, 'it was put down somewhere else');
});

test('undoing a move asks again, and so does redoing it', () => {
  // Undo skips the gesture path, so history must restick as commitGeom does.
  fresh();
  const [first] = addItems([photo({ x: 0, y: 0, w: 200, h: 200 })]);
  const [second] = addItems([photo({ x: 600, y: 0, w: 200, h: 200 })]);
  const [n] = addItems([note({ x: 0, y: 0, w: 80, h: 80 })]);
  assert.equal(stuckTo(byId(n.id))?.id, first.id);

  const before = snapshotGeom([n.id]);
  applyGeom([{ ...before[0], x: 600, y: 0 }]);
  commitGeom('Move', before, [n.id]);
  assert.equal(stuckTo(byId(n.id))?.id, second.id);

  undo();
  assert.equal(byId(n.id).x, 0, 'the geometry went back');
  assert.equal(stuckTo(byId(n.id))?.id, first.id, 'and so did the stick');

  redo();
  assert.equal(stuckTo(byId(n.id))?.id, second.id, 'and forward again');
});

test('a note towed by its host keeps its host', () => {
  // Arranged so re-measuring would hand the towed note to `under`.
  fresh();
  const [pic] = addItems([photo({ x: 0, y: 0, w: 200, h: 200 })]);
  const [under] = addItems([photo({ x: 900, y: 0, w: 400, h: 400 })]);
  const [n] = addItems([note({ x: 0, y: 0, w: 80, h: 80 })]);
  assert.ok(under.z > pic.z && n.z > under.z, 'the stack the test depends on');
  assert.equal(stuckTo(byId(n.id))?.id, pic.id);

  const towed = [pic.id, ...stuckFollowers([pic.id])];
  assert.deepEqual(towed, [pic.id, n.id]);
  const before = snapshotGeom(towed);
  applyGeom(before.map(g => ({ ...g, x: g.x + 900 })));
  commitGeom('Move', before, [pic.id]);

  assert.equal(stuckTo(byId(n.id))?.id, pic.id, 'towing is not putting down');
  // The memo kept it, not a lack of candidates.
  restick([n.id]);
  assert.equal(stuckTo(byId(n.id))?.id, under.id, 'asked again, it would have moved');
});

test('a note stuck to nothing stays stuck to nothing until it is moved', () => {
  // Null is remembered too. The photo goes down first, so it is below.
  fresh();
  const [pic] = addItems([photo({ x: 900, y: 0, w: 300, h: 300 })]);
  const [n] = addItems([note({ x: 0, y: 0, w: 80, h: 80 })]);
  assert.ok(pic.z < n.z);
  assert.equal(stuckTo(byId(n.id)), null, 'nowhere near it yet');

  const before = snapshotGeom([pic.id]);
  applyGeom([{ ...before[0], x: 0, y: 0 }]);
  commitGeom('Move', before, [pic.id]);
  assert.equal(stuckTo(byId(n.id)), null, 'the photo came to the note, so no');

  restick([n.id]);
  assert.equal(stuckTo(byId(n.id))?.id, pic.id, 'and asked again, yes');
});

test('a host that leaves the board lets its note find another', () => {
  // A delete takes the note with the card (riderCascade, trash.ts), so restore
  // the note alone to strand its memo.
  fresh();
  const [big] = addItems([photo({ x: 0, y: 0, w: 400, h: 400 })]);
  const [small] = addItems([photo({ x: 0, y: 0, w: 300, h: 300 })]);
  const [n] = addItems([note({ x: 0, y: 0, w: 80, h: 80 })]);
  assert.equal(stuckTo(byId(n.id))?.id, small.id);

  removeItems([small.id]);
  restoreItems([n.id]);
  assert.equal(byId(small.id), undefined, 'the remembered host is still in the drawer');
  assert.equal(stuckTo(byId(n.id))?.id, big.id);
});


// ---------------------------------------------------------------------------
// Furniture is not a host
// ---------------------------------------------------------------------------

test('a note over the title card is stuck to nothing', () => {
  // On Mobile the title card is parked off-board; a rider would break the
  // packed first row.
  ensureTitleCard();
  const title = byId(TITLE_ID);
  const [n] = addItems([note({ x: title.x, y: title.y, w: 80, h: 80 })]);
  assert.ok(overlapFraction(byId(n.id), title) > STICK_MIN, 'the fixture must overlap');
  assert.equal(stuckTo(byId(n.id)), null);
});

test('a note over a hint card is stuck to nothing', () => {
  // A hint is deleted when real content arrives.
  ensureGhostCards();
  const ghost = board.items.find(i => i.type === 'ghost');
  assert.ok(ghost, 'the fixture must have put hints on the board');
  const [n] = addItems([note({ x: ghost.x, y: ghost.y, w: 80, h: 80 })]);
  assert.ok(overlapFraction(byId(n.id), ghost) > STICK_MIN, 'the fixture must overlap');
  assert.equal(stuckTo(byId(n.id)), null);
});

test('a prospective drop onto the title card would stick to nothing', () => {
  // Mid-gesture wouldStick() must agree with the measurement after it.
  ensureTitleCard();
  const title = byId(TITLE_ID);
  assert.equal(wouldStick({ x: title.x, y: title.y, w: 80, h: 80 }, 'nothing'), null);
});

test('asking only the cards near a box gives the whole board\'s answer', () => {
  // R23: the spatial index, built as canvas/items.ts does, must never miss a
  // host the full scan finds, rotated cards included.
  let s = 20260914;
  const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 0x100000000; };
  const pics = [];
  for (let i = 0; i < 120; i++) {
    pics.push(photo({ x: (rand() - 0.5) * 4000, y: (rand() - 0.5) * 4000,
      w: 40 + rand() * 900, h: 40 + rand() * 900, rot: (rand() - 0.5) * 180 }));
  }
  addItems(pics);
  assert.ok(board.items.some(it => it.rot), 'the fixture must keep its rotations');
  rebuildIndex(board.items.map(it => {
    const r = Math.hypot(it.w, it.h) / 2 + 2;
    return { id: it.id, x: it.x, y: it.y, w: 2 * r, h: 2 * r };
  }));
  let hits = 0;
  for (let q = 0; q < 300; q++) {
    const box = { x: (rand() - 0.5) * 4000, y: (rand() - 0.5) * 4000, w: 80, h: 80 };
    const all = wouldStick(box, 'nothing');
    if (all) hits++;
    assert.equal(wouldStick(box, 'nothing', null, queryAround(box))?.id, all?.id);
  }
  assert.ok(hits > 20, 'the fixture must land on cards often');
});

test('a file that pins a note to the title card opens with it loose', () => {
  // A file's pin must not restore a relation measureStick() refuses.
  loadBoard({ title: 'T', items: [
    { id: 'n', type: 'note', x: 0, y: 0, w: 80, h: 80, meta: { text: 'n', stuckTo: TITLE_ID } },
  ] });
  ensureTitleCard();
  assert.equal(stuckTo(byId('n')), null);
});

// ---------------------------------------------------------------------------
// Anchoring, which a rider is not offered and cannot be given
// ---------------------------------------------------------------------------

test('a note stuck to a photo cannot be anchored', () => {
  // The drag path drops anchored items, so an anchored rider would be left
  // behind.
  const [pic] = addItems([photo({ x: 0, y: 0, w: 300, h: 300 })]);
  const [n] = addItems([note({ x: 0, y: 0, w: 80, h: 80 })]);
  assert.equal(stuckTo(byId(n.id))?.id, pic.id, 'the fixture must be a rider');

  setItemsLocked([n.id], true);
  assert.equal(isLocked(byId(n.id)), false, 'the rider took an anchor');
});

test('anchoring a photo and its own sticky anchors only the photo', () => {
  // state must refuse too: lockSelection() passes the whole selection.
  const [pic] = addItems([photo({ x: 0, y: 0, w: 300, h: 300 })]);
  const [n] = addItems([note({ x: 0, y: 0, w: 80, h: 80 })]);

  setItemsLocked([pic.id, n.id], true);
  assert.equal(isLocked(byId(pic.id)), true, 'the host should be anchored');
  assert.equal(isLocked(byId(n.id)), false, 'the rider should not be');
});

test('a note lying on bare board can be anchored like anything else', () => {
  // The exclusion is about being stuck, not being a note.
  const [n] = addItems([note({ x: 900, y: 900, w: 80, h: 80 })]);
  assert.equal(stuckTo(byId(n.id)), null, 'the fixture must not be a rider');

  setItemsLocked([n.id], true);
  assert.equal(isLocked(byId(n.id)), true);
});

test('a note stuck to itself does not freeze the board', { timeout: 5000 }, () => {
  // dragRoot() walks up the pile, so seedSticks() must reject `n -> n`.
  loadBoard({ title: 'T', items: [
    { id: 'n', type: 'note', x: 0, y: 0, w: 80, h: 80, meta: { text: 'n', stuckTo: 'n' } },
  ] });
  assert.equal(stuckTo(byId('n')), null, 'a note cannot be stuck to itself');
});

test('two notes stuck to each other do not freeze the board', { timeout: 5000 }, () => {
  loadBoard({ title: 'T', items: [
    { id: 'a', type: 'note', x: 0, y: 0, w: 80, h: 80, meta: { text: 'a', stuckTo: 'b' } },
    { id: 'b', type: 'note', x: 90, y: 0, w: 80, h: 80, meta: { text: 'b', stuckTo: 'a' } },
  ] });
  // Which one loses its pin does not matter.
  const pins = [stuckTo(byId('a')), stuckTo(byId('b'))];
  assert.ok(pins.some(p => p === null), 'the cycle was not broken anywhere');
});

test('a longer cycle is broken, and the honest pins below it survive', { timeout: 5000 }, () => {
  loadBoard({ title: 'T', items: [
    { id: 'pic', type: 'image', x: 0, y: 0, w: 300, h: 300 },
    { id: 'a', type: 'note', x: 0, y: 0, w: 80, h: 80, meta: { text: 'a', stuckTo: 'b' } },
    { id: 'b', type: 'note', x: 90, y: 0, w: 80, h: 80, meta: { text: 'b', stuckTo: 'c' } },
    { id: 'c', type: 'note', x: 180, y: 0, w: 80, h: 80, meta: { text: 'c', stuckTo: 'a' } },
    { id: 'd', type: 'note', x: 10, y: 10, w: 80, h: 80, meta: { text: 'd', stuckTo: 'pic' } },
  ] });
  assert.equal(stuckTo(byId('d'))?.id, 'pic', 'an unrelated pin is not collateral');
  const pins = ['a', 'b', 'c'].map(id => stuckTo(byId(id)));
  assert.equal(pins.filter(p => p === null).length, 1, 'exactly one link in the ring goes');
});
