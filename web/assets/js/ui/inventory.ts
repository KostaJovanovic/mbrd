// Board inventory — what is here and what it weighs. Reports sizes from
// stored blob lengths, never decodes images. A row is the file a card
// arrived as, with the copies the board made of it folded underneath, so
// the count is the one a person recognises: two pictures dropped, two rows.
// Orphans are reported, never offered for deletion.

import {
  board, byId, isTv, select, timelineHashes, timelinePlaying, timelineAt, timelineSteps,
  discardOriginals, replaceOldVersions,
} from '../state.ts';
import { toast } from '../notify.ts';
import { pauseTimeline } from './timeline-view.ts';
import { allAssets, assetURL, getAsset, forgetAssets } from '../storage/assets.ts';
import { boardHashes } from '../storage/mbrd.ts';
import { otherLevels } from '../board-tree.ts';
import { travelMs } from '../canvas/viewport.ts';
import { ask } from './dialog.ts';
import { cardlessHashes, itemHashes, originalHashes, el, clamp, formatBytes, hasOwn, icon, makeEl as make } from '../util.ts';
import type { Viewport } from '../canvas/viewport.ts';
import type { Item } from '../board-model.ts';

/**
 * What a stored file is to the card keeping it, in order of claim. `source` is
 * the dropped file and `main` the picture shown; they differ for a .heic or RAW
 * (see origName() in util.ts).
 */
type FileRole ='source' | 'main' | 'display' | 'still' | 'other';

/** What is keeping a file alive. Null is an orphan: nothing is. */
type Holder = 'field' | 'drawer' | 'timeline';

/** One asset, as this sheet talks about it. */
export type InventoryAsset = {
  hash: string;
  name: string;
  ext: string;
  bytes: number;
  /** What the card keeping it made it for. 'other' for a file no card claims. */
  role: FileRole;
  /** The one holder with the strongest claim on it - see the walk below. */
  held: Holder | null;
    /** Live cards using this file, in board order: only they can be flown to. */
  cards: string[];
};

/** One row: a file and every copy the same card keeps of it, added up. */
type InventoryFile = {
  /** The file the row is named after: the one dropped, when there is one. */
  head: InventoryAsset;
  /** Head first, then its copies, heaviest first. */
  files: InventoryAsset[];
  /** What the whole group weighs - the number on the row. */
  bytes: number;
    /** Which holder's list the row is in, one per group. */
  held: Holder | null;
};

export type Inventory = {
  /** How many cards of each kind, biggest count first. */
  kinds: { type: string; count: number }[];
  items: number;
  binned: number;
  /** Every stored blob, and what they add up to. */
  bytes: number;
  assets: number;
    /** Each stored file under the one holder keeping it; with `orphans` these add
     *  up to `assets` and `bytes`. */
  held: Record<Holder, { count: number; bytes: number }>;
    /** Groups on the field: what the headline counts. */
  files: number;
  /** The heaviest group on the field first, capped - see TOP. */
  largest: InventoryFile[];
    /** Drawer and Timeline groups: what undo would need, not the board's files. */
  kept: Record<'drawer' | 'timeline', InventoryFile[]>;
    /** Every hash only the past keeps, uncapped: the list to free. */
  freeable: string[];
  orphans: { count: number; bytes: number };
};

/** How many of the heaviest to name. */
const TOP = 10;

/** Files the past may not take with it: the cards, fonts and wallpaper of this
 *  board, and everything the other boards of the file name, history included. */
const stillUsed = () => new Set([board, ...otherLevels()].flatMap(doc => [...boardHashes(doc)]));

