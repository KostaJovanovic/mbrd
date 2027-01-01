// The owner's side: who knocks, who is let in, and one link to each of them.
// The board on this machine is the only true one: what a guest does is asked of
// rules.ts, laid here, and then said to everybody else in that board. No
// interface in here: whoever starts it answers `ask` and paints from `changed`.

import { commented, split, words } from '../comment-model.ts';
import type { CommentOp } from '../comment-model.ts';
import { board, bus, byId, childOf, levelSwap, markDirty, retypeItem, selection, setAcross } from '../state.ts';
import { serializeLevel } from '../board-schema.ts';
import { overLimit, setPeopleIn } from '../trash.ts';
import { setApart } from '../history.ts';
import { CHILD_ID, childCount, childDocs, cloneChild, MAX_CHILD_BOARDS, putChild, reachable } from '../board-tree.ts';
import type { Delta } from '../timeline.ts';
import { addFile, getAsset, putAsset } from '../storage/assets.ts';
import { cardlessHashes, isRecord, itemHashes, str } from '../util.ts';
import type { Item } from '../board-model.ts';
import { roomOf, secret, seal, tagOf, unseal } from './crypt.ts';
import { facesOf, here, startFeed } from './feed.ts';
import { landGlides } from './glide.ts';
import { layAgain } from './lay.ts';
import { binIn, commentsIn, crossing, doorOf, factsOf, forgetLevels, isLevel, itemsIn, levelsOver, ownCopy, layComments, layStored, layStoredLook, nameOfLevel, seeIn, theirBoard, wholeLevel } from './levels.ts';
import { changesOf, parsed, putField, restOf } from './patch.ts';
import type { Rec } from './patch.ts';
import { adder, allow, cardText, placeText, shut, truthOf } from './rules.ts';
import type { Doer } from './rules.ts';
import { isItself, itself, parcelsFor, whole, WORN_FILE } from './files.ts';
import { connect } from './link.ts';
import type { Link, Pairing } from './link.ts';
import { openDoor } from './meet.ts';
import type { Door } from './meet.ts';
import { BIG_FILE, cleanName, LIVE_VERSION, MAX_LINES, MAX_PEOPLE, parse, PEOPLE_COLORS, readPointer } from './protocol.ts';
import { flatAlign, flatLines, flattenNoteRich, linesFlat, linesMarkdown, linesRich, normalizeNoteRich, richLines } from '../canvas/note-model.ts';
import { setTextShare, setTurns } from '../canvas/shared-text.ts';
import type { Flat } from '../canvas/shared-text.ts';
import { startTexts } from './texts.ts';
import type { Texts } from './texts.ts';
import { keepTurns, placeOf as turnOf } from './turns.ts';
import { loadYjs } from './yjs.ts';
import { makeItem, MAX_ITEMS, noteNameOf, NOTE_SHEET_MAX } from '../board-model.ts';
import { othersDone, placeless, placeOf } from '../timeline.ts';
import type { FileHead, HostSays, Line, Note, Person, Pointer } from './protocol.ts';

/** A guest's id on this board (guestId() in crypt.ts). */
const WHO = /^[0-9a-f]{32}$/;

/** The longest document several people write in at once, in bytes: DOC_FULL, and what each of them had under way. */
const TEXT_MOST = 1024 * 1024;

/** What a board's owner keeps of its links, on this machine only. */
export type Keys = {
  /** Proves to the introducer that the room is ours. */
  hosting: string,
  look: string,
  edit: string,
  /** Who was let in, by their own id on this board; `by` is what their cards are
   *  tagged with, `role` what they were let in for, null once removed. `set`: the owner
   *  chose it since, and it holds whichever link they come by. */
  known: Known[],
};
type Known = { who: string, by: string, role: 'edit' | 'look' | null, set?: true };

export const newKeys = (): Keys => ({ hosting: secret(), look: secret(), edit: secret(), known: [] });

/** Keys read back from storage, or new ones. */
export function readKeys(raw: unknown): Keys {
  const ok = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{22}$/.test(v);
  if (!isRecord(raw) || !ok(raw.hosting) || !ok(raw.look) || !ok(raw.edit)) return newKeys();
  return { hosting: raw.hosting, look: raw.look, edit: raw.edit, known: (Array.isArray(raw.known) ? raw.known : []).flatMap((k: unknown): Known[] => (isRecord(k) && WHO.test(str(k.who)) && str(k.by) ? [{ who: str(k.who), by: str(k.by), role: k.role === 'edit' || k.role === 'look' ? k.role : null, ...(k.set === true ? { set: true as const } : null) }] : [])) };
}

