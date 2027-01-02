// Board list ("Your boards"): every saved board as a tile or a row, over the
// library index. Storage logic is in storage/storage.ts and storage/library.ts.
// Every card has one menu, reached the same way on every input: its ⋯ button,
// a right-click, or the Menu key. Delete is at once with Undo, and the real
// delete waits until the Undo has gone. Boards are unpacked only when opened.

import {
  listBoards, switchBoard, newBoard, openBoard as openBoardFile, deleteLibraryBoard, ensureCurrentOnShelf,
  openCloudBoard, relocateLibraryBoard, boardFolder, revealBoardFolder, mayHideBoards, findOldBoards,
  refreshBoardThumb, boardFileThumb, duplicateLibraryBoard, saveLibraryCopy,
  boardVersions, openBoardVersion, renameLibraryBoard, openWindow, deleteCloudBoard, leaveOutOfCloud,
  boardFacts, boardCardTypes, copyToOtherPlace,
} from '../storage/storage.ts';
import type { BoardEntry } from '../storage/storage.ts';
import { lanes } from '../storage/zip.ts';
import { platform, fileNameOf, isDesktop } from '../platform/platform.ts';
import { cleanBoardTitle, fileTitle, BOARD_TITLE_MAX } from '../state.ts';
import { busy as working, toast } from '../notify.ts';
import { formatBytes, icon, makeEl as make, markClosed, whenLabel } from '../util.ts';
import { readPref, writePref } from '../prefs.ts';
import { ask, holdStatus, openModal } from './dialog.ts';
import { kindsOf, kindsText } from './inventory.ts';
import { isMenuOpen, menuButton, openAnchored } from './menu.ts';
import type { MenuAnchor } from './menu.ts';
import { connectCloud } from './cloud-connect.ts';
import { bringFromOldSite, mayAskOldSite } from './moving.ts';
import { isLeftOut, keepAll, readCard, remoteBoards, syncFor } from '../storage/cloud/sync.ts';
import type { RemoteBoard } from '../storage/cloud/sync.ts';
import type { ShareProvider } from '../storage/cloud/provider.ts';

let root: HTMLDivElement | null = null;
let opener: HTMLElement | null = null;

/** Which render is current: a late disk or Drive answer for an older grid is
 *  dropped, not aborted. */
let renderToken = 0;

/** The parts of the panel that change without a render. */
let ui: { panel: HTMLElement, grid: HTMLElement, count: HTMLElement, send: HTMLButtonElement, remove: HTMLButtonElement } | null = null;

/** The board behind each card on screen, by id. */
const entries = new Map<string, BoardEntry>();

/** Boards deleted from the list whose Undo is still up. Hidden from every
 *  render until the toast goes, and only then deleted. */
const pending = new Map<string, BoardEntry>();

/** Picking several boards at once: a long press, or Ctrl/Shift+click. */
let selecting = false;
const picked = new Set<string>();

/** What the search field holds. Kept across renders, dropped on close. */
let query = '';

/** The pointer behind the last press, so a long press by a finger selects
 *  where a right-click opens the menu. Both arrive as `contextmenu`. */
let lastPointer = '';
/** A finger's long press is followed by its lift; that click is not a second press. */
let quietUntil = 0;

const SORT_KEY = 'mbrd.boardsSort';
/** Each order, as the head's button names it and as its tooltip says it. */
const SORTS = {
  recent: { label: 'Recent', said: 'most recent' },
  name: { label: 'A–Z', said: 'name' },
  created: { label: 'Newest', said: 'date created' },
  size: { label: 'Largest', said: 'size' },
};
type Sort = keyof typeof SORTS;
const sortedBy = (): Sort => (['name', 'created', 'size'] as const).find(s => s === readPref(SORT_KEY)) ?? 'recent';
/** Tiles (the default) or one row per board, as a file explorer offers both. */
const VIEW_KEY = 'mbrd.boardsView';
const asList = () => readPref(VIEW_KEY) === 'list';

const titleOf = (b: BoardEntry) => (b.current ? fileTitle() : b.title) || 'Untitled board';

/** The Boards command: open the list, or close it when it is up. */
export function toggleLibrary() {
  if (root) closeLibrary();
  else void openLibrary();
}

export function closeLibrary() {
  if (!root) return;
  const held = root.contains(document.activeElement);
  root.remove();
  root = null;
  ui = null;
  entries.clear();
  selecting = false;
  picked.clear();
  query = '';
  removeEventListener('keydown', onKey, true);
  const back = opener;
  opener = null;
  // Restore focus only if the list had it; otherwise the browser is placing it.
  if (held && back?.isConnected) back.focus({ preventScroll: true });
}

function onKey(e: KeyboardEvent) {
  if (!root) return;
  // Something above the list has the keyboard: a question (delete, rename) or
  // a menu. Each answers its own Escape and Tab, and the list stays. A menu that
  // has just closed on this Escape is no longer open, so its mark is asked too.
  if (e.defaultPrevented || isMenuOpen() || document.querySelector('dialog[open]')) return;
  const target = e.target instanceof HTMLElement ? e.target : null;
  if (e.key === 'Escape') {
    e.stopPropagation();
    markClosed(e);
    if (selecting) { endSelect(); return; }
    if (target?.classList.contains('library-search') && query) { setQuery(''); return; }
    closeLibrary();
    return;
  }
  // Ctrl+O and Ctrl+B close what they opened, but for Ctrl+O in a desktop window,
  // whose menu runs the command itself: the page answering too would undo it.
  const key = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && (key === 'b' || (key === 'o' && !platform.windows))) {
    e.preventDefault();
    closeLibrary();
    return;
  }
  const card = target?.classList.contains('library-open') ? target.closest<HTMLElement>('.library-card') : null;
  if (card) {
    const b = entries.get(card.dataset.board ?? '');
    if (MOVES.has(e.key)) { e.preventDefault(); step(card, e.key); return; }
    if (b && (e.key === 'Delete' || e.key === 'Backspace')) {
      e.preventDefault();
      if (selecting && picked.size) void removeCards(pickedEntries());
      else if (b.current) void guard(() => deleteCurrent(b));
      else void removeCards([b]);
      return;
    }
    if (b && e.key === 'F2') { e.preventDefault(); if (!b.elsewhere) void rename(b); return; }
  }
  // Manual tab trap: not a <dialog>, because a modal one sits in the top layer
  // over #toast, and the Undo has to show above the list.
  if (e.key !== 'Tab') return;
  const stops = [...root.querySelectorAll<HTMLElement>(
    // a[href]: an icon's <use> has an href too, and was the last stop.
    'button:not(:disabled):not([tabindex="-1"]), a[href], input:not(:disabled), '
    + '[tabindex]:not([tabindex="-1"])')].filter(el => el.offsetParent !== null);
  if (!stops.length) return;
  const inside = stops.length;
  // The Undo of what was just deleted is in the toast, outside the list: stops after its last.
  stops.push(...document.querySelectorAll<HTMLElement>('#toast .toast-line:not(.is-going) button'));
  // SAFETY: only compared, and -1 is the answer for anything else.
  const at = stops.indexOf(document.activeElement as HTMLElement);
  // A stop the browser would skip to by itself, inside the list, is left to it.
  if (at < 0 && root.contains(document.activeElement)) return;
  const to = at < 0 ? (e.shiftKey ? stops.length - 1 : 0) : (at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length;
  if (at >= 0 && at < inside && to < inside && Math.abs(to - at) === 1) return;
  e.preventDefault();
  stops[to].focus();
}

