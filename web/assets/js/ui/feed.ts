// The Feed: Mobile board as a masonry wall of every item. Absolute-positioned
// tiles, shortest-column-first (CSS columns break reading order, Grid masonry
// is not in the browser floor). Videos outside #world manage their own release.
// Injected deps (viewport, commands, masthead) — no document reach at import.

import {
  board, bus, isDefaultTitle, byId, adjustFilter, itemCrop, itemRotate, itemMatte,
  flipTransform, stuckTo, isRider, noteDisplay,
  select, selection, deselect, clearSelection, isMultiSelect, trackTitle, isFence, mobileRuns,
  timelinePlaying, childOf, enterBoard, isTv,
} from '../state.ts';
import { noteWords } from '../canvas/note-model.ts';
import { bakeDisplayFor } from '../optimize/picture.ts';
import {
  displayURLReady, ensureDisplay, bakedServes, type Crop, type Turn, type Matte,
} from '../canvas/display.ts';
import { baseName, clamp, div, actAsButton, readToken, str } from '../util.ts';
import { mobileOrder } from '../arrange/arrangements.ts';
// Shortest-column-first, shared with the board's own masonry - see the head of
// that file for why the two walls are one rule and two surfaces.
import { packColumns } from '../arrange/columns.ts';
import { assetURL, heldPreview, readText, urlOf } from '../storage/assets.ts';
import { buildContent, swatchHex, MARKDOWN, enrichEmbedCard, linkGlyph, fitMode } from '../canvas/renderers.ts';
import { bareHost, linkURL } from '../canvas/links.ts';
import { openExternal } from './leaving.ts';
import { embedFor, frameFor, offerButton } from '../canvas/embed.ts';
import type { EmbedSpec } from '../canvas/embed.ts';
import { kindName } from '../canvas/item-dom.ts';
import { bindDial, hintKey } from '../canvas/ghosts.ts';
import { noteTint } from '../canvas/note-model.ts';
import {
  registerPlayer, releasePlayers, nowPlaying, onNowPlaying,
} from '../canvas/audio.ts';
import { playTrack } from '../canvas/playlist-queue.ts';
import { clock, PLAY_ICON } from '../media/transport.ts';
import {
  stickerArt, stickerShape, DEFAULT_SHAPE,
} from '../stickers/catalogue.ts';
import { armedSticker, disarm } from './sticker-window.ts';
import { readFacts } from './card-facts.ts';
import { openViewer, canView } from './viewer.ts';
import { openTv } from './tv.ts';
import { openPanel as openHeaderPanel } from './mobile-header.ts';
import { unpackItem } from '../import/unpack.ts';
import { retryPicture } from '../import/drop.ts';
import { dealSong } from './clean/clean.ts';
import { renderMarkdown } from './markdown.ts';
import { shownHash, type Item } from '../board-model.ts';
import type { Point } from '../geometry.ts';
import { baseMs, fastMs, reducedMotion } from '../canvas/viewport.ts';

/** `meta` is open (board-model.ts), so what is read from it here is narrowed. */
const bakedHash = (item: Item): string => (typeof item.meta?.display === 'string' ? item.meta.display : '');

/** Which shape a tile is drawn as, and which filler builds it - see kindOf(). */
type TileKind =
  | 'image' | 'video' | 'audio' | 'note' | 'link' | 'swatch' | 'text' | 'hint' | 'file' | 'card'
  | 'fence';

/** One tile. `video` is the release discipline: the mounted <video> of a playing
 *  clip, null for a poster. */
type Tile = {
  el: HTMLElement;
  item: Item;
  kind: TileKind;
  video: HTMLVideoElement | null;
  /** The player a link tile can become. Nothing loads from it until a tap. */
  embed: EmbedSpec | null;
  /** What the tile was built from (drawnOf()), to know when it has to be again. */
  drawn: string;
};

/** A tile's placed box, in the grid's own coordinates. */
type Box = { x: number; y: number; w: number; h: number };

/** One item's place, computed for every item: the scrollbar needs them all. */
type Slot = {
  item: Item;
  kind: TileKind;
  embed: EmbedSpec | null;
  ratio: number;
  /** The fraction of the wall's width a hint takes; one for every other kind. */
  span: number;
  /** A height in pixels that wins over `ratio`; 0 for a tile laid out by shape. */
  measured: number;
  /** Written by packSlots(). */
  box: Box;
};

/** What the Feed asks of the command surface; handed in by initFeed(). */
export interface FeedCommands {
  addStickerAt: (shape: string, at: Point) => void;
  contextMenu: (x: number, y: number, id: string | null, count: number,
    opts?: { mobile?: boolean, touch?: boolean, selectAll?: () => void }) => void;
  /** Turn the multi-select mode on with this tile added - a hold on a second tile. */
  holdToPick?: (id: string) => void;
}

/**
 * Not drawn as tiles. A pinned sticker is drawn on its host's tile at the same
 * fraction of it; a loose one is not drawn at all.
 */
const HIDDEN = new Set(['title', 'fence', 'sticker']);

/** The canvas-gesture hint, which a scrolling wall answers to none of. */
const canvasOnly = (it: Item) => it.type === 'ghost'
  && hintKey(typeof it.meta?.hint === 'string' ? it.meta.hint : undefined) === 'drop';

// All seven are null until initFeed() has run and stay null on a page with no
// #mobile-feed in it, which is why every reader below tests one rather than
// asserting it - this module is built to be absent.
let root: HTMLElement | null = null;        // #mobile-feed, the scroller
let sheet: HTMLElement | null = null;       // the centred column the wall sits in
let mastheadEl: HTMLElement | null = null;  // the board's title page across the top
let titleEl: HTMLElement | null = null;
let gridEl: HTMLElement | null = null;      // the positioning context for the absolute tiles
let empty: HTMLElement | null = null;       // the "nothing to show" plate
/** styleFeedMasthead, injected from main.ts. */
let styleHeader: ((title: HTMLElement | null, box: Element | null) => void) | null = null;
let cmds: FeedCommands | null = null;       // the command surface, for the armed-sticker tap
/** The pointer that pressed last, so a tile menu a finger opened offers "Select multiple". */
let pressType = '';

/** id -> Tile, but only for the tiles inside the window - see cullWindow(). */
const tiles = new Map<string, Tile>();

/** Every item's place on the wall, in feed order, rebuilt by layout(). The
 *  window is scanned over this, so it holds items with no mounted tile. */
let slots: Slot[] = [];
let slotById = new Map<string, Slot>();

/** Host id -> the notes stuck on it, bottom first. These ride the host's tile
 *  and take no slot of their own - see riderHost(). Rebuilt by layout(). */
let riders = new Map<string, Item[]>();
/** The hosts whose notes are laid open over their tile. Kept across culls, so
 *  a tile scrolled away and back comes back as it was left. */
const notesOpen = new Set<string>();
/** Bumped by layout(), so paintRiders() redraws notes whose words may have changed. */
let riderPass = 0;
const riderDrawn = new WeakMap<HTMLElement, string>();

/** How far down the wall the TV stands, 0 to 1. Picked again for every board. */
let tvSpot = Math.random();

let cols = 2;
/** The grid's width at the last layout, so a resize can be told from a reflow. */
let gridWidth = 0;
/** Each tile's running reflow slide, so a second reflow starts from where it is drawn. */
const slides = new WeakMap<HTMLElement, Animation>();
let mastheadRaf = 0;
let layoutRaf = 0;
let cullRaf = 0;

// The hold that opens a tile's menu on touch. See the listeners in initFeed().
const HOLD_MS = 500;
const HOLD_SLOP = 10;
let holdTimer = 0;
let holdFrom: { x: number; y: number; id: string | null } | null = null;
let heldOpen = false;

function cancelHold() {
  clearTimeout(holdTimer);
  holdTimer = 0;
  holdFrom = null;
}

/** The item a press landed on, or null for the sheet between the tiles. */
function tileIdAt(target: EventTarget | null) {
  // SAFETY: the listener is on an element, so a press inside it lands on one
  // too, and closest() is only being asked whether an ancestor matches.
  // A stuck note laid open over its host answers first: its menu is the note's.
  return (target as HTMLElement | null)?.closest?.<HTMLElement>('.feed-rider, .feed-tile')?.dataset.id || null;
}

