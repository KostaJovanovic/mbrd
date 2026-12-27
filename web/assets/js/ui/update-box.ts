// The desktop app's update pop-up (#update-box): the check, the offer, the
// download and the restart in one box. desktop/updates.ts does the work and says
// where it is; while the box is up the title bar's Update button stays away.
// Reaches document only inside its functions.

import { platform } from '../platform/platform.ts';
import type { UpdateOffer, UpdateOfferState } from '../platform/platform.ts';
import { openModal } from './dialog.ts';
import { RELEASES } from './get-app.ts';
import { setMarked } from './wordmark.ts';

interface Page { title: string, close: string, go?: string }

/** What the box says in each state. The sentence under it is the offer's note. */
const PAGES: Partial<Record<UpdateOfferState, Page>> = {
  checking: { title: 'Checking for updates', close: 'Close' },
  current: { title: 'mbrd is up to date', close: 'Close' },
  absent: { title: 'No update for this system yet', close: 'Close' },
  dev: { title: 'No updates in a dev copy', close: 'Close' },
  available: { title: 'A new version is out', close: 'Not now', go: 'Update' },
  manual: { title: 'A new version is out', close: 'Not now', go: 'Open the download page' },
  downloading: { title: 'Downloading the update', close: 'Hide' },
  installing: { title: 'Restarting', close: 'Hide' },
  failed: { title: 'The update failed', close: 'Close', go: 'Try again' },
};

const CHECKING: UpdateOffer = { state: 'checking', version: '', progress: 0, note: 'Looking for a newer version.' };

let shown: UpdateOffer = CHECKING;

const byId = (id: string) => document.getElementById(id);

/** What the shell's updater says, painted while the box is up. Null takes back
 *  the title bar's button, and the box keeps what it says. */
export function paintUpdateBox(offer: UpdateOffer | null): void {
  const box = byId('update-box'), title = byId('update-title'), note = byId('update-note');
  const bar = byId('update-bar'), count = byId('update-count'), close = byId('update-close'), go = byId('update-go');
  const page = offer && PAGES[offer.state];
  if (!(box instanceof HTMLDialogElement) || !box.open || !page) return;
  if (!title || !note || !bar || !count || !close || !go) return;
  const share = Math.min(1, Math.max(0, Number(offer.progress) || 0));
  const percent = `${Math.round(share * 100)}%`;
  // A download says so a hundred times, and only its bar changes.
  if (shown.state !== offer.state || shown.note !== offer.note || !title.textContent) {
    // With no version, it was the check that failed.
    setMarked(title, offer.state === 'failed' && !offer.version ? 'Could not check for updates' : page.title);
    setMarked(note, offer.note);
    setMarked(close, page.close);
    setMarked(go, page.go ?? '');
    // Before it hides, or the keys are left with nothing.
    if (!page.go && document.activeElement === go) close.focus();
    go.hidden = !page.go;
  }
  shown = offer;
  box.dataset.state = offer.state;
  box.style.setProperty('--share', String(share));
  count.textContent = offer.state === 'downloading' ? percent : '';
  if (offer.state === 'downloading') bar.setAttribute('aria-valuenow', String(Math.round(share * 100)));
  else bar.removeAttribute('aria-valuenow');
}

/** Open the box. The shell answers with what it already knows, and the caller
 *  then asks it to check or to update. */
export function openUpdateBox(): void {
  const box = byId('update-box'), close = byId('update-close'), go = byId('update-go');
  if (!(box instanceof HTMLDialogElement) || !close || !go || box.open) return;
  const closed = openModal(box, (signal, shut) => {
    close.addEventListener('click', shut, { signal });
    go.addEventListener('click', () => {
      if (shown.state === 'manual') {
        window.open(RELEASES, '_blank', 'noopener,noreferrer');
        shut();
      } else if (shown.state === 'failed' && !shown.version) {
        // The check failed, so there is nothing yet to download.
        void platform.updates.check();
      } else {
        void platform.updates.install();
      }
    }, { signal });
  });
  byId('update-title')!.textContent = '';
  paintUpdateBox(CHECKING);
  close.focus();
  platform.updates.boxOpen(true);
  void closed.then(() => platform.updates.boxOpen(false));
}
