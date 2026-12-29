// Playlist queue: next/prev/shuffle/repeat over audio tracks. A track with a
// card on the board plays through that card's <audio> (waveform and seek work),
// else one shared element. No DOM of its own.

import type { Item } from '../board-model.ts';
import { readPref, writePref } from '../prefs.ts';
import { assetURL } from '../storage/assets.ts';
import { reportPlayError } from '../media/transport.ts';
import { toast } from '../notify.ts';
import { emitter, shuffle } from '../util.ts';
import {
  claimPlayer, nowPlaying, onPlayerReleased, ownerOf,
  registerPlayer, registeredPlayers, setNowPlaying,
} from './audio.ts';

// Shuffle and repeat are the listener's: prefs, never the .mbrd.
const SHUFFLE_KEY = 'mbrd.shuffle';
const REPEAT_KEY = 'mbrd.repeat';

function readRepeat(): RepeatMode {
  const v = readPref(REPEAT_KEY);
  return v === 'all' || v === 'one' ? v : 'off';
}

/** off, wrap the list, or hold on the one track. */
export type RepeatMode = 'off' | 'all' | 'one';

/** What onQueue() subscribers are told, which is only that something moved. */
export interface QueueSnapshot {
  shuffle: boolean;
  repeat: RepeatMode;
  active: boolean;
  length: number;
  /** Position in the *list* (not the shuffled play order), -1 when nothing is
   *  loaded: what greys prev and next and prints as "4 of 12". */
  index: number;
  /** Started from a playlist row or the lens's Play or Shuffle, not from a card
   *  on the board. Decides whether an ended track hands over (advanceQueue) and
   *  whether the now-playing bar shows Next (ui/nowplaying.ts). */
  fromList: boolean;
}

let queueItems: Item[] = [];   // the audio items, in list order
/** Tracks hidden from the Playlist: next and previous step over them. Held, not
 *  dropped, because a card on the board still plays through playTrack(). */
let skipped = new Set<Item>();
let queueOrder: number[] = [];  // indices into queueItems, in play order (shuffled or not)
let queuePos = -1;              // where we are within queueOrder
// True by default: only a card's own play button says otherwise.
let fromList = true;
let shuffleOn = readPref(SHUFFLE_KEY) === '1';
let repeatMode: RepeatMode = readRepeat();
/** The one shared <audio>, for tracks with no card on screen. */
let player: HTMLAudioElement | null = null;
// The element the queue is driving: a card's own, or the shared player.
let queuePlayerEl: HTMLMediaElement | null = null;
const queueWatchers = emitter<{ queue: undefined }>();

/** Told when the queue's shape or mode changes (the bar repaints its buttons). */
export function onQueue(fn: () => void): () => void {
  return queueWatchers.on('queue', fn);
}
function notifyQueue(): void { queueWatchers.emit('queue'); }

/** Whether `el` is the element the queue is currently driving (shared or a card's). */
export const isQueuePlayer = (el: unknown): el is HTMLMediaElement => !!queuePlayerEl && el === queuePlayerEl;

/** Shuffle mode, repeat mode, and whether the queue is the current sound. */
export function queueState(): QueueSnapshot {
  // queuePos is -1 before anything starts, and can be stale after a rebuild.
  const at = queuePos >= 0 && queuePos < queueOrder.length ? queueOrder[queuePos] : -1;
  // Counted over what the list offers: a skipped track is not "13 of 12".
  const index = at < 0 || skipped.has(queueItems[at]) ? -1
    : queueItems.slice(0, at).filter(it => !skipped.has(it)).length;
  return {
    shuffle: shuffleOn,
    repeat: repeatMode,
    active: !!queuePlayerEl && nowPlaying()?.el === queuePlayerEl,
    length: queueItems.length - skipped.size,
    index,
    fromList,
  };
}

/** The card's own <audio> when that card is on the board, so its waveform stays
 *  live while the queue advances it, else the shared player. */
function playerFor(item: Item): HTMLMediaElement {
  for (const el of registeredPlayers()) {
    // By id: a Timeline step gives the board new item objects and keeps the card.
    if (el === player || ownerOf(el)?.id !== item.id) continue;
    // SAFETY: a track's card has an <audio>; only a link's player is no element.
    return el as HTMLMediaElement;
  }
  return ensurePlayer();
}

