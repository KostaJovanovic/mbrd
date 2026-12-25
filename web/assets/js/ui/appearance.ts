// Live theming via CSS custom properties on :root.
// A look = whimsy (0-2 playfulness axis) + palette (named colour set) +
// vars (per-token overrides). Stored in both localStorage and the board.

import {
  board, bus, setAppearance, setSetting, commitAppearance, snapMove, MOBILE_APPEARANCE_VARS,
  claimLook, type SnapMove,
} from '../state.ts';
import { whimsyControlsSnap, AXIS_TOKENS } from '../layout-settings.ts';
import { DEFAULT_PALETTE_SOURCES } from '../board-schema.ts';
import { cssMs, readToken, reducedMotion, toHex } from '../util.ts';
import { reportCaught } from '../errors.ts';
import { readPrefJSON, writePref } from '../prefs.ts';
import { paletteFromAccent, neutralPalette, darkSheet, PALETTE_TOKENS } from './pigments.ts';
import { markScheme, isDarkShown, setDarkHandler } from './scheme.ts';
// Dynamic, the palette from the board's pictures, lives there and borrows the
// look through initPicturePalette(), as the panel borrows it below.
import {
  initPicturePalette, autoRecolour, recolourFromBoard, forgetSources,
  sourceCount, dynamicOn, ALL_SOURCES_STOP, ALL_SOURCES_MAX,
} from './picture-palette.ts';
// Pure look arithmetic — in its own module so it stays testable without a browser.
import {
  safeVars, cloneLook, sameLook, hasLook, autoOn, clampWhimsy, WHIMSY, DEFAULT_WHIMSY, DEFAULT_PALETTE,
} from './look.ts';
import { BUILTIN_HEADER_FACES } from './fonts.ts';

import {
  initAppearanceControls, buildControls, syncControls, syncControlVisibility,
  syncPaletteMode, syncPaletteSources, wirePaletteSources,
  wireWhimsy, wirePalette, inputs,
} from './appearance-controls.ts';
import { refitEmbedMarks } from '../canvas/renderers.ts';
import type { ControlSpec, Look } from './appearance-controls.ts';

const STORE_KEY = 'mbrd.appearance';
/** The dark twin of the stored pigments, for the pre-paint script, which cannot work it out. */
const DARK_KEY = 'mbrd.appearance.dark';

const HARSH = 2;


// Display faces, the masthead's own list by stack. '' means "let whimsy decide". All stacks must be
// shipped or system fonts (offline-first). Values travel in .mbrd — keep under 160 chars.
const DISPLAY_FACES = BUILTIN_HEADER_FACES.map(f => ({ label: f.label, value: f.stack }));

const BODY_FACES = [
  { label: 'Default', value: '' },
  { label: 'Geist',                value: '"Geist", system-ui, sans-serif' },
  { label: 'System sans',          value: 'system-ui, -apple-system, "Segoe UI", sans-serif' },
  { label: 'Helvetica',            value: '"Helvetica Neue", Helvetica, Arial, sans-serif' },
  { label: 'Georgia',              value: 'Georgia, "Times New Roman", serif' },
];

// Exposed controls. host = panel section: type (above fold), main, advanced.
// Fonts survive whimsy moves (not in AXIS_TOKENS). No --paper (derived from accent).
const CONTROLS: ControlSpec[] = [
  { var: '--font-display', label: 'Display font', type: 'font', options: DISPLAY_FACES, host: 'type' },
  { var: '--font-body',    label: 'Body font',    type: 'font', options: BODY_FACES,    host: 'type' },
  { var: '--accent',      label: 'Pigment',       type: 'color', host: 'main' },
  // Floored above zero — invisible grid would be a hidden "off" switch.
  { var: '--grid-alpha',  label: 'Grid strength', type: 'range', min: 0.04, max: 0.4, step: 0.01, host: 'advanced' },
  { var: '--grid-dot',    label: 'Grid weight',   type: 'range', min: 0.5, max: 4,   step: 0.1,  unit: 'px', host: 'advanced' },
  { var: '--radius',      label: 'Corner radius', type: 'range', min: 0,   max: 28,  step: 1,    unit: 'px', host: 'advanced' },
  { var: '--sidebar-w',   label: 'Panel width',   type: 'range', min: 260, max: 460, step: 4,    unit: 'px', host: 'advanced' },
];

