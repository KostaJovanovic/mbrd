// The owner's changes laid on a guest's copy of the board, touching only the
// cards they name: timeline.ts's own way remakes every card. Everything here came
// from another machine, so each card and setting goes through the file reader's checks.

import {
  board, bus, byId, loadBoard, selection,
} from '../state.ts';
import { normalizeBoard } from '../board-schema.ts';
import { dropIdIndex, isJoinEnd, makeItem, normalizeConnections, cleanBoardTitle } from '../board-model.ts';
import type { Item } from '../board-model.ts';
import { putChild } from '../board-tree.ts';
import { activateLayoutSettings } from '../layout.ts';
import { restick } from '../sticky.ts';
import { refence } from '../fences.ts';
import { placeless } from '../timeline.ts';
import { isRecord } from '../util.ts';
import { boxOf } from './glide.ts';
import type { Box } from './glide.ts';

const PLACE = ['x', 'y', 'w', 'h', 'rot', 'z'] as const;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** One side of a change as an object, or null for absent or unreadable. */
function side(text: unknown): Record<string, unknown> | null {
  if (typeof text !== 'string') return null;
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

/** A section of a Delta: each id with what it was and what it is now. */
function changes(section: unknown): [id: string, from: Record<string, unknown> | null, to: Record<string, unknown> | null][] {
  if (!isRecord(section) || !isRecord(section.changed)) return [];
  return Object.entries(section.changed).flatMap(([id, pair]) => {
    if (!Array.isArray(pair)) return [];
    const to = side(pair[1]);
    // Only a plain null takes a card away; one that cannot be read is no change.
    return to || pair[1] === null ? [[id, side(pair[0]), to]] : [];
  });
}

/** Only the fields that changed, and in `meta` only its own that did. */
function lay(held: Record<string, unknown>, from: Record<string, unknown>, to: Record<string, unknown>, deep = true) {
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (key === 'id' || same(from[key], to[key])) continue;
    const mine = held[key], was = from[key], now = to[key];
    if (!(key in to)) delete held[key];
    else if (deep && key === 'meta' && isRecord(mine) && isRecord(was) && isRecord(now)) lay(mine, was, now, false);
    else held[key] = now;
  }
}

/** The four numbers, rotation and height in the stack of a place, checked as a card's are. */
function put(item: Item, from: Record<string, unknown> | null, to: Record<string, unknown>) {
  const now = makeItem({ ...item, ...to, id: item.id, meta: {} });
  for (const key of PLACE) if (!from || from[key] !== to[key]) item[key] = now[key];
}

/** Lay one change. Answers where each card it moved was, for glide.ts. */
export function layEdit(delta: unknown): Map<string, Box> {
  const moved = new Map<string, Box>();
  if (!isRecord(delta)) return moved;
  const added: string[] = [], faces: string[] = [], gone = new Set<string>();
  const places = new Map(changes(delta.desktop).map(([id, from, to]) => [id, { from, to }]));
  for (const [id, from, to] of changes(delta.items)) {
    const live = byId(id);
    if (!to) { if (live) gone.add(id); continue; }
    if (!live) {
      board.items.push(makeItem({ ...to, ...places.get(id)?.to, id }));
      added.push(id);
      continue;
    }
    lay(live, placeless(makeItem({ ...from, id })), placeless(makeItem({ ...to, id })));
    faces.push(id);
  }
  let unpicked = false;
  if (gone.size) {
    board.items = board.items.filter(it => !gone.has(it.id));
    for (const id of gone) unpicked = selection.delete(id) || unpicked;
  }
  const order: unknown = isRecord(delta.items) && Array.isArray(delta.items.order) ? delta.items.order[1] : null;
  if (Array.isArray(order)) {
    const rank = new Map(order.map((id: unknown, at) => [id, at]));
    board.items.sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || 0);
  }
  if (added.length || gone.size) dropIdIndex();
  for (const [id, { from, to }] of places) {
    const live = byId(id);
    if (!live || !to || added.includes(id)) continue;
    moved.set(id, boxOf(live));
    put(live, from, to);
  }
  if (moved.size) { restick(moved.keys()); refence(moved.keys()); }
  if (isRecord(delta.rest)) {
    const said: Record<string, unknown> = {};
    for (const key of ['title', 'connections']) {
      const pair = delta.rest[key];
      try { if (Array.isArray(pair)) said[key] = JSON.parse(String(pair[1])); } catch { /* unreadable is no change */ }
    }
    const { title, connections: lines } = said;
    if (title !== undefined) board.title = cleanBoardTitle(title) || 'Untitled board';
    if (lines !== undefined) board.connections = normalizeConnections(lines, new Set(board.items.filter(isJoinEnd).map(it => it.id)));
    if (title !== undefined) bus.emit('board');
  }
  if (added.length || gone.size) bus.emit('items', { added, removed: [...gone] });
  if (moved.size) bus.emit('geom', [...moved.keys()]);
  for (const id of faces) bus.emit('item', id);
  if (unpicked) bus.emit('selection');
  if (isRecord(delta.rest) && 'connections' in delta.rest) bus.emit('connections');
  return moved;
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
