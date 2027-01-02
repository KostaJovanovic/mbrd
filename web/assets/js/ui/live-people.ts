// The two buttons about other people, at the top right while the board is open to
// them (#people in index.html): how many are on it, which opens the Collaborate box
// (ui/collab-box.ts), and how many messages are not read yet, which opens the chat
// (ui/talk.ts) and has a dot while there are any.

import { el } from '../util.ts';

/** `count` 0: nobody hosts, and there are no buttons. */
const now = { count: 0, unread: 0 };

export function initPeople(open: () => void) {
  el('people-btn')!.addEventListener('click', open);
  // What stands beside them goes by how wide they are (landscape.css).
  new ResizeObserver(([at]) => {
    document.documentElement.style.setProperty('--people-w', `${Math.ceil(at.contentRect.width)}px`);
  }).observe(el('people')!);
}

/** Said by whoever knows: the host or the guest, and the chat (ui/talk.ts). */
export function paintPeople(next: Partial<typeof now>) {
  Object.assign(now, next);
  const { count, unread } = now;
  el('people')!.hidden = !count;
  // What else has that corner moves over (live.css).
  document.documentElement.classList.toggle('has-people', !!count);
  paint('people-btn', count, `${count} ${count === 1 ? 'person' : 'people'} on this board`);
  paint('chat-btn', unread, unread ? `Chat, ${unread} new` : 'Chat').classList.toggle('has-news', !!unread);
}

function paint(id: string, number: number, said: string) {
  const btn = el(id)!;
  btn.querySelector('b')!.textContent = String(number);
  btn.setAttribute('aria-label', said);
  btn.title = said;
  return btn;
}
