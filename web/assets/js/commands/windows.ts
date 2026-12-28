// The desktop's window commands: another board window, and this one kept over
// other work (desktop/float.ts). Each does nothing where a shell has no windows.

import { reportCaught } from '../errors.ts';
import { toast } from '../notify.ts';
import { platform } from '../platform/platform.ts';
import type { WindowsPort } from '../platform/platform.ts';
import { openWindow } from '../storage/storage.ts';

function ask(what: (windows: WindowsPort) => Promise<void>): void {
  const { windows } = platform;
  if (windows) void what(windows).catch(err => reportCaught(err, 'the window'));
}

const keyName = (key: string) => (/Mac/.test(navigator.platform)
  ? key.replace('CmdOrCtrl+', '⌘').replace('Alt+', '⌥').replace('Shift+', '⇧') : key.replace('CmdOrCtrl', 'Ctrl'));

const seeThrough = (percent: number) => () => ask(async w => { await w.seeThrough(percent); });

export function windowCommands() {
  return {
    newWindow: () => ask(() => openWindow()),
    stayOnTop: () => ask(async w => {
      toast(await w.onTop() ? 'This window stays on top of the others' : 'This window no longer stays on top');
    }),
    seeThrough25: seeThrough(25),
    seeThrough50: seeThrough(50),
    seeThrough75: seeThrough(75),
    clickThrough: () => ask(async w => {
      const key = await w.clickThrough();
      if (key) toast(`Clicks go to whatever is under this window. ${keyName(key)} takes it back`);
      else if (key === null) toast('Other programs use the keys that end this, so it stays off', 'error');
    }),
  };
}
