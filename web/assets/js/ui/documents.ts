// Document reader — .docx/.pptx/.xlsx/.odt/.csv/.svg/.cbz into a tree
// the viewer shows. ZIP + browser XML parser, no library. No innerHTML
// (SVG is the one exception), no network — pictures are blob URLs.
// Layout, not typesetting.

import { readZip } from '../storage/zip.ts';
import { makeEl as el } from '../util.ts';
import { withLift, allow, mb, nameOf } from '../consent.ts';
// The container walk itself, shared with import/slide.ts, which composites a
// deck's first slide into a card. It lives down there because the importer
// may not reach into ui/ - see the header of import/ooxml.ts.
import {
  byLocal, childOf, relationships, resolveFrom, slideNo,
  type Entries, type Rels,
} from '../import/ooxml.ts';

/** How large a document this will open. See MAX_CONTAINER in import/document.ts. */
const MAX_CONTAINER = 96 * 1024 * 1024;

/**
 * What "this document" means when the same one is opened twice: the blob's
 * size, since a viewer has no name or hash to key by. Coarse on purpose -
 * worst case is a collision skips one re-ask, not a repeated one.
 */
const docKey = (blob: Blob) => `doc:${blob.size}`;

// Every reader's way in, so the archive's ceilings are asked once (retry contract
// in consent.ts).
function openDoc(blob: Blob): Promise<Entries> {
  return withLift(lift => readZip(blob, { lift }), docKey(blob), nameOf(blob, 'This document'), 'Open it');
}

/** Caps. None is a correctness bound; all are "this file is lying to us" stops. */
const MAX_BLOCKS = 20000;      // paragraphs, rows, slides - anything emitted
const MAX_CELLS = 40000;       // table cells across one document
const MAX_PAGES = 400;         // comic pages, slides
const MAX_IMAGES = 300;        // pictures drawn out of one document

/**
 * What every reader in the table below is. The four that draw pictures take
 * the URL list to record what they minted; the rest are written without it.
 */
type DocReader = (blob: Blob, urls: string[]) => Promise<DocumentFragment>;

/** ext -> the reader that opens it. The whole of what this module supports. */
const READERS: Record<string, DocReader> = {
  docx: ooxmlText, docm: ooxmlText, dotx: ooxmlText, dotm: ooxmlText,
  pptx: ooxmlSlides, pptm: ooxmlSlides, ppsx: ooxmlSlides, potx: ooxmlSlides,
  xlsx: ooxmlSheets, xlsm: ooxmlSheets, xltx: ooxmlSheets,
  odt: odfText, ott: odfText, odp: odfText, otp: odfText,
  ods: odfSheets, ots: odfSheets,
  csv: delimited, tsv: delimited,
  svg: svgDoc,
  cbz: comic,
};

/** Whether the viewer has a reader for this file. */
// `unknown`, not string: the call site is item.meta?.ext, and ItemMeta is
// unknown per key on purpose.
export const canReadDocument = (ext: unknown) => !!READERS[String(ext || '').toLowerCase()];

/**
 * Read `blob` as `ext`, into `{ node, release }`. `node` is a DocumentFragment
 * ready to be appended; `release` revokes every blob URL the read minted and
 * must be called when the node comes down (the viewer does, in teardown).
 * Throws on anything unreadable, which the caller shows as one line.
 */
export async function readDocument(blob: Blob, ext: unknown) {
  const read = READERS[String(ext || '').toLowerCase()];
  if (!read) throw new Error('No reader for that file');
  // Goes through consent.ts rather than a fresh ask(): same question the
  // importer asks at the same ceiling, so a yes given at import still holds
  // when the viewer opens the document later.
  if (blob.size > MAX_CONTAINER && !await allow(
    docKey(blob),
    `${nameOf(blob, 'This document')} - ${mb(blob.size)}`,
    [{
      ceiling: 'container-bytes',
      what: `This document is ${mb(blob.size)}, past the ${mb(MAX_CONTAINER)} one is opened at here.`,
    }],
    'Open it',
  )) {
    throw new Error('That file is too large to open here');
  }
  const urls: string[] = [];
  const node = await read(blob, urls);
  return { node, release: () => { for (const u of urls) URL.revokeObjectURL(u); urls.length = 0; } };
}

// --- Shared ---

