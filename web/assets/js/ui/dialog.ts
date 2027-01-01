// Modal dialog replacing confirm(). Three answers (go / keep / cancel), styled
// to the board, no "localhost says". Reaches document only inside ask(), so
// storage.ts can import it without a browser.

import { setMarked } from './wordmark.ts';
import { onTouch } from '../canvas/viewport.ts';
import { animMs, readToken, reducedMotion } from '../util.ts';

/** Which button was pressed, for the question that has buttons. */
export type Answer = 'go' | 'keep' | 'cancel';

/** The one box, for the question that has one. All of it is optional. */
export interface AskField {
  value?: string;
  placeholder?: string;
  type?: string;
  maxLength?: number;
  /** A phone's keyboard starts in capitals. */
  capitals?: boolean;
  /** Rewrites what is in the box as it is typed. */
  tidy?: (text: string, deleting: boolean) => string;
}

/** What a caller may ask for. Everything falls back to DEFAULTS. */
export interface AskOptions {
  title?: string;
  body?: string;
  go?: string;
  cancel?: string;
  keep?: string;
  /** What `keep` does, with the question left up: it is no answer then. */
  aside?: () => void;
  field?: AskField | null;
  /** Whether `go` is styled as danger. Defaults to true unless a field is present. */
  danger?: boolean;
  /** Aborted, the question goes away and answers as Cancel does. */
  signal?: AbortSignal;
}

/** The same, once the defaults have been folded in - nothing is missing here. */
type AskSettled = Required<Omit<AskOptions, 'field' | 'danger' | 'signal' | 'aside'>>
  & { field: AskField | null, aside?: () => void, danger?: boolean, signal?: AbortSignal };

const DEFAULTS: Omit<AskSettled, 'danger' | 'signal'> = { title: 'Are you sure?', body: '', go: 'Yes', cancel: 'Cancel', keep: '', field: null };

/** Nothing is open twice: a second ask() while one is up waits for it. */
let current: Promise<Answer | string | null> | null = null;

/** Show the dialog. Without a field: resolves to 'go' | 'keep' | 'cancel'.
 * With a field: resolves to the trimmed input string, or null on any exit.
 * No document (test/node) resolves to 'cancel'. */
export function ask(opts?: AskOptions & { field?: null }): Promise<Answer>;
export function ask(opts: AskOptions & { field: AskField }): Promise<string | null>;
export async function ask(opts: AskOptions = {}): Promise<Answer | string | null> {
  if (typeof document === 'undefined') return 'cancel';
  // SAFETY: #ask is a <dialog> in index.html. The showModal duck-type test below sends a
  // browser without <dialog> support to 'cancel'.
  const el = document.getElementById('ask') as HTMLDialogElement | null;
  if (!el || typeof el.showModal !== 'function') return 'cancel';

  // Serialise: two competing focus traps is a trap.
  while (current) await current;
  if (opts.signal?.aborted) return opts.field ? null : 'cancel';

  const o = { ...DEFAULTS, ...opts };
  const done = openWith(el, o);
  current = done;
  try {
    return await done;
  } finally {
    current = null;
  }
}

/** How a box departs from the usual, for the one that does. */
interface ModalOptions {
  /** True while a click on the backdrop must not close the box. */
  hold?: () => boolean;
}

/**
 * Show a <dialog> modally; resolves when it closes. A click on the backdrop
 * cancels. `wire` adds listeners and passes `signal` to each, so none outlives
 * the box; `close` is the one exit for its buttons. The box is open when this
 * returns, so focus or measure before awaiting.
 */
export function openModal(
  el: HTMLDialogElement,
  wire: (signal: AbortSignal, close: () => void) => void,
  { hold = () => false }: ModalOptions = {},
): Promise<void> {
  return new Promise<void>(resolve => {
    const life = new AbortController();
    const { signal } = life;
    const close = () => el.close();
    el.addEventListener('click', e => { if (e.target === el && !hold()) close(); }, { signal });
    el.addEventListener('close', () => { life.abort(); resolve(); }, { signal });
    wire(signal, close);
    el.showModal();
  });
}

/** The rows on show in the Cloud box or the Collaborate box. */
export const rowsOf = (box: HTMLElement) =>
  [...box.querySelectorAll<HTMLElement>('.rows :is(button, .check, .ctx-person)')].filter(n => n.getClientRects().length);

/** One of those from the size it had to the one it has now, as the export box grows
 *  (grow(), ui/export-options.ts): the flowers go ahead, the new rows come last. */
export function resize(box: HTMLElement, was: number, before: Set<HTMLElement>) {
  const now = box.offsetHeight, ms = animMs();
  if (!box.isConnected || !now || now === was || !ms || reducedMotion()) return;
  const easing = readToken('--ease') || 'ease';
  const height = [`${was}px`, `${now}px`];
  box.animate({ height, overflow: ['hidden', 'hidden'] }, { duration: ms, easing });
  box.querySelector('.credits-flora')?.animate({ height }, { duration: ms * 0.7, easing });
  for (const row of rowsOf(box)) {
    if (!before.has(row)) row.animate([{ opacity: 0, offset: 0 }], { duration: ms, delay: ms / 2, easing, fill: 'backwards' });
  }
}

