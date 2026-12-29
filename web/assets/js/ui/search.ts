// Board search palette (Ctrl+K). Picks a result → selects the item and flies to it.
// Built per query, no index. Items are renamed/edited constantly; rebuilding
// a few hundred string reads per keystroke is cheaper than invalidation bugs.
// The one thing kept is each picture's colours (colour words, colour-words.ts),
// by asset hash: the bytes behind a hash never change, so neither do they.

import { board, byId, isContent, isTv, itemTags, select, rolledAway, unrollFor } from '../state.ts';
import { toast } from '../notify.ts';
import { isDesktop } from '../platform/platform.ts';
import { travelMs } from '../canvas/viewport.ts';
import { extOf, icon, makeEl as make, markClosed } from '../util.ts';
import { describeExt, formatName } from '../import/formats.ts';
import { kindName, kindTag } from '../canvas/item-dom.ts';
import type { Viewport } from '../canvas/viewport.ts';
import type { Item } from '../board-model.ts';
import { noteNameOf, shownHash, shownName } from '../board-model.ts';
import { swatchHex } from '../canvas/renderers.ts';
import { assetURL, getAsset, heldPreview } from '../storage/assets.ts';
import { dominantColors, samplePixels } from './pigments.ts';
import { colourQuery } from '../colour-words.ts';

/** What stands before a hit, by its type; a file of no other kind is a sheet. */
const TYPE_ICON: Partial<Record<Item['type'], string>> = {
  image: 'i-picture',
  video: 'i-tl-play',
  audio: 'i-music',
  note: 'i-notes',
  title: 'i-note-title',
  link: 'i-link',
  swatch: 'i-swatch',
  sticker: 'i-sticker',
  fence: 'i-fence',
  drawing: 'i-draw',
  font: 'i-edit-text',
  folder: 'i-folder',
  archive: 'i-folder',
  board: 'i-board',
  'style-tile': 'i-style-tile',
};

const MAX_HITS = 12;
const SNIPPET = 90;

type Fields = {
  name: string,
  text: string,
  url: string,
  kind: string,
  kindLabel: string,
  tags: string[],
  /** The card's colours, strongest first: a swatch's own, a picture's read. */
  colours: string[],
};

/** Each picture's dominant colours, by asset hash, once read. */
const colourCache = new Map<string, string[]>();
/** Hashes that could not be read this session, so they are not asked again. */
const unreadable = new Set<string>();
/** A read of the pictures' colours is running. */
let reading = false;

/** The pictures a card shows: its own (or its preview), a video's poster, a player's cover. */
function pictureHashes(item: Item): string[] {
  const own = item.type === 'image' ? shownHash(item) : null;
  return [own, item.meta?.cover, item.meta?.art]
    // Not one still being read, which has no id of its own to file its colours under.
    .filter((h): h is string => typeof h === 'string' && !!getAsset(h) && heldPreview(h) === null);
}

function coloursOf(item: Item): string[] {
  if (item.type === 'swatch') return [swatchHex(item.meta?.hex)];
  return pictureHashes(item).flatMap(h => colourCache.get(h) ?? []);
}

/**
 * Read the colours of every picture not read yet, one at a time, then search
 * again with whatever is in the field. Started by a colour query, so a board
 * where nobody searches by colour never decodes a picture for it.
 */
async function readColours() {
  if (reading) return;
  const want = [...new Set(board.items.flatMap(pictureHashes))]
    .filter(h => !colourCache.has(h) && !unreadable.has(h));
  if (!want.length) return;
  reading = true;
  try {
    for (const hash of want) {
      if (!node) break;
      const url = assetURL(hash);
      const [chunk] = url ? await samplePixels([url], 1) : [];
      if (chunk) colourCache.set(hash, dominantColors(chunk, 5));
      else unreadable.add(hash);
    }
  } finally {
    reading = false;
  }
  if (!field) return;
  const lit = hits[at]?.item.id;
  run(field.value);
  // The arrows may have been down the list meanwhile.
  const i = hits.findIndex(h => h.item.id === lit);
  if (i > 0) move(i);
}

type Hit = { item: Item, f: Fields, s: number };

