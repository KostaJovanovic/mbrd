// Platform abstraction: six members for the questions a native shell answers
// differently from a browser tab. "Desktop" means "a native shell is wired":
// Electron, or the Android shell (mobile/bridge/), which sets the same bridge.
// The window's frame is not a member. Unwired is the web. setPlatform() wires a
// shell. The bridge global is read only in main.ts; this module never touches it.

import { readPref, writePref } from '../prefs.ts';

/** A file the app has open. `path` is desktop-only; the web uses a handle. */
export interface DocumentRef {
  name: string;
  /** Absolute path, desktop only. */
  path?: string;
}

/** What a picker will accept, in the File System Access API's shape. */
export interface PickerType {
  description?: string;
  accept: Record<string, string[]>;
}

/** Both spellings of an accept list: `types` for FSAA, `accept` for `<input>`. */
export interface PickSpec {
  types: PickerType[];
  accept: string;
  mode: string;
}

/** A board file in the shell's boards folder. `at` is when it last changed.
 *  `online`: only in OneDrive or the like, so reading any of it downloads it. */
export interface FolderBoard {
  name: string;
  path: string;
  at: number;
  size?: number;
  online?: boolean;
  /** In a portable copy of the app: whether it is inside that copy's own folder. */
  portable?: boolean;
}

/** The boards folder and its boards. The desktop also names the `standard` one,
 *  for no choice made, and in `folders` every folder the files are from: this
 *  one and those used before it. `blind`: Android 11 and later, where boards from
 *  an earlier install or from a PC are left out of `files` until find(). */
export interface FolderListing {
  folder: string;
  files: FolderBoard[];
  standard?: string;
  /** A portable copy's only: where this computer keeps its boards. */
  computer?: string;
  folders?: string[];
  blind?: boolean;
}

/** The boards folder, where a shell keeps one, and every board is a file in it. */
export interface BoardFolder {
  /** Null where the shell keeps no folder. */
  list(): Promise<FolderListing | null>;
  /** A new board file, under the first free name like `suggested`. */
  create(suggested: string, blob: Blob): Promise<DocumentRef>;
  /** Rename a board in the folder. Null for a file elsewhere, which keeps its name. */
  rename(ref: DocumentRef, suggested: string): Promise<DocumentRef | null>;
  /** Move a board in the folder to the bin. */
  trash(ref: DocumentRef): Promise<void>;
  /** Open the folder in the system's file manager. */
  reveal(): Promise<void>;
  /** Desktop only: use the standard folder, or ask for another. False when
   *  nothing changed. The boards stay where they are. */
  place?: ((toStandard: boolean) => Promise<boolean>) | undefined;
  /** Desktop only: move a board from a folder used before into this one. */
  bring?: ((ref: DocumentRef) => Promise<DocumentRef>) | undefined;
  /** Portable copy only: copy a board to the other place, this computer or that copy. */
  send?: ((ref: DocumentRef) => Promise<DocumentRef>) | undefined;
  /** Android only: ask for the folder, and take in the boards a `blind` listing
   *  leaves out. Null when nothing was picked. */
  find?: (() => Promise<FoundBoards | null>) | undefined;
}

export interface FoundBoards {
  found: number;
  failed: number;
}

/** File I/O port. Plan §4 *files*. */
export interface FilesPort {
  /** The boards folder. Null on the web, where a board lives in the browser. */
  folder: BoardFolder | null;
  /** Desktop only: open the app's own data folder in the file manager. */
  openData?: (() => Promise<void>) | undefined;
  /** Whether a real save-file picker exists (false on Safari/Firefox). */
  canPick(): boolean;
  pickOpen(spec: PickSpec): Promise<{ file: File, ref: DocumentRef }>;
  pickSave(suggested: string, spec: PickSpec): Promise<DocumentRef>;
  /** Write bytes. Atomic on desktop; streams or downloads on web. */
  write(ref: DocumentRef, blob: Blob): Promise<void>;
  // Desktop only: add a save's tail to the file, which must be `at` bytes long
  // (appendZip() in storage/zip.ts). Throws, leaving the file as it was, if the
  // length changed. The web always writes a board whole.
  append?(ref: DocumentRef, blob: Blob, at: number): Promise<void>;
  /**
   * A shell only: the file's length, and its last `length` bytes (all of it
   * when shorter) - the ZIP directory, which the first append of a session
   * reads the file's layout from (layoutFromTail() in storage/zip.ts). With
   * `end`, the `length` bytes before that place instead.
   */
  tail?(ref: DocumentRef, length: number, end?: number): Promise<{ size: number, bytes: Uint8Array }>;
  /** Desktop only: read a document back by path. */
  read(ref: DocumentRef): Promise<File>;
  /** Whether the file still exists at its path. Web always returns true. */
  exists(ref: DocumentRef): Promise<boolean>;
  /** A shell only: the rolling copies the shell keeps of this board file
   *  (desktop/backups.mts, MbrdBackups.java), newest first, each readable with
   *  read(). Empty where there are none. */
  versions?(ref: DocumentRef): Promise<BoardVersion[]>;
}

