// The mesh readers besides STL, OBJ and glTF: geometry and placement as the file
// says, and MeshError on a broken file. Fixtures are built to the byte here,
// not with the project's own ZIP code, which would check nothing.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync, deflateSync } from 'node:zlib';

import {
  parseMesh, meshKind, defaultUpAxis, upAxisIsGuessed, MeshError,
} from '../web/assets/js/mesh.ts';
import { inflateRaw, inflateZlib, readZip } from '../web/assets/js/mesh/zip.ts';
import { isOversize } from '../web/assets/js/consent.ts';
import { scanXML, parseXML, find, findAll } from '../web/assets/js/mesh/xml.ts';
import {
  cross, cylinderSurface, frame, gridFacets, length, planeSurface, sphereSurface, sub, torusSurface,
} from '../web/assets/js/mesh/brep.ts';
import { le16 as u16 } from './helpers.js';
import {
  chunk, f32, stepFile, igesFile, fbxNode, fbxBytes, fbxLong, fbxArray,
} from './mesh-builder.js';

const enc = new TextEncoder();
const buf = s => enc.encode(s).buffer;
const near = (a, b, msg, eps = 1e-4) => assert.ok(Math.abs(a - b) < eps, `${msg}: ${a} vs ${b}`);

/** Every position in the mesh, as [x,y,z] triples. */
const points = m => Array.from({ length: m.count }, (_, i) =>
  [m.positions[i * 3], m.positions[i * 3 + 1], m.positions[i * 3 + 2]]);

const has = (m, p) => points(m).some(q => q.every((v, i) => Math.abs(v - p[i]) < 1e-4));

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

test('every new extension routes to its own reader', () => {
  assert.equal(meshKind('a.ply'), 'ply');
  assert.equal(meshKind('a.PLY'), 'ply');
  assert.equal(meshKind('a.off'), 'off');
  assert.equal(meshKind('a.3mf'), '3mf');
  assert.equal(meshKind('a.amf'), 'amf');
  assert.equal(meshKind('a.fbx'), 'fbx');
  assert.equal(meshKind('a.dae'), 'dae');
  assert.equal(meshKind('a.3ds'), '3ds');
  assert.equal(meshKind('a.step'), 'step');
  assert.equal(meshKind('a.stp'), 'step');
  assert.equal(meshKind('a.iges'), 'iges');
  assert.equal(meshKind('a.igs'), 'iges');
  // The three that were already there, unchanged.
  assert.equal(meshKind('a.stl'), 'stl');
  assert.equal(meshKind('a.obj'), 'obj');
  assert.equal(meshKind('a.gltf'), 'glb');
});

test('a material library is not a model', () => {
  // .mtl has no geometry; classifying it as a model puts an undrawable card
  // on the board beside the .obj that asked for it.
  assert.equal(meshKind('a.mtl'), null);
  assert.equal(meshKind('a.txt'), null);
  assert.equal(meshKind('noextension'), null);
  assert.equal(meshKind('.ply'), null);
});

test('the manufacturing formats are z-up and the rendering ones are not', () => {
  for (const kind of ['stl', 'obj', '3mf', 'amf', 'step', 'iges']) {
    assert.equal(defaultUpAxis(kind), 'z', kind);
  }
  for (const kind of ['glb', 'ply', 'dae', '3ds', 'fbx']) {
    assert.equal(defaultUpAxis(kind), 'y', kind);
  }
});

test('only the formats that settle their own axis are exempt from the flip', () => {
  // What canFlipUpAxis in commands/item-meta.ts asks. The three not offered
  // it are where defaultUpAxis() wasn't what was used - glTF because its
  // spec fixes the answer, FBX/Collada because the document carries it - so
  // a toggle built on an unused number would appear to do nothing on its first press.
  for (const kind of ['stl', 'obj', 'ply', '3ds', '3mf', 'amf', 'step', 'iges']) {
    assert.ok(upAxisIsGuessed(kind), kind);
  }
  for (const kind of ['glb', 'fbx', 'dae']) {
    assert.ok(!upAxisIsGuessed(kind), kind);
  }
});

test('an unknown kind is refused rather than read as something else', () => {
  assert.throws(() => parseMesh('sldprt', buf('anything')), MeshError);
  assert.throws(() => parseMesh(null, buf('anything')), MeshError);
});

// ---------------------------------------------------------------------------
// DEFLATE, which 3MF and FBX both stand on
// ---------------------------------------------------------------------------

test('the inflater reads every block type zlib emits', () => {
  const cases = {
    text: Buffer.from('the same words over and over '.repeat(400)),
    empty: Buffer.alloc(0),
    // Incompressible, forcing the encoder into stored blocks.
    noise: Buffer.from(Array.from({ length: 200_000 }, (_, i) => (i * 2654435761) & 0xff)),
    run: Buffer.alloc(70_000, 7),
  };
  for (const [name, data] of Object.entries(cases)) {
    const raw = inflateRaw(new Uint8Array(deflateRawSync(data)), data.length);
    assert.deepEqual(Buffer.from(raw), data, `raw ${name}`);
    const zlib = inflateZlib(new Uint8Array(deflateSync(data)), data.length);
    assert.deepEqual(Buffer.from(zlib), data, `zlib ${name}`);
  }
});

test('a truncated deflate stream is an error rather than a partial mesh', () => {
  const full = deflateRawSync(Buffer.from('x'.repeat(5000) + 'yz'));
  assert.throws(() => inflateRaw(new Uint8Array(full.subarray(0, full.length - 3))), MeshError);
});

test('a stream that is not zlib says so before it is decoded', () => {
  assert.throws(() => inflateZlib(new Uint8Array([0x00, 0x00, 0x00])), MeshError);
  assert.throws(() => inflateZlib(new Uint8Array([0x78])), MeshError);
});

test('a copy that reaches before the start of the output is refused', () => {
  // A hand-built fixed-Huffman block: literal 'a', then a length/distance
  // pair asking for distance two when only one byte has been written.
  //
  // BFINAL=1, BTYPE=01, literal 97 (code 0x71 in the fixed tree, 8 bits, MSB
  // first), length code 257 (7 bits of zero), distance code 1 (5 bits).
  const bits = [];
  const push = (value, n, reverse) => {
    for (let i = 0; i < n; i++) bits.push((value >> (reverse ? n - 1 - i : i)) & 1);
  };
  push(1, 1, false);            // BFINAL
  push(1, 2, false);            // BTYPE = fixed
  push(0x30 + 97, 8, true);     // literal 'a'
  push(1, 7, true);             // length code 257 (256 is 0) -> length 3
  push(1, 5, true);             // distance code 1 -> distance 2
  const bytes = new Uint8Array(Math.ceil(bits.length / 8));
  bits.forEach((b, i) => { if (b) bytes[i >> 3] |= 1 << (i & 7); });
  assert.throws(() => inflateRaw(bytes), MeshError);
});

// ---------------------------------------------------------------------------
// A ZIP, by hand
// ---------------------------------------------------------------------------

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[i] = c >>> 0;
  }
  return t;
})();