/** The whole report from what is in memory. Touches no document. */
export function boardInventory(): Inventory {
    // The same reference union packBoard() writes: a binned card still owns its
    // bytes. Three sets, so the report can name the holder.
  const onField = new Set<string>();
  // Walked into a map, not a set - the jump needs to know *which* card, not
  // only that there is one. Same walk, one more line, no second pass.
  const users = new Map<string, string[]>();
  for (const item of board.items) {
    for (const h of itemHashes(item)) {
      onField.add(h);
      const list = users.get(h);
      if (list) list.push(item.id);
      else users.set(h, [item.id]);
    }
  }
  for (const h of cardlessHashes(board)) onField.add(h);
  const inDrawer = new Set<string>();
  for (const t of board.trash) for (const h of itemHashes(t.item)) inDrawer.add(h);
    // Asked of timeline.ts, not walked here: both sides of every step, so a picture
    // deleted an hour ago is still stored.
  const inTimeline = timelineHashes();
    // meta.was, the picture an Optimize replaced, which itemHashes() doesn't carry:
    // the autosave sweep keeps it, so it counts as the Timeline's.
  for (const item of [...board.items, ...board.trash.map(t => t.item)]) {
    for (const hash of originalHashes(item)) inTimeline.add(hash);
  }

  let bytes = 0;
  let orphanBytes = 0;
  let orphanCount = 0;
  const held: Record<Holder, { count: number; bytes: number }> = {
    field: { count: 0, bytes: 0 },
    drawer: { count: 0, bytes: 0 },
    timeline: { count: 0, bytes: 0 },
  };
  const all: InventoryAsset[] = [];
  for (const [hash, asset] of allAssets()) {
        // One holder per file, strongest claim first, so the counts add up.
    const where: Holder | null = onField.has(hash) ? 'field'
      : inDrawer.has(hash) ? 'drawer'
      : inTimeline.has(hash) ? 'timeline'
      : null;
    if (where) { held[where].count++; held[where].bytes += asset.size; }
    bytes += asset.size;
    if (!where) { orphanCount++; orphanBytes += asset.size; }
    all.push({
      hash,
      name: asset.name || '',
      ext: asset.ext || '',
      bytes: asset.size,
      // Rewritten below for every file a card claims. A file no card points at
      // keeps this one and stands on its own row.
      role: 'other',
      held: where,
      cards: users.get(hash) || [],
    });
  }
  // Sorted by weight, then by hash, so the order is stable between two opens
  // of an unchanged board rather than at the whim of Map iteration order.
  all.sort((a, b) => b.bytes - a.bytes || (a.hash < b.hash ? -1 : 1));

    // Split by holder, so an Optimize's originals don't sit among the board's files.
  const groups = groupFiles(all);
  const of = (holder: Holder) => groups.filter(g => g.held === holder).slice(0, TOP);
  const field = groups.filter(g => g.held === 'field');
  const used = stillUsed();

  return {
    kinds: kindsOf(board.items.map(i => i.type)),
    items: board.items.filter(i => !isTv(i)).length,
    binned: board.trash.length,
    bytes,
    assets: all.length,
    held,
    files: field.length,
    largest: field.slice(0, TOP),
    kept: { drawer: of('drawer'), timeline: of('timeline') },
    freeable: all.filter(a => a.held === 'timeline' && !used.has(a.hash)).map(a => a.hash),
    orphans: { count: orphanCount, bytes: orphanBytes },
  };
}

/**
 * Every stored file in one group per card, claimed by the first that names it
 * (live before binned), so weights add up to `bytes`. The Timeline's leftovers
 * stand alone.
 */
function groupFiles(all: InventoryAsset[]): InventoryFile[] {
  const byHash = new Map(all.map(a => [a.hash, a]));
  const taken = new Set<string>();
  const groups: InventoryFile[] = [];

  for (const item of [...board.items, ...board.trash.map(t => t.item)]) {
    const mine: InventoryAsset[] = [];
    for (const [hash, role] of rolesOf(item)) {
      const asset = byHash.get(hash);
      if (!asset || taken.has(hash)) continue;
      taken.add(hash);
      asset.role = role;
      mine.push(asset);
    }
    if (mine.length) groups.push(gather(mine));
  }
  for (const asset of all) if (!taken.has(asset.hash)) groups.push(gather([asset]));

  // Heaviest group first, ties by hash - the same stable order the flat list
  // had, for the same reason: two opens of an unchanged board must agree.
  groups.sort((a, b) => b.bytes - a.bytes || (a.head.hash < b.head.hash ? -1 : 1));
  return groups;
}

