// A page opened from a join link: the name, the wait, and then somebody else's
// board, to edit or to look at as the link says. It is never this device's own: nothing of it is stored
// (guestBoard in onboarding.ts), and leaving is a fresh start of the app.

import { isLooking, setLooking } from '../timeline.ts';
import { busy, toast } from '../notify.ts';
import { homePath } from '../page.ts';
import { readPref } from '../prefs.ts';
import { setOwnerName } from './drawer.ts';
import { board, boardPath, bus, byId, childOf, lockedAway, select, selection, setMe, setTogether, travelling } from '../state.ts';
import { childCount, MAX_CHILD_BOARDS } from '../board-tree.ts';
import { itemBounds } from '../geometry.ts';
import { formatBytes, uid } from '../util.ts';
import { shownHash } from '../board-model.ts';
import { DISPLAY_SIDE } from '../optimize/picture.ts';
import { flushNoteEdit } from '../canvas/notes.ts';
import { guestId, secret } from '../live/crypt.ts';
import { joinBoard, readJoin } from '../live/guest.ts';
import type { GuestState } from '../live/guest.ts';
import { canMeet } from '../live/meet.ts';
import { BIG_FILE, cleanName, NAME_MAX } from '../live/protocol.ts';
import type { Person } from '../live/protocol.ts';
import type { Viewport } from '../canvas/viewport.ts';
import { settleHistory } from './board-path.ts';
import { setWriter } from '../comments.ts';
import { setCommentsHeard } from './comments.ts';
import { hearChat, setChat, setMine } from './talk.ts';
import { isDesktop } from '../platform/platform.ts';
import { ask } from './dialog.ts';
import type { AskOptions } from './dialog.ts';
import { syncFonts } from './fonts.ts';
import { openCollabBox, paintCollabBox } from './collab-box.ts';
import { guestNever } from './guest-rows.ts';
import { chatTile, goTo, NAME_PREF } from './live-host.ts';
import { canSend, takeCopy } from './live-copy.ts';
import { initPeople, paintPeople } from './live-people.ts';
import { initPointers, sendPointer } from './live-pointers.ts';
import { justDismissed, openAnchored } from './menu.ts';
import { shutEditor } from './viewer.ts';

const ME_PREF = 'mbrd.live-me', JOINED_PREF = 'mbrd.live-joined';

/** Preferences are frozen on this page (main.ts), and these three are its own. */
const store = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* asked again next time */ } };

/** Back to this device's own board. A fragment alone would not load a page. */
function leave() {
  history.replaceState(null, '', homePath());
  location.reload();
}

const SHUT = 'Locked by whoever added it';

const WAITS: Partial<Record<GuestState, [title: string, body: string]>> = {
  away: ['Waiting for the owner', 'You join when they start hosting.'],
  asked: ['Waiting to be let in', ''],
  coming: ['Joining', ''],
};
const ENDS: Partial<Record<GuestState, [title: string, body: string]>> = {
  refused: ['You were not let in', ''],
  full: ['The board is full', 'Try again when somebody has left.'],
  removed: ['The owner removed you', ''],
  twice: ['This board is open in a newer page', ''],
  old: ['Different versions of mbrd', 'Reload this page. If that does not help, the owner has to update.'],
  blocked: ['The connection was blocked', 'Try another network, or a phone’s hotspot.'],
};

/** How long nobody answers before that is said. */
const NO_ANSWER_MS = 10_000;

/** The same link in the app, where there is one that takes it (desktop/argv.mts,
 *  MbrdShell.java). A browser does not say whether mbrd is installed, and does
 *  nothing when it is not, so the question stays up. */
function inApp({ room, key }: { room: string, key: string }): Pick<AskOptions, 'keep' | 'aside'> {
  if (isDesktop() || !/Windows|Android/.test(navigator.userAgent)) return {};
  return { keep: 'Open in the app', aside: () => { location.href = `mbrd://join/${room}.${key}`; } };
}

