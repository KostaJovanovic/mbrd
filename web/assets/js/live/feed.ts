// What the owner's board has to say: all of it once, for somebody arriving, then
// each change as a Delta (timeline.ts). The bin, the history, the view and the
// boards inside stay on the owner's machine. Reads the board, never writes it.

import {
  atTop, board, bus, byId, childFace, childOf, isTv, serializeBoard,
} from '../state.ts';
import { serializeLevel } from '../board-schema.ts';
import { diff, placeless, placeOf, snapshot } from '../timeline.ts';
import type { Delta, Snap } from '../timeline.ts';
import type { Item } from '../board-model.ts';

/** Between two sends while something is moving. */
const EVERY_MS = 33;
/** Between two looks at the whole board, which cost a frame on a big one. */
const WHOLE_EVERY_MS = 120;
/** After the last change, for whatever was changed without saying which card. */
const SETTLE_MS = 400;

/** The hints of an empty board are seen too, but in the Feed they have no place on the canvas. */
const isHint = (it: Item) => it.type === 'ghost' && board.layoutMode === 'desktop';
const unseen = (it: Item) => isTv(it) || (it.type === 'ghost' && !isHint(it));

/** The board as guests know it: cards, their places on the canvas, the title and the lines. */
function shown(): Snap {
  const all = snapshot();
  const items: Snap['items'] = {}, desktop: Snap['desktop'] = {};
  const itemOrder = all.itemOrder.filter(id => !unseen(byId(id)!));
  for (const id of itemOrder) {
    items[id] = all.items[id];
    if (all.desktop[id]) desktop[id] = all.desktop[id];
  }
  return {
    items, itemOrder, desktop, mobile: {}, trash: {}, trashOrder: [],
    rest: { title: all.rest.title, connections: JSON.stringify(board.connections.filter(([a, b]) => items[a] !== undefined && items[b] !== undefined)) },
  };
}

/** Everything of the board but its cards. */
export function lookDoc(): Record<string, unknown> {
  const { items: _i, trash: _t, timeline: _l, view: _v, connections: _c, title: _n, tour: _o, audioOrder: _a, layouts, ...look } = serializeLevel();
  const { items: _d, ...desktop } = layouts.desktop, { items: _m, ...mobile } = layouts.mobile;
  return { ...look, layouts: { desktop, mobile } };
}

/** Its cheap twin: changes whenever lookDoc() does. */
const lookKey = () => JSON.stringify([
  board.sharedAppearance, board.settings, board.layoutSettings.mobile, board.arrangement, board.mobileHeader, board.titleHidden,
  board.mediaFit, board.paletteSources, board.wallpaper, board.hadMusic,
]);

/** What the cards of the boards inside show of them, and nothing else that is in one. */
export function facesOf(items: readonly Item[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const it of items) {
    const id = childOf(it), face = id ? childFace(id) : null;
    if (id && face) out[id] = { title: it.name, thumb: face.thumb, items: Array.from({ length: face.count }, (_, n) => ({ id: `n${n}`, type: 'note' })) };
  }
  return out;
}

/** The top board for somebody arriving, whichever board inside it is on screen. */
export function wholeBoard(): Record<string, unknown> {
  const { timeline: _t, trash: _b, view: _v, boards: _c, ...doc } = serializeBoard();
  // A file leaves the hints out.
  const hints = atTop() ? board.items.filter(isHint) : [], { desktop } = doc.layouts;
  return {
    ...doc, items: [...doc.items, ...hints], boards: facesOf(doc.items),
    layouts: { ...doc.layouts, desktop: { ...desktop, items: [...desktop.items, ...hints.map(placeOf)] } },
  };
}

export type FeedEvents = {
  edit(delta: Delta): void,
  look(doc: Record<string, unknown>): void,
  boards(docs: Record<string, unknown>): void,
};

/** Follow the board on screen until stopped. `now()` says what is waiting at once. */
export function startFeed(say: FeedEvents) {
  let held = shown(), look = lookKey(), faces = JSON.stringify(facesOf(board.items));
  let timer = 0, settle = 0, whole = false, wholeAt = 0, paused = false;
  const touched = new Set<string>();

  /** The cards named alone: a drag must not cost its owner a look at every card. */
  const some = (): Delta | null => {
    const out: Delta = {};
    for (const id of touched) {
      const it = byId(id);
      if (!it || unseen(it) || held.items[id] === undefined) { whole ||= !!it && !unseen(it); continue; }
      const face = JSON.stringify(placeless(it));
      if (face !== held.items[id]) { (out.items ??= { changed: {} }).changed[id] = [held.items[id], face]; held.items[id] = face; }
      if (board.layoutMode !== 'desktop') continue;
      const place = JSON.stringify(placeOf(it));
      if (place !== held.desktop[id]) { (out.desktop ??= { changed: {} }).changed[id] = [held.desktop[id] ?? null, place]; held.desktop[id] = place; }
    }
    touched.clear();
    return Object.keys(out).length ? out : null;
  };

  const tick = () => {
    timer = 0;
    // Inside another board: what is above waits, and is all said on the way out.
    if (paused || !atTop()) return;
    if (whole && performance.now() - wholeAt >= WHOLE_EVERY_MS) {
      whole = false;
      touched.clear();
      const next = shown(), delta = diff(held, next);
      held = next;
      if (delta) say.edit(delta);
      const looks = lookKey();
      if (looks !== look) { look = looks; say.look(lookDoc()); }
      const docs = facesOf(board.items), text = JSON.stringify(docs);
      if (text !== faces) { faces = text; say.boards(docs); }
      wholeAt = performance.now();
      return;
    }
    const delta = some();
    if (delta) say.edit(delta);
    if (whole) soon();
  };
  const soon = () => { timer ||= window.setTimeout(tick, EVERY_MS); };
  const all = () => { whole = true; soon(); };
  const few = (ids: Iterable<string>) => {
    for (const id of ids) touched.add(id);
    soon();
    clearTimeout(settle);
    settle = window.setTimeout(all, SETTLE_MS);
  };
  const off = [
    bus.on('geom', few), bus.on('item', id => few([id])),
    ...(['items', 'connections', 'board', 'settings', 'layout'] as const).map(evt => bus.on(evt, all)),
  ];
  return {
    now() { whole = true; wholeAt = 0; clearTimeout(timer); tick(); },
    pause() { paused = true; },
    /** From the board as it is now, which everybody is about to be told whole. */
    resume() { held = shown(); look = lookKey(); faces = JSON.stringify(facesOf(board.items)); paused = false; },
    stop() { for (const end of off) end(); clearTimeout(timer); clearTimeout(settle); },
  };
}
