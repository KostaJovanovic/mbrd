// Two devices' edits to one board, together: each against the board both last
// had. Null when a card, or anything else with no fair answer, was changed on
// both, and a person has to choose. Pure; state.ts layCombined() applies it.

import { normalizeBoard } from './board-schema.ts';
import { pairKey } from './board-model.ts';
import type { Wallpaper } from './board-model.ts';
import type { BoardDoc } from './board-tree.ts';
import { snapshotOf } from './timeline.ts';
import type { Delta, Snap } from './timeline.ts';
import type { Thread } from './comment-model.ts';
import { isRecord } from './util.ts';

/** What the other side changed, to lay on this one. */
export type Combined = {
  delta: Delta,
  wallpaper?: Wallpaper,
  extra?: Record<string, unknown>,
  /** All the conversations, when that side said something. */
  comments?: Thread[],
  /** Boards inside this one, by id. */
  boards: Record<string, BoardDoc>,
};

/** Changed on both, with nothing to say whose is right. */
class Clash extends Error {}

/** Worked out by each device for itself, or following from where the card is:
 *  no edit, and no reason to ask. */
const DERIVED = ['thumb', 'display', 'tone', 'taken', 'peaks', 'stuckTo', 'fence', 'presnap'];

/** As text that does not depend on the order the keys were set in, nor on the
 *  originals a device keeps for its Undo (withoutOriginals() in storage/mbrd.ts). */
const canon = (value: unknown) => JSON.stringify(value, (_key, v: unknown) => (isRecord(v)
  ? Object.fromEntries(Object.entries(v).filter(([key]) => key !== 'was' && key !== 'wasCover').sort(([a], [b]) => (a < b ? -1 : 1))) : v));

const without = (record: unknown, keys: readonly string[]) =>
  (isRecord(record) ? Object.fromEntries(Object.entries(record).filter(([key]) => !keys.includes(key))) : record);

const cardText = (text: string) => {
  const card: unknown = JSON.parse(text);
  return canon(isRecord(card) ? { ...card, meta: without(card.meta, DERIVED) } : card);
};
/** A move raises the card as well, and which is on top is not worth a question. */
const placeText = (text: string) => canon(without(JSON.parse(text), ['z', 'presnap']));
const childText = (doc: unknown) => canon(without(doc, ['timeline', 'thumb', 'view']));

/** Which side to take, by comparable text. */
function side(base: unknown, mine: unknown, theirs: unknown): 'mine' | 'theirs' {
  if (theirs === base || mine === theirs) return 'mine';
  if (mine === base) return 'theirs';
  throw new Clash();
}

/** Two settings records, key by key. One value set on both stays as it is here;
 *  two lists have no such answer. */
function together<T>(base: T, mine: T, theirs: T): T {
  const [b, m, t] = [canon(base), canon(mine), canon(theirs)];
  if (t === b || m === t) return mine;
  if (m === b) return theirs;
  if (isRecord(mine) && isRecord(theirs)) {
    const was: Record<string, unknown> = isRecord(base) ? base : {};
    const out: Record<string, unknown> = {};
    for (const key of new Set([...Object.keys(mine), ...Object.keys(theirs)])) {
      const value = together(was[key], mine[key], theirs[key]);
      if (value !== undefined) out[key] = value;
    }
    // SAFETY: every key of either record, each with the value one of them has for it.
    return out as T;
  }
  if (Array.isArray(mine) || Array.isArray(theirs)) throw new Clash();
  return mine;
}

type Keyed = Record<string, string>;
type Changed = Record<string, [string | null, string | null]>;

/** The entries to take from `theirs`. `comparable` leaves out what is no edit. */
function taken(base: Keyed, mine: Keyed, theirs: Keyed, comparable: (text: string) => string, clash = true): Changed {
  const out: Changed = {};
  const of = (from: Keyed, id: string) => (from[id] === undefined ? null : comparable(from[id]));
  for (const id of new Set([...Object.keys(base), ...Object.keys(mine), ...Object.keys(theirs)])) {
    let from: 'mine' | 'theirs' = 'mine';
    try {
      from = side(of(base, id), of(mine, id), of(theirs, id));
    } catch (err) {
      if (clash) throw err;
    }
    if (from === 'theirs') out[id] = [mine[id] ?? null, theirs[id] ?? null];
  }
  return out;
}

/** Lines, as a set of pairs. One to a card no longer anywhere goes. */
function lines(base: unknown, mine: unknown, theirs: unknown, has: (id: string) => boolean): unknown[] {
  const byPair = (list: unknown): Keyed => Object.fromEntries((Array.isArray(list) ? list : [])
    .map(line => [pairKey(line[0], line[1]), JSON.stringify(line)]));
  const all = byPair(mine);
  for (const [pair, [, now]] of Object.entries(taken(byPair(base), all, byPair(theirs), canonText))) {
    if (now === null) delete all[pair];
    else all[pair] = now;
  }
  return Object.values(all).map(text => JSON.parse(text)).filter(line => has(line[0]) && has(line[1]));
}
const canonText = (text: string) => canon(JSON.parse(text));

