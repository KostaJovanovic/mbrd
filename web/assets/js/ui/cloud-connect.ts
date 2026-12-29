// Attaching a cloud account, for both the Cloud box's Connect tile and the
// board switcher's. Browsers block a window not opened from a live user gesture:
// the first time that is the press on this dialog's button, and for an account
// this browser had before, the press that asked, with no dialog between.

import { toast } from '../notify.ts';
import { isDesktop } from '../platform/platform.ts';
import { keepAll, setKeepAll } from '../storage/cloud/sync.ts';
import { ask } from './dialog.ts';
import { paintPanel } from './panel.ts';

/**
 * Say what is about to happen, then open the popup. Resolves to whether an
 * account is attached, true for "already was" too, so a caller can treat it as
 * "is there one now" rather than "did I just make one".
 *
 * Repaints the panel, and the Cloud box with it, on every path: its shape hangs
 * off whether an account is connected, and no bus event covers "signed in".
 */
export async function connectCloud(id: string): Promise<boolean> {
  const { shareProvider } = await import('../storage/cloud/cloud.ts');
  const provider = shareProvider(id);
  if (!provider) { toast('That account is not set up in this build', 'error'); return false; }
  if (provider.signedIn()) { toast(`Already connected to ${provider.label}`); return true; }

  const before = keepAll();
  if (!provider.remembered()) {
    const go = await ask({
      title: `Keep all your boards in ${provider.label}?`,
      body: `Your boards are copied into your own ${provider.label}, one after another, and kept up to `
        + `date while ${isDesktop() ? 'mbrd' : 'this tab'} is open, never onto a server of ours. You can leave `
        + 'a board out from its menu on the board list. A sign-in window opens '
        + (isDesktop() ? 'next, and you stay connected until you log out.'
          : 'next. The connection lasts about an hour, or until this tab closes, and one '
            + 'press brings it back.'),
      go: 'Keep all boards',
      keep: 'Only boards I pick',
      cancel: 'Cancel',
      danger: false,
    });
    if (go === 'cancel') return false;
    // Before the sign-in, whose news sends the board on screen.
    setKeepAll(go === 'go');
  }
  try {
    await provider.signIn();
    toast(`Connected to ${provider.label}`);
    return true;
  } catch (err) {
    setKeepAll(before);
    console.error(err);
    // SAFETY: the value came out of a catch and what this app throws is an
    // Error. A thrown string reads `undefined` here rather than throwing, which
    // is the same trade commands/file.ts's why() documents at length.
    toast('Sign-in failed: ' + (err as Error).message, 'error');
    return false;
  } finally {
    paintPanel();
  }
}
