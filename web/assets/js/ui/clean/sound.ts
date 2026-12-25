// The hidden game's sounds: short cues, and a hiss that lasts as long as a tool
// is working. Synthesised, so there is no file to load. Recipes and renderer are
// from Cuelume (MIT, v0.2.2, Copyright (c) 2026 Daniel Belyi). Silent with no Web
// Audio and under reduced motion. The music is clean.ts's own.

import { reducedMotion } from '../../util.ts';

type BaseLayer = {
  /** Seconds after the cue that the layer starts, and its envelope. */
  offset?: number,
  attack: number,
  decay: number,
  peak: number,
};

type ToneLayer = BaseLayer & {
  kind: 'tone',
  waveform: OscillatorType,
  frequency: number,
  /** The pitch slides to this over `glideTime`. */
  glideTo?: number,
  glideTime?: number,
};

type NoiseLayer = BaseLayer & {
  kind: 'noise',
  filterType: BiquadFilterType,
  filterFrequency: number,
  filterQ: number,
};

type Shimmer = { delay: number, feedback: number, wet: number, lowpass: number };

/** `gain` levels the recipes, so that none is much louder to the ear than another. */
type SoundRecipe = { gain: number, layers: (ToneLayer | NoiseLayer)[], shimmer?: Shimmer };

const RECIPES = {
  /** Something picked up or put down. */
  pick: {
    gain: 1.0587,
    layers: [
      { kind: 'noise', filterType: 'bandpass', filterFrequency: 2200, filterQ: 1.6, attack: 0.001, decay: 0.016, peak: 0.12 },
      { kind: 'noise', filterType: 'bandpass', filterFrequency: 3800, filterQ: 1.6, offset: 0.024, attack: 0.001, decay: 0.02, peak: 0.1 },
    ],
  },
  tap: {
    gain: 0.9422,
    layers: [
      { kind: 'noise', filterType: 'bandpass', filterFrequency: 5400, filterQ: 1.8, attack: 0.001, decay: 0.018, peak: 0.14 },
      { kind: 'tone', waveform: 'sine', frequency: 2600, attack: 0.001, decay: 0.012, peak: 0.018 },
    ],
  },
  /** One letter of a typed line. Dull, because it comes fifteen times a second. */
  say: {
    gain: 1.2649,
    layers: [
      { kind: 'noise', filterType: 'bandpass', filterFrequency: 1700, filterQ: 1.4, attack: 0.001, decay: 0.02, peak: 0.13 },
    ],
  },
  rise: {
    gain: 0.1581,
    layers: [
      { kind: 'tone', waveform: 'sine', frequency: 1046.5, attack: 0.006, decay: 0.22, peak: 0.09 },
      { kind: 'tone', waveform: 'sine', frequency: 1568, offset: 0.09, attack: 0.006, decay: 0.26, peak: 0.08 },
    ],
    shimmer: { delay: 0.12, feedback: 0.25, wet: 0.18, lowpass: 4000 },
  },
  done: {
    gain: 0.1914,
    layers: [
      { kind: 'tone', waveform: 'sine', frequency: 880, attack: 0.004, decay: 0.09, peak: 0.06 },
      { kind: 'tone', waveform: 'sine', frequency: 1108.73, offset: 0.06, attack: 0.004, decay: 0.1, peak: 0.06 },
      { kind: 'tone', waveform: 'sine', frequency: 1318.51, offset: 0.12, attack: 0.004, decay: 0.18, peak: 0.07 },
    ],
    shimmer: { delay: 0.1, feedback: 0.22, wet: 0.16, lowpass: 4500 },
  },
  arrive: {
    gain: 0.2521,
    layers: [
      { kind: 'noise', filterType: 'lowpass', filterFrequency: 900, filterQ: 0.8, attack: 0.05, decay: 0.24, peak: 0.035 },
      { kind: 'tone', waveform: 'sine', frequency: 220, glideTo: 440, glideTime: 0.32, attack: 0.04, decay: 0.34, peak: 0.055 },
      { kind: 'tone', waveform: 'sine', frequency: 659.25, offset: 0.12, attack: 0.045, decay: 0.32, peak: 0.04 },
      { kind: 'tone', waveform: 'sine', frequency: 987.77, offset: 0.19, attack: 0.045, decay: 0.34, peak: 0.032 },
    ],
    shimmer: { delay: 0.16, feedback: 0.28, wet: 0.18, lowpass: 3200 },
  },
  sweep: {
    gain: 0.2539,
    layers: [
      { kind: 'noise', filterType: 'bandpass', filterFrequency: 3600, filterQ: 1.8, attack: 0.001, decay: 0.02, peak: 0.11 },
      { kind: 'tone', waveform: 'triangle', frequency: 330, glideTo: 660, glideTime: 0.12, offset: 0.012, attack: 0.004, decay: 0.16, peak: 0.055 },
      { kind: 'tone', waveform: 'sine', frequency: 990, offset: 0.13, attack: 0.004, decay: 0.22, peak: 0.06 },
    ],
    shimmer: { delay: 0.1, feedback: 0.16, wet: 0.1, lowpass: 4200 },
  },
} satisfies Record<string, SoundRecipe>;

