// The three model parsers, against bytes rather than a mock. Every fixture
// is built in the test - a real binary STL laid out to the byte, a real
// GLB with its chunks and padding - because writing these parsers by hand
// was to avoid a dependency, and a fixture from the same code would check
// nothing.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  parseSTL, parseOBJ, parseGLB, parseMesh, parseMTL, applyMaterials,
  defaultUpAxis, meshKind, MeshError, MAX_TRIANGLES, MAX_ELEMENTS,
} from '../web/assets/js/mesh.ts';
import { CAPS, resetCaps } from '../web/assets/js/mesh/shared.ts';
import { isOversize } from '../web/assets/js/consent.ts';

// A unit triangle in the z=0 plane, wound anticlockwise so its normal is +z.
const TRI = {
  a: [0, 0, 0], b: [1, 0, 0], c: [0, 1, 0],
};

const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-5, `${msg}: ${a} vs ${b}`);

// ---------------------------------------------------------------------------
// STL
// ---------------------------------------------------------------------------

function binarySTL(triangles, header = 'a header') {
  const buf = new ArrayBuffer(84 + triangles.length * 50);
  const view = new DataView(buf);
  new Uint8Array(buf).set(new TextEncoder().encode(header.slice(0, 80)), 0);
  view.setUint32(80, triangles.length, true);
  triangles.forEach((t, i) => {
    const at = 84 + i * 50;
    const n = t.normal || [0, 0, 0];
    view.setFloat32(at, n[0], true);
    view.setFloat32(at + 4, n[1], true);
    view.setFloat32(at + 8, n[2], true);
    [t.a, t.b, t.c].forEach((v, k) => {
      view.setFloat32(at + 12 + k * 12, v[0], true);
      view.setFloat32(at + 16 + k * 12, v[1], true);
      view.setFloat32(at + 20 + k * 12, v[2], true);
    });
  });
  return buf;
}

test('a binary STL reads its triangles and its bounds', () => {
  const m = parseSTL(binarySTL([{ ...TRI, normal: [0, 0, 1] }]));
  assert.equal(m.count, 3);
  assert.deepEqual([...m.positions], [0, 0, 0, 1, 0, 0, 0, 1, 0]);
  assert.deepEqual(m.bounds.min, [0, 0, 0]);
  assert.deepEqual(m.bounds.max, [1, 1, 0]);
});

test('a binary STL whose header says "solid" is still binary', () => {
  // Sniffing the leading word sends these files down the ASCII path, where
  // they parse as empty. The length arithmetic doesn't care what the header says.
  const m = parseSTL(binarySTL([{ ...TRI, normal: [0, 0, 1] }], 'solid exported by something'));
  assert.equal(m.count, 3);
});

test('a facet with no normal gets the one its winding implies', () => {
  const m = parseSTL(binarySTL([{ ...TRI, normal: [0, 0, 0] }]));
  near(m.normals[0], 0, 'nx');
  near(m.normals[1], 0, 'ny');
  near(m.normals[2], 1, 'nz');
});

test('normals come out unit length whatever the file said', () => {
  const m = parseSTL(binarySTL([{ ...TRI, normal: [0, 0, 17] }]));
  near(Math.hypot(m.normals[0], m.normals[1], m.normals[2]), 1, 'length');
});

test('an ASCII STL reads the same triangle', () => {
  const text = `solid thing
  facet normal 0 0 1
    outer loop
      vertex 0 0 0
      vertex 1 0 0
      vertex 0 1 0
    endloop
  endfacet
endsolid thing`;
  const m = parseSTL(new TextEncoder().encode(text).buffer);
  assert.equal(m.count, 3);
  assert.deepEqual([...m.positions], [0, 0, 0, 1, 0, 0, 0, 1, 0]);
});

test('an ASCII STL survives exponents and negative numbers', () => {
  const text = `solid s
facet normal 0 0 1
outer loop
vertex -1.5e2 0 0
vertex 1 -2.25 0
vertex 0 1 3E-2
endloop
endfacet
endsolid s`;
  const m = parseSTL(new TextEncoder().encode(text).buffer);
  near(m.positions[0], -150, 'x');
  near(m.positions[4], -2.25, 'y');
  near(m.positions[8], 0.03, 'z');
});

test('an STL with nothing in it is an error, not an empty mesh', () => {
  assert.throws(() => parseSTL(new TextEncoder().encode('solid s\nendsolid s').buffer), MeshError);
});

test('a binary STL that lies about its triangle count is read as ASCII', () => {
  // 84 + 50n is the whole test for binary, so a header claiming a count
  // the length doesn't support must not be trusted to allocate against.
  const buf = new ArrayBuffer(200);
  new DataView(buf).setUint32(80, 4_000_000_000, true);
  assert.throws(() => parseSTL(buf), MeshError);
});

// ---------------------------------------------------------------------------
// OBJ
// ---------------------------------------------------------------------------

