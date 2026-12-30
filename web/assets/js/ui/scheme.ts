// Light or dark: the board's own choice, `dark` in its look (ui/look.ts), so a
// board made dark opens dark wherever it is opened. Light is the default. This
// keeps data-scheme on :root in step with the look; index.html's pre-paint script
// reads the same flag off the stored look first. The dark colours are tokens.css
// section 3c and darkSheet() in ui/pigments.ts. No document reach at import.
// Force dark mode, a Debug switch, shows every board dark and changes none: it is
// kept on the device, and pictures of a board leave it out (picture-root.ts).

import { readPref, writePref } from '../prefs.ts';

/**
 * Only where color-mix() exists: section 3c leans on it. The pre-paint script
 * asks the same.
 */
export const canDark = () =>
  typeof CSS !== 'undefined' && !!CSS.supports?.('color', 'color-mix(in srgb, red, blue)');

/** Whether the page is dark right now. */
export const isDarkShown = () =>
  typeof document === 'object' && document.documentElement.dataset.scheme === 'dark';

/** Read by the pre-paint script and desktop/chrome/look.ts too. */
export const FORCE_KEY = 'mbrd.force-dark';

/** 'on' is the dark theme on every board, 'amoled' the same with black surfaces. */
export const forcedDark = (): 'off' | 'on' | 'amoled' => {
  const kept = readPref(FORCE_KEY);
  return kept === 'on' || kept === 'amoled' ? kept : 'off';
};

/** data-scheme for a look that is dark or not, and data-amoled, under what is forced. */
export function markScheme(dark: boolean) {
  const root = document.documentElement;
  const forced = canDark() ? forcedDark() : 'off';
  if ((dark && canDark()) || forced !== 'off') root.dataset.scheme = 'dark';
  else delete root.dataset.scheme;
  if (forced === 'amoled') root.dataset.amoled = '';
  else delete root.dataset.amoled;
}

/**
 * The checkbox's way in, and the forced switch's. ui/appearance.ts owns the look
 * and wires itself here, since the settings schema is data and may not import it;
 * unwired, nothing.
 */
let darken: (on: boolean) => void = () => {};
let reshow: () => void = () => {};
export function setDarkHandler(fn: (on: boolean) => void, repaint: () => void) { darken = fn; reshow = repaint; }
export const setDark = (on: boolean) => darken(on);

export function setForcedDark(value: string) {
  writePref(FORCE_KEY, value);
  reshow();
}
