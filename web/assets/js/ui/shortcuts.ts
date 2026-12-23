// The shortcuts sheet: the app's keys, in groups, and no mouse or touch
// gestures, which made the list too long. Opened by '?', the Shortcuts row in
// Settings and the desktop's Help menu. It only lists; the keys are answered
// where they are pressed (canvas/input.ts, the text editor, the viewer), so a
// key added there needs its row here by hand.

import { el, makeEl as make } from '../util.ts';
import { cue } from '../cuelume/engine.ts';
import { isDesktop } from '../platform/platform.ts';

/** One row: its keys, what they do, and - for a key only one build answers -
 *  where it shows. */
type KeyRow = readonly [keys: readonly string[], text: string, when?: () => boolean];

const inBrowser = () => !isDesktop();

/**
 * A bare '+' between two keys is a joiner rather than a key: `ctrl+C X V` is
 * one chord and then two more letters that take the same modifier, and spacing
 * them all alike would read as five keys pressed in a row. First in a row,
 * last, or straight after a joiner, it is the plus key itself.
 */
export const SHORTCUTS: readonly (readonly [group: string, rows: readonly KeyRow[]])[] = [
  ['Moving around', [
    [['+', '-'], 'zoom in, out'],
    [['ctrl', '+', '+', '-', '0'], 'zoom in, out, 100%'],
    [['1'], '100% where you are'],
    [['0', 'home'], 'recenter'],
    [['F'], 'fit'],
    [['shift', '+', 'F'], 'zoom to the selection'],
    [['alt', '+', 'shift', '+', '↑'], 'up a level, out of a board inside'],
  ]],
  ['Selecting', [
    [['ctrl', '+', 'A'], 'select all'],
    [['tab'], 'to the next card (+shift back)'],
    [['alt', '+', '←↑→↓'], 'to the next card that way'],
    [['esc'], 'cancel a drag, deselect, close'],
  ]],
  ['Cards', [
    [['enter'], 'open or edit an item'],
    [['F2'], 'rename'],
    [['←↑→↓'], 'nudge (+shift a step)'],
    [['L'], 'anchor, unanchor'],
    [[']', '['], 'bring to front, send to back'],
    [['ctrl', '+', 'G'], 'fence the selection'],
    [['ctrl', '+', 'shift', '+', 'G'], 'take its fence away'],
    [['ctrl', '+', 'C', 'X', 'V'], 'copy, cut, paste'],
    [['ctrl', '+', 'D'], 'duplicate selection'],
    [['del', 'backspace'], 'delete selection, or a marked line'],
    // The Menu key is the other way to the same thing, on keyboards that have one.
    [['shift', '+', 'F10'], 'the right-click menu'],
  ]],
  ['Tools', [
    [['S'], 'search every command'],
    // Ctrl+F opens the same search in both: the desktop's Find menu row, and the
    // page's own key in the browser (ui/search.ts).
    [['ctrl', '+', 'K', 'F'], 'search the board'],
    [['shift', '+', 'enter'], 'in Find: select every match'],
    [['N'], 'a note at the pointer'],
    [['J'], 'join two cards'],
    [['D'], 'draw, and put the pen down'],
    [['space'], 'play, pause a track'],
    [['←', '→'], 'previous, next, in the viewer or a tour'],
  ]],
  ['Board', [
    [['ctrl', '+', 'Z', 'Y'], 'undo, redo'],
    [['ctrl', '+', 'shift', '+', 'Z'], 'redo'],
    [['ctrl', '+', 'S', 'O'], 'save, open'],
    // Save is the file on the desktop, so the deliberate one asks where.
    [['ctrl', '+', 'shift', '+', 'S'], 'export a .mbrd', inBrowser],
    [['ctrl', '+', 'shift', '+', 'S'], 'save as', isDesktop],
    [['ctrl', '+', 'B'], 'your boards'],
    // '?' is not here: the sheet's foot says it, large (index.html).
    // The desktop menu's own accelerators (desktop/menu.ts).
    [['ctrl', '+', 'N'], 'new board', isDesktop],
    [['F11'], 'full screen', isDesktop],
    [['ctrl', '+', 'R'], 'reload', isDesktop],
    [['ctrl', '+', 'W'], 'close window', isDesktop],
    [['ctrl', '+', 'shift', '+', 'I'], 'developer tools', isDesktop],
  ]],
  // The document editor (ui/editor/view.ts), and a note's one key (canvas/notes.ts).
  ['Writing', [
    [['ctrl', '+', 'B', 'I'], 'bold, italic'],
    [['ctrl', '+', 'B'], 'in a note: a title'],
    [['ctrl', '+', 'shift', '+', 'X', 'H'], 'strikethrough, highlight'],
    [['ctrl', '+', 'alt', '+', '1–6', '0'], 'heading, normal text'],
    [['ctrl', '+', 'shift', '+', '7', '8', '9'], 'numbers, bullets, checklist'],
    [['tab'], 'indent a list (+shift back)'],
    [['ctrl', '+', 'F', 'H'], 'find, replace'],
    [['ctrl', '+', 'alt', '+', '1–8'], 'in a screenplay: the element'],
    [['tab'], 'in a screenplay: the next element'],
    [['ctrl', '+', 'D'], 'in a screenplay: speeches side by side'],
  ]],
  // ui/wallpaper-editor.ts. Delete and Ctrl+D do there what they do to a card.
  ['Arranging the wallpaper', [
    [['←↑→↓'], 'move (+shift further)'],
    [['+', '-'], 'bigger, smaller'],
    [['[', ']'], 'turn'],
    [['wheel'], 'over a picture: its size (+shift turn)'],
  ]],
];

// Built and wired on first open - most sessions never open this sheet.
let wired = false;

/** Open the shortcuts sheet. Idempotent; safe without a document. */
export function openShortcuts(): void {
  if (typeof document === 'undefined') return;
  // SAFETY: #shortcuts is the <dialog> in index.html. The showModal duck-type
  // test below rejects anything else, a missing <dialog> included.
  const dlg = el('shortcuts') as HTMLDialogElement | null;
  if (!dlg || typeof dlg.showModal !== 'function') return;

  if (!wired) {
    wired = true;
    el('shortcuts-body')?.append(...SHORTCUTS.map(([group, rows]) => {
      const box = make('section', 'keys-group');
      const head = make('h3');
      head.textContent = group;
      box.append(head, keyList(rows));
      return box;
    }));
    // Click on the ::backdrop (target === dlg) closes the sheet.
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
    el('shortcuts-close')?.addEventListener('click', () => { cue('pick'); dlg.close(); });
  }
  if (!dlg.open) dlg.showModal();
}

function keyList(rows: readonly KeyRow[]) {
  const ul = make('ul', 'keys');
  for (const [keys, text, when] of rows) {
    if (when && !when()) continue;
    const li = make('li');
    // One box for the keys, so the row spreads the keys from their text and
    // not each key from the next.
    const combo = make('span', 'key-combo');
    let joined = true;   // no leading space before the first key
    for (const [i, k] of keys.entries()) {
      // A joiner only between two keys; anywhere else '+' is the plus key.
      if (k === '+' && !joined && i < keys.length - 1) {
        combo.append(document.createTextNode('+'));
        joined = true;
        continue;
      }
      if (!joined) combo.append(document.createTextNode(' '));
      const kbd = make('kbd');
      kbd.textContent = k;
      combo.append(kbd);
      joined = false;
    }
    li.append(combo, document.createTextNode(' '));
    const span = make('span');
    span.textContent = text;
    li.append(span);
    ul.append(li);
  }
  return ul;
}
