// Google Drive share provider. Uploads to the sender's own Drive, marks files
// public, and fetches shared files anonymously with an API key.
// Scope is drive.file only — sees nothing the app did not create. Resumable
// upload because boards exceed the 5 MB simple-upload limit.
// Identifiers live in config.ts; an unconfigured checkout has no Share link.

import {
  GOOGLE_API_KEY, GOOGLE_CLIENT_ID, GOOGLE_DESKTOP_CLIENT_ID, GOOGLE_DESKTOP_CLIENT_SECRET,
} from './config.ts';
import { googleSignInHere } from './provider.ts';
import { platform } from '../../platform/platform.ts';
import { readPref, removePref, writePref } from '../../prefs.ts';
import {
  EXPIRY_MARGIN_MS, fragmentViaPopup, nonce, recallGrant, redirectUri, rememberGrant, usable,
} from './oauth.ts';

import { APP_FOLDER, cloudAccount, noteAccount } from './sync.ts';

import type { CloudFile, ShareProgress, ShareProvider } from './provider.ts';
import type { TokenGrant } from './oauth.ts';
import type { GoogleSignIn } from '../../platform/platform.ts';

// ---------------------------------------------------------------------------
// The three addresses
// ---------------------------------------------------------------------------

/** Navigated to, never fetched — not in connect-src, listed in NOT_FETCHED. */
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';

/** Every request this module actually makes. One host, in connect-src. */
const API = 'https://www.googleapis.com';

/** Files this app created, and not one byte more. See the header. */
const SCOPE = 'https://www.googleapis.com/auth/drive.file';

// ---------------------------------------------------------------------------
// The token, held in memory, with a copy in sessionStorage (oauth.ts)
// ---------------------------------------------------------------------------

let grant: TokenGrant | null = null;

/** The account this device connected, kept after its token ends. On the web its
 *  address, for signIn() to name to Google ('' when Drive did not say). In the
 *  apps only the mark that the shell can renew. */
const ACCOUNT_KEY = 'mbrd.cloud.gdrive.account';

const remembered = () => readPref(ACCOUNT_KEY) !== null;

/** The apps' shells renew a token with nobody asked; a browser cannot. */
const inApp = () => platform.auth.googleClient !== 'web';

/** Lazy recall — no browser global at import time (tests/imports.test.js). */
function held(): TokenGrant | null {
  if (!usable(grant)) {
    grant = recallGrant('gdrive');
    if (grant) watchEnd(grant);
  }
  // Another tab signed in to another account, and the sync rows read are now that one's.
  if (grant?.who && cloudAccount() && grant.who !== cloudAccount()) dropGrant();
  return grant;
}

let changed: (connected: boolean) => void = () => {};

let ending = 0;

/** A browser's token ends with nothing to renew it, so that is said as it
 *  happens. The second is for a timer that fires early. */
function watchEnd({ expiresAt }: TokenGrant): void {
  clearTimeout(ending);
  if (inApp()) return;
  ending = setTimeout(() => { if (!held()) changed(false); }, expiresAt - EXPIRY_MARGIN_MS - Date.now() + 1000);
}

/** 8 MB chunks (must be 256 KB multiple). Big enough to minimize round trips, small enough for visible progress. */
const CHUNK = 8 * 1024 * 1024;

/** Extract the message from a Google error response — a bare 403 hides three different problems. */
async function failure(res: Response, what: string): Promise<Error> {
  let detail = `${res.status} ${res.statusText}`.trim();
  try {
    const text = await res.text();
    // SAFETY: typeof and ?. guard every read below. A null or non-JSON body throws into
    // the catch, which keeps the status text.
    const body = JSON.parse(text) as { error?: { message?: string } | string };
    const message = typeof body.error === 'string' ? body.error : body.error?.message;
    if (message) detail = message;
  } catch {
    // Non-JSON body — status text is still the truth.
  }
  return new Error(`${what}: ${detail}`);
}

/** Whether this build can offer Drive at all. Both halves or neither. */
function configured(): boolean {
  return !!GOOGLE_CLIENT_ID && !!GOOGLE_API_KEY;
}

/** Configured, and a client of the kind this shell signs in with. */
function canSignIn(): boolean {
  return configured() && googleSignInHere();
}

