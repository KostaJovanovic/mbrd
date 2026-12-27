// The spring the export box grows on (ui/export-options.ts): it starts and lands
// exactly, and swings past its size by more the softer the Whimsy level.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { SPRINGS, springAt } from '../web/assets/js/ui/export-options.ts';

const most = level => {
  const [calm, swing] = SPRINGS[level];
  return Math.max(...Array.from({ length: 101 }, (_, i) => springAt(i / 100, calm, swing)));
};

test('the box starts at its small size and lands on its big one', () => {
  for (const [calm, swing] of Object.values(SPRINGS)) {
    assert.equal(springAt(0, calm, swing), 0);
    assert.equal(springAt(1, calm, swing), 1);
  }
});

test('Softish swings the furthest past, Middle a little, Harsh not at all', () => {
  assert.ok(most(0) > 1.25, `Softish reached ${most(0)}`);
  assert.ok(most(1) > 1.05 && most(1) < most(0), `Middle reached ${most(1)}`);
  assert.equal(most(2), 1);
});