/** One earlier copy of a board: a backup file in a shell, a snapshot on the web. */
export interface BoardVersion {
  /** The file's path in a shell; the snapshot's key on the web. */
  path: string;
  /** When it was taken, in ms since the epoch. */
  at: number;
  size: number;
}

/** A file handed over. `ref` with a path means Save writes back to it. */
export interface OpenedFile {
  file: File;
  ref: DocumentRef | null;
}

/** Close/quit and file-open events. Plan §4 *lifecycle*. */
export interface LifecyclePort {
  /** Register a flush to run before the app goes away. The desktop awaits it,
   *  and asks before closing when it answers false, the board is not saved, or
   *  'hosting', it is saved and open to other people.
   *  `staying`: only put in the background, so nothing on screen may close. */
  onCloseRequested(fn: (staying?: boolean, ending?: boolean) => Promise<boolean | 'hosting'>): void;
  /** A shell only: files opened via argv, double-click, a second launch, or
   *  Android's "Open with" and "Share to". */
  onOpenFiles(fn: (files: OpenedFile[]) => void): void;
  /** The phone's Back button. `fn` closes the top layer and answers whether
   *  it closed anything. The Android shell sends its own; a phone's browser or
   *  installed PWA gets webBack(); the desktop has no Back to send. */
  onBack(fn: () => boolean): void;
}

/** Options for a native transcode. */
export interface TranscodeOpts {
  maxEdge?: number;
  bitrate?: number;
}

/** The shell's downloaded cut-out model: its name, whether it can be used, and
 *  how much of it has come (0 to 1), null when it is not coming. */
export type FineMatte = { model: string, ready: boolean, share: number | null };
export const NO_FINE_MATTE: FineMatte = { model: '', ready: false, share: null };

/** Native-process work. Every method returns null when unavailable; callers fall back. */
export interface NativePort {
  firstFrame(bytes: ArrayBuffer, name: string): Promise<Blob | null>;
  /** Synchronous: whether the UI should offer clip shrinking at all. */
  canTranscode(): boolean;
  transcode(bytes: ArrayBuffer, name: string, opts: TranscodeOpts): Promise<Blob | null>;
  /** Background removal: 1x3x320x320 for u2netp, 1x3x1024x1024 for the better model. One value a pixel back. */
  matte(input: Float32Array): Promise<Float32Array | null>;
  /** Where that better model is. `start` sets off its download, and the answer never waits for it. */
  matteFine(start: boolean): Promise<FineMatte>;
  decode(bytes: ArrayBuffer, name: string): Promise<ImageBitmap | null>;
}

/** Update port. Plan §4 *updates*. */
export interface UpdatesPort {
  /** Start a check. The answer comes back through onOffer, so the promise
   *  carries nothing. */
  check(): Promise<void>;
  /** True where the answer is a toast and the sidebar's Update row (Android),
   *  so the press is acknowledged on the page before the answer arrives. False
   *  on the desktop, whose answers are the update box's (ui/update-box.ts). */
  readonly answersOnPage: boolean;
  /** What the shell's updater says for the page to show, or null. */
  onOffer(fn: (offer: UpdateOffer | null) => void): void;
  /** Put the offered update in place. The phone's caller saves the board first. */
  install(): Promise<void>;
  /** The desktop's update box opened or closed. While it is open the title bar
   *  has no Update button, and the shell says again what it knows. */
  boxOpen(open: boolean): void;
  /** Tell the shell whether its own automatic check may run. The check on request
   *  (Help, the panel row) runs either way. */
  setAuto(on: boolean): void;
}