test('an OBJ reads faces and one-based indices', () => {
  const m = parseOBJ('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
  assert.equal(m.count, 3);
  assert.deepEqual([...m.positions], [0, 0, 0, 1, 0, 0, 0, 1, 0]);
});

test('an OBJ quad is fanned into two triangles', () => {
  const m = parseOBJ('v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 1 2 3 4\n');
  assert.equal(m.count, 6);
});

test('negative OBJ indices count back from what has been read', () => {
  const m = parseOBJ('v 0 0 0\nv 1 0 0\nv 0 1 0\nf -3 -2 -1\n');
  assert.deepEqual([...m.positions], [0, 0, 0, 1, 0, 0, 0, 1, 0]);
});

test('an OBJ face may name normals, or leave them to be computed', () => {
  const given = parseOBJ('v 0 0 0\nv 1 0 0\nv 0 1 0\nvn 0 1 0\nf 1//1 2//1 3//1\n');
  near(given.normals[1], 1, 'the file said +y');
  const derived = parseOBJ('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
  near(derived.normals[2], 1, 'the winding says +z');
});

test('an OBJ ignores what it cannot draw rather than failing on it', () => {
  const m = parseOBJ([
    '# a comment', 'mtllib thing.mtl', 'o Object', 'g group', 's 1',
    'usemtl red', 'vt 0.5 0.5',
    'v 0 0 0', 'v 1 0 0', 'v 0 1 0', 'f 1/1 2/1 3/1', '',
  ].join('\n'));
  assert.equal(m.count, 3);
});

test('an OBJ with no faces is an error', () => {
  assert.throws(() => parseOBJ('v 0 0 0\nv 1 0 0\n'), MeshError);
});

// ---------------------------------------------------------------------------
// GLB
// ---------------------------------------------------------------------------

/** A real container: header, JSON chunk, BIN chunk, both padded to 4. */
function glb(json, bin) {
  const enc = new TextEncoder();
  const pad = (bytes, filler) => {
    const need = (4 - (bytes.length % 4)) % 4;
    if (!need) return bytes;
    const out = new Uint8Array(bytes.length + need);
    out.set(bytes);
    out.fill(filler, bytes.length);
    return out;
  };
  const j = pad(enc.encode(JSON.stringify(json)), 0x20);   // spaces
  const b = pad(bin, 0);
  const total = 12 + 8 + j.length + 8 + b.length;
  const buf = new ArrayBuffer(total);
  const v = new DataView(buf);
  const u = new Uint8Array(buf);
  v.setUint32(0, 0x46546c67, true);
  v.setUint32(4, 2, true);
  v.setUint32(8, total, true);
  v.setUint32(12, j.length, true);
  v.setUint32(16, 0x4e4f534a, true);
  u.set(j, 20);
  const at = 20 + j.length;
  v.setUint32(at, b.length, true);
  v.setUint32(at + 4, 0x004e4942, true);
  u.set(b, at + 8);
  return buf;
}

/** One triangle: three VEC3 positions, then three unsigned-short indices. */
function triangleGLB(extra = {}) {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const indices = new Uint16Array([0, 1, 2]);
  const bin = new Uint8Array(positions.byteLength + 8);   // 8 = indices, padded
  bin.set(new Uint8Array(positions.buffer), 0);
  bin.set(new Uint8Array(indices.buffer), positions.byteLength);
  return glb({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, ...extra }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: positions.byteLength },
      { buffer: 0, byteOffset: positions.byteLength, byteLength: 6 },
    ],
    buffers: [{ byteLength: bin.length }],
  }, bin);
}

test('a GLB reads its chunks and its indexed geometry', () => {
  const m = parseGLB(triangleGLB());
  assert.equal(m.count, 3);
  assert.deepEqual([...m.positions], [0, 0, 0, 1, 0, 0, 0, 1, 0]);
});

test('a node transform is applied to the geometry under it', () => {
  const m = parseGLB(triangleGLB({ translation: [10, 0, 0], scale: [2, 2, 2] }));
  assert.deepEqual([...m.positions], [10, 0, 0, 12, 0, 0, 10, 2, 0]);
});

test('a node matrix and a TRS reach the same place', () => {
  const trs = parseGLB(triangleGLB({ translation: [1, 2, 3] }));
  const mat = parseGLB(triangleGLB({ matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 2, 3, 1] }));
  assert.deepEqual([...trs.positions], [...mat.positions]);
});

test('a GLB with no geometry is an error', () => {
  const buf = glb({ asset: { version: '2.0' }, scenes: [{ nodes: [] }], scene: 0 }, new Uint8Array(0));
  assert.throws(() => parseGLB(buf), MeshError);
});

/** The triangle again, wearing a picture: normalised ushort UVs, and a PNG's
 *  header, which is all the reader looks at. `edit` breaks or changes the document. */
function picturedGLB({ w = 4, h = 2, edit = () => {} } = {}) {
  const bin = new Uint8Array(72);
  bin.set(new Uint8Array(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]).buffer), 0);
  bin.set(new Uint8Array(new Uint16Array([0, 0, 65535, 0, 0, 65535]).buffer), 36);
  bin.set([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52], 48);
  new DataView(bin.buffer).setUint32(64, w);
  new DataView(bin.buffer).setUint32(68, h);
  const doc = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }],
    images: [{ bufferView: 2, mimeType: 'image/png' }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' },
      { bufferView: 1, componentType: 5123, normalized: true, count: 3, type: 'VEC2' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 36 },
      { buffer: 0, byteOffset: 36, byteLength: 12 },
      { buffer: 0, byteOffset: 48, byteLength: 24 },
    ],
    buffers: [{ byteLength: 72 }],
  };
  edit(doc);
  return glb(doc, bin);
}