/** The apps' sign-in: the shell asks Google, and the page gets the token. */
async function signInThroughShell(how: Pick<GoogleSignIn, 'silent' | 'stale'> = {}): Promise<void> {
  const got = await platform.auth.google({
    clientId: GOOGLE_DESKTOP_CLIENT_ID,
    clientSecret: GOOGLE_DESKTOP_CLIENT_SECRET,
    scope: SCOPE,
    ...how,
  });
  // Logged out while Google was answering.
  if (how.silent && !remembered()) return;
  // Google no longer knows the sign-in, so somebody has to connect again.
  if (how.silent && !got) { removePref(ACCOUNT_KEY); changed(false); return; }
  if (!got || typeof got.token !== 'string' || !got.token || !Number.isFinite(got.expiresIn) || got.expiresIn <= 0) {
    throw new Error('Google did not return a usable token');
  }
  grant = { token: got.token, expiresAt: Date.now() + got.expiresIn * 1000 };
  rememberGrant('gdrive', grant);
  if (how.silent) return;
  await learnOrDrop();
  writePref(ACCOUNT_KEY, 'app');
  changed(true);
}

let renewing: Promise<void> | null = null;

/** The apps: a new token with nobody asked. One at a time, shared by every
 *  request waiting. No connection throws, and the account stays connected. */
function renew(stale?: string): Promise<void> {
  renewing ??= signInThroughShell({ silent: true, stale }).finally(() => { renewing = null; });
  return renewing;
}

function signedIn(): boolean {
  return !!held() || (inApp() && remembered());
}

let learning = false;

/** Whose Drive the token opens: the id the sync rows go by (noteAccount()), and
 *  on the web the address for the next sign-in to name. */
async function learnAccount(): Promise<void> {
  learning = true;
  try {
    const res = await asUser(`${API}/drive/v3/about?fields=user(permissionId,emailAddress)`);
    if (!res.ok) throw await failure(res, 'Google Drive would not say whose it is');
    // SAFETY: Drive's documented about.get reply, trimmed by `fields`; each step is checked.
    const { user } = await res.json() as { user?: { permissionId?: unknown, emailAddress?: unknown } };
    const who = user?.permissionId;
    if (typeof who !== 'string' || !/^\w+$/.test(who)) throw new Error('Google Drive did not say whose it is');
    await noteAccount(who, async () => new Set((await list(await folder(APP_FOLDER, null))).map(f => f.id)));
    if (grant) rememberGrant('gdrive', grant = { ...grant, who });
    if (!inApp()) writePref(ACCOUNT_KEY, typeof user?.emailAddress === 'string' ? user.emailAddress : '');
  } finally {
    learning = false;
  }
}

/** A sign-in that cannot say whose it is would read another account's rows. */
async function learnOrDrop(): Promise<void> {
  try { await learnAccount(); } catch (err) { dropGrant(); throw err; }
}

/** Open sign-in popup. Must be from a live gesture. State nonce verified on return. */
async function signIn(): Promise<void> {
  if (!canSignIn()) throw new Error('this build has no Google application configured');
  if (held()) return;
  if (inApp()) return signInThroughShell();

  const state = nonce();
  const account = readPref(ACCOUNT_KEY);
  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: 'token',
    scope: SCOPE,
    state,
    include_granted_scopes: 'true',
  });
  // A known account comes straight back, with nothing to press. Without either
  // of these, multi-account users get the wrong Drive silently.
  if (account) params.set('login_hint', account);
  else params.set('prompt', 'select_account');

  const back = await fragmentViaPopup(`${AUTH_URL}?${params}`, 'mbrd-google-signin');

  const error = back.get('error');
  if (error) {
    throw new Error(error === 'access_denied'
      ? 'Google Drive access was not granted'
      : `Google refused the sign-in: ${error}`);
  }
  if (back.get('state') !== state) {
    throw new Error('the sign-in answered a different request - try again');
  }
  const token = back.get('access_token');
  const seconds = Number(back.get('expires_in'));
  if (!token || !Number.isFinite(seconds) || seconds <= 0) {
    throw new Error('Google did not return a usable token');
  }
  grant = { token, expiresAt: Date.now() + seconds * 1000 };
  // sessionStorage — survives reload, dies with the tab.
  rememberGrant('gdrive', grant);
  watchEnd(grant);
  await learnOrDrop();
  changed(true);
}

