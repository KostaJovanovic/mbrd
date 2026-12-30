// Markdown to the editor's document and back. Contract: an unedited block is
// written back exactly as its source lines. Block rules and inlineTokens() come
// from ui/markdown.ts, so editor and card read a file the same way. DOM-free.

import {
  inlineTokens, ATX, RULE, FENCE, ITEM_FENCE,QUOTE, BULLET, SETEXT, TABLE_RULE, TASK, opensBlock, commentEnd, mathEnd,
} from '../markdown.ts';
import { oversize } from '../../consent.ts';
import { para, runsLen, runsText, blockText, isText, sameRuns, tidy, toLevel } from './model.ts';
import type { Block, Doc, ListItem, ListKind, Marks, Pos, Run } from './model.ts';

/** The lines each block was read from. Absent for a block an edit made. */
const SOURCE = new WeakMap<Block, string[]>();
/** The block that stood before each one in its file, so a moved block is known to have moved. */
const PREV = new WeakMap<Block, Block | null>();
/** The first line of each block in its file, for putting a caret at a place in the source. */
const LINE = new WeakMap<Block, number>();
/** The open list levels after each block, and the lines of each document read: what rereadMarkdown() starts from. */
const LEVELS = new WeakMap<Block, readonly number[]>();
const FILE = new WeakMap<Doc, string[]>();

/**
 * The largest file the editor opens without asking, in bytes: the viewer's
 * own read limit (TEXT_MAX in ui/viewer.ts). Editing a part of a file would
 * throw the rest away on save, so past this the choice is the whole file or
 * reading only - see measureForEdit().
 */
export const EDIT_MAX = 200_000;
/** The largest document there is to write in, by the maintainer's decision, and never lifted: past it a file opens to read. */
export const DOC_MAX = 1024 * 1024;
/** Where typing and pasting stop, short of it: two people at once may each go a little over. */
export const DOC_FULL = 1_000_000;
/** A text in the bytes its file takes. */
export const bytesOf = (text: string) => new Blob([text]).size;

/** A file of `bytes` checked against EDIT_MAX. Throws Oversize, never a plain Error. */
export function measureForEdit(bytes: number, lifted = false) {
  if (!lifted && bytes > EDIT_MAX) {
    throw oversize('text-edit', `This file is ${Math.round(bytes / 1024)} KB, and the editor opens `
      + `${Math.round(EDIT_MAX / 1024)} KB without asking.`);
  }
}

/** ORDERED from ui/markdown.ts, with the delimiter captured, which a writer needs and a renderer does not. */
const NUMBERED = /^( *)(\d{1,9})([.)])\s+(.*)$/;
/** The code of a list item, indented under it and kept raw. The list it stands in stays open. */
const isItemCode = (b: Block | null) => b?.kind === 'raw' && /^\s+(```|~~~)/.test(b.text);
const FRONT =/^---\s*$/;
const FRONT_END = /^(---|\.\.\.)\s*$/;
const HTML_BLOCK = /^ {0,3}<[A-Za-z!?/]/;
const DEFINITION = /^ {0,3}\[[^\]]+\]:/;

/** A byte-order mark and one consistent line ending, taken off and noted so they go back on. Shared with fountain.ts. */
export function unwrap(src: string) {
  const bom = src.startsWith('﻿');
  let text = bom ? src.slice(1) : src;
  const lf = text.split('\n').length - 1;
  const crlf = text.split('\r\n').length - 1;
  // Only a file that is CRLF throughout is read as CRLF. A mixed one keeps its
  // stray \r as characters, which is the reading that writes back unchanged.
  const eol = lf > 0 && lf === crlf ? '\r\n' : '\n';
  if (eol === '\r\n') text = text.replaceAll('\r\n', '\n');
  return { text, eol, bom };
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** Inline Markdown as runs. A link with a title, an image, an autolink: kept as raw source. */
export function inlineRuns(src: string, marks: Marks = {}): Run[] {
  const out: Run[] = [];
  for (const t of inlineTokens(src)) {
    switch (t.kind) {
      case 'text': out.push({ ...marks, text: t.text }); break;
      case 'code': out.push({ ...marks, text: t.text, code: true }); break;
      case 'image':
      case 'autolink': out.push({ ...marks, text: t.src, raw: true }); break;
      case 'link':
        if (t.label && t.src === `[${t.label}](${t.url})`) out.push(...inlineRuns(t.label, { ...marks, href: t.url }));
        else out.push({ ...marks, text: t.src, raw: true });
        break;
      case 'strong': out.push(...inlineRuns(t.inner, { ...marks, b: true })); break;
      case 'em': out.push(...inlineRuns(t.inner, { ...marks, i: true })); break;
      case 'strike': out.push(...inlineRuns(t.inner, { ...marks, s: true })); break;
      case 'highlight': out.push(...inlineRuns(t.inner, { ...marks, hl: true })); break;
      // Obsidian's that point elsewhere or hold another language: kept whole,
      // shown as written, so a link's target or a formula's TeX is never
      // taken apart by an edit beside it.
      case 'wikilink':
      case 'footnote':
      case 'note':
      case 'comment':
      case 'math':
      case 'blockid':
        out.push({ ...marks, text: t.src, raw: true });
        break;
      // Words that read back as themselves: editable as the words they are.
      case 'tag':
      case 'url':
      case 'html':
        out.push({ ...marks, text: t.src });
        break;
      // The same, unless its label has markup, which an edit beside it would escape.
      case 'reflink': out.push({ ...marks, text: t.src, raw: /[`*_~=\\!]/.test(t.src) }); break;
    }
  }
  return tidy(out);
}

