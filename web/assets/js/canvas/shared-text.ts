// A text several people have open at once, as an editor sees it. The note's and
// the document's editor ask share() when they open; live/texts.ts answers while
// the board is open to others (injected: it is above this layer). Null, and an
// editor writes its text alone as it always did.

/** A text as characters, a newline between two lines, and the look of each. `looks`
 *  is empty for a text with none. */
export type Flat = { text: string, looks: readonly string[], align?: string };

/** Somebody else in the same text. */
export type Caret = { who: string, name: string, color: string, from: number, to: number };

export type TextEvents = {
  /** Show this instead: somebody else wrote, or an undo ran. `move` says where a
   *  place in the old text is in the new, and `at` where an undo changed it. */
  take(now: Flat, move: (pos: number) => number, at?: number): void,
  carets(list: readonly Caret[]): void,
  /** The board is this person's alone again, and so is what the editor holds. */
  ended(): void,
};

export type SharedText = {
  /** The text after a change made in this editor, whose caret is at `caret`. */
  edit(now: Flat, caret: number): void,
  caret(from: number, to: number): void,
  /** Hold back what others write, while a keyboard is composing a word. */
  hold(on: boolean): void,
  undo(): void,
  redo(): void,
  readonly canUndo: boolean,
  readonly canRedo: boolean,
  /** Others are in it now, or have written since it was opened here. */
  readonly along: boolean,
  readonly others: number,
  /** Leave it, with the text as it is now; `discard` takes back what was typed here first,
   *  and with `own` the editor writes the card itself. */
  close(discard?: boolean, own?: boolean): Flat,
};

type Share = (id: string, kind: 'note' | 'doc', now: Flat, on: TextEvents) => SharedText | null;
let share: Share | null = null, flush: (() => Promise<void>) | null = null;
export function setTextShare(fn: Share | null, flushing: typeof flush = null) { share = fn; flush = flushing; }
export const shareText: Share = (...args) => share?.(...args) ?? null;
/** What everybody has written so far on its cards now, where this machine is the one that writes them. */
export const flushTexts = async () => { await flush?.(); };

/** Somebody's caret on a page: a line in their colour with their name over it.
 *  `at` is a box on screen, `page` what the caret is put into. */
export function paintCarets(page: HTMLElement, carets: readonly Caret[], boxOf: (pos: number) => DOMRect | null) {
  const had = new Map([...page.querySelectorAll<HTMLElement>(':scope > .text-caret')].map(el => [el.dataset.who ?? '', el]));
  const own = page.getBoundingClientRect(), scale = own.width / (page.offsetWidth || 1) || 1;
  for (const c of carets) {
    const box = boxOf(c.to);
    if (!box) continue;
    let el = had.get(c.who);
    had.delete(c.who);
    if (!el) {
      el = document.createElement('span');
      el.className = 'text-caret';
      el.dataset.who = c.who;
      el.setAttribute('aria-hidden', 'true');
      el.append(document.createElement('b'));
      page.append(el);
    }
    // SAFETY: made with one three lines up.
    const name = el.firstElementChild as HTMLElement;
    name.textContent = c.name;
    el.style.setProperty('--live', c.color);
    const x = (box.left - own.left) / scale + page.scrollLeft, y = (box.top - own.top) / scale + page.scrollTop;
    const place = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    // The name shows while they write, and goes while they are still (live.css).
    if (el.style.transform !== place) { for (const a of name.getAnimations()) a.currentTime = 0; }
    el.style.transform = place;
    el.style.height = `${(box.height / scale).toFixed(1)}px`;
  }
  for (const el of had.values()) el.remove();
}
