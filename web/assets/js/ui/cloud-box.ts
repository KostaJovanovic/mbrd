// The Cloud box (#cloud-box): every cloud account and what is kept there. Its rows
// are the sections of ui/settings-schema.ts with a `box`, built and painted by
// ui/panel.ts with the sidebar's. This opens it, runs its buttons, and moves it
// from one size to the next. Reaches document only inside openCloudBox().

import { runCommand } from '../notify.ts';
import { animMs, camel, readToken, reducedMotion } from '../util.ts';
import { holdStatus, openModal } from './dialog.ts';
import { paintPanel } from './panel.ts';

type Commands = Record<string, ((...args: never[]) => void) | undefined>;

/** The rows on show. */
const rowsOf = (box: HTMLElement) =>
  [...box.querySelectorAll<HTMLElement>('.rows :is(button, .check)')].filter(n => n.getClientRects().length);

/** The box from the size it had to the one it has now, as the export box grows
 *  (grow(), ui/export-options.ts): the flowers go ahead, the new rows come last. */
function resize(box: HTMLElement, was: number, before: Set<HTMLElement>) {
  const now = box.offsetHeight, ms = animMs();
  if (!box.isConnected || !now || now === was || !ms || reducedMotion()) return;
  const easing = readToken('--ease') || 'ease';
  const height = [`${was}px`, `${now}px`];
  box.animate({ height, overflow: ['hidden', 'hidden'] }, { duration: ms, easing });
  box.querySelector('.credits-flora')?.animate({ height }, { duration: ms * 0.7, easing });
  for (const row of rowsOf(box)) {
    if (!before.has(row)) row.animate([{ opacity: 0, offset: 0 }], { duration: ms, delay: ms / 2, easing, fill: 'backwards' });
  }
}

export async function openCloudBox(cmds: Commands): Promise<void> {
  const box = document.getElementById('cloud-box');
  if (!(box instanceof HTMLDialogElement) || box.open) return;
  paintPanel();
  const closed = openModal(box, (signal, close) => {
    document.getElementById('cloud-close')?.addEventListener('click', close, { signal });
    box.addEventListener('click', e => {
      const btn = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-cmd]') : null;
      const run = btn && cmds[camel(btn.dataset.cmd!)];
      if (!run) return;
      const was = box.offsetHeight, before = new Set(rowsOf(box));
      const result: unknown = run();
      runCommand(result, (btn.textContent || '').trim() || 'That');
      if (btn.dataset.closesPanel !== undefined) { close(); return; }
      void Promise.resolve(result).then(() => resize(box, was, before), () => {});
    }, { signal });
  });
  const letGo = holdStatus(box);
  await closed;
  letGo();
}