/** One card's files, hash by hash, under the name of what each one is for. */
function rolesOf(item: Item): Map<string, FileRole> {
  const roles = new Map<string, FileRole>();
  const meta = item.meta;
  const put = (hash: unknown, role: FileRole) => {
    if (typeof hash === 'string' && hash && !roles.has(hash)) roles.set(hash, role);
  };
  put(meta?.source, 'source');
  put(item.asset?.hash, 'main');
  put(meta?.display, 'display');
  for (const key of ['thumb', 'cover', 'shot', 'poster']) put(meta?.[key], 'still');
    // Whatever else an item owns: itemHashes() is the one place that lists it.
  for (const hash of itemHashes(item)) put(hash, 'other');
  return roles;
}

/** Name the group after the dropped file, then order the copies by weight. */
function gather(files: InventoryAsset[]): InventoryFile {
  const head = files.find(f => f.role === 'source') ?? files.find(f => f.role === 'main') ?? files[0];
  const rest = files.filter(f => f !== head)
    .sort((a, b) => b.bytes - a.bytes || (a.hash < b.hash ? -1 : 1));
  return {
    head,
    files: [head, ...rest],
    bytes: files.reduce((sum, f) => sum + f.bytes, 0),
        // The head's holder speaks for the group.
    held: head.held,
  };
}

// formatBytes is binary, to agree with the trash panel and the optimiser.

/** The plural of a card kind, for the counts row. */
function kindLabel(type: string, count: number): string {
  const one: Record<string, string> = {
    image: 'picture', video: 'clip', audio: 'sound', note: 'note',
    text: 'text file', link: 'link', model: 'model', embed: 'embed',
    sticker: 'sticker', fence: 'fence', title: 'title card', ghost: 'hint',
    generic: 'file', swatch: 'colour', 'style-tile': 'style tile',
  };
  const word = hasOwn(one, type) ? one[type] : type;
  return count === 1 ? word : `${word}s`;
}

/** How many cards of each kind, biggest count first. The TV is not one. */
export function kindsOf(types: string[]): Inventory['kinds'] {
  const counts = new Map<string, number>();
  for (const type of types) if (type !== 'tv') counts.set(type, (counts.get(type) || 0) + 1);
  return [...counts].map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count || (a.type < b.type ? -1 : 1));
}

/** "80 pictures, 12 notes". */
export const kindsText = (kinds: Inventory['kinds']) =>
  kinds.map(k => `${k.count} ${kindLabel(k.type, k.count)}`).join(', ');

// Wired on first open rather than at init, the same bargain ui/credits.ts
// makes - listeners a most sessions never need don't need to exist yet.
let wired = false;

/** The inventory sheet, or null on a page without one. */
// SAFETY: #inventory is a <dialog> in index.html; callers check or use `?.`.
const sheetEl = () => el('inventory') as HTMLDialogElement | null;

/** The camera, handed in by main.ts. Null until wired: then nothing flies. */
let vp: Viewport | null = null;

export function initInventory(viewport: Viewport): void { vp = viewport; }

