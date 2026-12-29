// The transfer file: every board, the cut-outs and the settings in one .mbrd_trnsfr,
// made on the website and opened in an app. A ZIP of packed boards with a manifest
// whose `requires` stops an older app (research/docs/mbrd-format.md). This is the file
// alone; storage.ts makes and opens one, since it knows the shelf and the folder.
// It is as foreign as any file: each value is held to a shape here before use.

import { readPref, writePref } from '../prefs.ts';
import { isRecord } from '../util.ts';
import { isTv } from '../board-model.ts';
import { sha256 } from '../crypto.ts';
import { VERSION } from '../version.js';
import { withLift, fileKey, nameOf } from '../consent.ts';
import { mimeFor } from './assets.ts';
import { MIME } from './mbrd.ts';
import { writeZip, readZipBlob, readZipEntry } from './zip.ts';
import type { ZipEntry } from './zip.ts';

/** The name in `requires`. A build without this file refuses it with "update mbrd". */
const TRANSFER = 'transfer';

/** What the file ends in. looksLikeMbrd() and each app's way in (desktop/argv.mts,
 *  files.ts, installer.nsh, electron-builder.yml, MbrdNames.java and the Android
 *  manifest) spell it too; tests/transfer.test.js holds them to this. */
export const TRANSFER_EXT = '.mbrd_trnsfr';

/** The boards of one file, at most, and a board larger than this has a file to itself.
 *  Under LIMITS.archive (zip.ts), so opening one asks nothing. */
export const PART_BYTES = 700 * 1024 ** 2;

/** What is one's own rather than one device's or one test's: quality, volume, the
 *  open panels and the app icon stay behind. Only these are read from a file. */
const SETTINGS = [
  'mbrd.appearance', 'mbrd.appearance.dark', 'mbrd.neutral-shadows', 'mbrd.wallpaper-opacity',
  'mbrd.wheelMode', 'mbrd.wheelReverse', 'mbrd.pen', 'mbrd.drawing', 'mbrd.vision',
  'mbrd.stickerFavourites', 'mbrd.collage', 'mbrd.shuffle', 'mbrd.repeat',
  'mbrd.boardsSort', 'mbrd.boardsView',
];
const SETTING_MAX = 256 * 1024;

const DOC = 'transfer.json', PACKED = 'packed/', CUTS = 'cutouts/';
const DOC_MAX = 64 * 1024 ** 2, MANIFEST_MAX = 64 * 1024, BOARD_DOC_MAX = 256 * 1024 ** 2;
const THUMB_MAX = 1024 * 1024;
/** The picture types a cut-out is kept as. */
const CUT_EXT = /^(?:webp|png|jpeg|jpg|avif)$/;

const enc = new TextEncoder(), dec = new TextDecoder();
const json = (v: unknown) => enc.encode(JSON.stringify(v));

/** A board on its way over. `blob` is null when the file names one it does not hold. */
export type MovedBoard = { id: string, title: string, at: number, thumb: string | null };
export type Cuts = { box: unknown, pictures: Map<string, Blob> };
export type Transfer = {
  boards: (MovedBoard & { blob: Blob | null })[],
  /** The board that was on screen, by id. */
  open: string | null,
  cuts: Cuts | null,
  settings: Record<string, string>,
};

/** One's own settings, as they are now. */
export function settingsNow(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of SETTINGS) {
    const value = readPref(key);
    if (value !== null) out[key] = value;
  }
  return out;
}

export function applySettings(settings: Record<string, string>) {
  for (const [key, value] of Object.entries(settings)) writePref(key, value);
}

/** The boards in as many lists as there are files to make, in their order. The first
 *  has `first` bytes of cut-outs in it already. */
export function inParts<T extends { blob: Blob }>(boards: readonly T[], first = 0, most = PART_BYTES): T[][] {
  const parts: T[][] = [[]];
  let size = first;
  for (const b of boards) {
    if (size && size + b.blob.size > most) { parts.push([]); size = 0; }
    parts[parts.length - 1].push(b);
    size += b.blob.size;
  }
  return parts;
}

