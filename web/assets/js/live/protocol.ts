// What two copies of mbrd say to each other about a board they have open
// together. A guest whose version differs from the owner's is not let in, so
// nothing here has to understand an older form: change a message, raise LIVE_VERSION.

import type { Delta } from '../timeline.ts';
import { moment, words } from '../comment-model.ts';
import type { CommentOp, Thread } from '../comment-model.ts';
import { isRecord, str } from '../util.ts';
import { shallow } from './patch.ts';

export const LIVE_VERSION = 6;

/** One line of the chat, which nobody's board keeps. `who` is a Person's id. */
export type Line = { id: string, who: string, name: string, color: string, at: number, text: string };
/** Lines the owner's machine holds for somebody who comes late. */
export const MAX_LINES = 1000;

/** What a link lets somebody do. */
export type Role = 'host' | 'edit' | 'look';

/** Somebody on the board, as everybody there knows them. */
export type Person = {
  id: string, name: string, color: string, role: Role,
  /** The board they are in, '' for the top one, and what it is called when it is not. */
  at: string, where: string,
};

/** Sealed notes through the introducer (meet.ts), before there is a connection. */
export type Note =
  // `who` is this guest's own on this board, so that they are known next time.
  // `tab` is when their page was opened: of two pages of one guest the newer stays.
  | { t: 'knock', v: number, who: string, name: string, tab: number }
  | { t: 'wait' } | { t: 'old' } | { t: 'come' }
  /** `full`: nobody said no, there is no room. */
  | { t: 'no', full?: true }
  /** To the older of two pages of one guest. */
  | { t: 'twice' }
  // Two connections are tried at once, `n` says which: see link.ts.
  | { t: 'sdp', n: number, sdp: string }
  | { t: 'ice', n: number, c: RTCIceCandidateInit };

/** From the owner to a guest, in order and none lost. `at` is a board in the file by
 *  its id, '' for the top one. */
export type HostSays =
  /** `by` is what the cards this guest adds are tagged with. */
  | { t: 'hi', you: string, by: string, role: Role, people: Person[] }
  /** The owner changed what this guest may do. */
  | { t: 'role', role: Role }
  | { t: 'board', at: string, doc: Record<string, unknown> }
  | { t: 'edit', at: string, delta: Delta }
  /** Edits up to `n` are laid. `fix` is how the cards they named really are, where
   *  that is something else, on the board `at`, and `no` that something was refused. */
  | { t: 'ack', n: number, at?: string, fix?: Delta, no?: true }
  /** All of a board but its cards: the look, the settings, the wallpaper. */
  | { t: 'look', at: string, doc: Record<string, unknown> }
  /** The faces of the boards inside that one, by id. */
  | { t: 'boards', at: string, docs: Record<string, unknown> }
  | { t: 'people', people: Person[] }
  | { t: 'picked', who: string, ids: string[] }
  /** Files the owner has not got, of cards this guest added. */
  | { t: 'want', hashes: string[] }
  /** One that was asked for and is not there. */
  | { t: 'none', hash: string }
  /** The owner's answer about a big file. */
  | { t: 'big', hash: string, yes: boolean }
  /** The whole board, every board in it, for a copy of this guest's own. */
  | { t: 'copy', doc: Record<string, unknown> }
  /** One conversation on that board as it is now, null once deleted. `of` is the
   *  message of yours this answers, taken or not. */
  | { t: 'comment', at: string, id: string, now: Thread | null, of?: string }
  /** All of them, when cards brought some. */
  | { t: 'comments', at: string, list: Thread[] }
  | { t: 'chat', lines: Line[] }
  | TextSay
  /** A large document (turns.ts): it is this guest's to write in, is `by` somebody else's, or
   *  is open to several people. And: all that somebody writes in now. */
  | { t: 'turn', at: string, id: string, by?: string, together?: true } | { t: 'turn', taken: string[] }
  | { t: 'beat' }
  /** There is a new link: this guest's own, to come back by. Answered with `me`. */
  | { t: 'link', room: string, key: string }
  /** Removed, open in a newer page of theirs, or the owner stopped hosting. */
  | { t: 'out' } | { t: 'twice' } | { t: 'end' };

/** About one text several people are in (texts.ts). `up` is a change of Yjs's as text,
 *  `caret` where `who` is in it, null once they left. `whole` names the owner's copy
 *  when `up` is all of it, and `of` the one a guest's change belongs to. */
export type TextSay = {
  t: 'text', at: string, id: string, up?: string, open?: true, close?: true, whole?: string, of?: string,
  /** A guest's: the line was down since. And: they were alone in it, and write the card themselves. */
  back?: true, own?: true,
  /** The owner's: there is no text to share. And: all said of it before it was closed is in. */
  none?: true, closed?: true,
  who?: string, caret?: { from: unknown, to: unknown } | null,
};

