// A guest's side: knock, wait to be let in, connect, and keep the copy of the
// board on screen the same as the owner's. What this guest does is on their own
// screen at once and goes to the owner with a number; until that is answered,
// nobody else's word about the same field is taken. A line that drops is knocked
// for again until the owner is back. No interface in here: see ui/live-guest.ts.

import { normalizeComments, normalizeThread } from '../comment-model.ts';
import type { CommentOp, Said } from '../comment-model.ts';
import { layThread } from '../comments.ts';
import { bus, board, byId, childOf, enterBoard, historyState, leaveBoard, selection } from '../state.ts';
import { setApart } from '../history.ts';
import { setPeopleIn } from '../trash.ts';
import { boardPath, childDoc, putChild, putTop, subtreeOf } from '../board-tree.ts';
import type { Delta } from '../timeline.ts';
import { cardlessHashes, isRecord, itemHashes, str } from '../util.ts';
import { getAsset, holding, putAsset, putWhole, settled } from '../storage/assets.ts';
import { seal, unseal } from './crypt.ts';
import { isItself, itself } from './files.ts';
import { here, startFeed } from './feed.ts';
import type { Feed } from './feed.ts';
import { landGlides } from './glide.ts';
import { setTextShare, setTurns } from '../canvas/shared-text.ts';
import { startTexts } from './texts.ts';
import type { Texts } from './texts.ts';
import { askTurns } from './turns.ts';
import { loadYjs } from './yjs.ts';
import { layAgain, layBoard, layBoards, layEdit, seeLive } from './lay.ts';
import { arrival, startLeft } from './left.ts';
import type { Unseen } from './left.ts';
import { connect } from './link.ts';
import type { Link, Pairing } from './link.ts';
import { openDoor } from './meet.ts';
import type { Door } from './meet.ts';
import { BIG_FILE, LIVE_VERSION, parse, readLines, readPeople, readPointer } from './protocol.ts';
import type { FileHead, GuestSays, Line, Note, Person, Pointer, Role } from './protocol.ts';
import { changesOf, keysOf, parsed } from './patch.ts';

/** `out` and the last three are the end of it; the others change into each other. */
export type GuestState =
  /** Knocking: the owner is not hosting now, has been asked, or has said yes. */
  | 'away' | 'asked' | 'coming'
  | 'in'
  /** Was in, and the line dropped, or the owner stopped. */
  | 'lost' | 'ended'
  /** Two connections in a row did not open. */
  | 'blocked'
  /** `full`: there is no room now. `twice`: a newer page of this guest's has the board. */
  | 'refused' | 'full' | 'old' | 'removed' | 'twice';

export type GuestEvents = {
  state(state: GuestState): void,
  /** The whole board is on screen; `first` until somebody has seen it. */
  board(first: boolean): void,
  people(people: Person[], you: string): void,
  /** What this guest may do, and what their cards are tagged with. Again when the owner changes it:
   *  answered once whatever was being written is put down. */
  role(role: Role, by: string): void | Promise<void>,
  /** The owner made a new link, and this is theirs of it: answers who they are there. */
  link(room: string, key: string): Promise<string>,
  /** The owner took none of a change, or not all of it. */
  refused(): void,
  /** A big file waits for the owner; then what they said. */
  big(file: string, said: 'asked' | 'yes' | 'no'): void,
  /** The chat: these lines are new, or are as the owner has them. */
  chat(lines: Line[]): void,
  pointer(at: Pointer): void,
  picked(who: string, ids: string[]): void,
  /** Fonts or wallpaper arrived, which no card would repaint. */
  worn(): void,
};

const KNOCK_AGAIN_MS = 8000;

/** A card's text, for its files. */
const cardOf = (text: string | null) => {
  const card = parsed(text), { asset, meta } = card ?? {};
  return { asset: isRecord(asset) ? { hash: str(asset.hash) } : null, meta: isRecord(meta) ? meta : null };
};