function dropGrant(): void {
  clearTimeout(ending);
  grant = null;
  rememberGrant('gdrive', null);
}

/** Forget the account, its token and its resumable sessions. */
function signOut(): void {
  dropGrant();
  removePref(ACCOUNT_KEY);
  sessions.clear();
  void platform.auth.forget().catch(err => console.warn('[mbrd] the shell kept the Google sign-in:', err));
}

/** A live token, renewed in the apps, or a throw that says to sign in rather
 *  than a 401 later. */
async function token(): Promise<string> {
  if (!held() && inApp() && remembered()) await renew();
  // A renewed token, or one from before the account was asked for.
  if (held() && !held()?.who && !learning) await learnAccount();
  const live = held();
  if (!live) throw new Error('mbrd is signed out of Google Drive. Connect it again');
  return live.token;
}

/** A request as the person signed in. A token Google refuses early (401) is
 *  dropped, and the apps try once more with a new one. */
async function asUser(url: string, init: { method?: string, headers?: Record<string, string>, body?: string } = {}): Promise<Response> {
  const send = (bearer: string) => fetch(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${bearer}` } });
  const used = await token();
  const res = await send(used);
  if (res.status !== 401) return res;
  // Unless another request has brought a new one meanwhile.
  if (held()?.token === used) {
    dropGrant();
    if (inApp() && remembered()) await renew(used);
    else changed(false);
  }
  return held() ? send(await token()) : res;
}

/** Start a resumable session. Location header readable only because Google exposes it. */
async function beginUpload(
  blob: Blob, name: string,
  { parent = null, replacing = null }: { parent?: string | null, replacing?: string | null } = {},
): Promise<string> {
  const type = blob.type || 'application/octet-stream';
  // PATCH = replace existing; POST = create new. `parents` only on create.
  const where = replacing
    ? `${API}/upload/drive/v3/files/${encodeURIComponent(replacing)}?uploadType=resumable&fields=id`
    : `${API}/upload/drive/v3/files?uploadType=resumable&fields=id`;
  const meta: Record<string, unknown> = { name, mimeType: type };
  if (!replacing && parent) meta.parents = [parent];
  const res = await asUser(where, {
    method: replacing ? 'PATCH' : 'POST',
    headers: {
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': type,
      'X-Upload-Content-Length': String(blob.size),
    },
    body: JSON.stringify(meta),
  });
  if (!res.ok) throw await failure(res, 'Google Drive would not start the upload');
  const uri = res.headers.get('location');
  if (!uri) throw new Error('Google Drive started an upload with nowhere to put it');
  return uri;
}

/** The file id out of the reply to an upload's last byte. */
async function finished(res: Response): Promise<string> {
  // SAFETY: Drive's documented upload reply to fields=id; a missing id throws below.
  const done = await res.json() as { id?: string };
  if (!done.id) throw new Error('the upload finished without naming a file');
  return done.id;
}

/** How many bytes a session holds, from a 308's Range header, or null if it names none. */
function landed(res: Response): number | null {
  const end = /bytes=0-(\d+)/.exec(res.headers.get('range') || '');
  return end ? Number(end[1]) + 1 : null;
}

/**
 * How often an upload may fail in a row before it gives up, and the first wait
 * between tries, doubled each time: 0.5 s up to 8 s, half a minute in all. A
 * dropped Wi-Fi comes back inside that more often than not.
 */
const RETRIES = 5;
const RETRY_MS = 500;

/** The statuses Drive documents as "try again": a timeout, a rate limit, a server fault. */
const TRANSIENT = new Set([408, 429, 500, 502, 503, 504]);

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/**
 * After a drop or a server fault: wait, then ask the session how far it got.
 * Offline again counts one more try. A session Drive has let go throws, since
 * nothing but a fresh upload can follow it.
 */
async function recover(uri: string, size: number, fail: () => number): Promise<{ sent: number } | { id: string }> {
  for (;;) {
    const tries = fail();
    if (tries > RETRIES) throw new Error('the connection dropped and did not come back');
    await pause(RETRY_MS * 2 ** (tries - 1));
    let state: SessionState;
    try {
      state = await sessionProgress(uri, size);
    } catch {
      continue;
    }
    if (!state) throw new Error('Google Drive let the upload go - start it again');
    return state;
  }
}

/** Send in chunks; 308 means keep going. A dropped connection or server fault
 *  asks the session how far it got and resumes. */
async function sendChunks(
  uri: string, blob: Blob, onProgress: ShareProgress, from = 0,
): Promise<string> {
  let sent = from;
  // Empty blob needs special handling — one PUT with unsatisfied range.
  if (blob.size === 0) {
    const res = await fetch(uri, { method: 'PUT', headers: { 'Content-Range': 'bytes */0' } });
    if (!res.ok) throw await failure(res, 'the upload failed');
    onProgress(0, 0);
    return finished(res);
  }
  // Failures in a row; a chunk that lands starts the count again.
  let tries = 0;
  while (sent < blob.size) {
    const end = Math.min(sent + CHUNK, blob.size);
    let res: Response | null = null;
    try {
      res = await fetch(uri, {
        method: 'PUT',
        headers: {
          'Content-Range': `bytes ${sent}-${end - 1}/${blob.size}`,
        },
        body: blob.slice(sent, end),
      });
    } catch {
      // No answer at all: the connection dropped. Recovered below.
    }
    if (res?.status === 308) {
      sent = landed(res) ?? end;
      tries = 0;
      onProgress(sent, blob.size);
      continue;
    }
    if (res?.ok) {
      onProgress(blob.size, blob.size);
      return finished(res);
    }
    if (res && !TRANSIENT.has(res.status)) throw await failure(res, 'the upload failed');
    const state = await recover(uri, blob.size, () => ++tries);
    if ('id' in state) {
      onProgress(blob.size, blob.size);
      return state.id;
    }
    sent = state.sent;
    onProgress(sent, blob.size);
  }
  throw new Error('the upload ended without finishing');
}

/** Finish an earlier session, or null. `blob` must be the very one it began
 *  with: equal size is not equal bytes. */
async function resume(uri: string, blob: Blob, onProgress: ShareProgress): Promise<string | null> {
  const state = await sessionProgress(uri, blob.size).catch(() => null);
  if (!state) return null;
  if ('id' in state) return state.id;
  onProgress(state.sent, blob.size);
  return sendChunks(uri, blob, onProgress, state.sent);
}

/** Let anyone with the link read it. Without this the link is a sign-in wall. */
async function publish(id: string): Promise<void> {
  const res = await asUser(`${API}/drive/v3/files/${encodeURIComponent(id)}/permissions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role: 'reader', type: 'anyone' }),
  });
  // Workspace accounts can forbid public sharing — upload succeeded but link fails.
  if (!res.ok) {
    throw await failure(res, 'the board uploaded, but Google would not make it shareable '
      + '(a work or school account often forbids this)');
  }
}

