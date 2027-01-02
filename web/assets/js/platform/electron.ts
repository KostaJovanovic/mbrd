// Electron adapter: translates a Bridge object into the six Platform ports.
// Reads no global -- main.ts hands the bridge in as an argument.
// Blobs do not cross IPC; this seam converts ArrayBuffer+mime both ways.

import type {
  Platform, FilesPort, LifecyclePort, NativePort, UpdatesPort, UpdateOffer, AuthPort,
  DocumentRef, OpenedFile, PickSpec, TranscodeOpts, BoardFolder, FolderListing, FoundBoards,
  GoogleSignIn, GoogleGrant, BoardVersion, FineMatte, WindowsPort,
  OutsidePort, OutsideEdit, WatchedPort,
} from './platform.ts';
import { abort, NO_FINE_MATTE } from './platform.ts';
import { fromMemory } from '../bytes.ts';
import { shellWords } from '../util.ts';
import type { McpAnswer, McpCall } from './mcp-tools.ts';
// StoreBackend is not imported: platform/ sits below storage/ in the layer
// graph, so electronStore() is checked structurally at the wiring point.

/** What `desktop/preload.ts` exposes. Written here to avoid cross-package import. */
export interface Bridge {
  bridge: number;
  /** Set by the Android shell ('capacitor'), absent on the desktop. */
  shell?: string;
  store: {
    get(store: string, key: string): Promise<unknown>;
    set(store: string, key: string, value: unknown): Promise<void>;
    del(store: string, key: string): Promise<void>;
    keys(store: string): Promise<string[]>;
    clear(store: string): Promise<void>;
    getMany(store: string, keys: string[]): Promise<unknown[]>;
    setMany(store: string, entries: [string, unknown][]): Promise<void>;
    delMany(store: string, keys: string[]): Promise<void>;
  };
  files: {
    pickOpen(): Promise<HandedFile | null>;
    pickSave(suggested: string): Promise<{ name: string, path: string } | null>;
    /** A Blob only to the Android shell, which streams it down its byte
     *  channel a chunk at a time. Electron's IPC cannot clone one. */
    write(path: string, data: ArrayBuffer | Blob): Promise<void>;
    /** A save's tail onto a file `at` bytes long. A Blob as for write(). */
    append(path: string, data: ArrayBuffer | Blob, at: number): Promise<void>;
    /** The file's size and its last `length` bytes, which hold its ZIP directory,
     *  or the `length` before `end`. */
    tail(path: string, length: number, end?: number): Promise<{ size: number, data: ArrayBuffer }>;
    read(path: string): Promise<HandedFile>;
    exists(path: string): Promise<boolean>;
    /** The rolling copies of one board, newest first. Optional: a shell from
     *  before them has none, and the shelf offers no earlier versions. */
    versions?(path: string): Promise<BoardVersion[]>;
    /** Open the app's own data folder. Absent on Android, where that folder is
     *  closed to every file manager. */
    openData?(): Promise<void>;
  };
  /** The boards folder: desktop/boards.ts, and MbrdBoards.java on Android. */
  boards: {
    list(): Promise<FolderListing | null>;
    /** A Blob as for files.write(). */
    create(suggested: string, data: ArrayBuffer | Blob): Promise<{ name: string, path: string }>;
    rename(path: string, suggested: string): Promise<{ name: string, path: string } | null>;
    trash(path: string): Promise<void>;
    reveal(): Promise<void>;
    /** Settings > Boards folder. Absent on Android. */
    place?(toStandard: boolean): Promise<boolean>;
    bring?(path: string): Promise<{ name: string, path: string }>;
    send?(path: string): Promise<{ name: string, path: string }>;
    /** Android only. */
    find?(): Promise<FoundBoards | null>;
  };
  native: {
    can(): Promise<{ transcode: boolean, matte: boolean }>;
    firstFrame(bytes: ArrayBuffer): Promise<Uint8Array | null>;
    transcode(bytes: ArrayBuffer, opts: unknown): Promise<Uint8Array | null>;
    matte(input: Float32Array): Promise<Float32Array | null>;
    matteFine(start: boolean): Promise<FineMatte>;
    decode(bytes: ArrayBuffer, name: string): Promise<Uint8Array | null>;
  };
  updates: {
    check(): Promise<void>;
    /** What the shell's updater says, for the page to show, or null. */
    onOffer(fn: (offer: UpdateOffer | null) => void): void;
    /** Put the offered update in place. On Android the page has saved the board;
     *  the desktop's quit saves it. */
    install(): Promise<void>;
    /** The update box opened or closed. The desktop's alone. */
    box?(open: boolean): void;
    /** Whether the shell's own automatic check may run. Optional: a shell from
     *  before the switch has none, and keeps checking. */
    auto?(on: boolean): Promise<void>;
  };
  /** Google Drive's sign-in, outside the page: the system browser on the
   *  desktop (google-oauth.mts), the account sheet on Android (MbrdAuth.java). */
  auth: {
    google(req: GoogleSignIn): Promise<GoogleGrant | null>;
    /** Drop what the shell kept of the sign-in. */
    forget(): Promise<void>;
  };
  /** The way in for AI apps (desktop/mcp-link.ts). None on Android. */
  mcp?: McpBridge | null;
  /** The board windows (desktop/main.ts). None on Android. */
  windows?: WindowsPort | null;
  /** Card files outside the app (desktop/outside.ts). None on Android. */
  outside?: OutsideBridge | null;
  /** Folders that fences watch (desktop/watched.ts). None on Android. */
  watched?: WatchedBridge | null;
  startupNotes(): Promise<string>;
  setDocument(state: { title: string, name: string | null, path: string | null, dirty: boolean }): void;
  relaunch(): void;
  /** Wear this app icon, sent at every start and on a change. Optional: a
   *  shell from before the choice has none, and keeps its own. */
  appIcon?(id: string): Promise<void>;
  /** Answers whether the board is saved, or 'hosting' when it is and other people
   *  have it open. `staying`: a phone's pause. */
  onClose(fn: (staying?: boolean, ending?: boolean) => Promise<boolean | 'hosting'>): void;
  onOpenFiles(fn: (files: HandedFile[]) => void): void;
  onCommand(fn: (cmd: string) => void): void;
  /** Set by the Android shell, whose Back button asks `fn` first. */
  onBack?(fn: () => boolean): void;
  // The benchmark's needs from a shell (perf/bench.ts). `save` writes into
  // `bench/` in the boards folder; `frames` is Android's FrameMetrics (null on
  // desktop). Optional, so an older shell uses download and rAF.
  bench?: {
    save(name: string, json: string): Promise<string>;
    frames: {
      start(): Promise<void>;
      stop(): Promise<{ refreshHz: number, frames: { vsync: number, total: number, deadline: number }[] }>;
    } | null;
  };
}

