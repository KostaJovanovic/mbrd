// Hand-read media metadata (duration, dimensions, sample rate) from headers via
// Blob.slice(), including formats the browser refuses. A broken container is
// null, never an import error. Every count from the file is bounds-checked.

import { id3Length, streamDuration } from './artwork.ts';
import { ascii, be16, be24, be32, bytes, le16, le32 } from '../bytes.ts';
import type { Bytes } from '../bytes.ts';

/** Optional fields — absent means "not stated", not "unknown". */
export type MediaFacts = {
  duration?: number,
  width?: number,
  height?: number,
  sampleRate?: number,
  channels?: number,
  container?: string,
  // Set for MP3 without Xing header — duration is bytes/bitrate, not a count.
  // Callers prefer the engine's number when this is true.
  estimated?: boolean,
};

// 256 KB head, 64 KB tail — enough to cover ID3 tags, seek heads, and cues.
const HEAD = 256 * 1024;
const TAIL = 64 * 1024;

// Bounds against hostile/truncated files.
const MAX_CHUNKS = 4096;
const MAX_ELEMENTS = 4096;
const MAX_FRAMES = 4_000_000;
const MAX_SECONDS = 10 * 24 * 3600;

/** TypeScript and MPEG transport streams share .ts and .mts, and a system calls
 *  both video. Source has no zero byte, and a stream's first table has several. */
export async function isSourceCode(file: File): Promise<boolean> {
  return /\.m?ts$/i.test(file.name) && !(await bytes(file, 0, 4096)).includes(0);
}

// Identify by magic bytes; ext only needed for AC-3/DTS (sync word too short).
export async function mediaFacts(file: Blob, ext = ''): Promise<MediaFacts | null> {
  try {
    const head = await bytes(file, 0, Math.min(HEAD, file.size));
    if (head.length < 16) return null;
    const facts = await read(file, head, ext.toLowerCase().replace(/^\./, ''));
    return facts && clean(facts);
  } catch {
    return null;
  }
}

async function read(file: Blob, head: Bytes, ext: string): Promise<MediaFacts | null> {
  if (ascii(head, 0) === 'RIFF') {
    const form = ascii(head, 8);
    if (form === 'WAVE') return riffWave(head);
    if (form === 'AVI ') return riffAvi(head);
    return null;
  }
  if (ascii(head, 0) === 'FORM') {
    const form = ascii(head, 8);
    if (form === 'AIFF' || form === 'AIFC') return aiff(head);
    return null;
  }
  if (ascii(head, 0) === 'fLaC') return flac(head);
  if (ascii(head, 0) === 'OggS') return await ogg(file, head);
  if (ascii(head, 0, 3) === 'FLV') return flv(head);
  if (isEbml(head)) return matroska(head);
  if (isAsf(head)) return asf(head);
  if (isMp4(head)) return mp4(head);
  // ID3 can wrap MP3 or AAC — try AAC first via streamDuration().
  if (isID3(head) || isMpegAudio(head, 0) || isAdts(head, 0)) {
    const adts = await streamDuration(file);
    if (adts) return { container: 'AAC', duration: adts };
    return mp3(file, head);
  }
  // AC-3/DTS: sync word too short, confirmed by extension.
  if ((ext === 'ac3' || ext === 'eac3') && head[0] === 0x0b && head[1] === 0x77) return ac3(file, head);
  if (ext === 'dts' || ext === 'dtshd') return dts(file, head);
  if (ascii(head, 0, 5) === '#!AMR') return await amr(file, head);
  if (head[0] === 0x47 || isMpegPs(head)) return await mpegStream(file, head);
  if (findStart(head, 0) >= 0) return bitstream(head, ext);
  return null;
}

// Drop implausible fields individually — half a fact beats none.
function clean(f: MediaFacts): MediaFacts | null {
  const out: MediaFacts = {};
  if (f.container) out.container = f.container;
  if (isSpan(f.duration)) {
    out.duration = f.duration;
    if (f.estimated) out.estimated = true;
  }
  // Both or neither — one dimension alone causes a divide-by-zero in fitToBox().
  if (isSize(f.width) && isSize(f.height)) { out.width = f.width; out.height = f.height; }
  if (isRate(f.sampleRate)) out.sampleRate = f.sampleRate;
  if (isCount(f.channels)) out.channels = f.channels;
  return Object.keys(out).length ? out : null;
}

const isSize = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 65535;
const isRate = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= 1000 && n <= 768000;
const isCount = (n: unknown): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n > 0 && n <= 64;
const isSpan = (n: unknown): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n > 0 && n < MAX_SECONDS;

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

// 64-bit as double — all values here are well under 2^53.
const be64 = (b: Bytes, i: number) => be32(b, i) * 0x100000000 + be32(b, i + 4);
const le64 = (b: Bytes, i: number) => le32(b, i) + le32(b, i + 4) * 0x100000000;

const isID3 = (h: Bytes) => ascii(h, 0, 3) === 'ID3' && h[3] < 5;
const isMp4 = (h: Bytes) => ascii(h, 4) === 'ftyp' || ascii(h, 4) === 'moov' || ascii(h, 4) === 'mdat';
const isEbml = (h: Bytes) => h[0] === 0x1a && h[1] === 0x45 && h[2] === 0xdf && h[3] === 0xa3;
const isAsf = (h: Bytes) => h[0] === 0x30 && h[1] === 0x26 && h[2] === 0xb2 && h[3] === 0x75
  && h[4] === 0x8e && h[5] === 0x66 && h[6] === 0xcf && h[7] === 0x11;
const isMpegAudio = (b: Bytes, i: number) =>
  b[i] === 0xff && (b[i + 1] & 0xe0) === 0xe0
  && ((b[i + 1] >> 3) & 0x03) !== 1 && ((b[i + 1] >> 1) & 0x03) !== 0;

