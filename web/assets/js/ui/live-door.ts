// Whoever waits for the owner's yes, to be let in or to add a big file: in the
// Collaborate box while that is open, and otherwise a card of its own under the people's
// button, which a press on its head folds to one line. It takes no focus.

import { animMs, icon } from '../util.ts';
import { circle, panelHost } from './menu.ts';

/** Somebody at the door, or on the board already (`color`) with a file: `says` is what for.
 *  `looks`: they came by the link to look. */
export type Asking = { name: string, color?: string, says?: string, looks?: boolean, answer: (yes: boolean) => void };

const TITLE = 'Waiting to join', MIXED = 'Waiting for you', FULL = 'The board is full';
/** Somebody with no colour yet: they get one when they are let in. */
const NO_COLOR = '#6b6b6b';

/** `side`: the place under the people's button (live.css). */
export function initDoor(side: HTMLElement) {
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
  side.prepend(card, spoken);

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
    name.textContent = name.title = who.says ? `${who.name}: ${who.says}` : who.name;
    // Said only where one is the whole list (live.css).
    if (!who.says) name.append(Object.assign(document.createElement('span'), { className: 'door-says', textContent: ' wants to join' }));
    if (who.looks)name.append(Object.assign(document.createElement('small'), { textContent: 'To look' }));
    line.classList.toggle('is-file', !!who.says);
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
    line.append(circle({ name: who.name, color: who.color ?? NO_COLOR }), name, ends);
    return line;
  };

  /** The rows on screen. Kept, so one is never swapped from under a press. */
  const rows = new Map<Asking, HTMLElement>();
  let leaving = 0;
  /** In the open modal, if one is: what is outside it can be neither seen nor pressed. */
  const home = () => {
    const host = panelHost(), at = host === document.body ? side : host.querySelector('#collab-door') ?? host;
    if (card.parentElement === at) return;
    if (at === side) side.prepend(card, spoken); else at.append(card, spoken);
    if (inBox()) open(true);
  };
  const inBox = () => card.parentElement?.id === 'collab-door';
  // Only while somebody waits.
  const modals = new MutationObserver(home);
  return {
    /** `full`: there is no room for anybody more. */
    paint(asking: readonly Asking[], full = false) {
      if (!asking.length) {
        // The last row fades with the card.
        if (!rows.size) return;
        rows.clear();
        modals.disconnect();
        fold.inert = true;
        // The box closes over its place at once.
        if (inBox()) { card.hidden = true; list.replaceChildren(); return; }
        card.classList.add('is-going');
        leaving = window.setTimeout(() => { card.hidden = true; list.replaceChildren(); }, animMs('--dur-fast'));
        return;
      }
      if (!rows.size) {
        home();
        modals.observe(document.documentElement, { subtree: true, attributeFilter: ['open'] });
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
        spoken.textContent = `${who.name} ${who.says ? `wants to add ${who.says}` : who.looks ? 'wants to look' : 'wants to join'}`;
      }
      const shut = full && asking.some(who => !who.says);
      for (const [who, line] of rows) { const yes = line.querySelector<HTMLButtonElement>('.primary'); if (yes) yes.disabled = full && !who.says; }
      card.classList.toggle('is-one', asking.length === 1 && !shut);
      title.textContent = shut ? FULL : asking.some(who => who.says) ? MIXED : TITLE;
      count.textContent = shut ? '' : String(asking.length);
    },
  };
}
