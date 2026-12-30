// Changes as text, before they touch a board: which fields one names, the way
// back from one, and two laid over each other field by field. Pure, so the owner
// can do to a board that is not on screen what is done to the one that is.

import { pairKey } from '../board-model.ts';
import type { Delta } from '../timeline.ts';
import { isRecord } from '../util.ts';

export type Rec = Record<string, unknown>;
/** The sections a change has cards in, as people on a board know them. */
export type Section = 'items' | 'desktop' | 'trash';
export const SECTIONS = ['items', 'desktop', 'trash'] as const;
export type Change = [id: string, from: string | null, to: string | null];

/** Worked out by each device for itself, or following from where a card is. */
export const DERIVED = new Set(['thumb', 'display', 'tone', 'taken', 'peaks', 'stuckTo', 'fence', 'presnap', 'was', 'wasCover']);

export const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

export function parsed(text: unknown): Rec | null {
  if (typeof text !== 'string') return null;
  try {
    const value: unknown = JSON.parse(text);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

/** Lists in lists no deeper than a card or a board has them. Deeper, JSON.stringify()
 *  runs out of stack, and a board holding one could not be saved again. */
export const shallow = (value: unknown, left = 64): boolean =>
  typeof value !== 'object' || value === null || (left > 0 && Object.values(value).every(v => shallow(v, left - 1)));

/** A section's changes. One whose text is no card is no change. */
export function changesOf(delta: unknown, section: Section): Change[] {
  const part = isRecord(delta) ? delta[section] : null;
  if (!isRecord(part) || !isRecord(part.changed)) return [];
  return Object.entries(part.changed).flatMap(([id, pair]): Change[] => {
    if (!Array.isArray(pair)) return [];
    const [from, to]: unknown[] = pair;
    const card = to === null ? null : parsed(to);
    if (to !== null && (!card || !shallow(card))) return [];
    return [[id, typeof from === 'string' ? from : null, typeof to === 'string' ? to : null]];
  });
}

export function orderOf(delta: unknown, section: 'items' | 'trash'): string[] | null {
  const part = isRecord(delta) ? delta[section] : null;
  const order: unknown = isRecord(part) && Array.isArray(part.order) ? part.order[1] : null;
  return Array.isArray(order) ? order.filter((id): id is string => typeof id === 'string') : null;
}

/** One of the board's own fields: what it was and is, or null. */
export function restOf(delta: unknown, field: 'title' | 'connections'): { from: unknown, to: unknown } | null {
  const pair = isRecord(delta) && isRecord(delta.rest) ? delta.rest[field] : null;
  if (!Array.isArray(pair)) return null;
  try {
    const both = { from: JSON.parse(String(pair[0])), to: JSON.parse(String(pair[1])) };
    return shallow(both) ? both : null;
  } catch { return null; }
}

/** The fields that differ, those of `meta` one by one as `meta.name`. */
export function fieldsOf(from: Rec, to: Rec, derived = true): string[] {
  const out: string[] = [];
  for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
    if (key === 'id' || same(from[key], to[key])) continue;
    const a = from[key], b = to[key];
    if (key !== 'meta' || !isRecord(a) || !isRecord(b)) { out.push(key); continue; }
    for (const name of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if ((derived || !DERIVED.has(name)) && !same(a[name], b[name])) out.push(`meta.${name}`);
    }
  }
  return out;
}

/** What a card's text may hold under a name. */
type Json = string | number | boolean | object | null | undefined;
export function fieldAt(rec: Rec, field: string): Json {
  const from = field.startsWith('meta.') ? rec.meta : rec;
  // SAFETY: a card here was read with JSON.parse, or goes out through JSON.stringify.
  return (isRecord(from) ? from[field.replace(/^meta\./, '')] : undefined) as Json;
}

/** Write one field in place; undefined takes it away. */
export function putField(rec: Rec, field: string, value: unknown) {
  const deep = field.startsWith('meta.');
  if (deep && !isRecord(rec.meta)) rec.meta = {};
  // SAFETY: made a record on the line above.
  const at = deep ? rec.meta as Rec : rec, key = deep ? field.slice(5) : field;
  if (value === undefined) delete at[key]; else at[key] = value;
}

/** Each line of a board by the two cards it joins. */
export function linesOf(raw: unknown): Map<string, unknown> {
  const out = new Map<string, unknown>();
  for (const line of Array.isArray(raw) ? raw : []) {
    if (Array.isArray(line) && typeof line[0] === 'string' && typeof line[1] === 'string') out.set(pairKey(line[0], line[1]), line);
  }
  return out;
}

/** The lines that differ: what each is now, or null for one that is gone. */
export function lineChanges(from: unknown, to: unknown): Map<string, unknown> {
  const a = linesOf(from), b = linesOf(to), out = new Map<string, unknown>();
  for (const [key, line] of b) if (!same(a.get(key), line)) out.set(key, line);
  for (const key of a.keys()) if (!b.has(key)) out.set(key, null);
  return out;
}

/** What a change names, field by field: what its maker keeps until the owner has answered. */
export function keysOf(delta: Delta): string[] {
  const out: string[] = [];
  for (const section of SECTIONS) {
    for (const [id, from, to] of changesOf(delta, section)) {
      const a = parsed(from), b = parsed(to);
      if (section === 'trash' || !a || !b) out.push(`${section} ${id}`);
      else for (const field of fieldsOf(a, b)) out.push(`${section} ${id} ${field}`);
    }
  }
  if (delta.rest?.title) out.push('title');
  const lines = restOf(delta, 'connections');
  if (lines) for (const key of lineChanges(lines.from, lines.to).keys()) out.push(`line ${key}`);
  return out;
}

export type See = (section: Section, id: string) => string | null;

/**
 * The way back from a change (`back`), or the same change again, on the board as
 * it is now: only where it still is as the change left it, so what somebody else
 * has done since stays. As a change that can be laid like any other.
 */
export function againOn(delta: Delta, back: boolean, see: See, lines: readonly unknown[], title: string): Delta | null {
  const out: Delta = {};
  for (const section of SECTIONS) {
    const changed: Record<string, [string | null, string | null]> = {};
    for (const [id, a, b] of changesOf(delta, section)) {
      const from = back ? b : a, to = back ? a : b, now = see(section, id);
      if (from === null || to === null) {
        // Gone or here already, whoever did it. A place goes with its card.
        if ((now === null) === (to === null)) continue;
        changed[id] = [now, to];
        continue;
      }
      const f = parsed(from), t = parsed(to), n = parsed(now);
      if (!f || !t || !n) continue;
      let any = false;
      for (const field of fieldsOf(f, t)) {
        if (!same(fieldAt(n, field), fieldAt(f, field))) continue;
        putField(n, field, fieldAt(t, field));
        any = true;
      }
      if (any) changed[id] = [now, JSON.stringify(n)];
    }
    if (Object.keys(changed).length) out[section] = { changed };
  }
  const joined = restOf(delta, 'connections');
  if (joined) {
    const [from, to] = back ? [joined.to, joined.from] : [joined.from, joined.to];
    const was = linesOf(from), now = linesOf(lines);
    for (const [key, line] of lineChanges(from, to)) {
      if (!same(now.get(key), was.get(key))) continue;
      if (line === null) now.delete(key); else now.set(key, line);
    }
    (out.rest ??= {}).connections = [JSON.stringify(lines), JSON.stringify([...now.values()])];
  }
  const named = restOf(delta, 'title');
  if (named && title === (back ? named.to : named.from)) (out.rest ??= {}).title = [JSON.stringify(title), JSON.stringify(back ? named.from : named.to)];
  return Object.keys(out).length ? out : null;
}
