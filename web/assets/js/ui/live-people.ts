// The one place for everything about other people, at the top right: a button to
// host or join, then a circle for each person on the board, and the list they open, with
// whoever is asking to come in at its top. For the owner and for a guest both.

import { el, icon } from '../util.ts';
import { onNarrowScreen } from '../canvas/viewport.ts';
import type { Person } from '../live/protocol.ts';
import { circle, close, menuButton, openAnchored } from './menu.ts';
import type { MenuEntry } from './menu.ts';

/** Circles before the rest are a number. */
const MOST = 5;
const LABEL = 'People on this board', IDLE = 'Host or join a board';
/** Somebody with no colour yet: they get one when they are let in. */
const NO_COLOR = '#6b6b6b';

/** Somebody at the door. */
export type Asking = { name: string, answer: (yes: boolean) => void };

export type PeopleRows = {
  /** What the owner can do to somebody, or nothing. */
  remove?: (id: string) => void,
  asking?: readonly Asking[],
  /** The rows under the names. */
  foot: () => MenuEntry[],
};

/** `idle` is the menu while nobody hosts; with none, or false from `may`, there is no button. */
export function initPeople(idleRows?: () => MenuEntry[], may: () => boolean = () => false) {
  // In index.html.
  // SAFETY: #people is a <button> there.
  const bar = el('people') as HTMLButtonElement;
  // The button's own name is not read out when it changes.
  const spoken = document.createElement('div');
  spoken.className = 'vh';
  spoken.setAttribute('aria-live', 'polite');
  document.body.append(spoken);
  let people: Person[] = [], rows: PeopleRows | null = null, asked = 0;

  const entries = (): MenuEntry[] => {
    // The list stays up after an answer: there may be another to give.
    const answer = (who: Asking, yes: boolean) => () => { who.answer(yes); if (rows) open(true); };
    const asking = (rows?.asking ?? []).map(a => ({
      label: `${a.name} wants to join`, face: { name: a.name, color: NO_COLOR },
      ends: [{ label: 'Allow', action: answer(a, true) }, { label: 'Deny', action: answer(a, false) }],
    }));
    return [
      ...asking,
      ...(asking.length ? [{ sep: true }] : []),
      ...people.map(p => ({
        label: p.name, face: { name: p.name, color: p.color },
        accel: p.role === 'host' ? 'Host' : p.role === 'look' ? 'Looking' : undefined,
        ends: rows?.remove && p.role !== 'host' ? [{ label: 'Remove', action: () => rows?.remove?.(p.id) }] : [],
      })),
      { sep: true },
      ...(rows?.foot() ?? []),
    ];
  };
  const open = (instant = false) => openAnchored(bar.getBoundingClientRect(), rows ? entries() : idleRows?.() ?? [], {
    label: rows ? LABEL : IDLE, focus: true, owner: bar, instant, sheet: onNarrowScreen(),
  });
  const isOpen = () => document.querySelector('#ctx-menu:not(.is-leaving)')?.getAttribute('aria-label') === LABEL;
  menuButton(bar, () => { open(); });
  bar.setAttribute('aria-haspopup', 'menu');

  const show = (on: boolean) => {
    bar.hidden = !on;
    // What else has that corner moves over (live.css).
    document.documentElement.classList.toggle('has-people', on);
  };
  const idle = () => {
    show(!!idleRows && may());
    bar.replaceChildren(icon('i-people'));
    bar.title = IDLE;
    bar.setAttribute('aria-label', IDLE);
  };

  return {
    /** `next` null: nobody hosts, and the bar is the button to. */
    paint(list: Person[], next: PeopleRows | null) {
      people = list;
      rows = next;
      const asking = next?.asking ?? [];
      bar.classList.toggle('is-asked', asking.length > 0);
      if (asking.length > asked) spoken.textContent = `${asking[asking.length - 1].name} wants to join`;
      asked = asking.length;
      if (!next) { idle(); if (isOpen()) close(); return; }
      show(true);
      const more = list.length - MOST;
      bar.replaceChildren(...list.slice(0, more > 0 ? MOST - 1 : MOST).map(circle));
      if (more > 0) {
        const rest = document.createElement('span');
        rest.className = 'live-more';
        rest.textContent = `+${more + 1}`;
        bar.append(rest);
      }
      if (asking.length) {
        const count = document.createElement('span');
        count.className = 'live-asking';
        count.textContent = String(asking.length);
        bar.append(count);
      }
      bar.title = asking.length ? `${asking.map(a => a.name).join(', ')} asking to join` : list.map(p => p.name).join(', ');
      bar.setAttribute('aria-label', asking.length ? `${LABEL}, ${asking.length} asking to join` : LABEL);
      if (isOpen()) open(true);
    },
    open,
  };
}