const crc32 = b => {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** A ZIP archive of `[name, contents]` pairs. `deflate` picks method 8, what
 *  every real 3MF uses and what the reader has to inflate. */
function zip(entries, { deflate = true } = {}) {
  const local = [], central = [];
  let offset = 0;
  for (const [name, contents] of entries) {
    const nb = enc.encode(name);
    const plain = typeof contents === 'string' ? enc.encode(contents) : contents;
    const packed = deflate ? new Uint8Array(deflateRawSync(Buffer.from(plain))) : plain;
    const method = deflate ? 8 : 0;

    const head = new Uint8Array(30 + nb.length);
    const hv = new DataView(head.buffer);
    hv.setUint32(0, 0x04034b50, true);
    hv.setUint16(4, 20, true);
    hv.setUint16(8, method, true);
    hv.setUint32(14, crc32(plain), true);
    hv.setUint32(18, packed.length, true);
    hv.setUint32(22, plain.length, true);
    hv.setUint16(26, nb.length, true);
    head.set(nb, 30);
    local.push(head, packed);

    const dir = new Uint8Array(46 + nb.length);
    const dv = new DataView(dir.buffer);
    dv.setUint32(0, 0x02014b50, true);
    dv.setUint16(4, 20, true);
    dv.setUint16(6, 20, true);
    dv.setUint16(10, method, true);
    dv.setUint32(16, crc32(plain), true);
    dv.setUint32(20, packed.length, true);
    dv.setUint32(24, plain.length, true);
    dv.setUint16(28, nb.length, true);
    dv.setUint32(42, offset, true);
    dir.set(nb, 46);
    central.push(dir);
    offset += head.length + packed.length;
  }
  const dirBytes = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, dirBytes, true);
  ev.setUint32(16, offset, true);

  const all = [...local, ...central, end];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of all) { out.set(c, at); at += c.length; }
  return out;
}

const asBuffer = u8 => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength);

test('the zip reader finds entries through the central directory', () => {
  const archive = readZip(zip([['a.txt', 'hello'], ['b/c.txt', 'world']]));
  assert.deepEqual([...archive.keys()], ['a.txt', 'b/c.txt']);
  assert.equal(new TextDecoder().decode(archive.get('a.txt').read()), 'hello');
  assert.equal(new TextDecoder().decode(archive.get('b/c.txt').read()), 'world');
});

test('two entries under one name are corruption rather than a last-one-wins', () => {
  assert.throws(() => readZip(zip([['a.txt', 'one'], ['a.txt', 'two']])), MeshError);
});

test('a file with no end-of-directory record is not a zip', () => {
  const bytes = zip([['a.txt', 'hello']]);
  assert.throws(() => readZip(bytes.subarray(0, bytes.length - 22)), MeshError);
});

// ---------------------------------------------------------------------------
// XML, with no DOM under it
// ---------------------------------------------------------------------------

test('the scanner reports tags in document order and decodes entities', () => {
  const seen = [];
  scanXML(
    `<?xml version="1.0"?><!DOCTYPE a [<!ENTITY x "y">]><a n="1 &amp; 2"><b/><!-- c --><d>t&#65;xt</d></a>`,
    {
      open: (name, attrs) => seen.push(['open', name, attrs.n || '']),
      close: name => seen.push(['close', name]),
      text: value => seen.push(['text', value]),
    },
  );
  assert.deepEqual(seen, [
    ['open', 'a', '1 & 2'],
    ['open', 'b', ''],
    ['close', 'b'],
    ['open', 'd', ''],
    ['text', 'tAxt'],
    ['close', 'd'],
    ['close', 'a'],
  ]);
});

test('a namespace prefix does not change which element this is', () => {
  const names = [];
  scanXML('<p:model xmlns:p="x"><p:vertex X="1"/></p:model>', { open: n => names.push(n) });
  assert.deepEqual(names, ['model', 'vertex']);
});

test('no entity declared in a doctype is ever expanded', () => {
  // The expansion attack: the declaration is skipped, `&lol;` stays literal.
  const parts = [];
  scanXML(
    '<!DOCTYPE x [<!ENTITY lol "aaaaaaaaaa"><!ENTITY lol2 "&lol;&lol;">]><x>&lol2;</x>',
    { text: v => parts.push(v) },
  );
  assert.deepEqual(parts, ['&lol2;']);
});

test('the tree keeps text and attributes where the document put them', () => {
  const doc = parseXML('<root><a id="1">one</a><b><a id="2">two</a></b></root>');
  const all = findAll(doc, 'a');
  assert.equal(all.length, 2);
  assert.deepEqual(all.map(n => n.attrs.id), ['1', '2']);
  assert.equal(find(doc, 'b').kids[0].text, 'two');
});

// ---------------------------------------------------------------------------
// PLY
// ---------------------------------------------------------------------------

const PLY_ASCII = `ply
format ascii 1.0
comment written by a test
element vertex 4
property float x
property float y
property float z
property uchar red
property uchar green
property uchar blue
element face 2
property list uchar int vertex_indices
end_header
0 0 0 255 0 0
1 0 0 0 255 0
1 1 0 0 0 255
0 1 0 255 255 255
3 0 1 2
3 0 2 3
`;

test('an ascii PLY reads its faces and its vertex colours', () => {
  const m = parseMesh('ply', buf(PLY_ASCII));
  assert.equal(m.count, 6);
  assert.ok(m.colors, 'colours');
  // First triangle's first corner is the red vertex. PLY is drawn y-up, so
  // coordinates are not turned.
  assert.deepEqual([...m.colors.slice(0, 3)], [1, 0, 0]);
  near(m.colors[3], 0, 'second corner red');
  near(m.colors[4], 1, 'second corner green');
});

/** A binary little-endian PLY of one triangle. */
function binaryPLY({ big = false, faces = 1 } = {}) {
  const head = `ply\nformat binary_${big ? 'big' : 'little'}_endian 1.0\n`
    + 'element vertex 3\nproperty float x\nproperty float y\nproperty float z\n'
    + `element face ${faces}\nproperty list uchar int vertex_indices\nend_header\n`;
  const header = enc.encode(head);
  const body = new ArrayBuffer(3 * 12 + faces * 13);
  const view = new DataView(body);
  const le = !big;
  [0, 0, 0, 2, 0, 0, 0, 3, 0].forEach((n, i) => view.setFloat32(i * 4, n, le));
  for (let f = 0; f < faces; f++) {
    const at = 36 + f * 13;
    view.setUint8(at, 3);
    view.setInt32(at + 1, 0, le);
    view.setInt32(at + 5, 1, le);
    view.setInt32(at + 9, 2, le);
  }
  const out = new Uint8Array(header.length + body.byteLength);
  out.set(header);
  out.set(new Uint8Array(body), header.length);
  return asBuffer(out);
}

test('a binary PLY reads in both byte orders', () => {
  for (const big of [false, true]) {
    const m = parseMesh('ply', binaryPLY({ big }));
    assert.equal(m.count, 3, `count ${big}`);
    near(m.bounds.max[0], 2, `max x ${big}`);
    near(m.bounds.max[1], 3, `max y ${big}`);
  }
});

test('a PLY with vertices and no faces says it is a point cloud', () => {
  const m = () => parseMesh('ply', binaryPLY({ faces: 0 }));
  assert.throws(m, err => err instanceof MeshError && /point cloud/.test(err.message));
});

test('a PLY that declares more data than it carries is refused', () => {
  const full = new Uint8Array(binaryPLY());
  assert.throws(() => parseMesh('ply', asBuffer(full.subarray(0, full.length - 8))), MeshError);
});

test('an ascii PLY counting past the end of its text is corruption, not a question', () => {
  const text = 'ply\nformat ascii 1.0\nelement vertex 900000000\nproperty float x\nproperty float y\nproperty float z\nend_header\n0 0 0\n';
  assert.throws(() => parseMesh('ply', buf(text)), err => err instanceof MeshError && !isOversize(err));
});

test('a PLY with no header at all is not a PLY', () => {
  assert.throws(() => parseMesh('ply', buf('not a ply file')), MeshError);
});

