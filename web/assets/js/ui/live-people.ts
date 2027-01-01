// The one button about other people, at the top right while the board is open to
// them: how many are on it, and a dot while a message or somebody waits. It opens
// the Collaborate box (ui/collab-box.ts), for the owner and for a guest.

import { el, icon } from '../util.ts';

/** `count` 0: nobody hosts, and there is no button. */
const now = { count: 0, unread: 0, waiting: 0 };

export function initPeople(open: () => void) {
  // In index.html.
  const btn = el('people')!;
  btn.replaceChildren(icon('i-people'), document.createElement('b'));
  btn.addEventListener('click', open);
}

/** Said by whoever knows: the host or the guest, and the chat (ui/talk.ts). */
export function paintPeople(next: Partial<typeof now>) {
  Object.assign(now, next);
  const btn = el('people')!, { count, unread, waiting } = now, number = btn.querySelector('b');
  btn.hidden = !count;
  // What else has that corner moves over (live.css).
  document.documentElement.classList.toggle('has-people', !!count);
  btn.classList.toggle('has-news', !!(unread || waiting));
  if (number) number.textContent = String(count);
  const said = [`${count} ${count === 1 ? 'person' : 'people'} on this board`, unread ? `${unread} new in the chat` : '', waiting ? `${waiting} waiting` : ''].filter(Boolean).join(', ');
  btn.setAttribute('aria-label', said);
  btn.title = said;
}