const HOSTS: Record<string, string> = {
  type: 'appearance-type',
  main: 'appearance-vars',
  advanced: 'appearance-advanced-vars',
};

const root = document.documentElement;
const themeColour = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
let current: Look = { whimsy: DEFAULT_WHIMSY, palette: DEFAULT_PALETTE, vars: {} };
/** Whether `current` is the last look used here, standing in for a board that
 *  has none, and not yet written to it. See syncFromBoard in initAppearance(). */
let fromPrefs = false;
let onChange: () => void = () => {};

/** hasLook() without the grid values every Feed starts with. Counted as a look,
 *  they turned a new board from Neutral to Papyrus when it went to the Feed. */
const hasOwnLook = (look: Partial<Look>) => {
  const feed: Record<string, string> = MOBILE_APPEARANCE_VARS;
  return hasLook({
    ...look,
    vars: Object.fromEntries(Object.entries(look.vars || {}).filter(([key, value]) => value !== feed[key])),
  });
};

export function initAppearance(handlers: { onChange?: () => void } = {}) {
  onChange = handlers.onChange || (() => {});

  initPicturePalette({
    current: () => current,
    setPigments, dropPigments, syncControls,
    persist: () => persist(),
  });
  initAppearanceControls({
    CONTROLS, HOSTS, WHIMSY, ALL_SOURCES_STOP, ALL_SOURCES_MAX,
    current: () => current,
    setVar, previewWhimsy, settleWhimsy, setPalette, goDynamic, sourceCount, dynamicOn,
    // Neutral chosen by name has the extraction off.
    dynamicWaiting: () => autoOn(current) && current.palette === DEFAULT_PALETTE,
    handPicked,
  });

  // Flush pending pref writes on tab close (pagehide for iOS, visibility for discard).
  addEventListener('pagehide', flushLook);
  addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushLook();
  });

  const stored = readStored();
  const fromBoard = board.settings.appearance;
  fromPrefs = !hasOwnLook(fromBoard);
  current = fromPrefs ? stored : cloneLook(fromBoard);
  setDarkHandler(setDark);
  apply(current);

  buildControls();
  wirePalette();
  wirePaletteSources();
  wireWhimsy();

  // Board without a look falls back to stored prefs; guarded on sameLook()
  // because 'board' also fires on title/dirty changes.
  bus.on('board:new', () => resetAppearance());

  // Re-derive palette when pictures change (add, delete, undo).
  bus.on('items', autoRecolour);
    // A card can gain a picture via 'item' only (a link card's cover). sourceKey
    // makes it a no-op otherwise.
  bus.on('item', autoRecolour);

  // Source count changed — re-derive palette.
  bus.on('settings', key => {
    if (key !== 'paletteSources') return;
    syncPaletteSources();
    autoRecolour();
  });

    // A dropped face changes the menus and can change the embed marks' metrics.
  bus.on('fonts', () => { buildControls(); refitEmbedMarks(); });

    // A board arriving with no look takes the last one used here; else the board's
    // look wins, the default included (undo and Timeline land there). Except the
    // fallback while on screen and not yet written.
  const syncFromBoard = (load = false) => {
    if (recording) return;
    const look = board.settings.appearance;
    const fallback = !hasOwnLook(look) && (load || fromPrefs);
    const next = cloneLook(look);
    if (fallback) {
      const stored = readStored();
      Object.assign(next, stored, { vars: { ...stored.vars, ...next.vars } });
    }
    fromPrefs = fallback;
    if (sameLook(next, current)) return;
    // An undo across a dark switch crosses as the switch did. Not a board
    // arriving, which brings its own look with everything else on it.
    const flip = !load && (next.dark === true) !== (current.dark === true);
    current = next;
    const paint = () => { apply(current); syncControls(); };
    if (flip) swapScheme(paint);
    else paint();
  };
  bus.on('board', () => syncFromBoard());
  // Apply on 'board:load' too — 'board' fires after consumers that need the resolved face.
  bus.on('board:load', () => syncFromBoard(true));
  // Advanced overrides are layout-local; reconcile on profile switch.
  bus.on('layout', () => {
    syncFromBoard();
    syncControlVisibility();
  });
}

