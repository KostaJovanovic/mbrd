// CFBF/OLE2 compound file reader for thumbnails (.doc, .xls, .ppt, .sldprt,
// Thumbs.db): a PreviewPNG stream or SummaryInformation property 17. PNG and DIB
// only; no browser draws WMF.

import { dibToBmp, isPng } from './winimage.ts';
import { le16, le32 } from '../bytes.ts';
import type { Bytes } from '../bytes.ts';
import { oversize, mb } from '../consent.ts';

const MAGIC = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];

// Reads the whole file (chains jump backwards). Liftable ceiling.
const MAX_FILE = 96 * 1024 * 1024;

// Sanity caps - past these the file is lying.
const MAX_SECTORS = 1 << 21;
const MAX_DIR_ENTRIES = 8192;
const MAX_CHAIN = 1 << 20;

const FREE = 0xFFFFFFFF;
const END = 0xFFFFFFFE;

const STREAM = 2;
const ROOT = 5;

export type Compound = {
  stream(name: string): Bytes | null;
  names(): string[];
  sizes(): { name: string, size: number }[];
  head(name: string, n: number): Bytes | null;
};

export const isCompound = (b: Uint8Array) =>
  b.length >= 8 && MAGIC.every((v, i) => b[i] === v);

/** Open as compound file. Throws Oversize past MAX_FILE. */
export async function openCompound(file: Blob, lift = false): Promise<Compound | null> {
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (!isCompound(head)) return null;
  if (!lift && file.size > MAX_FILE) {
    throw oversize(
      'container-bytes',
      `This file is ${mb(file.size)}, past the ${mb(MAX_FILE)} a compound document is opened at to `
      + 'look for the picture inside it.',
    );
  }
  const b = new Uint8Array(await file.arrayBuffer());
  return parse(b);
}

export function readCompound(b: Bytes): Compound | null {
  return isCompound(b) ? parse(b) : null;
}

