// The circles at the top right, one for each person on the board, and the list
// they open. For the owner and for a guest both; what is under the names differs.

import { el } from '../util.ts';
import { onNarrowScreen } from '../canvas/viewport.ts';
import type { Person } from '../live/protocol.ts';
import { circle, close, menuButton, openAnchored } from './menu.ts';
import type { MenuEntry } from './menu.ts';

/** Circles before the rest are a number. */
const MOST = 5;
const LABEL = 'People on this board';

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

  const entries = (): MenuEntry[] => [
    ...people.map(p => ({
      label: p.name, face: { name: p.name, color: p.color },
      accel: p.role === 'host' ? 'Host' : p.role === 'look' ? 'Looking' : undefined,
      end: rows?.remove && p.role !== 'host' ? { label: 'Remove', action: () => rows?.remove?.(p.id) } : undefined,
    })),
    { sep: true },
    ...(rows?.foot() ?? []),
  ];
  const open = (instant = false) => openAnchored(bar.getBoundingClientRect(), entries(), {
    label: LABEL, focus: true, owner: bar, instant, sheet: onNarrowScreen(),
  });
  const isOpen = () => document.querySelector('#ctx-menu:not(.is-leaving)')?.getAttribute('aria-label') === LABEL;
  menuButton(bar, () => open());

  return {
    /** `next` null takes the bar away. */
    paint(list: Person[], next: PeopleRows | null) {
      people = list;
      rows = next;
      bar.hidden = !next;
      const more = list.length - MOST;
      bar.replaceChildren(...list.slice(0, more > 0 ? MOST - 1 : MOST).map(circle));
      if (more > 0) {
        const rest = document.createElement('span');
        rest.className = 'live-more';
        rest.textContent = `+${more + 1}`;
        bar.append(rest);
      }
      bar.title = list.map(p => p.name).join(', ');
      if (!isOpen()) return;
      if (next) open(true); else close();
    },
    open,
  };
}
