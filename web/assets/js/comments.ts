// The comments of the board on screen: this person's own, and other people's as
// they arrive. They are saved with the board and are no part of its history: an
// undo never takes back what somebody said.

import { board, byId, whoAmI } from './board-model.ts';
import type { Item } from './board-model.ts';
import { bus, markDirty } from './board-store.ts';
import { commented } from './comment-model.ts';
import type { CommentOp, Thread } from './comment-model.ts';

/** The name and colour this person's messages carry. The interface sets it. */
let writer = { name: '', color: '#1f7a5c' };
export function setWriter(name: string, color: string) { writer = { name, color }; }

/** Do it here. False when it may not be done. live/ tells the others ('commented'). */
export function comment(op: CommentOp): boolean {
  const next = commented(board.comments, op, { by: whoAmI(), ...writer }, Date.now());
  if (!next) return false;
  board.comments = next;
  bus.emit('comments');
  markDirty();
  bus.emit('commented', op);
  return true;
}

/** One conversation as another machine has it, or null for one that is gone. */
export function layThread(id: string, now: Thread | null) {
  const had = board.comments.some(t => t.id === id);
  board.comments = !now ? board.comments.filter(t => t.id !== id)
    : had ? board.comments.map(t => (t.id === id ? now : t)) : [...board.comments, now];
  bus.emit('comments');
}

/** Whether what it is pinned to is on the board: a card in the bin keeps its own. */
export const onBoard = (t: Thread) => !t.on || !!byId(t.on);

/** Where on the board it is, or null while its card is not there. */
export function placeOfThread(t: Pick<Thread, 'on' | 'x' | 'y'>): { x: number, y: number } | null {
  if (!t.on) return { x: t.x, y: t.y };
  const it = byId(t.on);
  if (!it) return null;
  const a = (it.rot || 0) * Math.PI / 180, dx = t.x * it.w, dy = t.y * it.h;
  return { x: it.x + dx * Math.cos(a) - dy * Math.sin(a), y: it.y - dx * Math.sin(a) - dy * Math.cos(a) };
}

/** The other way: a place on the board as shares of a card. */
export function shareOf(it: Item, at: { x: number, y: number }): { x: number, y: number } {
  const a = (it.rot || 0) * Math.PI / 180, dx = at.x - it.x, dy = it.y - at.y;
  const cut = (n: number) => Math.max(-0.5, Math.min(0.5, n));
  return { x: cut((dx * Math.cos(a) + dy * Math.sin(a)) / it.w), y: cut((dy * Math.cos(a) - dx * Math.sin(a)) / it.h) };
}