// ---------------------------------------------------------------------------
// OFF
// ---------------------------------------------------------------------------

test('an OFF reads its counts from wherever they are written', () => {
  const separate = parseMesh('off', buf('OFF\n# a comment\n4 2 0\n0 0 0\n1 0 0\n1 1 0\n0 1 0\n3 0 1 2\n3 0 2 3\n'));
  const together = parseMesh('off', buf('OFF 4 2 0\n0 0 0\n1 0 0\n1 1 0\n0 1 0\n3 0 1 2\n3 0 2 3\n'));
  assert.equal(separate.count, 6);
  assert.deepEqual(separate.bounds, together.bounds);
});

test('a COFF carries a colour per vertex, in bytes or in fractions', () => {
  const bytes = parseMesh('off', buf('COFF 3 1 0\n0 0 0 255 0 0\n1 0 0 0 255 0\n0 1 0 0 0 255\n3 0 1 2\n'));
  const fractions = parseMesh('off', buf('COFF 3 1 0\n0 0 0 1 0 0\n1 0 0 0 1 0\n0 1 0 0 0 1\n3 0 1 2\n'));
  assert.deepEqual([...bytes.colors], [...fractions.colors]);
  assert.deepEqual([...bytes.colors.slice(0, 3)], [1, 0, 0]);
});

test('an OFF polygon is fanned into triangles', () => {
  const m = parseMesh('off', buf('OFF 4 1 0\n0 0 0\n1 0 0\n1 1 0\n0 1 0\n4 0 1 2 3\n'));
  assert.equal(m.count, 6, 'a quad is two triangles');
});

test('an OFF that declares more rows than it has is refused', () => {
  assert.throws(() => parseMesh('off', buf('OFF 400 200 0\n0 0 0\n')), MeshError);
  // Past the ceiling too: still corruption, never a question to lift.
  assert.throws(() => parseMesh('off', buf('OFF 900000000 1 0\n0 0 0\n')), err => err instanceof MeshError && !isOversize(err));
});

// ---------------------------------------------------------------------------
// 3MF
// ---------------------------------------------------------------------------

const RELS = `<?xml version="1.0" encoding="UTF-8"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
 <Relationship Id="rel0" Target="/3D/3dmodel.model"
   Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>
</Relationships>`;

const MODEL = `<?xml version="1.0" encoding="UTF-8"?>
<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">
 <resources>
  <basematerials id="4"><base name="red" displaycolor="#FF0000FF"/></basematerials>
  <object id="1" type="model" pid="4" pindex="0">
   <mesh>
    <vertices>
     <vertex x="0" y="0" z="0"/><vertex x="10" y="0" z="0"/>
     <vertex x="10" y="10" z="0"/><vertex x="0" y="0" z="10"/>
    </vertices>
    <triangles>
     <triangle v1="0" v2="1" v3="2"/>
     <triangle v1="0" v2="1" v3="3"/>
    </triangles>
   </mesh>
  </object>
  <object id="2" type="model">
   <components><component objectid="1" transform="1 0 0 0 1 0 0 0 1 100 0 0"/></components>
  </object>
 </resources>
 <build><item objectid="1"/><item objectid="2"/></build>
</model>`;

const threeMF = (entries = [['_rels/.rels', RELS], ['3D/3dmodel.model', MODEL]]) =>
  asBuffer(zip(entries));

test('a 3MF walks its build plate rather than its first mesh', () => {
  // Two build items over one object: the plain one at the origin and the
  // component one shifted 100 along x. Read naively, one part twice in the
  // same place.
  const m = parseMesh('3mf', threeMF(), 'y');
  assert.equal(m.count, 12, 'two triangles, twice');
  near(m.bounds.min[0], 0, 'plate starts at the origin');
  near(m.bounds.max[0], 110, 'and reaches the shifted copy');
});

test('a 3MF takes its colour from the property group its object names', () => {
  const m = parseMesh('3mf', threeMF(), 'y');
  assert.ok(m.colors, 'colours');
  assert.deepEqual([...m.colors.slice(0, 3)], [1, 0, 0]);
});

test('a 3MF is found through its relationships and through the convention', () => {
  const named = threeMF([['_rels/.rels', RELS.replace('/3D/3dmodel.model', '/3D/part.model')],
                         ['3D/part.model', MODEL]]);
  const conventional = threeMF([['3D/3dmodel.model', MODEL]]);
  assert.equal(parseMesh('3mf', named, 'y').count, 12);
  assert.equal(parseMesh('3mf', conventional, 'y').count, 12);
});

test('a 3MF naming a vertex it does not carry is refused', () => {
  const broken = MODEL.replace('v3="2"', 'v3="99"');
  assert.throws(() => parseMesh('3mf', threeMF([['3D/3dmodel.model', broken]])), MeshError);
});

test('a 3MF with no model part in it says so', () => {
  assert.throws(() => parseMesh('3mf', threeMF([['a.txt', 'hello']])), MeshError);
});

test('a 3MF is read the same whether its entries were compressed or stored', () => {
  const stored = asBuffer(zip([['3D/3dmodel.model', MODEL]], { deflate: false }));
  const packed = threeMF([['3D/3dmodel.model', MODEL]]);
  assert.deepEqual(parseMesh('3mf', stored, 'y').bounds, parseMesh('3mf', packed, 'y').bounds);
});

// ---------------------------------------------------------------------------
// AMF
// ---------------------------------------------------------------------------

const AMF = `<?xml version="1.0"?>
<amf unit="millimeter">
 <object id="0">
  <mesh>
   <vertices>
    <vertex><coordinates><x>0</x><y>0</y><z>0</z></coordinates>
      <color><r>1</r><g>0</g><b>0</b></color></vertex>
    <vertex><coordinates><x>1</x><y>0</y><z>0</z></coordinates>
      <color><r>0</r><g>1</g><b>0</b></color></vertex>
    <vertex><coordinates><x>0</x><y>1</y><z>0</z></coordinates>
      <color><r>0</r><g>0</g><b>1</b></color></vertex>
   </vertices>
   <volume><triangle><v1>0</v1><v2>1</v2><v3>2</v3></triangle></volume>
  </mesh>
 </object>
 <constellation id="9">
  <instance objectid="0"><deltax>5</deltax><deltay>0</deltay><deltaz>0</deltaz></instance>
  <instance objectid="0"><deltax>0</deltax><deltay>0</deltay><deltaz>0</deltaz><rz>90</rz></instance>
 </constellation>
</amf>`;

test('an AMF places one object twice through its constellation', () => {
  const m = parseMesh('amf', buf(AMF), 'y');
  assert.equal(m.count, 6, 'one triangle, two instances');
  near(m.bounds.max[0], 6, 'the shifted instance');
  near(m.bounds.min[0], -1, 'and the turned one');
});

test('an AMF constellation inside another is drawn once, turned by both in order', () => {
  // The inner one turns 90 degrees about z; the outer turns that 90 about x and
  // moves it 10 along x. Adding the two turns is not the same turn.
  const nested = AMF.replace(/<constellation[\s\S]*<\/constellation>/,
    `<constellation id="inner"><instance objectid="0"><rz>90</rz></instance></constellation>
     <constellation id="outer"><instance objectid="inner"><deltax>10</deltax><rx>90</rx></instance></constellation>`);
  const m = parseMesh('amf', buf(nested), 'y');
  assert.equal(m.count, 3, 'one triangle, placed once');
  assert.ok(has(m, [10, 0, 0]), 'the corner at the origin');
  assert.ok(has(m, [10, 0, 1]), 'the corner on x: z, then x');
  assert.ok(has(m, [9, 0, 0]), 'the corner on y');
});