export type HostEvents = {
  /** Somebody new is at the door, by one of the links. `signal` ends the question when they leave it. */
  ask(name: string, signal: AbortSignal, role: 'edit' | 'look'): Promise<boolean>,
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
  /** A long note as the card of a document. */
  page(markdown: string): Promise<Record<string, unknown>>,
  /** The keys or who is known changed, and are to be kept. */
  keep(keys: Keys): void,
  /** This board is hosted from somewhere else now. */
  replaced(): void,
};

type Guest = {
  who: string, name: string,
  /** What their cards are tagged with, which everybody there sees: never made of `who` alone. */
  by: string,
  /** When their page was opened: see `knock` in protocol.ts. */
  tab: number,
  /** Its address at the door, new each time it knocks. */
  from: string,
  key: string,
  role: 'edit' | 'look',
  /** Made a viewer just now: what they did before they heard is still taken until then. */
  until?: number,
  pairing?: Pairing, link?: Link, person?: Person,
  sent: Set<string>,
  /** The board they are in, and what they have picked there. */
  at: string, picked: string[],
  /** Ends a question about it that is still up. */
  asking?: AbortController,
  /** Big files the owner said yes to by their size, how many are still asked about, and what ends those questions. */
  big: Map<string, number>, bigs: number, gone: AbortController,
  /** They said goodbye, or were sent away: they are not coming back in a moment. */
  done?: true,
  /** Files asked of them, and files they were given, once each. */
  asked: Set<string>, given: Set<string>,
  /** What they may still send at once: see mayTalk(). */
  talk: Purse, trips: Purse,
  /** The link is new, and they have not yet said who they are on it. */
  moving?: true,
};
type Purse = { left: number, at: number };

/** Messages at once, and one more each second after: no person types faster. */
const BURST = 10;
const purse = (): Purse => ({ left: BURST, at: Date.now() });
function mayTalk(of: Purse): boolean {
  const now = Date.now();
  of.left = Math.min(BURST, of.left + (now - of.at) / 1000);
  of.at = now;
  if (of.left < 1) return false;
  of.left -= 1;
  return true;
}

/** A change made before its maker heard that they may only look gets this long to arrive. */
const LATE_MS = 2000;
const mayEdit = (g: Guest) => g.role === 'edit' || Date.now() < (g.until ?? 0);

/** After this many refusals a guest is not asked about again. */
const REFUSALS = 2;
/** People, and one guest's big files, asked about at once. */
const MOST_ASKED = 20;

export type Hosting = Awaited<ReturnType<typeof startHost>>;

