// The timeline drawn: timeline.ts's step ledger, docked along the foot of the
// window at every width. Its height is --dock, which #viewport and the
// bottom-anchored furniture add to their inset. Play on the left, one mark per
// step or per run of like steps, with a playhead and scrollbar, the rest behind
// a gear and right-click.

import { bus } from '../board-store.ts';
import { toast } from '../notify.ts';
import { SIDEWAYS, capturePointerSafely, formatBytes, icon, readToken } from '../util.ts';
import { readPref, writePref } from '../prefs.ts';
import { baseMs, reducedMotion } from '../canvas/viewport.ts';
import { ARRANGEMENTS, MOBILE_ARRANGEMENTS } from '../arrange/arrangements.ts';
import { openAnchored, menuButton } from './menu.ts';
import type { MenuEntry } from './menu.ts';
import { ask } from './dialog.ts';
import { isGuestBoard } from '../onboarding.ts';
import { together } from '../board-model.ts';
import {
  board,
  timelineSteps, timelineAt, timelineStale, goTo, editStep, stepEditable,
  timelineBytes, trimmable, trimTimeline, describeStep, nameStep, deleteTimeline,
  deleteStepUndoably, deleteAhead, setTimelinePlaying, stepCards, select,
} from '../state.ts';

// The row a delegated click landed on, or null. SAFETY: these listeners are on
// elements inside #timeline-strip, so `target` came off this document.
const rowUnder = (event: Event, selector: string) =>
  (event.target as HTMLElement | null)?.closest<HTMLElement>(selector);

let strip: HTMLElement | null = null;
let track: HTMLElement | null = null;
let rail: HTMLElement | null = null;
let marker: HTMLElement | null = null;
let where: HTMLElement | null = null;
let scrollBar: HTMLElement | null = null;
let thumb: HTMLElement | null = null;
let playButton: HTMLButtonElement | null = null;
/** What the mark under the pointer did, and when. Made on the first one. */
let tip: HTMLElement | null = null;
let tipFor: HTMLElement | null = null;
/** Whether the bar is up. */
let open = false;

// Per device, not per board: whether there is room for the bar is a fact about
// the screen. Absent means never chosen.
const PREF = 'mbrd.timeline';

// How many steps are drawn at once. Past this only the newest show.
const MAX_DOTS = 400;

/** Play replays the history at three and a half steps a second (R33). */
const STEP_MS = Math.round(1000 / 3.5);
/** The replay's timer, or 0 when nothing is playing. */
let playing = 0;

/**
 * What goes inert while Play runs: the tools that edit the board. Find stays,
 * since it only flies the view. The gear goes too, in paintPlay().
 */
const LOCKED = '#toolbar [data-cmd]:not([data-cmd="find"]), #history-ctl, #drawer-btn, #mobile-header-edit-btn';

/** The two faces of the play button. Named constants, so tests/icons.test.js reads both. */
const PLAY = { icon: 'i-tl-play', said: 'Play the history' };
const PAUSE = { icon: 'i-tl-pause', said: 'Pause' };

// The command this module needs, injected to keep commands.ts out of its
// imports. It is `cmds.fit`, so a replay frames the board as the F key does.
interface TimelineCommands {
  fit: () => void;
  /** A step's menu: fly to the cards it changed, leaving the selection alone. */
  zoomToItems: (ids: string[]) => void;
}

let cmds: TimelineCommands | null = null;

/** A phone, for the one decision made on it: the bar starts closed there. */
const phone = () => typeof matchMedia === 'function' && matchMedia(`(max-width: 720px), ${SIDEWAYS}`).matches;

// Each step kind's icon and past-tense words, keyed on the label commit() was
// given. A label with a count matches on its first word. The cards go after the
// words, or where a % is; `alone` names no cards. Icons are symbols in
// web/assets/icons.svg (tests/icons.test.js).
type Kind = { icon: string, said: string, alone?: boolean };
const KINDS: Record<string, Kind> = {
  'Add': { icon: 'i-plus', said: 'Added' },
  'Move': { icon: 'i-move', said: 'Moved' },
  'Nudge': { icon: 'i-move', said: 'Nudged' },
  // nudgeBoard() in ui/board-actions.ts.
  'Nudge board': { icon: 'i-nudge', said: 'Nudged the board apart', alone: true },
  'Resize': { icon: 'i-expand', said: 'Resized' },
  'Reset': { icon: 'i-reset-size', said: 'Reset the size of %' },
  'Delete': { icon: 'i-delete', said: 'Deleted' },
  'Cut': { icon: 'i-delete', said: 'Cut' },
  'Restore': { icon: 'i-restore', said: 'Restored' },
  'Empty': { icon: 'i-delete', said: 'Emptied the bin', alone: true },
  'Duplicate': { icon: 'i-duplicate', said: 'Duplicated' },
  'Paste': { icon: 'i-paste', said: 'Pasted' },
  'Rename': { icon: 'i-rename', said: 'Renamed' },
  // renameBoard() and commitHeader() in state.ts.
  'Rename board': { icon: 'i-rename', said: 'Renamed the board' },
  'Edit header': { icon: 'i-style', said: 'Restyled the header' },
  // commitAppearance() in state.ts, from the Whimsy slider and the Dark box.
  'Whimsy': { icon: 'i-style', said: 'Changed the whimsy', alone: true },
  'Dark': { icon: 'i-style', said: 'Went dark', alone: true },
  'Light': { icon: 'i-style', said: 'Went light', alone: true },
  'Rearrange': { icon: 'i-rearrange', said: 'Rearranged' },
  'Align': { icon: 'i-align-left', said: 'Aligned' },
  'Distribute': { icon: 'i-distribute-h', said: 'Distributed' },
  // matchSizeIds() in commands.ts, from Align & distribute.
  'Same': { icon: 'i-reset-size', said: 'Matched the size of %' },
  'Connect': { icon: 'i-connect', said: 'Joined' },
  'Edit note': { icon: 'i-edit-text', said: 'Wrote in %' },
  'Edit connection': { icon: 'i-connect', said: 'Changed a join' },
  'Remove connection': { icon: 'i-connect', said: 'Unjoined' },
  'Recolour swatch': { icon: 'i-swatch', said: 'Recoloured' },
  // setItemFaded() in state.ts, from a sticky's menu.
  'Low opacity': { icon: 'i-low-opacity', said: 'Faded' },
  'Full opacity': { icon: 'i-low-opacity', said: 'Unfaded' },
  // Keyed off the commit labels in setItemsLocked (state.ts), where the two
  // strings are written and the note about the word lives.
  'Anchor': { icon: 'i-anchor', said: 'Anchored' },
  'Unanchor': { icon: 'i-anchor-off', said: 'Unanchored' },
  'Tag': { icon: 'i-tag', said: 'Tagged' },
  'Untag': { icon: 'i-tag', said: 'Untagged' },
  'Unstick': { icon: 'i-snap', said: 'Unstuck' },
  'Bring': { icon: 'i-front', said: 'Brought % to the front' },
  'Send': { icon: 'i-back', said: 'Sent % to the back' },
  'Stickers': { icon: 'i-sticker', said: 'Added a sticker' },
  // replaceItem() in state.ts, from import/unpack.ts.
  'Unzip': { icon: 'i-arrow-up', said: 'Unzipped' },
  'Open folder': { icon: 'i-arrow-up', said: 'Opened' },
  // swapAssets() in state.ts; 'Optimize board' matches on the first word.
  'Optimize': { icon: 'i-shrink', said: 'Optimized' },
};

