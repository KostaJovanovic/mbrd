// The board's one small picture (canvas/miniature.ts): how large it is drawn, and
// when it may stand in for the cards. What it looks like is checked on a phone.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { miniScale, pictureWins } from '../web/assets/js/canvas/miniature.ts';

const DPR = 2.8125, SCREEN = 1080 * 2340;

test('a large board is drawn small enough to fit in memory', () => {
  const s = miniScale(5000, 5600, SCREEN, DPR);
  assert.ok(s > 0.2 && s < 0.3, String(s));
  assert.ok(5000 * 5600 * (s * DPR) ** 2 <= SCREEN * 6 + 1);
});

test('a small board stops at half size, and a vast one has no picture', () => {
  assert.equal(miniScale(600, 400, SCREEN, DPR), 0.5);
  assert.equal(miniScale(0, 0, SCREEN, DPR), 0.5);
  assert.equal(miniScale(60000, 60000, SCREEN, DPR), 0);
});

test('a pan keeps the cards while the picture would be seen to be soft', () => {
  assert.equal(pictureWins(0.5, 0.5, 0.25, false), false);
  assert.equal(pictureWins(0.3, 0.3, 0.25, false), true);
  assert.equal(pictureWins(0.1, 0.1, 0.25, false), true);
});

test('a zoom out takes the picture sooner, and a zoom in once the cards are the softer', () => {
  assert.equal(pictureWins(0.5, 1, 0.25, true), true);
  assert.equal(pictureWins(0.9, 1, 0.25, true), false);
  assert.equal(pictureWins(0.5, 0.12, 0.25, false), true);
});