/** AI apps' calls (ui/mcp.ts). `setup` is what a person pastes into an AI app. */
export interface McpBridge {
  state(): Promise<{ on: boolean, setup: string }>;
  allow(on: boolean): Promise<{ on: boolean, setup: string }>;
  onCall(fn: (call: McpCall) => Promise<McpAnswer>): void;
  onCancel(fn: (id: string) => void): void;
  /** Flash the window: a question is waiting for the person. */
  attention(): void;
}

type NamedBytes = { name: string, data: ArrayBuffer };

/** OutsidePort, with the bytes Electron's IPC can carry. */
export interface OutsideBridge {
  drag(files: NamedBytes[]): Promise<void>;
  open(card: { board: string, item: string }, file: NamedBytes): Promise<void>;
  onEdited(fn: (edit: OutsideEdit) => void): void;
  waiting(board: string): Promise<OutsideEdit[]>;
  take(id: string): Promise<NamedBytes | null>;
  follow(id: string, item: string): Promise<void>;
}

/** WatchedPort, with bytes for files. */
export type WatchedBridge = Omit<WatchedPort, 'take'> & {
  take(board: string, fence: string): Promise<{ files: (NamedBytes & { mtime: number })[], later: boolean }>;
};

/** A file the main process read: bytes, name, and path. */
export interface HandedFile {
  name: string;
  path: string;
  /** A Blob from the Android shell, which fetches a file rather than cloning it. */
  data: ArrayBuffer | Blob;
}

