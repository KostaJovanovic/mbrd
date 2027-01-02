/* mbrd - service worker
   Precaches the shell so the board works offline. Boards live in IndexedDB
   and .mbrd files; the SW never touches user data. */

// Namespaced: activate only deletes its own PREFIX caches.
// VERSION is literal because save.bat bumps it by regex.
const VERSION = 'mbrd-v1176';
const PREFIX = 'mbrd-';
// The side pictures, kept from one version to the next: megabytes that a deploy
// does not change, each at an address with its hash in it (ui/wallpaper-pieces.ts).
const PICTURES = 'mbrd-pictures';

// Local dev: pass-through so a refresh always shows the latest edit. 169.254 is
// link-local, where a dev server bound to a direct cable or an unconfigured
// adapter answers; cached there, every stylesheet stayed at the last VERSION.
const HOST = self.location.hostname;
const DEV = HOST === 'localhost' || HOST === '127.0.0.1' || HOST === '0.0.0.0' ||
  /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.)/.test(HOST);

const SHELL = [
  './',
  './index.html',
  // By filename, not address: the navigate handler maps /patch to this entry.
  './patch.html',
  // The site pages, precached so they work offline.
  './privacy.html',
  './manifest.json',
  // Stylesheets: begin. Written by tools/gen-shell.mjs from the links in
  // index.html, in cascade order, so edit those and not these.
  './assets/css/fonts.css',
  './assets/css/tokens.css',
  './assets/css/base.css',
  './assets/css/wallpaper.css',
  './assets/css/canvas.css',
  './assets/css/items.css',
  './assets/css/ghosts.css',
  './assets/css/fences.css',
  './assets/css/media.css',
  './assets/css/cards.css',
  './assets/css/item-chrome.css',
  './assets/css/sidebar.css',
  './assets/css/chrome.css',
  './assets/css/drawer.css',
  './assets/css/menu.css',
  './assets/css/library.css',
  './assets/css/status.css',
  './assets/css/dialog.css',
  './assets/css/viewer.css',
  './assets/css/tv.css',
  './assets/css/editor.css',
  './assets/css/color-picker.css',
  './assets/css/sticker-pad.css',
  './assets/css/mobile.css',
  './assets/css/timeline.css',
  './assets/css/clean.css',
  './assets/css/live.css',
  './assets/css/talk.css',
  './assets/css/landscape.css',
  './assets/css/quality.css',
  // Stylesheets: end.
  // Document-page sheets (not in the cascade above).
  './assets/css/patch.css',
  './assets/patch.js',
  // Chrome sprite (buttons, menus). Stickers are a separate sprite.
  './assets/icons.svg',
  './assets/stickers.svg',
  // Licence notices for vendored assets (MIT, OFL, LGPL).
  // (No apostrophes anywhere in this array, comments included.
  // tests/sw.test.js reads SHELL by pulling out single-quoted runs.)
  './assets/phosphor-LICENSE.txt',
  './assets/cuelume-LICENSE.txt',
  // Notice only; the 7 MB wasm binary is not precached.
  './assets/vendor/occt/LICENSE.txt',
  './assets/fonts/geist-OFL.txt',
  './assets/fonts/vollkorn-OFL.txt',
  './assets/fonts/source-serif-4-OFL.txt',
  './assets/fonts/fraunces-OFL.txt',
  './assets/fonts/playfair-OFL.txt',
  './assets/fonts/lora-OFL.txt',
  './assets/fonts/piazzolla-OFL.txt',
  // The default app icon. The others are fetched when Settings shows them.
  './assets/img/favicon.ico',
  './assets/img/icon-192.png',
  './assets/img/icon-512.png',
  './assets/img/icon-maskable-192.png',
  './assets/img/icon-maskable-512.png',
  // The word on the boot cover (base.css), which is up before anything else.
  './assets/img/splash-light.webp',
  './assets/img/splash-dark.webp',
  // Textures: without these the board loses its paper grain offline.
  './assets/img/paper-grain.webp',
  // Committed bitmaps, not fetched at runtime.
  './assets/img/credit-valjdakosta.webp',
  './assets/img/credit-omarzunic.webp',
  // The bundle. No 404.html: it is a byte copy of index.html above.
  './assets/app.js',
  // Outside the bundle: fetched by URL at runtime (see optimize/media.ts).
  './assets/js/optimize/media-worker.js',
  // All font files; tests/sw.test.js asserts this list against the directory.
  './assets/fonts/vollkorn-latin.woff2',
  './assets/fonts/vollkorn-latin-ext.woff2',
  './assets/fonts/vollkorn-latin-italic.woff2',
  './assets/fonts/vollkorn-latin-ext-italic.woff2',
  './assets/fonts/source-serif-4-latin.woff2',
  './assets/fonts/source-serif-4-latin-ext.woff2',
  './assets/fonts/source-serif-4-latin-italic.woff2',
  './assets/fonts/source-serif-4-latin-ext-italic.woff2',
  './assets/fonts/playfair-latin.woff2',
  './assets/fonts/playfair-latin-ext.woff2',
  './assets/fonts/playfair-latin-italic.woff2',
  './assets/fonts/playfair-latin-ext-italic.woff2',
  './assets/fonts/fraunces-latin.woff2',
  './assets/fonts/fraunces-latin-ext.woff2',
  './assets/fonts/fraunces-latin-italic.woff2',
  './assets/fonts/fraunces-latin-ext-italic.woff2',
  './assets/fonts/geist-latin.woff2',
  './assets/fonts/geist-latin-ext.woff2',
  './assets/fonts/geist-mono-latin.woff2',
  './assets/fonts/ibm-plex-sans-latin.woff2',
  './assets/fonts/ibm-plex-sans-latin-ext.woff2',
  './assets/fonts/ibm-plex-sans-latin-italic.woff2',
  './assets/fonts/ibm-plex-sans-latin-ext-italic.woff2',
  './assets/fonts/unbounded-latin.woff2',
  './assets/fonts/unbounded-latin-ext.woff2',
  './assets/fonts/overused-grotesk-latin.woff2',
  './assets/fonts/overused-grotesk-latin-ext.woff2',
  // Cyrillic, about 500KB together: precached, or a board in Serbian offline
  // falls back to a system face.
  './assets/fonts/vollkorn-cyrillic.woff2',
  './assets/fonts/vollkorn-cyrillic-italic.woff2',
  './assets/fonts/source-serif-4-cyrillic.woff2',
  './assets/fonts/source-serif-4-cyrillic-italic.woff2',
  './assets/fonts/lora-cyrillic.woff2',
  './assets/fonts/lora-cyrillic-italic.woff2',
  './assets/fonts/piazzolla-cyrillic.woff2',
  './assets/fonts/piazzolla-cyrillic-italic.woff2',
  './assets/fonts/geist-cyrillic.woff2',
  './assets/fonts/geist-mono-cyrillic.woff2',
  './assets/fonts/ibm-plex-sans-cyrillic.woff2',
  './assets/fonts/ibm-plex-sans-cyrillic-italic.woff2',
  './assets/fonts/unbounded-cyrillic.woff2',
  './assets/fonts/overused-grotesk-cyrillic.woff2',
];