export async function startHost(name: string, keys: Keys, on: HostEvents) {
  let room = await roomOf(keys.hosting);
  const guests = new Map<string, Guest>();
  const refused = new Map<string, number>();
  const me: Person = { id: 'host', name, color: PEOPLE_COLORS[0], role: 'host', at: '', where: '' };
  let door: Door, over = false, held = false, picked: string[] = [], next = 1;

  const inside = () => [...guests.values()].filter((g): g is Guest & { link: Link, person: Person } => !!g.link && !!g.person);
  const doer = (g: Guest): Doer => ({ id: g.by, name: g.name });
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
    // Asked with nobody here too: a card back from the bin gets what was typed in it since.
    texts?.changed(at, changesOf(delta, 'items').map(([id]) => id));
    if (!guests.size) return;
    tellIn(at, { t: 'edit', at, delta }, but);
    const items = cardsOf(at, delta);
    if (items.length) for (const g of inside()) if (g.at === at) post(g, items);
    named(at, delta);
  };

  /** Lay a change on whichever board it is for, and tell the others there. */
  function apply(at: string, delta: Delta, who: string, label = '', but?: Guest, run = '') {
    // A file of the owner's is written only once something says it changed.
    if (at === here()) { feed.lay(delta, undefined, who, label); markDirty(); } else layStored(at, delta, label ? `${who}: ${label}` : `${who}: Edit`, run);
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
    if (but) markDirty();
    tellIn(at, { t: 'look', at, doc }, but);
    for (const g of inside()) if (g.at === at) worn(g, doc);
  };
  const feed = startFeed({
    edit: told,
    look: looked,
    boards(at, docs) { tellIn(at, { t: 'boards', at, docs }); },
  });
  forgetLevels();
  setApart(layAgain, landGlides);
  setAcross((ids, to, card) => {
    const above = doorOf(here());
    return carry(here(), ids, to, { id: '', name: me.name }, card, above?.at === to ? above : null);
  });
  /** Whether somebody is in the board this card opens, or in one under it. */
  const isPeopled = (card: Rec | Item) => {
    const under = childOf(card) ? reachable({ items: [card] }, childDocs() ?? {}) : {};
    return [me, ...inside().map(g => g.person)].some(p => p.at !== '' && !!under[p.at]);
  };
  setPeopleIn(isPeopled);

  /** What the card of a board says of it, once somebody has been in there. */
  const faceOf = (at: string) => {
    const door = doorOf(at), card = door && parsed(seeIn(door.at)('items', door.card));
    if (door && card) tellIn(door.at, { t: 'boards', at: door.at, docs: facesOf([card]) });
  };

  // -------------------------------------------------------------------------
  // What a guest may say
  // -------------------------------------------------------------------------

  function edited(g: Guest & { link: Link }, said: Rec) {
    const at = str(said.at), n = Number(said.n), given = said.delta;
    if (!isLevel(at)) { g.link.say({ t: 'ack', n, at } satisfies HostSays); return; }
    const see = seeIn(at), who = doer(g), late = aside(g, at, given), made = allow(late ?? given, who, see, { ...factsOf(at), count: itemsIn(at).length }, isPeopled);
    let { delta, no } = made;
    // The name of a board inside is on its card too, which may be locked.
    const door = delta?.rest?.title ? doorOf(at) : null;
    if (delta && door && shut(parsed(seeIn(door.at)('items', door.card)), who)) {
      const { title: _t, ...rest } = delta.rest!, { rest: _r, ...more } = delta;
      delta = Object.keys(rest).length ? { ...more, rest } : Object.keys(more).length ? more : null;
      no = true;
    }
    const copies = delta ? ownBoards(delta) : [];
    if (delta) { apply(at, delta, g.name, str(said.label).slice(0, 60), g); fetch(g, cardsOf(at, delta)); }
    copies.forEach(faceOf);
    if (delta?.trash) {
      // What they binned of their own is held to a bin's size, as at home: it must not fill everybody's.
      const old = overLimit(binIn(at)).flatMap(t => (t.by === who.id && isRecord(t.item) && adder(t.item) === who.id && !isPeopled(t.item) ? [str(t.item.id)] : []));
      if (old.length) apply(at, { trash: { changed: Object.fromEntries(old.map(id => [id, [see('trash', id), null]])) } }, g.name);
    }
    const fix = truthOf(given, see, factsOf(at));
    g.link.say({ t: 'ack', n, at, ...(fix ? { fix } : null), ...(no || late ? { no: true as const } : null) } satisfies HostSays);
  }

  /** Their copies of documents somebody else writes in now, by the document and whose they are. */
  const copies = new Map<string, string>();
  /** A guest wrote in a document while their line was down, and it is somebody else's by now:
   *  what they wrote goes beside it, a card of their own. Answers the rest of the change, if so. */
  function aside(g: Guest & { link: Link }, at: string, delta: unknown): Delta | null {
    const see = seeIn(at), mine: Rec[] = [];
    const rest = Object.fromEntries(changesOf(delta, 'items').filter(([id, , to]) => {
      const card = parsed(to), hash = hashOf(card), was = parsed(see('items', id));
      if (!card || !hash || !was || hash === hashOf(was) || turns.other(turnOf(at, id), g.by) === null) return true;
      mine.push({ ...card, id });
      return false;
    }).map(([id, from, to]): [string, [string | null, string | null]] => [id, [from, to]]));
    for (const card of mine) {
      const key = `${turnOf(at, str(card.id))} ${g.by}`, had = copies.get(key) ?? '', text = see('items', had), old = parsed(text), hash = hashOf(card);
      const asset = isRecord(card.asset) ? card.asset : {};
      let id = had, change: Delta;
      if (old && isRecord(old.asset)) change = { items: { changed: { [id]: [text, JSON.stringify({ ...old, asset: { ...old.asset, hash } })] } } };
      else {
        if (itemsIn(at).length >= MAX_ITEMS) continue;
        const { x, y, rot, z } = parsed(see('desktop', str(card.id))) ?? {}, { lock: _lock, ...meta } = isRecord(card.meta) ? card.meta : {};
        const { id: _id, ...draft } = card;
        const item = makeItem({ ...draft, asset, name: `${str(card.name)} (${g.name})`, meta: { ...meta, by: g.by }, x: (Number(x) || 0) + 40, y: (Number(y) || 0) + 40, rot, z });
        id = item.id;
        change = { items: { changed: { [id]: [null, JSON.stringify(placeless(item))] } }, desktop: { changed: { [id]: [null, JSON.stringify(placeOf(item))] } } };
        copies.set(key, id);
      }
      apply(at, change, g.name, 'Edit document');
      fetch(g, cardsOf(at, change));
    }
    // SAFETY: what came, without some of its cards; allow() reads all of it as it would the whole.
    return mine.length ? { ...(delta as Delta), items: { changed: rest } } : null;
  }

  const turns = keepTurns(taken => everybody({ t: 'turn', taken }));
  /** Whose a document is now. Null for one that several people are in already. */
  async function turnFor(at: string, id: string, who: Person, by: string): Promise<{ by: string | null } | null> {
    // What was written in it together is on its card first.
    await texts?.flush();
    if (texts?.used(at, id, who.id)) return null;
    return { by: turns.take(turnOf(at, id), by, who.name) };
  }
  setTurns((id, large) => {
    const at = here(), key = turnOf(at, id);
    if (held || (!large && turns.other(key, '') === null)) return null;
    return turnFor(at, id, me, '').then(said => said && { ...said, end: () => { feed.now(); turns.end(key, ''); } });
  });
  async function turnAsked(g: Guest & { link: Link, person: Person }, said: Rec) {
    const at = str(said.at), id = str(said.id), key = turnOf(at, id);
    if (said.end) { turns.end(key, g.by); return; }
    const card = isLevel(at) ? parsed(seeIn(at)('items', id)) : null;
    const now = card && !shut(card, doer(g)) ? await turnFor(at, id, g.person, g.by) : null;
    // Gone while it was looked up: nobody would end it.
    if (guests.get(g.who) !== g) { turns.left(g.by, false); return; }
    g.link.say({ t: 'turn', at, id, ...(now ? now.by === null ? null : { by: now.by } : { together: true as const }) } satisfies HostSays);
  }

  /** A guest who copies the card of a board they have not opened has no board to copy, so
   *  their card names the same one: it is given a copy here. Answers the ids of those made. */
  function ownBoards(delta: Delta): string[] {
    const made: string[] = [], cards = changesOf(delta, 'items'), taken = new Set<string>();
    for (const [id, was, to] of cards) {
      const card = was === null ? parsed(to) : null, inner = card && childOf(card), door = inner ? doorOf(inner) : null;
      if (!card || !inner) continue;
      const free = !taken.has(inner) && (!door || cards.some(([one, , now]) => one === door.card && now === null));
      taken.add(inner);
      if (free) continue;
      const fresh = cloneChild(inner, childDocs(here() ? serializeLevel() : null));
      if (!fresh) { delete delta.items!.changed[id]; delete delta.desktop?.changed[id]; continue; }
      made.push(fresh);
      putField(card, 'meta.board', fresh);
      delta.items!.changed[id] = [null, JSON.stringify(card)];
    }
    return made;
  }

  /** The files a guest's cards came without. */
  function fetch(g: Guest & { link: Link }, items: readonly Item[], more: readonly string[] = []) {
    const hashes = [...new Set([...items.flatMap(itemHashes), ...more])].filter(hash => /^[0-9a-f]{64}$/.test(hash) && !getAsset(hash));
    for (const hash of hashes) g.asked.add(hash);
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
    g.bigs++;
    const yes = g.bigs <= MOST_ASKED && size > 0 && await on.big(g.person, name, size, g.gone.signal);
    g.bigs--;
    if (yes) g.big.set(hash, size);
    g.link.say({ t: 'big', hash, yes } satisfies HostSays);
  }

  /** The files themselves, one after another behind the small ones. */
  function give(g: Guest & { link: Link }, hashes: readonly string[]) {
    for (const hash of new Set(hashes)) {
      const p = g.given.has(hash) ? null : itself(hash);
      if (p) { g.given.add(hash); g.link.file(p.head, p.blob); } else g.link.say({ t: 'none', hash } satisfies HostSays);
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
    const next = fits && mayTalk(g.talk) ? commented(commentsIn(at), op, { by: doer(g).id, name: g.name, color: g.person.color }, Date.now()) : null;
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
  async function fileText(at: string, id: string, text: string, by: string, end: boolean): Promise<Flat | null> {
    const was = isLevel(at) ? getAsset(hashOf(parsed(seeIn(at)('items', id)))) : null, who = names.get(by) ?? '', label = end ? 'Edit document' : '';
    if (!was) return null;
    const hash = await addFile(new File([text], was.name, { type: was.mime }));
    const from = isLevel(at) ? seeIn(at)('items', id) : null, card = parsed(from), live = at === here() ? byId(id) : undefined;
    if (!from || !card || !isRecord(card.asset)) return null;
    if (card.asset.hash === hash) {
      if (live && label && who) othersDone(`${who}: ${label}`);
    } else if (live && by === me.id) {
      live.asset = { ...live.asset, hash };
      bus.emit('item', id);
      markDirty();
    } else apply(at, { items: { changed: { [id]: [from, JSON.stringify({ ...card, asset: { ...card.asset, hash } })] } } }, who || me.name, label, undefined, `text ${id}`);
    return { text, looks: [] };
  }
  /** A note too long for one, once everybody has left it: a document in its place, still its adder's. */
  async function outgrown(at: string, id: string, now: Flat) {
    if (now.text.length <= NOTE_SHEET_MAX) return;
    const draft = await on.page(linesMarkdown(flatLines(now)));
    const from = isLevel(at) ? seeIn(at)('items', id) : null, card = parsed(from);
    if (!from || !card) return;
    const { by, lock } = isRecord(card.meta) ? card.meta : {}, label = 'Turn note into file', meta: Rec = isRecord(draft.meta) ? { ...draft.meta } : {};
    if (by) meta.by = by;
    if (lock) meta.lock = lock;
    const next = { ...draft, meta };
    if (at === here()) { retypeItem(id, next, label); return; }
    const { x, y, rot, z } = parsed(seeIn(at)('desktop', id)) ?? {}, item = makeItem({ ...next, x, y, rot, z }), { lines } = factsOf(at);
    const swap = (end: unknown) => (end === id ? item.id : end);
    apply(at, {
      items: { changed: { [id]: [from, null], [item.id]: [null, JSON.stringify(placeless(item))] } },
      desktop: { changed: { [item.id]: [null, JSON.stringify(placeOf(item))] } },
      rest: { connections: [JSON.stringify(lines), JSON.stringify(lines.map(l => (Array.isArray(l) ? [swap(l[0]), swap(l[1]), ...l.slice(2)] : l)))] },
    }, me.name, label);
  }

  let texts: Texts | null = null;
  const names = new Map<string, string>();
  loadYjs().then(Y => {
    if (over) return;
    texts = startTexts(Y, {
      say(said, to, but) { const ids = new Set(to); for (const g of inside()) if (ids.has(g.person.id) && g.person.id !== but) g.link.say(said); },
      people, me: () => me.id,
      may(at, id, who) {
        const g = inside().find(one => one.person.id === who), see = isLevel(at) ? seeIn(at) : null, item = parsed(see?.('trash', id) ?? null)?.item;
        return !!g && !shut(parsed(see?.('items', id) ?? null) ?? (isRecord(item) ? item : null), doer(g));
      },
      async read(at, id, who) {
        const card = isLevel(at) ? parsed(seeIn(at)('items', id)) : null, meta = isRecord(card?.meta) ? card.meta : {};
        const g = who ? inside().find(one => one.person.id === who) : null;
        if (!card || (who && (!g || shut(card, doer(g))))) return null;
        // One person's for now.
        if (g && turns.other(turnOf(at, id), g.by) !== null) return null;
        if (card.type !== 'note') return textFile(at, id);
        const rich = normalizeNoteRich(isRecord(meta.rich) ? meta.rich : null, meta.text);
        return { kind: 'note', flat: linesFlat(richLines(rich), rich.blocks[0]?.align ?? 'left') };
      },
      async write(at, id, kind, now, by, end) {
        if (kind === 'doc') return fileText(at, id, now.text, by, end);
        const from = isLevel(at) ? seeIn(at)('items', id) : null, card = parsed(from), who = names.get(by) ?? '', label = end ? 'Edit note' : '';
        if (!from || !card) return null;
        const meta = isRecord(card.meta) ? card.meta : {}, rich = linesRich(flatLines(now), flatAlign(now)), text = flattenNoteRich(rich);
        // A card holds NOTE_MAX characters, and what is over it stays with those who write.
        const said = linesFlat(richLines(rich), flatAlign(now));
        const to = JSON.stringify({ ...card, name: noteNameOf(text), meta: { ...meta, text, rich } });
        const live = at === here() ? byId(id) : undefined;
        // The owner's own letters, which their editor makes a step of when it closes.
        if (live && by === me.id) {
          if (from === to) return said;
          Object.assign(live, { name: noteNameOf(text), meta: { ...live.meta, text, rich } });
          bus.emit('item', id);
          markDirty();
          return said;
        }
        if (from !== to) apply(at, { items: { changed: { [id]: [from, to] } } }, who || me.name, label, undefined, `text ${id}`);
        else if (live && label && who) othersDone(`${who}: ${label}`);
        return said;
      },
      left: outgrown,
    });
    setTextShare((id, kind, now, ev) => (held ? null : texts!.open(here(), id, kind, now, ev)), texts.flush);
  }).catch(err => console.warn('[mbrd] typing together is off, as its library did not load:', err));

  function moved(g: Guest & { link: Link }, said: Rec) {
    const from = str(said.at), ids = Array.isArray(said.ids) ? said.ids.map(str) : [], card = isRecord(said.card) ? said.card : null;
    const above = said.to === '..' ? doorOf(from) : null, to = above ? above.at : str(said.to);
    if (!isLevel(from) || (said.to === '..' && !above) || to === from) return;
    // Not a board into itself or one under it: nobody would get to either again.
    const who = doer(g), see = seeIn(from), over = levelsOver(to);
    const going = [...new Set(ids)].filter(id => {
      const it = parsed(see('items', id));
      return it && !shut(it, who) && !['title', 'ghost', 'tv'].includes(str(it.type)) && !(isRecord(it.meta) && over.has(str(it.meta.board)));
    });
    if (card) {
      if (!CHILD_ID.test(to) || isLevel(to) || childCount() >= MAX_CHILD_BOARDS) return;
      putChild(to, { title: str(card.name) || 'Untitled board', items: [], trash: [] });
    } else if (!isLevel(to)) { return; }
    carry(from, going, to, who, card, above);
  }

  /** Cards from one board onto another, the owner's or a guest's, for everybody on both. `card`
   *  opens the new one they go into; they go beside `above`, where it is the way out. How many went. */
  function carry(from: string, going: readonly string[], to: string, who: Doer, card: Rec | Item | null, above: ReturnType<typeof doorOf>): number {
    const see = seeIn(from), door = above && parsed(seeIn(to)('desktop', above.card));
    const both = crossing(from, going, to, card ? { x: 0, y: 0 } : null, door);
    if (!both) return 0;
    if (card) {
      const id = str(card.id);
      if (!id || id.length > 64 || see('items', id) || see('trash', id)) return 0;
      both[0].items!.changed[id] = [null, cardText({ type: 'board', name: card.name, meta: { board: to, ...(who.id ? { by: who.id } : null) } }, id)];
      both[0].desktop = { changed: { [id]: [null, placeText({ ...card }, id)] } };
    }
    const [stay, go] = split(commentsIn(from), both[2]);
    apply(to, both[1], who.name, 'Move');
    apply(from, both[0], who.name, 'Move');
    if (go.length) {
      layComments(from, stay);
      layComments(to, [...commentsIn(to), ...go]);
      tellIn(to, { t: 'comments', at: to, list: commentsIn(to) });
    }
    faceOf(to);
    return both[2].size;
  }

  /** A board inside, made on a guest's machine. All in it is theirs. */
  function born(g: Guest & { link: Link }, said: Rec) {
    const id = str(said.id), doc = isRecord(said.doc) ? said.doc : null;
    if (!doc || !CHILD_ID.test(id) || isLevel(id) || childCount() >= MAX_CHILD_BOARDS) return;
    const mine = theirBoard(doc, g.by);
    putChild(id, mine);
    fetch(g, mine.items, cardlessHashes(mine));
  }

  function heard(g: Guest & { link: Link }, said: Rec) {
    if (held) return;
    switch (said.t) {
      case 'at': {
        if (!mayTalk(g.trips)) return;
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
        g.picked = Array.isArray(said.ids) ? said.ids.slice(0, 100).map(id => str(id).slice(0, 64)) : [];
        tellIn(g.at, { t: 'picked', who: g.person!.id, ids: g.picked }, g);
        if (g.at === here()) on.picked(g.person!.id, g.picked);
        return;
      }
      case 'want': give(g, Array.isArray(said.hashes) ? said.hashes.slice(0, 5000).map(str) : []); return;
      case 'comment': commentedBy(Object.assign(g, { person: g.person! }), said); return;
      case 'chat': if (mayTalk(g.talk)) talk(g.person!, str(said.id), words(said.text)); return;
      case 'copy': if (mayTalk(g.trips)) g.link.say({ t: 'copy', doc: ownCopy() } satisfies HostSays); return;
      default: break;
    }
    if (!mayEdit(g)) {
      // Later than that: it is undone on their screen, which would else keep it.
      const at = str(said.at);
      if (said.t !== 'edit' || g.until === undefined || !isLevel(at)) return;
      const fix = truthOf(said.delta, seeIn(at), factsOf(at));
      g.link.say({ t: 'ack', n: Number(said.n), at, ...(fix ? { fix } : null) } satisfies HostSays);
      return;
    }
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
      case 'turn': void turnAsked(Object.assign(g, { person: g.person! }), said); break;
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
    if (g.person) { texts?.left(g.person.id); turns.left(g.by, !!g.done); }
    if (!over && g.person) { everybody({ t: 'people', people: people() }); on.changed(); }
  };

  /** Off the board, once they have been told why. */
  function partWith(g: Guest, said: HostSays) {
    const { link } = g;
    link?.say(said);
    link?.close(true);
    g.link = undefined;
    g.done = true;
    drop(g);
  }

  function letIn(g: Guest) {
    tell(g, { t: 'come' });
    g.pairing = connect(true, note => tell(g, note), {
      heard(text) {
        const said = parse(text);
        if (said?.t === 'bye') { g.done = true; drop(g); }
        else if (said?.t === 'me') movedTo(g, str(said.who));
        else if (said && g.link && g.person && !over) heard(Object.assign(g, { link: g.link }), said);
      },
      pointed(text) {
        const at = g.person && readPointer(text, g.person.id);
        if (!at) return;
        if (g.at === here()) on.pointer(at);
        const said = JSON.stringify(at);
        for (const other of inside()) if (other !== g && other.at === g.at) other.link.point(said);
      },
      // Asked for only of cards they were let add.
      takes: head => (g.role === 'edit' || g.until !== undefined) && !!head.full && g.asked.has(head.as[0]) && !getAsset(head.as[0]) && head.size <= Math.max(BIG_FILE, g.big.get(head.as[0]) ?? 0),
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
      link.say({ t: 'turn', taken: turns.list() } satisfies HostSays);
      show(Object.assign(g, { link }));
      on.changed();
    }, () => drop(g));
  }

  async function knocked(from: string, key: string, role: Guest['role'], note: Record<string, unknown>) {
    const who = str(note.who);
    if (!WHO.test(who)) return;
    const { hosting } = keys, known = keys.known.find(k => k.who === who), by = known?.by ?? await tagOf(hosting, who);
    if (over || hosting !== keys.hosting) return;
    const g: Guest = {
      who, by, name: cleanName(note.name) || 'Guest', tab: Number(note.tab) || 0, from, key, role, sent: new Set(), at: '', picked: [],
      big: new Map(), bigs: 0, gone: new AbortController(), asked: new Set(), given: new Set(), talk: purse(), trips: purse(),
    };
    if (note.v !== LIVE_VERSION) { tell(g, { t: 'old' }); return; }
    const before = guests.get(who), all = [...guests.values()];
    // One address is one person: whoever makes up more has a page of their own making.
    if (all.some(o => o !== before && o.from === from)) return;
    if (before && g.tab < before.tab) { tell(g, { t: 'twice' }); return; }
    if (before && g.tab > before.tab) { if (before.link) partWith(before, { t: 'twice' }); else tell(before, { t: 'twice' }); }
    // Asked about already: the same question stands, for where they knock from now.
    if (before?.asking && before.role === role) { Object.assign(before, { from, name: g.name, tab: g.tab }); tell(before, { t: 'wait' }); return; }
    if (before) drop(before);
    if (Math.max(refused.get(who) ?? 0, refused.get(from) ?? 0) >= REFUSALS) { tell(g, { t: 'no' }); return; }
    if (isFull() || all.filter(o => o.asking).length >= MOST_ASKED) { tell(g, { t: 'no', full: true }); return; }
    guests.set(who, g);
    // Let in to look is not let in to edit.
    if (known?.role && (known.set || known.role === 'edit' || role === 'look')) {
      if (known.set) g.role = known.role;
      letIn(g);
      return;
    }
    tell(g, { t: 'wait' });
    g.asking = new AbortController();
    const { signal } = g.asking;
    const yes = await on.ask(g.name, signal, role);
    g.asking = undefined;
    if (signal.aborted || over || guests.get(who) !== g) return;
    if (!yes) {
      for (const one of [who, g.from]) refused.set(one, (refused.get(one) ?? 0) + 1);
      tell(g, { t: 'no' });
      guests.delete(who);
      return;
    }
    if (known) { known.role = role; delete known.set; } else keys.known.push({ who, by, role });
    on.keep(keys);
    if (isFull()) { tell(g, { t: 'no', full: true }); guests.delete(who); return; }
    letIn(g);
  }
  /** Everybody there is room for is on the board, or on the way in. */
  const isFull = () => [...guests.values()].filter(g => g.link || g.pairing).length >= MAX_PEOPLE;

  /** Who a guest is on the new link: the same person, with the same cards. */
  function movedTo(g: Guest, who: string) {
    if (!g.moving || !WHO.test(who) || guests.has(who) || keys.known.some(k => k.who === who)) return;
    g.moving = undefined;
    guests.delete(g.who);
    g.who = who;
    guests.set(who, g);
    keys.known.push({ who, by: g.by, role: g.role });
    on.keep(keys);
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
          for (const role of ['look', 'edit'] as const) {
            // By the link they came by, which the owner may have given them another role than.
            const key = keys[role], note = g && g.key !== key ? null : await unseal(key, here, 'in', sealed);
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
    // After the cards they are on.
    bus.on('comments:moved', at => { if (at === here()) feed.now(); if (!held) tellIn(at, { t: 'comments', at, list: commentsIn(at) }); }),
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
    setTurns(null);
    turns.stop();
    texts?.stop();
    for (const off of offs) off();
    setApart(null);
    setAcross(null);
    setPeopleIn(null);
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
      texts?.changed();
    },
    /** There is no room for anybody who waits. */
    full: isFull,
    /** Let somebody on the board edit it, or only look. */
    setRole(id: string, role: 'edit' | 'look') {
      const g = inside().find(one => one.person.id === id);
      if (!g || g.role === role) return;
      g.role = g.person.role = role;
      g.until = role === 'look' ? Date.now() + LATE_MS : undefined;
      for (const k of keys.known) if (k.who === g.who) Object.assign(k, { role, set: true });
      on.keep(keys);
      g.link.say({ t: 'role', role } satisfies HostSays);
      everybody({ t: 'people', people: people() });
      on.changed();
      // Out of whatever they were writing in, once the last of it has come.
      if (role === 'look') setTimeout(() => { if (!over && g.person && !mayEdit(g)) { texts?.left(g.person.id); turns.left(g.by, true); } }, LATE_MS);
    },
    remove(id: string) {
      const g = inside().find(one => one.person.id === id);
      if (!g) return;
      // Their cards stay theirs, should they be let in again.
      for (const k of keys.known) if (k.who === g.who) { k.role = null; delete k.set; }
      on.keep(keys);
      partWith(g, { t: 'out' });
    },
    /** The links given out stop working. Whoever is on the board is told the new one and stays. */
    async newLink() {
      const fresh = newKeys();
      Object.assign(keys, fresh);
      on.keep(keys);
      for (const g of [...guests.values()]) if (!g.link) drop(g);
      door.close();
      room = await roomOf(keys.hosting);
      if (over) return;
      open();
      for (const g of inside()) {
        Object.assign(g, { key: keys[g.role], from: '', moving: true });
        g.link.say({ t: 'link', room, key: g.key } satisfies HostSays);
      }
    },
    stop,
  };
}