/** The one every step that is none of the above falls back to, under its own label. */
const PLAIN: Kind = { icon: 'i-pen', said: '' };

const kindOf = (label: string) =>
  KINDS[label] || KINDS[label.split(' ')[0]] || PLAIN;

// One step as a sentence. A given name wins. Two cards or more are counted, not
// listed, since a run collapses moves of one card into one step.
function sentenceFor(step: Step): string {
  if (step.name) return step.name;
  const kind = kindOf(step.label);
  const { count, name } = describeStep(step);
  const cards = kind.alone ? '' : count > 1 ? `${count} cards` : name;
  if (kind === PLAIN) return cards && !/\d/.test(step.label) ? `${step.label}: ${cards}` : step.label;
  if (kind.said.includes('%')) return kind.said.replace('%', () => cards || 'a card');
  return cards ? `${kind.said} ${cards}` : kind.said;
}

/** What a run of like steps did: the words once, and how many times. */
function runSentence(steps: Step[]): string {
  const { said } = kindOf(steps[0].label);
  return said ? `${said.replace('%', 'cards')} ${steps.length} times` : `${steps[0].label}, ${steps.length} times`;
}

/** Fewer than this are drawn one by one: a run's mark is as wide as two. */
const MIN_RUN = 3;

/** One thing on the track. Positions count from 1, as `at` does; a run's are its
 *  first and its last. `run` is what opens it: the id of its first step. */
export type Cell =
  | { kind: 'day', at: number }
  | { kind: 'step', position: number }
  | { kind: 'run', from: number, to: number, run: string }
  | { kind: 'close', from: number, to: number, run: string };

// The track as cells: a date where a new day starts (none when it is all today),
// and like steps in a row as one. A step with a name, a rule or a fault stands
// alone. `stops` are positions a run may not cross, so the playhead has a gap to
// stand in; the run in `opened` is drawn whole, step by step.
export function cellsOf(steps: Step[], offset: number, stops: number[], opened: string | null): Cell[] {
  const dayOf = (step: Step) => (step.at ? new Date(step.at).toDateString() : '');
  const days = new Set(steps.map(dayOf).filter(Boolean));
  const dated = days.size > 1 || (days.size === 1 && !days.has(new Date().toDateString()));
  const likeness = (step: Step) => (step.name || step.broken || stepEditable(step) ? ''
    : kindOf(step.label).said || step.label);
  const cells: Cell[] = [];
  let day = '';
  for (let i = 0; i < steps.length;) {
    const today = dayOf(steps[i]);
    if (dated && today && today !== day) cells.push({ kind: 'day', at: steps[i].at });
    day = today || day;
    const like = likeness(steps[i]);
    let end = i + 1;
    while (like && end < steps.length && likeness(steps[end]) === like && dayOf(steps[end]) === today) end++;
    const run = steps[i].id;
    const open = run === opened && end - i >= MIN_RUN;
    if (open) cells.push({ kind: 'close', from: offset + i + 1, to: offset + end, run });
    while (i < end) {
      const cut = open ? end : Math.min(end, ...stops.map(p => p - offset).filter(p => p > i));
      if (!open && cut - i >= MIN_RUN) cells.push({ kind: 'run', from: offset + i + 1, to: offset + cut, run });
      else for (let k = i; k < cut; k++) cells.push({ kind: 'step', position: offset + k + 1 });
      i = cut;
    }
  }
  return cells;
}

/** The run drawn step by step, by its first step's id. One at a time. */
let opened: string | null = null;

/** Where the playhead was when it was picked up, or null. A run keeps that gap
 *  through the drag, so the marks hold still under the pointer. */
