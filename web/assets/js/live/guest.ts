// A guest's side: knock, wait to be let in, connect, and keep the copy of the
// board on screen the same as the owner's. What this guest does is on their own
// screen at once and goes to the owner with a number; until that is answered,
// nobody else's word about the same field is taken. A line that drops is knocked
// for again until the owner is back. No interface in here: see ui/live-guest.ts.

import { bus, board, childOf, enterBoard, historyState, leaveBoard, selection } from '../state.ts';
import { setApart } from '../history.ts';
import { boardPath, childDoc, putChild, putTop, subtreeOf } from '../board-tree.ts';
import type { Delta } from '../timeline.ts';
import { cardlessHashes, isRecord, itemHashes, str } from '../util.ts';
import { putAsset } from '../storage/assets.ts';
import { seal, unseal } from './crypt.ts';
import { here, startFeed } from './feed.ts';
import type { Feed } from './feed.ts';
import { landGlides } from './glide.ts';
import { layAgain, layBoard, layBoards } from './lay.ts';
import { connect } from './link.ts';
import type { Link, Pairing } from './link.ts';
import { openDoor } from './meet.ts';
import type { Door } from './meet.ts';
import { LIVE_VERSION, parse, readPeople, readPointer } from './protocol.ts';
import type { GuestSays, Note, Person, Pointer, Role } from './protocol.ts';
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
  | 'refused' | 'old' | 'removed';

export type GuestEvents = {
  state(state: GuestState): void,
  /** The whole board is on screen; `first` until somebody has seen it. */
  board(first: boolean): void,
  people(people: Person[], you: string): void,
  /** What the link lets this guest do, and what their cards are tagged with. */
  role(role: Role, by: string): void,
  /** The owner took none of a change, or not all of it. */
  refused(): void,
  pointer(at: Pointer): void,
  picked(who: string, ids: string[]): void,
  /** Fonts or wallpaper arrived, which no card would repaint. */
  worn(): void,
};

const KNOCK_AGAIN_MS = 8000;