// Layer 00 = AAC (ADTS), not MPEG audio.
const isAdts = (b: Bytes, i: number) => b[i] === 0xff && (b[i + 1] & 0xf6) === 0xf0;

// Walk RIFF/IFF chunks. Descends into LIST/RIFF/FORM containers.
// `+ (len & 1)` is the pad byte — the most commonly forgotten line in any RIFF reader.
function walkChunks(
  b: Bytes,
  from: number,
  to: number,
  little: boolean,
  visit: (name: string, start: number, len: number) => boolean | void,
) {
  const u32 = little ? le32 : be32;
  let at = from;
  for (let n = 0; n < MAX_CHUNKS && at + 8 <= to; n++) {
    const name = ascii(b, at);
    const len = u32(b, at + 4);
    const body = at + 8;
    if (!(len >= 0) || body > to) return;
    if (name === 'LIST' || name === 'RIFF' || name === 'FORM') {
      if (visit(ascii(b, body), body + 4, Math.max(0, len - 4))) return;
      walkChunks(b, body + 4, Math.min(to, body + len), little, visit);
    } else if (visit(name, body, len)) {
      return;
    }
    at = body + len + (len & 1);
  }
}

// ---------------------------------------------------------------------------
// RIFF  -  .wav and .avi
// ---------------------------------------------------------------------------

/**
 * WAV: `data` length over nAvgBytesPerSec, the only true rate for compressed
 * payloads. A cut-off or streamed file (0xFFFFFFFF) falls back to its size.
 */
function riffWave(head: Bytes): MediaFacts | null {
  const out: MediaFacts = { container: 'WAV' };
  let byteRate = 0;
  let dataLen = 0;
  walkChunks(head, 12, head.length, true, (name, start, len) => {
    if (name === 'fmt ' && len >= 16) {
      out.channels = le16(head, start + 2);
      out.sampleRate = le32(head, start + 4);
      byteRate = le32(head, start + 8);
    } else if (name === 'data') {
      dataLen = len;
    }
  });
  if (byteRate > 0 && dataLen > 0) out.duration = dataLen / byteRate;
  return out;
}

/** AVI `avih`: frames times frame time, and the picture. dwTotalFrames can be
 *  zero (no duration) or short; a short one is kept. */
function riffAvi(head: Bytes): MediaFacts | null {
  const out: MediaFacts = { container: 'AVI' };
  walkChunks(head, 12, head.length, true, (name, start, len) => {
    if (name !== 'avih' || len < 40) return;
    const usecPerFrame = le32(head, start);
    const frames = le32(head, start + 16);
    out.width = le32(head, start + 32);
    out.height = le32(head, start + 36);
    if (usecPerFrame > 0 && frames > 0) out.duration = (frames * usecPerFrame) / 1e6;
    return true;
  });
  return out;
}

// ---------------------------------------------------------------------------
// IFF  -  .aif, .aiff, .aifc
// ---------------------------------------------------------------------------

/** AIFF COMM: channels, frames, depth and an 80-bit float sample rate. */
function aiff(head: Bytes): MediaFacts | null {
  const out: MediaFacts = { container: 'AIFF' };
  walkChunks(head, 12, head.length, false, (name, start, len) => {
    if (name !== 'COMM' || len < 18) return;
    out.channels = be16(head, start);
    const frames = be32(head, start + 2);
    const rate = extended80(head, start + 8);
    if (rate > 0) out.sampleRate = Math.round(rate);
    if (frames > 0 && rate > 0) out.duration = frames / rate;
    return true;
  });
  return out;
}

/** 80-bit extended float: the significand's top bit is explicit. */
function extended80(b: Bytes, i: number): number {
  const sign = b[i] & 0x80 ? -1 : 1;
  const exp = ((b[i] & 0x7f) << 8) | b[i + 1];
  if (exp === 0 || exp === 0x7fff) return 0;      // zero, subnormal, infinity, NaN
  const hi = be32(b, i + 2);
  const lo = be32(b, i + 6);
  return sign * (hi * 0x100000000 + lo) * 2 ** (exp - 16383 - 63);
}

// ---------------------------------------------------------------------------
// FLAC
// ---------------------------------------------------------------------------

/** FLAC STREAMINFO: rate (20 bits), channels (3), depth (5) and total samples
 *  (36), unaligned. A piped stream has total 0: no duration. */
