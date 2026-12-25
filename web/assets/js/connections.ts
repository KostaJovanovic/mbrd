// Connections between cards. Dangling pairs are tolerated and pruned at file I/O
// (board-schema.ts). One commit per batch, so one undo. Base layer.

import { toast } from './notify.ts';
import { bus } from './board-store.ts';
import { commit } from './history.ts';
import { board, pairKey, connMeta, MAX_CONNECTIONS } from './board-model.ts';
import type { Connection, ConnMeta } from './board-model.ts';

/** Lazy index over board.connections. Rebuilt on 'connections' and 'board:load' events. */
let connIndex: Set<string> | null = null;

function connKeys() {
  if (!connIndex) {
    connIndex = new Set();
    for (const [a, b] of board.connections) connIndex.add(pairKey(a, b));
  }
  return connIndex;
}
bus.on('connections', () => { connIndex = null; });
bus.on('board:load', () => { connIndex = null; });

/** The one way the list is replaced: assign, then announce. */
const write = (list: Connection[]) => {
  board.connections = list;
  bus.emit('connections');
};

/** Whether these two cards are joined. Order does not matter. */
export const areConnected = (a: string, b: string) =>
  !!a && !!b && connKeys().has(pairKey(a, b));

/** The ids joined to this one. Linear, and called once per reroute. */
export function connectedTo(id: string) {
  const out: string[] = [];
  for (const [a, b] of board.connections) {
    if (a === id) out.push(b);
    else if (b === id) out.push(a);
  }
  return out;
}

/** Toggle: join if unconnected, part if already joined. Returns the new state. */
export function toggleConnection(a: string, b: string) {
  if (!a || !b || a === b) return false;
  const key = pairKey(a, b);
  const had = connKeys().has(key);
  if (!had && board.connections.length >= MAX_CONNECTIONS) {
    toast('That is as many connections as one board can hold', 'error');
    return false;
  }
  const before = board.connections;
  const after: Connection[] = had
    ? board.connections.filter(p => pairKey(p[0], p[1]) !== key)
    : [...board.connections, [a, b]];
  commit(had ? 'Remove connection' : 'Connect',
    () => write(after), () => write(before));
  return !had;
}

/** Batch add, skipping duplicates. One commit, returns count of new pairs. */
export function addConnections(pairs: Iterable<[string, string]> | null | undefined, label = 'Connect') {
  const keys = connKeys();
  const fresh: Connection[] = [];
  const taken = new Set();
  for (const [a, b] of pairs || []) {
    if (!a || !b || a === b) continue;
    const key = pairKey(a, b);
    if (keys.has(key) || taken.has(key)) continue;
    // Check before push — the old code checked after, leaving one past MAX.
    if (board.connections.length + fresh.length >= MAX_CONNECTIONS) break;
    taken.add(key);
    fresh.push([a, b]);
  }
  if (!fresh.length) return 0;
  const before = board.connections;
  const after = [...board.connections, ...fresh];
  commit(label, () => write(after), () => write(before), fresh.length);
  return fresh.length;
}

/** Remove all connections in one undoable step. Returns how many were removed. */
export function clearConnections(label = 'Remove all connections') {
  const before = board.connections;
  if (!before.length) return 0;
  commit(label, () => write([]), () => write(before), before.length);
  return before.length;
}

/** Remove every line touching these cards in one step; returns the count. */
export function removeConnectionsOf(ids: Iterable<string>, label = 'Remove connections') {
  const set = new Set(ids);
  const before = board.connections;
  const after = before.filter(([a, b]) => !set.has(a) && !set.has(b));
  const gone = before.length - after.length;
  if (!gone) return 0;
  commit(label, () => write(after), () => write(before), gone);
  return gone;
}

/** Two connection metas, or two plain lines, are the same styling. */
const sameConnMeta = (a: ConnMeta | null | undefined, b: ConnMeta | null | undefined) => {
  if (!a || !b) return !a && !b;
  return a.dir === b.dir && a.style === b.style && a.color === b.color
    && a.weight === b.weight && a.label === b.label;
};

/** Merge a patch, validated by connMeta(); false when missing or unchanged. */
export function updateConnection(a: string, b: string, patch: ConnMeta) {
  if (!a || !b) return false;
  const key = pairKey(a, b);
  const idx = board.connections.findIndex(p => pairKey(p[0], p[1]) === key);
  if (idx < 0) return false;
  const cur = board.connections[idx];
  const meta = connMeta({ ...(cur[2] || {}), ...patch });
  const nextPair: Connection = meta ? [cur[0], cur[1], meta] : [cur[0], cur[1]];
  // No-op if nothing actually changed (compared field by field, not as JSON).
  if (sameConnMeta(cur[2] ?? null, meta)) return false;
  const before = board.connections;
  const after = board.connections.map((p, i) => (i === idx ? nextPair : p));
  commit('Edit connection', () => write(after), () => write(before));
  return true;
}

/** The display settings of one connection, or null if it is a plain line. */
export function connectionMeta(a: string, b: string): ConnMeta | null {
  if (!a || !b) return null;
  const key = pairKey(a, b);
  const found = board.connections.find(p => pairKey(p[0], p[1]) === key);
  return found?.[2] || null;
}