/** Set the whimsy level (0-2) as one Timeline step. Exported for cmds (canvas/ cannot import ui/). */
export function setWhimsy(level: number | string) {
  previewWhimsy(level);
  settleWhimsy();
}

/** Dark or light, the board's own and one Timeline step, as the palette is. */
function setDark(on: boolean) {
  swapScheme(() => {
    // Asked again before the first had landed.
    if ((current.dark === true) === on) return;
    const from = cloneLook(current);
    if (on) current.dark = true;
    else delete current.dark;
    apply(current);
    persist();
    syncControls();
    record(cloneLook(current), from);
  });
}

/**
 * Light to dark as a crossfade between two pictures of the page: a fade of the
 * custom properties restyles every element each frame, about 50ms in Chromium.
 * A view transition makes the change in one restyle under .is-swapping
 * (tokens.css). Chromium only: Firefox blends the pictures slower than it fades.
 * Told by `Chrome/` in the user agent, since `userAgentData` needs a secure
 * context.
 */
function swapScheme(change: () => void) {
  if (!document.startViewTransition || !navigator.userAgent.includes('Chrome/')
    || reducedMotion()) {
    change();
    return;
  }
  root.classList.add('is-swapping');
  swapping++;
  const swap = document.startViewTransition(change);
  swap.updateCallbackDone.catch(err => console.error('[mbrd] dark switch:', err));
  // A second press skips the first's crossfade, which then finishes under it.
  swap.finished.catch(() => {}).finally(() => {
    if (--swapping === 0) root.classList.remove('is-swapping');
  });
}
let swapping = 0;

/** Set while record() runs. See there. */
let recording = false;

/**
 * One Timeline step for a look already on screen. commit() rewinds and redoes,
 * each emitting 'board', and syncFromBoard() would repaint twice (about 0.1s each
 * on a big board), so it is muted while the record is written.
 */
function record(next: Look, from: Look, label?: string, moves?: SnapMove[]) {
  recording = true;
  try {
    commitAppearance(next, from, label, moves);
  } finally {
    recording = false;
  }
  // A step that did not land (commit() puts the board back while the Timeline
  // plays) leaves the board on `from`, and the page follows it there.
  if (!sameLook(board.settings.appearance, current)) bus.emit('board');
}

/** The look before the whimsy slider in hand moved, or null between drags. */
let whimsyFrom: Look | null = null;

/** The snap sweeps this drag has made, in order, for settleWhimsy() to commit with the look. */
let whimsyMoves: SnapMove[] = [];

/** The slider moving: the page takes each level as it passes. settleWhimsy() records where it stops. */
function previewWhimsy(level: number | string) {
  const n = clampWhimsy(level);
  if (n === current.whimsy) return;
  whimsyFrom ??= cloneLook(current);
  // Drop inline overrides for axis-owned tokens so the new level takes effect.
  for (const key of AXIS_TOKENS) {
    delete current.vars[key];
    root.style.removeProperty(key);
  }
  current.whimsy = n;
  apply(current);
  persist();
  syncControls();          // computed radii, fonts and durations all moved
  reshade();
  // The grid's shape follows at once.
  bus.emit('settings', 'appearance');
    // The snap is what Harsh means on Desktop, so it sweeps as the slider passes and
    // commits inside the whimsy's own step. Only on crossing into or out of Harsh.
  const snap = n === HARSH;
  if (whimsyControlsSnap(board.layoutMode) && !!board.settings.snap !== snap) {
    whimsyMoves.push(snapMove(snap));
  }
}

