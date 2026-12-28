// Opus re-encode via WebCodecs + hand-written Ogg container (~90 lines of
// page headers, lacing, CRC). No ffmpeg needed for sound — decodeAudioData
// handles all input formats. Video still uses ffmpeg (media.ts) because
// demuxing MP4 is a much larger problem than muxing Ogg.

import { toBase64 } from '../bytes.ts';
import { audioTags, type TagPair } from '../import/artwork.ts';

/** One encoded frame, and the encoder's own idea of how long it is (in µs). */
type Packet = { bytes: Uint8Array, duration: number | null };

/** What toOpus() hands back when the swap is worth making. */
export type OpusResult = { blob: Blob };

/** What may be asked of a re-encode; every field has a default. */
export type OpusOptions = {
  kbps?: number,
  cover?: Blob | null,
  coverW?: number,
  coverH?: number,
  tags?: TagPair[] | null,
  /** Keep the result whatever its size: a recording is re-encoded for its length. */
  always?: boolean,
};

/** Opus's own rate. Everything is resampled to it on the way in. */
const RATE = 48000;

/** 20 ms, which is what libopus wants and what WebCodecs emits by default. */
const FRAME = 960;

/** Packets to a page: a second of audio, which keeps pages around 12 KB. */
const PER_PAGE = 50;

/** How many frames may be in flight before the loop waits for the encoder. */
const QUEUE = 24;

/** The bitrate. Transparent enough for a board and under a third of a 320k MP3. */
export const OPUS_KBPS = 96;

/**
 * How much smaller the result has to be to be worth keeping. The same rule the
 * pictures follow, and the reason an already-small MP3 is left exactly alone.
 */
const WORTH_IT = 0.1;

// The largest file tried. Decoding is 32-bit float at 48 kHz, about a gigabyte
// per hour of stereo.
const MAX_INPUT = 300 * 1024 * 1024;

// The longest sound decoded, in seconds: compressed size says little about
// length. An hour of stereo at 48 kHz in float is 1.4 GB.
const MAX_SECONDS = 60 * 60;

/** How long the length probe may take before it is taken as "cannot say". */
const PROBE_MS = 10_000;

/** Whether this browser can do any of it, checked before anything is promised. */
export const opusAvailable = () =>
  typeof AudioEncoder === 'function' &&
  typeof AudioData === 'function' &&
  typeof OfflineAudioContext === 'function';

// A smaller version of this sound, or null to keep what there is (undecodable,
// no audio, or not smaller). `cover` is embedded as the front cover.
export async function toOpus(
  blob: Blob | null | undefined,
  { kbps = OPUS_KBPS, cover = null, coverW = 0, coverH = 0, tags = null, always = false }: OpusOptions = {},
): Promise<OpusResult | null> {
  if (!opusAvailable() || !blob || !blob.size || blob.size > MAX_INPUT) return null;

  // Read the tags before the bytes are decoded, so that a file that turns out
  // to be undecodable costs one header read rather than a decode.
  const pairs = tags || await audioTags(blob).catch(() => []);

  // The length before the decode, since the decode is what holds it all.
  const length = await probeSeconds(blob);
  if (length !== null && length > MAX_SECONDS) return null;

  let buf;
  try {
    // Decoding in a 48 kHz context is the resample.
    buf = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(await blob.arrayBuffer());
  } catch {
    return null;
  }
  if (!buf?.length || !buf.numberOfChannels) return null;

  // Mapping family 0 covers mono and stereo; wider mixes keep the front pair.
  const channels = Math.min(2, buf.numberOfChannels);
  const config = { codec: 'opus', sampleRate: RATE, numberOfChannels: channels, bitrate: kbps * 1000 };
  const ok = await AudioEncoder.isConfigSupported(config).catch(() => null);
  if (!ok?.supported) return null;

  const encoded = await encode(buf, channels, config);
  if (!encoded?.packets.length) return null;

  const ogg = writeOgg({
    ...encoded,
    channels,
    samples: buf.length,
    comments: pairs,
    picture: cover ? await pictureBlock(cover, coverW, coverH) : null,
  });

  const out = new Blob([ogg], { type: 'audio/ogg' });
  if (!always && out.size >= blob.size * (1 - WORTH_IT)) return null;
  return { blob: out };
}

