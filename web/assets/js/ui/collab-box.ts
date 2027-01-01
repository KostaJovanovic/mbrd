// The Collaborate box (#collab-box): two tiles, host or join, which grow into who is
// here, the code and the links while hosting. Its rows are menu entries, the ones the
// circles open too (ui/live-people.ts). Reaches document only inside its functions.

import { onTouch } from '../canvas/viewport.ts';
import { icon } from '../util.ts';
import { holdStatus, openModal, resize, rowsOf } from './dialog.ts';
import { circle } from './menu.ts';
import type { MenuEntry } from './menu.ts';

/** Draws the rows again, while the box is open. */
let redraw: (() => void) | null = null;

export const paintCollabBox = () => redraw?.();

export function closeCollabBox() {
  const box = document.getElementById('collab-box');
  if (box instanceof HTMLDialogElement) box.close();
}

function button(entry: MenuEntry) {
  const btn = document.createElement('button');
  btn.type = 'button';
  if (entry.icon) btn.append(icon(entry.icon));
  btn.append(entry.label ?? '');
  btn.addEventListener('click', () => entry.action?.());
  return btn;
}

/** As a person's row in the menu (personRow(), ui/menu.ts). */
function person(entry: MenuEntry, face: NonNullable<MenuEntry['face']>) {
  const row = document.createElement('div'), name = document.createElement('span');
  row.className = 'ctx-person';
  name.textContent = face.name;
  row.append(circle(face), name);
  if (entry.accel) row.append(Object.assign(document.createElement('small'), { textContent: entry.accel }));
  for (const end of entry.ends ?? []) {
    const btn = button(end);
    btn.className = 'ctx-end';
    btn.setAttribute('aria-label', `${end.label} ${face.name}`);
    row.append(btn);
  }
  return row;
}

export async function openCollabBox(entries: () => MenuEntry[]): Promise<void> {
  const box = document.getElementById('collab-box'), rows = document.getElementById('collab-rows');
  if (!(box instanceof HTMLDialogElement) || !rows || box.open) return;
  let said: string[] = [];
  // The first row, not the close button over it. By touch the box, which draws no ring.
  box.tabIndex = -1;
  const settle = () => (onTouch() ? box : box.querySelector<HTMLElement>('.rows button'))?.focus({ preventScroll: true });
  const draw = () => {
    const list = entries(), tiles = !list.some(e => e.face), groups: MenuEntry[][] = [[]];
    for (const entry of list) if (entry.sep) groups.push([]); else groups[groups.length - 1].push(entry);
    const keys = groups.map(group => JSON.stringify(group));
    const was = box.offsetHeight, before = new Set(rowsOf(box));
    groups.forEach((group, i) => {
      // One that says the same is left alone: it may be under a press.
      if (keys[i] === said[i]) return;
      const part = document.createElement('div');
      part.className = 'side-sec btn-row';
      part.append(...group.map(entry => (entry.face ? person(entry, entry.face) : button(entry))));
      if (tiles) for (const btn of part.children) btn.className = 'cloud-tile';
      if (rows.children[i]) rows.children[i].replaceWith(part); else rows.append(part);
    });
    while (rows.children.length > groups.length) rows.lastElementChild?.remove();
    said = keys;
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
  settle();
  const letGo = holdStatus(box);
  await closed;
  redraw = null;
  letGo();
}