/** The slider let go: one step from the look before the drag, the snap inside it. */
function settleWhimsy() {
  if (!whimsyFrom) return;
  const from = whimsyFrom;
  const moves = whimsyMoves;
  whimsyFrom = null;
  whimsyMoves = [];
  // Back where it started: any sweeps made on the way have undone each other.
  if (sameLook(from, current)) return;
  record(cloneLook(current), from, 'Whimsy', moves);
}

// Re-derive the sheet at the new whimsy level (paper varies by tier).
function reshade() {
  if (!PALETTE_TOKENS.some(key => key in current.vars)) return;
  if (autoOn(current)) {
    recolourFromBoard({ silent: true }).catch(() => {});
    return;
  }
  // Manual accent: rebuild the sheet around the hand-picked colour.
  const sheet = current.vars['--accent']
    ? paletteFromAccent(current.vars['--accent'], { tier: current.whimsy })
    : null;
  if (!sheet) return;
  writeVars(sheet);
  paintScheme();
  paintThemeColour();
  persist({ chosen: false });
  followFade();
}

// Announce the axis move for grid shape (canvas/grid.ts) and Desktop snap toggle.
function axisMoved(level: number) {
  if (whimsyControlsSnap(board.layoutMode)) setSetting('snap', level === HARSH);
  bus.emit('settings', 'appearance');
}

/** Write tokens into the look and inline on :root. */
function writeVars(vars: Record<string, string>) {
  for (const [key, value] of Object.entries(vars)) {
    current.vars[key] = value;
    root.style.setProperty(key, value);
    applied.add(key);
  }
  wearPalette(current);
}

/** Replace pigment tokens wholesale (for picture-derived palettes). */
export function setPigments(vars: Record<string, string>) {
  // Named palette left standing underneath — fallback when Dynamic is turned off.
  const clean = safeVars(vars);
  // Before the writes, for the reason apply() gives: after them, its class was a
  // second restyle of the whole page.
  followFade();
  writeVars(clean);
  // Mark as machine-derived only if something was actually written.
  if (Object.keys(clean).length) current.derived = true;
  paintScheme();
  paintThemeColour();
  persist({ chosen: false });
  syncControls();
}

const FADE_MS = 700;

let fadeEnd = 0, fading = false;

// Drive per-frame canvas repaint during palette fade (canvas caches colours).
function followFade() {
  if (typeof requestAnimationFrame !== 'function') return;
  // A dark switch is crossfaded as pictures (swapScheme()), so the colours land at once.
  const still = reducedMotion() || root.classList.contains('is-swapping');
  fadeEnd = performance.now() + (still ? 0 : paletteMs());
  if (fading) return;
  fading = true;
  // .is-fading suppresses other transitions to prevent colour flashing.
  if (!still) root.classList.add('is-fading');
  const step = () => {
    // try/finally: a throw must not leave fading stuck on.
    try {
      onChange();
      paintPigment();
    } finally {
      if (performance.now() < fadeEnd) requestAnimationFrame(step);
      else {
        fading = false;
        root.classList.remove('is-fading');
        settle();
      }
    }
  };
  requestAnimationFrame(step);
}

/** --dur-palette in milliseconds: how long the sheet fades, and the corners travel. */
const paletteMs = () => cssMs('--dur-palette', FADE_MS);

let reshapeTimer = 0;
let reshapeFrame = 0;

/** The cards that ease with the interface. See reshapeCorners(). */
const SEEN = 'is-reshape-seen';

/**
 * Ease the corners into a new tier: .is-reshaping lets border-radius alone travel
 * (tokens.css, 1c), on screen and at 40% or closer only. Call before the tier is
 * written: the measure flushes layout.
 */
