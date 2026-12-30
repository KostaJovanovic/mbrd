// Every board in the file by its id, on the owner's machine, whether or not it is
// the one on screen: read for a guest who opens it, and changed for one who is in
// it. The board on screen is the feed's to change; the others are documents.

import { board, byId, childOf, markDirty, bus, serializeBoard, titleCardShape } from '../state.ts';
import { normalizeBoard, normalizeFonts, normalizeWallpaper, serializeLevel } from '../board-schema.ts';
import { makeItem, MAX_ITEMS } from '../board-model.ts';
import type { Item } from '../board-model.ts';
import { childDoc, childDocs, putChild, putTop, reachable, topDoc } from '../board-tree.ts';
import type { BoardDoc } from '../board-tree.ts';
import { aheadOf, docFingerprint, placeless, placeOf, snapshotOf } from '../timeline.ts';
import { normalizeComments } from '../comment-model.ts';
import type { Thread } from '../comment-model.ts';
import type { Delta, Snap } from '../timeline.ts';
import { isRecord, uid } from '../util.ts';
import { facesOf, here, hintsHere } from './feed.ts';
import { landGlides } from './glide.ts';
import { seeLive } from './lay.ts';
import { changesOf } from './patch.ts';
import type { Rec, See } from './patch.ts';

/** A board as it is stored: '' is the top one. */
const docOf = (at: string): BoardDoc | null | undefined => (at ? childDoc(at) : topDoc());
const keep = (at: string, doc: BoardDoc) => { if (at) putChild(at, doc); else putTop(doc); };

/** Whether there is such a board. */
export const isLevel = (at: string) => at === here() || !!docOf(at);

/** The boards on screen or not, parsed once and kept while nothing else has written them. */
const read = new Map<string, { doc: BoardDoc, snap: Snap }>();
function snapOf(at: string): Snap | null {
  const doc = docOf(at), had = read.get(at);
  if (!doc) return null;
  if (had?.doc === doc) return had.snap;
  const snap = snapshotOf(normalizeBoard(doc));
  read.set(at, { doc, snap });
  return snap;
}

/** Hosting starts: while nobody hosts, a board off the screen is changed in place (state.ts). */
export const forgetLevels = () => read.clear();

export function seeIn(at: string): See {
  if (at === here()) return seeLive;
  const snap = snapOf(at);
  return (section, id) => (snap && typeof snap[section][id] === 'string' ? snap[section][id] : null);
}

/** What rules.ts asks of a board beside its cards. */
export function factsOf(at: string): { lines: readonly unknown[], title: string } {
  if (at === here()) return { lines: board.connections, title: board.title };
  const rest = snapOf(at)?.rest;
  const lines: unknown = JSON.parse(rest?.connections ?? '[]'), title: unknown = JSON.parse(rest?.title ?? '""');
  return { lines: Array.isArray(lines) ? lines : [], title: String(title) };
}

/** The board holding the card that opens `at`, and that card's id. */
export function doorOf(at: string): { at: string, card: string } | null {
  if (!at) return null;
  const on = here();
  const find = (items: unknown): string | null => {
    const card = (Array.isArray(items) ? items : []).find(it => isRecord(it) && childOf(it) === at);
    return isRecord(card) && typeof card.id === 'string' ? card.id : null;
  };
  const live = find(board.items);
  if (live) return { at: on, card: live };
  for (const one of ['', ...Object.keys(childDocs() ?? {})]) {
    const card = one === on ? null : find(docOf(one)?.items);
    if (card) return { at: one, card };
  }
  return null;
}

/** What a board is called: its card, where it has one, says it first. */
export function nameOfLevel(at: string): string {
  const door = doorOf(at), name = door ? (door.at === here() ? byId(door.card)?.name : cardName(door)) : '';
  return name || factsOf(at).title || 'Untitled board';
}
function cardName(door: { at: string, card: string }): string {
  const items = docOf(door.at)?.items, card: unknown = Array.isArray(items) ? items.find(it => isRecord(it) && it.id === door.card) : null;
  return isRecord(card) && typeof card.name === 'string' ? card.name : '';
}

/** Each device puts a title card on a board that has none; from here everybody has the same one. */
function withTitle(at: string) {
  const doc = docOf(at), items: unknown[] = Array.isArray(doc?.items) ? doc.items : [];
  if (doc && !doc.titleHidden && !items.some(it => isRecord(it) && it.type === 'title')) keep(at, { ...doc, items: [{ ...titleCardShape(), z: 0 }, ...items] });
}

