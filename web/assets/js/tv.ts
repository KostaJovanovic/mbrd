// The TV: one per device, on every board once it is due. Its clock (on, off,
// removed, and when it comes back) is in localStorage; a board keeps only the
// card, which is its place. Base layer: never imports state.ts.

import { bus, selection } from './board-store.ts';
import { board, byId, dropIdIndex, isTv, makeItem, topZ, TV_ID } from './board-model.ts';
import { itemBounds, latticeBox, TV_CELLS } from './geometry.ts';
import { baseStep, placeMobileItems } from './layout.ts';
import { notUsersBoard } from './onboarding.ts';
import { readPrefJSON, readPref, writePref } from './prefs.ts';
import { isRecord } from './util.ts';

/** What the TV shows. Shipped with the app: nothing is fetched. `picture` names
 *  an ad in assets/img/tv: the clip (.avif), its still (.webp) and the
 *  site's own preview picture for the card (-head.webp). `seconds` is
 *  one play of the clip. */
export type Channel = { name: string, kind: string, text: string, url: string, picture: string, seconds: number };

export const CHANNELS: readonly Channel[] = [
  { name: 'Kosta’s corner', kind: 'Ours', picture: 'kosta', seconds: 9.75, url: 'https://valjdakosta.com',
    text: 'A personal site made entirely for fun: photos, music, a mosaic, favourite things, and a guestbook to sign.' },
  { name: 'Links', kind: 'Ours', picture: 'links', seconds: 8, url: 'https://link.valjdakosta.com',
    text: 'Every project and profile on one page: the websites, the Analyser, the photos, the playlist and the faculty forum.' },
  { name: 'Omar Žunić', kind: 'A friend', picture: 'omar', seconds: 9, url: 'https://omarzunic.com/',
    text: 'A full-stack engineer and tech lead from Livno. Work, projects and a CV, under a mountain with its real time and weather.' },
  { name: 'Analyser', kind: 'Ours', picture: 'analyser', seconds: 8, url: 'https://analyser.valjdakosta.com',
    text: 'Opens over 1,440 kinds of files, from photos and sound to 3D models, and shows what is inside them. Nothing is uploaded.' },
  { name: 'Horse Tinder', kind: 'Ours', picture: 'horse', seconds: 8.25, url: 'https://horsetinder.valjdakosta.com',
    text: 'Tinder for horses. Swipe through every horse within 20 furlongs, send a whinny, and find your stable relationship.' },
];

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

/** When it comes on, in active use and in days. Every number that decides it is here. */
export const RETURN = {
  /** The very first time. */
  first: 25 * MINUTE,
  /** Off for this long, and used this much. */
  soon: { after: 3 * DAY, use: 2 * HOUR },
  /** Failing that, off for this long, and used this much. */
  late: { after: 7 * DAY, use: HOUR },
};

/** `new` has never been on. */
export type TvState = 'new' | 'on' | 'off' | 'removed';

/** `since`: when it went off. `used`: active use since then, or since the first
 *  start. `gone`: when it was last removed. All in ms. */
export type TvClock = { state: TvState, since: number, used: number, gone: number };

const CLOCK_KEY = 'mbrd.tv', NEVER_KEY = 'mbrd.tv.never';
const STATES: readonly string[] = ['new', 'on', 'off', 'removed'];

/** Read each time: another tab keeps the same clock. */
export function tvClock(): TvClock {
  const raw = readPrefJSON(CLOCK_KEY);
  const rec: Record<string, unknown> = isRecord(raw) ? raw : {};
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  const state = STATES.find(s => s === rec.state);
  // SAFETY: found in STATES, which lists TvState.
  return { state: (state ?? 'new') as TvState, since: num(rec.since), used: num(rec.used), gone: num(rec.gone) };
}

const keep = (clock: TvClock) => { writePref(CLOCK_KEY, JSON.stringify(clock)); };

/** Whether it is time for it to come on by itself. */
export function tvDue({ state, since, used }: TvClock, now: number): boolean {
  if (state === 'on') return false;
  if (state === 'new') return used >= RETURN.first;
  // A clock set back must not hold it off for good.
  const away = Math.abs(now - since);
  return [RETURN.soon, RETURN.late].some(r => away >= r.after && used >= r.use);
}

