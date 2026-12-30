// Which commands a guest on somebody else's board never has. The one place that
// says so: ui/live-guest.ts takes them away, and the sidebar and the S box show
// no row for them.

import { isGuestBoard } from '../onboarding.ts';

/** What is the owner's, or this device's own, and no guest's: files, boards, the history, the tour, the cloud. */
const NEVER = new Set(['new', 'newNamed', 'exampleBoard', 'appTour', 'open', 'library', 'saveAs', 'exportAs', 'shareLink', 'sharedLinks',
  'connectGdrive', 'transferAll', 'installUpdate', 'boardSafe', 'openData', 'copyMcpSetup', 'timeline', 'inventory', 'optimize', 'discardOriginals', 'clearData', 'reload', 'restart',
  'host', 'collaborate', 'feed', 'playlist', 'canvas', 'cleanFeed', 'setBoardMode', 'toggleBoardMode', 'spawnTv', 'turnTv', 'lookAtTv', 'watchFolder', 'stopWatchingFolder',
  'runBenchmark', 'bench', 'benchBoard', 'cleanKey', 'cleanTap', 'cleanSpace', 'newWindow', 'openOutside', 'canOpenOutside', 'canWatchFolder']);

export const guestNever = (cmd: string) => NEVER.has(cmd) || /^(cloud|tour)[A-Z]/.test(cmd);

/** Whether a row for this command has a place here. */
export const offered = (cmd: string) => !isGuestBoard() || !guestNever(cmd);
