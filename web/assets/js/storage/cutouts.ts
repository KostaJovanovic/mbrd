// One's own cut-outs, for every board at once: the box behind ui/cutout-box.ts,
// which Collage letters and the wallpapers take from. Kept in the `kv` store and
// not with a board's pictures, which every autosave sweeps down to what the board
// on screen names. A list under one key, and each picture under its content id;
// a board that uses one carries its own copy. No DOM and no board.

import { sha256 } from '../crypto.ts';
import { isHash, isRecord, uid } from '../util.ts';
import { idbDelMany, idbGet, idbGetMany, idbKeys, idbSet, idbSetMany } from './idb.ts';

/** `flip` is how it lies on the left edge of the window, `photo` what it was cut from and where in that its corner lay. */
export type CutOut = { id: string, group?: string, flip?: true, photo?: { id: string, x: number, y: number } };
export type CutGroup = { id: string, name: string };
/** Newest first. `gone` are the ones deleted, so that a board which still has one does not bring it back. */
export type CutBox = { list: CutOut[], groups: CutGroup[], gone: string[] };
/** A new one: `small` is its copy for the grid and the letters. */
export type NewCut = { blob: Blob, small: Blob, flip?: boolean, photo?: { blob: Blob, x: number, y: number } };

/** Keys are lowercase: the apps keep each in a file, and Windows folds case. */
const LIST = 'cutouts', PICTURE = 'cutout-', SMALL = '-small';
const MAX_GONE = 2000, MAX_NAME = 40;

let box: CutBox = { list: [], groups: [], gone: [] };
let swept = false;

/** The box as it was last read, for a menu that cannot wait. */
export const cutoutsNow = (): CutBox => box;

/** The box as another tab, or this one, last left it. */
export async function loadCutouts(): Promise<CutBox> {
  if (!swept) await change(sweep);
  else box = readBox(await idbGet('kv', LIST)) ?? { list: [], groups: [], gone: [] };
  return box;
}

/** What was stored, each row held to its shape. Null when there is no box yet. */
export function readBox(raw: unknown): CutBox | null {
  if (!isRecord(raw)) return null;
  const rows = (v: unknown) => (Array.isArray(v) ? v.filter(isRecord) : []);
  const groups = rows(raw.groups).flatMap(({ id, name }) => (typeof id === 'string' && typeof name === 'string' && name ? [{ id, name: name.slice(0, MAX_NAME) }] : []));
  const seen = new Set<string>(), list: CutOut[] = [];
  for (const { id, group, flip, photo } of rows(raw.list)) {
    if (!isHash(id) || seen.has(id)) continue;
    seen.add(id);
    const px = (v: unknown) => Math.max(0, Math.round(Number(v)) || 0);
    list.push({
      id, ...(groups.some(g => g.id === group) && { group: String(group) }), ...(flip === true && { flip: true as const }),
      ...(isRecord(photo) && isHash(photo.id) && { photo: { id: photo.id, x: px(photo.x), y: px(photo.y) } }),
    });
  }
  return { list, groups, gone: Array.isArray(raw.gone) ? raw.gone.filter(isHash).slice(0, MAX_GONE) : [] };
}

let last: Promise<unknown> = Promise.resolve();

/** Read the box, change it and write it, with no other change between, in this tab or another. */
function change<T>(how: (box: CutBox) => T | Promise<T>): Promise<T> {
  const run = async () => {
    const stored = await idbGet('kv', LIST), next = readBox(stored) ?? { list: [], groups: [], gone: [] };
    const before = JSON.stringify(next), out = await how(next);
    if (JSON.stringify(next) !== before) await idbSet('kv', LIST, { v: 1, ...next });
    box = next;
    return out;
  };
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  const mine = last.then((): Promise<T> => (locks ? new Promise((done, lost) => {
    // Held until the change is over, whichever way that goes.
    locks.request('mbrd-cutouts', () => run().then(done, lost)).catch(lost);
  }) : run()));
  last = mine.catch(() => {});
  return mine;
}

/** Drop the pictures nothing in the box names, once a session: a delete leaves them for its Undo. */
async function sweep({ list, groups, gone }: CutBox) {
  swept = true;
  // No list is a new box, or one that could not be read, whose pictures are then all there is.
  if (!list.length && !groups.length && !gone.length) return;
  const kept = new Set(list.flatMap(c => [c.id, c.photo?.id]));
  const loose = (await idbKeys('kv')).filter(key => typeof key === 'string' && key.startsWith(PICTURE) && !kept.has(key.slice(PICTURE.length).replace(SMALL, '')));
  if (loose.length) await idbDelMany('kv', loose);
}

const pictures = async (keys: string[]) => (await idbGetMany('kv', keys)).map(v => (v instanceof Blob ? v : null));

/** A cut-out, or the photo of one, whole. */
export const cutoutPicture = async (id: string): Promise<Blob | null> => (await pictures([PICTURE + id]))[0];
/** The small copies of several, in their order. */
export const cutoutSmalls = (ids: readonly string[]) => pictures(ids.map(id => PICTURE + id + SMALL));

/** The pictures before the list that names them, since a batch may be cut short. */
async function store({ blob, small, photo }: NewCut) {
  const id = await sha256(await blob.arrayBuffer()), from = photo && await sha256(await photo.blob.arrayBuffer());
  const pairs: [string, Blob][] = [[PICTURE + id, blob], [PICTURE + id + SMALL, small]];
  if (photo) pairs.push([PICTURE + from, photo.blob]);
  await idbSetMany('kv', pairs);
  return { id, ...(photo && from && { photo: { id: from, x: photo.x, y: photo.y } }) };
}

