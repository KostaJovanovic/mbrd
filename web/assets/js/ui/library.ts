// Board list ("Your boards"): every saved board as a tile or a row, over the
// library index. Storage logic is in storage/storage.ts and storage/library.ts.
// Every card has one menu, reached the same way on every input: its ⋯ button,
// a right-click, or the Menu key. Delete is at once with Undo, and the real
// delete waits until the Undo has gone. Boards are unpacked only when opened.

import {
  listBoards, switchBoard, newBoard, deleteLibraryBoard, ensureCurrentOnShelf,
  openCloudBoard, relocateLibraryBoard, boardFolder, revealBoardFolder,
  refreshBoardThumb, boardFileThumb, duplicateLibraryBoard, saveLibraryCopy,
  boardVersions, openBoardVersion, renameLibraryBoard,
} from '../storage/storage.ts';
import type { BoardEntry } from '../storage/storage.ts';
import { platform, fileNameOf, isDesktop } from '../platform/platform.ts';
import { fileTitle, BOARD_TITLE_MAX } from '../state.ts';
import { toast } from '../notify.ts';
import { formatBytes, markClosed, whenLabel } from '../util.ts';
import { readPref, writePref } from '../prefs.ts';
import { ask } from './dialog.ts';
import { icon, isMenuOpen, menuButton, openAnchored } from './menu.ts';
import type { MenuAnchor } from './menu.ts';
import { connectCloud } from './cloud-connect.ts';
import type { RemoteBoard } from '../storage/cloud/sync.ts';

let root: HTMLDivElement | null = null;
let opener: HTMLElement | null = null;

/**
 * A token identifying the render this belongs to. The panel can be re-rendered
 * or closed while the disk or Drive is being asked, and an answer that came back
 * for a grid nobody is looking at must not touch it. Compared rather than
 * aborted: there is no fetch to cancel without threading an AbortController
 * through the provider interface for one caller.
 */
let renderToken = 0;

/** The parts of the panel that change without a render. */
let ui: { panel: HTMLElement, grid: HTMLElement, count: HTMLElement, remove: HTMLButtonElement } | null = null;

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
const byName = () => readPref(SORT_KEY) === 'name';
/** Tiles (the default) or one row per board, as a file explorer offers both. */
const VIEW_KEY = 'mbrd.boardsView';
const asList = () => readPref(VIEW_KEY) === 'list';
/** Fewer boards than this fit on a screen, and a search field is clutter. */
const SEARCH_FROM = 9;

const titleOf = (b: BoardEntry) => (b.current ? fileTitle() : b.title) || 'Untitled board';

export const libraryOpen = () => !!root;

/** The Boards command: open the list, or close it when it is up. */
export function toggleLibrary() {
  if (root) closeLibrary();
  else void openLibrary();
}

