// The owner's side: who knocks, who is let in, and one link to each of them.
// The board on this machine is the only true one: what a guest does is asked of
// rules.ts, laid here, and then said to everybody else in that board. No
// interface in here: whoever starts it answers `ask` and paints from `changed`.

import { commented, split, words } from '../comment-model.ts';
import type { CommentOp } from '../comment-model.ts';
import { board, bus, byId, levelSwap, markDirty, selection } from '../state.ts';
import { setApart } from '../history.ts';
import { CHILD_ID, childCount, docItems, MAX_CHILD_BOARDS, putChild } from '../board-tree.ts';
import type { Delta } from '../timeline.ts';
import { addFile, getAsset, putAsset } from '../storage/assets.ts';
import { cardlessHashes, isRecord, itemHashes, str } from '../util.ts';
import type { Item } from '../board-model.ts';
import { roomOf, secret, seal, unseal } from './crypt.ts';
import { facesOf, here, startFeed } from './feed.ts';
import { landGlides } from './glide.ts';
import { layAgain } from './lay.ts';
import { commentsIn, crossing, doorOf, factsOf, isLevel, itemsIn, ownCopy, layComments, layStored, layStoredLook, nameOfLevel, seeIn, wholeLevel } from './levels.ts';
import { changesOf, parsed, restOf } from './patch.ts';
import type { Rec } from './patch.ts';
import { allow, shut, truthOf } from './rules.ts';
import type { Doer } from './rules.ts';
import { isItself, itself, parcelsFor, whole, WORN_FILE } from './files.ts';
import { connect } from './link.ts';
import type { Link, Pairing } from './link.ts';
import { openDoor } from './meet.ts';
import type { Door } from './meet.ts';
import { BIG_FILE, cleanName, LIVE_VERSION, MAX_LINES, MAX_PEOPLE, parse, PEOPLE_COLORS, readPointer } from './protocol.ts';
import { flatAlign, flatLines, flattenNoteRich, linesFlat, linesRich, normalizeNoteRich, richLines } from '../canvas/note-model.ts';
import { setTextShare } from '../canvas/shared-text.ts';
import type { Flat } from '../canvas/shared-text.ts';
import { startTexts } from './texts.ts';
import type { Texts } from './texts.ts';
import { loadYjs } from './yjs.ts';
import { noteNameOf } from '../board-model.ts';
import { othersDone } from '../timeline.ts';
import type { FileHead, HostSays, Line, Note, Person, Pointer } from './protocol.ts';

/** The longest document several people write in at once, in bytes. */
const TEXT_MOST = 2_000_000;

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
  /** A file over BIG_FILE, which nobody else sees before the owner's yes. */
  big(who: Person, file: string, size: number, signal: AbortSignal): Promise<boolean>,
  pointer(at: Pointer): void,
  picked(who: string, ids: string[]): void,
  /** A font or a wallpaper of a guest's arrived, which no card would repaint. */
  worn(): void,
  /** What has been said in the chat, all of it. */
  chat(lines: readonly Line[]): void,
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
  /** The board they are in, and what they have picked there. */
  at: string, picked: string[],
  /** Ends a question about it that is still up. */
  asking?: AbortController,
  /** Big files the owner said yes to, and what ends the questions about others. */
  big: Set<string>, gone: AbortController,
  /** Messages they may still send at once: see mayTalk(). */
  talk: { left: number, at: number },
};

/** Messages at once, and one more each second after: no person types faster. */
const BURST = 10;
function mayTalk({ talk }: Guest): boolean {
  const now = Date.now();
  talk.left = Math.min(BURST, talk.left + (now - talk.at) / 1000);
  talk.at = now;
  if (talk.left < 1) return false;
  talk.left -= 1;
  return true;
}

/** After this many refusals a guest is not asked about again. */
const REFUSALS = 2;

export type Hosting = Awaited<ReturnType<typeof startHost>>;

