// The Files tool's menu and what its rows make: a voice note's name and clock,
// and how a pasted picture is told from the one a copied card put there. The
// microphone and the clipboard are in tests-browser/files-menu.spec.js.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { fileEntries } from '../web/assets/js/ui/flyout.ts';
import { clock, voiceName } from '../web/assets/js/ui/voice-note.ts';
import { sameProbe } from '../web/assets/js/ui/copy-picture.ts';

test('with a mouse the menu is files and a voice note, with no camera', () => {
  const rows = fileEntries({}).filter(e => !e.hidden).map(e => e.label);
  assert.deepEqual(rows, ['Add files', 'Voice note']);
});

test('a voice note is named so that every system can save it', () => {
  assert.equal(voiceName(new Date(2026, 11, 28, 9, 5)), 'Voice note 28 Dec 09.05');
  assert.equal(clock(0), '0:00');
  assert.equal(clock(65_999), '1:05');
  assert.equal(clock(3_600_000), '60:00');
});

test('a picture re-encoded on its way through the clipboard is still the same one', () => {
  const at = (w, h, v) => ({ w, h, px: new Uint8ClampedArray(64).fill(v) });
  assert.ok(sameProbe(at(100, 50, 120), at(100, 50, 122)));
  assert.ok(!sameProbe(at(100, 50, 120), at(100, 50, 140)), 'other pixels');
  assert.ok(!sameProbe(at(100, 50, 120), at(101, 50, 120)), 'another size');
});
