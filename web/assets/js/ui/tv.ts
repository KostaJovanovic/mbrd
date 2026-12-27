// The TV's box, and its day: the TV itself large beside a card about the
// channel, the four plays each channel gets, and the count of active use that says
// when the TV comes on (tv.ts keeps that clock).

import { farZoom, type Viewport } from '../canvas/viewport.ts';
import { TV_ID } from '../board-model.ts';
import { byId, removeItems, undoAction } from '../state.ts';
import { toast } from '../notify.ts';
import { arriveTv, CHANNELS, followTvCard, setTv, tvClock, tvIsOn, tvLink, tvUsed } from '../tv.ts';
import { buildTv, paintTvs, setTvChannel, tvChannel } from '../canvas/tv.ts';
import { bus } from '../board-store.ts';
import { el, reducedMotion } from '../util.ts';
import { openModal } from './dialog.ts';
import { openExternal } from './leaving.ts';
import { tourActive } from './tour.ts';
import { playTv, type TvPlay } from './tv-play.ts';

/** How often active use is counted. */
const TICK_MS = 15_000;
/** How many times a channel's clip plays before the next channel. */
const PLAYS = 4;
/** No press, key or move for this long, and nobody is at it. */
const AWAY_MS = 60_000;

let vp: Viewport | null = null;
/** The TV in the box, while it is open. */
let live: TvPlay | null = null;
/** `watched`: seconds the channel on now has been seen for. */
let touched = 0, watched = 0;

export function initTv(viewport: Viewport): void {
  vp = viewport;
  followTvCard();
  bus.on('tv', () => { paintTvs(); live?.wake(); if (box()?.open) paintBox(); });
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
  // Held still when zoomed far out (tv.css), so nothing plays.
  if (vp && vp.zoom < farZoom()) return;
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
  const power = () => { if (tvIsOn()) turnOff(big); else turnOn(big); };
  live = playTv(big, { changed: paintBox, power });
  el('tv-keys')!.replaceChildren(...CHANNELS.map((c, i) => {
    const key = document.createElement('button');
    key.type = 'button';
    key.textContent = String(i + 1);
    key.title = c.name;
    key.setAttribute('aria-label', `Channel ${i + 1}, ${c.name}`);
    key.addEventListener('click', () => live?.go(i));
    return key;
  }));
  paintBox();
  void openModal(dlg, (signal, close) => {
    el('tv-close')!.addEventListener('click', close, { signal });
    el('tv-go')!.addEventListener('click', () => { void openExternal(CHANNELS[live?.channel() ?? tvChannel()].url); }, { signal });
    el('tv-power')!.addEventListener('click', power, { signal });
    el('tv-remove')!.addEventListener('click', () => { close(); removeTv(); }, { signal });
  }, { hold: () => !!live?.busy() }).then(() => { watched = 0; live?.stop(); live = null; el('tv-big')!.replaceChildren(); forgetLink(); });
  // The box itself, so no button opens with a ring round it.
  dlg.focus();
}

/** Follow #tv in the address, now and when it changes: the TV on, on the board and open. */
export function initTvLink(): void {
  const follow = () => {
    const to = tvLink(location.hash);
    if (to === null) return;
    if (!byId(TV_ID)) {
      setTv('on');
      arriveTv();
      bus.emit('items', { added: [TV_ID], removed: [] });
    }
    // After the card, whose arrival puts back the clock of a deleted one.
    if (!tvIsOn()) setTv('on');
    if (live) { if (to >= 0) live.go(to); return; }
    if (to >= 0) setTvChannel(to);
    openTv();
  };
  addEventListener('hashchange', follow);
  follow();
}

/** Closed: a reload does not open it again, and the same link works twice. */
function forgetLink(): void {
  if (tvLink(location.hash) !== null) history.replaceState(null, '', location.pathname + location.search);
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
  ], { duration: 130, easing: 'ease-in' }).onfinish = off;
}

/** A line across the glass that opens into the picture. */
function turnOn(big: SVGSVGElement): void {
  setTv('on');
  if (reducedMotion()) return;
  big.querySelector('.tv-pic')!.animate([
    { transform: 'scale(0.4, 0.008)', filter: 'brightness(5)' },
    { transform: 'scale(1, 0.012)', filter: 'brightness(4)', offset: 0.35 },
    { transform: 'none', filter: 'brightness(1)' },
  ], { duration: 150, easing: 'ease-out' });
}

/** Off every board, with the way back a delete has. */
function removeTv(): void {
  if (!byId(TV_ID)) return;
  removeItems([TV_ID]);
  // Refused while the Timeline plays.
  if (!byId(TV_ID)) toast('TV removed from every board', '', undoAction());
}

function paintBox(): void {
  const on = tvIsOn(), at = live?.channel() ?? tvChannel(), { name, text, picture, url } = CHANNELS[at];
  el('tv-card')!.classList.toggle('is-off', !on);
  el('tv-name')!.textContent = on ? name : 'Turned off';
  el('tv-text')!.textContent = on ? text
    : tvClock().state === 'new' ? 'It comes on by itself after a while.' : 'Back in a few days.';
  // SAFETY: #tv-head is an <a> round an <img> in index.html. leaving.ts asks before it is followed.
  const head = el('tv-head') as HTMLAnchorElement;
  head.hidden = !on;
  head.href = url;
  head.setAttribute('aria-label', `Visit ${name}`);
  if (on) head.querySelector('img')!.src = `assets/img/tv/${picture}-head.webp`;
  for (const [i, key] of [...el('tv-keys')!.children].entries()) key.setAttribute('aria-pressed', String(i === at));
  el('tv-power-word')!.textContent = on ? 'Turn off' : 'Turn on';
  el('tv-keys')!.hidden = !on;
  el('tv-go')!.hidden = !on;
  el('tv-remove')!.hidden = on;
}