export type GuestSays =
  | TextSay
  /** To write in a large document, or to be done with it. */
  | { t: 'turn', at: string, id: string, end?: true }
  | { t: 'beat' } | { t: 'bye' }
  /** `label` once a change is whole: a drag is many of these and one step. */
  | { t: 'edit', n: number, at: string, delta: Delta, label?: string }
  | { t: 'look', n: number, at: string, doc: Record<string, unknown> }
  /** Into another board of the file, which is then sent whole. */
  | { t: 'at', to: string }
  /** A board inside, made by this guest, before the card that opens it. */
  | { t: 'child', id: string, doc: Record<string, unknown> }
  /** Cards from this board into another: '..' is the one above. With `card`, the new one it opens. */
  | { t: 'into', at: string, ids: string[], to: string, card?: Record<string, unknown> }
  | { t: 'picked', ids: string[] }
  /** Files themselves, where only a smaller copy or nothing has come. */
  | { t: 'want', hashes: string[] }
  | { t: 'big', hash: string, name: string, size: number }
  | { t: 'copy' }
  /** Who this guest is on the new link. */
  | { t: 'me', who: string }
  /** These two from somebody who may only look, too. */
  | { t: 'comment', at: string, op: CommentOp }
  | { t: 'chat', id: string, text: string };

/** Where somebody's pointer is, on the board. Lost ones are not sent again. With `on` false
 *  it is not shown, and the place is the middle of what they see. */
export type Pointer = { who: string, x: number, y: number, touch: boolean, on: boolean };

/** The head of a file on its way; its bytes follow. `as` is every id it answers to. */
export type FileHead = {
  as: string[], size: number, mime: string, ext: string, name: string,
  /** The very file of its one id, not a smaller copy: its bytes are held to it. */
  full?: true,
};

/** A guest's file over this waits for the owner's yes. */
export const BIG_FILE = 50 * 1024 * 1024;

/** The people's colours, dark enough for white words. The owner has the first. */
export const PEOPLE_COLORS = ['#1f7a5c', '#8b4fc4', '#b8501c', '#2a6fb5', '#b23a6f', '#6d7418', '#0f7886', '#9a3b32'];

/** Guests on a board at once. */
export const MAX_PEOPLE = PEOPLE_COLORS.length - 1;

export const NAME_MAX = 32;

/** A name somebody typed, as one short line. */
export const cleanName = (raw: unknown) => str(raw).replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, NAME_MAX).trim();

/** The letter in somebody's circle. */
export const letterOf = (name: string) => (Array.from(name)[0] ?? '?').toUpperCase();

/** A message off the wire, or null. Its fields are checked where they are used. */
export function parse(text: unknown): Record<string, unknown> | null {
  if (typeof text !== 'string') return null;
  try {
    const said: unknown = JSON.parse(text);
    return isRecord(said) && typeof said.t === 'string' && shallow(said) ? said : null;
  } catch {
    return null;
  }
}

/** A pointer off the wire, or null. `who` is said by the owner alone. */
export function readPointer(raw: unknown, who?: string): Pointer | null {
  if (typeof raw !== 'string') return null;
  let said: unknown;
  try { said = JSON.parse(raw); } catch { return null; }
  if (!isRecord(said) || typeof said.x !== 'number' || typeof said.y !== 'number') return null;
  if (!Number.isFinite(said.x) || !Number.isFinite(said.y)) return null;
  return { who: who ?? str(said.who), x: said.x, y: said.y, touch: said.touch === true, on: said.on !== false };
}

/** Chat off the wire. */
export function readLines(raw: unknown): Line[] {
  return (Array.isArray(raw) ? raw.slice(-MAX_LINES) : []).flatMap((l: unknown) => {
    const text = isRecord(l) ? words(l.text) : '';
    return isRecord(l) && text && str(l.id) ? [{ id: str(l.id), who: str(l.who), name: cleanName(l.name) || 'Guest', color: PEOPLE_COLORS.find(c => c === l.color) ?? PEOPLE_COLORS[0], at: moment(l.at), text }] : [];
  });
}

/** The people on the board, as the owner says. */
export function readPeople(raw: unknown): Person[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, PEOPLE_COLORS.length).flatMap(p => (isRecord(p) && typeof p.id === 'string' ? [{
    id: p.id,
    name: cleanName(p.name) || 'Guest',
    // Written into a stylesheet's property, so only a colour of ours.
    color: PEOPLE_COLORS.find(c => c === p.color) ?? PEOPLE_COLORS[0],
    role: p.role === 'host' || p.role === 'edit' ? p.role : 'look' as const,
    at: str(p.at), where: str(p.where).slice(0, 200),
  }] : []));
}
