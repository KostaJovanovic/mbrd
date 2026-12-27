// The export box: three formats in a small box, which grows into the settings of
// the one picked. Held for the session only. Its own <dialog> (#export-opts)
// because ask() holds one field. How springy its motion is follows Whimsy.
// Reaches document only inside askExportOptions().

import { board, byId, isFence, selection, travelling } from '../state.ts';
import { animMs, readToken, reducedMotion } from '../util.ts';
import { formatSize, MM_PER_INCH } from '../measure.ts';
import { EXPORT_DEFAULTS, boardPreview, boardShadows, boardTilts, exportSize } from './snapshot.ts';
import type { ExportOpts } from './snapshot.ts';
import { onTouch } from '../canvas/viewport.ts';
import { openModal } from './dialog.ts';

/** Which format was asked for. Each keeps its own options. */
export type ExportKind = 'image' | 'pdf' | 'svg';
const isKind = (v: unknown): v is ExportKind => v === 'image' || v === 'pdf' || v === 'svg';

/** What the box can leave out, each a checkbox and an ExportOpts flag. */
type Mark = 'web' | 'sheet' | 'grid' | 'grain' | 'tilt' | 'shadows';
const MARKS: readonly Mark[] = ['web', 'sheet', 'grid', 'grain', 'tilt', 'shadows'];

/**
 * The bounds a typed number is held to. Below 36 ppi a card's text is a
 * smear; past 1200 every board is held to the edge ceiling in snapshot.ts
 * anyway, so the number would only be a promise the picture does not keep.
 */
const PPI_MIN = 36;
const PPI_MAX = 1200;
const MARGIN_MAX = 200;

/** The preview's long edge in CSS pixels, and how long typing may run before it redraws. */
const PREVIEW_EDGE = 500;
const SETTLE_MS = 180;

/** The session's working copies, one per format: a picture to send and a PDF to
 *  print want different settings. */
const kept: Record<ExportKind, ExportOpts> = {
  image: { ...EXPORT_DEFAULTS },
  pdf: { ...EXPORT_DEFAULTS },
  svg: { ...EXPORT_DEFAULTS },
};

/** Whether the last Save asked for only the selection, per format. Off to start:
 *  a selection is often left standing, and the whole board is the usual ask. */
const wantOnly: Record<ExportKind, boolean> = { image: false, pdf: false, svg: false };

// One at a time: a second call while the box is up is ignored, not stacked.
let showing = false;