// cache.add(), minus the redirect flag. The host answers index.html, patch.html
// and privacy.html with a 307 to the bare path, and a navigation refuses a
// redirected response, so the offline fallback would serve an error page.
async function precache(cache, url) {
  const res = await fetch(url);
  if (!res.ok) throw new TypeError(`precache ${url}: ${res.status}`);
  await cache.put(url, res.redirected ? new Response(res.body, res) : res);
}

// All-or-nothing: a failed fetch fails the install, so a partial cache never
// replaces a working one. The previous worker stays live until the next attempt.
self.addEventListener('install', event => {
  if (DEV) { self.skipWaiting(); return; }
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    try {
      await Promise.all(SHELL.map(url => precache(cache, url)));
    } catch (err) {
      await caches.delete(VERSION);
      throw err;
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys.filter(k => k.startsWith(PREFIX) && k !== VERSION && k !== PICTURES).map(k => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (DEV || req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Looks in this version's cache only, never the origin-wide caches.match().

  // Navigations. The three shell pages come from this version's cache, as the
  // bundle does: fetched fresh after a deploy, the page ran the old cached
  // bundle under its new markup. ui/web-update.ts moves the tab on. Any other
  // path is a file of its own (oauth.html, the labs) or a missing one, so the
  // network first, and index.html offline (the app handles it as not-found).
  if (req.mode === 'navigate') {
    const home = new URL('./', self.location.href).pathname;
    const rest = url.pathname.startsWith(home) ? url.pathname.slice(home.length) : null;
    const shell = rest === '' || rest === 'index.html' ? './index.html'
      : /^patch(\.html|\/)?$/.test(rest) ? './patch.html'
        : /^privacy(\.html|\/)?$/.test(rest) ? './privacy.html'
          : null;
    event.respondWith((async () => {
      const cache = await caches.open(VERSION);
      if (shell) return (await cache.match(shell, { ignoreSearch: true })) || fetch(req);
      try {
        return await fetch(req);
      } catch {
        return (await cache.match('./index.html', { ignoreSearch: true })) || fetch(req);
      }
    })());
    return;
  }

  // Cache-first; a new VERSION (bumped by save.bat) is what ships fresh code.
  event.respondWith((async () => {
    const picture = url.pathname.includes('/assets/img/wallpaper/');
    const cache = await caches.open(picture ? PICTURES : VERSION);
    const hit = await cache.match(req, { ignoreSearch: !picture });
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') {
      event.waitUntil(cache.put(req, res.clone()));
    }
    return res;
  })());
});
