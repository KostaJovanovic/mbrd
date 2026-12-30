// What somebody else may do to a board, asked on the owner's machine alone, so a
// changed copy of the app gets round none of it. A change comes in as they made
// it and goes out as it may be laid: on top of the cards as they really are.

import { makeItem, MAX_ITEMS } from '../board-model.ts';
import { placeless, placeOf } from '../timeline.ts';
import type { Delta } from '../timeline.ts';
import { isRecord, str } from '../util.ts';
import { changesOf, fieldAt, fieldsOf, lineChanges, linesOf, orderOf, parsed, putField, restOf } from './patch.ts';
import type { Rec, See, Section } from './patch.ts';

/** Whose change it is. The owner's id is empty, as on the cards they add. */
export type Doer = { id: string, name: string };

/** Cards nobody but the owner's own copy of the app puts on a board. */
const FURNITURE = new Set(['ghost', 'tv']);

const metaOf = (rec: Rec | null): Rec => (isRecord(rec?.meta) ? rec.meta : {});
export const adder = (rec: Rec | null) => str(metaOf(rec).by);
/** Locked by whoever added it, which stops everybody but them and the owner. */
export const shut = (rec: Rec | null, who: Doer) => !!who.id && !!metaOf(rec).lock && adder(rec) !== who.id;

/** A card, and a place, checked as a file's are: a board off the screen keeps these
 *  as they are, and one with a broken id of a file in it could not be saved. */
export const cardText = (raw: Rec, id: string) => JSON.stringify(placeless(makeItem({ ...raw, id, z: 0 })));
export const placeText = ({ presnap, ...at }: Rec, id: string) => JSON.stringify(placeOf(makeItem({ ...at, id, z: at.z ?? 0, meta: presnap ? { presnap } : {} })));

/** The part of `delta` that `who` may do, and whether any of it was refused. `count`
 *  is how many cards the board has. */
