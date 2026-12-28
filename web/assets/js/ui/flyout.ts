// Toolbar hover flyouts. Dwell on Arrange/Note/Colour to see choices; the
// click is untouched (still the default action). Uses openAnchored() from
// menu.ts for placement and interaction. Touch excluded per event (pointerType),
// not per device — (hover:hover) was wrong for tablet-mode laptops.

import { openAnchored, close, setMenuCloseHook, SHEET_NAMES } from './menu.ts';
import type { MenuEntry } from './menu.ts';
import { el } from '../util.ts';
import { ARRANGEMENTS, SORTS, takesOrder } from '../arrange/arrangements.ts';
import { NOTE_TINTS } from '../canvas/note-model.ts';
import { swatchHex } from '../canvas/renderers.ts';
import { onTouch } from '../canvas/viewport.ts';

/** Hover dwell before opening. Prevents accidental opens while crossing the bar. */
const DWELL = 180;

/** Grace period after leaving — longer than dwell so clipping a corner does not close. */
const LINGER = 250;

/** Command surface for the three flyout builders. Own type (not imported from
 * commands.ts) because commands.ts imports this module. */
export interface FlyoutCommands {
  arrangement: () => string;
  arrangeAs: (id: string) => void;
  sortedBy: () => string;
  arrangeBy: (id: string) => void;
  hasSelection: () => boolean;
  rearrangeSelection: () => void;
  nudgeBoard: () => void;
  nudgeSelection: () => void;
  joinableSelected: () => number;
  selectionLineCount: () => number;
  connectionCount: () => number;
  connectSelection: () => void;
  joinEverything: () => void;
  removeSelectionConnections: () => void;
  clearConnections: () => void;
  settingNumber: (key: string) => number | undefined;
  setSetting: (key: string, value: unknown) => void;
  addNote: (tint: number) => void;
  addSwatch: () => void;
  addSwatchOf: (hex: string) => void;
  addFiles: () => void;
  addPhotos: () => void;
  takePhoto: () => void;
  addVoiceNote: () => void;
}

let cmds: FlyoutCommands | null = null;
let bar: HTMLElement | null = null;
/** The button whose flyout is up, or null. */
let openFor: HTMLElement | null = null;
let openTimer = 0;
let closeTimer = 0;

/** data-cmd → entry builder. Builders are pure (take cmds) for testability. */
export const FLYOUTS: Record<string, (cmds: FlyoutCommands) => MenuEntry[]> = {
  rearrange: arrangeEntries,
  'add-files': fileEntries,
  'add-note': noteEntries,
  'add-swatch': colourEntries,
  connect: joinEntries,
};

export function initFlyouts(commands: FlyoutCommands) {
  cmds = commands;
  bar = el('toolbar');
  if (!bar) return;

  // Mark flyout buttons for a11y. Driven by FLYOUTS so a new entry needs no markup change.
  for (const cmd of Object.keys(FLYOUTS)) {
    const btn = bar.querySelector(`[data-cmd="${cmd}"]`);
    btn?.setAttribute('aria-haspopup', 'menu');
    btn?.setAttribute('aria-expanded', 'false');
  }

  // Menu can close externally — keep aria-expanded in sync.
  setMenuCloseHook(() => {
    openFor?.setAttribute('aria-expanded', 'false');
    openFor = null;
  });

  // ArrowDown opens with focus (standard menu-button pattern).
  bar.addEventListener('keydown', e => {
    if (e.key !== 'ArrowDown') return;
    // SAFETY: the listener is on #toolbar, so the target is a node in it. closest?.() skips a non-Element.
    const btn = (e.target as Element).closest?.<HTMLElement>('[data-cmd]');
    if (!btn || !FLYOUTS[btn.dataset.cmd!]) return;
    e.preventDefault();
    open(btn, true);
  });

  // One window-level pointerover (bubbles, unlike pointerenter) — checks both bar and panel.
  addEventListener('pointerover', onOver);
    // The pointer leaving the window fires no over, only an out to nowhere. Not
    // touch, whose every lift is one.
  document.addEventListener('pointerout', e => {
    if (!e.relatedTarget && e.pointerType !== 'touch' && openFor) later();
  });
}