/** The tile a pick lands on, or null. A hint tile is the board's help and not
 *  one of its cards, so it is never picked. */
function pickableAt(target: EventTarget | null) {
  const tile = target instanceof Element ? target.closest<HTMLElement>('.feed-tile') : null;
  return tile && tile.dataset.kind !== 'hint' ? tile.dataset.id || null : null;
}

/** The ring on each selected tile. Only the mounted tiles: a tile built later
 *  reads the selection in buildTile(). */
function paintSelection() {
  for (const [id, t] of tiles) t.el.classList.toggle('is-selected', selection.has(id));
}

const TILE_TARGET = 210;   // the width a column aims for; more screen, more columns
const MAX_COLS = 5;
const GAP = 10;

export function initFeed(_commands: FeedCommands | null,
  headerStyle: ((title: HTMLElement | null, box: Element | null) => void) | null) {
  styleHeader = typeof headerStyle === 'function' ? headerStyle : null;
  cmds = _commands;
  root = document.getElementById('mobile-feed');
  if (!root) return;

  sheet = div('feed-sheet');
  root.appendChild(sheet);

  mastheadEl = div('feed-masthead');
  titleEl = document.createElement('h2');
  titleEl.className = 'feed-title';
    // A press on the name opens the masthead editor, as the pen button does.
  actAsButton(titleEl, openHeaderPanel);
  titleEl.setAttribute('aria-controls', 'header-panel');
  mastheadEl.appendChild(titleEl);
  // The wallpaper on a phone, behind the name and scrolling with it (ui/wallpaper.ts).
  const art = div('feed-art');
  art.setAttribute('aria-hidden', 'true');
  sheet.append(art, mastheadEl);

  gridEl = div('feed-grid');
  sheet.appendChild(gridEl);

  empty = div('feed-empty');
  empty.innerHTML =
    '<p class="feed-empty-title">Nothing to show yet</p>'
    + '<p class="feed-empty-body">Drop pictures, video, notes or files on the board '
    + 'and they land here.</p>';
  sheet.appendChild(empty);

  paintMasthead();

    // Tap-to-place. On the scroller, since tiles are rebuilt; capture, so an armed
    // tap can't also open a link or start a track.
  root.addEventListener('pointerdown', e => {
    if (!armedSticker() || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    // Asserted: the line above returned unless there was one, and nothing
    // between the two can disarm it.
    const shape = armedSticker()!.shape;
    const at = feedPointToWorld(e.clientX, e.clientY);
    disarm();
    // A tap missing every tile disarms instead of placing: a loose sticker
    // has nowhere to go in the feed (see HIDDEN), so placing it would make
    // something nobody could then see.
    if (at) cmds?.addStickerAt(shape, at);
  }, true);

    /**
     * The tile's menu. It retargets first: its selection-wide rows act on the
     * board's selection, so opening outside it must select this tile, as
     * openMenuAt() does in canvas/input.ts (or Delete hits another card). In
     * multi-select mode the tile joins the group.
     */
  function openTileMenu(x: number, y: number, id: string) {
    // Its rows edit, and the board is read-only while the Timeline plays.
    if (timelinePlaying()) return;
    if (!selection.has(id)) select([id], isMultiSelect());
    cmds?.contextMenu(x, y, id, selection.size, { mobile: true, touch: pressType === 'touch' });
  }

  /** Off every tile, the board's own menu, as the canvas opens on bare ground. */
  function openSheetMenu(x: number, y: number) {
    if (timelinePlaying()) return;
    // Select all takes the tiles the wall shows, never the title or a sticker.
    const shown = () => slots.filter(s => s.kind !== 'hint' && s.kind !== 'fence').map(s => s.item.id);
    cmds?.contextMenu(x, y, null, selection.size, { mobile: true, selectAll: () => select(shown()) });
  }

    // The Feed covers #viewport, so neither its contextmenu listener nor its long
    // press reaches a tile. Its own pair here: input.ts must not be split.
  root.addEventListener('contextmenu', e => {
    const id = tileIdAt(e.target);
    e.preventDefault();
    cancelHold();
    if (heldOpen) return;
    // The engines whose long press arrives as this event, before the timer.
    if (id && pressType === 'touch' && selection.size && !selection.has(id) && !isMultiSelect() && cmds?.holdToPick) {
      heldOpen = true;
      cmds.holdToPick(id);
    } else if (id) openTileMenu(e.clientX, e.clientY, id);
    else openSheetMenu(e.clientX, e.clientY);
  });
  root.addEventListener('pointerdown', e => {
    // Touch only. A mouse has the button above, and a pen reports its own
    // contextmenu on a barrel press; arming a timer for either would open the
    // menu twice or open it on a drag that was going to scroll.
    if (e.pointerType !== 'touch') return;
        // Spent here too: iOS fires no click after a long press, and the flag would
        // swallow the next tap.
    heldOpen = false;
    cancelHold();
    holdFrom = { x: e.clientX, y: e.clientY, id: tileIdAt(e.target) };
    holdTimer = setTimeout(() => {
      holdTimer = 0;
      if (!holdFrom) return;
      // Suppress the tap that would otherwise follow: the tile's own click
      // handler opens the viewer, and a hold shouldn't open both a menu and an item.
      heldOpen = true;
      const { x, y, id } = holdFrom;
      // A hold on a second tile while one is picked builds a group, as on the
      // canvas (openMenuAt() in canvas/input.ts): the mode, with this tile in it.
      if (id && selection.size && !selection.has(id) && !isMultiSelect() && cmds?.holdToPick) cmds.holdToPick(id);
      else if (id) openTileMenu(x, y, id);
      else openSheetMenu(x, y);
    }, HOLD_MS);
  }, { passive: true });
  // A finger that moved is scrolling, and a scroll is not a hold. The slop is
  // the sticker drag's, for the reason it is the same question: how far a thumb
  // wanders while meaning to stay still.
  root.addEventListener('pointermove', e => {
    if (!holdFrom) return;
    if (Math.hypot(e.clientX - holdFrom.x, e.clientY - holdFrom.y) > HOLD_SLOP) cancelHold();
  }, { passive: true });
  root.addEventListener('pointerup', cancelHold, { passive: true });
  root.addEventListener('pointercancel', cancelHold, { passive: true });
  // Capture, so it runs before the tile's own click handler rather than after it.
  root.addEventListener('click', e => {
    if (!heldOpen) return;
    heldOpen = false;
    e.preventDefault();
    e.stopPropagation();
  }, true);
    // Picking, not opening: a modifier click, or any tap in multi-select mode.
    // Capture and stopImmediatePropagation, so the tile and Unzip don't see it.
  root.addEventListener('click', e => {
    if (e.defaultPrevented) return;
    if (!(e.shiftKey || e.ctrlKey || e.metaKey || isMultiSelect())) return;
    const id = pickableAt(e.target);
    if (!id) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!deselect(id)) select([id], true);
  }, true);
  // A press on the sheet between the tiles puts the selection down, as a press
  // on bare board does on the canvas. The multi-select mode keeps its group.
  root.addEventListener('click', e => {
    if (e.defaultPrevented || isMultiSelect()) return;
    const at = e.target instanceof Element ? e.target : null;
    if (!at || at.closest('.feed-tile, .feed-masthead, button, a, input')) return;
    clearSelection();
  });
  // Every press, whatever made it. Capture, so the tile menu's hold reads it.
  root.addEventListener('pointerdown', e => { pressType = e.pointerType; },
    { capture: true, passive: true });
  // Unzip and Open on an archive or folder tile, Retry on a picture that came
  // in as a named card, and the song on a Spotless one. Capture too, so the
  // tile's own tap - open the viewer - never sees a press meant for the button.
  root.addEventListener('click', e => {
    const button = e.target instanceof Element ? e.target.closest('.card-unpack, .card-retry, .spotless-song') : null;
    const id = button && tileIdAt(button);
    if (!id) return;
    e.preventDefault();
    e.stopPropagation();
    if (button.classList.contains('spotless-song')) void dealSong(id);
    else if (button.classList.contains('card-retry')) void retryPicture(id);
    else void unpackItem(id);
  }, true);

  bus.on('board:load', () => { tvSpot = Math.random(); seenRatio.clear(); teardown(); render(); });
  bus.on('layout', () => (board.layoutMode === 'mobile' ? render() : teardown()));
  bus.on('lens', () => { if (board.layoutMode === 'mobile') render(); });
  bus.on('items', render);
  bus.on('geom', scheduleLayout);
  bus.on('board', paintMasthead);
  bus.on('fonts', paintMasthead);
  bus.on('selection', paintSelection);
  // A per-item change arrives as 'item', the same as on the canvas
  // (canvas/items.ts). A crop or a turn changes a picture's shape (ratioOf()),
  // so the wall may move as well.
  bus.on('item', id => {
    const t = tiles.get(id);
    // Its photograph has been read, so the tile has copies of its own to show.
    const read = !!t && 'unread' in t.el.dataset && heldPreview(t.item.asset?.hash) === null;
    // Or what it shows has changed: an edit, a new name. Either way it is built
    // again. Not a clip on screen: that would stop it.
    if (t && (read || (!t.video && !hasPlayer(t) && t.drawn !== drawnOf(t.item)))) {
      dropTile(t);
      tiles.delete(id);
      cullWindow();
      scheduleLayout();
      return;
    }
    if (t) writeTileFit(t);
    // A note's sheet, which its menu can now change after the fact.
    const sheet = t?.kind === 'note' ? t.el.querySelector<HTMLElement>('.feed-note') : null;
    if (sheet) { sheet.style.background = ''; paintNoteSheet(sheet, t!.item); }
    // A stuck note has no tile: it is drawn on its host's, by a layout.
    if (!t && [...riders.values()].some(notes => notes.some(n => n.id === id))) scheduleLayout();
    relayoutIfReshaped(id);
  });
  bus.on('settings', key => {
    if (key === 'arrangement' || key === 'profile') render();
    else if (key === 'mobileHeader' || key === 'appearance') paintMasthead();
  });
  onNowPlaying(markPlaying);

  new ResizeObserver(scheduleLayout).observe(root);

  // Whether the title page is on screen, for the pen button that edits it
  // (ui/mobile-header.ts).
  new IntersectionObserver(
    entries => {
      const last = entries[entries.length - 1];
      if (last) bus.emit('feed:masthead', last.isIntersecting);
    },
    { root },
  ).observe(mastheadEl);

  // The near-viewport gate for display-copy generation, with a margin so the
  // copy is in flight before the tile arrives.
  copyObs = new IntersectionObserver(entries => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      const job = copyJobs.get(e.target);
      copyJobs.delete(e.target);
      copyObs!.unobserve(e.target);
      job?.();
    }
  }, { root, rootMargin: '600px 0px' });
  addEventListener('resize', paintMasthead);
  // Scroll moves the window, so it re-culls - mounting the tiles
  // that entered and dropping the ones that left. This is also what releases a
  // scrolled-past clip's decoder, since a dropped video tile takes its <video>.
  root.addEventListener('scroll', scheduleCull, { passive: true });
  document.fonts?.ready?.then(paintMasthead).catch(() => {});

  render();
}

