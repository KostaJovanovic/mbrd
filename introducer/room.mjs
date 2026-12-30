// One board's meeting place: who is at the door and passing sealed notes between
// a guest and the owner. The notes are encrypted with a key that is only in the
// link, so nothing here can read them, and nothing is stored. Shared by the
// Worker (worker.mjs) and the local server (tools/meet-server.mjs), whose
// sockets keep their own `tag`: a Durable Object forgets its memory in between.

/** The longest note passed on. A connection's description is about 2 KB. */
export const MAX_NOTE = 32_000;
/** Guests at one door at once, let in or not. Those let in leave the door. */
export const MAX_GUESTS = 24;
/** Notes one guest may send in a minute. */
const NOTES_A_MINUTE = 240;

/** What a room's name looks like in an address. */
export const ROOM = /^[0-9a-f]{32}$/;

/** Close codes the app reads (live/meet.ts). */
export const REPLACED = 4001, FULL = 4002, REFUSED = 4003;

/**
 * @typedef {{ role: 'new' | 'host' | 'guest', id: string, since: number, notes: number }} Tag
 * @typedef {{ tag: Tag, setTag(tag: Tag): void, send(text: string): void, close(code: number, why: string): void }} Sock
 */

/** @returns {Tag} A socket that has not said yet who it is. */
export const newTag = () => ({ role: 'new', id: '', since: Date.now(), notes: 0 });

/** @param {string} text */
async function roomOf(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
}

/** @param {Sock[]} all */
const hostOf = all => all.find(s => s.tag.role === 'host');

/** A note arrived on `sock`. `all` is every open socket of the room, `sock` included.
 * @param {string} room @param {Sock[]} all @param {Sock} sock @param {unknown} text */
export async function hear(room, all, sock, text) {
  if (typeof text !== 'string' || text.length > MAX_NOTE) { sock.close(REFUSED, 'too long'); return; }
  let said;
  try { said = JSON.parse(text); } catch { said = null; }
  if (typeof said !== 'object' || said === null) { sock.close(REFUSED, 'not a note'); return; }
  const { tag } = sock;

  if (tag.role === 'new') {
    if (said.as === 'host') {
      // The room is named after a secret that only the owner's machine has.
      if (typeof said.secret !== 'string' || await roomOf(said.secret) !== room) { sock.close(REFUSED, 'not the owner'); return; }
      for (const other of all) if (other !== sock && other.tag.role === 'host') { other.setTag({ ...other.tag, role: 'new' }); other.close(REPLACED, 'hosted from somewhere else'); }
      sock.setTag({ ...tag, role: 'host' });
      sock.send(JSON.stringify({ up: true }));
      for (const guest of all) if (guest.tag.role === 'guest') guest.send(JSON.stringify({ host: true }));
    } else if (said.as === 'guest') {
      if (all.filter(s => s.tag.role === 'guest').length >= MAX_GUESTS) { sock.close(FULL, 'too many people at the door'); return; }
      sock.setTag({ ...tag, role: 'guest', id: crypto.randomUUID() });
      sock.send(JSON.stringify({ host: !!hostOf(all) }));
    } else {
      sock.close(REFUSED, 'neither owner nor guest');
    }
    return;
  }

  if (typeof said.m !== 'string') return;
  if (tag.role === 'host') {
    all.find(s => s.tag.role === 'guest' && s.tag.id === said.to)?.send(JSON.stringify({ m: said.m }));
    return;
  }
  const fresh = Date.now() - tag.since > 60_000;
  const notes = fresh ? 1 : tag.notes + 1;
  if (notes > NOTES_A_MINUTE) { sock.close(REFUSED, 'too many notes'); return; }
  sock.setTag({ ...tag, notes, since: fresh ? Date.now() : tag.since });
  hostOf(all)?.send(JSON.stringify({ from: tag.id, m: said.m }));
}

/** `sock` has closed. `rest` is every other open socket of the room.
 * @param {Sock[]} rest @param {Tag} tag */
export function gone(rest, tag) {
  if (tag.role === 'guest') hostOf(rest)?.send(JSON.stringify({ gone: tag.id }));
  if (tag.role === 'host' && !hostOf(rest)) for (const s of rest) if (s.tag.role === 'guest') s.send(JSON.stringify({ host: false }));
}