/** Open the inventory sheet. Idempotent; safe without a document. */
export function openInventory(): void {
  const dlg = sheetEl();
  // The duck type is the runtime half of "this is a <dialog> in index.html" -
  // same shape as openCredits().
  if (!dlg || typeof dlg.showModal !== 'function') return;

  const body = el('inventory-body');
  if (body) body.replaceChildren(...report(boardInventory()));

  if (!wired) {
    wired = true;
    // Click outside to close: the sheet fills its own dialog, so a press
    // whose target is the dialog itself landed on the backdrop.
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
    el('inventory-close')?.addEventListener('click', () => dlg.close());
        // `close` catches Escape too, or the peek would hang over the board.
    dlg.addEventListener('close', hidePeek);
        // Wired by hand: a <dialog> is outside the sidebar's data-cmd listener. Closed
        // first, or the optimiser's progress lands behind the modal.
    el('inventory-optimize')?.addEventListener('click', () => {
      dlg.close();
      void import('../optimize/ui.ts').then(m => m.optimizeBoard());
    });
  }
  if (!dlg.open) dlg.showModal();
}

/**
 * The sheet's contents, through createElement only: a file name here comes off a
 * stranger's `.mbrd`.
 */
function report(inv: Inventory): HTMLElement[] {
  const out: HTMLElement[] = [];

    // Cards first: the file count is larger and never the question.
  out.push(line('inv-total', `${inv.items} ${inv.items === 1 ? 'card' : 'cards'}`));

  out.push(line('inv-kinds', kindsText(inv.kinds) ||'Nothing on this board yet'));

  if (inv.binned) {
    out.push(line('inv-binned',
      `${inv.binned} more in the drawer, still ${inv.binned === 1 ? 'carrying its' : 'carrying their'} bytes`));
  }

    // The headline weighs what is on the field; history goes on the line below.
  out.push(line('inv-files', `${formatBytes(inv.held.field.bytes)} on the field, in `
    + `${inv.files} ${inv.files === 1 ? 'file' : 'files'}`));
    // The whole store, only when different: an Optimize can leave most bytes behind.
  if (inv.bytes !== inv.held.field.bytes) {
    out.push(line('inv-where', `${formatBytes(inv.bytes)} stored in all`));
  }

  out.push(...section('The heaviest', inv.largest));
    // Folded away, and headed by what the files are, not "Timeline" or "bin".
  out.push(...folded('Waiting in the drawer', inv.kept.drawer, inv.held.drawer));
  out.push(...folded('Kept in case you undo', inv.kept.timeline, inv.held.timeline,
    inv.freeable.length ? () => { void freeThePast(); } : undefined));

  if (inv.orphans.count) {
    // Reported, never offered for deletion. See the header for why.
    out.push(line('inv-orphans',
      `${inv.orphans.count} stored ${inv.orphans.count === 1 ? 'file is' : 'files are'} `
      + `no longer used by any card - ${formatBytes(inv.orphans.bytes)}. `
      + 'They are dropped the next time this board is saved to a file.'));
  }

  return out;
}

/** A heading and its list, or nothing at all when the holder holds nothing. */
function section(title: string, groups: InventoryFile[]): HTMLElement[] {
  if (!groups.length) return [];
  return [heading(title), listOf(groups)];
}

function listOf(groups: InventoryFile[]): HTMLElement {
  const list = make('ul', 'inv-list');
  for (const group of groups) list.append(groupRow(group));
  return list;
}

/** A closed fold: twisty, heading, weight, and for the past a way to delete it. */
function folded(title: string, groups: InventoryFile[],
  held: { count: number; bytes: number }, free?: () => void): HTMLElement[] {
  if (!groups.length) return [];
  const list = listOf(groups);
  list.hidden = true;
  list.id = `inv-kept-${++seq}`;
  // The heaviest are shown, the rest are counted - the cap is TOP per holder.
  const shown = groups.reduce((sum, g) => sum + g.files.length, 0);
  if (held.count > shown) {
    const more = make('li', 'inv-more');
    more.textContent = `and ${held.count - shown} more`;
    list.append(more);
  }

  const bar = make('div', 'inv-fold');
  const what = `${held.count} ${held.count === 1 ? 'file' : 'files'}`;
  bar.append(twisty(list, `${title}: show the ${what}`), heading(title),
    size(formatBytes(held.bytes)));
  if (free) {
    const btn = make('button', 'inv-free');
    btn.type = 'button';
    btn.textContent = 'Delete';
    btn.title = 'Delete every earlier version. The timeline keeps its steps and'
      + ' draws them with the pictures the cards have now.';
    btn.addEventListener('click', free);
    bar.append(btn);
  }
  return [bar, list];
}