// ---------------------------------------------------------------------------
// Building the wall
// ---------------------------------------------------------------------------

/**
 * Everything the Feed shows in arrangement order, cut into runs: each fence's
 * cards under its name, between runs of loose cards, by fences.ts's rules (as the
 * Mobile layout packs). A fence ranks where its earliest card does, so fences
 * join the order last. Nothing here writes membership.
 */
function feedRuns(ridden: Set<string>): { band: Item | null, items: Item[] }[] {
  // The wall as it is known now, and again once every picture has been read.
  void readFacts(board.items, board.arrangement)?.then(scheduleLayout);
  const shown = mobileOrder(
    board.items.filter(it => !HIDDEN.has(it.type) && !canvasOnly(it) && !ridden.has(it.id)),
    { name: board.arrangement });
  // The TV stands anywhere among them, where it stood until the next board.
  const tv = shown.findIndex(isTv);
  if (tv >= 0) {
    const [it] = shown.splice(tv, 1);
    shown.splice(Math.floor(tvSpot * (shown.length + 1)), 0, it);
  }
  const fences = board.items.filter(isFence);
  if (!fences.length) return [{ band: null, items: shown }];
  return mobileRuns([...shown, ...fences]).filter(run => run.items.length);
}

/** The board changed: off Mobile tear down, else re-lay-out. */
function render() {
  // The `!` inside follows from the `root` test: initFeed() builds all six
  // nodes together or none, so a live root means a live wall.
  if (!root || board.layoutMode !== 'mobile') { teardown(); return; }
  paintMasthead();
  scheduleLayout();
}

/** Kind buckets, which decide the tile shape and how it is filled. */
function kindOf(item: Item): TileKind {
  if (item.type === 'fence') return 'fence';
  if (item.type === 'image') return 'image';
  if (item.type === 'video') return 'video';
  if (item.type === 'audio') return 'audio';
  if (item.type === 'note') return 'note';
  if (item.type === 'link') return 'link';
  if (item.type === 'swatch') return 'swatch';
    // A text file shows its words, as on the canvas.
  if (item.type === 'text') return 'text';
  if (item.type === 'ghost') return 'hint';
    // Drawn by the canvas's renderer (fillCard()).
  if (CARD_TYPES.has(item.type)) return 'card';
  return pictureURL(item) ? 'image' : 'file';
}

/** The types the Feed draws with the canvas's own renderer. See kindOf(). */
const CARD_TYPES = new Set(['style-tile', 'font', 'model', 'generic', 'gone', 'archive', 'folder', 'card', 'tv']);

/** The player a link becomes, or null: embedFor, the canvas card's own test. */
function linkEmbed(item: Item): EmbedSpec | null {
  if (item.type !== 'link') return null;
  return embedFor(linkURL(item.meta?.url));
}

/** The aspect (w/h) a tile is drawn at, clamped so nothing dominates a column. */
function ratioOf(item: Item) {
  const kind = kindOf(item);
  if (kind === 'link') return 2.6;
  if (kind === 'swatch') return 1;
  if (kind === 'audio') return 1;
  if (kind === 'file') return 1.4;
  // The card's own proportion, so the scaled card fills the tile. Clamped
  // wider than the rest: a card is drawn whole, not cover-cropped.
  if (kind === 'card') return clamp(item.w / Math.max(1, item.h), 0.4, 2.5);
    // A hint keeps its seeded shape: ensureGhostCards() sizes it for the column.
  if (kind === 'hint') return clamp(item.w / Math.max(1, item.h), 0.5, 3);
  // Taller than wide, because a page of words is a page. The canvas card is
  // 300x360 and this is the same proportion; anything squarer shows four lines
  // and a lot of paper.
  if (kind === 'text') return 0.75;
  const r = item.w > 0 && item.h > 0 ? item.w / item.h : 1;
    // A picture takes its own shape once loaded; clamped wide so a panorama stays
    // pressable.
  if (kind === 'image' || kind === 'video') return clamp(seenRatio.get(item.id) || r, 0.25, 4);
  return clamp(r, 0.5, 2);
}

/** Each picture's shape by id, read as it loads: the item's box is only a guess
 *  (a Fit tile drawn at it letterboxes). Kept for the board. */
const seenRatio = new Map<string, number>();

/** Note the shape a tile's picture loaded at. */
function learnRatio(t: Tile, img: HTMLImageElement) {
  if (!img.naturalWidth || !img.naturalHeight) return;
  seenRatio.set(t.item.id, img.naturalWidth / img.naturalHeight);
  relayoutIfReshaped(t.item.id);
}

/** Lay the wall out again if an item now wants another shape than its slot has. */
function relayoutIfReshaped(id: string) {
  const s = slotById.get(id);
  if (s && Math.abs(ratioOf(s.item) - s.ratio) > 0.005) scheduleLayout();
}