const MOVES = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);

/** The cards a person can see, in order. */
function shownCards() {
  return [...(ui?.grid.querySelectorAll<HTMLElement>('.library-card:not([hidden])') ?? [])];
}

/** The grid is one tab stop; the arrows walk it, a row at a time up and down. */
function step(from: HTMLElement, key: string) {
  const cards = shownCards();
  const i = cards.indexOf(from);
  if (i < 0) return;
  const cols = Math.max(1, cards.filter(c => c.offsetTop === cards[0].offsetTop).length);
  const to = key === 'ArrowLeft' ? i - 1 : key === 'ArrowRight' ? i + 1
    : key === 'ArrowUp' ? i - cols : key === 'ArrowDown' ? i + cols
    : key === 'Home' ? 0 : cards.length - 1;
  if (to >= 0 && to < cards.length) rove(cards[to], true);
}

/** Make `card` the grid's one tab stop, and focus it if asked. */
function rove(card: HTMLElement | undefined, focus = false) {
  if (!card || !ui) return;
  for (const b of ui.grid.querySelectorAll<HTMLElement>('.library-open')) b.tabIndex = -1;
  const open = card.querySelector<HTMLElement>('.library-open');
  if (!open) return;
  open.tabIndex = 0;
  if (focus) { open.focus({ preventScroll: true }); open.scrollIntoView({ block: 'nearest' }); }
}

// Serialise storage moves: pack/unpack are slow and must not double-fire.
let busy = false;
async function guard(fn: () => Promise<void>) {
  if (busy) return;
  busy = true;
  try { await fn(); }
  catch (err) { console.error(err); toast('Something went wrong with that board', 'error'); }
  finally { busy = false; }
}

export async function openLibrary() {
  closeLibrary();
    // Read before the panel exists, so it is the button that opened the list.
    // SAFETY: what holds focus here is an HTMLElement, and only focus() is asked.
  opener = document.activeElement as HTMLElement | null;

  root = make('div');
  root.id = 'library';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', 'Your boards');
  // A press on the backdrop, but not on the panel, closes it.
  root.addEventListener('pointerdown', e => {
    lastPointer = e.pointerType;
    if (e.target === root) closeLibrary();
  }, true);

  document.body.append(root);
  addEventListener('keydown', onKey, true);
  await render(true);
}

async function render(arriving = false) {
  if (!root) return;
  // Stamped once, here, and read by everything this render starts in the background.
  const mine = ++renderToken;
  // The board on screen has a row before the list is drawn, even if it has never
  // been switched away from. See ensureCurrentOnShelf() in storage/storage.ts.
  await ensureCurrentOnShelf().catch(() => {});
  if (!root) return;
  // On the desktop this is the shelf and every board in the boards folder.
  const all = await listBoards().catch(() => []);
  // Closed while we were reading, or asked to draw again since.
  if (!root || mine !== renderToken) return;

  const boards = all.filter(b => !pending.has(b.id));
  const by = sortedBy();
  const facts: Facts = new Map();
  if (by === 'created' || by === 'size') {
    await lanes(boards, 4, async b => { facts.set(b.id, await factsOf(b)); });
    if (!root || mine !== renderToken) return;
  }
  const heft = (b: BoardEntry) => facts.get(b.id)?.[by === 'size' ? 'size' : 'made'] ?? 0;
  // The board on screen first, as an app switcher has it; then by the sort.
  boards.sort((a, b) => Number(b.current) - Number(a.current)
    || (by === 'name' ? titleOf(a).localeCompare(titleOf(b), undefined, { numeric: true, sensitivity: 'base' }) : heft(b) - heft(a)));
  for (const id of picked) if (!boards.some(b => b.id === id)) picked.delete(id);

  // A redraw (a rename, Undo) keeps the scroll and the card that had focus.
  const was = ui?.grid;
  const scroll = was?.scrollTop ?? 0;
  const focused = root.contains(document.activeElement)
    ? document.activeElement?.closest<HTMLElement>('.library-card')?.dataset.board : undefined;

  root.replaceChildren();
  entries.clear();
  const twoPlaces = boards.some(hasSide);
  const panel = make('div', 'library-panel' + (asList() ? ' is-list' : '') + (twoPlaces ? ' has-places' : ''));
  const grid = make('div', 'library-grid');
  const empty = make('p', 'library-empty');
  grid.append(columns(), empty);
  for (const b of boards) entries.set(b.id, b);
  if (twoPlaces) {
    for (const inIt of [true, false]) {
      const here = boards.filter(b => b.portable === inIt);
      if (here.length) grid.append(groupHead(inIt ? 'In this portable copy' : 'On this computer'), ...here.map(card));
    }
  } else {
    grid.append(...boards.map(card));
  }

  const { bar, count, send, remove } = selectBar();
  ui = { panel, grid, count, send, remove };
  panel.append(head(boards.length), bar, grid, foot());
  root.append(panel);
  grid.scrollTop = scroll;
  filter();
  updateSelect();

  const at = (focused && grid.querySelector<HTMLElement>(`[data-board="${CSS.escape(focused)}"]`))
    || grid.querySelector<HTMLElement>('.library-card:not([hidden])') || undefined;
  // Focus in on open, once there is something to focus: a panel that says
  // aria-modal and leaves the keyboard behind reads out the page underneath.
  rove(at, arriving || !!focused);
  if (arriving && !at) panel.querySelector<HTMLElement>('.library-make')?.focus({ preventScroll: true });

    // After the list is on screen: drawing a large board blocks the page.
  requestAnimationFrame(() => setTimeout(() => {
    void refreshBoardThumb().then(url => {
      const thumb = grid.querySelector<HTMLElement>('.library-card.is-current .library-thumb');
      if (url && thumb && mine === renderToken) showThumb(thumb, url);
    }, () => {});
    void fillFacts(facts);
  }, 0));

  // And the cloud, after the paint: a round trip to somebody else's server
  // should not hold up the boards this machine already has.
  void addCloudBoards(grid);
}

