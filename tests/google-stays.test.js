// How the Drive connection lasts (storage/cloud/google.ts): the apps renew a token
// with nobody asked, and the website names the account it had, so a reconnect is
// one press. Google, the shell and the popup are all faked.

import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { googleDrive } from '../web/assets/js/storage/cloud/google.ts';
import { setPlatform } from '../web/assets/js/platform/platform.ts';
import { renew } from '../desktop/google-oauth.mts';

const NAMES = ['fetch', 'localStorage', 'sessionStorage', 'window', 'document'];
const HOUR = 3600;
let saved;

function shelf() {
  const kept = new Map();
  return {
    kept,
    getItem: k => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: k => { kept.delete(k); },
  };
}

const put = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

beforeEach(() => {
  saved = NAMES.map(n => [n, Object.getOwnPropertyDescriptor(globalThis, n)]);
  put('localStorage', shelf());
  put('sessionStorage', shelf());
});

/** The token in hand is spent. */
const hoursPass = () => { const now = Date.now(); Date.now = () => now + 2 * HOUR * 1000; };

const realNow = Date.now;

afterEach(() => {
  Date.now = realNow;
  googleDrive.signOut();
  setPlatform(null);
  for (const [name, was] of saved) {
    if (was) Object.defineProperty(globalThis, name, was);
    else delete globalThis[name];
  }
});

/** A desktop shell whose answers are `grants`, one per request; an Error is thrown. */
function shell(grants) {
  const asked = [];
  const seen = { asked, forgot: 0 };
  setPlatform({ auth: {
    googleClient: 'desktop',
    google: async req => {
      asked.push(req);
      const next = grants.shift();
      if (next instanceof Error) throw next;
      return next;
    },
    forget: async () => { seen.forgot++; },
  } });
  put('fetch', async url => whose(url));
  return seen;
}

/** Drive's about.get, asked once for each token. */
const whose = (url, who = '111') => {
  assert.match(url, /\/drive\/v3\/about\?fields=user\(permissionId,emailAddress\)$/);
  return new Response(JSON.stringify({ user: { permissionId: who, emailAddress: 'someone@example.com' } }));
};

/** Drive's files.list, taking only the tokens in `good`. */
function drive(...good) {
  const used = [];
  put('fetch', async (url, init) => {
    const token = init.headers.Authorization.replace('Bearer ', '');
    if (url.includes('/about?') && good.includes(token)) return whose(url);
    if (!url.includes('/about?')) used.push(token);
    return new Response(JSON.stringify({ files: [] }), { status: good.includes(token) ? 200 : 401 });
  });
  return used;
}

test('an app renews a token that has run out, once, with nobody asked', async () => {
  const { asked } = shell([{ token: 'one', expiresIn: HOUR }, { token: 'two', expiresIn: HOUR }]);
  await googleDrive.signIn();
  hoursPass();
  assert.ok(googleDrive.signedIn(), 'still connected with the token spent');
  const used = drive('two');
  await Promise.all([googleDrive.store.list('a'), googleDrive.store.list('b')]);
  assert.deepEqual(used, ['two', 'two']);
  assert.deepEqual(asked.map(r => !!r.silent), [false, true]);
});

test('an app stays connected through a restart and a lost connection', async () => {
  shell([{ token: 'one', expiresIn: HOUR }, new Error('net::ERR_INTERNET_DISCONNECTED'), { token: 'two', expiresIn: HOUR }]);
  await googleDrive.signIn();
  hoursPass();
  put('sessionStorage', shelf());
  drive('two');
  await assert.rejects(googleDrive.store.list('a'), /DISCONNECTED/);
  assert.ok(googleDrive.signedIn(), 'no connection is not a log out');
  await googleDrive.store.list('a');
});

test('an app whose access was taken away says to connect again', async () => {
  shell([{ token: 'one', expiresIn: HOUR }, null]);
  await googleDrive.signIn();
  hoursPass();
  drive();
  await assert.rejects(googleDrive.store.list('a'), /signed out of Google Drive/);
  assert.equal(googleDrive.signedIn(), false);
  assert.equal(googleDrive.remembered(), false);
});

test('a token Google refuses early is replaced, and a second refusal is said', async () => {
  const { asked } = shell([
    { token: 'one', expiresIn: HOUR }, { token: 'two', expiresIn: HOUR }, { token: 'three', expiresIn: HOUR },
    { token: 'four', expiresIn: HOUR }, { token: 'five', expiresIn: HOUR }]);
  await googleDrive.signIn();
  const first = drive('two');
  await googleDrive.store.list('a');
  assert.deepEqual(first, ['one', 'two']);
  assert.equal(asked[1].stale, 'one');
  const second = drive();
  await assert.rejects(googleDrive.store.list('a'), /401/);
  assert.deepEqual(second, ['two']);
  assert.equal(asked.length, 4, 'a new token is asked whose it is, and not for ever');
});

test('logging out of an app forgets the sign-in on both sides', async () => {
  const seen = shell([{ token: 'one', expiresIn: HOUR }]);
  await googleDrive.signIn();
  googleDrive.signOut();
  assert.equal(googleDrive.signedIn(), false);
  assert.equal(seen.forgot, 1);
});