function flac(head: Bytes): MediaFacts | null {
  if (head.length < 42) return null;
  const b = head;                                   // STREAMINFO data at offset 8
  const sampleRate = (b[18] << 12) | (b[19] << 4) | (b[20] >> 4);
  const channels = ((b[20] >> 1) & 0x07) + 1;
  const total = (b[21] & 0x0f) * 0x100000000 + be32(b, 22);
  const out: MediaFacts = { container: 'FLAC', channels };
  if (sampleRate > 0) {
    out.sampleRate = sampleRate;
    if (total > 0) out.duration = total / sampleRate;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Ogg  -  .ogg, .oga, .opus, .ogv
// ---------------------------------------------------------------------------

/**
 * Ogg: the duration is the last page's granule over the sample rate from the
 * front. Vorbis states its rate; Opus counts at 48 kHz, less its pre-skip.
 */
async function ogg(file: Blob, head: Bytes): Promise<MediaFacts | null> {
  const out: MediaFacts = { container: 'Ogg' };
  let rate = 0;
  let preSkip = 0;
  // The first page's payload starts after the 27-byte page header and its
  // segment table, whose length is the byte before it.
  const segs = head[26];
  const body = 27 + segs;
  if (ascii(head, body, 7) === '\x01vorbis') {
    rate = le32(head, body + 12);
    out.channels = head[body + 11];
    out.container = 'Ogg Vorbis';
  } else if (ascii(head, body, 8) === 'OpusHead') {
    rate = 48000;                                   // granules are always 48 kHz
    preSkip = le16(head, body + 10);
    out.channels = head[body + 9];
    out.container = 'Opus';
    // The *input* rate, which is what a person means by "sample rate" and is not
    // what the granule counts in.
    const input = le32(head, body + 12);
    if (input > 0) out.sampleRate = input;
  } else if (ascii(head, body, 7) === '\x80theora') {
    out.container = 'Ogg Theora';
    // The picture size, not the frame size: that is rounded to 16-pixel blocks
    // (1088 for 1080).
    const w = be24(head, body + 14);
    const h = be24(head, body + 17);
    if (w > 0 && h > 0) { out.width = w; out.height = h; }
    // No duration: a Theora granule counts frames, not samples.
  }
  if (rate > 0 && !out.sampleRate) out.sampleRate = rate;
  const granule = await lastGranule(file);
  if (rate > 0 && granule > preSkip) out.duration = (granule - preSkip) / rate;
  return out;
}

/** The last page's granule, scanned backwards through the last TAIL bytes (a
 *  page is at most 64 kB); else zero. */
async function lastGranule(file: Blob): Promise<number> {
  const at = Math.max(0, file.size - TAIL);
  const b = await bytes(file, at, Math.min(TAIL, file.size));
  for (let i = b.length - 27; i >= 0; i--) {
    if (b[i] === 0x4f && b[i + 1] === 0x67 && b[i + 2] === 0x67 && b[i + 3] === 0x53) {
      return le64(b, i + 6);
    }
  }
  return 0;
}

// ---------------------------------------------------------------------------
// MPEG audio  -  .mp3
// ---------------------------------------------------------------------------

/** Bitrates in kbps by version group, layer and index. Index 0 and 15 are free
 *  and bad respectively, and both are left as zero so a lookup refuses them. */
const MP3_BITRATES: Record<number, Record<number, number[]>> = {
  1: {
    1: [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448, 0],
    2: [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384, 0],
    3: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0],
  },
  2: {
    1: [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256, 0],
    2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0],
    3: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0],
  },
};

/** Sample rates by version bits (3 = MPEG-1, 2 = MPEG-2, 0 = MPEG-2.5). */
const MP3_RATES: Record<number, number[]> = {
  3: [44100, 48000, 32000],
  2: [22050, 24000, 16000],
  0: [11025, 12000, 8000],
};

/**
 * MP3: the frame count from a Xing or VBRI header, else bytes over the first
 * frame's bitrate (exact only for constant bitrate). The ID3 tag is skipped
 * first: an APIC picture is full of false sync words.
 */
function mp3(file: Blob, head: Bytes): MediaFacts | null {
  let at = isID3(head) ? id3Length(head) : 0;
  // The tag length is a claim; a sync search from wherever it lands is what
  // makes a wrong one survivable.
  if (at >= head.length) at = 0;
  let h = -1;
  for (let i = at; i + 4 <= head.length; i++) {
    if (!isMpegAudio(head, i)) continue;
    const brIdx = (head[i + 2] >> 4) & 0x0f;
    const srIdx = (head[i + 2] >> 2) & 0x03;
    if (brIdx === 0 || brIdx === 0x0f || srIdx === 3) continue;
    h = i;
    break;
  }
  if (h < 0) return null;
  const verBits = (head[h + 1] >> 3) & 0x03;
  const layer = 4 - ((head[h + 1] >> 1) & 0x03);
  const brIdx = (head[h + 2] >> 4) & 0x0f;
  const srIdx = (head[h + 2] >> 2) & 0x03;
  const mono = ((head[h + 3] >> 6) & 0x03) === 3;
  const sampleRate = (MP3_RATES[verBits] || MP3_RATES[2])[srIdx] || 0;
  const bitrate = ((MP3_BITRATES[verBits === 3 ? 1 : 2] || {})[layer] || [])[brIdx] || 0;
  const out: MediaFacts = { container: 'MP3', channels: mono ? 1 : 2 };
  if (sampleRate > 0) out.sampleRate = sampleRate;
  if (!sampleRate) return out;
  // Samples per frame: Layer I is 384, Layer II and III are 1152 - except that
  // MPEG-2 and 2.5 halve Layer III to 576, which is the one exception that
  // catches everybody out on low-bitrate files.
  const perFrame = layer === 1 ? 384 : layer === 2 ? 1152 : (verBits === 3 ? 1152 : 576);
  const frames = xingFrames(head, h, verBits, mono);
  if (frames > 0) {
    out.duration = (frames * perFrame) / sampleRate;
  } else if (bitrate > 0) {
    out.duration = ((file.size - h) * 8) / (bitrate * 1000);
    out.estimated = true;
  }
  return out;
}

/** Frames from Xing/Info (after the side information, whose length depends on
 *  version and mono) or VBRI (32 bytes on), else zero. */
function xingFrames(b: Bytes, h: number, verBits: number, mono: boolean): number {
  const xingAt = h + 4 + (verBits === 3 ? (mono ? 17 : 32) : (mono ? 9 : 17));
  const name = ascii(b, xingAt);
  if (name === 'Xing' || name === 'Info') {
    const flags = be32(b, xingAt + 4);
    // Bit 0 is "frames field present", and it is the only field this wants -
    // when it is absent the rest of the header is still there, and reading a
    // byte count as a frame count would be an eight-hour song.
    if (flags & 0x01) return be32(b, xingAt + 8);
    return 0;
  }
  if (ascii(b, h + 4 + 32) === 'VBRI') return be32(b, h + 4 + 32 + 14);
  return 0;
}


// ---------------------------------------------------------------------------
// MP4  -  .mp4, .m4v, .mov, .m4a, .m4b, .3gp
// ---------------------------------------------------------------------------

/**
 * MP4: `mvhd` for duration, the largest `tkhd` for the picture. `moov` can sit
 * at the end of a file, past the head read; a miss is fine, the browser opens
 * those. Version-1 atoms (phones) use 64-bit durations.
 */