// --- A portable copy of the app: its own boards and the computer's, in two groups. ---

const hasSide = (b: BoardEntry) => b.portable !== undefined;
/** The place these boards are not in, which is where their button copies them. */
function otherPlace(list: BoardEntry[]) {
  if (list.every(b => b.portable)) return 'this computer';
  return list.some(b => b.portable) ? 'the other place' : 'this portable copy';
}
/** The computer's group is under the portable copy's. */
const sendIcon = (b: BoardEntry) => (b.portable ? 'i-arrow-down' : 'i-arrow-up');

function groupHead(words: string) {
  const h = make('h3', 'library-group');
  h.textContent = words;
  return h;
}

/** Copy each board to the place it is not in, with an Undo that bins the copies. */
async function sendCards(list: BoardEntry[]) {
  const made: string[] = [];
  const job = working('Copying');
  try {
    for (const [i, b] of list.entries()) {
      job.step(i, list.length);
      const path = await copyToOtherPlace(b);
      if (path) made.push(path);
    }
  } finally {
    job.end();
  }
  if (selecting) endSelect();
  await render();
  if (!made.length) return;
  const what = list.length === 1 ? `"${titleOf(list[0])}"` : made.length === 1 ? '1 board' : `${made.length} boards`;
  toast(`Copied ${what} to ${otherPlace(list)}`, '', {
    label: 'Undo',
    run: () => { void guard(() => binCopies(made)); },
  });
}

async function binCopies(paths: string[]) {
  for (const b of await listBoards()) {
    if (b.path && paths.includes(b.path)) await deleteLibraryBoard(b.id, { file: b.path });
  }
  await render();
}

/** Size and date made, by board id. */
type Facts = Map<string, { size: number, made: number }>;
const factsOf = (b: BoardEntry) => boardFacts(b).catch(() => ({ size: 0, made: 0 }));

/** The list view's Created and Size cells, which a phone's list has no room for. */
async function fillFacts(known: Facts = new Map()) {
  if (!ui || !asList() || matchMedia('(max-width: 600px)').matches) return;
  const mine = renderToken, { grid } = ui;
  await lanes([...entries.values()], 4, async b => {
    const { size, made } = known.get(b.id) ?? await factsOf(b);
    const row = grid.querySelector(`[data-board="${CSS.escape(b.id)}"]`);
    if (!row || mine !== renderToken) return;
    row.querySelector('.library-made')!.textContent = whenLabel(made);
    row.querySelector('.library-size')!.textContent = size ? formatBytes(size) : '';
  });
}

/** The head: close, title, search, sort, and New board with its other ways in. */
function head(count: number) {
  const bar = make('div', 'library-head');

  const shut = make('button', 'library-close sheet-btn sheet-close');
  shut.type = 'button';
  shut.setAttribute('aria-label', 'Close the board list');
  shut.title = 'Close the board list';
  // A cross on the centred panel, a back arrow where the list is a screen of
  // its own (library.css shows one of the two).
  shut.append(icon('i-close'), icon('i-chevron-left'));
  shut.addEventListener('click', closeLibrary);

  const title = make('h2', 'sheet-title');
  title.textContent = 'Your boards';
  bar.append(shut, title);

  if (count || query) {
    const search = make('input', 'library-search');
    search.type = 'search';
    search.placeholder = 'Search boards';
    search.setAttribute('aria-label', 'Search your boards');
    search.value = query;
    search.addEventListener('input', () => setQuery(search.value));
    bar.append(search);
  }

  const sort = make('button', 'library-sort');
  sort.type = 'button';
  const by = sortedBy(), next = by === 'recent' ? 'name' : 'recent';
  sort.textContent = SORTS[by].label;
  sort.title = `Sorted by ${SORTS[by].said}. Sort by ${SORTS[next].said}`;
  sort.setAttribute('aria-label', sort.title);
  sort.addEventListener('click', () => sortBy(next));

  const fresh = make('button', 'library-make');
  fresh.type = 'button';
  fresh.setAttribute('aria-label', 'New board');
  fresh.title = 'A new board. This one stays on the list.';
  // The words go on a phone, where the head has no room for them (library.css).
  const words = make('span');
  words.textContent = 'New board';
  fresh.append(icon('i-plus'), words);
  fresh.addEventListener('click', () => guard(async () => {
    if (await newBoard()) closeLibrary();
  }));

    // The switch last: everything right of it has a whole-pixel width, so its icons
    // stay sharp.
  bar.append(sort, fresh, views());
  return bar;
}

function sortBy(how: Sort) {
  writePref(SORT_KEY, how);
  void render();
}

