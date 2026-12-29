// Now-playing bar along the foot, so whatever is making noise can always be
// stopped. Not a second player: it drives the card's own <audio>, <video>
// or player in a frame, and publishes the track to navigator.mediaSession.

import {
  nowPlaying, onNowPlaying, clearNowPlaying,
  getVolume, onVolume, setVolume, sliderToVolume, volumeToSlider, volumeLocked,
} from '../canvas/audio.ts';
import { onQueue, queueNext, queuePrev, queueState, setAdvanceGate } from '../canvas/playlist-queue.ts';
import { assetURL } from '../storage/assets.ts';
import {
  bindScrub, clock, trackLength, seekInnerHTML, sizeSeekWave, reportPlayError, PAUSE_ICON, PLAY_ICON,
} from '../media/transport.ts';
import { board, bus, byId, setBoardMode } from '../state.ts';
import { onNarrowScreen } from '../canvas/viewport.ts';
import { setLens, currentLens } from './board-view.ts';
import { togglePlayerWindow, isPlayerWindowOpen } from './playlist.ts';
import { openAnchored } from './menu.ts';
import type { MenuEntry } from './menu.ts';
import { baseName, clamp, markClosed, str } from '../util.ts';
import type { NowPlaying, Player } from '../canvas/audio.ts';
import type { Item } from '../board-model.ts';

// Taken once in initNowPlaying(); read with `!` on paths reached only after it.
let bar: HTMLElement | null = null;
let caption: HTMLElement | null = null;
let controls: HTMLElement | null = null;
let volume: HTMLInputElement | null = null;
let closeBtn: HTMLElement | null = null;
// The seek line, its ends' times, and the play button - the bar's own
// transport, bound to whatever element is playing.
let seekWrap: HTMLElement | null = null;
let lineEl: HTMLElement | null = null;
let elapsedEl: HTMLElement | null = null;
let totalEl: HTMLElement | null = null;
let playBtn: HTMLElement | null = null;
/** The skip, which is only there while there is a list to skip through. */
let nextBtn: HTMLElement | null = null;
/** The way to the playlist, which a clip playing on its card is not in. */
let listBtn: HTMLElement | null = null;
// The wave's own svg and path, sized to the bar's pixel width so the
// frequency does not stretch with it - see sizeWave().
let waveSvg: SVGSVGElement | null = null;
let wavePathEl: SVGPathElement | null = null;
// The playback follow loop and the current seek handler, per bound element.
let frame = 0;
let seekTo: ((clientX: number) => void) | null = null;

// A little list with a play triangle: the way in to the full player.
const LIST_ICON = '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="2" y="3.2" width="8" height="1.6" rx="0.8"/><rect x="2" y="7.2" width="8" height="1.6" rx="0.8"/><rect x="2" y="11.2" width="5" height="1.6" rx="0.8"/><path d="M11.4 7v5l3.3-2.5z"/></svg>';
// Skip: a triangle against a bar, the shape every transport draws for it.
const NEXT_ICON = '<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M4 3.5v9l7-4.5z"/><rect x="11.6" y="3.5" width="1.6" height="9" rx="0.8"/></svg>';


/** The transport currently in the bar, and the way to take it back apart. */
let shown: Item | null = null;      // the item it was built for
let boundEl: Player | null = null;   // and the element it is driving
let abort: AbortController | null = null;      // its listeners on the <audio>

/** The exit in flight: the function that calls it off, or 0. */
let leaving: (() => void) | 0 = 0;

/** Backstop for a transitionend that never comes, which would leave invisible buttons over the board. */
const EXIT_CAP = 600;