/** The stand-in for a tile whose picture failed. Not pictureURL(), which starts
 *  with the preview that just failed. */
function spareURL(item: Item) {
  const m = item.meta || {};
  const hash = str(m.thumb) || str(m.cover) || str(m.poster) || str(m.shot);
  return hash ? assetURL(hash) : null;
}

/** The small preview for the blur-up: never the full asset, which a phone can't
 *  afford to decode for a tile. */
function lowResURL(item: Item) {
  const m = item.meta || {};
  const hash = str(m.thumb) || str(m.preview) || str(m.cover) || str(m.poster) || str(m.shot);
  return hash ? assetURL(hash) : heldPreview(item.asset?.hash) || null;
}

/** A raster URL for anything that has one - a preview, a thumb, a poster, a cover, a shot. */
function pictureURL(item: Item) {
  const m = item.meta || {};
  const hash = str(m.preview) || str(m.thumb) || str(m.cover) || str(m.poster) || str(m.shot)
    || (item.type === 'image' || item.type === 'video' ? item.asset?.hash : null);
  return hash ? assetURL(hash) : null;
}

/** What a tile is drawn from, as one string to compare. */
function drawnOf(item: Item): string {
  const { fit: _fit, tags: _tags, locked: _locked, tint: _tint, thumb: _thumb, display: _display, ...meta } = item.meta;
  return JSON.stringify([item.type, item.name, item.asset?.hash, meta]);
}

function buildTile(item: Item): Tile {
  const kind = kindOf(item);
  // A fence's band is not a tile: no press, no menu and no sticker lands on
  // it, and every one of those looks for `.feed-tile`.
  const el = div(kind === 'fence' ? 'feed-band' : 'feed-tile');
  el.dataset.kind = kind;
  el.dataset.id = item.id;
  if (selection.has(item.id)) el.classList.add('is-selected');
  const t: Tile = {
    el, item, kind, video: null, embed: linkEmbed(item), drawn: drawnOf(item),
  };
  fillTile(t);
  wireOpen(t);
  return t;
}

/**
 * A tap opens the item, for kinds with no other use for one: links, audio and
 * video have their own. Video plays in place; the viewer is in its menu.
 */
function wireOpen(t: Tile) {
  // A board card opens the board inside it, as a double-click does on the canvas.
  const child = childOf(t.item);
  if (child) { actAsButton(t.el, () => { if (!timelinePlaying()) enterBoard(child); }); return; }
  if (isTv(t.item)) { actAsButton(t.el, openTv); return; }
  if (!OPENS.has(t.kind) || !canView(t.item.id)) return;
  actAsButton(t.el, () => openViewer(t.item.id, { thumb: t.el.getBoundingClientRect() }));
}

/** The tile kinds whose tap means "open this". See wireOpen(). */
const OPENS = new Set(['image', 'text', 'note', 'file', 'card']);

function fillTile(t: Tile) {
  const { el, kind } = t;
  el.replaceChildren();
  if (kind === 'image') return fillImage(t);
  if (kind === 'video') return fillVideo(t);
  if (kind === 'audio') return fillAudio(t);
  if (kind === 'note') return fillNote(t);
  if (kind === 'link') return fillLink(t);
  if (kind === 'swatch') return fillSwatch(t);
  if (kind === 'text') return fillText(t);
  if (kind === 'hint') return fillHint(t);
  if (kind === 'card') return fillCard(t);
  if (kind === 'fence') return fillBand(t);
  return fillFile(t);
}

/** A fence's name across the wall, over the cards it holds. */
function fillBand(t: Tile) {
  const name = div('feed-band-name');
  name.textContent = (t.item.name || '').trim() || 'Fence';
  t.el.appendChild(name);
}

/** A canvas card at its board size, scaled to the tile. One observer writes the
 *  scale; dropTile() unobserves. */
let cardObs: ResizeObserver | null = null;

function fillCard(t: Tile) {
  const host = div('feed-card');
  // Written by canvas/items.ts on #world, which this surface does not have.
  host.style.setProperty('--iz', '1');
  host.style.width = `${Math.max(1, t.item.w)}px`;
  host.style.height = `${Math.max(1, t.item.h)}px`;
  host.append(buildContent(t.item));
  t.el.appendChild(host);
  cardObs ??= new ResizeObserver(entries => {
    for (const entry of entries) {
      const tile = entry.target;
      const card = tile.firstElementChild;
      const w = card instanceof HTMLElement ? parseFloat(card.style.width) : 0;
      if (card instanceof HTMLElement && w) card.style.setProperty('--feed-s', String(tile.clientWidth / w));
    }
  });
  cardObs.observe(t.el);
}

  // The canvas's renderer; the dial is wired after mounting, as canvas/items.ts does.
function fillHint(t: Tile) {
  // The dial's rules in ghosts.css hang off .ghost-mount.
  const host = div('feed-hint ghost-mount');
  host.append(buildContent(t.item));
  t.el.appendChild(host);
  const dial = host.querySelector<HTMLInputElement>('input[type="range"]');
  if (dial) bindDial(dial);
}

function fillImage(t: Tile) {
  const img = document.createElement('img');
  img.loading = 'lazy';
  img.decoding = 'async';
  img.draggable = false;
  img.alt = t.item.name || '';
    // The sharp layer is the card-sized copy, never the original: decoding it was
    // the Feed's scroll lag (canvas/display.ts). shownHash() picks the pixels.
  const shown = shownHash(t.item);
  // The three edits baked into the copy, the same route the card and viewer
  // take - an uncropped tile here would be the only view most phone users ever
  // see of a picture that is cropped everywhere else.
  const crop = itemCrop(t.item);
  const rot = itemRotate(t.item);
  const matte = itemMatte(t.item);
  const edited = !!(crop || rot || matte) && !!shown;

    // The baked copy (meta.display) needs no decode. Not for an edited tile (it is
    // uncropped), nor above Soft on the sharpness dial.
  const baked = edited || !bakedServes() ? null : urlOf(t.item.meta?.display);
  // A runtime copy already in memory (a revisit, an edited re-mount, or a second
  // tile of the same asset) answers synchronously and wins - it is the exact
  // edit state, where the baked copy is only the plain one.
  const ready = shown ? displayURLReady(shown, crop, rot, matte) : null;
  const sharp = ready || baked;
  // The blur-up stage: the 100px thumb (or an embedded preview / poster),
  // upscaled and soft until the sharp layer lands. loading='lazy' holds even
  // this off until the tile nears the screen, so a far tile fetches nothing.
  const preview = lowResURL(t.item);
  if (shown && heldPreview(shown) !== null) t.el.dataset.unread = '';

  // A shimmer until the first pixels paint, dropped on the first load. With a
  // thumb it barely shows; without one it stands in for the blur-up stage.
  t.el.classList.add('is-loading');
  const settle = () => t.el.classList.remove('is-loading');

  if (sharp) img.src = sharp;
  else if (preview) img.src = preview;
  img.addEventListener('load', () => {
    settle();
    // The preview of an edited tile is the uncropped picture, the wrong shape.
    if (!edited || img.src !== preview) learnRatio(t, img);
  });
  // A source that will not load falls back to a spare made by another path,
  // which survives whatever this one hit. No spare - drop the shimmer anyway
  // rather than shimmer forever over an image that is never coming.
  img.addEventListener('error', () => {
    const spare = spareURL(t.item);
    if (spare && img.src !== spare) img.src = spare;
    else settle();
  });

    // Nothing baked or cached: generate as the tile nears the screen, not all at
    // once on open. Not one still being read, which is redrawn when done.
  if (!sharp && shown && heldPreview(shown) === null) wantCopy(t, img, shown, crop, rot, matte);

  applyGrade(img, t.item);
  writeTileFit(t);
  t.el.appendChild(img);
}

/** Display copies are generated as a tile nears the viewport. One observer;
 *  dropTile() unobserves. */
let copyObs: IntersectionObserver | null = null;
const copyJobs = new WeakMap<Element, () => void>();

