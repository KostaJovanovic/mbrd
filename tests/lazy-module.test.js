// lazyModule() (util.ts): how pdf.js, libarchive and LibRaw are loaded. One
// dropped request used to lose the reader until the page was reloaded.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { lazyModule } from '../web/assets/js/util.ts';

test('a failed load is tried again, from an address the engine has not failed on', async () => {
  // The query lands in a comment, so each address is the same module.
  const load = lazyModule(() => 'data:text/javascript,if (!globalThis.online) throw new Error("offline"); export default {} //', mod => mod.default);
  await assert.rejects(load(), /offline/);
  globalThis.online = true;
  try {
    const got = await load();
    assert.ok(got);
    assert.equal(await load(), got, 'and a good one is kept');
  } finally {
    delete globalThis.online;
  }
});