test('a GLB hands over its colour picture and where it goes', () => {
  const m = parseGLB(picturedGLB());
  assert.deepEqual([...m.uvs], [0, 0, 1, 0, 0, 1]);
  assert.equal(m.pictures.length, 1);
  assert.equal(m.pictures[0].length, 24);
  const [{ tint, ...skin }] = m.skins;
  assert.deepEqual(skin, { start: 0, count: 3, picture: 0, cutoff: 0, wrapS: 10497, wrapT: 10497 });
  tint.forEach(v => near(v, 1, 'white'));
});

test('a picture moved, sized and turned by KHR_texture_transform lands where the file says', () => {
  const m = parseGLB(picturedGLB({ edit: d => {
    d.materials[0].pbrMetallicRoughness.baseColorTexture.extensions = {
      KHR_texture_transform: { offset: [0.5, 0.25], scale: [2, 4], rotation: Math.PI / 2 },
    };
  } }));
  [0.5, 0.25, 0.5, -1.75, 4.5, 0.25].forEach((v, i) => near(m.uvs[i], v, `uv ${i}`));
});

test('two materials are two runs, and a plain one keeps its colour', () => {
  const m = parseGLB(picturedGLB({ edit: d => {
    const plain = { attributes: { POSITION: 0 }, material: 1 };
    d.meshes[0].primitives.push(plain, plain);
    d.materials.push({ alphaMode: 'MASK', pbrMetallicRoughness: { baseColorFactor: [0, 1, 0.2140411, 1] } });
  } }));
  assert.equal(m.uvs.length, m.count * 2);
  assert.deepEqual(m.skins.map(s => [s.start, s.count, s.picture, s.cutoff]), [[0, 3, 0, 0], [3, 6, -1, 0.5]]);
  m.skins[1].tint.forEach((v, i) => near(v, [0, 1, 0.5][i], `tint ${i}`));
});

test('a picture the file does not really hold leaves the shape, in board ink', () => {
  const broken = {
    'past the end': d => { d.bufferViews[2].byteLength = 4000; },
    'before the start': d => { d.bufferViews[2].byteOffset = -8; },
    'no such view': d => { d.images[0].bufferView = 99; },
    'no such image': d => { d.textures[0].source = 99; },
    'not a picture': d => { d.images[0].bufferView = 0; },
    'in another file': d => { d.images[0] = { uri: 'skin.png' }; },
    'bad base64': d => { d.images[0] = { uri: 'data:image/png;base64,%%%' }; },
    'no UVs': d => { delete d.meshes[0].primitives[0].attributes.TEXCOORD_0; },
  };
  for (const [what, edit] of Object.entries(broken)) {
    const m = parseGLB(picturedGLB({ edit }));
    assert.equal(m.count, 3, what);
    assert.equal(m.skins, undefined, what);
  }
});

test('a picture too large to decode is a question, and a yes opens it', () => {
  const huge = picturedGLB({ w: 20000, h: 20000 });
  assert.throws(() => parseMesh('glb', huge), isOversize);
  assert.equal(parseMesh('glb', huge, undefined, true).pictures.length, 1);
});

test('a truncated GLB is refused rather than read past its end', () => {
  const full = triangleGLB();
  assert.throws(() => parseGLB(full.slice(0, full.byteLength - 20)), MeshError);
});

test('a glTF pointing at an external buffer says so', () => {
  const doc = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
    buffers: [{ uri: 'scene.bin', byteLength: 36 }],
  };
  const bytes = new TextEncoder().encode(JSON.stringify(doc)).buffer;
  assert.throws(() => parseGLB(bytes), /separate file/);
});

test('a node graph with a cycle in it terminates', () => {
  const doc = {
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }],
    nodes: [{ children: [1] }, { children: [0] }],
  };
  const bytes = new TextEncoder().encode(JSON.stringify(doc)).buffer;
  // No geometry, so the error is honest - and crucially arrives, rather
  // than the walk running until the stack gives out.
  assert.throws(() => parseGLB(bytes), MeshError);
});

test('something that is not a glTF at all is refused', () => {
  assert.throws(() => parseGLB(new TextEncoder().encode('hello').buffer), MeshError);
});

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

test('meshKind picks a parser from the extension', () => {
  assert.equal(meshKind('part.stl'), 'stl');
  assert.equal(meshKind('PART.STL'), 'stl');
  assert.equal(meshKind('scene.glb'), 'glb');
  assert.equal(meshKind('scene.gltf'), 'glb');
  assert.equal(meshKind('thing.obj'), 'obj');
  assert.equal(meshKind('photo.jpg'), null);
  assert.equal(meshKind('noextension'), null);
  assert.equal(meshKind(''), null);
});

