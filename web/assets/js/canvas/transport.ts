// Audio card control strip: play button, waveform bars, and clock. Replaces the
// unstyled native <audio controls>. In canvas/ (not media/) because it imports
// state.ts and storage — media/transport.ts holds only the stateless primitives
// (bindScrub, clock, glyphs). One caller: canvas/renderers.ts.

import { clamp } from '../util.ts';
import { bus, selection } from '../state.ts';
import {
  PAUSE_ICON, PLAY_ICON, bindScrub, clock, reportPlayError, trackLength,
} from '../media/transport.ts';
import { nowPlaying } from './audio.ts';
import type { Track } from './playlist-queue.ts';
import { playTrack } from './playlist-queue.ts';
import type { Measurable } from './waveform.ts';
import { peaks, resample } from './waveform.ts';

/** Screen px per bar, near enough - a bar plus its gap. */
const BAR_PITCH = 5;
const MIN_BARS = 10;

/** Structural type: enough to measure (waveform), start (playlist-queue), and identify. */
export type TransportItem = Measurable & Track;


/**
 * Build the play button, waveform bars, and clock for one audio item.
 * Two stacked bar lanes (base + accent) — the accent is clip-revealed for a
 * smooth fill. Bars are mirrored about centre (symmetric waveform).
 */
