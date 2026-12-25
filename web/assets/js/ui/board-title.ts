// Board title — one editor, two hosts (mobile masthead + desktop title
// card). Here rather than sidebar.ts so the sanitizer and commit-on-change
// rule stay in one place.

import { editInline, el } from '../util.ts';
import {
  board, bus, renameBoard, cleanBoardTitle, cleanBoardTitleDraft, isDefaultTitle,
} from '../state.ts';
import { markLang } from '../canvas/note-model.ts';

// A tap on the name, told apart from a drag across it. Not a `click` listener:
// the masthead is empty canvas to input.ts, so #viewport captures the pointer on
// press and the click never fires there.
const TITLE_TAP_SLOP = 6;
/** The press half of a tap in flight: which pointer, and where it went down. */
let titleTap: { id: number, x: number, y: number } | null = null;

/** Wire the masthead tap and subscribe the repaint. Called once, from main.ts. */
export function initBoardTitle() {
  // #mobile-board-title and #mobile-board-header are static markup in
  // index.html; an absent one is a broken build, not a state to paint around.
  el('mobile-board-title')!.addEventListener('pointerdown', e => {
    // Already editing: don't reselect the whole name out from under someone
    // aiming at one word.
    // SAFETY: currentTarget is the field itself, #mobile-board-title, an <h2> in index.html.
    titleTap = (e.currentTarget as HTMLElement).isContentEditable
      ? null
      : { id: e.pointerId, x: e.clientX, y: e.clientY };
  });
  window.addEventListener('pointerup', e => {
    const tap = titleTap;
    titleTap = null;
    if (!tap || e.pointerId !== tap.id) return;
    if (Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > TITLE_TAP_SLOP) return;
    editMobileTitle();
  }, true);
  window.addEventListener('pointercancel', () => { titleTap = null; }, true);

  bus.on('board', paintMobileTitle);
  bus.on('board:load', paintMobileTitle);
  paintMobileTitle();
}

/** The name across the Mobile masthead. Kept current in any mode, so a hidden
 *  header isn't stale when Mobile comes back. */
export function paintMobileTitle() {
  const header = el('mobile-board-header');
  if (!header) return;
  const field = el('mobile-board-title')!;
    // Never over a rename in progress: 'board' also fires on dirty-flag flips.
  if (!field.isContentEditable) field.textContent = board.title;
  markLang(field, board.title);
  header.toggleAttribute('data-untitled', isDefaultTitle(board.title));
    // The Desktop title card isn't inline-editable, so no caret guard.
  const card = document.querySelector<HTMLElement>('.item[data-type="title"] .title-name');
  if (card) {
    // Not over an inline rename in progress on the card, the same caret guard the
    // masthead gets above: rewriting the text mid-word would take the caret with it.
    if (!card.isContentEditable) card.textContent = board.title;
    markLang(card, board.title);
    card.classList.toggle('is-untitled', isDefaultTitle(board.title));
  }
}

/**
 * Rename by typing in a panel's name field. `change`, not `input`: one undoable
 * step. Writes board.title, not the file's name, through renameBoard(), which
 * commits (setTitle() is the quiet write the save picker makes). Takes the
 * element: the two callers own their own markup.
 */
export function wireTitleField(input: HTMLInputElement | null) {
  if (!input) return;
  input.addEventListener('input', () => {
    const clean = cleanBoardTitleDraft(input.value);
    if (clean !== input.value) input.value = clean;
  });
  input.addEventListener('change', () => {
    const next = cleanBoardTitle(input.value);
    if (next === titleValue()) return;
    renameBoard(next);
  });
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); input.blur(); }
    // Put the old name back before the global handler blurs us, so escaping
    // out of a half-typed name leaves the board called what it was called.
    else if (e.key === 'Escape') input.value = titleValue();
  });
}

/** The title as a field holds it: empty for a board still on its auto name, so
 *  the name shows through as the faint italic placeholder rather than as a
 *  value nobody typed. */
const titleValue = () => (isDefaultTitle(board.title) ? '' : board.title);

/** Push the current name back into a panel's field, so a rename made in one
 *  field or by undo shows in the others. */
export function paintTitleField(input: HTMLInputElement | null) {
  if (!input) return;
  // Never while it is being typed into: 'board' fires on every dirty-flag flip,
  // and rewriting the field mid-word would move the caret to the end.
  if (document.activeElement !== input) input.value = titleValue();
  // The auto name lives in the placeholder, so an unnamed board shows its date
  // faint and italic and a click starts from an empty field rather than from
  // text to delete.
  input.placeholder = isDefaultTitle(board.title) ? board.title : 'Untitled board';
}

/** Rename by tapping the masthead name: edit in place, since the sidebar's field
 *  is three taps away on a phone. */
function editMobileTitle() {
  editBoardName(el('mobile-board-title'));
}

/** The same editor on the Desktop title card: its T button, a double-click, or F2. */
export function editTitleCard() {
  editBoardName(document.querySelector<HTMLElement>('.item[data-type="title"] .title-name'));
}

/** The shared inline name editor, for either element that shows the name. */
function editBoardName(node: HTMLElement | null) {
  if (!node || node.isContentEditable) return;
  editInline(node, {
    // The stored name, not the shown one - they are the same string today, and
    // this is the line that keeps them the same if the masthead ever dresses it.
    seed: board.title,
    clean: cleanBoardTitleDraft,
    commit: (shown, keep) => {
      // A name is one line, so a pasted paragraph is flattened rather than refused.
      const typed = cleanBoardTitle(shown);
        // An unchanged name commits and emits nothing, so restore it by hand.
      paintMobileTitle();
      if (!keep || typed === board.title) return;
      renameBoard(typed);
      paintMobileTitle();
    },
    // On Desktop the field is inside the title card, which canvas/items.ts
    // culls and rebuilds on scroll-out, a quality/whimsy change, or any 'items'
    // emit. Masthead markup is never culled, so this only ever bit the card.
    watch: check => bus.on('items', check),
    // On the Desktop card this opens from the T button's pointerdown, and the
    // button would then steal focus on the click that follows.
    nextFrame: true,
  });
}
