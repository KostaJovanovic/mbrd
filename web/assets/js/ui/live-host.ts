// Host: this board open to other people, from the press until it is stopped,
// another board is opened or the page is closed. The connection and the rules
// are live/host.ts's; here are the questions, the list and the links.

import { board, boardPath, bus, enterBoard, levelSwap, notUsersBoard, setTogether } from '../state.ts';
import { toast } from '../notify.ts';
import { reportCaught } from '../errors.ts';
import { homePath } from '../page.ts';
import { readPref, readPrefJSON, writePref } from '../prefs.ts';
import { isDesktop } from '../platform/platform.ts';
import { currentBoardId, saveBeforeLeaving, setMayLeave } from '../storage/storage.ts';
import { copyText, el, formatBytes } from '../util.ts';
import { answerCode, findCode, readCode, showCode, tidyCode } from '../live/code.ts';
import { readKeys, startHost } from '../live/host.ts';
import type { Hosting, Keys } from '../live/host.ts';
import { doorOf } from '../live/levels.ts';
import { canMeet } from '../live/meet.ts';
import { cleanName, NAME_MAX, PEOPLE_COLORS } from '../live/protocol.ts';
import type { Person } from '../live/protocol.ts';
import { flushNoteEdit } from '../canvas/notes.ts';
import { noteDraft } from '../import/drop.ts';
import type { Viewport } from '../canvas/viewport.ts';
import { setWriter } from '../comments.ts';
import { closeCollabBox, openCollabBox, paintCollabBox } from './collab-box.ts';
import type { CollabView } from './collab-box.ts';
import type { Act } from './collab-orbit.ts';
import { ask } from './dialog.ts';
import { syncFonts } from './fonts.ts';
import { initDoor } from './live-door.ts';
import type { Asking } from './live-door.ts';
import { initPeople, paintPeople } from './live-people.ts';
import { chatUnread, closeTalk, hearChat, openTalk, setChat, setMine, talkOpen } from './talk.ts';
import { initPointers, sendPointer } from './live-pointers.ts';
import { flushEditor } from './viewer.ts';

/** The name other people see, a guest's and an owner's alike. */
export const NAME_PREF = 'mbrd.live-name';
const keysPref = (board: string) => `mbrd.live.${board}`;

/** Where a link points. The apps have no address of their own. */
const site = () => (isDesktop() ? 'https://mbrd.app/' : location.origin + homePath());

let hosting: Hosting | null = null;
let starting = false;
let vp: Viewport;
let door: ReturnType<typeof initDoor>;
let pointers: ReturnType<typeof initPointers>;
/** Out to one of the boards above this one (commands/boards.ts). */
let leaveTo: (level: number) => Promise<void>;
/** Says again where this person is, for whoever has just come. */
let whereAgain = () => {};
let quiet = () => {};
/** The board it is, for one that is opened again. */
let boardId = '';

export const isHosting = () => !!hosting;
export const canHost = () => canMeet() && !notUsersBoard();

export function initLiveHost(viewport: Viewport, leave: typeof leaveTo) {
  vp = viewport;
  leaveTo = leave;
  initPeople(openCollaborate);
  door = initDoor(el('live-side')!);
  pointers = initPointers(vp);
  setWriter(cleanName(readPref(NAME_PREF)), PEOPLE_COLORS[0]);
  paint();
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
        else stopHosting('Hosting stopped');
      });
    });
  });
  setMayLeave(mayLeave);
  addEventListener('pagehide', () => stopHosting());
}

// ---------------------------------------------------------------------------
// Asking first: whatever ends hosting, or puts somebody off the board
// ---------------------------------------------------------------------------

/** Everybody on the board but the owner, in a sentence. */
function others(from: Hosting): string {
  const names = from.people().slice(1).map(p => p.name);
  if (names.length > 3) return `${names.length} people`;
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] ?? '';
}

/** Yes at once when nobody is hosting. */
async function mayLeave(): Promise<boolean> {
  if (!hosting) return true;
  const who = others(hosting);
  return await ask({
    title: 'Stop hosting?',
    body: who ? `This disconnects ${who}.` : 'Nobody can join until you host again.',
    go: 'Stop hosting', danger: false,
  }) === 'go';
}

/** Agreed to already, so the browser is not to ask it again. */
let agreed = false;

/** The page going away now would end hosting unasked: what the desktop's shell asks about. */
export const leavingEndsHosting = () => !!hosting && !agreed;

/** The window is closing, and the person agreed: the others are told while there is a page to tell them. */
export async function endHosting() {
  if (!hosting) return;
  stopHosting();
  await new Promise(done => { setTimeout(done, 300); });
}

/** Something that ends in this page going away, asked about first. */
export async function leaveHosting(go: () => Promise<boolean>): Promise<boolean> {
  if (!(await mayLeave())) return false;
  agreed = true;
  let gone = false;
  try { gone = await go(); } finally { agreed = gone; }
  return gone;
}