test('parseMesh dispatches, and refuses a kind it does not have', () => {
  assert.equal(parseMesh('obj', new TextEncoder().encode('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3').buffer).count, 3);
  assert.throws(() => parseMesh('ply', new ArrayBuffer(8)), MeshError);
});

// ---------------------------------------------------------------------------
// Which way is up
// ---------------------------------------------------------------------------
//
// STL is Z-up and the viewer is Y-up, so parseMesh() stands STL geometry up
// on the way through and leaves the other two alone - the difference
// between a part on its feet and on its back, invisible to the renderer.

test('parseMesh stands a Z-up STL upright, points and box together', () => {
  // A triangle standing up the Z axis, which is what "up" means in an STL.
  const tall = { a: [0, 0, 0], b: [1, 0, 0], c: [0, 0, 4], normal: [0, -1, 0] };
  const m = parseMesh('stl', binarySTL([tall]));

  // Negating a coordinate of zero gives -0, the same number but a
  // different value to deepEqual - flattened since "the sign of nothing"
  // isn't a property worth asserting.
  const flat = a => [...a].map(n => (n === 0 ? 0 : n));

  // (x, y, z) -> (x, z, -y): the height moves out of Z and into Y.
  assert.deepEqual(flat(m.positions), [0, 0, 0, 1, 0, 0, 0, 4, 0]);
  assert.deepEqual(flat(m.normals).slice(0, 3), [0, 0, 1]);

  // The box must travel with the points: the renderer frames from bounds
  // alone, so geometry standing up with a box that didn't would be framed
  // from the wrong place.
  assert.deepEqual(flat(m.bounds.min), [0, 0, 0]);
  assert.deepEqual(flat(m.bounds.max), [1, 4, 0]);

  // The box must still be the box: every point inside it, on every axis.
  for (let i = 0; i < m.positions.length; i += 3) {
    for (const k of [0, 1, 2]) {
      assert.ok(m.positions[i + k] >= m.bounds.min[k] - 1e-6
             && m.positions[i + k] <= m.bounds.max[k] + 1e-6,
        `point ${i / 3} is outside the bounds on axis ${k}`);
    }
  }
});

test('the rotation is a rotation: nothing is stretched or mirrored', () => {
  const tri = { a: [1, 2, 3], b: [-4, 0.5, 2], c: [0, -3, 7], normal: [0, 1, 0] };
  const raw = parseSTL(binarySTL([tri]));
  const up = parseMesh('stl', binarySTL([tri]));
  const edge = (p, i, j) => Math.hypot(
    p[i * 3] - p[j * 3], p[i * 3 + 1] - p[j * 3 + 1], p[i * 3 + 2] - p[j * 3 + 2]);
  for (const [i, j] of [[0, 1], [1, 2], [2, 0]]) {
    near(edge(raw.positions, i, j), edge(up.positions, i, j), `edge ${i}-${j} changed length`);
  }
  // Normals stay unit length - rotated, not transformed by something with
  // a hidden scale.
  near(Math.hypot(up.normals[0], up.normals[1], up.normals[2]), 1, 'normal length');
});

test('OBJ defaults to Z-up, and the default can be overridden', () => {
  // OBJ's up-axis is the one guess in this file: the format says nothing,
  // CAD and scanning tools write Z-up, Blender writes Y-up. Z-up is the
  // default since it's the company OBJ keeps beside STL, and being wrong
  // is recoverable - `meta.upAxis` reaches this argument.
  const src = new TextEncoder().encode('v 0 0 0\nv 1 0 0\nv 0 0 5\nf 1 2 3').buffer;
  const flat = a => [...a].map(n => (n === 0 ? 0 : n));

  const guessed = parseMesh('obj', src);
  assert.deepEqual(flat(guessed.positions), [0, 0, 0, 1, 0, 0, 0, 5, 0]);
  assert.deepEqual(flat(guessed.bounds.max), [1, 5, 0]);

  const asWritten = parseMesh('obj', src, 'y');
  assert.deepEqual(flat(asWritten.positions), [0, 0, 0, 1, 0, 0, 0, 0, 5]);
  assert.deepEqual(flat(asWritten.bounds.max), [1, 0, 5]);

  // An STL can be told it was Y-up all along, for an exporter that wrote
  // one from a Y-up scene.
  const stl = parseMesh('stl', binarySTL([{ a: [0, 0, 0], b: [1, 0, 0], c: [0, 0, 5] }]), 'y');
  assert.deepEqual(flat(stl.positions), [0, 0, 0, 1, 0, 0, 0, 0, 5]);

  // A value that is neither falls back to the format's default rather than
  // doing something arbitrary - it arrives from meta in someone's .mbrd.
  for (const junk of [null, undefined, '', 'up', 42]) {
    assert.deepEqual(flat(parseMesh('obj', src, junk).positions),
      flat(guessed.positions), `upAxis ${JSON.stringify(junk)} was not ignored`);
  }
});

test('glTF is left exactly as it was, because its spec settles the question', () => {
  assert.equal(defaultUpAxis('glb'), 'y');
  assert.equal(defaultUpAxis('obj'), 'z');
  assert.equal(defaultUpAxis('stl'), 'z');
});