/** A Markdown file as a document. Anything not modelled becomes a raw block, kept byte for byte. */
export const parseMarkdown = (src: string): Doc => read(src, null);

/**
 * parseMarkdown(src), reading only the lines round what changed since `was` and
 * keeping the other blocks, the very same objects. For a text somebody else is
 * typing in too. `was` is a document one of these two returned, unedited; it is
 * used up, and must not be written out again.
 */
export const rereadMarkdown = (was: Doc, src: string): Doc => read(src, was);

/** Whether a line opens a comment or a formula, whose end is looked for through the whole file. */
const OPENS_FAR = /^\s*(%%|\$\$)/;
/** Whether what comes after a block could still change how it was read, however far below it stands. */
function looksFar(b: Block, src: string[]): boolean {
  const first = src[0].trim(), last = src[src.length - 1].trim();
  if (b.kind === 'rule' && LINE.get(b) === 0 && FRONT.test(src[0])) return true;
  return OPENS_FAR.test(first) && !(b.kind === 'raw' && last.endsWith(first.slice(0, 2)) && (src.length > 1 || first.length > 4));
}

const sameList = (a: readonly unknown[], z: readonly unknown[]) => a.length === z.length && a.every((v, k) => v === z[k]);

function read(src: string, was: Doc | null): Doc {
  const { text, eol, bom } = unwrap(src);
  const file = text.split('\n');
  // The rules are read without the stray \r of a file with mixed line endings.
  const lines = file.map(l => l.replace(/\r$/, ''));
  const n = lines.length;
  const blocks: Block[] = [];
  let before: string[] = [];
  let prev: Block | null = null;
  // The indent of each open level of the list being read.
  let levels: number[] = [];
  const raw = (from: number, to: number): Block => ({ kind: 'raw', before, text: lines.slice(from, to).join('\n') });
  /** Lines from `from` up to the next blank one. */
  const toBlank = (from: number) => {
    let j = from + 1;
    while (j < n && lines[j].trim()) j++;
    return j;
  };
  /** The line after `from`, or after the whole fence when `from` opens one. */
  const pastFence = (from: number) => {
    const open = ITEM_FENCE.exec(lines[from]);
    if (!open) return from + 1;
    const close = lines.findIndex((l, j) => j > from && l.trimStart().startsWith(open[1][0].repeat(3)));
    return close < 0 ? n : close + 1;
  };

  let i = 0;
  // What was read before, and how much of it stands: `head` lines at the top, those from `foot` on at the end.
  const old = was ? FILE.get(was) : undefined;
  const olds = was && old ? was.blocks : [];
  let foot = n;
  let next = 0;
  if (was && old) {
    FILE.delete(was);
    let head = 0;
    while (head < n && head < old.length && file[head] === old[head]) head++;
    while (foot > head && old.length - (n - foot) > head && file[foot - 1] === old[old.length - 1 - (n - foot)]) foot--;
    // A block stands when the one after it begins above the change: none looks further down than that.
    while (next + 1 < olds.length && LINE.get(olds[next + 1])! < head && !looksFar(olds[next], SOURCE.get(olds[next])!)) {
      blocks.push(olds[next++]);
    }
    prev = blocks[next - 1] ?? null;
    if (prev) {
      i = LINE.get(prev)! + SOURCE.get(prev)!.length;
      levels = [...LEVELS.get(prev)!];
    }
  }
  const shift = old ? n - old.length : 0;
  while (i < n) {
    const line = lines[i];
    if (!line.trim()) { before.push(file[i]); i++; continue; }
    if (old && i >= foot) {
      while (next < olds.length && LINE.get(olds[next])! + shift < i) next++;
      const same = olds[next], above = olds[next - 1] ?? null;
      // From a block that starts where one did, in the same state, the rest reads as it did.
      if (same && LINE.get(same)! + shift === i && sameList(same.before, before) && sameList(levels, above ? LEVELS.get(above)! : [])
        && isItemCode(prev) === isItemCode(above) && !!prev === !!above) {
        PREV.set(same, prev);
        for (; next < olds.length; next++) {
          LINE.set(olds[next], LINE.get(olds[next])! + shift);
          blocks.push(olds[next]);
        }
        before = was!.tail;
        break;
      }
    }
    let block: Block;
    let end = i + 1;
    const fence = FENCE.exec(line);
    const atx = ATX.exec(line);
    const bullet = BULLET.exec(line);
    const numbered = NUMBERED.exec(line);
    const front = i === 0 && FRONT.test(line) ? lines.findIndex((l, j) => j > 0 && FRONT_END.test(l)) : -1;
    if (front > 0) {
      block = raw(0, front + 1);
      end = front + 1;
    } else if (RULE.test(line)) {
      block = { kind: 'rule', before };
    } else if (prev?.kind === 'li' && /^\s/.test(line) && ITEM_FENCE.test(line) && (!before.length || !fence)) {
      // Code straight under an item's words, indented as part of it: kept as written, to the item's end.
      end = i;
      while (end < n && lines[end].trim() && (ITEM_FENCE.test(lines[end]) ||!opensBlock(lines[end]))) end = pastFence(end);
      block = raw(i, end);
    } else if (fence) {
      const close = fence[1][0].repeat(3);
      let j = i + 1;
      while (j < n && !lines[j].trimStart().startsWith(close)) j++;
      if (j < n) {
        block = { kind: 'code', before, fence: fence[1], lang: fence[2], text: lines.slice(i + 1, j).join('\n') };
        end = j + 1;
      } else {
        // Unclosed: the rest of the file, as the renderer reads it too.
        block = raw(i, n);
        end = n;
      }
    } else if (commentEnd(lines, i) >= 0 || mathEnd(lines, i) >= 0) {
      // A comment or a formula that is whole lines: kept as written, as the
      // renderer hides or sets it apart.
      end = Math.max(commentEnd(lines, i), mathEnd(lines, i)) + 1;
      block = raw(i, end);
    } else if (atx) {
      block = { kind: 'h', before, level: toLevel(atx[1].length), runs: inlineRuns(atx[2]) };
    } else if (QUOTE.test(line)) {
      const inner: string[] = [];
      let j = i;
      while (j < n && (QUOTE.test(lines[j]) || (inner.length && lines[j].trim()))) {
        inner.push(QUOTE.exec(lines[j])?.[1] ?? lines[j]);
        j++;
      }
      end = j;
      // One paragraph of quoted words is a quote; a quote holding blocks is kept as written.
      block = inner.every(l => l.trim() && !opensBlock(l))
        ? { kind: 'quote', before, runs: inlineRuns(inner.join('\n')) }
        : raw(i, j);
    } else if (line.includes('|') && TABLE_RULE.test(lines[i + 1] ?? '')) {
      let j = i + 2;
      while (j < n && lines[j].trim() && lines[j].includes('|')) j++;
      block = raw(i, j);
      end = j;
    } else if (HTML_BLOCK.test(line) || DEFINITION.test(line)) {
      end = toBlank(i);
      block = raw(i, end);
    } else if (bullet || numbered) {
      const m = (bullet ?? numbered)!;
      const indent = m[1].length;
      if (prev?.kind !== 'li' && !isItemCode(prev)) levels = [];
      while (levels.length && levels[levels.length - 1] > indent) levels.pop();
      if (!levels.length || indent > levels[levels.length - 1]) levels.push(indent);
      const words = bullet ? bullet[3] : numbered![4];
      // More of the item: any line that is not blank and opens no block, as the renderer reads it.
      let j = i + 1;
      while (j < n && lines[j].trim() && !opensBlock(lines[j]) && !ITEM_FENCE.test(lines[j])) j++;
      end = j;
      const task = bullet ? TASK.exec(words) : null;
      const list: ListKind = task ? 'task' : bullet ? 'bullet' : 'number';
      block = {
        kind: 'li', before, list,
        depth: levels.length - 1,
        checked: !!task && task[1] !== ' ',
        bullet: bullet ? bullet[2] : '-',
        delim: numbered ? numbered[3] : '.',
        start: numbered ? Number(numbered[2]) : 1,
        read: { depth: levels.length - 1, indent },
        runs: inlineRuns([task ? task[2] : words, ...lines.slice(i + 1, j).map(l => l.trim())].join('\n')),
      };
    } else if (/^ {4}/.test(line) && prev?.kind !== 'li') {
      let j = i + 1;
      while (j < n && (/^ {4}/.test(lines[j]) || !lines[j].trim())) j++;
      while (j > i + 1 && !lines[j - 1].trim()) j--;
      block = raw(i, j);
      end = j;
    } else {
      const words: string[] = [];
      let j = i;
      while (j < n && lines[j].trim() && !opensBlock(lines[j]) && !SETEXT.test(lines[j])) words.push(lines[j++].trimStart());
      if (!words.length) {
        block = raw(i, i + 1);
      } else if (j < n && SETEXT.test(lines[j])) {
        block = { kind: 'h', before, level: lines[j].trim()[0] === '=' ? 1 : 2, runs: inlineRuns(words.join(' ')) };
        end = j + 1;
      } else {
        block = { kind: 'p', before, runs: inlineRuns(words.join('\n')) };
        end = j;
      }
    }
    before = [];
    if (block.kind !== 'li' && !isItemCode(block)) levels = [];
    block.was = block;
    SOURCE.set(block, file.slice(i, end));
    PREV.set(block, prev);
    LINE.set(block, i);
    LEVELS.set(block, levels.slice());
    blocks.push(block);
    prev = block;
    i = end;
  }
  const doc: Doc = { blocks, tail: before, eol, bom, plain: false };
  if (blocks.length) FILE.set(doc, file);
  else blocks.push(para([], []));
  return doc;
}

