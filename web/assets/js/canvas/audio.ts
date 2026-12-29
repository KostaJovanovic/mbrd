// Audio engine: one global volume, one clip at a time, "what is playing".
// No DOM, no queue, no waveform — those live in transport.ts, playlist-queue.ts,
// waveform.ts. Everything depends on this, not the other way round.

import { clamp, emitter } from '../util.ts';
import { readPref, writePref } from '../prefs.ts';
import { reportPlayError } from '../media/transport.ts';
import type { Item } from '../board-model.ts';

/** A clip's own element, or what stands for a player in a frame (embed-player.ts). */
export type Player = EventTarget
  & Pick<HTMLMediaElement, 'paused' | 'currentTime' | 'duration' | 'volume' | 'playbackRate' | 'play' | 'pause'>
  & { keepsPlace?: boolean, fixedVolume?: boolean, release?(): void };

export type NowPlaying = { el: Player; item: Item };

const VOLUME_KEY = 'mbrd.volume';
const DEFAULT_VOLUME = 0.6;

let volume = DEFAULT_VOLUME;
const players = new Set<Player>();
// Weak so a deleted card's element is not kept alive by this map.
const owners = new WeakMap<Player, Item>();
/** The frame a player that is no element sits in. */
const frames = new WeakMap<Element, Player>();

// `released` is told when an element is destroyed — the queue drops its
// references through it. A throwing watcher is reported, not fatal to the rest.
const watchers = emitter<{ volume: number, playing: NowPlaying | null, released: Player }>();

// Not cleared on pause — a paused track is still "now playing" until the element goes away.
let current: NowPlaying | null = null;

export const nowPlaying = () => current;
export const getVolume = () => volume;

// Returns false when nothing is loaded, so Space can fall back.
export function togglePlayback() {
  const el = current?.el;
  if (!el) return false;
  if (el.paused) el.play().catch(reportPlayError); else el.pause();
  return true;
}

// Clears current so the next play on the same card registers as a change.
export function clearNowPlaying() {
  setNowPlaying(null);
}

export const onNowPlaying = (fn: (now: NowPlaying | null) => void) => watchers.on('playing', fn);
export const onVolume = (fn: (v: number) => void) => watchers.on('volume', fn);
export const onPlayerReleased = (fn: (el: Player) => void) => watchers.on('released', fn);

// Exported for the queue, which repoints a long-lived element without any event firing.
export function setNowPlaying(next: NowPlaying | null): void {
  if (current?.el === next?.el && current?.item === next?.item) return;
  current = next;
  watchers.emit('playing', current);
}

export const registeredPlayers = () => players.values();
export const ownerOf = (el: Player) => owners.get(el);

export function claimPlayer(el: Player, item: Item | null | undefined): void {
  if (item) owners.set(el, item);
}

export function initAudio() {
  volume = readVolume();
  // pagehide + visibilitychange: iOS Safari skips beforeunload, discarded tabs skip both unload events.
  addEventListener('pagehide', flushVolume);
  addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushVolume();
  });
}

// True on iPhone Safari where script volume is locked to hardware.
export function volumeLocked() {
  try {
    const probe = new Audio();
    probe.volume = 0.5;
    return probe.volume === 1;
  } catch {
    return false;
  }
}

// Square law: half travel = -12 dB ≈ half as loud. Stored value is amplitude.
const VOLUME_GAMMA = 2;

export const sliderToVolume = (pos: number) => clamp(pos, 0, 1) ** VOLUME_GAMMA;
export const volumeToSlider = (v: number) => clamp(v, 0, 1) ** (1 / VOLUME_GAMMA);

export function setVolume(v: number): void {
  volume = clamp(+v || 0, 0, 1);
  for (const a of players) a.volume = volume;
  storeVolume();
  watchers.emit('volume', volume);
}

// Throttle localStorage writes during slider drag.
const PREF_MS = 200;
let prefTimer = 0;

function storeVolume(now = false) {
  if (now) {
    if (prefTimer) { clearTimeout(prefTimer); prefTimer = 0; }
    writePref(VOLUME_KEY, volume);
    return;
  }
  if (prefTimer) return;
  prefTimer = setTimeout(() => {
    prefTimer = 0;
    writePref(VOLUME_KEY, volume);
  }, PREF_MS);
}

function flushVolume() {
  if (prefTimer) storeVolume(true);
}

function readVolume() {
  const n = parseFloat(readPref(VOLUME_KEY) ?? '');
  return Number.isFinite(n) ? clamp(n, 0, 1) : DEFAULT_VOLUME;
}

// Survives culling (detach+reattach) but not destruction — see releasePlayers.
export function registerPlayer(el: Player, item: Item | null = null, frame?: Element): void {
  if (frame) frames.set(frame, el);
  el.volume = volume;
  players.add(el);
  if (item) owners.set(el, item);

  // On 'play' rather than button click: catches media keys, seeks, OS controls.
  el.addEventListener('play', () => {
    for (const other of players) {
      // Yielding clip rewinds — this is a player, not bookmarks.
      if (other === el || other.paused) continue;
      other.pause();
      if (!other.keepsPlace) other.currentTime = 0;
    }
    const owner = owners.get(el);
    if (owner) setNowPlaying({ el, item: owner });
  });
}

// Tears down every player inside a card being destroyed.
export function releasePlayers(root: Element): void {
  for (const node of root.querySelectorAll<HTMLMediaElement | HTMLIFrameElement>('audio, video, iframe')) {
    const el: Player | null = frames.get(node) ?? ('pause' in node ? node : null);
    if (!el) continue;
    el.pause();
    el.release?.();
    players.delete(el);
    owners.delete(el);
    if (current?.el === el) setNowPlaying(null);
    watchers.emit('released', el);
  }
}