// ---------------------------------------------------------------------------
// OBJ colour
// ---------------------------------------------------------------------------
//
// Two independent sources; a model may use either, both, or neither. The
// buffer must line up 1:1 with the positions - three floats per triangle
// vertex, face emission order - since the renderer draws the whole mesh in
// one call with no index of its own, so a right-length but wrong-order
// colour array renders as plausible nonsense.

const obj = s => parseOBJ(new TextEncoder().encode(s).buffer);

test('embedded per-vertex colours are read off the v lines', () => {
  // The unofficial `v x y z r g b`, what scanners and photogrammetry tools
  // write. Three vertices, three colours, one triangle.
  const m = obj([
    'v 0 0 0 1 0 0',
    'v 1 0 0 0 1 0',
    'v 0 1 0 0 0 1',
    'f 1 2 3',
  ].join('\n'));
  assert.equal(m.colors.length, m.positions.length);
  assert.deepEqual([...m.colors], [1, 0, 0, 0, 1, 0, 0, 0, 1]);
});

test('a vertex without a colour is white, so the array stays parallel', () => {
  // Mixed breaks a parser that only pushes when it sees six numbers: the
  // colours slide out of step with the vertices, painting every face
  // after the first with someone else's colour.
  const m = obj(['v 0 0 0', 'v 1 0 0 0 1 0', 'v 0 1 0', 'f 1 2 3'].join('\n'));
  assert.deepEqual([...m.colors], [1, 1, 1, 0, 1, 0, 1, 1, 1]);
});

test('a plain OBJ has no colours at all', () => {
  // Null rather than an array of white: the renderer switches on it, and a
  // model saying nothing about colour must come out in the board's ink.
  const m = obj(['v 0 0 0', 'v 1 0 0', 'v 0 1 0', 'f 1 2 3'].join('\n'));
  assert.equal(m.colors, null);
  assert.equal(m.mtllib, null);
  assert.equal(m.triMat, null);
});

test('colours follow a fan triangulation', () => {
  // A quad becomes two triangles sharing vertex 1, so its colour must
  // appear in both - catches a colour buffer built per-vertex instead of
  // per-triangle-corner.
  const m = obj([
    'v 0 0 0 1 0 0',
    'v 1 0 0 0 1 0',
    'v 1 1 0 0 0 1',
    'v 0 1 0 1 1 0',
    'f 1 2 3 4',
  ].join('\n'));
  assert.equal(m.count, 6);
  assert.deepEqual([...m.colors].slice(0, 3), [1, 0, 0]);
  assert.deepEqual([...m.colors].slice(9, 12), [1, 0, 0]);
  assert.deepEqual([...m.colors].slice(15, 18), [1, 1, 0]);
});

test('usemtl and mtllib are carried out for the caller to resolve', () => {
  const m = obj([
    'mtllib parts.mtl',
    'v 0 0 0', 'v 1 0 0', 'v 0 1 0', 'v 0 0 1',
    'usemtl red',
    'f 1 2 3',
    'usemtl blue',
    'f 1 2 4',
  ].join('\n'));
  assert.equal(m.mtllib, 'parts.mtl');
  assert.deepEqual(m.triMat, ['red', 'blue']);
  assert.equal(m.colors, null, 'a material name is not a colour on its own');
});

test('a .mtl yields its diffuse colours and skips what is not one', () => {
  const mats = parseMTL([
    'newmtl red',
    'Ka 0.1 0.1 0.1',
    'Kd 1 0 0',
    'newmtl blue',
    'Kd 0 0 1',
    'newmtl textured',
    'map_Kd wood.png',
    'newmtl spectral',
    'Kd spectral file.rfl 1.0',
  ].join('\n'));
  assert.deepEqual(mats.get('red'), [1, 0, 0]);
  assert.deepEqual(mats.get('blue'), [0, 0, 1]);
  // Present but colourless, different from absent - the mesh falls back
  // to the board's ink for these, not black.
  assert.equal(mats.get('textured'), null);
  // `Kd spectral <file>` is legal and isn't three floats - parsed as one
  // it would be NaN, which draws as black.
  assert.equal(mats.get('spectral'), null);
});

test('materials bake into the mesh, one colour per triangle', () => {
  const m = obj([
    'mtllib p.mtl',
    'v 0 0 0', 'v 1 0 0', 'v 0 1 0', 'v 0 0 1',
    'usemtl red', 'f 1 2 3',
    'usemtl blue', 'f 1 2 4',
  ].join('\n'));
  assert.ok(applyMaterials(m, parseMTL('newmtl red\nKd 1 0 0\nnewmtl blue\nKd 0 0 1')));
  assert.equal(m.colors.length, m.positions.length);
  // All three corners of triangle one are red, all three of two are blue.
  assert.deepEqual([...m.colors].slice(0, 9), [1, 0, 0, 1, 0, 0, 1, 0, 0]);
  assert.deepEqual([...m.colors].slice(9, 18), [0, 0, 1, 0, 0, 1, 0, 0, 1]);
});

