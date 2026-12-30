// The secrets behind a link, and sealing what goes through the introducer. The
// key is only in the link's fragment, which a browser never sends anywhere, so
// the introducer passes on what it cannot read. Needs crypto.subtle: https or localhost.

import { sha256 } from '../crypto.ts';
import { isRecord } from '../util.ts';

/** Which way a note goes, sealed in with it, so it cannot be sent back as an answer. */
export type Way = 'in' | 'out';

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

/** 128 random bits, as they go in a link. */
export const secret = () => b64(crypto.getRandomValues(new Uint8Array(16)));

/** The room a hosting secret opens. The introducer lets nobody else host there. */
export const roomOf = async (hosting: string) => (await sha256(new TextEncoder().encode(hosting))).slice(0, 32);

/** A short code's hosting secret and key (code.ts). Slow on purpose: a code is
 *  40 bits, and each guess at one has to cost this much. */
export async function keysOfCode(code: string): Promise<{ hosting: string, key: string }> {
  const text = new TextEncoder();
  const typed = await crypto.subtle.importKey('raw', text.encode(code), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: text.encode('mbrd code 1'), iterations: 600_000 }, typed, 256));
  return { hosting: b64(bits.subarray(0, 16)), key: b64(bits.subarray(16)) };
}

/** Who a guest is on one board: the same every time, and no use on another. */
export const guestId = async (mine: string, room: string) => (await sha256(new TextEncoder().encode(`${mine} ${room}`))).slice(0, 32);

/** What a guest's cards are tagged with. Everybody on the board reads it, so nobody
 *  but the owner can work out which tag an id gets. */
export const tagOf = async (hosting: string, who: string) => (await sha256(new TextEncoder().encode(`${hosting} ${who}`))).slice(0, 12);

const keyOf = (key: string) => crypto.subtle.importKey('raw', unb64(key), 'AES-GCM', false, ['encrypt', 'decrypt']);
const about = (room: string, way: Way) => new TextEncoder().encode(`${room} ${way}`);

export async function seal(key: string, room: string, way: Way, note: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: about(room, way) },
    await keyOf(key), new TextEncoder().encode(JSON.stringify(note))));
  const all = new Uint8Array(iv.length + body.length);
  all.set(iv);
  all.set(body, iv.length);
  return b64(all);
}

/** What was sealed, or null when it was not sealed with this key, for this room, this way. */
export async function unseal(key: string, room: string, way: Way, text: string): Promise<Record<string, unknown> | null> {
  try {
    const all = unb64(text);
    const body = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: all.subarray(0, 12), additionalData: about(room, way) },
      await keyOf(key), all.subarray(12));
    const note: unknown = JSON.parse(new TextDecoder().decode(body));
    return isRecord(note) ? note : null;
  } catch {
    return null;
  }
}