/** A board for somebody who opens it: all but its history and where the owner is looking. */
export function wholeLevel(at: string): BoardDoc | null {
  // A card on its way has half-way numbers.
  if (at !== here()) withTitle(at); else landGlides();
  const on = at === here(), doc: BoardDoc | null | undefined = on ? serializeLevel() : docOf(at);
  if (!doc) return null;
  const { timeline: _t, view: _v, boards: _b, thumb: _h, ...rest } = doc;
  const items: unknown[] = Array.isArray(doc.items) ? doc.items : [];
  const out: BoardDoc = { ...rest, title: at ? nameOfLevel(at) : doc.title, boards: facesOf(items.filter(isRecord)) };
  // A file leaves the hints out.
  const hints = on ? hintsHere() : [];
  if (!hints.length) return out;
  const both = isRecord(doc.layouts) ? doc.layouts : {}, desktop = isRecord(both.desktop) ? both.desktop : {};
  return { ...out, items: [...items, ...hints], layouts: { ...both, desktop: { ...desktop, items: [...(Array.isArray(desktop.items) ? desktop.items : []), ...hints.map(placeOf)] } } };
}

const recOf = (raw: unknown): Record<string, unknown> => (isRecord(raw) ? raw : {});

/** The cards of a board, for their files. */
export const itemsIn = (at: string): Item[] => {
  if (at === here()) return board.items;
  const items = docOf(at)?.items;
  // SAFETY: cards out of a document, of which only the ids of their files are read.
  return (Array.isArray(items) ? items.filter(isRecord) : []) as (Record<string, unknown> & Item)[];
};

/** The whole file as somebody else's own board: nobody's tags and locks, no bin, no
 *  history and no comments. */
export function ownCopy(): BoardDoc {
  const plain = (doc: BoardDoc): BoardDoc => {
    const { timeline: _t, comments: _c, ...rest } = doc;
    const items = (Array.isArray(doc.items) ? doc.items : []).filter(isRecord).map(it => {
      const { by: _b, lock: _l, ...meta } = isRecord(it.meta) ? it.meta : {};
      return { ...it, meta };
    });
    return { ...rest, items, trash: [] };
  };
  landGlides();
  const { boards, ...rest } = serializeBoard(), top = plain(rest);
  // Nor the boards that only the bin or the history still names.
  const inner = reachable(top, Object.fromEntries(Object.entries(isRecord(boards) ? boards : {}).flatMap(([id, doc]) => (isRecord(doc) ? [[id, plain(doc)] as const] : []))));
  return { ...top, ...(Object.keys(inner).length ? { boards: inner } : null) };
}

const obj = (text: string | undefined): Record<string, unknown> => { const v: unknown = JSON.parse(text ?? '{}'); return isRecord(v) ? v : {}; };

/** Two changes of the same cards one after another, as one. */
function onward(first: unknown, then: Delta): Delta {
  const was = new Map(changesOf(first, 'items').map(([id, from]) => [id, from])), changed = Object.fromEntries(changesOf(first, 'items').map(([id, from, to]): [string, [string | null, string | null]] => [id, [from, to]]));
  for (const [id, from, to] of changesOf(then, 'items')) changed[id] = [was.has(id) ? was.get(id)! : from, to];
  return { items: { changed } };
}

