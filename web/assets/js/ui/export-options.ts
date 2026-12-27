// The export box: three formats in a small box, which grows into the settings of
// the one picked. Held for the session only. Its own <dialog> (#export-opts)
// because ask() holds one field. Reaches document only inside askExportOptions().

import { board, byId, isFence, selection, travelling } from '../state.ts';
import { animMs, clamp, makeEl, readToken, reducedMotion } from '../util.ts';
import { formatSize, MM_PER_INCH } from '../measure.ts';
import {
  EXPORT_DEFAULTS, boardCloseUp, boardPreview, boardShadows, boardTilts, closeSpot, exportSize,
} from './snapshot.ts';
import type { ExportOpts, Spot } from './snapshot.ts';
import { onTouch } from '../canvas/viewport.ts';
import { openModal } from './dialog.ts';
import { wirePicker } from './controls.ts';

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
/** How long the close-up waits for the pointer or a slider to rest. */
const CLOSE_MS = 80;

/** The PDF's pages: the board's own size, or a sheet it is fitted on (PAPERS, measure.ts). */
const PAGES = [['', 'Fit the board'], ['a4', 'A4'], ['a3', 'A3'], ['letter', 'Letter']] as const;
/** The page the box shows, and what redraws its row once that is wired. */
let paper = '', paperFace: (() => void) | null = null;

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

/** Fade in from nothing to whatever the sheet says, `late` beats of --dur-base from now. */
const fadeIn = (el: Element, late = 0) => el.animate([{ opacity: 0, offset: 0 }],
  { duration: animMs(), delay: animMs() * late, easing: readToken('--ease') || 'ease', fill: 'backwards' });

type Parts = { el: HTMLDialogElement, page: HTMLElement, flora: HTMLElement, kinds: HTMLElement };

/**
 * The small box growing into the big one, out from the middle, on --ease as a fold
 * opens: nothing goes past its place. The box and its flowers take each size in
 * between; the page inside has its last size from the start, so its rows never
 * reflow on the way.
 */