function reshapeCorners() {
  if (reducedMotion()) return;
  clearTimeout(reshapeTimer);
  for (const el of document.querySelectorAll(`.${SEEN}`)) el.classList.remove(SEEN);
  const world = document.getElementById('world');
  // On Mobile the Feed covers the board, so only its tiles are seen.
  const cards = world && board.layoutMode !== 'mobile' && !world.classList.contains('zoom-far')
    ? [...world.querySelectorAll('.item')] : [];
  for (const el of [...cards, ...document.querySelectorAll('#mobile-feed .feed-tile')]) {
    const r = el.getBoundingClientRect();
    if (r.width && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight) el.classList.add(SEEN);
  }
  root.classList.add('is-reshaping');
  cancelAnimationFrame(reshapeFrame);
    // The first frames of a new tier can take longer than the run itself, so it is
    // restarted on the first and second frame.
  const restart = () => {
    const now = document.timeline.currentTime;
    for (const a of document.getAnimations()) {
      if (a instanceof CSSTransition && a.transitionProperty.endsWith('radius')) a.startTime = now;
    }
  };
    // Also timed from now: the class overrules every transition and a frame that
    // never comes must not leave it on.
  const settle = () => {
    root.classList.remove('is-reshaping');
    for (const el of document.querySelectorAll(`.${SEEN}`)) el.classList.remove(SEEN);
  };
  reshapeTimer = window.setTimeout(settle, paletteMs() + 100);
  reshapeFrame = requestAnimationFrame(() => {
    restart();
    reshapeFrame = requestAnimationFrame(() => {
      restart();
      clearTimeout(reshapeTimer);
      reshapeTimer = window.setTimeout(settle, paletteMs() + 100);
    });
  });
}

// Re-read controls after the fade lands — getComputedStyle mid-transition
// returns the interpolated value, not the target.
function settle() {
  paintThemeColour();
  syncControls();
}

// Update the pigment swatch per-frame during the fade.
function paintPigment() {
  const entry = inputs.get('--accent');
  if (!entry) return;
  const now = toHex(readToken('--accent'));
  if (now) entry.input.style.background = now;
}

// User explicitly chose Dynamic — extract immediately, no minimum-picture floor.
function goDynamic() {
  const look = current;
  delete look.auto;
  // Neutral under it, not the palette before: what shows until the pictures give colours.
  look.palette = DEFAULT_PALETTE;
  persist();
  syncControls();
  recolourFromBoard().catch(err => {
    reportCaught(err, 'taking colours from the board');
    return false;
  }).then(taken => {
    // Painted only now, or a board with pictures would blink through Neutral.
    if (taken || current !== look || !autoOn(look)) return;
    if (handPicked()) dropPigments();
    apply(look);
    persist();
    syncControls();
  });
}

// Switch to a named palette. Drops all pigment tokens (including hand-picked).
function setPalette(name: string) {
  dropPigments();
  current.auto = false;
  current.palette = name;
  apply(current);
  persist();
  syncControls();
}

/**
 * Whether the colours were chosen by hand: a pigment token in `vars` the
 * extraction did not write. Derived, so picking a palette (which drops the
 * tokens) clears it.
 */
function handPicked() {
  return !current.derived && PALETTE_TOKENS.some(key => key in current.vars);
}

// Remove all inline pigment tokens; the named palette shows through again.
function dropPigments() {
  if (!PALETTE_TOKENS.some(key => key in current.vars)) return false;
  for (const key of PALETTE_TOKENS) {
    delete current.vars[key];
    root.style.removeProperty(key);
  }
  delete current.derived;
  darkShown = {};
  wearPalette(current);
  paintThemeColour();
  followFade();
  return true;
}

/**
 * The Look tab's Reset: everything but the palette, which is about this board.
 * resetAppearance() is the whole reset a new board gets.
 */
export function resetLook() {
  setSetting('paletteSources', DEFAULT_PALETTE_SOURCES);
  const was = current.whimsy;
  const vars: Record<string, string> = board.layoutMode === 'mobile' ? { ...MOBILE_APPEARANCE_VARS } : {};
  for (const [key, value] of Object.entries(current.vars)) {
    if (PALETTE_TOKENS.includes(key)) vars[key] = value;
  }
  current = { ...current, whimsy: DEFAULT_WHIMSY, vars };
  apply(current);
  persist();
  syncControls();
  if (was !== DEFAULT_WHIMSY) axisMoved(DEFAULT_WHIMSY);
  // The paper is built for a tier, so the kept pigments are built again for this one.
  reshade();
}