/** The boxes holding the strip and the toasts, the last one with them, and their place in the page. */
const holders: HTMLDialogElement[] = [];
let seat: Comment | null = null;

/** The waiting strip and the toasts, in a box while it is up: outside it they are under
 *  the backdrop, Cancel and Undo out of reach. Answers what puts them back, in any order:
 *  a box that opens another as it closes lets go only after that one holds them. */
export function holdStatus(dlg: HTMLDialogElement): () => void {
  // Both are in index.html, and in the copy at /collage.
  const status = [document.getElementById('busy')!, document.getElementById('toast')!];
  if (!seat) status[0].before(seat = document.createComment(''));
  holders.push(dlg);
  dlg.append(...status);
  return () => {
    holders.splice(holders.indexOf(dlg), 1);
    const last = holders[holders.length - 1];
    if (!last) { seat?.replaceWith(...status); seat = null; }
    else if (status[0].parentNode !== last) last.append(...status);
  };
}

async function openWith(el: HTMLDialogElement, o: AskSettled): Promise<Answer | string | null> {
  // All six child elements live inside #ask in index.html.
  const title = document.getElementById('ask-title')!;
  const body = document.getElementById('ask-body')!;
  const go = document.getElementById('ask-go')!;
  const cancel = document.getElementById('ask-cancel')!;
  const keep = document.getElementById('ask-keep')!;
  // SAFETY: #ask-field is the <input> inside #ask in index.html, the same markup block as
  // the elements above.
  const field = document.getElementById('ask-field') as HTMLInputElement;

  // setMarked: textContent + the app name in its typeface (see wordmark.ts).
  setMarked(title, o.title);
  setMarked(body, o.body);
  body.hidden = !o.body;
  setMarked(go, o.go);
  setMarked(cancel, o.cancel);
  setMarked(keep, o.keep);
  // Keep button hidden when unused, and Cancel when a question passes '' for
  // it: Escape and the backdrop still answer 'cancel'.
  keep.hidden = !o.keep;
  cancel.hidden = !o.cancel;
  // And no `go` while there is nothing to do but wait or give up.
  go.hidden = !o.go;

  field.hidden = !o.field;
  // Set type before value — a colour input sanitises '' to #000000 otherwise.
  field.type = o.field?.type ?? 'text';
  field.value = o.field?.value ?? '';
  field.placeholder = o.field?.placeholder ?? '';
  // Shared element outlives each question — clear stale maxLength.
  if (o.field?.maxLength) field.maxLength = o.field.maxLength;
  else field.removeAttribute('maxlength');
  field.autocapitalize = o.field?.capitals ? 'characters' : '';
  // Danger styling: on by default for button questions, off for field questions.
  const danger = o.danger ?? !o.field;
  go.classList.toggle('danger', danger);
  go.classList.toggle('primary', !danger);

  // Escape and the backdrop leave this at 'cancel'. A getter, because tsc
  // narrows a `let` to its initial value and cannot see the closure set it.
  let answer: Answer = 'cancel';
  const answered = (): Answer => answer;
  const closed = openModal(el, (signal, close) => {
    const pick = (choice: Answer) => () => { answer = choice; close(); };
    go.addEventListener('click', pick('go'), { signal });
    cancel.addEventListener('click', pick('cancel'), { signal });
    keep.addEventListener('click', o.aside ?? pick('keep'), { signal });
    o.signal?.addEventListener('abort', close, { signal });
    const tidy = o.field?.tidy;
    if (tidy) field.addEventListener('input', e => {
      const deleting = e instanceof InputEvent && e.inputType.startsWith('delete');
      const next = tidy(field.value, deleting);
      if (next === field.value) return;
      // The caret stays behind the same letter.
      const at = tidy(field.value.slice(0, field.selectionStart ?? undefined), deleting).length;
      field.value = next;
      field.setSelectionRange(at, at);
    }, { signal });
    // Enter in the field acts as go.
    field.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); pick('go')(); }
    }, { signal });
    // With only Cancel on it somebody waits, and a press beside it is not giving up.
  }, { hold: () => !o.go });
  // Focus: field → the input; touch → the dialog itself (no highlighted
  // button on a device with no Enter key); desktop → cancel (safe default
  // against an accidental Enter that would destroy work).
  if (o.field) {
    field.focus();
  } else if (onTouch()) {
    // -1 makes focus() work but keeps it out of the tab order.
    el.tabIndex = -1;
    el.focus();
  } else {
    // With no Cancel, the answer that is not `go`: the safer of the two.
    (cancel.hidden ? (keep.hidden ? go : keep) : cancel).focus();
  }
  await closed;
  // Field question → typed string or null; button question → Answer.
  return o.field ? (answered() === 'go' ? field.value.trim() : null) : answered();
}
