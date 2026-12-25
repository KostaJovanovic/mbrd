// Google OAuth + API key — the only file a deployer edits. Separate from
// google.ts so the panel can check synchronously whether sharing is on.
// Both values are safe in the clear (origin-restricted); empty = off.

/** The OAuth client id. Empty means Google Drive is simply not offered. */
export const GOOGLE_CLIENT_ID =
  '250296048583-uifl9o940mbcamc1idu8sag4hikb6un7.apps.googleusercontent.com';

/** For the recipient's tokenless fetch. Both this and the client id or neither
 *  (provider.ts), or uploads work and the link fails. */
export const GOOGLE_API_KEY = 'AIzaSyC8TAfzTKybC94aEikm4fsaR1qGvzdMYM4';

/** A "Desktop app" OAuth client for the system browser and loopback sign-in
 *  (desktop/google-oauth.mts); Google does not treat its secret as secret.
 *  Both or neither; empty keeps Drive out of the app. */
export const GOOGLE_DESKTOP_CLIENT_ID: string = '';
export const GOOGLE_DESKTOP_CLIENT_SECRET: string = '';

/** Whether an Android client exists for com.valjdakosta.mbrd and the release
 *  key's SHA-1; Google finds it by signature. False keeps Drive out. */
export const GOOGLE_ANDROID_CLIENT: boolean = false;

/** Links made in the apps point here: app:// and https://app open nowhere else. */
export const SHARE_SITE = 'https://mbrd.valjdakosta.com/';
