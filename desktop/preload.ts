// The bridge: named functions on window.mbrdDesktop via contextBridge.
// Never expose ipcRenderer directly. Main re-validates every argument.
// CJS because Electron cannot run an ESM preload under sandbox:true.
// Each on* callback keeps only the last listener (one renderer, one boot).

import { contextBridge, ipcRenderer } from 'electron';
import type { McpAnswer, McpCall } from '../web/assets/js/platform/mcp-tools.ts';

const invoke = (channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('mbrdDesktop', {
  /** The bridge's own version, not the app's. This shape is written twice, here
   *  and as `Bridge` in platform/electron.ts: bump it when something is removed
   *  or changes, so an adapter can refuse an older shell. */
  bridge: 3,

  store: {
    get: (store: string, key: string) => invoke('store:get', store, key),
    set: (store: string, key: string, value: unknown) => invoke('store:set', store, key, value),
    del: (store: string, key: string) => invoke('store:del', store, key),
    keys: (store: string) => invoke('store:keys', store),
    clear: (store: string) => invoke('store:clear', store),
    getMany: (store: string, keys: string[]) => invoke('store:getMany', store, keys),
    setMany: (store: string, entries: [string, unknown][]) => invoke('store:setMany', store, entries),
    delMany: (store: string, keys: string[]) => invoke('store:delMany', store, keys),
  },

  files: {
    pickOpen: () => invoke('files:pickOpen'),
    pickSave: (suggested: string) => invoke('files:pickSave', suggested),
    write: (path: string, data: ArrayBuffer) => invoke('files:write', path, data),
    append: (path: string, data: ArrayBuffer, at: number) => invoke('files:append', path, data, at),
    tail: (path: string, length: number, end?: number) => invoke('files:tail', path, length, end),
    read: (path: string) => invoke('files:read', path),
    exists: (path: string) => invoke('files:exists', path),
    // The shelf's "Earlier versions": the rolling copies of one board, newest first.
    versions: (path: string) => invoke('files:versions', path),
    openData: () => invoke('files:openData'),
  },

  // The boards folder (boards.ts): Documents/mbrd or the one picked in Settings,
  // where every board is a file.
  boards: {
    list: () => invoke('boards:list'),
    create: (suggested: string, data: ArrayBuffer) => invoke('boards:create', suggested, data),
    rename: (path: string, suggested: string) => invoke('boards:rename', path, suggested),
    trash: (path: string) => invoke('boards:trash', path),
    reveal: () => invoke('boards:reveal'),
    place: (toStandard: boolean) => invoke('boards:place', toStandard),
    bring: (path: string) => invoke('boards:bring', path),
    send: (path: string) => invoke('boards:send', path),
  },

  native: {
    can: () => invoke('native:can'),
    firstFrame: (bytes: ArrayBuffer) => invoke('native:firstFrame', bytes),
    transcode: (bytes: ArrayBuffer, opts: unknown) => invoke('native:transcode', bytes, opts),
    matte: (input: Float32Array) => invoke('native:matte', input),
    // The better cut-out model, downloaded on first use (native/matte.ts).
    matteFine: (start: boolean) => invoke('native:matteFine', start),
    decode: (bytes: ArrayBuffer, name: string) => invoke('native:decode', bytes, name),
  },

  // Every answer comes through onOffer, for the page's update box. The title
  // bar's Update button says the same while that box is closed.
  updates: {
    check: () => invoke('updates:check'),
    onOffer: (fn: (offer: unknown) => void) => {
      ipcRenderer.removeAllListeners('app:update');
      ipcRenderer.on('app:update', (_event, offer: unknown) => fn(offer));
    },
    // Checks, downloads and restarts into an update at once (updates.updateNow()).
    install: () => invoke('updates:install'),
    box: (open: boolean) => ipcRenderer.send('updates:box', open),
    // The panel's "Check for updates automatically"; Help's check runs either way.
    auto: (on: boolean) => invoke('updates:auto', on),
  },

  // Google Drive's sign-in, which main runs in the system browser.
  auth: {
    google: (req: unknown) => invoke('auth:google', req),
    forget: () => invoke('auth:forget'),
  },

  // The benchmark (web/assets/js/perf/bench.ts): a result into bench/ in the
  // boards folder. No frames: the desktop's rAF is paced by presented frames.
  bench: {
    save: (name: string, json: string) => invoke('bench:save', name, json),
    frames: null,
  },

  // AI apps' calls (mcp-link.ts), answered by the page. `ready` says it listens.
  mcp: {
    state: () => invoke('mcp:state'),
    allow: (on: boolean) => invoke('mcp:allow', on),
    onCall: (fn: (call: McpCall) => Promise<McpAnswer>) => {
      ipcRenderer.removeAllListeners('mcp:call');
      ipcRenderer.on('mcp:call', (_event, call: McpCall) => {
        void fn(call).then(answer => ipcRenderer.send('mcp:answer', call.id, answer));
      });
      ipcRenderer.send('mcp:ready');
    },
    onCancel: (fn: (id: string) => void) => {
      ipcRenderer.removeAllListeners('mcp:cancel');
      ipcRenderer.on('mcp:cancel', (_event, id: string) => fn(id));
    },
    attention: () => ipcRenderer.send('mcp:attention'),
  },

  // The board windows (main.ts).
  windows: {
    mine: () => invoke('windows:mine'),
    open: (path?: string) => invoke('windows:open', path),
    show: (path: string) => invoke('windows:show', path),
    others: () => invoke('windows:others'),
    onTop: () => invoke('windows:onTop'),
    seeThrough: (percent: number) => invoke('windows:seeThrough', percent),
    clickThrough: () => invoke('windows:clickThrough'),
  },

  // A card's file dragged out, or open in another program (outside.ts).
  outside: {
    drag: (files: unknown) => invoke('outside:drag', files),
    open: (card: unknown, file: unknown) => invoke('outside:open', card, file),
    onEdited: (fn: (edit: unknown) => void) => {
      ipcRenderer.removeAllListeners('outside:edited');
      ipcRenderer.on('outside:edited', (_event, edit: unknown) => fn(edit));
    },
    waiting: (board: string) => invoke('outside:waiting', board),
    take: (id: string) => invoke('outside:take', id),
    follow: (id: string, item: string) => invoke('outside:follow', id, item),
  },

  // The folders that fences watch (watched.ts).
  watched: {
    pick: (board: string, fence: string) => invoke('watched:pick', board, fence),
    stop: (board: string, fence: string) => invoke('watched:stop', board, fence),
    start: (board: string) => invoke('watched:start', board),
    onNew: (fn: (at: unknown) => void) => {
      ipcRenderer.removeAllListeners('watched:new');
      ipcRenderer.on('watched:new', (_event, at: unknown) => fn(at));
    },
    take: (board: string, fence: string) => invoke('watched:take', board, fence),
    took: (board: string, fence: string, names: string[]) => invoke('watched:took', board, fence, names),
  },

  startupNotes: () => invoke('app:startupNotes'),

  setDocument: (state: unknown) => ipcRenderer.send('app:document', state),

  relaunch: () => ipcRenderer.send('app:relaunch'),

  // Settings > App icon, sent at every start as well (app-icon.ts).
  appIcon: (id: string) => invoke('app:icon', id),

  onCommand: (fn: (cmd: string) => void) => {
    ipcRenderer.removeAllListeners('app:command');
    ipcRenderer.on('app:command', (_event, cmd: string) => fn(cmd));
  },

  onClose: (fn: (staying: boolean, ending: boolean) => Promise<boolean | 'hosting'>) => {
    // Answered on its own channel: main holds a prevented close, no invoke.
    ipcRenderer.removeAllListeners('app:close-requested');
    ipcRenderer.on('app:close-requested', (_event, ending: boolean) => {
      // Answered either way, and false makes main ask: a failed flush must not
      // leave a window that cannot be shut (main also has a ceiling).
      fn(false, ending).then(saved => ipcRenderer.send('app:close-now', saved), () => ipcRenderer.send('app:close-now', false));
    });
  },

  onOpenFiles: (fn: (files: unknown[]) => void) => {
    ipcRenderer.removeAllListeners('app:open-files');
    ipcRenderer.on('app:open-files', (_event, files: unknown[]) => fn(files));
  },
});