/**
 * Delete the bytes the past holds and keep the past, in this order: cards stop
 * naming originals (`discardOriginals`), the ledger is rewritten to today's files
 * (`replaceOldVersions`), then the bytes are freed. The sheet closes first and
 * reopens on the new numbers.
 */
async function freeThePast(): Promise<void> {
    // Not during a replay: it would rewrite the moment being stood on.
  if (timelinePlaying()) {
    toast('The timeline cannot be changed while it plays', '', { label: 'Pause', run: pauseTimeline });
    return;
  }
    // Nor scrubbed back: it would delete the new copies and keep the originals.
  if (timelineAt() < timelineSteps().length) {
    toast('The timeline is standing in the past. Bring it to the end first.');
    return;
  }
  const held = boardInventory().held.timeline;
  sheetEl()?.close();
  const answer = await ask({
    title: 'Delete the earlier versions?',
    body: `${formatBytes(held.bytes)} of earlier versions goes. The timeline keeps every`
      + ' step: where a step showed an older copy of a picture, it shows the card\'s'
      + ' picture as it is now. Undo is emptied. There is no going back.',
    go: 'Delete them',
    danger: true,
  });
  if (answer !== 'go') { openInventory(); return; }

    // Read again: the board can change while the dialog is up.
  const doomed = new Set(boardInventory().freeable);
  for (const hash of discardOriginals()) doomed.add(hash);
  // An original can also be a wallpaper, or the picture of another card.
  for (const hash of stillUsed()) doomed.delete(hash);
  replaceOldVersions(doomed);
  const freed = forgetAssets(doomed);
  let bytes = 0;
  for (const size of freed.values()) bytes += size;
  toast(freed.size
    ? `${formatBytes(bytes)} freed - ${freed.size} earlier ${freed.size === 1 ? 'version' : 'versions'} deleted`
    : 'There was nothing left to delete');
  openInventory();
}

/**
 * One group as a row: the head weighing the whole group, and a twisty for the
 * copies. Expanding and flying to the card are separate controls.
 */
function groupRow(group: InventoryFile): HTMLElement {
  const row = make('li', 'inv-row');
  if (!group.head.held) row.dataset.orphan = '';

  const head = make('div', 'inv-group');
  let kids: HTMLElement | null = null;
  if (group.files.length > 1) {
    kids = make('ul', 'inv-kept');
    kids.id = `inv-kept-${++seq}`;
    kids.hidden = true;
        // The head included, so the indented weights add up.
    for (const file of group.files) {
      const kid = make('li', 'inv-kid');
      kid.append(fileLine(file, file.bytes, peekOf([file]), ROLE_LABEL[file.role]));
      kids.append(kid);
    }
    const copies = group.files.length - 1;
    head.append(twisty(kids, copies === 1 ? 'Show the copy this file keeps'
      : `Show the ${copies} copies this file keeps`));
  } else {
    // An empty slot where the twisty would be, so a row with no copies keeps
    // the same name column as the rows around it.
    const slot = make('span', 'inv-slot');
    head.append(slot);
  }
  head.append(fileLine(group.head, group.bytes, peekOf(group.files)));
  row.append(head);
  if (kids) row.append(kids);
  return row;
}

/** Row ids for aria-controls. Rebuilt with the list on every open. */
let seq = 0;

/** The disclosure beside a row or a heading. Closed on arrival: what it hides
 * is the answer to a question, and the question is asked by opening it. */
