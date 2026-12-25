// Hand-built model files, shared by tests/mesh-formats.test.js and
// tests/mesh-limits.test.js.

import { deflateSync } from 'node:zlib';

const enc = new TextEncoder();

export const f32 = n => { const b = new Uint8Array(4); new DataView(b.buffer).setFloat32(0, n, true); return [...b]; };

/** A 3DS chunk: a two-byte id, a four-byte length counting the header, then
 *  the body. A string part is written NUL-terminated. */
export function chunk(id, ...parts) {
  const body = parts.flatMap(p => (typeof p === 'string' ? [...enc.encode(p), 0] : p));
  const out = new Uint8Array(6 + body.length);
  const view = new DataView(out.buffer);
  view.setUint16(0, id, true);
  view.setUint32(2, out.length, true);
  out.set(body, 6);
  return [...out];
}

/** A STEP file. `put` returns the record number; `next()` is the number the
 *  next `put` will get, for a record that names itself. */
export function stepFile(write) {
  const lines = [];
  let n = 0;
  const put = record => { lines.push(`#${++n}=${record};`); return n; };
  write(put, () => n + 1);
  return `ISO-10303-21;\nHEADER;\nFILE_NAME('t','',(''),(''),'','','');\nENDSEC;\n`
    + `DATA;\n${lines.join('\n')}\nENDSEC;\nEND-ISO-10303-21;\n`;
}

/** IGES card images. Entity k gets pointer 2k + 1, also set on it. */
export function igesFile(entities) {
  const pad = (v, n = 8) => String(v).padStart(n);
  const start = 'a test file'.padEnd(72) + 'S' + pad(1, 7);
  const global = "1H,,1H;,4Htest,4Htest,,,32,38,6,308,15,4Htest,1.,2,2HMM,;".padEnd(72) + 'G' + pad(1, 7);

  const directory = [];
  const parameters = [];
  let deSeq = 1;
  let peSeq = 1;

  for (const e of entities) {
    const body = `${e.type},${e.params.join(',')};`;
    // Sixty-four columns a card, so a long parameter list spans several.
    const cards = body.match(/.{1,64}/g) || [''];
    const first = peSeq;
    for (const card of cards) {
      parameters.push(card.padEnd(64) + ' ' + pad(deSeq, 7) + 'P' + pad(peSeq, 7));
      peSeq++;
    }
    directory.push(
      [pad(e.type), pad(first), pad(0), pad(0), pad(0), pad(0), pad(e.transform || 0), pad(0), pad(0)]
        .join('') + 'D' + pad(deSeq, 7),
      [pad(e.type), pad(0), pad(e.colour || 0), pad(cards.length), pad(e.form || 0), pad(0), pad(0), ''.padEnd(8), pad(0)]
        .join('') + 'D' + pad(deSeq + 1, 7),
    );
    e.pointer = deSeq;
    deSeq += 2;
  }

  const terminate = ('S' + pad(1, 7) + 'G' + pad(1, 7) + 'D' + pad(directory.length, 7)
    + 'P' + pad(parameters.length, 7)).padEnd(72) + 'T' + pad(1, 7);
  return [start, global, ...directory, ...parameters, terminate].join('\n') + '\n';
}

/** Binary FBX is a tree of records. The first field is the *absolute* end
 *  offset, so a node can't be written until its position is known: build the
 *  tree as objects, then serialise in one pass. */
export const fbxNode = (name, props, kids = []) => ({ name, props, kids });

export function fbxBytes(node, start) {
  const nameBytes = enc.encode(node.name);
  const propBytes = node.props.reduce((n, p) => n + p.length, 0);
  let at = start + 13 + nameBytes.length + propBytes;
  const kids = [];
  for (const kid of node.kids) {
    const bytes = fbxBytes(kid, at);
    kids.push(bytes);
    at += bytes.length;
  }
  // A record with children ends with a null record; one without doesn't.
  const end = at + (node.kids.length ? 13 : 0);

  const out = new Uint8Array(end - start);
  const view = new DataView(out.buffer);
  view.setUint32(0, end, true);
  view.setUint32(4, node.props.length, true);
  view.setUint32(8, propBytes, true);
  out[12] = nameBytes.length;
  out.set(nameBytes, 13);
  let cursor = 13 + nameBytes.length;
  for (const p of node.props) { out.set(p, cursor); cursor += p.length; }
  for (const k of kids) { out.set(k, cursor); cursor += k.length; }
  return out;
}

export const fbxLong = v => { const b = new Uint8Array(9); b[0] = 0x4c; new DataView(b.buffer).setBigInt64(1, BigInt(v), true); return b; };

/** A typed array property, zlib-deflated when `packed` - what a real FBX
 *  does for anything but the smallest arrays. */
export function fbxArray(code, values, packed = true) {
  const width = code === 'd' ? 8 : 4;
  const plain = new Uint8Array(values.length * width);
  const pv = new DataView(plain.buffer);
  values.forEach((v, i) => (code === 'd' ? pv.setFloat64(i * width, v, true) : pv.setInt32(i * width, v, true)));
  const payload = packed ? new Uint8Array(deflateSync(Buffer.from(plain))) : plain;
  const b = new Uint8Array(13 + payload.length);
  b[0] = code.charCodeAt(0);
  const bv = new DataView(b.buffer);
  bv.setUint32(1, values.length, true);
  bv.setUint32(5, packed ? 1 : 0, true);
  bv.setUint32(9, payload.length, true);
  b.set(payload, 13);
  return b;
}
