// Every native menu entry names a command by string, and a wrong name silently
// does nothing. Checked against the real command object, which spans modules.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ROOT } from './helpers.js';
import { stubCommands } from './stub-commands.js';

const MENU = join(ROOT, 'desktop', 'menu.ts');

test('every native menu entry names a command that exists', () => {
  const source = readFileSync(MENU, 'utf8');
  const cmds = stubCommands();

  // desktop/menu.ts is a table, not a buildFromTemplate() call with logic in
  // it, so names are readable here without running Electron.
  const named = [...source.matchAll(/\bcmd:\s*'([^']+)'/g)].map(m => m[1]);
  assert.ok(named.length > 5,
    `only ${named.length} cmd: entries in desktop/menu.ts - the table is not being read`);

  for (const name of named) {
    assert.ok(name in cmds, `the menu names cmds.${name}, which does not exist`);
  }
});
