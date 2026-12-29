// Rules the five media players share. With no <audio> here, most of this checks
// the source; clock() and trackLength() run for real.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { WEB, JS, read, code } from './helpers.js';
import { nowPlaying, registerPlayer } from '../web/assets/js/canvas/audio.ts';
import { clearQueue, playTrack, queueNext, setQueue } from '../web/assets/js/canvas/playlist-queue.ts';
import { clock, trackLength } from '../web/assets/js/media/transport.ts';
import { putAsset } from '../web/assets/js/storage/assets.ts';

const src = rel => code(read(join(JS, rel)));
const sheet = name => read(join(WEB, 'assets', 'css', name)).replace(/\/\*[\s\S]*?\*\//g, '');

test('the clock never reads NaN', () => {
  // A duration is NaN until metadata arrives, and Math.max() passes NaN on.
  assert.equal(clock(Number.NaN), '0:00');
  assert.equal(clock(Number.POSITIVE_INFINITY), '0:00');
  assert.equal(clock(-5), '0:00');
  assert.equal(clock(0), '0:00');
  assert.equal(clock(61), '1:01');
  assert.equal(clock(599.9), '9:59');
});

test('the counted length wins over the engine guess', () => {
  // A bare .aac has no duration field, so the engine guesses from the first
  // frame; import/containers.ts counts the frames.
  assert.equal(trackLength({ duration: 439170 }, 5731.09), 5731.09);
  // No counted number: the engine's.
  assert.equal(trackLength({ duration: 300 }, undefined), 300);
  assert.equal(trackLength({ duration: 300 }, null), 300);
  assert.equal(trackLength({ duration: Number.NaN }, undefined), 0);
  // Neither, and the callers read the 0 as "not yet" and refuse to seek.
  assert.equal(trackLength({ duration: Number.NaN }, Number.NaN), 0);
  assert.equal(trackLength({ duration: Number.POSITIVE_INFINITY }, 0), 0);
});

test('no player reads a length off the element behind trackLength', () => {
  // Only the length is wrong there; currentTime and seeking are accurate.
  for (const rel of ['canvas/transport.ts', 'ui/nowplaying.ts', 'ui/playlist.ts']) {
    const s = src(rel);
    assert.match(s, /trackLength\(/, `${rel} no longer asks for the counted length`);
    assert.ok(!/\b(?:sound|s|el)\.duration\b/.test(s),
      `${rel} reads a length off the media element again`);
  }
});

test('every player reports a refused play instead of swallowing it', () => {
  // An empty catch makes blocked autoplay a button that silently does nothing.
  assert.match(src('media/transport.ts'), /export function reportPlayError/,
    'the shared reporter is gone');
  for (const rel of [
    'canvas/audio.ts', 'canvas/playlist-queue.ts', 'canvas/transport.ts',
    'ui/nowplaying.ts', 'ui/playlist.ts',
  ]) {
    const s = src(rel);
    assert.ok(!/\.play\(\)\.catch\(\(\) =>/.test(s),
      `${rel} swallows a refused play() again`);
    if (/\.play\(\)\.catch\(/.test(s)) {
      assert.match(s, /\.play\(\)\.catch\(reportPlayError\)/,
        `${rel} catches a refused play() with something other than the shared reporter`);
    }
  }
});

test('the now-playing bar rebinds when the element changes under one track', () => {
  // One track can play through two elements: the queue's <audio> while the card
  // is culled, then the card's own.
  const s = src('ui/nowplaying.ts');
  assert.match(s, /if \(current\.item === shown && current\.el === boundEl\) return;/,
    'show() compares only the item again');
  assert.match(s, /let boundEl: HTMLMediaElement \| null = null;/,
    'the bar no longer records which element it is driving');
  assert.match(s, /boundEl = null;/, 'teardown() leaves boundEl set');
});

/** An audio card with its own <audio>, as far as the queue looks at it. */
function track(id) {
  const item = { id, type: 'audio', meta: {}, asset: { hash: id.repeat(32) } };
  putAsset(item.asset.hash, new Blob([id]));
  const el = Object.assign(new EventTarget(), {
    src: 'blob:x', dataset: {}, paused: true, currentTime: 0, error: null,
    async play() { this.paused = false; this.dispatchEvent(new Event('play')); },
    pause() { this.paused = true; },
  });
  registerPlayer(el, item);
  return { item, el };
}

test('a card plays after the Timeline has given the board new items', t => {
  t.after(clearQueue);
  const [a, b] = [track('a1'), track('b1')];
  setQueue([a.item, b.item].map(it => ({ ...it })));
  playTrack(b.item, 'board');
  assert.equal(b.el.paused, false);
  assert.equal(nowPlaying().el, b.el);
});

test('Next steps over a card that failed as it was built', t => {
  t.after(clearQueue);
  const [a, b, c] = [track('a2'), track('b2'), track('c2')];
  b.el.error = { code: 4 };
  setQueue([a.item, b.item, c.item]);
  playTrack(a.item);
  queueNext();
  assert.deepEqual([a, b, c].map(x => x.el.paused), [true, true, false]);
  // The last one failing too, the one before does not go on sounding.
  c.el.error = { code: 4 };
  playTrack(a.item);
  queueNext();
  assert.deepEqual([a, b, c].map(x => x.el.paused), [true, true, true]);
});

test('a frozen GIF gives its blob back when the card is discarded', () => {
  // A blob URL outlives its node until revoked.
  assert.match(src('canvas/stills.ts'), /export function releaseStills\(el: Element\)/,
    'releaseStills() is gone');
  assert.match(src('canvas/stills.ts'), /URL\.revokeObjectURL\(twin\._stillUrl\)/,
    'releaseStills() no longer revokes anything');
  assert.match(src('canvas/items.ts'), /releaseStills\(el\);/,
    'discard() stopped releasing frozen frames');
});

test('a discarded audio card stops listening to the selection', () => {
  // Waiting for the handler to unsubscribe leaves a closure per culled card.
  assert.match(src('canvas/transport.ts'), /export function releaseTransports\(el: Element\)/,
    'releaseTransports() is gone');
  assert.match(src('canvas/items.ts'), /releaseTransports\(el\);/,
    'discard() stopped unsubscribing transports');
});

test('the marker and font menus restyle what was selected when they opened', () => {
  // ui/menu.ts hands focus back before running the row's action, so the
  // selection is read before the menu opens.
  const s = src('canvas/notes.ts');
  assert.match(s, /setWash\(wash: NoteWash \| null, at: Grab \| null\): void;/,
    'setWash() no longer takes the selection it is to mark');
  assert.equal((s.match(/const at = api\.grab\(\);/g) || []).length, 2,
    'the marker and font buttons no longer read the selection before opening their menus');
});

test('the note colour no longer collides with the whimsy multiplier', () => {
  // --wash is a number in tokens.css, settable by a .mbrd; the note colour is
  // --note-wash.
  const cards = sheet('cards.css');
  assert.match(cards, /\[data-wash="amber"\]\s*\{ --note-wash:/,
    'cards.css is back to defining --wash as a colour');
  assert.ok(!/--wash:/.test(cards), 'cards.css still declares --wash somewhere');

  for (const name of ['cards.css', 'timeline.css']) {
    assert.ok(!/var\(--wash[,)]/.test(sheet(name)),
      `${name} reads --wash as a colour again - it is a number`);
  }
  // The multiplier keeps its consumer.
  assert.match(sheet('base.css'), /calc\(3% \* var\(--wash\)\)/,
    'the whimsy ornament multiplier lost its one consumer');
});
