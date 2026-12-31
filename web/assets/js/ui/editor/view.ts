// The text editor on screen: model.ts in a contenteditable page with a ribbon
// and find bar. Typing edits the model; IME and phone keyboards type into the
// page and are read back. Built with createElement/createTextNode only (the file
// is foreign); nothing touches the document at import time.

import {
  insertText, deleteRange, splitBlock, joinBackward, joinForward, toggleMark, hasMark, setHeading,
  toggleList, indent, toggleTask, blockShortcut, fenceShortcut, inlineShortcut, insertBlocks, sliceDoc,
  findAll, replaceMatch, replaceAll, wordCount, marksAt, sameRuns, tidy, isText, isAtom, blockLen,
  blockText, ordered, samePos, cmpPos, clampPos, para, withRoom, outlineOf, MATCH_MAX, toLevel, CAPS,
} from './model.ts';
import type { Block, Doc, Edit, ListKind, Level, MarkKey, Marks, Match, OutlineEntry, Pos, Run, SceneEl } from './model.ts';
import { bytesOf, parseDoc, parseMarkdown, serializeDoc, posAtSource } from './markdown.ts';
import {
  parseFountain, serializeFountain, pasteFountain, screenEnter, screenShortcut, setElement, toggleDual, cycleElement,
  screenStats, ELEMENTS,
} from './fountain.ts';
import { keepsLocked, advance, superLock, lockAtEnd, clampToLock, clock, SUPER_MS, VOMIT_MINUTES, VOMIT_INFO } from './vomit.ts';
import { laidOut, offsetOf, posAt, take } from './together.ts';
import type { Laid, Sort } from './together.ts';
import { DOC_FULL, paintCarets, shareText } from '../../canvas/shared-text.ts';
import type { Caret, SharedText } from '../../canvas/shared-text.ts';
import { ask } from '../dialog.ts';
import { SIDEWAYS, copyText, icon, makeEditable, markClosed, readToken } from '../../util.ts';
import { baseMs, fastMs, reducedMotion } from '../../canvas/viewport.ts';
import { toast } from '../../notify.ts';
import { readPref, writePref } from '../../prefs.ts';
import { menuButton, openAnchored } from '../menu.ts';
import type { MenuEntry } from '../menu.ts';

export type EditorOptions = {
  text: string,
  /** A .txt: lines, no formatting. */
  plain: boolean,
  /** A .fountain screenplay: its elements, and the keys that type them. */
  screen?: boolean,
  /** What the page is called, for a screen reader. */
  label: string,
  /** Where the caret starts: a place in the source, or an end. */
  caret?: { line: number, col: number } | 'start' | 'end',
  /** After every change to the document. */
  onChange?: () => void,
  /** Ctrl+S. */
  onSave?: () => void,
  /** Whether the document is ASCII art, which the viewer shows unwrapped. Absent, there is no toggle. */
  ascii?: boolean,
  /** The ASCII art toggle was pressed; `on` is its new state. */
  onAscii?: (on: boolean) => void,
  /** The document's name, shown as the title at the head of the sheet. */
  name?: string,
  /** The name was changed on the sheet. Returns the name kept, which the field then shows. Absent, the field is not shown. */
  onRename?: (name: string) => string,
  /**
   * The document as it reads, drawn beside its source - for a kind of file
   * whose source is not what it says, LaTeX. Absent, there is no preview.
   */
  preview?: (text: string) => Node,
  /** What the preview button is called: the kind of file it shows. */
  previewLabel?: string,
  /** Things to insert at the caret, from a menu on the ribbon: a label and its text, `|` where the caret goes. */
  snippets?: { label: string, text: string }[],
};

export type Editor = {
  el: HTMLElement,
  /** The document as the file's text. */
  text: () => string,
  focus: () => void,
  /** Words typed at the caret as if from the keyboard, a newline being Enter. */
  type: (text: string) => void,
  /** Close the find bar if it is open, and say whether it was. */
  closeFind: () => boolean,
  /** Write in it together with whoever has the card's text open too; null while the board is this person's alone. */
  share: (id: string) => void,
  readonly shared: SharedText | null,
  destroy: () => void,
};

/** How long a pause splits one run of typing into two undo steps. */
const TYPING_GAP_MS = 1200;
/** Undo steps the editor keeps. Each is a whole document, shared where unchanged. */
const UNDO_MAX = 500;
/** Matches painted at once. Past this the bar still counts them all. */
const PAINT_MAX = 2000;
/** A pause in typing this long redraws the preview: long enough to skip mid-word, short enough to feel live. */
const PREVIEW_MS = 350;
/** The status bar's zoom steps. */
const ZOOMS = [0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
const ZOOM_PREF = 'mbrd.editorZoom';
/** Ctrl+wheel travel, in pixels, that makes one zoom step: a mouse notch is 100. */
const ZOOM_WHEEL = 50;
/** The stop nearest a remembered zoom, so a value from an older list still lands on one. */
const nearestZoom = (z: number) =>
  ZOOMS.reduce((best, s) => (Math.abs(s - z) < Math.abs(best - z) ? s : best), 1);

function h<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text?: string): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

/** A run as nodes: its words, wrapped once per mark, the link outermost. */
function runNode(r: Run): Node {
  if (r.raw) {
    const s = h('span', 'ed-raw-run', r.text);
    s.contentEditable = 'false';
    return s;
  }
  let node: Node = document.createTextNode(r.text);
  const wrap = (el: HTMLElement) => { el.append(node); node = el; };
  if (r.code) wrap(h('code'));
  if (r.hl) wrap(h('mark'));
  if (r.s) wrap(h('s'));
  if (r.i) wrap(h('em'));
  if (r.b) wrap(h('strong'));
  if (r.href) {
    // A link is shown, never followed from here: no href, the address in the title.
    const a = h('span', 'ed-link');
    a.dataset.href = r.href;
    a.title = r.href;
    wrap(a);
  }
  return node;
}

/** A block as one element, the only child of the page that stands for it. */
function buildBlock(b: Block, plain: boolean): HTMLElement {
  let el: HTMLElement;
  switch (b.kind) {
    case 'p': el = h(plain ? 'div' : 'p'); break;
    case 'h': el = h(`h${b.level}`); break;
    case 'quote': el = h('blockquote'); break;
    case 'li':
      el = h('div', 'ed-li');
      el.dataset.list = b.list;
      el.style.setProperty('--depth', String(b.depth));
      if (b.list === 'task') {
        if (b.checked) el.dataset.checked = '';
        const box = h('span', 'ed-box');
        box.contentEditable = 'false';
        box.setAttribute('role', 'checkbox');
        box.setAttribute('aria-checked', String(b.checked));
        box.setAttribute('aria-label', 'Done');
        el.append(box);
      }
      break;
    case 'code':
      el = h('pre', 'ed-code');
      if (b.lang) el.dataset.lang = b.lang;
      if (b.text) el.append(document.createTextNode(b.text));
      break;
    case 'rule':
      el = h('div', 'ed-rule');
      el.contentEditable = 'false';
      el.append(h('hr'));
      break;
    case 'raw':
      el = h('pre', 'ed-raw', b.text);
      el.contentEditable = 'false';
      el.title = 'Kept as written';
      break;
    case 'sp':
      // A screenplay's line: its element sets where it sits on the page (editor.css).
      el = h('div', 'ed-sp');
      el.dataset.el = b.el;
      if (b.before.length) el.dataset.gap = '';
      if (b.dual) el.dataset.dual = '';
      if (b.el === 'section') el.dataset.level = String(b.level);
      break;
  }
  el.classList.add('ed-b');
  if (isText(b)) el.append(...b.runs.map(runNode));
  // An empty block needs something to hold its height and the caret, and a
  // block ending in a line break needs one more for that line to show.
  const words = blockText(b);
  if (b.kind !== 'rule' && b.kind !== 'raw' && (!words || words.endsWith('\n'))) el.append(h('br', 'ed-tail'));
  return el;
}

/**
 * Make `a` look like `b` by changing as little of it as possible - a text
 * node's words, an attribute - so the spellchecker and the caret keep their
 * nodes. False when the two are different kinds of node and `a` must be replaced.
 */
function patch(a: Node, b: Node): boolean {
  if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) return false;
  if (a instanceof Text && b instanceof Text) {
    if (a.data !== b.data) a.data = b.data;
    return true;
  }
  if (!(a instanceof Element) || !(b instanceof Element)) return true;
  for (const { name, value } of b.attributes) if (a.getAttribute(name) !== value) a.setAttribute(name, value);
  // A copy: removing from a live attribute list while walking it skips the next one.
  for (const { name } of Array.from(a.attributes)) if (!b.hasAttribute(name)) a.removeAttribute(name);
  const ak = [...a.childNodes], bk = [...b.childNodes];
  bk.forEach((kid, i) => {
    const old = ak[i];
    if (old && patch(old, kid)) return;
    if (old) a.replaceChild(kid, old);
    else a.append(kid);
  });
  for (let i = bk.length; i < ak.length; i++) ak[i].remove();
  return true;
}

/** The runs a block element holds now, its looks read off the elements around each word. */
function scanRuns(el: HTMLElement): Run[] {
  const out: Run[] = [];
  const walk = (node: Node, m: Marks) => {
    for (const c of node.childNodes) {
      if (c instanceof Text) { if (c.data) out.push({ ...m, text: c.data }); continue; }
      if (!(c instanceof HTMLElement) || c.tagName === 'BR' || c.classList.contains('ed-box')) continue;
      if (c.classList.contains('ed-raw-run')) { out.push({ ...m, text: c.textContent ?? '', raw: true }); continue; }
      const next = { ...m };
      const tag = c.tagName;
      if (tag === 'STRONG' || tag === 'B') next.b = true;
      if (tag === 'EM' || tag === 'I') next.i = true;
      if (tag === 'S' || tag === 'DEL' || tag === 'STRIKE') next.s = true;
      if (tag === 'CODE') next.code = true;
      if (tag === 'MARK') next.hl = true;
      if (c.classList.contains('ed-link') && c.dataset.href) next.href = c.dataset.href;
      walk(c, next);
    }
  };
  walk(el, {});
  return tidy(out);
}