/** Tiles or list: a class on the panel, so switching is not a redraw. */
function views() {
  const group = make('div', 'library-views');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'View');
  const buttons = ([['grid', 'i-view-tiles', 'Tiles'], ['list', 'i-view-rows', 'List']] as const).map(([view, glyph, label]) => {
    const b = make('button', 'library-view');
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.setAttribute('aria-pressed', String(asList() === (view === 'list')));
    b.append(icon(glyph));
    b.addEventListener('click', () => {
      writePref(VIEW_KEY, view);
      for (const o of buttons) o.setAttribute('aria-pressed', String(o === b));
      ui?.panel.classList.toggle('is-list', view === 'list');
      void fillFacts();
      // The card that had the tab stop stays in sight across the change.
      ui?.grid.querySelector('.library-open[tabindex="0"]')?.scrollIntoView({ block: 'nearest' });
    });
    return b;
  });
  group.append(...buttons);
  return group;
}

/** The list view's column heads, which sort as an explorer's do. Hidden in tiles. */
function columns() {
  const row = make('div', 'library-cols');
  const head = (label: string, how: Sort) => {
    const on = sortedBy() === how;
    const b = make('button', 'library-col' + (on ? ' is-on' : ''));
    b.type = 'button';
    b.textContent = on ? `${label} ${how === 'name' ? '↑' : '↓'}` : label;
    b.title = `Sort by ${label.toLowerCase()}`;
    b.addEventListener('click', () => { if (!on) sortBy(how); });
    return b;
  };
  row.append(head('Name', 'name'), head('Modified', 'recent'), head('Created', 'created'), head('Size', 'size'));
  return row;
}

/** The head while picking several: how many, and what to do with them. */
function selectBar() {
  const bar = make('div', 'library-selectbar');
  const stop = make('button', 'library-close sheet-btn sheet-close');
  stop.type = 'button';
  stop.setAttribute('aria-label', 'Stop selecting');
  stop.title = 'Stop selecting';
  stop.append(icon('i-close'));
  stop.addEventListener('click', endSelect);
  const count = make('span', 'library-count');
  count.setAttribute('aria-live', 'polite');
  const spacer = make('div', 'library-spacer');
  const send = make('button', 'library-sort');
  send.type = 'button';
  send.addEventListener('click', () => guard(() => sendCards(pickedEntries().filter(b => b.path))));
  const remove = make('button', 'library-make library-remove');
  remove.type = 'button';
  remove.append(icon('i-delete'), document.createTextNode('Delete'));
  remove.addEventListener('click', () => removeCards(pickedEntries()));
  bar.append(stop, count, spacer, send, remove);
  return { bar, count, send, remove };
}

function startSelect(id: string) {
  selecting = true;
  picked.add(id);
  updateSelect();
}

function endSelect() {
  selecting = false;
  picked.clear();
  updateSelect();
}

function togglePick(id: string) {
  if (picked.has(id)) picked.delete(id);
  else picked.add(id);
  updateSelect();
}

const pickedEntries = () => [...picked].map(id => entries.get(id)).filter((b): b is BoardEntry => !!b);

function updateSelect() {
  if (!ui) return;
  ui.panel.classList.toggle('is-selecting', selecting);
  ui.count.textContent = picked.size === 1 ? '1 selected' : `${picked.size} selected`;
  ui.remove.disabled = !picked.size;
  const two = pickedEntries().filter(hasSide);
  ui.send.hidden = !two.length;
  ui.send.textContent = `Copy to ${otherPlace(two)}`;
  for (const el of ui.grid.querySelectorAll<HTMLElement>('.library-card')) {
    const on = picked.has(el.dataset.board ?? '');
    el.classList.toggle('is-picked', on);
    const open = el.querySelector('.library-open');
    if (selecting) open?.setAttribute('aria-pressed', String(on));
    else open?.removeAttribute('aria-pressed');
  }
}

function setQuery(value: string) {
  query = value;
  const field = ui?.panel.querySelector<HTMLInputElement>('.library-search');
  if (field && field.value !== value) field.value = value;
  filter();
}

/** Show the cards the search matches, and say so when none does. */
function filter() {
  if (!ui) return;
  const q = query.trim().toLowerCase();
  let shown = 0;
  for (const el of ui.grid.querySelectorAll<HTMLElement>('.library-card')) {
    // The name and the file, not the date under them: "now" is not a board.
    const said = [...el.querySelectorAll('.library-name, .library-file')].map(n => n.textContent).join(' ');
    el.hidden = !!q && !said.toLowerCase().includes(q);
    if (!el.hidden) shown++;
  }
  // A group's name goes with the last of its cards.
  for (const h of ui.grid.querySelectorAll<HTMLElement>('.library-group')) {
    let next = h.nextElementSibling;
    while (next?.matches('.library-card[hidden]')) next = next.nextElementSibling;
    h.hidden = !next?.matches('.library-card');
  }
  const empty = ui.grid.querySelector<HTMLElement>('.library-empty');
  if (!empty) return;
  empty.hidden = shown > 0;
  empty.textContent = q ? `No board is called "${query.trim()}"`
    : 'No boards yet. Make one, or open a file.';
  // The tab stop goes with the cards: never left on one the search hid.
  const stop = ui.grid.querySelector<HTMLElement>('.library-open[tabindex="0"]')?.closest<HTMLElement>('.library-card');
  if (!stop || stop.hidden) rove(shownCards()[0]);
}

// --- The other shelf: boards in Drive, merged by id. Best-effort. ---

/** The provider, if this build has one and somebody is signed in to it. */
async function connectedProvider() {
  const { shareProvider } = await import('../storage/cloud/cloud.ts');
  const provider = shareProvider('gdrive');
  return provider?.signedIn() ? provider : null;
}

/** The boards Drive last said it has, and the folder of each. */
const inDrive = new Map<string, string>();

async function addCloudBoards(grid: HTMLElement) {
  const mine = renderToken;
  let boards: RemoteBoard[];
  let provider: Awaited<ReturnType<typeof connectedProvider>>;
  try {
    provider = await connectedProvider();
    if (!provider) return;
    boards = await remoteBoards(provider);
  } catch (err) {
    // Said to the console and not to the person: the boards they asked to see
    // are on screen, and a red toast would report a failure of something else.
    console.warn('[mbrd] could not list cloud boards:', err);
    return;
  }
  if (mine !== renderToken || !grid.isConnected) return;

  inDrive.clear();
  for (const b of boards) {
    inDrive.set(b.boardId, b.folder);
    if (pending.has(b.boardId)) continue;
    const on = grid.querySelector(`[data-board="${CSS.escape(b.boardId)}"]`);
    // On both shelves: one card, wearing the mark. The local card is the one
    // drawn, because it has the picture and the title and this has neither.
    // Only online says more, and there is one corner.
    if (on) {
      if (!on.querySelector('.library-cloud')) {
        on.querySelector('.library-open')?.append(cloudMark('i-cloud', 'Also kept in Google Drive'));
      }
      continue;
    }
    if (grid.querySelector('.library-group') && !grid.querySelector('.is-cloud')) grid.append(groupHead('Only in Google Drive'));
    grid.append(cloudCard(provider, b));
  }
  filter();
}

