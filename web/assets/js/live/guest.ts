// A guest's side: knock, wait to be let in, connect, and keep the copy of the
// board on screen the same as the owner's. A line that drops is knocked for again
// until the owner is back. No interface in here: ui/live-guest.ts paints it.

import { bus, board } from '../state.ts';
import { cardlessHashes, itemHashes } from '../util.ts';
import { putAsset } from '../storage/assets.ts';
import { seal, unseal } from './crypt.ts';
import { holdGlides, letGlide } from './glide.ts';
import { layBoard, layBoards, layEdit, layLook } from './lay.ts';
import { connect } from './link.ts';
import type { Link, Pairing } from './link.ts';
import { openDoor } from './meet.ts';
import type { Door } from './meet.ts';
import { LIVE_VERSION, parse, readPeople, readPointer } from './protocol.ts';
import type { GuestSays, Note, Person, Pointer } from './protocol.ts';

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
  pointer(at: Pointer): void,
  picked(who: string, ids: string[]): void,
  /** Fonts or wallpaper arrived, which no card would repaint. */
  worn(): void,
};

const KNOCK_AGAIN_MS = 8000;

export function joinBoard(room: string, key: string, who: string, name: string, on: GuestEvents) {
  let door: Door | null = null, pairing: Pairing | null = null, link: Link | null = null;
  let over = false, seen = false, failures = 0, knocking = 0, you = '';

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
      case 'hi': you = typeof said.you === 'string' ? said.you : ''; on.people(readPeople(said.people), you); break;
      case 'people': on.people(readPeople(said.people), you); break;
      case 'board': {
        holdGlides();
        letGlide(new Map(), new Map());
        layBoard(said.doc);
        const first = !seen;
        seen = true;
        on.board(first);
        set('in');
        break;
      }
      case 'edit': {
        const at = holdGlides();
        letGlide(at, layEdit(said.delta));
        break;
      }
      case 'look': layLook(said.doc); break;
      case 'boards': layBoards(said.docs); break;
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

  function stop() {
    if (over) return;
    over = true;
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
    stop,
  };
}

/** The room and key a join link's fragment names, or null. */
export function readJoin(hash: string): { room: string, key: string } | null {
  const m = /^#join=([0-9a-f]{32})\.([\w-]{22})$/.exec(hash);
  return m ? { room: m[1], key: m[2] } : null;
}