type Cue = keyof typeof RECIPES;

/** The level of everything here, under the music. */
const LEVEL = 0.3;
/** The recipes are written low, to leave the limiter room for several at once. */
const OUTPUT_GAIN = 4;
/** Added to a source's life, so its fade is never cut. */
const TAIL = 0.05;

let shared: { context: AudioContext, output: GainNode, noise: AudioBuffer } | null = null;

function audio() {
  if (shared) return shared;
  if (typeof AudioContext !== 'function') return null;
  try {
    const context = new AudioContext();
    const output = context.createGain();
    output.gain.value = OUTPUT_GAIN;
    // Only a net under many sounds at once: no knee, and out of the way again
    // before the next one.
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -2;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.001;
    limiter.release.value = 0.02;
    output.connect(limiter).connect(context.destination);
    const noise = context.createBuffer(1, 2 * context.sampleRate, context.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = 2 * Math.random() - 1;
    // On an iPhone: mix with music from another app rather than stop it.
    if (navigator.audioSession) navigator.audioSession.type = 'ambient';
    shared = { context, output, noise };
  } catch {
    return null;
  }
  return shared;
}

/** How long after the last cue the context sleeps: awake, it holds an audio thread. */
const IDLE_MS = 5000;
let idleTimer = 0;
/** Sustains running. None may lose its context to the idle timer. */
let sustaining = 0;

function sleepLater(context: AudioContext) {
  clearTimeout(idleTimer);
  idleTimer = window.setTimeout(() => {
    if (!sustaining && context.state === 'running') void context.suspend().catch(() => {});
  }, IDLE_MS);
}

/** Run `then` once the context runs. A browser may hold a resume until the next
 *  press, or for good, so `then` is told how long it waited. */
function whenAwake(context: AudioContext, then: (waitedMs: number) => void) {
  if (context.state === 'running') { then(0); return; }
  const asked = performance.now();
  context.resume().then(() => then(performance.now() - asked), () => {});
}

/** The smallest gap at which two sounds are heard as two, and the most a cue is
 *  put off to keep it. */
const MIN_SPACING = 0.012;
const MAX_LOOKAHEAD = 0.08;
let nextFree = 0;

function play({ context, output, noise }: NonNullable<typeof shared>, recipe: SoundRecipe, volume: number, detune: number) {
  const now = context.currentTime;
  const start = Math.max(now, Math.min(nextFree, now + MAX_LOOKAHEAD));
  nextFree = start + MIN_SPACING;
  const master = context.createGain();
  master.gain.value = recipe.gain * LEVEL * volume;
  master.connect(output);

  let end = start;
  for (const layer of recipe.layers) {
    const at = start + (layer.offset ?? 0);
    const stop = at + layer.attack + layer.decay + TAIL;
    end = Math.max(end, stop);
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(layer.peak, at + layer.attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + layer.attack + layer.decay);
    gain.connect(master);
    if (layer.kind === 'tone') {
      const tone = context.createOscillator();
      tone.type = layer.waveform;
      tone.detune.value = detune;
      tone.frequency.setValueAtTime(layer.frequency, at);
      if (layer.glideTo) tone.frequency.exponentialRampToValueAtTime(layer.glideTo, at + (layer.glideTime ?? layer.attack + layer.decay));
      tone.connect(gain);
      tone.start(at);
      tone.stop(stop);
    } else {
      const source = context.createBufferSource();
      source.buffer = noise;
      const filter = context.createBiquadFilter();
      filter.type = layer.filterType;
      filter.frequency.value = layer.filterFrequency;
      filter.Q.value = layer.filterQ;
      source.connect(filter).connect(gain);
      // From a random place, or two bursts at once add up as one louder one.
      source.start(at, Math.random() * (noise.duration - (stop - at)), stop - at);
    }
  }

  const echo: AudioNode[] = [];
  if (recipe.shimmer) {
    const { delay, feedback, wet, lowpass } = recipe.shimmer;
    const line = context.createDelay(1);
    line.delayTime.value = delay;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = lowpass;
    const back = context.createGain();
    back.gain.value = feedback;
    const out = context.createGain();
    out.gain.value = wet;
    master.connect(line).connect(filter).connect(back).connect(line);
    filter.connect(out).connect(output);
    echo.push(line, filter, back, out);
    // Until the echo has died away to a thousandth.
    end += delay * (1 + Math.ceil(Math.log(0.001) / Math.log(feedback)));
  }
  setTimeout(() => {
    for (const node of [master, ...echo]) node.disconnect();
  }, (end - now + TAIL) * 1000);
}

/** A cue that could not start this soon is dropped: late, it is a noise with no cause. */
const STALE_MS = 200;
/** A run of one cue is detuned a little up and down, or it fuses into one tone. */
const RUN_MS = 400;
const DETUNE_CENTS = 7;
let last: { name: Cue, at: number, repeats: number } | null = null;

/** Play one short sound, at `volume` 0..1. */
export function cue(name: Cue, { volume = 1 } = {}) {
  const a = reducedMotion() ? null : audio();
  if (!a) return;
  const at = performance.now();
  const repeats = last?.name === name && at - last.at < RUN_MS ? last.repeats + 1 : 0;
  last = { name, at, repeats };
  const detune = !repeats ? 0 : repeats % 2 ? DETUNE_CENTS : -DETUNE_CENTS;
  whenAwake(a.context, waited => {
    if (waited > STALE_MS) return;
    play(a, RECIPES[name], volume, detune);
    sleepLater(a.context);
  });
}

type SustainSpec = {
  filterType: BiquadFilterType,
  filterFrequency: number,
  filterQ: number,
  /** The gain at level 1. */
  gain: number,
};

export type Sustain = {
  /** How hard it is working, 0..1. */
  level(to: number): void,
  /** Where the filter sits, in Hz. */
  tone(frequency: number): void,
  stop(): void,
};

/** Every change is a ramp this long: a value set at once clicks. */
const RAMP = 0.06;

/** A hiss that lasts until stop(), silent until level(). Null where nothing can sound. */
export function sustain(spec: SustainSpec): Sustain | null {
  const a = reducedMotion() ? null : audio();
  if (!a) return null;
  const { context, output, noise } = a;
  const gain = context.createGain();
  gain.gain.value = 0;
  const filter = context.createBiquadFilter();
  filter.type = spec.filterType;
  filter.frequency.value = spec.filterFrequency;
  filter.Q.value = spec.filterQ;
  const source = context.createBufferSource();
  source.buffer = noise;
  source.loop = true;
  source.connect(filter).connect(gain).connect(output);

  let live = true;
  let started = false;
  sustaining++;
  // However late: the tool is still working.
  whenAwake(context, () => { if (live) { source.start(); started = true; } });

  const ramp = (param: AudioParam, to: number) => {
    const at = context.currentTime;
    // Read before the cancel: after it, Firefox answers the default, a gain of 1.
    const from = param.value;
    param.cancelScheduledValues(at);
    param.setValueAtTime(from, at);
    param.linearRampToValueAtTime(to, at + RAMP);
  };
  return {
    level(to) { if (live) ramp(gain.gain, Math.min(1, Math.max(0, to)) * spec.gain * LEVEL); },
    // A filter at 0 Hz clicks in some engines.
    tone(frequency) { if (live) ramp(filter.frequency, Math.max(40, frequency)); },
    stop() {
      if (!live) return;
      live = false;
      sustaining--;
      ramp(gain.gain, 0);
      setTimeout(() => {
        if (started) source.stop();
        gain.disconnect();
        sleepLater(context);
      }, (RAMP + TAIL) * 1000);
    },
  };
}
