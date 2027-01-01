// Who is on the board, at the top right while it is open to others: a circle for
// each person, and the menu they open. Its rows are also in the Collaborate box
// (ui/collab-box.ts), which is the way in while nobody hosts. For a guest as well.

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

export function initPeople() {
  // In index.html.
  // SAFETY: #people is a <button> there.
  const bar = el('people') as HTMLButtonElement;
  let people: Person[] = [], rows: PeopleRows | null = null;

  const entries = (): MenuEntry[] => (rows ? [
    ...people.map(p => ({
      label: p.name, face: { id: p.id, name: p.name, color: p.color },
      // The board they are in, when it is one inside this one.
      accel: [p.where, p.role === 'host' ? 'Host' : p.role === 'look' ? 'Looking' : ''].filter(Boolean).join(', ') || undefined,
      ends: rows?.remove && p.role !== 'host' ? [{ label: 'Remove', action: () => rows?.remove?.(p.id) }] : [],
    })),
    { sep: true },
    ...rows.foot(),
  ] : []);
  const open = (instant = false) => {
    const { left, right, top, bottom } = bar.getBoundingClientRect();
    // Level with the chat's button, which has the corner.
    const corner = el('chat-btn')?.getBoundingClientRect().right;
    openAnchored({ left, right, top, bottom: bottom + GAP, ...(corner ? { bounds: { left: 0, right: corner } } : null) }, entries(), {
      label: LABEL, focus: true, owner: bar, instant,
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
      if (isOpen() && !putPeople(entries())) open(true);
    },
    /** What the circles open, for the Collaborate box. */
    entries,
  };
}
