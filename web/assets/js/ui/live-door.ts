// Whoever waits to be let in: a card of its own under the circles, there only
// while somebody waits. A press on its head folds it to one line. It takes no
// focus and covers no more of the board than it has to.

import { animMs, icon } from '../util.ts';
import { circle } from './menu.ts';

/** Somebody at the door. */
export type Asking = { name: string, answer: (yes: boolean) => void };

const TITLE = 'Waiting to join';
/** Somebody with no colour yet: they get one when they are let in. */
const NO_COLOR = '#6b6b6b';

/** `after`: the circles, whose place the card follows (live.css). */
export function initDoor(after: HTMLElement) {
  const card = document.createElement('section'), head = document.createElement('button');
  const title = document.createElement('span'), count = document.createElement('span');
  const fold = document.createElement('div'), list = document.createElement('div');
  card.id = 'live-door';
  card.hidden = true;
  card.setAttribute('aria-label', TITLE);
  head.type = 'button';
  head.className = 'door-head';
  title.textContent = TITLE;
  count.className = 'door-count';
  head.append(title, count, icon('i-chevron-right'));
  fold.className = 'door-fold';
  list.className = 'door-list';
  fold.append(list);
  // Said out loud, since nothing takes the focus when it comes.
  const spoken = document.createElement('div');
  spoken.className = 'vh';
  spoken.setAttribute('aria-live', 'polite');
  card.append(head, fold);
  after.after(card, spoken);

  const open = (on: boolean) => {
    card.classList.toggle('is-folded', !on);
    head.setAttribute('aria-expanded', String(on));
    fold.inert = !on;
  };
  open(true);
  head.addEventListener('click', () => open(card.classList.contains('is-folded')));

  const row = (who: Asking) => {
    const line = document.createElement('div'), name = document.createElement('span'), ends = document.createElement('div');
    line.className = 'door-row';
    name.className = 'door-name';
    name.textContent = name.title = who.name;
    ends.className = 'ask-row';
    for (const [word, yes] of [['Deny', false], ['Allow', true]] as const) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = word;
      btn.classList.toggle('primary', yes);
      btn.setAttribute('aria-label', `${word} ${who.name}`);
      btn.addEventListener('click', () => who.answer(yes));
      ends.append(btn);
    }
    line.append(circle({ name: who.name, color: NO_COLOR }), name, ends);
    return line;
  };

  /** The rows on screen. Kept, so one is never swapped from under a press. */
  const rows = new Map<Asking, HTMLElement>();
  let leaving = 0;
  return {
    paint(asking: readonly Asking[]) {
      if (!asking.length) {
        // The last row fades with the card.
        if (!rows.size) return;
        rows.clear();
        fold.inert = true;
        card.classList.add('is-going');
        leaving = window.setTimeout(() => { card.hidden = true; list.replaceChildren(); }, animMs('--dur-fast'));
        return;
      }
      if (!rows.size) {
        clearTimeout(leaving);
        list.replaceChildren();
        card.classList.remove('is-going');
        card.hidden = false;
        open(true);
      }
      for (const [who, line] of rows) if (!asking.includes(who)) { line.remove(); rows.delete(who); }
      for (const who of asking) {
        if (rows.has(who)) continue;
        const line = row(who);
        rows.set(who, line);
        list.append(line);
        spoken.textContent = `${who.name} wants to join`;
      }
      count.textContent = String(asking.length);
    },
  };
}