function mp4(head: Bytes): MediaFacts | null {
  const out: MediaFacts = { container: 'MP4' };
  const moov = findAtom(head, 0, head.length, 'moov');
  if (!moov) return out;
  const mvhd = findAtom(head, moov.start, moov.end, 'mvhd');
  if (mvhd) {
    // Version 0 puts a 32-bit creation and modification time before the
    // timescale; version 1 puts 64-bit ones, and its duration is 64-bit too.
    const v1 = head[mvhd.start] === 1;
    const timescale = be32(head, mvhd.start + (v1 ? 20 : 12));
    const duration = v1 ? be64(head, mvhd.start + 24) : be32(head, mvhd.start + 16);
    if (timescale > 0 && duration > 0) out.duration = duration / timescale;
  }
  // Every track has a tkhd and only the video track's carries a picture size, so
  // the largest non-zero pair wins rather than the first: a file with a cover
  // image track ahead of the video would otherwise be shaped like its artwork.
  let best = 0;
  eachAtom(head, moov.start, moov.end, 'trak', trak => {
    const tkhd = findAtom(head, trak.start, trak.end, 'tkhd');
    if (!tkhd) return;
    // The pair sits at the very end of the atom, behind the 36-byte display
    // matrix: 76 bytes in for version 0, 88 for version 1's wider times.
    const at = tkhd.start + (head[tkhd.start] === 1 ? 88 : 76);
    if (at + 8 > head.length) return;
    const w = be32(head, at) / 65536;
    const h = be32(head, at + 4) / 65536;
    if (w > 0 && h > 0 && w * h > best) {
      best = w * h;
      out.width = Math.round(w);
      out.height = Math.round(h);
    }
  });
  return out;
}

type Range = { start: number, end: number };

/** The payload of the first child atom named `type` between two offsets. */
function findAtom(b: Bytes, from: number, to: number, type: string): Range | null {
  let found: Range | null = null;
  eachAtom(b, from, to, type, r => { found = r; return true; });
  return found;
}

/** Child atoms named `type`, siblings only. Size 1: a 64-bit size follows;
 *  size 0: to the end of the parent. */
function eachAtom(
  b: Bytes, from: number, to: number, type: string,
  visit: (r: Range) => boolean | void,
) {
  let at = from;
  for (let n = 0; n < MAX_CHUNKS && at + 8 <= to; n++) {
    let size = be32(b, at);
    let headLen = 8;
    if (size === 1) {
      if (at + 16 > to) return;
      size = be64(b, at + 8);
      headLen = 16;
    } else if (size === 0) {
      size = to - at;
    }
    if (size < headLen || at + size > to) return;
    if (ascii(b, at + 4) === type && visit({ start: at + headLen, end: at + size })) return;
    at += size;
  }
}

// ---------------------------------------------------------------------------
// Matroska  -  .mkv, .mka, .webm
// ---------------------------------------------------------------------------

/**
 * Matroska/WebM (EBML): TimecodeScale, Duration, PixelWidth, PixelHeight.
 * TimecodeScale is nanoseconds per tick; Duration is a 4- or 8-byte float.
 */
function matroska(head: Bytes): MediaFacts | null {
  const out: MediaFacts = { container: 'Matroska' };
  let scale = 1_000_000;                            // nanoseconds per tick
  let ticks = 0;
  walkEbml(head, 0, head.length, (id, start, len, isMaster) => {
    // 0x18538067 Segment, 0x1549A966 Info, 0x1654AE6B Tracks, 0xAE TrackEntry,
    // 0xE0 Video - the five masters on the path to what this wants.
    if (isMaster) return 'descend';
    if (id === 0x2ad7b1) scale = uint(head, start, len) || scale;
    else if (id === 0x4489) ticks = float(head, start, len);
    else if (id === 0xb0) out.width = uint(head, start, len) || out.width;
    else if (id === 0xba) out.height = uint(head, start, len) || out.height;
    return;
  });
  if (ticks > 0 && scale > 0) out.duration = (ticks * scale) / 1e9;
  return out;
}

/** The five master elements worth descending into, and nothing else. */
const EBML_MASTERS = new Set([0x18538067, 0x1549a966, 0x1654ae6b, 0xae, 0xe0, 0x1a45dfa3]);

function walkEbml(
  b: Bytes, from: number, to: number,
  visit: (id: number, start: number, len: number, isMaster: boolean) => 'descend' | void,
  depth = 0,
) {
  if (depth > 8) return;
  let at = from;
  for (let n = 0; n < MAX_ELEMENTS && at < to; n++) {
    const id = vint(b, at, to, true);
    if (!id) return;
    const size = vint(b, id.next, to, false);
    if (!size) return;
    const start = size.next;
    // An unknown-size element (all size bits set) runs to the end of its parent,
    // which is legal for a Segment being written live.
    const len = size.value < 0 ? to - start : size.value;
    if (len < 0 || start + len > to) {
      // Truncated: the head read stopped mid-element. Descending is still right
      // for a master - the Info block may be entirely present inside it.
      if (EBML_MASTERS.has(id.value)) walkEbml(b, start, to, visit, depth + 1);
      return;
    }
    const isMaster = EBML_MASTERS.has(id.value);
    if (visit(id.value, start, len, isMaster) === 'descend' || isMaster) {
      walkEbml(b, start, start + len, visit, depth + 1);
    }
    at = start + len;
  }
}

/** An EBML vint. An id keeps its marker bit; a size drops it, and all ones
 *  means unknown (-1). */
function vint(b: Bytes, at: number, to: number, isId: boolean) {
  if (at >= to) return null;
  const first = b[at];
  if (!first) return null;                          // eight leading zeros: not valid here
  let width = 1;
  while (width <= 8 && !(first & (0x80 >> (width - 1)))) width++;
  if (width > 8 || at + width > to) return null;
  let value = isId ? first : first & (0x7f >> (width - 1));
  let allOnes = (first & (0x7f >> (width - 1))) === (0x7f >> (width - 1));
  for (let i = 1; i < width; i++) {
    value = value * 256 + b[at + i];
    if (b[at + i] !== 0xff) allOnes = false;
  }
  return { value: !isId && allOnes ? -1 : value, next: at + width };
}

