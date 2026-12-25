// Wheel behaviour: zoom or scroll, and zoom direction. Per device in
// localStorage, never in a .mbrd. Imports prefs.ts only.

import { readPref, writePref } from './prefs.ts';

/** A plain wheel notch: 'zoom' (default); 'scroll' (Ctrl zooms); 'zoom-all',
 *  for Chromium on Linux where a hi-res wheel looks like a touchpad. */
type WheelMode ='zoom' | 'scroll' | 'zoom-all';

const MODES: readonly WheelMode[] = ['zoom', 'scroll', 'zoom-all'];
const asMode = (v: unknown): WheelMode =>
  MODES.find(m => m === v) ?? 'zoom';

/** Both answers together, as readWheel() takes them. */
export type WheelPrefs = { mode: WheelMode, reverse: boolean };

/** What the wheel does with nothing stored: the board's own convention. */
export const DEFAULT_WHEEL: WheelPrefs = { mode: 'zoom', reverse: false };

const MODE_PREF = 'mbrd.wheelMode';
const REVERSE_PREF = 'mbrd.wheelReverse';

export function wheelMode(): WheelMode {
  return asMode(readPref(MODE_PREF));
}

export function setWheelMode(mode: string): void {
  writePref(MODE_PREF, asMode(mode));
}

export function zoomReversed(): boolean {
  return readPref(REVERSE_PREF) === 'true';
}

export function setZoomReversed(on: boolean): void {
  writePref(REVERSE_PREF, !!on);
}

/** Read on every wheel event; a cache would need invalidating. */
export function wheelPrefs(): WheelPrefs {
  return { mode: wheelMode(), reverse: zoomReversed() };
}