let heldAt: number | null = null;

function openRun(run: string | null) {
  opened = run;
  render();
}

export function initTimeline(commands: TimelineCommands) {
  // A guest is not told the board's history.
  if (isGuestBoard()) return;
  cmds = commands;
  // The bus first, outside the guard. Besides its last step and a board that goes,
  // only Pause stops a replay (see paintPlay()).
  bus.on('history', () => { if (open) render(); });
  bus.on('readonly', refuseEdit);
  bus.on('board:load', () => {
    pause();
    opened = null;
    if (open) render();
  });
  strip = document.getElementById('timeline-strip');
  if (!strip) return;
  track = strip.querySelector('.tl-track');
  rail = strip.querySelector('.tl-rail');
  marker = strip.querySelector('.tl-marker');
  where = strip.querySelector('.tl-where');
  scrollBar = strip.querySelector('.tl-scroll');
  thumb = strip.querySelector('.tl-thumb');
  playButton = strip.querySelector<HTMLButtonElement>('[data-tl="play"]');
  playButton?.addEventListener('click', () => {
    if (timelineStale()) return;
    if (playing) pause();
    else play();
  });
  const gear = strip.querySelector<HTMLButtonElement>('.tl-gear');
  if (gear) {
    menuButton(gear, () => openAnchored(gear.getBoundingClientRect(), gearEntries(),
      { label: 'Timeline', owner: gear, focus: true }));
  }
  // Delegated: marks come and go on every change.
  track?.addEventListener('click', event => {
    const dot = rowUnder(event, '.tl-step');
    // Not while Play runs, which only Pause stops.
    if (!dot || playing) return;
    const { at, run } = dot.dataset;
    if (!run) { goTo(Number(at)); return; }
    // A run opens to its steps, and its other end closes it.
    const had = dot === document.activeElement;
    openRun(at ? run : null);
    if (had) track?.querySelector<HTMLElement>(`[data-run="${CSS.escape(run)}"]`)?.focus({ preventScroll: true });
  });
  // The words at once, for a pointer and for the keyboard. A finger has none: a
  // held press opens the menu, which starts with them.
  track?.addEventListener('pointerover', event => {
    if (event.pointerType !== 'touch') showTip(rowUnder(event, '.tl-step') ?? null);
  });
  track?.addEventListener('pointerleave', () => showTip(null));
  track?.addEventListener('focusin', event => {
    const dot = rowUnder(event, '.tl-step');
    if (dot?.matches(':focus-visible')) showTip(dot);
  });
  track?.addEventListener('focusout', () => showTip(null));
  track?.addEventListener('keydown', stepKeys);
  // Right-click is the app's menu everywhere on the bar: a mark's own rows, else
  // the gear's.
  strip.addEventListener('contextmenu', event => {
    event.preventDefault();
    if (playing) return;
    showTip(null);
    const dot = rowUnder(event, '.tl-step');
    if (dot?.dataset.at) {
      const position = Number(dot.dataset.at);
      openAnchored(dot.getBoundingClientRect(),
        dot.dataset.run ? runEntries(dot, position) : stepEntries(position), { label: 'Step' });
      return;
    }
    const { clientX: x, clientY: y } = event;
    openAnchored({ left: x, right: x, top: y, bottom: y }, gearEntries(), { label: 'Timeline' });
  });
  // A finger's pan and a trackpad's sideways swipe scroll natively, held to
  // whole steps here.
  track?.addEventListener('scroll', () => { scrollToStep(track!.scrollLeft, false); placeMarker(); paintScroll(); placeTip(); }, { passive: true });
  wireMarker();
  wireScroll();
  new ResizeObserver(() => { writeDock(); fitView(); placeMarker(); paintScroll(); }).observe(strip);
  // On from now on, off to begin with on a phone, then whatever was last chosen here.
  const saved = readPref(PREF);
  if (saved === null ? !phone() : saved === '1') openBar();
}

/** Is the bar up? What the panel's Show timeline box starts from. */
export const timelineShown = () => open;

/** The Timeline button: up or down, remembered on this device. */
export function toggleTimeline() {
  // The bar holds Pause, the one way to stop a replay, so it stays while one runs.
  if (playing) {
    paintToggle();
    toast('Pause the timeline before you hide it');
    return;
  }
  if (open) closeBar(true);
  else openBar(true);
  writePref(PREF, open ? '1' : '0');
}

/** `slide` for a press of the toggle; the bar restored at boot just appears. */
function openBar(slide = false) {
  if (!strip || open) return;
  open = true;
  strip.hidden = false;
  render();
  writeDock();
  paintToggle();
  if (slide) slideDock(true, strip.getBoundingClientRect().height);
}

function closeBar(slide = false) {
  if (!strip || !open) return;
  pause();
  open = false;
  showTip(null);
  // Measured before the dock is let go: the slide goes from here to nothing.
  const h = strip.getBoundingClientRect().height;
  writeDock();
  paintToggle();
  // The slide hides the strip when it has gone; with none, it goes now.
  if (!(slide && slideDock(false, h))) strip.hidden = true;
}

/** The strip's slide in flight, so a press mid-way can take it over. */
let sliding: Animation[] = [];

