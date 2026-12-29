// Undo/redo as command pairs, not snapshot diffs, which Blobs and two layouts
// would make enormous; callers write their own inverse. Toasts only from
// undoAction().

import { bus, markDirty } from './board-store.ts';
import { toast } from './notify.ts';
import type { ToastAction } from './notify.ts';
import {
  snapshot, recordStep, markerBack, markerForward, dropLastStep, resetTimeline,
  stepBack, stepForward, stepBackLabel, stepForwardLabel, isReplaying,
  setStackDropper, settleDrift, ledgerMoved, timelinePlaying, stepBehind, stepAhead, runMoved,
  dropOp, sealRun, foldSteps,
} from './timeline.ts';

/** One undo entry. `step` links to the timeline ledger; `weight` drives eviction. */
export type Command = {
  label: string,
  redo: () => void,
  undo: () => void,
  weight: number,
  step?: string | null,
};

const undoStack: Command[] = [];
const redoStack: Command[] = [];

// Two limits: count (200) and weight (50k items retained). Weight matters for
// whole-board operations that close over large snapshots.
const HISTORY_LIMIT = 200;
const WEIGHT_LIMIT = 50000;

/** What the undo stack currently holds on to, kept as a running total. */
let heldWeight = 0;

/** Groups being made (asOneStep()). */
let grouping = 0;

/** Drop the oldest entries until both limits are satisfied. Not inside a group,
 *  or a long one loses its own first changes. */
function trim() {
  if (grouping) return;
  while (undoStack.length > HISTORY_LIMIT ||
         (heldWeight > WEIGHT_LIMIT && undoStack.length > 1)) {
    // Never down to zero — one heavy entry is still worth keeping.
    heldWeight -= undoStack.shift()!.weight;
  }
}

/** Labels for the next undo/redo, or null. Falls back to the timeline ledger. */
export const historyState = () => ({
  // Falls back to the timeline record — a board reopened with history but an
  // empty stack must still show undo as available.
  undo: top(undoStack)?.label || stepBackLabel(),
  redo: top(redoStack)?.label || stepForwardLabel(),
});

/** Stack top. arr.at(-1) would be cleaner but needs Safari 15.4+. */
const top = <T>(stack: T[]): T | undefined => stack[stack.length - 1];

// Own event — markDirty() only emits on change, so it goes quiet after the first edit.
const historyChanged = () => bus.emit('history');

/** An undo or redo ran - said beside the buttons, since the change it made may
 *  be off screen. Its own event: 'history' also fires on every commit. */
const moved = (undo: boolean, label: string | null) => {
  if (label) bus.emit('history:moved', { undo, label });
};

/** Run `redo` now, push the inverse onto the undo stack. `weight` drives eviction. */
export function commit(
  label: string, redo: () => void, undo: () => void, weight = 1,
  rewind?: () => void,
) {
  // `rewind` is for a caller that already mutated (a drag end), so the snapshot
  // sees the before-state. A replay passes through; while the Timeline plays
  // nothing runs, and such a caller's board is put back.
  const replaying = isReplaying();
  if (replaying || timelinePlaying()) {
    // Nothing is recorded, so a declared rule dies with the change.
    dropOp();
    if (rewind) rewind();
    if (replaying) redo();
    else bus.emit('readonly');
    return { label, redo, undo, weight: 1 };
  }
  if (rewind) rewind();
  const before = snapshot();
  redo();
  // Step id kept on the entry; recordStep() merges runs, so consecutive
  // commands share an id — which is what undo() needs to move the marker.
  const step = recordStep(label, before);
  const held = Number.isFinite(weight) && weight > 1 ? Math.floor(weight) : 1;
  const cmd = { label, redo, undo, weight: held, step: step ? step.id : null };
  undoStack.push(cmd);
  heldWeight += held;
  trim();
  // The redo stack retains snapshots too, and a new command invalidates it.
  redoStack.length = 0;
  markDirty();
  historyChanged();
  return cmd;
}

/** commit(), folded into `prev` when it is just below and the timeline merged the
 *  steps: one undo for an editor session's saves or a held arrow. */
export function commitFolded(
  prev: Command | null, label: string, redo: () => void, undo: () => void,
  weight = 1, rewind?: () => void,
): Command {
  const cmd: Command = commit(label, redo, undo, weight, rewind);
  const at = undoStack.length - 1;
  if (prev && undoStack[at] === cmd && undoStack[at - 1] === prev && prev.step && prev.step === cmd.step) {
    undoStack.splice(at - 1, 1);
    heldWeight -= prev.weight;
    cmd.undo = prev.undo;
  }
  return cmd;
}

/**
 * Everything `work` commits, as one undo and one Timeline step called `label`.
 * `made` are commands already made that belong to it, taken in back to the first
 * that is not one of them. `work` may not await: an edit by hand in between would
 * be folded in too.
 */
