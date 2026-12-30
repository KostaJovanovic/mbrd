// A short code to type in place of a link. It opens a room of its own at the
// introducer, where the owner answers with the real link, sealed. Both the room
// and the key come from the code, slowly, so that whoever runs the introducer
// cannot try them all. A new code each time, gone when hosting stops.

import { reportCaught } from '../errors.ts';
import { keysOfCode, roomOf, seal, unseal } from './crypt.ts';
import { readJoin } from './guest.ts';
import { openDoor } from './meet.ts';
import type { Door } from './meet.ts';

/** No 0, O, 1 or I. A power of two of them, so each is as likely as the next. */
const LETTERS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const LENGTH = 8;
const FIND_MS = 12_000;

const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(LENGTH)), b => LETTERS[b % LETTERS.length]).join('');

/** As it is shown and read out. */
export const showCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;

/** What somebody typed, or '' when it is no code: case, spaces and the dash do not matter. */
export function readCode(typed: string): string {
  const code = typed.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return code.length === LENGTH && [...code].every(c => LETTERS.includes(c)) ? code : '';
}

/** The code as it is being typed: capitals, and the dash by itself after four.
 *  Not while `deleting`, or the dash could never be taken out. */
export function tidyCode(typed: string, deleting: boolean): string {
  const code = typed.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, LENGTH);
  return code.length > 4 || (code.length === 4 && !deleting) ? showCode(code) : code;
}

/** Answer whoever has the code with `link()`. `lost` when somebody else hosts under it. */
export function answerCode(link: () => string, lost: () => void) {
  const code = newCode();
  let door: Door | null = null, over = false;
  void (async () => {
    const { hosting, key } = await keysOfCode(code), room = await roomOf(hosting);
    if (over) return;
    door = openDoor(room, hosting, {
      open() { /* nothing to do but be there */ },
      note(sealed, from) {
        void (async () => {
          if ((await unseal(key, room, 'in', sealed))?.t !== 'code' || over) return;
          door?.send(await seal(key, room, 'out', { t: 'link', link: link() }), from);
        })();
      },
      shut() { if (!over) lost(); },
    });
  })().catch(err => reportCaught(err, 'making a code'));
  return { code, stop() { over = true; door?.close(); } };
}

/** The link behind a code. `none`: nobody hosts with it. `offline`: no answer at all. */
export async function findCode(code: string, signal: AbortSignal): Promise<{ link: string } | 'none' | 'offline'> {
  const { hosting, key } = await keysOfCode(code), room = await roomOf(hosting);
  return new Promise(settle => {
    const end = (found: { link: string } | 'none' | 'offline') => { clearTimeout(timer); door.close(); settle(found); };
    const timer = setTimeout(() => end('offline'), FIND_MS);
    const door = openDoor(room, null, {
      open(there) {
        if (!there) { end('none'); return; }
        void seal(key, room, 'in', { t: 'code' }).then(note => door.send(note));
      },
      note(sealed) {
        void unseal(key, room, 'out', sealed).then(note => {
          if (typeof note?.link === 'string' && readJoin(note.link)) end({ link: note.link });
        });
      },
      shut() { end('offline'); },
    });
    signal.addEventListener('abort', () => end('none'), { once: true });
    if (signal.aborted) end('none');
  });
}