function parse(b: Bytes): Compound | null {
  if (b.length < 512) return null;

  // Shifts: 9 (512) or 12 (4096) are the only real values.
  const shift = le16(b, 30);
  const miniShift = le16(b, 32);
  if (shift !== 9 && shift !== 12) return null;
  if (miniShift !== 6) return null;
  const sectorSize = 1 << shift;
  const miniSize = 1 << miniShift;
  const cutoff = le32(b, 56);

  const sectors = Math.floor((b.length - 512) / sectorSize);
  if (sectors <= 0 || sectors > MAX_SECTORS) return null;

  const at = (s: number) => 512 + s * sectorSize;
  const valid = (s: number) => s >= 0 && s < sectors;

  // FAT from the header's 109 entries and the DIFAT chain, capped at the file's
  // sector count and guarded by seenDifat against a looping DIFAT.
  const fatSectors: number[] = [];
  for (let i = 0; i < 109 && fatSectors.length < sectors; i++) {
    const s = le32(b, 76 + i * 4);
    if (valid(s)) fatSectors.push(s);
  }
  let difat = le32(b, 68);
  const difatCount = le32(b, 72);
  const seenDifat = new Set<number>();
  for (let n = 0; n < Math.min(difatCount, MAX_CHAIN) && valid(difat) && !seenDifat.has(difat)
    && fatSectors.length < sectors; n++) {
    seenDifat.add(difat);
    const base = at(difat);
    const perSector = sectorSize / 4 - 1;
    for (let i = 0; i < perSector && fatSectors.length < sectors; i++) {
      const s = le32(b, base + i * 4);
      if (valid(s)) fatSectors.push(s);
    }
    difat = le32(b, base + perSector * 4);
  }
  if (!fatSectors.length) return null;

  /** An allocation table, from the sectors that hold it. */
  function table(list: number[]) {
    const out = new Uint32Array(list.length * (sectorSize / 4));
    list.forEach((s, n) => {
      const base = at(s);
      for (let i = 0; i < sectorSize / 4; i++) out[n * (sectorSize / 4) + i] = le32(b, base + i * 4);
    });
    return out;
  }
  const fat = table(fatSectors);

  /** A sector chain from `start`; `seen` stops a looping FAT. */
  function chain(start: number, limit = MAX_CHAIN): number[] {
    const out: number[] = [];
    const seen = new Set<number>();
    let s = start;
    while (valid(s) && s !== END && s !== FREE && out.length < limit) {
      if (seen.has(s)) break;
      seen.add(s);
      out.push(s);
      s = fat[s] ?? END;
    }
    return out;
  }

  /** A stream's bytes, following a chain and cutting to its declared length. */
  function read(start: number, length: number): Bytes | null {
    if (length <= 0 || length > b.length) return null;
    const need = Math.ceil(length / sectorSize);
    const path = chain(start, need);
    if (path.length < need) return null;
    const out = new Uint8Array(length);
    let done = 0;
    for (const s of path) {
      const take = Math.min(sectorSize, length - done);
      out.set(b.subarray(at(s), at(s) + take), done);
      done += take;
    }
    return out;
  }

  // ── The directory ──
  const dirSectors = chain(le32(b, 48));
  const entries: { name: string, type: number, start: number, size: number }[] = [];
  for (const s of dirSectors) {
    for (let i = 0; i < sectorSize / 128; i++) {
      if (entries.length >= MAX_DIR_ENTRIES) break;
      const p = at(s) + i * 128;
      if (p + 128 > b.length) break;
      // The name is UTF-16 and its length includes the terminator, in bytes.
      const nameLen = le16(b, p + 64);
      if (nameLen < 2 || nameLen > 64) continue;
      let name = '';
      for (let c = 0; c < nameLen / 2 - 1; c++) name += String.fromCharCode(le16(b, p + c * 2));
      entries.push({
        name,
        type: b[p + 66],
        start: le32(b, p + 116),
        // 64-bit, but a stream past 4 GB inside a document is not a thing this
        // app opens and the high word is only read to refuse one.
        size: le32(b, p + 120) + le32(b, p + 124) * 0x100000000,
      });
    }
  }
  const root = entries.find(e => e.type === ROOT);
  if (!root) return null;

  // The mini stream: entries under the cutoff, packed in the root's stream with
  // their own table. Most thumbnails are here.
  const miniFat = table(chain(le32(b, 60), le32(b, 64) || MAX_CHAIN));
  const miniStream = root.size > 0 && root.size <= b.length ? read(root.start, root.size) : null;

  function readMini(start: number, length: number): Bytes | null {
    if (!miniStream || length <= 0 || length > miniStream.length) return null;
    const out = new Uint8Array(length);
    let s = start;
    let done = 0;
    const seen = new Set<number>();
    while (done < length && s !== END && s !== FREE && !seen.has(s)) {
      seen.add(s);
      const from = s * miniSize;
      if (from + 1 > miniStream.length) return null;
      const take = Math.min(miniSize, length - done, miniStream.length - from);
      if (take <= 0) return null;
      out.set(miniStream.subarray(from, from + take), done);
      done += take;
      s = miniFat[s] ?? END;
    }
    return done === length ? out : null;
  }

  return {
    names: () => entries.filter(e => e.type === STREAM).map(e => e.name),
    sizes: () => entries.filter(e => e.type === STREAM).map(e => ({ name: e.name, size: e.size })),
    stream(name: string) {
      const e = entries.find(x => x.type === STREAM && x.name === name);
      if (!e || !e.size) return null;
      return e.size < cutoff ? readMini(e.start, e.size) : read(e.start, e.size);
    },
    head(name: string, n: number) {
      const e = entries.find(x => x.type === STREAM && x.name === name);
      if (!e || !e.size) return null;
      const len = Math.min(e.size, n);
      return e.size < cutoff ? readMini(e.start, len) : read(e.start, len);
    },
  };
}

// ---------------------------------------------------------------------------
// The thumbnail, wherever this family keeps it
// ---------------------------------------------------------------------------

/** Property 17 of the summary information: PIDSI_THUMBNAIL. */
const PIDSI_THUMBNAIL = 17;
/** VT_CF - a clipboard format, which is what a thumbnail is stored as. */
const VT_CF = 71;
/** Clipboard format tags, of which exactly two are pictures a browser can take. */
const CF_DIB = 8;
const CF_DIBV5 = 17;