export function initNowPlaying() {
  bar = document.getElementById('nowplaying');
  if (!bar) return;
  caption = bar.querySelector('.np-name');
  controls = bar.querySelector('.np-controls');
  seekWrap = bar.querySelector('.np-seek');
  // #np-volume is the range input in the bar's markup.
  volume = bar.querySelector<HTMLInputElement>('#np-volume');
  closeBtn = bar.querySelector('.np-close');

  // iPhone Safari ignores volume writes, so no slider.
  if (volumeLocked()) {
    volume?.closest('.np-volume')?.remove();
    volume = null;
  } else if (volume) {
    const slider = volume;
    // Announced to a screen reader as the position, not the amplitude.
    const paint = () => {
      const pct = Math.round(volumeToSlider(getVolume()) * 100);
      if (slider.value !== String(pct)) slider.value = String(pct);
      slider.setAttribute('aria-valuetext', pct + '%');
    };
    paint();
    onVolume(paint);
    slider.addEventListener('input', () => setVolume(sliderToVolume(+slider.value / 100)));
  }

  closeBtn?.addEventListener('click', close);

  // No Previous button, on purpose: steering wants the list in front of you.
  listBtn = ctlBtn('np-qbtn np-list', 'Open the playlist', LIST_ICON, openPlaylist);
  // Before the volume, which is already in the markup.
  controls!.insertBefore(listBtn, controls!.querySelector('.np-volume') || closeBtn);

  playBtn = ctlBtn('np-play', 'Play', PLAY_ICON, togglePlay);
  nextBtn = ctlBtn('np-qbtn np-next', 'Next track', NEXT_ICON, queueNext);
  const lead = document.createElement('div');
  lead.className = 'np-lead';
  lead.append(playBtn, nextBtn);
  // First child: chrome.css's grid puts it down the left of both rows.
  bar.prepend(lead);
  onQueue(paintNext);
  paintNext();

  // Injected: canvas/audio.ts may not import from ui/.
  setAdvanceGate(playlistOpen);

  seekWrap!.innerHTML =
    '<span class="np-time np-elapsed">0:00</span>'
    + '<div class="np-line" role="slider" tabindex="0" aria-label="Seek" aria-valuemin="0">'
    +   seekInnerHTML('np-line')
    + '</div>'
    + '<span class="np-time np-total">0:00</span>';
  lineEl = seekWrap!.querySelector('.np-line');
  elapsedEl = seekWrap!.querySelector('.np-elapsed');
  totalEl = seekWrap!.querySelector('.np-total');
  waveSvg = seekWrap!.querySelector('.np-line-wave-svg');
  wavePathEl = seekWrap!.querySelector('.np-line-fill-wave');
  sizeWave();
  if (typeof ResizeObserver === 'function') new ResizeObserver(sizeWave).observe(lineEl!);
  bindScrub(lineEl!, (clientX: number) => seekTo?.(clientX));

  // The keys the canvas also wants. A bar reachable by Tab must not also
  // nudge the selection behind it; the seek line answers the arrows itself.
  bar.addEventListener('keydown', e => {
    if (e.key === 'Escape') { markClosed(e); close(); e.stopPropagation(); }
  });
  lineEl!.addEventListener('keydown', onSeekKey);

  // Right-click: the bar's buttons as rows, plus a mute the bar has no room for.
  bar.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (!nowPlaying()) return;
    openAnchored({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY },
      menuEntries(), { label: 'Player' });
  });

  wireMediaSession();
  onNowPlaying(show);
  show(nowPlaying());
  // Renamed while it plays.
  bus.on('item', id => {
    const item = shown?.id === id && byId(id);
    if (item) sayTrack(item);
  });
}

/** Seconds a media key's skip back or forward moves, when it names none. */
const SKIP_S = 10;

const session = (): MediaSession | null =>
  (typeof navigator !== 'undefined' && 'mediaSession' in navigator ? navigator.mediaSession : null);

/**
 * Media keys, headset button and lock screen. Handlers read `boundEl` when
 * pressed: the element changes under a track (see show()).
 */
