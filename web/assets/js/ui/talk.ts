// The chat, while the board is open to others, and the list of every comment on it:
// a panel from the right edge, where the masthead's is (#talk in index.html). Opened
// from its button at the top right or the Collaborate box, or by itself from the right-click menu. The chat is the
// owner's machine's to keep, and nobody's board holds any of it.

import { board, bus } from '../state.ts';
import { onBoard } from '../comments.ts';
import type { Thread } from '../comment-model.ts';
import type { Line } from '../live/protocol.ts';
import { el, markClosed, uid, wasClosed } from '../util.ts';
import { toast } from '../notify.ts';
import { paintCollabBox } from './collab-box.ts';
import { paintPeople } from './live-people.ts';
import { circle } from './menu.ts';
import { commentsShown, goToComment, nameOf, setCloseList, showComments, topicOf } from './comments.ts';
import { messageField, messageList, overKeys } from './messages.ts';
import { panelHidden, panelShown, registerPanel } from './panel-stack.ts';
import { onNarrowScreen } from '../canvas/viewport.ts';

type Tab = 'chat' | 'comments';

/** Says a line to the others, or null while there are none. */
let say: ((id: string, text: string) => boolean) | null = null;
let me = '', lines: Line[] = [], unread = 0, tab: Tab = 'comments', shown = false;
let ui: ReturnType<typeof make>;

export function initTalk() {
  ui = make();
  setCloseList(closeTalk);
  registerPanel('talk', () => openTalk(tab), closeTalk);
  bus.on('comments', () => { if (shown) ui.paint(); });
  for (const evt of ['items', 'board:load'] as const) bus.on(evt, () => { if (shown && tab === 'comments') ui.paint(); });
  // Another board forgets which panel is up (ui/playlist.ts), and this one stays.
  bus.on('board:load', () => queueMicrotask(() => { if (shown) panelShown('talk'); }));
}

export const talkOpen = () => shown;
export const chatUnread = () => unread;

/** The board is open to others from here on; null when it no longer is. */
export function setChat(id: string, send: typeof say) {
  me = id;
  say = send;
  if (!send) { lines = []; unread = 0; if (shown && tab === 'chat') closeTalk(); }
  ui.paint();
}

/** Lines of the chat, new or as the owner's machine has them. */
export function hearChat(more: readonly Line[]) {
  const by = new Map(lines.map(l => [l.id, l]));
  for (const l of more) {
    if (!by.has(l.id) && l.who !== me && !(shown && tab === 'chat')) unread += 1;
    by.set(l.id, l);
  }
  lines = [...by.values()].sort((a, b) => a.at - b.at);
  ui.paint();
}

export function openTalk(which: Tab) {
  tab = which === 'chat' && !say ? 'comments' : which;
  if (tab === 'chat') unread = 0;
  if (!shown) panelShown('talk');
  shown = true;
  ui.show(true);
  ui.paint();
  // Once it is in sight, as nothing hidden takes the focus.
  if (tab === 'chat' && !onNarrowScreen()) requestAnimationFrame(() => { if (shown) ui.field.focus(); });
}

export function closeTalk() {
  if (!shown) return;
  shown = false;
  ui.show(false);
  ui.paint();
  panelHidden('talk');
}

function make() {
  // All of it is in index.html.
  const node = el('talk')!, eye = node.querySelector<HTMLButtonElement>('.talk-eye')!;
  const pick = [...node.querySelectorAll<HTMLButtonElement>('[data-talk]')].map(one => [one.dataset.talk === 'chat' ? 'chat' : 'comments', one] as const);
  for (const [which, one] of pick) one.addEventListener('click', () => openTalk(which));
  el('chat-btn')!.addEventListener('click', () => openTalk('chat'));
  eye.addEventListener('click', () => { showComments(!commentsShown()); ui.paint(); });
  node.querySelector('.sheet-close')?.addEventListener('click', closeTalk);

  const said = messageList(), empty = document.createElement('p'), all = document.createElement('div');
  empty.className = 'talk-empty';
  all.className = 'talk-all';
  const field = messageField('Message', text => {
    const id = uid('l');
    if (!say?.(id, text)) { toast('Not connected', 'error'); return false; }
    const { name, color } = mine();
    hearChat([{ id, who: me, name, color, at: Date.now(), text }]);
    return true;
  });
  node.append(empty, said.el, all, field.el);
  overKeys(node);
  addEventListener('keydown', e => { if (e.key === 'Escape' && shown && !wasClosed(e)) { markClosed(e); closeTalk(); } });

  const entry = (t: Thread) => {
    const row = document.createElement('button'), body = document.createElement('div'), top = document.createElement('b'), text = document.createElement('p');
    row.type = 'button';
    row.className = 'talk-row';
    top.textContent = topicOf(t);
    text.textContent = t.said[0].text;
    body.append(top, text);
    if (t.said.length > 1) { const more = document.createElement('small'); more.textContent = t.said.length === 2 ? '1 reply' : `${t.said.length - 1} replies`; body.append(more); }
    row.append(circle({ name: nameOf(t.said[0]), color: t.said[0].color }), body);
    row.addEventListener('click', () => goToComment(t.id));
    return row;
  };

  return {
    field,
    show(yes: boolean) {
      node.classList.toggle('is-open', yes);
      node.setAttribute('aria-hidden', String(!yes));
    },
    paint() {
      const chat = tab === 'chat';
      paintPeople({ lines: lines.length, unread });
      paintCollabBox();
      if (!shown) return;
      node.setAttribute('aria-label', chat ? 'Chat' : 'Comments');
      for (const [which, one] of pick) {
        one.hidden = which === 'chat' && !say;
        one.classList.toggle('is-on', which === tab);
        one.setAttribute('aria-selected', String(which === tab));
      }
      const threads = board.comments.filter(onBoard);
      eye.hidden = chat || !threads.length;
      eye.setAttribute('aria-pressed', String(commentsShown()));
      eye.setAttribute('aria-label', eye.title = commentsShown() ? 'Hide comments' : 'Show comments');
      empty.hidden = chat ? !!lines.length : !!threads.length;
      empty.textContent = chat ? 'Gone when hosting stops.' : 'No comments yet.';
      said.el.hidden = !chat || !lines.length;
      field.el.hidden = !chat;
      all.hidden = chat || !threads.length;
      if (chat) { said.paint(lines); return; }
      const open = threads.filter(t => !t.done), done = threads.filter(t => t.done);
      all.replaceChildren(...open.map(entry));
      if (!done.length) return;
      const word = document.createElement('h3');
      word.textContent = 'Resolved';
      all.append(word, ...done.map(entry));
    },
  };
}

/** The name and colour this person's own lines are drawn in until they are answered. */
let mine = () => ({ name: '', color: '#6b6b6b' });
export function setMine(fn: typeof mine) { mine = fn; }