/** Advance when the queue's current element ends, wherever that element lives. */
function queueEnded(): void { deadRun = 0; advanceQueue(true); }
let endedBound: HTMLMediaElement | null = null;

/** Move the two "this track is over" hooks to `el`, or take them off with null. */
function bindEnded(el: HTMLMediaElement | null): void {
  if (endedBound === el) return;
  endedBound?.removeEventListener('ended', queueEnded);
  endedBound?.removeEventListener('error', queueRefused);
  el?.addEventListener('ended', queueEnded);
  el?.addEventListener('error', queueRefused);
  endedBound = el;
}

/** Tracks refused in a row. As many as the queue holds stops the skipping, or
 *  repeat 'all' over formats this browser cannot read would loop for ever. */
let deadRun = 0;

/** Decode and unsupported-source only: an abort or a network error on a blob URL
 *  (a missing asset) is a real fault that skipping would hide. */
const isRefused = (el: HTMLMediaElement) => el.error?.code === 3 || el.error?.code === 4;

/** Step past a track this browser will not decode rather than stopping on it.
 *  The card's half is markUnplayable() in canvas/renderers.ts. */
function queueRefused(this: HTMLMediaElement): void {
  if (!isRefused(this)) return;
  if (++deadRun >= Math.max(1, queueOrder.length)) {
    deadRun = 0;
    toast('Nothing in this queue plays in this browser');
    return;
  }
  advanceQueue(true);
}

// Registered at load, not wired from main.ts: without it endedBound keeps a
// destroyed element alive.
onPlayerReleased(el => {
  if (endedBound === el) bindEnded(null);
  if (queuePlayerEl === el) queuePlayerEl = null;
});

function ensurePlayer(): HTMLAudioElement {
  if (player) return player;
  player = new Audio();
  player.preload = 'metadata';
  registerPlayer(player);
  return player;
}

/** Set the tracks the queue runs through, keeping the current one's place; starts
 *  and stops nothing. `skip` tracks stay playable but are never stepped to. */
export function setQueue(items: readonly Item[] | null | undefined,
  skip: readonly Item[] = []): void {
  queueItems = Array.isArray(items) ? items.slice() : [];
  const held = new Set(queueItems);
  skipped = new Set(skip.filter(it => held.has(it)));
  rebuildOrder();
  notifyQueue();
}

/** The next position after `pos` that stepping may land on, or -1. */
function reachAfter(pos: number): number {
  for (let p = pos + 1; p < queueOrder.length; p += 1) {
    if (!skipped.has(queueItems[queueOrder[p]])) return p;
  }
  return -1;
}

/** The nearest position before `pos` that stepping may land on, or -1. */
function reachBefore(pos: number): number {
  for (let p = Math.min(pos, queueOrder.length) - 1; p >= 0; p -= 1) {
    if (!skipped.has(queueItems[queueOrder[p]])) return p;
  }
  return -1;
}

function rebuildOrder(): void {
  const current = nowPlaying();
  const playing = current?.el === queuePlayerEl ? current.item : null;
  queueOrder = queueItems.map((_, i) => i);
  // The current track is pulled to the front below, so it does not jump away.
  if (shuffleOn) shuffle(queueOrder);
  if (playing) {
    const idx = queueItems.findIndex(it => it.id === playing.id);
    // A deleted track answers -1: keep queuePos, now its neighbour's slot.
    if (idx >= 0) {
      const at = queueOrder.indexOf(idx);
      if (at > 0 && shuffleOn) { queueOrder.splice(at, 1); queueOrder.unshift(idx); }
      queuePos = queueOrder.indexOf(idx);
    } else {
      queuePos = Math.min(queuePos, queueOrder.length - 1);
    }
  }
}

/** Start playing a specific item, if it is in the queue. `from` is 'board' only
 *  for a card's own play button (canvas/transport.ts): see `fromList`. */
export function playTrack(item: Item, from: 'list' | 'board' = 'list'): void {
  const idx = queueItems.findIndex(it => it.id === item.id);
  if (idx < 0) return;
  queuePos = queueOrder.indexOf(idx);
  fromList = from === 'list';
  startCurrent();
}

