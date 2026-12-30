// What happens on the board on screen, for everybody else on it: all of it once
// for somebody arriving, then each change as a Delta (timeline.ts). The owner and
// the guests all run one. Other people's changes come in through lay(), so that
// none is taken for this person's own and said again.

import {
  board, boardPath, bus, byId, childFace, childOf, isTv,
} from '../state.ts';
import { normalizeBoard, serializeLevel } from '../board-schema.ts';
import { completeLayout } from '../layout.ts';
import { diff, othersDid, othersDone, placeless, placeOf, snapshot, snapshotOf } from '../timeline.ts';
import type { Delta, Snap } from '../timeline.ts';
import type { Item } from '../board-model.ts';
import type { BoardDoc } from '../board-tree.ts';
import { heldPreview } from '../storage/assets.ts';
import { headed, holdGlides, landGlides, letGlide } from './glide.ts';
import { layEdit, layLook, seeLive } from './lay.ts';
import { changesOf } from './patch.ts';

/** Between two sends while something is moving. */
const EVERY_MS = 33;
/** Between two looks at the whole board, which cost a frame on a big one. */
const WHOLE_EVERY_MS = 120;
/** After the last change, for whatever was changed without saying which card. */
const SETTLE_MS = 400;

/** The board on screen, as people on the board call it: '' is the top one. */
export const here = () => boardPath().pop() ?? '';

/** The hints of an empty board are seen too, but in the Feed they have no place on the canvas. */
const isHint = (it: Item) => it.type === 'ghost' && board.layoutMode === 'desktop';
/** Nor is a card whose file is still being read: its id is not known yet. */
const unseen = (it: Item) => isTv(it) || (it.type === 'ghost' && !isHint(it)) || heldPreview(it.asset?.hash) !== null;

/** A card's place, and for one on its way where it is going. */
const place = (it: Item) => JSON.stringify(placeOf({ ...it, ...headed(it) }));
const linesText = (known: Record<string, unknown>, bin: Record<string, unknown>) =>
  JSON.stringify(board.connections.filter(ends => [ends[0], ends[1]].every(id => id in known || id in bin)));

/** The board as the others know it: cards, their places on the canvas, the bin, the title and the lines. */
function shown(): Snap {
  if (board.layoutMode === 'mobile' && board.layouts.desktop.length < board.items.length) completeLayout('desktop');
  const all = snapshot();
  const items: Snap['items'] = {}, desktop: Snap['desktop'] = {};
  const itemOrder = all.itemOrder.filter(id => !unseen(byId(id)!));
  for (const id of itemOrder) {
    items[id] = all.items[id];
    const it = byId(id)!;
    if (all.desktop[id]) desktop[id] = headed(it) ? place(it) : all.desktop[id];
  }
  return {
    items, itemOrder, desktop, mobile: {}, trash: all.trash, trashOrder: all.trashOrder,
    rest: { title: all.rest.title, connections: linesText(items, all.trash) },
  };
}

/** Everything of a board but its cards. */
export function lookOf(doc: BoardDoc): Record<string, unknown> {
  const { items: _i, trash: _t, timeline: _l, view: _v, connections: _c, title: _n, tour: _o, audioOrder: _a, boards: _b, thumb: _h, comments: _k, layouts, ...look } = doc;
  // SAFETY: a board's own document, whose layouts normalizeBoard() makes.
  const both = layouts as Record<'desktop' | 'mobile', Record<string, unknown>> | undefined;
  const { items: _d, ...desktop } = both?.desktop ?? {}, { items: _m, ...mobile } = both?.mobile ?? {};
  return { ...look, layouts: { desktop, mobile } };
}

/** Its cheap twin for the board on screen: changes whenever lookOf() does. */
const lookKey = () => JSON.stringify([
  board.sharedAppearance, board.settings, board.layoutSettings.mobile, board.arrangement, board.mobileHeader, board.titleHidden,
  board.mediaFit, board.paletteSources, board.wallpaper, board.hadMusic, board.ownLook,
]);

/** What the cards of the boards inside show of them, and nothing else that is in one. */
export function facesOf(items: readonly { type?: unknown, meta?: unknown, name?: unknown }[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const it of items) {
    const id = childOf(it), face = id ? childFace(id) : null;
    if (id && face) out[id] = { stub: true, title: it.name, thumb: face.thumb, items: Array.from({ length: face.count }, (_, n) => ({ id: `n${n}`, type: 'note' })) };
  }
  return out;
}

/** The hints on screen, which a file leaves out. */
export const hintsHere = () => board.items.filter(isHint);

export type FeedEvents = {
  edit(at: string, delta: Delta): void,
  look(at: string, doc: Record<string, unknown>): void,
  boards(at: string, docs: Record<string, unknown>): void,
};

export type Feed = ReturnType<typeof startFeed>;

