// Which downloaded cut-out model a machine gets (desktop/native/matte-models.ts),
// and what canvas/matte.ts makes of a model's answer.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BEN2, LITE, FINE_SIDE, pickModel } from '../desktop/native/matte-models.ts';
import { hasSubject, spread } from '../web/assets/js/canvas/matte.ts';

const pc = { platform: 'win32', vendors: [0x8086, 0x10de], ram: 16e9, cardFailed: false };

test('the graphics card gets BEN2, and everything else the one a processor can run', () => {
  assert.equal(pickModel(pc), BEN2);
  assert.equal(pickModel({ ...pc, cardFailed: true }), LITE);
  assert.equal(pickModel({ ...pc, vendors: [0x8086] }), LITE);
  assert.equal(pickModel({ ...pc, platform: 'darwin' }), LITE);
  assert.equal(pickModel({ ...pc, vendors: [], ram: 4e9 }), null, 'too little memory for it');
});

test('a model is pinned to a revision and a digest', () => {
  for (const m of [BEN2, LITE]) {
    assert.match(m.url, /^https:\/\/huggingface\.co\/onnx-community\/[\w-]+\/resolve\/[0-9a-f]{40}\//);
    assert.match(m.digest, /^sha256:[0-9a-f]{64}$/);
  }
});

test('a map sure of nothing has no subject', () => {
  const map = new Float32Array(FINE_SIDE * FINE_SIDE).fill(0.1);
  assert.equal(hasSubject(map), false);
  map.fill(0.9, 0, map.length / 100);
  assert.equal(hasSubject(map), true);
});

test('the small model is spread over its own range, and a flat map keeps the picture', () => {
  const map = Float32Array.of(0.25, 0.5, 0.75);
  spread(map);
  assert.deepEqual([...map], [0, 0.5, 1]);
  const flat = Float32Array.of(0.3, 0.3);
  spread(flat);
  assert.deepEqual([...flat], [1, 1]);
});