function closeLibrary() {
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
  // a menu. Each answers its own Escape and Tab, and the list stays.
  if (isMenuOpen() || document.querySelector('dialog[open]')) return;
  const target = e.target instanceof HTMLElement ? e.target : null;
  if (e.key === 'Escape') {
    e.stopPropagation();
    markClosed(e);
    if (selecting) { endSelect(); return; }
    if (target?.classList.contains('library-search') && query) { setQuery(''); return; }
    closeLibrary();
    return;
  }
  // Ctrl+B closes what it opened. The desktop's menu carries the accelerator
  // and runs the command itself, so the page answering too would undo it.
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b' && !isDesktop()) {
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
      if (selecting && picked.size) removeCards(pickedEntries());
      else if (b.current) void guard(() => deleteCurrent(b));
      else removeCards([b]);
      return;
    }
    if (b && e.key === 'F2') { e.preventDefault(); void rename(b); return; }
  }
  // Manual tab trap: not a <dialog>, because a modal one sits in the top layer
  // over #toast, and the Undo has to show above the list.
  if (e.key !== 'Tab') return;
  const stops = [...root.querySelectorAll<HTMLElement>(
    'button:not(:disabled):not([tabindex="-1"]), [href], input:not(:disabled), '
    + '[tabindex]:not([tabindex="-1"])')].filter(el => el.offsetParent !== null);
  if (!stops.length) return;
  const first = stops[0], last = stops[stops.length - 1];
  const on = document.activeElement;
  if (!root.contains(on)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return; }
  if (!e.shiftKey && on === last) { e.preventDefault(); first.focus(); return; }
  if (e.shiftKey && on === first) { e.preventDefault(); last.focus(); }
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
  if (typeof document === 'undefined') return;
  closeLibrary();
  // Read before the panel exists, so it is the button that opened the list and
  // not something inside it.
  //
  // SAFETY: the same claim ui/menu.ts makes about the same read - what holds
  // the keyboard on this page is a button, a field or the board, all of them
  // HTMLElements, and focus() is the only thing ever asked of what comes back.
  opener = document.activeElement as HTMLElement | null;

  root = document.createElement('div');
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
  // The board on screen first, as an app switcher has it; then by the sort.
  boards.sort((a, b) => Number(b.current) - Number(a.current)
    || (byName() ? titleOf(a).localeCompare(titleOf(b), undefined, { numeric: true, sensitivity: 'base' }) : 0));
  for (const id of picked) if (!boards.some(b => b.id === id)) picked.delete(id);

  // A redraw (a rename, Undo) keeps the scroll and the card that had focus.
  const was = ui?.grid;
  const scroll = was?.scrollTop ?? 0;
  const focused = root.contains(document.activeElement)
    ? document.activeElement?.closest<HTMLElement>('.library-card')?.dataset.board : undefined;

  root.replaceChildren();
  entries.clear();
  const panel = document.createElement('div');
  panel.className = 'library-panel' + (asList() ? ' is-list' : '');
  const grid = document.createElement('div');
  grid.className = 'library-grid';
  const empty = document.createElement('p');
  empty.className = 'library-empty';
  grid.append(columns(), empty);
  for (const b of boards) { entries.set(b.id, b); grid.append(card(b)); }

  const { bar, count, remove } = selectBar();
  ui = { panel, grid, count, remove };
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

  // The board on screen, drawn as it is now rather than as it was when last left.
  // Once the list is on screen: drawing a large board blocks the page, and it
  // used to hold back the frame the list appears in.
  requestAnimationFrame(() => setTimeout(() => {
    void refreshBoardThumb().then(url => {
      const thumb = grid.querySelector<HTMLElement>('.library-card.is-current .library-thumb');
      if (url && thumb && mine === renderToken) showThumb(thumb, url);
    }, () => {});
  }, 0));

  // And the cloud, after the paint: a round trip to somebody else's server
  // should not hold up the boards this machine already has.
  void addCloudBoards(grid);
}

/** The head: close, title, search, sort, and New board with its other ways in. */
function head(count: number) {
  const bar = document.createElement('div');
  bar.className = 'library-head';

  const shut = document.createElement('button');
  shut.type = 'button';
  shut.className = 'library-close sheet-btn sheet-close';
  shut.setAttribute('aria-label', 'Close the board list');
  shut.title = 'Close the board list';
  // A cross on the centred panel, a back arrow where the list is a screen of
  // its own (library.css shows one of the two).
  shut.append(icon('i-close'), icon('i-chevron-left'));
  shut.addEventListener('click', closeLibrary);

  const title = document.createElement('h2');
  title.className = 'sheet-title';
  title.textContent = 'Your boards';
  bar.append(shut, title);

  if (count >= SEARCH_FROM || query) {
    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'library-search';
    search.placeholder = 'Search boards';
    search.setAttribute('aria-label', 'Search your boards');
    search.value = query;
    search.addEventListener('input', () => setQuery(search.value));
    bar.append(search);
  }

  const sort = document.createElement('button');
  sort.type = 'button';
  sort.className = 'library-sort';
  const paint = () => {
    sort.textContent = byName() ? 'A–Z' : 'Recent';
    sort.title = byName() ? 'Sorted by name. Sort by most recent' : 'Sorted by most recent. Sort by name';
    sort.setAttribute('aria-label', sort.title);
  };
  paint();
  sort.addEventListener('click', () => sortBy(byName() ? 'recent' : 'name'));

  const make = document.createElement('button');
  make.type = 'button';
  make.className = 'library-make';
  make.setAttribute('aria-label', 'New board');
  make.title = 'A new board. This one stays on the list.';
  // The words go on a phone, where the head has no room for them (library.css).
  const words = document.createElement('span');
  words.textContent = 'New board';
  make.append(icon('i-plus'), words);
  make.addEventListener('click', () => guard(async () => {
    if (await newBoard()) closeLibrary();
  }));

  // The switch last, beside the close: everything right of it has a whole-pixel
  // width, so it starts on a whole pixel and its icons stay sharp and centred.
  // Placed after the words, it inherited their fractional widths.
  bar.append(sort, make, views());
  return bar;
}

function sortBy(how: 'name' | 'recent') {
  writePref(SORT_KEY, how);
  void render();
}

