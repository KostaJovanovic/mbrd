// Texts several people are in at once. The owner's machine opens each one from
// its card and is the one that writes the card again; everybody has a copy that
// Yjs keeps the same, so nobody's letters wait for the network. Undo is each
// person's own typing. The editors are canvas/notes.ts and ui/viewer.ts.

import type { Caret, Flat, SharedText, TextEvents } from '../canvas/shared-text.ts';
import { isRecord, str } from '../util.ts';
import { secret } from './crypt.ts';
import { changeOf, looksOf, moved, sameFlat } from './flat.ts';
import type { Step } from './flat.ts';
import type { Person, TextSay } from './protocol.ts';
import { pack, unpack } from './yjs.ts';
import type { YDoc, YMap, YText, YUndo, Yjs } from './yjs.ts';

/** A change this long in one go is no typing, and no paste either. */
const MOST = 8_000_000;
/** After a letter, for its card to say it: several times in a word, not for each. */
const WRITE_MS = 120;
/** A document is a new file each time it is written: once they pause, or this long after they began. */
const PAUSE_MS = 1500, LONG_MS = 10_000;

/** A note somebody's line dropped in turns into a document after this long, if it is too long for one. */
const AWAY_MS = 30_000;

export type Kind = 'note' | 'doc';
type Pad = { doc: YDoc, text: YText, map: YMap };
/** One text: `in` are the people in it, by their ids on this board. */
type Room = Pad & {
  at: string, id: string, kind: Kind,
  /** Of the owner's copy. Two made from one card know nothing of each other, and
   *  put together they would say everything twice. */
  key: string,
  in: Set<string>, carets: Map<string, { from: unknown, to: unknown }>,
  /** Open in an editor on this machine. */
  mine: Binding | null,
  /** What its card says, as this machine wrote or read it last, and what it said before anybody wrote. */
  wrote: Flat | null, was: string,
  timer: number, since: number, saving: number, done: Promise<void>, by: string,
  /** There is no card to write on now: its words wait for it to come back. */
  unsaid: boolean,
  /** People whose line dropped, who may come back with more letters, and the wait for them. */
  away: number, wait: number,
  /** A guest's: the owner's copy is in. */
  ready: boolean,
  /** A guest's: what the owner had when the two were last together, and what was typed before the first time. */
  base: Flat | null, typed: Flat | null, caret: number,
  /** A guest's: heard while a word is being composed, for after it. */
  late: Record<string, unknown>[],
};
type Binding = SharedText & { readonly held: boolean, ended(): void, heard(up: Uint8Array): void, renew(): Pad, begin(): void, carets(): void };

export type TextHooks = {
  /** To everybody in the text but `but`; from a guest, to the owner. */
  say(said: TextSay, to: Iterable<string>, but?: string): void,
  people(): readonly Person[], me(): string,
  /** The owner's: the text on a card, null where there is none that this person may write in. */
  read?(at: string, id: string, who: string): Promise<{ kind: Kind, flat: Flat } | null>,
  /** The owner's: whether this person may write on that card now. */
  may?(at: string, id: string, who: string): boolean,
  /** The owner's: put it on the card, and answer what the card says then, which is less for a
   *  long note; null where there is no card. `end`: everybody has left it. */
  write?(at: string, id: string, kind: Kind, now: Flat, by: string, end: boolean): Promise<Flat | null>,
  /** The owner's: a note everybody has left. One too long for a note becomes a document. */
  left?(at: string, id: string, now: Flat): Promise<void>,
};

const lookOf = (raw: Record<string, unknown> | undefined) => (raw && typeof raw.look === 'string' ? raw.look : '');