/** A .txt file: every line one paragraph, nothing read into it. */
export function parsePlain(src: string): Doc {
  const { text, eol, bom } = unwrap(src);
  const blocks = text.split('\n').map(l => para(l ? [{ text: l }] : [], []));
  return { blocks, tail: [], eol, bom, plain: true };
}

// ---------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------

/** Where one level of a list sits: its indent, the marker's width, and the last number. */
type Level = { indent: number, width: number, num: number, list: ListKind };

/** The document as text: kept blocks as their own lines, edited ones too where their words are the same. */
export function serializeDoc(doc: Doc, mark?: (block: number, line: number, count: number) => void): string {
  const bom = doc.bom ? '﻿' : '';
  if (doc.plain) {
    doc.blocks.forEach((_b, n) => mark?.(n, n, 1));
    return bom + doc.blocks.map(blockText).join(doc.eol);
  }
  const out: string[] = [];
  const lists: Level[] = [];
  let prev: Block | null = null;
  for (const [n, b] of doc.blocks.entries()) {
    const src = SOURCE.get(b);
    // An emptied paragraph is not a thing Markdown can hold.
    if (!src && b.kind === 'p' && !runsLen(b.runs)) continue;
    const inPlace = !!b.was && PREV.get(b.was) === (prev && (prev.was ?? prev));
    let lines: string[];
    if (b.kind === 'li') lines = itemLines(b, src ?? (inPlace ? keptLines(b, false) : null), lists, siblingIndent(doc.blocks, n, b.depth));
    else {
      if (!isItemCode(b)) lists.length = 0;
      lines = src ?? keptLines(b, prev?.kind === 'li') ?? blockLines(b);
    }
    let before = b.before;
    if (!prev) before = inPlace ? before : [];
    else if (!inPlace && !before.length && needsBlank(prev, b)) before = [''];
    mark?.(n, out.length + before.length, lines.length);
    out.push(...before, ...lines);
    prev = b;
  }
  out.push(...doc.tail);
  return bom + out.join(doc.eol);
}