test('an AMF colours per vertex rather than per triangle', () => {
  const m = parseMesh('amf', buf(AMF), 'y');
  assert.deepEqual([...m.colors.slice(0, 3)], [1, 0, 0]);
  assert.deepEqual([...m.colors.slice(3, 6)], [0, 1, 0]);
  assert.deepEqual([...m.colors.slice(6, 9)], [0, 0, 1]);
});

test('an AMF inside a zip reads the same as one that is not', () => {
  const zipped = asBuffer(zip([['part.amf', AMF]]));
  assert.deepEqual(parseMesh('amf', zipped, 'y').bounds, parseMesh('amf', buf(AMF), 'y').bounds);
});

test('an AMF naming a vertex it does not carry is refused', () => {
  assert.throws(() => parseMesh('amf', buf(AMF.replace('<v3>2</v3>', '<v3>9</v3>'))), MeshError);
});

// ---------------------------------------------------------------------------
// FBX
// ---------------------------------------------------------------------------

const fbxString = s => {
  const t = enc.encode(s);
  const b = new Uint8Array(5 + t.length);
  b[0] = 0x53;
  new DataView(b.buffer).setUint32(1, t.length, true);
  b.set(t, 5);
  return b;
};
const fbxDouble = v => { const b = new Uint8Array(9); b[0] = 0x44; new DataView(b.buffer).setFloat64(1, v, true); return b; };


function fbxFile({ packed = true, translation = null, second = null, up = null } = {}) {
  const verts = [0, 0, 0, 2, 0, 0, 0, 3, 0];
  const kids = [
    fbxNode('Vertices', [fbxArray('d', verts, packed)]),
    fbxNode('PolygonVertexIndex', [fbxArray('i', [0, 1, ~2], packed)]),
  ];
  const geometry = fbxNode('Geometry', [fbxLong(100), fbxString('Geometry::x'), fbxString('Mesh')], kids);

  const roots = [geometry];
  [translation, second].forEach((move, i) => {
    if (!move) return;
    const p = fbxNode('P', [
      fbxString('Lcl Translation'), fbxString('Lcl Translation'), fbxString(''), fbxString('A'),
      fbxDouble(move[0]), fbxDouble(move[1]), fbxDouble(move[2]),
    ]);
    roots.push(fbxNode('Model', [fbxLong(200 + i), fbxString('Model::m'), fbxString('Mesh')],
      [fbxNode('Properties70', [], [p])]));
    roots.push(fbxNode('Connections', [], [
      fbxNode('C', [fbxString('OO'), fbxLong(100), fbxLong(200 + i)]),
    ]));
  });
  if (up !== null) {
    roots.push(fbxNode('GlobalSettings', [], [fbxNode('Properties70', [], [
      fbxNode('P', [fbxString('UpAxis'), fbxString('int'), fbxString('Integer'), fbxString(''), fbxDouble(up)]),
    ])]));
  }

  const magic = enc.encode('Kaydara FBX Binary  ');
  const head = new Uint8Array(27);
  head.set(magic, 0);
  head[20] = 0x00; head[21] = 0x1a; head[22] = 0x00;
  new DataView(head.buffer).setUint32(23, 7300, true);

  const placed = [];
  let at = head.length;
  for (const node of roots) {
    const bytes = fbxBytes(node, at);
    placed.push(bytes);
    at += bytes.length;
  }
  const out = new Uint8Array(at + 13);
  out.set(head, 0);
  let cursor = head.length;
  for (const bytes of placed) { out.set(bytes, cursor); cursor += bytes.length; }
  return asBuffer(out);
}

test('a binary FBX reads its polygons, deflated or not', () => {
  for (const packed of [true, false]) {
    const m = parseMesh('fbx', fbxFile({ packed }), 'y');
    assert.equal(m.count, 3, `count packed=${packed}`);
    near(m.bounds.max[0], 2, `max x packed=${packed}`);
    near(m.bounds.max[1], 3, `max y packed=${packed}`);
  }
});

test('an FBX geometry is placed by the model it is connected to', () => {
  // Without following connections, a scene is a heap at the origin.
  const m = parseMesh('fbx', fbxFile({ translation: [50, 0, 0] }), 'y');
  near(m.bounds.min[0], 50, 'moved by its model');
  near(m.bounds.max[0], 52, 'and only by its model');
});

test('an FBX geometry that two models share is drawn in both places', () => {
  const m = parseMesh('fbx', fbxFile({ translation: [50, 0, 0], second: [-50, 0, 0] }), 'y');
  assert.equal(m.count, 6);
  near(m.bounds.min[0], -50, 'the second model');
  near(m.bounds.max[0], 52, 'and the first');
});

test('an FBX states its own up axis and is believed over the format default', () => {
  // UpAxis 2 is z. Without reading the file, `fbx` defaults to y and the
  // model isn't stood up.
  const zUp = parseMesh('fbx', fbxFile({ up: 2 }));
  const yUp = parseMesh('fbx', fbxFile({ up: 1 }));
  near(zUp.bounds.max[1], 0, 'z-up puts the third coordinate on y');
  near(yUp.bounds.max[1], 3, 'y-up leaves it alone');
});

test('an ascii FBX reads its arrays out of the text', () => {
  const text = `; FBX 7.3.0 project file
Objects:  {
  Geometry: 1, "Geometry::x", "Mesh" {
    Vertices: *9 { a: 0,0,0,2,0,0,0,3,0 }
    PolygonVertexIndex: *3 { a: 0,1,-3 }
  }
}
`;
  const m = parseMesh('fbx', buf(text), 'y');
  assert.equal(m.count, 3);
  near(m.bounds.max[1], 3, 'max y');
});

test('a truncated FBX is refused rather than read past its end', () => {
  const full = new Uint8Array(fbxFile());
  assert.throws(() => parseMesh('fbx', asBuffer(full.subarray(0, full.length - 30))), MeshError);
});

// ---------------------------------------------------------------------------
// Collada
// ---------------------------------------------------------------------------

const DAE = up => `<?xml version="1.0"?>
<COLLADA xmlns="http://www.collada.org/2005/11/COLLADASchema" version="1.4.1">
 <asset><up_axis>${up}</up_axis></asset>
 <library_effects>
  <effect id="fx"><profile_COMMON><technique sid="t"><lambert>
    <diffuse><color>0 0 1 1</color></diffuse>
  </lambert></technique></profile_COMMON></effect>
 </library_effects>
 <library_materials><material id="mat"><instance_effect url="#fx"/></material></library_materials>
 <library_geometries>
  <geometry id="g"><mesh>
   <source id="pos">
    <float_array id="pos-a" count="9">0 0 0  2 0 0  0 3 0</float_array>
    <technique_common><accessor source="#pos-a" count="3" stride="3">
      <param name="X" type="float"/><param name="Y" type="float"/><param name="Z" type="float"/>
    </accessor></technique_common>
   </source>
   <source id="nrm">
    <float_array id="nrm-a" count="9">0 0 1  0 0 1  0 0 1</float_array>
    <technique_common><accessor source="#nrm-a" count="3" stride="3"/></technique_common>
   </source>
   <vertices id="v"><input semantic="POSITION" source="#pos"/></vertices>
   <triangles count="1" material="sym">
    <input semantic="VERTEX" source="#v" offset="0"/>
    <input semantic="NORMAL" source="#nrm" offset="1"/>
    <p>0 0 1 1 2 2</p>
   </triangles>
  </mesh></geometry>
 </library_geometries>
 <library_visual_scenes><visual_scene id="scene">
  <node><translate>10 0 0</translate>
   <instance_geometry url="#g">
    <bind_material><technique_common>
     <instance_material symbol="sym" target="#mat"/>
    </technique_common></bind_material>
   </instance_geometry>
  </node>
 </visual_scene></library_visual_scenes>
 <scene><instance_visual_scene url="#scene"/></scene>
</COLLADA>`;