/** A big-endian unsigned integer of 1 to 8 bytes, as EBML writes them. */
function uint(b: Bytes, at: number, len: number): number {
  if (len < 1 || len > 8) return 0;
  let v = 0;
  for (let i = 0; i < len; i++) v = v * 256 + b[at + i];
  return v;
}

/** An EBML float, which is 4 or 8 bytes and read through a DataView because
 *  reconstructing an IEEE mantissa by hand is the one place that is not worth
 *  it. Anything else is zero, which reads as "no duration stated". */
function float(b: Bytes, at: number, len: number): number {
  const dv = new DataView(b.buffer, b.byteOffset + at, Math.max(0, Math.min(len, b.length - at)));
  if (len === 4) return dv.getFloat32(0);
  if (len === 8) return dv.getFloat64(0);
  // Some muxers write Duration as an integer, which the spec allows.
  return uint(b, at, len);
}

// ---------------------------------------------------------------------------
// ASF  -  .wmv, .wma, .asf
// ---------------------------------------------------------------------------

/**
 * ASF (WMV, WMA). GUIDs are matched as raw bytes (half of each is
 * byte-swapped). Play duration includes the preroll, so it is subtracted; both
 * are in 100 ns units.
 */
const ASF_FILE_PROPS = '\xa1\xdc\xab\x8c\x47\xa9\xcf\x11\x8e\xe4\x00\xc0\x0c\x20\x53\x65';
const ASF_STREAM_PROPS = '\x91\x07\xdc\xb7\xb7\xa9\xcf\x11\x8e\xe6\x00\xc0\x0c\x20\x53\x65';
const ASF_VIDEO_MEDIA = '\xc0\xef\x19\xbc\x4d\x5b\xcf\x11\xa8\xfd\x00\x80\x5f\x5c\x44\x2b';

function asf(head: Bytes): MediaFacts | null {
  const out: MediaFacts = { container: 'ASF' };
  // Header object: GUID(16) + size(8) + object count(4) + two reserved bytes.
  let at = 30;
  for (let n = 0; n < MAX_CHUNKS && at + 24 <= head.length; n++) {
    const guid = ascii(head, at, 16);
    const size = le64(head, at + 16);
    if (!(size >= 24)) break;
    const body = at + 24;
    if (guid === ASF_FILE_PROPS && body + 64 <= head.length) {
      const play = le64(head, body + 40);           // 100ns units
      const preroll = le64(head, body + 56);        // milliseconds
      const secs = play / 1e7 - preroll / 1000;
      if (secs > 0) out.duration = secs;
    } else if (guid === ASF_STREAM_PROPS && body + 62 <= head.length) {
      // The encoded size, not BITMAPINFOHEADER's, which can disagree after a crop.
      if (ascii(head, body, 16) === ASF_VIDEO_MEDIA) {
        out.width = le32(head, body + 54);
        out.height = le32(head, body + 58);
      }
    }
    at += size;
  }
  return out;
}

// ---------------------------------------------------------------------------
// FLV
// ---------------------------------------------------------------------------

/** FLV onMetaData (AMF0): finds the three property names and reads the number
 *  after each, rather than parsing AMF. */
function flv(head: Bytes): MediaFacts | null {
  const out: MediaFacts = { container: 'FLV' };
  // One pass: name length (2), name, type byte 0x00, double (8). First
  // occurrence wins. A tighter bound than `i + 11 + len` loses every height.
  const found = new Map<string, number>();
  for (let i = 13; i + 11 <= head.length && found.size < 3; i++) {
    const len = be16(head, i);
    if (len < 5 || len > 8) continue;               // duration/width/height only
    if (i + 11 + len > head.length) continue;
    const name = ascii(head, i + 2, len);
    if ((name !== 'duration' && name !== 'width' && name !== 'height') || found.has(name)) continue;
    if (head[i + 2 + len] !== 0x00) continue;       // AMF0 number
    const dv = new DataView(head.buffer, head.byteOffset + i + 2 + len + 1, 8);
    found.set(name, dv.getFloat64(0));
  }
  const duration = found.get('duration') ?? 0;
  const width = found.get('width') ?? 0;
  const height = found.get('height') ?? 0;
  if (duration > 0) out.duration = duration;
  if (width > 0 && height > 0) { out.width = Math.round(width); out.height = Math.round(height); }
  return out;
}

// ---------------------------------------------------------------------------
// AC-3 and DTS  -  the elementary streams
// ---------------------------------------------------------------------------

/** Sample rates by fscod, and the frame size table, in 16-bit words, indexed by
 *  frmsizecod and fscod. AC-3 is constant bitrate by construction, so one frame
 *  header states the size of every frame in the file. */
const AC3_RATES = [48000, 44100, 32000];
const AC3_FRAME_WORDS = [
  [64, 69, 96], [64, 70, 96], [80, 87, 120], [80, 88, 120], [96, 104, 144], [96, 105, 144],
  [112, 121, 168], [112, 122, 168], [128, 139, 192], [128, 140, 192], [160, 174, 240],
  [160, 175, 240], [192, 208, 288], [192, 209, 288], [224, 243, 336], [224, 244, 336],
  [256, 278, 384], [256, 279, 384], [320, 348, 480], [320, 349, 480], [384, 417, 576],
  [384, 418, 576], [448, 487, 672], [448, 488, 672], [512, 557, 768], [512, 558, 768],
  [640, 696, 960], [640, 697, 960], [768, 835, 1152], [768, 836, 1152], [896, 975, 1344],
  [896, 976, 1344], [1024, 1114, 1536], [1024, 1115, 1536], [1152, 1253, 1728],
  [1152, 1254, 1728], [1280, 1393, 1920], [1280, 1394, 1920],
];