function wireMediaSession() {
  const ms = session();
  if (!ms) return;
  const set = (action: MediaSessionAction, fn: MediaSessionActionHandler) => {
    // A browser that does not know an action throws rather than ignoring it.
    try { ms.setActionHandler(action, fn); } catch { /* not offered here */ }
  };
  set('play', () => { boundEl?.play().catch(reportPlayError); });
  set('pause', () => boundEl?.pause());
  set('nexttrack', queueNext);
  set('previoustrack', queuePrev);
  set('seekto', d => { if (boundEl && d.seekTime != null) boundEl.currentTime = d.seekTime; });
  set('seekbackward', d => {
    if (boundEl) boundEl.currentTime = Math.max(0, boundEl.currentTime - (d.seekOffset || SKIP_S));
  });
  set('seekforward', d => {
    if (boundEl) boundEl.currentTime += d.seekOffset || SKIP_S;
  });
}

/** What the system's player shows: the track, its artist and album, its cover. */
function publishTrack(item: Item | null) {
  const ms = session();
  if (!ms || typeof MediaMetadata === 'undefined') return;
  if (!item) {
    ms.metadata = null;
    ms.playbackState = 'none';
    return;
  }
  const cover = typeof item.meta?.cover === 'string' ? assetURL(item.meta.cover) : null;
  ms.metadata = new MediaMetadata({
    title: name(item),
    artist: str(item.meta?.artist),
    album: str(item.meta?.album),
    artwork: cover ? [{ src: cover }] : [],
  });
}

/** Play state and position, so the lock screen's line and button agree with the bar. */
function publishState(sound: Player, dur: number) {
  const ms = session();
  if (!ms) return;
  ms.playbackState = sound.paused ? 'paused' : 'playing';
  if (!dur || !Number.isFinite(dur) || typeof ms.setPositionState !== 'function') return;
  try {
    ms.setPositionState({
      duration: dur, playbackRate: sound.playbackRate || 1,
      position: clamp(sound.currentTime || 0, 0, dur),
    });
  } catch { /* a position past a guessed duration: the next event corrects it */ }
}

/** The track's name and tags, on the bar and on the system's player. */
function sayTrack(item: Item) {
  publishTrack(item);
  caption!.textContent = name(item);
  caption!.title = item.name || '';
}

/** Put a track in the bar, or take the bar away. Re-bound per element, so no listener is left on the last. */
function show(current: NowPlaying | null) {
  if (!bar) return;
  if (!current) { hide(); return; }
  // The element too: one track plays through a shared <audio> while its card is
  // culled and through the card's own once it mounts.
  if (current.item === shown && current.el === boundEl) return;

  cancelExit();
  teardown();
  shown = current.item;
  boundEl = current.el;

  bind(current.el);
  sayTrack(current.item);
  // Only a sound is in the playlist, so a way there from another bar leads nowhere.
  listBtn!.hidden = current.item.type !== 'audio';
  const slider = volume?.closest<HTMLElement>('.np-volume');
  if (slider) slider.hidden = !!current.el.fixedVolume;
  paintNext();
  raise();
  // The bar was display:none until raise(), where the line had zero width;
  // now it has a box to size against.
  sizeWave();
}

/** The bar's half of the shared sizer - see sizeSeekWave in media/transport.ts. */
function sizeWave() { sizeSeekWave(lineEl!, waveSvg, wavePathEl); }

/**
 * Drive the bar off one element. A frame loop moves the fill while playing
 * (timeupdate is only 4 a second); events cover a seek or a stall.
 */