/** The corner glyph: a cloud for "in Google Drive too", one with an arrow for
 *  "only online, not on this computer". */
function cloudMark(glyph: 'i-cloud' | 'i-cloud-down', title: string) {
  const mark = make('span', 'library-cloud');
  mark.title = title;
  mark.append(icon(glyph));
  return mark;
}

/** A board only in Drive. Its picture and title come after the card, and one last
 *  sent before they were kept has neither. */
function cloudCard(provider: ShareProvider, b: RemoteBoard) {
  const el = make('div', 'library-card is-cloud');
  el.dataset.board = b.boardId;

  const open = make('button', 'library-open');
  open.type = 'button';
  open.tabIndex = -1;
  const thumb = make('div', 'library-thumb');
  thumb.append(icon('i-cloud'));
  const name = make('div', 'library-name');
  name.textContent = 'From Google Drive';
  const label = make('div', 'library-label');
  label.append(name);
  const when = make('div', 'library-when');
  when.textContent = whenLabel(Date.parse(b.modifiedTime) || 0);
  open.append(thumb, label, when);
  const openIt = () => guard(async () => { if (await openCloudBoard(b)) closeLibrary(); });
  open.addEventListener('click', openIt);
  void readCard(provider, b).then(said => {
    if (!said || !el.isConnected) return;
    if (said.thumb) showThumb(thumb, said.thumb);
    if (!cleanBoardTitle(said.title)) return;
    name.textContent = cleanBoardTitle(said.title);
    open.append(cloudMark('i-cloud-down', 'Only in Google Drive. Opening it downloads it.'));
    filter();
  }, err => console.warn('[mbrd] no title for a board in Drive:', err));

  const more = make('button', 'library-more');
  more.type = 'button';
  more.tabIndex = -1;
  more.setAttribute('aria-label', 'More for this board');
  more.title = 'Delete…';
  more.append(icon('i-more'));
  const menu = (at: MenuAnchor, owner: Element | null, focus = false) => openAnchored(at, [
    { label: 'Open', icon: 'i-expand', action: () => { void openIt(); } },
    { label: 'Details…', icon: 'i-info', action: () => {
      void showDetails(name.textContent ?? '', [['Modified', fullDate(Date.parse(b.modifiedTime))], ['Kept in', 'Google Drive']]);
    } },
    { sep: true },
    { label: 'Delete from Google Drive', icon: 'i-delete', danger: true,
      action: () => guard(() => deleteCloudCard(b, name.textContent ?? '')) },
  ], { label: name.textContent ?? '', owner, focus });
  menuButton(more, () => menu(more.getBoundingClientRect(), more));
  el.addEventListener('contextmenu', e => {
    e.preventDefault();
    // The Menu key sends a contextmenu at 0,0, as on the other cards.
    const keyed = !e.clientX && !e.clientY;
    menu(keyed ? more.getBoundingClientRect()
      : { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }, null, keyed);
  });
  el.append(open, more);
  return el;
}

/** Asked rather than undone: this may be the only copy, and Drive's trash has it. */
async function deleteCloudCard(b: RemoteBoard, title: string) {
  const answer = await ask({
    title: `Delete "${title}" from Google Drive?`,
    body: 'It is not on this device. It goes to your Drive trash, where you can still get it back.',
    go: 'Delete',
  });
  if (answer !== 'go') return;
  await deleteFromDrive(b.boardId, b.folder);
  await render();
}

/** One card of the foot. `short` is what a phone calls it (library.css). */
function footCard(glyph: string, words: string, title: string, go: () => void, short = words) {
  const btn = make('button');
  btn.type = 'button';
  btn.title = title;
  const long = make('span', 'is-long'), brief = make('span', 'is-short');
  long.textContent = words;
  brief.textContent = short;
  btn.append(icon(glyph), long, brief);
  btn.addEventListener('click', go);
  return btn;
}

/** The foot, a card for each other place a board can be: a file, the boards
 *  folder where a shell keeps one, and the cloud, filled in late. */
function foot() {
  const bar = make('div', 'library-foot btn-row');
  bar.append(footCard('i-board', 'Open file', 'Open a .mbrd file from anywhere', () => {
    void guard(async () => { if (await openBoardFile()) closeLibrary(); });
  }));
  const home = boardFolder();
  if (home) bar.append(footCard('i-folder', 'Open folder', home, () => { void revealBoardFolder(); }));
  if (mayHideBoards()) {
    bar.append(footCard('i-find', 'Find old boards', 'Boards from before mbrd was installed again', () => {
      void findOldBoards().then(more => { if (more) return render(); });
    }, 'Old boards'));
  } else if (mayAskOldSite()) {
    bar.append(footCard('i-find', 'Find old boards', 'Boards this browser kept at mbrd.valjdakosta.com', () => {
      void bringFromOldSite().then(more => { if (more) return render(); });
    }, 'Old boards'));
  }
  void (async () => {
    const mine = renderToken;
    const { canShareLink } = await import('../storage/cloud/provider.ts');
    if (!canShareLink()) return;
    if (await connectedProvider()) return;
    if (mine !== renderToken || !bar.isConnected) return;

    // The press is the user gesture the sign-in popup needs, so the panel
    // stays up through it. Redrawn on success: there are cloud boards to fetch.
    bar.append(footCard('i-cloud', 'Connect Google Drive', 'Boards from your other machines', () => {
      void connectCloud('gdrive').then(on => { if (on) return render(); });
    }, 'Cloud'));
  })();
  return bar;
}

