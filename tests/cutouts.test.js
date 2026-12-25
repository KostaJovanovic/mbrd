// The box of one's own cut-outs (storage/cutouts.ts): what is put in stays, in
// order and by group, a delete can be undone, two changes at once both land, and
// a picture nothing names is dropped only at the next start.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { memoryStore } from './helpers.js';
import { setStoreBackend } from '../web/assets/js/storage/idb.ts';

const blob = text => new Blob([text], { type: 'image/webp' });
const cut = (text, more = {}) => ({ blob: blob(text), small: blob(`small ${text}`), ...more });

/** The module as a page that has just started has it, over a store that may have been written to before. */
let starts = 0;
async function start(store = memoryStore()) {
  setStoreBackend(store);
  return { store, box: await import(`../web/assets/js/storage/cutouts.ts?${++starts}`) };
}
const ids = async box => (await box.loadCutouts()).list.map(c => c.id);

test('cut-outs are kept newest first, each once, and read back after a restart', async () => {
  const { store, box } = await start();
  const a = await box.addCutout(cut('a', { flip: true, photo: { blob: blob('photo'), x: 4, y: 6 } }));
  const b = await box.addCutout(cut('b'));
  assert.equal(await box.addCutout(cut('a')), a);
  const { box: later } = await start(store);
  const { list } = await later.loadCutouts();
  assert.deepEqual(list.map(c => c.id), [b, a]);
  assert.equal(list[1].flip, true);
  assert.equal(await (await later.cutoutPicture(list[1].photo.id)).text(), 'photo');
  assert.deepEqual(await Promise.all((await later.cutoutSmalls([b, a])).map(s => s.text())), ['small b', 'small a']);
  assert.ok([...store.stores.get('kv').keys()].every(key => key === key.toLowerCase()), 'the apps keep each key in a file');
});

test('several changes at once all land', async () => {
  const { box } = await start();
  const made = await Promise.all(['a', 'b', 'c', 'd'].map(text => box.addCutout(cut(text))));
  assert.deepEqual((await ids(box)).sort(), made.sort());
});

test('deleted ones come back where they were, and what came since stays', async () => {
  const { box } = await start();
  const [a, b, c] = [await box.addCutout(cut('a')), await box.addCutout(cut('b')), await box.addCutout(cut('c'))];
  const undo = await box.removeCutouts([c, a]);
  assert.deepEqual(await ids(box), [b]);
  assert.deepEqual(box.cutoutsNow().gone.sort(), [a, c].sort(), 'so a board that still has one does not bring it back');
  const d = await box.addCutout(cut('d'));
  await undo();
  assert.deepEqual(await ids(box), [d, c, b, a]);
  assert.deepEqual(box.cutoutsNow().gone, []);
});

test('the pictures of a deleted one go at the next start, and not before', async () => {
  const { store, box } = await start();
  const a = await box.addCutout(cut('a', { photo: { blob: blob('photo'), x: 0, y: 0 } })), b = await box.addCutout(cut('b'));
  await box.removeCutouts([a]);
  assert.ok(await box.cutoutPicture(a));
  store.stores.get('kv').set('session', 'the board');
  const { box: later } = await start(store);
  await later.loadCutouts();
  assert.deepEqual([...store.stores.get('kv').keys()].sort(), ['cutouts', `cutout-${b}`, `cutout-${b}-small`, 'session'].sort());
});

test('a list that cannot be read costs no picture', async () => {
  const { store, box } = await start();
  const a = await box.addCutout(cut('a'));
  store.stores.get('kv').set('cutouts', 'broken');
  const { box: later } = await start(store);
  assert.deepEqual(await ids(later), []);
  assert.ok(await later.cutoutPicture(a));
});

test('one put right takes the old one\'s place, group and photo', async () => {
  const { box } = await start();
  const group = await box.addCutGroup('Leaves');
  const a = await box.addCutout(cut('a', { photo: { blob: blob('photo'), x: 1, y: 2 } }), group), b = await box.addCutout(cut('b'));
  const { photo } = box.cutoutsNow().list[1];
  const now = await box.replaceCutout(a, { blob: blob('a2'), small: blob('s'), x: 8, y: 9 });
  assert.deepEqual(box.cutoutsNow().list, [{ id: b }, { id: now, group, photo: { id: photo.id, x: 8, y: 9 } }]);
  // One with no photo has itself, as it was, for one.
  const b2 = await box.replaceCutout(b, { blob: blob('b2'), small: blob('s'), x: 3, y: 0 });
  assert.deepEqual(box.cutoutsNow().list[0], { id: b2, photo: { id: b, x: 3, y: 0 } });
  assert.equal(await box.replaceCutout('f'.repeat(64), { blob: blob('x'), small: blob('s'), x: 0, y: 0 }), null);
});

test('a group is one name, and goes without its cut-outs', async () => {
  const { box } = await start();
  const [a, b] = [await box.addCutout(cut('a')), await box.addCutout(cut('b'))];
  const leaves = await box.addCutGroup(' Leaves '), trip = await box.addCutGroup('Trip');
  assert.equal(await box.addCutGroup('Leaves'), leaves);
  assert.equal(await box.addCutGroup('  '), null);
  await box.groupCutouts([a, b], leaves);
  await box.groupCutouts([b], trip);
  await box.renameCutGroup(trip, 'Sea');
  const of = () => box.cutoutsNow().list.map(c => c.group);
  assert.deepEqual([box.cutoutsNow().groups.map(g => g.name), of()], [['Leaves', 'Sea'], [trip, leaves]]);
  await box.removeCutGroup(leaves);
  assert.deepEqual([box.cutoutsNow().groups.map(g => g.name), of()], [['Sea'], [trip, undefined]]);
  await box.groupCutouts([b], null);
  assert.deepEqual(of(), [undefined, undefined]);
});