/** Start whatever `queuePos` points at, stepping past tracks whose bytes are
 *  gone. `skips` bounds that, or a queue of holes would walk itself for ever. */
function startCurrent(skips = 0): void {
  const item: Item | undefined = queueItems[queueOrder[queuePos]];
  const url: string | null = item?.asset?.hash ? assetURL(item.asset.hash) : null;
  if (!url) {
    if (skips >= queueOrder.length) { notifyQueue(); return; }
    let next = reachAfter(queuePos);
    if (next < 0 && repeatMode === 'all') next = reachAfter(-1);
    if (next < 0) { notifyQueue(); return; }
    queuePos = next;
    startCurrent(skips + 1);
    return;
  }
  const el = playerFor(item);
  if (el === player) {
    // The shared element holds whatever it last played; point it at this track.
    if (el.currentSrc !== url && el.src !== url) el.src = url;
    else el.currentTime = 0;
  } else {
    // A card's own element. Where decoders are rationed it is mounted with
    // `data-src` and no source, and this is the only place it is ever started.
    if (!el.src && el.dataset.src) el.src = el.dataset.src;
    el.currentTime = 0;
    // It failed as its card was built, so its 'error' has been and gone. Pressed
    // on the card itself, play() below says so instead.
    if (fromList && isRefused(el)) {
      queuePlayerEl?.pause();
      queueRefused.call(el);
      return;
    }
  }
  bindEnded(el);
  queuePlayerEl = el;
  claimPlayer(el, item);
  setNowPlaying({ el, item });
  // Reported, not swallowed: with autoplay blocked this is all that says why.
  el.play().then(() => { deadRun = 0; }, reportPlayError);
  notifyQueue();
}

// A skip makes this a list: somebody is stepping through a sequence.
export function queueNext(): void { fromList = true; advanceQueue(false); }
export function queuePrev(): void {
  if (!queueItems.length) return;
  // Within the first few seconds prev restarts the track, as every player does;
  // past that it steps back.
  if (queuePlayerEl && queuePlayerEl.currentTime > 3) { queuePlayerEl.currentTime = 0; return; }
  let prev = reachBefore(queuePos);
  if (prev < 0) prev = reachBefore(queueOrder.length);
  if (prev < 0) return;
  fromList = true;
  queuePos = prev;
  startCurrent();
}

/** Whether the playlist is on screen, injected by ui/nowplaying.ts. Unwired means yes. */
let advanceGate: (() => boolean) | null = null;
export const setAdvanceGate = (fn: (() => boolean) | null | undefined): void => {
  advanceGate = typeof fn === 'function' ? fn : null;
};

/**
 * `auto` is an ended track handing over, not a Next press. A track started from
 * a card does not run on unless the list is on screen; that test comes after
 * repeat 'one' on purpose.
 */
function advanceQueue(auto: boolean): void {
  if (!queueItems.length) return;
  if (auto && repeatMode === 'one') { startCurrent(); return; }
  if (auto && !fromList && advanceGate && !advanceGate()) return;
  let next = reachAfter(queuePos);
  if (next < 0) {
    if (repeatMode === 'all' || !auto) next = reachAfter(-1);
    if (next < 0) return;
  }
  queuePos = next;
  startCurrent();
}

export function toggleShuffle(): void {
  shuffleOn = !shuffleOn;
  writePref(SHUFFLE_KEY, shuffleOn ? '1' : '0');
  rebuildOrder();
  notifyQueue();
}

/** off -> all -> one -> off. */
export function cycleRepeat(): void {
  repeatMode = repeatMode === 'off' ? 'all' : repeatMode === 'all' ? 'one' : 'off';
  writePref(REPEAT_KEY, repeatMode);
  notifyQueue();
}

/** Empty the queue and silence its player, for a board being replaced: its asset
 *  URLs are about to be revoked. */
export function clearQueue(): void {
  const voice = queuePlayerEl;
  bindEnded(null);
  if (voice) voice.pause();
  if (player) { player.pause(); player.removeAttribute('src'); }
  queueItems = [];
  skipped = new Set();
  queueOrder = [];
  queuePos = -1;
  // The next board's first press decides this again.
  fromList = true;
  if (nowPlaying()?.el === voice) setNowPlaying(null);
  queuePlayerEl = null;
  notifyQueue();
}
