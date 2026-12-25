// The native menu, and the one thing that can go wrong with it quietly.
//
// Every menu entry names a command by string - a name that matches nothing
// draws, is clickable, and does nothing, the same failure tests/icons.test.js
// guards against for the icon sprite. Checked against the real command
// object, not commands.ts's source text, since the surface spans five modules.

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