/** Time somebody spent in the app, added while the TV is not on. */
export function tvUsed(ms: number): void {
  const clock = tvClock();
  if (clock.state !== 'on') keep({ ...clock, used: clock.used + ms });
}

export const tvIsOn = () => tvClock().state === 'on';

/** Off, off and gone, or back on, on every board of this device. */
export function setTv(state: Exclude<TvState, 'new'>, now = Date.now()): void {
  const was = tvClock();
  // The wait counts from when it went off; removing a dark one does not start it again.
  const waiting = was.state === 'off' || was.state === 'removed';
  keep(state === 'on' ? { state, since: 0, used: 0, gone: 0 } : {
    state, since: waiting ? was.since : now, used: waiting ? was.used : 0, gone: state === 'removed' ? now : was.gone,
  });
  bus.emit('tv');
}

/** The switch in Settings, which keeps it away for good. */
export const tvWanted = () => readPref(NEVER_KEY) !== '1';

export function setTvWanted(on: boolean): void {
  writePref(NEVER_KEY, on ? '0' : '1');
  // Asked for, so it is there at once rather than when it is due.
  if (on) setTv('on');
  arriveTv();
}

/** Just beside these, level with their middle. */
function beside(boxes: Iterable<{ x: number, y: number, w: number, h: number }>) {
  const step = baseStep(), w = TV_CELLS.w * step, h = TV_CELLS.h * step;
  const all = itemBounds(boxes);
  const at = { x: all ? all.x1 + step + w / 2 : 0, y: all ? (all.y0 + all.y1) / 2 : 0, w, h };
  return board.settings.snap ? latticeBox(at, step) : at;
}

/** The card, placed. The Feed is up on a phone's first look, and the canvas has
 *  to have a place for it too, or it would make one out of the Feed's. */
function newCard() {
  const z = topZ() + 1;
  if (board.layoutMode !== 'mobile') return makeItem({ id: TV_ID, type: 'tv', ...beside(board.items), z });
  const at = beside(board.layouts.desktop);
  board.layouts.desktop.push({ id: TV_ID, ...at, rot: 0, z });
  return placeMobileItems([makeItem({ id: TV_ID, type: 'tv', ...at, z })])[0];
}

/**
 * Set the board on screen right: the TV comes on if it is due, and is put on or
 * taken off. No commit and nothing unsaved, as the title card is seeded.
 * `opened` is a board that has just arrived.
 */
export function arriveTv(opened = false, now = Date.now()): void {
  if (notUsersBoard()) return;
  if (opened && tvWanted() && tvDue(tvClock(), now)) setTv('on');
  const { state, gone } = tvClock();
  const here = byId(TV_ID);
  // A TV in a board filed after this device removed its own came from somebody
  // else: it stays, dark. An older one is from before the removal.
  const theirs = opened && !!here && Number(here.meta.at) > gone;
  const want = tvWanted() && (state === 'on' || state === 'off' || theirs);
  if (want === !!here) return;
  if (want) {
    board.items.push(newCard());
  } else {
    board.items = board.items.filter(i => !isTv(i));
    selection.delete(TV_ID);
  }
  dropIdIndex();
  // A board on its way in is announced whole, by whoever brought it.
  if (opened) return;
  arriving = true;
  bus.emit('items', want ? { added: [TV_ID], removed: [] } : { added: [], removed: [TV_ID] });
  arriving = false;
  if (!want) bus.emit('selection');
}

/** What a deleted TV was before, for the undo that brings it back. */
let before: TvClock | null = null;
/** While arriveTv() says what it did, which is nobody's delete. */
let arriving = false;

/**
 * Keep the clock with the card: deleting the card removes the TV everywhere,
 * and undoing that puts it back as it was. Called once, from ui/tv.ts.
 */
export function followTvCard(): void {
  bus.on('items', delta => {
    if (!delta || arriving) return;
    const here = !!byId(TV_ID);
    if (delta.removed?.includes(TV_ID) && !here) {
      before = tvClock();
      setTv('removed');
    } else if (delta.added?.includes(TV_ID) && here && before) {
      keep(before);
      before = null;
      bus.emit('tv');
    }
  });
}