let vp: Viewport | null = null;
/** revealInFeed() (ui/feed.ts), injected: the Feed reaches this module through
 *  its masthead, so an import back would close a cycle. */
let revealInFeed: ((id: string) => boolean) | null = null;
let node: HTMLElement | null = null;
let field: HTMLInputElement | null = null;
let list: HTMLElement | null = null;
let hits: Hit[] = [];
/** Every match, not only the MAX_HITS drawn - what "Select all" takes. */
let matched: Hit[] = [];
let at = 0;
/** What was last searched for, put back when Find opens again: the next hit
 *  for the same words was a retype away. */
let lastQuery = '';

export function initSearch(viewport: Viewport, reveal: ((id: string) => boolean) | null = null) {
  vp = viewport;
  revealInFeed = reveal;

  // Capture phase to beat the canvas key handling.
  addEventListener('keydown', e => {
    // Ctrl+K on Mac is "delete to end of line"; use Cmd+K there.
    const hotkey = e.key === 'k' && (e.ctrlKey || e.metaKey) && !e.altKey;
    if (hotkey) {
      e.preventDefault();
      e.stopPropagation();
      node ? close() : open();
      return;
    }
        // Ctrl+F too: find-in-page can't see a culled card or a file name. Only where
        // nothing else wants it, and not in the desktop app, whose menu opens it.
    if (e.key.toLowerCase() === 'f' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey
        && !isDesktop() && boardHasKeys(e.target)) {
      e.preventDefault();
      e.stopPropagation();
      open();
      return;
    }
    if (!node) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); markClosed(e); close(); return; }
    // Tabbed to a row, or out of the box: the keys are what has the focus.
    if (e.target !== field && e.target instanceof Element && e.target.closest('button, a, input, select, textarea, [contenteditable]')) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      move(e.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      // Shift+Enter takes every match, not the one under the cursor.
      if (e.shiftKey) commitAll();
      else commit(hits[at]);
    }
  }, true);

  addEventListener('pointerdown', e => {
    // SAFETY: a pointerdown is dispatched at a node in the document, never at the window.
    if (!node || node.contains(e.target as Node | null)) return;
    // Record before close so open() can detect the same press (justDismissed pattern).
    // SAFETY: as above.
    dismissedBy = e.target as Node | null;
    dismissedAt = performance.now();
    close();
  }, true);
  addEventListener('wheel', e => {
    // Over its own list the wheel scrolls it.
    // SAFETY: as above.
    if (!node?.contains(e.target as Node | null)) close();
  }, { passive: true });
  addEventListener('blur', () => close());
}

/** Whether a key press is the board's to answer: nobody is typing, and no
 *  dialog or menu sits over the board. */
