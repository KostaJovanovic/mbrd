// cascadeFree: a card added with no pointer steps off any card centred there.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { cascadeFree, CASCADE_STEP } from '../web/assets/js/arrange/cascade.ts';

test('an empty spot is kept as asked', () => {
  assert.deepEqual(cascadeFree({ x: 5, y: 7 }, [{ x: 400, y: 400 }]), { x: 5, y: 7 });
});

test('a card centred on the spot moves one step up and right', () => {
  assert.deepEqual(cascadeFree({ x: 0, y: 0 }, [{ x: 0, y: 0 }]), { x: CASCADE_STEP.x, y: CASCADE_STEP.y });
});

test('a run of cards each lands on its own step', () => {
  const taken = [];
  const seen = new Set();
  for (let i = 0; i < 6; i++) {
    const s = cascadeFree({ x: 0, y: 0 }, taken);
    assert.equal(seen.has(`${s.x},${s.y}`), false);
    seen.add(`${s.x},${s.y}`);
    taken.push(s);
  }
});