/** Per device, never in a board: whether to look for an update by itself. */
const AUTO_UPDATES_KEY = 'mbrd.updates.auto';

/** Whether the shell checks for updates by itself. On unless turned off. */
export const autoUpdatesOn = (): boolean => readPref(AUTO_UPDATES_KEY) !== '0';

/** The panel's switch: remembered here and handed to the shell at once. */
export function setAutoUpdates(on: boolean): void {
  writePref(AUTO_UPDATES_KEY, on ? '1' : '0');
  current.updates.setAuto(on);
}

/** The desktop's switch for AI apps, held here for the panel: main.ts fills it
 *  once the shell has said how it stands. Null where a shell has none. */
type McpSwitch = { on: boolean, setup: string, set(on: boolean): void };
let mcp: McpSwitch | null = null;
export const mcpSwitch = () => mcp;
export function setMcpSwitch(next: McpSwitch) { mcp = next; }

/** The desktop's boards folder, held here for the panel in the same way. */
type FolderSwitch = { folder: string, standard: string, set(toStandard: boolean): void };
let folders: FolderSwitch | null = null;
export const folderSwitch = () => folders;
export function setFolderSwitch(next: FolderSwitch) { folders = next; }

// What the phone's updater says (MbrdUpdate.java). `available`, `ready`,
// `downloading` (with `progress` 0 to 1) and `failed` are offers shown on the
// sidebar's Update row, where a press downloads, installs or retries. `said` is
// a passing answer to Check for updates, shown in a toast. `note` is the whole
// sentence. The second line is the desktop's alone (desktop/chrome/bridge.ts).
export type UpdateOfferState = 'available' | 'ready' | 'downloading' | 'failed' | 'said'
  | 'checking' | 'current' | 'absent' | 'dev' | 'manual' | 'installing';

export interface UpdateOffer {
  state: UpdateOfferState;
  version: string;
  progress: number;
  note: string;
}

const OFFER_STATES = new Set<string>(['available', 'ready', 'downloading', 'failed']);

let heldOffer: UpdateOffer | null = null;

/** The update the sidebar's Update row offers, or null for no row. */
export const updateOffer = (): UpdateOffer | null => heldOffer;

/** main.ts writes what the shell announced. A passing answer does not touch the row. */
export function setUpdateOffer(offer: UpdateOffer | null): void {
  if (offer?.state === 'said') return;
  heldOffer = offer && OFFER_STATES.has(offer.state) && typeof offer.version === 'string'
    ? { state: offer.state, version: offer.version, progress: Number(offer.progress) || 0, note: String(offer.note ?? '') }
    : null;
}

/** Install the next update the phone's shell offers, with no press: armed by
 *  the newer-board question's Check for updates. */
let installNext = false;
export function installNextOffer(): void { installNext = true; }

/** Whether this offer is the one to install now. main.ts asks of each offer;
 *  a download already running keeps it armed, any other answer disarms it. */
export function takeOfferInstall(offer: UpdateOffer | null): boolean {
  if (!installNext) return false;
  if (offer?.state === 'downloading') return false;
  installNext = false;
  return offer?.state === 'available' || offer?.state === 'ready';
}

/** Sign-in port: Google Drive's, where the page cannot open a popup of its
 *  own. The desktop denies the popup and serves app://, which Google does not
 *  know, and Android serves https://app. */
export interface AuthPort {
  /** Which Google OAuth client this shell signs in with. */
  googleClient: 'web' | 'desktop' | 'android';
  /** Sign in outside the page. The web never calls it: google.ts opens its popup.
   *  Null only for a `silent` request, when somebody has to sign in. */
  google(req: GoogleSignIn): Promise<GoogleGrant | null>;
  /** Drop what the shell kept of the sign-in. */
  forget(): Promise<void>;
}

/** The desktop's client, and the one scope. Android sends only the scope:
 *  Google finds its client by the app's package name and signature. */
export interface GoogleSignIn {
  clientId: string;
  clientSecret: string;
  scope: string;
  /** Renew the sign-in the shell already has, and show nothing. */
  silent?: boolean;
  /** The token Google just refused, for Android to drop from its own cache. */
  stale?: string;
}

