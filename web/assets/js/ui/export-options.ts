// The export box: three formats in a small box, which grows into the settings of
// the one picked. Held for the session only. Its own <dialog> (#export-opts)
// because ask() holds one field. Reaches document only inside askExportOptions().

import { board, byId, isFence, selection, travelling } from '../state.ts';
import { animMs, clamp, formatBytes, readToken, reducedMotion } from '../util.ts';
import { pictureToken, readyPictureRoot } from '../picture-root.ts';
import { formatSize, MM_PER_INCH } from '../measure.ts';
import {
  EXPORT_DEFAULTS, boardFile, boardPreview, boardShadows, boardTilts, closeSpot, exportSize,
} from './snapshot.ts';
import type { ExportKind, ExportOpts, Spot } from './snapshot.ts';
import { onTouch } from '../canvas/viewport.ts';
import { openModal } from './dialog.ts';
import { wirePicker } from './controls.ts';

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
/** Clear pane round the whole picture, and how far a press may stray and still be a press. */
const PREVIEW_PAD = 16;
const DRAG_SLOP = 4;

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

/** What Save answers: the format, and the file, made by then or not; null on an empty board. */
type ExportAnswer = { kind: ExportKind, file: () => Promise<Blob | null> };

/**
 * Ask how to export; with no `asked`, which format first. Resolves to the format
 * and its file on Save, null on any other way out - including a missing
 * <dialog> or no document, which is a cancel rather than a silent export at
 * defaults nobody saw.
 */