/** One file. The boards are stored as they are packed, and never held in memory. */
export async function packTransfer(
  { boards, open, cuts, settings }: Omit<Transfer, 'boards'> & { boards: (MovedBoard & { blob: Blob })[] },
): Promise<Blob> {
  const now = new Date();
  const entries: ZipEntry[] = [
    { name: 'mimetype', data: enc.encode(MIME), compress: false },
    { name: 'manifest.json', data: json({
      format: 'mbrd', version: 1, app: 'mbrd ' + VERSION, created: now.toISOString(), modified: now.toISOString(),
      title: 'mbrd transfer', requires: [TRANSFER],
    }) },
    // unpackBoard() looks for a board before it reads `requires`: without one an
    // older app says this is not an mbrd file, rather than to update.
    { name: 'board.json', data: json({ title: 'mbrd transfer', items: [] }) },
    { name: DOC, compress: true, data: json({
      v: 1, open, settings, cutouts: cuts?.box ?? null,
      boards: boards.map(({ blob: _, ...b }, i) => ({ ...b, file: `${PACKED}${i + 1}.mbrd` })),
    }) },
    ...boards.map(({ blob }, i) => ({ name: `${PACKED}${i + 1}.mbrd`, data: blob, compress: false })),
    ...[...cuts?.pictures ?? []].map(([key, blob]) => ({
      name: `${CUTS}${key}.${blob.type.split('/')[1] || 'webp'}`, data: blob, compress: false,
    })),
  ];
  return writeZip(entries, { date: now, mime: MIME });
}

/** The manifest's `requires`, or null for anything that is not a readable .mbrd. */
async function requires(file: Blob): Promise<unknown[] | null> {
  try {
    const bytes = await readZipEntry(file, 'manifest.json', MANIFEST_MAX);
    const parsed: unknown = bytes && JSON.parse(dec.decode(bytes));
    return isRecord(parsed) && Array.isArray(parsed.requires) ? parsed.requires : null;
  } catch { return null; }
}

/** Whether this is a transfer rather than a board. Reads the manifest alone. */
export const isTransfer = async (file: Blob) => !!(await requires(file))?.includes(TRANSFER);

/** What a transfer holds, each board and picture a slice of the file. Throws when
 *  the file is damaged, or is from a build that writes more than this one reads. */
export async function readTransfer(file: Blob): Promise<Transfer> {
  const bytes = await readZipEntry(file, DOC, DOC_MAX);
  if (!bytes) throw new Error('this transfer file has no list of what is in it');
  const doc: unknown = JSON.parse(dec.decode(bytes));
  if (!isRecord(doc)) throw new Error('the list inside this transfer file is not readable');
  if (doc.v !== 1 || (await requires(file))?.some(name => name !== TRANSFER)) {
    throw new Error('this transfer file is from a newer mbrd - update mbrd and try again');
  }
  const { blobs } = await withLift(lift => readZipBlob(file, {
    lift,
    keep: name => (name.startsWith(PACKED) ? MIME : name.startsWith(CUTS) ? mimeFor(name.split('.').pop() ?? '') : null),
  }), fileKey(file), nameOf(file, 'This file'), 'Open it');

  const boards = (Array.isArray(doc.boards) ? doc.boards : []).filter(isRecord).map(b => ({
    id: typeof b.id === 'string' && /^[\w-]{1,64}$/.test(b.id) ? b.id : '',
    title: typeof b.title === 'string' ? b.title : '',
    at: typeof b.at === 'number' && b.at > 0 ? Math.min(b.at, Date.now()) : Date.now(),
    thumb: typeof b.thumb === 'string' && b.thumb.startsWith('data:image/') && b.thumb.length < THUMB_MAX ? b.thumb : null,
    blob: (typeof b.file === 'string' && b.file.startsWith(PACKED) && blobs.get(b.file)) || null,
  }));
  const pictures = new Map<string, Blob>();
  for (const [name, blob] of blobs) {
    const [key, ext] = name.startsWith(CUTS) ? name.slice(CUTS.length).split('.') : [];
    if (key && CUT_EXT.test(ext)) pictures.set(key, blob);
  }
  const given = isRecord(doc.settings) ? doc.settings : {};
  const settings: Record<string, string> = {};
  for (const key of SETTINGS) {
    const value = given[key];
    if (typeof value === 'string' && value.length < SETTING_MAX) settings[key] = value;
  }
  return {
    boards, settings,
    open: typeof doc.open === 'string' ? doc.open : null,
    cuts: isRecord(doc.cutouts) ? { box: doc.cutouts, pictures } : null,
  };
}

/** What tells one state of a board from another: its board.json without where it was
 *  last looked at, or when its TV was filed, which is new at every save. Throws for
 *  a file that is not a board. */
export async function boardPrint(blob: Blob): Promise<string> {
  const bytes = await readZipEntry(blob, 'board.json', BOARD_DOC_MAX);
  const doc: unknown = bytes && JSON.parse(dec.decode(bytes));
  if (!isRecord(doc) || !Array.isArray(doc.items)) throw new Error('it is not a readable board');
  delete doc.view;
  for (const level of [doc, ...Object.values(isRecord(doc.boards) ? doc.boards : {})]) {
    const items = isRecord(level) && Array.isArray(level.items) ? level.items : [];
    for (const it of items) if (isTv(it) && isRecord(it.meta)) delete it.meta.at;
  }
  return sha256(enc.encode(JSON.stringify(doc)));
}
