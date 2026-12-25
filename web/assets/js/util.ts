// Small shared helpers: here if most of the graph wants it and it is short.
// Dependency-free except errors.ts (for emitter's catch). Document access
// (el, readToken) happens inside the call, not at import time, so everything
// that imports this stays loadable outside a browser.

import { reportCaught } from './errors.ts';

export const clamp = (v: number, lo: number, hi: number) => v < lo ? lo : v > hi ? hi : v;

/**
 * Positive remainder. Keeps tiled background offsets inside 32-bit LayoutUnit
 * range. Branched (not the one-liner) to avoid floating-point drift on in-range values.
 */
export function wrap(n: number, tile: number) {
  const r = n % tile;
  // -0 from `%` on negative whole multiples — normalize to 0.
  if (r === 0) return 0;
  if (r > 0) return r;
  // A small negative remainder + tile can round to exactly `tile`.
  const up = r + tile;
  return up < tile ? up : 0;
}

/**
 * The Escape presses that closed something. Every Escape handler marks the
 * event when it closes a layer, and Android's Back (main.ts) sends an Escape
 * and reads the mark. Not preventDefault(): timeline-view.ts and canvas/input.ts
 * stand down on a prevented Escape, so that signal would change the keyboard.
 */
const closedBy = new WeakSet<Event>();
export const markClosed = (e: Event) => { closedBy.add(e); };
export const wasClosed = (e: Event) => closedBy.has(e);

/** The element with this id, or null. Every module wants this and no other. */
export const el = (id: string) => document.getElementById(id);

/** Create an element, optionally with a class. */
export function makeEl<K extends keyof HTMLElementTagNameMap>(
  tag: K, className = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

/** A `<div>` with a class - the commonest makeEl(), spelled once for its callers. */
export const div = (className = '') => makeEl('div', className);

/**
 * An icon from icons.svg, by symbol id. createElementNS because innerHTML
 * would parse it into the HTML namespace. Here rather than in ui/ so canvas/
 * can draw one too. Pass the id as a whole literal ('i-close'): that is how
 * tests/icons.test.js finds the names asked for.
 */
export function icon(name: string, extra?: string) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', extra ? `ico ${extra}` : 'ico');
  // The label beside it already names it: announcing the glyph too would
  // read the row out twice.
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(NS, 'use');
  use.setAttribute('href', `assets/icons.svg#${name}`);
  svg.append(use);
  return svg;
}

/**
 * Put a string on the clipboard, answering whether it landed. Never throws.
 *
 * navigator.clipboard is gated on a secure context, so on a phone reaching the
 * dev server at http://192.168.x.x the whole namespace is undefined. There the
 * deprecated execCommand('copy') still works, and it runs synchronously, while
 * the press that asked is still the transient activation it needs. Where the
 * API exists it is used alone: falling back after its rejection would come
 * too late for execCommand anyway. The fallback hands focus and the selection
 * back, so copying from an editor does not leave its caret behind.
 */
export function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      return navigator.clipboard.writeText(text).then(() => true, () => false);
    }
  } catch { /* fall through to the old way */ }
  const focused = document.activeElement;
  const sel = getSelection();
  const ranges = sel ? Array.from({ length: sel.rangeCount }, (_, i) => sel.getRangeAt(i)) : [];
  const box = document.createElement('textarea');
  let ok = false;
  try {
    box.value = text;
    // Off-screen but focusable, and readOnly so a phone does not open its
    // keyboard on the way past.
    box.readOnly = true;
    box.style.cssText = 'position:fixed;top:-1000px;left:0;opacity:0';
    document.body.append(box);
    box.select();
    box.setSelectionRange(0, text.length);
    ok = document.execCommand('copy');
  } catch { /* deprecated, and one day gone */ }
  // Removed in a finally: an engine that has dropped execCommand throws, and
  // would otherwise leave one orphan <textarea> per press.
  finally {
    box.remove();
    if (focused instanceof HTMLElement) focused.focus({ preventScroll: true });
    if (sel && ranges.length) { sel.removeAllRanges(); for (const r of ranges) sel.addRange(r); }
  }
  return Promise.resolve(ok);
}

/** Give a non-button element role, tabIndex, and click/Enter/Space handling. */
export function actAsButton(node: HTMLElement, onActivate: () => void, role = 'button') {
  node.setAttribute('role', role);
  node.tabIndex = 0;
  node.addEventListener('click', onActivate);
  node.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onActivate(); }
  });
}

