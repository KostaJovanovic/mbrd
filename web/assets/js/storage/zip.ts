// Minimal ZIP reader/writer for .mbrd: STORE for compressed media, DEFLATE via
// CompressionStream for the rest; no ZIP64, encryption or multi-disk. Oversize
// (consent.ts) is a ceiling the user can lift; a plain Error is corruption,
// the writer's 4 GB limit included.

import { oversize, mb } from '../consent.ts';
import { crc32 } from '../bytes.ts';
import type { Bytes } from '../bytes.ts';

/** One file going into an archive. `data` may be bytes or, better, a Blob. */
export type ZipEntry = { name: string, data: Bytes | ArrayBuffer | Blob, compress?: boolean };

const isBlob = (v: unknown): v is Blob => v instanceof Blob;

const LOCAL_SIG = 0x04034b50;
const CD_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const MAX = 0xffffffff;

/** crc32() over a Blob in chunks, cached per Blob since it cannot change. */
const blobCrcs = new WeakMap<Blob, number>();
async function crc32Blob(blob: Blob) {
  const known = blobCrcs.get(blob);
  if (known !== undefined) return known;
  const reader = blob.stream().getReader();
  let crc = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      crc = crc32(value, crc);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  blobCrcs.set(blob, crc);
  return crc;
}

// --- DEFLATE via the platform ----------------------------------------------

let rawSupport: boolean | null = null;
function supportsRaw() {
  if (rawSupport === null) {
    try { new CompressionStream('deflate-raw'); rawSupport = true; }
    catch { rawSupport = false; }
  }
  return rawSupport;
}

/** Blob to Blob, so neither end is on the heap: the browser may keep a Blob on disk. */
async function deflateRaw(blob: Blob) {
  const stream = blob.stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Response(stream).blob();
}

/**
 * Inflate, counting output and cancelling past `cap`. The reader's limits are
 * judged from declared sizes, which can lie, so the declared size is the budget.
 */
async function inflateRaw(bytes: Bytes, cap: number, name: string): Promise<Bytes> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > cap) {
        throw new Error(`"${name}" inflates to more than the ${cap} bytes it declares`);
      }
      chunks.push(value);
    }
  } finally {
    // Release the stream whichever way the loop ended.
    await reader.cancel().catch(() => {});
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) { out.set(chunk, at); at += chunk.length; }
  return out;
}

// --- Writing ---------------------------------------------------------------

const enc = new TextEncoder();
const dec = new TextDecoder();
/** UTF-8 that refuses a byte that is not UTF-8, rather than writing U+FFFD. */
const strictUtf8 = new TextDecoder('utf-8', { fatal: true });

/** CP437, bytes 0x80-0xFF: Windows Explorer writes names in it with bit 11
 *  clear. */
const CP437_HIGH =
  'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»' +
  '░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀' +
  'αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';

/** An entry's name, by what its flags and its bytes say it is. */
function entryName(raw: Uint8Array, flags: number): string {
  // Bit 11: the name is UTF-8, said outright.
  if (flags & 0x800) return dec.decode(raw);
  try {
    // No flag and UTF-8 anyway, which most archivers write. This app's own
    // writer sets the flag.
    return strictUtf8.decode(raw);
  } catch {
    let out = '';
    for (const b of raw) out += b < 0x80 ? String.fromCharCode(b) : CP437_HIGH[b - 0x80];
    return out;
  }
}