test('a Collada document reads interleaved inputs at the right stride', () => {
  // Two inputs at offsets 0 and 1, so `<p>` of six numbers is three corners,
  // not six. Getting this wrong reads a triangle as nothing at all.
  const m = parseMesh('dae', buf(DAE('Y_UP')), 'y');
  assert.equal(m.count, 3);
});

test('a Collada node transform places the geometry it instances', () => {
  const m = parseMesh('dae', buf(DAE('Y_UP')), 'y');
  near(m.bounds.min[0], 10, 'translated');
  near(m.bounds.max[0], 12, 'and only translated');
});

test('a Collada material colour reaches the triangles bound to it', () => {
  const m = parseMesh('dae', buf(DAE('Y_UP')), 'y');
  assert.ok(m.colors, 'colours');
  assert.deepEqual([...m.colors.slice(0, 3)], [0, 0, 1]);
});

test('a Collada up_axis is believed over the format default', () => {
  const zUp = parseMesh('dae', buf(DAE('Z_UP')));
  const yUp = parseMesh('dae', buf(DAE('Y_UP')));
  near(yUp.bounds.max[1], 3, 'y-up is left alone');
  near(zUp.bounds.max[1], 0, 'z-up is stood up');
});

test('a Collada polygon with too few corners is stepped over, not the end of the list', () => {
  const list = vcount => DAE('Y_UP').replace(/<triangles[\s\S]*<\/triangles>/, `<polylist count="4" material="sym">
    <input semantic="VERTEX" source="#v" offset="0"/><vcount>${vcount}</vcount>
    <p>0 1 2 0 1 0 1 2</p></polylist>`);
  assert.equal(parseMesh('dae', buf(list('3 2 3')), 'y').count, 6);
  assert.equal(parseMesh('dae', buf(list('3 0 2 3')), 'y').count, 6);
  // Fewer counts than corners ends the list rather than looping on nothing.
  assert.equal(parseMesh('dae', buf(list('3 0')), 'y').count, 3);
});

test('a document that is not Collada says so', () => {
  assert.throws(() => parseMesh('dae', buf('<html><body>no</body></html>')), MeshError);
});

// ---------------------------------------------------------------------------
// 3DS
// ---------------------------------------------------------------------------

function tdsFile() {
  const verts = [[0, 0, 0], [2, 0, 0], [0, 3, 0]];
  const vertexChunk = chunk(0x4110, u16(verts.length), verts.flatMap(v => v.flatMap(f32)));
  const faceChunk = chunk(0x4120, u16(1), [...u16(0), ...u16(1), ...u16(2), ...u16(0)],
    chunk(0x4130, 'paint', u16(1), u16(0)));
  const mesh = chunk(0x4100, vertexChunk, faceChunk);
  const object = chunk(0x4000, 'thing', mesh);
  const material = chunk(0xafff,
    chunk(0xa000, 'paint'),
    chunk(0xa020, chunk(0x0011, [0, 255, 0])));
  const editor = chunk(0x3d3d, material, object);
  return asBuffer(new Uint8Array(chunk(0x4d4d, editor)));
}

test('a 3DS reads its object out of the chunk tree', () => {
  const m = parseMesh('3ds', tdsFile(), 'y');
  assert.equal(m.count, 3);
  near(m.bounds.max[0], 2, 'max x');
  near(m.bounds.max[1], 3, 'max y');
});

test('a 3DS face group takes the colour of the material it names', () => {
  const m = parseMesh('3ds', tdsFile(), 'y');
  assert.ok(m.colors, 'colours');
  assert.deepEqual([...m.colors.slice(0, 3)], [0, 1, 0]);
});

test('a 3DS chunk that runs past its parent is refused', () => {
  const bytes = new Uint8Array(tdsFile());
  // Stretches the editor chunk's length well past the file.
  new DataView(bytes.buffer).setUint32(8, 0xffff, true);
  assert.throws(() => parseMesh('3ds', asBuffer(bytes)), MeshError);
});

test('a file that is not a 3DS is not read as one', () => {
  assert.throws(() => parseMesh('3ds', buf('PK not a 3ds')), MeshError);
});

// ---------------------------------------------------------------------------
// STEP
// ---------------------------------------------------------------------------

const CUBE = [
  [0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0],
  [0, 0, 10], [10, 0, 10], [10, 10, 10], [0, 10, 10],
];

