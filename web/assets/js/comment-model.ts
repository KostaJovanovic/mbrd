// Comments on a board: conversations pinned to a card or to a place, and what
// may be done to them. Pure: the owner's machine runs commented() on what a guest
// says exactly as this device does on its own.

import { isRecord, str } from './util.ts';

/** One message. `by` is the writer's id on this board (setMe(), board-model.ts),
 *  '' for the owner; name and colour are what they had then. */
export type Said = { id: string, by: string, name: string, color: string, at: number, text: string };
export type Thread = {
  id: string,
  /** The card it is pinned to: `x` and `y` are then shares of its size from its
   *  middle, y down. Without one they are a place on the board. */
  on?: string,
  x: number, y: number,
  said: Said[],
  /** Resolved: off the board, kept in the list. */
  done?: true,
};

export type CommentOp =
  | { do: 'add', id: string, on?: string, x: number, y: number, said: { id: string, text: string } }
  | { do: 'answer', id: string, said: { id: string, text: string } }
  | { do: 'resolve', id: string, done: boolean }
  /** The first message takes the conversation with it. */
  | { do: 'delete', id: string, said: string };

/** Whoever does something, as their messages carry it. */
export type Writer = { by: string, name: string, color: string };

export const MAX_THREADS = 500, MAX_SAID = 200, MAX_WORDS = 2000;

const ID = /^[\w-]{1,64}$/;
const COLOR = /^#[0-9a-f]{6}$/i;

/** What somebody typed, or '' when there is nothing in it. */
export const words = (raw: unknown) => str(raw).replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '').trim().slice(0, MAX_WORDS);

const place = (raw: unknown) => (typeof raw === 'number' && Number.isFinite(raw) ? raw : 0);

/** When something was said: a time a Date can hold, or 0. */
export const moment = (raw: unknown) => { const at = Number(raw); return at > 0 && at <= 8.64e15 ? at : 0; };

/** Conversations off a file or another machine. One whose card is not among `ids` is dropped. */
export function normalizeComments(raw: unknown, ids: ReadonlySet<string>): Thread[] {
  const seen = new Set<string>(), out: Thread[] = [];
  for (const t of Array.isArray(raw) ? raw : []) {
    if (out.length >= MAX_THREADS) break;
    const one = normalizeThread(t);
    if (!one || seen.has(one.id) || (one.on && !ids.has(one.on))) continue;
    seen.add(one.id);
    out.push(one);
  }
  return out;
}

export function normalizeThread(raw: unknown): Thread | null {
  if (!isRecord(raw) || !ID.test(str(raw.id)) || !Array.isArray(raw.said)) return null;
  const said = raw.said.slice(0, MAX_SAID).flatMap((s: unknown): Said[] => {
    const text = isRecord(s) ? words(s.text) : '';
    if (!isRecord(s) || !text || !ID.test(str(s.id))) return [];
    return [{ id: str(s.id), by: str(s.by).slice(0, 32), name: str(s.name).slice(0, 32), color: COLOR.test(str(s.color)) ? str(s.color) : '#6b6b6b', at: moment(s.at), text }];
  });
  if (!said.length) return null;
  const on = str(raw.on);
  return { id: str(raw.id), ...(on ? { on } : null), x: place(raw.x), y: place(raw.y), said, ...(raw.done === true ? { done: true as const } : null) };
}

/** Only its writer, and the owner, may delete a message. */
export const mayDelete = (said: Said, who: string) => !who || said.by === who;

/** The conversations after `op`, or null when it may not be done or changes nothing. */
export function commented(list: readonly Thread[], op: unknown, who: Writer, at: number): Thread[] | null {
  if (!isRecord(op) || !ID.test(str(op.id))) return null;
  const id = str(op.id), i = list.findIndex(t => t.id === id), thread = list[i];
  const put = (next: Thread) => list.map(t => (t === thread ? next : t));
  const message = (): Said | null => {
    const raw = isRecord(op.said) ? op.said : {}, text = words(raw.text);
    return text && ID.test(str(raw.id)) ? { id: str(raw.id), ...who, at, text } : null;
  };
  switch (op.do) {
    case 'add': {
      const said = message();
      if (!said || thread || list.length >= MAX_THREADS) return null;
      const on = str(op.on);
      return [...list, { id, ...(on ? { on } : null), x: place(op.x), y: place(op.y), said: [said] }];
    }
    case 'answer': {
      const said = message();
      if (!said || !thread || thread.said.length >= MAX_SAID || thread.said.some(s => s.id === said.id)) return null;
      return put({ ...thread, said: [...thread.said, said] });
    }
    case 'resolve': {
      if (!thread || !!thread.done === (op.done === true)) return null;
      const { done: _d, ...open } = thread;
      return put(op.done === true ? { ...open, done: true } : open);
    }
    case 'delete': {
      const said = thread?.said.find(s => s.id === op.said);
      if (!thread || !said || !mayDelete(said, who.by)) return null;
      return said === thread.said[0] ? list.filter(t => t !== thread) : put({ ...thread, said: thread.said.filter(s => s !== said) });
    }
    default: return null;
  }
}

/** Conversations of cards that went to another board under new ids: [left behind, taken along]. */
export function split(list: readonly Thread[], ids: ReadonlyMap<string, string>): [Thread[], Thread[]] {
  const on = (t: Thread) => (t.on ? ids.get(t.on) : undefined);
  return [list.filter(t => !on(t)), list.flatMap(t => { const to = on(t); return to ? [{ ...t, on: to }] : []; })];
}
