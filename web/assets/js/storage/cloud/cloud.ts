// Cloud provider lookup — one function, loaded on demand. provider.ts
// (shape, table, link grammar) is the cheap half imported statically.
// Not an orchestrator: packing, consent and the strip stay elsewhere.

import { googleDrive } from './google.ts';
import { PROVIDER_IDS } from './provider.ts';

import type { ShareProvider } from './provider.ts';

/** By the id that goes in a link. Static imports: this module is already loaded
 *  on demand. */
const PROVIDERS: Record<string, ShareProvider> = {
  [googleDrive.id]: googleDrive,
};

/** Null for an unknown id or one with no identifiers: that link cannot open. */
export function shareProvider(id: string): ShareProvider | null {
  const provider = PROVIDERS[id];
  return provider && provider.configured() ? provider : null;
}

/** Configured providers that can sign in in this shell, in panel order. */
export function cloudProviders(): ShareProvider[] {
  return PROVIDER_IDS.map(id => PROVIDERS[id]).filter(p => !!p && p.configured() && p.canSignIn());
}

/** Synchronous, for the settings panel. On the web an expired token never reads
 *  as connected, and a new tab has no account. */
export function anyConnected(): boolean {
  return cloudProviders().some(p => p.signedIn());
}

/** There is an account to log out of, connected right now or not. */
export function anyRemembered(): boolean {
  return cloudProviders().some(p => p.signedIn() || p.remembered());
}
