// A GIF taken apart into whole frames, for cutting each one out
// (ui/wallpaper-cut.ts). By hand because ImageDecoder is missing in Safari and
// at a plain-http address. Bounds-checked: a file cut short gives the frames it
// has, and one that is not a GIF, or too big for a canvas, throws.

export type GifFrame = {
  x: number, y: number, w: number, h: number,
  /** Milliseconds on screen. */
  ms: number,
  /** What becomes of it afterwards: 2 clears its box, 3 puts back what was under it. */
  disposal: number,
  /** The palette index that is see-through, or -1. */
  clear: number,
  interlaced: boolean,
  palette: Uint8Array,
  minCode: number,
  /** Where its data blocks start. */
  at: number,
};
export type Gif = { w: number, h: number, frames: GifFrame[], bytes: Uint8Array };

/** The most a canvas can be on a side, and in all, in the browsers this runs in. */
const MAX_EDGE = 16_384, MAX_AREA = 67_108_864;

/** The frames a GIF has, none decoded yet. */
export function readGif(bytes: Uint8Array): Gif {
  if (bytes.length < 13 || String.fromCharCode(...bytes.subarray(0, 4)) !== 'GIF8') throw new Error('not a GIF');
  const u16 = (o: number) => bytes[o] | (bytes[o + 1] << 8);
  const w = u16(6), h = u16(8);
  if (!w || !h || w > MAX_EDGE || h > MAX_EDGE || w * h > MAX_AREA) throw new Error('a GIF of no usable size');
  const frames: GifFrame[] = [];
  const colours = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);
  let p = 13;
  const shared = bytes.subarray(p, p += colours(bytes[10]));
  let ms = 100, disposal = 0, clear = -1;
  while (p < bytes.length) {
    const kind = bytes[p++];
    if (kind === 0x21) {
      if (bytes[p] === 0xf9 && p + 6 < bytes.length) {
        const flags = bytes[p + 2], wait = u16(p + 3);
        disposal = (flags >> 2) & 7;
        // Browsers show anything of 10ms or less for 100.
        ms = wait > 1 ? wait * 10 : 100;
        clear = flags & 1 ? bytes[p + 5] : -1;
      }
      p = skipBlocks(bytes, p + 1);
    } else if (kind === 0x2c && p + 10 <= bytes.length) {
      const flags = bytes[p + 8];
      const own = colours(flags);
      const at = p + 9 + own;
      const box = { x: u16(p), y: u16(p + 2), w: u16(p + 4), h: u16(p + 6) };
      const minCode = bytes[at] ?? 0;
      if (box.x + box.w > w || box.y + box.h > h || minCode < 2 || minCode > 8) break;
      const end = skipBlocks(bytes, at + 1);
      // Ran out before its end: what came before still plays.
      if (end > bytes.length) break;
      frames.push({ ...box, ms, disposal, clear, interlaced: !!(flags & 0x40), palette: own ? bytes.subarray(p + 9, at) : shared, minCode, at: at + 1 });
      ms = 100; disposal = 0; clear = -1;
      p = end;
    } else break;
  }
  return { w, h, frames, bytes };
}

/** Past a run of data blocks and the empty one that ends it; past the end of the file when it never ends. */
function skipBlocks(bytes: Uint8Array, p: number): number {
  while (p < bytes.length) {
    const size = bytes[p++];
    if (!size) return p;
    p += size;
  }
  return bytes.length + 1;
}

/** Each frame as the whole picture then on screen, in RGBA. The same array every time: copy it to keep it. */
export function* gifPictures({ w, h, frames, bytes }: Gif): Generator<Uint8ClampedArray<ArrayBuffer>> {
  const page = new Uint8ClampedArray(w * h * 4);
  for (const f of frames) {
    const under = f.disposal === 3 ? page.slice() : null;
    const dots = unpack(bytes, f);
    for (let row = 0, i = 0; row < f.h; row++) {
      const y = f.y + (f.interlaced ? interlacedRow(row, f.h) : row);
      for (let x = 0; x < f.w; x++, i++) {
        const dot = dots[i], c = dot * 3;
        if (dot === f.clear || c + 2 >= f.palette.length) continue;
        const o = (y * w + f.x + x) * 4;
        page[o] = f.palette[c]; page[o + 1] = f.palette[c + 1]; page[o + 2] = f.palette[c + 2]; page[o + 3] = 255;
      }
    }
    yield page;
    if (under) page.set(under);
    else if (f.disposal === 2) for (let y = f.y; y < f.y + f.h; y++) page.fill(0, (y * w + f.x) * 4, (y * w + f.x + f.w) * 4);
  }
}

/** Rows come every 8th from 0, every 8th from 4, every 4th from 2, then every 2nd from 1. */
function interlacedRow(row: number, h: number): number {
  for (const [from, step] of [[0, 8], [4, 8], [2, 4], [1, 2]]) {
    const n = Math.max(0, Math.ceil((h - from) / step));
    if (row < n) return from + row * step;
    row -= n;
  }
  return h - 1;
}

/** One frame's palette indexes out of its LZW. What broken data does not fill stays the see-through index. */
function unpack(bytes: Uint8Array, f: GifFrame): Uint8Array {
  const out = new Uint8Array(f.w * f.h).fill(Math.max(0, f.clear));
  const reset = 1 << f.minCode, stop = reset + 1;
  // Each code is the one before it and one more dot.
  const before = new Int16Array(4096), last = new Uint8Array(4096), stack = new Uint8Array(4097);
  for (let i = 0; i < reset; i++) last[i] = i;
  let next = stop + 1, size = f.minCode + 1, previous = -1, first = 0;
  let n = 0, bits = 0, held = 0, p = f.at, left = bytes[p++];
  while (n < out.length) {
    while (held < size) {
      if (!left) return out;
      bits |= bytes[p++] << held;
      held += 8;
      if (!--left) left = bytes[p++];
    }
    const code = bits & ((1 << size) - 1);
    bits >>>= size;
    held -= size;
    if (code === reset) { next = stop + 1; size = f.minCode + 1; previous = -1; continue; }
    if (code === stop || code > next || (code === next && previous < 0)) return out;
    let depth = 0, at = code;
    if (code === next) { stack[depth++] = first; at = previous; }
    while (at > stop) { stack[depth++] = last[at]; at = before[at]; }
    first = last[at];
    stack[depth++] = first;
    while (depth && n < out.length) out[n++] = stack[--depth];
    if (previous >= 0 && next < 4096) {
      before[next] = previous;
      last[next++] = first;
      if (next === 1 << size && size < 12) size++;
    }
    previous = code;
  }
  return out;
}