function twisty(kids: HTMLElement, label: string): HTMLElement {
  const btn = make('button', 'inv-twisty');
  btn.type = 'button';
  btn.setAttribute('aria-controls', kids.id);
  btn.setAttribute('aria-expanded', 'false');
  btn.setAttribute('aria-label', label);
  btn.title = label;
  btn.append(icon('i-chevron-right'));
  btn.addEventListener('click', () => {
    const open = btn.getAttribute('aria-expanded') === 'true';
    btn.setAttribute('aria-expanded', open ? 'false' : 'true');
    kids.hidden = open;
  });
  return btn;
}

/** What each file in an opened row is for; the filename stays in the title.
 *  Empty for `other`. */
const ROLE_LABEL: Record<FileRole, string> = {
  source: 'The file as it arrived',
  main: 'What the card shows',
  display: 'A screen-sized copy',
  still: 'A thumbnail',
  other: '',
};

/** One line: name, users, weight, and a way to the card. `bytes` is passed, since
 *  a group's line carries the group's. */
function fileLine(asset: InventoryAsset, bytes: number, shown: Peek | null,
  label = ''): HTMLElement {
  // Stored name, else extension, else the first of the hash - a pasted
  // picture has no filename and an empty row looks broken rather than nameless.
  const filename = asset.name || (asset.ext ? `.${asset.ext}` : asset.hash.slice(0, 8));
  const name = make('span', 'inv-name');
  name.textContent = label || filename;
  const size = make('span', 'inv-size');
  size.textContent = formatBytes(bytes);

  const to = asset.cards[0];
  if (!to) {
    const still = make('div', 'inv-line');
    if (label) still.title = filename;
    still.append(name, size);
    return still;
  }

  const go = make('button', 'inv-line');
  go.type = 'button';
  go.append(name);
  // Drawn only when it is news - "used by 1" on nine rows out of ten is noise
  // that buries the one row saying 3.
  if (asset.cards.length > 1) {
    const used = make('span', 'inv-used');
    used.textContent = `used by ${asset.cards.length}`;
    go.append(used);
  }
  go.append(size);
  const where = asset.cards.length > 1
    ? `Go to the first of ${asset.cards.length} cards using this file`
    : 'Go to the card using this file';
  // The filename leads when the row is showing a label instead - it is the one
  // thing the words above cannot say, and hover is where it belongs.
  go.title = label ? `${filename} - ${where}` : where;
  go.addEventListener('click', () => jump(to));
  if (shown) {
    go.addEventListener('pointerenter', () => showPeek(go, shown));
    go.addEventListener('pointerleave', hidePeek);
        // Keyboard too. :focus-visible, since showModal() focuses the first row.
    go.addEventListener('focus', () => { if (go.matches(':focus-visible')) showPeek(go, shown); });
    go.addEventListener('blur', hidePeek);
  }
  return go;
}

/** Select the card and fly to it, the sheet closed first. byId() again: the board
 *  can change meanwhile. */
function jump(id: string): void {
  hidePeek();
  sheetEl()?.close();
  const item = byId(id);
  if (!item) return;
  select([id]);
  vp?.fit([item], 120, travelMs());
}

// The peek: one box, made on first hover and kept, inside the <dialog> (the
// backdrop paints over <body>). Square, so placement needs no measurement.

/** The peek's side, in px. Must agree with .inv-peek in dialog.css. */
const PEEK = 168;
/** Clearance from the sheet and from the edge of the window. */
const PEEK_GAP = 12;

/** What a row peeks: a picture's own hash, or a clip and its still. */
type Peek = { still: string | null, clip: string | null };

let peek: HTMLElement | null = null;
let peekImg: HTMLImageElement | null = null;
let peekClip: HTMLVideoElement | null = null;

// What a browser draws in an <img>, listed: a .dng or .heic is image/* but draws
// nothing. The extension covers a missing MIME.
const DRAWABLE = /^image\/(png|jpeg|gif|webp|avif|bmp|svg\+xml|x-icon|vnd\.microsoft\.icon)$/;
const DRAWABLE_EXT = /^(png|jpe?g|gif|webp|avif|bmp|svg|ico)$/i;