function wantCopy(t: Tile, img: HTMLImageElement,
  shown: string, crop: Crop, rot: Turn, matte: Matte) {
  const edited = !!(crop || rot || matte);
  // A discarded tile is left alone; a live one, or one still blank, takes the
  // result. A copy that could not be made leaves the preview in place.
  const show = (url: string | null) => {
    if (url && (img.isConnected || !img.src)) img.src = url;
  };
  const run = edited || !bakedServes()
      // Edited tiles and sharper dials use the runtime display cache; a plain tile
      // hands over its baked copy.
    ? () => ensureDisplay(shown, crop, rot, matte, edited ? '' : bakedHash(t.item))
      .then(show).catch(() => {})
    // A plain tile on a board with nothing baked (an old board). One decode both
    // shows the 1024 copy and stores it as meta.display, so a save persists it.
    // Null means the original already serves - fall back to it.
    : () => bakeDisplayFor(shown).then(dhash => {
        if (dhash) noteDisplay(t.item.id, dhash);
        show(dhash ? assetURL(dhash) : assetURL(shown));
      }).catch(() => {});
  // No observer (a headless test, or an old engine) means generate at once -
  // the near-viewport gate is an optimisation, not the contract.
  if (!copyObs) { run(); return; }
  copyJobs.set(t.el, run);
  copyObs.observe(t.el);
}

/** `data-fit` for a photo or video tile, from fitMode(). */
function writeTileFit(t: Tile) {
  if (t.kind === 'image' || t.kind === 'video') t.el.dataset.fit = fitMode(t.item);
}

/** Grade and mirror, on the picture node: a tile has no .item-body. */
function applyGrade(el: HTMLElement, item: Item) {
  const filter = adjustFilter(item);
  if (filter) el.style.filter = filter;
  const flip = flipTransform(item);
  if (flip) el.style.transform = flip;
}

function fillVideo(t: Tile) {
  const url = pictureURL(t.item);
  if (url) {
    const img = document.createElement('img');
    img.loading = 'lazy'; img.decoding = 'async'; img.draggable = false; img.alt = '';
    img.src = url;
    img.addEventListener('load', () => learnRatio(t, img));
    // The poster carries the clip's grade, so a graded video reads the same on
    // the Feed as it does on the board. There is no crop on a clip - see
    // setItemCrop() in state.ts.
    applyGrade(img, t.item);
    t.el.appendChild(img);
  }
  const badge = div('feed-play');
  badge.innerHTML = PLAY_ICON;
  t.el.appendChild(badge);
  writeTileFit(t);
  // The first tap plays the clip in the tile, and each after it pauses or
  // resumes. No native controls: the now-playing bar at the foot is the
  // transport, as it is for every clip on the board.
  actAsButton(t.el, () => {
    if (!t.video) { mountVideo(t); return; }
    if (t.video.paused) t.video.play().catch(() => {});
    else t.video.pause();
  });
}

/** Swap a video tile's poster for a live, registered <video>. */
function mountVideo(t: Tile) {
  if (t.video) return;
  const url = t.item.asset?.hash ? assetURL(t.item.asset.hash) : null;
  if (!url) return;
  const v = document.createElement('video');
  v.playsInline = true;
  v.preload = 'metadata';
  v.src = url;
  const poster = pictureURL(t.item);
  if (poster) v.poster = poster;
  // The play badge stays, over the clip, and shows while it is paused.
  const badge = t.el.querySelector('.feed-play');
  t.el.replaceChildren(v);
  if (badge) t.el.append(badge);
  const paint = () => t.el.classList.toggle('is-playing', !v.paused);
  v.addEventListener('play', paint);
  v.addEventListener('pause', paint);
  t.video = v;
  registerPlayer(v, t.item);
  v.play().catch(() => {});
}

function fillAudio(t: Tile) {
  const item = t.item;
  const art = div('feed-tile-art');
  const cover = urlOf(item.meta?.cover);
  if (cover) {
    const img = document.createElement('img');
    img.loading = 'lazy'; img.decoding = 'async'; img.draggable = false; img.alt = '';
    img.src = cover;
    art.appendChild(img);
  } else {
    // No embedded art (most loose MP3s): a still waveform stands in, same
    // shape as the canvas card and playlist row.
    art.classList.add('is-placeholder');
    art.appendChild(waveBars());
  }
  // A tap plays the track here; the badge says so. Shared queue means it
  // plays into the now-playing bar and the Playlist follows, but the Feed
  // stays put.
  const badge = div('feed-tile-badge');
  badge.innerHTML = PLAY_ICON;

  const cap = div('feed-tile-cap');
  const title = div('feed-cap-title');
  // Same chain the Playlist uses, via trackTitle() (board-model.ts) - used
  // to be written out twice, differing only in the fallback word.
  title.textContent = trackTitle(item) || 'Audio';
  cap.appendChild(title);
  const bits: string[] = [];
  if (str(item.meta?.artist)) bits.push(str(item.meta?.artist));
  // Duration is a number from the importer; anything else reads as absent.
  if (typeof item.meta?.duration === 'number') bits.push(clock(item.meta.duration));
  if (bits.length) {
    const sub = div('feed-cap-sub');
    sub.textContent = bits.join(' · ');
    cap.appendChild(sub);
  }
  t.el.append(art, badge, cap);
      // Plays in place. 'board': this track, not a sequence (playTrack()).
  actAsButton(t.el, () => playTrack(item, 'board'));
}

/** A still waveform for a coverless audio tile: fixed bars, so it does not cost a
 *  decode and does not dance a wall of tiles. Heights are a fixed pattern. */
const WAVE_PATTERN = [38, 62, 90, 54, 78, 100, 46, 70, 58, 84, 42, 66];
function waveBars() {
  const w = div('feed-bars');
    // Set through the CSSOM: a `style=` parsed from markup needs 'unsafe-inline' in
    // web/_headers.
  for (const h of WAVE_PATTERN) {
    const bar = document.createElement('i');
    bar.style.height = `${h}%`;
    w.append(bar);
  }
  return w;
}

function fillNote(t: Tile) {
  const body = div('feed-note');
  body.textContent = noteText(t.item);
  paintNoteSheet(body, t.item);
  t.el.appendChild(body);
}

/** The note's words (canvas/note-model.ts), else its name, trimmed: a leading
 *  blank line makes a fixed tile look empty. */
function noteText(item: Item) {
  return (noteWords(item.meta) || item.name || '').trim();
}

function fillLink(t: Tile) {
  // A link stores its URL in meta.url (like the canvas card, renderers.ts); validate
  // it through the same scheme check so a non-http(s) string makes an inert card
  // rather than a live window.open.
  const u = linkURL(t.item.meta?.url);
  const host = u ? bareHost(u) : '';

    // An embed is only offered: nothing is requested until the tile is tapped.
  if (t.embed) {
    const spec = t.embed;
    const card = div('feed-embed');
    const hostEl = div('feed-link-host');
    // The song once its title is stored, the site until then - the same order
    // the canvas card reads (renderers.ts).
    hostEl.textContent = str(t.item.meta?.title) || t.item.name || host;
    card.append(hostEl, offerButton(spec));
    t.el.appendChild(card);
    actAsButton(t.el, () => mountEmbed(t, spec), 'link');
    return;
  }

  const card = div('feed-link');
  // The site's own mark, the same one the canvas card draws (renderers.ts), so a
  // link reads the same on both surfaces. A globe for a site with no bundled mark.
  const nameRow = div('feed-link-title');
  if (u) nameRow.append(linkGlyph(u));
  const name = div('feed-link-name');
  name.textContent = t.item.name || host || str(t.item.meta?.url) || 'Link';
  nameRow.append(name);
  const hostEl = div('feed-link-host');
  hostEl.textContent = host;
  card.append(nameRow, hostEl);
  t.el.appendChild(card);
  if (u) {
    // Through openExternal so a Feed link confirms before leaving, the same as a
    // canvas card - the tile is a div, not an anchor, so the board-wide guard
    // does not see it and it routes the exit itself.
    actAsButton(t.el, () => { void openExternal(u.href); }, 'link');
  }
}

/** Swap an offer for its player in place, once: a second tap would rebuild a
 *  running player. */