/** The picture, or null: a dedicated stream first (SolidWorks' PreviewPNG is the
 *  best), then the much smaller summary property. */
export function compoundPicture(doc: Compound): Bytes | null {
  const direct = doc.names().find(n => /^Preview.*PNG$/i.test(n));
  if (direct) {
    const bytes = doc.stream(direct);
    if (bytes && isPng(bytes)) return bytes;
  }
  // The stream's name starts with a literal 0x05 byte (a property set).
  return fromSummary(doc.stream('SummaryInformation')) || fromCache(doc);
}

/**
 * The largest picture at the front of a stream, for a Thumbs.db (a numbered
 * stream per picture, header length varying by Windows). Fronts only, or a
 * document's own pictures would be carved out. Sniffed largest first; only the
 * winner is read in full.
 */
function fromCache(doc: Compound): Bytes | null {
  const candidates = doc.sizes()
    .filter(e => e.name !== 'Catalog' && e.size >= 512)
    .sort((a, b) => b.size - a.size);
  for (const e of candidates) {
    const head = doc.head(e.name, 72);
    if (!head) continue;
    let sigAt = -1;
    for (let at = 0; at < Math.min(64, head.length - 8); at++) {
      const lead = head.subarray(at);
      if ((lead[0] === 0xFF && lead[1] === 0xD8 && lead[2] === 0xFF) || isPng(lead)) { sigAt = at; break; }
    }
    if (sigAt < 0) continue;
    // The largest stream that opens with a picture wins; read it in full now and
    // carve from the signature, the same bytes the old scan kept.
    const full = doc.stream(e.name);
    return full ? full.subarray(sigAt) : null;
  }
  return null;
}

/** The thumbnail property: a table of (id, offset) pairs, offsets relative to
 *  the section's start. */
function fromSummary(s: Bytes | null): Bytes | null {
  if (!s || s.length < 48) return null;
  const sectionAt = le32(s, 44);
  if (sectionAt + 8 > s.length) return null;
  const count = le32(s, sectionAt + 4);
  if (count > 256) return null;

  for (let i = 0; i < count; i++) {
    const p = sectionAt + 8 + i * 8;
    if (p + 8 > s.length) return null;
    if (le32(s, p) !== PIDSI_THUMBNAIL) continue;

    const at = sectionAt + le32(s, p + 4);
    if (at + 12 > s.length) return null;
    if (le32(s, at) !== VT_CF) return null;

    // VT_CF: a byte count, then a clipboard format tag, then the data. The count
    // covers the tag as well, which is the four bytes it is easy to lose.
    const size = le32(s, at + 4);
    const format = le32(s, at + 8);
    const from = at + 12;
    const length = Math.min(size - 4, s.length - from);
    if (length < 16) return null;
    const data = s.subarray(from, from + length);

    if (isPng(data)) return data;
    // CF_METAFILEPICT and CF_ENHMETAFILE land here and are declined: a WMF is a
    // picture no browser draws, and the rule this codebase already applies to a
    // .emf named thumbnail.png is that no picture beats a broken one.
    if (format !== CF_DIB && format !== CF_DIBV5) return null;
    return dibToBmp(data);
  }
  return null;
}

/** Extensions whose picture, where they have one, is inside a compound file. */
const COMPOUND_EXTS = new Set([
  // SolidWorks - the one family here that reliably carries a real PNG.
  'sldprt', 'sldasm', 'slddrw',
  // Office before OOXML, and Visio and Publisher with them. Usually a metafile,
  // so usually a miss - see this file's header.
  'doc', 'xls', 'ppt', 'pps', 'pub', 'vsd',
  // 3ds Max scenes, which store a rendered thumbnail the same way.
  'max',
]);

/** Whether this file is one to look inside as a compound file. */
export const isCompoundExt = (ext: string, name = '') =>
  COMPOUND_EXTS.has(ext) || /^thumbs\.db$/i.test(name) || /^ehthumbs\.db$/i.test(name);