export interface GoogleGrant {
  token: string;
  /** Seconds. */
  expiresIn: number;
}

/** What the shell is told about the document on screen. */
export interface DocumentState {
  title: string;
  ref: DocumentRef | null;
  dirty: boolean;
  /** Whether the board is one somebody made - named, or with something on it.
   *  The web tab names only such a board; see webSetDocument(). */
  owned?: boolean;
}

/** The desktop's board windows, each with a page and a board of its own. */
export interface WindowsPort {
  /** What this window starts on: the file it had before a reload, or none.
   *  `blank`: it then starts a new board, never the one of the last run. */
  mine(): Promise<{ path: string | null, blank: boolean }>;
  /** Open another, on a board's file or on a new board. */
  open(path?: string): Promise<void>;
  /** Bring forward the other window that has this file. False when none has. */
  show(path: string): Promise<boolean>;
  /** The files the other windows have. */
  others(): Promise<string[]>;
  // This window over other work (desktop/float.ts). Each turns itself on or off,
  // and answers how it stands.
  onTop(): Promise<boolean | null>;
  /** 25, 50 or 75 percent. The one it has already makes it solid. */
  seeThrough(percent: number): Promise<number | null>;
  /** The Electron accelerator that ends it, '' once it is off, or null when it
   *  could not be turned on, since no key would turn it off. */
  clickThrough(): Promise<string | null>;
}

/** A card's file saved by another program. `items` are the ids the card has had. */
export interface OutsideEdit { id: string, board: string, items: string[] }

type NamedBlob = { name: string, blob: Blob };

/** Card files outside the app (desktop/outside.ts). */
export interface OutsidePort {
  /** Go on with the drag under way as the system's, with these files. */
  drag(files: NamedBlob[]): Promise<void>;
  /** Ask which program, and open the file in it. */
  open(card: { board: string, item: string }, file: NamedBlob): Promise<void>;
  onEdited(fn: (edit: OutsideEdit) => void): void;
  /** The edits not taken yet for this board. */
  waiting(board: string): Promise<OutsideEdit[]>;
  /** The file as saved. Null when it was taken already. */
  take(id: string): Promise<File | null>;
  /** The card that took it has this id now. */
  follow(id: string, item: string): Promise<void>;
}

/** Folders that fences watch (desktop/watched.ts). A board and a fence are ids. */
export interface WatchedPort {
  /** Ask for a folder. Its name, or null when none was picked. */
  pick(board: string, fence: string): Promise<string | null>;
  stop(board: string, fence: string): Promise<void>;
  /** This board is on screen: watch for it, and answer its fences' folders. */
  start(board: string): Promise<{ fence: string, folder: string }[]>;
  onNew(fn: (at: { board: string, fence: string }) => void): void;
  /** The next new files. `later`: some are still being written. */
  take(board: string, fence: string): Promise<{ files: File[], later: boolean }>;
  /** These are on the board, and the board is saved. */
  took(board: string, fence: string, names: string[]): Promise<void>;
}

/** The whole of what a shell answers. */
export interface Platform {
  files: FilesPort;
  lifecycle: LifecyclePort;
  native: NativePort;
  updates: UpdatesPort;
  auth: AuthPort;
  /** Null on the web and on Android. */
  windows: WindowsPort | null;
  outside: OutsidePort | null;
  watched: WatchedPort | null;
  /** Tell the shell what is on screen. On the web, the tab's title. */
  setDocument(state: DocumentState): void;
  /** Reload on web; relaunch the process on desktop. */
  relaunch(): void;
  /** Wear this app icon, an APP_ICONS id. The page's own links are ui/app-icon.ts's. */
  setIcon(id: string): void;
}

// --- The web defaults ---

/** File System Access API surface, undeclared in lib.dom. */
interface FilePickerOptions {
  suggestedName?: string;
  types?: { description?: string, accept: Record<string, string[]> }[];
  multiple?: boolean;
}

declare global {
  interface Window {
    showSaveFilePicker?: (opts?: FilePickerOptions) => Promise<FileSystemFileHandle>;
    showOpenFilePicker?: (opts?: FilePickerOptions) => Promise<FileSystemFileHandle[]>;
  }
}

