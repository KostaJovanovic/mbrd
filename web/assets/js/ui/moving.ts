// The website's move from OLD_SITE to SHARE_SITE (storage/cloud/config.ts). A browser
// keeps boards for each address alone, so the old page opens the new one in a tab and
// hands it everything as transfer files, then goes there itself. A tab and not a frame:
// a frame's storage is walled off from the site it shows. Nothing is deleted at the old
// address, and OLD_SITE#stay opens it as it was. The board list's Find old boards asks
// from the new side instead: it opens bring.html there, which opens #bring. Does nothing
// until MOVING is on.

import { ask } from './dialog.ts';
import { toast, busy } from '../notify.ts';
import { isRecord, plural as some } from '../util.ts';
import { readPref, writePref } from '../prefs.ts';
import { isDesktop } from '../platform/platform.ts';
import { MOVING, OLD_SITE, SHARE_SITE } from '../storage/cloud/config.ts';
import { nothingStored, receiveBoards, receiveEverything, sendEverything } from '../storage/storage.ts';

const OLD = new URL(OLD_SITE).origin, NEW = new URL(SHARE_SITE).origin;
/** Not `mbrd.moved`: the first version set that with boards left behind. Those people
 *  are asked again, and a board that did come is not brought twice. */
const MOVED_KEY = 'mbrd.movedAll';
/** At the new address: the old one was asked, so the board list stops offering. */
const ASKED_KEY = 'mbrd.askedOldSite';
const ARRIVE = '#arrive', STAY = '#stay', BRING = '#bring';
/** The new page loads the whole app before it answers. */
const READY_MS = 60_000;
const CLOSED_POLL_MS = 500;

const at = (origin: string) => MOVING && !isDesktop() && location.origin === origin;
/** The new address opened this page for its boards. */
const asked = () => at(OLD) && location.hash === BRING && !!window.opener;
const leave = () => location.replace(SHARE_SITE + location.search + location.hash);

/** At the old address with nothing left to bring: on the way to the new one, and true. */
export async function leftForNewSite(): Promise<boolean> {
  if (!at(OLD) || location.hash === STAY || asked()) return false;
  if (readPref(MOVED_KEY) !== '1' && !(await nothingStored().catch(() => false))) return false;
  leave();
  return true;
}

/** After the start, on either side of the move. */
export function initMoving(): void {
  if (asked()) void bring(window.opener);
  else if (at(OLD) && location.hash !== STAY) void offer();
  else if (at(NEW) && location.hash === ARRIVE && window.opener) receive(window.opener);
}

async function offer() {
  const answer = await ask({
    title: 'mbrd has moved to mbrd.app',
    body: 'Your browser keeps your boards for this address only, so they have to be brought over. '
      + 'It takes a moment, and nothing here is deleted.',
    go: 'Move my boards', cancel: 'Not now', danger: false,
  });
  if (answer === 'go') await move();
}

/** Hands everything here to the page at the new address. Answers how many boards did not go. */
async function send(to: Window): Promise<number> {
  let missed = 0;
  const unread = await sendEverything(async blob => {
    const done = answerOf(to, 'done');
    to.postMessage({ mbrd: 'part', blob }, NEW);
    missed += Number((await done).missed) || 0;
  });
  return missed + unread;
}

/** The old page's side of bringFromOldSite(). The last part has no file, only what was left. */
async function bring(to: Window) {
  busy('Sending your boards to mbrd.app');
  to.postMessage({ mbrd: 'ready' }, NEW);
  try {
    to.postMessage({ mbrd: 'part', left: await send(to) }, NEW);
  } catch (err) {
    console.error('[mbrd] could not send the boards:', err);
    to.postMessage({ mbrd: 'failed' }, NEW);
  }
}

/** Whether the board list offers to look at the old address: until it has once. */
export const mayAskOldSite = () => at(NEW) && readPref(ASKED_KEY) !== '1';

/** Find old boards on the website: what this browser keeps at the old address, filed
 *  beside what is here. Call it in the press, or the tab is blocked. True when the
 *  list has changed. */