export function joinBoard(room: string, key: string, who: string, name: string, on: GuestEvents) {
  let door: Door | null = null, pairing: Pairing | null = null, link: Link | null = null;
  let over = false, seen = false, failures = 0, knocking = 0, you = '', role: Role = 'look', tag = '';
  let feed: Feed | null = null;
  /** This page among this guest's own: the newest has the board. */
  const tab = Date.now() + Math.random();

  // What this guest did that the owner has not answered yet, by its number.
  const pending = new Map<number, { keys: string[], at?: string, delta?: Delta }>(), left = startLeft();
  let n = 0, label = '';
  const keep = () => new Set([...pending.values()].flatMap(p => p.keys));
  const say = (said: GuestSays) => link?.say(said);
  /** Boards inside that the owner has, or has been sent. */
  const known = new Set<string>();
  /** A board made here goes before the card that opens it. */
  const bear = (delta: Delta) => {
    const made = changesOf(delta, 'items').flatMap(([, , to]) => {
      const card = parsed(to), id = card ? childOf(card) : null;
      return card && id && !known.has(id) && !childDoc(id)?.stub ? [card] : [];
    });
    for (const [id, doc] of Object.entries(subtreeOf(made))) if (!known.has(id) && !doc.stub) { known.add(id); say({ t: 'child', id, doc }); }
  };
  // Cards with a big file nobody else sees yet, by their id, and the files allowed.
  const waiting = new Map<string, Unseen & { hash: string }>(), allowed = new Set<string>();
  const bigOf = (text: string | null) => itemHashes(cardOf(text)).find(hash => (getAsset(hash)?.size ?? 0) > BIG_FILE && !allowed.has(hash));
  /** What of a change may be said now: a card with a big file is kept back whole. */
  const sayable = (at: string, delta: Delta): Delta | null => {
    for (const [id, from, to] of changesOf(delta, 'items')) {
      const hash = from === null || waiting.has(id) ? bigOf(to) : undefined;
      if (!hash || !to) { if (!to) waiting.delete(id); continue; }
      const asked = [...waiting.values()].some(w => w.hash === hash), a = getAsset(hash)!;
      waiting.set(id, { hash, at, items: to, desktop: waiting.get(id)?.desktop ?? null });
      if (asked) continue;
      say({ t: 'big', hash, name: a.name, size: a.size });
      on.big(a.name, 'asked');
    }
    if (!waiting.size) return delta;
    const out: Delta = { ...delta };
    for (const section of ['items', 'desktop'] as const) {
      const part = delta[section];
      if (!part) continue;
      // As it is now, for when the owner has said yes.
      for (const [id, , to] of changesOf(delta, section)) { const w = waiting.get(id); if (w && to) w[section] = to; }
      const changed = Object.fromEntries(Object.entries(part.changed).filter(([id]) => !waiting.has(id)));
      if (Object.keys(changed).length) out[section] = { ...part, changed }; else delete out[section];
    }
    return Object.keys(out).length ? out : null;
  };
  const answered = (hash: string, yes: boolean) => {
    feed?.now();
    const cards = [...waiting].filter(([, w]) => w.hash === hash), name = getAsset(hash)?.name ?? '';
    for (const [id] of cards) waiting.delete(id);
    if (yes) {
      allowed.add(hash);
      // On whichever board each is, which this guest may have left since.
      for (const [id, card] of cards) tellEdit(card.at, arrival(id, card));
    } else {
      const live = cards.map(([id]) => id).filter(id => seeLive('items', id));
      feed?.lay({ items: { changed: Object.fromEntries(live.map((id): [string, [string | null, null]] => [id, [seeLive('items', id), null]])) } });
    }
    on.big(name, yes ? 'yes' : 'no');
  };

  const tellEdit = (at: string, all: Delta) => {
    const delta = sayable(at, all);
    if (!delta) return;
    bear(delta);
    pending.set(++n, { keys: keysOf(delta), at, delta });
    say({ t: 'edit', n, at, delta, ...(label ? { label } : null) });
    label = '';
  };
  // Messages of this guest's that the owner has not answered, by their id.
  const unheard = new Map<string, { at: string, op: CommentOp, thread: string, said: Said }>();
  // Texts open together. Nothing of one is written on its card from here.
  let texts: Texts | null = null, everyone: Person[] = [];
  setPeopleIn(card => everyone.some(p => p.at !== '' && p.at === childOf(card)));
  loadYjs().then(Y => {
    if (over) return;
    texts = startTexts(Y, { say, people: () => everyone, me: () => you });
    setTextShare((id, kind, now, ev) => {
      if (!link || role !== 'edit') return null;
      // Its card first, if it was only just made.
      feed?.now();
      return texts!.open(here(), id, kind, now, ev);
    });
  }).catch(err => console.warn('[mbrd] typing together is off, as its library did not load:', err));
  const turns = askTurns(said => {
    if (!link) return false;
    // What was written goes before the word that it is done.
    feed?.now();
    say(said);
    return true;
  });
  setTurns((id, large, gone) => {
    const asked = turns.ask(here(), id, large, gone);
    return asked && asked.then(turn => {
      // A large file is sent only to who asks for it, and there may be a newer one since.
      const hash = byId(id)?.asset?.hash;
      if (turn?.by === null && hash) void need([hash]);
      return turn;
    });
  });
  const follow = () => {
    feed ??= startFeed({
      edit(at, delta) {
        if (role === 'edit') tellEdit(at, delta);
      },
      look(at, doc) {
        if (role !== 'edit') return;
        pending.set(++n, { keys: ['look'] });
        say({ t: 'look', n, at, doc });
      },
      boards() { /* the owner tells of those */ },
    });
    feed.resume();
  };
  /** Boards still to go into, one after another, after the line was down. */
  let back: string[] = [];
  /** The line is back, and the owner's board comes in place of this one: what they have
   *  not answered is laid on it after (settleIn()), and big files are asked about again. */
  const keepBack = () => {
    for (const { at, delta } of pending.values()) if (at !== undefined && delta) left.keep(at, delta);
    for (const [id, card] of waiting) left.keep(card.at, arrival(id, card));
    left.keepHeld();
    pending.clear();
    waiting.clear();
    allowed.clear();
    known.clear();
  };
  /** The board that has come is on screen, and is followed from here. */
  const settleIn = (anew: boolean) => {
    // Cards still waiting for the owner's yes, which their copy has not got.
    for (const [id, card] of waiting) if (card.at === here() && !seeLive('items', id)) layEdit(arrival(id, card));
    follow();
    if (role === 'edit') left.replay();
    if (!anew) return;
    feed?.now();
    for (const { at, op } of unheard.values()) say({ t: 'comment', at, op });
  };
  /** A board of the file is here whole: go to it, up or down. */
  const arrive = (to: string, doc: Record<string, unknown>) => {
    const anew = fresh;
    if (!fresh) feed?.now();
    feed?.pause();
    landGlides();
    if (fresh) keepBack();
    const path = boardPath(), faces = isRecord(doc.boards) ? doc.boards : {};
    for (const id of Object.keys(faces)) known.add(id);
    // The line is back, and somebody writes: the board changes under them, and is not loaded again.
    if (fresh && seen && feed && (staying || texts?.busy() || turns.busy())) {
      if (to !== here() && !staying) {
        staying = true;
        putTop(doc);
        say({ t: 'at', to: here() });
        return;
      }
      staying = false;
      if (to === here()) {
        fresh = false;
        feed.layOver(doc);
        layBoards(faces);
        texts?.again();
        turns.again();
        settleIn(anew);
        on.board(false);
        set('in');
        return;
      }
      // That board is gone.
      while (leaveBoard());
    }
    if (fresh || (!to && !path.length)) {
      back = fresh ? path : [];
      fresh = false;
      pending.clear();
      layBoard(doc);
      texts?.again();
      turns.again();
    } else {
      if (to) putChild(to, doc); else putTop(doc);
      layBoards(faces);
      if (!to || path.includes(to)) while (here() !== to && leaveBoard());
      else enterBoard(to);
    }
    settleIn(anew);
    const first = !seen;
    seen = true;
    on.board(first);
    set('in');
    const next = back.shift();
    if (next && childDoc(next)) say({ t: 'at', to: next }); else back = [];
  };
  let fresh = true, staying = false, going = 0;

  const set = (state: GuestState) => { if (!over) on.state(state); };
  const finish = (state: GuestState) => { set(state); stop(); };
  /** In turn, as on the owner's side. */
  let telling = Promise.resolve();
  const tell = (note: Note) => { telling = telling.then(async () => door?.send(await seal(key, room, 'in', note))); };
  const knock = () => {
    clearTimeout(knocking);
    tell({ t: 'knock', v: LIVE_VERSION, who, name, tab });
    // A note can fall between two connections of the owner's; the same knock twice is one.
    knocking = window.setTimeout(() => { if (!pairing && !link && !knocked) knock(); }, KNOCK_AGAIN_MS);
  };
  let knocked = false;

  const lost = (state: GuestState) => {
    link = null; pairing = null; knocked = false;
    for (const hash of [...wanted.keys()]) settle(hash, false);
    for (const go of copied.splice(0)) go(null);
    if (over) return;
    texts?.down();
    turns.down();
    set(state);
    enter();
  };

  function pair() {
    pairing?.stop();
    pairing = connect(false, tell, { heard, pointed(text) { const at = readPointer(text); if (at) on.pointer(at); }, file: (head, blob) => { void took(head, blob); }, lost: () => lost('lost') },
      made => {
        link = made;
        fresh = true;
        staying = false;
        failures = 0;
        clearTimeout(knocking);
        door?.close();
        door = null;
      },
      () => {
        pairing = null;
        failures += 1;
        if (failures > 1 && !seen) { finish('blocked'); return; }
        knocked = false;
        knock();
      });
  }

  let turn = Promise.resolve();
  function enter() {
    door?.close();
    door = openDoor(room, null, {
      open(there) {
        if (link) return;
        knocked = false;
        if (there) knock(); else { clearTimeout(knocking); if (!seen) set('away'); }
      },
      note(sealed) {
        turn = turn.then(async () => {
          const note = await unseal(key, room, 'out', sealed);
          if (!note || over || link) return;
          if (note.t === 'wait') { knocked = true; set(seen ? 'lost' : 'asked'); }
          else if (note.t === 'no') finish(note.full === true ? 'full' : 'refused');
          else if (note.t === 'twice') finish('twice');
          else if (note.t === 'old') finish('old');
          else if (note.t === 'come') { if (!seen) set('coming'); pair(); }
          else pairing?.take(note);
        });
      },
      shut() { finish('blocked'); },
    });
  }

  let told = 0;
  function become(next: unknown) {
    const now = next === 'edit' ? 'edit' : 'look', turn = ++told;
    if (now === 'edit') { role = now; setApart(layAgain, landGlides); }
    const down = on.role(now, tag);
    if (now === 'edit') return;
    // What was being written goes first, while the owner still takes it.
    const done = () => { if (turn === told) { feed?.now(); role = now; } };
    if (down) void down.finally(done); else done();
  }

  function heard(text: string) {
    const said = parse(text);
    if (!said || over) return;
    switch (said.t) {
      case 'hi':
        you = str(said.you);
        tag = str(said.by);
        become(said.role);
        on.people(everyone = readPeople(said.people), you);
        break;
      case 'role': become(said.role); break;
      case 'people': on.people(everyone = readPeople(said.people), you); break;
      case 'text': texts?.heard(said); break;
      case 'turn': turns.heard(said); break;
      case 'board': if (isRecord(said.doc)) arrive(str(said.at), said.doc); break;
      // One for the board just left is not missed: it is sent whole on the way back.
      case 'edit': if (said.at === here() && isRecord(said.delta)) feed?.lay(said.delta, keep); break;
      case 'ack': {
        for (const one of pending.keys()) if (one <= Number(said.n)) pending.delete(one);
        // One for a board left since comes whole on the way back.
        if (said.at === here() && isRecord(said.fix)) feed?.lay(said.fix, keep);
        if (said.no) on.refused();
        break;
      }
      case 'look': if (said.at === here() && !keep().has('look')) feed?.layLook(said.doc); break;
      case 'boards':
        if (isRecord(said.docs)) for (const id of Object.keys(said.docs)) known.add(id);
        if (said.at === here()) layBoards(said.docs);
        break;
      case 'picked': if (typeof said.who === 'string' && Array.isArray(said.ids)) on.picked(said.who, said.ids.filter((id): id is string => typeof id === 'string')); break;
      case 'want':
        for (const hash of Array.isArray(said.hashes) ? said.hashes.map(str) : []) { const p = itself(hash); if (p) link?.file(p.head, p.blob); }
        break;
      case 'none': settle(str(said.hash), false); break;
      case 'big': answered(str(said.hash), said.yes === true); break;
      case 'copy': { const got = copied.splice(0); for (const go of got) go(isRecord(said.doc) ? said.doc : null); break; }
      case 'comment': {
        if (typeof said.of === 'string') unheard.delete(said.of);
        if (said.at !== here()) break;
        const id = str(said.id), now = normalizeThread(said.now);
        const mine = [...unheard.values()].filter(u => u.thread === id && !now?.said.some(s => s.id === u.said.id)).map(u => u.said);
        layThread(id, now && mine.length ? { ...now, said: [...now.said, ...mine] } : now);
        break;
      }
      case 'comments':
        if (said.at === here()) { board.comments = normalizeComments(said.list, new Set([...board.items, ...board.trash.map(t => t.item)].map(it => it.id))); bus.emit('comments'); }
        break;
      case 'chat': on.chat(readLines(said.lines)); break;
      case 'link': {
        const next = readJoin(`#join=${str(said.room)}.${str(said.key)}`);
        if (next) void on.link(next.room, next.key).then(mine => { ({ room, key } = next); who = mine; say({ t: 'me', who }); });
        break;
      }
      case 'out': finish('removed'); break;
      case 'twice': finish('twice'); break;
      case 'end': { const was = link; was?.close(); lost('ended'); break; }
      default: break;
    }
  }

  /** Files as they land, told to their cards a handful at a time. */
  const landed = new Set<string>();
  /** Those of which only a smaller copy is here, and who waits for one itself. */
  const small = new Set<string>(), wanted = new Map<string, ((came: boolean) => void)[]>();
  const settle = (hash: string, came: boolean) => { const all = wanted.get(hash) ?? []; wanted.delete(hash); for (const go of all) go(came); };
  let landing = 0;
  async function took(head: FileHead, blob: Blob) {
    const meta = { mime: head.mime, ext: head.ext, name: head.name };
    if (head.full) {
      const [hash] = head.as;
      if (!(await isItself(head, blob))) { settle(hash, false); return; }
      putWhole(hash, blob, meta);
      small.delete(hash);
      settle(hash, true);
      landed.add(hash);
    } else {
      for (const hash of head.as) {
        if (head.as.length > 1 && !getAsset(hash)) small.add(hash);
        putAsset(hash, blob, meta);
        landed.add(hash);
      }
    }
    landing ||= window.setTimeout(() => {
      landing = 0;
      const fresh = new Set(landed);
      landed.clear();
      for (const it of [...board.items]) if (itemHashes(it).some(hash => fresh.has(hash))) bus.emit('item', it.id);
      if (cardlessHashes(board).some(hash => fresh.has(hash))) on.worn();
    }, 60);
  }

  /** Files themselves, asked of the owner. Answers how many did not come. */
  async function need(hashes: Iterable<string>, each: () => void = () => {}): Promise<number> {
    const ask = [...new Set(hashes)].filter(hash => /^[0-9a-f]{64}$/.test(hash) && !(getAsset(hash) && !small.has(hash)));
    if (!ask.length) return 0;
    if (!link) return ask.length;
    const fresh = ask.filter(hash => !wanted.has(hash));
    const all = ask.map(hash => new Promise<boolean>(done => {
      const list = wanted.get(hash) ?? [];
      list.push(came => { each(); done(came); });
      wanted.set(hash, list);
    }));
    if (fresh.length) say({ t: 'want', hashes: fresh });
    return (await Promise.all(all)).filter(came => !came).length;
  }

  const copied: ((doc: Record<string, unknown> | null) => void)[] = [];
  const offs = [
    bus.on('selection', () => say({ t: 'picked', ids: [...selection] })),
    bus.on('commented', (op: CommentOp) => {
      if ('said' in op && typeof op.said !== 'string') {
        const { id } = op.said, now = board.comments.find(t => t.id === op.id)?.said.find(s => s.id === id);
        if (now) unheard.set(id, { at: here(), op, thread: op.id, said: now });
      }
      say({ t: 'comment', at: here(), op });
    }),
    // What a change is called, said with the last of it.
    bus.on('history', () => { label = historyState().undo ?? ''; }),
  ];

  function stop() {
    if (over) return;
    feed?.now();
    over = true;
    feed?.stop();
    setPeopleIn(null);
    setTextShare(null);
    setTurns(null);
    turns.down();
    texts?.stop();
    for (const off of offs) off();
    clearTimeout(knocking);
    clearTimeout(landing);
    pairing?.stop();
    link?.say({ t: 'bye' } satisfies GuestSays);
    link?.close(true);
    door?.close();
  }

  enter();
  return {
    point(x: number, y: number, touch: boolean, shown: boolean) { link?.point(JSON.stringify({ x, y, touch, on: shown })); },
    /** Whether the owner hears it now. */
    chat(id: string, text: string): boolean { say({ t: 'chat', id, text }); return !!link; },
    /** Into another board of the file, or out: it is on screen once it has come. */
    async go(to: string) {
      const mine = ++going;
      // Photos still being read are told of only from their own board.
      if (holding()) await settled();
      if (link && going === mine && to !== here()) { feed?.now(); say({ t: 'at', to }); }
    },
    /** Whether a file itself is here, and not only a smaller copy of it. */
    has: (hash: string) => !!getAsset(hash) && !small.has(hash),
    need,
    /** The whole board for a copy of one's own, or null when the line is down. */
    copy: () => new Promise<Record<string, unknown> | null>(done => { if (link) { copied.push(done); say({ t: 'copy' }); } else done(null); }),
    /** Cards into another board ('..' is the one above), which the owner does: that one is not here. */
    into(ids: string[], to: string, card?: Record<string, unknown>) { feed?.now(); say({ t: 'into', at: here(), ids, to, card }); },
    stop,
  };
}

/** The room and key a join link's fragment names, or null. */
export function readJoin(hash: string): { room: string, key: string } | null {
  const m = /^#join=([0-9a-f]{32})\.([\w-]{22})$/.exec(hash);
  return m ? { room: m[1], key: m[2] } : null;
}
