// sw.js: its SHELL list matches the disk both ways (an omission boots wrong
// offline, a stale entry 404s on install), and its install, activate and fetch
// behaviour, run in a sandbox.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';

import { WEB, read, walk } from './helpers.js';

const sw = read(join(WEB, 'sw.js'));

/** SHELL's entries, read from the source: sw.js needs `self` to import. */
const shellUrls = (() => {
  const block = sw.match(/const SHELL = \[([\s\S]*?)\];/);
  assert.ok(block, 'could not find the SHELL array in sw.js');
  return [...block[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
})();

/** ...minus the bare navigation entry, which is not a file on disk. */
const shell = shellUrls.filter(p => p !== './');

test('SHELL lists every asset that ships', () => {
  // assets/js is not walked: the page loads the bundle, not the sources.
  const onDisk = [
    ...walk(join(WEB, 'assets', 'css'), ['.css']),
    ...walk(join(WEB, 'assets', 'fonts'), ['.woff2']),
  ];
  const listed = new Set(shell.map(p => p.replace(/^\.\//, '')));
  const missing = onDisk.filter(f => !listed.has(f));
  assert.deepEqual(missing, [], `not precached, so unavailable offline:\n  ${missing.join('\n  ')}`);

  // The media worker is fetched by URL, outside the bundle.
  assert.ok(listed.has('assets/app.js'),
    'the bundle is the app - without it an offline launch has no JavaScript at all');
  assert.ok(listed.has('assets/js/optimize/media-worker.js'),
    'the media worker is fetched by URL, so the bundle does not carry it');
});

test('SHELL carries no TypeScript source', () => {
  // No browser runs a .ts.
  const sources = shell.filter(p => p.endsWith('.ts'));
  assert.deepEqual(sources, [], `sources are not shipped assets:\n  ${sources.join('\n  ')}`);
});

test('SHELL has no entries pointing at files that are gone', () => {
  const stale = shell.filter(p => !existsSync(join(WEB, p.replace(/^\.\//, ''))));
  assert.deepEqual(stale, [], `listed in SHELL but not on disk:\n  ${stale.join('\n  ')}`);
});

// --- Install and activate, run on a fake Cache Storage ---
// activate deletes older caches, so a half-filled install would destroy the
// last complete shell.

/** sw.js in a sandbox with a fake cache storage. `fails` URLs answer badly. */
function runWorker({ fails = [], existing = [], seed = {},
  net = async () => ({ ok: true, type: 'basic', body: 'network', clone() { return { body: 'network' }; } }),
} = {}) {
  const fetch = async x => (fails.includes(x) ? { ok: false, status: 404 } : net(x));
  const store = new Map(existing.map(name => [name, new Map([['seed', 'seed']])]));
  // Preloaded caches, for the runtime-fetch tests.
  for (const [name, entries] of Object.entries(seed)) store.set(name, new Map(entries));
  const keyOf = x => (typeof x === 'string' ? x : x.url);
  const caches = {
    open: async name => {
      if (!store.has(name)) store.set(name, new Map());
      const entries = store.get(name);
      return {
        add: async url => {
          if (fails.includes(url)) throw new Error(`404 ${url}`);
          entries.set(url, 'response');
        },
        match: async x => entries.get(keyOf(x)),
        put: async (x, res) => { entries.set(keyOf(x), res); },
      };
    },
    keys: async () => [...store.keys()],
    delete: async name => store.delete(name),
    // Poisoned: the runtime path must not use the origin-wide match.
    match: async () => { throw new Error('runtime lookup must be scoped to the version cache'); },
  };

  const handlers = new Map();
  const self = {
    location: { hostname: 'mbrd.example', origin: 'https://mbrd.example', href: 'https://mbrd.example/sw.js' },
    addEventListener: (type, fn) => handlers.set(type, fn),
    skipWaiting: async () => { self.skipped = true; },
    clients: { claim: async () => {} },
    skipped: false,
  };

  const sandbox = { self, caches, console, URL, Response, TypeError, fetch };
  sandbox.addEventListener = self.addEventListener;
  vm.createContext(sandbox);
  vm.runInContext(sw, sandbox, { filename: 'sw.js' });

  /** Run one handler and await whatever it passed to waitUntil. */
  const fire = async type => {
    let waited = Promise.resolve();
    await handlers.get(type)({ waitUntil: p => { waited = p; } });
    return waited;
  };

  /** Fire the fetch handler for one request; return the response it answered. */
  const fireFetch = async request => {
    let response, waited = Promise.resolve();
    handlers.get('fetch')({
      request: { method: 'GET', ...request },
      respondWith: p => { response = p; },
      waitUntil: p => { waited = p; },
    });
    const res = await response;
    await waited;
    return res;
  };

  return { store, self, fire, fireFetch };
}

const CURRENT = (() => {
  const m = sw.match(/const VERSION = '([^']+)'/);
  assert.ok(m, 'could not find VERSION in sw.js');
  return m[1];
})();

test('the cache version stays inside this app\'s namespace', () => {
  // activate deletes by PREFIX, and save.bat rewrites VERSION by regex.
  const prefix = sw.match(/const PREFIX = '([^']+)'/);
  assert.ok(prefix, 'could not find PREFIX in sw.js');
  assert.ok(CURRENT.startsWith(prefix[1]), `${CURRENT} is outside the ${prefix[1]} namespace`);
});

test('save.bat can still find the version line to bump', () => {
  // If this stops matching, every release silently keeps serving the old shell.
  assert.match(sw, /const VERSION = 'mbrd-v\d+';/,
    "save.bat rewrites this exact line - see its sw.js replace");
});

test('a complete install fills the cache and takes over', async () => {
  const { store, self, fire } = runWorker();
  await fire('install');
  assert.equal(store.get(CURRENT).size, shellUrls.length);
  assert.equal(self.skipped, true, 'a good install should skipWaiting');
});

test('one failed shell entry fails the whole install', async () => {
  const { store, self, fire } = runWorker({ fails: ['./assets/app.js'] });
  await assert.rejects(fire('install'));
  assert.equal(store.has(CURRENT), false, 'a partial cache must not be left behind');
  assert.equal(self.skipped, false, 'a failed install must not take over');
});

/** As a browser does: activate only if install resolved. */
async function update(worker) {
  try { await worker.fire('install'); } catch { return false; }
  await worker.fire('activate');
  return true;
}

test('a failed install leaves the previous shell alone', async () => {
  // A per-entry install would let a bad response succeed.
  const worker = runWorker({ fails: ['./index.html'], existing: ['mbrd-v1'] });
  assert.equal(await update(worker), false, 'a shell entry that 404s must fail the install');
  assert.ok(worker.store.has('mbrd-v1'), 'the last known-good shell was destroyed');
});

test('an offline navigation gets a shell page that forgets its redirect', async () => {
  // The deploy 307s index.html to /, and a navigation refuses a redirected
  // response.
  let online = true;
  const worker = runWorker({
    net: async url => {
      if (!online) throw new TypeError('offline');
      return { ok: true, status: 200, statusText: 'OK', headers: { 'content-type': 'text/html' },
        type: 'basic', redirected: url === './index.html', body: `page ${url}` };
    },
  });
  await worker.fire('install');
  online = false;
  const res = await worker.fireFetch({ url: 'https://mbrd.example/', mode: 'navigate' });
  assert.equal(res.redirected, false, 'a redirected response cannot answer a navigation');
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'page ./index.html');
});

test('an online navigation to a shell page answers from this version, not the network', async () => {
  // Network first would put new markup over this cache's bundle.
  const worker = runWorker({
    net: async url => ({ ok: true, status: 200, type: 'basic', redirected: false, body: `net ${url}` }),
  });
  await worker.fire('install');
  for (const [path, page] of [['/', './index.html'], ['/index.html', './index.html'],
    ['/patch', './patch.html'], ['/privacy.html', './privacy.html']]) {
    const res = await worker.fireFetch({ url: `https://mbrd.example${path}`, mode: 'navigate' });
    assert.equal(res.body, `net ${page}`, `${path} must be the precached ${page}`);
  }
});

test('a navigation to any other path still goes to the network first', async () => {
  // oauth.html is the sign-in popup and must not get the app.
  let online = true;
  const worker = runWorker({
    net: async url => {
      if (!online) throw new TypeError('offline');
      return { ok: true, status: 200, type: 'basic', redirected: false, body: `net ${typeof url === 'string' ? url : url.url}` };
    },
  });
  await worker.fire('install');
  const oauth = await worker.fireFetch({ url: 'https://mbrd.example/oauth.html', mode: 'navigate' });
  assert.equal(oauth.body, 'net https://mbrd.example/oauth.html');
  online = false;
  const missing = await worker.fireFetch({ url: 'https://mbrd.example/nowhere', mode: 'navigate' });
  assert.equal(missing.body, 'net ./index.html', 'offline, a missing path is the app');
});

test('a complete update does replace the previous shell', async () => {
  // So the test above cannot be satisfied by a worker that never cleans up.
  const worker = runWorker({ existing: ['mbrd-v1'] });
  assert.equal(await update(worker), true);
  assert.deepEqual([...worker.store.keys()], [CURRENT]);
});

test('activate clears older shells but nothing outside this app', async () => {
  // Cache Storage is origin-wide.
  const { store, fire } = runWorker({ existing: ['mbrd-v1', 'mbrd-v2', 'someone-else-v3'] });
  await fire('activate');
  assert.deepEqual([...store.keys()].sort(), ['someone-else-v3']);
});

// --- Runtime fetch, scoped to this version's cache ---
// A global caches.match() could answer from another app or an older shell.

test('a runtime hit comes from this version cache, not an unrelated one', async () => {
  const url = 'https://mbrd.example/assets/js/app.js';
  const { fireFetch } = runWorker({
    seed: {
      [CURRENT]: [[url, { ok: true, type: 'basic', body: 'ours' }]],
      'someone-else-v9': [[url, { body: 'theirs' }]],
    },
  });
  const res = await fireFetch({ url });
  assert.equal(res.body, 'ours', 'answered from the wrong cache');
});

test('a runtime miss goes to the network and is cached under this version only', async () => {
  const url = 'https://mbrd.example/assets/js/new.js';
  const { store, fireFetch } = runWorker({
    seed: { 'someone-else-v9': [[url, { body: 'stale' }]] },
  });
  const res = await fireFetch({ url });
  assert.equal(res.body, 'network', 'a miss must not answer from an unrelated cache');
  assert.equal(store.get(CURRENT).get(url).body, 'network', 'the put must land in the version cache');
  assert.equal(store.get('someone-else-v9').get(url).body, 'stale', 'the other cache is left untouched');
});

test('the side pictures outlive a version, each at its own address', async () => {
  const at = 'https://mbrd.example/assets/img/wallpaper/pink-1-0.avif';
  const { store, fire, fireFetch } = runWorker({
    seed: { 'mbrd-v1': [], 'mbrd-pictures': [[`${at}?old`, { body: 'old' }]] },
  });
  await fire('activate');
  assert.deepEqual([...store.keys()], ['mbrd-pictures'], 'the old version goes and the pictures stay');
  assert.equal((await fireFetch({ url: `${at}?old` })).body, 'old');
  assert.equal((await fireFetch({ url: `${at}?new` })).body, 'network', 'another hash is another picture');
  assert.ok(store.get('mbrd-pictures').has(`${at}?new`));
});

test('the service worker still recognises a LAN dev host', () => {
  // Without it a service worker starts caching the dev server.
  const pattern = /\^\(10\\\.\|192\\\.168\\\.\|172\\\.\(1\[6-9\]\|2\\d\|3\[01\]\)\\\.\|169\\\.254\\\.\)/;
  assert.match(sw, pattern, 'sw.js lost its LAN-host test');
});