export async function bringFromOldSite(): Promise<boolean> {
  // Not #bring itself: a copy of the app saved there long ago would not know it.
  const there = window.open(OLD_SITE + 'bring.html', 'mbrd-bring');
  if (!there) { toast('The browser blocked the new tab. Allow pop-ups for this site and try again', 'error'); return false; }
  const job = busy('Looking for your boards');
  let found = 0;
  arriving = true;
  try {
    await answerOf(there, 'ready', READY_MS, OLD);
    let said = await answerOf(there, 'part', 0, OLD);
    while (said.blob instanceof Blob) {
      const { came, missed } = await receiveBoards(said.blob);
      found += came;
      // Listening before the answer goes, or the next part could come first.
      const next = answerOf(there, 'part', 0, OLD);
      there.postMessage({ mbrd: 'done', missed }, OLD);
      said = await next;
    }
    const left = Number(said.left) || 0;
    if (left) toast(`${some(left, 'board')} could not be brought over and ${left === 1 ? 'is' : 'are'} still at the old address`, 'error');
    else writePref(ASKED_KEY, '1');
    if (found) toast(`Brought back ${some(found, 'board')}`);
    else if (!left) toast('No other boards at the old address');
    return true;
  } catch (err) {
    console.error('[mbrd] the old address could not be asked:', err);
    toast(found ? `Only ${some(found, 'board')} came over. Try again for the rest` : 'Could not get your old boards. Nothing was lost, so try again', 'error');
    return found > 0;
  } finally {
    there.close();
    arriving = false;
    job.end();
  }
}

const again = { label: 'Try again', run: () => { void move(); } };

async function move() {
  // No `noopener`: the two pages talk through it. First, while the press still counts.
  const there = window.open(SHARE_SITE + ARRIVE, 'mbrd-move');
  if (!there) { toast('The browser blocked the new tab. Allow pop-ups for this site and try again', 'error', again); return; }
  const job = busy('Moving your boards to mbrd.app');
  try {
    await answerOf(there, 'ready', READY_MS);
    const left = await send(there);
    if (left) {
      toast(`${some(left, 'board')} could not be moved and ${left === 1 ? 'is' : 'are'} still here. The rest is at mbrd.app`, 'error',
        { label: 'Go to mbrd.app', run: leave });
      return;
    }
    writePref(MOVED_KEY, '1');
    leave();
  } catch (err) {
    console.error('[mbrd] the move stopped:', err);
    toast('Your boards were not moved. They are all still here', 'error', again);
  } finally {
    there.close();
    job.end();
  }
}

/** The next `word` the other page says. Rejects when it fails, is closed, or takes over `ms`. */
function answerOf(there: Window, word: string, ms = 0, from = NEW): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const life = new AbortController();
    const started = Date.now();
    const poll = setInterval(() => {
      if (there.closed) stop(new Error('the other tab was closed'));
      else if (ms && Date.now() - started > ms) stop(new Error('the other address did not answer'));
    }, CLOSED_POLL_MS);
    const stop = (err?: Error) => { clearInterval(poll); life.abort(); if (err) reject(err); };
    addEventListener('message', e => {
      if (e.origin !== from || e.source !== there || !isRecord(e.data)) return;
      if (e.data.mbrd === 'failed') stop(new Error('the other address could not do it'));
      else if (e.data.mbrd === 'ready' && word !== 'ready') stop(new Error('the other tab was reloaded half way'));
      else if (e.data.mbrd === word) { stop(); resolve(e.data); }
    }, { signal: life.signal });
  });
}

let arriving = false;
/** Boards are coming in here: a reload now would drop them half way. */
export const boardsArriving = () => arriving;

/** The new page's side. Only the old address is heard, and only from the page that opened this one. */
function receive(opener: Window) {
  arriving = true;
  const say = (word: string, more = {}) => opener.postMessage({ mbrd: word, ...more }, OLD);
  busy('Bringing your boards over');
  addEventListener('message', e => {
    if (e.origin !== OLD || e.source !== opener || !isRecord(e.data)) return;
    const { mbrd, blob } = e.data;
    if (mbrd !== 'part' || !(blob instanceof Blob)) return;
    receiveEverything(blob).then(missed => say('done', { missed }), err => {
      console.error('[mbrd] could not bring everything in:', err);
      say('failed');
    });
  });
  say('ready');
}