/** Whether two blocks written with no blank line between them would read back as one. */
const needsBlank = (prev: Block, next: Block) =>
  !((prev.kind === 'li' || isItemCode(prev)) && (next.kind === 'li' || isItemCode(next))) && prev.kind !== 'h' && prev.kind !== 'rule' && prev.kind !== 'code';

/** What stands before the words on line `k` of a block in its file: indent, marker, box. */
function leadOf(b: Block, line: string, k: number): string {
  if (b.kind === 'quote') return /^ {0,3}> ?|^/.exec(line)![0];
  if (b.kind === 'h') return /^ {0,3}#{1,6}\s+|^\s*/.exec(line)![0];
  if (b.kind === 'li' && !k) return /^ *(?:[-*+]|\d{1,9}[.)])\s+/.exec(line)![0] + (b.list === 'task' ? /\[[^\]]\]\s+/.exec(line)![0] : '');
  return b.kind === 'code' ? '' : /^\s*/.exec(line)![0];
}

/** The words of a block, line by line, as they are written after leadOf(). */
function wordLines(b: Block): string[] {
  if (b.kind === 'code') return b.text ? b.text.split('\n') : [];
  if (!isText(b)) return [];
  const words = serializeRuns(b.runs);
  return b.kind === 'h' ? [words.replaceAll('\n', ' ')] : words.split('\n');
}

