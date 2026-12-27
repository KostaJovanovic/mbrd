// Google Drive's sign-in, kept between runs. Google's lasting pass (the refresh
// token) stays in main, encrypted by the system in the data folder, and the page
// only ever gets the hour-long one made from it. The flow is google-oauth.mts.

import { app, net, safeStorage, shell } from 'electron';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { writeAtomic } from './atomic.mts';
import { renew, signIn } from './google-oauth.mts';
import type { SignInAnswer } from './google-oauth.mts';
import { log } from './log.ts';

const file = () => join(app.getPath('userData'), 'google-login.bin');

/** The kept pass, or null: none, or one this computer cannot read (a portable
 *  copy carried to another). */
async function kept(): Promise<string | null> {
  try {
    return safeStorage.decryptString(await readFile(file()));
  } catch {
    return null;
  }
}

/** Never in the clear: a Linux with no keyring keeps nothing, and signs in again. */
async function keep(refresh: string): Promise<void> {
  if (!safeStorage.isEncryptionAvailable()) return;
  await writeAtomic(file(), safeStorage.encryptString(refresh), file() + '.tmp');
}

export const forgetGoogle = (): Promise<void> => rm(file(), { force: true });

/** An hour's pass with nobody asked, or null when somebody has to sign in. */
export async function renewGoogle(req: unknown): Promise<SignInAnswer | null> {
  const refresh = await kept();
  if (!refresh) return null;
  const got = await renew(req, refresh, net.fetch);
  if (!got) await forgetGoogle();
  return got;
}

/** An hour's pass from a sign-in in the system browser. */
export async function signInGoogle(req: unknown): Promise<SignInAnswer> {
  const { refresh, ...got } = await signIn(req, { open: url => shell.openExternal(url), fetch: net.fetch });
  try {
    // First, or an account from before could outlive this one.
    await forgetGoogle();
    if (refresh) await keep(refresh);
  } catch (err) {
    log('warn', 'the Google sign-in could not be kept', { err: String(err) });
  }
  return got;
}
