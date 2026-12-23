// Still WebPs put together into one that moves. A canvas writes only stills, and
// a WebP animation is those same bytes with a box and a time around each, so
// nothing is encoded here. Pure: bytes in, bytes out.

/** One picture: a still WebP, its place on the whole, and its milliseconds. `x` and `y` are even, the format's rule. */
export type WebpFrame = { webp: Uint8Array, x: number, y: number, w: number, h: number, ms: number };

/** The animation, over and over, each frame in place of the one before. */
export function animatedWebp(frames: readonly WebpFrame[], w: number, h: number): Uint8Array<ArrayBuffer> {
  const loop = chunk('ANIM', [new Uint8Array(6)]);
  const all = [chunk('VP8X', [Uint8Array.of(0x12, 0, 0, 0), u24(w - 1), u24(h - 1)]), loop, ...frames.map(f => chunk('ANMF', [
    // 3: not laid over the last one, and cleared away afterwards.
    u24(f.x / 2), u24(f.y / 2), u24(f.w - 1), u24(f.h - 1), u24(Math.min(f.ms, 0xffffff)), Uint8Array.of(3), picture(f.webp),
  ]))];
  return chunk('RIFF', [ascii('WEBP'), ...all]);
}

/** A still's own picture chunks, its alpha among them, without the header that says how large it is. */
function picture(webp: Uint8Array): Uint8Array {
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
  const parts: Uint8Array[] = [];
  for (let p = 12; p + 8 <= webp.length;) {
    const end = p + 8 + view.getUint32(p + 4, true);
    if (/^(ALPH|VP8 |VP8L)$/.test(String.fromCharCode(...webp.subarray(p, p + 4)))) parts.push(webp.subarray(p, end + (end & 1)));
    p = end + (end & 1);
  }
  if (!parts.length) throw new Error('not a WebP picture');
  return join(parts);
}

const ascii = (text: string) => Uint8Array.from(text, c => c.charCodeAt(0));
const u24 = (n: number) => Uint8Array.of(n & 255, (n >> 8) & 255, (n >> 16) & 255);

function join(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** A name, a length, and the bytes, to an even length. */
function chunk(name: string, parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const body = join(parts), size = new Uint8Array(4);
  new DataView(size.buffer).setUint32(0, body.length, true);
  return join([ascii(name), size, body, new Uint8Array(body.length & 1)]);
}