/** Words written over a line of the file. A line of a list or a heading takes marks its first word cannot be read as. */
function safeWords(b: Block, words: string, k: number): string {
  if (b.kind === 'code') return words;
  if (b.kind === 'h') return words.replace(/#$/, '\\#');
  if (b.kind === 'li' && !k) return b.list !== 'task' && TASK.test(words + ' ') ? '\\' + words : words;
  return escapeLineStart(words, b.kind === 'p' && !k);
}

/** `old` with the one stretch where `was` and `now` differ put into it: the word it is in, else all between two
 *  spaces, else the words beside it too. Null when none of those is in both as many times, as when the file
 *  spells it another way. */
function patched(old: string, was: string, now: string): string | null {
  let a = 0, z = 0;
  while (a < was.length && a < now.length && was[a] === now[a]) a++;
  while (z < was.length - a && z < now.length - a && was[was.length - 1 - z] === now[now.length - 1 - z]) z++;
  const solid = (c: string) => !isSpace(c), count = (text: string, part: string) => text.split(part).length - 1;
  for (const [step, inside] of [isWord, solid, solid, solid].entries()) {
    if (step > 1) { a = Math.max(0, a - 1); z = Math.max(0, z - 1); }
    while (a && inside(was[a - 1])) a--;
    while (z && inside(was[was.length - z])) z--;
    const from = was.slice(a, was.length - z);
    if (!from || !count(old, from) || count(old, from) !== count(was, from)) continue;
    // The same one of them, counted from the start.
    let at = -1;
    for (let k = count(was.slice(0, a), from); k >= 0; k--) at = old.indexOf(from, at + 1);
    if (at >= 0) return old.slice(0, at) + now.slice(a, now.length - z) + old.slice(at + from.length);
  }
  return null;
}

/**
 * An edited block on the lines its file had: those whose words are the same stay
 * byte for byte, and the others keep their indent and marker. Null when it is a
 * block of another kind now, or would not read back as itself. `inItem` when it
 * stands right under a list item, where four spaces are not code.
 */
function keptLines(b: Block, inItem: boolean): string[] | null {
  const was = b.was;
  const src = was && SOURCE.get(was);
  if (!src || b.kind !== was.kind || !(isText(b) || b.kind === 'code')) return null;
  if (b.kind === 'h' && was.kind === 'h' && b.level !== was.level) return null;
  if (b.kind === 'li' && was.kind === 'li' && (b.list !== was.list || b.depth !== was.depth)) return null;
  const head = b.kind === 'code' ? 1 : 0;
  const underlined = b.kind === 'h' && !ATX.test(src[0]) ? 1 : 0;
  const file = src.slice(head, src.length - (head || underlined));
  const old = wordLines(was), now = wordLines(b);
  if (old.length !== file.length) return null;
  let same = 0, foot = 0;
  while (same < old.length && same < now.length && old[same] === now[same]) same++;
  while (foot < old.length - same && foot < now.length - same && old[old.length - 1 - foot] === now[now.length - 1 - foot]) foot++;
  const build = (patch: boolean) => [
    ...src.slice(0, head),
    ...now.map((words, k) => {
      if (k < same) return file[k];
      if (k >= now.length - foot) return file[k - now.length + old.length];
      const line = now.length === old.length ? file[k] : k ? undefined : file[0];
      const end = line?.endsWith('\r') ? '\r' : '';
      const bare = line?.replace(/\r$/, '');
      // A new line in the block starts where its second one does.
      const lead = bare !== undefined ? leadOf(was, bare, k)
        : file[1] !== undefined ? leadOf(was, file[1], 1)
        : b.kind === 'quote' ? '> ' : b.kind === 'li' ? ' '.repeat(leadOf({ ...b, list: 'bullet' }, file[0], 0).length) : leadOf(was, file[0], 0);
      const kept = patch && bare !== undefined ? patched(bare.slice(lead.length), old[k], words) : null;
      return lead + (kept ?? safeWords(b, words, k)) + end;
    }),
    ...src.slice(src.length - (head || underlined)),
  ];
  for (const patch of [true, false]) {
    const lines = build(patch);
    if (b.kind === 'li' && was.kind === 'li' && b.checked !== was.checked) lines[0] = lines[0].replace(/\[[^\]]\]/, b.checked ? '[x]' : '[ ]');
    const { blocks } = parseMarkdown([...(inItem ? ['- x', ''] : []), ...lines].join('\n'));
    if (blocks.length === (inItem ? 2 : 1) && sameBlock(blocks[blocks.length - 1], b)) return lines;
  }
  return null;
}

/** Whether a block just read is the one that was written. A list's depth is its place, not its lines. */
function sameBlock(x: Block, y: Block): boolean {
  if (x.kind === 'code') return y.kind === 'code' && x.text === y.text && x.lang === y.lang;
  if (x.kind === 'li' && y.kind === 'li' && (x.list !== y.list || x.checked !== y.checked)) return false;
  if (x.kind === 'h' && y.kind === 'h' && x.level !== y.level) return false;
  return isText(x) && isText(y) && x.kind === y.kind && sameRuns(x.runs, y.runs);
}