/** What deleting this kind of board does, as the menu says it and as the toast reports it. */
function removal(b: BoardEntry) {
  const name = `"${titleOf(b)}"`;
  // A board in the boards folder is a file the folder would list again, so it
  // goes to the bin, where it can come back from.
  if (b.inFolder && b.path) return { label: 'Move to the bin', done: `Moved ${name} to the bin`, many: 'Moved {n} boards to the bin', danger: true };
  // A file elsewhere is somebody's own, and only leaves the list.
  if (b.path) return { label: 'Remove from the list', done: `Took ${name} off the list`, many: 'Took {n} boards off the list', danger: false };
  // The web's only copy: the bin does not hold boards, so the Undo is all there is.
  return { label: 'Delete', done: `Deleted ${name}`, many: 'Deleted {n} boards', danger: true };
}

/** Put a board's picture in its card, over whatever was there. */
function showThumb(at: HTMLElement, url: string) {
  const img = make('img');
  img.alt = '';
  img.src = url;
  at.replaceChildren(img);
  at.classList.add('has-picture');
}

function card(b: BoardEntry) {
  const el = make('div', 'library-card' + (b.current ? ' is-current' : ''));
  // How the cloud listing finds its match: a row's id is the board's folder name in Drive.
  el.dataset.board = b.id;

  const open = make('button', 'library-open');
  open.type = 'button';
  open.tabIndex = -1;
  // Not disabled: Firefox sends no events from a disabled button, and the
  // card's menu (delete, duplicate, versions) would be out of reach.
  if (b.current) open.setAttribute('aria-current', 'true');

  const thumb = make('div', 'library-thumb');
  // Until there is a picture, a quiet mark rather than an empty grey box.
  thumb.append(icon('i-board'));
  if (b.thumb) showThumb(thumb, b.thumb);
  if (b.path ? b.inFolder && !b.online && (!b.thumb || b.newer) : !b.thumb) {
    // Out of the board, after the card is up: it carries its own picture.
    // Never out of one that is only online, or one outside the folder, which may
    // be: reading any of it downloads it whole.
    void boardFileThumb(b.id, b.path, b.at).then(url => {
      if (url && thumb.isConnected) showThumb(thumb, url);
    }, () => {});
  }
  const name = make('div', 'library-name');
  name.textContent = titleOf(b);
  // The name and, on the desktop, the file: one cell of the list view.
  const label = make('div', 'library-label');
  label.append(name);
  const when = make('div', 'library-when');
  when.textContent = b.current ? 'On screen now' : b.elsewhere ? 'In another window' : whenLabel(b.at);
  open.append(thumb, label, when, make('div', 'library-made'), make('div', 'library-size'));
  if (b.online) {
    const where = /[\\/]OneDrive/i.test(b.path ?? '') ? 'OneDrive' : 'your cloud drive';
    const said = `Only on ${where}. Opening it downloads it.`;
    open.append(cloudMark('i-cloud-down', said));
    // The mark lets the pointer through, so the card is what shows the words.
    open.title = said;
  }
  open.addEventListener('click', e => {
    if (performance.now() < quietUntil) return;
    if (selecting) { if (!b.current) togglePick(b.id); return; }
    // detail 0 is the keyboard, whose Enter opens rather than picks.
    if ((e.ctrlKey || e.metaKey || e.shiftKey) && e.detail && !b.current) { startSelect(b.id); return; }
    // The board you are on: pressing it goes back to it, as an app switcher does.
    if (b.current) { closeLibrary(); return; }
    void openBoard(b, el);
  });

  const more = make('button', 'library-more');
  more.type = 'button';
  more.tabIndex = -1;
  more.setAttribute('aria-label', `More for ${titleOf(b)}`);
  more.title = 'Rename, duplicate, delete…';
  more.append(icon('i-more'));
  menuButton(more, () => cardMenu(b, el, more.getBoundingClientRect(), more, true));

  const check = make('span', 'library-check');
  check.setAttribute('aria-hidden', 'true');
  check.append(icon('i-check'));
  el.append(open, more, check);
  if (hasSide(b) && b.path) {
    const send = make('button', 'library-more library-send');
    send.type = 'button';
    send.tabIndex = -1;
    send.title = `Copy to ${otherPlace([b])}`;
    send.setAttribute('aria-label', `Copy ${titleOf(b)} to ${otherPlace([b])}`);
    send.append(icon(sendIcon(b)));
    send.addEventListener('click', () => guard(() => sendCards([b])));
    el.append(send);
  }

  // A row that is a file says which file, under the title. Desktop only.
  if (b.path) {
    const file = make('div', 'library-file');
    file.textContent = fileNameOf(b.path);
    file.title = b.path;
    label.append(file);
    // Asked after the card is drawn, so the list is not held behind a burst
    // of filesystem calls whose answer is nearly always yes.
    void platform.files.exists({ name: fileNameOf(b.path), path: b.path }).then(there => {
      if (there) return;
      el.classList.add('is-missing');
      when.textContent = 'Moved or deleted';
      // Not removed: the row is the record that this board exists somewhere,
      // and Locate is the only thing that can repair it.
      const find = make('button', 'library-locate');
      find.type = 'button';
      find.textContent = 'Locate';
      find.addEventListener('click', () => guard(async () => {
        if (await relocateLibraryBoard(b.id)) await render();
      }));
      el.append(find);
    }, () => {});
  }

  el.addEventListener('contextmenu', e => {
    e.preventDefault();
    // A finger's long press picks, as in a phone's own file lists; the menu is
    // the ⋯ button. The board on screen cannot be picked, so it gets the menu.
    if (lastPointer === 'touch' && !b.current) {
      quietUntil = performance.now() + 700;
      if (selecting) togglePick(b.id);
      else startSelect(b.id);
      return;
    }
    // The Menu key sends a contextmenu at 0,0: hang the menu off the ⋯ instead.
    const keyed = !e.clientX && !e.clientY;
    cardMenu(b, el, keyed ? more.getBoundingClientRect()
      : { left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }, null, keyed);
  });
  return el;
}

/** Every board but the one on screen, newest first, for the S box (ui/palette.ts).
 *  One whose Undo is still up is left out: it is deleted when the toast goes. */
