// A YouTube or Spotify frame as a clip of the app's (audio.ts): it says when it
// plays and where it is, and takes play, pause and seek, all by postMessage, so
// no script of theirs runs here. A player that says nothing never shows in the bar.

import { clamp, isRecord } from '../util.ts';
import { registerPlayer } from './audio.ts';
import type { Player } from './audio.ts';
import type { Item } from '../board-model.ts';

/** What a message of theirs says. Seconds; a key it does not mention is absent. */
type Said = { playing?: boolean, at?: number, length?: number, rate?: number };

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined);

/** YouTube's widget messages, JSON as text. States: 1 playing, 3 buffering. */
export function youTubeSaid(data: unknown): Said | null {
  if (typeof data !== 'string') return null;
  let said: unknown;
  try { said = JSON.parse(data); } catch { return null; }
  if (!isRecord(said)) return null;
  const info = isRecord(said.info) ? said.info : {};
  const state = info.playerState;
  return {
    ...(typeof state === 'number' && { playing: state === 1 || state === 3 }),
    at: num(info.currentTime), length: num(info.duration), rate: num(info.playbackRate),
  };
}

/** Spotify's, an object in milliseconds. */
export function spotifySaid(data: unknown): Said | null {
  if (!isRecord(data)) return null;
  const { payload } = data;
  if (data.type !== 'playback_update' || !isRecord(payload)) return {};
  const at = num(payload.position), length = num(payload.duration);
  return {
    ...(typeof payload.isPaused === 'boolean' && { playing: !payload.isPaused }),
    at: at === undefined ? at : at / 1000, length: length ? length / 1000 : undefined,
  };
}

const youTube = (func: string, ...args: unknown[]) => JSON.stringify({ event: 'command', func, args, id: 1, channel: 'widget' });

/** A drag of the seek line asks many times a second; the player hears the last. */
const SEEK_MS = 120;
/** And what it says of its place until it has got there is old. */
const SETTLE_MS = 700;
/** YouTube says nothing until greeted, and is not listening yet at its `load`. */
const GREET_MS = 500;
const GREETS = 40;

class EmbedPlayer extends EventTarget implements Player {
  paused = true;
  duration = NaN;
  playbackRate = 1;
  /** Stopped for another clip it stays where it is: it may be hours in. */
  readonly keepsPlace = true;
  /** Spotify's volume is set only in its own app. */
  readonly fixedVolume: boolean;
  #at = 0;
  #since = 0;
  #volume = 1;
  #deaf = 0;
  #seek = 0;
  #greet = 0;
  #start: boolean;
  #off = new AbortController();
  #frame: HTMLIFrameElement;
  #home: string;
  #tube: boolean;

  constructor(frame: HTMLIFrameElement, tube: boolean, start: boolean) {
    super();
    this.#frame = frame;
    this.#home = new URL(frame.src).origin;
    this.#tube = tube;
    this.fixedVolume = !this.#tube;
    this.#start = start;
    addEventListener('message', e => {
      if (e.origin === this.#home && e.source === frame.contentWindow) this.#hear(e.data);
    }, { signal: this.#off.signal });
    if (this.#tube) {
      let left = GREETS;
      this.#greet = window.setInterval(() => {
        if (left-- > 0) this.#say(JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }));
        else clearInterval(this.#greet);
      }, GREET_MS);
    }
  }

  // They say it a few times a second at most, and the line moves every frame.
  get currentTime() {
    const at = this.paused ? this.#at : this.#at + (performance.now() - this.#since) / 1000 * this.playbackRate;
    return clamp(at, 0, this.duration || at);
  }

  set currentTime(to: number) {
    this.#stand(to);
    this.#deaf = performance.now() + SEEK_MS + SETTLE_MS;
    clearTimeout(this.#seek);
    this.#seek = window.setTimeout(() => this.#say(this.#tube ? youTube('seekTo', to, true) : { command: 'seek', timestamp: to }), SEEK_MS);
    this.dispatchEvent(new Event('seeked'));
  }

  get volume() { return this.#volume; }
  set volume(to: number) {
    this.#volume = to;
    if (this.#tube) this.#say(youTube('setVolume', Math.round(to * 100)));
  }

  play() {
    this.#say(this.#tube ? youTube('playVideo') : { command: 'resume' });
    return Promise.resolve();
  }

  pause() { this.#say(this.#tube ? youTube('pauseVideo') : { command: 'pause' }); }

  release() {
    this.#off.abort();
    clearInterval(this.#greet);
    clearTimeout(this.#seek);
  }

  #say(message: unknown) { this.#frame.contentWindow?.postMessage(message, this.#home); }

  #stand(at: number) { this.#at = at; this.#since = performance.now(); }

  #hear(data: unknown) {
    const said = this.#tube ? youTubeSaid(data) : spotifySaid(data);
    if (!said) return;
    if (this.#greet) {
      clearInterval(this.#greet);
      this.#greet = 0;
      this.volume = this.#volume;
      if (this.#start) void this.play();
    }
    // Before the state, which says where the counting starts from.
    if (said.at !== undefined && performance.now() > this.#deaf) this.#stand(said.at);
    else this.#stand(this.currentTime);
    if (said.rate) this.playbackRate = said.rate;
    if (said.length && said.length !== this.duration) {
      this.duration = said.length;
      this.dispatchEvent(new Event('durationchange'));
    }
    if (said.playing !== undefined && said.playing === this.paused) {
      this.paused = !said.playing;
      this.dispatchEvent(new Event(said.playing ? 'play' : 'pause'));
    } else if (said.at !== undefined) this.dispatchEvent(new Event('timeupdate'));
  }
}

/** Put the player in `frame`, YouTube's or else Spotify's, among the app's clips.
 *  `start`: YouTube plays as soon as it can. releasePlayers() on what holds the
 *  frame lets go of it. */
export function followEmbed(frame: HTMLIFrameElement, tube: boolean, item: Item, start: boolean) {
  registerPlayer(new EmbedPlayer(frame, tube, start), item, frame);
}