export function asOneStep<T>(label: string, work: () => T, made: readonly Command[] = []): T {
  let from = undoStack.length;
  while (from > 0 && made.includes(undoStack[from - 1])) from -= 1;
  // By the entry below and not by index, which a takeBack() may move.
  const below = undoStack[from - 1];
  // Or its first change folds into the step before it, which is somebody else's.
  sealRun();
  grouping++;
  try {
    return work();
  } finally {
    grouping--;
    const parts = undoStack.splice(below ? undoStack.lastIndexOf(below) + 1 : 0);
    if (parts.length > 1) {
      undoStack.push({
        label,
        redo: () => { for (const cmd of parts) cmd.redo(); },
        undo: () => { for (const cmd of [...parts].reverse()) cmd.undo(); },
        weight: parts.reduce((sum, cmd) => sum + cmd.weight, 0),
        step: foldSteps(new Set(parts.flatMap(cmd => cmd.step ?? [])), label),
      });
      historyChanged();
    } else {
      undoStack.push(...parts);
    }
    trim();
    sealRun();
  }
}

/** Opaque token for the current stack top. Compare before/after to detect whether a commit happened; takeBack() is its consumer. */
export const lastCommand = () => top(undoStack) || null;

/** An Undo button for a receipt, taken right after the commit; it works only
 *  while that change is still on top. */
export function undoAction(): ToastAction | undefined {
  const cmd = lastCommand();
  if (!cmd) return undefined;
  return {
    label: 'Undo',
    run: () => {
      if (top(undoStack) === cmd) undo();
      else toast('Something else has changed since. Undo by the bin steps back one at a time');
    },
  };
}

/** Erase `cmd` if still on top, with no redo; false when something came after. */
export function takeBack(cmd: Command | null) {
  if (!cmd || top(undoStack) !== cmd) return false;
  undoStack.pop();
  settleDrift();
  cmd.undo();
  // Erase from the timeline too, or a cancelled note leaves a dot on the strip.
  dropLastStep(cmd.step ?? null);
  ledgerMoved();
  heldWeight -= cmd.weight;
  markDirty();
  historyChanged();
  return true;
}

/**
 * Run one side of `cmd` and keep the ledger on the result; `known` says its step
 * is still there. A run is several entries and one step: within it the step is
 * rewritten, and only the last entry moves the marker. A step folded away is
 * recorded as a new change.
 */
function moveAlong(
  cmd: Command, run: () => void, known: boolean,
  next: Command | undefined, marker: () => void,
) {
  if (known) {
    run();
    if (next?.step === cmd.step) runMoved();
    else marker();
  } else {
    const before = snapshot();
    run();
    cmd.step = recordStep(cmd.label, before)?.id ?? null;
  }
  ledgerMoved();
}

export function undo() {
  const cmd = undoStack.pop();
  // Stack empty — fall through to the persistent timeline record. Stack is
  // tried first because its entries are finer-grained than timeline steps
  // (one step = a whole run of small changes).
  if (!cmd) {
    const label = stepBackLabel();
    if (!stepBack()) return false;
    markDirty();
    historyChanged();
    moved(true, label);
    return true;
  }
  // Drift is written down before the closure runs and the ledger is resynced
  // after it, so what the closure undoes is never mistaken for drift.
  settleDrift();
  moveAlong(cmd, cmd.undo, stepBehind(cmd.step), top(undoStack), markerBack);
  heldWeight -= cmd.weight;
  redoStack.push(cmd);
  markDirty();
  historyChanged();
  moved(true, cmd.label);
  return true;
}

export function redo() {
  const cmd = redoStack.pop();
  // Mirror of undo()'s fall-through: redo past a refresh uses the timeline too.
  if (!cmd) {
    const label = stepForwardLabel();
    if (!stepForward()) return false;
    markDirty();
    historyChanged();
    moved(false, label);
    return true;
  }
  settleDrift();
  const resuming = top(undoStack);
  // Inside a run the step is behind the marker; entering one, it is ahead.
  const inRun = !!cmd.step && resuming?.step === cmd.step;
  moveAlong(cmd, cmd.redo, inRun ? stepBehind(cmd.step) : stepAhead(cmd.step), resuming, markerForward);
  undoStack.push(cmd);
  heldWeight += cmd.weight;
  markDirty();
  historyChanged();
  moved(false, cmd.label);
  return true;
}

/** Drop the closure stacks, keep the ledger: after a replay they describe a
 *  board that no longer exists. */
export function dropStacks() {
  emptyStacks();
  historyChanged();
}

function emptyStacks() {
  undoStack.length = 0;
  redoStack.length = 0;
  heldWeight = 0;
}

// Injected because timeline.ts cannot import this module (cyclic). Wired here
// rather than from main.ts so the test suite has it too.
setStackDropper(dropStacks);

/** Forget everything. A new board has nothing to take back. */
export function clearHistory() {
  emptyStacks();
  // Ledger restarts from the current board. A layout switch does not come
  // here: it drops the stacks alone (setBoardMode calls dropStacks).
  resetTimeline();
  historyChanged();
}

/** Current held weight — exposed for the eviction test, not app surface. */
export const historyWeight = () => heldWeight;

/** Stack depths. Separate from historyState() so the hot path stays label-only. */
export const historyDepth = () => ({ undo: undoStack.length, redo: redoStack.length });
