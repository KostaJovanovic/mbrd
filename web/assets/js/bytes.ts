// Byte readers for the binary parsers. Callers bounds-check; only ascii() checks
// too, since a short tag would compare the same.

/** Backed by an ArrayBuffer, which a Blob part has to be. */
export type Bytes = Uint8Array<ArrayBuffer>;

/** Files made from bytes here. Any other may be a reference to the disk, which
 *  cannot be read once the file has gone; a File does not say which it is. */
const inMemory = new WeakSet<Blob>();
export const fromMemory = (file: File): File => { inMemory.add(file); return file; };
export const isInMemory = (file: Blob) => inMemory.has(file);

/** `length` bytes of a file from `start`, through slice() so the rest is never
 *  read; empty when the range is. */
export async function bytes(file: Blob, start: number, length: number): Promise<Bytes> {
  if (start < 0 || length <= 0 || start >= file.size) return new Uint8Array(0);
  return new Uint8Array(await file.slice(start, start + length).arrayBuffer());
}

export const le16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
/** Unsigned: the top byte is multiplied in rather than shifted into the sign bit. */
export const le32 = (b: Uint8Array, i: number) =>
  (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16)) + b[i + 3] * 0x1000000;
export const be16 = (b: Uint8Array, i: number) => (b[i] << 8) | b[i + 1];
export const be24 = (b: Uint8Array, i: number) => (b[i] << 16) | (b[i + 1] << 8) | b[i + 2];
export const be32 = (b: Uint8Array, i: number) =>
  ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;

/** ID3's synchsafe integer: 7 bits a byte, so no 0xFF looks like a frame header. */
export const syncsafe = (b: Uint8Array, i: number) =>
  (b[i] << 21) | (b[i + 1] << 14) | (b[i + 2] << 7) | b[i + 3];

/** `n` bytes from `i` as characters, or '' when they would run past the end. */
export const ascii = (b: Uint8Array, i: number, n = 4) =>
  i + n <= b.length ? String.fromCharCode(...b.subarray(i, i + n)) : '';

export const latin1 = (b: Uint8Array) => new TextDecoder('latin1').decode(b);

export function toBase64(b: Uint8Array): string {
  let s = '';
  // In runs: a spread argument list has a length limit.
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Throws, as atob() does, for text that is not base64. */
export function fromBase64(text: string): Bytes {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, i) => {
  let c = i;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

/** CRC-32 as ZIP and PNG carry it. `before` is the answer for the bytes ahead of these. */
export function crc32(b: Uint8Array, before = 0): number {
  let c = before ^ 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