function bind(sound: Player) {
  abort = new AbortController();
  const signal = abort.signal;

  /** What the track says it runs for, over what the engine guessed — trackLength(). */
  const length = () => trackLength(sound, shown?.meta?.duration);

  const paint = () => {
    const dur = length();
    const cur = sound.currentTime || 0;
    lineEl!.style.setProperty('--np-progress', (dur ? clamp(cur / dur, 0, 1) : 0).toFixed(4));
    elapsedEl!.textContent = clock(cur);
    totalEl!.textContent = clock(dur);
    lineEl!.setAttribute('aria-valuemax', String(Math.round(dur)));
    lineEl!.setAttribute('aria-valuenow', String(Math.round(cur)));
    lineEl!.setAttribute('aria-valuetext', `${clock(cur)} of ${clock(dur)}`);
  };
  const follow = () => { paint(); frame = sound.paused ? 0 : requestAnimationFrame(follow); };
  const setIcon = () => {
    const playing = !sound.paused;
    // .is-paused stops the wave scrolling and cross-fades it into the straight
    // line (chrome.css); the fade runs back when it comes off.
    bar!.classList.toggle('is-paused', !playing);
    playBtn!.innerHTML = playing ? PAUSE_ICON : PLAY_ICON;
    playBtn!.setAttribute('aria-label', playing ? 'Pause' : 'Play');
  };

  // Not per frame: the system's line extrapolates between reports by itself.
  const report = () => publishState(sound, length());
  const on = (type: string, fn: () => void) => sound.addEventListener(type, fn, { signal });
  on('play', () => { setIcon(); report(); if (!frame) frame = requestAnimationFrame(follow); });
  on('pause', () => { setIcon(); paint(); report(); });
  on('loadedmetadata', () => { paint(); report(); });
  // See canvas/transport.ts: a guessed duration is corrected by its own
  // event and nothing else while paused.
  on('durationchange', () => { paint(); report(); });
  on('timeupdate', paint);
  on('seeked', () => { paint(); report(); });

  seekTo = (clientX: number) => {
    const dur = length();
    if (!dur) return;
    const box = lineEl!.getBoundingClientRect();
    if (!box.width) return;
    sound.currentTime = clamp((clientX - box.left) / box.width, 0, 1) * dur;
    paint();
  };

  setIcon();
  paint();
  report();
  if (!sound.paused && !frame) frame = requestAnimationFrame(follow);
}

/** The seek line's keyboard: arrows nudge, Home/End jump, space plays. */
function onSeekKey(e: KeyboardEvent) {
  const np = nowPlaying();
  const sound = np?.el;
  if (!sound) return;
  const step = e.shiftKey ? 1 : 5;
  const dur = trackLength(sound, np?.item?.meta?.duration);
  const set = (to: number) => { if (dur) sound.currentTime = clamp(to, 0, dur); };
  switch (e.key) {
    case 'ArrowRight': case 'ArrowUp': set(sound.currentTime + step); break;
    case 'ArrowLeft': case 'ArrowDown': set(sound.currentTime - step); break;
    case 'Home': set(0); break;
    case 'End': set(dur); break;
    case ' ': case 'Enter': togglePlay(); break;
    default: return;
  }
  e.preventDefault();
  e.stopPropagation();
}

/**
 * Next shows only where the queue would advance by itself, the same test as
 * advanceQueue() in canvas/playlist-queue.ts.
 */
function paintNext() {
  if (!nextBtn) return;
  const q = queueState();
  nextBtn.hidden = !(q.active && q.length > 1 && (q.fromList || playlistOpen()));
}

/**
 * The full player: the lens on a Mobile board or a narrow screen, else the
 * window. Unlike cmds.playlist, a second press on the lens goes back to Feed.
 */
function openPlaylist() {
  if (board.layoutMode === 'mobile') {
    setLens(currentLens() === 'playlist' ? 'feed' : 'playlist');
  } else if (onNarrowScreen()) {
    // setLens first, so the mode switch lands on that lens.
    setLens('playlist');
    setBoardMode('mobile');
  } else {
    togglePlayerWindow();
  }
  paintNext();
}

/**
 * Whether that full player is up. A track that ends starts the next only while
 * it is, asked at the moment it ends.
 */
const playlistOpen = () => (board.layoutMode === 'mobile'
  ? currentLens() === 'playlist'
  : isPlayerWindowOpen());

/** The volume a mute from the menu put away, or 0 when nothing is muted from here. */
let mutedFrom = 0;