test('a triangle whose material resolved to nothing stays white, not black', () => {
  // Zero is Float32Array's default and the one value that must not
  // survive: an unmatched material would render as a black facet in the
  // middle of a coloured part, reading as a hole.
  const m = obj([
    'v 0 0 0', 'v 1 0 0', 'v 0 1 0', 'v 0 0 1',
    'usemtl red', 'f 1 2 3',
    'usemtl missing', 'f 1 2 4',
  ].join('\n'));
  assert.ok(applyMaterials(m, parseMTL('newmtl red\nKd 1 0 0')));
  assert.deepEqual([...m.colors].slice(9, 18), [1, 1, 1, 1, 1, 1, 1, 1, 1]);
});

test('a library that colours nothing leaves the mesh alone', () => {
  // False, no colours attached - the card falls back to the palette, not
  // the grey a "default material" would give it.
  const m = obj(['v 0 0 0', 'v 1 0 0', 'v 0 1 0', 'usemtl red', 'f 1 2 3'].join('\n'));
  assert.equal(applyMaterials(m, parseMTL('newmtl other\nKd 1 0 0')), false);
  assert.equal(m.colors, null);
  assert.equal(applyMaterials(m, new Map()), false);
});

test('embedded colours win over a material library', () => {
  // The file's own per-vertex answer is more specific than a name pointing
  // at a second file, and parseOBJ attaches it, so applyMaterials is never
  // reached here. The precedence is a decision, not an accident.
  const m = obj([
    'mtllib p.mtl',
    'v 0 0 0 1 0 0', 'v 1 0 0 1 0 0', 'v 0 1 0 1 0 0',
    'usemtl blue', 'f 1 2 3',
  ].join('\n'));
  assert.deepEqual([...m.colors].slice(0, 3), [1, 0, 0]);
});

test('colours outside 0-1 are clamped rather than passed to the shader', () => {
  // 0-255 colours turn up in the wild, and 255 in a float attribute blows a
  // facet out to white, taking its neighbours' shading with it. Clamped,
  // not rescaled: guessing the scale would make a legitimately bright
  // model dark.
  const m = obj(['v 0 0 0 255 -3 0.5', 'v 1 0 0', 'v 0 1 0', 'f 1 2 3'].join('\n'));
  assert.deepEqual([...m.colors].slice(0, 3), [1, 0, 0.5]);
});

test('the triangle ceiling is a number a card could plausibly be asked for', () => {
  // Guards against someone "tidying" it to 100. Both ends: a ceiling
  // raised out of the way is the same as no ceiling.
  assert.ok(MAX_TRIANGLES >= 1_000_000, `MAX_TRIANGLES is ${MAX_TRIANGLES} - too low for a real model`);
  assert.ok(MAX_TRIANGLES <= 20_000_000, `MAX_TRIANGLES is ${MAX_TRIANGLES} - that is not a ceiling`);
});

// ---------------------------------------------------------------------------
// glTF hostile-input guards (AUD-06)
//
// parseGLB accepts a bare glTF JSON document as well as a GLB container, so
// a fixture is just an object encoded to bytes, with no binary chunk to assemble.
// ---------------------------------------------------------------------------

const gltfBytes = doc => new TextEncoder().encode(JSON.stringify(doc)).buffer;

