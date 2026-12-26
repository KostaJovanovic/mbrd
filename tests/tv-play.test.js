// The TV to play with: what the dial receives where, and the game's rules.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';

import { reception } from '../web/assets/js/ui/tv-play.ts';
import { BALL, BAT, COURT, isWon, moveBat, newGame, play } from '../web/assets/js/ui/tv-tennis.ts';

test('every station and hidden thing comes in clear, with static between them', () => {
  const found = new Map();
  for (let i = -3; i <= 43; i++) {
    const { spot, snow } = reception(i / 10);
    if (!snow) found.set(spot.name, spot);
  }
  assert.equal(found.size, 8);
  for (const { picture } of found.values()) {
    if (picture) for (const kind of ['avif', 'webp']) assert.ok(existsSync(new URL(`../web/assets/img/tv/${picture}.${kind}`, import.meta.url)), picture);
  }
  assert.equal(reception(1.5).snow, 1, 'nothing between 2 and 3');
  assert.equal(reception(0.32).snow, 1);
});

test('a bat that follows the ball never misses, and wins', () => {
  const g = newGame();
  for (let i = 0; i < 60 * 600 && !isWon(g); i++) {
    moveBat(g, g.y + BAT.h * 0.45);
    play(g, 1 / 60);
    assert.ok(g.y >= 0 && g.y <= COURT.h && g.x > -40 && g.x < COURT.w + 40);
  }
  assert.deepEqual([g.score.you, g.score.it], [9, 0]);
  for (let i = 0; i < 60 * 5; i++) play(g, 1 / 60);
  assert.equal(isWon(g), false, 'and a new game starts');
});

test('a slow frame cannot carry the ball through a bat', () => {
  const g = newGame();
  Object.assign(g, { wait: 0, x: COURT.w - BAT.inset - BAT.w - BALL, y: 100, vx: 380, vy: 0, you: 100 });
  play(g, 0.05);
  assert.ok(g.vx < 0);
});
