// Comments on the board: a drop for each conversation, one size at every zoom,
// and the panel it opens. What is said is comments.ts's; other people's arrive
// there too. The list of them all is in ui/talk.ts.

import { board, bus, byId, notUsersBoard, whoAmI } from '../state.ts';
import { isGuestBoard } from '../onboarding.ts';
import { comment, onBoard, placeOfThread, shareOf } from '../comments.ts';
import { mayDelete } from '../comment-model.ts';
import type { CommentOp, Said, Thread } from '../comment-model.ts';
import { rolledAway, rolledFences } from '../fences.ts';
import { onNarrowScreen } from '../canvas/viewport.ts';
import type { Viewport } from '../canvas/viewport.ts';
import { letterOf } from '../live/protocol.ts';
import { toast } from '../notify.ts';
import { readPref, writePref } from '../prefs.ts';
import { animMs, el, icon, markClosed, uid, wasClosed } from '../util.ts';
import { ownerName } from './drawer.ts';
import { messageField, messageList, overKeys } from './messages.ts';

const HIDDEN_PREF = 'mbrd.comments-hidden';
const EDGE = 8;

let vp: Viewport, layer: HTMLElement, box: ReturnType<typeof makeBox>;
let hidden = false;
/** The conversation in the panel: one of the board's, or one not begun yet. */
let open: Pick<Thread, 'id' | 'on' | 'x' | 'y'> | null = null;
/** False while nobody would hear it: a guest whose line is down. */
let heard = () => true;
export function setCommentsHeard(fn: () => boolean) { heard = fn; }
/** Asked before anything is said or done to a comment, and told why not. */
const reachable = () => { const yes = heard(); if (!yes) toast('Not connected', 'error'); return yes; };
const inFeed = () => board.layoutMode === 'mobile';
/** The list put away (ui/talk.ts), and the Feed gone to a card (ui/feed.ts).
 *  Injected: an import of either would close a cycle. */
let closeList = () => {}, revealInFeed = (_id: string) => false;
export function setCloseList(fn: () => void) { closeList = fn; }

export const canComment = () => isGuestBoard() || !notUsersBoard();
export const commentsShown = () => !hidden;
export const commentCount = () => board.comments.filter(onBoard).length;

/** Whose words these are: a name as it was then, and the owner's own before they have one. */
export const nameOf = (s: Said) => s.name || (s.by === whoAmI() ? 'You' : s.by ? 'Guest' : ownerName() || 'Owner');

/** What a conversation is about. */
export const topicOf = (t: Pick<Thread, 'on'>) => (t.on ? byId(t.on)?.name || 'A card' : 'On the board');

export function initComments(viewport: Viewport, reveal: typeof revealInFeed) {
  vp = viewport;
  revealInFeed = reveal;
  hidden = readPref(HIDDEN_PREF) === '1';
  layer = document.createElement('div');
  layer.id = 'comment-marks';
  layer.hidden = hidden;
  vp.el.append(layer);
  box = makeBox();
  vp.onChange(place);
  // A finger or a press on the board is not for the panel, unless words wait in it.
  const leave = () => { if (open && !box.field.text()) closeComment(); }, feed = el('mobile-feed');
  vp.el.addEventListener('pointerdown', leave);
  feed?.addEventListener('pointerdown', leave);
  feed?.addEventListener('scroll', place, { passive: true });
  bus.on('comments', paint);
  bus.on('board:load', () => { closeComment(); paint(); });
  bus.on('items', paint);
  // Its card is somewhere else then.
  bus.on('layout', () => { leave(); paint(); });
  bus.on('item', id => { if (board.comments.some(t => t.on === id)) paint(); });
  bus.on('geom', ids => { if (board.comments.length || open) { const moved = new Set(ids); if ([...board.comments, ...(open ? [open] : [])].some(t => t.on && moved.has(t.on))) place(); } });
  paint();
}

export function showComments(on: boolean) {
  hidden = !on;
  writePref(HIDDEN_PREF, on ? '' : '1');
  layer.hidden = hidden;
  if (!on) closeComment();
  paint();
}

// ---------------------------------------------------------------------------
// The drops
// ---------------------------------------------------------------------------

const marks = new Map<string, HTMLButtonElement>();

