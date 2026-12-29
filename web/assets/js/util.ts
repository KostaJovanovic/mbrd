// Small shared helpers: here if most of the graph wants it and it is short.
// Dependency-free except errors.ts (for emitter's catch). Document access
// (el, readToken) happens inside the call, not at import time, so everything
// that imports this stays loadable outside a browser.

import { reportCaught } from './errors.ts';

export const clamp = (v: number, lo: number, hi: number) => v < lo ? lo : v > hi ? hi : v;

/** "1 card", "2 cards". */
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** A desktop shell's error without what Electron puts before its own words. */
export const shellWords = (why: string) => why.replace(/^Error invoking remote method '[^']*': (Error: )?/, '');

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

/** Escapes that closed a layer, for Android's Back (main.ts). Not
 *  preventDefault(): timeline-view.ts and canvas/input.ts stand down on it. */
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

/** An icon from icons.svg. createElementNS: innerHTML parses it as HTML. Pass
 *  the id as a whole literal; tests/icons.test.js finds names that way. */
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
 * Copy a string; false when it did not land. Without a secure context (plain
 * http on a phone) execCommand('copy') is used, synchronously, while the press
 * still counts; after a clipboard API rejection it would be too late.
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
 * A one-line inline editor: Enter and blur keep, Escape abandons. `commit` gets
 * innerText. `clean` runs per input on textContent, which keeps a trailing
 * space. `watch` checks for the node being culled (no blur comes), and that edit
 * commits. `nextFrame` focuses late, past the opening press's click.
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

/** The pixels a phone's clock and gesture bar take at the top and the bottom of
 *  the window (--safe-top, base.css), for whatever script places. 0 elsewhere. */
export const safeArea = () => ({
  top: parseFloat(readToken('--safe-top')) || 0,
  bottom: parseFloat(readToken('--safe-bottom')) || 0,
});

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

/** Any CSS colour as `#rrggbb`, or null. */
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

/** Runs work one piece at a time, in order; each caller gets its own outcome
 *  and a rejection does not stop the queue. */
export function serial() {
  let chain: Promise<unknown> = Promise.resolve();
  return <T>(work: () => T | Promise<T>): Promise<T> => {
    const run = chain.then(work);
    chain = run.catch(() => {});
    return run;
  };
}

/** Runs work with no other tab, or window of the desktop app, doing the work of
 *  the same name: for a value in the store that is read, changed and written. */
export function acrossTabs<T>(name: string, work: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks) return work();
  return new Promise((done, lost) => {
    // Held until the work is over, whichever way that goes.
    locks.request(name, () => work().then(done, lost)).catch(lost);
  });
}

/** A vendored module, loaded once. A failure is retried from a changed URL:
 *  Chromium caches a failed import(). */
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

/** Run a pointer-capture step; false when the browser refused it. */
function captureStep(step: () => boolean): boolean {
  try {
    return step();
  } catch (error) {
    if (typeof DOMException !== 'undefined' && error instanceof DOMException) return false;
    throw error;
  }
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
  return captureStep(() => {
    if (element.hasPointerCapture && !element.hasPointerCapture(pointerId)) return false;
    element.releasePointerCapture!(pointerId);
    return true;
  });
}

/** Take capture without a refusal taking the press down: `setPointerCapture`
 *  throws for a finger already lifted, and thrown out of `pointerdown` it
 *  would leave a card selected and the rest of the press undone. */
export function capturePointerSafely(
  element: { setPointerCapture?: (pointerId: number) => void } | null | undefined,
  pointerId: number,
): boolean {
  if (!element?.setPointerCapture) return false;
  return captureStep(() => { element.setPointerCapture!(pointerId); return true; });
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

/** "Just now", "5 min ago", "Today 14:05", "Yesterday 09:12", "2 Dec 2025", by
 *  local calendar day. */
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
 * Every content hash an item claims: asset, META_HASH_KEYS and a folder's files
 * (presence only). Every asset walk builds on this, so a new class of reference
 * added here reaches cloud sync too.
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
 * The extension a card arrived as, lowercased, or ''. A decoded HEIC or RAW
 * holds a picture at asset.hash, so origName is where the original is named;
 * older boards and other formats answer from meta.ext.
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

/** data-cmd="add-files" -> "addFiles": a button's command name, as the cmds table spells it. */
export const camel = (s: string): string => s.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

/** An SVG element with its attributes set. innerHTML would parse it into the HTML namespace. */
export function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K, attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

/**
 * The ids in `pool` that ride on `ids`, directly or through one another, the
 * ones given left out. In the order they joined: one only after its parent.
 */
export function followersOf<T extends { id: string }>(
  ids: Iterable<string>, pool: readonly T[], parentOf: (it: T) => { id: string } | null,
): string[] {
  const moving = new Set(ids);
  const left = pool.filter(it => !moving.has(it.id));
  const out: string[] = [];
  for (let grew = true; grew;) {
    grew = false;
    for (let n = left.length - 1; n >= 0; n--) {
      const parent = parentOf(left[n]);
      if (!parent || !moving.has(parent.id)) continue;
      moving.add(left[n].id);
      out.push(left[n].id);
      left.splice(n, 1);
      grew = true;
    }
  }
  return out;
}

/** A small seeded PRNG: the same seed gives the same run of numbers in 0..1. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
