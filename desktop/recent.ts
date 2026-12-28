// The last boards on the app's own icon: the right-click menu of the Windows
// taskbar button, and of the Dock on macOS. A row starts mbrd with the board's
// path, as a double-click does. Only for an installed copy: a portable one
// leaves nothing of itself on the computer, and a run from source would put
// Electron's own path behind the rows.

import { app } from 'electron';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { writeAtomic } from './atomic.mts';
import { log } from './log.ts';
import { noted, readRecent } from './recent-list.mts';
import type { Recent } from './recent-list.mts';

let on = false;
let list: Recent[] = [];

const file = () => join(app.getPath('userData'), 'recent-boards.json');

export function initRecent(portable: boolean): void {
  on = app.isPackaged && !portable && process.platform !== 'linux';
  if (!on) return;
  try { list = readRecent(readFileSync(file(), 'utf8')); } catch { /* none kept yet */ }
}

/** A board is on screen under this name. Said on every edit, so mostly nothing new. */
export function noteRecent(path: string, title: string): void {
  if (!on) return;
  const next = noted(list, { path, title }, true);
  if (next === list) return;
  // A board renamed or deleted since has no file under its old name.
  list = next.filter(r => r.path === path || existsSync(r.path));
  writeAtomic(file(), JSON.stringify(list), file() + '.tmp')
    .catch(err => log('warn', 'could not keep the list of recent boards', { err: String(err) }));
  show();
}

function show(): void {
  if (process.platform === 'darwin') {
    app.clearRecentDocuments();
    for (const { path } of [...list].reverse()) app.addRecentDocument(path);
    return;
  }
  // Windows refuses a list with a row the person has removed from it.
  const removed = new Set(app.getJumpListSettings().removedItems.map(item => item.args));
  const items = list.map(({ path, title }): Electron.JumpListItem => ({
    type: 'task', program: process.execPath, args: `"${path}"`, title, description: path.slice(0, 260),
    iconPath: process.execPath, iconIndex: 0,
  })).filter(item => !removed.has(item.args));
  const said = app.setJumpList([{ type: 'custom', name: 'Recent boards', items }]);
  if (said !== 'ok') log('warn', 'Windows did not take the list of recent boards', { said });
}

/** "Clear everything" takes the names with it. */
export function forgetRecent(): void {
  if (!on) return;
  list = [];
  rmSync(file(), { force: true });
  if (process.platform === 'darwin') app.clearRecentDocuments();
  else app.setJumpList(null);
}
