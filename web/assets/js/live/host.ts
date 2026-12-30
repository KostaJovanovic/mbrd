// The owner's side: who knocks, who is let in, and one link to each of them.
// The board on this machine is the only true one; guests are told of it and
// what they send is a pointer and nothing else. No interface in here: whoever
// starts it answers `ask` and paints from `changed`.

import { atTop, bus, byId, selection } from '../state.ts';
import { cardlessHashes, isRecord } from '../util.ts';
import type { Item } from '../board-model.ts';
import { roomOf, secret, seal, unseal } from './crypt.ts';
import { startFeed, wholeBoard } from './feed.ts';
import { parcelsFor, whole, WORN_FILE } from './files.ts';
import { connect } from './link.ts';
import type { Link, Pairing } from './link.ts';
import { openDoor } from './meet.ts';
import type { Door } from './meet.ts';
import { cleanName, LIVE_VERSION, MAX_PEOPLE, parse, PEOPLE_COLORS, readPointer } from './protocol.ts';
import type { HostSays, Note, Person, Pointer } from './protocol.ts';

/** What a board's owner keeps of its links, on this machine only. */
export type Keys = {
  /** Proves to the introducer that the room is ours. */
  hosting: string,
  look: string,
  edit: string,
  /** Who was let in, by their own id on this board. */
  known: string[],
};

export const newKeys = (): Keys => ({ hosting: secret(), look: secret(), edit: secret(), known: [] });

/** Keys read back from storage, or new ones. */
export function readKeys(raw: unknown): Keys {
  const ok = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{22}$/.test(v);
  if (!isRecord(raw) || !ok(raw.hosting) || !ok(raw.look) || !ok(raw.edit)) return newKeys();
  return { hosting: raw.hosting, look: raw.look, edit: raw.edit, known: Array.isArray(raw.known) ? raw.known.filter((k): k is string => typeof k === 'string') : [] };
}

export type HostEvents = {
  /** Somebody new is at the door. `signal` ends the question when they leave it. */
  ask(name: string, signal: AbortSignal): Promise<boolean>,
  /** People came, went or picked something. */
  changed(): void,
  pointer(at: Pointer): void,
  /** The keys or who is known changed, and are to be kept. */
  keep(keys: Keys): void,
  /** This board is hosted from somewhere else now. */
  replaced(): void,
};

type Guest = {
  who: string, name: string,
  /** Its address at the door, new each time it knocks. */
  from: string,
  key: string,
  role: 'edit' | 'look',
  pairing?: Pairing, link?: Link, person?: Person,
  sent: Set<string>,
  /** Ends a question about it that is still up. */
  asking?: AbortController,
};

/** After this many refusals a guest is not asked about again. */
const REFUSALS = 2;

export type Hosting = Awaited<ReturnType<typeof startHost>>;

