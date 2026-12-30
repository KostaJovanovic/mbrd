// Toast and busy-bar, callable from layers below the UI.
// Unwired (test, worker, pre-boot): every call is a safe no-op.
// No DOM here — ui/overlays.ts owns the rendering. main.ts wires via setOverlays().

export type ToastKind = '' | 'error';

export interface BusyJob {
  label(text: string): void;
  step(done: number, total: number): void;
  end(): void;
}

export interface BusyOptions {
  onCancel?: (() => void) | null;
}

/** The one button a toast can carry: Undo on a removal, or the next step a
 *  message asks for (Export, Reload, Connect) so it is a press and not an errand. */
export type ToastAction = {
  label: string,
  run: () => void,
  /** Called once when the line leaves without its button pressed: the moment
   *  an Undo can no longer be asked for, and a deferred removal may happen. */
  gone?: () => void,
  /** Up until it is pressed or closed by hand, with a close button of its own. */
  stays?: boolean,
  /** A second, quieter answer. A line that stays then has no close button: it is
   *  a question, and goes when it is answered. */
  other?: { label: string, run: () => void },
};

export interface Overlays {
  /** Answers what takes the line away early. */
  toast(msg: string, kind?: ToastKind, action?: ToastAction): (() => void) | void;
  busy(label?: string, opts?: BusyOptions): BusyJob;
}

const NOWHERE: BusyJob = Object.freeze({
  label(): void {},
  step(): void {},
  end(): void {},
});

let overlays: Overlays | null = null;

export function setOverlays(impl: Overlays | null): void {
  overlays = impl;
}

let hear: ((msg: string, kind: ToastKind) => void) | null = null;

/** Hear every toast as well, or null to stop. How an AI app's call learns what
 *  the app said about it (ui/mcp.ts). */
export function onToast(fn: typeof hear): void {
  hear = fn;
}

export function toast(msg: string, kind: ToastKind = '', action?: ToastAction): () => void {
  hear?.(msg, kind);
  // No toast to hold the Undo: the removal it was waiting on happens now.
  if (!overlays) action?.gone?.();
  return overlays?.toast(msg, kind, action) ?? (() => {});
}

// Once-per-reason toast when a preview (PDF page, video frame, etc.) fails.
const saidNoPreview = new Set<string>();

export function noPreview(subject: string, why: unknown): void {
  const message = why instanceof Error ? why.message : String(why ?? '');
  const reason = message.trim().slice(0, 100) || 'no reason given';
  if (saidNoPreview.has(reason)) return;
  saidNoPreview.add(reason);
  toast(`No ${subject} preview - ${reason}`, 'error');
}

// Firefox strict mode / Safari Lockdown silently blank canvas reads.
let saidCanvasBlocked = false;

export function canvasBlocked(): void {
  if (saidCanvasBlocked) return;
  saidCanvasBlocked = true;
  toast('This browser is blocking canvas reads for this site, so previews cannot be made - '
    + 'turn off strict tracking protection here and reload', 'error');
}

// Catch async command rejections and toast them. Sync throws are left for the console.
export function runCommand(result: unknown, what = 'That'): void {
  // SAFETY: widens only to read .then. ?. covers null and undefined, and any other value can be read.
  if (typeof (result as { then?: unknown } | null)?.then !== 'function') return;
  // SAFETY: the check above found a then(), and no module under web/assets/js defines
  // one, so this is a native Promise with catch().
  (result as Promise<unknown>).catch((err: unknown) => {
    console.warn('[mbrd] command failed', err);
    toast(`${what} did not work`, 'error');
  });
}

export function busy(label = 'Working', opts: BusyOptions = {}): BusyJob {
  return overlays?.busy(label, opts) ?? NOWHERE;
}
