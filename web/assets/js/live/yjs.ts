// Yjs, which merges two people's typing in one text. Loaded when a board is
// opened to others and not before, from this origin (tests/vendor.test.js).

import { lazyModule } from '../util.ts';
import type { Step } from './flat.ts';

export const YJS_VERSION = '13.6.33';

export type YText = {
  length: number,
  insert(at: number, text: string, look?: Record<string, unknown>): void,
  delete(at: number, n: number): void,
  format(at: number, n: number, look: Record<string, unknown>): void,
  toDelta(): { insert: unknown, attributes?: Record<string, unknown> }[],
  toString(): string,
  observe(fn: (e: { delta: Step[] }, tr: { origin: unknown }) => void): void,
};
export type YMap = { get(key: string): string | undefined, set(key: string, value: unknown): void, observe(fn: (e: unknown, tr: { origin: unknown }) => void): void };
export type YDoc = {
  getText(name: string): YText, getMap(name: string): YMap,
  transact(fn: () => void, origin?: unknown): void,
  on(evt: 'update', fn: (update: Uint8Array, origin: unknown) => void): void,
  destroy(): void,
};
export type YUndo = { undo(): void, redo(): void, canUndo(): boolean, canRedo(): boolean, destroy(): void };
/** A place in a text that stays by its letter; only Yjs reads what is in it. */
export type YPlace = object;
export type Yjs = {
  Doc: new () => YDoc,
  UndoManager: new (type: unknown, opts: { trackedOrigins: Set<unknown>, captureTimeout: number }) => YUndo,
  applyUpdate(doc: YDoc, update: Uint8Array, origin?: unknown): void,
  encodeStateAsUpdate(doc: YDoc): Uint8Array,
  createRelativePositionFromTypeIndex(type: YText, index: number, assoc?: number): YPlace,
  createAbsolutePositionFromRelativePosition(at: unknown, doc: YDoc): { index: number } | null,
  createRelativePositionFromJSON(raw: unknown): YPlace,
};

export const loadYjs = lazyModule<Yjs>(() => new URL('./assets/vendor/yjs/yjs.mjs', document.baseURI).href, mod => mod);

export const pack = (bytes: Uint8Array): string => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(out);
};
export const unpack = (text: string): Uint8Array => Uint8Array.from(atob(text), c => c.charCodeAt(0));