function mountEmbed(t: Tile, spec: EmbedSpec) {
  if (t.el.querySelector('.embed-frame')) return;
  const frame = frameFor(spec, t.item, true);
  frame.classList.add('feed-embed-frame');
  t.el.replaceChildren(frame);
  // On play if missing, the same hook the canvas card uses - so a title
  // fetched on either surface shows on both.
  enrichEmbedCard(t.item);
}

/** Whether its YouTube or Spotify player is in, for the address the card still has. */
const hasPlayer = (t: Tile) =>
  !!t.el.querySelector('.embed-frame') && t.embed?.src === linkEmbed(t.item)?.src;

function fillSwatch(t: Tile) {
  const block = div('feed-swatch');
    // swatchHex() only: it holds a value from the file to /^#[0-9a-f]{6}$/ before
    // it reaches a style, where a url() would make a request.
  const color = swatchHex(t.item.meta?.hex);
  block.style.background = color;
  const label = div('feed-swatch-label');
  label.textContent = color;
  t.el.append(block, label);
}

// How much of a text file a tile shows; the rest is in the viewer.
const TILE_TEXT = 2000;

/** A text file's words, filled in when read. <pre> and textContent, never
 *  innerHTML: much of this is markup from files the app did not write. */
function fillText(t: Tile) {
  const md = MARKDOWN.has(str(t.item.meta?.ext));
  const card = div('feed-text');
  const name = div('feed-text-name');
  name.textContent = baseName(t.item.name) || t.item.name || 'untitled';
  // Markdown reads as prose here as it does in the viewer - a tile showing a
  // README's hashes and asterisks is showing its scaffolding. Everything else
  // classify() routes to 'text' is source and stays source.
  const body = document.createElement(md ? 'div' : 'pre');
  body.className = md ? 'feed-text-md' : 'feed-text-body';
  card.append(name, body);
  t.el.appendChild(card);

  const hash = t.item.asset?.hash;
  if (!hash) return;
  readText(hash, TILE_TEXT).then(text => {
    // The tile may have been dropped or rebuilt while the read was out -
    // writing into a detached node is harmless, into a rebuilt one is not.
    if (!body.isConnected) return;
    if (md) body.append(renderMarkdown(text));
    else body.textContent = text;
  }).catch(() => { /* an unreadable file keeps its name and nothing else */ });
}

function fillFile(t: Tile) {
  const card = div('feed-file');
  const name = div('feed-file-name');
  // Both lines through kindName(): this is the tile every unrenderable file
  // lands on, so it is where the word `generic` used to be printed the most.
  name.textContent = baseName(t.item.name) || t.item.name || kindName(t.item);
  const kind = div('feed-file-kind');
  kind.textContent = kindName(t.item);
  card.append(name, kind);
  t.el.appendChild(card);
}

// ---------------------------------------------------------------------------
// The masonry
// ---------------------------------------------------------------------------

/** One column's width on a wall this wide. */
const colWidth = (width: number) => (width - (cols - 1) * GAP) / cols;
const spanWidth = (span: number, colW: number) => span * colW + (span - 1) * GAP;

/**
 * Shortest-column packing over every slot, each box written back onto its slot.
 * `top` is where the run starts on the wall. Returns the run's height.
 */
function packSlots(list: Slot[], width: number, top = 0): number {
  const colW = colWidth(width);
  const sized = list.map(s => {
    const span = spanFor(s, colW);
    const w = spanWidth(span, colW);
    return { span, w, h: s.measured > 0 ? s.measured : w / s.ratio };
  });

  // Half a pixel of tolerance: without it a rounding error in the eighth
  // decimal place moves a full-width tile off x = 0.
  const { spots, height } = packColumns(sized, { cols, gap: GAP, tolerance: 0.5 });

  list.forEach((s, i) => {
    s.box.x = spots[i].col * (colW + GAP);
    s.box.y = top + spots[i].top;
    s.box.w = sized[i].w;
    s.box.h = sized[i].h;
  });
  return height;
}

/** Pack each run below the whole of the one before, or a loose card would sit
 *  beside a fence's cards (packRuns() in layout.ts does the same). */
function packRuns(runs: Slot[][], width: number): number {
  let top = 0;
  for (const run of runs) top += packSlots(run, width, top) + GAP;
  return Math.max(0, top - GAP);
}

/** How tall a fence's band stands on the wall, in pixels. */
const BAND_H = 34;

/** Columns a tile takes. Kind before `span`: a span of 1 is full width only for a
 *  hint. */
function spanFor(t: Slot, colW: number): number {
  // A fence's band heads its run across the whole wall.
  if (t.kind === 'fence') return cols;
  // A player spans as many columns as its frame's floor needs - a one-column
  // Spotify tile would start the same sideways scrollbar a too-narrow card does
  // on the canvas. A fully fluid player (YouTube, minWidth 0) stays one column.
  if (t.embed && t.embed.minWidth > colW) {
    const need = Math.ceil((t.embed.minWidth + GAP) / (colW + GAP));
    return clamp(need, 1, cols);
  }
  if (t.kind !== 'hint') return 1;
  // Its seeded fraction of the wall, and at least enough width to set a line of
  // prose in. On a two-column phone the floor does not bind and a half-width
  // hint stays half-width, which is what the old mobile board did.
  const want = t.span >= 1 ? cols : Math.round(cols * t.span);
  const need = Math.ceil((HINT_MIN_W + GAP) / (colW + GAP));
  return clamp(Math.max(want, need), 1, cols);
}

// The narrowest a hint is drawn, in pixels: a floor under its seeded fraction of
// the board, low enough that a half-width hint stays half on a phone.
const HINT_MIN_W = 170;

/** A hint's fraction of the wall, as onboarding.ts seeded it; one for every other kind. */
function hintSpan(item: Item): number {
  if (kindOf(item) !== 'hint') return 1;
  const span = Number(item.meta?.span);
  return Number.isFinite(span) && span > 0 ? Math.min(1, span) : 1;
}

/** Give each hint the height its words need. A layout flush per hint, four at
 *  most. */
function measureHintSlots(list: Slot[], width: number) {
  const colW = colWidth(width);
  for (const s of list) {
    if (s.kind !== 'hint') continue;
    const t = ensureTile(s);
    // Floored below, so a card whose fonts have not landed cannot collapse.
    t.el.style.width = `${spanWidth(spanFor(s, colW), colW)}px`;
    t.el.style.height = 'auto';
    s.measured = Math.max(72, Math.ceil(t.el.scrollHeight));
    t.el.style.height = `${s.measured}px`;
  }
}

/** Give each embed its player's height, so mounting doesn't move the wall. */
function sizeEmbedSlots(list: Slot[], width: number) {
  const colW = colWidth(width);
  for (const s of list) {
    if (!s.embed) continue;
    s.measured = Math.max(72, Math.round(s.embed.playerHeight(spanWidth(spanFor(s, colW), colW))));
  }
}

/** The mounted tile for a slot, built if absent or rebuilt if what it shows changed. */
function ensureTile(s: Slot): Tile {
  let t = tiles.get(s.item.id);
  // A step on the Timeline puts new items in with no 'item' event. drawnOf() is asked
  // only then, since this runs on every scroll frame. A clip is left alone: it would stop.
  if (t && (t.kind !== s.kind || (t.item !== s.item && !t.video && t.drawn !== drawnOf(s.item)))) { dropTile(t); tiles.delete(s.item.id); t = undefined; }
  if (!t) {
    t = buildTile(s.item);
    tiles.set(s.item.id, t);
    // The tile Find flew to can be built mid-scroll, after revealInFeed() ran.
    if (s.item.id === foundId) t.el.classList.add('is-found');
    gridEl!.appendChild(t.el);
  } else {
    // Keep the tile pointed at the live item; a reused tile predates this pass.
    t.item = s.item;
  }
  return t;
}

// --- Stickers on the wall ---
// The Feed has no screen-to-world transform, so a tap goes back through the item:
// which tile, where in it, then the same place in the item's box.

/**
 * A tap as a world point on the item it landed on, or null. Item coordinates are
 * centres with y up. Approximate on a tile whose shape is clamped (ratioOf()).
 */