/** Lay a change that rules.ts let through on a board that is not on screen, with a step in its history. */
export function layStored(at: string, delta: Delta, label: string, run = '') {
  const doc = docOf(at), snap = snapOf(at);
  if (!doc || !snap) return;
  for (const section of ['items', 'desktop', 'trash'] as const) {
    for (const [id, [, to]] of Object.entries(delta[section]?.changed ?? {})) {
      if (to === null) { delete snap[section][id]; if (section === 'items') { delete snap.desktop[id]; delete snap.mobile[id]; } } else snap[section][id] = to;
      // What it is stuck to and fenced by is measured again when the board is opened.
      const card = section === 'desktop' && to !== null ? obj(snap.items[id]) : null;
      if (card && isRecord(card.meta) && ('stuckTo' in card.meta || 'fence' in card.meta)) {
        const { stuckTo: _s, fence: _f, ...meta } = card.meta;
        snap.items[id] = JSON.stringify({ ...card, meta });
      }
    }
  }
  const order = (first: readonly string[] | undefined, was: string[], held: Record<string, string>) =>
    [...new Set([...(first ?? was), ...was, ...Object.keys(held)])].filter(id => typeof held[id] === 'string');
  snap.itemOrder = order(delta.items?.order?.[1], snap.itemOrder, snap.items);
  snap.trashOrder = [...new Set([...Object.keys(delta.trash?.changed ?? {}), ...snap.trashOrder])].filter(id => typeof snap.trash[id] === 'string');
  for (const [field, [, to]] of Object.entries(delta.rest ?? {})) snap.rest[field] = to;

  const layouts = isRecord(doc.layouts) ? doc.layouts : {};
  const places = (mode: 'desktop' | 'mobile') => ({ ...recOf(layouts[mode]), items: Object.values(snap[mode]).map(obj) });
  const next: BoardDoc = {
    ...doc,
    title: JSON.parse(snap.rest.title), connections: JSON.parse(snap.rest.connections),
    items: snap.itemOrder.map(id => {
      const { presnap, ...place } = obj(snap.desktop[id] ?? snap.mobile[id]), card = obj(snap.items[id]);
      return { ...card, ...place, id, ...(presnap ? { meta: { ...recOf(card.meta), presnap } } : null) };
    }),
    trash: snap.trashOrder.map(id => obj(snap.trash[id])),
    layouts: { desktop: places('desktop'), mobile: places('mobile') },
  };
  const line = doc.timeline;
  if (isRecord(line) && Array.isArray(line.steps)) {
    const steps: unknown[] = line.steps.slice(0, Number(line.at)), last = steps[steps.length - 1];
    // Letters of one text are one step.
    const more = run && isRecord(last) && last.run === run && isRecord(last.delta) ? last : null;
    if (more) steps[steps.length - 1] = { ...more, label, delta: onward(more.delta, delta) };
    else steps.push({ id: uid('s'), at: Date.now(), label, run, delta });
    // Those ahead of a trip back are kept, as on the board on screen.
    next.timeline = { ...line, steps: [...steps, ...aheadOf(snap, line.steps.slice(Number(line.at)))], at: steps.length, fingerprint: docFingerprint(next) };
  }
  keep(at, next);
  read.set(at, { doc: next, snap });
  // The saves count the board's own events, and this one is none of them.
  markDirty();
  bus.emit('timeline');
}

/** The look in somebody else's document and nothing else of it, its files' ids checked. */
function wornBy(doc: Record<string, unknown>): BoardDoc {
  const out: BoardDoc = {};
  for (const key of ['mobileHeader', 'titleHidden', 'mediaFit', 'paletteSources', 'arrangement', 'hadMusic', 'ownLook']) if (key in doc) out[key] = doc[key];
  if ('wallpaper' in doc) out.wallpaper = normalizeWallpaper(doc.wallpaper);
  if (isRecord(doc.settings)) out.settings = { ...doc.settings, fonts: normalizeFonts(doc.settings.fonts) };
  return out;
}

/** A board inside made by a guest, whose tag is `by`: its cards, theirs, and its look.
 *  What it says other people did, in a bin or in comments, is only said. */
export function theirBoard(doc: Record<string, unknown>, by: string): BoardDoc & { items: Item[], settings?: unknown, wallpaper?: unknown } {
  const items = (Array.isArray(doc.items) ? doc.items : []).filter(isRecord).slice(0, MAX_ITEMS).map(raw => {
    const { by: _y, lock: _l, ...meta } = recOf(raw.meta);
    return makeItem({ ...raw, z: raw.z ?? 0, meta: { ...meta, by } });
  });
  const thumb = typeof doc.thumb === 'string' && doc.thumb.startsWith('data:image/') ? { thumb: doc.thumb } : null;
  return { title: typeof doc.title === 'string' ? doc.title : '', ...wornBy(doc), ...thumb, items, trash: [], connections: doc.connections, layouts: doc.layouts };
}

/** A board and those it is inside of, by their ids. */
export function levelsOver(at: string): Set<string> {
  const out = new Set<string>();
  for (let one: string | undefined = at; one && !out.has(one); one = doorOf(one)?.at) out.add(one);
  return out;
}

/** The bin of a board, newest first. */
export const binIn = (at: string): { item: unknown, by?: unknown }[] => {
  const bin = at === here() ? board.trash : docOf(at)?.trash;
  return Array.isArray(bin) ? bin.filter((t: unknown): t is { item: unknown } => isRecord(t) && 'item' in t) : [];
};