function rest(base: Snap, mine: Snap, theirs: Snap, has: (id: string) => boolean): Delta['rest'] {
  const out: NonNullable<Delta['rest']> = {};
  for (const field of Object.keys(mine.rest)) {
    // Where each device is looking is its own.
    if (field === 'view') continue;
    const [b, m, t]: unknown[] = [base, mine, theirs].map(snap => JSON.parse(snap.rest[field]));
    let next: unknown;
    if (field === 'title') next = side(b, m, t) === 'mine' ? m : t;
    else if (field === 'connections') next = lines(b, m, t, has);
    else if (field === 'audioOrder' && Array.isArray(m) && Array.isArray(t)) {
      next = canon(m) === canon(b) ? t.filter(has) : [...m, ...t.filter(id => !m.includes(id))].filter(has);
    } else next = together(b, m, t);
    const text = JSON.stringify(next);
    if (canon(next) !== canon(m)) out[field] = [mine.rest[field], text];
  }
  return Object.keys(out).length ? out : undefined;
}

/** What both sides said, message by message. A conversation deleted on one side and
 *  answered on the other stays. */
function talk(base: Thread[], mine: Thread[], theirs: Thread[]): Thread[] {
  const find = (list: Thread[], id: string) => list.find(t => t.id === id);
  return [...mine, ...theirs.filter(t => !find(mine, t.id))].flatMap(({ id }): Thread[] => {
    const b = find(base, id), m = find(mine, id), t = find(theirs, id);
    if (canon(t) === canon(b) || canon(m) === canon(t)) return m ? [m] : [];
    if (canon(m) === canon(b)) return t ? [t] : [];
    if (!m || !t) return [(m ?? t)!];
    const has = (thread: Thread | undefined, said: string) => !!thread?.said.some(s => s.id === said);
    const said = [...m.said.filter(s => has(t, s.id) || !has(b, s.id)), ...t.said.filter(s => !has(m, s.id) && !has(b, s.id))].sort((x, y) => x.at - y.at);
    if (!said.length) return [];
    const { done: _d, ...open } = m;
    return [{ ...open, said, ...((!!t.done === !!b?.done ? m.done : t.done) ? { done: true as const } : null) }];
  });
}

/** All three as serializeBoard() writes them. */
export function combine(base: BoardDoc, mine: BoardDoc, theirs: BoardDoc): Combined | null {
  try {
    const docs = [base, mine, theirs].map(doc => normalizeBoard(structuredClone(doc)));
    const [b, m, t] = docs.map(snapshotOf);
    const delta: Delta = {};
    const put = (section: 'items' | 'desktop' | 'mobile' | 'trash', changed: Changed) => {
      if (Object.keys(changed).length) delta[section] = { changed };
    };
    const items = taken(b.items, m.items, t.items, cardText);
    put('items', items);
    put('desktop', taken(b.desktop, m.desktop, t.desktop, placeText));
    // The Feed is one packed wall, so its places come from one side: theirs only
    // where nothing was moved here. A card that comes without one is found one.
    const still = Object.keys(b.mobile).every(id => !m.mobile[id] || placeText(b.mobile[id]) === placeText(m.mobile[id]))
      && Object.keys(m.mobile).every(id => b.mobile[id]);
    const mobile = still ? taken(b.mobile, m.mobile, t.mobile, placeText, false) : {};
    for (const id of Object.keys(items)) if (items[id][1] === null && m.mobile[id]) mobile[id] = [m.mobile[id], null];
    put('mobile', mobile);
    // Thrown away on both: when is the only difference, and here will do.
    const trash = taken(b.trash, m.trash, t.trash, canonText, false);
    put('trash', trash);

    const after = (from: Keyed, changed: Changed) => {
      const ids = new Set(Object.keys(from));
      for (const [id, [, now]] of Object.entries(changed)) if (now === null) ids.delete(id); else ids.add(id);
      return ids;
    };
    const live = after(m.items, items), binned = after(m.trash, trash);
    for (const id of live) if (binned.has(id)) return null;
    const others = rest(b, m, t, id => live.has(id) || binned.has(id));
    if (others) delta.rest = others;

    const [bd, md, td] = docs;
    const out: Combined = { delta, boards: {} };
    const wallpaper = together(bd.wallpaper, md.wallpaper, td.wallpaper);
    if (canon(wallpaper) !== canon(md.wallpaper)) out.wallpaper = wallpaper;
    if (side(canon(bd.extra), canon(md.extra), canon(td.extra)) === 'theirs') out.extra = td.extra;
    const comments = talk(bd.comments, md.comments, td.comments);
    if (canon(comments) !== canon(md.comments)) out.comments = comments;
    const boardsOf = (doc: BoardDoc) => (isRecord(doc.boards) ? doc.boards : {});
    const [bb, mb, tb] = [base, mine, theirs].map(boardsOf);
    for (const [id, doc] of Object.entries(tb)) {
      if (isRecord(doc) && side(childText(bb[id]), childText(mb[id]), childText(doc)) === 'theirs') out.boards[id] = doc;
    }
    return out;
  } catch (err) {
    if (err instanceof Clash) return null;
    throw err;
  }
}