/** AC-3: constant frame size and 1536 samples a frame, so duration is file over
 *  frame. Channels are `acmod` plus the LFE bit. */
function ac3(file: Blob, head: Bytes): MediaFacts | null {
  const fscod = (head[4] >> 6) & 0x03;
  const frmsizecod = head[4] & 0x3f;
  const rate = AC3_RATES[fscod];
  const words = (AC3_FRAME_WORDS[frmsizecod] || [])[fscod];
  if (!rate || !words) return null;
  // The LFE bit follows up to three 2-bit mix levels that depend on the mode.
  const acmod = (head[6] >> 5) & 0x07;
  let bit = 3;
  if ((acmod & 0x01) && acmod !== 0x01) bit += 2;   // centre mix level
  if (acmod & 0x04) bit += 2;                       // surround mix level
  if (acmod === 0x02) bit += 2;                     // Dolby Surround mode
  const lfe = (head[6] >> (7 - bit)) & 0x01;
  const CHANNELS = [2, 1, 2, 3, 3, 4, 4, 5];
  const frameBytes = words * 2;
  return {
    container: 'AC-3',
    sampleRate: rate,
    channels: CHANNELS[acmod] + lfe,
    duration: (Math.floor(file.size / frameBytes) * 1536) / rate,
  };
}

/** DTS core sample rates, indexed by the header's four-bit sfreq. The gaps are
 *  reserved values, and a zero refuses the file. */
const DTS_RATES = [0, 8000, 16000, 32000, 0, 0, 11025, 22050, 44100, 0, 0, 12000, 24000, 48000, 0, 0];

/** DTS core, 16-bit big-endian only (the other sync orders are rare). Constant
 *  bitrate; a frame is 32 samples times the block count. */
function dts(file: Blob, head: Bytes): MediaFacts | null {
  if (!(head[0] === 0x7f && head[1] === 0xfe && head[2] === 0x80 && head[3] === 0x01)) return null;
  // Bit fields: frame type (1), deficit (5), CRC (1), blocks, frame size, then
  // the rate (4), which spills into the next byte.
  const bits = be32(head, 4);
  const nblks = (bits >>> 18) & 0x7f;
  const fsize = (bits >>> 4) & 0x3fff;
  const sfreq = (head[8] >> 2) & 0x0f;
  const rate = DTS_RATES[sfreq];
  if (!rate || nblks < 5 || fsize < 95) return null;
  const samples = 32 * (nblks + 1);
  return {
    container: 'DTS',
    sampleRate: rate,
    duration: (Math.floor(file.size / (fsize + 1)) * samples) / rate,
  };
}

// ---------------------------------------------------------------------------
// AMR
// ---------------------------------------------------------------------------

/** Frame bytes by mode, for narrowband and wideband. Index 15 is a no-data
 *  frame and the reserved ones in between are refused by their zero. */
const AMR_NB_BYTES = [13, 14, 16, 18, 20, 21, 27, 32, 6, 0, 0, 0, 0, 0, 0, 1];
const AMR_WB_BYTES = [18, 24, 33, 37, 41, 47, 51, 59, 61, 6, 0, 0, 0, 0, 1, 1];

/** AMR: walk every 20 ms frame (length by mode); no total is stated. */
async function amr(file: Blob, head: Bytes): Promise<MediaFacts | null> {
  const wide = ascii(head, 0, 9) === '#!AMR-WB\n';
  const table = wide ? AMR_WB_BYTES : AMR_NB_BYTES;
  let at = wide ? 9 : 6;
  if (!wide && ascii(head, 0, 6) !== '#!AMR\n') return null;
  let chunk = head;
  let base = 0;
  let frames = 0;
  while (frames < MAX_FRAMES) {
    if (at >= base + chunk.length) {
      base = at;
      chunk = await bytes(file, base, HEAD);
      if (!chunk.length) break;
    }
    // The mode is four bits of the frame's one header byte, and the table's
    // sizes count that byte - so the step is the size itself, and a mode-15
    // frame, which carries no speech at all, is the single byte.
    const mode = (chunk[at - base] >> 3) & 0x0f;
    const size = table[mode];
    if (!size) break;
    at += size;
    frames++;
  }
  if (!frames) return null;
  return {
    container: wide ? 'AMR-WB' : 'AMR',
    sampleRate: wide ? 16000 : 8000,
    channels: 1,
    duration: frames / 50,
  };
}

// ---------------------------------------------------------------------------
// MPEG (.ts, .m2ts, .mts, .mpg, .mpeg, .vob): no header, so search for start
// codes. Picture from the sequence header; duration from the first and last
// 90 kHz PTS.
// ---------------------------------------------------------------------------

/** A program stream opens with a pack header, or has one very near the front. */
const isMpegPs = (h: Bytes) => {
  const at = findCode(h, 0, 0xba);
  return at >= 0 && at < 4096;
};

/** The 188-byte packet a transport stream is made of. */
const TS_PACKET = 188;

/** The sequence header's start code, which carries the picture size. */
const SEQ_HEADER = 0xb3;

/** Ninety kilohertz: the clock every MPEG timestamp is counted in. */
const MPEG_CLOCK = 90000;

async function mpegStream(file: Blob, head: Bytes): Promise<MediaFacts | null> {
  const ts = head[0] === 0x47 && head[TS_PACKET] === 0x47;
  if (!ts && !isMpegPs(head)) return null;
  const out: MediaFacts = { container: ts ? 'MPEG-TS' : 'MPEG-PS' };
  // The sequence header can be a little way in - a transport stream opens with
  // its program tables - so the whole head read is searched rather than the
  // first few bytes of it.
  const seq = findCode(head, 0, SEQ_HEADER);
  if (seq >= 0 && seq + 7 <= head.length) {
    const w = (head[seq + 4] << 4) | (head[seq + 5] >> 4);
    const h = ((head[seq + 5] & 0x0f) << 8) | head[seq + 6];
    if (w > 0 && h > 0) { out.width = w; out.height = h; }
  }
  const first = firstStamp(head);
  const tail = await bytes(file, Math.max(0, file.size - TAIL), Math.min(TAIL, file.size));
  const last = lastStamp(tail);
  // A 33-bit counter wraps about every 26 hours, and a stream that crosses the
  // wrap gives a negative span. Refused rather than corrected: the correction
  // would be a guess about how many times it had gone round.
  if (first >= 0 && last > first) out.duration = (last - first) / MPEG_CLOCK;
  return out;
}