// Slide the strip in or out with --dock (registered in tokens.css) on the same
// curve, so everything standing on the bar moves with it. False when there is no
// motion and the caller does it at once.
function slideDock(opening: boolean, h: number): boolean {
  const root = document.documentElement;
  const s = strip;
  if (!s || !(h > 0) || reducedMotion()) return false;
  // A press mid-way reverses the slide from where it is.
  if (sliding.length && sliding.every((a) => a.playState === 'running')) {
    if (opening) s.hidden = false;
    for (const a of sliding) a.reverse();
    if (!opening) sliding[1].finished.then(() => { if (!open) s.hidden = true; }, () => {});
    return true;
  }
  for (const a of sliding) a.cancel();
  const easing = readToken('--ease') || 'ease-out';
  const opts = { duration: baseMs(), easing };
  const [shut, up] = [{ translate: '0 100%' }, { translate: '0 0' }];
  sliding = [
    // Animating an inherited property on :root restyles the document and resizes
    // #viewport every frame; still to be measured.
    root.animate([{ '--dock': opening ? '0px' : `${h}px` }, { '--dock': opening ? `${h}px` : '0px' }], opts),
    s.animate(opening ? [shut, up] : [up, shut], opts),
  ];
  // Hidden only if it is still meant to be shut when the slide lands - a
  // press mid-way reverses it and the check finds the bar open again.
  if (!opening) sliding[1].finished.then(() => { if (!open) s.hidden = true; }, () => {});
  return true;
}

/** The bar's height as --dock, or nothing when it is down. */
function writeDock() {
  const root = document.documentElement;
  if (open && strip) root.style.setProperty('--dock', `${Math.round(strip.getBoundingClientRect().height)}px`);
  else root.style.removeProperty('--dock');
}

/** Whichever Timeline buttons are on screen say whether the bar is up, and so
 *  does the panel's box: the panel repaints on nothing the bar announces. */
function paintToggle() {
  for (const button of document.querySelectorAll('[data-cmd="timeline"]')) {
    button.setAttribute('aria-pressed', String(open));
  }
  const box = document.getElementById('opt-timeline');
  if (box instanceof HTMLInputElement) box.checked = open;
}

/**
 * The arrow keys walk the history from a focused mark, since the bar keeps no
 * step buttons: Left and Right one step, Home and End to either end.
 */
function stepKeys(event: KeyboardEvent) {
  if (timelineStale() || playing) return;
  const at = timelineAt();
  const last = timelineSteps().length;
  const target = event.key === 'ArrowLeft' ? at - 1
    : event.key === 'ArrowRight' ? at + 1
      : event.key === 'Home' ? 0
        : event.key === 'End' ? last
          : null;
  if (target === null) return;
  event.preventDefault();
  if (target >= 0 && target <= last && target !== at) goTo(target);
  // render() redrew the mark that had it, so the focus goes to the one the board is at.
  // It is in view already (fitView), and a focus that scrolled would land
  // between two steps.
  track?.querySelector<HTMLElement>('.tl-step.is-at')?.focus({ preventScroll: true });
}

// Frame the board after every replayed step, or later work happens off screen.
// The animated move outlasts STEP_MS, so the camera eases rather than cuts, and
// costs nothing when the target is unchanged.
const frameBoard = () => cmds?.fit();

/** Replay from here to the newest step, or from the start when there is nothing ahead. */
function play() {
  if (!timelineSteps().length || (timelineAt() >= timelineSteps().length && !goTo(0))) return;
  frameBoard();
  playing = window.setInterval(() => {
    const at = timelineAt();
    if (at < timelineSteps().length) goTo(at + 1);
    frameBoard();
    if (timelineAt() >= timelineSteps().length) pause();
  }, STEP_MS);
  setTimelinePlaying(true);
  paintPlay();
}

function pause() {
  if (!playing) return;
  clearInterval(playing);
  playing = 0;
  setTimelinePlaying(false);
  paintPlay();
}

/** An edit the replay refused (history.ts), said once in a while, not per try. */
let refusedAt = 0;
function refuseEdit() {
  const now = Date.now();
  if (now - refusedAt < 2500) return;
  refusedAt = now;
  if (together()) { toast('The timeline cannot be moved while other people are on the board'); return; }
  toast('The board cannot change while the timeline plays', '', { label: 'Pause', run: pause });
}

/** Stop a replay, for a message that refused something because one was running. */
export { pause as pauseTimeline };

function paintPlay() {
  // The board is read-only while Play runs, and so is the chrome that edits
  // it, and the gear, whose rows would stop or rewrite the replay.
  document.documentElement.classList.toggle('is-replaying', !!playing);
  for (const el of document.querySelectorAll(LOCKED)) el.toggleAttribute('inert', !!playing);
  const gear = strip?.querySelector<HTMLButtonElement>('.tl-gear');
  if (gear) gear.disabled = !!playing;
  if (!playButton) return;
  const face = playing ? PAUSE : PLAY;
  playButton.replaceChildren(icon(face.icon));
  playButton.title = face.said;
  playButton.setAttribute('aria-label', face.said);
  playButton.setAttribute('aria-pressed', String(!!playing));
}

/** The marks on the track, in order, each under everything it was drawn from. */
let marks = new Map<string, HTMLElement>();

