// createCommands() over a viewport and a look that do nothing. It is a factory
// that touches no browser global, so tests can build the real table of commands.

import { createCommands } from '../web/assets/js/commands.ts';

export const stubCommands = (vp = {}) => createCommands(
  {
    toWorld: () => ({ x: 0, y: 0 }), centreWorld: () => ({ x: 0, y: 0 }),
    left: 0, top: 0, cx: 0, cy: 0, fit() {}, recenter() {}, ...vp,
  },
  { resetAppearance() {}, setWhimsy() {} });
