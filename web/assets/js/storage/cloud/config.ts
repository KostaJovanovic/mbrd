// Google OAuth + API key — the only file a deployer edits. Separate from
// google.ts so the panel can check synchronously whether sharing is on.
// Safe in the clear: the web client is tied to its origins, the key to the
// Drive API (not to referrers: the apps send none). Empty = off.

/** The OAuth client id. Empty means Google Drive is simply not offered. */
export const GOOGLE_CLIENT_ID =
  '250296048583-uifl9o940mbcamc1idu8sag4hikb6un7.apps.googleusercontent.com';

/** For the recipient's tokenless fetch. Both this and the client id or neither
 *  (provider.ts), or uploads work and the link fails. */
export const GOOGLE_API_KEY = 'AIzaSyC8TAfzTKybC94aEikm4fsaR1qGvzdMYM4';

/** A "Desktop app" OAuth client for the system browser and loopback sign-in
 *  (desktop/google-oauth.mts); Google does not treat its secret as secret.
 *  Both or neither; empty keeps Drive out of the app. */
export const GOOGLE_DESKTOP_CLIENT_ID: string =
  '250296048583-gk3644k1gedkkoikkckcmjf9f1grblqq.apps.googleusercontent.com';
export const GOOGLE_DESKTOP_CLIENT_SECRET: string = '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';

/** Whether an Android client exists for com.valjdakosta.mbrd and the release
 *  key's SHA-1; Google finds it by signature. False keeps Drive out. */
export const GOOGLE_ANDROID_CLIENT: boolean = true;

/** Links made in the apps point here: app:// and https://app open nowhere else. */
export const SHARE_SITE = 'https://mbrd.app/';

/** The address before it. With MOVING on, a page there brings what its browser
 *  keeps over to SHARE_SITE and goes there (ui/moving.ts). Off until the domain
 *  is in its own Cloudflare account: research/mbrd-app-domain-2026-12-29.md. */
export const OLD_SITE = 'https://mbrd.valjdakosta.com/';
export const MOVING: boolean = false;
