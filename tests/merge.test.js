// planMerge(), folding one board into another. A merge failure is silent, so
// these are mostly about references surviving a rename.

import { test } from 'node:test';
import assert from 'node:assert/strict';

const { planMerge } = await import('../web/assets/js/merge.ts');
const { makeItem } = await import('../web/assets/js/board-model.ts');

/** An incoming board, with only the four fields planMerge() reads. */
const incoming = (items, extra = {}) => ({
  items: items.map(makeItem),
  connections: [],
  audioOrder: [],
  tour: [],
  ...extra,
});

/** One tour stop per card, in normalizeBoard()'s shape. */
const tourOf = (...ids) => ids.map(id => ({ cards: [id] }));

/** A host card at a known spot, so placement can be asserted against it. */
const host = (id, x = 0, y = 0) => makeItem({ id, type: 'note', x, y, w: 100, h: 100 });

test('ids that do not collide are left exactly alone', () => {
  const plan = planMerge(incoming([{ id: 'a', type: 'note' }]), ['x', 'y']);
  assert.equal(plan.items[0].id, 'a');
});

test('a colliding id is renamed, and every reference to it follows', () => {
  const plan = planMerge(incoming(
    [
      { id: 'photo', type: 'image', w: 200, h: 200 },
      { id: 'note', type: 'note', meta: { stuckTo: 'photo' } },
    ],
    { connections: [['photo', 'note']], tour: tourOf('photo'), audioOrder: ['photo'] },
  ), ['photo']);

  const [photo, note] = plan.items;
  assert.notEqual(photo.id, 'photo', 'the collision is renamed');
  assert.equal(note.id, 'note', 'a name nobody else holds is kept');
  // All four references follow the new id.
  assert.equal(note.meta.stuckTo, photo.id);
  assert.deepEqual(plan.connections, [[photo.id, note.id]]);
  assert.deepEqual(plan.tour, [{ cards: [photo.id] }]);
  assert.deepEqual(plan.audioOrder, [photo.id]);
});

test('a fence membership survives the rename too', () => {
  const plan = planMerge(incoming([
    { id: 'fence', type: 'fence', w: 400, h: 400 },
    { id: 'card', type: 'note', meta: { fence: 'fence' } },
  ]), ['fence']);
  const [fence, card] = plan.items;
  assert.notEqual(fence.id, 'fence');
  assert.equal(card.meta.fence, fence.id);
});

test('a reference to something the file does not carry is dropped, not kept', () => {
  // Keeping it would pin the arrival to a host card that shares the id.
  const plan = planMerge(incoming(
    [{ id: 'note', type: 'note', meta: { stuckTo: 'someone-elses-card' } }],
    { connections: [['note', 'someone-elses-card']], tour: tourOf('someone-elses-card') },
  ), ['someone-elses-card']);

  assert.equal('stuckTo' in plan.items[0].meta, false, 'the dangling pin is dropped');
  assert.deepEqual(plan.connections, [], 'a pair with only one end here is not carried');
  assert.deepEqual(plan.tour, [], 'nor a stop naming a card that did not arrive');
});

test('connection meta rides along with a remapped pair', () => {
  const plan = planMerge(incoming(
    [{ id: 'a', type: 'note' }, { id: 'b', type: 'note' }],
    { connections: [['a', 'b', { label: 'because', color: 'accent' }]] },
  ), ['a', 'b']);
  const [a, b] = plan.items;
  assert.deepEqual(plan.connections, [[a.id, b.id, { label: 'because', color: 'accent' }]]);
});

test('a note stuck to itself is not made into a new kind of nonsense', () => {
  // It stays self-referential; sticky.ts treats that as loose.
  const plan = planMerge(incoming([
    { id: 'n', type: 'note', meta: { stuckTo: 'n' } },
  ]), ['n']);
  assert.equal(plan.items[0].meta.stuckTo, plan.items[0].id);
});

test('the arriving block keeps its own shape and lands beside the host', () => {
  const board = [host('h', 0, 0)];
  const plan = planMerge(incoming([
    { id: 'a', type: 'note', x: 0, y: 0, w: 100, h: 100 },
    { id: 'b', type: 'note', x: 300, y: 0, w: 100, h: 100 },
  ]), ['h'], board);

  const [a, b] = plan.items;
  // The gap stays as it was in the file.
  assert.equal(b.x - a.x, 300, 'the block is translated, never re-laid-out');
  assert.equal(a.y, b.y);
  // Clear of the host card, which sits at x = 0 with a half-width of 50.
  assert.ok(a.x - 50 > 50, `the block starts clear of the host (a.x = ${a.x})`);
});

test('merging into an empty board leaves the arrivals where their file put them', () => {
  const plan = planMerge(incoming([
    { id: 'a', type: 'note', x: 700, y: -400, w: 100, h: 100 },
  ]), []);
  assert.equal(plan.items[0].x, 700);
  assert.equal(plan.items[0].y, -400);
});

test('the bin counts as taken, so a restore cannot collide later', () => {
  // A restored card comes back with its old id.
  const plan = planMerge(incoming([{ id: 'binned', type: 'note' }]), ['binned']);
  assert.notEqual(plan.items[0].id, 'binned');
});

test('content hashes are not ids and are never remapped', () => {
  // meta.cover names bytes, which boards may share.
  const hash = 'a'.repeat(64);
  const plan = planMerge(incoming([
    { id: 'track', type: 'audio', meta: { cover: hash } },
  ]), ['track']);
  assert.notEqual(plan.items[0].id, 'track', 'the id did collide');
  assert.equal(plan.items[0].meta.cover, hash, 'and the hash is untouched');
});

test('a dangling reference does not latch onto a card the rename just created', () => {
  // `a~2` names nothing in the file, but dedupeIds() renames image `a` to it:
  // references must resolve against the file's own ids.
  const plan = planMerge(incoming([
    { id: 'a', type: 'image', w: 200, h: 200 },
    { id: 'note', type: 'note', meta: { stuckTo: 'a~2' } },
  ]), ['a']);

  const [photo, note] = plan.items;
  assert.equal(photo.id, 'a~2', 'the fixture depends on this being the rename');
  assert.equal(note.meta.stuckTo, undefined,
    'a reference the file never resolved must not resolve here');
});

test('a dangling fence, connection, tour stop and track are dropped the same way', () => {
  const plan = planMerge(incoming(
    [
      { id: 'a', type: 'image', w: 200, h: 200 },
      { id: 'note', type: 'note', meta: { fence: 'a~2' } },
    ],
    { connections: [['a~2', 'note']], tour: tourOf('a~2'), audioOrder: ['a~2'] },
  ), ['a']);

  const note = plan.items.find(i => i.id === 'note');
  assert.equal(note.meta.fence, undefined);
  assert.deepEqual(plan.connections, []);
  assert.deepEqual(plan.tour, []);
  assert.deepEqual(plan.audioOrder, []);
});

test('the incoming title card and hints stay behind: the host has its own', () => {
  const plan = planMerge(incoming([
    { id: '__title__', type: 'title', w: 256, h: 171 },
    { id: 'hint', type: 'ghost', w: 200, h: 100 },
    { id: 'a', type: 'note' },
  ], { connections: [['__title__', 'a']], tour: tourOf('__title__', 'a') }), ['__title__']);
  assert.deepEqual(plan.items.map(i => i.id), ['a']);
  assert.deepEqual(plan.connections, []);
  assert.deepEqual(plan.tour, tourOf('a'));
});