export async function askExportOptions(asked: ExportKind | null): Promise<ExportAnswer | null> {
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
  await readyPictureRoot();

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
    grain: (parseFloat(pictureToken('--grain')) || 0) > 0,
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

  // Each draws every picture on the board, so typing settles first and a stale one is
  // thrown away.
  let drawn = '', wanted = '';
  let generation = 0;
  let timer = 0;
  // Drawing the board holds the page up, so not while the box is moving.
  let moving = true;

  // What is shown: a quick drawing of the board, then the file itself in its place, so
  // Detail and Quality are seen as they come out. Whole, or `near`, at its own pixels
  // with `spot` in the middle.
  let pic: HTMLCanvasElement | HTMLImageElement | null = null;
  let spot: Spot | null = null, near = false;
  let made: { key: string, file: Blob } | null = null;
  let making: Promise<void> | null = null, again = false;

  /** The size it is shown at, and where its corner is in the pane. */
  const frame = () => {
    const o = read(), out = exportSize(o), W = mount.clientWidth, H = mount.clientHeight;
    if (!out) return null;
    let w = Math.min(W - PREVIEW_PAD * 2, (H - PREVIEW_PAD * 2) * out.w / out.h);
    // At print's detail or over, a pixel of the file for each of the screen; under it the
    // same size, so less detail reads as less and not as a smaller picture.
    if (near) w = Math.max(w, exportSize({ ...o, ppi: Math.max(o.ppi, EXPORT_DEFAULTS.ppi) })?.w ?? 0);
    const h = w * out.h / out.w;
    spot ??= closeSpot(o);
    // Never past its own edge, and in the middle where it is smaller than the pane.
    const hold = (at: number, size: number, room: number) =>
      size <= room ? 0.5 : clamp(at, room / 2 / size, 1 - room / 2 / size);
    if (near) spot = { x: hold(spot.x, w, W), y: hold(spot.y, h, H) };
    const at = near ? spot : { x: 0.5, y: 0.5 };
    return { w, h, left: W / 2 - at.x * w, top: H / 2 - at.y * h, W, H };
  };
  const place = () => {
    const f = pic && frame();
    if (!pic || !f) return;
    mount.classList.toggle('is-near', near);
    pic.style.width = `${f.w}px`;
    pic.style.height = `${f.h}px`;
    pic.style.left = `${f.left}px`;
    pic.style.top = `${f.top}px`;
    // Enlarged, the file's pixels are shown as they are.
    pic.classList.toggle('is-hard', near && kind !== 'svg' && pic instanceof HTMLImageElement && pic.naturalWidth < f.w);
  };
  const showPic = (next: typeof pic) => {
    const first = !pic;
    pic = next;
    mount.replaceChildren(...(next ? [next] : []));
    mount.classList.remove('is-stale');
    place();
    if (first && next) fadeIn(next);
  };

  /** Make the file and show it: one at a time, and the last one asked for is made. */
  const make = async () => {
    do {
      again = false;
      const key = wanted, mine = generation, img = new Image();
      let url = '';
      try {
        const got = await boardFile(kind, read());
        made = got && { key, file: got.file };
        if (!got || mine !== generation) continue;
        img.src = url = URL.createObjectURL(got.shown);
        img.alt = '';
        img.draggable = false;
        await img.decode();
        if (mine !== generation) continue;
        showPic(img);
        paint();
      } catch (err) {
        console.error(err);
        if (mine === generation) mount.classList.remove('is-stale');
      } finally { if (url) URL.revokeObjectURL(url); }
    } while (again);
    making = null;
  };

  const redraw = (o: ExportOpts) => {
    const key = JSON.stringify([kind, o]);
    if (moving || key === wanted) return;
    wanted = key;
    const mine = ++generation;
    const layout = JSON.stringify([o.margin, o.web, o.sheet, o.grid, o.grain, o.tilt, o.shadows, !!o.only, o.paper]);
    clearTimeout(timer);
    mount.classList.toggle('is-stale', layout !== drawn);
    timer = window.setTimeout(async () => {
      if (layout !== drawn) {
        const edge = Math.round(PREVIEW_EDGE * Math.min(2, window.devicePixelRatio || 1));
        const canvas = await boardPreview(o, edge).catch(err => { console.error(err); return null; });
        if (mine !== generation) return;
        drawn = layout;
        showPic(canvas);
      }
      if (making) again = true; else making = make();
    }, pic ? SETTLE_MS : 0);
  };

    // Says when a ceiling took the detail down, so the typed number is never
    // quietly not what came out.
  const paint = () => {
    const o = read();
    qualityOut.textContent = `${Math.round(o.quality * 100)}%`;
    redraw(o);
    place();
    const out = exportSize(o);
    if (!out) { size.textContent = ''; caption.textContent = ''; return; }
    // An SVG has no size in pixels.
    size.textContent = [
      kind === 'svg' ? '' : `${out.w} × ${out.h} px`, out.capped ? `held to ${Math.floor(out.ppi)} ppi` : '',
    ].filter(Boolean).join(', ');
    const system = board.settings.units === 'imperial' ? 'imperial' : 'metric';
    // formatSize() at a scale of 1 reads its units as millimetres.
    const mm = (n: number) => n / out.ppi * MM_PER_INCH;
    // The last file's weight, faint until this one is made.
    caption.classList.toggle('is-stale', made?.key !== wanted);
    caption.textContent = (made ? `${formatBytes(made.file.size)} · ` : '')
      + `${kind === 'pdf' ? 'Page' : 'Prints at'} ${formatSize(mm(out.w), mm(out.h), 1, system)}`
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

  let answer: ExportAnswer | null = null;
  el.toggleAttribute('data-pick', picking);
  fill();
  const closed = openModal(el, (signal, close) => {
    const save = () => {
      const opts = read(), key = JSON.stringify([kind, opts]), was = kind;
      answer = {
        kind,
        // The file on show, or the one being made; never two made at once.
        file: async () => {
          await making;
          return made?.key === key ? made.file : (await boardFile(was, opts))?.file ?? null;
        },
      };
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
    el.addEventListener('input', e => {
      // Near for the two that only show there, whole for what changes the page.
      near = e.target === ppi || e.target === quality;
      paint();
    }, { signal });
    // Near, it is dragged about; a press on the spot goes near and back.
    let from: { x: number, y: number, spot: Spot, moved: boolean } | null = null;
    mount.addEventListener('pointerdown', e => {
      if (!pic || !spot || e.button) return;
      from = { x: e.clientX, y: e.clientY, spot, moved: false };
      mount.setPointerCapture(e.pointerId);
    }, { signal });
    mount.addEventListener('pointermove', e => {
      if (!from || !pic) return;
      const dx = e.clientX - from.x, dy = e.clientY - from.y;
      from.moved ||= Math.hypot(dx, dy) > DRAG_SLOP;
      if (!near || !from.moved) return;
      mount.classList.add('is-panning');
      spot = { x: from.spot.x - dx / pic.offsetWidth, y: from.spot.y - dy / pic.offsetHeight };
      place();
    }, { signal });
    const drop = (e: PointerEvent) => {
      const was = from;
      from = null;
      mount.classList.remove('is-panning');
      const f = was && !was.moved && e.type === 'pointerup' ? frame() : null;
      if (!f) return;
      near = !near;
      const now = near && frame();
      if (now) {
        // What was pressed stays under the pointer.
        const box = mount.getBoundingClientRect(), x = e.clientX - box.left, y = e.clientY - box.top;
        spot = {
          x: clamp((x - f.left) / f.w, 0, 1) + (f.W / 2 - x) / now.w,
          y: clamp((y - f.top) / f.h, 0, 1) + (f.H / 2 - y) / now.h,
        };
      }
      place();
    };
    mount.addEventListener('pointerup', drop, { signal });
    mount.addEventListener('pointercancel', drop, { signal });
    window.addEventListener('resize', place, { signal });
  });
  // It arrives as every pop-up does, by the sheet (ask-in, dialog.css).
  after(el.getAnimations()[0]);
  paint();
  settle(asked ? go : kinds.querySelector('button'));
  await closed;
  // Nothing late may land, and the picture goes with the box.
  clearTimeout(timer);
  again = false;
  generation++;
  for (const run of el.getAnimations({ subtree: true })) run.cancel();
  el.classList.remove('is-growing');
  mount.replaceChildren();
  mount.classList.remove('is-near', 'is-stale', 'is-panning');
  showing = false;
  return answer;
}
