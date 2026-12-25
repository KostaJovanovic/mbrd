// The order main.ts brings the app up in.
//
// Some init*() calls must run in order, and a wrong order fails silently in one
// state only. BEFORE states each constraint with its reason and is checked
// against main.ts; an init with no ordering need has no row.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const MAIN = join(import.meta.dirname, '..', 'web', 'assets', 'js', 'main.ts');

/** main.ts's top-level calls in order; calls inside callbacks run later. */
function bootSequence() {
  const src = readFileSync(MAIN, 'utf8');
  const order = [];
  for (const line of src.split('\n')) {
    // Column zero, or behind one of the two `if (!isPatch)` guards - the only
    // conditional calls in the block, and they still hold their place.
    const m = /^(?:if \(!isPatch\) )?([a-zA-Z][\w]*)\(/.exec(line);
    if (m) order.push(m[1]);
  }
  return order;
}

/** X must be called before Y, and why. */
const BEFORE = [
  ['initOverlays', 'initErrors',
    'a toast is how an error is reported, and until initOverlays runs notify.ts '
    + 'forwards to nobody - so an exception raised before it is silently dropped'],
  ['initErrors', 'initStorage',
    'everything after initErrors is inside the top-level handler\'s reach, and '
    + 'the session restore is the part most worth having in it'],
  ['armQuality', 'initItems',
    'the quality flags are written onto <html> and fill `quality` for canvas/*, '
    + 'and a card built before that reads a level nobody set'],
  ['buildPanel', 'initAppearance',
    'the panel is generated, and ui/appearance.ts takes the whimsy slider, the '
    + 'palette menu and three hosts out of it by id'],
  ['buildPanel', 'initAudio',
    'canvas/audio.ts takes the volume slider out of the panel by id'],
  ['buildPanel', 'initSidebar',
    'ui/sidebar.ts takes the board name field out of the panel by id'],
  ['buildPanel', 'initHud',
    'the save button the glass does not own is in the generated panel'],
  ['initFonts', 'initAppearance',
    'so the type menus are built once with the board\'s own faces already in '
    + 'them rather than built empty and rebuilt a tick later'],
  ['initItems', 'initGhosts',
    'the hint sweep animates nodes out, and they have to be mounted by the time '
    + 'it can fire'],
  ['initItems', 'watchQuality',
    'moving the dial remounts every card, so it needs the module that mounts them'],
  ['initStills', 'watchQuality',
    'moving the dial asks the freeze question again, so it needs the module '
    + 'that answers it'],
  ['initTour', 'initInput',
    'so the arrow and Escape keys have a runner to ask by the time the handler '
    + 'can fire'],
  ['initAudio', 'initNowPlaying',
    'initAudio is what reads the stored volume, and the bar\'s slider paints '
    + 'itself from that value on the way up'],
  ['initNowPlaying', 'initTimeline',
    'the CSS rule that steps the player up over the strip is a general sibling '
    + 'combinator, and this is the order the two elements sit in - see the note '
    + 'over #timeline-strip in index.html'],
  ['initMenu', 'initFlyouts',
    'the panel a flyout opens is ui/menu.ts\'s, and the close hook initFlyouts '
    + 'registers would otherwise be overwritten on init'],
  ['initToolbar', 'initFlyouts',
    'it marks the bar\'s own markup with aria-haspopup'],
  ['initToolbar', 'initStickerWindow',
    'the toolbar is what opens the sticker pad'],
];

test('every stated boot-order constraint holds in main.ts', () => {
  const order = bootSequence();
  const at = name => order.indexOf(name);

  const broken = [];
  for (const [first, second, why] of BEFORE) {
    const a = at(first);
    const b = at(second);
    if (a === -1) { broken.push(`${first} is not called in main.ts at all`); continue; }
    if (b === -1) { broken.push(`${second} is not called in main.ts at all`); continue; }
    if (a > b) broken.push(`${first} must run before ${second}: ${why}`);
  }
  assert.deepEqual(broken, []);
});

test('nothing in the table is called twice, which would make "before" meaningless', () => {
  const order = bootSequence();
  const named = new Set(BEFORE.flatMap(([a, b]) => [a, b]));
  const twice = [...named].filter(n => order.filter(x => x === n).length > 1);
  assert.deepEqual(twice, []);
});

test('the boot is still one block near the top of the file', () => {
  // bootSequence() reads column-zero calls; a boot continuing elsewhere would
  // escape the table. initStorage() is wired last.
  const order = bootSequence();
  const end = order.indexOf('initStorage');
  assert.ok(end > 0, 'initStorage is the end of the wiring block');
  for (const [, second] of BEFORE) {
    assert.ok(order.indexOf(second) <= end,
      `${second} is wired after initStorage, so this table no longer describes the boot`);
  }
});
