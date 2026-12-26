// The TV's box, and its day: the TV itself large beside a card about the
// channel, the four plays each channel gets, and the count of active use that says
// when the TV comes on (tv.ts keeps that clock).

import type { Viewport } from '../canvas/viewport.ts';
import { TV_ID } from '../board-model.ts';
import { byId, removeItems, undoAction } from '../state.ts';
import { toast } from '../notify.ts';
import { CHANNELS, followTvCard, setTv, tvClock, tvIsOn, tvUsed } from '../tv.ts';
import { buildTv, paintTvs, setTvChannel, tvChannel } from '../canvas/tv.ts';
import { bus } from '../board-store.ts';
import { el, reducedMotion } from '../util.ts';
import { openModal } from './dialog.ts';
import { openExternal } from './leaving.ts';
import { tourActive } from './tour.ts';

/** How often active use is counted. */
const TICK_MS = 15_000;
/** How many times a channel's clip plays before the next channel. */
const PLAYS = 4;
/** No press, key or move for this long, and nobody is at it. */
const AWAY_MS = 60_000;

let vp: Viewport | null = null;
/** `watched`: seconds the channel on now has been seen for. */
let touched = 0, watched = 0;

export function initTv(viewport: Viewport): void {
  vp = viewport;
  followTvCard();
  bus.on('tv', () => { paintTvs(); if (box()?.open) paintBox(); });
  const opts = { capture: true, passive: true };
  for (const type of ['pointermove', 'pointerdown', 'wheel', 'keydown']) {
    addEventListener(type, () => { touched = Date.now(); }, opts);
  }
  setInterval(countUse, TICK_MS);
  setInterval(watch, 1000);
}

function countUse(): void {
  if (document.visibilityState !== 'visible') return;
  if (document.hasFocus() && Date.now() - touched < AWAY_MS) tvUsed(TICK_MS);
}

function watch(): void {
  if (document.visibilityState !== 'visible' || !tvIsOn() || box()?.open || tourActive() || !inView()) return;
  watched++;
  // Not under a moving hand: it changes once the board is still.
  if (watched < PLAYS * CHANNELS[tvChannel()].seconds || vp?.moving) return;
  watched = 0;
  setTvChannel(tvChannel() + 1);
}

/** Whether a TV is anywhere in the window. */
function inView(): boolean {
  return [...document.querySelectorAll('svg.tv')].some(tv => {
    const r = tv.getBoundingClientRect();
    return r.width > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight;
  });
}

// SAFETY: #tv-box is a <dialog> in index.html; openTv() tests for showModal.
const box = () => el('tv-box') as HTMLDialogElement | null;

/** Look at the TV: it, enlarged, and what it is showing. */
export function openTv(): void {
  const dlg = box();
  if (!dlg || dlg.open || typeof dlg.showModal !== 'function') return;
  const big = buildTv();
  el('tv-big')!.replaceChildren(big);
  paintBox();
  const go = (by: number) => () => { setTvChannel(tvChannel() + by); paintBox(); };
  void openModal(dlg, (signal, close) => {
    el('tv-close')!.addEventListener('click', close, { signal });
    el('tv-prev')!.addEventListener('click', go(-1), { signal });
    el('tv-next')!.addEventListener('click', go(1), { signal });
    el('tv-go')!.addEventListener('click', () => { void openExternal(CHANNELS[tvChannel()].url); }, { signal });
    el('tv-power')!.addEventListener('click', () => { if (tvIsOn()) turnOff(big); else setTv('on'); }, { signal });
    el('tv-remove')!.addEventListener('click', () => { close(); removeTv(); }, { signal });
  }).then(() => { watched = 0; el('tv-big')!.replaceChildren(); });
  // The box itself, so no button opens with a ring round it.
  dlg.focus();
}

/** The picture falls into a line and a dot, as a tube's does, and then it is off. */
function turnOff(big: SVGSVGElement): void {
  const pic = big.querySelector('.tv-pic');
  const off = () => { if (tvIsOn()) setTv('off'); };
  if (!pic || reducedMotion()) { off(); return; }
  pic.animate([
    { transform: 'none', filter: 'brightness(1)' },
    { transform: 'scale(1, 0.012)', filter: 'brightness(4)', offset: 0.5 },
    { transform: 'scale(0.012, 0.012)', filter: 'brightness(6)' },
  ], { duration: 380, easing: 'ease-in' }).onfinish = off;
}

/** Off every board, with the way back a delete has. */
function removeTv(): void {
  if (!byId(TV_ID)) return;
  removeItems([TV_ID]);
  // Refused while the Timeline plays.
  if (!byId(TV_ID)) toast('TV removed from every board', '', undoAction());
}

function paintBox(): void {
  const on = tvIsOn(), at = tvChannel(), { name, kind, text } = CHANNELS[at];
  el('tv-card')!.classList.toggle('is-off', !on);
  el('tv-kind')!.textContent = `Channel ${at + 1} · ${kind}`;
  el('tv-name')!.textContent = on ? name : 'Turned off';
  el('tv-text')!.textContent = on ? text
    : tvClock().state === 'new' ? 'It comes on by itself after a while.' : 'Back in a few days.';
  el('tv-count')!.textContent = `${at + 1} of ${CHANNELS.length}`;
  el('tv-power-word')!.textContent = on ? 'Turn off' : 'Turn on';
  for (const id of ['tv-kind', 'tv-nav', 'tv-go']) el(id)!.hidden = !on;
  el('tv-remove')!.hidden = on;
}
