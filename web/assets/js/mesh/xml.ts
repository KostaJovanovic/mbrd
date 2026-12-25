// Minimal XML scanner/parser for mesh formats (3MF, AMF, Collada). No
// DOMParser — mesh/ must run under Node with no browser, and foreign documents
// must not build a real DOM. scanXML() streams tags; parseXML() builds a small
// tree where needed. Scanner avoids per-vertex allocation (3MF has one element
// per vertex). DOCTYPE skipped (no entity expansion, no XXE). Namespace
// prefixes stripped — the formats here use one vocabulary per document.

import { MeshError } from './shared.ts';

/** The most elements a model document may contain, tags and all. A 3MF's
 *  per-vertex elements make this the count that grows, so it is generous - past
 *  it the document is not a model but a way of spending a minute. */
const MAX_ELEMENTS = 8_000_000;

/** How deep a tree from parseXML() may nest. A Collada scene graph is tens of
 *  levels in a real file. */
const MAX_DEPTH = 1024;

export type XmlAttrs = Record<string, string>;

export type XmlHandlers = {
  /** A start tag, or the start half of a self-closing one. */
  open?: (name: string, attrs: XmlAttrs) => void;
  /** An end tag, and also the close of a self-closing element - so every
   *  `open` is matched by exactly one `close` and a handler can count depth. */
  close?: (name: string) => void;
  /** Character data between tags, entity-decoded, only where it is not blank.
   *  Not accumulated: a run split by a comment arrives as two calls. */
  text?: (value: string) => void;
};

/** Walk tags in document order. Forgiving (PIs, comments, CDATA, DOCTYPE
 * skipped; unmatched end tags tolerated) but strict about bounds — a start
 * delimiter with no end stops at EOF, never runs off. */
export function scanXML(text: string, on: XmlHandlers) {
  const len = text.length;
  let i = 0;
  let elements = 0;

  while (i < len) {
    const lt = text.indexOf('<', i);
    if (lt < 0) break;

    if (lt > i && on.text) {
      const raw = text.slice(i, lt);
      // Skip blank runs (indentation between tags).
      if (raw.trim()) on.text(decodeEntities(raw));
    }

    const next = text[lt + 1];

    if (next === '!') {
      if (text.startsWith('<!--', lt)) {
        const end = text.indexOf('-->', lt + 4);
        i = end < 0 ? len : end + 3;
        continue;
      }
      if (text.startsWith('<![CDATA[', lt)) {
        const end = text.indexOf(']]>', lt + 9);
        const body = text.slice(lt + 9, end < 0 ? len : end);
        // CDATA is literal by definition - no entity decoding.
        if (on.text && body.trim()) on.text(body);
        i = end < 0 ? len : end + 3;
        continue;
      }
      // DOCTYPE and any other `<!`, skipped whole, internal subset included.
      i = skipDeclaration(text, lt);
      continue;
    }

    if (next === '?') {
      const end = text.indexOf('?>', lt + 2);
      i = end < 0 ? len : end + 2;
      continue;
    }

    if (next === '/') {
      const gt = text.indexOf('>', lt + 2);
      if (gt < 0) break;
      if (on.close) on.close(localName(text.slice(lt + 2, gt).trim()));
      i = gt + 1;
      continue;
    }

    // An ordinary start tag. Find its `>`, honouring quotes - an attribute value
    // may contain one, and `<part name="a>b"/>` is legal and does occur.
    const gt = tagEnd(text, lt + 1);
    if (gt < 0) break;
    if (++elements > MAX_ELEMENTS) throw new MeshError('This document has more elements than a model has');
    let body = text.slice(lt + 1, gt);
    let selfClosing = false;
    if (body.endsWith('/')) { selfClosing = true; body = body.slice(0, -1); }

    const sp = body.search(/[\s/]/);
    const name = localName(sp < 0 ? body : body.slice(0, sp));
    if (on.open) {
      const attrs: XmlAttrs = {};
      if (sp >= 0) readAttrs(body, sp, attrs);
      on.open(name, attrs);
    }
    if (selfClosing && on.close) on.close(name);
    i = gt + 1;
  }
}

/** The index of the `>` that ends a start tag, skipping quoted regions. */
function tagEnd(text: string, from: number) {
  let quote = '';
  for (let i = from; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === quote) quote = ''; continue; }
    if (c === '"' || c === "'") { quote = c; continue; }
    if (c === '>') return i;
  }
  return -1;
}

/** Past a `<!...>`, counting the brackets of an internal DTD subset so that a
 *  `>` inside one does not end the declaration early. */
