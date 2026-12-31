// Documents too large to type in together: whoever opens one first writes in it,
// and the others read. The owner's machine keeps who that is and says which are
// taken; a guest asks it. Pure: host.ts and guest.ts carry the messages.

import type { Turn } from '../canvas/shared-text.ts';
import { str } from '../util.ts';

/** A document stays theirs this long after their line dropped. */
const AWAY_MS = 60_000;

export const placeOf = (at: string, id: string) => `${at} ${id}`;

/** The owner's list. People are known by what their cards are tagged with, the same after their line was down; the owner is ''. */
export function keepTurns(changed: (taken: string[]) => void, awayMs = AWAY_MS) {
  const held = new Map<string, { by: string, name: string, timer?: ReturnType<typeof setTimeout> }>();
  const tell = () => changed([...held.keys()]);
  const turns = {
    /** Who else has it, or null. */
    other(key: string, by: string): string | null {
      const h = held.get(key);
      return h && h.by !== by ? h.name : null;
    },
    /** Theirs from now on, unless somebody else has it: then who. */
    take(key: string, by: string, name: string): string | null {
      const other = turns.other(key, by);
      if (other !== null) return other;
      clearTimeout(held.get(key)?.timer);
      held.set(key, { by, name });
      tell();
      return null;
    },
    end(key: string, by: string) {
      const h = held.get(key);
      if (h?.by !== by) return;
      clearTimeout(h.timer);
      held.delete(key);
      tell();
    },
    /** They left, or their line dropped and they may be back. */
    left(by: string, forGood: boolean) {
      for (const [key, h] of [...held]) {
        if (h.by !== by) continue;
        clearTimeout(h.timer);
        if (forGood) turns.end(key, by); else h.timer = setTimeout(turns.end, awayMs, key, by);
      }
    },
    list: () => [...held.keys()],
    stop() { for (const h of held.values()) clearTimeout(h.timer); held.clear(); },
  };
  return turns;
}

/** A guest's side. `say` answers whether the owner hears it. */
export function askTurns(say: (said: { t: 'turn', at: string, id: string, end?: true }) => boolean) {
  let taken = new Set<string>();
  type Ask = { at: string, id: string, lost: (by: string) => void, answer: ((turn: Turn | null) => void) | null };
  const asks = new Map<string, Ask>();
  return {
    /** Null where nobody has to be asked. */
    ask(at: string, id: string, large: boolean, lost: Ask['lost']): Promise<Turn | null> | null {
      const key = placeOf(at, id);
      if (!large && !taken.has(key)) return null;
      return new Promise(done => {
        asks.get(key)?.answer?.({ by: '', end() {} });
        asks.set(key, { at, id, lost, answer: done });
        if (say({ t: 'turn', at, id })) return;
        asks.delete(key);
        done({ by: '', end() {} });
      });
    },
    /** The owner's answer, or the list of those taken. */
    heard(said: Record<string, unknown>) {
      if (Array.isArray(said.taken)) { taken = new Set(said.taken.map(str)); return; }
      const key = placeOf(str(said.at), str(said.id)), a = asks.get(key), by = typeof said.by === 'string' ? said.by : null;
      if (!a) return;
      const { answer } = a;
      a.answer = null;
      if (by !== null || said.together) asks.delete(key);
      if (!answer) { if (by !== null) a.lost(by); return; }
      answer(said.together ? null : { by, end() {
        if (asks.get(key) !== a) return;
        asks.delete(key);
        say({ t: 'turn', at: a.at, id: a.id, end: true });
      } });
    },
    /** Somebody here writes in one, or is about to. */
    busy: () => asks.size > 0,
    /** The line is down: what was asked has no answer. */
    down() {
      for (const [key, a] of [...asks]) if (a.answer) { asks.delete(key); a.answer({ by: '', end() {} }); }
    },
    /** It is back: what they write in is asked for again. */
    again() { for (const { at, id } of asks.values()) say({ t: 'turn', at, id }); },
  };
}