/** The tab closed, reloaded or sent elsewhere: only the browser may ask then, in its own words. */
function guardClose(e: BeforeUnloadEvent) {
  if (agreed) return;
  e.preventDefault();
  // For the browsers that ask only when this is set.
  e.returnValue = 'hosting';
}

/** Stop hosting, pressed: a question only when it puts somebody off. */
async function stopPressed() {
  const mine = hosting;
  if (!mine || (others(mine) && !(await mayLeave())) || hosting !== mine) return;
  stopHosting('Hosting stopped');
}

async function removeAsked(from: Hosting, id: string) {
  const name = from.people().find(p => p.id === id)?.name;
  if (!name) return;
  const answer = await ask({ title: `Remove ${name}?`, go: 'Remove', danger: false });
  if (answer === 'go' && hosting === from) from.remove(id);
}

/** Collaborate in the sidebar: host or join, and while hosting who is here and the links. */
export function openCollaborate() {
  if (canHost()) void openCollabBox(() => (hosting ? hostView(hosting) : aloneView()));
}

const aloneView = (): CollabView => ({
  people: [{ id: 'host', name: cleanName(readPref(NAME_PREF)) || 'You', color: PEOPLE_COLORS[0], role: 'host', at: '', where: '' }],
  can: () => [],
  tiles: [
    { label: 'Host this board', icon: 'i-people', action: () => { void toggleHosting(); } },
    { label: 'Join with a code', icon: 'i-keyboard', action: () => { closeCollabBox(); void joinWithCode(); } },
  ],
});

const hostView = (here: Hosting): CollabView => ({
  people: here.people(),
  can: p => (p.role === 'host' ? [] : [
    ...goTo(p, () => { void visit(here, p); }),
    p.role === 'look' ? { label: 'Make editor', icon: 'i-pen', action: () => here.setRole(p.id, 'edit') }
      : { label: 'Make viewer', icon: 'i-eye', action: () => here.setRole(p.id, 'look') },
    { label: 'Remove', icon: 'i-close', action: () => { void removeAsked(here, p.id); } },
  ]),
  ...(code ? { code: { text: showCode(code.code), copy: () => { void copyCode(); } } } : null),
  tiles: [
    { label: 'Link to edit', icon: 'i-pen', action: () => { void copyLink(here, 'edit'); } },
    { label: 'Link to look', icon: 'i-eye', action: () => { void copyLink(here, 'look'); } },
    { label: 'New link', icon: 'i-reload', action: () => { void newLink(here); } },
    chatTile(),
  ],
  foot: { label: 'Stop hosting', icon: 'i-power', action: () => { void stopPressed(); } },
});

/** Go to somebody, but in the Feed, which shows no place on a board. For a guest as well. */
export const goTo = (p: Person, go: () => void): Act[] => (board.layoutMode === 'mobile' ? []
  : [{ label: 'Go to', icon: 'i-zoom-to', action: () => { closeCollabBox(); go(); } }]);

export const chatTile = (): CollabView['tiles'][number] => ({
  label: 'Chat', icon: 'i-chat', on: talkOpen(), news: chatUnread(),
  action: () => { if (talkOpen()) closeTalk(); else { closeCollabBox(); openTalk('chat'); } },
});

/** To where somebody is, in whichever board of the file that is. */
async function visit(from: Hosting, { id, at }: Person) {
  const path: string[] = [];
  for (let to = at; to && !path.includes(to); to = doorOf(to)?.at ?? '') path.unshift(to);
  const now = boardPath();
  let same = 0;
  while (same < now.length && now[same] === path[same]) same++;
  if (now.length > same) await leaveTo(same);
  flushNoteEdit();
  for (const to of path.slice(same)) if (!enterBoard(to)) break;
  if (hosting === from && (boardPath().pop() ?? '') === at) pointers.find(id);
}

/** Host this board, and `mbrd.cmds.host()`. */
export async function toggleHosting(): Promise<void> {
  if (hosting) { await stopPressed(); return; }
  if (starting || !canHost()) return;
  starting = true;
  try { await begin(); } finally { starting = false; }
}

async function begin() {
  let name = cleanName(readPref(NAME_PREF));
  if (!name) {
    closeCollabBox();
    name =cleanName(await ask({ title: 'Host this board', body: 'Your name', go: 'Host', field: { maxLength: NAME_MAX } }));
    if (!name) return;
    writePref(NAME_PREF, name);
  }
  boardId = await currentBoardId();
  const id = boardId;
  const keep = (keys: Keys) => { writePref(keysPref(id), JSON.stringify(keys)); };
  const keys = readKeys(readPrefJSON(keysPref(id)));
  keep(keys);
  hosting = await startHost(name, keys, {
    ask: (who, signal, role) => question(who, signal, { looks: role === 'look' }),
    changed: paint,
    pointer: at => pointers.at(at),
    chat: hearChat,
    big: (who, file, size, signal) => question(who.name, signal, { color: who.color, says: `${file}, ${formatBytes(size)}` }),
    worn() { syncFonts().catch(() => {}); bus.emit('settings', 'wallpaper'); },
    picked: (who, ids) => pointers.picked(who, ids),
    page: noteDraft,
    keep,
    replaced: () => stopHosting('Hosted from somewhere else now'),
  });
  const mine = hosting;
  freshCode(mine);
  const pointing = sendPointer(vp, mine.point), awake = stayAwake();
  whereAgain = pointing.again;
  // Not in the apps, where it would keep the window from closing and say nothing:
  // the desktop's shell asks (mayLeave() in desktop/main.ts).
  if (!isDesktop()) addEventListener('beforeunload', guardClose);
  quiet = () => { pointing.stop(); whereAgain = () => {}; awake(); removeEventListener('beforeunload', guardClose); };
  setTogether(true);
  setWriter(name, mine.me.color);
  setMine(() => mine.me);
  setChat(mine.me.id, (line, text) => { mine.chat(line, text); return true; });
  paint();
  // The links are what comes next: the box opens on them, or has grown to them already.
  openCollaborate();
}

