// The owner's changes laid on a guest's copy of the board, touching only the
// cards they name: timeline.ts's own way remakes every card. Everything here came
// from another machine, so each card and setting goes through the file reader's checks.

import {
  board, bus, byId, loadBoard, selection,
} from '../state.ts';
import { binnedBy, normalizeBoard } from '../board-schema.ts';
import { dropIdIndex, isJoinEnd, makeItem, normalizeConnections, cleanBoardTitle } from '../board-model.ts';
import type { Geometry, Item, TrashEntry } from '../board-model.ts';
import { putChild } from '../board-tree.ts';
import { activateLayoutSettings, captureLayout, completeLayout, geometryOf, writeLayout } from '../layout.ts';
import { restick } from '../sticky.ts';
import { isFence, refence, refenceAround, refenceArrivals } from '../fences.ts';
import { placeless, placeOf } from '../timeline.ts';
import type { Delta } from '../timeline.ts';
import { isRecord } from '../util.ts';
import { boxOf, headed } from './glide.ts';
import type { Box } from './glide.ts';
import { againOn, changesOf, fieldAt, fieldsOf, lineChanges, linesOf, orderOf, parsed, putField, restOf, same } from './patch.ts';
import type { Rec, Section } from './patch.ts';

const PLACE = ['x', 'y', 'w', 'h', 'rot', 'z'] as const;
const NOTHING: ReadonlySet<string> = new Set();

/** A card's text as a card of ours, checked as a file's are, its place apart. */
// A height of its own, or each card would look for the top of the whole board.
const face = (raw: Rec, id: string) => placeless(makeItem({ ...raw, id, z: 0 }));

/** The fields of `to` that differ, onto a live card, but those in `keep`. */
function putFace(live: Item, from: Rec, to: Rec, keep: ReadonlySet<string>) {
  const next = face(to, live.id);
  for (const field of fieldsOf(face(from, live.id), next)) if (!keep.has(`items ${live.id} ${field}`)) putField(live, field, fieldAt(next, field));
}

/** The four numbers, rotation and height in the stack of a place, checked as a card's are. */
function putPlace(at: Geometry | Item, id: string, from: Rec | null, to: Rec, keep: ReadonlySet<string>) {
  const { x, y, w, h, rot, z } = at, now = makeItem({ x, y, w, h, rot, z, ...to, id });
  for (const key of PLACE) if ((!from || from[key] !== to[key]) && !keep.has(`desktop ${id} ${key}`)) at[key] = now[key];
}

/** A bin entry's text as one of ours, or null. */
function binned(text: string): TrashEntry | null {
  const raw = parsed(text);
  return raw && isRecord(raw.item) ? { item: makeItem(raw.item), at: Number(raw.at) || Date.now(), ...binnedBy(raw) } : null;
}

/**
 * Lay one change, but the fields in `keep` (keysOf() in patch.ts): this person
 * changed those since. Answers where each card it moved was, for glide.ts.
 */