/**
 * What a row peeks, chosen across the group: the display copy first (a RAW can't
 * be drawn), and a clip plays muted over its still.
 */
function peekOf(files: InventoryAsset[]): Peek | null {
  const ORDER: FileRole[] = ['display', 'still', 'main', 'source', 'other'];
  const mimeOf = (file: InventoryAsset) => getAsset(file.hash)?.mime || '';
  const still = files
    .filter(file => DRAWABLE.test(mimeOf(file)) || DRAWABLE_EXT.test(file.ext))
    .sort((a, b) => ORDER.indexOf(a.role) - ORDER.indexOf(b.role))[0];
  const clip = files.find(file => mimeOf(file).startsWith('video/'));
  if (!still && !clip) return null;
  return { still: still?.hash ?? null, clip: clip?.hash ?? null };
}

function showPeek(row: HTMLElement, shown: Peek): void {
  const dlg = sheetEl();
  const still = shown.still ? assetURL(shown.still) : null;
  const clip = shown.clip ? assetURL(shown.clip) : null;
  if (!dlg || (!still && !clip)) return;

  if (!peek) {
    peek = make('div', 'inv-peek');
    peekImg = make('img');
    // Decorative: the row beside it already names the file.
    peekImg.alt = '';
        // An undrawable original: take the empty box away.
    peekImg.addEventListener('error', () => { if (peekImg && !peekImg.hidden) hidePeek(); });
    peekClip = make('video');
    // Muted, so it may play without a press. Inline, so a phone does not take
    // it full screen. Looped, since a peek is a glance and not a playback.
    peekClip.muted = true;
    peekClip.loop = true;
    peekClip.playsInline = true;
    peekClip.setAttribute('aria-hidden', 'true');
    peek.append(peekImg, peekClip);
  }
  if (peek.parentNode !== dlg) dlg.append(peek);
  peekImg!.hidden = !!clip;
  peekClip!.hidden = !clip;
  if (clip) {
    peekClip!.poster = still || '';
    if (peekClip!.src !== clip) peekClip!.src = clip;
    // A clip this browser cannot decode refuses, and its poster stays up.
    void peekClip!.play().catch(() => {});
  } else {
    stopClip();
    if (still && peekImg!.src !== still) peekImg!.src = still;
  }
  peek.hidden = false;

  // Beside the sheet, on whichever side has room, over it when neither does -
  // which on a phone is every time.
  const r = row.getBoundingClientRect();
  const box = dlg.getBoundingClientRect();
  const right = box.right + PEEK_GAP;
  const left = box.left - PEEK_GAP - PEEK;
  const x = right + PEEK <= innerWidth - PEEK_GAP ? right
    : left >= PEEK_GAP ? left
      : clamp(r.left, PEEK_GAP, innerWidth - PEEK - PEEK_GAP);
  const y = clamp(r.top + r.height / 2 - PEEK / 2, PEEK_GAP, innerHeight - PEEK - PEEK_GAP);
  // CSSOM rather than a style attribute: style-src carries no 'unsafe-inline'.
  // See web/_headers.
  peek.style.left = `${Math.round(x)}px`;
  peek.style.top = `${Math.round(y)}px`;
}

function hidePeek(): void {
  if (peek) peek.hidden = true;
  stopClip();
}

/** Let go of the clip: a <video> that keeps its source keeps its decoder. */
function stopClip(): void {
  if (!peekClip?.getAttribute('src')) return;
  peekClip.pause();
  peekClip.removeAttribute('src');
  peekClip.load();
}

function worded(tag: 'h3' | 'p' | 'span', className: string, text: string): HTMLElement {
  const node = make(tag, className);
  node.textContent = text;
  return node;
}

const heading = (text: string) => worded('h3', 'inv-head', text);
const line = (className: string, text: string) => worded('p', className, text);
/** A weight in the size column - the same face and figures as a row's. */
const size = (text: string) => worded('span', 'inv-size', text);