/** Set contentEditable, preferring plaintext-only with fallback to true. */
export function makeEditable(node: HTMLElement) {
  try { node.contentEditable = 'plaintext-only'; }
  catch { node.contentEditable = 'true'; }
  if (!node.isContentEditable) node.contentEditable = 'true';
}

/** Select the entire contents of a node so the first keystroke replaces them. */
export function selectContents(node: Node) {
  const range = document.createRange();
  range.selectNodeContents(node);
  const sel = getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
}

/** The same, then collapsed to the end: a caret after the last character. */
export function caretToEnd(node: Node) {
  const range = document.createRange();
  range.selectNodeContents(node);
  range.collapse(false);
  const sel = getSelection()!;
  sel.removeAllRanges();
  sel.addRange(range);
}

/**
 * A one-line inline editor on a node already showing the text: the board name,
 * an item's name, a font card's specimen. Enter keeps, Escape abandons, blur
 * keeps. `commit` gets what the field renders (innerText, read before the
 * teardown) and whether to keep it; every caller normalises it its own way.
 *
 * `clean` runs on every input, on textContent rather than innerText, which
 * drops a trailing space and would erase the separator before a second word.
 * `watch` subscribes a check for the node going away under the edit - a card
 * culled and rebuilt is a new node, and its blur never comes - and answers the
 * unsubscribe; injected, so this module needs no event bus. Such an edit
 * commits: the letters were typed on purpose, a remount is not a change of mind.
 * `nextFrame` focuses a frame late, for an editor opened by a press whose click
 * is still to come and would blur it.
 */
export function editInline(field: HTMLElement, { seed, clean, commit, watch, nextFrame = false }: {
  seed: string,
  clean?: (text: string) => string,
  commit: (typed: string, keep: boolean) => void,
  watch?: (check: () => void) => () => void,
  nextFrame?: boolean,
}) {
  makeEditable(field);
  field.textContent = seed;
  let done = false;
  let keep = true;

  const onKey = (e: KeyboardEvent) => {
    e.stopPropagation();          // the canvas must not see Delete, space or Escape
    if (e.key === 'Enter') { e.preventDefault(); finish(); }
    else if (e.key === 'Escape') { keep = false; markClosed(e); finish(); }
  };
  const onInput = () => {
    const tidy = clean!(field.textContent || '');
    if (tidy === field.textContent) return;
    field.textContent = tidy;
    // The caret jumped to the front when textContent was rewritten.
    caretToEnd(field);
  };

  function finish() {
    if (done) return;
    done = true;
    const typed = field.innerText;
    field.removeEventListener('keydown', onKey);
    field.removeEventListener('input', onInput);
    field.removeEventListener('blur', finish);
    off?.();
    field.contentEditable = 'false';
    field.blur();
    commit(typed, keep);
  }

  field.addEventListener('keydown', onKey);
  if (clean) field.addEventListener('input', onInput);
  field.addEventListener('blur', finish);
  const off = watch?.(() => { if (!done && !field.isConnected) finish(); });
  // Selected, not just focused: an edit usually replaces the text rather than
  // appends to it.
  const focus = () => { if (done) return; field.focus(); selectContents(field); };
  if (nextFrame) requestAnimationFrame(focus);
  else focus();
}

/**
 * Read a CSS custom property from :root, trimmed. Not cached — tokens change
 * under the whimsy dial and palette. Not free (style flush) — do not call per frame.
 */
export const readToken = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** A CSS time token in milliseconds - CSS writes `0.24s` and `150ms` alike -
 *  or `fallback` where there is no stylesheet to read or no number in it. */
export function cssMs(name: string, fallback: number): number {
  // No stylesheet to read in a test with no browser; a command still runs there.
  if (typeof getComputedStyle !== 'function') return fallback;
  const raw = readToken(name);
  const n = parseFloat(raw);
  if (!Number.isFinite(n)) return fallback;
  return raw.endsWith('ms') ? n : n * 1000;
}

/** A duration token for a script-run animation, 0 when Animations are off:
 *  the quality dial writes 0.01ms, which is no animation, not a very fast one. */
export const animMs = (name = '--dur-base') => {
  const ms = cssMs(name, 0);
  return ms >= 1 ? ms : 0;
};

/** Whether the system asks for reduced motion. Read on every call, never at
 *  import, so a module asking stays loadable with no browser. */
