// A page opened from a join link: the name, the wait, and then somebody else's
// board, to look at. It is never this device's own: nothing of it is stored
// (guestBoard in onboarding.ts), and leaving is a fresh start of the app.

import { setLooking } from '../timeline.ts';
import { toast } from '../notify.ts';
import { homePath } from '../page.ts';
import { readPref } from '../prefs.ts';
import { bus } from '../state.ts';
import { guestId, secret } from '../live/crypt.ts';
import { joinBoard, readJoin } from '../live/guest.ts';
import type { GuestState } from '../live/guest.ts';
import { canMeet } from '../live/meet.ts';
import { cleanName, NAME_MAX } from '../live/protocol.ts';
import type { Person } from '../live/protocol.ts';
import type { Viewport } from '../canvas/viewport.ts';
import { ask } from './dialog.ts';
import { syncFonts } from './fonts.ts';
import { NAME_PREF } from './live-host.ts';
import { initPeople } from './live-people.ts';
import { initPointers, sendPointer } from './live-pointers.ts';

const ME_PREF = 'mbrd.live-me', JOINED_PREF = 'mbrd.live-joined';

/** Preferences are frozen on this page (main.ts), and these three are its own. */
const store = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* asked again next time */ } };

/** Back to this device's own board. A fragment alone would not load a page. */
function leave() {
  history.replaceState(null, '', homePath());
  location.reload();
}

const WAITS: Partial<Record<GuestState, [title: string, body: string]>> = {
  away: ['Waiting for the owner', 'They are not hosting this board now. This page joins by itself when they are.'],
  asked: ['Waiting to be let in', 'The owner has been asked.'],
  coming: ['Joining', 'Connecting to the owner.'],
};
const ENDS: Partial<Record<GuestState, [title: string, body: string]>> = {
  refused: ['You were not let in', 'The owner said no this time.'],
  removed: ['You have left the board', 'The owner took you off it.'],
  old: ['The two copies of mbrd differ', 'Yours and the owner’s are not the same version. Reload this page, and ask them to update theirs.'],
  blocked: ['The connection was blocked', 'One of the two networks does not let you reach each other. Another network, or a phone’s hotspot, may.'],
};

export async function startGuest(vp: Viewport): Promise<void> {
  setLooking();
  document.documentElement.classList.add('is-guest', 'is-joining');
  // Another link pasted over this one changes the fragment and loads nothing.
  addEventListener('hashchange', () => location.reload());
  const link = readJoin(location.hash);
  if (!link || !canMeet()) {
    await ask({ title: 'This link does not work here', body: link ? 'This browser cannot open a board with other people.' : 'Part of it is missing. Ask for it again.', go: 'OK', cancel: '', danger: false });
    leave();
    return;
  }

  let mine = readPref(ME_PREF) ?? '';
  if (!/^[\w-]{22}$/.test(mine)) store(ME_PREF, mine = secret());
  const been = (readPref(JOINED_PREF) ?? '').split(' ').filter(Boolean);
  let name = cleanName(readPref(NAME_PREF));
  if (!name || !been.includes(link.room)) {
    name = cleanName(await ask({ title: 'Join the board', body: 'Your name', go: 'Join', field: { value: name, maxLength: NAME_MAX } }));
    if (!name) { leave(); return; }
    store(NAME_PREF, name);
  }

  const people = initPeople(), pointers = initPointers(vp);

  // One box from the knock to the board, whose words change as things move on.
  let box: AbortController | null = null;
  const wait = ([title, body]: [string, string]) => {
    if (box) {
      const at = document.getElementById('ask-title'), under = document.getElementById('ask-body');
      if (at) at.textContent = title;
      if (under) under.textContent = body;
      return;
    }
    const mineNow = box = new AbortController();
    void ask({ title, body, go: '', signal: mineNow.signal }).then(() => { if (box === mineNow) { guest.stop(); leave(); } });
  };
  const shut = () => { const was = box; box = null; was?.abort(); };

  let line: (() => void) | null = null, said = '';
  const say = (text: string) => {
    if (said === text) return;
    said = text;
    line?.();
    line = text ? toast(text, '', { label: 'Leave', stays: true, run: () => { guest.stop(); leave(); }, other: undefined }) : null;
  };

  let myself: Person[] = [];
  const paint = (list: Person[], me: string) => {
    pointers.people(list, me);
    people.paint(list, { foot: () => [{ label: 'Leave', icon: 'i-log-out', action: () => { guest.stop(); leave(); } }] });
  };

  const guest = joinBoard(link.room, link.key, await guestId(mine, link.room), name, {
    state(state) {
      const waits = WAITS[state], ends = ENDS[state];
      // Nobody else is here until the line is back.
      if (myself.length && (state === 'lost' || state === 'ended')) paint(myself, myself[0].id);
      if (waits) wait(waits);
      else if (state === 'lost') say('The connection dropped. Waiting for it to come back');
      else if (state === 'ended') say('The owner stopped hosting. This stays up until you leave');
      else if (ends) {
        shut();
        say('');
        void ask({ title: ends[0], body: ends[1], go: 'OK', cancel: '', danger: false }).then(leave);
      }
    },
    board(first) {
      shut();
      say('');
      document.documentElement.classList.remove('is-joining');
      if (first) store(JOINED_PREF, [link.room, ...been.filter(r => r !== link.room)].slice(0, 50).join(' '));
      else vp.setView(view.pan, view.zoom);
    },
    people(list, me) {
      myself = list.filter(p => p.id === me);
      paint(list, me);
    },
    pointer: at => pointers.at(at),
    picked: (who, ids) => pointers.picked(who, ids),
    worn() { syncFonts().catch(() => {}); bus.emit('settings', 'wallpaper'); },
  });

  // Where they were looking, which a board said again must not take them from.
  let view = { pan: { ...vp.pan }, zoom: vp.zoom };
  let settled = 0;
  vp.onChange(() => { clearTimeout(settled); settled = window.setTimeout(() => { view = { pan: { ...vp.pan }, zoom: vp.zoom }; }, 200); });

  sendPointer(vp, guest.point);
  addEventListener('pagehide', () => guest.stop());
}

/** What a guest's page may still do: look round, and nothing that opens, keeps or changes a board. */
const MAY = new Set(['fit', 'recenter', 'zoomActual', 'zoomToItems', 'zoomToSelection', 'lockZoom', 'inTour', 'tourEditing', 'cleanActive', 'canLeaveBoard',
  'clearActiveConnection', 'closeSidebar', 'connectionUnder', 'connectionStyle', 'getSetting', 'settingOn', 'settingNumber', 'arrangement', 'sortedBy',
  'multiSelect', 'hasSelection', 'tvIsOn', 'tagFilter', 'hasTagFilter', 'playPause', 'openLink', 'linkURLOf', 'debugGrips']);

/** Before anything is wired to the commands: the rest of them answer nothing. */
export function onlyLooking(cmds: Record<string, unknown>) {
  for (const key of Object.keys(cmds)) if (!MAY.has(key) && !/^(can|is|has)[A-Z]/.test(key)) cmds[key] = () => undefined;
}