export async function startHost(name: string, keys: Keys, on: HostEvents) {
  let room = await roomOf(keys.hosting);
  const guests = new Map<string, Guest>();
  const refused = new Map<string, number>();
  const me: Person = { id: 'host', name, color: PEOPLE_COLORS[0], role: 'host', at: '', where: '' };
  let door: Door, over = false, held = false, picked: string[] = [], next = 1;

  const inside = () => [...guests.values()].filter((g): g is Guest & { link: Link, person: Person } => !!g.link && !!g.person);
  const doer = (g: Guest): Doer => ({ id: g.who.slice(0, 12), name: g.name });
  const people = (): Person[] => [me, ...inside().map(g => g.person)].map(p => ({ ...p, where: p.at ? nameOfLevel(p.at) : '' }));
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

  /** To everybody in one board, but whoever did it, and then its files. */
  const tellIn = (at: string, said: HostSays, but?: Guest) => { for (const g of inside()) if (g.at === at && g !== but) g.link.say(said); };
  const cardsOf = (at: string, delta: Delta): Item[] => changesOf(delta, 'items').flatMap(([id, , to]) => {
    if (to === null) return [];
    // SAFETY: a card's text without its place, which its files do not depend on.
    return at === here() ? byId(id) ?? [] : [parsed(to) as Rec & Item];
  });
  const told = (at: string, delta: Delta, but?: Guest) => {
    if (!guests.size) return;
    tellIn(at, { t: 'edit', at, delta }, but);
    const items = cardsOf(at, delta);
    if (items.length) for (const g of inside()) if (g.at === at) post(g, items);
    named(at, delta);
    texts?.changed(at, changesOf(delta, 'items').map(([id]) => id));
  };

  /** Lay a change on whichever board it is for, and tell the others there. */
  function apply(at: string, delta: Delta, who: string, label = '', but?: Guest, run = '') {
    if (at === here()) feed.lay(delta, undefined, who, label); else layStored(at, delta, label ? `${who}: ${label}` : `${who}: Edit`, run);
    told(at, delta, but);
  }

  /** A board inside is called what its card is, whichever of the two was renamed. */
  function named(at: string, delta: Delta) {
    const title = restOf(delta, 'title')?.to, door = title === undefined ? null : doorOf(at);
    if (door) {
      const text = seeIn(door.at)('items', door.card), card = parsed(text);
      if (card && card.name !== title) apply(door.at, { items: { changed: { [door.card]: [text, JSON.stringify({ ...card, name: title })] } } }, me.name, 'Rename');
    }
    for (const [, , to] of changesOf(delta, 'items')) {
      const card = parsed(to), inner = card?.type === 'board' && isRecord(card.meta) ? str(card.meta.board) : '';
      if (!inner || !isLevel(inner)) continue;
      const was = factsOf(inner).title;
      if (card?.name && was !== card.name) apply(inner, { rest: { title: [JSON.stringify(was), JSON.stringify(card.name)] } }, me.name, 'Rename');
    }
    if (title !== undefined && at && people().some(p => p.at === at)) { everybody({ t: 'people', people: people() }); on.changed(); }
  }

  const looked = (at: string, doc: Record<string, unknown>, but?: Guest) => {
    tellIn(at, { t: 'look', at, doc }, but);
    for (const g of inside()) if (g.at === at) worn(g, doc);
  };
  const feed = startFeed({
    edit: told,
    look: looked,
    boards(at, docs) { tellIn(at, { t: 'boards', at, docs }); },
  });
  setApart(layAgain, landGlides);

  /** What the card of a board says of it, once somebody has been in there. */
  const faceOf = (at: string) => {
    const door = doorOf(at), card = door && parsed(seeIn(door.at)('items', door.card));
    if (door && card) tellIn(door.at, { t: 'boards', at: door.at, docs: facesOf([card]) });
  };

  // -------------------------------------------------------------------------
  // What a guest may say
  // -------------------------------------------------------------------------

  function edited(g: Guest & { link: Link }, said: Rec) {
    const at = str(said.at), n = Number(said.n);
    if (!isLevel(at)) { g.link.say({ t: 'ack', n } satisfies HostSays); return; }
    const see = seeIn(at), { delta, no } = allow(said.delta, doer(g), see, factsOf(at));
    if (delta) { apply(at, delta, g.name, str(said.label).slice(0, 60), g); fetch(g, cardsOf(at, delta)); }
    const fix = truthOf(said.delta, see, factsOf(at));
    g.link.say({ t: 'ack', n, ...(fix ? { fix } : null), ...(no ? { no: true as const } : null) } satisfies HostSays);
  }

  /** The files a guest's cards came without. */
  function fetch(g: Guest & { link: Link }, items: readonly Item[], more: readonly string[] = []) {
    const hashes = [...new Set([...items.flatMap(itemHashes), ...more])].filter(hash => /^[0-9a-f]{64}$/.test(hash) && !getAsset(hash));
    if (hashes.length) g.link.say({ t: 'want', hashes } satisfies HostSays);
  }

  /** One of them has come: for this board, and for everybody who has a card with it. */
  async function took(from: Guest, head: FileHead, blob: Blob) {
    const [hash] = head.as;
    if (!(await isItself(head, blob)) || over || getAsset(hash)) return;
    from.sent.add(hash);
    putAsset(hash, blob, { mime: head.mime, ext: head.ext, name: head.name });
    const uses = (it: Item) => itemHashes(it).includes(hash);
    for (const it of board.items.filter(uses)) bus.emit('item', it.id);
    if (cardlessHashes(board).includes(hash)) on.worn();
    for (const g of inside()) {
      if (g === from) continue;
      post(g, itemsIn(g.at).filter(uses));
      if (g.at === here() && cardlessHashes(board).includes(hash)) worn(g, board);
    }
    markDirty();
    bus.emit('timeline');
  }

  async function bigAsked(g: Guest & { link: Link, person: Person }, hash: string, name: string, size: number) {
    const yes = await on.big(g.person, name, size, g.gone.signal);
    if (yes) g.big.add(hash);
    g.link.say({ t: 'big', hash, yes } satisfies HostSays);
  }

  /** The files themselves, one after another behind the small ones. */
  function give(g: Guest & { link: Link }, hashes: readonly string[]) {
    for (const hash of hashes) {
      const p = itself(hash);
      if (p) g.link.file(p.head, p.blob); else g.link.say({ t: 'none', hash } satisfies HostSays);
    }
  }

  // -------------------------------------------------------------------------
  // Comments and the chat
  // -------------------------------------------------------------------------

  const threadIn = (at: string, id: string) => commentsIn(at).find(t => t.id === id) ?? null;
  /** The message an operation carries, which its writer waits to hear of. */
  const ofOp = (op: unknown) => (isRecord(op) && isRecord(op.said) ? str(op.said.id) : undefined);

  function commentedBy(g: Guest & { link: Link, person: Person }, said: Rec) {
    const at = str(said.at), op = isRecord(said.op) ? said.op : {}, id = str(op.id);
    if (!isLevel(at) || !id) return;
    // Pinned to a card that is there, or it could be seen by nobody.
    const fits = op.do !== 'add' || !op.on || !!seeIn(at)('items', str(op.on));
    const next = fits && mayTalk(g) ? commented(commentsIn(at), op, { by: doer(g).id, name: g.name, color: g.person.color }, Date.now()) : null;
    if (next) layComments(at, next);
    const now = threadIn(at, id);
    if (next) tellIn(at, { t: 'comment', at, id, now }, g);
    g.link.say({ t: 'comment', at, id, now, of: ofOp(op) } satisfies HostSays);
  }

  let lines: Line[] = [];
  const talk = (from: Person, id: string, text: string) => {
    if (!text || !id || lines.some(l => l.id === id)) return;
    const line: Line = { id: id.slice(0, 64), who: from.id, name: from.name, color: from.color, at: Date.now(), text };
    lines = [...lines, line].slice(-MAX_LINES);
    everybody({ t: 'chat', lines: [line] });
    on.chat(lines);
  };

  // -------------------------------------------------------------------------
  // Texts several people are in
  // -------------------------------------------------------------------------

  const hashOf = (card: Rec | null) => (isRecord(card?.asset) ? str(card.asset.hash) : '');
  /** A document's file, once it is here: a guest's card comes before its file does. */
  async function textFile(at: string, id: string): Promise<{ kind: 'doc', flat: Flat } | null> {
    for (let tries = 0; tries < 60; tries++) {
      const hash = isLevel(at) ? hashOf(parsed(seeIn(at)('items', id))) : '', file = getAsset(hash);
      if (!hash || (file && file.size > TEXT_MOST)) return null;
      // As it is: a mark at its start stays, and what is no text is nobody's to type in.
      const text = file ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.blob.arrayBuffer()) : null;
      if (text !== null && hash === hashOf(parsed(seeIn(at)('items', id)))) return { kind: 'doc', flat: { text, looks: [] } };
      if (text === null) await new Promise(done => { setTimeout(done, 250); });
    }
    return null;
  }
  /** And written: a new file, on the card in place of the old. */
  async function fileText(at: string, id: string, text: string, by: string, end: boolean) {
    const was = isLevel(at) ? getAsset(hashOf(parsed(seeIn(at)('items', id)))) : null, who = names.get(by) ?? '', label = end ? 'Edit document' : '';
    if (!was) return;
    const hash = await addFile(new File([text], was.name, { type: was.mime }));
    const from = isLevel(at) ? seeIn(at)('items', id) : null, card = parsed(from), live = at === here() ? byId(id) : undefined;
    if (!from || !card || !isRecord(card.asset)) return;
    if (card.asset.hash === hash) { if (live && label && who) othersDone(`${who}: ${label}`); return; }
    if (live && by === me.id) {
      live.asset = { ...live.asset, hash };
      bus.emit('item', id);
      markDirty();
      return;
    }
    apply(at, { items: { changed: { [id]: [from, JSON.stringify({ ...card, asset: { ...card.asset, hash } })] } } }, who || me.name, label, undefined, `text ${id}`);
  }

  let texts: Texts | null = null;
  const names = new Map<string, string>();
  loadYjs().then(Y => {
    if (over) return;
    texts = startTexts(Y, {
      say(said, to, but) { const ids = new Set(to); for (const g of inside()) if (ids.has(g.person.id) && g.person.id !== but) g.link.say(said); },
      people, me: () => me.id,
      async read(at, id, who) {
        const card = isLevel(at) ? parsed(seeIn(at)('items', id)) : null, meta = isRecord(card?.meta) ? card.meta : {};
        const g = who ? inside().find(one => one.person.id === who) : null;
        if (!card || (who && (!g || shut(card, doer(g))))) return null;
        if (card.type !== 'note') return textFile(at, id);
        const rich = normalizeNoteRich(isRecord(meta.rich) ? meta.rich : null, meta.text);
        return { kind: 'note', flat: linesFlat(richLines(rich), rich.blocks[0]?.align ?? 'left') };
      },
      async write(at, id, kind, now, by, end) {
        if (kind === 'doc') return fileText(at, id, now.text, by, end);
        const from = isLevel(at) ? seeIn(at)('items', id) : null, card = parsed(from), who = names.get(by) ?? '', label = end ? 'Edit note' : '';
        if (!from || !card) return;
        const meta = isRecord(card.meta) ? card.meta : {}, rich = linesRich(flatLines(now), flatAlign(now)), text = flattenNoteRich(rich);
        const to = JSON.stringify({ ...card, name: noteNameOf(text), meta: { ...meta, text, rich } });
        const live = at === here() ? byId(id) : undefined;
        // The owner's own letters, which their editor makes a step of when it closes.
        if (live && by === me.id) {
          if (from === to) return;
          Object.assign(live, { name: noteNameOf(text), meta: { ...live.meta, text, rich } });
          bus.emit('item', id);
          markDirty();
          return;
        }
        if (from !== to) apply(at, { items: { changed: { [id]: [from, to] } } }, who || me.name, label, undefined, `text ${id}`);
        else if (live && label && who) othersDone(`${who}: ${label}`);
      },
    });
    setTextShare((id, kind, now, ev) => (held ? null : texts!.open(here(), id, kind, now, ev)));
  }).catch(err => console.warn('[mbrd] typing together is off, as its library did not load:', err));

  function moved(g: Guest & { link: Link }, said: Rec) {
    const from = str(said.at), ids = Array.isArray(said.ids) ? said.ids.map(str) : [], card = isRecord(said.card) ? said.card : null;
    const above = said.to === '..' ? doorOf(from) : null, to = above ? above.at : str(said.to);
    if (!isLevel(from) || (said.to === '..' && !above) || to === from) return;
    const who = doer(g), see = seeIn(from);
    const going = ids.filter(id => {
      const it = parsed(see('items', id));
      return it && !shut(it, who) && !['title', 'ghost', 'tv'].includes(str(it.type)) && !(isRecord(it.meta) && it.meta.board === to);
    });
    if (card) {
      if (!CHILD_ID.test(to) || isLevel(to) || childCount() >= MAX_CHILD_BOARDS) return;
      putChild(to, { title: str(card.name) || 'Untitled board', items: [], trash: [] });
    } else if (!isLevel(to)) { return; }
    const door = above && parsed(seeIn(to)('desktop', above.card));
    const both = crossing(from, going, to, card ? { x: 0, y: 0 } : null, door);
    if (!both) return;
    if (card) {
      const { x, y, w, h, rot, z, ...rest } = card, id = str(card.id);
      if (see('items', id)) return;
      both[0].items!.changed[id] = [null, JSON.stringify({ ...rest, meta: { board: to, by: who.id } })];
      both[0].desktop = { changed: { [id]: [null, JSON.stringify({ id, x, y, w, h, rot, z })] } };
    }
    const [stay, go] = split(commentsIn(from), both[2]);
    apply(to, both[1], g.name, 'Move');
    apply(from, both[0], g.name, 'Move');
    if (go.length) {
      layComments(from, stay);
      layComments(to, [...commentsIn(to), ...go]);
      tellIn(to, { t: 'comments', at: to, list: commentsIn(to) });
    }
    faceOf(to);
  }

  /** A board inside, made on a guest's machine. All in it is theirs. */
  function born(g: Guest & { link: Link }, said: Rec) {
    const id = str(said.id), doc = isRecord(said.doc) ? said.doc : null;
    if (!doc || !CHILD_ID.test(id) || isLevel(id) || childCount() >= MAX_CHILD_BOARDS) return;
    const { timeline: _t, boards: _b, ...mine } = doc;
    for (const raw of docItems(mine)) {
      const { by: _y, lock: _l, ...meta } = isRecord(raw.meta) ? raw.meta : {};
      raw.meta = { ...meta, by: doer(g).id };
    }
    putChild(id, mine);
    // SAFETY: only the ids of their files are read.
    fetch(g, docItems(mine) as (Rec & Item)[]);
  }

  function heard(g: Guest & { link: Link }, said: Rec) {
    if (held) return;
    switch (said.t) {
      case 'at': {
        const was = g.at, to = str(said.to);
        g.at = isLevel(to) ? to : '';
        g.picked = [];
        if (g.person) g.person.at = g.at;
        everybody({ t: 'picked', who: g.person!.id, ids: [] });
        show(g);
        everybody({ t: 'people', people: people() });
        if (was) faceOf(was);
        on.changed();
        return;
      }
      case 'picked': {
        g.picked = Array.isArray(said.ids) ? said.ids.slice(0, 100).map(str) : [];
        tellIn(g.at, { t: 'picked', who: g.person!.id, ids: g.picked }, g);
        if (g.at === here()) on.picked(g.person!.id, g.picked);
        return;
      }
      case 'want': give(g, Array.isArray(said.hashes) ? said.hashes.slice(0, 5000).map(str) : []); return;
      case 'comment': commentedBy(Object.assign(g, { person: g.person! }), said); return;
      case 'chat': if (mayTalk(g)) talk(g.person!, str(said.id), words(said.text)); return;
      case 'copy': g.link.say({ t: 'copy', doc: ownCopy() } satisfies HostSays); return;
      default: break;
    }
    if (g.role !== 'edit') return;
    switch (said.t) {
      case 'edit': edited(g, said); break;
      case 'look': {
        const at = str(said.at);
        if (isRecord(said.doc) && isLevel(at)) {
          if (at === here()) feed.layLook(said.doc); else layStoredLook(at, said.doc);
          looked(at, said.doc, g);
          fetch(g, [], cardlessHashes(said.doc));
        }
        g.link.say({ t: 'ack', n: Number(said.n) } satisfies HostSays);
        break;
      }
      case 'text': texts?.heard(said, g.person!.id); break;
      case 'big': void bigAsked(Object.assign(g, { person: g.person! }), str(said.hash), str(said.name).slice(0, 260), Number(said.size) || 0); break;
      case 'child': born(g, said); break;
      case 'into': moved(g, said); break;
      default: break;
    }
  }

  /** The board they are in, what everybody has picked in it, then its files. */
  function show(g: Guest & { link: Link }) {
    if (held) return;
    if (g.at === here()) feed.now();
    const doc = wholeLevel(g.at);
    if (!doc) return;
    g.link.say({ t: 'board', at: g.at, doc } satisfies HostSays);
    if (g.at === here() && picked.length) g.link.say({ t: 'picked', who: me.id, ids: picked } satisfies HostSays);
    for (const o of inside()) if (o !== g && o.at === g.at && o.picked.length) g.link.say({ t: 'picked', who: o.person.id, ids: o.picked } satisfies HostSays);
    worn(g, doc);
    // SAFETY: serializeLevel()'s cards, whose place is all that differs from the live ones.
    post(g, doc.items as Item[]);
  }

  const drop = (g: Guest) => {
    g.asking?.abort();
    g.gone.abort();
    g.pairing?.stop();
    g.link?.close();
    if (guests.get(g.who) === g) guests.delete(g.who);
    if (g.person) texts?.left(g.person.id);
    if (!over && g.person) { everybody({ t: 'people', people: people() }); on.changed(); }
  };

  function letIn(g: Guest) {
    tell(g, { t: 'come' });
    g.pairing = connect(true, note => tell(g, note), {
      heard(text) {
        const said = parse(text);
        if (said?.t === 'bye') drop(g);
        else if (said && g.link && g.person && !over) heard(Object.assign(g, { link: g.link }), said);
      },
      pointed(text) {
        const at = g.person && readPointer(text, g.person.id);
        if (!at) return;
        if (g.at === here()) on.pointer(at);
        const said = JSON.stringify(at);
        for (const other of inside()) if (other !== g && other.at === g.at) other.link.point(said);
      },
      takes: head => g.role === 'edit' && !!head.full && !getAsset(head.as[0]) && (head.size <= BIG_FILE || g.big.has(head.as[0])),
      file(head, blob) { void took(g, head, blob); },
      lost() { drop(g); },
    }, link => {
      const used = new Set(people().map(p => p.color));
      g.link = link;
      g.person = { id: `p${next++}`, name: g.name, color: PEOPLE_COLORS.find(c => !used.has(c)) ?? PEOPLE_COLORS[1], role: g.role, at: '', where: '' };
      names.set(g.person.id, g.person.name);
      link.say({ t: 'hi', you: g.person.id, by: doer(g).id, role: g.role, people: people() } satisfies HostSays);
      for (const other of inside()) if (other !== g) other.link.say({ t: 'people', people: people() } satisfies HostSays);
      if (lines.length) link.say({ t: 'chat', lines } satisfies HostSays);
      show(Object.assign(g, { link }));
      on.changed();
    }, () => drop(g));
  }

  async function knocked(from: string, key: string, role: Guest['role'], note: Record<string, unknown>) {
    const who = typeof note.who === 'string' && /^[0-9a-f]{32}$/.test(note.who) ? note.who : '';
    const g: Guest = { who, name: cleanName(note.name) || 'Guest', from, key, role, sent: new Set(), at: '', picked: [], big: new Set(), gone: new AbortController(), talk: { left: BURST, at: Date.now() } };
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

  const offs = [
    bus.on('commented', (op: CommentOp) => {
      if (!held) tellIn(here(), { t: 'comment', at: here(), id: op.id, now: threadIn(here(), op.id) });
    }),
    bus.on('comments:moved', at => { if (!held) tellIn(at, { t: 'comments', at, list: commentsIn(at) }); }),
    bus.on('selection', () => {
      picked = [...selection];
      tellIn(here(), { t: 'picked', who: me.id, ids: picked });
    }),
    bus.on('board:load', () => {
      if (!levelSwap()) return;
      const was = me.at;
      me.at = here();
      picked = [];
      everybody({ t: 'picked', who: me.id, ids: [] });
      everybody({ t: 'people', people: people() });
      // After the picture of the board left is in its card.
      if (was) setTimeout(faceOf, 0, was);
      on.changed();
      for (const g of inside()) on.picked(g.person.id, g.at === me.at ? g.picked : []);
    }),
  ];
  me.at = here();

  function stop() {
    if (over) return;
    over = true;
    setTextShare(null);
    texts?.stop();
    for (const off of offs) off();
    setApart(null);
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
      for (const g of inside()) if (g.at === me.at) g.link.point(text);
    },
    /** A line of the owner's in the chat. */
    chat(id: string, text: string) { talk(me, id, words(text)); },
    /** Another board may be on screen: nothing more is said until again(). */
    hold() { held = true; feed.pause(); },
    /** It was the same one, opened again from its file or the cloud: said whole. */
    again() {
      held = false;
      feed.resume();
      me.at = here();
      for (const g of inside()) { g.at = g.person.at = ''; show(g); }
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
      texts?.left(id);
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
