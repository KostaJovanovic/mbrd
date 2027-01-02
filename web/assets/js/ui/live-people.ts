// The two buttons about other people, at the top right while the board is open to
// them (#people in index.html): how many are on it, which opens the Collaborate box
// (ui/collab-box.ts), and how many messages are in the chat, which opens that
// (ui/talk.ts). A dot on the first while somebody waits, on the second for a new message.

import { el } from '../util.ts';

/** `count` 0: nobody hosts, and there are no buttons. */
const now = { count: 0, waiting: 0, lines: 0, unread: 0 };

export function initPeople(open: () => void) {
  el('people-btn')!.addEventListener('click', open);
}

/** Said by whoever knows: the host or the guest, and the chat (ui/talk.ts). */
export function paintPeople(next: Partial<typeof now>) {
  Object.assign(now, next);
  const { count, waiting, lines, unread } = now;
  el('people')!.hidden = !count;
  // What else has that corner moves over (live.css).
  document.documentElement.classList.toggle('has-people', !!count);
  paint('people-btn', count, waiting, `${count} ${count === 1 ? 'person' : 'people'} on this board${waiting ? `, ${waiting} waiting` : ''}`);
  paint('chat-btn', lines, unread, `Chat, ${lines} ${lines === 1 ? 'message' : 'messages'}${unread ? `, ${unread} new` : ''}`);
}

function paint(id: string, number: number, news: number, said: string) {
  const btn = el(id)!;
  btn.querySelector('b')!.textContent = String(number);
  btn.classList.toggle('has-news', !!news);
  btn.setAttribute('aria-label', said);
  btn.title = said;
}