export async function otherBoards() {
  return (await listBoards()).filter(b => !b.current && !pending.has(b.id))
    .map(b => ({ id: b.id, title: titleOf(b), at: b.at }));
}

/** Open one of those. */
export const openOtherBoard = (id: string) =>
  guard(async () => { if (await switchBoard(id)) closeLibrary(); });

async function openBoard(b: BoardEntry, el: HTMLElement) {
  await guard(async () => {
    // A large board takes a moment to unpack; the card says it heard.
    el.classList.add('is-opening');
    try { if (await switchBoard(b.id)) closeLibrary(); }
    finally { el.classList.remove('is-opening'); }
  });
}

/** The card's one menu, for the ⋯, a right-click and the Menu key alike. */
function cardMenu(b: BoardEntry, el: HTMLElement, at: MenuAnchor, owner: Element | null, focus = false) {
  const q = removal(b);
  openAnchored(at, [
    { label: b.elsewhere ? 'Go to its window' : 'Open', icon: 'i-expand', hidden: !!b.current, action: () => { void openBoard(b, el); } },
    { label: 'Open in new window', icon: 'i-boards',hidden: !!b.current || !!b.elsewhere || !b.path || !platform.windows,
      action: () => guard(async () => { await openWindow(b.path); closeLibrary(); }) },
    // The window that has it writes its file, so it is renamed and binned there.
    { label: 'Rename…', icon: 'i-rename', accel: 'F2', hidden: !!b.elsewhere, action: () => { void rename(b); } },
    { label: 'Duplicate', icon: 'i-duplicate',
      action: () => guard(async () => { if (await duplicateLibraryBoard(b.id)) await render(); }) },
    { label: `Copy to ${otherPlace([b])}`, icon: sendIcon(b), hidden: !hasSide(b) || !b.path,
      action: () => guard(() => sendCards([b])) },
    // The web's shelf is the board's only copy; this is the way to keep one
    // outside the browser. A file on disk is already one.
    { label: 'Download a copy', icon: 'i-download', hidden: !!b.path || !!b.current,
      action: () => guard(async () => { await saveLibraryCopy(b.id); }) },
    { label: 'Earlier versions…', icon: 'i-restore', action: () => { void showVersions(b, at); } },
    { label: 'Details…', icon: 'i-info', action: () => { void showDetails(titleOf(b), detailsOf(b)); } },
    { label: 'Select', icon: 'i-check', hidden: !!b.current || !!b.elsewhere, action: () => startSelect(b.id) },
    { label: isLeftOut(b.id) ? 'Keep in Google Drive' : 'Leave out of Google Drive', icon: 'i-cloud', hidden: !keepAll(),
      action: () => guard(() => leaveOut(b, !isLeftOut(b.id))) },
    { sep: true },
    b.elsewhere ? { label: q.label, hint: 'Close its window first', icon: 'i-delete', disabled: true } : b.current
      ? { label: q.label, hint: 'Opens another board first', icon: 'i-delete', danger: q.danger,
        action: () => guard(() => deleteCurrent(b)) }
      : { label: q.label, icon: 'i-delete', danger: q.danger, action: () => removeCards([b]) },
  ], { label: titleOf(b), owner, focus });
}

