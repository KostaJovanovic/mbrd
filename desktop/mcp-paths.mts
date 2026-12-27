// Which files an AI app may name. The one place in the shell where a path comes
// from neither a dialog nor argv, so it is held to full paths on this computer,
// to nothing hidden, and to the kinds of file mbrd shows. Pure Node with no
// `app`, like format.mts, so the root suite runs it.

import { realpath, stat } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, normalize } from 'node:path';
import {
  ARCHIVE_EXTS, AUDIO_EXTS, CSV_EXTS, DOC_EXTS, EXT_FAMILY, FAMILIES, HEIC_EXTS, PHOTO_EXTS, RAW_EXTS, SVG_EXTS, VIDEO_EXTS,
} from '../web/assets/js/import/formats.ts';

/** As much as a copy to the page can hold without taking the app down. */
const FILE_MAX = 1024 * 1024 * 1024;

const SHOWN = [ARCHIVE_EXTS, AUDIO_EXTS, CSV_EXTS, DOC_EXTS, HEIC_EXTS, PHOTO_EXTS, RAW_EXTS, SVG_EXTS, VIDEO_EXTS];

const extOf = (path: string) => extname(path).slice(1).toLowerCase();

/** A kind of file mbrd has a card for. Keys, certificates and mail are never one here. */
function known(ext: string): boolean {
  const family = Object.hasOwn(EXT_FAMILY, ext) ? FAMILIES[EXT_FAMILY[ext]] : undefined;
  return family ? family.category !== 'security' : SHOWN.some(set => set.has(ext));
}

/** What is wrong with a path as written, or ''. */
function shape(path: string, platform: string): string {
  // \\server\share, \\?\ and a drive's own folder are not full paths here:
  // asking for a share sends the person's sign-in to that computer.
  const full = platform === 'win32' ? /^[a-z]:[\\/](?![\\/])/i.test(path) && !path.slice(2).includes(':')
    : isAbsolute(path) && !path.startsWith('//');
  if (!full || path.includes('\0')) return `${path} is not the full path of a file on this computer.`;
  if (normalize(path).split(/[\\/]/).some(part => part.startsWith('.'))) return `${path} is in a hidden folder, which mbrd does not open for an AI app.`;
  return '';
}

/** The real path of a file an AI asked to read. Rejects with words for the AI. */
export async function readable(path: string, want: 'board' | 'card', platform: string = process.platform): Promise<string> {
  const check = (at: string) => {
    const wrong = shape(at, platform);
    if (wrong) throw new Error(wrong);
    if (want === 'board' ? extOf(at) !== 'mbrd' : !known(extOf(at))) {
      throw new Error(want === 'board' ? `${path} is not a .mbrd file.`
        : extOf(at) === 'mbrd' ? `${path} is a board. Use open_board, with merge to add its cards to this one.`
          : `mbrd has no card for ${path}.`);
    }
  };
  check(path);
  let real: string;
  try { real = await realpath(path); } catch { throw new Error(`There is no file ${path}.`); }
  // Again: a link can point where its own name does not say.
  check(real);
  const s = await stat(real);
  if (!s.isFile()) throw new Error(`${path} is not a file.`);
  if (s.size > FILE_MAX) throw new Error(`${path} is over 1 GB, too big for an AI app to add. The person can drop it on the board.`);
  return real;
}

/** Where an export the AI named goes, and whether a file is there now. */
export async function writable(path: string, format: string, platform: string = process.platform): Promise<{ path: string, exists: boolean }> {
  const wrong = shape(path, platform);
  if (wrong) throw new Error(wrong);
  if (extOf(path) !== format) throw new Error(`The path should end in .${format}.`);
  let folder: string;
  try { folder = await realpath(dirname(path)); } catch { throw new Error(`There is no folder ${dirname(path)}.`); }
  const hidden = shape(folder.endsWith(':\\') ? folder : `${folder}/x`, platform);
  if (hidden) throw new Error(hidden);
  const target = normalize(`${folder}/${basename(path)}`);
  let real: string;
  try { real = await realpath(target); } catch { return { path: target, exists: false }; }
  const linked = shape(real, platform);
  if (linked) throw new Error(linked);
  if (extOf(real) !== format || !(await stat(real)).isFile()) throw new Error(`${path} is there already and is not a .${format} file.`);
  return { path: real, exists: true };
}
