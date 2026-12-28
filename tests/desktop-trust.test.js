// Which paths the desktop's main process lets the page name in a later run
// (desktop/trust.mts). A page script that finds an XSS can write any value into
// the store, so nothing in the store may ever make a path trusted.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { openTrust, keepable } from '../desktop/trust.mts';

const DESKTOP = join(import.meta.dirname, '..', 'desktop');
const quiet = () => {};

function scratch(fn) {
  return async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mbrd-trust-'));
    try {
      await fn(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
}

const board = name => resolve('/home/someone/Desktop', name);

test('only a board named in full is kept', () => {
  assert.ok(keepable(board('a.mbrd')));
  assert.ok(keepable(board('A.MBRD')));
  assert.ok(!keepable('a.mbrd'), 'relative');
  assert.ok(!keepable(board('run.bat')));
  assert.ok(!keepable(board('x.mbrd-tmp')));
  assert.ok(!keepable(42));
});

test('a picked board is kept for the next run, and nothing else is', scratch(async dir => {
  const file = join(dir, 'trusted-files.json');
  const trust = await openTrust(file, quiet);
  assert.ok(!trust.has(board('picked.mbrd')), 'no file yet trusts nothing');
  trust.add(board('picked.mbrd'));
  trust.add(board('export.png'));
  trust.add(board('picked.mbrd'));
  await trust.settled();
  const next = await openTrust(file, quiet);
  assert.ok(next.has(board('picked.mbrd')));
  assert.ok(!next.has(board('export.png')));
}));

test('an unreadable trust file trusts nothing', scratch(async dir => {
  const file = join(dir, 'trusted-files.json');
  writeFileSync(file, '{"v":1,"paths":[');
  const warned = [];
  const trust = await openTrust(file, m => warned.push(m));
  assert.ok(!trust.has(board('a.mbrd')));
  assert.equal(warned.length, 1);
}));

test('main trusts no path from the page\'s store, and only the board relaunches', () => {
  const main = readFileSync(join(DESKTOP, 'main.ts'), 'utf8');
  const files = readFileSync(join(DESKTOP, 'files.ts'), 'utf8');
  assert.doesNotMatch(main, /library-index/);
  assert.match(main, /files\.loadTrust\(join\(app\.getPath\('userData'\), 'trusted-files\.json'\)\)/);
  assert.match(main, /ipcMain\.on\('app:relaunch', async event => \{\s*const asking = boardOf\(event\);\s*if \(!asking\) return;/);
  // An imported picture is read, and never becomes a path the page can write.
  const hand = /async function hand\([\s\S]*?\n\}/.exec(files)[0];
  assert.doesNotMatch(hand, /vouch/);
  const pickImport = /export async function pickImport\([\s\S]*?\n\}/.exec(files)[0];
  assert.doesNotMatch(pickImport, /vouch/);
});