function render() {
  if (!strip || !track || !where) return;
  const steps = timelineSteps();
  const at = timelineAt();
  const stale = timelineStale();
  strip.classList.toggle('is-stale', stale);

  const shown = steps.length > MAX_DOTS ? steps.slice(-MAX_DOTS) : steps;
  const offset = steps.length - shown.length;

  // An edit changes a few marks of up to four hundred, so only those are redrawn.
  const before = marks;
  marks = new Map();
  const draw = (parts: unknown[], make: () => HTMLElement) => {
    const key = JSON.stringify(parts);
    marks.set(key, before.get(key) ?? make());
  };
  const mark = (step: Step | null, position: number, label: string) => {
    draw([position, Math.sign(position - at), label,
      step && [whenOf(step.at), step.label, stepEditable(step), step.broken, !!step.name]],
    () => dotFor(step, position, at, label));
  };
  // The start mark only when the start is what's shown - otherwise the
  // leftmost mark would claim to be the beginning while sitting a thousand
  // steps from its neighbour.
  if (!offset) mark(null, 0, 'Where this board started');
  for (const cell of cellsOf(shown, offset, heldAt === null ? [at] : [at, heldAt], opened)) {
    if (cell.kind === 'day') {
      const day = DAY.format(new Date(cell.at));
      draw(['day', cell.at, day], () => dayFor(day));
    } else if (cell.kind === 'step') {
      const step = steps[cell.position - 1];
      mark(step, cell.position, sentenceFor(step));
    } else {
      const inside = steps.slice(cell.from - 1, cell.to);
      const said = runSentence(inside);
      const when = spanOf(inside);
      draw([cell, Math.sign(cell.to - at), said, when], () => runFor(cell, inside, at, said, when));
    }
  }
  for (const [key, dot] of before) if (!marks.has(key)) dot.remove();
  let next = track.firstElementChild;
  for (const dot of marks.values()) {
    if (dot === next) next = dot.nextElementSibling;
    else track.insertBefore(dot, next);
  }

  // Words only on a stale history; the playhead and marks say the rest.
  where.textContent = stale ? 'Does not match' : '';
  where.title = stale ? 'This history does not match this board' : '';
  // Nothing to play with no steps, and nothing works on a stale history.
  if (playButton) playButton.disabled = stale || !steps.length;
  fitView();
  placeMarker();
  paintScroll();
  if (tipFor && !tipFor.isConnected) showTip(null);
}

// One mark and its gap: the scroll step. The track moves and is sized in whole
// steps, so no mark is cut. A run and a date are two wide. 0 while the bar is down.
function pitch(): number {
  if (!track?.offsetWidth) return 0;
  const style = getComputedStyle(track);
  return parseFloat(style.getPropertyValue('--tl-cell')) + (parseFloat(style.columnGap) || 0);
}

/** Where each thing on the track starts, from the first: whole steps. */
const startsOf = (cells: HTMLElement[]) => cells.map(cell => cell.offsetLeft - cells[0].offsetLeft);

// Scroll to the whole step nearest `left`. `hold` keeps the current step in view,
// for every scroll the page makes; the reader's own scrolls pass false.
function scrollToStep(left: number, hold = true) {
  if (!track) return;
  const p = pitch();
  if (!p) { track.scrollLeft = left; return; }
  const room = track.scrollWidth - track.clientWidth;
  const cells = [...track.querySelectorAll<HTMLElement>('.tl-step, .tl-day')];
  if (!cells.length) return;
  const starts = startsOf(cells);
  let to = Math.round(left / p) * p;
  const at = hold ? cells.findIndex(cell => cell.classList.contains('is-at')) : -1;
  if (at >= 0) {
    const after = starts[at] + cells[at].offsetWidth + (p - parseFloat(getComputedStyle(track).getPropertyValue('--tl-cell')));
    to = Math.min(starts[at], Math.max(after - Math.round(track.clientWidth / p) * p, to));
  }
  // Never from the middle of a wide one: on to the next.
  to = starts.find(start => start >= to) ?? to;
  to = Math.max(0, Math.min(room, to));
  if (track.scrollLeft !== to) track.scrollLeft = to;
}

// Size the track and scrollbar to whole steps and keep the current step in view.
// Run on every render and width change.
function fitView() {
  if (!track || !rail || !scrollBar) return;
  const p = pitch();
  if (!p) return;
  const width = `${Math.max(1, Math.floor(rail.clientWidth / p)) * p}px`;
  track.style.width = width;
  scrollBar.style.width = width;
  // Where it is, held to the current step: the playhead's gap after the last
  // whole step is inside the view, because the view is whole steps wide.
  scrollToStep(track.scrollLeft);
}

/**
 * The playhead, in the gap after the step the board stands on, so the mark to
 * its left is the last step shown. Hidden when that gap is scrolled away. The
 * track starts at the rail's left edge and may stop short of its right.
 */
function placeMarker() {
  if (!marker || !track || !rail) return;
  const dot = track.querySelector<HTMLElement>('.tl-step.is-at');
  if (!dot) { marker.hidden = true; return; }
  const box = rail.getBoundingClientRect();
  const x = gapAfter(dot) - box.left;
  marker.hidden = x < 0 || x > track.clientWidth;
  marker.style.left = `${x}px`;
}

/** The screen x of the middle of the gap after a mark: where the playhead stands for it. */
function gapAfter(dot: HTMLElement): number {
  const right = dot.getBoundingClientRect().right;
  const next = dot.nextElementSibling;
  if (next) return (right + next.getBoundingClientRect().left) / 2;
  const gap = track ? parseFloat(getComputedStyle(track).columnGap) || 0 : 0;
  return right + gap / 2;
}

/** The narrowest the scrollbar's thumb is drawn, in pixels, so it stays a thing to hold. */
const MIN_THUMB = 24;

