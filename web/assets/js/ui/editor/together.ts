// A document somebody else is writing in too: their text laid under this
// editor's, and places found in both. What people share is the file's own text,
// so a place on the page is a number of characters into it. Pure: no document.

import { parseMarkdown, parsePlain, rereadMarkdown, serializeDoc } from './markdown.ts';
import { parseFountain, serializeFountain, unwritten } from './fountain.ts';
import { blockText, withRoom } from './model.ts';
import type { Block, Doc, Pos } from './model.ts';

export type Sort = 'markdown' | 'plain' | 'screen';

/** A document's text, and where each block's own lines are in it: null for one that is not written. */
export type Laid = { text: string, at: ([number, number] | null)[] };

export function laidOut(doc: Doc, sort: Sort): Laid {
  const rows: [number, number, number][] = [];
  const mark = (block: number, line: number, count: number) => { rows.push([block, line, count]); };
  const text = sort === 'screen' ? serializeFountain(doc, mark) : serializeDoc(doc, mark);
  const starts = [doc.bom ? 1 : 0];
  for (let i = text.indexOf(doc.eol); i >= 0; i = text.indexOf(doc.eol, i + doc.eol.length)) starts.push(i + doc.eol.length);
  const at: Laid['at'] = doc.blocks.map(() => null);
  for (const [block, line, count] of rows) {
    const next = starts[line + count];
    at[block] = [starts[line], next === undefined ? text.length : next - doc.eol.length];
  }
  return { text, at };
}

/** A place on the page as a place in the file. The marks round a word are not on the page. */
export function offsetOf(doc: Doc, laid: Laid, pos: Pos): number {
  const own = laid.at[pos.b];
  if (!own) {
    // An empty line that is not written: the end of what stands above it.
    for (let b = pos.b - 1; b >= 0; b--) { const up = laid.at[b]; if (up) return up[1]; }
    return 0;
  }
  const words = blockText(doc.blocks[pos.b]);
  let i = own[0], w = 0;
  while (i < own[1] && (w < pos.o || (!pos.o && laid.text[i] !== words[0]))) { if (laid.text[i] === words[w]) w++; i++; }
  return i;
}

/** And back. */
export function posAt(doc: Doc, laid: Laid, offset: number): Pos {
  let b = -1;
  laid.at.forEach((own, n) => { if (own && own[0] <= offset) b = n; });
  const own = laid.at[b];
  if (!own) return { b: 0, o: 0 };
  const words = blockText(doc.blocks[b]);
  let w = 0;
  for (let i = own[0]; i < Math.min(offset, own[1]) && w < words.length; i++) if (laid.text[i] === words[w]) w++;
  return { b, o: w };
}

const keyOf = (b: Block) => { const { before, was: _w, ...rest } = b; return JSON.stringify([rest, before]); };
const same = (a: Block, b: Block) => a === b || (a.kind === b.kind && keyOf(a) === keyOf(b));
/** How many characters two texts begin and end with alike. */
function ends(a: string, b: string): [number, number] {
  let p = 0, q = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
  return [p, q];
}

/** `read` is what the last text was read as, untouched; it is used up. */
export type Taken = { doc: Doc, read: Doc, place(pos: Pos): Pos };

/**
 * The document once its text is `text`. Blocks that read the same stay, and so
 * do lines on this page that no file can hold: an empty one just opened with
 * Enter, the space after the last word of a heading. `place` finds a place of
 * the old document in the new.
 */
export function take(old: Doc, text: string, sort: Sort, read: Doc | null): Taken {
  const fresh = sort === 'screen' ? parseFountain(text) : sort === 'plain' ? parsePlain(text) : read ? rereadMarkdown(read, text) : parseMarkdown(text);
  const kept = lay(old, fresh, sort, true);
  return !kept.own || laidOut(kept.doc, sort).text === text ? kept : lay(old, fresh, sort, false);
}

function lay(old: Doc, fresh: Doc, sort: Sort, keep: boolean): Taken & { own: boolean } {
  // A mark with no words behind it yet, as a screenplay's `@`, is written, and no such line.
  const loose = (b: Block) => sort !== 'plain' && (b.kind === 'p' || (b.kind === 'sp' && unwritten(b))) && !blockText(b);
  const was = old.blocks, now = fresh.blocks, twin = new Map<Block, Block>(), head: Block[] = [], tail: Block[] = [];
  let i = 0, j = 0, own = false, from: Laid | null = null, to: Laid | null = null;
  /** The block for both: the new one, or the old where it is written the same and only this page has all of it. */
  const both = (a: number, z: number): Block | null => {
    if (same(was[a], now[z])) return now[z];
    if (!keep || was[a].kind !== now[z].kind || was[a].before.join('\n') !== now[z].before.join('\n')) return null;
    from ??= laidOut(old, sort);
    to ??= laidOut(fresh, sort);
    const x = from.at[a], y = to.at[z];
    if (!x || !y || from.text.slice(...x) !== to.text.slice(...y)) return null;
    own = true;
    return was[a];
  };
  while (i < was.length) {
    if (loose(was[i]) && !(j < now.length && loose(now[j]))) { head.push(was[i++]); continue; }
    const b = j < now.length ? both(i, j) : null;
    if (!b) break;
    twin.set(was[i++], b);
    head.push(b);
    j++;
  }
  let p = was.length, q = now.length;
  while (p > i) {
    if (loose(was[p - 1]) && !(q > j && loose(now[q - 1]))) { tail.unshift(was[--p]); continue; }
    const b = q > j ? both(p - 1, q - 1) : null;
    if (!b) break;
    twin.set(was[--p], b);
    tail.unshift(b);
    q--;
  }
  const doc = withRoom({ ...fresh, blocks: [...head, ...now.slice(j, q), ...tail] });
  const at = new Map(doc.blocks.map((b, n) => [b, n])), changed = new Set(now.slice(j, q));
  const place = (pos: Pos): Pos => {
    const b = was[pos.b], kept = at.get(twin.get(b) ?? b), words = blockText(b);
    if (kept !== undefined && !changed.has(doc.blocks[kept])) return { b: kept, o: pos.o };
    let best: { b: number, alike: number, first: number, long: number } | null = null;
    for (const x of changed) {
      const [first, last] = ends(words, blockText(x));
      if (!best || first + last > best.alike) best = { b: at.get(x) ?? 0, alike: first + last, first, long: blockText(x).length };
    }
    if (!best) return { b: Math.min(pos.b, doc.blocks.length - 1), o: 0 };
    return { b: best.b, o: pos.o <= best.first ? pos.o : Math.max(best.first, best.long - (words.length - pos.o)) };
  };
  return { doc, read: fresh, place, own };
}