export async function startHost(name: string, keys: Keys, on: HostEvents) {
  let room = await roomOf(keys.hosting);
  const guests = new Map<string, Guest>();
  const refused = new Map<string, number>();
  const me: Person = { id: 'host', name, color: PEOPLE_COLORS[0], role: 'host' };
  let door: Door, over = false, held = false, picked: string[] = [], next = 1;

  const inside = () => [...guests.values()].filter((g): g is Guest & { link: Link, person: Person } => !!g.link && !!g.person);
  const people = (): Person[] => [me, ...inside().map(g => g.person)];
  const everybody = (said: HostSays) => { for (const g of inside()) g.link.say(said); };
  /** In turn: sealing takes a moment, and what is said second must not arrive first. */
  let telling = Promise.resolve();
  const tell = (g: Guest, note: Note) => {
    const { key, from } = g, to = door, here = room;
    telling = telling.then(async () => to.send(await seal(key, here, 'out', note), from)).catch(err => console.warn('[mbrd] a note was not sent:', err));
  };

  /** Files go one card at a time and one guest after another, and never hold up an edit. */
  let sending = Promise.resolve();
  const post = (g: Guest & { link: Link }, items: readonly Item[]) => {
    const { link } = g;
    sending = sending.then(async () => {
      for (const it of items) {
        if (held || guests.get(g.who) !== g) return;
        for await (const p of parcelsFor(it, g.sent)) link.file(p.head, p.blob);
      }
    }).catch(err => console.warn('[mbrd] a picture could not be sent:', err));
  };
  const worn = (g: Guest & { link: Link }, doc: Record<string, unknown>) => {
    for (const hash of cardlessHashes(doc)) {
      const p = g.sent.has(hash) ? null : whole(hash, WORN_FILE);
      if (p) { g.sent.add(hash); g.link.file(p.head, p.blob); }
    }
  };

  const feed = startFeed({
    edit(delta) {
      if (!guests.size) return;
      everybody({ t: 'edit', delta });
      const items = Object.keys(delta.items?.changed ?? {}).flatMap(id => byId(id) ?? []);
      if (items.length) for (const g of inside()) post(g, items);
    },
    look(doc) { everybody({ t: 'look', doc }); for (const g of inside()) worn(g, doc); },
    boards(docs) { everybody({ t: 'boards', docs }); },
  });

  /** The board itself, then its files. */
  const show = (g: Guest & { link: Link }) => {
    if (held) return;
    const doc = wholeBoard();
    g.link.say({ t: 'board', doc } satisfies HostSays);
    worn(g, doc);
    // SAFETY: serializeBoard()'s cards, whose place is all that differs from the live ones.
    post(g, doc.items as Item[]);
  };

  const drop = (g: Guest) => {
    g.asking?.abort();
    g.pairing?.stop();
    g.link?.close();
    if (guests.get(g.who) === g) guests.delete(g.who);
    if (!over && g.person) { everybody({ t: 'people', people: people() }); on.changed(); }
  };

  function letIn(g: Guest) {
    tell(g, { t: 'come' });
    g.pairing = connect(true, note => tell(g, note), {
      heard(text) { if (parse(text)?.t === 'bye') drop(g); },
      pointed(text) {
        const at = g.person && readPointer(text, g.person.id);
        if (!at) return;
        on.pointer(at);
        const said = JSON.stringify(at);
        for (const other of inside()) if (other !== g) other.link.point(said);
      },
      lost() { drop(g); },
    }, link => {
      const used = new Set(people().map(p => p.color));
      g.link = link;
      g.person = { id: `p${next++}`, name: g.name, color: PEOPLE_COLORS.find(c => !used.has(c)) ?? PEOPLE_COLORS[1], role: g.role };
      // What the others are still owed, before the whole board as it is now.
      feed.now();
      link.say({ t: 'hi', you: g.person.id, people: people() } satisfies HostSays);
      if (picked.length) link.say({ t: 'picked', who: me.id, ids: picked } satisfies HostSays);
      for (const other of inside()) if (other !== g) other.link.say({ t: 'people', people: people() } satisfies HostSays);
      show(Object.assign(g, { link }));
      on.changed();
    }, () => drop(g));
  }

  async function knocked(from: string, key: string, role: Guest['role'], note: Record<string, unknown>) {
    const who = typeof note.who === 'string' && /^[0-9a-f]{32}$/.test(note.who) ? note.who : '';
    const g: Guest = { who, name: cleanName(note.name) || 'Guest', from, key, role, sent: new Set() };
    if (!who) return;
    if (note.v !== LIVE_VERSION) { tell(g, { t: 'old' }); return; }
    const before = guests.get(who);
    // Asked about already: the same question stands, for where they knock from now.
    if (before?.asking) { before.from = from; before.name = g.name; tell(before, { t: 'wait' }); return; }
    if (before) drop(before);
    if (inside().length >= MAX_PEOPLE || (refused.get(who) ?? 0) >= REFUSALS) { tell(g, { t: 'no' }); return; }
    guests.set(who, g);
    if (keys.known.includes(who)) { letIn(g); return; }
    tell(g, { t: 'wait' });
    g.asking = new AbortController();
    const { signal } = g.asking;
    const yes = await on.ask(g.name, signal);
    g.asking = undefined;
    if (signal.aborted || over || guests.get(who) !== g) return;
    if (!yes) {
      refused.set(who, (refused.get(who) ?? 0) + 1);
      tell(g, { t: 'no' });
      guests.delete(who);
      return;
    }
    keys.known.push(who);
    on.keep(keys);
    letIn(g);
  }

  /** In turn, or an address could be read before the description it belongs to. */
  let turn = Promise.resolve();
  const open = () => {
    const here = room;
    door = openDoor(room, keys.hosting, {
      open() { /* nothing to do but be there */ },
      note(sealed, from) {
        turn = turn.then(async () => {
          if (over || here !== room) return;
          const g = [...guests.values()].find(one => one.from === from);
          for (const role of g ? [g.role] : ['look', 'edit'] as const) {
            const key = keys[role], note = await unseal(key, here, 'in', sealed);
            if (!note) continue;
            if (note.t === 'knock') void knocked(from, key, role, note);
            else g?.pairing?.take(note);
            return;
          }
        });
      },
      gone(from) {
        // Once connected the door is not needed, and a guest leaves it.
        for (const g of guests.values()) if (g.from === from && !g.link && !g.pairing) drop(g);
      },
      shut(why) { if (why === 'replaced' && !over) { stop(); on.replaced(); } },
    });
  };
  open();

  const off = bus.on('selection', () => {
    // What is picked inside another board is on no board a guest sees.
    picked = atTop() ? [...selection] : [];
    everybody({ t: 'picked', who: me.id, ids: picked });
  });

  function stop() {
    if (over) return;
    over = true;
    off();
    feed.stop();
    door.close();
    for (const g of guests.values()) {
      g.asking?.abort();
      g.pairing?.stop();
      g.link?.say({ t: 'end' } satisfies HostSays);
      g.link?.close(true);
    }
    guests.clear();
  }

  return {
    me,
    people,
    /** What goes after the address of the site. */
    link: (role: 'edit' | 'look') => `#join=${room}.${keys[role]}`,
    point(x: number, y: number, touch: boolean, shown: boolean) {
      const text = JSON.stringify({ who: me.id, x, y, touch, on: shown } satisfies Pointer);
      for (const g of inside()) g.link.point(text);
    },
    /** Another board may be on screen: nothing more is said until again(). */
    hold() { held = true; feed.pause(); },
    /** It was the same one, opened again from its file or the cloud: said whole. */
    again() {
      held = false;
      feed.resume();
      for (const g of inside()) show(g);
    },
    remove(id: string) {
      const g = inside().find(one => one.person.id === id);
      if (!g) return;
      keys.known = keys.known.filter(k => k !== g.who);
      on.keep(keys);
      const { link } = g;
      link.say({ t: 'out' } satisfies HostSays);
      link.close(true);
      guests.delete(g.who);
      everybody({ t: 'people', people: people() });
      on.changed();
    },
    /** The links given out stop working, for those inside too once they leave. */
    async newLink() {
      const fresh = newKeys();
      Object.assign(keys, fresh);
      on.keep(keys);
      for (const g of [...guests.values()]) if (!g.link) drop(g);
      door.close();
      room = await roomOf(keys.hosting);
      if (!over) open();
    },
    stop,
  };
}
