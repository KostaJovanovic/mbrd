// Boards inside the board: make, enter, leave, move cards between. state.ts
// does the moves; here are the picture taken on the way out and the refusals
// while a tour or the Timeline holds the board.

import { toast } from '../notify.ts';
import {
  board, byId, select, selection, childOf, enterBoard, leaveBoard, newChildBoard, canMakeChild, atTop,
  boardPath, timelinePlaying, putInNewBoard, moveIntoBoard, moveUpLevel, undoAction, lastCommand,
} from '../state.ts';
import { flushNoteEdit } from '../canvas/notes.ts';
import { boardThumb } from '../ui/snapshot.ts';
import { settleHistory } from '../ui/board-path.ts';
import { tourActive } from '../ui/tour.ts';
import { tourEditing } from '../ui/tour-edit.ts';
import type { Point } from '../arrange/arrangements.ts';

/** What a card's menu acts on: the selection when the card is in it, else the card. */
const picked = (id: string) => new Set(selection.has(id) ? selection : [id]);

/** A tour shows the board and the Timeline replays it: neither steps levels. */
const held = () => tourActive() || tourEditing() || timelinePlaying();

/** The middle of the view. */
type Centre = () => Point;

/** A way out is under way: the picture is being taken. One press, one level. */
let leaving = false;

/** Each board card window's width over height, measured on the way in, so the
 *  picture taken on the way out fills it with no bands. */
const windowShape = new Map<string, number>();

function measureWindow(cardId: string, child: string) {
  const peek = document.querySelector<HTMLElement>(`.item[data-id="${CSS.escape(cardId)}"] .board-peek`);
  if (peek && peek.clientWidth > 0 && peek.clientHeight > 0) {
    windowShape.set(child, peek.clientWidth / peek.clientHeight);
  }
}

export function boardCommands(centre: Centre) {
  return {
    isBoardCard: (id: string) => !!childOf(byId(id)),
    canNewBoard: () => canMakeChild(),
    newBoard: (at: Point | null = null) => {
      if (held()) return;
      const card = newChildBoard(at ?? centre());
      if (card) select([card.id]);
      else toast('This board can hold no more boards inside it');
    },
    openBoard: (id: string) => {
      const child = childOf(byId(id));
      if (!child || held()) return;
      flushNoteEdit();
      measureWindow(id, child);
      if (!enterBoard(child)) toast('That board cannot be opened from here');
    },
    // Where a card could be moved.
    boardCardsBesides: (id: string) => {
      const moving = picked(id);
      return board.items
        .filter(it => childOf(it) && !moving.has(it.id))
        .map(it => ({ id: it.id, name: it.name || 'Untitled board' }));
    },
    putInNewBoard: (id: string) => {
      if (held()) return;
      const card = putInNewBoard(picked(id));
      if (card) select([card.id]);
    },
    moveIntoBoard: (id: string, cardId: string) => sendInto(picked(id), cardId),
    dropIntoBoard: (ids: readonly string[], cardId: string) => sendInto(ids, cardId),
    moveUpLevel: (id: string) => {
      if (held()) return;
      const was = lastCommand(), n = moveUpLevel(picked(id));
      if (n) toast(`Moved ${n} card${n === 1 ? '' : 's'} up a level`, '', undoOf(was));
    },
    canLeaveBoard: () => !atTop(),
    leaveBoard: () => leaveTo(boardPath().length - 1),
    leaveTo, // to a level, 0 being the top
  };
}

/** While other people are on the boards such a move makes no step (setAcross() in state.ts),
 *  and Undo would be about something else. */
const undoOf = (was: ReturnType<typeof lastCommand>) => (lastCommand() === was ? undefined : undoAction());

function sendInto(ids: Iterable<string>, cardId: string) {
  if (held()) return;
  const was = lastCommand(), n = moveIntoBoard(ids, cardId);
  if (n) toast(`Moved ${n} card${n === 1 ? '' : 's'} into ${byId(cardId)?.name || 'the board'}`, '', undoOf(was));
}

/** One level at a time, each taking its card's picture; then the browser history
 *  entries pushed on the way in are settled (ui/board-path.ts). */
async function leaveTo(level: number) {
  if (atTop() || held() || leaving) return;
  leaving = true;
  try {
    flushNoteEdit();
    while (boardPath().length > Math.max(0, level)) {
      const depth = boardPath().length, here = boardPath()[depth - 1];
      const thumb = await boardThumb(360, (here && windowShape.get(here)) || 0).catch(() => null);
      // Another board was opened while the picture was taken.
      if (boardPath().length !== depth || boardPath()[depth - 1] !== here) break;
      if (!leaveBoard(thumb)) break;
    }
  } finally {
    leaving = false;
  }
  settleHistory();
}