export function buildTransport(
  item: TransportItem,
  sound: HTMLMediaElement,
): HTMLDivElement {
  const transport = document.createElement('div');
  transport.className = 'transport';

  const play = document.createElement('button');
  play.type = 'button';
  play.className = 'play';
  play.setAttribute('aria-label', 'Play');
  play.innerHTML = PLAY_ICON;

  const wave = document.createElement('div');
  wave.className = 'wave';
  // role="slider" needs tabIndex + aria-value* to be operable, not just announced.
  wave.setAttribute('role', 'slider');
  wave.setAttribute('aria-label', 'Seek');
  wave.setAttribute('aria-valuemin', '0');
  /** Disable seek when stopped — no pointer, no tab, no aria. */
  const setSeekable = (on: boolean) => {
    wave.tabIndex = on ? 0 : -1;
    wave.setAttribute('aria-disabled', String(!on));
  };
  setSeekable(false);
  const lanes: HTMLElement[] = [];
  const base = lane('wave-base');
  const fill = lane('wave-fill');
  lanes.push(base, fill);
  wave.append(base, fill);

  const time = document.createElement('span');
  time.className = 'transport-time';
  time.textContent = '0:00';

  transport.append(play, wave, time);

  let values: number[] | null = null;   // the stored readings, once they arrive
  let builtFor = 0;                     // the width the current bars were drawn for

  const drawBars = (w: number) => {
    if (!w || !values) return;
    const heights = resample(values, Math.max(MIN_BARS, Math.round(w / BAR_PITCH)));
    for (const el of lanes) {
      el.replaceChildren(...heights.map(v => {
        const bar = document.createElement('i');
        // Floor at 7% so silence is a thin line, not a gap.
        bar.style.height = Math.max(7, Math.round(v * 100)) + '%';
        return bar;
      }));
    }
    builtFor = w;
    paint();
  };

  /** The counted length beats the engine's guess — see trackLength(). */
  const length = () => trackLength(sound, item.meta?.duration);

  // Debounce text/aria writes to once per second — only the clip fill moves each frame.
  let lastSec = -1;
  let lastMax = -1;
  const paint = () => {
    const dur = length();
    const at = dur ? clamp(sound.currentTime / dur, 0, 1) : 0;
    // Clip reveals shaped ink — cheaper than resizing individual bars.
    fill.style.clipPath = `inset(0 ${((1 - at) * 100).toFixed(3)}% 0 0)`;
    const max = Math.round(dur);
    if (max !== lastMax) {
      lastMax = max;
      wave.setAttribute('aria-valuemax', String(max));
      // A length that arrives late is what the clock is showing while stopped,
      // and the second counter below would not notice it on its own.
      lastSec = -1;
    }
    const sec = Math.round(sound.currentTime || 0);
    if (sec !== lastSec) {
      lastSec = sec;
      // Show duration when stopped, position when playing.
      time.textContent = clock(sound.currentTime || dur);
      wave.setAttribute('aria-valuenow', String(sec));
      wave.setAttribute('aria-valuetext',
        `${clock(sound.currentTime || 0)} of ${clock(dur)}`);
    }
  };

  // rAF loop for smooth fill — timeupdate (~4 Hz) is too coarse.
  let frame = 0;
  const follow = () => {
    paint();
    frame = sound.paused ? 0 : requestAnimationFrame(follow);
  };

  // Drawn once both the readings and a real width are in, whichever is last. The
  // width is the observer's own: asking the element is a layout per strip, 205ms
  // for eight of them coming into view together on a Galaxy S10. Once drawn,
  // resizes are handled by deselect.
  let width = 0;
  peaks(item).then(v => { values = v; drawBars(width); });
  const watch = new ResizeObserver(([entry]) => {
    width = Math.round(entry.contentRect.width);
    if (!builtFor) drawBars(width);
    if (builtFor) watch.disconnect();
  });
  watch.observe(wave);

  play.addEventListener('click', () => {
    // Toggle pause if already playing; otherwise start via the shared queue.
    if (nowPlaying()?.el === sound) {
      if (sound.paused) sound.play().catch(reportPlayError); else sound.pause();
    } else {
      playTrack(item, 'board');
    }
  });
  const on = (type: string, fn: () => void) => sound.addEventListener(type, fn);

  on('play', () => {
    transport.classList.add('is-playing');
    setSeekable(true);
    play.innerHTML = PAUSE_ICON;
    play.setAttribute('aria-label', 'Pause');
    if (!frame) frame = requestAnimationFrame(follow);
  });
  on('pause', () => {
    transport.classList.remove('is-playing');
    setSeekable(false);
    play.innerHTML = PLAY_ICON;
    play.setAttribute('aria-label', 'Play');
    paint();
  });
  on('loadedmetadata', paint);
  // Duration can arrive late or be corrected (raw AAC, headerless MP3).
  on('durationchange', paint);
  // Catches playhead moves outside the rAF loop (pause-seek, stall, external set).
  on('timeupdate', paint);
  on('seeked', paint);
  on('ended', () => { sound.currentTime = 0; paint(); });

  // Catch up if sound is already playing (missed the 'play' event).
  if (!sound.paused) {
    transport.classList.add('is-playing');
    setSeekable(true);
    play.innerHTML = PAUSE_ICON;
    play.setAttribute('aria-label', 'Pause');
    frame = requestAnimationFrame(follow);
  }
  paint();

  bindScrub(wave, clientX => {
    // Only while playing — paused scrub conflicts with card dragging.
    if (sound.paused) return;
    const dur = length();
    if (!dur) return;
    const box = wave.getBoundingClientRect();
    if (!box.width) return;
    sound.currentTime = clamp((clientX - box.left) / box.width, 0, 1) * dur;
    paint();
  });

  /** Seek by `secs`, or to an absolute point when `to` is given. */
  const seekBy = (secs: number, to: number | null = null) => {
    if (sound.paused) return;
    const dur = length();
    if (!dur) return;
    const next = to != null ? to : sound.currentTime + secs;
    sound.currentTime = clamp(next, 0, dur);
    paint();
  };

  // Slider keyboard: arrows ±5s (±1s with Shift), Page ±30s, Home/End, Space.
  wave.addEventListener('keydown', e => {
    const step = e.shiftKey ? 1 : 5;
    switch (e.key) {
      case 'ArrowRight': case 'ArrowUp': seekBy(step); break;
      case 'ArrowLeft': case 'ArrowDown': seekBy(-step); break;
      case 'PageUp': seekBy(30); break;
      case 'PageDown': seekBy(-30); break;
      case 'Home': seekBy(0, 0); break;
      case 'End': seekBy(0, length()); break;
      case ' ': case 'Enter': play.click(); break;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
  });

  // Redraw bars on deselect (width may have changed), not during drag.
  // `.closest('.item')` = alive check; `.item` not isConnected because
  // buildContent composes while detached.
  const alive = () => !!wave.closest('.item');
  // Typed explicitly — handler references its own unsubscribe (tsc cycle).
  const off: () => void = bus.on('selection', () => {
    if (!alive()) { off(); return; }
    if (selection.has(item.id)) return;
    if (wave.clientWidth && wave.clientWidth !== builtFor) drawBars(wave.clientWidth);
  });
  // Explicit teardown — the alive check only fires on next selection change.
  // SAFETY: _offSelection written here, read only by releaseTransports().
  (transport as TransportNode)._offSelection = off;

  return transport;
}

/** A built strip, with the way to stop it listening hung off it. */
type TransportNode = HTMLElement & { _offSelection?: () => void };

/** Unsubscribe all transports inside `el`. Called by discard(), not cull. */
export function releaseTransports(el: Element): void {
  for (const strip of el.querySelectorAll<TransportNode>('.transport')) {
    strip._offSelection?.();
    strip._offSelection = undefined;
  }
}

function lane(className: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = 'wave-lane ' + className;
  return el;
}
