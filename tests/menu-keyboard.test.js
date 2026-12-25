// ui/menu.ts's keyboard, toggle and hover-child rules. The menu cannot be
// driven here (no browser), so each test checks the source's shape.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';

import { JS, read, code } from './helpers.js';

const menu = read(join(JS, 'ui', 'menu.ts'));
const flyout = read(join(JS, 'ui', 'flyout.ts'));
const search = read(join(JS, 'ui', 'search.ts'));

test('the menu only takes a keystroke when it has the keyboard', () => {
  // The window-level capture keydown must not eat typing while a flyout that
  // declined focus is up.
  assert.match(code(menu), /const ownsKeyboard = \(\) =>\s*!!lastOpts\.focus \|\| insideMenu\(document\.activeElement\)/,
    'ownsKeyboard() is gone or no longer asks both questions');
  const handler = code(menu).slice(code(menu).indexOf("addEventListener('keydown'"));
  const escape = handler.indexOf("=== 'Escape'");
  const guard = handler.indexOf('if (!ownsKeyboard()) return;');
  const arrows = handler.indexOf("'ArrowDown'");
  assert.ok(guard > 0, 'the keydown handler no longer asks whether the menu has the keyboard');
  assert.ok(escape > 0 && escape < guard,
    'Escape moved behind the focus guard - a hover panel must still be dismissable');
  assert.ok(guard < arrows,
    'the arrow keys are ahead of the focus guard again');
});

test('a menu button is a toggle for its own menu and nothing else', () => {
  // justDismissed() must know which menu was dismissed, or a second menu button
  // closes one and opens neither.
  assert.match(code(menu), /let menuOwner: Element \| null = null;/,
    'the menu no longer records which button it hangs off');
  assert.match(code(menu), /if \(!dismissed\.owner \|\| !el\.contains\(dismissed\.owner\)\) return false;/,
    'justDismissed() is back to answering for a menu that was not this button\'s');
  assert.match(code(menu), /dismissed = \{ by: e\.target, at: performance\.now\(\), owner: menuOwner \}/,
    'the dismissal record dropped the owner');
});

test('the hover child is torn down with the page it hangs off', () => {
  // swap() must close the child first, or it is orphaned past every page turn.
  const swap = code(menu).slice(code(menu).indexOf('function swap('));
  // `closeChild(`: the call takes an argument. The order is what matters.
  const closed = swap.indexOf('closeChild(');
  const removed = swap.indexOf('node.remove()');
  assert.ok(closed > 0 && closed < removed,
    'swap() tears down the root without closing the child first');
  // The root goes outright, not through dismiss(): swap is not a close, or
  // a page turn would make the menu flinch every time a row's tick changed.
  assert.ok(!swap.slice(0, removed).includes('dismiss(node)'),
    'swap() plays the root out as if it were closing');
});

test('a keyboard press on a flown-out fold still drills in', () => {
  // The "already flown out" guard must let a keyboard press through.
  assert.match(code(menu), /const byKey = e\.detail === 0;/,
    'the row handler no longer tells a keyboard activation from a click');
  assert.match(code(menu), /if \(entry\.sub && child && childRow === btn && !byKey\) return;/,
    'the flown-out guard swallows keyboard activations again');
});

test('the arrow keys walk the panel that holds focus', () => {
  // The child is a sibling of the root on the body, so querying only the root
  // jumps focus out of it.
  assert.match(code(menu), /function focusRows\(\)/, 'focusRows() is gone');
  for (const fn of ['moveFocus', 'focusEnd', 'typeAhead']) {
    const body = code(menu).slice(code(menu).indexOf(`function ${fn}(`), code(menu).indexOf(`function ${fn}(`) + 900);
    assert.ok(body.includes('focusRows()'), `${fn}() queries the root panel directly again`);
  }
});

test('a flyout stays open while the pointer is inside its submenu', () => {
  // #ctx-child is a sibling of #ctx-menu, so matching only the menu would start
  // the close timer over a submenu.
  assert.match(code(flyout), /closest\?\.\('#ctx-menu, #ctx-child'\)/,
    'onOver() treats the hover child as outside the flyout again');
});

test('the Find button is a toggle and does not eat a typed query', () => {
  // The justDismissed() trap (CLAUDE.md): the capture-phase closer would let the
  // click rebuild an empty palette and lose the query.
  assert.match(code(search), /export function open\(from: Element \| null = null\)/,
    'open() no longer takes the button that asked for it');
  assert.match(code(search), /dismissedBy = e\.target as Node \| null;/,
    'the palette stopped recording what closed it');
  assert.match(code(search), /from\.contains\(dismissedBy\)/,
    'open() no longer declines to rebuild the palette its own button just closed');
});

test('the Feed aims its menu at the tile that was pressed', () => {
  // The menu acts on the canvas selection, so it must retarget to the pressed
  // tile, as openMenuAt() does, or Delete hits another card.
  const feed = code(read(join(JS, 'ui', 'feed.ts')));
  assert.match(feed, /function openTileMenu\(x: number, y: number, id: string\)/,
    'the Feed opens its menu without retargeting again');
  assert.match(feed, /if \(!selection\.has\(id\)\) select\(\[id\], isMultiSelect\(\)\);/,
    'openTileMenu() no longer retargets the selection, or drops the group in the multi-select mode');
  assert.match(feed, /cmds\?\.contextMenu\(x, y, id, selection\.size, \{ mobile: true, touch: pressType === 'touch' \}\)/,
    'the Feed is back to telling the menu a hardcoded count, or no longer says a finger opened it');
  // Both routes: the mouse's contextmenu and the finger's hold timer.
  assert.equal((feed.match(/openTileMenu\(/g) || []).length, 3,
    'one of the two ways into the Feed menu bypasses the retarget');
});

test('the Feed can select tiles, and shows which ones it has', () => {
  const feed = code(read(join(JS, 'ui', 'feed.ts')));
  assert.match(feed, /bus\.on\('selection', paintSelection\)/, 'the Feed stopped repainting the selection');
  assert.match(feed, /if \(selection\.has\(item\.id\)\) el\.classList\.add\('is-selected'\)/,
    'a tile built while selected comes up without its ring');
  const css = read(join(JS, '..', 'css', 'mobile.css'));
  assert.match(css, /\.feed-tile\.is-selected \{/, 'a selected tile has no ring');
});

test('the Playlist picks rows, and the board menu off a card selects', () => {
  // Without a drawn selection, Delete could take a group unseen.
  const playlist = code(read(join(JS, 'ui', 'playlist.ts')));
  assert.match(playlist, /bus\.on\('selection', \(\) => \{ mobileView\?\.markSelected\(\); windowView\?\.markSelected\(\); \}\)/,
    'the Playlist stopped repainting the selection');
  assert.match(playlist, /r\.el\.classList\.toggle\('is-selected', selection\.has\(item\.id\)\)/,
    'a row filled while selected comes up without its ring');
  const css = read(join(JS, '..', 'css', 'mobile.css'));
  assert.match(css, /\.pl-row\.is-selected \{/, 'a selected row has no ring');
});