const dec = new TextDecoder();

/**
 * One entry of an archive as a parsed XML document. DOMParser, not a
 * hand-rolled reader: it parses into a *detached* document with no browsing
 * context, so nothing in it loads or runs - safe for a file the app did not
 * write.
 */
function xmlOf(entries: Entries, path: string) {
  const bytes = entries.get(path);
  if (!bytes) throw new Error(`That file is missing ${path}`);
  const doc = new DOMParser().parseFromString(dec.decode(bytes), 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('That file could not be parsed');
  return doc;
}

/** A blob URL for an archive entry, remembered so it can be released. */
function urlFor(entries: Entries, path: string, urls: string[]) {
  const bytes = entries.get(path);
  if (!bytes) return null;
  const url = URL.createObjectURL(new Blob([bytes], { type: guessMime(path) }));
  urls.push(url);
  return url;
}

/** A picture out of the archive, decoded only as it scrolls into view. */
function picture(url: string, cls = 'doc-image') {
  const img = el('img', cls);
  img.src = url;
  img.alt = '';
  img.loading = 'lazy';
  return img;
}

function guessMime(path: string) {
  const ext = path.slice(path.lastIndexOf('.') + 1).toLowerCase();
  return ({
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml',
  })[ext] || 'application/octet-stream';
}

// The table cells one document may still draw, MAX_CELLS across all its tables.
// Per table, a workbook of many sheets would multiply the ceiling.
type Cells = { left: number };
/** Exported, with tableOf(), only for their test. */
export const cellsFor = (): Cells => ({ left: MAX_CELLS });

/** Said in place of the rows, or the sheets, past the document's cells. */
function cutShort(what: string) {
  const p = el('p', 'doc-missing');
  p.textContent = `The rest of this ${what} is too large to show here.`;
  return p;
}

/**
 * A table from rows of strings, with the first row as the head. Cells are
 * `string | null` because that's what DOM textContent answers and accepts.
 */
export function tableOf(rows: (string | null)[][], cells: Cells) {
  const t = el('table', 'doc-table');
  const wrap = el('div', 'doc-table-wrap');
  const body = el('tbody');
  let cut = false;
  rows.forEach((row, n) => {
    if (cells.left <= 0) { cut = true; return; }
    const tr = el('tr');
    for (const value of row) {
      // Checked per cell, not per row: a one-line .csv with millions of commas would
      // otherwise create millions of elements.
      if (cells.left <= 0) { cut = true; break; }
      const cell =el(n === 0 ? 'th' : 'td');
      cell.textContent = value;
      tr.append(cell);
      cells.left--;
    }
    if (n === 0) {
      const thead = el('thead');
      thead.append(tr);
      t.append(thead);
    } else {
      body.append(tr);
    }
  });
  t.append(body);
  wrap.append(t);
  if (cut) wrap.append(cutShort('table'));
  return wrap;
}

/** A heading for a section of a multi-part document (a slide, a sheet, a page). */
function partHead(text: string) {
  const h = el('h2', 'doc-part');
  h.textContent = text;
  return h;
}

// --- OOXML: Word ---

// A Word document as a flow of blocks: `w:p` paragraphs (style and list
// references) and `w:tbl` tables; `w:r` runs carry emphasis and `w:drawing`
// pictures. numbering.xml is not resolved, so lists are nested <ul>s and a
// numbered list gets bullets.
async function ooxmlText(blob: Blob, urls: string[]) {
  const entries = await openDoc(blob);
  const doc = xmlOf(entries, 'word/document.xml');
  const rels = relationships(entries, 'word/_rels/document.xml.rels');
  const body = byLocal(doc, 'body')[0];
  if (!body) throw new Error('That document has no body');

  const frag = document.createDocumentFragment();
  const out = el('div', 'doc-flow');
  frag.append(out);
  let list = null;
  let images = 0;
  let n = 0;
  const cells = cellsFor();
  for (const node of flow(body)) {
    if (n++ > MAX_BLOCKS) break;
    if (node.localName === 'tbl') {
      list = null;
      out.append(wordTable(node, cells));
      continue;
    }
    if (node.localName !== 'p') continue;
    const level = listLevel(node);
    const block = wordParagraph(node, entries, rels, urls, () => images++ < MAX_IMAGES);
    if (level === null) { list = null; out.append(block); continue; }
    // A run of list paragraphs becomes one list, nested one <ul> deep per level.
    if (!list) { list = el('ul', 'doc-list'); out.append(list); }
    // `Element`, not the `<ul>` it starts as: the walk below may step onto a
    // nested list.
    let host: Element = list;
    for (let d = 0; d < Math.min(level, 6); d++) {
      const last = host.lastElementChild;
      const nested = last && childOf(last, 'ul');
      if (nested) { host = nested; continue; }
      const deeper = el('ul');
      (last || host).append(deeper);
      host = deeper;
    }
    const li = el('li');
    li.append(...block.childNodes);
    host.append(li);
  }
  if (!out.childNodes.length) throw new Error('That document has nothing in it to show');
  return frag;
}

/** What Word wraps words in without their being any less there: a tracked insertion or move, a form field. */
const WRAPPERS = new Set(['ins', 'moveTo', 'sdt', 'sdtContent', 'smartTag']);

/** The children of a node, with the wrappers' own in their place. */
const flow = (node: Element): Element[] =>
  [...node.children].flatMap(c => (WRAPPERS.has(c.localName) ? flow(c) : [c]));

/**
 * The words of an OOXML node: its `t` runs, with the ends of its paragraphs and
 * its own breaks as new lines. A `tab` outside a run is a stop on the ruler.
 */
function ooxmlWords(node: Element): string {
  let out = '';
  for (const n of byLocal(node, '*')) {
    switch (n.localName) {
      case 't': out += n.textContent; break;
      case 'p': if (out) out += '\n'; break;
      case 'br': case 'cr': out += '\n'; break;
      case 'tab': if (n.parentElement?.localName === 'r') out += '\t'; break;
    }
  }
  return out;
}

/** An element's words, its new lines drawn as breaks. */
function setLines(host: Element, text: string) {
  text.split('\n').forEach((line, n) => {
    if (n) host.append(document.createElement('br'));
    if (line) host.append(line);
  });
}

/** The list level of a paragraph, or null if it is not a list item. */
function listLevel(p: Element) {
  const props = childOf(p, 'pPr');
  const num = props && childOf(props, 'numPr');
  if (!num) return null;
  const ilvl = childOf(num, 'ilvl');
  const v = ilvl && Number(ilvl.getAttribute('w:val') ?? ilvl.getAttribute('val'));
  return v !== null && Number.isFinite(v) ? Math.max(0, v) : 0;
}

function wordParagraph(p: Element, entries: Entries, rels: Rels, urls: string[],
  mayDrawImage: () => boolean) {
  const props = childOf(p, 'pPr');
  const style = props && childOf(props, 'pStyle');
  const name = (style?.getAttribute('w:val') || style?.getAttribute('val') || '').toLowerCase();
  // Heading1..Heading9, and the aliases Word itself writes for a title page.
  const heading = /^heading([1-9])$/.exec(name);
  // SAFETY: the cast reads the clamp as a type - Math.min(6, 1-9) can't leave
  // h1..h6; the other two arms are literals.
  const tag = (heading ? 'h' + Math.min(6, Number(heading[1]))
    : name === 'title' ? 'h1'
    : name === 'subtitle' ? 'h2'
    : 'p') as keyof HTMLElementTagNameMap;
  const block = el(tag, name === 'quote' || name === 'intensequote' ? 'doc-quote' : '');

  for (const child of flow(p)) {
    if (child.localName === 'r') {
      block.append(...wordRun(child, entries, rels, urls, mayDrawImage));
    } else if (child.localName === 'hyperlink') {
      // Address is in the relationship the id points at, but not made live -
      // shown, not offered, for a link out of someone else's document.
      const span = el('span', 'doc-link');
      for (const r of flow(child).filter(c => c.localName === 'r')) {
        span.append(...wordRun(r, entries, rels, urls, mayDrawImage));
      }
      block.append(span);
    }
  }
  if (!block.childNodes.length) block.append(document.createElement('br'));
  return block;
}

/** How Word writes that a run does not have a mark. "none" is an underline's. */
const WORD_OFF = new Set(['0', 'false', 'off', 'none']);

/** One run: its text, its emphasis, and any picture drawn inside it. */
function wordRun(r: Element, entries: Entries, rels: Rels, urls: string[],
  mayDrawImage: () => boolean) {
  const out: Node[] = [];
  const props = childOf(r, 'rPr');
  // One childOf per flag, not two: same scan, done once rather than twice.
  const on = (what: string) => {
    const flag = props && childOf(props, what);
    return !!flag && !WORD_OFF.has(flag.getAttribute('w:val') ?? '');
  };

  for (const child of r.children) {
    if (child.localName === 't') {
      // Only a document/doctype textContent answers null; neither is a child
      // of a run, so `!` is safe.
      let node: Node = document.createTextNode(child.textContent!);
      // Innermost first, so bold-and-italic nests rather than fighting.
      if (on('i')) node = nest('em', node);
      if (on('b')) node = nest('strong', node);
      if (on('u')) node = nest('u', node);
      if (on('strike')) node = nest('s', node);
      out.push(node);
    } else if (child.localName === 'br') {
      out.push(document.createElement('br'));
    } else if (child.localName === 'tab') {
      out.push(document.createTextNode('\t'));
    } else if (child.localName === 'drawing' || child.localName === 'pict') {
      const img = wordImage(child, entries, rels, urls, mayDrawImage);
      if (img) out.push(img);
    }
  }
  return out;
}

const nest = (tag: keyof HTMLElementTagNameMap, child: Node) => {
  const n = document.createElement(tag);
  n.append(child);
  return n;
};

/**
 * A picture inside a run: `r:embed` -> relationship -> archive entry. Every
 * step is a lookup, so a target like `../../etc/passwd` resolves to no entry
 * rather than reaching anywhere.
 */
function wordImage(node: Element, entries: Entries, rels: Rels, urls: string[],
  mayDrawImage: () => boolean) {
  if (!mayDrawImage()) return null;
  const blip = byLocal(node, 'blip')[0];
  const id = blip?.getAttribute('r:embed') || blip?.getAttribute('embed');
  const target = id && rels.get(id);
  if (!target) return null;
  const url = urlFor(entries, resolveFrom('word/', target), urls);
  return url ? picture(url) : null;
}

function wordTable(tbl: Element, cells: Cells) {
  const rows: string[][] = [];
  for (const tr of flow(tbl).filter(n => n.localName === 'tr')) {
    if (cells.left <= 0) break;
    rows.push(flow(tr).filter(n => n.localName === 'tc').map(ooxmlWords));
  }
  return tableOf(rows, cells);
}

// --- OOXML: PowerPoint ---

// A deck, one section per slide, ordered by slide number compared numerically.
// The slide-id list is not read, so hidden slides are not handled.
async function ooxmlSlides(blob: Blob, urls: string[]) {
  const entries = await openDoc(blob);
  const slides = [...entries.keys()]
    .filter(k => /^ppt\/slides\/slide\d+\.xml$/.test(k))
    .sort((a, b) => slideNo(a) - slideNo(b))
    .slice(0, MAX_PAGES);
  if (!slides.length) throw new Error('That presentation has no slides');

  const frag = document.createDocumentFragment();
  // Across the whole deck, not per slide, or MAX_IMAGES is exceeded many times over.
  let images = 0;
  slides.forEach((path, n) => {
    const section = el('section', 'doc-slide');
    section.append(partHead(`Slide ${n + 1}`));
    const body = el('div', 'doc-flow');
    try {
      const doc = xmlOf(entries, path);
      const rels = relationships(entries, path.replace('slides/', 'slides/_rels/') + '.rels');
      // Each shape's text is a:p paragraphs of a:t runs. No title/body
      // distinction - "usually the first shape" isn't a rule any file states.
      for (const p of byLocal(doc, 'p')) {
        const text = ooxmlWords(p);
        if (!text.trim()) continue;
        const line = el('p');
        setLines(line, text);
        body.append(line);
      }
      let drawn = 0;
      for (const blip of byLocal(doc, 'blip')) {
        if (drawn++ >= 12 || images >= MAX_IMAGES) break;
        const id = blip.getAttribute('r:embed') || blip.getAttribute('embed');
        const target = id && rels.get(id);
        if (!target) continue;
        const url = urlFor(entries, resolveFrom('ppt/slides/', target), urls);
        if (!url) continue;
        images++;
        body.append(picture(url));
      }
    } catch {
      const bad = el('p', 'doc-missing');
      bad.textContent = 'This slide could not be read.';
      body.append(bad);
    }
    section.append(body);
    frag.append(section);
  });
  return frag;
}

// --- OOXML: Excel ---

/**
 * A workbook, one table per sheet. Cell values are shared-string-table
 * indices when `t="s"`, literal numbers otherwise. Formulas aren't
 * evaluated - the cached value Excel stored is what's shown.
 */
async function ooxmlSheets(blob: Blob) {
  const entries = await openDoc(blob);
  const shared = sharedStrings(entries);
  const parts = [...entries.keys()]
    .filter(k => /^xl\/worksheets\/[^/]+\.xml$/.test(k))
    .sort((a, b) => slideNo(a) - slideNo(b));
  const sheets = workbookSheets(entries, parts).slice(0, MAX_PAGES);
  if (!sheets.length) throw new Error('That workbook has no sheets');

  const frag = document.createDocumentFragment();
  const budget = cellsFor();
  sheets.every(({ path, name }, n) => {
    if (budget.left <= 0) { frag.append(cutShort('workbook')); return false; }
    const section = el('section', 'doc-sheet');
    section.append(partHead(name || `Sheet ${n + 1}`));
    try {
      const doc = xmlOf(entries, path);
      const rows: (string | null)[][] = [];
      let built = 0;
      for (const row of byLocal(doc, 'row')) {
        // Built no further than the table can draw.
        if (rows.length > MAX_BLOCKS || built > budget.left) break;
        const cells: (string | null)[] = [];
        for (const c of [...row.children].filter(x => x.localName === 'c')) {
          // Bounded per row, like tableOf()'s .csv path: a <c> with no `r`
          // attribute falls through to a plain push, otherwise unbounded.
          if (cells.length > 4096) break;
          // Column letter in r="B7" is the position; without it a gap in the
          // middle would close up.
          const at = colIndex(c.getAttribute('r') || '');
          const value = cellValue(c, shared);
          if (at >= 0 && at < 512) {
            while (cells.length < at) cells.push('');
            cells[at] = value;
          } else {
            cells.push(value);
          }
        }
        rows.push(cells);
        built += cells.length;
      }
      section.append(tableOf(rows, budget));
    } catch {
      const bad = el('p', 'doc-missing');
      bad.textContent = 'This sheet could not be read.';
      section.append(bad);
    }
    frag.append(section);
    return true;
  });
  return frag;
}

function sharedStrings(entries: Entries) {
  const out: string[] = [];
  if (!entries.has('xl/sharedStrings.xml')) return out;
  try {
    const doc = xmlOf(entries, 'xl/sharedStrings.xml');
    for (const si of byLocal(doc, 'si')) {
      out.push(byLocal(si, 't').map(t => t.textContent).join(''));
    }
  } catch { /* a workbook with no readable strings still has its numbers */ }
  return out;
}

/** The worksheets as workbook.xml lists its tabs, each tab's `r:id` resolved
 *  through the workbook's relationships. */
function workbookSheets(entries: Entries, parts: string[]) {
  let tabs: { rid: string, name: string }[] = [];
  try {
    const doc = xmlOf(entries, 'xl/workbook.xml');
    tabs = byLocal(doc, 'sheet').map(s => ({ rid: s.getAttribute('r:id') || '', name: s.getAttribute('name') || '' }));
  } catch {
    // No workbook part: the sheets alone, unnamed, in number order.
  }
  return sheetOrder(tabs, relationships(entries, 'xl/_rels/workbook.xml.rels'), parts);
}

// The sheets in tab order under their tab names. A tab names its part through a
// relationship, never by number. Unnamed parts follow in number order; chart
// sheets are left out. Exported for its test.
export function sheetOrder(tabs: { rid: string, name: string }[], rels: Rels, parts: string[]) {
  const out: { path: string, name: string }[] = [];
  const taken = new Set<string>();
  for (const tab of tabs) {
    const target = rels.get(tab.rid);
    const path = target ? resolveFrom('xl/', target) : '';
    if (!parts.includes(path) || taken.has(path)) continue;
    taken.add(path);
    out.push({ path, name: tab.name });
  }
  for (const path of parts) if (!taken.has(path)) out.push({ path, name: '' });
  return out;
}

function cellValue(c: Element, shared: string[]) {
  const type = c.getAttribute('t');
  if (type === 'inlineStr') return byLocal(c, 't').map(t => t.textContent).join('');
  const v = childOf(c, 'v');
  if (!v) return '';
  if (type === 's') {
    const i = Number(v.textContent);
    return Number.isInteger(i) && shared[i] !== undefined ? shared[i] : '';
  }
  return v.textContent;
}

/** "B7" -> 1. Letters only, so a malformed reference answers -1. */
export function colIndex(ref: string) {
  const m = /^([A-Z]+)/.exec(ref);
  if (!m) return -1;
  let n = 0;
  for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

// --- OpenDocument ---

/**
 * An ODF text or presentation document. content.xml holds `text:h`, `text:p`,
 * `text:list` and `table:table`; a presentation adds `draw:page` per slide.
 * One reader for both - the only difference is the container.
 */
async function odfText(blob: Blob, urls: string[]) {
  const entries = await openDoc(blob);
  const doc = xmlOf(entries, 'content.xml');
  const pages = byLocal(doc, 'page');
  const frag = document.createDocumentFragment();

  if (pages.length) {
    const drawn: Drawn = { blocks: 0, images: 0, cells: cellsFor() };
    pages.slice(0, MAX_PAGES).forEach((page, n) => {
      const section = el('section', 'doc-slide');
      section.append(partHead(page.getAttribute('draw:name') || `Slide ${n + 1}`));
      const body = el('div', 'doc-flow');
      odfBlocks(page, body, entries, urls, drawn);
      section.append(body);
      frag.append(section);
    });
    return frag;
  }

  const body = byLocal(doc, 'text')[0];
  if (!body) throw new Error('That document has no body');
  const out = el('div', 'doc-flow');
  odfBlocks(body, out, entries, urls);
  if (!out.childNodes.length) throw new Error('That document has nothing in it to show');
  frag.append(out);
  return frag;
}

/**
 * The words of an ODF node. A line break, a tab and a run of spaces are elements
 * there, which textContent does not see; the file's own spacing means one space.
 */
function odfWords(node: Element): string {
  let out = '';
  for (const n of node.childNodes) {
    if (n.nodeType === 3) out += (n.nodeValue ?? '').replace(/\s+/g, ' ');
    if (!(n instanceof Element)) continue;
    switch (n.localName) {
      case 'line-break': out += '\n'; break;
      case 'tab': out += '\t'; break;
      // Hard ones: a page folds the ordinary kind into one.
      case 's': out += '\u00a0'.repeat(Math.min(64, Number(n.getAttribute('text:c') || 1) || 1)); break;
      case 'p': case 'h': out += (out.trim() ? '\n' : '') + odfWords(n); break;
      default: out += odfWords(n);
    }
  }
  return out;
}

/** How much of one document has been drawn, kept across its slides so the ceilings hold per document. */
type Drawn = { blocks: number, images: number, cells: Cells };

function odfBlocks(root: Element, host: HTMLElement, entries: Entries, urls: string[],
  drawn: Drawn = { blocks: 0, images: 0, cells: cellsFor() }) {
  const walk = (node: Element, into: Element) => {
    for (const child of node.children) {
      if (drawn.blocks++ > MAX_BLOCKS) return;
      switch (child.localName) {
        case 'h': {
          const level = Number(child.getAttribute('text:outline-level') || 1);
          // SAFETY: same clamp reasoning as wordParagraph() - always h1..h6
          // regardless of what the outline level claims.
          const h = el(('h' + Math.min(6, Math.max(1, level))) as keyof HTMLElementTagNameMap);
          setLines(h, odfWords(child));
          into.append(h);
          break;
        }
        case 'p': {
          const p = el('p');
          setLines(p, odfWords(child));
          // A paragraph can hold a frame with a picture inside it.
          for (const image of byLocal(child, 'image')) {
            if (drawn.images++ >= MAX_IMAGES) break;
            const href = image.getAttribute('xlink:href') || image.getAttribute('href');
            const url = href && urlFor(entries, href.replace(/^\.?\/+/, ''), urls);
            if (url) into.append(picture(url));
          }
          if (p.textContent.trim()) into.append(p);
          break;
        }
        case 'list': {
          const ul = el('ul', 'doc-list');
          for (const item of [...child.children].filter(c => c.localName === 'list-item')) {
            const li = el('li');
            walk(item, li);
            ul.append(li);
          }
          into.append(ul);
          break;
        }
        case 'table': {
          const rows: (string | null)[][] = [];
          for (const tr of byLocal(child, 'table-row')) {
            if (drawn.cells.left <= 0) break;
            rows.push(odfCells(tr).map(cellWords));
          }
          into.append(tableOf(rows, drawn.cells));
          break;
        }
        default:
          // Frames, sections, text boxes: containers whose children are blocks.
          if (child.children.length) walk(child, into);
      }
    }
  };
  walk(root, host);
}

/** A row's cells, those a merged one lies over included: left out, the rest of the row moves under the wrong heading. */
const odfCells = (tr: Element) => [...tr.children].filter(c => /^(covered-)?table-cell$/.test(c.localName));
const cellWords = (c: Element) => (c.localName === 'table-cell' ? odfWords(c) : '');

/** A spreadsheet is the same content.xml, and its tables are the whole of it. */
async function odfSheets(blob: Blob) {
  const entries = await openDoc(blob);
  const doc = xmlOf(entries, 'content.xml');
  const tables = byLocal(doc, 'table').filter(t => t.localName === 'table').slice(0, MAX_PAGES);
  if (!tables.length) throw new Error('That workbook has no sheets');
  const frag = document.createDocumentFragment();
  const budget = cellsFor();
  tables.every((table, n) => {
    if (budget.left <= 0) { frag.append(cutShort('workbook')); return false; }
    const section = el('section', 'doc-sheet');
    section.append(partHead(table.getAttribute('table:name') || `Sheet ${n + 1}`));
    const rows: (string | null)[][] = [];
    let built = 0;
    for (const tr of byLocal(table, 'table-row')) {
      if (rows.length > MAX_BLOCKS || built > budget.left) break;
      const cells: (string | null)[] = [];
      for (const c of odfCells(tr)) {
        // ODF collapses identical cells into one with a repeat count, which
        // a trailing empty run can claim is in the thousands - capped here,
        // and the row at 4096 as the xlsx one is.
        const repeat = Math.min(64, Number(c.getAttribute('table:number-columns-repeated') || 1) || 1);
        const words = cellWords(c);
        for (let i = 0; i < repeat && cells.length <= 4096; i++) cells.push(words);
      }
      // Trailing empties, which every ODF sheet has a great many of.
      while (cells.length && !cells[cells.length - 1]) cells.pop();
      if (cells.length) rows.push(cells);
      built += cells.length;
    }
    section.append(tableOf(rows, budget));
    frag.append(section);
    return true;
  });
  return frag;
}

// --- CSV ---

/**
 * A delimited file as a table. Delimiter is sniffed from the first line, not
 * the extension - a locale where comma is the decimal point writes .csv
 * files that are actually semicolon-separated.
 */
async function delimited(blob: Blob) {
  const text = await blob.text();
  const head = text.slice(0, 4096).split('\n')[0] || '';
  const sep = [',', ';', '\t', '|']
    // `as const` so the pair is read as (delimiter, count), not two of either.
    .map(c => [c, head.split(c).length] as const)
    .sort((a, b) => b[1] - a[1])[0][0];
  const all = parseDelimited(text, sep);
  const rows = all.slice(0, MAX_BLOCKS);
  if (!rows.length) throw new Error('That file has no rows');
  const frag = document.createDocumentFragment();
  const cells = cellsFor();
  frag.append(tableOf(rows, cells));
  if (all.length > rows.length && cells.left > 0) frag.append(cutShort('table'));
  return frag;
}

/**
 * RFC 4180 quoting: doubled quotes inside a quoted field, newlines allowed.
 * Exported only for its test - one of the few pieces here checkable without
 * a DOM.
 */
export function parseDelimited(text: string, sep: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') { field += ch; continue; }
      if (text[i + 1] === '"') { field += '"'; i++; continue; }
      quoted = false;
      continue;
    }
    // Only at the start of a field: the one in `5" pipe` is an inch mark.
    if (ch === '"' && !field) { quoted = true; continue; }
    if (ch === sep) { row.push(field); field = ''; continue; }
    if (ch === '\n') {
      row.push(field.replace(/\r$/, ''));
      rows.push(row);
      row = [];
      field = '';
      if (rows.length > MAX_BLOCKS) return rows;
      continue;
    }
    field += ch;
  }
  if (field || row.length) { row.push(field.replace(/\r$/, '')); rows.push(row); }
  return rows;
}

