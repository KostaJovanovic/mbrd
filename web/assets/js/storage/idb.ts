// IndexedDB stores (kv, assets, library, matte) behind the exports; desktop
// swaps in files with setStoreBackend(). A batch may tear there, so callers write
// assets first; clear() must be all-or-nothing.

const DB_NAME = 'mbrd';
// v2: library store, v3: matte store. Upgrades only create missing stores.
const DB_VERSION = 3;

export type StoreName = 'kv' | 'assets' | 'library' | 'matte';

let dbPromise: Promise<IDBDatabase> | null = null;

/** Which open() the cached promise belongs to, so a late `close` of a replaced
 *  handle does not drop the current one. */
let generation = 0;

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  const mine = ++generation;
  const forget = () => { if (generation === mine) dbPromise = null; };
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    // Success can follow `blocked` (a v1 tab closing), so settle once, and close
    // a late connection or it blocks the next upgrade.
    let settled = false;
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets');
      // The board library: one packed .mbrd blob per saved board, keyed by board
      // id. Self-contained, so it never touches the `assets` store the live board
      // is swept against - a board in here survives regardless of what the active
      // board's autosave deletes.
      if (!db.objectStoreNames.contains('library')) db.createObjectStore('library');
      // Derived cut-outs, safe to drop (storage/matte-cache.ts).
      if (!db.objectStoreNames.contains('matte')) db.createObjectStore('matte');
    };
    req.onsuccess = () => {
      const db = req.result;
      // Another tab opening a newer schema version blocks on any connection
      // still holding the old one. Step aside and drop the cached handle so the
      // next operation reconnects, instead of deadlocking that upgrade forever.
      db.onversionchange = () => { db.close(); forget(); };
      // Eviction or "Clear site data" force-closes handles: drop the cache, or
      // session.ts stops saving for the rest of the session.
      db.onclose = forget;
      if (settled) { db.close(); return; }
      settled = true;
      resolve(db);
    };
    // A permanently rejected dbPromise would poison every later operation, so
    // clear it on failure: the connection is worth retrying (private-mode
    // toggles, transient quota, a blocking sibling tab that later closes).
    req.onerror = () => {
      forget();
      if (settled) return;
      settled = true;
      reject(req.error);
    };
    // Reject rather than wait: a save that hangs until another tab happens to
    // close is worse than one that fails and says so, and dropping dbPromise
    // means the next operation simply tries again.
    req.onblocked = () => {
      forget();
      if (settled) return;
      settled = true;
      reject(req.error || new Error('IndexedDB open blocked by another tab'));
    };
  });
  return dbPromise;
}

// Resolve on transaction.oncomplete, not request.onsuccess — a put can
// still abort after request success. Batch calls issue many requests in
// one transaction (one commit instead of hundreds of sequential round trips).
/** What is used of a request, structural because IDBRequest is invariant. */
type PendingRequest = {
  result: unknown,
  error: DOMException | null,
  onsuccess: ((ev: Event) => void) | null,
  onerror: ((ev: Event) => void) | null,
};

/** What `fn` may issue: one request, or a batch of them. */
type Issued = PendingRequest | PendingRequest[];

/** One request's result, or an array for a batch. */
type ResultOf<F extends Issued> =
  F extends IDBRequest<infer R>[] ? R[] :
  F extends IDBRequest<infer R> ? R : unknown;

/** One transaction on the current connection. */
function once<F extends Issued>(
  store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => F,
): Promise<unknown> {
  return open().then(db => new Promise<unknown>((resolve, reject) => {
    const t = db.transaction(store, mode);
    let result: unknown;
    let settled = false;
    const fail = (err: unknown) => { if (!settled) { settled = true; reject(err); } };
    // Annotated rather than inferred so the Array.isArray branch below narrows
    // to a concrete request type instead of to a piece of the generic.
    const req: Issued = fn(t.objectStore(store));
    if (Array.isArray(req)) {
      // Results in the order the requests were issued, filled as they succeed
      // and handed over only at oncomplete like everything else here.
      const out: unknown[] = new Array(req.length);
      req.forEach((r, i) => {
        r.onsuccess = () => { out[i] = r.result; };
        r.onerror = () => fail(r.error);
      });
      result = out;
    } else if (req) {
      req.onsuccess = () => { result = req.result; };
      req.onerror = () => fail(req.error);
    }
    t.oncomplete = () => { if (!settled) { settled = true; resolve(result); } };
    t.onerror = () => fail(t.error);
    t.onabort = () => fail(t.error);
  }));
}