test('a small embedded glTF still parses through the new guards', () => {
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const b64 = Buffer.from(pos.buffer).toString('base64');
  const mesh = parseGLB(gltfBytes({
    accessors: [{ type: 'VEC3', componentType: 5126, count: 3, bufferView: 0 }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
    buffers: [{ byteLength: 36, uri: 'data:application/octet-stream;base64,' + b64 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
  }));
  assert.equal(mesh.positions.length, 9);
});

test('an accessor that declares an implausible count is refused before it allocates', () => {
  assert.throws(() => parseGLB(gltfBytes({
    accessors: [{ type: 'VEC3', componentType: 5126, count: MAX_ELEMENTS + 1, bufferView: 0 }],
    bufferViews: [{ buffer: 0, byteLength: 12 }],
    buffers: [{ byteLength: 12 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
    // Still refused before it allocates (AUD-06). A buffer with no bytes in
    // the file cannot hold the count, so it is corruption and nobody is asked
    // to lift a ceiling for it; the ceiling is for data that is there (the
    // MAT4 test below).
  })), err => err instanceof MeshError && !isOversize(err));
});

test('a non-integer accessor count is refused rather than truncated', () => {
  assert.throws(() => parseGLB(gltfBytes({
    accessors: [{ type: 'VEC3', componentType: 5126, count: 1.5, bufferView: 0 }],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    buffers: [{ byteLength: 36 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
  })), /implausible amount of geometry/);
});

test('a deep acyclic node chain is refused instead of overflowing the stack', () => {
  const N = 5000;   // past MAX_NODE_DEPTH; recursion would blow up here
  const nodes = Array.from({ length: N }, (_, i) => (i < N - 1 ? { children: [i + 1] } : {}));
  assert.throws(() => parseGLB(gltfBytes({ nodes, scenes: [{ nodes: [0] }] })),
    /nested too deeply/);
});

// ---------------------------------------------------------------------------
// The rest of the accessor's arithmetic
//
// The three guards above (AUD-06) cover one shape of accessor: VEC3 float,
// present bufferView, count out of range. Everything else an accessor can
// lie about was untested, which is why the count guard could be off by the
// component multiplier for so long without reddening anything.
// ---------------------------------------------------------------------------

/** A whole document around one accessor, so a fixture is one object. */
const around = (accessor, extra = {}) => gltfBytes({
  accessors: [accessor],
  bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
  buffers: [{ byteLength: 36, uri: 'data:application/octet-stream;base64,' + 'A'.repeat(48) }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
  nodes: [{ mesh: 0 }],
  scenes: [{ nodes: [0] }],
  ...extra,
});

test('a negative accessor count is refused', () => {
  assert.throws(() => parseGLB(around({ type: 'VEC3', componentType: 5126, count: -1, bufferView: 0 })),
    /implausible amount of geometry/);
});

test('a bufferView naming a buffer that is not there is refused', () => {
  assert.throws(() => parseGLB(around(
    { type: 'VEC3', componentType: 5126, count: 3, bufferView: 0 },
    { bufferViews: [{ buffer: 9, byteLength: 36 }] },
  )), /refers to data that is not in the file/);
});

test('an unknown componentType is not read as some other type', () => {
  // READERS has no entry, so the accessor yields null instead of being
  // read at whatever width was lying around - a POSITION reading as
  // nothing leaves the model with no geometry, hence the refusal.
  assert.throws(() => parseGLB(around({ type: 'VEC3', componentType: 9999, count: 3, bufferView: 0 })),
    /no geometry in it/);
});

test('an unknown accessor type is not read as some other type', () => {
  assert.throws(() => parseGLB(around({ type: 'VEC9', componentType: 5126, count: 3, bufferView: 0 })),
    /no geometry in it/);
});

test('a count that reads past the real buffer is refused, not read short', () => {
  // The truncation guard: the declared count needs more bytes than the
  // buffer has. `subarray` would quietly hand back the short remainder and
  // render wrong instead of refusing.
  //
  // The *declared* byteLength of a bufferView doesn't bound the read - the
  // buffer's real length does - so a view claiming 3600 bytes over a
  // 36-byte buffer is harmless. It's the count that has to be caught.
  assert.throws(() => parseGLB(around(
    { type: 'VEC3', componentType: 5126, count: 300, bufferView: 0 },
    { bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 3600 }] },
  )), /truncated/);
});

test('an accessor byteOffset that runs past the view is refused', () => {
  assert.throws(() => parseGLB(around(
    { type: 'VEC3', componentType: 5126, count: 3, bufferView: 0, byteOffset: 30 },
  )), /truncated/);
});

test('a malformed data URI is refused rather than decoded', () => {
  assert.throws(() => parseGLB(around(
    { type: 'VEC3', componentType: 5126, count: 3, bufferView: 0 },
    { buffers: [{ byteLength: 36, uri: 'data:application/octet-stream;base64' }] },
  )), /malformed data URI/);
});

// The MAX_BUFFER_BYTES ceiling (512MB) has no test here on purpose: reaching
// it needs a base64 body of about 683 million characters, and V8 refuses to
// build a string that long.

test('an index outside the position count does not read past the array', () => {
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const idx = new Uint16Array([0, 1, 99]);
  const bin = new Uint8Array(pos.byteLength + idx.byteLength);
  bin.set(new Uint8Array(pos.buffer), 0);
  bin.set(new Uint8Array(idx.buffer), pos.byteLength);
  const b64 = Buffer.from(bin).toString('base64');

  const build = () => parseGLB(gltfBytes({
    accessors: [
      { type: 'VEC3', componentType: 5126, count: 3, bufferView: 0 },
      { type: 'SCALAR', componentType: 5123, count: 3, bufferView: 1 },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: pos.byteLength },
      { buffer: 0, byteOffset: pos.byteLength, byteLength: idx.byteLength },
    ],
    buffers: [{ byteLength: bin.length, uri: 'data:application/octet-stream;base64,' + b64 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
  }));

  // Either refused outright or dropped - must not emit a triangle whose
  // vertex reads past the end of the positions.
  let mesh = null;
  try { mesh = build(); } catch { /* a refusal is a fine answer */ }
  if (mesh) {
    for (let i = 0; i < mesh.positions.length; i++) {
      assert.ok(Number.isFinite(mesh.positions[i]), 'a vertex came back non-finite');
    }
  }
});

test('an accessor counting past the bytes it names is corruption, not a question', () => {
  // 356 bytes that allocated 366MiB, measured, and then asked whether to
  // allow it: the count was judged against the ceiling before anybody looked
  // for the data. A 4-byte buffer holds no six million matrices.
  assert.throws(() => parseGLB(gltfBytes({
    accessors: [{ type: 'MAT4', componentType: 5126, count: 6_000_000, bufferView: 0 }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 4 }],
    buffers: [{ byteLength: 4, uri: 'data:application/octet-stream;base64,AAAAAA==' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
  })), err => err instanceof MeshError && !isOversize(err) && /truncated/.test(err.message));
});

test('a MAT4 accessor whose data is there is bounded by what it allocates, not by its count', () => {
  // The count guard bounds `acc.count`, but allocation is `count * comps` and
  // comps is 16 for a MAT4. Two real matrices against a line of 20 values.
  const bytes = Buffer.alloc(2 * 16 * 4);
  CAPS.elem = 20;
  try {
    assert.throws(() => parseGLB(gltfBytes({
      accessors: [{ type: 'MAT4', componentType: 5126, count: 2, bufferView: 0 }],
      bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: bytes.length }],
      buffers: [{ byteLength: bytes.length, uri: 'data:application/octet-stream;base64,' + bytes.toString('base64') }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      nodes: [{ mesh: 0 }],
      scenes: [{ nodes: [0] }],
    })), err => isOversize(err));
  } finally {
    resetCaps();
  }
});

test('an accessor with no bufferView cannot claim gigabytes it does not carry', () => {
  // Legal - a view-less accessor is defined as all zeroes and is how a
  // sparse one starts, bounded by nothing in the document or on disk.
  // Worse, the array was built before the view was checked, so the cost
  // was paid once per primitive naming it: forty primitives against one
  // `{type:'MAT4', count:6000000}` asked for 384MB forty times from a
  // 1.4KB file, and MAX_TRIANGLES never came near it.
  assert.throws(() => parseGLB(gltfBytes({
    accessors: [{ type: 'MAT4', componentType: 5126, count: 6_000_000 }],
    meshes: [{ primitives: Array.from({ length: 40 }, () => ({ attributes: { POSITION: 0 } })) }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
  })), /declares data it does not contain|vertex values in one array/);
});

test('a small view-less accessor is still legal', () => {
  // The guard must not refuse the thing it's named after: a sparse base is
  // a handful of vertices defined as zeroes, and those files must keep
  // opening. Three vertices at the origin is a degenerate triangle, not an error.
  const mesh = parseGLB(gltfBytes({
    accessors: [{ type: 'VEC3', componentType: 5126, count: 3 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
  }));
  assert.equal(mesh.positions.length, 9);
  assert.ok([...mesh.positions].every(n => n === 0), 'a view-less accessor is zeroes');
});

test('a negative component is read as negative, not as four billion', () => {
  // A conformant glTF 2.0 file with a signed SHORT accessor - core glTF,
  // what every quantising exporter emits. The readers were always right;
  // the destination was a Uint32Array for anything non-float, so every
  // negative wrapped to about 4.29 billion - a signed NORMAL lit the model
  // from the wrong side, a quantized POSITION made noise instead of a refusal.
  const pos = new Int16Array([-100, 0, 0, 100, 0, 0, 0, 100, 0]);
  const b64 = Buffer.from(new Uint8Array(pos.buffer)).toString('base64');
  const mesh = parseGLB(gltfBytes({
    accessors: [{ type: 'VEC3', componentType: 5122, count: 3, bufferView: 0 }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: pos.byteLength }],
    buffers: [{ byteLength: pos.byteLength, uri: 'data:application/octet-stream;base64,' + b64 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    nodes: [{ mesh: 0 }],
    scenes: [{ nodes: [0] }],
  }));
  assert.ok(Math.min(...mesh.positions) < 0,
    `no negative coordinate survived: ${[...mesh.positions].slice(0, 3)}`);
  assert.ok(Math.max(...mesh.positions) < 1e6, 'a component wrapped into the billions');
});

test('a node matrix that is not sixteen numbers is refused, not multiplied', () => {
  // `"matrix": [1, 2]` made every read past index 1 undefined and the
  // subtree's vertices NaN - grow() ignores NaN, so `bounds` kept whatever
  // a sibling set. The model rendered as garbage instead of earning a refusal.
  const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const b64 = Buffer.from(new Uint8Array(pos.buffer)).toString('base64');
  const doc = matrix => gltfBytes({
    accessors: [{ type: 'VEC3', componentType: 5126, count: 3, bufferView: 0 }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
    buffers: [{ byteLength: 36, uri: 'data:application/octet-stream;base64,' + b64 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    nodes: [{ mesh: 0, matrix }],
    scenes: [{ nodes: [0] }],
  });
  for (const junk of [[1, 2], [], 'matrix', Array(16).fill(NaN), Array(17).fill(1)]) {
    const mesh = parseGLB(doc(junk));
    for (const n of mesh.positions) {
      assert.ok(Number.isFinite(n), `${JSON.stringify(junk).slice(0, 20)} produced ${n}`);
    }
  }
  // A real one still applies.
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  assert.equal(parseGLB(doc(identity)).positions.length, 9);
});

test('a scrambled GLB JSON chunk earns a sentence, not a SyntaxError', () => {
  const json = new TextEncoder().encode('{"asset":');
  const total = 12 + 8 + json.length;
  const buf = new ArrayBuffer(total);
  const dv = new DataView(buf);
  dv.setUint32(0, 0x46546c67, true);        // 'glTF'
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, json.length, true);
  dv.setUint32(16, 0x4e4f534a, true);       // 'JSON'
  new Uint8Array(buf).set(json, 20);
  assert.throws(() => parseGLB(buf), /not a glTF file/);
});