export function layEdit(delta: unknown, keep: ReadonlySet<string> = NOTHING): Map<string, Box> {
  const moved = new Map<string, Box>(), feed = board.layoutMode === 'mobile';
  if (!isRecord(delta)) return moved;
  const added: string[] = [], faces: string[] = [], gone = new Set<string>();
  const places = new Map(changesOf(delta, 'desktop').map(([id, from, to]) => [id, { from: parsed(from), to: parsed(to) }]));
  for (const [id, from, to] of changesOf(delta, 'items')) {
    if (keep.has(`items ${id}`)) continue;
    const live = byId(id), next = parsed(to);
    if (!next) { if (live) gone.add(id); continue; }
    if (live) {
      putFace(live, parsed(from) ?? placeless(live), next, keep);
      faces.push(id);
    } else if (from === null) {
      const place = places.get(id)?.to;
      board.items.push(makeItem({ ...next, ...place, id }));
      if (feed && place) board.layouts.desktop.push(geometryOf({ ...makeItem({ ...place, id }) }));
      added.push(id);
    }
  }
  let unpicked = false;
  if (gone.size) {
    board.items = board.items.filter(it => !gone.has(it.id));
    if (feed) board.layouts.desktop = board.layouts.desktop.filter(at => !gone.has(at.id));
    for (const id of gone) unpicked = selection.delete(id) || unpicked;
  }
  const order = orderOf(delta, 'items');
  if (order) {
    const rank = new Map(order.map((id, at) => [id, at]));
    board.items.sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || 0);
  }
  if (added.length || gone.size) dropIdIndex();
  const fences: Item[] = [];
  for (const [id, { from, to }] of places) {
    const live = byId(id);
    if (!live || !to || added.includes(id)) continue;
    // In the Feed the canvas is off screen, and its places are kept beside the cards.
    if (feed) {
      const at = board.layouts.desktop.find(g => g.id === id);
      if (at) putPlace(at, id, from, to, keep);
      continue;
    }
    moved.set(id, boxOf(live));
    if (isFence(live)) fences.push({ ...live });
    putPlace(live, id, from, to, keep);
  }
  if (moved.size) {
    restick(moved.keys());
    refence(moved.keys());
    refenceAround([...fences, ...fences.map(f => byId(f.id))].map(f => (f ? { x: f.x, y: f.y, w: f.w, h: f.h, rot: f.rot } : null)));
  }
  if (added.length) {
    refenceArrivals(added.map(id => byId(id)!));
    if (feed) { captureLayout(); board.layouts.mobile = board.layouts.mobile.filter(at => !added.includes(at.id)); writeLayout(completeLayout('mobile')); }
  }

  let bin = false;
  for (const [id, , to] of changesOf(delta, 'trash')) {
    if (keep.has(`trash ${id}`)) continue;
    const at = board.trash.findIndex(t => t.item.id === id), entry = to === null ? null : binned(to);
    if (to !== null && !entry) continue;
    if (at < 0) { if (entry) board.trash.unshift(entry); } else board.trash.splice(at, 1, ...(entry ? [entry] : []));
    bin = true;
  }
  const lines = restOf(delta, 'connections'), title = restOf(delta, 'title');
  if (lines) {
    const now = linesOf(board.connections);
    for (const [key, line] of lineChanges(lines.from, lines.to)) {
      if (keep.has(`line ${key}`)) continue;
      if (line === null) now.delete(key); else now.set(key, line);
    }
    // A binned card keeps its lines, for when it comes back.
    board.connections = normalizeConnections([...now.values()], new Set([...board.items, ...board.trash.map(t => t.item)].filter(isJoinEnd).map(it => it.id)));
  }
  if (title && !keep.has('title')) { board.title = cleanBoardTitle(title.to) || 'Untitled board'; bus.emit('board'); }
  if (added.length || gone.size) bus.emit('items', { added, removed: [...gone] });
  if (moved.size) bus.emit('geom', [...moved.keys()]);
  for (const id of faces) bus.emit('item', id);
  if (unpicked) bus.emit('selection');
  if (lines) bus.emit('connections');
  if (bin) bus.emit('trash');
  return moved;
}

/** An undo, or a redo, of somebody's own `delta` while others are on the board. */
export function layAgain(delta: Delta, back: boolean) {
  const next = againOn(delta, back, seeLive, board.connections, board.title);
  if (next) layEdit(next);
}

/** A card, its place on the canvas (where it is going, if it is on its way) or a bin entry of the board on screen, as text. */
export function seeLive(section: Section, id: string): string | null {
  if (section === 'trash') {
    const entry = board.trash.find(t => t.item.id === id);
    return entry ? JSON.stringify(entry) : null;
  }
  const live = byId(id);
  if (!live) return null;
  if (section === 'items') return JSON.stringify(placeless(live));
  if (board.layoutMode !== 'mobile') return JSON.stringify(placeOf({ ...live, ...headed(live) }));
  const at = board.layouts.desktop.find(g => g.id === id);
  return at ? JSON.stringify(at) : null;
}

/** The board's look and settings, whole (lookDoc() in feed.ts). */
export function layLook(doc: unknown) {
  if (!isRecord(doc)) return;
  const next = normalizeBoard({ ...doc, items: [] });
  const was: Record<string, unknown> = { ...board.settings }, header = board.mobileHeader, paper = board.wallpaper;
  board.sharedAppearance = next.sharedAppearance;
  board.layoutSettings = next.layoutSettings;
  board.arrangements = next.arrangements;
  board.mobileHeader = next.mobileHeader;
  board.titleHidden = next.titleHidden;
  board.mediaFit = next.mediaFit;
  board.paletteSources = next.paletteSources;
  board.wallpaper = next.wallpaper;
  board.hadMusic = next.hadMusic;
  board.ownLook = next.ownLook;
  activateLayoutSettings(board.layoutMode);
  const now: Record<string, unknown> = { ...board.settings };
  for (const key of Object.keys(now)) if (!same(was[key], now[key])) bus.emit('settings', key);
  if (!same(header, board.mobileHeader)) bus.emit('settings', 'mobileHeader');
  if (!same(paper, board.wallpaper)) bus.emit('settings', 'wallpaper');
  bus.emit('settings', 'mediaFit');
  bus.emit('board');
}

/** The faces of the boards inside this one. */
export function layBoards(docs: unknown) {
  if (!isRecord(docs)) return;
  for (const [id, doc] of Object.entries(docs)) if (isRecord(doc)) putChild(id, doc);
  for (const it of board.items) if (it.type === 'board') bus.emit('item', it.id);
}

/** The whole board, in place of whatever is on screen. */
export function layBoard(doc: unknown) {
  loadBoard(isRecord(doc) ? { ...doc, timeline: null } : {});
}
