// The icon chosen in Settings (web/assets/js/ui/app-icon.ts), on the window, the
// macOS Dock and, for an installed Windows copy, its own shortcuts: a taskbar
// button wears its shortcut's icon, not its window's. The page sends the choice
// at every start; it is kept here too, for the window opened before the page is
// up. The executable's own icon never changes.

import { app, shell } from 'electron';
import type { BrowserWindow } from 'electron';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { log } from './log.ts';
import { webRoot } from './protocol.ts';

const noteFile = () => join(app.getPath('userData'), 'app-icon.json');

/** The id last chosen, or '' for the default. */
function chosen(): string {
  try {
    const id: unknown = JSON.parse(readFileSync(noteFile(), 'utf8'))?.id;
    return typeof id === 'string' ? id : '';
  } catch {
    return '';
  }
}

/** The chosen icon's file, or null for the default and for an id with none.
 *  .ico on Windows (multi-size), .png elsewhere. __dirname is dist/. */
function chosenFile(id: string): string | null {
  if (!/^[a-z-]{1,40}$/.test(id)) return null;
  const file = process.platform === 'win32'
    ? join(__dirname, '..', 'icons', `${id}.ico`)
    : join(webRoot(), 'assets', 'img', 'app-icons', `${id}.png`);
  return existsSync(file) ? file : null;
}

export function iconPath(): string {
  return chosenFile(chosen())
    ?? join(__dirname, '..', 'icons', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
}

/** The page's choice. `win` is absent on macOS with no window open. */
export function setAppIcon(id: string, win: BrowserWindow | null): void {
  const file = chosenFile(id);
  if (id !== chosen()) {
    try {
      writeFileSync(noteFile(), JSON.stringify({ id }));
    } catch (err) {
      log('warn', 'could not note the app icon', err);
    }
    if (process.platform === 'darwin') app.dock?.setIcon(iconPath());
    else win?.setIcon(iconPath());
  }
  // At every start and not only on a change: an update writes the shortcuts again.
  if (process.platform === 'win32' && app.isPackaged) {
    const programs = join(app.getPath('appData'), 'Microsoft');
    dressShortcuts([
      join(programs, 'Windows', 'Start Menu', 'Programs', 'mbrd.lnk'),
      join(programs, 'Internet Explorer', 'Quick Launch', 'User Pinned', 'TaskBar', 'mbrd.lnk'),
      join(app.getPath('desktop'), 'mbrd.lnk'),
    ], file, id);
  }
}

/** Put an icon on the shortcuts that start this very copy, and on no other. */
export function dressShortcuts(links: string[], file: string | null, id: string): void {
  let icon = process.execPath;
  try {
    if (file) {
      // Out of the asar, which Explorer cannot read into. A name per icon, so
      // Explorer's icon cache never answers with the last one.
      icon = join(app.getPath('userData'), `icon-${id}.ico`);
      if (!existsSync(icon)) copyFileSync(file, icon);
    }
  } catch (err) {
    log('warn', 'could not copy the app icon', err);
    return;
  }
  for (const path of links) {
    if (!existsSync(path)) continue;
    try {
      const link = shell.readShortcutLink(path);
      if (link.target.toLowerCase() !== process.execPath.toLowerCase()) continue;
      if ((link.icon || process.execPath).toLowerCase() === icon.toLowerCase()) continue;
      if (!shell.writeShortcutLink(path, 'update', { ...link, icon, iconIndex: 0 })) log('warn', 'a shortcut kept its icon', { path });
    } catch (err) {
      log('warn', 'could not change a shortcut', { path, err: String(err) });
    }
  }
}