// The scrollbar, drawn by the page: native ones differ (Windows desktop draws a
// grey slab). It sits above the marks.
function paintScroll() {
  if (!track || !scrollBar || !thumb) return;
  const room = track.scrollWidth - track.clientWidth;
  // The view is whole steps wide, so only a two-wide mark can lie across its
  // edge, and that one waits until there is room for all of it.
  const cells = [...track.querySelectorAll<HTMLElement>('.tl-step, .tl-day')];
  const starts = startsOf(cells);
  const edges = [track.scrollLeft, track.scrollLeft + track.clientWidth];
  cells.forEach((cell, i) => {
    // A pixel's grace: a zoomed page scrolls to fractions.
    cell.classList.toggle('is-cut', edges.some(edge => starts[i] < edge - 1 && starts[i] + cell.offsetWidth > edge + 1));
  });
  scrollBar.classList.toggle('is-idle', room < 1);
  if (room < 1) return;
  const bar = scrollBar.clientWidth;
  const size = Math.max(MIN_THUMB, bar * track.clientWidth / track.scrollWidth);
  thumb.style.width = `${size}px`;
  thumb.style.transform = `translateX(${(bar - size) * track.scrollLeft / room}px)`;
}

/**
 * The scrollbar's three ways in: drag the thumb, press the bar beside it to
 * bring that part into view, or turn a mouse wheel over the steps.
 */
function wireScroll() {
  const bar = scrollBar;
  const grip = thumb;
  const list = track;
  if (!bar || !grip || !list) return;
  grip.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    capturePointerSafely(grip, event.pointerId);
    grip.classList.add('is-dragging');
    const from = event.clientX;
    const start = list.scrollLeft;
    // Pixels of track per pixel of thumb travel.
    const rate = (list.scrollWidth - list.clientWidth) / Math.max(1, bar.clientWidth - grip.offsetWidth);
    const move = (e: PointerEvent) => { scrollToStep(start + (e.clientX - from) * rate, false); };
    const up = () => {
      grip.classList.remove('is-dragging');
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', up);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
  });
  bar.addEventListener('pointerdown', event => {
    if (event.button !== 0 || event.target === grip) return;
    const box = bar.getBoundingClientRect();
    const share = (event.clientX - box.left) / Math.max(1, box.width);
    scrollToStep(share * list.scrollWidth - list.clientWidth / 2, false);
  });
  // A wheel scrolls a whole step at a time. Trackpad turns add up; one Firefox
  // wheel line is a step.
  let spun = 0;
  list.addEventListener('wheel', event => {
    if (event.deltaX || !event.deltaY || list.scrollWidth <= list.clientWidth) return;
    event.preventDefault();
    const p = pitch();
    if (!p) return;
    spun += event.deltaMode === 1 ? event.deltaY * p : event.deltaY;
    const by = Math.trunc(spun / p);
    if (!by) return;
    spun -= by * p;
    scrollToStep(list.scrollLeft + by * p, false);
  }, { passive: false });
}

/**
 * Dragging the marker goes to the step nearest the pointer, a frame at a
 * time. The marker snaps to each step as the board arrives there, since
 * render() puts it back over the step it stands on.
 */
function wireMarker() {
  const handle = marker;
  if (!handle) return;
  handle.addEventListener('pointerdown', event => {
    if (timelineStale() || playing || event.button !== 0) return;
    event.preventDefault();
    capturePointerSafely(handle, event.pointerId);
    handle.classList.add('is-dragging');
    heldAt = timelineAt();
    let frame = 0;
    const move = (e: PointerEvent) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const at = nearestStep(e.clientX);
        if (at !== null && at !== timelineAt()) goTo(at);
      });
    };
    const up = () => {
      cancelAnimationFrame(frame);
      handle.classList.remove('is-dragging');
      heldAt = null;
      render();
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  });
}

/** The position whose playhead gap is nearest a screen x, or null with no mark drawn. */
function nearestStep(x: number): number | null {
  if (!track) return null;
  let best: number | null = null;
  let gap = Infinity;
  for (const dot of track.querySelectorAll<HTMLElement>('.tl-step[data-at]')) {
    const d = Math.abs(gapAfter(dot) - x);
    if (d < gap) { gap = d; best = Number(dot.dataset.at); }
  }
  return best;
}

// Name the step at `position` (from the gear, the current one). A named step is
// kept when old history is trimmed.
async function namePoint(position = timelineAt()) {
  if (!position || timelineStale()) return;
  const step = timelineSteps()[position - 1];
  if (!step) return;
  const named = !!step.name;
  const given = await ask({
    title: named ? 'Rename this point' : 'Name this point',
    body: 'A name makes this step a landmark on the Timeline, and keeps it from'
      + ' being folded away when an old history is trimmed.',
    go: named ? 'Rename' : 'Name it',
    field: { value: step.name || '', placeholder: sentenceFor(step), maxLength: 120 },
  });
  // An empty box is an answer: "take the name off this one". The step is
  // found again by id: the history can change while the dialog is open.
  if (given === null) return;
  const index = timelineSteps().indexOf(step);
  if (index >= 0) nameStep(given, index);
}

/**
 * What the right-click on a mark offers, under what it did: go there, change its rule where it
 * has one, name it, delete it. The start mark is a position, not a step, so
 * it has only the first. A stale history offers nothing that changes it.
 */