export function allow(delta: unknown, who: Doer, see: See, board: { lines: readonly unknown[], title: string, count?: number }, peopled: (card: Rec) => boolean = () => false): { delta: Delta | null, no: boolean } {
  const out: Delta = {};
  let no = false;
  const put = (section: Section, id: string, to: string | null) => { ((out[section] ??= { changed: {} }).changed)[id] = [see(section, id), to]; };
  const binning = new Map(changesOf(delta, 'trash').flatMap(([id, , to]) => (to === null ? [] : [[id, parsed(to)] as const])));
  const added = new Set<string>(), gone = new Set<string>();

  for (const [id, from, to] of changesOf(delta, 'items')) {
    const now = parsed(see('items', id)), next = parsed(to);
    if (!next) {
      if (!now) continue;
      if (FURNITURE.has(str(now.type)) || shut(now, who)) { no = true; continue; }
      const entry = binning.get(id);
      // For good is for what they added themselves; anything else goes to the bin.
      if (now.type !== 'title' && (entry || adder(now) !== who.id || peopled(now))) {
        const place = parsed(see('desktop', id)) ?? {}, { presnap: _p, ...at } = place;
        const item = makeItem({ ...now, ...at, ...(entry && isRecord(entry.item) ? { meta: { ...metaOf(now), ...metaOf(entry.item), by: metaOf(now).by, lock: metaOf(now).lock } } : null), id });
        for (const key of ['by', 'lock']) if (item.meta[key] === undefined) delete item.meta[key];
        put('trash', id, JSON.stringify({ item, at: Date.now(), ...(who.id ? { by: who.id, name: who.name } : null) }));
      }
      put('items', id, null);
      gone.add(id);
      continue;
    }
    if (!now) {
      if (from !== null || FURNITURE.has(str(next.type)) || !id || id.length > 64 || (board.count ?? 0) + added.size >= MAX_ITEMS) { no = true; continue; }
      const binned = parsed(see('trash', id)), was = isRecord(binned?.item) ? binned.item : null;
      if (was && shut(was, who)) { no = true; continue; }
      // And as it was: what somebody else says is in it would be said in its adder's name.
      const { stuckOf: _s, clipOf: _c, ...kept } = metaOf(was);
      const card: Rec = was ? { ...was, meta: kept } : { ...next, meta: { ...metaOf(next) } };
      // Back out of the bin it is still whoever's it was.
      const by = was ? adder(was) : next.type === 'title' ? '' : who.id;
      putField(card, 'meta.by', by || undefined);
      putField(card, 'meta.lock', (was ? metaOf(was).lock : metaOf(next).lock) ? true : undefined);
      put('items', id, cardText(card, id));
      if (binned) put('trash', id, null);
      added.add(id);
      continue;
    }
    const was = parsed(from) ?? now, own = !who.id || adder(now) === who.id;
    if (shut(now, who)) { no = true; continue; }
    let any = false;
    for (const field of fieldsOf(was, next, false)) {
      // Nor the board a card opens, or what is in that one could be reached by nobody.
      if (field === 'meta.by' || field === 'type' || field === 'meta.board' || (field === 'meta.lock' && !own)) { no = true; continue; }
      if (field === 'meta') { const { by, lock, board: inner } = metaOf(now); now.meta = { ...metaOf(next), by, lock, board: inner }; any = true; continue; }
      putField(now, field, fieldAt(next, field));
      any = true;
    }
    if (any) put('items', id, cardText(now, id));
  }

  for (const [id, from, to] of changesOf(delta, 'desktop')) {
    const next = parsed(to);
    if (!next || gone.has(id)) continue;
    if (added.has(id)) { put('desktop', id, placeText(next, id)); continue; }
    const card = parsed(see('items', id));
    if (!card || shut(card, who)) { no = true; continue; }
    const now = parsed(see('desktop', id)) ?? { id }, was = parsed(from) ?? {};
    for (const field of fieldsOf(was, next)) putField(now, field, fieldAt(next, field));
    put('desktop', id, placeText(now, id));
  }

  for (const [id, , to] of changesOf(delta, 'trash')) {
    if (out.trash && id in out.trash.changed) continue;
    const text = see('trash', id), now = parsed(text), item = isRecord(now?.item) ? now.item : null, next = parsed(to);
    if (!now || !item) { if (next) no = true; continue; }
    if (who.id && adder(item) !== who.id) { no = true; continue; }
    // A board goes for good only when nobody is in it.
    if (!next) { if (peopled(item)) no = true; else put('trash', id, null); }
    else if (next.seen === true && now.seen !== true) put('trash', id, JSON.stringify({ ...now, seen: true }));
  }
  if (added.size || gone.size) {
    const order = orderOf(delta, 'items');
    if (order) (out.items ??= { changed: {} }).order = [[], order];
  }

  const lines = restOf(delta, 'connections');
  if (lines) {
    const now = linesOf(board.lines), before = JSON.stringify(board.lines);
    for (const [key, line] of lineChanges(lines.from, lines.to)) if (line === null) now.delete(key); else now.set(key, line);
    (out.rest ??= {}).connections = [before, JSON.stringify([...now.values()])];
  }
  const title = restOf(delta, 'title');
  if (title && typeof title.to === 'string') (out.rest ??= {}).title = [JSON.stringify(board.title), JSON.stringify(title.to)];
  return { delta: Object.keys(out).length ? out : null, no };
}

/** What `delta` named that is not now as it said, for whoever sent it: the owner's word, whole. */
export function truthOf(delta: unknown, see: See, board: { lines: readonly unknown[], title: string }): Delta | null {
  const out: Delta = {};
  for (const section of ['items', 'desktop', 'trash'] as const) {
    for (const [id, , to] of changesOf(delta, section)) {
      const now = see(section, id), a = parsed(to), b = parsed(now);
      if (now === to || (a && b && section !== 'trash' && !fieldsOf(a, b, false).length)) continue;
      // A place goes with its card.
      if (section === 'desktop' && now === null) continue;
      (out[section] ??= { changed: {} }).changed[id] = [null, now];
    }
  }
  // A card that is put back needs its place too.
  const taken = new Set(changesOf(delta, 'items').flatMap(([id, , to]) => (to === null ? [id] : [])));
  for (const id of Object.keys(out.items?.changed ?? {})) {
    const at = see('desktop', id);
    if (at && !out.desktop?.changed[id] && taken.has(id)) (out.desktop ??= { changed: {} }).changed[id] = [null, at];
  }
  const title = restOf(delta, 'title');
  if (title && title.to !== board.title) (out.rest ??= {}).title = [JSON.stringify(title.to), JSON.stringify(board.title)];
  return Object.keys(out).length ? out : null;
}