/** A share's session by its Blob, so a retry resumes. `id` is set once all
 *  bytes are up, so a refused publish retries alone. */
const shares = new WeakMap<Blob, { uri: string | null, id: string | null }>();

async function upload(blob: Blob, name: string, onProgress: ShareProgress): Promise<string> {
  const open = shares.get(blob) ?? { uri: null, id: null };
  shares.set(blob, open);
  if (!open.id && open.uri) open.id = await resume(open.uri, blob, onProgress);
  if (!open.id) {
    open.uri = await beginUpload(blob, name);
    open.id = await sendChunks(open.uri, blob, onProgress);
  }
  await publish(open.id);
  shares.delete(blob);
  return open.id;
}

/** Fetch a public file anonymously via API key. No drive.google.com fallback (no CORS, interstitial). */
async function download(id: string): Promise<Blob> {
  if (!GOOGLE_API_KEY) throw new Error('this build cannot open Google Drive links');
  const res = await fetch(
    `${API}/drive/v3/files/${encodeURIComponent(id)}?alt=media&key=${encodeURIComponent(GOOGLE_API_KEY)}`);
  if (!res.ok) {
    throw await failure(res, 'the shared board could not be fetched '
      + '(the link may have been revoked, or the file deleted)');
  }
  return res.blob();
}