export const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** A phone held sideways: landscape.css's layout, by the same query. From
 *  601px, so a panel that fills the screen (mobile.css) never meets it; to
 *  1000px, or a tablet whose keyboard has shortened the window would match. */
export const SIDEWAYS = '(pointer: coarse) and (min-width: 601px) and (max-width: 1000px) and (min-aspect-ratio: 5/3) and (max-height: 500px)';
export const heldSideways = () => typeof matchMedia === 'function' && matchMedia(SIDEWAYS).matches;

/**
 * Any CSS colour as `#rrggbb`, or null. Here rather than in ui/ because the
 * style tile's swatches (canvas/items.ts) copy a token's hex, and so does the
 * Pigment picker.
 */
export function toHex(value: string): string | null {
  const v = value.trim();
  if (/^#[0-9a-f]{6}$/i.test(v)) return v.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(v)) return '#' + [...v.slice(1)].map(c => c + c).join('').toLowerCase();
  // Percentages would NaN under .map(Number) — fall through to canvas instead.
  const m = v.match(/^rgba?\(([^)]+)\)$/i);
  if (m && !m[1].includes('%')) {
    const [r, g, b] = m[1].split(/[\s,/]+/).map(Number);
    if ([r, g, b].every(Number.isFinite)) {
      return '#' + [r, g, b].map(n => clamp(Math.round(n || 0), 0, 255).toString(16).padStart(2, '0')).join('');
    }
  }
  // Everything else: round-trip through a canvas.
  try {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#000';
    ctx.fillStyle = v;
    const out = ctx.fillStyle;
    return typeof out === 'string' && /^#[0-9a-f]{6}$/i.test(out) ? out.toLowerCase() : null;
  } catch {
    return null;
  }
}

/** Fisher-Yates in place. `rnd` accepts a seeded generator for reproducible shuffles. */
export function shuffle<T>(arr: T[], rnd: () => number = Math.random): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

let _seq = 0;
export function uid(prefix = 'i') {
  // Monotonic + random: unique inside a session and across merged boards.
  return prefix + (++_seq).toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

/**
 * Minimal typed event bus. Handlers never throw into the emitter — caught
 * errors go to reportCaught() (one toast per distinct fault, safe on hot paths).
 */
export type Emitter<E = Record<string, unknown>> = {
  on<K extends keyof E & string>(evt: K, fn: (payload: E[K]) => void): () => void,
  off<K extends keyof E & string>(evt: K, fn: (payload: E[K]) => void): void,
  emit<K extends keyof E & string>(evt: K, payload?: E[K]): void,
};

export function emitter<E = Record<string, unknown>>(): Emitter<E> {
  // `never` parameter is the common supertype of all handler signatures.
  const map = new Map<string, Set<(payload: never) => void>>();
  return {
    on(evt, fn) {
      (map.get(evt) || map.set(evt, new Set()).get(evt)!).add(fn);
      return () => map.get(evt)!.delete(fn);
    },
    off(evt, fn) { map.get(evt)?.delete(fn); },
    emit(evt, payload) {
      for (const fn of map.get(evt) || []) {
        try {
          // SAFETY: on() files each handler under the event it was typed for, so fn takes E[evt].
          (fn as (payload?: E[typeof evt]) => void)(payload);
        }
        catch (e) { reportCaught(e, 'handler for "' + evt + '"'); }
      }
    },
  };
}

/**
 * A queue that runs work one piece at a time, in the order it was handed in.
 * Each caller gets its own work's outcome; the queue itself survives a
 * rejection, or one failed piece would stop everything queued after it.
 */
export function serial() {
  let chain: Promise<unknown> = Promise.resolve();
  return <T>(work: () => T | Promise<T>): Promise<T> => {
    const run = chain.then(work);
    chain = run.catch(() => {});
    return run;
  };
}

/**
 * A vendored module, loaded on first use and kept. A failed load is not
 * remembered, so the next use tries again - and from a changed address, since
 * Chromium answers a second import() of one that failed without asking for it.
 */
export function lazyModule<T>(url: () => string, setUp: (mod: any) => T): () => Promise<T> {
  let loaded: Promise<T> | null = null;
  let failed = 0;
  return () => loaded ??= import(/* @vite-ignore */ url() + (failed ? `?retry=${failed}` : ''))
    .then(setUp)
    .catch((err: unknown) => {
      loaded = null;
      failed++;
      throw err;
    });
}

/** Release capture as one guarded step: some engines report it held, then
 *  invalidate the pointer before releasePointerCapture() runs. */
export function releasePointerSafely(
  element: {
    hasPointerCapture?: (pointerId: number) => boolean,
    releasePointerCapture?: (pointerId: number) => void,
  } | null | undefined,
  pointerId: number,
): boolean {
  if (!element?.releasePointerCapture) return false;
  try {
    if (element.hasPointerCapture && !element.hasPointerCapture(pointerId)) {
      return false;
    }
    element.releasePointerCapture(pointerId);
    return true;
  } catch (error) {
    if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
      return false;
    }
    throw error;
  }
}