// --- SVG ---

// An SVG, drawn: the one reader that puts a document's own markup on the page, so
// the one that sanitises. Parsed detached, then walked against an allow-list:
// anything else is dropped, as are event handlers and off-document references.
async function svgDoc(blob: Blob) {
  const doc = new DOMParser().parseFromString(await blob.text(), 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.localName !== 'svg' || doc.querySelector('parsererror')) {
    throw new Error('That file is not an SVG this app can read');
  }
  scrub(root);
  const holder = el('div', 'doc-svg');
  holder.append(document.importNode(root, true));
  const frag = document.createDocumentFragment();
  frag.append(holder);
  return frag;
}

const SVG_OK = new Set([
  'svg', 'g', 'defs', 'symbol', 'use', 'title', 'desc', 'metadata',
  'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
  'text', 'tspan', 'textPath',
  'linearGradient', 'radialGradient', 'stop', 'pattern', 'clipPath', 'mask',
  'filter', 'feGaussianBlur', 'feOffset', 'feBlend', 'feColorMatrix', 'feMerge',
  'feMergeNode', 'feFlood', 'feComposite', 'feDropShadow',
  'marker', 'switch', 'style',
]);

// How deep the allow-list walk goes. scrub() recurses per level; past this the
// subtree is removed, never kept unscrubbed.
const MAX_SVG_DEPTH = 256;

