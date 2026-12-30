// Who is on the board, at the top right while it is open to others: a circle for
// each person, and the menu they open. The owner's menu is also Collaborate in
// the sidebar, which is the way in while nobody hosts. For a guest as well.

import { el } from '../util.ts';
import type { Person } from '../live/protocol.ts';
import { circle, close, menuButton, openAnchored, putPeople } from './menu.ts';
import type { MenuEntry } from './menu.ts';

/** Circles before the rest are a number. */
const MOST = 5;
const LABEL = 'People on this board';
/** Between the button and its menu, as under the rest of that corner (live.css). */
const GAP = 12;

export type PeopleRows = {
  /** What the owner can do to somebody, or nothing. */
  remove?: (id: string) => void,
  /** The rows under the names. */
  foot: () => MenuEntry[],
};

/** `idle` is the menu while nobody hosts. */
export function initPeople(idle: () => MenuEntry[] = () => []) {
  // In index.html.
  // SAFETY: #people is a <button> there.
  const bar = el('people') as HTMLButtonElement;
  let people: Person[] = [], rows: PeopleRows | null = null, from: Element = bar;

  const entries = (): MenuEntry[] => (rows ? [
    ...people.map(p => ({
      label: p.name, face: { id: p.id, name: p.name, color: p.color },
      // The board they are in, when it is one inside this one.
      accel: [p.where, p.role === 'host' ? 'Host' : p.role === 'look' ? 'Looking' : ''].filter(Boolean).join(', ') || undefined,
      ends: rows?.remove && p.role !== 'host' ? [{ label: 'Remove', action: () => rows?.remove?.(p.id) }] : [],
    })),
    { sep: true },
    ...rows.foot(),
  ] : idle());
  /** Under `at`: the circles, or the row in the sidebar. */
  const open = (at: Element = bar, instant = false) => {
    from = at;
    const mid = { left: innerWidth / 2, right: innerWidth / 2, top: innerHeight / 3, bottom: innerHeight / 3 };
    // The row is not on screen when the S box asked.
    const { left, right, top, bottom } = at.getClientRects().length ? at.getBoundingClientRect() : mid;
    // Level with the chat's button, which has the corner.
    const corner = at === bar ? el('chat-btn')?.getBoundingClientRect().right : 0;
    openAnchored({ left, right, top, bottom: bottom + GAP, ...(corner ? { bounds: { left: 0, right: corner } } : null) }, entries(), {
      label: rows ? LABEL : 'Collaborate', focus: true, owner: at, instant,
    });
  };
  const isOpen = () => document.querySelector('#ctx-menu:not(.is-leaving)')?.getAttribute('aria-label') === LABEL;
  menuButton(bar, () => { open(); });
  bar.setAttribute('aria-haspopup', 'menu');
  bar.setAttribute('aria-label', LABEL);

  return {
    /** `next` null: nobody hosts, and there are no circles. */
    paint(list: Person[], next: PeopleRows | null) {
      people = list;
      rows = next;
      bar.hidden = !next;
      // What else has that corner moves over (live.css).
      document.documentElement.classList.toggle('has-people', !!next);
      if (!next) { if (isOpen()) close(); return; }
      const more = list.length - MOST;
      bar.replaceChildren(...list.slice(0, more > 0 ? MOST - 1 : MOST).map(circle));
      if (more > 0) {
        const rest = document.createElement('span');
        rest.className = 'live-more';
        rest.textContent = `+${more + 1}`;
        bar.append(rest);
      }
      bar.title = list.map(p => p.name).join(', ');
      if (isOpen() && !putPeople(entries())) open(from, true);
    },
    open,
  };
}