/**
 * The right-click rows. Next and the playlist appear exactly when their
 * buttons do, and the mute only where the volume slider does.
 */
function menuEntries(): MenuEntry[] {
  const sound = nowPlaying()?.el;
  const muted = getVolume() === 0;
  return [
    { label: sound?.paused ? 'Play' : 'Pause', action: togglePlay },
    { label: 'Next track', hidden: !nextBtn || nextBtn.hidden, action: queueNext },
    { sep: true },
    {
      label: muted ? 'Unmute' : 'Mute',
      hidden: volumeLocked() || !!sound?.fixedVolume,
      action: () => {
        if (muted) {
          setVolume(mutedFrom || sliderToVolume(0.77));
          mutedFrom = 0;
        } else {
          mutedFrom = getVolume();
          setVolume(0);
        }
      },
    },
    {
      label: playlistOpen() ? 'Close the playlist' : 'Open the playlist',
      hidden: !listBtn || listBtn.hidden,
      action: openPlaylist,
    },
    { sep: true },
    { label: 'Stop and close', action: close },
  ];
}

/** Play or pause whatever the bar is bound to. */
function togglePlay() {
  const sound = nowPlaying()?.el;
  if (!sound) return;
  if (sound.paused) sound.play().catch(reportPlayError);
  else sound.pause();
}

/** One round icon button. */
function ctlBtn(className: string, label: string, icon: string, onClick: () => void) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.setAttribute('aria-label', label);
  b.title = label;
  b.innerHTML = icon;
  b.addEventListener('click', onClick);
  return b;
}

/** Reading offsetWidth between the two forces a style, or there is nothing to transition from. */
function raise() {
  bar!.hidden = false;
  void bar!.offsetWidth;
  bar!.classList.add('is-up');
}

/**
 * Stop and put the bar away. Through clearNowPlaying(), not hide(): a track left
 * on record would never bring the bar back.
 */
function close() {
  nowPlaying()?.el?.pause();
  clearNowPlaying();
}

/** Play the exit, then clear up, so the bar does not go blank before it leaves. */
function hide() {
  // Nothing playing: the lock screen lets go of the last track too.
  publishTrack(null);
  if (!bar || bar.hidden) { teardown(); return; }
  if (leaving) return;                 // already on its way

  bar.classList.remove('is-up');

  // One property, or this fires once per transitioned property and finishes
  // on whichever of opacity/transform the engine ends first.
  const onEnd = (e: TransitionEvent) => { if (e.target === bar && e.propertyName === 'opacity') done(); };
  const done = () => { cancelExit(); bar!.hidden = true; teardown(); };

  bar!.addEventListener('transitionend', onEnd);
  const timer = setTimeout(done, EXIT_CAP);
  leaving = () => {
    clearTimeout(timer);
    bar!.removeEventListener('transitionend', onEnd);
    leaving = 0;
  };
}

/** Call off an exit. Its listener left on would hide the bar as the entry fade ends. */
function cancelExit() {
  if (leaving) leaving();
}

function teardown() {
  abort?.abort();
  abort = null;
  shown = null;
  boundEl = null;
  seekTo = null;
  if (frame) { cancelAnimationFrame(frame); frame = 0; }
  lineEl?.style.setProperty('--np-progress', '0');
  if (elapsedEl) elapsedEl.textContent = '0:00';
  if (totalEl) totalEl.textContent = '0:00';
  if (playBtn) { playBtn.innerHTML = PLAY_ICON; playBtn.setAttribute('aria-label', 'Play'); }
  if (nextBtn) nextBtn.hidden = true;
}

/** What to call it: the title tag, else the name without its extension. */
function name(item: Item): string {
  const title = str(item.meta?.trackTitle) || str(item.meta?.title)
    || (item.name ? baseName(item.name) || item.name : (item.type === 'video' ? 'Video' : 'Audio'));
  const artist = str(item.meta?.artist);
  return artist ? `${title} - ${artist}` : title;
}