function dosDateTime(d: Date) {
  const y = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((y - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

/**
 * A ZIP Blob of the entries, in order. Pass large data as a Blob: it is never
 * resident (streamed CRC, Blob-to-Blob deflate, composed parts), so memory is a
 * chunk and a header, not the archive.
 */
export async function writeZip(entries: ZipEntry[], opts: ZipOptions = {}) {
  return (await build(entries, opts, null, () => false)).body;
}

/** writeZip(), and the layout an appendZip() onto the result will want. */
export async function writeZipLayout(entries: ZipEntry[], opts: ZipOptions = {}) {
  const { body, layout } = await build(entries, opts, null, () => false);
  return { blob: body, layout };
}

/**
 * The tail that makes a file this module wrote hold `entries`: the new or
 * changed ones, then a new directory. An entry already there is reused when
 * `keep(name)` or checksum and length match. Dead bytes are counted in `waste`.
 * A tail cut short leaves the previous directory standing (findEOCD()).
 */
export async function appendZip(
  entries: ZipEntry[], prior: ZipLayout, keep: (name: string) => boolean, opts: ZipOptions = {},
) {
  const { body, layout, waste } = await build(entries, opts, prior, keep);
  return { tail: body, layout, waste };
}

type ZipOptions ={ date?: Date, mime?: string };

/** Where one entry sits in a file already written - what its central record says. */
type ZipRecord = {
  offset: number, crc: number, csize: number, usize: number,
  method: number, time: number, date: number,
};

/** A file this module wrote, as the next append needs it: its length, and where each entry sits. */
export type ZipLayout = { size: number, records: Map<string, ZipRecord> };

/** Bytes the directory does not point at, counted as build() counts `waste`;
 *  another writer's extra fields err towards compacting. */
export function deadBytes(layout: ZipLayout): number {
  let live = 22;
  for (const [name, rec] of layout.records) {
    const len = enc.encode(name).length;
    live += 30 + len + rec.csize + 46 + len;
  }
  return Math.max(0, layout.size - live);
}

/**
 * A file's layout from its last bytes (`tail`; `size` is its length). Returns
 * it, or how many bytes from the end are needed, or null (cut short, or does
 * not add up), and the file is then written whole.
 */
export function layoutFromTail(tail: Uint8Array, size: number): ZipLayout | number | null {
  if (tail.length < 22 || tail.length > size) return null;
  const view = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  // Where tail[0] sits in the file.
  const base = size - tail.length;
  const eocd = lastEOCD(view, tail.length - 22, Math.max(0, tail.length - 22 - 0xffff));
  if (eocd < 0) return null;
  const count = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdStart = view.getUint32(eocd + 16, true);
  if (cdStart + cdSize > base + eocd) return null;
  if (cdStart < base) return size - cdStart;
  let p = cdStart - base;
  const end = p + cdSize;
  const records = new Map<string, ZipRecord>();
  for (let n = 0; n < count; n++) {
    let rec;
    // What readZip() would call corrupt is, here, a file to write whole.
    try { rec = cdRecord(view, tail, p, end); } catch { return null; }
    const { name, method, time, date, crc, csize, usize, nameLen, localOff: offset } = rec;
    p = rec.next;
    if (name.endsWith('/')) continue;
    // What readZip() would refuse, an append must not point at.
    if (method !== 0 && method !== 8) return null;
    if (method === 0 && csize !== usize) return null;
    if (offset + 30 + nameLen + csize > cdStart || records.has(name)) return null;
    records.set(name, { offset, crc, csize, usize, method, time, date });
  }
  return { size, records };
}

/** A whole archive, or with `prior` appendZip()'s tail, offsets counted from
 *  the start of the file. */
async function build(
  entries: ZipEntry[],
  { date = new Date(), mime = 'application/zip' }: ZipOptions,
  prior: ZipLayout | null,
  keep: (name: string) => boolean,
) {
  const { time, date: dosDate } = dosDateTime(date);
  const parts: (Bytes | Blob)[] = [];   // body chunks, in file order
  const central: Bytes[] = [];          // central-directory records
  const records = new Map<string, ZipRecord>();
  let offset = prior ? prior.size : 0;
  // What the new directory points at, for the waste count. A reused entry's
  // local header is counted as this module writes one, with no extra field.
  let live = 0;

  // Fixed-width fields: a value that does not fit silently truncates the header.
  // Refuse everything that would need ZIP64.
  if (entries.length > 0xffff) {
    throw new Error(`Too many files for a non-ZIP64 archive (${entries.length}, limit 65535)`);
  }

  for (const entry of entries) {
    const name = enc.encode(entry.name);
    if (name.length > 0xffff) throw new Error(`"${entry.name}" has too long a name for a ZIP entry`);
    const had = prior?.records.get(entry.name);
    let rec = had && keep(entry.name) ? had : null;
    if (!rec) {
      // Blob stays Blob to the output; read size once for the headers.
      const raw = isBlob(entry.data) || entry.data instanceof Uint8Array
        ? entry.data : new Uint8Array(entry.data);
      const rawLen = isBlob(raw) ? raw.size : raw.length;
      const crc = isBlob(raw) ? await crc32Blob(raw) : crc32(raw);
      if (had && had.crc === crc && had.usize === rawLen) rec = had;
      else {
        rec = await writeLocal(entry.name, name, raw, rawLen, crc, !!entry.compress, offset, time, dosDate, parts);
        offset += 30 + name.length + rec.csize;
        if (offset > MAX) throw new Error('Board is too large for a non-ZIP64 .mbrd (4 GB limit)');
      }
    }
    records.set(entry.name, rec);
    live += 30 + name.length + rec.csize;
    central.push(centralRecord(name, rec));
  }

  const cdSize = central.reduce((s, c) => s + c.length, 0);
  if (cdSize > MAX || offset + cdSize > MAX) {
    throw new Error('Board is too large for a non-ZIP64 .mbrd (4 GB limit)');
  }
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, EOCD_SIG, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const size = offset + cdSize + eocd.length;
  live += cdSize + eocd.length;
  return {
    body: new Blob([...parts, ...central, eocd], { type: mime }),
    layout: { size, records },
    waste: size - live,
  };
}

/** One entry's local header and payload onto `parts`, and the record that points at it. */
async function writeLocal(
  label: string, name: Bytes, raw: Bytes | Blob, rawLen: number, crc: number,
  compress: boolean, offset: number, time: number, dosDate: number, parts: (Bytes | Blob)[],
): Promise<ZipRecord> {
  let method = 0;
  let payload: Bytes | Blob = raw;
  let payloadLen = rawLen;
  if (compress && supportsRaw() && rawLen > 256) {
    const deflated = await deflateRaw(isBlob(raw) ? raw : new Blob([raw]));
    // Only take the compressed form when it actually helps.
    if (deflated.size < rawLen) { method = 8; payload = deflated; payloadLen = deflated.size; }
  }

  if (rawLen > MAX || payloadLen > MAX) {
    throw new Error(`"${label}" is too large for a non-ZIP64 archive (4 GB limit)`);
  }

  const local = new Uint8Array(30 + name.length);
  const lv = new DataView(local.buffer);
  lv.setUint32(0, LOCAL_SIG, true);
  lv.setUint16(4, 20, true);            // version needed
  lv.setUint16(6, 0x0800, true);        // flag: UTF-8 names
  lv.setUint16(8, method, true);
  lv.setUint16(10, time, true);
  lv.setUint16(12, dosDate, true);
  lv.setUint32(14, crc, true);
  lv.setUint32(18, payloadLen, true);
  lv.setUint32(22, rawLen, true);
  lv.setUint16(26, name.length, true);
  lv.setUint16(28, 0, true);
  local.set(name, 30);
  parts.push(local, payload);
  return { offset, crc, csize: payloadLen, usize: rawLen, method, time, date: dosDate };
}

/** The central-directory record for one entry. */
function centralRecord(name: Bytes, rec: ZipRecord): Bytes {
  const cd = new Uint8Array(46 + name.length);
  const cv = new DataView(cd.buffer);
  cv.setUint32(0, CD_SIG, true);
  cv.setUint16(4, 20, true);            // version made by
  cv.setUint16(6, 20, true);            // version needed
  cv.setUint16(8, 0x0800, true);
  cv.setUint16(10, rec.method, true);
  cv.setUint16(12, rec.time, true);
  cv.setUint16(14, rec.date, true);
  cv.setUint32(16, rec.crc, true);
  cv.setUint32(20, rec.csize, true);
  cv.setUint32(24, rec.usize, true);
  cv.setUint16(28, name.length, true);
  cv.setUint32(42, rec.offset, true);   // local header offset
  cd.set(name, 46);
  return cd;
}

// --- Reading ---------------------------------------------------------------
// The archive is hostile input: every offset and length is bounds-checked
// where used.

/** What this reader accepts: a few hundred photos and some video, with
 *  headroom. Exported for tests/zip.test.js. */export const LIMITS = {
  /** The archive itself. Beyond this the browser is in trouble regardless. */
  archive: 768 * 1024 ** 2,
  /** Entries. A 500-file board (import/drop.ts caps there) plus its notes and
   *  waveform sidecars lands near 1500; this is an order of magnitude clear. */
  entries: 20000,
  /** One entry, uncompressed. Comfortably past any single video worth pinning. */
  entry: 512 * 1024 ** 2,
  /** All entries uncompressed. An open holds the archive, every inflated entry
   *  and a Blob copy of each asset (roughly archive + 2x total), so worst case
   *  is near 2.3 GB. */
  total: 768 * 1024 ** 2,
  /** Expansion one entry may claim (DEFLATE tops out near 1032:1; our JSON is
   *  about 10:1). Applied only to entries big enough for it to mean anything. */
  ratio: 200,
  ratioFloor: 1 << 20,
};

/** The measurement half of the archive-size warning, in the words a reader wants. */
const tooBig = (n: number) =>
  `This file is ${mb(n)}, past the ${mb(LIMITS.archive)} an archive is normally opened at.`;

const tooMany = (count: number) => oversize(
  'archive-entries',
  `This archive declares ${count.toLocaleString()} entries, past the ${LIMITS.entries.toLocaleString()} one is normally opened with.`,
);

/** Whether one entry may be read, from the directory's numbers. Both readers. */
function admit(
  name: string, method: number, csize: number, usize: number, totalOut: number,
  { lift, entryCap, totalCap }: { lift: boolean, entryCap: number, totalCap: number },
) {
  if (method !== 0 && method !== 8) {
    throw new Error(`"${name}" uses unsupported compression method ${method}`);
  }
  // Stored means the two sizes are the same number by definition; a file
  // saying otherwise is malformed however innocently it got that way.
  if (method === 0 && csize !== usize) {
    throw new Error(`Corrupt entry "${name}": stored, but its two sizes disagree`);
  }

  // Everything here is judged from the *declared* size, before a byte is
  // inflated. That is the point: the cost of a decompression bomb is paid
  // during the inflate, so the decision has to be made before it starts.
  if (!lift && usize > entryCap) {
    throw oversize(
      'entry-bytes',
      `"${name}" inside this file is ${mb(usize)} unpacked, past the ${mb(entryCap)} one entry is normally given.`,
    );
  }
  if (!lift && totalOut + usize > totalCap) {
    throw oversize(
      'inflated-bytes',
      `This file unpacks to at least ${mb(totalOut + usize)}, past the ${mb(totalCap)} opened at once.`,
    );
  }
  if (!lift && usize > LIMITS.ratioFloor && csize > 0 && usize / csize > LIMITS.ratio) {
    throw oversize(
      'entry-ratio',
      `"${name}" inside this file is ${mb(csize)} packed and claims ${mb(usize)} unpacked - `
      + `it expands ${Math.round(usize / csize)} times over.`,
    );
  }
}

/** Bounds-check before a read, with a message that names the file's fault. */
function within(end: number, size: number, what: string) {
  if (!Number.isFinite(end) || end < 0 || end > size) {
    throw new Error(`Corrupt archive: ${what} points past the end of the file`);
  }
}

/** The directory has to end inside the file, before the record that describes
 *  it. What catches four bytes of compressed data that spell an end record. */
function checkDirectory(end: number, size: number, eocd: number) {
  within(end, size, 'the central directory');
  if (end > eocd) throw new Error('Corrupt archive: the central directory overruns its own record');
}

/** The directory record at `p`, bounds-checked against `end`, for every
 *  reader. A plain Error for anything malformed, never Oversize. */
function cdRecord(view: DataView, bytes: Uint8Array, p: number, end: number) {
  within(p + 46, end, 'a central-directory entry');
  if (view.getUint32(p, true) !== CD_SIG) throw new Error('Corrupt central directory');
  const flags = view.getUint16(p + 8, true);
  const nameLen = view.getUint16(p + 28, true);
  const extraLen = view.getUint16(p + 30, true);
  const commentLen = view.getUint16(p + 32, true);
  within(p + 46 + nameLen, end, 'an entry name');
  const next = p + 46 + nameLen + extraLen + commentLen;
  within(next, end, 'the central directory');
  return {
    name: entryName(bytes.subarray(p + 46, p + 46 + nameLen), flags),
    nameLen,
    method: view.getUint16(p + 10, true),
    time: view.getUint16(p + 12, true),
    date: view.getUint16(p + 14, true),
    crc: view.getUint32(p + 16, true),
    csize: view.getUint32(p + 20, true),
    usize: view.getUint32(p + 24, true),
    localOff: view.getUint32(p + 42, true),
    next,
  };
}

/** The last end-record signature from `from` back to `to`, or -1. */
function lastEOCD(view: DataView, from: number, to: number) {
  for (let i = from; i >= to; i--) {
    if (view.getUint32(i, true) === EOCD_SIG) return i;
  }
  return -1;
}

/** The last end record at or before `from` whose directory ends right at it, or
 *  -1. A stored file that is a ZIP itself carries an end record too, but its
 *  offsets count from its own start. `base` is where the view sits in the file. */
function lastOwnEOCD(view: DataView, from: number, base = 0) {
  for (let i = lastEOCD(view, from, 0); i >= 0; i = lastEOCD(view, i - 1, 0)) {
    if (view.getUint32(i + 16, true) + view.getUint32(i + 12, true) === base + i) return i;
  }
  return -1;
}

/** Inflate, then check length (the cap cannot catch a short entry) and CRC: a
 *  silently corrupted photograph is worse than a refused one. */
async function entryBytes(raw: Bytes, method: number, usize: number, crc: number, name: string): Promise<Bytes> {
  let data = raw;
  if (method !== 0) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('This browser cannot inflate DEFLATE entries');
    }
    // Capped at the declared size, so the entry cannot cost more than the
    // checks made before it - see inflateRaw.
    data = await inflateRaw(raw, usize, name);
    if (data.length !== usize) throw new Error(`"${name}" failed to inflate cleanly`);
  }
  if (crc32(data) !== crc) throw new Error(`"${name}" is damaged (checksum mismatch)`);
  return data;
}

/** A ZIP into `Map<name, bytes>`, from the central directory, so any
 *  conforming zipper's output works (Explorer's included). */
export async function readZip(
  source: Blob | ArrayBuffer | ArrayBufferView<ArrayBuffer>,
  // `lift` skips the Oversize ceilings (the user said yes), never corruption
  // checks. `only` filters names before inflating; skipped ones count nothing.
  limits: { entry?: number, total?: number, lift?: boolean, only?: (name: string) => boolean } = {},
) {
  const lift = !!limits.lift;
  const entryCap = limits.entry ?? LIMITS.entry;
  const totalCap = limits.total ?? LIMITS.total;
  const only = limits.only;
  // Blob (File or packer output), ArrayBuffer, or typed-array view.
  let bytes: Bytes;
  if (ArrayBuffer.isView(source)) {
    bytes = new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  } else if (source instanceof ArrayBuffer) {
    bytes = new Uint8Array(source);
  } else {
    // Checked on `.size`, before arrayBuffer() reads the whole file.
    if (!lift && typeof source.size === 'number' && source.size > LIMITS.archive) {
      throw oversize('archive-bytes', tooBig(source.size));
    }
    bytes = new Uint8Array(await source.arrayBuffer());
  }
  const size = bytes.length;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (!lift && size > LIMITS.archive) {
    throw oversize('archive-bytes', tooBig(size));
  }
  if (size < 22) throw new Error('Not a ZIP archive (too short to hold a directory)');

  const eocd = findEOCD(view, size);
  if (eocd < 0) throw new Error('Not a ZIP archive (no end-of-central-directory record)');

  const count = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  let p = view.getUint32(eocd + 16, true);

  if (!lift && count > LIMITS.entries) throw tooMany(count);
  checkDirectory(p + cdSize, size, eocd);

  const out = new Map<string, Bytes>();
  let totalOut = 0;

  for (let n = 0; n < count; n++) {
    const { name, method, crc, csize, usize, localOff, next } = cdRecord(view, bytes, p, size);
    p = next;

    if (name.endsWith('/')) continue;      // directory entry: nothing to store
    // Before the duplicate check: unwanted names are not judged.
    if (only && !only(name)) continue;
    // Two entries under one name would mean two different files: refused.
    if (out.has(name)) throw new Error(`Corrupt archive: "${name}" appears twice`);

    // The local header's own name/extra lengths are authoritative for the data
    // offset - they can differ from the central directory's.
    within(localOff + 30, size, `the header for "${name}"`);
    if (view.getUint32(localOff, true) !== LOCAL_SIG) throw new Error(`Corrupt entry "${name}"`);
    const lNameLen = view.getUint16(localOff + 26, true);
    const lExtraLen = view.getUint16(localOff + 28, true);
    const start = localOff + 30 + lNameLen + lExtraLen;
    // The truncation check: a file cut short mid-entry has a start and a csize
    // that no longer fit inside it, and a subarray would silently return the
    // short remainder rather than fail.
    within(start + csize, size, `the data for "${name}"`);

    admit(name, method, csize, usize, totalOut, { lift, entryCap, totalCap });

    const data = await entryBytes(bytes.subarray(start, start + csize), method, usize, crc, name);
    totalOut += data.length;
    out.set(name, data);
  }
  return out;
}

/** What reading one entry asks of a Blob: a file read a part at a time has it too. */
export type Parts = { size: number, slice(from: number, to: number): { arrayBuffer(): Promise<ArrayBuffer> } };

/** A ZIP Blob's end record, and a reader over its bytes: all a ZIP needs read
 *  before its directory. Null with no end record of its own within a comment's
 *  reach. */
async function blobEnd(blob: Parts) {
  const size = blob.size;
  if (size < 22) throw new Error('Not a ZIP archive (too short to hold a directory)');
  const read = async (from: number, to: number): Promise<Bytes> =>
    new Uint8Array(await blob.slice(from, to).arrayBuffer());
  const tailFrom = Math.max(0, size - 0xffff - 22);
  const tail = await read(tailFrom, size);
  const tv = new DataView(tail.buffer);
  const eocd = lastOwnEOCD(tv, tail.length - 22, tailFrom);
  if (eocd < 0) return null;
  return {
    size, read, at: tailFrom + eocd,
    count: tv.getUint16(eocd + 10, true),
    cdSize: tv.getUint32(eocd + 12, true),
    cdStart: tv.getUint32(eocd + 16, true),
  };
}

/** Where an entry's data starts: the local header's own lengths place it, and
 *  they can differ from the directory's. */
async function dataStart(
  { read, size }: NonNullable<Awaited<ReturnType<typeof blobEnd>>>,
  { name, csize, localOff }: ReturnType<typeof cdRecord>,
) {
  const local = await read(localOff, localOff + 30);
  const lv = new DataView(local.buffer);
  if (lv.getUint32(0, true) !== LOCAL_SIG) throw new Error(`Corrupt entry "${name}"`);
  const start = localOff + 30 + lv.getUint16(26, true) + lv.getUint16(28, true);
  within(start + csize, size, `the data for "${name}"`);
  return start;
}

/**
 * readZip() for an app-owned Blob, never held as bytes: a stored entry `keep()`
 * names a type for comes back as an uncopied slice. Those are not checksummed,
 * so the caller must prove them (unpackBoard() uses the name's SHA-256). A cut
 * save's far end record goes to readZip(). Not for a picked or dropped File:
 * its slices stop reading when the file changes.
 */
export async function readZipBlob(
  blob: Blob,
  { lift = false, keep }: { lift?: boolean, keep: (name: string) => string | null },
): Promise<{ files: Map<string, Bytes>, blobs: Map<string, Blob> }> {
  const size = blob.size;
  if (!lift && size > LIMITS.archive) throw oversize('archive-bytes', tooBig(size));
  const zip = await blobEnd(blob);
  if (!zip) return { files: await readZip(blob, { lift }), blobs: new Map() };
  const { read, count, cdSize, cdStart } = zip;
  if (!lift && count > LIMITS.entries) throw tooMany(count);
  checkDirectory(cdStart + cdSize, size, zip.at);

  const cd = await read(cdStart, cdStart + cdSize);
  const view = new DataView(cd.buffer);
  const files = new Map<string, Bytes>();
  const blobs = new Map<string, Blob>();
  const caps = { lift, entryCap: LIMITS.entry, totalCap: LIMITS.total };
  const entries = new Map<string, ReturnType<typeof cdRecord>>();
  let totalOut = 0;
  let p = 0;
  for (let n = 0; n < count; n++) {
    const entry = cdRecord(view, cd, p, cd.length);
    const { name, method, csize, usize, localOff } = entry;
    p = entry.next;

    if (name.endsWith('/')) continue;
    if (entries.has(name)) throw new Error(`Corrupt archive: "${name}" appears twice`);
    within(localOff + 30, size, `the header for "${name}"`);
    admit(name, method, csize, usize, totalOut, caps);
    totalOut += usize;
    entries.set(name, entry);
  }

  // Several at once: each read is a round trip to the browser's own process,
  // and one after another they were seconds of a board opening on a phone.
  const readEntry = async (entry: ReturnType<typeof cdRecord>) => {
    const { name, method, crc, csize, usize } = entry;
    const start = await dataStart(zip, entry);
    const type = method === 0 ? keep(name) : null;
    return type !== null
      ? blob.slice(start, start + csize, type)
      : entryBytes(await read(start, start + csize), method, usize, crc, name);
  };
  const list = [...entries.values()];
  // Filed in the archive's order, whatever order they landed in: a board's
  // first entry says what it is.
  (await lanes(list, 16, readEntry)).forEach((data, i) => {
    if (data instanceof Blob) blobs.set(list[i].name, data);
    else files.set(list[i].name, data);
  });
  return { files, blobs };
}

/** `job` over `list`, `n` at a time, answers in the list's order. */
export async function lanes<T, R>(list: readonly T[], n: number, job: (it: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (next < list.length) {
      const i = next++;
      out[i] = await job(list[i]);
    }
  }));
  return out;
}