/** The offset of the next `00 00 01 xx` start code at or after `from`, or -1. */
function findCode(b: Bytes, from: number, code: number): number {
  for (let i = Math.max(0, from); i + 3 < b.length; i++) {
    if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 1 && b[i + 3] === code) return i;
  }
  return -1;
}

/** The next 00 00 01, which also matches the four-byte form. */
function findStart(b: Bytes, from: number): number {
  for (let i = Math.max(0, from); i + 3 < b.length; i++) {
    if (b[i] === 0 && b[i + 1] === 0 && b[i + 2] === 1) return i;
  }
  return -1;
}

/** A 33-bit timestamp over five bytes with marker bits. Multiplied, not shifted:
 *  `<< 30` goes negative. */
function stampAt(b: Bytes, i: number): number {
  if (i + 5 > b.length) return 0;
  return ((b[i] & 0x0e) * 0x20000000)
    + (b[i + 1] * 0x400000)
    + ((b[i + 2] & 0xfe) * 0x4000)
    + (b[i + 3] * 128)
    + (b[i + 4] >> 1);
}

/** The first timestamp, or -1: a program stream often starts at exactly 0. */
function firstStamp(b: Bytes): number {
  // A stamp occupies the fourteen bytes from `i`, so the last position worth
  // testing is fourteen from the end - and a window that stops one short of
  // that misses a stream whose final packet ends the file exactly.
  for (let i = 0; i + STAMP_SPAN <= b.length; i++) {
    const at = stampFrom(b, i);
    if (at >= 0) return at;
  }
  return -1;
}

/** How much of the window one timestamped packet header occupies. */
const STAMP_SPAN = 14;

/** The last timestamp in a window, scanning backwards. */
function lastStamp(b: Bytes): number {
  for (let i = b.length - STAMP_SPAN; i >= 0; i--) {
    const at = stampFrom(b, i);
    if (at >= 0) return at;
  }
  return -1;
}

/**
 * The PES presentation timestamp starting at `i`. Not the pack header's clock:
 * MPEG-1 and MPEG-2 lay it out differently.
 */
function stampFrom(b: Bytes, i: number): number {
  if (b[i] !== 0 || b[i + 1] !== 0 || b[i + 2] !== 1) return -1;
  const id = b[i + 3];
  // 0xC0-0xDF is an audio stream and 0xE0-0xEF a video one. Everything else is
  // a map, a directory or padding, and carries no presentation stamp.
  if (id < 0xc0 || id > 0xef) return -1;
  // Two flag bytes follow the six-byte packet header; the top two bits of the
  // second say whether a presentation stamp - and then a decoding one - follow.
  if ((b[i + 7] >> 6) === 0) return -1;
  return stampAt(b, i + 9);
}

// ---------------------------------------------------------------------------
// Bare H.264 and H.265 (.264, .h264, .avc, .265, .h265, .hevc): no timing, the
// picture size from the Exp-Golomb coded SPS.
// ---------------------------------------------------------------------------

function bitstream(head: Bytes, ext: string): MediaFacts | null {
  const hevc = ext === '265' || ext === 'h265' || ext === 'hevc';
  const size = hevc ? hevcSize(head) : avcSize(head);
  // Only with a parameter set read: any three bytes can look like a start code.
  return size ? { container: hevc ? 'HEVC' : 'H.264', width: size.w, height: size.h } : null;
}

/** Each NAL unit. The type is 5 bits in H.264, 6 in H.265 (two-byte header). */
function eachNal(b: Bytes, hevc: boolean, visit: (type: number, start: number) => boolean | void) {
  let at = findStart(b, 0);
  for (let n = 0; at >= 0 && n < MAX_CHUNKS; n++) {
    const start = at + 3;
    const type = hevc ? (b[start] >> 1) & 0x3f : b[start] & 0x1f;
    if (visit(type, start)) return;
    at = findStart(b, start);
  }
}

/** H.264's sequence parameter set, NAL type 7. */
function avcSize(b: Bytes): Size | null {
  let found: Size | null = null;
  eachNal(b, false, (type, start) => {
    if (type !== 7) return;
    const r = new Bits(unescapeNal(b, start + 1));
    const profile = r.u(8);
    r.u(8);                                   // constraint flags and reserved
    r.u(8);                                   // level_idc
    r.ue();                                   // seq_parameter_set_id
    // The high profiles insert the chroma format and the scaling lists ahead of
    // everything else, which is the one branch in this parser.
    if (HIGH_PROFILES.has(profile)) {
      const chroma = r.ue();
      if (chroma === 3) r.u(1);               // separate_colour_plane_flag
      r.ue();                                 // bit_depth_luma_minus8
      r.ue();                                 // bit_depth_chroma_minus8
      r.u(1);                                 // qpprime_y_zero_transform_bypass
      if (r.u(1)) skipScaling(r, chroma === 3 ? 12 : 8);
    }
    r.ue();                                   // log2_max_frame_num_minus4
    const order = r.ue();                     // pic_order_cnt_type
    if (order === 0) {
      r.ue();
    } else if (order === 1) {
      r.u(1);
      r.se(); r.se();
      const cycle = Math.min(r.ue(), 256);
      for (let i = 0; i < cycle && r.ok; i++) r.se();
    }
    r.ue();                                   // max_num_ref_frames
    r.u(1);                                   // gaps_in_frame_num_value_allowed
    const wMbs = r.ue() + 1;
    const hMapUnits = r.ue() + 1;
    const frameMbsOnly = r.u(1);
    if (!frameMbsOnly) r.u(1);                // mb_adaptive_frame_field_flag
    r.u(1);                                   // direct_8x8_inference_flag
    let w = wMbs * 16;
    let h = hMapUnits * (frameMbsOnly ? 1 : 2) * 16;
    // The cropping window, which is what makes 1080 out of the 1088 the
    // macroblock grid actually codes - and skipping it is a card eight pixels
    // too tall on every phone video ever taken.
    if (r.u(1)) {
      const left = r.ue(), right = r.ue(), top = r.ue(), bottom = r.ue();
      w -= (left + right) * 2;
      h -= (top + bottom) * 2 * (frameMbsOnly ? 1 : 2);
    }
    if (r.ok && w > 0 && h > 0) found = { w, h };
    return true;
  });
  return found;
}

