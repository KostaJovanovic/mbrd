// How a stored value becomes a file, and back. Pure, no filesystem and no
// `app`, so the root tests run it; `.mts` so Node need not guess the module kind.
//
// One file per key: a JSON envelope, a newline, then the bytes of every Blob the
// value held. A Blob is `{}` after JSON.stringify, so the JSON keeps an offset.
//
//     {"v":1,"value":{"blob":{"__bytes":1,"at":0,"len":8241,"mime":"image/png"}}}\n
//     <8241 bytes>
//
// Uint8Array and no Buffer: mobile/bridge bundles this into a WebView page.

/**
 * What crosses the bridge in place of a Blob.
 *
 * The same shape platform/electron.ts builds and reads, written twice because
 * the two live in packages with different tsconfigs - see the note over
 * `Bridge` there. `mime` travels because storage/assets.ts renders an asset by
 * its blob's own type: a Blob that came back as application/octet-stream turns
 * every picture on a restored board into a download prompt.
 */
export interface Bytes {
  __bytes: true;
  data: ArrayBuffer;
  mime?: string;
}

// SAFETY: as isPlaced() below - the truthy-object guard is first, so the
// property read is off an object, and the tag is compared rather than trusted.
const isBytes = (v: unknown): v is Bytes =>
  !!v && typeof v === 'object' && (v as Bytes).__bytes === true;

const ENVELOPE_VERSION = 1;

/** A Blob's bytes, lifted out of the JSON and described by where they landed. */
interface Placed {
  __bytes: 1;
  at: number;
  len: number;
  mime?: string;
}

// SAFETY: the three tests on these two lines are the check. The truthy-object
// guard comes first, so every property read below is off an object, and each
// field is compared rather than trusted - a value that is not a placement
// compares false rather than throwing.
const isPlaced = (v: unknown): v is Placed =>
  !!v && typeof v === 'object' && (v as Placed).__bytes === 1
  && typeof (v as Placed).at === 'number' && typeof (v as Placed).len === 'number';

const isPlain = (v: unknown): v is Record<string, unknown> => {
  if (!v || typeof v !== 'object') return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

/** Pull every Bytes out of the value, replacing each with its placement. */
export function encode(value: unknown): Uint8Array {
  const parts: Uint8Array[] = [];
  let at = 0;
  const walk = (v: unknown): unknown => {
    if (isBytes(v)) {
      const buf = new Uint8Array(v.data);
      const placed: Placed = { __bytes: 1, at, len: buf.length };
      if (v.mime) placed.mime = v.mime;
      parts.push(buf);
      at += buf.length;
      return placed;
    }
    if (Array.isArray(v)) return v.map(walk);
    // Only a literal is walked. A Date or a Map rebuilt field by field would
    // come back as something else; nothing in this store holds one, and the
    // check is what keeps that true rather than assumed.
    if (isPlain(v)) {
      const out: Record<string, unknown> = {};
      for (const [key, inner] of Object.entries(v)) out[key] = walk(inner);
      return out;
    }
    return v;
  };
  const envelope = new TextEncoder().encode(
    JSON.stringify({ v: ENVELOPE_VERSION, value: walk(value) ?? null }) + '\n');
  const out = new Uint8Array(envelope.length + at);
  out.set(envelope);
  let offset = envelope.length;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

/** Put them back. Every slice is checked against the file's real length. */
export function decode(raw: Uint8Array): unknown {
  const split = raw.indexOf(0x0a);
  if (split < 0) throw new Error('no envelope');
  const head = JSON.parse(new TextDecoder().decode(raw.subarray(0, split)));
  if (!head || head.v !== ENVELOPE_VERSION) throw new Error('unknown store format');
  const body = raw.subarray(split + 1);

  const walk = (v: unknown): unknown => {
    if (isPlaced(v)) {
      // Bounds-checked, because this file was written by some build of this app
      // and may have been truncated by the crash it exists to recover from. A
      // slice past the end is silently short in Node, which would hand the
      // renderer a Blob of the wrong size rather than an error.
      if (v.at < 0 || v.len < 0 || v.at + v.len > body.length) {
        throw new Error(`bytes at ${v.at}+${v.len} are past the end of a ${body.length}-byte value`);
      }
      // A copy rather than a view: a Buffer is a window onto a pooled allocation,
      // and handing `.buffer` across the bridge would hand over whatever else
      // Node happened to have in that pool. `new ArrayBuffer` + set rather than
      // `.slice`, because TypeScript types `.buffer` as possibly shared.
      const slice = body.subarray(v.at, v.at + v.len);
      const data = new ArrayBuffer(slice.byteLength);
      new Uint8Array(data).set(slice);
      const out: Bytes = { __bytes: true, data };
      if (v.mime) out.mime = v.mime;
      return out;
    }
    if (Array.isArray(v)) return v.map(walk);
    if (isPlain(v)) {
      const out: Record<string, unknown> = {};
      for (const [key, inner] of Object.entries(v)) out[key] = walk(inner);
      return out;
    }
    return v;
  };
  return walk(head.value);
}

