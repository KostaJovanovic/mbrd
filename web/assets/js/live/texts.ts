// Texts several people are in at once. The owner's machine opens each one from
// its card and is the one that writes the card again; everybody has a copy that
// Yjs keeps the same, so nobody's letters wait for the network. Undo is each
// person's own typing. The editors are canvas/notes.ts and ui/viewer.ts.

import type { Caret, Flat, SharedText, TextEvents } from '../canvas/shared-text.ts';
import { isRecord, str } from '../util.ts';
import { changeOf, looksOf, moved, sameFlat } from './flat.ts';
import type { Step } from './flat.ts';
import type { Person, TextSay } from './protocol.ts';
import { pack, unpack } from './yjs.ts';
import type { YDoc, YMap, YText, Yjs } from './yjs.ts';

/** A change this long in one go is no typing, and no paste either. */
const MOST = 8_000_000;
/** After a letter, for its card to say it: several times in a word, not for each. */
const WRITE_MS = 120;
/** A document is a new file each time it is written: once they pause, or this long after they began. */
const PAUSE_MS = 1500, LONG_MS = 10_000;

export type Kind = 'note' | 'doc';
/** One text: `in` are the people in it, by their ids on this board. */
type Room = {
  at: string, id: string, kind: Kind, doc: YDoc, text: YText, map: YMap,
  in: Set<string>, carets: Map<string, { from: unknown, to: unknown }>,
  /** Open in an editor on this machine. */
  mine: Binding | null,
  /** What its card says, as this machine wrote it last. */
  wrote: Flat | null, timer: number, since: number, saving: number, by: string,
  /** A guest's: the owner's copy is in. */
  ready: boolean,
};
type Binding = SharedText & { ended(): void, heard(steps: Step[], ours: boolean): void, begin(): void, carets(): void };

export type TextHooks = {
  /** To everybody in the text but `but`; from a guest, to the owner. */
  say(said: TextSay, to: Iterable<string>, but?: string): void,
  people(): readonly Person[], me(): string,
  /** The owner's: the text on a card, null where there is none that this person may write in. */
  read?(at: string, id: string, who: string): Promise<{ kind: Kind, flat: Flat } | null>,
  /** The owner's: put it on the card. `end`: everybody has left it. */
  write?(at: string, id: string, kind: Kind, now: Flat, by: string, end: boolean): void | Promise<void>,
};

const lookOf = (raw: Record<string, unknown> | undefined) => (raw && typeof raw.look === 'string' ? raw.look : '');