export function joinBoard(room: string, key: string, who: string, name: string, on: GuestEvents) {
  let door: Door | null = null, pairing: Pairing | null = null, link: Link | null = null;
  let over = false, seen = false, failures = 0, knocking = 0, you = '', role: Role = 'look';
  let feed: Feed | null = null;

  // What this guest did that the owner has not answered yet, by its number.
  const pending = new Map<number, string[]>();
  let n = 0, label = '';
  const keep = () => new Set([...pending.values()].flat());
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
  const follow = () => {
    feed ??= startFeed({
      edit(at, delta) {
        if (role !== 'edit') return;
        bear(delta);
        pending.set(++n, keysOf(delta));
        say({ t: 'edit', n, at, delta, ...(label ? { label } : null) });
        label = '';
      },
      look(at, doc) {
        if (role !== 'edit') return;
        pending.set(++n, ['look']);
        say({ t: 'look', n, at, doc });
      },
      boards() { /* the owner tells of those */ },
    });
    feed.resume();
  };
  /** Boards still to go into, one after another, after the line was down. */
  let back: string[] = [];
  /** A board of the file is here whole: go to it, up or down. */
  const arrive = (to: string, doc: Record<string, unknown>) => {
    feed?.pause();
    landGlides();
    const path = boardPath(), faces = isRecord(doc.boards) ? doc.boards : {};
    for (const id of Object.keys(faces)) known.add(id);
    if (fresh || (!to && !path.length)) {
      back = fresh ? path : [];
      fresh = false;
      pending.clear();
      layBoard(doc);
    } else {
      if (to) putChild(to, doc); else putTop(doc);
      layBoards(faces);
      if (!to || path.includes(to)) while (here() !== to && leaveBoard());
      else enterBoard(to);
    }
    follow();
    const first = !seen;
    seen = true;
    on.board(first);
    set('in');
    const next = back.shift();
    if (next && childDoc(next)) say({ t: 'at', to: next }); else back = [];
  };
  let fresh = true;

  const set = (state: GuestState) => { if (!over) on.state(state); };
  const finish = (state: GuestState) => { set(state); stop(); };
  /** In turn, as on the owner's side. */
  let telling = Promise.resolve();
  const tell = (note: Note) => { telling = telling.then(async () => door?.send(await seal(key, room, 'in', note))); };
  const knock = () => {
    clearTimeout(knocking);
    tell({ t: 'knock', v: LIVE_VERSION, who, name });
    // A note can fall between two connections of the owner's; the same knock twice is one.
    knocking = window.setTimeout(() => { if (!pairing && !link && !waiting) knock(); }, KNOCK_AGAIN_MS);
  };
  let waiting = false;

  const lost = (state: GuestState) => {
    link = null; pairing = null; waiting = false;
    if (over) return;
    set(state);
    enter();
  };

  function pair() {
    pairing?.stop();
    pairing = connect(false, tell, { heard, pointed(text) { const at = readPointer(text); if (at) on.pointer(at); }, file: took, lost: () => lost('lost') },
      made => {
        link = made;
        fresh = true;
        failures = 0;
        clearTimeout(knocking);
        door?.close();
        door = null;
      },
      () => {
        pairing = null;
        failures += 1;
        if (failures > 1 && !seen) { finish('blocked'); return; }
        waiting = false;
        knock();
      });
  }

  let turn = Promise.resolve();
  function enter() {
    door?.close();
    door = openDoor(room, null, {
      open(there) {
        if (link) return;
        waiting = false;
        if (there) knock(); else { clearTimeout(knocking); if (!seen) set('away'); }
      },
      note(sealed) {
        turn = turn.then(async () => {
          const note = await unseal(key, room, 'out', sealed);
          if (!note || over || link) return;
          if (note.t === 'wait') { waiting = true; set(seen ? 'lost' : 'asked'); }
          else if (note.t === 'no') finish('refused');
          else if (note.t === 'old') finish('old');
          else if (note.t === 'come') { if (!seen) set('coming'); pair(); }
          else pairing?.take(note);
        });
      },
      shut() { finish('blocked'); },
    });
  }

  function heard(text: string) {
    const said = parse(text);
    if (!said || over) return;
    switch (said.t) {
      case 'hi':
        you = str(said.you);
        role = said.role === 'edit' ? 'edit' : 'look';
        if (role === 'edit') setApart(layAgain, landGlides);
        on.role(role, str(said.by));
        on.people(readPeople(said.people), you);
        break;
      case 'people': on.people(readPeople(said.people), you); break;
      case 'board': if (isRecord(said.doc)) arrive(str(said.at), said.doc); break;
      // One for the board just left is not missed: it is sent whole on the way back.
      case 'edit': if (said.at === here() && isRecord(said.delta)) feed?.lay(said.delta, keep()); break;
      case 'ack': {
        for (const one of pending.keys()) if (one <= Number(said.n)) pending.delete(one);
        if (isRecord(said.fix)) feed?.lay(said.fix, keep());
        if (said.no) on.refused();
        break;
      }
      case 'look': if (said.at === here() && !keep().has('look')) feed?.layLook(said.doc); break;
      case 'boards':
        if (isRecord(said.docs)) for (const id of Object.keys(said.docs)) known.add(id);
        if (said.at === here()) layBoards(said.docs);
        break;
      case 'picked': if (typeof said.who === 'string' && Array.isArray(said.ids)) on.picked(said.who, said.ids.filter((id): id is string => typeof id === 'string')); break;
      case 'out': finish('removed'); break;
      case 'end': { const was = link; was?.close(); lost('ended'); break; }
      default: break;
    }
  }

  /** Files as they land, told to their cards a handful at a time. */
  const landed = new Set<string>();
  let landing = 0;
  function took(head: { as: string[], mime: string, ext: string, name: string }, blob: Blob) {
    for (const hash of head.as) { putAsset(hash, blob, { mime: head.mime, ext: head.ext, name: head.name }); landed.add(hash); }
    landing ||= window.setTimeout(() => {
      landing = 0;
      const fresh = new Set(landed);
      landed.clear();
      for (const it of [...board.items]) if (itemHashes(it).some(hash => fresh.has(hash))) bus.emit('item', it.id);
      if (cardlessHashes(board).some(hash => fresh.has(hash))) on.worn();
    }, 60);
  }

  const offs = [
    bus.on('selection', () => say({ t: 'picked', ids: [...selection] })),
    // What a change is called, said with the last of it.
    bus.on('history', () => { label = historyState().undo ?? ''; }),
  ];

  function stop() {
    if (over) return;
    feed?.now();
    over = true;
    feed?.stop();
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
    /** Into another board of the file, or out: it is on screen once it has come. */
    go(to: string) { if (link && to !== here()) { feed?.now(); say({ t: 'at', to }); } },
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