/** Tiles or list: a class on the panel, so switching is not a redraw. */
function views() {
  const group = document.createElement('div');
  group.className = 'library-views';
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', 'View');
  const buttons = ([['grid', 'i-view-tiles', 'Tiles'], ['list', 'i-view-rows', 'List']] as const).map(([view, glyph, label]) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'library-view';
    b.title = label;
    b.setAttribute('aria-label', label);
    b.setAttribute('aria-pressed', String(asList() === (view === 'list')));
    b.append(icon(glyph));
    b.addEventListener('click', () => {
      writePref(VIEW_KEY, view);
      for (const o of buttons) o.setAttribute('aria-pressed', String(o === b));
      ui?.panel.classList.toggle('is-list', view === 'list');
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
  const row = document.createElement('div');
  row.className = 'library-cols';
  const head = (label: string, how: 'name' | 'recent', on: boolean, arrow: string) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'library-col' + (on ? ' is-on' : '');
    b.textContent = on ? `${label} ${arrow}` : label;
    b.title = `Sort by ${label.toLowerCase()}`;
    b.addEventListener('click', () => { if (!on) sortBy(how); });
    return b;
  };
  row.append(head('Name', 'name', byName(), '↑'), head('Modified', 'recent', !byName(), '↓'));
  return row;
}

/** The head while picking several: how many, and what to do with them. */
function selectBar() {
  const bar = document.createElement('div');
  bar.className = 'library-selectbar';
  const stop = document.createElement('button');
  stop.type = 'button';
  stop.className = 'library-close sheet-btn sheet-close';
  stop.setAttribute('aria-label', 'Stop selecting');
  stop.title = 'Stop selecting';
  stop.append(icon('i-close'));
  stop.addEventListener('click', endSelect);
  const count = document.createElement('span');
  count.className = 'library-count';
  count.setAttribute('aria-live', 'polite');
  const spacer = document.createElement('div');
  spacer.className = 'library-spacer';
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'library-make library-remove';
  remove.append(icon('i-delete'), document.createTextNode('Delete'));
  remove.addEventListener('click', () => removeCards(pickedEntries()));
  bar.append(stop, count, spacer, remove);
  return { bar, count, remove };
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
  const empty = ui.grid.querySelector<HTMLElement>('.library-empty');
  if (!empty) return;
  empty.hidden = shown > 0;
  empty.textContent = q ? `No board is called "${query.trim()}"`
    : 'No boards yet. New board starts one, and this list keeps every board you make.';
  // The tab stop goes with the cards: never left on one the search hid.
  const stop = ui.grid.querySelector<HTMLElement>('.library-open[tabindex="0"]')?.closest<HTMLElement>('.library-card');
  if (!stop || stop.hidden) rove(shownCards()[0]);
}

// ---------------------------------------------------------------------------
// The other shelf: boards in Drive merged by id (the same ensureBoardId()
// mint). Best-effort: unsigned / offline / no credentials leaves the local
// shelf exactly as drawn.
// ---------------------------------------------------------------------------

/** The provider, if this build has one and somebody is signed in to it. */
async function connectedProvider() {
  const { shareProvider } = await import('../storage/cloud/cloud.ts');
  const provider = shareProvider('gdrive');
  return provider?.signedIn() ? provider : null;
}

async function addCloudBoards(grid: HTMLElement) {
  const mine = renderToken;
  let boards: RemoteBoard[];
  try {
    const provider = await connectedProvider();
    if (!provider) return;
    const { remoteBoards } = await import('../storage/cloud/sync.ts');
    boards = await remoteBoards(provider);
  } catch (err) {
    // Said to the console and not to the person: the boards they asked to see
    // are on screen, and a red toast would report a failure of something else.
    console.warn('[mbrd] could not list cloud boards:', err);
    return;
  }
  if (mine !== renderToken || !grid.isConnected) return;

  for (const b of boards) {
    if (pending.has(b.boardId)) continue;
    const on = grid.querySelector(`[data-board="${CSS.escape(b.boardId)}"]`);
    // On both shelves: one card, wearing the mark. The local card is the one
    // drawn, because it has the picture and the title and this has neither.
    if (on) { on.querySelector('.library-open')?.append(cloudMark()); continue; }
    grid.append(cloudCard(b));
  }
  filter();
}

/** The corner glyph that says "this one is in Drive too". */
function cloudMark() {
  const mark = document.createElement('span');
  mark.className = 'library-cloud';
  mark.title = 'Also kept in Google Drive';
  mark.append(icon('i-cloud'));
  return mark;
}

/**
 * A board that is in Drive and not on this machine. No picture and no title:
 * both live inside the packed board, and reading them would mean downloading
 * every board in the account to draw a list of them.
 */
function cloudCard(b: RemoteBoard) {
  const el = document.createElement('div');
  el.className = 'library-card is-cloud';
  el.dataset.board = b.boardId;

  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'library-open';
  open.tabIndex = -1;
  const thumb = document.createElement('div');
  thumb.className = 'library-thumb';
  thumb.append(icon('i-cloud'));
  const name = document.createElement('div');
  name.className = 'library-name';
  name.textContent = 'From Google Drive';
  const label = document.createElement('div');
  label.className = 'library-label';
  label.append(name);
  const when = document.createElement('div');
  when.className = 'library-when';
  when.textContent = whenLabel(Date.parse(b.modifiedTime) || 0);
  open.append(thumb, label, when);
  open.addEventListener('click', () => guard(async () => {
    if (await openCloudBoard(b)) closeLibrary();
  }));
  el.append(open);
  return el;
}

/**
 * The foot: the boards folder where a shell keeps one, and the one place the
 * list mentions the cloud unprompted - only while there is something to
 * offer. Built now and filled in after, because whether somebody is signed in
 * needs the provider module. An empty foot renders as nothing (library.css).
 */
function foot() {
  const bar = document.createElement('div');
  bar.className = 'library-foot btn-row';
  const home = boardFolder();
  if (home) {
    const open = document.createElement('button');
    open.type = 'button';
    open.append(icon('i-folder'), document.createTextNode('Open folder'));
    open.title = home;
    open.addEventListener('click', () => { void revealBoardFolder(); });
    bar.append(open);
  }
  void (async () => {
    const mine = renderToken;
    const { canShareLink } = await import('../storage/cloud/provider.ts');
    if (!canShareLink()) return;
    if (await connectedProvider()) return;
    if (mine !== renderToken || !bar.isConnected) return;

    const note = document.createElement('span');
    note.className = 'library-foot-note';
    note.textContent = 'Boards from your other machines';
    const go = document.createElement('button');
    go.type = 'button';
    go.append(icon('i-cloud'), document.createTextNode('Connect Google Drive'));
    // The press is the user gesture the sign-in popup needs, so the panel
    // stays up through it. Redrawn on success: there are cloud boards to fetch.
    go.addEventListener('click', () => {
      void connectCloud('gdrive').then(on => { if (on) return render(); });
    });
    bar.append(go, note);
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
  const img = document.createElement('img');
  img.alt = '';
  img.src = url;
  at.replaceChildren(img);
  at.classList.add('has-picture');
}

function card(b: BoardEntry) {
  const el = document.createElement('div');
  el.className = 'library-card' + (b.current ? ' is-current' : '');
  // How the cloud listing finds its match: a row's id is the board's folder name in Drive.
  el.dataset.board = b.id;

  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'library-open';
  open.tabIndex = -1;
  // Not disabled: Firefox sends no events from a disabled button, and the
  // card's menu (delete, duplicate, versions) would be out of reach.
  if (b.current) open.setAttribute('aria-current', 'true');

  const thumb = document.createElement('div');
  thumb.className = 'library-thumb';
  // Until there is a picture, a quiet mark rather than an empty grey box.
  thumb.append(icon('i-board'));
  if (b.thumb) showThumb(thumb, b.thumb);
  else if (b.path) {
    // Out of the file, after the card is up: the board carries its own picture.
    void boardFileThumb(b.id, b.path, b.at).then(url => {
      if (url && thumb.isConnected) showThumb(thumb, url);
    }, () => {});
  }
  const name = document.createElement('div');
  name.className = 'library-name';
  name.textContent = titleOf(b);
  // The name and, on the desktop, the file: one cell of the list view.
  const label = document.createElement('div');
  label.className = 'library-label';
  label.append(name);
  const when = document.createElement('div');
  when.className = 'library-when';
  when.textContent = b.current ? 'On screen now' : whenLabel(b.at);
  open.append(thumb, label, when);
  open.addEventListener('click', e => {
    if (performance.now() < quietUntil) return;
    if (selecting) { if (!b.current) togglePick(b.id); return; }
    // detail 0 is the keyboard, whose Enter opens rather than picks.
    if ((e.ctrlKey || e.metaKey || e.shiftKey) && e.detail && !b.current) { startSelect(b.id); return; }
    // The board you are on: pressing it goes back to it, as an app switcher does.
    if (b.current) { closeLibrary(); return; }
    void openBoard(b, el);
  });

  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'library-more';
  more.tabIndex = -1;
  more.setAttribute('aria-label', `More for ${titleOf(b)}`);
  more.title = 'Rename, duplicate, delete…';
  more.append(icon('i-more'));
  menuButton(more, () => cardMenu(b, el, more.getBoundingClientRect(), more));

  const check = document.createElement('span');
  check.className = 'library-check';
  check.setAttribute('aria-hidden', 'true');
  check.append(icon('i-check'));
  el.append(open, more, check);

  // A row that is a file says which file, under the title. Desktop only.
  if (b.path) {
    const file = document.createElement('div');
    file.className = 'library-file';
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
      const find = document.createElement('button');
      find.type = 'button';
      find.className = 'library-locate';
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
    { label: 'Open', icon: 'i-expand', hidden: !!b.current, action: () => { void openBoard(b, el); } },
    { label: 'Rename…', icon: 'i-rename', accel: 'F2', action: () => { void rename(b); } },
    { label: 'Duplicate', icon: 'i-duplicate',
      action: () => guard(async () => { if (await duplicateLibraryBoard(b.id)) await render(); }) },
    // The web's shelf is the board's only copy; this is the way to keep one
    // outside the browser. A file on disk is already one.
    { label: 'Download a copy', icon: 'i-download', hidden: !!b.path || !!b.current,
      action: () => guard(async () => { await saveLibraryCopy(b.id); }) },
    { label: 'Earlier versions…', icon: 'i-restore', action: () => { void showVersions(b, at); } },
    { label: 'Select', icon: 'i-check', hidden: !!b.current, action: () => startSelect(b.id) },
    { sep: true },
    b.current
      ? { label: q.label, hint: 'Opens another board first', icon: 'i-delete', danger: q.danger,
        action: () => guard(() => deleteCurrent(b)) }
      : { label: q.label, icon: 'i-delete', danger: q.danger, action: () => removeCards([b]) },
  ], { label: titleOf(b), owner, focus });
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
 * toast to go (gone()), so Undo is only ever a redraw and needs no restore on
 * any platform. A page closed in those seconds keeps the board, which is the
 * safe way to fail.
 */
function removeCards(list: BoardEntry[]) {
  const going = list.filter(b => !b.current && !pending.has(b.id));
  if (!going.length) return;
  const next = nextCard(going);
  for (const b of going) {
    pending.set(b.id, b);
    // Gone at once: no exit animation and no slide, the way a file list does it.
    ui?.grid.querySelector(`[data-board="${CSS.escape(b.id)}"]`)?.remove();
  }
  if (selecting) endSelect();
  filter();
  if (next && root?.contains(document.activeElement)) rove(next, true);
  else if (next) rove(next);
  const q = removal(going[0]);
  // Some to the bin and some only off the list: neither's words fit them all.
  const many = going.every(b => removal(b).many === q.many) ? q.many : 'Removed {n} boards';
  toast(going.length === 1 ? q.done : many.replace('{n}', String(going.length)), '', {
    label: 'Undo',
    run: () => { for (const b of going) pending.delete(b.id); void render(); },
    gone: () => { void commit(going); },
  });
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
async function commit(list: BoardEntry[]) {
  let failed = false;
  for (const b of list) {
    if (!pending.has(b.id)) continue;
    const ok = await deleteLibraryBoard(b.id, { file: b.inFolder ? b.path : '' })
      .catch(err => { console.error(err); return false; });
    pending.delete(b.id);
    if (!ok) failed = true;
  }
  // A board that could not go comes back, under the error deleteLibraryBoard() gave.
  if (failed) void render();
}

/**
 * The board on screen cannot be deleted from under itself, so it is left
 * first: for the most recent other board, or a new one when it is the only
 * board there is. Then it goes like any other, with Undo.
 */
async function deleteCurrent(b: BoardEntry) {
  const other = (await listBoards()).find(o => !o.current && !pending.has(o.id));
  const left = other ? await switchBoard(other.id) : await newBoard();
  if (!left) return;
  removeCards([{ ...b, current: false }]);
  await render();
}

/**
 * The earlier versions of one board, as a menu where the card's menu was: the
 * rolling copies a shell keeps in .autosave/, or the browser's snapshots. A
 * pick opens that version as a board of its own beside this one.
 */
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
    hint: `${whenLabel(v.at)}, ${formatBytes(v.size)}`,
    action: () => guard(async () => {
      if (await openBoardVersion(b, v, stampOf(v.at))) closeLibrary();
    }),
  })), { label: `Earlier versions of ${titleOf(b)}` });
}

/** "7 Oct 14.05": short, and with no colon, since it goes into a file name. */
function stampOf(at: number) {
  const d = new Date(at);
  const day = d.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  const two = (n: number) => String(n).padStart(2, '0');
  return `${day} ${two(d.getHours())}.${two(d.getMinutes())}`;
}
