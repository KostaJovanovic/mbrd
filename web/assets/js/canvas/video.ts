// Video on the board: one play button over the picture that hides while
// playing. Seek and mute live in the now-playing bar.

import { registerPlayer } from './audio.ts';
import { toast } from '../notify.ts';
import { PLAY_ICON } from '../media/transport.ts';
import type { Item } from '../board-model.ts';

/**
 * Where a parked video sits (`#t=` in canvas/renderers.ts): at 0 a decoder
 * often paints black. canvas/items.ts must compare `currentTime` against this,
 * not 0, or no desktop video is ever culled.
 */
export const POSTER_TIME = 0.1;

/** The play button for a `<video>` that canvas/renderers.ts made. */
export function buildVideoPlayer(item: Item, video: HTMLVideoElement): HTMLElement {
  const player = document.createElement('div');
  player.className = 'vplayer';

  // Pausing is a tap anywhere on the card (canvas/input.ts).
  const big = document.createElement('button');
  big.type = 'button';
  big.className = 'vbig';
  big.setAttribute('aria-label', 'Play');
  big.innerHTML = PLAY_ICON;

  player.append(big);

  const toggle = () => {
    // Touch devices mount without a source, so a parked video holds no decoder
    // (iOS rations them; a board of live ones crashes the tab). Attach on
    // first play; a no-op on every toggle after that.
    if (!video.src && video.dataset.src) video.src = video.dataset.src;
    if (!video.paused) { video.pause(); return; }
    video.play().catch(err => {
      if (err?.name === 'AbortError') return;   // paused before it began
      toast(err && err.name === 'NotAllowedError'
        ? 'Your browser blocked playback. Allow media for this site'
        : 'Could not play this video');
    });
  };
  big.addEventListener('click', toggle);

  // is-playing also hides the caption plate (a #world `:has()` rule).
  video.addEventListener('play', () => player.classList.add('is-playing'));
  video.addEventListener('pause', () => player.classList.remove('is-playing'));
  video.addEventListener('ended', () => { video.currentTime = 0; });

  registerPlayer(video, item);
  return player;
}
