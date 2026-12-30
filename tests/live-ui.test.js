// What a guest is not shown. In a file of its own: being a guest is for the life
// of the page, and nothing unsets it.
import test from 'node:test';
import assert from 'node:assert/strict';

import { markGuestBoard } from '../web/assets/js/onboarding.ts';
import { offered } from '../web/assets/js/ui/guest-rows.ts';
import { SECTIONS, buttonVisible, controlVisible } from '../web/assets/js/ui/settings-schema.ts';

const DEAD = ['new', 'open', 'library', 'saveAs', 'cloudBox', 'tourStart', 'transferAll', 'inventory'];
const context = { board: true, desktop: false };

test('the sidebar and the S box offer a guest no command that is taken away', () => {
  for (const cmd of DEAD) assert.ok(offered(cmd), `${cmd} on a board of your own`);
  markGuestBoard();
  for (const cmd of DEAD) assert.ok(!offered(cmd), `${cmd} for a guest`);
  for (const cmd of ['save', 'fit', 'comment']) assert.ok(offered(cmd), `${cmd} stays`);
  // A row whose every button is gone is no row.
  const open = { label: 'Open', cmd: 'open' };
  assert.ok(!buttonVisible(open, context));
  assert.ok(!controlVisible({ type: 'buttons', buttons: [open] }, context));
  const timeline = SECTIONS.flatMap(s => s.controls ?? []).find(c => c.id === 'opt-timeline');
  assert.ok(timeline && !controlVisible(timeline, context));
});
