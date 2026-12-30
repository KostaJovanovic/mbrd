// Host: this board open to other people, from the press until it is stopped,
// another board is opened or the page is closed. The connection and the rules
// are live/host.ts's; here are the questions, the list and the links.

import { bus, levelSwap, notUsersBoard } from '../state.ts';
import { toast } from '../notify.ts';
import { reportCaught } from '../errors.ts';
import { homePath } from '../page.ts';
import { readPref, readPrefJSON, writePref } from '../prefs.ts';
import { isDesktop } from '../platform/platform.ts';
import { currentBoardId } from '../storage/storage.ts';
import { copyText } from '../util.ts';
import { readKeys, startHost } from '../live/host.ts';
import type { Hosting, Keys } from '../live/host.ts';
import { canMeet } from '../live/meet.ts';
import { cleanName, NAME_MAX } from '../live/protocol.ts';
import type { Viewport } from '../canvas/viewport.ts';
import { ask } from './dialog.ts';
import { initPeople } from './live-people.ts';
import { initPointers, sendPointer } from './live-pointers.ts';

/** The name other people see, a guest's and an owner's alike. */
export const NAME_PREF = 'mbrd.live-name';
const keysPref = (board: string) => `mbrd.live.${board}`;

/** Questions up at once; whoever knocks after waits for one to be answered. */
const MOST_ASKED = 3;

/** Where a link points. The apps have no address of their own. */
const site = () => (isDesktop() ? 'https://mbrd.app/' : location.origin + homePath());

let hosting: Hosting | null = null;
let starting = false;
let vp: Viewport;
let people: ReturnType<typeof initPeople>;
let pointers: ReturnType<typeof initPointers>;
let quiet = () => {};
let paintMenu = () => {};
/** The board it is, for one that is opened again. */
let boardId = '';

export const isHosting = () => !!hosting;
export const canHost = () => canMeet() && !notUsersBoard();

/** `repaint` is the menu's, whose row says Stop hosting meanwhile. */
export function initLiveHost(viewport: Viewport, repaint: () => void) {
  vp = viewport;
  paintMenu = repaint;
  people = initPeople();
  pointers = initPointers(vp);
  bus.on('board:load', () => {
    // Out of a board inside this one, or into one, the board hosted is the same.
    if (!hosting || levelSwap()) return;
    const mine = hosting;
    // The new board has its id once this task is done; until then nothing is said.
    mine.hold();
    setTimeout(() => {
      void currentBoardId().then(id => {
        if (hosting !== mine) return;
        if (id === boardId) mine.again();
        else stopHosting('Another board is open, so hosting stopped');
      });
    });
  });
  addEventListener('pagehide', () => stopHosting());
}

/** The row in the menu, and `mbrd.cmds.host()`. */
export async function toggleHosting(): Promise<void> {
  if (hosting) { stopHosting('Hosting stopped'); return; }
  if (starting || !canHost()) return;
  starting = true;
  try { await begin(); } finally { starting = false; }
}

async function begin() {
  let name = cleanName(readPref(NAME_PREF));
  if (!name) {
    name = cleanName(await ask({ title: 'Host this board', body: 'Your name', go: 'Host', field: { maxLength: NAME_MAX } }));
    if (!name) return;
    writePref(NAME_PREF, name);
  }
  boardId = await currentBoardId();
  const id = boardId;
  const keep = (keys: Keys) => { writePref(keysPref(id), JSON.stringify(keys)); };
  const keys = readKeys(readPrefJSON(keysPref(id)));
  keep(keys);
  hosting = await startHost(name, keys, {
    ask: question,
    changed: paint,
    pointer: at => pointers.at(at),
    keep,
    replaced: () => stopHosting('This board is hosted from somewhere else now'),
  });
  const mine = hosting;
  const still = sendPointer(vp, mine.point), awake = stayAwake();
  quiet = () => { still(); awake(); };
  paint();
  // The links are what comes next, so the list opens on them.
  people.open();
}

function stopHosting(why = '') {
  if (!hosting) return;
  const was = hosting;
  hosting = null;
  was.stop();
  quiet();
  for (const end of [...questions]) end();
  paint();
  if (why) toast(why);
}

function paint() {
  paintMenu();
  if (!hosting) { people.paint([], null); pointers.people([], ''); return; }
  const here = hosting, list = here.people();
  pointers.people(list, here.me.id);
  people.paint(list, {
    remove: id => here.remove(id),
    foot: () => [
      { label: 'Copy link to look', icon: 'i-eye', action: () => { void copyLink(here); } },
      { label: 'New link', icon: 'i-reload', action: () => { void newLink(here); } },
      { sep: true },
      { label: 'Stop hosting', icon: 'i-power', action: () => stopHosting('Hosting stopped') },
    ],
  });
}

async function copyLink(from: Hosting) {
  const url = site() + from.link('look');
  if (await copyText(url)) toast('Link copied');
  else await ask({ title: 'The link', go: 'Done', cancel: '', field: { value: url } });
}

async function newLink(from: Hosting) {
  const answer = await ask({
    title: 'Make a new link?',
    body: 'The old one stops working, and everybody has to be let in again. People on the board now can stay.',
    go: 'New link', danger: false,
  });
  if (answer !== 'go' || hosting !== from) return;
  await from.newLink();
  await copyLink(from);
}

// ---------------------------------------------------------------------------
// Somebody at the door
// ---------------------------------------------------------------------------

const waiting: (() => void)[] = [];
/** What closes each question that is up. */
const questions = new Set<() => void>();

function question(name: string, signal: AbortSignal): Promise<boolean> {
  return new Promise(answer => {
    const put = () => {
      if (signal.aborted) { answer(false); waiting.shift()?.(); return; }
      let end = () => {};
      const done = (yes: boolean) => {
        if (!questions.delete(end)) return;
        signal.removeEventListener('abort', end);
        answer(yes);
        waiting.shift()?.();
      };
      const away = toast(`${name} wants to join`, '', {
        label: 'Allow', run: () => done(true), stays: true,
        other: { label: 'Deny', run: () => done(false) },
        gone: () => done(false),
      });
      end = away;
      questions.add(end);
      signal.addEventListener('abort', end, { once: true });
    };
    if (questions.size < MOST_ASKED) put(); else waiting.push(put);
  });
}

// ---------------------------------------------------------------------------

/** Keep the screen on: a machine that sleeps takes the board from everybody. */
function stayAwake(): () => void {
  let lock: WakeLockSentinel | null = null, over = false;
  // Let go by the browser whenever the page is out of sight.
  const take = () => {
    if (over || document.visibilityState !== 'visible') return;
    navigator.wakeLock?.request('screen').then(got => { if (over) void got.release(); else lock = got; }, err => {
      if (!(err instanceof DOMException)) reportCaught(err, 'keeping the screen on');
    });
  };
  take();
  document.addEventListener('visibilitychange', take);
  return () => { over = true; document.removeEventListener('visibilitychange', take); void lock?.release(); };
}
