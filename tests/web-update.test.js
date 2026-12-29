// ui/web-update.ts: when the page reloads into a new version by itself. The
// service worker, the document and the timers are stand-ins.

import { test } from 'node:test';
import assert from 'node:assert/strict';

test('a check that finds nothing does not reload the page for a version found later', async () => {
  const on = {};
  const reg = { installing: null, waiting: null, addEventListener: (type, fn) => { on[type] = fn; }, update: async () => {} };
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const { setInterval: every, addEventListener: listen } = globalThis;
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
    serviceWorker: { controller: {}, register: async () => reg, getRegistration: async () => reg },
  } });
  globalThis.document = { readyState: 'complete', addEventListener() {} };
  globalThis.addEventListener = () => {};
  globalThis.setInterval = () => 1;
  try {
    const { initWebUpdate, updateWebNow } = await import('../web/assets/js/ui/web-update.ts');
    const restarts = [];
    initWebUpdate({ restart: async o => { restarts.push(o); return true; }, busy: () => false });
    await updateWebNow();
    // Later, in the middle of work, the quarter-hourly check finds one.
    reg.installing = { state: 'installed', addEventListener() {} };
    on.updatefound();
    assert.deepEqual(restarts, []);
    // Asked for with one already waiting, it still reloads at once.
    await updateWebNow();
    assert.deepEqual(restarts, [{ quiet: false }]);
  } finally {
    if (saved) Object.defineProperty(globalThis, 'navigator', saved);
    globalThis.setInterval = every;
    globalThis.addEventListener = listen;
    delete globalThis.document;
  }
});