// Length from the browser's demuxer, which reads only the header. Null when it
// cannot say, and the decode goes ahead.
async function probeSeconds(blob: Blob): Promise<number | null> {
  if (typeof document === 'undefined') return null;
  const el = document.createElement('audio');
  el.preload = 'metadata';
  const url = URL.createObjectURL(blob);
  try {
    return await new Promise<number | null>(resolve => {
      const timer = setTimeout(() => resolve(null), PROBE_MS);
      el.addEventListener('loadedmetadata', () => {
        clearTimeout(timer);
        resolve(Number.isFinite(el.duration) ? el.duration : null);
      }, { once: true });
      el.addEventListener('error', () => { clearTimeout(timer); resolve(null); }, { once: true });
      el.src = url;
    });
  } finally {
    // Detached from the blob so the element lets go of its decoder at once.
    el.removeAttribute('src');
    el.load();
    URL.revokeObjectURL(url);
  }
}

// --- Encoding ---

// Every encoded packet, with the head describing them. The loop waits on the
// encoder, or the whole decoded track is queued a second time.
async function encode(buf: AudioBuffer, channels: number, config: AudioEncoderConfig) {
  const packets: Packet[] = [];
  let head: Uint8Array | null = null;
  let failed: unknown = null;

  const encoder = new AudioEncoder({
    output: (chunk, meta) => {
      // Chrome describes the stream on the first chunk, with the exact OpusHead: the
      // encoder's own pre-skip and gain.
      const desc = meta?.decoderConfig?.description;
      if (!head && desc) head = new Uint8Array(ArrayBuffer.isView(desc) ? desc.buffer.slice(desc.byteOffset, desc.byteOffset + desc.byteLength) : desc);
      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      packets.push({ bytes, duration: chunk.duration });
    },
    error: err => { failed = err; },
  });

  try {
    encoder.configure(config);
    const planes: Float32Array[] = [];
    for (let c = 0; c < channels; c++) planes.push(buf.getChannelData(c));

    for (let at = 0; at < buf.length && !failed; at += FRAME) {
      const n = Math.min(FRAME, buf.length - at);
      // f32-planar wants the channels end to end in one buffer, which is what
      // an AudioBuffer already holds - just in separate arrays.
      const data = new Float32Array(channels * n);
      for (let c = 0; c < channels; c++) data.set(planes[c].subarray(at, at + n), c * n);
      const frame = new AudioData({
        format: 'f32-planar',
        sampleRate: RATE,
        numberOfFrames: n,
        numberOfChannels: channels,
        timestamp: Math.round((at / RATE) * 1e6),
        data,
      });
      encoder.encode(frame);
      frame.close();
      if (encoder.encodeQueueSize > QUEUE) {
        await new Promise(done => encoder.addEventListener('dequeue', done, { once: true }));
      }
    }
    await encoder.flush();
  } catch (err) {
    failed = failed || err;
  } finally {
    try { encoder.close(); } catch { /* already closed by the error path */ }
  }

  if (failed) return null;
  return { packets, head };
}

// --- Ogg ---

// Ogg's CRC: the CCITT polynomial with no reflection or final inversion, so the
// usual CRC32 cannot be used.
const CRC = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let bit = 0; bit < 8; bit++) r = (r & 0x80000000) ? ((r << 1) ^ 0x04c11db7) : (r << 1);
    table[i] = r >>> 0;
  }
  return table;
})();

// From here down is pure and exported for tests (tests/opus.test.js).
export function crc32(b: Uint8Array): number {
  let c = 0;
  for (let i = 0; i < b.length; i++) c = ((c << 8) ^ CRC[((c >>> 24) ^ b[i]) & 0xff]) >>> 0;
  return c >>> 0;
}

