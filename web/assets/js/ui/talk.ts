// The panel under the circles: the chat, while the board is open to others, and
// the list of every comment on it. Alone it is the list by itself, opened from
// the right-click menu. The chat is the owner's machine's to keep, and nobody's
// board holds any of it.

import { board, bus } from '../state.ts';
import { onBoard } from '../comments.ts';
import type { Thread } from '../comment-model.ts';
import type { Line } from '../live/protocol.ts';
import { animMs, el, icon, markClosed, uid, wasClosed } from '../util.ts';
import { toast } from '../notify.ts';
import { circle } from './menu.ts';
import { commentsShown, goToComment, nameOf, setCloseList, showComments, topicOf } from './comments.ts';
import { messageField, messageList, overKeys } from './messages.ts';
import { onNarrowScreen } from '../canvas/viewport.ts';

type Tab = 'chat' | 'comments';

/** Says a line to the others, or null while there are none. */
let say: ((id: string, text: string) => boolean) | null = null;
let me = '', lines: Line[] = [], unread = 0, tab: Tab = 'comments', shown = false;
let ui: ReturnType<typeof make>;

export function initTalk() {
  ui = make();
  setCloseList(closeTalk);
  bus.on('comments', () => { if (shown) ui.paint(); });
  for (const evt of ['items', 'board:load'] as const) bus.on(evt, () => { if (shown && tab === 'comments') ui.paint(); });
}

/** The board is open to others from here on; null when it no longer is. */
export function setChat(id: string, send: typeof say) {
  me = id;
  // Its button opens the chat first, once there is one.
  if (!shown && !!send !== !!say) tab = send ? 'chat' : 'comments';
  say = send;
  if (!send) { lines = []; unread = 0; if (shown && tab === 'chat') closeTalk(); }
  document.documentElement.classList.toggle('has-chat', !!send);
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
  shown = true;
  ui.show(true);
  ui.paint();
  if (tab === 'chat' && !onNarrowScreen()) ui.field.focus();
}

export function closeTalk() {
  if (!shown) return;
  shown = false;
  ui.show(false);
}

function make() {
  const btn = document.createElement('button'), count = document.createElement('span');
  btn.type = 'button';
  btn.id = 'chat-btn';
  btn.append(icon('i-chat'), count);
  btn.addEventListener('click', () => { if (shown) closeTalk(); else openTalk(unread || lines.length ? 'chat' : tab); });

  const node = document.createElement('section'), head = document.createElement('header'), tabs = document.createElement('div');
  node.id = 'talk';
  node.className = 'talk-panel';
  node.hidden = true;
  head.className = 'sheet-head talk-head';
  tabs.className = 'talk-tabs';
  tabs.setAttribute('role', 'tablist');
  const title = document.createElement('h2');
  title.className = 'sheet-title';
  title.textContent = 'Comments';
  const pick = (['chat', 'comments'] as const).map(which => {
    const one = document.createElement('button');
    one.type = 'button';
    one.setAttribute('role', 'tab');
    one.textContent = which === 'chat' ? 'Chat' : 'Comments';
    one.addEventListener('click', () => openTalk(which));
    tabs.append(one);
    return [which, one] as const;
  });
  const eye = document.createElement('button'), shut = document.createElement('button');
  eye.type = shut.type = 'button';
  eye.className = 'sheet-btn';
  eye.append(icon('i-eye'));
  eye.addEventListener('click', () => { showComments(!commentsShown()); ui.paint(); });
  shut.className = 'sheet-btn sheet-close';
  shut.setAttribute('aria-label', 'Close');
  shut.append(icon('i-close'));
  shut.addEventListener('click', closeTalk);
  head.append(title, tabs, eye, shut);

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
  node.append(head, empty, said.el, all, field.el);
  overKeys(node);
  addEventListener('keydown', e => { if (e.key === 'Escape' && shown && !wasClosed(e)) { markClosed(e); closeTalk(); } });
  el('people')!.after(btn);
  el('live-side')!.append(node);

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

  let leaving = 0;
  return {
    field,
    show(yes: boolean) {
      clearTimeout(leaving);
      node.classList.toggle('is-going', !yes);
      if (yes) node.hidden = false; else leaving = window.setTimeout(() => { node.hidden = true; }, animMs('--dur-fast'));
      btn.setAttribute('aria-expanded', String(yes));
    },
    paint() {
      const chat = tab === 'chat';
      btn.setAttribute('aria-label', unread ? `Chat and comments, ${unread} new` : 'Chat and comments');
      btn.title = 'Chat and comments';
      count.textContent = unread > 99 ? '99+' : unread ? String(unread) : '';
      if (!shown) return;
      node.setAttribute('aria-label', chat ? 'Chat' : 'Comments');
      title.hidden = !!say;
      tabs.hidden = !say;
      for (const [which, one] of pick) one.setAttribute('aria-selected', String(which === tab));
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
