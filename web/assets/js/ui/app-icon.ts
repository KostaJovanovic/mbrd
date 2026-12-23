// The app's icon: the one chosen in Settings, per device and never in a board.
// The tab, a phone's home screen (Safari reads the link when the page is added)
// and the shells show it. A web app already installed keeps manifest.json's,
// which no page can change. The pictures are tools/gen-app-icons.mjs's, and an
// id here is also a file there, an .ico in desktop/icons/ and an alias in
// AndroidManifest.xml (tests/app-icons.test.js).

import { readPref, writePref } from '../prefs.ts';
import { platform } from '../platform/platform.ts';

export const APP_ICONS = [
  { id: 'peony', label: 'Peony' },
  { id: 'protea', label: 'King protea' },
  { id: 'white-peony', label: 'White peony' },
  { id: 'open-magnolia', label: 'Open magnolia' },
  { id: 'red-berries', label: 'Red berries' },
  { id: 'hydrangea', label: 'Hydrangea' },
  { id: 'lavender', label: 'Lavender' },
  { id: 'fiddlehead', label: 'Fiddlehead' },
  { id: 'scallop', label: 'Scallop shell' },
  { id: 'turban', label: 'Turban shell' },
  { id: 'acorn', label: 'Acorn' },
  { id: 'feather', label: 'Feather' },
] as const;

/** With none of them chosen. Not in the menu: pressing the chosen one again brings it back. */
export const DEFAULT_APP_ICON = 'letter-m';

/** desktop/chrome/titlebar.ts reads this key too. */
const KEY = 'mbrd.appIcon';

const known = (id: string | null) => APP_ICONS.find(i => i.id === id)?.id ?? DEFAULT_APP_ICON;

export const appIcon = () => known(readPref(KEY));

export const appIconURL = (id: string) => `assets/img/app-icons/${id}.png`;

export function setAppIcon(id: string) {
  writePref(KEY, known(id));
  paint();
}

/** Put the chosen icon on the page, and tell the shell, which keeps its own copy
 *  for the window it opens before the page is up. */
function paint() {
  const id = appIcon();
  for (const link of document.querySelectorAll<HTMLLinkElement>('link[rel="icon"], link[rel="apple-touch-icon"]')) {
    // A tab is too small for the default's flowers, so there it is the plain letter.
    const href = id !== DEFAULT_APP_ICON ? appIconURL(id)
      : link.rel === 'icon' ? 'assets/img/icon-tab.png' : 'assets/img/icon-192.png';
    if (link.getAttribute('href') !== href) link.href = href;
  }
  for (const tile of document.querySelectorAll<HTMLElement>('#app-icons button')) {
    tile.setAttribute('aria-pressed', String(tile.dataset.icon === id));
  }
  platform.setIcon(id);
}

/** After the settings panel is built: its #app-icons slot is filled here. */
export function initAppIcon() {
  document.getElementById('app-icons')?.append(...APP_ICONS.map(({ id, label }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.icon = id;
    button.title = label;
    button.setAttribute('aria-label', label);
    const img = document.createElement('img');
    // Fetched when the fold is opened, not at every start.
    img.loading = 'lazy';
    img.src = appIconURL(id);
    img.alt = '';
    button.append(img);
    button.addEventListener('click', () => setAppIcon(id === appIcon() ? DEFAULT_APP_ICON : id));
    return button;
  }));
  paint();
}