function paint() {
  const live = inFeed();
  const rolled = rolledFences();
  const shown = board.comments.filter(t => (!t.done || t.id === open?.id) && (t.on ? byId(t.on) && !rolledAway(byId(t.on), rolled) : !live));
  const want = new Map<string, { name: string, color: string, title: string }>(shown.map(t => [t.id, { name: nameOf(t.said[0]), color: t.said[0].color, title: `${nameOf(t.said[0])}: ${t.said[0].text}` }]));
  if (open && !want.has(open.id) && !board.comments.some(t => t.id === open?.id)) want.set(open.id, { name: '', color: '', title: '' });
  for (const [id, mark] of marks) if (!want.has(id)) { mark.remove(); marks.delete(id); }
  for (const [id, { name, color, title }] of want) {
    let mark = marks.get(id);
    if (!mark) {
      mark = document.createElement('button');
      mark.type = 'button';
      mark.className = 'comment-mark';
      // The board under it is not pressed, and the panel is not closed and opened.
      mark.addEventListener('pointerdown', e => e.stopPropagation());
      mark.addEventListener('click', () => { if (open?.id === id) closeComment(); else openComment(id); });
      marks.set(id, mark);
      layer.append(mark);
    }
    mark.textContent = name ? letterOf(name) : '';
    mark.classList.toggle('is-open', open?.id === id);
    mark.setAttribute('aria-label', title ? `Comment by ${title}` : 'New comment');
    mark.title = title;
    if (color) mark.style.setProperty('--live', color); else mark.style.removeProperty('--live');
  }
  place();
  const thread = open && board.comments.find(t => t.id === open?.id);
  if (open && box.begun && !thread) {
    if (!box.field.text()) { closeComment(); return; }
    // Somebody deleted it while an answer was written: the words are kept, as a new one.
    open = { ...open, id: uid('c') };
    box.paint(null, topicOf(open));
    toast('That comment was deleted');
    paint();
  } else if (open) box.paint(thread ?? null, topicOf(open));
}

/** In the same frame as the board, or the drops would trail behind it. */
function place() {
  if (!marks.size && !open) return;
  for (const [id, mark] of marks) {
    const t = open?.id === id ? open : board.comments.find(one => one.id === id), at = t && placeOfThread(t);
    if (!at) continue;
    const p = vp.toScreen(at.x, at.y), off = p.x < -30 || p.y < -4 || p.x > vp.el.clientWidth + 4 || p.y > vp.el.clientHeight + 30;
    mark.classList.toggle('is-off', off);
    if (!off) mark.style.transform = `translate(${Math.round(p.x)}px, ${Math.round(p.y - 26)}px)`;
  }
  if (!open) return;
  if (inFeed()) { box.place(inFeedAt(open)); return; }
  const at = placeOfThread(open);
  if (at) { const p = vp.toScreen(at.x, at.y); box.place({ x: p.x + vp.left, y: p.y + vp.top }); }
}

/** Where the Feed has it: on its card's tile, else the middle of the window. */
function inFeedAt(t: Pick<Thread, 'on' | 'x' | 'y'>): { x: number, y: number } {
  const tile = t.on && el('mobile-feed')?.querySelector(`:is(.feed-tile, .feed-rider)[data-id="${CSS.escape(t.on)}"]`)?.getBoundingClientRect();
  if (!tile || !tile.width) return { x: innerWidth / 2, y: innerHeight / 3 };
  return { x: tile.left + (t.x + 0.5) * tile.width, y: tile.top + (t.y + 0.5) * tile.height };
}

// ---------------------------------------------------------------------------
// The panel
// ---------------------------------------------------------------------------