function skipDeclaration(text: string, lt: number) {
  let depth = 0;
  for (let i = lt + 2; i < text.length; i++) {
    const c = text[i];
    if (c === '[') depth++;
    else if (c === ']') { if (depth > 0) depth--; }
    else if (c === '>' && !depth) return i + 1;
  }
  return text.length;
}

const isSpace = (c: string) => c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '\f' || c === '\v';

// `name = "value"`, `name='value'` and `name=value`, in one forward pass. Not a
// regex: one backtracks quadratically over a long name with no `=`.
function readAttrs(body: string, from: number, into: XmlAttrs) {
  const n = body.length;
  let i = from;
  while (i < n) {
    const c = body[i];
    if (isSpace(c) || c === '=' || c === '/' || c === '>') { i++; continue; }
    const start = i;
    while (i < n && !isSpace(body[i]) && body[i] !== '=' && body[i] !== '/' && body[i] !== '>') i++;
    const name = body.slice(start, i);
    let j = i;
    while (j < n && isSpace(body[j])) j++;
    if (body[j] !== '=') continue;              // a bare word; the next one starts at `i`
    j++;
    while (j < n && isSpace(body[j])) j++;
    const q = body[j];
    let value: string;
    if (q === '"' || q === "'") {
      const end = body.indexOf(q, j + 1);
      if (end < 0) { i = j + 1; continue; }     // unterminated: not an attribute
      value = body.slice(j + 1, end);
      i = end + 1;
    } else {
      const s = j;
      while (j < n && !isSpace(body[j]) && body[j] !== '"' && body[j] !== "'" && body[j] !== '>') j++;
      if (j === s) { i = s; continue; }         // `name=` and nothing
      value = body.slice(s, j);
      i = j;
    }
    into[localName(name)] = decodeEntities(value);
  }
}

// `ns:thing` -> `thing`, lowercased. See the header for dropping the prefix.
function localName(raw: string) {
  const colon = raw.indexOf(':');
  return (colon < 0 ? raw : raw.slice(colon + 1)).toLowerCase();
}

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
};

// The five built-in entities and numeric references only. Anything else was
// declared in a DOCTYPE this reader skipped, so it is left as written.
function decodeEntities(s: string) {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10);
      // Surrogates and out-of-range code points would throw out of
      // fromCodePoint, which is a crash rather than a bad name.
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return whole;
      return String.fromCodePoint(code);
    }
    return NAMED[body.toLowerCase()] ?? whole;
  });
}

// --- A tree, for the one format that needs one ---

export type XmlNode = {
  name: string;
  attrs: XmlAttrs;
  kids: XmlNode[];
  /** The element's own character data, concatenated. Collada keeps its arrays
   *  here and they are the only reason this exists. */
  text: string;
};

// The whole document as a tree, for Collada only: its geometry is reached by id
// references that may point forwards. 3MF and AMF scan instead (see header).
export function parseXML(text: string): XmlNode {
  const root: XmlNode = { name: '#document', attrs: {}, kids: [], text: '' };
  const stack: XmlNode[] = [root];
  scanXML(text, {
    open(name, attrs) {
      // find(), findAll() and the Collada walks recurse once per level, so a
      // document nested past this would end in a stack overflow instead.
      if (stack.length > MAX_DEPTH) throw new MeshError('This document nests its elements too deeply');
      const node: XmlNode = { name, attrs, kids: [], text: '' };
      stack[stack.length - 1].kids.push(node);
      stack.push(node);
    },
    close() {
      // Never pop the root: an unbalanced end tag would orphan every later element.
      if (stack.length > 1) stack.pop();
    },
    text(value) {
      const top = stack[stack.length - 1];
      top.text = top.text ? top.text + ' ' + value : value;
    },
  });
  return root;
}

/** Every descendant with this name, in document order. */
export function findAll(node: XmlNode, name: string, into: XmlNode[] = []) {
  for (const kid of node.kids) {
    if (kid.name === name) into.push(kid);
    findAll(kid, name, into);
  }
  return into;
}

/** The first descendant with this name, or null. */
export function find(node: XmlNode, name: string): XmlNode | null {
  for (const kid of node.kids) {
    if (kid.name === name) return kid;
    const deep = find(kid, name);
    if (deep) return deep;
  }
  return null;
}

/** The immediate children with this name. */
export function children(node: XmlNode, name: string) {
  return node.kids.filter(k => k.name === name);
}

// Whitespace-separated numbers. A malformed one becomes NaN rather than a
// throw; callers bounds-check or leave it to finish()'s finiteness guard.
export function floats(text: string) {
  const out: number[] = [];
  for (const tok of text.split(/\s+/)) {
    if (tok) out.push(+tok);
  }
  return out;
}