function onOver(e: PointerEvent) {
  // Per-gesture touch exclusion.
  if (e.pointerType === 'touch') return;

  // Inside the panel or a submenu (sibling #ctx-child, not descendant) — hold it open.
  // SAFETY: closest?.() is an optional call, so a target that is not an Element reads as a miss.
  if ((e.target as Element).closest?.('#ctx-menu, #ctx-child')) { hold(); return; }

  // SAFETY: as above.
  const btn = (e.target as Element).closest?.<HTMLElement>('#toolbar [data-cmd]');
  if (btn && FLYOUTS[btn.dataset.cmd!]) {
    hold();
    if (btn === openFor) return;
    // Already open bar → swap at once (no dwell, no entrance).
    open(btn, false, openFor ? 0 : DWELL, !!openFor);
    return;
  }

  // Elsewhere — close after grace period.
  clearTimeout(openTimer);
  openTimer = 0;
  if (openFor) later();
}

/** Cancel a pending close - the pointer is somewhere that keeps the panel. */
function hold() {
  clearTimeout(closeTimer);
  closeTimer = 0;
}

/** Start the grace period. Idempotent: an already-running one is left alone. */
function later() {
  if (closeTimer) return;
  closeTimer = setTimeout(() => { closeTimer = 0; close(); }, LINGER);
}

/**
 * Open a tool's flyout at once and focused, for a right-click (ui/toolbar.ts).
 * False for a tool with none, or before initFlyouts().
 */
export function openFlyout(btn: HTMLElement): boolean {
  if (!cmds || !bar || !btn.dataset.cmd || !FLYOUTS[btn.dataset.cmd]) return false;
  hold();
  open(btn, true);
  return true;
}

/** Open a flyout. delay=0 for keyboard/swap, DWELL for first hover; instant
 *  for a swap, since one panel replacing another has nothing to arrive from. */
function open(btn: HTMLElement, focus: boolean, delay = 0, instant = false) {
  clearTimeout(openTimer);
  if (delay) {
    openTimer = setTimeout(() => open(btn, focus), delay);
    return;
  }
  openTimer = 0;

  // Bar edge (not button edge) — avoids a 1px dead zone from the hairline.
  const box = btn.getBoundingClientRect();
  const barBox = bar!.getBoundingClientRect();
  // top: button's (needed for above-flip). bottom: bar's (avoids hairline gap).
  // bounds: bar edges (clamp panel within bar). left/right: button's (for origin).
  const rect = {
    left: box.left,
    right: box.right,
    top: box.top,
    bottom: barBox.bottom,
    bounds: { left: barBox.left, right: barBox.right },
  };
  const label = btn.querySelector('span')?.textContent?.trim() || 'Menu';
  openAnchored(rect, FLYOUTS[btn.dataset.cmd!](cmds!), { label, focus, instant, owner: btn });
  openFor = btn;
  btn.setAttribute('aria-expanded', 'true');
}

// --- The three lists ---

/** What the Files tool can bring in. A finger has no hover, so its press opens
 *  this too (ui/toolbar.ts), with the phone's own camera and photos in it. */
export function fileEntries(cmds: FlyoutCommands): MenuEntry[] {
  const phone = onTouch();
  return [
    { label: 'Photos', icon: 'i-pictures', hidden: !phone, action: () => cmds.addPhotos() },
    { label: 'Camera', icon: 'i-camera', hidden: !phone, action: () => cmds.takePhoto() },
    { label: 'Add files', icon: 'i-plus', hidden: phone, action: () => cmds.addFiles() },
    { label: 'Voice note', icon: 'i-mic', action: () => cmds.addVoiceNote() },
    { label: 'All files', icon: 'i-folder', hidden: !phone, action: () => cmds.addFiles() },
  ];
}

/** The Join tool's one-shot rows, each only when it has something to act on. */
function joinEntries(cmds: FlyoutCommands): MenuEntry[] {
  const picked = cmds.joinableSelected();
  const lines = cmds.selectionLineCount();
  const all = cmds.connectionCount();
  return [
    { label: `Join the ${picked} selected`, icon: 'i-connect', hidden: picked < 2,
      action: () => cmds.connectSelection() },
    { label: 'Join everything', icon: 'i-connect', action: () => cmds.joinEverything() },
    { sep: true, hidden: !all },
    { label: lines === 1 ? 'Remove 1 connection' : `Remove ${lines} connections`, icon: 'i-delete',
      hidden: !lines, action: () => cmds.removeSelectionConnections() },
    { label: 'Remove all connections', icon: 'i-delete', hidden: !all,
      action: () => cmds.clearConnections() },
  ];
}