/** The cube as a MANIFOLD_SOLID_BREP, returning its record number. */
function cubeSolid(put) {
  const pts = CUBE.map(([x, y, z]) => put(`CARTESIAN_POINT('',(${x}.,${y}.,${z}.))`));
  const verts = pts.map(p => put(`VERTEX_POINT('',#${p})`));
  const edges = new Map();
  const edge = (a, b) => {
    const key = `${Math.min(a, b)}-${Math.max(a, b)}`;
    if (edges.has(key)) return edges.get(key);
    const [lo, hi] = [Math.min(a, b), Math.max(a, b)];
    const d = [0, 1, 2].map(i => CUBE[hi][i] - CUBE[lo][i]);
    const len = Math.hypot(...d);
    const dir = put(`DIRECTION('',(${d.map(v => (v / len).toFixed(6)).join(',')}))`);
    const vec = put(`VECTOR('',#${dir},${len}.)`);
    const line = put(`LINE('',#${pts[lo]},#${vec})`);
    const made = put(`EDGE_CURVE('',#${verts[lo]},#${verts[hi]},#${line},.T.)`);
    edges.set(key, made);
    return made;
  };
  const face = (loop, normal) => {
    const oriented = loop.map((a, i) => {
      const b = loop[(i + 1) % loop.length];
      return put(`ORIENTED_EDGE('',*,*,#${edge(a, b)},.${a < b ? 'T' : 'F'}.)`);
    });
    const edgeLoop = put(`EDGE_LOOP('',(${oriented.map(o => `#${o}`).join(',')}))`);
    const bound = put(`FACE_OUTER_BOUND('',#${edgeLoop},.T.)`);
    const dir = put(`DIRECTION('',(${normal.map(v => `${v}.`).join(',')}))`);
    const place = put(`AXIS2_PLACEMENT_3D('',#${pts[loop[0]]},#${dir},$)`);
    const plane = put(`PLANE('',#${place})`);
    return put(`ADVANCED_FACE('',(#${bound}),#${plane},.T.)`);
  };
  const faces = [
    face([0, 3, 2, 1], [0, 0, -1]), face([4, 5, 6, 7], [0, 0, 1]),
    face([0, 1, 5, 4], [0, -1, 0]), face([2, 3, 7, 6], [0, 1, 0]),
    face([1, 2, 6, 5], [1, 0, 0]), face([0, 4, 7, 3], [-1, 0, 0]),
  ];
  const shell = put(`CLOSED_SHELL('',(${faces.map(f => `#${f}`).join(',')}))`);
  return put(`MANIFOLD_SOLID_BREP('cube',#${shell})`);
}

function stepCube({ colour = null } = {}) {
  return stepFile(put => {
    const solid = cubeSolid(put);
    if (colour) {
      const rgb = put(`COLOUR_RGB('',${colour.map(v => `${v}.`).join(',')})`);
      const fill = put(`FILL_AREA_STYLE_COLOUR('',#${rgb})`);
      const area = put(`FILL_AREA_STYLE('',(#${fill}))`);
      const surface = put(`SURFACE_STYLE_FILL_AREA(#${area})`);
      const side = put(`SURFACE_SIDE_STYLE('',(#${surface}))`);
      const usage = put(`SURFACE_STYLE_USAGE(.BOTH.,#${side})`);
      const style = put(`PRESENTATION_STYLE_ASSIGNMENT((#${usage}))`);
      put(`STYLED_ITEM('',(#${style}),#${solid})`);
    }
  });
}

test('a STEP cube is twelve triangles at the corners the file names', () => {
  const m = parseMesh('step', buf(stepCube()), 'y');
  assert.equal(m.count, 36, 'six quads, two triangles each');
  assert.deepEqual(m.bounds.min, [0, 0, 0]);
  assert.deepEqual(m.bounds.max, [10, 10, 10]);
  for (const corner of CUBE) assert.ok(has(m, corner), `corner ${corner}`);
});

/**
 * The cube as one component of an assembly, the way every mechanical
 * exporter writes one: geometry in an ADVANCED_BREP_SHAPE_REPRESENTATION,
 * hung off a bare SHAPE_REPRESENTATION via an untransformed
 * SHAPE_REPRESENTATION_RELATIONSHIP, related into the assembly by the
 * transform that says where the part goes.
 */
function stepAssembly(offset) {
  return stepFile(put => {
    const solid = cubeSolid(put);
    const z = put(`DIRECTION('',(0.,0.,1.))`);
    const x = put(`DIRECTION('',(1.,0.,0.))`);
    const origin = put(`CARTESIAN_POINT('',(0.,0.,0.))`);
    const here = put(`AXIS2_PLACEMENT_3D('',#${origin},#${z},#${x})`);
    const away = put(`CARTESIAN_POINT('',(${offset.map(v => `${v}.`).join(',')}))`);
    const there = put(`AXIS2_PLACEMENT_3D('',#${away},#${z},#${x})`);
    const geometry = put(`ADVANCED_BREP_SHAPE_REPRESENTATION('',(#${solid}),$)`);
    const part = put(`SHAPE_REPRESENTATION('',(#${here}),$)`);
    const assembly = put(`SHAPE_REPRESENTATION('',(#${there}),$)`);
    put(`SHAPE_REPRESENTATION_RELATIONSHIP('SRR','None',#${part},#${geometry})`);
    const moved = put(`ITEM_DEFINED_TRANSFORMATION($,$,#${here},#${there})`);
    put(`(REPRESENTATION_RELATIONSHIP($,$,#${part},#${assembly})`
      + `REPRESENTATION_RELATIONSHIP_WITH_TRANSFORMATION(#${moved})`
      + `SHAPE_REPRESENTATION_RELATIONSHIP())`);
  });
}

test('an assembly transform reaches geometry hung off the representation it names', () => {
  // The transform is written against a shape representation holding no
  // faces at all - the faces are in the brep representation related to it
  // with no transform. Miss that and every component draws at its own
  // local origin, in one heap.
  const m = parseMesh('step', buf(stepAssembly([100, 20, 3])), 'y');
  assert.equal(m.count, 36, 'the same cube, moved');
  assert.deepEqual(m.bounds.min, [100, 20, 3]);
  assert.deepEqual(m.bounds.max, [110, 30, 13]);
});

test('a STEP presentation colour reaches the faces of the solid it styles', () => {
  const m = parseMesh('step', buf(stepCube({ colour: [0, 0, 1] })), 'y');
  assert.ok(m.colors, 'colours');
  assert.deepEqual([...m.colors.slice(0, 3)], [0, 0, 1]);
});

/** A cylinder: two circular caps, one cylindrical side seamed by a line. */
function stepCylinder(radius = 5, height = 20) {
  return stepFile(put => {
    const bottom = put(`CARTESIAN_POINT('',(0.,0.,0.))`);
    const top = put(`CARTESIAN_POINT('',(0.,0.,${height}.))`);
    const z = put(`DIRECTION('',(0.,0.,1.))`);
    const x = put(`DIRECTION('',(1.,0.,0.))`);
    const axisBottom = put(`AXIS2_PLACEMENT_3D('',#${bottom},#${z},#${x})`);
    const axisTop = put(`AXIS2_PLACEMENT_3D('',#${top},#${z},#${x})`);
    const seedBottom = put(`CARTESIAN_POINT('',(${radius}.,0.,0.))`);
    const seedTop = put(`CARTESIAN_POINT('',(${radius}.,0.,${height}.))`);
    const vb = put(`VERTEX_POINT('',#${seedBottom})`);
    const vt = put(`VERTEX_POINT('',#${seedTop})`);
    const circleBottom = put(`CIRCLE('',#${axisBottom},${radius}.)`);
    const circleTop = put(`CIRCLE('',#${axisTop},${radius}.)`);
    const edgeBottom = put(`EDGE_CURVE('',#${vb},#${vb},#${circleBottom},.T.)`);
    const edgeTop = put(`EDGE_CURVE('',#${vt},#${vt},#${circleTop},.T.)`);
    const vec = put(`VECTOR('',#${z},${height}.)`);
    const seamLine = put(`LINE('',#${seedBottom},#${vec})`);
    const seam = put(`EDGE_CURVE('',#${vb},#${vt},#${seamLine},.T.)`);

    const oe = (e, sense) => put(`ORIENTED_EDGE('',*,*,#${e},.${sense}.)`);
    const sideLoop = put(`EDGE_LOOP('',(#${oe(edgeBottom, 'T')},#${oe(seam, 'T')},`
      + `#${oe(edgeTop, 'F')},#${oe(seam, 'F')}))`);
    const sideBound = put(`FACE_OUTER_BOUND('',#${sideLoop},.T.)`);
    const side = put(`CYLINDRICAL_SURFACE('',#${axisBottom},${radius}.)`);
    const sideFace = put(`ADVANCED_FACE('',(#${sideBound}),#${side},.T.)`);

    const cap = (edge, axis) => {
      const loop = put(`EDGE_LOOP('',(#${oe(edge, 'T')}))`);
      const bound = put(`FACE_OUTER_BOUND('',#${loop},.T.)`);
      const plane = put(`PLANE('',#${axis})`);
      return put(`ADVANCED_FACE('',(#${bound}),#${plane},.T.)`);
    };
    const shell = put(`CLOSED_SHELL('',(#${sideFace},#${cap(edgeBottom, axisBottom)},`
      + `#${cap(edgeTop, axisTop)}))`);
    put(`MANIFOLD_SOLID_BREP('cyl',#${shell})`);
  });
}

test('a STEP cylinder is round, and is round in about as few triangles as that takes', () => {
  const m = parseMesh('step', buf(stepCylinder()), 'y');
  // About 190: far more means a wrong polygon orientation that subdivision is
  // hiding.
  assert.ok(m.count / 3 > 100, `too coarse to be round: ${m.count / 3}`);
  assert.ok(m.count / 3 < 400, `far more triangles than a cylinder needs: ${m.count / 3}`);
  near(m.bounds.min[0], -5, 'min x');
  near(m.bounds.max[0], 5, 'max x');
  near(m.bounds.max[2], 20, 'height');
  // Every point is on the surface: the wall, or one of the two caps.
  for (const [x, y, z] of points(m)) {
    const r = Math.hypot(x, y);
    const onWall = Math.abs(r - 5) < 0.05;
    const onCap = (Math.abs(z) < 1e-6 || Math.abs(z - 20) < 1e-6) && r < 5.05;
    assert.ok(onWall || onCap, `point off the cylinder: ${[x, y, z]}`);
  }
});

/**
 * A planar face at z = 0, written from explicit loops. The enclosed area is
 * known exactly, so a triangulation can be checked against a number rather
 * than a triangle count - the failures guarded against all keep the count.
 * `flip` names outer-loop edges by index, written with their LINE pointing
 * backwards and `same_sense` false: legal, and what an exporter writes for
 * an edge two faces share.
 */
function stepPlanarFace({ outer, holes = [], flip = [] }) {
  // Every real in the format carries a decimal point, so a whole number
  // needs one appended, but a fraction already has one - `${v}.` on both
  // writes `8.5.`, which isn't a number.
  const real = v => (Number.isInteger(v) ? `${v}.` : v.toFixed(12));
  return stepFile(put => {
    const ring = (pts, isOuter, back) => {
      const ids = pts.map(([x, y]) => put(`CARTESIAN_POINT('',(${real(x)},${real(y)},0.))`));
      const verts = ids.map(p => put(`VERTEX_POINT('',#${p})`));
      const oriented = pts.map((_, i) => {
        const j = (i + 1) % pts.length;
        const [from, to] = back.has(i) ? [j, i] : [i, j];
        // The direction is the raw delta with magnitude one, so the two
        // vertices land on parameters 0 and 1 exactly and the area is the
        // outline's own, not a rounding of it. DIRECTION need not be unit
        // length and exporters differ.
        const d = [pts[to][0] - pts[from][0], pts[to][1] - pts[from][1]];
        const dir = put(`DIRECTION('',(${real(d[0])},${real(d[1])},0.))`);
        const vec = put(`VECTOR('',#${dir},1.)`);
        const line = put(`LINE('',#${ids[from]},#${vec})`);
        // The edge always runs i to j. Only the curve under it may run the
        // other way; `same_sense` is what says so.
        const edge = put(`EDGE_CURVE('',#${verts[i]},#${verts[j]},#${line},.${back.has(i) ? 'F' : 'T'}.)`);
        return put(`ORIENTED_EDGE('',*,*,#${edge},.T.)`);
      });
      const loop = put(`EDGE_LOOP('',(${oriented.map(o => `#${o}`).join(',')}))`);
      return put(`${isOuter ? 'FACE_OUTER_BOUND' : 'FACE_BOUND'}('',#${loop},.T.)`);
    };
    const bounds = [ring(outer, true, new Set(flip)), ...holes.map(h => ring(h, false, new Set()))];
    const o = put(`CARTESIAN_POINT('',(0.,0.,0.))`);
    const z = put(`DIRECTION('',(0.,0.,1.))`);
    const x = put(`DIRECTION('',(1.,0.,0.))`);
    const plane = put(`PLANE('',#${put(`AXIS2_PLACEMENT_3D('',#${o},#${z},#${x})`)})`);
    const face = put(`ADVANCED_FACE('',(${bounds.map(b => `#${b}`).join(',')}),#${plane},.T.)`);
    put(`MANIFOLD_SOLID_BREP('plate',#${put(`CLOSED_SHELL('',(#${face}))`)})`);
  });
}

/**
 * The area of a mesh two ways: signed about +z, and unsigned. They agree
 * exactly when every triangle winds the same way with no overlap. A folding
 * triangulation keeps the right triangle count and often the right signed
 * area (folded pairs cancel), so unsigned is the only one that notices.
 */
function areas(m) {
  const P = m.positions;
  let signed = 0, total = 0;
  for (let i = 0; i < P.length; i += 9) {
    const ux = P[i + 3] - P[i], uy = P[i + 4] - P[i + 1], uz = P[i + 5] - P[i + 2];
    const vx = P[i + 6] - P[i], vy = P[i + 7] - P[i + 1], vz = P[i + 8] - P[i + 2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    signed += cz / 2;
    total += Math.hypot(cx, cy, cz) / 2;
  }
  return { signed, total };
}

/** Compared this loosely because vertices round-trip through a curve
 *  parameterisation and land a few parts in a hundred million off. Guards
 *  against a face drawing a fifth of itself twice, so seven orders of room. */
const AREA_EPS = 1e-3;

const polygon = (r, n) => Array.from({ length: n }, (_, i) => {
  const t = 2 * Math.PI * i / n;
  return [r * Math.cos(t), r * Math.sin(t)];
});

test('a STEP face covers the area its outline encloses, once, the right way up', () => {
  // Twelve sides, not four: the Delaunay pass after the ear clipper only
  // flips more than once per sweep above about seven vertices, below which
  // a broken flipper looks the same as a working one.
  const want = 12 / 2 * 100 * Math.sin(2 * Math.PI / 12);
  const m = parseMesh('step', buf(stepPlanarFace({ outer: polygon(10, 12) })), 'y');
  assert.equal(m.count / 3, 10, 'a twelve-gon is ten triangles');
  const { signed, total } = areas(m);
  near(signed, want, 'signed area', AREA_EPS);
  near(total, want, 'unsigned area', AREA_EPS);
});

test('a hole in a STEP face is a hole, not a fill', () => {
  const m = parseMesh('step', buf(stepPlanarFace({
    outer: [[-10, -10], [10, -10], [10, 10], [-10, 10]],
    holes: [[[-4, -4], [-4, 4], [4, 4], [4, -4]]],
  })), 'y');
  const { signed, total } = areas(m);
  near(signed, 400 - 64, 'signed area', AREA_EPS);
  // Catches a hole drawn filled in that still has the right signed area,
  // since the triangles over it come in cancelling pairs.
  near(total, 400 - 64, 'unsigned area', AREA_EPS);
});

test('two holes in one STEP face are both cut', () => {
  const m = parseMesh('step', buf(stepPlanarFace({
    outer: [[-20, -20], [20, -20], [20, 20], [-20, 20]],
    holes: [
      [[-12, -4], [-12, 4], [-4, 4], [-4, -4]],
      [[4, -4], [4, 4], [12, 4], [12, -4]],
    ],
  })), 'y');
  const { signed, total } = areas(m);
  near(signed, 1600 - 64 - 64, 'signed area', AREA_EPS);
  near(total, 1600 - 64 - 64, 'unsigned area', AREA_EPS);
});

test('an edge whose curve runs backwards is still walked from its start vertex', () => {
  // `same_sense` false says the curve is parameterised against the edge's
  // direction - it does not swap the edge's vertices, and reading it as if
  // it did walks that edge backwards, crossing the boundary rather than
  // merely facing the wrong way.
  const square = [[-10, -10], [10, -10], [10, 10], [-10, 10]];
  for (const flip of [[0], [1, 3], [0, 1, 2, 3]]) {
    const m = parseMesh('step', buf(stepPlanarFace({ outer: square, flip })), 'y');
    const { signed, total } = areas(m);
    near(signed, 400, `signed area with ${flip.length} reversed edges`, AREA_EPS);
    near(total, 400, `unsigned area with ${flip.length} reversed edges`, AREA_EPS);
  }
});

test('a STEP file with nothing drawable in it says so', () => {
  const empty = stepFile(put => put(`CARTESIAN_POINT('',(0.,0.,0.))`));
  assert.throws(() => parseMesh('step', buf(empty)), MeshError);
  assert.throws(() => parseMesh('step', buf('not a step file at all')), MeshError);
});

test('a semicolon inside a STEP string does not end the record', () => {
  // Why the scanner carries a quoted-string state instead of splitting on
  // the delimiter.
  const text = stepCube().replace("FILE_NAME('t'", "FILE_NAME('a;b'");
  const named = text.replace("MANIFOLD_SOLID_BREP('cube'", "MANIFOLD_SOLID_BREP('a;b()'");
  assert.equal(parseMesh('step', buf(named), 'y').count, 36);
});

test('a STEP comment between two tokens does not glue them together', () => {
  const text = stepCube().replace('DATA;', 'DATA;\n/* a comment ; with ( delimiters */');
  assert.equal(parseMesh('step', buf(text), 'y').count, 36);
});

// ---------------------------------------------------------------------------
// IGES
// ---------------------------------------------------------------------------

/** A flat bilinear NURBS patch: a 10x10 square. */
function igesPatch() {
  const entities = [{
    type: 128,
    colour: 3,
    params: [
      1, 1, 1, 1,        // K1 K2 M1 M2 -> two control points each way, degree one
      0, 0, 1, 0, 0,     // PROP1..5: not closed, polynomial, not periodic
      0, 0, 1, 1,        // u knots
      0, 0, 1, 1,        // v knots
      1, 1, 1, 1,        // weights
      0, 0, 0, 10, 0, 0, // control points, v-major
      0, 10, 0, 10, 10, 0,
      0, 1, 0, 1,        // u0 u1 v0 v1
    ],
  }];
  return igesFile(entities);
}

test('an IGES surface reads through its card images', () => {
  const m = parseMesh('iges', buf(igesPatch()), 'y');
  assert.ok(m.count >= 6, `some geometry: ${m.count}`);
  near(m.bounds.min[0], 0, 'min x');
  near(m.bounds.max[0], 10, 'max x');
  near(m.bounds.max[1], 10, 'max y');
  near(m.bounds.max[2], 0, 'flat');
});

test('an IGES entity takes the colour its directory entry names', () => {
  const m = parseMesh('iges', buf(igesPatch()), 'y');
  assert.ok(m.colors, 'colours');
  assert.deepEqual([...m.colors.slice(0, 3)], [0, 1, 0], 'colour number three is green');
});

test('an IGES arc runs from its start to its end, not round the whole circle', () => {
  // The patch trimmed to a half disc: an arc anticlockwise from (9,5) to (1,5)
  // about (5,5). Read as a full circle, every slot and fillet came out round.
  const entities = [
    { type: 128, colour: 3, params: [1, 1, 1, 1, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 1, 1, 1, 1, 1,
      0, 0, 0, 10, 0, 0, 0, 10, 0, 10, 10, 0, 0, 1, 0, 1] },
    { type: 100, params: [0, 5, 5, 9, 5, 1, 5] },
    { type: 144, params: [1, 1, 0, 3] },
  ];
  const m = parseMesh('iges', buf(igesFile(entities)), 'y');
  assert.ok(m.count >= 3, `some geometry: ${m.count}`);
  const pts = points(m);
  assert.ok(pts.every(p => p[1] > 5 - 1e-3), 'a point below the chord: the arc went the whole way round');
  near(Math.max(...pts.map(p => p[1])), 9, 'the top of the half disc', 0.1);
});

test('an IGES surface keeps its own placement, alone and under a trimmed surface', () => {
  const patch = { type: 128, transform: 3, params: [1, 1, 1, 1, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 1, 1, 1, 1, 1,
    0, 0, 0, 10, 0, 0, 0, 10, 0, 10, 10, 0, 0, 1, 0, 1] };
  const move = { type: 124, params: [1, 0, 0, 1000, 0, 1, 0, 0, 0, 0, 1, 0] };
  const arc = { type: 100, transform: 3, params: [0, 5, 5, 9, 5, 1, 5] };
  const cases = [
    ['alone', [], 0, 10], ['whole', [{ type: 144, params: [1, 0, 0, 0] }], 0, 10],
    ['cut by a curve', [arc, { type: 144, params: [1, 1, 0, 5] }], 1, 9],
  ];
  for (const [name, more, from, to] of cases) {
    const { min, max } = parseMesh('iges', buf(igesFile([patch, move, ...more])), 'y').bounds;
    near(min[0], 1000 + from, `${name}, from`, 0.1);
    near(max[0], 1000 + to, `${name}, to`, 0.1);
  }
});

test('an IGES colour pointer is written negative, and is followed', () => {
  const patch = { type: 128, colour: -3, params: [1, 1, 1, 1, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 1, 1, 1, 1, 1,
    0, 0, 0, 10, 0, 0, 0, 10, 0, 10, 10, 0, 0, 1, 0, 1] };
  const m = parseMesh('iges', buf(igesFile([patch, { type: 314, params: [100, 50, 0] }])), 'y');
  assert.deepEqual([...m.colors.slice(0, 3)], [1, 0.5, 0], 'not green, colour number three');
});

test('an IGES polyline is read by the kind its own record gives, pairs or triples', () => {
  // A tabulated cylinder: the polyline (0,0) (10,0) swept to z = 5.
  const swept = curve => parseMesh('iges', buf(igesFile([
    { type: 106, ...curve },
    { type: 122, params: [1, 0, 0, 5] },
    { type: 110, params: [0, 0, 0, 10, 0, 5] },  // only to say how big the model is
  ])), 'y');
  for (const curve of [
    { form: 11, params: [1, 2, 0, 0, 0, 10, 0] },
    { form: 12, params: [2, 2, 0, 0, 0, 10, 0, 0] },
    { form: 13, params: [3, 2, 0, 0, 0, 9, 9, 9, 10, 0, 0, 9, 9, 9] },
  ]) {
    const m = swept(curve);
    near(m.bounds.max[0], 10, `form ${curve.form}, along`);
    near(m.bounds.max[1], 0, `form ${curve.form}, flat`);
    near(m.bounds.max[2], 5, `form ${curve.form}, swept`);
  }
});

test('an untrimmed surface is drawn whole, closed or flat, whatever the size of the model', () => {
  const f = frame([0, 0, 0], [0, 0, 1], null), turn = Math.PI * 2;
  const area = facets => facets.reduce((sum, { p: [a, b, c] }) => sum + length(cross(sub(b, a), sub(c, a))) / 2, 0);
  for (const [name, surface, range, whole] of [
    ['cylinder', cylinderSurface(f, 5), [0, turn, -10, 10], turn * 5 * 20],
    ['sphere', sphereSurface(f, 5), [0, turn, -turn / 4, turn / 4], 2 * turn * 25],
    ['torus', torusSurface(f, 10, 3), [0, turn, 0, turn], turn * 10 * turn * 3],
    ['plane', planeSurface(f), [-10, 10, -10, 10], 400],
  ]) for (const hint of [0.5, 20, 200]) {
    const share = area(gridFacets(surface, ...range, hint)) / whole;
    assert.ok(share > 0.85 && share < 1.001, `${name} in a model of ${hint}: ${share} of it`);
    if (hint < 200) assert.ok(share > 0.99, `${name} in a model of ${hint}: ${share} of it`);
  }
});

test('an IGES file with no directory is not an IGES file', () => {
  assert.throws(() => parseMesh('iges', buf('nothing here at all\n')), MeshError);
});

test('an IGES file with no drawable surface says so', () => {
  const only = igesFile([{ type: 116, params: [1, 2, 3] }]);
  assert.throws(() => parseMesh('iges', buf(only)), MeshError);
});

// ---------------------------------------------------------------------------
// The ceiling, across the family
// ---------------------------------------------------------------------------

