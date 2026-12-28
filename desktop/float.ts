// A board window kept beside other work: over the other programs, see-through,
// and letting the mouse through to what is under it. Nothing of this is kept
// for the next start, or a window nobody can click would come back that way.

import { globalShortcut } from 'electron';
import type { BrowserWindow } from 'electron';
import { log } from './log.ts';

interface Float {
  onTop: boolean;
  /** How much shows through, in percent. */
  clear: number;
  through: boolean;
}

/** The way back from click through, which no click can be: the first of these no
 *  other program has. NVIDIA's overlay has Ctrl+Alt+M. Held only while needed. */
const WAYS_BACK = ['CmdOrCtrl+Alt+M', 'CmdOrCtrl+Alt+Shift+M'];
let wayBack = '';

const floats = new Map<BrowserWindow, Float>();

export const floatOf = (win: BrowserWindow): Readonly<Float> =>
  floats.get(win) ?? { onTop: false, clear: 0, through: false };

function change(win: BrowserWindow, part: Partial<Float>): Float {
  if (!floats.has(win)) win.once('closed', () => { floats.delete(win); keepWayBack(); });
  const now = { ...floatOf(win), ...part };
  floats.set(win, now);
  // A window the mouse goes through is of use only over what is clicked.
  win.setAlwaysOnTop(now.onTop || now.through);
  win.setOpacity(1 - now.clear / 100);
  win.setIgnoreMouseEvents(now.through);
  return now;
}

/** Called when the way back is pressed, with each window that came back. */
let cameBack: (win: BrowserWindow) => void = () => {};
export function onWayBack(fn: (win: BrowserWindow) => void): void { cameBack = fn; }

/** Hold a shortcut exactly while some window lets the mouse through. False when
 *  other programs have them all. */
function keepWayBack(): boolean {
  const needed = [...floats.values()].some(f => f.through);
  if (needed === !!wayBack) return true;
  if (!needed) { globalShortcut.unregister(wayBack); wayBack = ''; return true; }
  wayBack = WAYS_BACK.find(key => globalShortcut.register(key, comeBack)) ?? '';
  return !!wayBack;
}

function comeBack(): void {
  for (const [win, float] of floats) {
    if (!float.through) continue;
    change(win, { through: false });
    cameBack(win);
  }
  keepWayBack();
}

export const toggleOnTop = (win: BrowserWindow): boolean => change(win, { onTop: !floatOf(win).onTop }).onTop;

/** The amount it has already puts it back to solid. */
export const setClear = (win: BrowserWindow, percent: number): number =>
  change(win, { clear: floatOf(win).clear === percent ? 0 : percent }).clear;

/** The shortcut that ends it, '' once it is off, or null when it could not be
 *  turned on because nothing would turn it off again. */
export function toggleThrough(win: BrowserWindow): string | null {
  const { through } = change(win, { through: !floatOf(win).through });
  if (keepWayBack()) return through ? wayBack : '';
  log('warn', 'other programs have the shortcuts that end click through', { keys: WAYS_BACK });
  change(win, { through: false });
  return null;
}