function stepEntries(position: number): MenuEntry[] {
  const at = timelineAt();
  const stale = timelineStale();
  const step = position ? timelineSteps()[position - 1] : null;
  const edits = step && !stale ? editEntries(position - 1) : [];
  const entries: MenuEntry[] = [...saidEntries(
    step ? sentenceFor(step) : 'Where this board started', step ? whenOf(step.at) : ''), {
    label: position ? 'Go to this step' : 'Go to the start',
    disabled: position === at || stale,
    action: () => { goTo(position); },
  }];
  if (edits.length) entries.push({ sep: true }, ...edits);
  if (!step || stale) return entries;
  // What the step changed, as the board stands now. Not while Play runs: the
  // board is read-only then, and the camera is the replay's.
  const touched = playing ? [] : stepCards(step);
  if (touched.length) {
    entries.push(
      { sep: true },
      { label: 'Select what this changed', icon: 'i-select-all', action: () => select(touched) },
      { label: 'Zoom to it', icon: 'i-zoom-to', action: () => cmds?.zoomToItems(touched) },
    );
  }
  entries.push(
    { sep: true },
    { label: step.name ? 'Rename this step' : 'Name this step', action: () => { void namePoint(position); } },
    {
      label: 'Delete this step',
      danger: true,
      action: () => {
        // At once, as Remove stop is in the tour editor, with the way back on the
        // toast; the two larger deletes ask first instead.
        const index = timelineSteps().indexOf(step);
        const back = index >= 0 ? deleteStepUndoably(index) : null;
        if (back) {
          toast('Step deleted', '', { label: 'Undo', run: () => {
            if (!back()) toast('The timeline has changed since. The step stays deleted');
          } });
        }
      },
    },
  );
  return entries;
}

/** A mark's menu starts with what it did: a finger gets no tip. */
const saidEntries = (said: string, when: string): MenuEntry[] =>
  [{ label: said, hint: when || undefined, disabled: true }, { sep: true }];

/** A run's rows: into it, or to its end. */
function runEntries(dot: HTMLElement, position: number): MenuEntry[] {
  return [
    ...saidEntries(dot.dataset.said ?? '', dot.dataset.when ?? ''),
    { label: 'Show each step', action: () => openRun(dot.dataset.run ?? null) },
    {
      label: 'Go to the last one',
      disabled: position === timelineAt() || timelineStale(),
      action: () => { goTo(position); },
    },
  ];
}

// The gear's rows, also a right-click off the marks: name point, trim, delete
// steps ahead, delete history, hide; then the history's size. Rows that cannot
// act are absent. The trim folds steps older than 30 days, never past a named
// point. A stale history offers only Delete.
function gearEntries(): MenuEntry[] {
  const steps = timelineSteps();
  const at = timelineAt();
  const count = trimmable();
  const ahead = steps.length - at;
  return [
    {
      label: steps[at - 1]?.name ? 'Rename this point' : 'Name this point',
      hidden: !at || timelineStale(),
      action: () => { void namePoint(); },
    },
    {
      label: `Fold in ${count} step${count === 1 ? '' : 's'} older than 30 days`,
      hidden: !count,
      action: () => {
        const went = trimTimeline();
        if (went) toast(`Folded ${went} step${went === 1 ? '' : 's'} into the starting state`);
        if (open) render();
      },
    },
    {
      label: `Delete ${ahead} step${ahead === 1 ? '' : 's'} after this point`,
      danger: true,
      hidden: !ahead || timelineStale(),
      action: () => { void deleteFuture(); },
    },
    { label: 'Delete timeline', danger: true, hidden: !steps.length, action: () => { void deleteHistory(); } },
    // The toast says where to get the bar back, since nothing is left on screen.
    {
      label: 'Hide timeline',
      action: () => {
        if (!open) return;
        toggleTimeline();
        toast('Timeline hidden - Show timeline in the sidebar brings it back');
      },
    },
    { sep: true },
    {
      label: `${steps.length} step${steps.length === 1 ? '' : 's'}, ${formatBytes(timelineBytes())}`,
      disabled: true,
    },
  ];
}

// Delete the whole history, after asking. The board does not change.
async function deleteHistory() {
  const answer = await ask({
    title: 'Delete the timeline?',
    body: 'You are about to delete your entire timeline. There is no going back. Are you sure?',
    go: "Yes, I'm sure",
  });
  if (answer !== 'go') return;
  pause();
  deleteTimeline();
  toast('Timeline deleted');
}

/**
 * Delete every step after the point the board stands on, after asking. The
 * board does not change; what goes is the way forward from it.
 */
async function deleteFuture() {
  const ahead = timelineSteps().length - timelineAt();
  if (ahead <= 0) return;
  const answer = await ask({
    title: 'Delete the steps after this point?',
    body: `The ${ahead === 1 ? 'step' : `${ahead} steps`} after this point will be deleted.`
      + ' The board stays as it is now. There is no going back.',
    go: 'Delete',
  });
  if (answer !== 'go') return;
  pause();
  const went = deleteAhead();
  if (went) toast(`Deleted ${went} step${went === 1 ? '' : 's'}`);
}

type Step = ReturnType<typeof timelineSteps>[number];

// Menu rows for a step's editable parameter, one per value; choosing one rewrites
// the step and replays what follows. No rule, no menu. These tables duplicate the
// commands'; worth fixing past three ops.
const CHOICES: Record<string, { key: string, rows: { value: string, label: string }[] }> = {
  align: {
    key: 'edge',
    rows: [
      { value: 'left', label: 'Align left' },
      { value: 'hcenter', label: 'Align centre' },
      { value: 'right', label: 'Align right' },
      { value: 'top', label: 'Align top' },
      { value: 'vcenter', label: 'Align middle' },
      { value: 'bottom', label: 'Align bottom' },
    ],
  },
  distribute: {
    key: 'axis',
    rows: [
      { value: 'x', label: 'Space out across' },
      { value: 'y', label: 'Space out down' },
    ],
  },
  matchSize: {
    key: 'axis',
    rows: [
      { value: 'w', label: 'Same width' },
      { value: 'h', label: 'Same height' },
    ],
  },
  arrange: {
    key: 'name',
    // Read from the catalogue rather than listed - arrange/arrangements.ts
    // is the list, and a copy here would silently miss the newest entry.
    rows: [],
  },
};