export function startTexts(Y: Yjs, on: TextHooks) {
  const rooms = new Map<string, Room>(), owner = !!on.read;
  const keyOf = (at: string, id: string) => `${at} ${id}`;

  const flatOf = (r: Room): Flat => {
    const looks: string[] = [];
    let text = '';
    for (const { insert, attributes } of r.text.toDelta()) {
      if (typeof insert !== 'string') continue;
      text += insert;
      if (r.kind === 'note') for (let i = 0; i < insert.length; i++) looks.push(lookOf(attributes));
    }
    const align = r.map.get('align');
    return { text, looks, ...(typeof align === 'string' ? { align } : null) };
  };

  /** What `now` changed of `was`, laid on the shared text, whose places `to` finds. */
  const lay = (r: Room, was: Flat, now: Flat, caret: number, origin: unknown, to: (pos: number) => number = p => p) => {
    r.doc.transact(() => {
      const c = changeOf(was.text, now.text, caret);
      let looks = was.looks;
      if (c) {
        const at = to(c.at), end = to(c.at + c.gone), fresh = now.looks.slice(c.at, c.at + c.text.length);
        // What others wrote right beside it stays: only what was seen goes.
        if (end > at) r.text.delete(at, end - at);
        if (c.text) r.text.insert(at, c.text, { look: fresh[0] ?? '' });
        looks = [...was.looks.slice(0, c.at), ...fresh.map(() => fresh[0]), ...was.looks.slice(c.at + c.gone)];
        // Places after it, in the text as it is now.
        const past = to;
        to = p => (p <= c.at + c.text.length && p >= c.at ? at + p - c.at : p < c.at ? past(p) : past(p - c.text.length + c.gone) - (end - at) + c.text.length);
      }
      for (const [at, n, look] of looksOf(looks, now.looks)) r.text.format(to(at), n, { look });
      if ((now.align ?? '') !== (was.align ?? '') && now.align) r.map.set('align', now.align);
    }, origin);
  };

  const make = (at: string, id: string, kind: Kind): Room => {
    const doc = new Y.Doc(), r: Room = { at, id, kind, doc, text: doc.getText('t'), map: doc.getMap('m'), in: new Set(), carets: new Map(), mine: null, wrote: null, timer: 0, since: 0, saving: 0, by: '', ready: false };
    doc.on('update', (up, origin) => {
      if (origin === 'begin') return;
      const from = typeof origin === 'string' && origin.startsWith('from ') ? origin.slice(5) : undefined;
      if (owner || from === undefined) on.say({ t: 'text', at, id, up: pack(up) }, r.in, from);
      if (!owner) return;
      // From the card itself: it says so already.
      if (origin === 'card') { r.wrote = flatOf(r); return; }
      r.by = from ?? on.me();
      if (kind === 'note') { r.timer ||= window.setTimeout(write, WRITE_MS, r, false); return; }
      clearTimeout(r.timer);
      r.since ||= Date.now();
      r.timer = window.setTimeout(write, Math.max(0, Math.min(PAUSE_MS, r.since + LONG_MS - Date.now())), r, false);
    });
    const heard = (steps: Step[], origin: unknown) => { if (origin !== 'me' && origin !== 'begin') r.mine?.heard(steps, typeof origin !== 'string'); };
    r.text.observe((e, tr) => heard(e.delta, tr.origin));
    r.map.observe((_e, tr) => heard([], tr.origin));
    rooms.set(keyOf(at, id), r);
    return r;
  };

  /** Nothing of it is on its way to the card. */
  const still = (r: Room) => !r.timer && !r.saving;
  /** The owner's: onto the card, once for a handful of letters. */
  async function write(r: Room, end: boolean): Promise<void> {
    clearTimeout(r.timer);
    const had = !!r.timer;
    r.timer = r.since = 0;
    if (!had && !end) return;
    const now = flatOf(r);
    if (!end && r.wrote && sameFlat(now, r.wrote)) return;
    r.wrote = now;
    r.saving++;
    try { await on.write?.(r.at, r.id, r.kind, now, r.by || on.me(), end); }
    catch (err) { r.wrote = null; console.error('[mbrd] a text could not be put on its card:', err); }
    finally { r.saving--; }
  }

  /** The owner's: the room of a card, made from what the card says. In turn, as reading a file takes a while. */
  const opening = new Map<string, Promise<Room | null>>();
  function roomFor(at: string, id: string, who: string): Promise<Room | null> {
    const key = keyOf(at, id), next = (opening.get(key) ?? Promise.resolve(null)).then(async () => {
      const said = await on.read!(at, id, who).catch(() => null);
      if (!said) return null;
      const had = rooms.get(key), r = had?.kind === said.kind ? had : make(at, id, said.kind);
      if (still(r)) settle(r, said.flat);
      return r;
    });
    opening.set(key, next);
    return next;
  }
  /** The card was changed some other way than by typing: the text follows it. */
  function settle(r: Room, card: Flat) {
    const now = flatOf(r);
    if (!sameFlat(now, card)) lay(r, now, card, Infinity, 'card');
    r.wrote = card;
  }

  const leave = (r: Room, who: string) => {
    r.in.delete(who);
    r.carets.delete(who);
    r.mine?.carets();
    on.say({ t: 'text', at: r.at, id: r.id, who, caret: null }, r.in, who);
    if (!r.in.size && !r.mine) void write(r, true);
  };

  /** Somebody else's word about a text. The owner says whose with `from`. */
  async function heard(said: Record<string, unknown>, from: string) {
    const at = str(said.at), id = str(said.id), up = str(said.up);
    let r = rooms.get(keyOf(at, id)) ?? null;
    if (owner && (said.open || up)) {
      // Read again each time it is opened, and never written into past a lock.
      r = said.open || !r ? await roomFor(at, id, from) : r;
      if (!r) return;
    }
    if (!r) return;
    if (up && up.length < MOST) {
      if (!owner && !r.ready) { r.ready = true; Y.applyUpdate(r.doc, unpack(up), 'begin'); r.mine?.begin(); } else {
        // Bytes that are no change of Yjs's throw, and are nobody's letters.
        try { Y.applyUpdate(r.doc, unpack(up), `from ${from}`); } catch (err) { console.warn('[mbrd] a change to a text was not one:', err); }
      }
    }
    if (owner && said.open) {
      r.in.add(from);
      on.say({ t: 'text', at, id, up: pack(Y.encodeStateAsUpdate(r.doc)) }, [from]);
      for (const [who, c] of r.carets) if (who !== from) on.say({ t: 'text', at, id, who, caret: c }, [from]);
    }
    if (owner && said.close) { leave(r, from); return; }
    if ('caret' in said) {
      const who = owner ? from : str(said.who), c = isRecord(said.caret) ? { from: said.caret.from, to: said.caret.to } : null;
      if (c) r.carets.set(who, c); else r.carets.delete(who);
      if (owner) on.say({ t: 'text', at, id, who, caret: c }, r.in, from);
      r.mine?.carets();
    }
  }

  /** An editor on this machine opens a text. */
  function open(at: string, id: string, kind: Kind, opened: Flat, ev: TextEvents): SharedText {
    // A guest's old copy may be behind: the owner's is taken whole again.
    const had = rooms.get(keyOf(at, id));
    if (had && !owner) { had.doc.destroy(); rooms.delete(keyOf(at, id)); }
    const r = had && owner ? had : make(at, id, kind);
    if (owner) { r.ready = true; if (still(r)) settle(r, opened); }
    let shown = opened, held = false, along = false, over = false, pointed = '', timer = 0;
    // What others wrote that this editor does not show yet.
    let behind: Step[][] = [];
    let last: { now: Flat, caret: number } | null = null;
    const undo = new Y.UndoManager([r.text, r.map], { trackedOrigins: new Set(['me']), captureTimeout: 700 });
    const through = (pos: number, steps = behind) => steps.reduce(moved, pos);
    const show = (at?: number) => {
      if (held || over || !r.ready) return;
      const now = flatOf(r), steps = behind;
      behind = [];
      if (sameFlat(now, shown)) return;
      shown = now;
      ev.take(now, pos => through(pos, steps), at);
      line.carets();
    };
    const placeOf = (raw: unknown): number | null => {
      try { return Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(raw), r.doc)?.index ?? null; } catch { return null; }
    };
    const line: Binding = {
      ended: () => ev.ended(),
      get along() { return along || line.others > 0; },
      get others() { return r.carets.size; },
      edit(now, caret) {
        if (over) return;
        if (!r.ready) { last = { now, caret }; return; }
        if (!sameFlat(now, shown)) lay(r, shown, now, caret, 'me', through);
        shown = now;
        if (behind.length) show(); else line.carets();
      },
      caret(from, to) {
        if (over || !r.ready) return;
        clearTimeout(timer);
        timer = window.setTimeout(() => {
          const rel = (p: number) => Y.createRelativePositionFromTypeIndex(r.text, through(p), -1);
          const caret = { from: rel(from), to: rel(to) }, text = JSON.stringify(caret);
          if (over || text === pointed) return;
          pointed = text;
          on.say({ t: 'text', at, id, caret, ...(owner ? { who: on.me() } : null) }, r.in);
        }, 40);
      },
      hold(on) { held = on; if (!on && behind.length) show(); },
      undo() { undo.undo(); },
      redo() { undo.redo(); },
      get canUndo() { return undo.canUndo(); },
      get canRedo() { return undo.canRedo(); },
      heard(steps, ours) {
        if (!ours) along = true;
        behind.push(steps);
        let at = 0, end: number | undefined;
        if (ours) for (const s of steps) { if (s.retain) at += s.retain; else if (typeof s.insert === 'string') at += s.insert.length; if (!s.retain) end = at; }
        show(end);
      },
      /** The owner's copy is here. What was typed meanwhile goes on it. */
      begin() {
        const now = flatOf(r), c = changeOf(opened.text, now.text);
        behind = c ? [[{ retain: c.at }, { delete: c.gone }, { insert: c.text }].filter(s => Object.values(s)[0])] : [];
        if (last) line.edit(last.now, last.caret);
        last = null;
        if (behind.length || !sameFlat(shown, now)) show();
      },
      carets() {
        const names = new Map(on.people().map(p => [p.id, p]));
        ev.carets(over ? [] : [...r.carets].flatMap(([who, c]): Caret[] => {
          const p = names.get(who), from = placeOf(c.from), to = placeOf(c.to);
          return p && from !== null && to !== null && !behind.length ? [{ who, name: p.name, color: p.color, from, to }] : [];
        }));
      },
      async flush() { if (owner && !over) await write(r, false); },
      close(discard = false) {
        if (over) return shown;
        if (discard) while (undo.canUndo()) undo.undo();
        over = true;
        clearTimeout(timer);
        undo.destroy();
        ev.carets([]);
        r.mine = null;
        if (!owner) { on.say({ t: 'text', at, id, close: true }, []); return flatOf(r); }
        on.say({ t: 'text', at, id, who: on.me(), caret: null }, r.in);
        void write(r, !r.in.size);
        return flatOf(r);
      },
    };
    r.mine = line;
    if (!owner) on.say({ t: 'text', at, id, open: true }, []);
    line.carets();
    return line;
  }

  return {
    open,
    /** Somebody is writing on this machine. */
    busy: () => [...rooms.values()].some(r => r.mine),
    heard: (said: Record<string, unknown>, from = '') => { void heard(said, from).catch(err => console.warn('[mbrd] a text could not be shared:', err)); },
    /** The owner's: cards somebody changed. One whose text is open is read again. */
    changed(at: string, ids: Iterable<string>) {
      for (const id of ids) {
        const r = rooms.get(keyOf(at, id));
        if (!r || (!r.in.size && !r.mine)) continue;
        void on.read!(at, id, '').then(said => {
          if (said && r.wrote && !sameFlat(said.flat, r.wrote) && still(r)) settle(r, said.flat);
        }, () => {});
      }
    },
    left(who: string) { for (const r of rooms.values()) if (r.in.has(who)) leave(r, who); },
    /** A guest's line is back: what was typed meanwhile goes to the owner, and the text goes on. */
    again() {
      for (const r of rooms.values()) if (r.ready) on.say({ t: 'text', at: r.at, id: r.id, up: pack(Y.encodeStateAsUpdate(r.doc)), ...(r.mine ? { open: true } : null) }, []);
    },
    stop() { for (const r of rooms.values()) { const m = r.mine; m?.close(); m?.ended(); clearTimeout(r.timer); r.doc.destroy(); } rooms.clear(); },
  };
}
export type Texts = ReturnType<typeof startTexts>;