function grow({ el, page, flora, kinds }: Parts): Animation {
  const tiles = [...kinds.children].filter(n => n instanceof HTMLElement);
  // On the page, not in the row of them, which moves up beside the title.
  const place = (n: HTMLElement) => ({
    x: kinds.offsetLeft + n.offsetLeft, y: kinds.offsetTop + n.offsetTop, w: n.offsetWidth, h: n.offsetHeight,
  });
  const measure = () => ({ w: el.offsetWidth, h: el.offsetHeight, inner: page.offsetHeight, tiles: tiles.map(place) });
  const was = measure();
  el.removeAttribute('data-pick');
  if (reducedMotion()) return page.animate({ opacity: [0, 1] }, { duration: animMs() });
  const now = measure();
  for (const run of el.getAnimations()) run.cancel();
  el.scrollTop = 0;

  const edge = el.offsetWidth - el.clientWidth;
  const move = (n: Element, from: Keyframe, to: Keyframe, beats = 1) =>
    n.animate([from, to], { duration: animMs() * beats, easing: readToken('--ease') || 'ease' });
  const box = (w: number, h: number) => ({ width: `${w}px`, height: `${h}px` });
  el.classList.add('is-growing');
  const run = move(el, box(was.w, was.h), box(now.w, now.h));
  move(flora, { width: `${was.w - edge}px` }, { width: `${now.w - edge}px` });
  // Down ahead of the edge, to be past the buttons before those show.
  move(flora, { height: `${was.inner}px` }, { height: `${now.inner}px` }, 0.7);
  move(page, box(now.w - edge, now.inner), box(now.w - edge, now.inner));

  // The tiles shrink into the switch; the margins keep what they take from the grid.
  tiles.forEach((tile, i) => {
    const a = was.tiles[i], b = now.tiles[i];
    move(tile, {
      ...box(a.w, a.h), marginRight: `${b.w - a.w}px`, marginBottom: `${b.h - a.h}px`,
      paddingTop: '48px', translate: `${a.x - b.x}px ${a.y - b.y}px`,
    }, { ...box(b.w, b.h), marginRight: '0px', marginBottom: '0px', paddingTop: '0px', translate: '0px 0px' });
  });
  // The rows and the new flowers last, once the first two have gone by the buttons.
  for (const part of [...flora.children].slice(2)) fadeIn(part, 0.5);
  for (const part of page.querySelectorAll('.sheet-split')) fadeIn(part, 0.5);
  run.finished.then(() => el.classList.remove('is-growing'), () => {});
  return run;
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
  const detail = document.getElementById('xo-detail');
  const paperBtn = document.getElementById('xo-paper');
  if (!detail || !(paperBtn instanceof HTMLButtonElement) || !page|| !flora || !kinds || !size || !qualityOut || !include || !mount || !caption || !go || !cancel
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
  /** The <label> wrapping a control is its row. */
  const show = (control: HTMLElement, on: boolean) => {
    const label = control.closest('label');
    if (label) label.hidden = !on;
  };
  for (const key of MARKS) show(boxes[key], applies[key]);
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
    paper = now.paper ?? '';
    paperFace?.();
    // What a format does not have is not offered: only the PDF is on a page, and in
    // an SVG only the parts that are pictures have a detail, and next to no quality.
    show(paperBtn, kind === 'pdf');
    show(quality, kind !== 'svg');
    detail.textContent = kind === 'svg' ? 'Picture detail' : 'Detail';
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
    paper: kind === 'pdf' ? paper : '',
  });

    // Only the page, the margin and the checkboxes redraw the preview. A redraw loads every picture,
    // so typing settles first and a stale render is thrown away.
  let drawn = '';
  let generation = 0;
  let timer = 0;
  // Drawing the board holds the page up, so not while the box is moving.
  let moving = true;

  // The close-up over the preview: the preview is too small to show what Detail and
  // Quality do, so this is a piece of the file itself (boardCloseUp()).
  const loupe = makeEl('canvas', 'xo-loupe');
  let spot: Spot | null = null, whole: HTMLCanvasElement | null = null;
  let loupeTimer = 0, looking = false, again = false, seen = '';
  const loupePx = () => Math.round(loupe.clientWidth * (window.devicePixelRatio || 1));
  /** Draw into the loupe, the place and the size as shares of its side. */
  const intoLoupe = (pic: CanvasImageSource, x: number, y: number, w: number, h: number, hard: boolean) => {
    const px = loupe.width = loupe.height = loupePx();
    const ctx = loupe.getContext('2d');
    if (!ctx) return;
    // Enlarged, the file's pixels are shown as they are.
    ctx.imageSmoothingEnabled = !hard;
    ctx.drawImage(pic, x * px, y * px, w * px, h * px);
  };
  const look = async () => {
    if (looking) { again = true; return; }
    looking = true;
    try {
      do {
        again = false;
        const at = spot, mine = generation, asSvg = kind === 'svg';
        const part = at && await boardCloseUp(read(), at, asSvg);
        if (!part || again || at !== spot || mine !== generation) continue;
        const url = URL.createObjectURL(part.blob), pic = new Image();
        try {
          pic.src = url;
          await pic.decode();
          if (at === spot && mine === generation) {
            const { x, y, w, h } = part;
            intoLoupe(pic, x, y, w, h, !asSvg && pic.naturalWidth < w * loupePx());
          }
        } finally { URL.revokeObjectURL(url); }
      } while (again);
    } catch (err) { console.error(err); } finally { looking = false; }
  };
  const lookSoon = () => {
    clearTimeout(loupeTimer);
    loupeTimer = window.setTimeout(() => void look(), CLOSE_MS);
  };
  /** Over its spot on the preview, and until the piece is made, the preview enlarged. */
  const placeLoupe = (rough: boolean) => {
    if (!spot || !whole) return;
    loupe.style.left = `${whole.offsetLeft + spot.x * whole.offsetWidth}px`;
    loupe.style.top = `${whole.offsetTop + spot.y * whole.offsetHeight}px`;
    const out = rough ? exportSize(read()) : null;
    if (out) intoLoupe(whole, 0.5 - spot.x * out.w / out.close, 0.5 - spot.y * out.h / out.close, out.w / out.close, out.h / out.close, false);
  };

  const redraw = (o: ExportOpts) => {
    const key = JSON.stringify([o.margin, o.web, o.sheet, o.grid, o.grain, o.tilt, o.shadows, !!o.only, o.paper]);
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
        whole = canvas;
        mount.replaceChildren(...(canvas ? [canvas, loupe] : []));
        mount.classList.remove('is-stale');
        if (!canvas) return;
        spot ??= closeSpot(o);
        placeLoupe(true);
        lookSoon();
        if (first) for (const n of [canvas, loupe]) fadeIn(n);
      }, err => { console.error(err); if (mine === generation) mount.classList.remove('is-stale'); });
    }, drawn && mount.childElementCount ? SETTLE_MS : 0);
  };

    // Says when a ceiling took the detail down, so the typed number is never
    // quietly not what came out.
  const paint = () => {
    const o = read();
    qualityOut.textContent = `${Math.round(o.quality * 100)}%`;
    redraw(o);
    // These two show in the close-up alone.
    const fine = `${o.ppi} ${o.quality} ${kind === 'svg'}`;
    if (whole && fine !== seen) lookSoon();
    seen = fine;
    const out = exportSize(o);
    if (!out) { size.textContent = ''; caption.textContent = ''; return; }
    // An SVG has no size in pixels.
    size.textContent = [
      kind === 'svg' ? '' : `${out.w} × ${out.h} px`, out.capped ? `held to ${Math.floor(out.ppi)} ppi` : '',
    ].filter(Boolean).join(', ');
    const system = board.settings.units === 'imperial' ? 'imperial' : 'metric';
    // formatSize() at a scale of 1 reads its units as millimetres.
    const mm = (n: number) => n / out.ppi * MM_PER_INCH;
    caption.textContent = `${kind === 'pdf' ? 'Page' : 'Prints at'} ${formatSize(mm(out.w), mm(out.h), 1, system)}`
      // The cards are HTML inside the SVG: a browser draws them, a drawing program mostly does not.
      + (kind === 'svg' ? '. The cards stay text, for a browser to open' : '');
  };
  /** Hold the preview until this has run, then draw it. */
  const after = (run: Animation | undefined) => {
    moving = true;
    // Cancelled is another run taking over, or the box closing.
    Promise.resolve(run?.finished).then(() => { moving = false; paint(); }, () => {});
  };
  // Touch: focus the dialog, not a field, so the keyboard does not spring
  // up before a tap. Desktop: Save, since the defaults are the usual answer.
  const settle = (to: HTMLElement | null) => {
    if (onTouch()) { el.tabIndex = -1; el.focus(); } else to?.focus({ preventScroll: true });
  };

  paperFace ??= wirePicker(paperBtn, () => PAGES, () => paper, value => {
    paper = value;
    paperBtn.dispatchEvent(new Event('input', { bubbles: true }));
  });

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
    // The close-up goes where the pointer does. A finger drags it, or taps.
    const point = (e: PointerEvent) => {
      if (!whole || e.target !== whole) return;
      const box = whole.getBoundingClientRect();
      spot = { x: clamp((e.clientX - box.left) / box.width, 0, 1), y: clamp((e.clientY - box.top) / box.height, 0, 1) };
      placeLoupe(true);
      lookSoon();
    };
    mount.addEventListener('pointerdown', point, { signal });
    mount.addEventListener('pointermove', point, { signal });
    window.addEventListener('resize', () => placeLoupe(false), { signal });
  });
  // It arrives as every pop-up does, by the sheet (ask-in, dialog.css).
  after(el.getAnimations()[0]);
  paint();
  settle(asked ? go : kinds.querySelector('button'));
  await closed;
  // Nothing late may land, and the picture goes with the box.
  clearTimeout(timer);
  clearTimeout(loupeTimer);
  generation++;
  for (const run of el.getAnimations({ subtree: true })) run.cancel();
  el.classList.remove('is-growing');
  mount.replaceChildren();
  showing = false;
  return answer;
}