/** The look's colours before matchPigment() first wrote one, to go back to. */
let beforeMatch: Look | null = null;

/**
 * The debug wallpaper switch's colours: a hex builds the sheet as the Pigment row
 * does; null puts back what was there before the first one.
 */
export function matchPigment(hex: string | null) {
  if (hex) {
    beforeMatch ??= cloneLook(current);
        // A colour with no hue builds no sheet in setVar(), so it gets a neutral one.
    const neutral = paletteFromAccent(hex, { tier: current.whimsy }) ? null
      : neutralPalette(hex, { tier: current.whimsy });
    writeVars(neutral || {});
    setVar('--accent', hex);
    syncControls();
    return;
  }
  const was = beforeMatch;
  beforeMatch = null;
  dropPigments();
  if (was) {
    for (const key of PALETTE_TOKENS) if (key in was.vars) current.vars[key] = was.vars[key];
    current.palette = was.palette;
    if (was.auto === undefined) delete current.auto; else current.auto = was.auto;
    if (was.derived) current.derived = true;
  }
  apply(current);
  persist();
  syncControls();
  // The kept sheet was built for the tier it was kept at.
  reshade();
}

/** The accent picked by hand, or '' while the colours are a palette's or the pictures'. */
export const handAccent = () => (handPicked() ? current.vars['--accent'] ?? '' : '');

/** Reset to default look: Middle, Neutral, no overrides, extraction re-enabled. */
export function resetAppearance() {
  const was = current.whimsy;
  current = {
    whimsy: DEFAULT_WHIMSY,
    palette: DEFAULT_PALETTE,
    vars: board.layoutMode === 'mobile' ? { ...MOBILE_APPEARANCE_VARS } : {},
  };
  apply(current);
  persist({ chosen: false });
  syncControls();
  if (was !== DEFAULT_WHIMSY) axisMoved(DEFAULT_WHIMSY);
  forgetSources();
  autoRecolour();
}

// ---------------------------------------------------------------------------

// Track what is inline on :root so apply() can remove the previous look's leftovers.
// Seeded from what the pre-paint guard in index.html already wrote.
let applied = new Set<string>(
  [...document.documentElement.style].filter(name => name.startsWith('--')),
);

/** The palette's name on :root. Not under a whole sheet of its own (Dynamic's, a
 *  picked pigment's): Neutral's grey ticks and folders are not theirs. */
function wearPalette(look: Look) {
  const covered = PALETTE_TOKENS.every(key => key in look.vars);
  if (look.palette && !covered) root.dataset.palette = look.palette;
  else delete root.dataset.palette;   // no attribute = the bare :root, Papyrus
}

function apply(look: Look) {
  const tier = String(look.whimsy);
  // A new tier eases the corners into place. Not before one is written: the
  // first look arrives on a page nobody has seen change.
  if (root.dataset.whimsy !== undefined && root.dataset.whimsy !== tier) reshapeCorners();
    // After the corners' measure, before the writes: .is-fading restyles the whole
    // page, and after them it cost a second recalculation.
  followFade();
  // Always written — level 0 has its own rules; absent would fall back to 1.
  root.dataset.whimsy = tier;
  wearPalette(look);

  const vars = look.vars || {};
  for (const key of applied) {
    if (!(key in vars)) root.style.removeProperty(key);
  }
  for (const [key, value] of Object.entries(vars)) {
    root.style.setProperty(key, value);
  }
  applied = new Set(Object.keys(vars));
  // Before the pigments: paintScheme() asks the page which one it is.
  markScheme(look.dark === true);
  paintScheme();
  paintThemeColour();
  markDisplayFace();
    // The embed mark's viewBox is measured from the display face in JS.
  refitEmbedMarks();
}