export function startTexts(Y: Yjs, on: TextHooks) {
  const rooms = new Map<string, Room>(), owner = !!on.read;
  const keyOf = (at: string, id: string) => `${at} ${id}`;

  const newPad = (): Pad => { const doc = new Y.Doc(); return { doc, text: doc.getText('t'), map: doc.getMap('m') }; };
  const flatOf = (p: Pad, kind: Kind): Flat => {
    const looks: string[] = [];
    let text = '';
    for (const { insert, attributes } of p.text.toDelta()) {
      if (typeof insert !== 'string') continue;
      text += insert;
      if (kind === 'note') for (let i = 0; i < insert.length; i++) looks.push(lookOf(attributes));
    }
    const align = p.map.get('align');
    return { text, looks, ...(typeof align === 'string' ? { align } : null) };
  };
  /** The one change between two texts, as steps to follow a place through. */
  const stepsOf = (was: string, now: string): Step[] => {
    const c = changeOf(was, now);
    return c ? [{ retain: c.at }, { delete: c.gone }, { insert: c.text }] : [];
  };

  /** What `now` changed of `was`, laid on the shared text, whose places `to` finds. */
  const lay = (r: Pad, was: Flat, now: Flat, caret: number, origin: unknown, to: (pos: number) => number = p => p) => {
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
    const r: Room = {
      at, id, kind, ...newPad(), key: owner ? secret() : '', in: new Set(), carets: new Map(), mine: null, wrote: null, was: '',
      timer: 0, since: 0, saving: 0, done: Promise.resolve(), by: '', unsaid: false, away: 0, wait: 0, ready: owner, base: null, typed: null, caret: Infinity, late: [],
    };
    follow(r);
    rooms.set(keyOf(at, id), r);
    return r;
  };
  /** Tell the others what changes in it, and the card. */
  function follow(r: Room) {
    const { at, id, kind } = r;
    r.doc.on('update', (up, origin) => {
      if (origin === 'begin') return;
      const from = typeof origin === 'string' && origin.startsWith('from ') ? origin.slice(5) : undefined;
      if (owner || from === undefined) on.say({ t: 'text', at, id, up: pack(up), ...(owner ? null : { of: r.key }) }, r.in, from);
      if (origin !== 'me') r.mine?.heard(up);
      // From the card itself: it says so already.
      if (!owner || origin === 'card') return;
      r.by = from ?? on.me();
      if (kind === 'note') { r.timer ||= window.setTimeout(write, WRITE_MS, r, false); return; }
      clearTimeout(r.timer);
      r.since ||= Date.now();
      r.timer = window.setTimeout(write, Math.max(0, Math.min(PAUSE_MS, r.since + LONG_MS - Date.now())), r, false);
    });
  }
  const forget = (r: Room) => {
    if (rooms.get(keyOf(r.at, r.id)) === r) rooms.delete(keyOf(r.at, r.id));
    clearTimeout(r.timer);
    clearTimeout(r.wait);
    r.doc.destroy();
  };

  /** Nothing of it is on its way to the card. */
  const still = (r: Room) => !r.timer && !r.saving;
  /** The owner's: onto the card, once for a handful of letters, and one after another. `own`:
   *  an editor that was alone in it writes it as well, and sees to its length. */
  function write(r: Room, end: boolean, own = false): Promise<void> {
    clearTimeout(r.timer);
    const had = !!r.timer, first = !r.saving;
    r.timer = r.since = 0;
    if (!had && !end && !r.unsaid) return r.done;
    r.saving++;
    const put = async () => {
      const now = flatOf(r, r.kind);
      try {
        const said = await on.write!(r.at, r.id, r.kind, now, r.by || on.me(), end);
        r.unsaid = !said;
        if (said) r.wrote = said;
        if (said && end && !own && !r.in.size && !r.mine && r.kind === 'note' && now.text !== r.was) await on.left?.(r.at, r.id, now);
      } catch (err) { r.unsaid = true; console.error('[mbrd] a text could not be put on its card:', err); }
      finally { r.saving--; }
      if (end && still(r) && !r.in.size && !r.mine && !r.away && !r.unsaid) forget(r);
    };
    // At once where nothing is on its way: the page may be going.
    r.done = first ? put() : r.done.then(put);
    return r.done;
  }

  /** The owner's: the room of a card, made from what the card says, with `who` in it if they
   *  `join`. In turn, as reading a file takes a while. */
  const opening = new Map<string, Promise<Room | null>>();
  function roomFor(at: string, id: string, who: string, join: boolean): Promise<Room | null> {
    const key = keyOf(at, id), next = (opening.get(key) ?? Promise.resolve(null)).then(async () => {
      const said = await on.read!(at, id, who).catch(() => null);
      if (!said) return null;
      const had = rooms.get(key), r = had?.kind === said.kind ? had : make(at, id, said.kind);
      if (still(r)) settle(r, said.flat);
      if (join) r.in.add(who);
      return r;
    });
    opening.set(key, next);
    void next.finally(() => { if (opening.get(key) === next) opening.delete(key); });
    return next;
  }
  /** The card may have been changed some other way than by typing: the text follows it. */
  function settle(r: Room, card: Flat) {
    // Back from the bin, it is the card that is behind.
    if (r.unsaid) { void write(r, false); return; }
    if (r.wrote && sameFlat(r.wrote, card)) return;
    const now = flatOf(r, r.kind);
    r.wrote = card;
    r.was = card.text;
    if (!sameFlat(now, card)) lay(r, now, card, Infinity, 'card');
  }

  const leave = (r: Room, who: string, own: boolean) => {
    r.in.delete(who);
    r.carets.delete(who);
    r.mine?.carets();
    on.say({ t: 'text', at: r.at, id: r.id, who, caret: null }, r.in, who);
    if (!r.in.size && !r.mine) void write(r, true, own);
  };
  /** Bytes that are no change of Yjs's throw, and are nobody's letters. */
  const add = (r: Room, up: string, from: string) => {
    if (up.length >= MOST) return;
    try { Y.applyUpdate(r.doc, unpack(up), `from ${from}`); } catch (err) { console.warn('[mbrd] a change to a text was not one:', err); }
  };
  const pointed = (r: Room, who: string, caret: unknown) => {
    const c = isRecord(caret) ? { from: caret.from, to: caret.to } : null;
    if (c) r.carets.set(who, c); else r.carets.delete(who);
    r.mine?.carets();
    return c;
  };

  /** What a guest says of a text, to the owner. */
  async function asked(said: Record<string, unknown>, from: string) {
    const at = str(said.at), id = str(said.id), up = str(said.up), key = keyOf(at, id);
    // Read again each time it is opened, and never written into past a lock.
    const look = !!said.open || (!!said.close && !!up);
    // Closed before the file was read, they are in it only after.
    if (said.close && !look) await opening.get(key);
    const r = look ? await roomFor(at, id, from, !!said.open) : rooms.get(key);
    if (!r) {
      if (look) on.say({ t: 'text', at, id, none: true }, [from]);
      else if (said.close) on.say({ t: 'text', at, id, closed: true }, [from]);
      return;
    }
    // Locked since they opened it: what they type from here on is theirs alone, and refused as any edit is.
    if (!look && up && on.may?.(at, id, from) === false) {
      if (r.in.has(from)) leave(r, from, false);
      on.say({ t: 'text', at, id, none: true }, [from]);
      return;
    }
    const same = said.of === r.key;
    if (up && same) add(r, up, from);
    if (said.back && same && r.away) r.away--;
    if (look && (said.open || !same)) {
      on.say({ t: 'text', at, id, up: pack(Y.encodeStateAsUpdate(r.doc)), whole: r.key }, [from]);
      for (const [who, c] of r.carets) if (who !== from) on.say({ t: 'text', at, id, who, caret: c }, [from]);
    }
    if (said.close) {
      leave(r, from, !!said.own);
      if (!up || same) on.say({ t: 'text', at, id, closed: true }, [from]);
    } else if ('caret' in said) on.say({ t: 'text', at, id, who: from, caret: pointed(r, from, said.caret) }, r.in, from);
  }

  /** What the owner says of one, to a guest. */
  function told(said: Record<string, unknown>) {
    const r = rooms.get(keyOf(str(said.at), str(said.id))), up = str(said.up), whole = str(said.whole);
    if (!r) return;
    if (said.closed) { if (!r.mine) forget(r); return; }
    // No text to share: too long for it, locked, or gone. The editor goes on by itself.
    if (said.none) { const m = r.mine; m?.close(); forget(r); m?.ended(); return; }
    // Another copy than the one a word is being composed in waits for the word.
    if (r.late.length || (r.mine?.held && whole && whole !== r.key)) { r.late.push(said); return; }
    if (whole && whole !== r.key) begin(r, up, whole);
    else if (up && r.ready) { add(r, up, ''); if (whole) r.base = null; }
    if ('caret' in said) pointed(r, str(said.who), said.caret);
  }

  /** The owner's copy is here, the first or, after they hosted again, another. What was typed since they last had it goes on it. */
  function begin(r: Room, up: string, key: string) {
    const typed = r.ready ? flatOf(r, r.kind) : r.typed ?? r.base, base = r.base ?? typed;
    if (r.ready) { r.doc.destroy(); Object.assign(r, newPad()); follow(r); r.carets.clear(); }
    Y.applyUpdate(r.doc, unpack(up), 'begin');
    r.key = key;
    r.ready = true;
    r.base = r.typed = null;
    const pad = r.mine?.renew() ?? r;
    if (typed && base && !sameFlat(typed, base)) {
      const steps = stepsOf(base.text, flatOf(r, r.kind).text);
      lay(pad, base, typed, r.caret, 'me', pos => moved(pos, steps));
    }
    if (r.mine) r.mine.begin(); else on.say({ t: 'text', at: r.at, id: r.id, close: true }, []);
  }

  /** An editor on this machine opens a text. */
  function open(at: string, id: string, kind: Kind, opened: Flat, ev: TextEvents): SharedText {
    const had = rooms.get(keyOf(at, id));
    if (had && had.kind !== kind) forget(had);
    // A guest's copy from before is shown at once, if the owner has not said that all of it came.
    const r = rooms.get(keyOf(at, id)) ?? make(at, id, kind);
    // While others are in it the text is what they see, and the card may be a moment behind.
    if (owner) { if (!r.in.size && still(r)) settle(r, opened); } else r.base = r.ready ? flatOf(r, kind) : opened;
    let shown = opened, held = false, along = false, over = false, said = '', timer = 0;
    // This editor's own copy, only as far as it shows: a place in it is a place on the page.
    let page: Pad | null = null, undo: YUndo | null = null;
    // What others wrote that it does not show yet, and what the last of it did.
    let waiting: Uint8Array[] = [], steps: Step[][] = [];
    const show = (at?: number) => {
      if (over || !page) return;
      const now = flatOf(page, kind), by = steps;
      steps = [];
      if (sameFlat(now, shown)) return;
      shown = now;
      ev.take(now, pos => by.reduce(moved, pos), at);
      line.carets();
    };
    const flow = () => {
      if (held || over || !page || !waiting.length) return;
      for (const up of waiting.splice(0)) Y.applyUpdate(page.doc, up, 'theirs');
      show();
    };
    const travel = (go: () => void) => {
      if (held || over) return;
      go();
      let at = 0, end: number | undefined;
      for (const s of steps[steps.length - 1] ?? []) { if (s.retain) at += s.retain; else if (typeof s.insert === 'string') at += s.insert.length; if (!s.retain) end = at; }
      show(end);
    };
    const placeOf = (raw: unknown): number | null => {
      try { return page && (Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(raw), page.doc)?.index ?? null); } catch { return null; }
    };
    const line: Binding = {
      ended: () => ev.ended(),
      get held() { return held; },
      get along() { return along || line.others > 0; },
      get others() { return r.carets.size; },
      edit(now, caret) {
        if (over) return;
        if (!page) { shown = r.typed = now; r.caret = caret; return; }
        if (!sameFlat(now, shown)) lay(page, shown, now, caret, 'me');
        shown = now;
        line.carets();
      },
      caret(from, to) {
        if (over || !page) return;
        clearTimeout(timer);
        const { text } = page, rel = (p: number) => Y.createRelativePositionFromTypeIndex(text, p, -1), caret = { from: rel(from), to: rel(to) };
        timer = window.setTimeout(() => {
          const now = JSON.stringify(caret);
          if (over || now === said) return;
          said = now;
          on.say({ t: 'text', at, id, caret, ...(owner ? { who: on.me() } : null) }, r.in);
        }, 40);
      },
      hold(on) {
        held = on;
        if (on) return;
        for (const one of r.late.splice(0)) told(one);
        flow();
      },
      undo() { travel(() => undo?.undo()); },
      redo() { travel(() => undo?.redo()); },
      get canUndo() { return !!undo?.canUndo(); },
      get canRedo() { return !!undo?.canRedo(); },
      heard(up) { along = true; waiting.push(up); flow(); },
      renew() {
        // Written in with others, whichever copy it was.
        if (page) { along = true; undo?.destroy(); page.doc.destroy(); }
        const p = page = newPad();
        waiting = []; steps = []; said = '';
        Y.applyUpdate(p.doc, Y.encodeStateAsUpdate(r.doc), 'theirs');
        p.doc.on('update', (up, origin) => { if (origin !== 'theirs') Y.applyUpdate(r.doc, up, 'me'); });
        p.text.observe((e, tr) => { if (tr.origin !== 'me') steps.push(e.delta); });
        undo = new Y.UndoManager([p.text, p.map], { trackedOrigins: new Set(['me']), captureTimeout: 700 });
        return p;
      },
      begin() {
        steps = page ? [stepsOf(shown.text, flatOf(page, kind).text)] : [];
        show();
      },
      carets() {
        const names = new Map(on.people().map(p => [p.id, p]));
        ev.carets(over ? [] : [...r.carets].flatMap(([who, c]): Caret[] => {
          const p = names.get(who), from = placeOf(c.from), to = placeOf(c.to);
          return p && from !== null && to !== null ? [{ who, name: p.name, color: p.color, from, to }] : [];
        }));
      },
      close(discard = false, own = false) {
        if (over) return shown;
        if (discard) while (undo?.canUndo()) undo.undo();
        over = true;
        clearTimeout(timer);
        undo?.destroy();
        page?.doc.destroy();
        ev.carets([]);
        r.mine = null;
        r.late = [];
        const now = r.ready ? flatOf(r, kind) : discard ? opened : shown;
        if (owner) {
          on.say({ t: 'text', at, id, who: on.me(), caret: null }, r.in);
          void write(r, !r.in.size, own);
        } else {
          on.say({ t: 'text', at, id, close: true, ...(own ? { own: true } : null) }, []);
          // Nothing of it was ever together: the editor's own words are all there is.
          if (!r.ready) forget(r);
        }
        return now;
      },
    };
    r.mine = line;
    if (r.ready) { line.renew(); line.begin(); }
    if (!owner) on.say({ t: 'text', at, id, open: true, ...(r.ready ? { up: pack(Y.encodeStateAsUpdate(r.doc)), of: r.key } : null) }, []);
    line.carets();
    return line;
  }

  return {
    open,
    /** The owner's: somebody but this person is in it, or may come back to it. */
    used(at: string, id: string, who: string) {
      const r = rooms.get(keyOf(at, id));
      return !!r && (r.away > 0 || (!!r.mine && who !== on.me()) || [...r.in].some(one => one !== who));
    },
    /** Somebody is writing on this machine. */
    busy: () => [...rooms.values()].some(r => r.mine),
    async heard(said: Record<string, unknown>, from = '') {
      try { if (owner) await asked(said, from); else told(said); } catch (err) { console.warn('[mbrd] a text could not be shared:', err); }
    },
    /** The owner's: cards somebody changed, or all of them. One whose text is open is read again. */
    changed(at?: string, ids: Iterable<string> = []) {
      const some = at === undefined ? [...rooms.values()] : [...ids].flatMap(id => rooms.get(keyOf(at, id)) ?? []);
      for (const r of some) {
        if (!r.in.size && !r.mine && !r.unsaid) continue;
        void on.read!(r.at, r.id, '').then(said => {
          if (said?.kind === r.kind && still(r) && rooms.get(keyOf(r.at, r.id)) === r) settle(r, said.flat);
        }, () => {});
      }
    },
    /** The owner's: somebody's line is gone. They may come back with letters nobody has seen. */
    left(who: string) {
      for (const r of [...rooms.values()]) {
        if (!r.in.has(who)) continue;
        r.away++;
        leave(r, who, true);
        clearTimeout(r.wait);
        r.wait = window.setTimeout(() => { if (!r.in.size && !r.mine) void write(r, true); }, AWAY_MS);
      }
    },
    /** The owner's: all that is written is on its card once this is done. */
    async flush() { await Promise.all([...rooms.values()].map(r => write(r, false))); },
    /** A guest's line is down. Until it is back, nobody else has what is typed. */
    down() {
      for (const r of rooms.values()) {
        if (r.ready) r.base ??= flatOf(r, r.kind);
        r.carets.clear();
        r.mine?.carets();
      }
    },
    /** A guest's line is back: what was typed meanwhile goes to the owner, and the text goes on. */
    again() {
      for (const r of rooms.values()) {
        const mine = r.ready ? { up: pack(Y.encodeStateAsUpdate(r.doc)), of: r.key, back: true as const } : null;
        on.say({ t: 'text', at: r.at, id: r.id, ...mine, ...(r.mine ? { open: true as const } : { close: true as const }) }, []);
      }
    },
    stop() {
      for (const r of [...rooms.values()]) {
        const m = r.mine;
        r.in.clear();
        r.away = 0;
        clearTimeout(r.wait);
        if (m) { m.close(false, true); m.ended(); } else if (owner) void write(r, true);
      }
      rooms.clear();
    },
  };
}
export type Texts = ReturnType<typeof startTexts>;