function makeBox() {
  const node = document.createElement('section'), head = document.createElement('header'), title = document.createElement('h2');
  const tick = document.createElement('button'), shut = document.createElement('button');
  node.id = 'comment-box';
  node.className = 'talk-panel';
  node.hidden = true;
  head.className = 'sheet-head talk-head';
  title.className = 'sheet-title';
  tick.type = shut.type = 'button';
  tick.className = 'sheet-btn';
  tick.append(icon('i-check'));
  shut.className = 'sheet-btn sheet-close';
  shut.setAttribute('aria-label', 'Close the comment');
  shut.append(icon('i-close'));
  head.append(title, tick, shut);
  const list = messageList(), field = messageField('Comment', text => {
    if (!open) return false;
    const { id, on, x, y } = open, said = { id: uid('m'), text };
    const op: CommentOp = begun ? { do: 'answer', id, said } : { do: 'add', id, ...(on ? { on } : null), x, y, said };
    // Before it is said: the panel is this conversation's from here on.
    return reachable() && comment(op);
  });
  node.append(head, list.el, field.el);
  overKeys(node);
  // Under the people's button in the file, over the board and its buttons (talk.css).
  el('people')!.after(node);
  shut.addEventListener('click', closeComment);
  // On the window: Android's Back sends one from nowhere in particular.
  addEventListener('keydown', e => { if (e.key === 'Escape' && open && !wasClosed(e)) { markClosed(e); closeComment(); } });
  let begun = false, leaving = 0;
  tick.addEventListener('click', () => {
    const thread = board.comments.find(t => t.id === open?.id);
    if (!thread || !reachable()) return;
    comment({ do: 'resolve', id: thread.id, done: !thread.done });
    if (!thread.done) closeComment();
  });
  return {
    node, field,
    get begun() { return begun; },
    show(yes: boolean) {
      clearTimeout(leaving);
      // Shown first: the field measures itself.
      if (yes) { begun = false; list.paint([]); node.classList.remove('is-going'); node.hidden = false; field.clear(); return; }
      node.classList.add('is-going');
      leaving = window.setTimeout(() => { node.hidden = true; }, animMs('--dur-fast'));
    },
    paint(thread: Thread | null, topic: string) {
      begun = !!thread;
      title.textContent = title.title = topic;
      tick.hidden = !thread;
      tick.setAttribute('aria-label', thread?.done ? 'Open again' : 'Resolve');
      tick.title = thread?.done ? 'Open again' : 'Resolve';
      tick.setAttribute('aria-pressed', String(!!thread?.done));
      list.el.hidden = !thread;
      field.ask(thread ? 'Reply' : 'Comment');
      list.paint((thread?.said ?? []).map(s => ({
        ...s, name: nameOf(s),
        ...(mayDelete(s, whoAmI()) ? { remove: () => { if (reachable()) comment({ do: 'delete', id: thread!.id, said: s.id }); } } : null),
      })));
      place();
    },
    /** Beside its drop, a point of the window, on whichever side has the room. */
    place({ x, y }: { x: number, y: number }) {
      if (onNarrowScreen()) { node.style.removeProperty('transform'); return; }
      const w = node.offsetWidth, h = node.offsetHeight;
      // Not under the panel of the chat, when that is open.
      const side = el('talk'), room = side?.classList.contains('is-open') ? innerWidth - side.offsetWidth - EDGE : innerWidth;
      const left = x + 40 + w < room - EDGE ? x + 40 : x - w - EDGE;
      const top = Math.min(y - 34, vp.top + vp.el.clientHeight - h - EDGE);
      node.style.transform = `translate(${Math.round(Math.max(EDGE, Math.min(innerWidth - w - EDGE, left)))}px, ${Math.round(Math.max(EDGE, top))}px)`;
    },
  };
}

export function openComment(id: string) {
  const thread = board.comments.find(t => t.id === id);
  if (!thread || !onBoard(thread)) return;
  if (hidden) showComments(true);
  open = thread;
  show();
}

function show() {
  // One panel at a time where both are the width of the screen.
  if (onNarrowScreen()) closeList();
  box.show(true);
  paint();
}

/** A new one, on a card or at a place on the board. Nothing is kept until it is sent. */
export function newComment(cardId: string | null, at: { x: number, y: number } | null) {
  const it = cardId ? byId(cardId) : undefined;
  if (!canComment() || (!it && !at)) return;
  if (hidden) showComments(true);
  // With no place, at the card's top right corner.
  open = it ? { id: uid('c'), on: it.id, ...(at ? shareOf(it, at) : { x: 0.5, y: -0.5 }) } : { id: uid('c'), x: at!.x, y: at!.y };
  show();
  box.field.focus();
}

export function closeComment() {
  if (!open) return;
  open = null;
  box.show(false);
  paint();
}

/** One from the list: the board goes to it, and it opens. */
export function goToComment(id: string) {
  const thread = board.comments.find(t => t.id === id), at = thread && placeOfThread(thread);
  if (!at) return;
  if (!inFeed()) vp.centreOn(at, animMs());
  else if (thread.on) revealInFeed(thread.on);
  openComment(id);
}