// Set data-display-sans on :root so the wordmark can adjust weight for sans faces.
function markDisplayFace() {
  const stack = readToken('--font-display');
  if (/sans-serif\s*$/i.test(stack)) root.dataset.displaySans = '';
  else delete root.dataset.displaySans;
}

// Sync the PWA title-bar colour with --paper.
function paintThemeColour() {
  if (!themeColour) return;
  const paper = readToken('--paper');
  if (paper) themeColour.setAttribute('content', paper);
}

// Throttle for pref writes during drags.
const PREF_MS = 200;
let prefTimer = 0;

// Write the look to localStorage. soon=true throttles (for mid-drag calls).
function storeLook(soon: boolean) {
  const write = () => {
    writePref(STORE_KEY, JSON.stringify(current));
    writePref(DARK_KEY, JSON.stringify(darkShown));
  };
  if (!soon) {
    if (prefTimer) { clearTimeout(prefTimer); prefTimer = 0; }
    write();
    return;
  }
  if (prefTimer) return;
  prefTimer = setTimeout(() => {
    prefTimer = 0;
    write();
  }, PREF_MS);
}

/** What paintScheme() last put on screen in the dark, and nothing in the light. */
let darkShown: Record<string, string> = {};

/**
 * The pigments as worn: themselves, or in the dark their twin from darkSheet().
 * The look stays light (it is what is saved, with `dark`). Runs after every
 * pigment write and flip.
 */
function paintScheme() {
  const pigments: Record<string, string> = {};
  for (const key of PALETTE_TOKENS) if (current.vars[key]) pigments[key] = current.vars[key];
  const dark = isDarkShown();
  darkShown = dark && Object.keys(pigments).length ? darkSheet(pigments, current.whimsy) : {};
  for (const [key, value] of Object.entries(pigments)) {
    const shown = dark ? darkShown[key] : value;
    if (shown) root.style.setProperty(key, shown);
    else root.style.removeProperty(key);
  }
}

/** Write a pending preference now. The tab is going away. */
function flushLook() {
  if (prefTimer) storeLook(false);
}

/** `chosen` is false for the writes the machine makes - pigments read off the
 *  pictures, a reset for a new board - and true for a choice in the panel,
 *  which makes the look this board's own (claimLook() in state.ts). */
function persist({ soon = false, chosen = true } = {}) {
  storeLook(soon);
  if (chosen) claimLook();
  setAppearance(cloneLook(current));
  fromPrefs = false;
  onChange();
}

function setVar(name: string, value: string) {
    // Empty means remove: an inline '' would still beat the stylesheet. A hand-picked
    // pigment turns extraction off, or the next picture would paint over it; faces
    // and radii don't. The menu repaints at the end, after `vars` is written.
  const pigment = PALETTE_TOKENS.includes(name);
  if (pigment) {
    delete current.derived;
    current.auto = false;
  }
    // apply() isn't run here, so the embed marks are refitted by hand.
  const refitFace = name === '--font-display';
  if (value === '') {
    delete current.vars[name];
    root.style.removeProperty(name);
    applied.delete(name);
    if (pigment) paintScheme();
    persist();
    if (pigment) syncPaletteMode();
    if (refitFace) refitEmbedMarks();
    if (pigment) followFade();
    return;
  }
    // The pigment builds the whole sheet. Written straight, not via setPigments(),
    // which marks it `derived`.
  const sheet = name === '--accent'
    ? paletteFromAccent(value, { tier: current.whimsy }) : null;
  writeVars({ ...sheet, [name]: value });
  if (pigment) paintScheme();
    // The paper moved, so the title bar does. No syncControls(): a slider calls this.
  if (sheet) paintThemeColour();
  if (pigment) syncPaletteMode();
  if (refitFace) refitEmbedMarks();
  persist({ soon: true });
    // The whole sheet moved, so it fades like a palette change.
  if (pigment) followFade();
}

function readStored() {
  return cloneLook(readPrefJSON<Partial<Look>>(STORE_KEY, { palette: DEFAULT_PALETTE }));
}