// Strip one element's attributes. Separate from the walk so the root `<svg>` is
// scrubbed too.
function scrubAttrs(node: Element) {
  for (const attr of [...node.attributes]) {
    const name = attr.name.toLowerCase();
    const local = name.includes(':') ? name.slice(name.indexOf(':') + 1) : name;
    const value = attr.value.trim().toLowerCase();
    // Drop every on* handler and anything pointing outside this document (#id refs
    // stay, for <use>). Matched on the local name, so a custom namespace prefix
    // cannot slip past. `style` and presentation attributes holding a url() or a CSS
    // escape are references too.
    const away = name.startsWith('on')
      || local === 'style'
      || (/^(href|src|from|to|values|begin|end)$/.test(local) && !value.startsWith('#'))
      || /url\s*\((?!\s*['"]?\s*#)/.test(value)
      || (value.includes('\\') && value.includes('('))
      || value.includes('javascript:')
      || value.includes('data:text/html');
    if (away) node.removeAttribute(attr.name);
  }
}

// Exported for tests/documents.test.js only. The one exception to "nothing that
// reads a foreign document may touch innerHTML".
export function scrub(node: Element, depth = 0) {
  if (depth === 0) scrubAttrs(node);
  if (depth >= MAX_SVG_DEPTH) { node.replaceChildren(); return; }
  for (const child of [...node.children]) {
    if (!SVG_OK.has(child.localName)) { child.remove(); continue; }
    // A <style> anywhere in an inline SVG applies to the whole page and can leak
    // through url(). Emptied, not dropped, so the drawing still renders.
    if (child.localName === 'style') {
      child.textContent = '';
      scrubAttrs(child);
      continue;
    }
    scrubAttrs(child);
    scrub(child, depth + 1);
  }
}

// --- Comic archives ---

/** A CBZ: every picture in it, in the order its names sort. */
async function comic(blob: Blob, urls: string[]) {
  const entries = await openDoc(blob);
  const pages = [...entries.keys()]
    .filter(k => /\.(png|jpe?g|gif|webp|bmp)$/i.test(k) && !k.startsWith('__MACOSX'))
    // Natural order, so page10 comes after page9 rather than after page1.
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .slice(0, MAX_PAGES);
  if (!pages.length) throw new Error('That archive has no pages in it');
  const frag = document.createDocumentFragment();
  const wall = el('div', 'doc-pages');
  for (const path of pages) {
    const url = urlFor(entries, path, urls);
    if (url) wall.append(picture(url, 'doc-page'));
  }
  frag.append(wall);
  return frag;
}