function blockLines(b: Exclude<Block, ListItem>): string[] {
  switch (b.kind) {
    // A screenplay's line pasted into Markdown is only its words; fountain.ts writes screenplays.
    case 'sp':
    case 'p': return serializeRuns(b.runs).split('\n').map((l, n) => escapeLineStart(l, !n));
    case 'h': {
      // A trailing # would be read as the heading's closing sequence.
      const words = serializeRuns(b.runs).replaceAll('\n', ' ').replace(/#$/, '\\#');
      return ['#'.repeat(b.level) + ' ' + words];
    }
    case 'quote': return serializeRuns(b.runs).split('\n').map(l => (l ? '> ' + escapeLineStart(l) : '>'));
    case 'code': {
      let fence = b.fence || '```';
      // A fence inside the code as long as ours would close it early.
      for (const l of b.text.split('\n')) {
        const m = /^ {0,3}(`{3,}|~{3,})/.exec(l);
        if (m && m[1][0] === fence[0] && m[1].length >= fence.length) fence = fence[0].repeat(m[1].length + 1);
      }
      return [fence + b.lang, ...(b.text ? b.text.split('\n') : []), fence];
    }
    case 'rule': return ['---'];
    case 'raw': return b.text.split('\n');
  }
}

/** The spaces the next item of this list at `depth` has in its file, which an item put before it has to match. */
function siblingIndent(blocks: Block[], n: number, depth: number): number | undefined {
  for (let k = n + 1; k < blocks.length; k++) {
    const b = blocks[k];
    if (isItemCode(b)) continue;
    if (b.kind !== 'li' || b.depth < depth) return undefined;
    if (b.depth === depth && b.read?.depth === depth) return b.read.indent;
  }
  return undefined;
}

/** One list item, and where its level stands for the items after it. `next` is siblingIndent(). */
function itemLines(b: ListItem, src: string[] | null, lists: Level[], next: number | undefined): string[] {
  const record = (level: Level) => {
    lists[b.depth] = level;
    lists.length = b.depth + 1;
  };
  const first = (src?.[0] ?? '').replace(/\r$/, '');
  const m = src ? BULLET.exec(first) ?? NUMBERED.exec(first) : null;
  if (src && m) {
    const words = m[m.length - 1];
    const indent = m[1].length;
    record({ indent, width: first.length - words.length - indent, num: Number(m[2]) || 0, list: b.list });
    return src;
  }
  const parent = lists[Math.min(b.depth, lists.length) - 1];
  const same = lists[b.depth];
  // Its own spaces, else those of the items at its level: the lines round it keep theirs, and would change parent.
  const own = b.read?.depth === b.depth ? b.read.indent : same?.indent ?? next;
  const indent = own !== undefined && (!parent || own > parent.indent) ? own : parent ? parent.indent + parent.width : 0;
  const num = b.list === 'number' ? (same?.list === 'number' && lists.length > b.depth ? same.num + 1 : b.start) : 0;
  const marker = b.list === 'number' ? `${num}${b.delim}` : b.bullet;
  const task = b.list === 'task' ? `[${b.checked ? 'x' : ' '}] ` : '';
  record({ indent, width: marker.length + 1, num, list: b.list });
  const [head, ...rest] = serializeRuns(b.runs).split('\n');
  // Words that start like a task box would read back as one.
  const lead = !task && TASK.test(head + ' ') ? '\\' + head : head;
  const pad = ' '.repeat(indent + marker.length + 1);
  return [' '.repeat(indent) + marker + ' ' + task + lead, ...rest.map(l => pad + escapeLineStart(l))];
}

/**
 * A line of words that would otherwise read as the start of a block, made to
 * read as words. HTML and a link definition open a block only on a paragraph's
 * `first` line, so only there is `<` or `[` escaped.
 */
function escapeLineStart(line: string, first = false): string {
  const cut = line.replace(/^ {4,}/, '   ');
  const lead = /^ */.exec(cut)![0];
  const rest = cut.slice(lead.length);
  if (/^\d{1,9}[.)](\s|$)/.test(rest)) return lead + rest.replace(/^(\d+)/, '$1\\');
  if (/^(#{1,6}(\s|$)|>|[-+*](\s|$)|```|~~~|=+\s*$|\$\$|%%)/.test(rest) || RULE.test(rest)) return lead + '\\' + rest;
  if (first && (HTML_BLOCK.test(rest) || DEFINITION.test(rest))) return lead + '\\' + rest;
  return cut;
}

// ---------------------------------------------------------------------------
// Writing runs
// ---------------------------------------------------------------------------

/** A piece of a line being written: words to escape, source to keep, or a mark opening or closing. */
type Tok =
  | { t: 'text', s: string }
  | { t: 'lit', s: string }
  | { t: 'open' | 'close', m: string, s: string };

const STYLE_KEYS = ['b', 'i', 's', 'hl'] as const;
/** Each paired mark's delimiter, both ends. Italic is chosen per pair (below). */
const DELIM: Record<string, string> = { b: '**', s: '~~', hl: '==' };
/** A mark as a stack entry. A link is one per address: two links side by side are two links. */
const marksList = (r: Run) => [...(r.href ? ['a' + r.href] : []), ...STYLE_KEYS.filter(k => r[k])];

const isWord = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);
const isSpace = (c: string | undefined) => !c || /\s/.test(c);
const PUNCT = /[!-/:-@[-`{-~]/;

/** A code span, its fence one backtick longer than any run of them inside. */
function codeSpan(text: string): string {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map(s => s.length));
  const fence = '`'.repeat(longest + 1);
  const pad = /^`|`$/.test(text) || (/^ .* $/.test(text) && text.trim()) ? ' ' : '';
  return fence + pad + text + pad + fence;
}

/**
 * Runs as inline Markdown. Marks nest, the longest-lasting outermost, so a
 * bold sentence with one italic word is one bold span around one italic one.
 * Space at the edge of a mark moves outside it, where Markdown needs it, and
 * italic is `_` between words and `*` inside one or around an `_`, the one
 * spelling each place reads back as italic.
 */
export function serializeRuns(input: Run[]): string {
  const runs = tidy(input);
  const toks: Tok[] = [];
  let stack: string[] = [];
  runs.forEach((r, k) => {
    const want = new Set(marksList(r));
    let keep = 0;
    while (keep < stack.length && want.has(stack[keep])) keep++;
    for (let j = stack.length - 1; j >= keep; j--) toks.push({ t: 'close', m: stack[j], s: '' });
    stack = stack.slice(0, keep);
    // How many runs from here on carry each mark: the longer, the further out.
    const reach = (m: string) => {
      let n = 0;
      while (runs[k + n] && marksList(runs[k + n]).includes(m)) n++;
      return n;
    };
    const opening = [...want].filter(m => !stack.includes(m)).sort((x, y) => reach(y) - reach(x));
    for (const m of opening) toks.push({ t: 'open', m, s: '' });
    stack.push(...opening);
    toks.push(r.code ? { t: 'lit', s: codeSpan(r.text) } : r.raw ? { t: 'lit', s: r.text } : { t: 'text', s: r.text });
  });
  for (let j = stack.length - 1; j >= 0; j--) toks.push({ t: 'close', m: stack[j], s: '' });

  // Space at the edges of a mark, moved outside it.
  for (let k = 0; k < toks.length; k++) {
    const tk = toks[k];
    if (tk.t !== 'text') continue;
    let j = k;
    while (j > 0 && toks[j - 1].t === 'open') j--;
    const lead = j < k ? /^\s+/.exec(tk.s)?.[0] : undefined;
    if (lead) {
      tk.s = tk.s.slice(lead.length);
      toks.splice(j, 0, { t: 'text', s: lead });
      k++;
    }
    let e = k;
    while (e + 1 < toks.length && toks[e + 1].t === 'close') e++;
    const trail = e > k ? /\s+$/.exec(tk.s)?.[0] : undefined;
    if (trail) {
      tk.s = tk.s.slice(0, -trail.length);
      toks.splice(e + 1, 0, { t: 'text', s: trail });
    }
  }
  // A mark left around nothing is dropped, not written as `****`.
  const clean = toks.filter(tk => tk.t !== 'text' || tk.s);
  for (let k = 0; k + 1 < clean.length; k++) {
    const a = clean[k], z = clean[k + 1];
    if (a.t === 'open' && z.t === 'close' && a.m === z.m) {
      clean.splice(k, 2);
      k = Math.max(-1, k - 2);
    }
  }

  // Delimiters. Italic is decided by the characters around the pair.
  const firstChar = (k: number) => {
    for (let j = k; j < clean.length; j++) {
      const tk = clean[j];
      if (tk.t === 'text' || tk.t === 'lit') return tk.s[0];
      if (tk.m[0] === 'a') return '[';
      if (tk.m !== 'i') return DELIM[tk.m][0];
    }
    return undefined;
  };
  const opens: number[] = [];
  const text = (k: number) => {
    const tk = clean[k];
    return tk.t === 'text' || tk.t === 'lit' ? tk.s : '';
  };
  clean.forEach((tk, k) => {
    if (tk.t === 'open') {
      tk.s = DELIM[tk.m] ?? (tk.m === 'i' ? '' : '[');
      opens.push(k);
    } else if (tk.t === 'close') {
      const at = opens.pop()!;
      if (DELIM[tk.m]) tk.s = DELIM[tk.m];
      else if (tk.m[0] === 'a') tk.s = '](' + tk.m.slice(1) + ')';
      else {
        const before = clean.slice(0, at).map((t, j) => text(j) || t.s).join('').slice(-1);
        const after = firstChar(k + 1);
        // An `_` inside is written bare between letters, and a bare one ends an `_` pair.
        const under = clean.slice(at + 1, k).some((_t, j) => text(at + 1 + j).includes('_'));
        const d = under || isWord(before) || isWord(after) ? '*' : '_';
        clean[at].s = d;
        tk.s = d;
      }
    }
  });

  // Words, escaped against the characters actually around them.
  let out = '';
  let links = 0;
  clean.forEach((tk, k) => {
    if (tk.t === 'open' && tk.m[0] === 'a') links++;
    if (tk.t === 'close' && tk.m[0] === 'a') links--;
    if (tk.t !== 'text') { out += tk.s; return; }
    const next = clean[k + 1];
    // What follows, as far as a `[` here needs to know whether a `](` closes it.
    const rest = links ? null : clean.slice(k + 1).map(t => t.s).join('');
    let s = escapeText(tk.s, out.slice(-1) || undefined, next?.s[0], rest);
    // `!` before a link would make it an image.
    if (s.endsWith('!') && next?.t === 'open' && next.m[0] === 'a') s = s.slice(0, -1) + '\\!';
    out += s;
  });
  return out;
}

/** A web address, up to the next space, or an HTML tag. */
const BARE = /https?:\/\/[^\s<>]+|<\/?[A-Za-z][^<>]*>/g;
/** Whether a stretch of words is read as the words it is, with no mark in it. */
const readsBare = (s: string) =>
  inlineTokens(s).map(t => (t.kind === 'text' ? t.text : t.kind === 'url' || t.kind === 'html' ? t.src : '')).join('') === s;

/**
 * Plain words made safe to write as Markdown, escaping only what would otherwise
 * be read as markup. `rest` is the source written after them, or null inside a
 * link's label, where a bracket is always escaped.
 */
function escapeText(s: string, prev: string | undefined, next: string | undefined, rest: string | null): string {
  let out = '';
  // Inside an address or a tag nothing is escaped: the \ would be part of it.
  const whole = new Map<number, string>();
  for (const m of s.matchAll(BARE)) if (readsBare(m[0]) && (rest !== null || !/[[\]]/.test(m[0]))) whole.set(m.index, m[0]);
  for (let k = 0; k < s.length; k++) {
    const kept = whole.get(k);
    if (kept) { out += kept; k += kept.length - 1; continue; }
    const c = s[k];
    const p = k ? s[k - 1] : prev;
    const n = k + 1 < s.length ? s[k + 1] : next;
    switch (c) {
      case '\\': out += n && PUNCT.test(n) ? '\\\\' : '\\'; break;
      case '*': out += isSpace(p) && isSpace(n) ? '*' : '\\*'; break;
      case '_': out += isWord(p) && isWord(n) ? '_' : '\\_'; break;
      case '`': out += '\\`'; break;
      case '~': out += p === '~' || n === '~' ? '\\~' : '~'; break;
      // Two together would open a highlight.
      case '=': out += p === '=' || n === '=' ? '\\=' : '='; break;
      case '[': out += rest === null || /^[^[\]]*\]\(/.test(s.slice(k + 1) + rest) ? '\\[' : '['; break;
      case ']': out += rest === null ? '\\]' : ']'; break;
      default: out += c;
    }
  }
  return out;
}

/** A file's text as a document, read the way its extension says. */
export const parseDoc = (text: string, plain: boolean) => (plain ? parsePlain(text) : parseMarkdown(text));

/**
 * The document position for a place in the source it was read from: `line`
 * and `col` in the file. Exact for paragraphs and headings, which is what a
 * sticky turned document holds; the end of the document for anything else.
 */
export function posAtSource(doc: Doc, line: number, col: number): Pos {
  const end = { b: doc.blocks.length - 1, o: blockText(doc.blocks[doc.blocks.length - 1]).length };
  if (doc.plain) {
    const b = doc.blocks[line];
    return b ? { b: line, o: Math.min(col, blockText(b).length) } : end;
  }
  for (let n = doc.blocks.length - 1; n >= 0; n--) {
    const b = doc.blocks[n];
    const start = LINE.get(b);
    const src = SOURCE.get(b);
    if (start === undefined || !src || start > line) continue;
    if (line >= start + src.length || (b.kind !== 'p' && b.kind !== 'h')) return end;
    const words = runsText(b.runs).split('\n');
    const row = b.kind === 'h' ? 0 : line - start;
    const lead = b.kind === 'h' ? src[0].length - src[0].replace(/^ {0,3}#{1,6}\s+/, '').length : src[row].length - src[row].trimStart().length;
    let o = 0;
    for (let r = 0; r < row && r < words.length; r++) o += words[r].length + 1;
    return { b: n, o: Math.min(runsLen(b.runs), o + Math.max(0, col - lead)) };
  }
  return end;
}
