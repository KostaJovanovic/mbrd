// Two states of a text compared, and places in it followed through what others
// wrote. Pure: texts.ts puts these on the shared copy.

import type { Flat } from '../canvas/shared-text.ts';

/** Yjs's own words for a change: so many kept, taken out, or put in. */
export type Step = { retain?: number, delete?: number, insert?: unknown };

/** What differs: from `at`, `gone` characters out and `text` in. `caret` is where it
 *  stood after, which says which of several equal letters was the one typed. */
export function changeOf(was: string, now: string, caret = Infinity): { at: number, gone: number, text: string } | null {
  if (was === now) return null;
  const most = Math.min(was.length, now.length);
  let p = 0, q = 0;
  while (p < most && was[p] === now[p]) p++;
  while (q < most - p && was[was.length - 1 - q] === now[now.length - 1 - q]) q++;
  let gone = was.length - p - q;
  const put = now.length - p - q;
  // "aa" to "aaa": the same letters, typed further back.
  while (!gone && p + put > caret && p > 0 && now[p - 1] === now[p + put - 1]) p--;
  while (!put && p > caret && p > 0 && was[p - 1] === was[p + gone - 1]) p--;
  // Never between the halves of one character.
  if (p > 0 && /[\uD800-\uDBFF]/.test(now[p - 1] ?? '') && /[\uD800-\uDBFF]/.test(was[p - 1] ?? '')) p--, gone++;
  if (p + gone > 0 && /[\uDC00-\uDFFF]/.test(was[p + gone] ?? '') && /[\uD800-\uDBFF]/.test(was[p + gone - 1])) gone++;
  return { at: p, gone, text: now.slice(p, p + now.length - was.length + gone) };
}

/** Where a place is after `steps`. One right where something was put in stays before it. */
export function moved(pos: number, steps: readonly Step[]): number {
  let at = 0, out = pos;
  for (const step of steps) {
    if (at > pos) break;
    if (step.retain) at += step.retain;
    else if (step.delete) {
      if (at < pos) out -= Math.min(step.delete, pos - at);
      at += step.delete;
    } else if (typeof step.insert === 'string' && at < pos) out += step.insert.length;
  }
  return out;
}

/** Stretches of `now` whose look is not what `was` had there: [from, length, look]. */
export function looksOf(was: readonly string[], now: readonly string[]): [number, number, string][] {
  const out: [number, number, string][] = [];
  for (let i = 0; i < now.length; i++) {
    if (was[i] === now[i]) continue;
    const last = out[out.length - 1];
    if (last && last[0] + last[1] === i && last[2] === now[i]) last[1]++; else out.push([i, 1, now[i]]);
  }
  return out;
}

export const sameFlat = (a: Flat, b: Flat) => a.text === b.text && (a.align ?? '') === (b.align ?? '') && a.looks.length === b.looks.length && a.looks.every((l, i) => l === b.looks[i]);
