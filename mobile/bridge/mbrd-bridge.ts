// window.mbrdDesktop on Android, injected by MbrdShell.java before main.ts runs.
// No security checks here: page script can call the Java plugins directly, so
// every check lives in them. stage-web.mjs bundles this file.

import type { Bridge } from '../../web/assets/js/platform/electron.ts';
import { BOOT } from './boot.ts';
import * as boards from './boards.ts';
import * as files from './files.ts';
import * as lifecycle from './lifecycle.ts';
import { call, listen } from './native.ts';
import { installDownloads, installShare } from './share.ts';
import { installSplash } from './splash.ts';
import * as store from './store.ts';

/** The states MbrdUpdate.java says, as platform.ts's UpdateOfferState names them. */
const UPDATE_STATES = ['available', 'ready', 'downloading', 'failed', 'said'] as const;

/** The desktop's shape at `bridge: 3`, and the two keys a branch that must not
 * run on a phone can test. tests/mobile-bridge.test.js holds the keys in step. */
type AndroidBridge = Bridge & { shell: 'capacitor', platform: 'android' };

/** No native FFmpeg yet; platform/electron.ts handles the refusal. */
const notYet = (what: string) => (): Promise<never> =>
  Promise.reject(new Error(`the Android shell cannot ${what} yet`));

/** One frame as MbrdBench.java builds it, with anything missing read as 0. */
function frameOf(f: unknown) {
  const fields = new Map<string, unknown>(typeof f === 'object' && f !== null ? Object.entries(f) : []);
  const at = (k: string) => {
    const v = fields.get(k);
    return typeof v === 'number' && Number.isFinite(v) ? v : 0;
  };
  return { vsync: at('vsync'), total: at('total'), deadline: at('deadline') };
}

const api: AndroidBridge = {
  bridge: 3,
  shell: 'capacitor',
  platform: 'android',

  store: Object.freeze({
    get: store.get,
    set: store.set,
    del: store.del,
    keys: store.keys,
    clear: store.clear,
    getMany: store.getMany,
    setMany: store.setMany,
    delMany: store.delMany,
  }),

  files: Object.freeze({
    pickOpen: files.pickOpen,
    pickSave: files.pickSave,
    pickImport: files.pickImport,
    write: files.write,
    append: files.append,
    tail: files.tail,
    read: files.read,
    exists: files.exists,
    versions: files.versions,
  }),

  // The boards folder, MbrdRoot's: Documents/mbrd.
  boards: Object.freeze({
    list: boards.list,
    create: boards.create,
    rename: boards.rename,
    trash: boards.trash,
    reveal: boards.reveal,
    find: boards.find,
  }),

  native: Object.freeze({
    // An answer, not a refusal: the web path runs.
    can: () => Promise.resolve({ transcode: false, matte: false }),
    firstFrame: notYet('read a clip natively'),
    transcode: notYet('convert a clip natively'),
    matte: notYet('cut out a picture natively'),
    matteFine: () => Promise.resolve({ model: '', ready: false, share: null }),
    decode: notYet('decode a picture natively'),
  }),

  // MbrdUpdate.java reports to the page only: an offer for the sidebar's Update
  // row, or "said" for a toast. Any other state removes the row.
  updates: Object.freeze({
    check: () => call<void>('MbrdShell', 'checkUpdates'),
    onOffer: fn => listen('MbrdShell', 'update', data => {
      // SAFETY: the object MbrdShell's offer listener builds, read as optional.
      const o = (data ?? {}) as { state?: unknown, version?: unknown, progress?: unknown, note?: unknown };
      const state = UPDATE_STATES.find(s => s === o.state);
      fn(state ? {
        state,
        version: typeof o.version === 'string' ? o.version : '',
        progress: typeof o.progress === 'number' ? o.progress : 0,
        note: typeof o.note === 'string' ? o.note : '',
      } : null);
    }),
    install: () => call<void>('MbrdShell', 'installUpdate'),
    auto: (on: boolean) => call<void>('MbrdShell', 'autoUpdates', { on }),
  }),

  // Google Drive's sign-in, in Android's own account sheet (MbrdAuth.java).
  // Google finds the Android client by the package name and the signing key,
  // so the client stays here. No token is a silent request with somebody to ask.
  auth: Object.freeze({
    google: req => call<{ token: string, expiresIn: number } | undefined>('MbrdAuth', 'google',
      { scope: req.scope, silent: req.silent === true, stale: req.stale ?? '' }).then(got => (got?.token ? got : null)),
    // Google Play keeps the sign-in, not the app.
    forget: async () => {},
  }),

  // Where the boards are, when they are not in Documents/mbrd (plan §5.4).
  // The way in is the desktop's (desktop/mcp-link.ts), so the switch is not shown.
  mcp: null,
  // One board on screen at a time.
  windows: null,
  // Save and share do this on a phone.
  outside: null,
  watched: null,
  startupNotes: () => call<{ note?: string }>('MbrdShell', 'startupNotes').then(r => r.note ?? ''),
  // A phone has no title bar to name the board in. Its home screen has "Last board".
  setDocument: lifecycle.setDocument,
  relaunch: () => location.reload(),
  // Settings > App icon: MbrdIcon.java swaps the launcher's entry.
  appIcon: (id: string) => call<void>('MbrdShell', 'appIcon', { id }),
  // Run on pause, as the desktop runs it before a close.
  onClose: lifecycle.onClose,
  // "Open with" and "Share to".
  onOpenFiles: lifecycle.onOpenFiles,
  // The app icon's "New note" (MbrdHome.java), as the desktop's menu sends its rows.
  onCommand: lifecycle.onCommand,
  onBack: lifecycle.onBack,
  // The benchmark (web/assets/js/perf/bench.ts, MbrdBench.java): a result into
  // bench/ in the boards folder, and the window's own frame timings.
  bench: Object.freeze({
    save: (name, json) => call<{ path?: string }>('MbrdBench', 'save', { name, json }).then(r => r.path ?? name),
    frames: Object.freeze({
      start: () => call<void>('MbrdBench', 'start'),
      stop: () => call<{ refreshHz?: unknown, frames?: unknown }>('MbrdBench', 'stop').then(r => ({
        refreshHz: typeof r.refreshHz === 'number' ? r.refreshHz : 0,
        frames: Array.isArray(r.frames) ? r.frames.map(frameOf) : [],
      })),
    }),
  }),
};

// Read once, so a debuggable build says so in the WebView console.
if (!BOOT.packaged) console.info(`[mbrd] Android shell ${BOOT.version ?? ''}, debug build`);

installShare();
installDownloads();
lifecycle.installBack();
installSplash();

Object.defineProperty(window, 'mbrdDesktop', {
  value: Object.freeze(api),
  writable: false,
  configurable: false,
  enumerable: false,
});
