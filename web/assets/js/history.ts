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
  dropOp, sealRun, foldSteps, lastRecorded, stepDelta,
} from './timeline.ts';
import type { Delta } from './timeline.ts';

/** One undo entry. `step` links to the timeline ledger; `weight` drives eviction. */
export type Command = {
  label: string,
  redo: () => void,
  undo: () => void,
  weight: number,
  step?: string | null,
  /** Made while other people were on the board: see setApart(). */
  apart?: true,
  /** Changed a board that is not on screen too, which its difference does not say:
   *  it cannot be undone while other people are on them. */
  across?: true,
};

/**
 * While other people are on the board (live/), each person undoes only their own
 * steps, and only where nobody has changed the same since. A command's own
 * closures cannot do that, as some put whole lists back, so its difference is laid
 * the other way instead (`lay`, from live/lay.ts), and what that does is recorded
 * as a new step: the ones between are not this person's to pass over.
 */
let lay: ((delta: Delta, back: boolean) => void) | null = null;
/** Cards on their way to where somebody else put them are put there first. */
let land: (() => void) | null = null;

export function setApart(fn: typeof lay, still: typeof land = null) {
  land = still;
  if (fn && !lay) {
    // What is on the stack already, an entry a step: a run is several.
    const kept: Command[] = [];
    for (const cmd of undoStack) {
      const delta = stepDelta(cmd.step);
      if (!delta || cmd.across) continue;
      if (kept[kept.length - 1]?.step === cmd.step) kept.pop();
      kept.push(tiedTo(cmd, delta));
    }
    emptyStacks();
    undoStack.push(...kept);
    for (const cmd of kept) heldWeight += cmd.weight;
  }
  // Its commands go with it: they are laid by what is being taken away.
  if (!fn && lay) emptyStacks();
  lay = fn;
  historyChanged();
}

/** `cmd` with its two ways laid by its difference. The look has no list to put
 *  back, and nobody's part of one: its own closures stay. */
function tiedTo(cmd: Command, delta: Delta): Command {
  if (!delta.items && !delta.desktop && !delta.trash && !delta.rest?.connections) return cmd;
  return { ...cmd, apart: true, undo: () => lay?.(delta, true), redo: () => lay?.(delta, false) };
}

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
  undo: top(undoStack)?.label || (lay ? null : stepBackLabel()),
  redo: top(redoStack)?.label || (lay ? null : stepForwardLabel()),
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
  land?.();
  if (rewind) rewind();
  const before = snapshot();
  redo();
  // Step id kept on the entry; recordStep() merges runs, so consecutive
  // commands share an id — which is what undo() needs to move the marker.
  const step = recordStep(label, before);
  const held = Number.isFinite(weight) && weight > 1 ? Math.floor(weight) : 1;
  const did = lay ? lastRecorded() : null;
  const plain: Command = { label, redo, undo, weight: held, step: step ? step.id : null };
  const cmd = did ? tiedTo(plain, did) : plain;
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
    const { undo: last, redo: next } = cmd;
    cmd.undo = cmd.apart ? () => { last(); prev.undo(); } : prev.undo;
    if (cmd.apart) cmd.redo = () => { prev.redo(); next(); };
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
        ...(parts.some(cmd => cmd.apart) ? { apart: true as const } : null),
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
  land?.();
  settleDrift();
  // Somebody else's step may have come after it, and stays.
  if (cmd.apart && !stepBehind(cmd.step)) {
    moveAlong(cmd, cmd.undo, false, undefined, markerBack);
  } else {
    cmd.undo();
    // Erase from the timeline too, or a cancelled note leaves a dot on the strip.
    dropLastStep(cmd.step ?? null);
    ledgerMoved();
  }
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
    if (lay) return false;
    const label = stepBackLabel();
    if (!stepBack()) return false;
    markDirty();
    historyChanged();
    moved(true, label);
    return true;
  }
  land?.();
  // Drift is written down before the closure runs and the ledger is resynced
  // after it, so what the closure undoes is never mistaken for drift.
  settleDrift();
  moveAlong(cmd, cmd.undo, !lay && stepBehind(cmd.step), top(undoStack), markerBack);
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
    if (lay) return false;
    const label = stepForwardLabel();
    if (!stepForward()) return false;
    markDirty();
    historyChanged();
    moved(false, label);
    return true;
  }
  land?.();
  settleDrift();
  const resuming = top(undoStack);
  // Inside a run the step is behind the marker; entering one, it is ahead.
  const inRun = !!cmd.step && resuming?.step === cmd.step;
  moveAlong(cmd, cmd.redo, !lay && (inRun ? stepBehind(cmd.step) : stepAhead(cmd.step)), resuming, markerForward);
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