/** The shapes, what the cards go into one by, and the spacing slider. Desktop only
 *  (Arrange is data-desktop). */
export function arrangeEntries(cmds: FlyoutCommands): MenuEntry[] {
  const now = cmds.arrangement(), by = cmds.sortedBy();
  return [
    ...ARRANGEMENTS.map(a => ({
      label: a.label,
      icon: 'i-rearrange',
      check: now === a.id,
      action: () => cmds.arrangeAs(a.id),
    })),
    { sep: true },
    { label: 'Arrange by', icon: 'i-arrange-by', disabled: !takesOrder(now),
      sub: SORTS.map(s => ({ label: s.label, check: by === s.id, action: () => cmds.arrangeBy(s.id) })) },
    { sep: true },
    // Hidden when no selection — menu fits what you are holding.
    { label: 'Rearrange selection', icon: 'i-select-all',
      hidden: !cmds.hasSelection(), action: () => cmds.rearrangeSelection() },
    // Overlaps pushed apart, the layout kept - the gentler of the two.
    { label: 'Nudge board', icon: 'i-nudge', action: () => cmds.nudgeBoard() },
    { label: 'Nudge selection', icon: 'i-nudge',
      hidden: !cmds.hasSelection(), action: () => cmds.nudgeSelection() },
        // Live, but lays nothing out on its own: the next Rearrange uses it.
    { label: 'Spacing',
      range: {
        min: 0, max: 200, step: 4, unit: 'px',
        get: () => cmds.settingNumber('spacing') ?? 0,
        set: (v: number) => cmds.setSetting('spacing', v),
      } },
  ];
}

/**
 * The pad. Named for the pigment each sheet is mixed from, not the colour it
 * comes out as (a note is a color-mix of the pigment and the card paper, and a
 * board may take its palette from its photographs). The chip shows the colour.
 */
export function noteEntries(cmds: FlyoutCommands) {
  return Array.from({ length: NOTE_TINTS }, (_, i) => ({
    label: SHEET_NAMES[i] || `Sheet ${i + 1}`,
    swatch: `var(--note-${i + 1})`,
    action: () => cmds.addNote(i + 1),
  }));
}

/** The board's own pigments, as swatch cards, then the picker. They follow the
 *  board's palette. */
const PIGMENTS = [
  ['--accent', 'Accent'],
  ['--accent-warm', 'Warm'],
  ['--accent-deep', 'Deep'],
  ['--leafy', 'Green'],
  ['--ink', 'Ink'],
];

export function colourEntries(cmds: FlyoutCommands) {
  return [
    ...PIGMENTS.map(([token, label]) => ({
      label,
      swatch: `var(${token})`,
      action: () => cmds.addSwatchOf(tokenHex(token)),
    })),
    { sep: true },
    { label: 'Pick a colour...', icon: 'i-swatch', action: () => cmds.addSwatch() },
  ];
}

/**
 * A custom property as the `#rrggbb` a swatch card stores. Through a probe
 * element: getPropertyValue gives the specified text (`color-mix(...)`), which
 * can't be stored. swatchHex() catches anything that still fails.
 */
export function tokenHex(token: string) {
  const probe = document.createElement('span');
  probe.style.cssText = 'position:fixed;left:-9999px;width:0;height:0';
  probe.style.color = `var(${token})`;
  document.body.append(probe);
  const color = getComputedStyle(probe).color;
  probe.remove();
  return computedHex(color);
}

/** A computed `color` as `#rrggbb`. `rgb()` is 0-255 but `color(srgb ...)` is
 *  0-1; other spaces are left to swatchHex(). */
export function computedHex(color: string) {
  const srgb = /^color\(\s*srgb\s/i.test(color);
  if (!srgb && !/^rgba?\(/i.test(color)) return swatchHex(color);
  const m = color.match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi);
  if (!m || m.length < 3) return swatchHex(color);
  const scale = srgb ? 255 : 1;
  const hex = m.slice(0, 3)
    .map(n => Math.max(0, Math.min(255, Math.round(Number(n) * scale))).toString(16).padStart(2, '0'))
    .join('');
  return swatchHex('#' + hex);
}