// ---------------------------------------------------------------------------
// The store for syncing. drive.file means files.list sees only this app's files.
// ---------------------------------------------------------------------------

const FOLDER_MIME = 'application/vnd.google-apps.folder';

/** Escape a value for Drive's q-string language (no parameter binding). */
const quoted = (value: string) => `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

/**
 * A whole listing, with the three fields most callers read. Paged: a board
 * folder past 1000 files would otherwise lose board.json off page one.
 */
const query = (q: string) => listing<CloudFile>(q, 'id,name,modifiedTime');

async function listing<T>(q: string, fields: string): Promise<T[]> {
  const out: T[] = [];
  let page: string | undefined;
  do {
    const params = new URLSearchParams({
      q,
      fields: `nextPageToken, files(${fields})`,
      pageSize: '1000',
      spaces: 'drive',
    });
    if (page) params.set('pageToken', page);
    const res = await asUser(`${API}/drive/v3/files?${params}`);
    if (!res.ok) throw await failure(res, 'Google Drive would not list your files');
    // SAFETY: Drive's documented files.list shape, trimmed by `fields`. Both keys are optional:
    // `files` defaults to [] and a missing token ends the loop.
    const body = await res.json() as { files?: T[], nextPageToken?: string };
    out.push(...(body.files ?? []));
    page = body.nextPageToken;
  } while (page);
  return out;
}

/**
 * Find or create a folder. Not atomic (Drive allows duplicates) — two tabs
 * racing can create two folders; the next sync picks whichever query returns
 * first. Cost is a stray folder, not lost work.
 */
async function folder(name: string, parent: string | null): Promise<string> {
  const within = parent ? ` and ${quoted(parent)} in parents` : '';
  const found = await query(
    `name = ${quoted(name)} and mimeType = ${quoted(FOLDER_MIME)} and trashed = false${within}`);
  if (found[0]) return found[0].id;

  const meta: Record<string, unknown> = { name, mimeType: FOLDER_MIME };
  if (parent) meta.parents = [parent];
  const res = await asUser(`${API}/drive/v3/files?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(meta),
  });
  if (!res.ok) throw await failure(res, `Google Drive would not create the ${name} folder`);
  // SAFETY: Drive's documented files.create reply to fields=id; a missing id throws below.
  const made = await res.json() as { id?: string };
  if (!made.id) throw new Error('Google Drive made a folder without naming it');
  return made.id;
}

const list = (folderId: string, trashed = false) =>
  query(`${quoted(folderId)} in parents and trashed = ${trashed}`);

async function copy(id: string, folderId: string, name: string): Promise<void> {
  const res = await asUser(`${API}/drive/v3/files/${encodeURIComponent(id)}/copy?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, parents: [folderId], modifiedTime: new Date().toISOString() }),
  });
  if (!res.ok) throw await failure(res, 'Google Drive would not copy a file');
}

async function find(names: readonly string[]): Promise<(CloudFile & { folder: string })[]> {
  const files = await listing<CloudFile & { parents?: string[] }>(
    `(${names.map(name => `name = ${quoted(name)}`).join(' or ')}) and trashed = false`,
    'id,name,modifiedTime,parents');
  return files.map(({ parents, ...file }) => ({ ...file, folder: parents?.[0] ?? '' }));
}

/** Shared links: upload() names no parent, so they sit at the top of My Drive
 *  beside the mbrd folder. Read from Drive, so other machines' show too. */
async function shared(): Promise<CloudFile[]> {
  const files = await query(`'root' in parents and trashed = false and mimeType != ${quoted(FOLDER_MIME)}`);
  // ISO 8601 on one clock sorts as text.
  return files.sort((a, b) => b.modifiedTime.localeCompare(a.modifiedTime));
}

// ---------------------------------------------------------------------------
// Purge: trashed (30-day recovery), not deleted. Children of a trashed folder
// are skipped, since trashing it is recursive.
// ---------------------------------------------------------------------------

/** One file, with the one extra field the walk below needs. */
interface OwnedFile {
  id: string;
  parents?: string[];
}

/** Everything this application created and has not already thrown away. */
const owned = () => listing<OwnedFile>('trashed = false', 'id,parents');

/** Undo publish(). A trashed file is still served to anyone with its link. */
async function unpublish(id: string): Promise<void> {
  const res = await asUser(`${API}/drive/v3/files/${encodeURIComponent(id)}/permissions/anyoneWithLink`, {
    method: 'DELETE',
  });
  // 404: it was never public.
  if (!res.ok && res.status !== 404) throw await failure(res, 'Google Drive would not stop sharing a file');
}

/** Move one file to the person's Drive trash. See the note above on why not delete.
 *  Unpublished first, so a failure leaves it listed and it can be tried again. */
async function trash(id: string): Promise<void> {
  await unpublish(id);
  const res = await asUser(`${API}/drive/v3/files/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ trashed: true }),
  });
  if (!res.ok) throw await failure(res, 'Google Drive would not remove a file');
}

