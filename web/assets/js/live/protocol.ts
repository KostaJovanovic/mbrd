// What two copies of mbrd say to each other about a board they have open
// together. A guest whose version differs from the owner's is not let in, so
// nothing here has to understand an older form: change a message, raise LIVE_VERSION.

import type { Delta } from '../timeline.ts';
import { isRecord, str } from '../util.ts';

export const LIVE_VERSION = 1;

/** What a link lets somebody do. */
export type Role = 'host' | 'edit' | 'look';

/** Somebody on the board, as everybody there knows them. */
export type Person = { id: string, name: string, color: string, role: Role };

/** Sealed notes through the introducer (meet.ts), before there is a connection. */
export type Note =
  // `who` is this guest's own on this board, so that they are known next time.
  | { t: 'knock', v: number, who: string, name: string }
  | { t: 'wait' } | { t: 'no' } | { t: 'old' } | { t: 'come' }
  // Two connections are tried at once, `n` says which: see link.ts.
  | { t: 'sdp', n: number, sdp: string }
  | { t: 'ice', n: number, c: RTCIceCandidateInit };

/** From the owner to a guest, in order and none lost. */
export type HostSays =
  | { t: 'hi', you: string, people: Person[] }
  | { t: 'board', doc: Record<string, unknown> }
  | { t: 'edit', delta: Delta }
  /** All of a board but its cards: the look, the settings, the wallpaper. */
  | { t: 'look', doc: Record<string, unknown> }
  /** The faces of the boards inside this one, by id. */
  | { t: 'boards', docs: Record<string, unknown> }
  | { t: 'people', people: Person[] }
  | { t: 'picked', who: string, ids: string[] }
  | { t: 'beat' }
  /** Removed, or the owner stopped hosting. */
  | { t: 'out' } | { t: 'end' };

export type GuestSays = { t: 'beat' } | { t: 'bye' };

/** Where somebody's pointer is, on the board. Lost ones are not sent again. */
export type Pointer = { who: string, x: number, y: number, touch: boolean, on: boolean };

/** The head of a file on its way; its bytes follow. `as` is every id it answers to. */
export type FileHead = { as: string[], size: number, mime: string, ext: string, name: string };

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
    return isRecord(said) && typeof said.t === 'string' ? said : null;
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

/** The people on the board, as the owner says. */
export function readPeople(raw: unknown): Person[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, PEOPLE_COLORS.length).flatMap(p => (isRecord(p) && typeof p.id === 'string' ? [{
    id: p.id,
    name: cleanName(p.name) || 'Guest',
    // Written into a stylesheet's property, so only a colour of ours.
    color: PEOPLE_COLORS.find(c => c === p.color) ?? PEOPLE_COLORS[0],
    role: p.role === 'host' || p.role === 'edit' ? p.role : 'look' as const,
  }] : []));
}