function stopHosting(why = '') {
  if (!hosting) return;
  const was = hosting;
  hosting = null;
  setTogether(false);
  setChat('', null);
  was.stop();
  code?.stop();
  code = null;
  quiet();
  for (const who of asking) who.answer(false);
  paint();
  if (why) toast(why);
}

function paint() {
  const list = hosting?.people() ?? [];
  pointers.people(list, hosting?.me.id ?? '');
  paintPeople({ count: list.length, waiting: asking.length });
  whereAgain();
  paintCollabBox(() => door.paint(asking, hosting?.full()));
}

async function copyLink(from: Hosting, role: 'edit' | 'look') {
  const url = site() + from.link(role);
  if (await copyText(url)) toast('Link copied');
  else await ask({ title: 'The link', go: 'Done', cancel: '', field: { value: url } });
}

/** The code of this hosting, answered with the link to edit. */
let code: ReturnType<typeof answerCode> | null = null;

function freshCode(from: Hosting) {
  code?.stop();
  code = answerCode(() => from.link('edit'), () => { if (hosting === from) { freshCode(from); paint(); } });
}

async function copyCode() {
  if (!code) return;
  const text = showCode(code.code);
  if (await copyText(text)) toast('Code copied');
  else await ask({ title: 'The code', go: 'Done', cancel: '', field: { value: text } });
}

/** Somebody else's board, from the code its owner reads out. This board is saved first. */
async function joinWithCode() {
  let typed = '', body = '';
  for (;;) {
    typed = await ask({ title: 'Join with a code', body, go: 'Join', field: { value: typed, placeholder: 'K7QM-4TXB', maxLength: 20, capitals: true, tidy: tidyCode } }) ?? '';
    if (!typed) return;
    const wanted = readCode(typed);
    if (!wanted) { body = 'That is not a code. One looks like K7QM-4TXB.'; continue; }
    const looking = new AbortController(), found = new AbortController();
    void ask({ title: 'Looking for the board', go: '', signal: found.signal }).then(() => looking.abort());
    const answer = await findCode(wanted, looking.signal);
    if (looking.signal.aborted) return;
    found.abort();
    if (answer === 'none') { body = 'Nobody is hosting with that code.'; continue; }
    if (answer === 'offline') { body = 'No answer. Check your connection.'; continue; }
    await goJoin(answer.link);
    return;
  }
}

/** To somebody else's board, with this one saved. */
async function goJoin(link: string): Promise<boolean> {
  flushNoteEdit();
  await flushEditor();
  if (!(await saveBeforeLeaving())) { toast('This board could not be saved, so it stays open', 'error'); return false; }
  // Not location.hash: a phone's browser takes that for Back (webBack(), platform.ts) and undoes it.
  history.replaceState(null, '', homePath() + link);
  location.reload();
  return true;
}

/** A link the website handed to the app (page.ts), or pasted over the address of an
 *  open board. The page it opens says so when it is a broken one. */
export async function joinByLink(link: string) {
  if (location.hash !== link) await leaveHosting(() => goJoin(link));
}

async function newLink(from: Hosting) {
  const answer = await ask({
    title: 'Make a new link?',
    body: 'The old link and code stop working. Everybody here stays.',
    go: 'New link', danger: false,
  });
  if (answer !== 'go' || hosting !== from) return;
  await from.newLink();
  if (hosting !== from) return;
  freshCode(from);
  paint();
  await copyLink(from, 'edit');
}

// ---------------------------------------------------------------------------
// Somebody at the door
// ---------------------------------------------------------------------------

/** Whoever is asking to come in, or to add a big file, in the order they came (live-door.ts). */
let asking: Asking[] = [];

function question(name: string, signal: AbortSignal, more: Pick<Asking, 'color' | 'says' | 'looks'> = {}): Promise<boolean> {
  return new Promise(settle => {
    const gone = () => who.answer(false);
    const who: Asking = {
      name, ...more,
      answer(yes) {
        if (!asking.includes(who)) return;
        asking = asking.filter(a => a !== who);
        signal.removeEventListener('abort', gone);
        settle(yes);
        paint();
      },
    };
    asking.push(who);
    signal.addEventListener('abort', gone, { once: true });
    paint();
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