/** Tagged wrapper so the far side can tell a Blob from a JSON value. */
interface Bytes {
  __bytes: true;
  data: ArrayBuffer;
  mime?: string;
}

const isBytes = (v: unknown): v is Bytes =>
  // SAFETY: a non-null object, read for one field that is compared, not trusted.
  !!v && typeof v === 'object' && (v as Bytes).__bytes === true;

const fileOf = (h: HandedFile) => fromMemory(new File([h.data], h.name));
const refOf = (h: { name: string, path: string }): DocumentRef => ({ name: h.name, path: h.path });

/** Recursively convert Blobs to `{ __bytes, data, mime }` for IPC. */
async function down(value: unknown): Promise<unknown> {
  if (value instanceof Blob) {
    return { __bytes: true, data: await value.arrayBuffer(), mime: value.type } satisfies Bytes;
  }
  if (Array.isArray(value)) return Promise.all(value.map(down));
  if (isPlain(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) out[key] = await down(v);
    return out;
  }
  return value;
}

/** Reverse: bytes wrappers back to Blobs. */
function up(value: unknown): unknown {
  if (isBytes(value)) return new Blob([value.data], { type: value.mime || '' });
  if (Array.isArray(value)) return value.map(up);
  if (isPlain(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) out[key] = up(v);
    return out;
  }
  return value;
}