/** The box and every picture it names, for the transfer file (storage/transfer.ts). Null when there is nothing in it. */
export async function cutoutsToMove(): Promise<{ box: CutBox, pictures: Map<string, Blob> } | null> {
  const now = await loadCutouts(), found = new Map<string, Blob>();
  if (!now.list.length) return null;
  const keys = [...new Set(now.list.flatMap(c => [c.id, c.id + SMALL, ...(c.photo ? [c.photo.id] : [])]))];
  (await pictures(keys.map(key => PICTURE + key))).forEach((blob, i) => { if (blob) found.set(keys[i], blob); });
  return { box: now, pictures: found };
}

/** Another box's cut-outs, after the ones here. One deleted here stays deleted, a group joins the one of its name,
 *  and a picture that is not what its id says is left out. Answers how many came in. */
export function bringCutouts(raw: unknown, from: ReadonlyMap<string, Blob>): Promise<number> {
  const theirs = readBox(raw);
  if (!theirs) return Promise.resolve(0);
  const whole = async (id: string) => {
    const blob = from.get(id);
    return blob && await sha256(await blob.arrayBuffer()) === id ? blob : null;
  };
  return change(async now => {
    const here = new Set([...now.list.map(c => c.id), ...now.gone]), came: CutOut[] = [], groups = new Map<string, string>();
    for (const { id, group, photo, ...rest } of theirs.list) {
      const blob = here.has(id) ? null : await whole(id), small = from.get(id + SMALL);
      if (!blob || !small) continue;
      const shot = photo && await whole(photo.id);
      const pairs: [string, Blob][] = [[PICTURE + id, blob], [PICTURE + id + SMALL, small]];
      if (photo && shot) pairs.push([PICTURE + photo.id, shot]);
      await idbSetMany('kv', pairs);
      const called = theirs.groups.find(g => g.id === group);
      if (called && !groups.has(called.id)) {
        const same = now.groups.find(g => g.name === called.name) ?? { id: uid('g').toLowerCase(), name: called.name };
        if (!now.groups.includes(same)) now.groups.push(same);
        groups.set(called.id, same.id);
      }
      came.push({ id, ...(called && { group: groups.get(called.id) }), ...rest, ...(photo && shot && { photo }) });
    }
    now.list.push(...came);
    return came.length;
  });
}

/** Put one in, first in the list, and answer its id. One already there stays where it is. */
export function addCutout(cut: NewCut, group?: string): Promise<string> {
  return change(async now => {
    const made = await store(cut);
    now.gone = now.gone.filter(id => id !== made.id);
    if (!now.list.some(c => c.id === made.id)) {
      now.list.unshift({ ...made, ...(cut.flip && { flip: true as const }), ...(now.groups.some(g => g.id === group) && { group }) });
    }
    return made.id;
  });
}

/** One put right with the brush: the new picture in the old one's place. `x` and `y` are where in the photo it lies now.
 *  Answers its id, or null when it is not in the box. */
export function replaceCutout(id: string, { blob, small, x, y }: { blob: Blob, small: Blob, x: number, y: number }): Promise<string | null> {
  return change(async now => {
    const at = now.list.findIndex(c => c.id === id), was = now.list[at];
    if (!was) return null;
    const made = await store({ blob, small });
    if (made.id === id) return id;
    now.list[at] = { ...was, id: made.id, photo: { id: was.photo?.id ?? id, x, y } };
    now.list = now.list.filter((c, i) => i === at || c.id !== made.id);
    now.gone = [id, ...now.gone.filter(one => one !== made.id)].slice(0, MAX_GONE);
    return made.id;
  });
}

/** Take some out. Answers what puts them back where they were. */
export async function removeCutouts(ids: readonly string[]): Promise<() => Promise<void>> {
  const out = new Set(ids);
  const was = await change(now => {
    const { list } = now;
    now.list = list.filter(c => !out.has(c.id));
    now.gone = [...out, ...now.gone.filter(id => !out.has(id))].slice(0, MAX_GONE);
    return list;
  });
  return () => change(now => {
    const here = new Map(now.list.map(c => [c.id, c])), old = new Set(was.map(c => c.id));
    // Whatever came in or was changed since stays as it is now.
    now.list = [...now.list.filter(c => !old.has(c.id)), ...was.flatMap(c => here.get(c.id) ?? (out.has(c.id) ? c : []))];
    now.gone = now.gone.filter(id => !out.has(id));
  });
}

/** Put some in a group, or with null in none. Each is in one at most. */
export const groupCutouts = (ids: readonly string[], group: string | null) => change(now => {
  if (group && !now.groups.some(g => g.id === group)) return;
  now.list = now.list.map(({ group: was, ...c }) => {
    const to = ids.includes(c.id) ? group : was;
    return { ...c, ...(to && { group: to }) };
  });
});

const tidy = (name: string) => name.trim().slice(0, MAX_NAME);

/** A new group, or the one there is of that name. Answers its id, or null for no name. */
export const addCutGroup = (name: string) => change(now => {
  const called = tidy(name), had = now.groups.find(g => g.name === called);
  if (!called || had) return had?.id ?? null;
  const id = uid('g').toLowerCase();
  now.groups.push({ id, name: called });
  return id;
});

export const renameCutGroup = (id: string, name: string) => change(now => {
  now.groups = now.groups.map(g => (g.id === id && tidy(name) ? { id, name: tidy(name) } : g));
});

/** Undo a group. What was in it stays in the box. */
export const removeCutGroup = (id: string) => change(now => {
  now.groups = now.groups.filter(g => g.id !== id);
  now.list = now.list.map(({ group, ...c }) => (group && group !== id ? { ...c, group } : c));
});
