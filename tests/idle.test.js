// The furniture fades when nothing happens (ui/idle.ts), and a touch inside
// YouTube's or Spotify's frame never reaches the page.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { setNowPlaying } from '../web/assets/js/canvas/audio.ts';
import { initIdle } from '../web/assets/js/ui/idle.ts';

test('a player in a frame wakes the faded bars, and a clip going on does not', t => {
  const classes = new Set();
  let at = 0, check = null;
  class HTMLMediaElement extends EventTarget {}
  const fakes = {
    HTMLMediaElement,
    addEventListener() {},
    document: { documentElement: { classList: { add: c => classes.add(c), remove: c => classes.delete(c) } } },
    setTimeout: fn => { check = fn; return 1; },
  };
  const was = {};
  for (const name in fakes) {
    was[name] = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value: fakes[name], configurable: true });
  }
  t.mock.method(performance, 'now', () => at);
  t.after(() => {
    setNowPlaying(null);
    for (const name in was) if (was[name]) Object.defineProperty(globalThis, name, was[name]); else delete globalThis[name];
  });
  const idle = () => classes.has('is-idle');
  const wait = () => { at += 15_000; check(); };

  initIdle(null);
  wait();
  assert.ok(idle());
  const tube = new EventTarget();
  setNowPlaying({ el: tube, item: { id: 'tube' } });
  assert.ok(!idle(), 'it starts with its bar on screen');
  wait();
  assert.ok(idle(), 'and playing on is not activity');
  tube.dispatchEvent(new Event('pause'));
  assert.ok(!idle());
  wait();
  setNowPlaying({ el: new HTMLMediaElement(), item: { id: 'song' } });
  assert.ok(idle(), 'the next song of a list wakes nothing');
});