/** A number out of a field, held to its bounds, or `was` when it is not one. */
function numberIn(field: HTMLInputElement, min: number, max: number, was: number) {
  const n = parseFloat(field.value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : was;
}

// --- The motion ---

/** A spring per Whimsy level: how fast it calms, how fast it swings, and how
 *  many --dur-base it is given. Harsh does not swing. */
export const SPRINGS: Record<string, readonly [calm: number, swing: number, beats: number]> = {
  0: [5.6, 17, 3.2], 1: [6, 9, 2.8], 2: [8, 0, 1.6],
};
const spring = () => SPRINGS[document.documentElement.dataset.whimsy ?? '1'] ?? SPRINGS[1];

/** Where a spring let go at 0 is on its way to 1, `t` from 0 to 1. Past 1 while it overshoots. */
export function springAt(t: number, calm: number, swing: number): number {
  const wave = swing ? Math.cos(swing * t) + calm / swing * Math.sin(swing * t) : 1 + calm * t;
  // The last factor lands it on 1 exactly.
  return 1 - Math.exp(-calm * t) * wave * (1 - t ** 3);
}

/** Run frames along the spring. Sampled here, since `linear()` easing is newer than the oldest engine. */
function sprung(el: Element, at: (s: number, t: number) => Keyframe, { delay = 0, slower = 1 } = {}): Animation {
  const [calm, swing, beats] = spring();
  const frames = Array.from({ length: 61 }, (_, i) => at(springAt(i / 60, calm, swing * slower), i / 60));
  return el.animate(frames, { duration: animMs() * beats, delay, fill: 'backwards' });
}

/** Come up into place, each a little after the one before. */
function rise(els: Iterable<Element>, from: number, by: (s: number) => string) {
  [...els].forEach((el, i) => sprung(el,
    (s, t) => ({ opacity: Math.min(1, t * 6), transform: by(s) }), { delay: animMs() * (from + i * 0.16) }));
}
/** A flower sways past its place and dips as it does, since higher is where the buttons are. */
const flower = (s: number) => `translateY(${Math.abs(1 - s) * 70}%) rotate(${(s - 1) * 26}deg)`;
/** Less than the gap under the buttons, so they do not start on the flowers either. */
const row = (s: number) => `translateY(${(1 - s) * 10}px)`;

type Parts = { el: HTMLDialogElement, page: HTMLElement, flora: HTMLElement, kinds: HTMLElement };

/** The box arriving, small or already grown. */
function arrive({ el, flora }: Parts): Animation {
  if (reducedMotion()) return el.animate({ opacity: [0, 1] }, { duration: animMs() });
  rise(flora.children, 0.5, flower);
  const from = el.hasAttribute('data-pick') ? 0.6 : 0.86;
  return sprung(el, (s, t) => ({ opacity: Math.min(1, t * 8), transform: `scale(${from + (1 - from) * s})` }));
}

/**
 * The small box growing into the big one, out from the middle. The box and its
 * flowers take each size in between; the page inside has its last size from the
 * start and only follows the edges once they are past it, so its rows never
 * reflow on the way.
 */
function grow({ el, page, flora, kinds }: Parts): Animation {
  const tiles = [...kinds.children].filter(n => n instanceof HTMLElement);
  const place = (n: HTMLElement) => ({ x: n.offsetLeft, y: n.offsetTop, w: n.offsetWidth, h: n.offsetHeight });
  const measure = () => ({ w: el.offsetWidth, h: el.offsetHeight, inner: page.offsetHeight, tiles: tiles.map(place) });
  const was = measure();
  el.removeAttribute('data-pick');
  if (reducedMotion()) return page.animate({ opacity: [0, 1] }, { duration: animMs() });
  const now = measure();
  for (const run of el.getAnimations()) run.cancel();
  el.scrollTop = 0;

  const edge = el.offsetWidth - el.clientWidth;
  const wide = (s: number) => Math.min(innerWidth, was.w + (now.w - was.w) * s);
  const high = (s: number) => Math.min(innerHeight, was.h + (now.h - was.h) * s);
  // A touch slower down than across, so it wobbles like jelly rather than zooms.
  const slower = 0.86;
  el.classList.add('is-growing');
  const across = sprung(el, s => ({ width: `${wide(s)}px` }));
  sprung(el, s => ({ height: `${high(s)}px` }), { slower });
  sprung(flora, s => ({ width: `${wide(s) - edge}px` }));
  // Once down they stay down: a box springing back short crops them rather than lifts them
  // to the buttons. Harsh never swings them past early, so there they go down ahead of the edge.
  const lead = spring()[1] ? 1 : 1.25;
  let landed = false;
  sprung(flora, s => {
    landed ||= s * lead >= 1;
    return { height: `${was.inner + (now.inner - was.inner) * (landed ? Math.max(1, s) : s * lead)}px` };
  }, { slower });
  let out = false;
  sprung(page, s => { out ||= s >= 1; return { width: `${(out ? wide(s) : now.w) - edge}px` }; });
  let down = false;
  sprung(page, s => { down ||= s >= 1; return { height: `${now.inner + (down ? high(s) - now.h : 0)}px` }; }, { slower });

  // The tiles shrink into the switch; the margins keep what they take from the grid.
  tiles.forEach((tile, i) => {
    const a = was.tiles[i], b = now.tiles[i];
    sprung(tile, s => {
      const size = Math.min(s, 1.08);
      const w = a.w + (b.w - a.w) * size, h = a.h + (b.h - a.h) * size;
      return {
        width: `${w}px`, height: `${h}px`, marginRight: `${b.w - w}px`, marginBottom: `${b.h - h}px`,
        paddingTop: `${Math.max(0, 48 * (1 - s))}px`,
        translate: `${(a.x - b.x) * (1 - s)}px ${(a.y - b.y) * (1 - s)}px`,
      };
    });
  });
  rise([...flora.children].slice(2), 0.35, flower);
  // The buttons last, once the flowers have gone by.
  rise(['.side-sec:not([hidden])', '.xo-preview', '.ask-row'].flatMap(part => [...page.querySelectorAll(part)]), 0.45, row);
  across.finished.then(() => el.classList.remove('is-growing'), () => {});
  return across;
}

/**
 * Ask how to export; with no `asked`, which format first. Resolves to the format
 * and its options on Save, null on any other way out - including a missing
 * <dialog> or no document, which is a cancel rather than a silent export at
 * defaults nobody saw.
 */
export async function askExportOptions(asked: ExportKind | null): Promise<{ kind: ExportKind, opts: ExportOpts } | null> {
  if (typeof document === 'undefined') return null;
  // SAFETY: #export-opts is a static <dialog> in index.html; the showModal
  // guard below also rules out a browser with no <dialog> support.
  const el = document.getElementById('export-opts') as HTMLDialogElement | null;
  if (!el || typeof el.showModal !== 'function') return null;

  // Every control is a static node in index.html's #export-opts block.
  // Narrowed by instanceof rather than asserted, so lost markup bails
  // instead of throwing.
  const input = (id: string) => {
    const node = document.getElementById(id);
    return node instanceof HTMLInputElement ? node : null;
  };
  const page = document.getElementById('xo-page');
  const flora = document.getElementById('xo-flora');
  const kinds = document.getElementById('xo-kinds');
  const size = document.getElementById('xo-size');
  const qualityOut = document.getElementById('xo-quality-out');
  const include = document.getElementById('xo-include');
  const mount = document.getElementById('xo-preview-mount');
  const caption = document.getElementById('xo-preview-cap');
  const go = document.getElementById('xo-go');
  const cancel = document.getElementById('xo-cancel');
  const ppi = input('xo-ppi');
  const quality = input('xo-quality');
  const margin = input('xo-margin');
  const web = input('xo-web');
  const sheet = input('xo-sheet');
  const grid = input('xo-grid');
  const grain = input('xo-grain');
  const tilt = input('xo-tilt');
  const shadows = input('xo-shadows');
  const only = input('xo-only');
  const onlyRow = document.getElementById('xo-only-row');
  const onlyLabel = document.getElementById('xo-only-label');
  if (!page || !flora || !kinds || !size || !qualityOut || !include || !mount || !caption || !go || !cancel
      || !ppi || !quality || !margin || !web || !sheet || !grid || !grain || !tilt || !shadows
      || !only || !onlyRow || !onlyLabel) return null;
  const boxes: Record<Mark, HTMLInputElement> = { web, sheet, grid, grain, tilt, shadows };
  const parts: Parts = { el, page, flora, kinds };

  if (showing) return null;
  showing = true;

  // What "only the selection" would draw: what is selected and what travels
  // with it, so a selected fence comes out with what it holds, framed on it.
  // Asked fresh each time the box opens - the selection is not the session's.
  const picked = travelling(selection);
  onlyRow.hidden = !picked.length;
  onlyLabel.textContent = selection.size === 1 && isFence(byId([...selection][0]))
    ? 'Only this fence' : 'Only the selection';

    // A mark the board isn't wearing has no box. snapshot.ts ands each option with
    // the same setting.
  const s = board.settings;
  const applies: Record<Mark, boolean> = {
    web: !!s.web && board.connections.length > 0,
    sheet: !!s.paperShow && !!s.paper,
    grid: !!s.grid,
    grain: (parseFloat(readToken('--grain')) || 0) > 0,
    tilt: boardTilts(),
    shadows: boardShadows(),
  };
  for (const key of MARKS) {
    // The <label> wrapping the box is the row.
    const label = boxes[key].closest('label');
    if (label) label.hidden = !applies[key];
  }
  include.hidden = onlyRow.hidden && !Object.values(applies).some(Boolean);

  // What each format is set to in this box, so going to another and back keeps
  // it. Only Save carries it past the box.
  const drafts = { ...kept }, onlys = { ...wantOnly };
  let kind = asked ?? 'image', picking = !asked;
  const fill = () => {
    const now = drafts[kind];
    ppi.value = String(now.ppi);
    quality.value = String(Math.round(now.quality * 100));
    margin.value = String(now.margin);
    for (const key of MARKS) boxes[key].checked = now[key];
    only.checked = !!picked.length && onlys[kind];
    go.textContent = kind === 'image' ? 'Save image' : `Save ${kind.toUpperCase()}`;
    for (const btn of kinds.querySelectorAll<HTMLElement>('button')) {
      btn.setAttribute('aria-pressed', String(!picking && btn.dataset.kind === kind));
    }
  };

  /** The options as the box shows them now, bounded. */
  const read = (): ExportOpts => ({
    ppi: Math.round(numberIn(ppi, PPI_MIN, PPI_MAX, drafts[kind].ppi)),
    quality: numberIn(quality, 0, 100, drafts[kind].quality * 100) / 100,
    margin: numberIn(margin, 0, MARGIN_MAX, drafts[kind].margin),
    web: boxes.web.checked,
    sheet: boxes.sheet.checked,
    grid: boxes.grid.checked,
    grain: boxes.grain.checked,
    tilt: boxes.tilt.checked,
    shadows: boxes.shadows.checked,
    only: only.checked && picked.length ? picked : null,
  });

    // Only margin and checkboxes redraw the preview. A redraw loads every picture,
    // so typing settles first and a stale render is thrown away.
  let drawn = '';
  let generation = 0;
  let timer = 0;
  // Drawing the board holds the page up, so not while the box is moving.
  let moving = true;
  const redraw = (o: ExportOpts) => {
    const key = JSON.stringify([o.margin, o.web, o.sheet, o.grid, o.grain, o.tilt, o.shadows, !!o.only]);
    if (moving || key === drawn) return;
    drawn = key;
    const mine = ++generation;
    clearTimeout(timer);
    mount.classList.add('is-stale');
    timer = window.setTimeout(() => {
      const edge = Math.round(PREVIEW_EDGE * Math.min(2, window.devicePixelRatio || 1));
      boardPreview(o, edge).then(canvas => {
        if (mine !== generation) return;
        const first = !mount.childElementCount;
        mount.replaceChildren(...(canvas ? [canvas] : []));
        mount.classList.remove('is-stale');
        if (first && canvas && !reducedMotion()) rise([canvas], 0, n => `scale(${0.8 + 0.2 * n})`);
      }, err => { console.error(err); if (mine === generation) mount.classList.remove('is-stale'); });
    }, drawn && mount.childElementCount ? SETTLE_MS : 0);
  };

    // Says when a ceiling took the detail down, so the typed number is never
    // quietly not what came out.
  const paint = () => {
    const o = read();
    qualityOut.textContent = `${Math.round(o.quality * 100)}%`;
    redraw(o);
    const out = exportSize(o);
    if (!out) { size.textContent = ''; caption.textContent = ''; return; }
    const px = `${out.w} × ${out.h} px`;
    size.textContent = out.capped ? `${px}, held to ${Math.floor(out.ppi)} ppi` : px;
    const system = board.settings.units === 'imperial' ? 'imperial' : 'metric';
    // formatSize() at a scale of 1 reads its units as millimetres.
    const mm = (n: number) => n / out.ppi * MM_PER_INCH;
    caption.textContent = `${kind === 'pdf' ? 'Page' : 'Prints at'} ${formatSize(mm(out.w), mm(out.h), 1, system)}`
      // The cards are HTML inside the SVG: a browser draws them, a drawing program mostly does not.
      + (kind === 'svg' ? '. The cards stay text, for a browser to open' : '');
  };
  /** Hold the preview until this has run, then draw it. */
  const after = (run: Animation) => {
    moving = true;
    // Cancelled is another run taking over, or the box closing.
    run.finished.then(() => { moving = false; paint(); }, () => {});
  };
  // Touch: focus the dialog, not a field, so the keyboard does not spring
  // up before a tap. Desktop: Save, since the defaults are the usual answer.
  const settle = (to: HTMLElement | null) => {
    if (onTouch()) { el.tabIndex = -1; el.focus(); } else to?.focus({ preventScroll: true });
  };

  let answer: { kind: ExportKind, opts: ExportOpts } | null = null;
  el.toggleAttribute('data-pick', picking);
  fill();
  const closed = openModal(el, (signal, close) => {
    const save = () => {
      const opts = read();
      answer = { kind, opts };
      // The ids are this selection's; only the wish carries to the next box.
      kept[kind] = { ...opts, only: null };
      if (picked.length) wantOnly[kind] = only.checked;
      close();
    };
    go.addEventListener('click', e => { e.preventDefault(); save(); }, { signal });
    cancel.addEventListener('click', close, { signal });
    document.getElementById('xo-close')?.addEventListener('click', close, { signal });
    kinds.addEventListener('click', e => {
      const next = e.target instanceof Element ? e.target.closest<HTMLElement>('button')?.dataset.kind : '';
      if (!isKind(next)) return;
      const small = picking;
      if (!small) { drafts[kind] = read(); onlys[kind] = only.checked; }
      kind = next;
      picking = false;
      fill();
      // The rows say what they will before grow() measures them.
      moving ||= small;
      paint();
      if (small) { after(grow(parts)); settle(go); }
    }, { signal });
    // Enter anywhere in the box saves, once there is something set to save.
    el.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.target instanceof HTMLButtonElement || picking) return;
      e.preventDefault();
      save();
    }, { signal });
    // One listener for every control: each changes either the readout or nothing.
    el.addEventListener('input', paint, { signal });
  });
  after(arrive(parts));
  paint();
  settle(asked ? go : kinds.querySelector('button'));
  await closed;
  // Nothing late may land, and the picture goes with the box.
  clearTimeout(timer);
  generation++;
  for (const run of el.getAnimations({ subtree: true })) run.cancel();
  el.classList.remove('is-growing');
  mount.replaceChildren();
  showing = false;
  return answer;
}