/**
 * The block an element shows now. The same object when nothing in it moved,
 * which is what keeps an untouched block's source lines (markdown.ts).
 */
function readBlock(el: HTMLElement, was: Block | undefined): Block {
  if (!was) return para(scanRuns(el));
  if (isText(was)) {
    const runs = scanRuns(el);
    return sameRuns(runs, was.runs) ? was : { ...was, runs };
  }
  if (was.kind === 'code') {
    const text = [...el.childNodes].map(c => (c instanceof Text ? c.data : '')).join('');
    return text === was.text ? was : { ...was, text };
  }
  return was;
}

export function mountEditor(opts: EditorOptions): Editor {
  const screen = !!opts.screen;
  /** What the text was last read as, untouched, for reading only what changed of it (together.ts). */
  let read: Doc = screen ? parseFountain(opts.text) : parseDoc(opts.text, opts.plain);
  let doc: Doc = withRoom(read);
  const plain = opts.plain || screen;
  const sort: Sort = screen ? 'screen' : opts.plain ? 'plain' : 'markdown';
  /** The document as its file says it. */
  const write = (d: Doc) => (screen ? serializeFountain(d) : serializeDoc(d));

  const root = h('div', 'ed');
  if (screen) root.classList.add('is-screen');
  else if (plain) root.classList.add('is-plain');
  // The preview pane, made here so a change before the ribbon is built can already ask for it.
  const preview = h('div', 'ed-preview');
  preview.hidden = true;
  preview.setAttribute('aria-label', 'Preview');
  // Dressed as the viewer's reading page (viewer.css), so the preview and the read view are one look.
  const previewPage = h('div', 'ed-preview-page viewer-md');
  preview.append(previewPage);
  let previewTimer = 0;
  /** The preview drawn again from the document as it stands, holding its scroll. */
  const paintPreview = () => {
    if (!opts.preview || preview.hidden) return;
    const top = preview.scrollTop;
    previewPage.replaceChildren(opts.preview(write(doc)));
    preview.scrollTop = top;
  };
  const queuePreview = () => {
    if (!opts.preview || preview.hidden) return;
    clearTimeout(previewTimer);
    previewTimer = window.setTimeout(paintPreview, PREVIEW_MS);
  };
  const scroller = h('div', 'ed-scroll');
  const page = h('div', 'ed-page');
  makeEditable(page);
  page.spellcheck = true;
  page.setAttribute('role', 'textbox');
  page.setAttribute('aria-multiline', 'true');
  page.setAttribute('aria-label', opts.label);
  // The sheet is the paper: the document's name at its head, as a title, and the page under it.
  const sheet = h('div', 'ed-sheet');
  // A textarea so a long name wraps; still one line of text.
  const nameField = h('textarea', 'ed-name');
  nameField.rows = 1;
  nameField.value = opts.name ?? '';
  nameField.placeholder = 'Untitled';
  nameField.spellcheck = false;
  nameField.setAttribute('aria-label', 'Document name');
  nameField.hidden = !opts.onRename;
  let named = nameField.value;
  /** The name as typed, handed over once it changed; the field then shows what the board kept. */
  const commitName = () => {
    if (!opts.onRename || nameField.value.trim() === named) return;
    named = opts.onRename(nameField.value.trim());
    nameField.value = named;
    fitName();
  };
  /** The field as tall as its lines, measured again whenever its width or its words change. */
  const fitName = () => {
    nameField.style.height = 'auto';
    nameField.style.height = `${nameField.scrollHeight}px`;
  };
  nameField.addEventListener('input', () => {
    if (/[\r\n]/.test(nameField.value)) nameField.value = nameField.value.replace(/\s*[\r\n]+\s*/g, ' ');
    fitName();
  });
  const nameSize = new ResizeObserver(fitName);
  nameSize.observe(sheet);
  nameField.addEventListener('change', commitName);
  nameField.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitName();
      page.focus({ preventScroll: true });
      setSel(...lastSel);
    } else if (e.key === 'Escape' && nameField.value.trim() !== named) {
      // Escape takes back an unsaved name first, and closes the document only after.
      e.preventDefault();
      e.stopPropagation();
      markClosed(e);
      nameField.value = named;
      fitName();
    }
  });
  sheet.append(nameField, page);
  scroller.append(sheet);
  // The sheet's margins are paper too: a press there writes where the caret last was.
  sheet.addEventListener('pointerdown', e => {
    if (e.target !== sheet) return;
    e.preventDefault();
    page.focus({ preventScroll: true });
    setSel(...lastSel);
  });

  /** The block each child of the page was built for. */
  const shown = new WeakMap<Element, Block>();

  // -------------------------------------------------------------------------
  // Positions
  // -------------------------------------------------------------------------

  const blockEl = (n: number) => {
    const el = page.children[n];
    return el instanceof HTMLElement ? el : undefined;
  };
  /** The page's children, each one block. */
  const blockEls = () => Array.from(page.children).filter(el => el instanceof HTMLElement);

  /** A DOM place as a document position, measured in the document `against`. */
  const posOf = (node: Node, off: number, against = doc): Pos => {
    if (node === page) {
      const n = Math.min(off, against.blocks.length - 1);
      return off >= against.blocks.length ? { b: n, o: blockLen(against.blocks[n]) } : { b: n, o: 0 };
    }
    let top: Node | null = node;
    while (top && top.parentNode !== page) top = top.parentNode;
    if (!(top instanceof HTMLElement)) return { b: 0, o: 0 };
    const b = Array.prototype.indexOf.call(page.children, top);
    const r = document.createRange();
    r.setStart(top, 0);
    r.setEnd(node, off);
    return clampPos(against, { b, o: r.toString().length });
  };

  /**
   * The DOM place for `o` characters into a block. Between two runs it takes
   * the end of the first; never inside a raw run, which cannot hold a caret.
   */
  const pointAt = (el: HTMLElement, o: number): [Node, number] => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let p = o;
    let last: Text | null = null;
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (!(text instanceof Text)) continue;
      const raw = text.parentElement?.closest('.ed-raw-run');
      if (raw) {
        const at = Array.prototype.indexOf.call(raw.parentNode!.childNodes, raw);
        if (p <= 0) return [raw.parentNode!, at];
        if (p <= text.length) return [raw.parentNode!, at + 1];
        p -= text.length;
        continue;
      }
      if (p <= text.length) return [text, p];
      p -= text.length;
      last = text;
    }
    if (last) return [last, last.length];
    const box = el.querySelector(':scope > .ed-box');
    return [el, box ? 1 : 0];
  };

  /** The selection as document positions, or null when it is not in the page. */
  const readSel = (against = doc): { anchor: Pos, focus: Pos } | null => {
    const s = getSelection();
    if (!s?.anchorNode || !s.focusNode || !page.contains(s.anchorNode) || !page.contains(s.focusNode)) return null;
    return { anchor: posOf(s.anchorNode, s.anchorOffset, against), focus: posOf(s.focusNode, s.focusOffset, against) };
  };

  /** Where the selection last was in the page - what a toolbar press acts on. */
  let lastSel: [Pos, Pos] = [{ b: 0, o: 0 }, { b: 0, o: 0 }];
  const range = (): [Pos, Pos] => {
    const s = readSel();
    if (s) lastSel = ordered(s.anchor, s.focus);
    return [clampPos(doc, lastSel[0]), clampPos(doc, lastSel[1])];
  };

  const setSel = (from: Pos, to: Pos = from) => {
    const a = blockEl(from.b), z = blockEl(to.b);
    if (!a || !z) return;
    const [an, ao] = pointAt(a, from.o);
    const [zn, zo] = pointAt(z, to.o);
    getSelection()?.setBaseAndExtent(an, ao, zn, zo);
    lastSel = ordered(from, to);
  };

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------

  /**
   * The page brought up to `doc`. A block the document still holds keeps its
   * element; a new one takes over the element of the block it replaced when
   * the two are the same kind, patched rather than rebuilt. True if anything moved.
   */
  const render = (): boolean => {
    let moved = false;
    const keep = new Set(doc.blocks);
    const kept = new Map<Block, HTMLElement>();
    const spare: HTMLElement[] = [];
    for (const el of blockEls()) {
      const b = shown.get(el);
      if (b && keep.has(b) && !kept.has(b)) kept.set(b, el);
      else spare.push(el);
    }
    let s = 0;
    const els = doc.blocks.map(b => {
      const have = kept.get(b);
      if (have) return have;
      const fresh = buildBlock(b, plain);
      const reuse = spare[s];
      if (reuse && reuse.tagName === fresh.tagName) {
        s++;
        if (!reuse.isEqualNode(fresh)) { patch(reuse, fresh); moved = true; }
        shown.set(reuse, b);
        return reuse;
      }
      moved = true;
      shown.set(fresh, b);
      return fresh;
    });
    els.forEach((el, n) => {
      if (page.children[n] !== el) { page.insertBefore(el, page.children[n] ?? null); moved = true; }
    });
    while (page.children.length > els.length) { page.lastElementChild!.remove(); moved = true; }
    numberItems();
    return moved;
  };

  /** Each numbered item's number, counted the way markdown.ts writes it. */
  const numberItems = () => {
    const at: number[] = [];
    const kind: (ListKind | undefined)[] = [];
    doc.blocks.forEach((b, n) => {
      if (b.kind !== 'li') { at.length = 0; kind.length = 0; return; }
      const same = kind[b.depth];
      at[b.depth] = b.list === 'number' ? (same === 'number' && at.length > b.depth ? at[b.depth] + 1 : b.start) : 0;
      kind[b.depth] = b.list;
      at.length = b.depth + 1;
      kind.length = b.depth + 1;
      const el = blockEl(n);
      const label = b.list === 'number' ? `${at[b.depth]}${b.delim}` : '';
      if (el && (el.dataset.n ?? '') !== label) {
        if (label) el.dataset.n = label;
        else delete el.dataset.n;
      }
    });
  };

  type Snap = { doc: Doc, sel: [Pos, Pos] };
  const undos: Snap[] = [];
  const redos: Snap[] = [];
  let lastKind = '';
  let lastAt = 0;

  /** The document before a change of `kind`. Typing within a word, without a pause, is one step. */
  const remember = (kind: string, sel: [Pos, Pos] = lastSel) => {
    const now = Date.now();
    if (kind !== 'type' || lastKind !== 'type' || now - lastAt > TYPING_GAP_MS) {
      undos.push({ doc, sel });
      if (undos.length > UNDO_MAX) undos.shift();
    }
    redos.length = 0;
    lastKind = kind;
    lastAt = now;
  };

  const travel = (from: Snap[], to: Snap[]) => {
    // Undo would reach behind the lock, which is the one thing Vomit Mode forbids.
    if (vomit) return;
    if (shared) {
      if (from === undos) shared.undo(); else shared.redo();
      return;
    }
    const snap = from.pop();
    if (!snap) return;
    to.push({ doc, sel: range() });
    doc = snap.doc;
    render();
    setSel(...snap.sel);
    lastKind = '';
    changed();
  };

  // -------------------------------------------------------------------------
  // The same document open on other machines (canvas/shared-text.ts)
  // -------------------------------------------------------------------------

  let shared: SharedText | null = null;
  let theirs: readonly Caret[] = [];
  /** The document as its file says it, worked out once for each. */
  let last: { doc: Doc, laid: Laid } | null = null;
  const laid = (): Laid => {
    if (last?.doc !== doc) last = { doc, laid: laidOut(doc, sort) };
    return last.laid;
  };
  const paintTheirs = () => paintCarets(sheet, theirs, off => {
    const at = posAt(doc, laid(), off), el = blockEl(at.b);
    if (!el) return null;
    const r = document.createRange();
    r.setStart(...pointAt(el, at.o));
    const box = r.getClientRects()[0];
    if (box) return box;
    // An empty line has no letter to measure: its own box, a line high.
    const own = el.getBoundingClientRect();
    return new DOMRect(own.left, own.top, 0, Math.min(own.height, parseFloat(getComputedStyle(el).lineHeight) || own.height));
  });
  const theirSize = new ResizeObserver(() => { if (theirs.length) paintTheirs(); });

  const share = (id: string) => {
    shared = shareText(id, 'doc', { text: laid().text, looks: [] }, {
      take(now, _move, at) {
        const sel = readSel(), went = take(doc, now.text, sort, read), was = lastSel;
        doc = went.doc;
        read = went.read;
        lastSel = [went.place(was[0]), went.place(was[1])];
        if (pendingAt) pendingAt = went.place(pendingAt);
        if (vomit) vomit.lock = went.place(vomit.lock);
        render();
        if (at !== undefined) lastSel = [posAt(doc, laid(), at), posAt(doc, laid(), at)];
        if (at !== undefined && sel) setSel(...lastSel);
        else if (sel) setSel(went.place(sel.anchor), went.place(sel.focus));
        repainted();
      },
      carets(list) { theirs = list; paintTheirs(); },
      ended() { shared = null; opts.onChange?.(); paintHistory(); },
    });
    if (shared) theirSize.observe(page);
    paintHistory();
  };

  // -------------------------------------------------------------------------
  // Applying edits
  // -------------------------------------------------------------------------

  /** Marks set with nothing selected, waiting for what is typed next, and where the caret was then. */
  let pending: Marks | null = null;
  let pendingAt: Pos | null = null;

  /** The file's size at the last pause. */
  let known = bytesOf(opts.text), saidFull = 0;
  /** Whether `next` would take a document others have open too past the most there is for that. Measured only near it, or for what can jump there. */
  const full = (next: Doc, kind: string): boolean => {
    if (!shared) return false;
    if (kind !== 'paste' && kind !== 'replace' && known < DOC_FULL - 50_000) return false;
    const size = bytesOf(write(next));
    // One already over may still be made shorter.
    if (size <= DOC_FULL || size <= bytesOf(write(doc))) return false;
    if (Date.now() - saidFull > 4000) toast('1 MB is the most for writing together', 'error');
    saidFull = Date.now();
    return true;
  };

  /** An edit made, or refused when it would change locked text or make a shared document too large. True if it was made. */
  const apply = (e: Edit | null, kind: string, before?: [Pos, Pos]): boolean => {
    if (!e) return false;
    if ((vomit && !keepsLocked(doc, e.doc, vomit.lock)) || (e.doc !== doc && full(e.doc, kind))) {
      setSel(...range());
      return false;
    }
    if (e.doc !== doc) {
      remember(kind, before ?? range());
      doc = e.doc;
    }
    render();
    setSel(e.from, e.to);
    changed();
    return true;
  };

  let countTimer = 0;
  const changed = () => {
    opts.onChange?.();
    shared?.edit({ text: laid().text, looks: [] }, offsetOf(doc, laid(), clampPos(doc, lastSel[1])));
    repainted();
  };
  /** What follows from the document being another. */
  const repainted = () => {
    queuePreview();
    clearTimeout(countTimer);
    countTimer = window.setTimeout(() => { known = bytesOf(write(doc)); paintCount(); }, 250);
    if (!find.hidden) runFind(true);
    scheduleReflect();
    paintHistory();
    if (vomit) {
      paintLock();
      armSuper();
    }
  };

  /** A character or a word typed over the selection, then asked whether it was a shortcut. */
  const typeText = (text: string, a: Pos, z: Pos) => {
    // A scene heading, a name and a transition are written in capitals, whatever the keyboard sends.
    const line = doc.blocks[a.b];
    if (line?.kind === 'sp' && CAPS.has(line.el)) text = text.toUpperCase();
    const marks = pending && pendingAt && samePos(pendingAt, a) ? pending : undefined;
    const typed = insertText(doc, a, z, text, marks);
    if (!apply(typed, text === ' ' ? 'space' : 'type', [a, z])) return;
    if (marks) pendingAt = typed.from;
    afterTyping(text);
    settle();
  };

  /** Markdown typed out becomes what it means, as its own undo step so Ctrl+Z gives the characters back. */
  const afterTyping = (text: string) => {
    const at = range()[0];
    if (screen) {
      const made = screenShortcut(doc, at);
      if (made) apply(made, 'shortcut');
      return;
    }
    if (text.endsWith(' ')) {
      const block = blockShortcut(doc, at);
      if (block) { apply(block, 'shortcut'); return; }
    }
    const inline = inlineShortcut(doc, at);
    if (inline && apply(inline, 'shortcut')) {
      const b = doc.blocks[inline.from.b];
      const next = isText(b) ? marksAt(b.runs, inline.from.o) : {};
      delete next[inline.exit];
      pending = next;
      pendingAt = inline.from;
    }
  };

  const enter = (soft: boolean) => {
    const [a, z] = range();
    const b = doc.blocks[a.b];
    if (screen) apply(screenEnter(doc, a, z, soft), 'enter');
    else if (soft && !plain && (b.kind === 'p' || b.kind === 'li' || b.kind === 'quote')) apply(insertText(doc, a, z, '\n'), 'enter');
    else apply((samePos(a, z) && fenceShortcut(doc, a)) || splitBlock(doc, a, z), 'enter');
    settle();
  };

  /** The length of the character before or after `o`, a whole emoji or accented letter. */
  const charLen = (text: string, o: number, back: boolean): number => {
    // Firefox before 125 has no Segmenter; a code point is the fallback.
    if (typeof Intl.Segmenter === 'function') {
      // Only the text round the caret: a file of one long line is slow to segment whole.
      const from = Math.max(0, o - 64);
      for (const s of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text.slice(from, o + 64))) {
        const start = from + s.index;
        const end = start + s.segment.length;
        if (back ? end === o : start === o) return s.segment.length;
        if (back ? end > o : start > o) break;
      }
    }
    const cp = back ? text.codePointAt(o - 2) : text.codePointAt(o);
    return cp !== undefined && cp > 0xffff ? 2 : 1;
  };

  /** How far a word or line delete reaches from `o`. */
  const reach = (text: string, o: number, type: string): number => {
    const back = type.includes('Backward');
    if (type.includes('Line')) return back ? o - (text.lastIndexOf('\n', o - 1) + 1) : (text.indexOf('\n', o) + 1 || text.length + 1) - 1 - o;
    if (type.includes('Word')) {
      const m = back ? /[\p{L}\p{N}_]*[^\p{L}\p{N}_\n]*$/u.exec(text.slice(0, o)) : /^[^\p{L}\p{N}_\n]*[\p{L}\p{N}_]*/u.exec(text.slice(o));
      return Math.max(1, m?.[0].length ?? 1);
    }
    return charLen(text, o, back);
  };

  const erase = (type: string) => {
    const [a, z] = range();
    if (!samePos(a, z)) { apply(deleteRange(doc, a, z), 'delete'); return; }
    const b = doc.blocks[a.b];
    const back = type.includes('Backward');
    if (back && a.o === 0) { apply(joinBackward(doc, a), 'join'); return; }
    if (!back && a.o >= blockLen(b)) { apply(joinForward(doc, a), 'join'); return; }
    const text = blockText(b);
    const n = Math.min(reach(text, a.o, type), back ? a.o : text.length - a.o);
    const other = { b: a.b, o: back ? a.o - n : a.o + n };
    apply(deleteRange(doc, a, other), type.includes('Content') ? 'type' : 'delete');
  };

  const mark = (key: MarkKey) => {
    const [a, z] = range();
    if (plain) return;
    if (samePos(a, z)) {
      // Nothing selected: the look of what is typed next.
      const b = doc.blocks[a.b];
      const base = pending && pendingAt && samePos(pendingAt, a) ? pending : isText(b) ? marksAt(b.runs, a.o) : {};
      const next = { ...base };
      if (next[key]) delete next[key];
      else next[key] = true;
      pending = next;
      pendingAt = a;
      scheduleReflect();
      return;
    }
    apply(toggleMark(doc, a, z, key), 'format');
  };

  const heading = (level: Level) => { const [a, z] = range(); apply(setHeading(doc, a, z, level), 'format'); };
  const list = (kind: ListKind) => { const [a, z] = range(); apply(toggleList(doc, a, z, kind), 'format'); };
  const element = (el: SceneEl) => { const [a, z] = range(); apply(setElement(doc, a, z, el), 'format'); };
  const dual = () => { const [a, z] = range(); apply({ doc: toggleDual(doc, a), from: a, to: z }, 'format'); };
  /** The element the caret is in, in a screenplay. */
  const elementAt = (): SceneEl | null => {
    const b = doc.blocks[clampPos(doc, lastSel[0]).b];
    return b?.kind === 'sp' ? b.el : null;
  };

  // -------------------------------------------------------------------------
  // Reading back an IME's or a phone keyboard's typing
  // -------------------------------------------------------------------------

  let composing = false;
  /** The selection when the browser was last allowed to type, for the undo step it makes. */
  let typedFrom: [Pos, Pos] | null = null;
  let lastInput = '';

  const absorb = () => {
    const kids = blockEls();
    let next: Doc;
    if (kids.length !== doc.blocks.length || kids.some(el => !shown.has(el))) {
      // The browser changed the page's shape: every block read back.
      next = { ...doc, blocks: kids.map(el => readBlock(el, shown.get(el))) };
      if (!next.blocks.length) next = { ...doc, blocks: [para([], [])] };
    } else {
      const s = getSelection();
      const at = s?.focusNode && page.contains(s.focusNode) ? posOf(s.focusNode, s.focusOffset) : null;
      const blocks = doc.blocks.slice();
      for (const n of new Set([at?.b ?? 0, (typedFrom?.[0].b ?? 0)])) {
        if (kids[n]) blocks[n] = readBlock(kids[n], doc.blocks[n]);
      }
      next = blocks.every((b, n) => b === doc.blocks[n]) ? doc : { ...doc, blocks };
    }
    const locked = vomit && !keepsLocked(doc, next, vomit.lock);
    if (locked || (next !== doc && full(next, 'type'))) {
      // A keyboard reached behind the lock - a correction undone, a word
      // replaced whole. The page is put back as the document still has it.
      const from = typedFrom?.[0] ?? lastSel[0], back = vomit ? clampToLock(vomit.lock, from) : from;
      typedFrom = null;
      page.replaceChildren();
      render();
      setSel(back);
      return;
    }
    if (next !== doc) {
      remember('type', typedFrom ?? lastSel);
      doc = next;
      kids.forEach((el, n) => { if (doc.blocks[n]) shown.set(el, doc.blocks[n]); });
    }
    typedFrom = null;
    const sel = readSel();
    if (render() && sel) setSel(sel.anchor, sel.focus);
    else if (sel) lastSel = ordered(sel.anchor, sel.focus);
    if (lastInput.startsWith('insert')) afterTyping(lastInput === 'insertText' ? ' ' : '');
    changed();
    settle();
  };

  // -------------------------------------------------------------------------
  // Events on the page
  // -------------------------------------------------------------------------

  let shiftHeld = false;

  const onBeforeInput = (e: InputEvent) => {
    const t = e.inputType;
    lastInput = t;
    if (t === 'historyUndo' || t === 'historyRedo') {
      e.preventDefault();
      if (t === 'historyUndo') travel(undos, redos);
      else travel(redos, undos);
      return;
    }
    if (t.startsWith('format') || t === 'insertFromDrop' || t === 'deleteByDrag') { e.preventDefault(); return; }
    if (composing || e.isComposing) return;
    const sel = readSel();
    if (!sel) return;
    const [a, z] = ordered(sel.anchor, sel.focus);
    lastSel = [a, z];
    if (t === 'insertParagraph' || t === 'insertLineBreak') {
      e.preventDefault();
      enter(t === 'insertLineBreak' && shiftHeld);
      return;
    }
    if (t === 'insertText' && e.cancelable) {
      e.preventDefault();
      typeText(e.data ?? '', a, z);
      return;
    }
    if (t.startsWith('delete') && e.cancelable) {
      e.preventDefault();
      erase(t);
      return;
    }
    // Anything else (spelling suggestion, keyboard replacement) the browser
    // does, and `input` reads it back.
    typedFrom = [a, z];
  };

  const onInput = (e: Event) => {
    if (composing || (e instanceof InputEvent && e.isComposing)) return;
    absorb();
  };
  const onCompStart = () => {
    composing = true;
    const s = readSel();
    typedFrom = s ? ordered(s.anchor, s.focus) : lastSel;
    shared?.hold(true);
  };
  const onCompEnd = () => {
    composing = false;
    lastInput = 'insertCompositionText';
    absorb();
    shared?.hold(false);
  };

  const onKey = (e: KeyboardEvent) => {
    shiftHeld = e.shiftKey;
    if (composing || e.isComposing) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    let done = true;
    if (e.key === 'Enter' && !mod) enter(e.shiftKey);
    else if (screen && e.key === 'Tab' && !mod && !e.altKey) {
      const now = elementAt();
      if (now) element(cycleElement(now, e.shiftKey));
      // AltGr says Ctrl+Alt on Windows, and types the [ # ~ of many keyboards.
    } else if (screen && mod && e.altKey && !e.getModifierState('AltGraph') && /^Digit[1-8]$/.test(e.code)) {
      // Ctrl+Alt, not Ctrl alone: a browser keeps Ctrl+1 to 8 for its tabs.
      const pick = ELEMENTS.find(x => x.key === e.code.slice(5));
      if (pick) element(pick.el);
    } else if (screen && mod && !e.altKey && !e.shiftKey && key === 'd') dual();
    else if (e.key === 'Tab' && !mod && !e.altKey && doc.blocks[range()[0].b]?.kind === 'li') {
      const [a, z] = range();
      apply(indent(doc, a, z, e.shiftKey ? -1 : 1) ?? { doc, from: a, to: z }, 'format');
    } else if (!mod) done = false;
    else if (key === 'z' && !e.shiftKey) travel(undos, redos);
    else if ((key === 'z' && e.shiftKey) || key === 'y') travel(redos, undos);
    else if (key === 'b' && !e.shiftKey) mark('b');
    else if (key === 'i' && !e.shiftKey) mark('i');
    else if (key === 'x' && e.shiftKey) mark('s');
    else if (key === 'h' && e.shiftKey && !e.altKey) mark('hl');
    else if (e.altKey && /^[0-6]$/.test(e.key)) {
      const [a, z] = range();
      const b = doc.blocks[a.b];
      if (e.key === '0') { if (b.kind === 'h') apply(setHeading(doc, a, z, b.level), 'format'); }
      else heading(toLevel(Number(e.key)));
    } else if (e.shiftKey && e.code === 'Digit7') list('number');
    else if (e.shiftKey && e.code === 'Digit8') list('bullet');
    else if (e.shiftKey && e.code === 'Digit9') list('task');
    else done = false;
    if (done) { e.preventDefault(); e.stopPropagation(); }
  };

  /** Text from the clipboard at the selection: as Markdown, unless the page is plain or the caret is in code. */
  const pasteText = (raw: string | undefined) => {
    const text = raw?.replace(/\r\n?/g, '\n');
    if (!text) return;
    const [a, z] = range();
    if (screen && text.includes('\n')) apply(pasteFountain(doc, a, z, text), 'paste');
    else if (plain || doc.blocks[a.b]?.kind === 'code') apply(insertText(doc, a, z, text), 'paste');
    else apply(insertBlocks(doc, a, z, parseMarkdown(text).blocks), 'paste');
    settle();
  };
  const onPaste = (e: ClipboardEvent) => {
    e.preventDefault();
    pasteText(e.clipboardData?.getData('text/plain'));
  };

  /** The selection as the file will say it, or '' when nothing is selected. */
  const selected = () => {
    const [a, z] = range();
    const b = doc.blocks[a.b];
    // Part of one line of a script, or of one block of code, is its bare words.
    if (a.b === z.b && (screen || b.kind === 'code') && z.o - a.o < blockLen(b)) return blockText(b).slice(a.o, z.o);
    return samePos(a, z) ? '' : write(sliceDoc(doc, a, z));
  };
  /** The clipboard gets the selection's Markdown, which is what the file will say. */
  const copyOut = (e: ClipboardEvent, cut: boolean) => {
    const text = selected();
    if (!text || !e.clipboardData) return;
    e.preventDefault();
    e.clipboardData.setData('text/plain', text);
    if (cut) apply(deleteRange(doc, ...range()), 'delete');
  };
  const onCopy = (e: ClipboardEvent) => copyOut(e, false);
  const onCut = (e: ClipboardEvent) => copyOut(e, true);

  /** A task's box, ticked by a press on it rather than by the caret. */
  const onPointerDown = (e: PointerEvent) => {
    const box = e.target instanceof Element ? e.target.closest('.ed-box') : null;
    if (!box) return;
    e.preventDefault();
    const n = Array.prototype.indexOf.call(page.children, box.parentElement);
    if (n < 0) return;
    const [a, z] = range();
    apply({ doc: toggleTask(doc, n), from: a, to: z }, 'format');
  };

  const onSelect = () => {
    const s = readSel();
    if (!s) return;
    lastSel = ordered(s.anchor, s.focus);
    // The caret cannot go behind the lock: a click, an arrow or a drag there lands on it.
    if (vomit && cmpPos(lastSel[0], vomit.lock) < 0) {
      setSel(clampToLock(vomit.lock, lastSel[0]), clampToLock(vomit.lock, lastSel[1]));
      return;
    }
    if (pendingAt && !(samePos(lastSel[0], pendingAt) && samePos(lastSel[1], pendingAt))) {
      pending = null;
      pendingAt = null;
    }
    if (shared && !composing) shared.caret(offsetOf(doc, laid(), clampPos(doc, lastSel[0])), offsetOf(doc, laid(), clampPos(doc, lastSel[1])));
    scheduleReflect();
  };

  page.addEventListener('beforeinput', onBeforeInput);
  page.addEventListener('input', onInput);
  page.addEventListener('compositionstart', onCompStart);
  page.addEventListener('compositionend', onCompEnd);
  page.addEventListener('keydown', onKey);
  page.addEventListener('paste', onPaste);
  page.addEventListener('copy', onCopy);
  page.addEventListener('cut', onCut);
  page.addEventListener('pointerdown', onPointerDown);
  document.addEventListener('selectionchange', onSelect);

  // -------------------------------------------------------------------------
  // The bar
  // -------------------------------------------------------------------------

  const bar = h('div', 'ed-bar');
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Formatting');
  // No control may take focus from the page, or the selection it acts on goes with it.
  bar.addEventListener('mousedown', e => { if (!(e.target instanceof HTMLInputElement)) e.preventDefault(); });

  /** A segment of the bar: a glyph, a word, or a glyph with its word as the board's toolbar has them. */
  const button = (label: string, run: () => void, face: { text?: string, icon?: string, word?: string, cls?: string }) => {
    const b = h('button', 'ed-btn' + (face.cls ? ' ' + face.cls : ''));
    b.type = 'button';
    b.title = label;
    b.setAttribute('aria-label', label);
    if (face.icon) {
      b.append(icon(face.icon));
      if (face.word) b.append(h('span', 'ed-btn-word', face.word));
    } else b.textContent = face.text ?? '';
    b.addEventListener('click', run);
    return b;
  };
  /** A group of the ribbon: its commands, and its name for a screen reader. */
  const group = (label: string, ...kids: HTMLElement[]) => {
    const g = h('div', 'ed-group');
    g.setAttribute('role', 'group');
    g.setAttribute('aria-label', label);
    const body = h('div', 'ed-group-body');
    body.append(...kids);
    g.append(body);
    return g;
  };
  /** Small commands stacked one over another. */
  const stack = (...kids: HTMLElement[]) => {
    const s = h('div', 'ed-stack');
    s.append(...kids);
    return s;
  };
  /** A tile of a gallery: a sample of what the line will look like, which is what pressing it makes it. */
  const tile = (label: string, sample: string, run: () => void) => {
    const t = h('button', 'ed-tile');
    t.type = 'button';
    t.title = label;
    t.setAttribute('aria-label', label);
    t.append(h('span', 'ed-tile-sample', sample));
    t.addEventListener('click', run);
    return t;
  };

  const undoBtn = button('Undo (Ctrl+Z)', () => travel(undos, redos), { icon: 'i-undo', word: 'Undo' });
  const redoBtn = button('Redo (Ctrl+Y)', () => travel(redos, undos), { icon: 'i-redo', word: 'Redo' });
  const canUndo = () => !vomit && (shared ? shared.canUndo : !!undos.length);
  const canRedo = () => !vomit && (shared ? shared.canRedo : !!redos.length);
  /** Undo and Redo greyed when there is nothing to take back, and for the whole of a Vomit Mode session. */
  const paintHistory = () => {
    undoBtn.disabled = !canUndo();
    redoBtn.disabled = !canRedo();
  };

  // The Styles gallery.
  const levels: Level[] = [1, 2, 3];
  /** Back to a paragraph from a heading. Lists and quotes have their own ways out. */
  const normal = () => {
    const [a, z] = range();
    const b = doc.blocks[a.b];
    if (b?.kind === 'h') apply(setHeading(doc, a, z, b.level), 'format');
  };
  /** A heading of `level`. A style is set, not toggled: pressing the one already on does nothing. */
  const setLevel = (level: Level) => {
    const b = doc.blocks[clampPos(doc, lastSel[0]).b];
    if (b?.kind !== 'h' || b.level !== level) heading(level);
  };
  const styleTiles: [string, HTMLButtonElement][] = [
    ['p', tile('Normal text (Ctrl+Alt+0)', 'Normal', normal)],
    ...levels.map((level): [string, HTMLButtonElement] =>
      [`h${level}`, tile(`Heading ${level} (Ctrl+Alt+${level})`, `Heading ${level}`, () => setLevel(level))]),
  ];
  for (const [key, t] of styleTiles) t.dataset.style = key;
  /** The tile the block under the caret wears: its heading level, or Normal for a paragraph. */
  const styleKey = (b: Block | undefined) => (b?.kind === 'h' ? `h${b.level}` : b?.kind === 'p' ? 'p' : '');
  /** The line's style in a word, for the phone's Style button. */
  const styleName = (b: Block | undefined) =>
    b?.kind === 'h' ? `Heading ${b.level}` : b?.kind === 'li' ? 'List' : b?.kind === 'quote' ? 'Quote' : b?.kind === 'code' ? 'Code' : 'Normal';
  const marks: [MarkKey, HTMLButtonElement][] = [
    ['b', button('Bold (Ctrl+B)', () => mark('b'), { text: 'B', cls: 'ed-bold' })],
    ['i', button('Italic (Ctrl+I)', () => mark('i'), { text: 'i', cls: 'ed-italic' })],
    ['s', button('Strikethrough (Ctrl+Shift+X)', () => mark('s'), { text: 'S', cls: 'ed-strike' })],
    ['hl', button('Highlight (Ctrl+Shift+H)', () => mark('hl'), { text: 'H', cls: 'ed-highlight' })],
  ];
  const lists: [ListKind, HTMLButtonElement][] = [
    ['bullet', button('Bulleted list (Ctrl+Shift+8)', () => list('bullet'), { icon: 'i-ed-bullets' })],
    ['number', button('Numbered list (Ctrl+Shift+7)', () => list('number'), { icon: 'i-ed-numbers' })],
    ['task', button('Checklist (Ctrl+Shift+9)', () => list('task'), { icon: 'i-ed-tasks' })],
  ];
  const findBtn = button('Find (Ctrl+F)', () => openFind(), { icon: 'i-find', word: 'Find' });
  const replaceBtn = button('Replace (Ctrl+H)', () => { openFind(); if (!find.hidden) rep.focus(); }, { icon: 'i-ed-replace', word: 'Replace' });

  // Vomit Mode: one big button that opens the times, and a small one that says what it is.
  const vomitBtn = button('Vomit Mode: write for a set time with no going back', () => {}, { icon: 'i-ed-timer', word: 'Vomit Mode', cls: 'ed-big' });
  vomitBtn.setAttribute('aria-haspopup', 'menu');
  menuButton(vomitBtn, () => openAnchored(vomitBtn.getBoundingClientRect(), timeMenu(), { label: 'Vomit Mode', owner: vomitBtn, focus: true }));
  const infoBtn = button('What is Vomit Mode?', () => void explainVomit(), { icon: 'i-info', cls: 'ed-info' });
  const toggleSuper = () => {
    superOn = !superOn;
    superBtn.setAttribute('aria-pressed', String(superOn));
    armSuper();
  };
  const superBtn = button('Super: each word locks 10 seconds after its last keystroke', toggleSuper, { icon: 'i-lock-shut', word: 'Super', cls: 'ed-big ed-super' });
  superBtn.setAttribute('aria-pressed', 'false');
  const timer = h('span', 'ed-timer');
  timer.setAttribute('role', 'timer');

  // A screenplay's gallery: its six common elements as samples, and the rest behind More.
  const elTiles = (['scene', 'action', 'character', 'paren', 'dialogue', 'transition'] as const).map(el => {
    const x = ELEMENTS.find(e => e.el === el);
    const sample = el === 'scene' ? 'INT. SCENE' : el === 'character' ? 'NAME' : el === 'paren' ? '(beat)' : el === 'transition' ? 'CUT TO:' : x?.label ?? el;
    const t = tile(`${x?.label ?? el}${x?.key ? ` (Ctrl+Alt+${x.key})` : ''}`, sample, () => element(el));
    t.dataset.el = el;
    return t;
  });
  const elBtn = button('More elements, and dual dialogue', () => {}, { icon: 'i-chevron-right', word: 'More', cls: 'ed-more' });
  elBtn.setAttribute('aria-haspopup', 'menu');
  const elementMenu = (): MenuEntry[] => {
    const now = elementAt();
    const b = doc.blocks[clampPos(doc, lastSel[0]).b];
    return [
      // Ticked rather than keyed: the tick and the keys share the row's trailing
      // edge. Each tile's tooltip carries its keys.
      ...ELEMENTS.map((x): MenuEntry => ({ label: x.label, check: now === x.el, action: () => element(x.el) })),
      { sep: true },
      { label: 'Dual dialogue', check: b?.kind === 'sp' && b.dual, action: dual },
    ];
  };
  menuButton(elBtn, () => openAnchored(elBtn.getBoundingClientRect(), elementMenu(), { label: 'Element', owner: elBtn, focus: true }));

  const outlineBtn = button('Outline', () => toggleOutline(), { icon: 'i-ed-outline', word: 'Outline', cls: 'ed-big' });
  outlineBtn.setAttribute('aria-pressed', 'false');
  // Kept by the item rather than the file, so it is asked for rather than read out of the text.
  let ascii = !!opts.ascii;
  const asciiBtn = button('ASCII art: shown unwrapped when the document is opened to read', () => {
    ascii = !ascii;
    asciiBtn.setAttribute('aria-pressed', String(ascii));
    opts.onAscii?.(ascii);
  }, { icon: 'i-ed-ascii', word: 'ASCII art', cls: 'ed-big' });
  asciiBtn.setAttribute('aria-pressed', String(ascii));
  const previewBtn = button(`Preview: the ${opts.previewLabel ?? 'document'} as it reads, beside its source`,
    () => setPreview(preview.hidden), { icon: 'i-ed-preview', word: 'Preview', cls: 'ed-big' });
  previewBtn.setAttribute('aria-pressed', 'false');
  /** The preview beside the source, or the source alone. On a phone the preview takes the screen. */
  const setPreview = (open: boolean) => {
    preview.hidden = !open;
    root.classList.toggle('has-preview', open);
    previewBtn.setAttribute('aria-pressed', String(open));
    if (open) paintPreview();
  };
  // Pieces of a document at the caret, from a menu: what a file of this kind is made of.
  const insertBtn = button('Insert', () => {}, { icon: 'i-ed-insert', word: 'Insert', cls: 'ed-big' });
  insertBtn.setAttribute('aria-haspopup', 'menu');
  /** A snippet at the selection, as one undo step, the caret left at its `|`. */
  const insertSnippet = (snippet: string) => {
    page.focus({ preventScroll: true });
    setSel(...lastSel);
    const cut = snippet.indexOf('|');
    const [a, z] = range();
    if (!apply(insertText(doc, a, z, snippet.replace('|', '')), 'paste')) return;
    if (cut >= 0) {
      // Each line of a plain page is a block, so the `|` is counted in lines and then characters.
      const lines = snippet.slice(0, cut).split('\n');
      const o = lines.length === 1 ? a.o + lines[0].length : lines[lines.length - 1].length;
      setSel(clampPos(doc, { b: a.b + lines.length - 1, o }));
    }
    settle();
  };
  menuButton(insertBtn, () => openAnchored(insertBtn.getBoundingClientRect(),
    (opts.snippets ?? []).map((s): MenuEntry => ({ label: s.label, action: () => insertSnippet(s.text) })),
    { label: 'Insert', owner: insertBtn, focus: true }));

  // A narrow ribbon and a phone's toolbar both trade the gallery for one
  // Style button that names the line and opens its list.
  const styleBtn = button(screen ? 'Element' : 'Style', () => {}, { icon: 'i-chevron-right', word: screen ? 'Action' : 'Normal', cls: 'ed-more ed-style' });
  styleBtn.setAttribute('aria-haspopup', 'menu');
  menuButton(styleBtn, () => openAnchored(styleBtn.getBoundingClientRect(), screen ? elementMenu() : styleMenu(), { label: screen ? 'Element' : 'Style', owner: styleBtn, focus: true }));
  const styleGroup = group(screen ? 'Script' : 'Styles', styleBtn);
  styleGroup.classList.add('ed-compact');

  // One ribbon and no tabs: every group in a single row, which folds rather
  // than scrolls when the window is too narrow for it (fold, below).
  const ribbon = h('div', 'ed-ribbon');
  ribbon.setAttribute('role', 'toolbar');
  ribbon.setAttribute('aria-label', 'Editor');
  const panel = h('div', 'ed-panel');
  // A phone's second row: after the writing in a document with marks, and
  // before the session in a screenplay, whose first row is shorter.
  const rowBreak = h('div', 'ed-break');
  panel.append(group('Undo', stack(undoBtn, redoBtn)));
  if (screen) {
    const gallery = group('Script', ...elTiles, elBtn);
    gallery.classList.add('ed-gallery');
    panel.append(gallery, styleGroup);
  } else if (!plain) {
    const gallery = group('Styles', ...styleTiles.map(s => s[1]));
    gallery.classList.add('ed-gallery');
    panel.append(
      group('Font', ...marks.map(m => m[1])),
      group('Paragraph', ...lists.map(l => l[1])),
      gallery,
      rowBreak,
      styleGroup,
    );
  }
  panel.append(group('Editing', stack(findBtn, replaceBtn)));
  if (opts.snippets?.length) panel.append(group('Insert', insertBtn));
  if (screen) panel.append(rowBreak);
  panel.append(group('Vomit Mode', vomitBtn, superBtn, infoBtn));
  const showBtns = [
    ...(opts.preview ? [previewBtn] : []),
    ...(!opts.plain || screen ? [outlineBtn] : []),
    ...(opts.onAscii ? [asciiBtn] : []),
  ];
  if (showBtns.length) {
    const show = group('Show', ...showBtns);
    show.classList.add('ed-show');
    panel.append(show);
  }
  ribbon.append(panel);
  bar.append(ribbon);

  // A phone shows two rows of glyphs at the top; these are desktop only
  // (editor.css), Replace being in the find bar.
  for (const b of [replaceBtn, elBtn, ...elTiles, ...styleTiles.map(s => s[1])]) b.classList.add('ed-desk');

  // A narrow window folds the ribbon in steps, never scrolls it (editor.css).
  // Measured, since the room needed varies with document, look and text size.
  const FOLDS = ['is-fold-1', 'is-fold-2', 'is-fold-3'];
  const phone = matchMedia(`(max-width: 700px), ${SIDEWAYS}`);
  const fold = () => {
    root.classList.remove(...FOLDS);
    if (phone.matches) return;
    for (const step of FOLDS) {
      if (panel.scrollWidth <= panel.clientWidth) break;
      root.classList.add(step);
    }
  };
  const barSize = new ResizeObserver(fold);
  barSize.observe(bar);
  // The ribbon's words are measured in the display face, which can arrive after the first fold.
  void document.fonts?.ready.then(fold);

  // The status bar: counts left, running session right.
  const status = h('div', 'ed-status');
  const counts = h('div', 'ed-counts');
  counts.setAttribute('aria-live', 'polite');
  if (screen) counts.title = 'Pages are an estimate from the standard layout: Courier 12, about 55 lines a page.';

  // Page zoom for the sheet only, remembered; also Ctrl+wheel. No keys: Ctrl+plus
  // and minus are the window's own zoom.
  let zoom = nearestZoom(parseFloat(readPref(ZOOM_PREF) ?? '') || 1);
  const zoomOutBtn = button('Zoom out', () => stepZoom(-1), { icon: 'i-zoom-out' });
  const zoomInBtn = button('Zoom in', () => stepZoom(1), { icon: 'i-zoom-in' });
  const zoomLevel = button('Zoom: back to 100%', () => setZoom(1), { text: '' });
  zoomLevel.classList.add('ed-zoom-level');
  const zoomCtl = h('div', 'ed-zoom');
  zoomCtl.setAttribute('role', 'group');
  zoomCtl.setAttribute('aria-label', 'Zoom');
  zoomCtl.append(zoomOutBtn, zoomLevel, zoomInBtn);
  const paintZoom = () => {
    root.style.setProperty('--ed-zoom', String(zoom));
    zoomLevel.textContent = `${Math.round(zoom * 100)}%`;
    zoomOutBtn.disabled = zoom <= ZOOMS[0];
    zoomInBtn.disabled = zoom >= ZOOMS[ZOOMS.length - 1];
  };
  /** To `to`, holding the line at the middle of the desk where it was. */
  const setZoom = (to: number) => {
    if (to === zoom) return;
    const mid = scroller.clientHeight / 2;
    const at = (scroller.scrollTop + mid) / Math.max(1, scroller.scrollHeight);
    zoom = to;
    paintZoom();
    scroller.scrollTop = at * scroller.scrollHeight - mid;
    writePref(ZOOM_PREF, zoom);
  };
  const stepZoom = (by: 1 | -1) => {
    const n = ZOOMS.indexOf(zoom) + by;
    if (n >= 0 && n < ZOOMS.length) setZoom(ZOOMS[n]);
  };
  // A trackpad pinch arrives as a Ctrl+wheel too, in small deltas: summed to a
  // step rather than a step per event, or one pinch would run the whole range.
  let pinch = 0;
  scroller.addEventListener('wheel', e => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    // Firefox counts a mouse notch in lines, three of them.
    pinch += e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    if (Math.abs(pinch) < ZOOM_WHEEL) return;
    stepZoom(pinch < 0 ? 1 : -1);
    pinch = 0;
  }, { passive: false });
  paintZoom();

  const statusEnd = h('div', 'ed-status-end');
  statusEnd.append(timer, zoomCtl);
  status.append(counts, statusEnd);
  const plural = (n: number, one: string) => `${n.toLocaleString()} ${n === 1 ? one : one + 's'}`;

  const paintCount = () => {
    const parts = [plural(wordCount(doc), 'word')];
    if (screen) {
      const { pages, scenes } = screenStats(doc);
      parts.unshift(`About ${plural(pages, 'page')}`, plural(scenes, 'scene'));
    }
    const was = [...counts.children].map(el => el.textContent);
    if (was.length !== parts.length || was.some((t, n) => t !== parts[n])) {
      counts.replaceChildren(...parts.map(t => h('span', 'ed-count', t)));
    }
    paintOutline();
  };

  // -------------------------------------------------------------------------
  // The outline: headings, or a screenplay's sections and scenes, to jump to
  // -------------------------------------------------------------------------

  const aside = h('nav', 'ed-outline');
  aside.hidden = true;
  aside.setAttribute('aria-label', 'Outline');
  let entries: OutlineEntry[] = [];

  const paintOutline = () => {
    if (aside.hidden) return;
    entries = outlineOf(doc);
    if (!entries.length) {
      aside.replaceChildren(h('p', 'ed-ol-empty', screen ? 'Scenes and sections show here.' : 'Headings show here.'));
      return;
    }
    aside.replaceChildren(...entries.map(o => {
      const item = h('button', 'ed-ol-item', o.text || 'Untitled');
      item.type = 'button';
      item.dataset.kind = o.kind;
      item.dataset.level = String(o.level);
      item.style.setProperty('--level', String(o.level));
      item.addEventListener('click', () => jump(o.b));
      return item;
    }));
    markHere();
  };

  /** The entry the caret is under, lit. */
  const markHere = () => {
    if (aside.hidden) return;
    const b = clampPos(doc, lastSel[0]).b;
    let here = -1;
    entries.forEach((o, n) => { if (o.b <= b) here = n; });
    [...aside.children].forEach((el, n) => el.classList.toggle('is-here', n === here));
  };

  /** To an entry: its line at the top of the view, the caret at its start. On a phone the outline gives way. */
  const jump = (n: number) => {
    const el = blockEl(n);
    if (!el) return;
    page.focus({ preventScroll: true });
    setSel({ b: n, o: 0 });
    scroller.scrollTop += el.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 24;
    if (matchMedia('(max-width: 600px)').matches) toggleOutline();
  };

  /** The outline's exit while it plays, so a second press can turn it round. */
  let outlineLeaving: Animation | null = null;
  const still = reducedMotion;

  /**
   * The outline in or out. The sheet is centred in what the outline leaves, so
   * it is slid from where it stood rather than leaping sideways under the words.
   */
  function setOutline(open: boolean) {
    const was = sheet.getBoundingClientRect().left;
    aside.hidden = !open;
    root.classList.toggle('has-outline', open);
    outlineBtn.classList.toggle('is-active', open);
    outlineBtn.setAttribute('aria-pressed', String(open));
    paintOutline();
    if (still()) return;
    const easing = readToken('--ease') || 'ease';
    const dx = was - sheet.getBoundingClientRect().left;
    const ms = baseMs();
    if (Math.abs(dx) >= 1 && ms > 0) sheet.animate([{ translate: `${dx}px 0` }, { translate: '0 0' }], { duration: ms, easing });
    if (open && fastMs() > 0) {
      aside.animate([{ opacity: 0, translate: '-12px 0' }, { opacity: 1, translate: '0 0' }], { duration: fastMs(), easing });
    }
  }

  function toggleOutline() {
    // Pressed again while it leaves: the exit turns round and it stays.
    if (outlineLeaving) { outlineLeaving.reverse(); outlineLeaving = null; return; }
    if (aside.hidden) { setOutline(true); return; }
    const ms = still() ? 0 : fastMs();
    if (!(ms > 0)) { setOutline(false); return; }
    const run = aside.animate([{ opacity: 1, translate: '0 0' }, { opacity: 0, translate: '-12px 0' }],
      { duration: ms, easing: readToken('--ease') || 'ease', fill: 'forwards' });
    outlineLeaving = run;
    run.addEventListener('finish', () => {
      if (outlineLeaving !== run) { run.cancel(); return; }
      outlineLeaving = null;
      setOutline(false);
      run.cancel();
    });
  }

  /** Is `key` on across the selection, or for what is typed next at the caret? */
  const markOn = (key: MarkKey): boolean => {
    const [a, z] = [clampPos(doc, lastSel[0]), clampPos(doc, lastSel[1])];
    if (!samePos(a, z)) return hasMark(doc, a, z, key);
    const b = doc.blocks[a.b];
    const at: Marks = pending && pendingAt && samePos(pendingAt, a) ? pending : isText(b) ? marksAt(b.runs, a.o) : {};
    return !!at[key];
  };

  let reflectQueued = false;
  const scheduleReflect = () => {
    if (reflectQueued) return;
    reflectQueued = true;
    requestAnimationFrame(() => { reflectQueued = false; reflect(); });
  };
  /** The bar lit to match the selection: its marks, and the kind of block the caret is in. */
  const reflect = () => {
    markHere();
    const b = doc.blocks[clampPos(doc, lastSel[1]).b];
    // The phone's Style button names the line the caret is on.
    const word = styleBtn.querySelector('.ed-btn-word');
    if (word) word.textContent = screen ? ELEMENTS.find(x => x.el === elementAt())?.label ?? 'Element' : styleName(b);
    if (screen) {
      const now = elementAt();
      for (const t of elTiles) t.classList.toggle('is-active', t.dataset.el === now);
      return;
    }
    if (plain) return;
    for (const [key, btn] of marks) {
      const on = markOn(key);
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', String(on));
    }
    const on = styleKey(b);
    for (const [key, t] of styleTiles) t.classList.toggle('is-active', key === on);
    for (const [kind, btn] of lists) btn.classList.toggle('is-active', b.kind === 'li' && b.list === kind);
  };

  // -------------------------------------------------------------------------
  // Vomit Mode: a timed session in which nothing written can be taken back
  // -------------------------------------------------------------------------

  type Session = { lock: Pos, ends: number, tick: number, superTimer: number };
  let vomit: Session | null = null;
  /** Super as last chosen, kept for the next session in this opening. */
  let superOn = false;
  /** The menu slider's duration, in minutes. */
  let custom = 20;

  /** The lock moved up to the caret if a word has just been finished. */
  const settle = () => {
    if (!vomit) return;
    vomit.lock = advance(doc, vomit.lock, range()[1]);
    paintLock();
  };

  /** Everything behind the lock faded - a highlight, so the page itself is not touched. */
  const paintLock = () => {
    if (!highlights) return;
    const first = blockEl(0);
    const at = vomit ? blockEl(vomit.lock.b) : undefined;
    if (!vomit || !first || !at) { highlights.delete('ed-locked'); return; }
    const r = document.createRange();
    r.setStart(first, 0);
    r.setEnd(...pointAt(at, vomit.lock.o));
    highlights.set('ed-locked', new Highlight(r));
  };

  /** Super: each keystroke starts the wait again, and at its end the word so far locks. */
  const armSuper = () => {
    if (!vomit) return;
    clearTimeout(vomit.superTimer);
    if (!superOn) return;
    vomit.superTimer = window.setTimeout(() => {
      if (!vomit) return;
      vomit.lock = superLock(vomit.lock, clampPos(doc, lastSel[1]));
      paintLock();
    }, SUPER_MS);
  };

  const paintTimer = () => {
    if (!vomit) return;
    const left = vomit.ends - Date.now();
    if (left <= 0) endVomit();
    else timer.textContent = `Vomit Mode: ${clock(left)} left`;
  };

  /** The ribbon while a session runs: no second session, no finding, no taking back. */
  const paintVomit = () => {
    const on = !!vomit;
    root.classList.toggle('is-vomit', on);
    for (const b of [vomitBtn, findBtn, replaceBtn]) b.disabled = on;
    paintHistory();
  };

  /** The caret brought into view if it is off the page's visible part. */
  const reveal = () => {
    const r = rangeOf({ b: lastSel[0].b, from: lastSel[0].o, to: lastSel[0].o });
    const box = r?.getClientRects()[0] ?? blockEl(lastSel[0].b)?.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    if (box && (box.bottom > view.bottom || box.top < view.top)) scroller.scrollTop += box.top - view.top - view.height / 2;
  };

  /** A session begun: the caret to the end and everything before it locked, the typewriter way. */
  const startVomit = (minutes: number) => {
    if (vomit) return;
    closeFind();
    const lock = lockAtEnd(doc);
    vomit = { lock, ends: Date.now() + minutes * 60_000, tick: window.setInterval(paintTimer, 1000), superTimer: 0 };
    paintVomit();
    page.focus({ preventScroll: true });
    setSel(lock);
    reveal();
    paintTimer();
    paintLock();
    armSuper();
  };

  /** The time is up, or the editor closed: everything unlocks, with no cue and no summary. */
  const endVomit = () => {
    if (!vomit) return;
    clearInterval(vomit.tick);
    clearTimeout(vomit.superTimer);
    vomit = null;
    highlights?.delete('ed-locked');
    timer.textContent = '';
    paintVomit();
  };

  /** The times: each row starts a session, and the slider sets a time of your own. There is no way to end a session early. */
  const timeMenu = (): MenuEntry[] => [
    ...VOMIT_MINUTES.map((m): MenuEntry => ({ label: `${m} minutes`, icon: 'i-ed-timer', action: () => startVomit(m) })),
    { sep: true },
    { label: 'Custom', range: { min: 1, max: 180, step: 1, unit: ' min', get: () => custom, set: v => { custom = v; } } },
    { label: 'Start custom time', action: () => startVomit(custom) },
    // Here as well as on its button, which a folded ribbon puts away.
    { sep: true },
    { label: 'What is Vomit Mode?', icon: 'i-info', action: () => void explainVomit() },
  ];

  /** What Vomit Mode is, and what it locks, in the app's own dialog. Its button leads to the times. */
  const explainVomit = async () => {
    const answer = await ask({ title: 'Vomit Mode', body: VOMIT_INFO, go: 'Choose a time', cancel: 'Close', danger: false });
    if (answer === 'go' && !vomit) openAnchored(vomitBtn.getBoundingClientRect(), timeMenu(), { label: 'Vomit Mode', owner: vomitBtn, focus: true });
  };

  // -------------------------------------------------------------------------
  // Find and replace
  // -------------------------------------------------------------------------

  const find = h('div', 'ed-find');
  find.hidden = true;
  const q = h('input', 'ed-find-q');
  q.type = 'search';
  q.placeholder = 'Find';
  q.setAttribute('aria-label', 'Find');
  const rep = h('input', 'ed-find-r');
  rep.type = 'text';
  rep.placeholder = 'Replace with';
  rep.setAttribute('aria-label', 'Replace with');
  const tally = h('span', 'ed-find-n');
  tally.setAttribute('aria-live', 'polite');
  // Classed one by one: a phone lays the bar out as a grid of two rows (editor.css).
  const prevBtn = button('Previous (Shift+Enter)', () => step(-1), { icon: 'i-chevron-left', cls: 'ed-find-prev' });
  const nextBtn = button('Next (Enter)', () => step(1), { icon: 'i-chevron-right', cls: 'ed-find-next' });
  const oneBtn = button('Replace this one', () => replaceOne(), { text: 'Replace', cls: 'ed-word ed-find-one' });
  const allBtn = button('Replace every one', () => replaceEvery(), { text: 'All', cls: 'ed-word ed-find-all' });
  const shutBtn = button('Close find (Esc)', () => closeFind(), { icon: 'i-close', cls: 'ed-find-shut' });
  find.append(q, tally, prevBtn, nextBtn, rep, oneBtn, allBtn, shutBtn);

  let matches: Match[] = [];
  let current = -1;
  const highlights = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight === 'function' ? CSS.highlights : null;

  const rangeOf = (m: Match): Range | null => {
    const el = blockEl(m.b);
    if (!el) return null;
    const r = document.createRange();
    r.setStart(...pointAt(el, m.from));
    r.setEnd(...pointAt(el, m.to));
    return r;
  };

  const paintMatches = () => {
    if (!highlights) return;
    const all = matches.slice(0, PAINT_MAX).map(rangeOf).filter((r): r is Range => !!r);
    highlights.set('ed-find', new Highlight(...all));
    const now = matches[current] ? rangeOf(matches[current]) : null;
    if (now) highlights.set('ed-find-now', new Highlight(now));
    else highlights.delete('ed-find-now');
  };

  /** Matches found again after the document or the query changed, staying near the one that was current. */
  const runFind = (keep = false) => {
    const was = matches[current];
    matches = findAll(doc, q.value);
    if (!matches.length) current = -1;
    else if (keep && was) {
      const i = matches.findIndex(m => m.b > was.b || (m.b === was.b && m.from >= was.from));
      current = i < 0 ? 0 : i;
    } else {
      const [a] = range();
      const i = matches.findIndex(m => m.b > a.b || (m.b === a.b && m.from >= a.o));
      current = i < 0 ? 0 : i;
    }
    paintTally();
    paintMatches();
  };

  const paintTally = () => {
    const more = matches.length >= MATCH_MAX ? '+' : '';
    tally.textContent = !q.value ? '' : matches.length ? `${current + 1} of ${matches.length}${more}` : 'No match';
    for (const b of [prevBtn, nextBtn, oneBtn, allBtn]) b.disabled = !matches.length;
  };

  const show = (m: Match | undefined) => {
    const r = m && rangeOf(m);
    if (!r) return;
    const box = r.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    if (box.top < view.top + 40 || box.bottom > view.bottom - 40) {
      scroller.scrollTop += box.top - view.top - view.height / 3;
    }
  };

  const step = (d: 1 | -1) => {
    if (!matches.length) return;
    current = (current + d + matches.length) % matches.length;
    paintTally();
    paintMatches();
    show(matches[current]);
  };

  const replaceOne = () => {
    const m = matches[current];
    if (!m) return;
    const made = replaceMatch(doc, m, rep.value);
    if (!apply(made, 'replace')) return;
    runFind(true);
    // Past the new words, which may hold the search word too.
    const next = matches.findIndex(x => cmpPos({ b: x.b, o: x.from }, made.from) >= 0);
    if (matches.length) current = Math.max(0, next);
    paintTally();
    paintMatches();
    show(matches[current]);
  };

  const replaceEvery = () => {
    const { doc: next, count: n } = replaceAll(doc, q.value, rep.value);
    if (!n) return;
    const [a] = range();
    apply({ doc: next, from: clampPos(next, a), to: clampPos(next, a) }, 'replace');
    runFind();
    tally.textContent = `${n.toLocaleString()} replaced`;
  };

  /** Keep the line being read still while the find bar changes the room above:
   *  scroll by the same amount in the same task. */
  function holdPage(change: () => void) {
    const was = sheet.getBoundingClientRect().top;
    change();
    if (scroller.scrollTop > 0) scroller.scrollTop += sheet.getBoundingClientRect().top - was;
  }

  function openFind() {
    // Replace would rewrite locked text, and a session has nothing to look back for.
    if (vomit) return;
    holdPage(() => {
      find.hidden = false;
      root.classList.add('is-finding');
    });
    const [a, z] = range();
    // A selection within one block is what to look for.
    if (a.b === z.b && !samePos(a, z)) q.value = blockText(doc.blocks[a.b]).slice(a.o, z.o);
    q.focus();
    q.select();
    runFind();
    show(matches[current]);
  }

  function closeFind(): boolean {
    if (find.hidden) return false;
    holdPage(() => {
      find.hidden = true;
      root.classList.remove('is-finding');
    });
    highlights?.delete('ed-find');
    highlights?.delete('ed-find-now');
    const m = matches[current];
    page.focus({ preventScroll: true });
    if (m) setSel({ b: m.b, o: m.from }, { b: m.b, o: m.to });
    else setSel(...range());
    return true;
  }

  q.addEventListener('input', () => { runFind(); show(matches[current]); });
  const onFindKey = (e: KeyboardEvent) => {
    if (e.key === 'Enter') { e.preventDefault(); if (e.target === q) step(e.shiftKey ? -1 : 1); else replaceOne(); }
  };
  q.addEventListener('keydown', onFindKey);
  rep.addEventListener('keydown', onFindKey);

  // Escape closes find before it closes anything else; Ctrl+F and Ctrl+S are the editor's, not the browser's.
  root.addEventListener('keydown', e => {
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (e.key === 'Escape' && closeFind()) { markClosed(e); e.preventDefault(); e.stopPropagation(); return; }
    if (mod && !e.altKey && (key === 'f' || key === 'h')) {
      e.preventDefault();
      e.stopPropagation();
      openFind();
      if (key === 'h') rep.focus();
    } else if (mod && !e.altKey && key === 's') {
      e.preventDefault();
      e.stopPropagation();
      opts.onSave?.();
    }
  });

  // -------------------------------------------------------------------------
  // The right-click menu: the app's own, over the whole editor
  // -------------------------------------------------------------------------

  /** The selection to the clipboard through copyText() - a menu row has no clipboard event to write into. */
  const clip = (cut: boolean) => {
    const text = selected();
    if (!text) return;
    const [a, z] = range();
    void copyText(text).then(ok => {
      if (!ok) toast('The browser would not take the clipboard. Ctrl+C copies.');
      else if (cut) apply(deleteRange(doc, a, z), 'delete');
    });
  };
  const pasteFromMenu = () => {
    const [a, z] = range();
    page.focus({ preventScroll: true });
    setSel(a, z);
    const read = navigator.clipboard?.readText?.();
    if (!read) return void toast('The browser keeps the clipboard to itself here. Ctrl+V pastes.');
    read.then(pasteText, () => toast('The browser keeps the clipboard to itself here. Ctrl+V pastes.'));
  };
  const selectAll = () => {
    const last = doc.blocks.length - 1;
    page.focus({ preventScroll: true });
    setSel({ b: 0, o: 0 }, { b: last, o: blockLen(doc.blocks[last]) });
  };

  /** The line's style: Normal or a heading, the one it wears ticked. */
  const styleMenu = (): MenuEntry[] => {
    const b = doc.blocks[range()[0].b];
    return [
      { label: 'Normal', check: b?.kind === 'p', action: normal },
      ...levels.map((level): MenuEntry => ({
        label: `Heading ${level}`, check: b?.kind === 'h' && b.level === level, action: () => setLevel(level),
      })),
    ];
  };

  const contextEntries = (): MenuEntry[] => {
    const [a, z] = range();
    const some = !samePos(a, z);
    const b = doc.blocks[a.b];
    const styled = !plain && !screen;
    return [
      { label: 'Undo', icon: 'i-undo', accel: 'Ctrl Z', hidden: !canUndo(), action: () => travel(undos, redos) },
      { label: 'Redo', icon: 'i-redo', accel: 'Ctrl Y', hidden: !canRedo(), action: () => travel(redos, undos) },
      { sep: true, hidden: !!vomit || (!undos.length && !redos.length) },
      { label: 'Cut', accel: 'Ctrl X', hidden: !some, action: () => clip(true) },
      { label: 'Copy', icon: 'i-duplicate', accel: 'Ctrl C', hidden: !some, action: () => clip(false) },
      { label: 'Paste', icon: 'i-paste', accel: 'Ctrl V', action: pasteFromMenu },
      { label: 'Select all', icon: 'i-select-all', accel: 'Ctrl A', action: selectAll },
      { sep: true, hidden: !styled && !screen },
      // A row has keys or a tick, not both (same trailing edge).
      { label: 'Bold', accel: 'Ctrl B', hidden: !styled, action: () => mark('b') },
      { label: 'Italic', accel: 'Ctrl I', hidden: !styled, action: () => mark('i') },
      { label: 'Strikethrough', accel: 'Ctrl Shift X', hidden: !styled, action: () => mark('s') },
      { label: 'Highlight', accel: 'Ctrl Shift H', hidden: !styled, action: () => mark('hl') },
      { label: 'Style', hidden: !styled, sub: styled ? styleMenu() : undefined },
      {
        label: 'List', hidden: !styled,
        sub: [
          { label: 'Bulleted list', icon: 'i-ed-bullets', check: b?.kind === 'li' && b.list === 'bullet', action: () => list('bullet') },
          { label: 'Numbered list', icon: 'i-ed-numbers', check: b?.kind === 'li' && b.list === 'number', action: () => list('number') },
          { label: 'Checklist', icon: 'i-ed-tasks', check: b?.kind === 'li' && b.list === 'task', action: () => list('task') },
        ],
      },
      { label: 'Element', hidden: !screen, sub: screen ? elementMenu() : undefined },
      { sep: true, hidden: !!vomit },
      { label: 'Find', icon: 'i-find', accel: 'Ctrl F', hidden: !!vomit, action: () => openFind() },
      { label: 'Replace', accel: 'Ctrl H', hidden: !!vomit, action: () => { openFind(); if (!find.hidden) rep.focus(); } },
      { sep: true, hidden: (opts.plain && !screen) && !opts.onAscii },
      { label: 'Outline', icon: 'i-ed-outline', check: !aside.hidden, hidden: opts.plain && !screen, action: () => toggleOutline() },
      { label: 'ASCII art', icon: 'i-ed-ascii', check: ascii, hidden: !opts.onAscii, action: () => asciiBtn.click() },
    ];
  };

  // Shift, touch and text fields keep the browser's own menu.
  root.addEventListener('contextmenu', e => {
    if (e.shiftKey || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e instanceof PointerEvent && e.pointerType === 'touch') return;
    e.preventDefault();
    e.stopPropagation();
    openAnchored({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }, contextEntries(), { label: 'Editor' });
  });

  // The board's own paper grain under the desk, and the controls floating over it as the board's do.
  const grain = h('div', 'ed-grain');
  grain.setAttribute('aria-hidden', 'true');
  root.append(grain, scroller, aside, preview, bar, find, status);
  // Open beside the source from the start where there is room for both; a phone opens on the source.
  if (opts.preview && !phone.matches) setPreview(true);

  render();
  paintCount();
  const start = (): Pos => {
    const c = opts.caret ?? 'start';
    const last = doc.blocks.length - 1;
    // The first line that takes a caret: a screenplay can open on its title page, which does not.
    if (c === 'start') return { b: Math.max(0, doc.blocks.findIndex(b => !isAtom(b))), o: 0 };
    if (c === 'end') return { b: last, o: blockLen(doc.blocks[last]) };
    return posAtSource(doc, c.line, c.col);
  };
  lastSel = [start(), start()];
  scheduleReflect();
  paintHistory();

  return {
    el: root,
    text: () => write(doc),
    focus: () => {
      page.focus({ preventScroll: true });
      setSel(...lastSel);
      reveal();
    },
    type: (text: string) => {
      for (const ch of text.replace(/\r\n?/g, '\n')) {
        if (ch === '\n') enter(false);
        else {
          const [a, z] = range();
          typeText(ch, a, z);
        }
      }
    },
    closeFind,
    share,
    get shared() { return shared; },
    destroy: () => {
      theirSize.disconnect();
      // A name typed and not yet committed - the document closed with the field still focused.
      commitName();
      nameSize?.disconnect();
      barSize?.disconnect();
      endVomit();
      clearTimeout(countTimer);
      clearTimeout(previewTimer);
      document.removeEventListener('selectionchange', onSelect);
      highlights?.delete('ed-find');
      highlights?.delete('ed-find-now');
    },
  };
}
