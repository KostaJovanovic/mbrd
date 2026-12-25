// The hidden game's sounds (ui/clean/sound.ts), against a stand-in for Web
// Audio: when it makes a sound, and when it must not. The module keeps one
// context for the life of the page, so the tests run in order over one.

import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

import { cue, sustain } from '../web/assets/js/ui/clean/sound.ts';

const param = () => ({
  value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {},
  linearRampToValueAtTime() {}, cancelScheduledValues() {},
});
const node = (extra = {}) => ({ connect: to => to, disconnect() {}, start() { starts++; }, stop() {}, ...extra });

let starts = 0;
let limiters = 0;
let contexts = 0;
/** The one context, and what resume() waits for before the context runs. */
let context;
let unlock = Promise.resolve();
let reduced = false;
let clock = 0;

class StubContext {
  constructor() { contexts++; context = this; }
  state = 'running';
  currentTime = 0;
  sampleRate = 8000;
  destination = node();
  createGain() { return node({ gain: param() }); }
  createOscillator() { return node({ frequency: param(), detune: param() }); }
  createBufferSource() { return node(); }
  createBiquadFilter() { return node({ frequency: param(), Q: param() }); }
  createDelay() { return node({ delayTime: param() }); }
  createDynamicsCompressor() {
    limiters++;
    return node({ threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() });
  }
  createBuffer(_channels, length, rate) {
    return { duration: length / rate, getChannelData: () => new Float32Array(length) };
  }
  async suspend() { this.state = 'suspended'; }
  async resume() { await unlock; this.state = 'running'; }
}

mock.timers.enable({ apis: ['setTimeout'] });
globalThis.window = globalThis;
globalThis.AudioContext = StubContext;
globalThis.matchMedia = () => ({ matches: reduced });
Object.defineProperty(globalThis, 'performance', { configurable: true, value: { now: () => clock } });

/** Let every promise already settled run its callbacks. */
const settle = () => new Promise(resolve => setImmediate(resolve));

test('reduced motion is silent, and builds nothing', () => {
  reduced = true;
  cue('done');
  assert.equal(sustain({ filterType: 'lowpass', filterFrequency: 170, filterQ: 0.8, gain: 0.07 }), null);
  assert.equal(contexts, 0);
  reduced = false;
});

test('every cue renders through one context and one limiter', () => {
  for (const name of ['pick', 'tap', 'say', 'rise', 'done', 'arrive', 'sweep']) {
    const before = starts;
    cue(name);
    assert.ok(starts > before, `${name} made no sound`);
  }
  assert.equal(contexts, 1);
  assert.equal(limiters, 1);
});

test('the context sleeps after a quiet spell, and a cue wakes it', async () => {
  mock.timers.tick(6000);
  assert.equal(context.state, 'suspended');
  const before = starts;
  cue('tap');
  await settle();
  assert.ok(starts > before, 'a context that woke at once stayed silent');
});

test('a cue whose context wakes late is dropped', async () => {
  mock.timers.tick(6000);
  let open;
  unlock = new Promise(resolve => { open = resolve; });
  const before = starts;
  cue('done');
  clock += 10_000;
  open();
  await settle();
  assert.equal(context.state, 'running');
  assert.equal(starts, before, 'a sound arrived ten seconds after what caused it');
});

test('a sustain keeps the context awake until it stops', () => {
  const hiss = sustain({ filterType: 'bandpass', filterFrequency: 1200, filterQ: 0.5, gain: 0.3 });
  cue('tap');
  mock.timers.tick(60_000);
  assert.equal(context.state, 'running', 'the hiss was cut off by the idle timer');
  hiss.stop();
  mock.timers.tick(6000);
  mock.timers.tick(6000);
  assert.equal(context.state, 'suspended', 'nothing playing, and the context is still awake');
});

test('a hiss starts from silence where a cancel resets the gain, as in Firefox', () => {
  const real = context.createGain;
  const from = [];
  context.createGain = () => node({ gain: {
    ...param(),
    cancelScheduledValues() { this.value = 1; },
    setValueAtTime(value) { from.push(value); },
  } });
  const hiss = sustain({ filterType: 'bandpass', filterFrequency: 1200, filterQ: 0.5, gain: 0.3 });
  context.createGain = real;
  hiss.level(1);
  hiss.stop();
  assert.equal(from[0], 0, 'the first moment of the hiss is at full gain');
});