function feedPointToWorld(clientX: number, clientY: number): Point | null {
  const el = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('.feed-tile');
  const item = el && byId(str(el.dataset.id));
  if (!item) return null;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  const fx = (clientX - r.left) / r.width;
  const fy = (clientY - r.top) / r.height;
  return { x: item.x + (fx - 0.5) * item.w, y: item.y - (fy - 0.5) * item.h };
}

/** Draw pinned stickers on their host's tile, as percentages, so relayouts don't
 *  move them. */
function paintStickers() {
  if (!gridEl) return;
  for (const el of gridEl.querySelectorAll('.feed-sticker')) el.remove();
  for (const it of board.items) {
    if (it.type !== 'sticker' || !isRider(it)) continue;
    const host = stuckTo(it);
    const tile = host && tiles.get(host.id);
    if (!tile || !host.w || !host.h) continue;
    tile.el.append(stickerOverlay(it, host));
  }
}

function stickerOverlay(it: Item, host: Item) {
  const shape = stickerShape(it.meta?.shape) ? str(it.meta.shape) : DEFAULT_SHAPE;
  const svg = stickerArt(shape, 'feed-sticker');
  // A tint is a number (see stickerTint), and dataset takes strings - the
  // String() is the coercion the assignment was already making on its own.
  const tint = it.meta?.tint;
  if (tint) svg.dataset.tint = String(tint);
  // Centre-relative fractions turned into the top-left percentages CSS wants,
  // with the shape's own centre pulled back over the point by a translate.
  svg.style.left = `${((it.x - host.x) / host.w + 0.5) * 100}%`;
  svg.style.top = `${(0.5 - (it.y - host.y) / host.h) * 100}%`;
  svg.style.width = `${(it.w / host.w) * 100}%`;
  svg.style.height = `${(it.h / host.h) * 100}%`;
  // Negated, like canvas/items.ts: world angles run the other way from screen.
  svg.style.rotate = `${-(it.rot || 0)}deg`;
  return svg;
}

// --- Notes stuck on a card ---
// A stuck note takes no slot: it rides its host's tile, counted by a small sticky
// top right, which opens the notes over the tile.

/** The tile a stuck note rides: the first host up the chain that has one, else
 *  null and the note keeps a tile. */
function riderHost(note: Item): Item | null {
  const seen = new Set([note.id]);
  let host = stuckTo(note);
  while (host?.type === 'note' && isRider(host)) {
    if (seen.has(host.id)) return null;
    seen.add(host.id);
    host = stuckTo(host);
  }
  return host && !HIDDEN.has(host.type) ? host : null;
}

/** Every stuck note, under the tile it rides, in board order: bottom first. */
function ridersByHost() {
  const out = new Map<string, Item[]>();
  for (const it of board.items) {
    if (it.type !== 'note' || !isRider(it)) continue;
    const host = riderHost(it);
    if (!host) continue;
    const list = out.get(host.id);
    if (list) list.push(it);
    else out.set(host.id, [it]);
  }
  return out;
}

/** Only a tile whose notes changed is redrawn, so an open one stays open. */
function paintRiders() {
  for (const [id, t] of tiles) {
    const notes = riders.get(id) || [];
    const key = notes.length ? `${riderPass}|${notes.map(n => n.id).join()}` : '';
    if ((riderDrawn.get(t.el) || '') === key) continue;
    riderDrawn.set(t.el, key);
    t.el.querySelector(':scope > .feed-notes-btn')?.remove();
    t.el.querySelector(':scope > .feed-notes')?.remove();
    if (!notes.length) { notesOpen.delete(id); continue; }
    t.el.append(notesButton(id, notes));
    if (notesOpen.has(id)) t.el.append(notesLayer(id, notes));
  }
}

/** Lay a tile's notes open, or fold them away. Only the layer changes, so the
 *  button keeps its focus. */
function toggleNotes(id: string) {
  const t = tiles.get(id);
  const notes = riders.get(id);
  if (!t || !notes) return;
  const open = !notesOpen.delete(id);
  if (open) notesOpen.add(id);
  t.el.querySelector(':scope > .feed-notes')?.remove();
  if (open) t.el.append(notesLayer(id, notes));
  t.el.querySelector('.feed-notes-btn')?.setAttribute('aria-expanded', String(open));
}

/** Through noteTint(), never a raw meta value, which could be a `url(...)`. */
function paintNoteSheet(el: HTMLElement, note: Item) {
  const tint = noteTint(note.meta?.tint);
  if (tint) el.style.background = `var(--note-${tint})`;
  // Its words are dark in the dark as well (tokens.css, 3c); on plain card they are not.
  el.classList.toggle('is-sheet', !!tint);
}

/** Keep a press inside the notes off the tile under them. */
function ownPresses(el: HTMLElement) {
  el.addEventListener('click', e => e.stopPropagation());
  el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
}

function notesButton(id: string, notes: Item[]) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'feed-notes-btn';
  b.textContent = String(notes.length);
  const label = notes.length === 1 ? 'The note stuck on this' : `The ${notes.length} notes stuck on this`;
  b.title = label;
  b.setAttribute('aria-label', label);
  b.setAttribute('aria-expanded', String(notesOpen.has(id)));
  // The top note's colour, as the stack reads on the canvas.
  paintNoteSheet(b, notes[notes.length - 1]!);
  b.addEventListener('click', () => toggleNotes(id));
  ownPresses(b);
  return b;
}

/** The notes over the tile, top note first. A press on a note opens it in the
 *  viewer, and a press between them folds them away. */
function notesLayer(id: string, notes: Item[]) {
  const layer = div('feed-notes');
  for (const note of [...notes].reverse()) {
    const sheet = div('feed-rider');
    sheet.dataset.id = note.id;
    sheet.textContent = noteText(note);
    paintNoteSheet(sheet, note);
    if (canView(note.id)) actAsButton(sheet, () => openViewer(note.id));
    layer.append(sheet);
  }
  layer.addEventListener('click', e => { if (e.target === layer) toggleNotes(id); });
  ownPresses(layer);
  return layer;
}

function scheduleLayout() {
  if (layoutRaf) return;
  layoutRaf = requestAnimationFrame(() => { layoutRaf = 0; layout(); });
}

/** Size every item into a slot, then mount the window. */
function layout() {
  if (!gridEl || board.layoutMode !== 'mobile') return;
  const width = gridEl.clientWidth;
  if (width < 1) return;
  const wasCols = cols;
  cols = clamp(Math.round(width / TILE_TARGET), 2, MAX_COLS);
  // A new width or column count is a window resize, which stays instant.
  const resized = cols !== wasCols || Math.abs(width - gridWidth) >= 1;
  gridWidth = width;
  const was = new Map<string, Box>();
  if (!resized) {
    for (const id of tiles.keys()) {
      const box = slotById.get(id)?.box;
      if (box) was.set(id, { ...box });
    }
  }

  const slotOf = (it: Item): Slot => ({
    item: it, kind: kindOf(it), embed: linkEmbed(it),
    ratio: ratioOf(it), span: hintSpan(it), measured: isFence(it) ? BAND_H : 0,
    box: { x: 0, y: 0, w: 0, h: 0 },
  });
  riders = ridersByHost();
  riderPass++;
  const ridden = new Set([...riders.values()].flat().map(n => n.id));
  const runs = feedRuns(ridden).map(run => (run.band ? [run.band, ...run.items] : run.items).map(slotOf));
  slots = runs.flat();
  empty!.classList.toggle('is-shown', slots.length === 0);
  slotById = new Map(slots.map((s): [string, Slot] => [s.item.id, s]));

  measureHintSlots(slots, width);   // the one kind that must be mounted to size
  sizeEmbedSlots(slots, width);     // computed height, no DOM
  const height = packRuns(runs, width);
  gridEl.style.height = `${Math.max(0, height)}px`;

  // Every box just moved, so every mounted tile is repositioned.
  cullWindow(true);
  if (was.size) slideTiles(was);
}