/** Dismissed-picker error. Callers test `err.name === 'AbortError'`. */
export function abort(what: string): Error {
  const err = new Error(what);
  err.name = 'AbortError';
  return err;
}

// Deferred: node --test imports this with no browser.
const hasWindow = () => typeof window !== 'undefined';

// Handle kept beside the ref: refs cross the bridge and serialise; handles do not.
const handles = new WeakMap<DocumentRef, FileSystemFileHandle>();

/** A ref that Save can write through; launchQueue hands main.ts such a handle. */
export function refForHandle(handle: FileSystemFileHandle): DocumentRef {
  const ref: DocumentRef = { name: handle.name };
  handles.set(ref, handle);
  return ref;
}

// Cleared the first time a handle cannot be written (see write()): a picker that
// cannot write leaves an empty file behind each time, so download instead. A
// reload asks again.
let pickerWrites = true;

const canPick = () => pickerWrites && hasWindow() && typeof window.showSaveFilePicker === 'function';

const webFiles: FilesPort = {
  folder: null,
  canPick,

  async pickOpen(spec: PickSpec) {
    if (!hasWindow()) throw abort('No file picker here');
    if (typeof window.showOpenFilePicker === 'function') {
      const [handle] = await window.showOpenFilePicker({ types: spec.types, multiple: false });
      if (!handle) throw abort('Nothing picked');
      return { file: await handle.getFile(), ref: refForHandle(handle) };
    }
    const [file] = await viaInput(spec);
    if (!file) throw abort('Nothing picked');
    // No handle: write() will fall back to download (Safari/Firefox).
    return { file, ref: { name: file.name } };
  },

  async pickSave(suggested: string, spec: PickSpec) {
    if (!canPick()) throw abort('No file picker in this browser');
    return refForHandle(await window.showSaveFilePicker!({ suggestedName: suggested, types: spec.types }));
  },

  async write(ref: DocumentRef, blob: Blob) {
    const handle = handles.get(ref);
    if (!handle) {
      download(blob, ref.name);
      return;
    }
    // A picker that opens is no promise of writing: Samsung Internet creates the file
    // and then refuses createWritable(). Fall back to a download. Only around
    // createWritable(), which throws before anything is written; a mid-stream failure
    // has already touched the file.
    let writable;
    try {
      writable = await handle.createWritable();
    } catch {
      pickerWrites = false;
      download(blob, ref.name);
      return;
    }
    // pipeTo streams chunks rather than buffering; it closes the destination.
    await blob.stream().pipeTo(writable);
  },

  read: async () => { throw abort('A browser cannot open a file by name'); },
  exists: async () => true,
};

/** Last segment of a path, splitting on both `/` and `\`. */
export const fileNameOf = (path: string) => path.split(/[\\/]/).pop() || path;

/** Trigger a download, the fallback when there is no File System Access API. */
function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  // Revoke late: Safari needs the URL to survive the click turn.
  setTimeout(() => URL.revokeObjectURL(url), 20000);
}

/** Fallback picker via the hidden `<input>`. Resolves empty on dismiss. */
function viaInput(spec: PickSpec) {
  return new Promise<File[]>(resolve => {
    // SAFETY: index.html carries <input id="file-input" type="file">, and
    // tests/element-ids.test.js holds that id in both directions.
    const input = document.getElementById('file-input') as HTMLInputElement;
    const prevAccept = input.accept;
    input.accept = spec.accept;
    input.multiple = false;
    // Left by a cancelled Camera, it would open the camera for a board.
    input.removeAttribute('capture');
    // import/drop.ts stands down on a mode it does not own.
    input.dataset.mode = spec.mode;

    let settled = false;
    const finish = (files: File[]) => {
      if (settled) return;
      settled = true;
      input.removeEventListener('change', onChange);
      input.removeEventListener('cancel', onCancel);
      removeEventListener('focus', onFocus);
      input.accept = prevAccept;
      input.multiple = true;
      input.value = '';
      delete input.dataset.mode;
      resolve(files);
    };
    const picked = () => [...input.files ?? []];
    const onChange = () => finish(picked());
    const onCancel = () => finish([]);
    // Focus fires before `change`; the delay lets change land first.
    const onFocus = () => setTimeout(() => finish(picked()), 300);

    input.addEventListener('change', onChange);
    input.addEventListener('cancel', onCancel);
    addEventListener('focus', onFocus, { once: true });
    input.click();
  });
}