/** The most directory readZipEntry() reads: the entry ceiling at a generous 800 bytes a record. */
const ENTRY_CD_MAX = LIMITS.entries * 800;

/** One small entry, without opening the archive. Null when absent, past `cap`,
 *  or the end record is out of a comment's reach. Plain Error if malformed. */
export async function readZipEntry(blob: Parts, name: string, cap: number): Promise<Bytes | null> {
  const zip = await blobEnd(blob);
  if (!zip) return null;
  const { size, read, count, cdSize, cdStart } = zip;
  checkDirectory(cdStart + cdSize, size, zip.at);
  if (count > LIMITS.entries || cdSize > ENTRY_CD_MAX) return null;

  const cd = await read(cdStart, cdStart + cdSize);
  const view = new DataView(cd.buffer);
  let found: ReturnType<typeof cdRecord> | null = null;
  let p = 0;
  for (let n = 0; n < count; n++) {
    const rec = cdRecord(view, cd, p, cd.length);
    p = rec.next;
    if (rec.name !== name) continue;
    if (found) throw new Error(`Corrupt archive: "${name}" appears twice`);
    found = rec;
  }
  if (!found) return null;
  const { method, crc, csize, usize, localOff } = found;
  if (csize > cap || usize > cap) return null;
  within(localOff + 30, size, `the header for "${name}"`);
  const start = await dataStart(zip, found);
  admit(name, method, csize, usize, 0, { lift: false, entryCap: cap, totalCap: cap });
  return entryBytes(await read(start, start + csize), method, usize, crc, name);
}

/**
 * The end record, searched backwards; the caller validates its offsets, since
 * compressed data can spell the signature. An append that died leaves the last
 * good record further back than a comment reaches, and a ZIP the append was
 * storing may stand after it, so the archive's own record is looked for first,
 * in the whole file. With none (another program's archive, bytes in front of
 * it), any whose directory signature checks out.
 */
function findEOCD(view: DataView, size: number) {
  const own = lastOwnEOCD(view, size - 22);
  if (own >= 0) return own;
  const min = Math.max(0, size - 0xffff - 22);
  const near = lastEOCD(view, size - 22, min);
  if (near >= 0) return near;
  for (let i = min - 1; i >= 0; i--) {
    if (view.getUint32(i, true) !== EOCD_SIG) continue;
    const cdSize = view.getUint32(i + 12, true);
    const p = view.getUint32(i + 16, true);
    if (p + cdSize <= i && (cdSize === 0 || view.getUint32(p, true) === CD_SIG)) return i;
  }
  return -1;
}