/** Mounted tiles slide from old box to new on `translate`; size jumps. */
function slideTiles(was: Map<string, Box>) {
  let ms = -1;
  let easing = '';
  for (const [id, t] of tiles) {
    const from = was.get(id);
    const to = slotById.get(id)?.box;
    if (!from || !to) continue;
    // First, and cheap: the items bus fires often and most reflows move nothing.
    let dx = from.x - to.x;
    let dy = from.y - to.y;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) continue;
    if (ms < 0) {
      ms = reducedMotion() ? 0 : baseMs();
      easing = readToken('--ease') || 'ease';
    }
    if (!(ms > 0)) return;
    // Caught mid-slide: start from where the tile is drawn, not its old slot.
    const running = slides.get(t.el);
    if (running && running.playState === 'running') {
      const [x = '0', y = '0'] = getComputedStyle(t.el).translate.split(' ');
      dx += Number.parseFloat(x) || 0;
      dy += Number.parseFloat(y) || 0;
      running.cancel();
    }
    slides.set(t.el, t.el.animate(
      [{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], { duration: ms, easing }));
  }
}

// ---------------------------------------------------------------------------
// The window: DOM for a screenful, not the whole wall
// ---------------------------------------------------------------------------

/** How far past the viewport a tile is still mounted, in screens. One screen of
 *  headroom above and below absorbs a fast flick without a blank band. */
const WINDOW_SCREENS = 1;

function scheduleCull() {
  if (cullRaf) { cullWindow(); return; }
  cullRaf = requestAnimationFrame(() => { cullRaf = 0; cullWindow(); });
}

/** The grid's top in the scroller's own content coordinates. */
const gridTopIn = (scroller: HTMLElement, grid: HTMLElement) =>
  grid.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;

/**
 * Mount the tiles in the window, drop the rest. A playing video's tile stays
 * (removing it pauses it), and paintStickers() runs on every cull.
 */
function cullWindow(reposition = false) {
  if (!root || !gridEl) return;
  const view = root.clientHeight;
  const scrollTop = root.scrollTop;
  const margin = view * WINDOW_SCREENS;
  const viewTop = scrollTop - margin;
  const viewBottom = scrollTop + view + margin;
  // Out of the loop, so the whole pass forces at most one layout flush.
  const gridTop = gridTopIn(root, gridEl);

  const npEl = nowPlaying()?.el || null;
  const wanted = new Set<string>();
  // Did the mounted set change this pass? A scroll that stays within the margin
  // mounts and drops nothing, so the sticker repaint and the play mark below are
  // skipped - the two O(n) tails that would otherwise run every scroll frame.
  let changed = false;
  for (const s of slots) {
    const top = gridTop + s.box.y;
    if (top + s.box.h < viewTop || top > viewBottom) continue;
    wanted.add(s.item.id);
    // On a plain scroll only the tiles that just entered are placed - an already
    // mounted tile has not moved, so re-writing its width/height would be a
    // layout flush per tile per frame, the very cost windowing exists to avoid.
    const had = tiles.has(s.item.id);
    const t = ensureTile(s);
    if (!had) changed = true;
    if (reposition || !had) placeTile(t, s.box);
  }
  // Everything mounted but outside the window goes - unless it is the clip that
  // is playing or a pressed player, kept and simply repositioned from its slot.
  for (const [id, t] of tiles) {
    if (wanted.has(id)) continue;
    const s = slotById.get(id);
    if (s && ((t.video && t.video === npEl) || hasPlayer(t))) { placeTile(t, s.box); continue; }
    // No slot at all is a card gone from the wall (a delete), not a cull.
    dropTile(t, !s);
    tiles.delete(id);
    changed = true;
  }
  if (changed || reposition) { paintStickers(); paintRiders(); markPlaying(); }
}

/** Size and position one tile from its slot's box. */
function placeTile(t: Tile, box: Box) {
  t.el.style.width = `${box.w}px`;
  t.el.style.height = `${box.h}px`;
  t.el.style.transform = `translate(${box.x.toFixed(2)}px, ${box.y.toFixed(2)}px)`;
}

// The tile Find picked, lit for FOUND_MS. A module value and not only a class,
// because the tile is usually outside the window when the scroll starts.
const FOUND_MS = 1600;
let foundId: string | null = null;
let foundTimer = 0;

/** Scroll to an item's tile and light it (Find on the Feed). False: fly the
 *  canvas instead. */
export function revealInFeed(id: string): boolean {
  if (!root || !gridEl || !root.getClientRects().length) return false;
  // A stuck note has no tile: its host's tile is shown, with the notes laid open.
  const note = slotById.has(id) ? null : byId(id);
  const host = note?.type === 'note' ? riderHost(note) : null;
  if (host) id = host.id;
  const s = slotById.get(id);
  if (!s) return false;
  // A tile not yet mounted is built open by paintRiders() when it arrives.
  if (host && !notesOpen.has(id)) {
    if (tiles.has(id)) toggleNotes(id);
    else notesOpen.add(id);
  }
  const top = gridTopIn(root, gridEl) + s.box.y - (root.clientHeight - s.box.h) / 2;
  root.scrollTo({ top: Math.max(0, top), behavior: reducedMotion() ? 'auto' : 'smooth' });
  if (foundId) tiles.get(foundId)?.el.classList.remove('is-found');
  foundId = id;
  tiles.get(id)?.el.classList.add('is-found');
  clearTimeout(foundTimer);
  foundTimer = window.setTimeout(() => {
    if (foundId) tiles.get(foundId)?.el.classList.remove('is-found');
    foundId = null;
  }, FOUND_MS);
  return true;
}

/** Light the video tile whose clip is the one playing. */
function markPlaying() {
  const npEl = nowPlaying()?.el || null;
  for (const t of tiles.values()) {
    t.el.classList.toggle('is-playing', !!t.video && t.video === npEl);
  }
}

// ---------------------------------------------------------------------------
// The masthead
// ---------------------------------------------------------------------------

function paintMasthead() {
  if (!titleEl) return;
  titleEl.textContent = board.title;
  titleEl.classList.toggle('is-default', isDefaultTitle(board.title));
  scheduleMasthead();
}

function scheduleMasthead() {
  if (mastheadRaf || !titleEl) return;
  mastheadRaf = requestAnimationFrame(() => {
    mastheadRaf = 0;
    const w = mastheadEl ? mastheadEl.clientWidth : 0;
    // Both `!` follow the two tests this frame was scheduled behind: a
    // title must exist, and both are built together in initFeed().
    if (w > 0) {
      titleEl!.style.setProperty('--mobile-board-width', w + 'px');
      titleEl!.style.setProperty('--mobile-header-height',
        (mastheadEl!.clientHeight || w / 1.5) + 'px');
    }
    if (styleHeader) styleHeader(titleEl, mastheadEl);
  });
}

// ---------------------------------------------------------------------------

function dropTile(t: Tile, leave = false) {
  if (t.video || t.embed) { releasePlayers(t.el); t.video = null; }
  copyObs?.unobserve(t.el);
  cardObs?.unobserve(t.el);
  copyJobs.delete(t.el);
  if (!leave || !exitTile(t.el)) t.el.remove();
}

/** A deleted tile fades and shrinks out. False when off screen or motion is off. */
function exitTile(el: HTMLElement): boolean {
  const ms = fastMs();
  if (!root || !(ms > 0)) return false;
  const box = el.getBoundingClientRect();
  const view = root.getBoundingClientRect();
  if (box.bottom < view.top || box.top > view.bottom) return false;
  // Inert at once: a press on a leaving tile must not open what was deleted.
  el.inert = true;
  const frames = reducedMotion()
    ? [{ opacity: 1 }, { opacity: 0 }]
    : [{ opacity: 1, scale: '1' }, { opacity: 0, scale: '0.96' }];
  const run = el.animate(frames, { duration: ms, easing: readToken('--ease') || 'ease', fill: 'forwards' });
  const gone = () => el.remove();
  run.addEventListener('finish', gone);
  run.addEventListener('cancel', gone);
  return true;
}

/** Leave the Feed: release every clip and clear the wall. */
function teardown() {
  for (const t of tiles.values()) dropTile(t);
  tiles.clear();
  slots = [];
  slotById = new Map();
}