export async function startGuest(vp: Viewport): Promise<void> {
  setLooking(true);
  setTogether(true);
  bus.on('shut', () => toast(SHUT));
  document.documentElement.classList.add('is-guest', 'is-looking', 'is-joining');
  // Another link pasted over this one changes the fragment and loads nothing.
  addEventListener('hashchange', () => location.reload());
  const link = readJoin(location.hash);
  if (!link || !canMeet()) {
    await ask({ title: 'This link does not work', body: link ? 'This browser cannot open it.' : 'Part of it is missing.', go: 'OK', cancel: '', danger: false });
    leave();
    return;
  }

  let mine = readPref(ME_PREF) ?? '';
  if (!/^[\w-]{22}$/.test(mine)) store(ME_PREF, mine = secret());
  const been = (readPref(JOINED_PREF) ?? '').split(' ').filter(Boolean);
  let name = cleanName(readPref(NAME_PREF));
  if (!name || !been.includes(link.room)) {
    name = cleanName(await ask({ title: 'Join the board', body: 'Your name', go: 'Join', ...inApp(link), field: { value: name, maxLength: NAME_MAX } }));
    if (!name) { leave(); return; }
    store(NAME_PREF, name);
  }

  const pointers = initPointers(vp);

  // One box from the knock to the board, whose words change as things move on.
  let box: AbortController | null = null;
  const wait = ([title, body]: [string, string]) => {
    if (box) {
      const at = document.getElementById('ask-title'), under = document.getElementById('ask-body');
      if (at) at.textContent = title;
      if (under) { under.textContent = body; under.hidden = !body; }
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
    line = text ? toast(text, '', { label: 'Leave', stays: true, run: () => { guest.stop(); leave(); } }) : null;
  };

  let myself: Person[] = [];
  setCommentsHeard(() => up);
  setMine(() => myself[0]);
  let everybody: Person[] = [], whereAgain = () => {};
  const paint = (list: Person[], me: string) => {
    everybody = list;
    pointers.people(list, me);
    paintPeople({ count: list.length });
    whereAgain();
    paintCollabBox();
  };
  const copies = (btn: HTMLElement) => {
    if (justDismissed(btn)) return;
    openAnchored(btn.getBoundingClientRect(), [
      { label: 'Save', icon: 'i-save', action: () => { void takeCopy(guest, 'save'); } },
      { label: 'Duplicate', icon: 'i-duplicate', action: () => { void takeCopy(guest, 'duplicate'); } },
      { label: 'Export .mbrd', icon: 'i-download', action: () => { void takeCopy(guest, 'export'); } },
      { label: 'Send file', icon: 'i-share', hidden: !canSend(), action: () => { void takeCopy(guest, 'share'); } },
    ], { label: 'Keep a copy', focus: true, owner: btn });
  };
  initPeople(() => { void openCollabBox(() => ({
    people: everybody,
    can: p => (p.id === myself[0]?.id ? [] : goTo(p, () => {
      flushNoteEdit();
      void guest.go(p.at);
      pointers.find(p.id);
    })),
    tiles: [{ label: 'Keep a copy', icon: 'i-save', action: copies }, chatTile()],
    foot: { label: 'Leave', icon: 'i-log-out', action: () => { guest.stop(); leave(); } },
  })); });

  // While the line is down an edit would reach nobody, and be gone when it is back.
  let edits = false, up = false;
  const allow = () => {
    setLooking(!(edits && up));
    document.documentElement.classList.toggle('is-looking', !edits);
  };

  const guest = here = joinBoard(link.room, link.key, await guestId(mine, link.room), name, {
    state(state) {
      const waits = WAITS[state], ends = ENDS[state];
      clearTimeout(silent);
      up = state === 'in';
      allow();
      // Nobody else is here until the line is back.
      if (myself.length && (state === 'lost' || state === 'ended')) paint(myself, myself[0].id);
      if (waits) wait(waits);
      else if (state === 'lost') say('Connection lost. Reconnecting');
      else if (state === 'ended') say('The owner stopped hosting');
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
      else if (boardPath().join() === view.path) vp.setView(view.pan, view.zoom);
      settleHistory();
    },
    async role(role, by) {
      const was = edits;
      setMe(by);
      // Theirs now, or no longer, while they are on the board: what is being written is put down first.
      if (up && was && role !== 'edit') {
        edits = false;
        flushNoteEdit();
        await shutEditor();
        // Given back in the meantime.
        if (edits) return;
      }
      edits = role === 'edit';
      allow();
      if (up && was !== edits) toast(edits ? 'You can edit now' : 'You can only look now');
    },
    link(room, key) {
      // Not location.hash, which would load the page again.
      history.replaceState(null, '', `${homePath()}#join=${room}.${key}`);
      store(JOINED_PREF, [room, ...been.filter(r => r !== link.room)].slice(0, 50).join(' '));
      return guestId(mine, room);
    },
    refused() { toast(SHUT); },
    big(file, said) {
      toast(said === 'asked' ? `${file} is over ${formatBytes(BIG_FILE)}, so the owner has been asked`
        : said === 'yes' ? `${file} was allowed` : `${file} was denied`);
    },
    people(list, me) {
      myself = list.filter(p => p.id === me);
      if (myself.length) setWriter(myself[0].name, myself[0].color);
      setChat(me, guest.chat);
      setOwnerName(list.find(p => p.role === 'host')?.name ?? '');
      paint(list, me);
    },
    chat: hearChat,
    pointer: at => pointers.at(at),
    picked: (who, ids) => pointers.picked(who, ids),
    worn() { syncFonts().catch(() => {}); bus.emit('settings', 'wallpaper'); },
  });

  // Until anybody answers, or the page would be blank with no way off it.
  wait(['Joining', '']);
  const silent = window.setTimeout(() => wait(['No answer yet', 'Check your connection and the link.']), NO_ANSWER_MS);

  // Where they were looking, which a board said again must not take them from.
  const seeing = () => ({ pan: { ...vp.pan }, zoom: vp.zoom, path: boardPath().join() });
  let view = seeing();
  let settled = 0;
  vp.onChange(() => { clearTimeout(settled); settled = window.setTimeout(() => { view = seeing(); }, 200); });

  whereAgain = sendPointer(vp, guest.point).again;
  filesInUse(vp, guest);
  addEventListener('pagehide', () => guest.stop());
}

/** One file, with something to look at meanwhile. False when it did not come. */
async function fetched(guest: ReturnType<typeof joinBoard>, hash: string, name: string): Promise<boolean> {
  const job = busy(`Getting ${name || 'the file'}`);
  try {
    if (!(await guest.need([hash]))) return true;
    toast('Could not get that file', 'error');
    return false;
  } finally { job.end(); }
}

/** A photo looked at closely is wanted whole, and so is a film or a song that is pressed. */
function filesInUse(vp: Viewport, guest: ReturnType<typeof joinBoard>) {
  let soon = 0;
  vp.onChange(() => {
    clearTimeout(soon);
    soon = window.setTimeout(() => {
      const a = vp.toWorld(0, 0), b = vp.toWorld(innerWidth, innerHeight), side = DISPLAY_SIDE / (devicePixelRatio * vp.zoom);
      const close = board.items.filter(it => it.type === 'image' && Math.max(it.w, it.h) > side
        && it.x + it.w / 2 > a.x && it.x - it.w / 2 < b.x && it.y - it.h / 2 < a.y && it.y + it.h / 2 > b.y);
      void guest.need(close.flatMap(it => { const hash = shownHash(it); return hash && !guest.has(hash) ? [hash] : []; }));
    }, 500);
  });
  vp.el.addEventListener('click', e => {
    const id = e.target instanceof Element ? e.target.closest<HTMLElement>('.item')?.dataset.id : undefined, it = id ? byId(id) : undefined;
    const file = it && (it.type === 'video' || it.type === 'audio') ? it.asset?.hash : null;
    if (!it || !file || guest.has(file)) return;
    e.stopPropagation();
    e.preventDefault();
    void fetched(guest, file, it.name).then(came => {
      // Once its card has been drawn again with the file in it.
      if (came) setTimeout(() => { void vp.el.querySelector<HTMLMediaElement>(`.item[data-id="${CSS.escape(it.id)}"] :is(video, audio)`)?.play().catch(() => {}); }, 200);
    });
  }, true);
}

/** This page's line to the owner, once there is one. */
let here: ReturnType<typeof joinBoard> | null = null;

/** What somebody who may only look can do: look round, and nothing that changes a board. */
const LOOKS = new Set(['fit', 'recenter', 'zoomActual', 'zoomToItems', 'zoomToSelection', 'lockZoom', 'inTour', 'tourEditing', 'cleanActive', 'canLeaveBoard',
  'clearActiveConnection', 'closeSidebar', 'connectionUnder', 'connectionStyle', 'getSetting', 'settingOn', 'settingNumber', 'arrangement', 'sortedBy',
  'multiSelect', 'hasSelection', 'tvIsOn', 'tagFilter', 'hasTagFilter', 'playPause', 'openLink', 'linkURLOf', 'debugGrips', 'openViewer', 'canViewItem', 'viewOrder',
  'lookMenu', 'comment', 'openComments', 'commentCount', 'commentsShown', 'showComments']);

type Commands = Record<string, unknown>;
type Run = (...args: unknown[]) => void;
const isRun = (v: unknown): v is Run => typeof v === 'function';

/** Before anything is wired to the commands: a guest's answer to what their link lets them do. */
export function guestCommands(cmds: Commands) {
  for (const [key, was] of Object.entries(cmds)) {
    if (LOOKS.has(key) || !isRun(was)) continue;
    if (guestNever(key)) { cmds[key] = () => undefined; continue; }
    if (/^(can|is|has)[A-Z]/.test(key)) continue;
    const run = was;
    cmds[key] = (...args: unknown[]) => {
      if (document.documentElement.classList.contains('is-looking')) return undefined;
      if (typeof args[0] === 'string' && lockedAway(byId(args[0]))) { toast(SHUT); return undefined; }
      return run.apply(cmds, args);
    };
  }
  // The boards inside are the owner's to send, and cards between them the owner's to move.
  const picked = (id: string) => [...travelling(selection.has(id) ? selection : [id])];
  const into = (ids: Iterable<string>, cardId: string) => {
    const to = childOf(byId(cardId));
    if (to && !isLooking()) here?.into([...travelling(ids)].filter(id => id !== cardId), to);
  };
  const go = (to: string | null | undefined) => { flushNoteEdit(); if (to != null) here?.go(to); };
  const view = cmds.openViewer, edit = cmds.editDocument;
  const whole = async (id: string) => {
    const it = byId(id), file = it?.asset?.hash;
    return !it || !file || !here || here.has(file) || fetched(here, file, it.name);
  };
  Object.assign(cmds, {
    save: () => { if (here) void takeCopy(here, 'save'); },
    export: () => { if (here) void takeCopy(here, 'export'); },
    share: () => { if (here) void takeCopy(here, 'share'); },
    // The file itself, where only its small copy or nothing has come.
    openViewer: async (id: string) => {
      if (await whole(id) && isRun(view)) view.call(cmds, id);
    },
    editDocument: async (id: string) => {
      if (!isLooking() && !(byId(id) && lockedAway(byId(id))) && await whole(id) && isRun(edit)) edit.call(cmds, id);
    },
    openBoard: (id: string) => go(childOf(byId(id))),
    leaveBoard: async () => { const path = boardPath(); if (path.length) go(path[path.length - 2] ?? ''); },
    leaveTo: async (level: number) => { const path = boardPath(); if (level < path.length) go(path[level - 1] ?? ''); },
    moveIntoBoard: (id: string, cardId: string) => into(picked(id), cardId),
    dropIntoBoard: (ids: readonly string[], cardId: string) => into(ids, cardId),
    moveUpLevel: (id: string) => { if (!isLooking() && boardPath().length) here?.into(picked(id), '..'); },
    putInNewBoard: (id: string) => {
      const ids = picked(id), box = itemBounds(board.items.filter(it => ids.includes(it.id)));
      if (!box || isLooking() || childCount() >= MAX_CHILD_BOARDS) return;
      const card = { id: uid(), type: 'board', name: 'Untitled board', x: (box.x0 + box.x1) / 2, y: (box.y0 + box.y1) / 2, w: 320, h: 240, rot: 0, z: Math.max(0, ...board.items.map(it => it.z)) + 1 };
      select([]);
      here?.into(ids, uid('b'), card);
    },
  });
}