/** Follow the board on screen until stopped. `now()` says what is waiting at once. */
export function startFeed(say: FeedEvents) {
  let at = here(), held = shown(), look = lookKey(), faces = JSON.stringify(facesOf(board.items));
  let timer = 0, settle = 0, whole = false, wholeAt = 0, paused = false, laying = false;
  const touched = new Set<string>();

  /** The cards named alone: a drag must not cost anybody a look at every card. */
  const some = (): Delta | null => {
    const out: Delta = {};
    for (const id of touched) {
      const it = byId(id);
      if (!it || unseen(it) || held.items[id] === undefined) { whole ||= !!it && !unseen(it); continue; }
      const face = JSON.stringify(placeless(it));
      if (face !== held.items[id]) { (out.items ??= { changed: {} }).changed[id] = [held.items[id], face]; held.items[id] = face; }
      if (board.layoutMode !== 'desktop') continue;
      const now = place(it);
      if (now !== held.desktop[id]) { (out.desktop ??= { changed: {} }).changed[id] = [held.desktop[id] ?? null, now]; held.desktop[id] = now; }
    }
    touched.clear();
    return Object.keys(out).length ? out : null;
  };

  const tick = () => {
    clearTimeout(timer);
    timer = 0;
    if (paused) return;
    if (whole && performance.now() - wholeAt >= WHOLE_EVERY_MS) {
      whole = false;
      touched.clear();
      const next = shown(), delta = diff(held, next);
      held = next;
      if (delta) say.edit(at, delta);
      const looks = lookKey();
      if (looks !== look) { look = looks; say.look(at, lookOf(serializeLevel())); }
      const docs = facesOf(board.items), text = JSON.stringify(docs);
      if (text !== faces) { faces = text; say.boards(at, docs); }
      wholeAt = performance.now();
      return;
    }
    const delta = some();
    if (delta) say.edit(at, delta);
    if (whole) soon();
  };
  const soon = () => { timer ||= window.setTimeout(tick, EVERY_MS); };
  const all = () => { if (!laying) { whole = true; soon(); } };
  const few = (ids: Iterable<string>) => {
    if (laying) return;
    let any = false;
    for (const id of ids) {
      const it = byId(id);
      if (it && headed(it)) continue;
      touched.add(id);
      any = true;
    }
    if (!any) return;
    soon();
    clearTimeout(settle);
    settle = window.setTimeout(all, SETTLE_MS);
  };
  const now = () => { whole = true; wholeAt = 0; tick(); };
  /** From the board as it is now, which everybody has or is about to be told whole. */
  const from = () => { at = here(); held = shown(); look = lookKey(); faces = JSON.stringify(facesOf(board.items)); whole = false; touched.clear(); };
  const off = [
    bus.on('geom', few), bus.on('item', id => few([id])),
    ...(['items', 'connections', 'board', 'settings', 'layout', 'trash'] as const).map(evt => bus.on(evt, all)),
    // What is waiting belongs to the level being left.
    // And it is kept with every card where it is going, not on its way there.
    bus.on('level:leave', () => { landGlides(); if (!paused) now(); }),
    bus.on('board:load', () => { if (here() !== at) from(); }),
  ];

  /** Keep what `delta` changed as already said. */
  const learn = (delta: Delta) => {
    for (const [id] of [...changesOf(delta, 'items'), ...changesOf(delta, 'desktop')]) {
      const it = byId(id);
      if (!it || unseen(it)) { delete held.items[id]; delete held.desktop[id]; continue; }
      held.items[id] = JSON.stringify(placeless(it));
      const text = seeLive('desktop', id);
      if (text) held.desktop[id] = text;
    }
    for (const [id] of changesOf(delta, 'trash')) {
      const text = seeLive('trash', id);
      if (text) held.trash[id] = text; else delete held.trash[id];
    }
    held.itemOrder = board.items.filter(it => !unseen(it)).map(it => it.id);
    held.trashOrder = board.trash.map(t => t.item.id);
    held.rest = { title: JSON.stringify(board.title), connections: linesText(held.items, held.trash) };
  };

  return {
    now,
    /** Somebody else's change, on the board on screen. `who` did it, for the history,
     *  and `label` is what it was, once it is whole. `keep` is asked for once what was
     *  waiting here is said, as that is among it. */
    lay(delta: Delta, keep?: () => ReadonlySet<string>, who = '', label = '') {
      if (timer) { wholeAt = whole ? 0 : wholeAt; tick(); }
      laying = true;
      try {
        const seen = holdGlides();
        if (who) othersDid(`${who}: Edit`);
        const moved = layEdit(delta, keep?.());
        if (who && label) othersDone(`${who}: ${label}`);
        learn(delta);
        letGlide(seen, moved);
      } finally { laying = false; }
      // For what followed from it, once it is quiet.
      clearTimeout(settle);
      settle = window.setTimeout(all, SETTLE_MS * 3);
    },
    /** The board on screen made what `doc` is, with nothing on it closed. */
    layOver(doc: Record<string, unknown>) {
      const delta = diff(shown(), snapshotOf(normalizeBoard(doc)));
      if (delta) this.lay(delta);
      this.layLook(doc);
    },
    layLook(doc: unknown) {
      if (timer) { wholeAt = whole ? 0 : wholeAt; tick(); }
      laying = true;
      try { layLook(doc); look = lookKey(); } finally { laying = false; }
    },
    pause() { paused = true; },
    resume() { from(); paused = false; },
    stop() { for (const end of off) end(); clearTimeout(timer); clearTimeout(settle); },
  };
}