/** The profiles that carry a chroma format and scaling lists. */
const HIGH_PROFILES = new Set([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135]);

/** H.265's sequence parameter set, NAL type 33. */
function hevcSize(b: Bytes): Size | null {
  let found: Size | null = null;
  eachNal(b, true, (type, start) => {
    if (type !== 33) return;
    const r = new Bits(unescapeNal(b, start + 2));
    r.u(4);                                   // sps_video_parameter_set_id
    const maxSubLayers = Math.min(r.u(3) + 1, 8);
    r.u(1);                                   // sps_temporal_id_nesting_flag
    profileTierLevel(r, maxSubLayers);
    r.ue();                                   // sps_seq_parameter_set_id
    const chroma = r.ue();
    if (chroma === 3) r.u(1);                 // separate_colour_plane_flag
    const w = r.ue();
    const h = r.ue();
    // Conformance cropping, counted in chroma units - two for the 4:2:0 that
    // everything shoots, one for the 4:4:4 that almost nothing does.
    let left = 0, right = 0, top = 0, bottom = 0;
    if (r.u(1)) { left = r.ue(); right = r.ue(); top = r.ue(); bottom = r.ue(); }
    const sx = chroma === 1 || chroma === 2 ? 2 : 1;
    const sy = chroma === 1 ? 2 : 1;
    const cw = w - (left + right) * sx;
    const ch = h - (top + bottom) * sy;
    if (r.ok && cw > 0 && ch > 0) found = { w: cw, h: ch };
    return true;
  });
  return found;
}

/** Skip profile_tier_level. With more than one sub-layer the flags are padded to
 *  eight entries; missing that garbles the size. */
function profileTierLevel(r: Bits, maxSubLayers: number) {
  r.u(8);                                     // profile space, tier, profile idc
  for (let i = 0; i < 4; i++) r.u(8);         // compatibility flags
  for (let i = 0; i < 6; i++) r.u(8);         // constraint flags and reserved
  r.u(8);                                     // general_level_idc
  const profilePresent: number[] = [];
  const levelPresent: number[] = [];
  for (let i = 0; i < maxSubLayers - 1; i++) {
    profilePresent.push(r.u(1));
    levelPresent.push(r.u(1));
  }
  if (maxSubLayers > 1) for (let i = maxSubLayers - 1; i < 8; i++) r.u(2);
  for (let i = 0; i < maxSubLayers - 1 && r.ok; i++) {
    if (profilePresent[i]) for (let n = 0; n < 11; n++) r.u(8);
    if (levelPresent[i]) r.u(8);
  }
}

/** Step over a scaling-list block, which the high profiles carry. */
function skipScaling(r: Bits, lists: number) {
  for (let i = 0; i < lists && r.ok; i++) {
    if (!r.u(1)) continue;
    const size = i < 6 ? 16 : 64;
    let next = 8, last = 8;
    for (let j = 0; j < size && r.ok; j++) {
      if (next) next = (last + r.se() + 256) % 256;
      last = next || last;
    }
  }
}

/** A NAL payload without the 03 inserted after two zeros. Half a kilobyte is
 *  plenty for a parameter set. */
function unescapeNal(b: Bytes, from: number): Bytes {
  const cap = Math.min(b.length, from + 512);
  const out = new Uint8Array(Math.max(0, cap - from));
  let n = 0;
  let zeros = 0;
  for (let i = from; i < cap; i++) {
    const byte = b[i];
    if (zeros >= 2 && byte === 3) { zeros = 0; continue; }
    out[n++] = byte;
    zeros = byte === 0 ? zeros + 1 : 0;
  }
  return out.subarray(0, n);
}

/** What a parameter set answers with, and all this module wants from one. */
type Size = { w: number, h: number };

/** A bit reader with Exp-Golomb. `ok` goes false past the end; check it before
 *  believing a number. */
class Bits {
  private b: Bytes;
  private at = 0;
  ok = true;

  constructor(b: Bytes) { this.b = b; }

  /** `n` bits, as an unsigned number. */
  u(n: number): number {
    let v = 0;
    for (let i = 0; i < n; i++) {
      const byte = this.at >> 3;
      if (byte >= this.b.length) { this.ok = false; return 0; }
      v = v * 2 + ((this.b[byte] >> (7 - (this.at & 7))) & 1);
      this.at++;
    }
    return v;
  }

  /** Unsigned Exp-Golomb: a run of zeros, a one, then that many more bits. */
  ue(): number {
    let zeros = 0;
    while (this.ok && this.u(1) === 0 && zeros < 32) zeros++;
    if (!this.ok || zeros >= 32) { this.ok = false; return 0; }
    return 2 ** zeros - 1 + this.u(zeros);
  }

  /** Signed Exp-Golomb: the unsigned value folded around zero. */
  se(): number {
    const v = this.ue();
    return v & 1 ? (v + 1) / 2 : -(v / 2);
  }
}