/** The look of a board that is not on screen (lookOf() in feed.ts). */
export function layStoredLook(at: string, look: Record<string, unknown>) {
  const doc = docOf(at);
  if (!doc) return;
  const layouts = isRecord(doc.layouts) ? doc.layouts : {}, said = isRecord(look.layouts) ? look.layouts : {};
  const one = (mode: 'desktop' | 'mobile') => ({ ...recOf(said[mode]), items: isRecord(layouts[mode]) ? layouts[mode].items : [] });
  keep(at, { ...doc, ...wornBy(look), layouts: { desktop: one('desktop'), mobile: one('mobile') } });
  read.delete(at);
  markDirty();
  bus.emit('timeline');
}

/** The conversations on a board, and new ones for it. */
export function commentsIn(at: string): Thread[] {
  if (at === here()) return board.comments;
  const doc = docOf(at);
  const ids = [doc?.items, ...(Array.isArray(doc?.trash) ? [doc.trash.map((t: unknown) => (isRecord(t) ? t.item : null))] : [])].flatMap(list => (Array.isArray(list) ? list : []));
  return normalizeComments(doc?.comments, new Set(ids.flatMap(it => (isRecord(it) && typeof it.id === 'string' ? [it.id] : []))));
}
export function layComments(at: string, list: Thread[]) {
  if (at === here()) { board.comments = list; markDirty(); bus.emit('comments'); return; }
  const doc = docOf(at);
  if (!doc) return;
  const { comments: _c, ...rest } = doc;
  keep(at, list.length ? { ...rest, comments: list } : rest);
  markDirty();
  bus.emit('timeline');
}

/** Cards gone from one board and put on another, as the two changes that do it. */
export function crossing(from: string, ids: readonly string[], to: string, middle: { x: number, y: number } | null, beside: Rec | null = null): [out: Delta, into: Delta, ids: Map<string, string>] | null {
  const see = seeIn(from), theirs = seeIn(to), out: Delta = { items: { changed: {} } }, into: Delta = { items: { changed: {} }, desktop: { changed: {} } };
  const fresh = new Map<string, string>(), cards: ReturnType<typeof makeItem>[] = [];
  for (const id of ids) {
    const card = see('items', id), place = see('desktop', id);
    if (!card || !place) continue;
    out.items!.changed[id] = [card, null];
    const item = makeItem({ ...obj(card), ...obj(place), id: uid() });
    fresh.set(id, item.id);
    cards.push(item);
  }
  if (!cards.length) return null;
  const box = (list: readonly { x: number, y: number, w: number, h: number }[]) => ({
    x0: Math.min(...list.map(c => c.x - c.w / 2)), x1: Math.max(...list.map(c => c.x + c.w / 2)),
    y0: Math.min(...list.map(c => c.y - c.h / 2)), y1: Math.max(...list.map(c => c.y + c.h / 2)),
  });
  const mine = box(cards), there = placesOn(to);
  const half = (mine.x1 - mine.x0) / 2;
  const at = beside ? { x: Number(beside.x) + Number(beside.w) / 2 + 60 + half, y: Number(beside.y) } : middle ?? (there.length ? (b => ({ x: b.x1 + 60 + half, y: (b.y0 + b.y1) / 2 }))(box(there)) : { x: 0, y: 0 });
  for (const item of cards) {
    item.x += at.x - (mine.x0 + mine.x1) / 2;
    item.y += at.y - (mine.y0 + mine.y1) / 2;
    into.items!.changed[item.id] = [theirs('items', item.id), JSON.stringify(placeless(item))];
    into.desktop!.changed[item.id] = [null, JSON.stringify(placeOf(item))];
  }
  const { lines } = factsOf(from), theirLines = factsOf(to).lines;
  const taken = lines.filter((l): l is unknown[] => Array.isArray(l) && fresh.has(String(l[0])) && fresh.has(String(l[1])));
  if (taken.length) into.rest = { connections: [JSON.stringify(theirLines), JSON.stringify([...theirLines, ...taken.map(([a, b, ...more]) => [fresh.get(String(a)), fresh.get(String(b)), ...more])])] };
  const left = lines.filter(l => !(Array.isArray(l) && (fresh.has(String(l[0])) || fresh.has(String(l[1])))));
  if (left.length !== lines.length) out.rest = { connections: [JSON.stringify(lines), JSON.stringify(left)] };
  return [out, into, fresh];
}

/** Where the cards of a board are, its title card apart. */
function placesOn(at: string): { x: number, y: number, w: number, h: number }[] {
  if (at === here()) return board.items.filter(it => it.type !== 'title' && it.type !== 'ghost');
  const snap = snapOf(at);
  return snap ? snap.itemOrder.filter(id => obj(snap.items[id]).type !== 'title').map(id => makeItem(obj(snap.desktop[id]))) : [];
}