// A constant serial number (one stream needs no distinguishing), so output is a
// pure function of input: optimize.ts addresses files by the hash of their bytes.
const SERIAL = 0x6d627264;                      // 'mbrd'

// The whole file: identification page, comment header, audio. Granule is the
// count of 48 kHz samples decodable by the end of a page, pre-skip included. The
// last is clamped to the source's length, trimming encoder padding.
function writeOgg({ packets, head, channels, samples, comments, picture }: {
  packets: Packet[],
  head: Uint8Array | null,
  channels: number,
  samples: number,
  comments: TagPair[],
  picture: string | null,
}) {
  const id = usableHead(head, channels) || opusHead(channels);
  const preSkip = id[10] | (id[11] << 8);
  const ogg = pager();

  // The identification header is alone on the first page, which is what marks
  // the beginning of the stream. Neither header carries audio, so both end on a
  // granule of zero.
  ogg.packet(id, 0);
  ogg.page();
  // The comment header often exceeds a page (cover art); pager() spills it over.
  ogg.packet(opusTags(comments, picture), 0);
  ogg.page();

  const end = preSkip + samples;
  let done = 0;
  for (let i = 0; i < packets.length; i++) {
    // The encoder's duration, or the frame size if it gives zero.
    done += Math.round((packets[i].duration || 0) * RATE / 1e6) || FRAME;
    ogg.packet(packets[i].bytes, Math.min(preSkip + done, end));
    if ((i + 1) % PER_PAGE === 0 && i + 1 < packets.length) ogg.page();
  }
  ogg.page(true);
  return ogg.done();
}

/** A granule of -1: this page finished no packet, so it dates nothing. */
const NO_GRANULE = -1;

// The page writer. A packet is a run of 255s ended by a value below 255, so a
// multiple of 255 needs a trailing zero. A table holds 255 entries, so a longer
// packet continues on a flagged page, with granule -1 if nothing completed.
export function pager() {
  const pages: Uint8Array[] = [];
  let laces: number[] = [];
  let body: Uint8Array[] = [];
  let bodyLen = 0;
  let granule = NO_GRANULE;
  let seq = 0;
  let first = true;
  let continued = false;
  let inPacket = false;

  const write = (flags: number, gran: number) => {
    const buf = new Uint8Array(27 + laces.length + bodyLen);
    const dv = new DataView(buf.buffer);
    buf[0] = 0x4f; buf[1] = 0x67; buf[2] = 0x67; buf[3] = 0x53;   // 'OggS'
    buf[4] = 0;                                                   // stream version
    buf[5] = flags;
    // A 64-bit granule, written as two halves.
    if (gran === NO_GRANULE) { dv.setUint32(6, 0xffffffff, true); dv.setUint32(10, 0xffffffff, true); }
    else { dv.setUint32(6, gran >>> 0, true); dv.setUint32(10, Math.floor(gran / 2 ** 32), true); }
    dv.setUint32(14, SERIAL, true);
    dv.setUint32(18, seq++, true);
    dv.setUint32(22, 0, true);                                    // checksummed as zero
    buf[26] = laces.length;
    buf.set(laces, 27);
    let at = 27 + laces.length;
    for (const piece of body) { buf.set(piece, at); at += piece.length; }
    dv.setUint32(22, crc32(buf), true);
    pages.push(buf);
  };

  /** Close the page being built, if there is one. */
  const page = (eos = false) => {
    if (!laces.length) return;
    write((continued ? 1 : 0) | (first ? 2 : 0) | (eos ? 4 : 0), granule);
    first = false;
    // Whatever comes next is a continuation exactly when this page ended in the
    // middle of a packet.
    continued = inPacket;
    laces = []; body = []; bodyLen = 0; granule = NO_GRANULE;
  };

  return {
    page,
    packet(bytes: Uint8Array, gran: number) {
      inPacket = true;
      let off = 0;
      for (;;) {
        const n = Math.min(255, bytes.length - off);
        laces.push(n);
        if (n) { body.push(bytes.subarray(off, off + n)); bodyLen += n; }
        off += n;
        if (n < 255) break;                    // a short lace is what ends a packet
        if (laces.length === 255) page();      // out of table: spill to the next
      }
      inPacket = false;
      granule = gran;
      if (laces.length === 255) page();
    },
    done() {
      const total = pages.reduce((n, p) => n + p.length, 0);
      const out = new Uint8Array(total);
      let at = 0;
      for (const p of pages) { out.set(p, at); at += p.length; }
      return out;
    },
  };
}

