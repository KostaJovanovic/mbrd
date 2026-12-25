// The fence offer after a rubber band: what it says, and how far the pointer may
// go before it leaves (ui/fence-prompt.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  fencePromptLabel, outOfReach, REACH,
} from '../web/assets/js/ui/fence-prompt.ts';

test('the offer counts what the band caught', () => {
  assert.equal(fencePromptLabel(5), 'Fence these 5');
  assert.equal(fencePromptLabel(2), 'Fence these 2');
});

test('one card is not "these 1"', () => {
  assert.equal(fencePromptLabel(1), 'Fence this one');
});

test('a band that caught nothing offers the region instead', () => {
  // An empty fence is filled later.
  assert.equal(fencePromptLabel(0), 'Fence this area');
});

const BOX = { left: 100, top: 100, right: 200, bottom: 140 };

test('anywhere on the button itself is in reach', () => {
  assert.equal(outOfReach(BOX, 150, 120, REACH), false);
  assert.equal(outOfReach(BOX, 100, 100, REACH), false);
  assert.equal(outOfReach(BOX, 200, 140, REACH), false);
});

test('reach is measured from the edge the pointer is nearest', () => {
  // The last pixel in reach is REACH past the edge.
  assert.equal(outOfReach(BOX, 200 + REACH, 120, REACH), false);
  assert.equal(outOfReach(BOX, 200 + REACH + 1, 120, REACH), true);
  assert.equal(outOfReach(BOX, 100 - REACH - 1, 120, REACH), true);
  assert.equal(outOfReach(BOX, 150, 140 + REACH + 1, REACH), true);
});

test('going diagonally out of a corner spends both axes', () => {
  // Past a corner, distance is from that corner.
  const d = REACH / Math.SQRT2;
  assert.equal(outOfReach(BOX, 200 + d - 1, 140 + d - 1, REACH), false);
  assert.equal(outOfReach(BOX, 200 + d + 1, 140 + d + 1, REACH), true);
});