/** Take capture without a refusal taking the press down: `setPointerCapture`
 *  throws for a finger already lifted, and thrown out of `pointerdown` that
 *  left a press that selected a card and did nothing else. */
export function capturePointerSafely(
  element: { setPointerCapture?: (pointerId: number) => void } | null | undefined,
  pointerId: number,
): boolean {
  if (!element?.setPointerCapture) return false;
  try {
    element.setPointerCapture(pointerId);
    return true;
  } catch (error) {
    if (typeof DOMException !== 'undefined' && error instanceof DOMException) {
      return false;
    }
    throw error;
  }
}

/** Collapse repeated calls into one per animation frame. */
export function rafThrottle<A extends unknown[]>(fn: (...args: A) => void) {
  let id = 0;
  let lastArgs: A | null = null;
  return function (...args: A) {
    lastArgs = args;
    if (id) return;
    id = requestAnimationFrame(() => { id = 0; fn(...lastArgs!); });
  };
}

export function extOf(name = '') {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

export function baseName(name = '') {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(0, i) : name;
}

export function formatBytes(n: number) {
  if (!Number.isFinite(n)) return '';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return (i === 0 ? n : n.toFixed(n < 10 ? 1 : 0)) + ' ' + u[i];
}

/**
 * When something last changed, as a list of files says it: "Just now",
 * "5 min ago", "Today 14:05", "Yesterday 09:12", "2 Dec", "2 Dec 2025".
 * Calendar days in local time, so 23:59 yesterday is Yesterday at 00:01.
 */
export function whenLabel(at: number, now = Date.now()) {
  if (!at) return '';
  const s = (now - at) / 1000;
  if (s < 60) return 'Just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  const d = new Date(at), today = new Date(now);
  const midnight = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((midnight(today) - midnight(d)) / 86400000);
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Yesterday ${time}`;
  return d.toLocaleDateString(undefined, {
    day: 'numeric', month: 'short',
    year: d.getFullYear() === today.getFullYear() ? undefined : 'numeric',
  });
}

/** Non-null, non-array object guard. Arrays excluded — callers read named keys, not elements. */
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** A string, or '' for anything else: one field of a board read as text. */
export const str = (v: unknown): string => (typeof v === 'string' ? v : '');

/** Own-property test via prototype — Safari 15.4+ has hasOwn, older WebKit does not. */
export const hasOwn = <T extends object>(table: T, key: PropertyKey): boolean =>
  Object.prototype.hasOwnProperty.call(table, key);

/** Whether a value is a 64-char hex string (sha256 content id shape). */
export const isHash = (v: unknown): v is string =>
  typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

/** Safe CSS font family name: alphanumeric + space/dash/underscore, max 40 chars. */
export const isFamily = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$/.test(v);

/**
 * The meta keys that hold one content id. makeItem() (board-model.ts) drops a
 * malformed value under any of them, and state.ts's replaceOldVersions() remaps
 * them, both from this list, so a key added here reaches every walk.
 */
export const META_HASH_KEYS: readonly string[] = [
  'cover', 'shot', 'thumb', 'preview', 'art',
  // The baked ~1024px display copy (optimize/picture.ts, import/drop.ts). A
  // derived asset like the thumb, so it packs and syncs by the same walk.
  'display',
  // The file a picture was decoded from, kept beside it: the .heic or the
  // camera RAW a card's WebP was made out of (import/drop.ts). Packed and
  // synced like any other reference, and dropped by the optimiser, which is
  // the one thing on the board that deliberately throws an original away.
  'source',
  // Legacy key — nothing writes it but old boards still carry it.
  'poster',
  // A folder card out of an archive points into it (import/unpack.ts).
  'archive',
];

/** The optimiser's memo of what it replaced, so undo can put it back. Not in
 *  itemHashes(): exports carry only the small copies. Every store that must
 *  keep bytes alive for undo or the timeline reads these too (heldHashes()). */
export const ORIGINAL_HASH_KEYS: readonly string[] = ['was', 'wasCover'];

type HashBearer = { asset?: { hash?: string } | null, meta?: Record<string, unknown> | null } | null | undefined;

const presentHashes = (list: unknown[]) =>
  list.filter((h): h is string => typeof h === 'string' && h.length > 0);

/**
 * All content hashes an item claims: its asset, every META_HASH_KEYS entry
 * and a folder's listed files. Filtered for presence only — validity is the
 * packer's job. Structurally typed so board-model.ts need not be imported.
 *
 * This is the one list every asset walk is built on: storage/mbrd.ts's
 * boardAssetHashes() and timeline.ts's timelineHashes() both come through here,
 * so a class of reference added in this array reaches the cloud-sync upload for
 * free - which is why meta.art (a link card's fetched album cover) is here and
 * not only where it is written.
 */
export const itemHashes = (item: HashBearer): string[] =>
  presentHashes([
    item?.asset?.hash,
    ...META_HASH_KEYS.map(key => item?.meta?.[key]),
    // A folder dropped from the disk lists its own files: what the card holds
    // until it is opened, so they pack and sync with it.
    ...(Array.isArray(item?.meta?.files) ? item.meta.files.map(f => (isRecord(f) ? f.hash : null)) : []),
  ]);

/** The pictures a board's `wallpaper` names (ui/wallpaper.ts): its own
 *  wallpapers', the photos those were cut from, and the single `asset` an older file has instead. On no item, like a face, so every walk that keeps a face's bytes asks this too:
 *  the packer, boardAssetHashes() and the session's sweep. Read out of files,
 *  so nothing about its shape is trusted. */
export function wallpaperHashes(raw: unknown): string[] {
  if (!isRecord(raw)) return [];
  const customs = Array.isArray(raw.customs) ? raw.customs : [];
  return presentHashes([raw.asset, ...customs.flatMap(c => (isRecord(c) && Array.isArray(c.parts) ? c.parts.flatMap(p => (isRecord(p) ? [p.asset, isRecord(p.photo) ? p.photo.asset : null] : [p])) : []))]);
}

/** The files a board names on no card: its fonts and its wallpaper. Read out of
 *  files too, so nothing about its shape is trusted. */
export function cardlessHashes(doc: { settings?: unknown, wallpaper?: unknown }): string[] {
  const fonts = isRecord(doc.settings) && Array.isArray(doc.settings.fonts) ? doc.settings.fonts : [];
  return [...presentHashes(fonts.map(f => (isRecord(f) ? f.hash : null))), ...wallpaperHashes(doc.wallpaper)];
}

/** The optimiser originals an item still names (ORIGINAL_HASH_KEYS). */
export const originalHashes = (item: HashBearer): string[] =>
  presentHashes(ORIGINAL_HASH_KEYS.map(key => item?.meta?.[key]));

/** Every hash whose bytes must stay stored for this item: what it shows and
 *  packs, plus the originals an undo or a timeline step would put back. */
export const heldHashes = (item: HashBearer): string[] =>
  [...itemHashes(item), ...originalHashes(item)];

/**
 * What a card arrived as, which is not always what it holds.
 *
 * A HEIC or a camera RAW imported since the decoders landed keeps its *picture*
 * at asset.hash and the file it was made from at meta.source - so meta.ext says
 * `webp`, and origName is the only place the .heic or the sensor is still
 * named. Boards written before that, and every other format, answer from
 * meta.ext exactly as they always did. Both shapes have to read for as long as
 * old boards open, which is why this is one function and not a condition
 * written out at each of its callers.
 *
 * Lowercased, like extOf(). Empty string when there is nothing to go on.
 */
export const cameFrom = (
  item: { name?: string, meta?: Record<string, unknown> | null } | null | undefined,
): string => {
  const meta = item?.meta;
  if (typeof meta?.source === 'string' && meta.source
    && typeof meta.origName === 'string' && meta.origName) {
    return extOf(meta.origName);
  }
  const ext = typeof meta?.ext === 'string' && meta.ext ? meta.ext : extOf(item?.name);
  return ext.toLowerCase();
};