const webLifecycle: LifecyclePort = {
  onCloseRequested(fn) {
    if (!hasWindow()) return;
    // Both: visibilitychange is reliable on phones; pagehide on desktop close.
    addEventListener('pagehide', () => { void fn(); });
    addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') void fn(true);
    });
  },
  onOpenFiles: () => {},
  onBack: webBack,
};

// Back on a phone browser or installed PWA closes the top menu or dialog first.
// One history entry guards the page; a Back that closed nothing is passed on.
// Re-armed on the next press or key, since Chrome's Back skips entries pushed
// without user activation. Not CloseWatcher, which answers Escape too and would
// then leave the app. Coarse pointer or installed app only.
function webBack(fn: () => boolean) {
  if (!hasWindow() || typeof history === 'undefined' || typeof matchMedia !== 'function') return;
  if (!matchMedia('(pointer: coarse)').matches && !matchMedia('(display-mode: standalone)').matches) return;
  let armed = false;
  const onUse = () => {
    if (armed) return;
    armed = true;
    history.pushState({ mbrdBack: true }, '');
  };
  addEventListener('pointerdown', onUse, true);
  addEventListener('keydown', onUse, true);
  // The state under the guard is not ours. Landing on the guard is a navigation,
  // not Back. SAFETY: history.state is any; only the flag pushed above is read.
  addEventListener('popstate', e => {
    if (!armed || (e.state as { mbrdBack?: boolean } | null)?.mbrdBack) return;
    armed = false;
    if (!fn()) history.back();
  });
}

const webNative: NativePort = {
  canTranscode: () => false,
  firstFrame: async () => null,
  transcode: async () => null,
  matte: async () => null,
  matteFine: async () => NO_FINE_MATTE,
  decode: async () => null,
};

// The web's updater is the service worker (main.ts), so a check does nothing.
const webUpdates: UpdatesPort = {
  check: async () => {},
  answersOnPage: false,
  onOffer: () => {},
  install: async () => {},
  boxOpen: () => {},
  setAuto: () => {},
};

const webAuth: AuthPort = {
  googleClient: 'web',
  google: () => Promise.reject(new Error('the page signs in through its own popup')),
  forget: async () => {},
};

/** The page's own title, kept for a board nobody has made anything of yet. */
let staticTitle: string | null = null;

// The tab names its board, to tell tabs apart. An untouched board keeps the
// page's title, which search engines and first visits read.
function webSetDocument(state: DocumentState) {
  if (!hasWindow() || typeof document === 'undefined') return;
  staticTitle ??= document.title;
  document.title = state.owned && state.title ? `${state.title} - mbrd` : staticTitle;
}

const web: Platform = {
  files: webFiles,
  lifecycle: webLifecycle,
  native: webNative,
  updates: webUpdates,
  auth: webAuth,
  windows: null,
  outside: null,
  watched: null,
  setDocument: webSetDocument,
  relaunch: () => { location.reload(); },
  setIcon: () => {},
};

// --- The door ---

let current: Platform = web;
let wired = false;

/** Wire a shell. null restores web defaults. Called once from main.ts. */
export function setPlatform(p: Platform | null | undefined): void {
  current = p ?? web;
  wired = !!p;
}

/** Whether a shell was wired. A wiring question, not a capability test. */
export function isDesktop(): boolean {
  return wired;
}

/** Whether Back is a plain navigation: a desktop browser. A phone's or an installed
 *  copy's goes through webBack()'s guard entry, and an app's through its shell. */
export const backIsNavigation = () => !isDesktop()
  && !matchMedia('(pointer: coarse)').matches && !matchMedia('(display-mode: standalone)').matches;

// Getters: callers import at module scope before setPlatform() runs.
export const platform: Readonly<Platform> = {
  get files() { return current.files; },
  get lifecycle() { return current.lifecycle; },
  get native() { return current.native; },
  get updates() { return current.updates; },
  get auth() { return current.auth; },
  get windows() { return current.windows; },
  get outside() { return current.outside; },
  get watched() { return current.watched; },
  setDocument(state) { current.setDocument(state); },
  relaunch() { current.relaunch(); },
  setIcon(id) { current.setIcon(id); },
};