/** A closed handle: db.transaction() throws InvalidStateError. */
function deadHandle(err: unknown): boolean {
  // SAFETY: the two tests on the same line are the check - a truthy object is
  // the only thing this reads a `name` off, and the property is declared
  // optional so a DOMException without one compares false rather than throwing.
  return !!err && typeof err === 'object' && (err as { name?: string }).name === 'InvalidStateError';
}

/** One retry for a force-closed connection; no loop, so a gone database says
 *  so. Safe to re-issue: the first try threw before any request. */
function tx<F extends Issued>(
  store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => F,
): Promise<ResultOf<F>> {
  // SAFETY: `result` is exactly what the requests `fn` issued produced, and
  // ResultOf<F> is the same two-way branch the body of once() takes - one
  // request's result, or an array of them in issue order.
  return once(store, mode, fn).catch(err => {
    if (!deadHandle(err)) throw err;
    dbPromise = null;
    return once(store, mode, fn);
  }) as Promise<ResultOf<F>>;
}

/** Where the cache lives: the contract in the header, with no transactions, so
 *  a directory of files can implement it. */
export interface StoreBackend {
  get(store: StoreName, key: IDBValidKey): Promise<unknown>;
  set(store: StoreName, key: IDBValidKey, value: unknown): Promise<unknown>;
  del(store: StoreName, key: IDBValidKey): Promise<unknown>;
  keys(store: StoreName): Promise<IDBValidKey[]>;
  clear(store: StoreName): Promise<unknown>;
  getMany(store: StoreName, keys: IDBValidKey[]): Promise<unknown[]>;
  setMany(store: StoreName, entries: [IDBValidKey, unknown][]): Promise<unknown>;
  delMany(store: StoreName, keys: IDBValidKey[]): Promise<unknown>;
}

/** The default. Empty batches open no transaction. */
const idbBackend: StoreBackend = {
  get: (store, key) => tx(store, 'readonly', s => s.get(key)),
  set: (store, key, value) => tx(store, 'readwrite', s => s.put(value, key)),
  del: (store, key) => tx(store, 'readwrite', s => s.delete(key)),
  keys: store => tx(store, 'readonly', s => s.getAllKeys()),
  clear: store => tx(store, 'readwrite', s => s.clear()),
  getMany: (store, keys) =>
    keys.length ? tx(store, 'readonly', s => keys.map(k => s.get(k))) : Promise.resolve([]),
  // All of them land, or none do - one transaction, which is the guarantee a
  // file backend cannot make and the header says nobody may rely on.
  setMany: (store, entries) =>
    entries.length ? tx(store, 'readwrite', s => entries.map(([k, v]) => s.put(v, k))) : Promise.resolve([]),
  delMany: (store, keys) =>
    keys.length ? tx(store, 'readwrite', s => keys.map(k => s.delete(k))) : Promise.resolve([]),
};

let backend: StoreBackend = idbBackend;

/** Swap the backend (main.ts, desktop), before anything reads the store; null
 *  restores IndexedDB. */
export function setStoreBackend(b: StoreBackend | null | undefined): void {
  backend = b ?? idbBackend;
}

/** The value under `key`, or undefined. `unknown`: an older build may have
 *  written it, so the caller checks. */
export const idbGet = (store: StoreName, key: IDBValidKey): Promise<unknown> =>
  backend.get(store, key);
export const idbSet = (store: StoreName, key: IDBValidKey, value: unknown) =>
  backend.set(store, key, value);
export const idbDel = (store: StoreName, key: IDBValidKey) =>
  backend.del(store, key);
export const idbKeys = (store: StoreName): Promise<IDBValidKey[]> =>
  backend.keys(store);
export const idbClear = (store: StoreName) => backend.clear(store);

/** Values for `keys`, in that order. A missing key reads as undefined. */
export const idbGetMany = (store: StoreName, keys: IDBValidKey[]): Promise<unknown[]> =>
  backend.getMany(store, keys);

/** Write `[key, value]` pairs. See the header on what a backend promises. */
export const idbSetMany = (store: StoreName, entries: [IDBValidKey, unknown][]) =>
  backend.setMany(store, entries);

export const idbDelMany = (store: StoreName, keys: IDBValidKey[]) =>
  backend.delMany(store, keys);