function editEntries(index: number): MenuEntry[] {
  const step = timelineSteps()[index];
  if (!step || !stepEditable(step)) return [];
  const spec = CHOICES[step.op!.name];
  if (!spec) return [];
  // The catalogue for this board's mode: a Mobile column cannot make Desktop
  // shapes, and mobileArrangement() would silently coerce them to `fit`.
  const catalogue = board.layoutMode === 'mobile' ? MOBILE_ARRANGEMENTS : ARRANGEMENTS;
  const rows = spec.rows.length
    ? spec.rows
    : catalogue.map(a => ({ value: a.id, label: a.label }));
  const current = String(step.op!.params[spec.key] ?? '');
  return rows.map(row => ({
    label: row.label,
    check: row.value === current,
    action: () => { editStep(index, { [spec.key]: row.value }); },
  }));
}

// One mark, built with createElement so a step's label needs no escaping.
// Anything new it reads goes into render()'s key too, or the mark stays stale.
function dotFor(step: Step | null, position: number, at: number, label: string) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tl-step';
  button.dataset.at = String(position);
  say(button, label, step ? whenOf(step.at) : '');
  button.setAttribute('role', 'option');
  button.setAttribute('aria-selected', String(position === at));
  if (position === at) button.classList.add('is-at');
  if (position > at) button.classList.add('is-ahead');
  if (step) {
    // Sealed is the default: a square mark carries a difference, a round one
    // carries an editable rule - the distinction between a right-click that
    // does something and one that doesn't.
    if (stepEditable(step)) button.classList.add('is-ruled');
    else button.classList.add('is-sealed');
    if (step.broken) button.classList.add('is-broken');
    if (step.name) button.classList.add('is-named');
  }
  const dot = document.createElement('span');
  dot.className = 'tl-dot';
  // The start of the board keeps a plain mark - a position, not an event,
  // so no verb to draw.
  if (step) dot.append(icon(kindOf(step.label).icon));
  button.append(dot);
  return button;
}

/** What a mark says beyond its glyph - which card, and when - for the tip, its
 *  menu and a screen reader. */
function say(dot: HTMLElement, said: string, when: string) {
  dot.dataset.said = said;
  dot.dataset.when = when;
  dot.setAttribute('aria-label', when ? `${said}, ${when}` : said);
}

/** A run's mark, its glyph and how many; or, once it is open, what closes it. */
function runFor(cell: Extract<Cell, { run: string }>, steps: Step[], at: number, said: string, when: string) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tl-step';
  button.dataset.run = cell.run;
  button.setAttribute('role', 'option');
  const dot = document.createElement('span');
  dot.className = 'tl-dot';
  if (cell.kind === 'close') {
    say(button, `Close these ${steps.length} steps`, '');
    button.setAttribute('aria-selected', 'false');
    dot.append(icon('i-chevron-left'));
  } else {
    say(button, said, when);
    button.dataset.at = String(cell.to);
    button.classList.add('tl-run');
    button.classList.toggle('is-at', cell.to === at);
    button.classList.toggle('is-ahead', cell.to > at);
    button.setAttribute('aria-selected', String(cell.to === at));
    dot.append(icon(kindOf(steps[0].label).icon), String(steps.length));
  }
  button.append(dot);
  return button;
}

/** The date a new day starts under. */
function dayFor(day: string) {
  const label = document.createElement('span');
  label.className = 'tl-day';
  label.append(document.createElement('span'));
  label.firstElementChild!.textContent = day;
  return label;
}

/** The tip over a mark, or none. */
function showTip(dot: HTMLElement | null) {
  tipFor = dot;
  if (!dot) { if (tip) tip.hidden = true; return; }
  if (!tip) {
    tip = document.createElement('div');
    tip.className = 'tl-tip';
    // The mark's own label says it to a screen reader.
    tip.setAttribute('aria-hidden', 'true');
    tip.append(document.createElement('span'), document.createElement('span'));
    document.body.append(tip);
  }
  tip.children[0].textContent = dot.dataset.said ?? '';
  tip.children[1].textContent = dot.dataset.when ?? '';
  tip.hidden = false;
  placeTip();
}

/** Centred over its mark, inside the window. */
function placeTip() {
  if (!tip || !tipFor || !strip || tip.hidden) return;
  const box = tipFor.getBoundingClientRect();
  const half = tip.offsetWidth / 2;
  const x = Math.max(half + 8, Math.min(innerWidth - half - 8, box.left + box.width / 2));
  tip.style.left = `${Math.round(x - half)}px`;
  tip.style.bottom = `${Math.round(innerHeight - strip.getBoundingClientRect().top + 6)}px`;
}

// icon() comes from ui/menu.ts: a local copy made an HTML-namespace <svg> that
// drew nothing.

// When a step happened, shortest form: the time today, date and time before.
function whenOf(stamp: number): string {
  if (!stamp) return '';
  const then = new Date(stamp);
  const time = CLOCK.format(then);
  if (then.toDateString() === new Date().toDateString()) return time;
  return `${DAY.format(then)} ${time}`;
}
/** When a run happened: its first time to its last, on the one day it is on. */
function spanOf(steps: Step[]): string {
  const [first, last] = [steps[0].at, steps[steps.length - 1].at];
  if (!first || !last) return '';
  const end = CLOCK.format(new Date(last));
  return CLOCK.format(new Date(first)) === end ? whenOf(first) : `${whenOf(first)} to ${end}`;
}
// Kept: toLocaleTimeString() builds one of these per call, and a render asks per step.
const CLOCK = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const DAY = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' });
