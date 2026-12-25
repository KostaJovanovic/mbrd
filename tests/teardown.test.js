// What a discarded or rebuilt card must release, and what culling must not
// touch. With no document here, it asserts on the source that each release hook
// exists and is called.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { JS, read, code } from './helpers.js';

const src = rel => code(read(join(JS, rel)));

test('discard() calls every release hook there is', () => {
  const items = src('canvas/items.ts');
  const body = items.slice(items.indexOf('function discard('), items.indexOf('function disposable('));
  for (const hook of ['releaseCardContent', 'releaseStills', 'releaseTransports', 'releaseModels']) {
    assert.ok(new RegExp(`${hook}\\(`).test(body),
      `discard() no longer reaches ${hook}()`);
  }
});

test('a card lets go of its contents before it leaves the document, never after', () => {
  // Chromium never frees an <img> whose src is removed after it was detached.
  const items = src('canvas/items.ts');
  const discard = items.slice(items.indexOf('function discard('), items.indexOf('export function releaseCardContent('));
  const release = discard.indexOf('releaseCardContent(el)');
  const remove = discard.indexOf('el.remove()');
  assert.ok(release >= 0 && remove >= 0, 'discard() no longer releases and removes the card');
  assert.ok(release < remove, 'discard() removes the card before releasing it again');
  const drawer = src('ui/drawer.ts');
  const drop = drawer.slice(drawer.indexOf('function drop('));
  assert.ok(drop.indexOf('releaseCardContent(') < drop.indexOf('replaceChildren('),
    'the drawer empties a slot before releasing what was in it');
});

test('a rebuild tears its old body down the way a discard does', () => {
  // An <img> dropped with its src keeps its decode until the next GC.
  const items = src('canvas/items.ts');
  const rebuild = items.slice(items.indexOf('function rebuild('));
  assert.match(rebuild.slice(0, 900), /releaseCardContent\(body\);/,
    'rebuild() is back to releasing only the players');
  assert.ok(!/^\s*releasePlayers\(body\);/m.test(rebuild.slice(0, 900)),
    'rebuild() still tears down by hand instead of through releaseCardContent()');
});

test('the drawer lets its cards go through the same door the board does', () => {
  // One exported function, not a copy that would miss the next hook.
  const items = src('canvas/items.ts');
  assert.match(items, /export function releaseCardContent\(/,
    'releaseCardContent() is private again - the drawer cannot reach it');
  const drawer = src('ui/drawer.ts');
  assert.match(drawer, /releaseCardContent\(/,
    'the drawer no longer hands its cards back through canvas/items.ts');
});

test('culling leaves a card that has been lifted out of the world layer alone', () => {
  // The note composer moves the live .item into #compose-mount; a sync must not
  // discard it.
  const items = src('canvas/items.ts');
  assert.match(items, /if \(el\.parentElement !== worldEl\) continue;/,
    'the detach pass no longer checks that the node is still in the world layer');
});

test('resetItems() clears the id latches as well as the node maps', () => {
  // A stale latch makes a rebuilt card miss its mark (the id looks unchanged).
  const items = src('canvas/items.ts');
  const reset = items.slice(items.indexOf('export function resetItems()'));
  for (const latch of ['lastHoverId', 'hoverGroup', 'worn.stick', 'worn.pick', 'worn.aim']) {
    assert.ok(reset.slice(0, 700).includes(latch), `resetItems() leaves ${latch} behind`);
  }
});

test('a route is owed again when any card moves, not only its own two ends', () => {
  // The seg cache is keyed on the pair's boxes, not the cards routed around.
  const web = src('canvas/web.ts');
  assert.match(web, /function fieldSig\(where: Map<string, Card>\): number/,
    'the obstacle-field signature is gone');
  assert.match(web, /if \(field !== lastField\) \{/,
    'build() no longer invalidates the stored routes when the field moves');
});

test('the mark cannot point at a line that is fading out', () => {
  // lastSeg keeps a fading connection, and deleting it would re-create it.
  const web = src('canvas/web.ts');
  const near = web.slice(web.indexOf('function nearestSeg('));
  assert.match(near.slice(0, 700), /if \(!settled\.has\(key\)\) continue;/,
    'nearestSeg() walks fading segments again');
});

test('release() takes the mark, the hover and the memoised lean with it', () => {
  const web = src('canvas/web.ts');
  const release = web.slice(web.indexOf('function release()'), web.indexOf('function reshape()'));
  assert.match(release, /activeMoved\?\.\(\);/,
    'release() drops the mark without telling ui/conn-chip.ts');
  assert.match(release, /hoveredKey = null;/, 'release() leaves the hover key standing');
  assert.match(release, /over-connection/, 'release() leaves the connection cursor on');
  assert.match(release, /leanDeg = null;/,
    'release() keeps a lean memoised from the previous board');
});