/** A browser whose sign-in popup comes back with `token` at once. */
function browser(token, expiresIn) {
  const opened = [];
  put('document', { baseURI: 'https://mbrd.test/' });
  put('window', { open: url => {
    const asked = new URL(url).searchParams;
    opened.push(asked);
    const hash = `#${new URLSearchParams({ state: asked.get('state'), access_token: token, expires_in: String(expiresIn) })}`;
    return { closed: false, close() {}, location: { href: 'https://mbrd.test/oauth.html' + hash, hash, search: '' } };
  } });
  put('fetch', async url => whose(url));
  return opened;
}

test('the website asks which account once, and names it from then on', async () => {
  setPlatform(null);
  const opened = browser('web', 120);
  await googleDrive.signIn();
  await new Promise(done => setTimeout(done, 20));
  assert.equal(opened[0].get('prompt'), 'select_account');
  assert.equal(opened[0].get('login_hint'), null);
  assert.ok(googleDrive.remembered());

  // The hour ends.
  const realNow = Date.now;
  Date.now = () => realNow() + 2 * HOUR * 1000;
  try {
    assert.equal(googleDrive.signedIn(), false, 'a browser cannot renew');
    await googleDrive.signIn();
    assert.equal(opened[1].get('login_hint'), 'someone@example.com');
    assert.equal(opened[1].get('prompt'), null);
  } finally {
    Date.now = realNow;
  }
  googleDrive.signOut();
  assert.equal(googleDrive.remembered(), false);
  assert.equal([...localStorage.kept.values()].join(''), '111', 'no address stays behind, only whose the kept boards are');
});

test('a tab lets go of its account once another tab has signed in to a different one', async () => {
  setPlatform(null);
  browser('web', HOUR);
  await googleDrive.signIn();
  assert.ok(googleDrive.signedIn());
  localStorage.setItem('mbrd.cloud.who', '222');
  assert.equal(googleDrive.signedIn(), false);
});

test('a sign-in that does not say whose Drive it is does not connect', async () => {
  shell([{ token: 'one', expiresIn: HOUR }]);
  put('fetch', async () => new Response('{"user":{}}'));
  await assert.rejects(googleDrive.signIn(), /whose it is/);
  assert.equal(googleDrive.signedIn(), false);
});

/** What the connection says from here on: true signed in, false ended by itself. */
function listen() {
  const news = [];
  googleDrive.onChange(on => news.push(on));
  return news;
}

test('an app says when its access was taken away, not when it is logged out', async () => {
  shell([{ token: 'one', expiresIn: HOUR }, null, { token: 'two', expiresIn: HOUR }]);
  const news = listen();
  await googleDrive.signIn();
  hoursPass();
  drive();
  await assert.rejects(googleDrive.store.list('a'));
  put('fetch', async url => whose(url));
  await googleDrive.signIn();
  assert.deepEqual(news, [true, false, true]);
  googleDrive.signOut();
  assert.deepEqual(news, [true, false, true]);
});

test('the website says when its hour ends, and when Google refuses the token', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  setPlatform(null);
  browser('web', HOUR);
  const news = listen();
  // The popup is looked at every quarter second, on the same mocked clock.
  const connect = () => { const done = googleDrive.signIn(); t.mock.timers.tick(250); return done; };
  await connect();
  t.mock.timers.tick(58 * 60_000);
  assert.deepEqual(news, [true], 'not before it ends');
  t.mock.timers.tick(2 * 60_000);
  assert.deepEqual(news, [true, false]);

  await connect();
  drive();
  await assert.rejects(googleDrive.store.list('a'));
  assert.deepEqual(news, [true, false, true, false]);
  t.mock.timers.tick(2 * HOUR * 1000);
  assert.equal(news.length, 4, 'said once');

  put('fetch', async url => whose(url));
  await connect();
  googleDrive.signOut();
  t.mock.timers.tick(2 * HOUR * 1000);
  assert.equal(news.length, 5, 'a log out by hand is not news');
});

test('the desktop turns a kept refresh token into a new one, and knows a dead one', async () => {
  const req = {
    clientId: '123-abc.apps.googleusercontent.com', clientSecret: 'GOCSPX-x', scope: 'https://www.googleapis.com/auth/drive.file',
  };
  const sent = [];
  const google = reply => async (url, init) => {
    sent.push([url, Object.fromEntries(new URLSearchParams(init.body))]);
    return { ok: true, status: 200, text: async () => JSON.stringify(reply) };
  };
  assert.deepEqual(await renew(req, 'lasting', google({ access_token: 'new', expires_in: 3599 })), { token: 'new', expiresIn: 3599 });
  assert.equal(sent[0][0], 'https://oauth2.googleapis.com/token');
  assert.equal(sent[0][1].grant_type, 'refresh_token');
  assert.equal(sent[0][1].refresh_token, 'lasting');
  assert.equal(await renew(req, 'dead', google({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' })), null);
  await assert.rejects(renew(req, 'lasting', google({ error: 'invalid_client' })), /invalid_client/, 'any other refusal is not a log out');
});
