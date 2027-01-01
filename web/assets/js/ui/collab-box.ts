// The Collaborate box (#collab-box): the title card with whoever is here round it
// (ui/collab-orbit.ts), whoever waits to come in (ui/live-door.ts), and under them the
// code, the links and the chat. What is in it is the host's or the guest's to say.

import { onTouch } from '../canvas/viewport.ts';
import type { Person } from '../live/protocol.ts';
import { icon } from '../util.ts';
import { startOrbit } from './collab-orbit.ts';
import type { Act } from './collab-orbit.ts';
import { holdStatus, openModal, resize, rowsOf } from './dialog.ts';

/** `on`: whether what it opens is open. `news`: how many things wait there. */
type Tile = Act & { on?: boolean, news?: number };
export type CollabView = {
  people: readonly Person[],
  /** What may be done about somebody, in their small card. */
  can: (p: Person) => Act[],
  code?: { text: string, copy: () => void },
  tiles: Tile[],
  foot?: Act,
};

/** Draws it again while it is open, after `first`. */
let redraw: ((first?: () => void) => void) | null = null;

/** `first`: what else changes the height of the box, so that it grows once. */
export function paintCollabBox(first?: () => void) {
  if (redraw) redraw(first); else first?.();
}

export function closeCollabBox() {
  const box = document.getElementById('collab-box');
  if (box instanceof HTMLDialogElement) box.close();
}

function button(act: Act, className: string) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.append(icon(act.icon), act.label);
  btn.addEventListener('click', () => act.action(btn));
  return btn;
}

function tile(t: Tile) {
  const btn = button(t, 'cloud-tile');
  if (t.on !== undefined) btn.setAttribute('aria-pressed', String(t.on));
  if (t.news) btn.append(Object.assign(document.createElement('b'), { textContent: t.news > 99 ? '99+' : String(t.news) }));
  return btn;
}

function codeRow({ text, copy }: NonNullable<CollabView['code']>) {
  const btn = button({ label: '', icon: 'i-duplicate', action: copy }, 'collab-code'), word = document.createElement('small'), code = document.createElement('b');
  word.textContent = 'Code';
  code.textContent = text;
  btn.prepend(word, code);
  btn.setAttribute('aria-label', `Copy the code ${text}`);
  return btn;
}

export async function openCollabBox(view: () => CollabView): Promise<void> {
  const box = document.getElementById('collab-box'), rows = document.getElementById('collab-rows'), stage = document.getElementById('collab-stage');
  if (!(box instanceof HTMLDialogElement) || !rows || !stage || box.open) return;
  const orbit = startOrbit(stage, p => view().can(p));
  let said: string[] = [];
  // The first row, not the close button over it. By touch the box, which draws no ring.
  box.tabIndex = -1;
  const settle = () => (onTouch() ? box : rows.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
  const draw = (first?: () => void) => {
    const was = box.offsetHeight, before = new Set(rowsOf(box));
    first?.();
    const { people, code, tiles, foot } = view();
    orbit.paint(people);
    const groups = [
      ...(code ? [{ key: code.text, make: () => [codeRow(code)] }] : []),
      { key: JSON.stringify(tiles), make: () => tiles.map(tile) },
      ...(foot ? [{ key: foot.label, make: () => [button(foot, 'collab-foot')] }] : []),
    ];
    groups.forEach(({ key, make }, i) => {
      // One that says the same is left alone: it may be under a press.
      if (key === said[i]) return;
      const part = document.createElement('div');
      part.className = 'btn-row';
      part.append(...make());
      if (rows.children[i]) rows.children[i].replaceWith(part); else rows.append(part);
    });
    while (rows.children.length > groups.length) rows.lastElementChild?.remove();
    said = groups.map(g => g.key);
    if (!box.open) return;
    resize(box, was, before);
    // The pressed row may be gone, and the focus with it.
    if (!box.contains(document.activeElement)) settle();
  };
  rows.replaceChildren();
  draw();
  redraw = draw;
  const closed = openModal(box, (signal, close) => {
    document.getElementById('collab-close')?.addEventListener('click', close, { signal });
  });
  orbit.start();
  settle();
  const letGo = holdStatus(box);
  await closed;
  redraw = null;
  orbit.stop();
  letGo();
}