async function purge(onProgress: ShareProgress): Promise<number> {
  const all = await owned();
  const ids = new Set(all.map(f => f.id));
  const roots = all.filter(f => !(f.parents || []).some(p => ids.has(p)));

  let done = 0;
  onProgress(0, roots.length);
  for (const file of roots) {
    await trash(file.id);
    onProgress(++done, roots.length);
  }
  // Count is roots, not files — one root can be a folder of hundreds.
  return roots.length;
}

// Resumable sessions, in memory only. The Blob is compared so a new board.json
// never resumes old bytes.
const sessions = new Map<string, { uri: string, blob: Blob }>();

const sessionKey = (folderId: string, name: string) => `${folderId}/${name}`;

/**
 * Query a resumable session: 308 = alive (Range says how far), 200/201 = already
 * finished, a TRANSIENT status throws, else dead. Range header readable only
 * because Drive exposes it.
 */
type SessionState =
  /** Alive, and this many bytes have landed. */
  | { sent: number }
  /** It actually finished and we never saw the answer. Here is the file. */
  | { id: string }
  /** Gone. Open a new one. */
  | null;

async function sessionProgress(uri: string, size: number): Promise<SessionState> {
  const res = await fetch(uri, {
    method: 'PUT', headers: { 'Content-Range': `bytes */${size}` },
  });
  // No Range at all: the session is alive and holds nothing yet.
  if (res.status === 308) return { sent: landed(res) ?? 0 };
  // "Try again", not "gone": a throw is one more try in recover(), where null ends the upload.
  if (TRANSIENT.has(res.status)) throw await failure(res, 'Google Drive could not say how far the upload got');
  if (res.ok) {
    // Upload already completed — last chunk's response was lost. Read id here
    // to avoid creating a duplicate file.
    // SAFETY: Drive's documented upload reply; a missing id falls through to null (a fresh upload).
    const done = await res.json() as { id?: string };
    if (done.id) return { id: done.id };
  }
  return null;
}

/** Write a file, resuming any cut-off session. Session kept until success so failures can retry. */
async function put(
  folderId: string, name: string, blob: Blob, replacing: string | null,
): Promise<string> {
  const key = sessionKey(folderId, name);
  const open = sessions.get(key);
  // A throw in here keeps the session in the map, and the next push resumes it.
  const resumed = open?.blob === blob ? await resume(open.uri, blob, () => {}) : null;
  if (resumed) {
    sessions.delete(key);
    return resumed;
  }

  const uri = await beginUpload(blob, name, { parent: folderId, replacing });
  sessions.set(key, { uri, blob });
  const id = await sendChunks(uri, blob, () => {});
  sessions.delete(key);
  return id;
}

/** Authenticated fetch — the owner reading their own storage (synced boards are not public). */
async function fetchFile(id: string): Promise<Blob> {
  const res = await asUser(`${API}/drive/v3/files/${encodeURIComponent(id)}?alt=media`);
  if (!res.ok) throw await failure(res, 'Google Drive would not hand back a file');
  return res.blob();
}

export const googleDrive: ShareProvider = {
  id: 'gdrive',
  label: 'Google Drive',
  configured,
  canSignIn,
  signedIn,
  remembered,
  onChange: fn => { changed = fn; },
  signIn,
  signOut,
  upload,
  download,
  store: { folder, list, find, put, copy, fetch: fetchFile, trash, shared, purge },
};