function boardHasKeys(target: EventTarget | null) {
  if (target instanceof HTMLElement
      && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return false;
  return !document.querySelector('dialog[open]') && !document.getElementById('ctx-menu');
}

let dismissedBy: Node | null = null;
let dismissedAt = -Infinity;
const DISMISS_MS = 400;

// `from`: the button, so a second tap toggles instead of rebuilding.
export function open(from: Element | null = null) {
  if (node) { field!.select(); return; }
  // Under a dialog it could not be typed in, and would take the dialog's keys.
  if (document.querySelector('dialog[open]')) return;
  if (from && dismissedBy && performance.now() - dismissedAt <= DISMISS_MS
    && from.contains(dismissedBy)) {
    dismissedBy = null;
    dismissedAt = -Infinity;
    return;
  }

  node = make('div');
  node.id = 'search';
  node.setAttribute('role', 'dialog');
  node.setAttribute('aria-label', 'Find on this board');

  field = make('input');
  field.type = 'search';
  field.id = 'search-field';
  field.placeholder = 'Find a picture, a note, a link, a colour…';
  field.autocomplete = 'off';
  field.spellcheck = false;
  field.setAttribute('role', 'combobox');
  field.setAttribute('aria-expanded', 'false');
  field.setAttribute('aria-controls', 'search-hits');
  field.setAttribute('aria-autocomplete', 'list');

  list = make('div');
  list.id = 'search-hits';
  list.setAttribute('role', 'listbox');

  field.addEventListener('input', () => run(field!.value));
  node.append(field, list);
  document.body.append(node);
  field.focus();
  // The last words, selected, so typing replaces them and Enter repeats them.
  field.value = lastQuery;
  field.select();
  run(lastQuery);
}

export function close() {
  if (field) lastQuery = field.value.trim();
  node?.remove();
  node = null;
  field = null;
  list = null;
  hits = [];
  matched = [];
  at = 0;
}

// --- Matching ---

function fields(item: Item): Fields {
  const meta = item.meta || {};
  const body = typeof meta.text === 'string' ? meta.text : '';
  // A note nobody named goes by its first line.
  const name = shownName(item) || (item.type === 'note' ? noteNameOf(body) : '');
  // Note body minus first line (name already covers it).
  const text = item.type === 'note' ? afterFirstLine(body) : '';
  const url = typeof meta.url === 'string' ? meta.url : '';
  const kind = describeExt(extOf(name));
  return {
    name,
    text,
    url,
    kind: [kindName(item), kind?.label, kind?.categoryLabel, extOf(name)].filter(Boolean).join(' '),
    kindLabel: [...new Set([formatName(extOf(name)), kind?.label, kind?.categoryLabel]
      .filter(Boolean))].join(' · '),
    tags: itemTags(item),
    colours: coloursOf(item),
  };
}

const afterFirstLine = (s: string) => {
  const i = s.indexOf('\n');
  return i < 0 ? '' : s.slice(i + 1);
};

// name-starts > exact tag > name-contains > partial tag > url > note body >
// colour > kind. A colour is below the words: a card *called* red is the
// likelier thing to have meant. Among colours, the stronger in the card first.
function score(f: Fields, q: string, colour: ((hex: string) => boolean) | null) {
  const name = f.name.toLowerCase();
  if (name.startsWith(q)) return 1000 - name.length;   // shortest exact-ish first
  if (f.tags.includes(q)) return 800;
  if (name.includes(q)) return 600 - name.length;
  if (f.tags.some(t => t.includes(q))) return 500;
  if (f.url.toLowerCase().includes(q)) return 400;
  if (f.text.toLowerCase().includes(q)) return 300;
  const rank = colour ? f.colours.findIndex(colour) : -1;
  if (rank >= 0) return 250 - rank * 10;
  if (f.kind.toLowerCase().includes(q)) return 100;
  return 0;
}

function run(query: string) {
  const q = query.trim().toLowerCase();
  at = 0;

  if (!q) {
    hits = [];
    matched = [];
    draw(q);
    return;
  }

  const colour = colourQuery(q);
  if (colour) void readColours();
  matched = matches(q, colour);
  hits = matched.slice(0, MAX_HITS);

  draw(q);
}

/** Every card `q` finds, best first. */
const matches = (q: string, colour: ((hex: string) => boolean) | null): Hit[] => board.items.filter(i => !isTv(i))
  .map(item => {
    const f = fields(item);
    return { item, f, s: score(f, q, colour) };
  })
  .filter(h => h.s > 0)
  .sort((a, b) => b.s - a.s);

/** The cards a name or words find, best first, for the S box's "go"; with nothing typed, all of them, newest first. */
export function findCards(query: string): { id: string, name: string, icon: string, where: string }[] {
  const q = query.trim().toLowerCase();
  const found = q ? matches(q, null) : board.items.filter(isContent).reverse().map(item => ({ item, f: fields(item) }));
  return found.map(({ item, f }) => ({
    id: item.id, name: f.name || '(unnamed)', icon: TYPE_ICON[item.type] ?? 'i-paper', where: context(f, q) || kindTag(item),
  }));
}

// --- Drawing ---

function draw(q: string) {
  list!.replaceChildren();
  field!.setAttribute('aria-expanded', String(hits.length > 0));

  // Empty until something is typed: the field's placeholder is the whole prompt.
  if (!q) return;
  // Said while the pictures are still being read, so a short list is not taken
  // for the whole answer. The search runs again when the read is done.
  if (reading && colourQuery(q)) list!.append(note('Looking at the colours in the pictures…'));
  if (!hits.length) {
    if (!reading) list!.append(note('Nothing on this board matches that.'));
    return;
  }

  hits.forEach((h, i) => {
    const row = make('button', 'search-hit');
    row.type = 'button';
    row.setAttribute('role', 'option');
    row.id = 'search-hit-' + i;
    row.setAttribute('aria-selected', String(i === at));
    row.classList.toggle('is-at', i === at);

    const name = make('span', 'search-name');
    name.textContent = h.f.name || '(unnamed)';

    const kind = make('span', 'search-kind');
    kind.textContent = kindTag(h.item);

    row.append(icon(TYPE_ICON[h.item.type] ?? 'i-paper'), name, kind);
    // Only a match the name does not show has anything to say for itself.
    const why = context(h.f, q);
    if (why) {
      const where = make('span', 'search-where');
      where.textContent = why;
      row.append(where);
    }
    row.addEventListener('click', () => commit(h));
    list!.append(row);
  });

  // The rest of the matches, which the list stops short of: said, and taken
  // whole by one press. Outside the arrow walk - it is an action, not a hit.
  if (matched.length > 1) {
    const all = make('button');
    all.type = 'button';
    const words = make('span');
    words.textContent = matched.length > hits.length
      ? `Select all ${matched.length} matches (${matched.length - hits.length} more not shown)`
      : `Select all ${matched.length} matches`;
    const keys = make('kbd');
    keys.textContent = 'Shift+Enter';
    all.append(icon('i-select-all'), words, keys);
    all.addEventListener('click', () => commitAll());
    const row = make('div', 'search-all btn-row');
    row.append(all);
    list!.append(row);
  }

  field!.setAttribute('aria-activedescendant', 'search-hit-' + at);
}

function context(f: Fields, q: string) {
  if (f.name.toLowerCase().includes(q)) return '';
  if (f.url.toLowerCase().includes(q)) return f.url;
  const i = f.text.toLowerCase().indexOf(q);
  if (i >= 0) {
    const from = Math.max(0, i - SNIPPET / 3);
    const cut = f.text.slice(from, from + SNIPPET).replace(/\s+/g, ' ').trim();
    return (from > 0 ? '…' : '') + cut + (from + SNIPPET < f.text.length ? '…' : '');
  }
  // The colour that matched, as a value somebody can read off and type back.
  const colour = colourQuery(q);
  const match = colour ? f.colours.find(colour) : undefined;
  if (match) return match.toUpperCase();
  return f.kindLabel;
}

function note(text: string) {
  const p = make('p', 'search-note');
  p.textContent = text;
  return p;
}

function move(step: number) {
  if (!hits.length) return;
  at = (at + step + hits.length) % hits.length;
  const rows = [...list!.querySelectorAll('.search-hit')];
  rows.forEach((r, i) => {
    r.classList.toggle('is-at', i === at);
    r.setAttribute('aria-selected', String(i === at));
  });
  rows[at]?.scrollIntoView({ block: 'nearest' });
  field!.setAttribute('aria-activedescendant', 'search-hit-' + at);
}

function commit(hit: Hit | undefined) {
  if (!hit) return;
  close();
  goToCard(hit.item.id);
}

/** Select a card and fly to it. Looked up again: the board may have changed since the search. */
export function goToCard(id: string) {
  const item = byId(id);
  if (!item) return;
  // A card folded away in a rolled-up fence is what was asked for, so it opens.
  if (rolledAway(item)) unrollFor(id);
  select([id]);
  // On the Feed the canvas is hidden, so flying it moves nothing anybody sees.
  if (board.layoutMode === 'mobile' && revealInFeed?.(id)) return;
  vp!.fit([item], 120, travelMs());
}

/**
 * Every match selected and fitted. A card folded in a rolled fence is left out:
 * the next Delete must not take what nobody sees. On the Feed nothing flies.
 */
function commitAll() {
  const ids = matched.map(h => h.item.id);
  close();
  // Content only: a match on the title card or a hint is a place to fly to,
  // not a card to sweep up with forty others.
  const items = ids.map(id => byId(id)).filter((i): i is Item => !!i && isContent(i) && !rolledAway(i));
  if (!items.length) return;
  select(items.map(i => i.id));
  toast(`Selected ${items.length} matches`);
  if (board.layoutMode !== 'mobile') vp!.fit(items, 120, travelMs());
}
