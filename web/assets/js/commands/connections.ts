// Connection commands: the tool, the generator, the mark and its edits. The hit
// test stays in canvas/web.ts: lines are deliberately not selectable.

import { toast } from '../notify.ts';
import {
  addConnections, board, clearConnections, connectionMeta, isFence, isFurniture,
  areConnected, isJoinEnd, isRider, selection, setSetting, toggleConnection,
  updateConnection, removeConnectionsOf, undoAction,
} from '../state.ts';
import { threads } from '../web-graph.ts';
import {
  activeConnection, clearActiveConnection, connectionAt, setActiveConnection,
} from '../canvas/web.ts';
import { ask } from '../ui/dialog.ts';
import { canvasOnly } from './view.ts';
import { syncConnChip } from '../ui/conn-chip.ts';
import { isArmed as connectArmed, connectTap, setArmed } from '../ui/toolbar.ts';
import { setPen } from '../canvas/pen.ts';

import type { ConnMeta, Item } from '../board-model.ts';
import type { Point } from '../geometry.ts';

// Old boards carry an explicit `false` for settings.web; drawing a
// connection while it is off would produce an invisible line.
function showConnections(): void {
  if (board.settings.web === false) setSetting('web', true);
}

// The spanning tree is O(n^2); this caps the no-selection case.
const CONNECT_ALL_MAX = 2000;

const joinable = (items: Item[]): Item[] =>
  items.filter(i => !isFurniture(i) && !isRider(i) && !isFence(i) && isJoinEnd(i));

function joinAll(pool: Item[], label = 'Join cards'): number {
  showConnections();
  const pts = pool.map(i => ({ id: i.id, x: i.x, y: i.y, w: i.w, h: i.h, rot: i.rot || 0 }));
  const made: number = addConnections(
    threads(pts).map(([a, b]) => [pts[a].id, pts[b].id]),
    label);
  if (made) toast(`Joined ${made} pair${made === 1 ? '' : 's'}`, '', undoAction());
  else toast('Those are already joined');
  return made;
}

function onCanvas(): boolean {
  if (board.layoutMode !== 'mobile') return true;
  canvasOnly('Connections are a canvas thing');
  return false;
}

/** Join the selection, or with `whole` the whole board. */
function joinPool(whole: boolean, tooFew: string, label?: string): void {
  const pool = joinable(board.items.filter(i => whole || selection.has(i.id)));
  if (pool.length < 2) { toast(tooFew); return; }
  // O(n^2) spanning tree on the whole board — refuse rather than truncate.
  if (whole && pool.length > CONNECT_ALL_MAX) {
    toast(`Too many cards to join at once - select up to ${CONNECT_ALL_MAX} of them`);
    return;
  }
  joinAll(pool, label);
}

export function connectionCommands() {
  return {
    connect: () => {
      if (!onCanvas()) return;
      if (connectArmed()) { setArmed(false); return; }
      // >1 selected: run the generator as a one-shot. 1: arm with that as the first end.
      const picked = joinable(board.items.filter(i => selection.has(i.id)));
      showConnections();
      if (picked.length > 1) { joinAll(picked); return; }
      // One mode at a time: the pen is put down to pick up the Join tool.
      setPen({ on: false });
      setArmed(true, picked.length === 1 ? picked[0].id : null);
      toast(picked.length
        ? 'Now pick the card to join that one to. Hold Shift to keep joining.'
        : 'Pick two cards to join them, or the same two again to part them. Hold Shift to keep joining.');
    },
    connectArmed,
    connectTap,
    setConnectionStyle: (a: string, b: string, patch?: ConnMeta | null) => {
      if (!areConnected(a, b)) {
        toast('There is no connection between those two cards');
        return false;
      }
      if (!updateConnection(a, b, patch || {})) {
        toast('Nothing in that patch changes this connection');
        return false;
      }
      showConnections();
      return true;
    },
    connectionStyle: (a: string, b: string) => connectionMeta(a, b),
    connectionUnder: (at: Point) => (board.layoutMode === 'mobile' ? null : connectionAt(at.x, at.y)),
    removeConnection: (a: string, b: string) => { toggleConnection(a, b); },
    // Marks the line at the point, or clears the mark.
    pickConnection: (at: Point) => {
      const hit = board.layoutMode === 'mobile' ? null : connectionAt(at.x, at.y);
      setActiveConnection(hit ? hit.a : null, hit ? hit.b : null);
      syncConnChip();
      return !!hit;
    },
    activeConnection: () => activeConnection(),
    // Answers whether a line was marked, which Escape's mark reads (canvas/input.ts).
    clearActiveConnection: () => {
      const had = !!activeConnection();
      clearActiveConnection();
      syncConnChip();
      return had;
    },
    // Returns false when no line is marked, so Delete falls through to the selection.
    deleteActiveConnection: () => {
      const at = activeConnection();
      if (!at) return false;
      clearActiveConnection();
      toggleConnection(at.a, at.b);
      return true;
    },
    editConnectionLabel: async (a: string, b: string) => {
      // SAFETY: connectionMeta() is declared to return ConnMeta | null, so the cast only restates it.
      const current = (connectionMeta(a, b) as ConnMeta | null)?.label || '';
      const typed = await ask({
        title: 'Connection label',
        go: 'Set',
        field: { value: current, placeholder: 'e.g. leads to', maxLength: 60 },
      });
      if (typed === null) return;
      updateConnection(a, b, { label: typed });
      showConnections();
    },
    clearConnectionLabel: (a: string, b: string) => {
      updateConnection(a, b, { label: '' });
      showConnections();
    },
    selectionLineCount: () =>
      board.connections.filter(([a, b]) => selection.has(a) || selection.has(b)).length,
    removeSelectionConnections: () => {
      const gone = removeConnectionsOf(selection);
      if (gone) toast(`Removed ${gone} connection${gone === 1 ? '' : 's'}`, '', undoAction());
    },
    clearConnections: () => {
      const gone = clearConnections();
      if (gone) toast(`Removed ${gone} connection${gone === 1 ? '' : 's'}`, '', undoAction());
      else toast('There are no connections on this board');
    },
    // The selection if two or more are picked, else the whole board.
    connectSelection: () => {
      if (onCanvas()) joinPool(selection.size < 2, 'Pick two or more cards, or put something on the board');
    },
    // The whole board whatever is selected - the Join flyout's second row.
    joinEverything: () => {
      if (onCanvas()) joinPool(true, 'Put two or more cards on the board first', 'Join everything');
    },
    /** How many of the selection can carry a line - the flyout's first row. */
    joinableSelected: () => joinable(board.items.filter(i => selection.has(i.id))).length,
    /** How many lines the board has - the flyout's last row. */
    connectionCount: () => board.connections.length,
  };
}