/** "3 October 2026 at 14:05", or nothing for a date that is not known. */
const fullDate = (at: number) =>
  (at ? new Date(at).toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' }) : '');

type Detail = [label: string, said: string | Promise<string>];

/** What the Details box says of a board. An empty answer has no row. */
function detailsOf(b: BoardEntry): Detail[] {
  const facts = boardFacts(b, true);
  const kinds = boardCardTypes(b).then(types => types && kindsOf(types));
  const place = b.path || (isDesktop() ? 'This app' : 'This browser');
  return [
    ['Size', facts.then(f => (f.size ? formatBytes(f.size) : ''))],
    ['Created', facts.then(f => fullDate(f.made))],
    ['Modified', b.current ? 'On screen now' : fullDate(b.at)],
    ['Cards', kinds.then(list => (list ? String(list.reduce((n, k) => n + k.count, 0)) : ''))],
    ['On it', kinds.then(list => (list ? kindsText(list) : ''))],
    ['Kept in', syncFor(b.id).then(row => (row || inDrive.has(b.id) ? `${place}\nGoogle Drive` : place), () => place)],
    ['Earlier versions', boardVersions(b).then(list => {
      const here = list.filter(v => !v.cloud), there = list.length - here.length;
      return [
        here.length ? `${here.length}, ${formatBytes(here.reduce((n, v) => n + v.size, 0))}` : '',
        there ? `${there} in Google Drive` : '',
      ].filter(Boolean).join('\n') || 'None';
    })],
  ];
}

/** The Details box, open at once: what is still being read shows as it arrives. */
async function showDetails(title: string, rows: Detail[]) {
  const box = document.getElementById('board-details');
  if (!(box instanceof HTMLDialogElement) || box.open) return;
  document.getElementById('board-details-title')!.textContent = title;
  document.getElementById('board-details-list')!.replaceChildren(...rows.flatMap(([label, said]) => {
    const term = make('dt'), value = make('dd');
    term.textContent = label;
    value.textContent = '…';
    const drop = () => { term.remove(); value.remove(); };
    void Promise.resolve(said).then(text => { if (text) value.textContent = text; else drop(); }, drop);
    return [term, value];
  }));
  const closed = openModal(box, (signal, close) => {
    document.getElementById('board-details-close')?.addEventListener('click', close, { signal });
  });
  const letGo = holdStatus(box);
  await closed;
  letGo();
}

/** With every board kept in Drive: this one not, or again. */
async function leaveOut(b: BoardEntry, out: boolean) {
  const there = inDrive.has(b.id);
  await leaveOutOfCloud(b, out);
  if (!out) {
    toast(`"${titleOf(b)}" is kept in Google Drive again`);
  } else {
    toast(`"${titleOf(b)}" is left out of Google Drive${there ? '. The copy already there stays' : ''}`);
  }
  await render();
}

async function rename(b: BoardEntry) {
  const title = await ask({
    title: 'Rename board',
    field: { value: titleOf(b), maxLength: BOARD_TITLE_MAX },
    go: 'Rename',
  });
  if (title === null || !title.trim() || title === titleOf(b)) return;
  await guard(async () => { if (await renameLibraryBoard(b, title)) await render(); });
}

/**
 * Take boards off the list at once, with Undo. The real delete waits for the
 * toast to go, so a page closed meanwhile keeps the board.
 */
async function removeCards(list: BoardEntry[], asked?: DriveFate) {
  const fate = asked ?? await driveFate(list);
  if (!fate) return;
  // After the question: one of them may have been opened or deleted meanwhile.
  const going = list.filter(b => !b.current && !b.elsewhere && !pending.has(b.id));
  if (!going.length) return;
  const next = nextCard(going);
  // Asked before the cards go, which drops the focus of the one that had it.
  const held = !!root?.contains(document.activeElement);
  for (const b of going) {
    pending.set(b.id, b);
    // Gone at once: no exit animation and no slide, the way a file list does it.
    ui?.grid.querySelector(`[data-board="${CSS.escape(b.id)}"]`)?.remove();
  }
  if (selecting) endSelect();
  filter();
  if (next) rove(next, held);
  const q = removal(going[0]);
  // Some to the bin and some only off the list: neither's words fit them all.
  const many = going.every(b => removal(b).many === q.many) ? q.many : 'Removed {n} boards';
  const done = going.length === 1 ? q.done : many.replace('{n}', String(going.length));
  toast(done + (fate.copies.size ? ', and from Google Drive' : ''), '', {
    label: 'Undo',
    run: () => { for (const b of going) pending.delete(b.id); void render(); },
    gone: () => { void commit(going, fate); },
  });
}

/** What becomes of the copies in Drive: the folders to delete with the boards,
 *  by board id, and whether any copy stays and is a card of its own then. */
type DriveFate = { copies: Map<string, string>, stays: boolean };

/** Asked of boards that are in Drive too, or they would come back on this list
 *  as Drive's. Null when the person thought better of it. */
async function driveFate(list: BoardEntry[]): Promise<DriveFate | null> {
  const copies = new Map<string, string>();
  const provider = await connectedProvider().catch(() => null);
  for (const b of provider ? list : []) {
    // Only taken off the list, and its file is kept: so is the copy.
    if (!removal(b).danger) continue;
    const at = (await syncFor(b.id))?.folder ?? inDrive.get(b.id);
    if (at) copies.set(b.id, at);
  }
  if (!copies.size) return { copies, stays: false };
  const one = copies.size === 1;
  const named = one ? `"${titleOf(list.find(b => copies.has(b.id))!)}"` : `${copies.size} boards`;
  const answer = await ask({
    title: `Delete ${named} from Google Drive too?`,
    body: `${one ? 'The copy there goes' : 'The copies there go'} to your Drive trash. Your other devices keep the boards they have. `
      + `Left in Drive, ${one ? 'it stays' : 'they stay'} on this list, to be opened again.`,
    go: 'Delete there too', keep: 'Only on this device', cancel: 'Cancel',
  });
  if (answer === 'cancel') return null;
  return answer === 'go' ? { copies, stays: false } : { copies: new Map(), stays: true };
}

/** The card to land on once these have gone: the next one, or the one before. */
function nextCard(going: BoardEntry[]) {
  const ids = new Set(going.map(b => b.id));
  const cards = shownCards();
  const last = cards.reduce((n, c, i) => (ids.has(c.dataset.board ?? '') ? i : n), -1);
  const keep = cards.filter(c => !ids.has(c.dataset.board ?? ''));
  return cards.slice(last + 1).find(c => !ids.has(c.dataset.board ?? '')) ?? keep[keep.length - 1];
}

/** Do the deletes an Undo was not asked for. */
async function commit(list: BoardEntry[], { copies, stays }: DriveFate) {
  let failed = false;
  for (const b of list) {
    if (!pending.has(b.id)) continue;
    const copy = copies.get(b.id);
    const ok = await deleteLibraryBoard(b.id, { file: b.inFolder ? b.path : '' })
      .then(async gone => { if (gone && copy) await deleteFromDrive(b.id, copy); return gone; })
      .catch(err => { console.error(err); return false; });
    pending.delete(b.id);
    if (!ok) failed = true;
  }
  // A board that could not go comes back, under the error deleteLibraryBoard()
  // gave, and one left in Drive as Drive's.
  if (failed || stays) void render();
}

async function deleteFromDrive(id: string, copy: string) {
  try {
    await deleteCloudBoard(id, copy);
  } catch (err) {
    console.error(err);
    toast('Could not delete the copy in Google Drive', 'error');
  }
}

/** The board on screen is left first (for another, or a new one), then deleted
 *  like any other. */
async function deleteCurrent(b: BoardEntry) {
  const fate = await driveFate([b]);
  if (!fate) return;
  const other = (await listBoards()).find(o => !o.current && !o.elsewhere && !pending.has(o.id));
  const left = other ? await switchBoard(other.id) : await newBoard();
  if (!left) return;
  await removeCards([{ ...b, current: false }], fate);
  await render();
}

/** A board's earlier versions, as a menu where the card's menu was; a pick opens
 *  a board of its own. */
async function showVersions(b: BoardEntry, at: MenuAnchor) {
  const list = await boardVersions(b);
  if (!root) return;
  if (!list.length) {
    toast(b.path
      ? 'No earlier versions of this board yet. One is kept before a save, at most every fifteen minutes.'
      : 'No earlier versions of this board yet. The browser keeps one every fifteen minutes while it is edited.');
    return;
  }
  openAnchored(at, list.map(v => ({
    label: stampOf(v.at),
    hint: `${whenLabel(v.at)}, ${v.cloud ? 'in Google Drive' : formatBytes(v.size)}`,
    action: () => guard(async () => {
      if (await openBoardVersion(b, v, stampOf(v.at))) closeLibrary();
    }),
  })), { label: `Earlier versions of ${titleOf(b)}`, focus: true });
}

/** "7 Oct 14.05": short, and with no colon, since it goes into a file name. */
function stampOf(at: number) {
  const d = new Date(at);
  const day = d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const two = (n: number) => String(n).padStart(2, '0');
  return `${day} ${two(d.getHours())}.${two(d.getMinutes())}`;
}