/** Only plain objects are safe to walk; Date, Map, TypedArray etc. are not. */
function isPlain(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Assert string key; non-strings would break the file backend's naming. */
function k(key: unknown): string {
  if (typeof key !== 'string') throw new Error('the desktop store keys by string');
  return key;
}

// --- The store ---

/** idb.ts's eight functions, backed by files. Wired separately in main.ts. */
export function electronStore(bridge: Bridge) {
  return {
    get: async (store: string, key: unknown) => up(await bridge.store.get(store, k(key))),
    set: async (store: string, key: unknown, value: unknown) =>
      bridge.store.set(store, k(key), await down(value)),
    del: (store: string, key: unknown) => bridge.store.del(store, k(key)),
    keys: (store: string) => bridge.store.keys(store),
    clear: (store: string) => bridge.store.clear(store),
    getMany: async (store: string, list: unknown[]) =>
      (await bridge.store.getMany(store, list.map(k))).map(up),
    setMany: async (store: string, entries: [unknown, unknown][]) => {
      // SAFETY: k() returns a string or throws, so each literal is a real pair.
      // The assertion keeps the tuple type an array literal would widen away.
      const packed = await Promise.all(
        entries.map(async ([key, value]) => [k(key), await down(value)] as [string, unknown]));
      return bridge.store.setMany(store, packed);
    },
    delMany: (store: string, list: unknown[]) => bridge.store.delMany(store, list.map(k)),
  };
}

// --- The ports ---

/** A board on its way to the shell. A phone given the whole board as one
 *  ArrayBuffer held all 400 MB of it at once, and copied it again chunk by
 *  chunk on the way down, so the Android shell takes the Blob. */
const bytesOf = async (bridge: Bridge, blob: Blob) =>
  bridge.shell === 'capacitor' ? blob : blob.arrayBuffer();

function electronFolder(bridge: Bridge): BoardFolder {
  const { place, bring, send, find } = bridge.boards;
  return {
    place,
    find,
    bring: bring && (async ref => {
      if (!ref.path) throw abort('That document has no file');
      return refOf(await bring(ref.path));
    }),
    send: send && (async ref => {
      if (!ref.path) throw abort('That document has no file');
      return refOf(await send(ref.path));
    }),
    list: () => bridge.boards.list(),
    create: async (suggested, blob) =>
      refOf(await bridge.boards.create(suggested, await bytesOf(bridge, blob))),
    async rename(ref, suggested) {
      if (!ref.path) return null;
      const moved = await bridge.boards.rename(ref.path, suggested);
      return moved ? refOf(moved) : null;
    },
    async trash(ref) {
      if (ref.path) await bridge.boards.trash(ref.path);
    },
    reveal: () => bridge.boards.reveal(),
  };
}

function electronFiles(bridge: Bridge): FilesPort {
  return {
    folder: electronFolder(bridge),
    openData: bridge.files.openData,
    canPick: () => true,

    async pickOpen(_spec: PickSpec) {
      const handed = await bridge.files.pickOpen();
      if (!handed) throw abort('Nothing picked');
      return { file: fileOf(handed), ref: refOf(handed) };
    },

    async pickSave(suggested: string, _spec: PickSpec) {
      const ref = await bridge.files.pickSave(suggested);
      if (!ref) throw abort('Nothing picked');
      return refOf(ref);
    },

    async write(ref: DocumentRef, blob: Blob) {
      // No path: prompt for one rather than downloading silently.
      const target = ref.path ?? (await bridge.files.pickSave(ref.name))?.path;
      if (!target) throw abort('Nothing picked');
      await bridge.files.write(target, await bytesOf(bridge, blob));
    },

    async append(ref: DocumentRef, blob: Blob, at: number) {
      if (!ref.path) throw abort('That document has no file');
      await bridge.files.append(ref.path, await bytesOf(bridge, blob), at);
    },

    async tail(ref: DocumentRef, length: number, end?: number) {
      if (!ref.path) throw abort('That document has no file');
      const { size, data } = await bridge.files.tail(ref.path, length, end);
      return { size, bytes: new Uint8Array(data) };
    },

    async read(ref: DocumentRef) {
      if (!ref.path) throw abort('That document has no file');
      return fileOf(await bridge.files.read(ref.path));
    },

    async exists(ref: DocumentRef) {
      if (!ref.path) return true;
      return bridge.files.exists(ref.path);
    },

    async versions(ref: DocumentRef) {
      if (!ref.path || !bridge.files.versions) return [];
      const list = await bridge.files.versions(ref.path);
      return Array.isArray(list) ? list.filter(v =>
        typeof v?.path === 'string' && Number.isFinite(v.at) && Number.isFinite(v.size)) : [];
    },
  };
}

function electronLifecycle(bridge: Bridge): LifecyclePort {
  return {
    onCloseRequested(fn) {
      // Main holds the close until this resolves, and asks first at false.
      bridge.onClose(async (staying, ending) => {
        try {
          return await fn(staying, ending);
        } catch (err) {
          console.warn('[mbrd] close handler:', err);
          return false;
        }
      });
    },
    onOpenFiles(fn) {
      bridge.onOpenFiles(handed => {
        fn(handed.map((h): OpenedFile => ({ file: fileOf(h), ref: refOf(h) })));
      });
    },
    onBack(fn) {
      bridge.onBack?.(fn);
    },
  };
}

/** Native port. Null on failure; callers always have a fallback. */
function electronNative(bridge: Bridge): NativePort {
  // Asked once at boot; false until the answer arrives (safe default).
  let canTranscode = false;
  bridge.native.can()
    .then(can => { canTranscode = can.transcode; })
    .catch(() => { /* an older shell with no such channel; false stands */ });

  // Copy into an unshared ArrayBuffer; Node's Buffer may share its allocation.
  const bytesToBlob = (data: Uint8Array | null, type: string): Blob | null => {
    if (!data?.length) return null;
    const buffer = new ArrayBuffer(data.length);
    new Uint8Array(buffer).set(data);
    return new Blob([buffer], { type });
  };

  // Collapse failures to null: callers do not distinguish can't from won't.
  const quiet = async <T>(work: Promise<T>): Promise<T | null> => {
    try {
      return await work;
    } catch (err) {
      console.warn('[mbrd] the shell could not do that natively:', err);
      return null;
    }
  };

  return {
    canTranscode: () => canTranscode,

    firstFrame: async (bytes: ArrayBuffer) =>
      bytesToBlob(await quiet(bridge.native.firstFrame(bytes)), 'image/png'),

    transcode: async (bytes: ArrayBuffer, _name: string, opts: TranscodeOpts) =>
      bytesToBlob(await quiet(bridge.native.transcode(bytes, opts)), 'video/mp4'),

    matte: async (input: Float32Array) => quiet(bridge.native.matte(input)),

    matteFine: async (start: boolean) => await quiet(bridge.native.matteFine(start)) ?? NO_FINE_MATTE,

    decode: async (bytes: ArrayBuffer, name: string) => {
      const png = bytesToBlob(await quiet(bridge.native.decode(bytes, name)), 'image/png');
      if (!png) return null;
      // ImageBitmap cannot cross IPC; PNG bytes travel instead.
      return createImageBitmap(png);
    },
  };
}

// Update port. A failed check is one of the desktop's answers; on the phone it is
// let through to be said.
function electronUpdates(bridge: Bridge): UpdatesPort {
  const phone = bridge.shell === 'capacitor';
  return {
    check: () => phone ? bridge.updates.check() : bridge.updates.check().catch(() => {}),
    answersOnPage: phone,
    onOffer: fn => bridge.updates.onOffer(fn),
    install: () => bridge.updates.install().catch(() => {}),
    boxOpen: open => bridge.updates.box?.(open),
    setAuto: on => { void bridge.updates.auto?.(on).catch(() => {}); },
  };
}

/** Sign-in port. An IPC failure arrives as "Error invoking remote method
 *  'auth:google': Error: <why>", and the page shows only the why. */
function electronAuth(bridge: Bridge): AuthPort {
  return {
    googleClient: bridge.shell === 'capacitor' ? 'android' : 'desktop',
    google: req => bridge.auth.google(req).catch((err: unknown) => {
      throw new Error(shellWords(err instanceof Error ? err.message : String(err)));
    }),
    forget: () => bridge.auth.forget(),
  };
}

function electronOutside(outside: OutsideBridge | null | undefined): OutsidePort | null {
  if (!outside) return null;
  const bytes = async ({ name, blob }: { name: string, blob: Blob }) => ({ name, data: await blob.arrayBuffer() });
  return {
    drag: async files => outside.drag(await Promise.all(files.map(bytes))),
    open: async (card, file) => outside.open(card, await bytes(file)),
    onEdited: fn => outside.onEdited(fn),
    waiting: board => outside.waiting(board),
    take: async id => {
      const got = await outside.take(id);
      return got && new File([got.data], got.name);
    },
    follow: (id, item) => outside.follow(id, item),
  };
}

function electronWatched(watched: WatchedBridge | null | undefined): WatchedPort | null {
  return watched ? {
    ...watched,
    take: async (board, fence) => {
      const { files, later } = await watched.take(board, fence);
      return { files: files.map(f => new File([f.data], f.name, { lastModified: f.mtime })), later };
    },
  } : null;
}

/** Assemble all ports from a bridge. Called once from main.ts. */
export function electronPlatform(bridge: Bridge): Platform {
  return {
    files: electronFiles(bridge),
    lifecycle: electronLifecycle(bridge),
    native: electronNative(bridge),
    updates: electronUpdates(bridge),
    auth: electronAuth(bridge),
    windows: bridge.windows ?? null,
    outside: electronOutside(bridge.outside),
    watched: electronWatched(bridge.watched),
    setDocument: state => bridge.setDocument({
      title: state.title,
      name: state.ref?.name ?? null,
      path: state.ref?.path ?? null,
      dirty: state.dirty,
    }),
    relaunch: () => bridge.relaunch(),
    setIcon: id => { void bridge.appIcon?.(id).catch(() => {}); },
  };
}