/** The encoder's own header, if it gave one and it is the shape it should be. */
export function usableHead(head: Uint8Array | null, channels: number): Uint8Array | null {
  if (!head || head.length < 19) return null;
  if (String.fromCharCode(...head.subarray(0, 8)) !== 'OpusHead') return null;
  if (head[9] !== channels) return null;
  return head;
}

// A header written from scratch. 312 samples is libopus's lookahead at 48 kHz.
export function opusHead(channels: number) {
  const b = new Uint8Array(19);
  b.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64], 0);     // 'OpusHead'
  b[8] = 1;                                                       // version
  b[9] = channels;
  b[10] = 312 & 0xff;
  b[11] = 312 >> 8;
  new DataView(b.buffer).setUint32(12, RATE, true);               // the original rate
  // Output gain (16..17) stays 0, and mapping family (18) stays 0 for stereo.
  return b;
}

// The comment header: a vendor string, then `KEY=value` strings. Cover art goes
// as METADATA_BLOCK_PICTURE, a base64 FLAC picture block.
export function opusTags(comments: TagPair[] | null, picture: string | null) {
  const enc = new TextEncoder();
  const vendor = enc.encode('mbrd');
  const list = (comments || []).map(([k, v]) => enc.encode(`${k}=${v}`));
  if (picture) list.push(enc.encode('METADATA_BLOCK_PICTURE=' + picture));

  const size = 8 + 4 + vendor.length + 4 + list.reduce((n, c) => n + 4 + c.length, 0);
  const b = new Uint8Array(size);
  const dv = new DataView(b.buffer);
  b.set(enc.encode('OpusTags'), 0);
  let at = 8;
  dv.setUint32(at, vendor.length, true); at += 4;
  b.set(vendor, at); at += vendor.length;
  dv.setUint32(at, list.length, true); at += 4;
  for (const c of list) {
    dv.setUint32(at, c.length, true); at += 4;
    b.set(c, at); at += c.length;
  }
  return b;
}

// A picture as a base64 FLAC METADATA_BLOCK_PICTURE. Big-endian, unlike the
// comment block around it. Dimensions are read from the picture, because some
// players lay out from them.
async function pictureBlock(file: Blob, width = 0, height = 0): Promise<string | null> {
  let data;
  try {
    data = new Uint8Array(await file.arrayBuffer());
  } catch {
    return null;
  }
  if (!data.length) return null;

  // The caller (carried()) often already decoded this cover to shrink it and
  // passes its dimensions; only decode when they are not in hand.
  if (!(width > 0 && height > 0)) {
    width = 0; height = 0;
    try {
      const bmp = await createImageBitmap(file);
      width = bmp.width; height = bmp.height;
      bmp.close?.();
    } catch { /* undrawable: the numbers stay 0, which is allowed */ }
  }

  const mime = new TextEncoder().encode(file.type || 'image/jpeg');
  const b = new Uint8Array(32 + mime.length + data.length);
  const dv = new DataView(b.buffer);
  let at = 0;
  dv.setUint32(at, 3); at += 4;                       // picture type 3: front cover
  dv.setUint32(at, mime.length); at += 4;
  b.set(mime, at); at += mime.length;
  dv.setUint32(at, 0); at += 4;                       // description: none
  dv.setUint32(at, width); at += 4;
  dv.setUint32(at, height); at += 4;
  dv.setUint32(at, 24); at += 4;                      // bits per pixel
  dv.setUint32(at, 0); at += 4;                       // indexed colours: none
  dv.setUint32(at, data.length); at += 4;
  b.set(data, at);
  return toBase64(b);
}
