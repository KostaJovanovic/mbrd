// 3MF: an OPC package (ZIP of XML). Walks <build> to resolve object, component
// and mesh chains with composed transforms; p:path (production extension) loads
// further model documents. Colour from <basematerials> and <colorgroup>. Not
// read: textures, composites, beam lattices, slices, metadata. Vertices are
// scanned, not tree-built: one element each is too many nodes.

import {
  MeshError, MeshBuild, type Mesh, hexRGB,
} from './shared.ts';
import { readZip, type ZipFile } from './zip.ts';
import { scanXML, type XmlAttrs } from './xml.ts';

/** How deep a component chain may nest. A real assembly is three or four levels;
 *  this is the guard against a package that refers to itself. */
const MAX_DEPTH = 64;

/** How many object resolutions one package may perform. Depth alone does not
 *  bound a shallow DAG where every object names the same twenty children. */
const MAX_RESOLVES = 200_000;

/** How many model documents one package may pull in through the production
 *  extension. The biggest plates in the wild are a few hundred parts. */
const MAX_PARTS = 2_000;

type Component = { objectid: string; path: string; transform: number[] | null };

// Numbers per triangle in `MeshData.tris`: three vertex indices, colour group,
// property index. Flat, because a plate can carry a million triangles.
const STRIDE = 5;

type MeshData = {
  verts: number[];
  /** `STRIDE` numbers a triangle, with -1 for anything the file left out. */
  tris: number[];
  pid: string;
};

type Obj = {
  mesh: MeshData | null;
  components: Component[];
  /** The object's own default colour, from its `pid`/`pindex`. */
  pid: string;
  pindex: number;
};

type Doc = {
  objects: Map<string, Obj>;
  items: Component[];
  /** Property group id -> the colours in it, in index order. */
  groups: Map<string, (number[] | null)[]>;
  // The group ids a triangle's interned key indexes into. Per document: a shared
  // table would only grow.
  keys: string[];
};

export function parse3MF(bytes: ArrayBuffer): Mesh {
  const zip = readZip(new Uint8Array(bytes));
  const rootPath = findRootModel(zip);
  const docs = new Map<string, Doc>();

  let partsRead = 0;
  const docAt = (path: string): Doc => {
    const key = normalize(path);
    const had = docs.get(key);
    if (had) return had;
    if (++partsRead > MAX_PARTS) throw new MeshError('This 3MF has more model parts than a build has');
    const entry = zip.get(key) || zip.get(key.replace(/^\//, ''));
    if (!entry) throw new MeshError('This 3MF refers to a model part it does not contain');
    const doc = readModel(new TextDecoder().decode(entry.read()));
    docs.set(key, doc);
    return doc;
  };

  const root = docAt(rootPath);
  const build = new MeshBuild();
  let resolves = 0;

  const emit = (ref: Component, from: string, m: number[], depth: number) => {
    if (++resolves > MAX_RESOLVES) throw new MeshError('This 3MF has more parts on its plate than a build has');
    if (depth > MAX_DEPTH) throw new MeshError('This 3MF nests its components too deeply');
    const path = ref.path ? normalize(ref.path) : from;
    const doc = path === from ? docAt(from) : docAt(path);
    const obj = doc.objects.get(ref.objectid);
    // A build item naming an object that is not there is a broken package and
    // not a broken reader; the rest of the plate is still worth drawing.
    if (!obj) return;
    const M = ref.transform ? compose(ref.transform, m) : m;
    if (obj.mesh) addMesh(build, obj.mesh, M, doc, obj);
    for (const child of obj.components) emit(child, path, M, depth + 1);
  };

  // A package with no `<build>` turns up from converters: draw every object in
  // the root document.
  const items = root.items.length
    ? root.items
    : [...root.objects.keys()].map(id => ({ objectid: id, path: '', transform: null }));

  for (const item of items) emit(item, normalize(rootPath), IDENTITY, 0);
  if (!build.count) throw new MeshError('This 3MF has no geometry on its build plate');
  return build.done();
}

/** A `<component>` and a build `<item>` say the same three things. */
const partOf = (a: XmlAttrs): Component => ({
  objectid: a.objectid || '',
  path: a.path || '',
  transform: matrix(a.transform),
});

// --- The package ---

const START_PART = 'startpart';

// The model entry: the StartPart relationship in `_rels/.rels` first, since a
// package may rename it, then the conventional `3D/3dmodel.model`.
function findRootModel(zip: Map<string, ZipFile>) {
  const rels = zip.get('_rels/.rels');
  if (rels) {
    let found = '';
    try {
      scanXML(new TextDecoder().decode(rels.read()), {
        open(name, attrs) {
          if (found || name !== 'relationship') return;
          const type = (attrs.type || '').toLowerCase();
          if (type.endsWith(START_PART) || type.endsWith('/3dmodel')) found = attrs.target || '';
        },
      });
    } catch { /* a damaged relationship part falls through to the convention */ }
    if (found) return found;
  }
  for (const name of ['3D/3dmodel.model', '3d/3dmodel.model']) {
    if (zip.has(name)) return name;
  }
  // Last resort: any .model in the package.
  for (const name of zip.keys()) {
    if (name.toLowerCase().endsWith('.model')) return name;
  }
  throw new MeshError('This 3MF has no model in it');
}

/** OPC paths are absolute with a leading slash; ZIP entry names are not. */
const normalize = (p: string) => p.replace(/\\/g, '/').replace(/^\/+/, '');

// --- One model document ---

// Read a `.model` in one pass. A colour group may be declared after the object
// that names it, so triangles keep raw references and colours resolve after.
function readModel(text: string): Doc {
  const objects = new Map<string, Obj>();
  const items: Component[] = [];
  const groups = new Map<string, (number[] | null)[]>();
  const keys: string[] = [];
  const keyIndex = new Map<string, number>();

  // A triangle's property group (its own `pid` or its object's), interned as a
  // small integer because the triangle list is flat numbers.
  const intern = (id: string) => {
    if (!id) return -1;
    const had = keyIndex.get(id);
    if (had !== undefined) return had;
    keys.push(id);
    keyIndex.set(id, keys.length - 1);
    return keys.length - 1;
  };

  let obj: Obj | null = null;
  let mesh: MeshData | null = null;
  let group: (number[] | null)[] | null = null;
  let inVertices = false;
  let inTriangles = false;

  scanXML(text, {
    open(name, a) {
      switch (name) {
        case 'object': {
          const id = a.id || '';
          obj = { mesh: null, components: [], pid: a.pid || '', pindex: intOr(a.pindex, -1) };
          if (id) objects.set(id, obj);
          break;
        }
        case 'mesh':
          if (!obj) break;
          mesh = { verts: [], tris: [], pid: obj.pid };
          obj.mesh = mesh;
          break;
        case 'vertices': inVertices = true; break;
        case 'triangles': inTriangles = true; break;
        case 'vertex':
          if (inVertices && mesh) mesh.verts.push(+a.x, +a.y, +a.z);
          break;
        case 'triangle': {
          if (!inTriangles || !mesh) break;
          // `pid` on a triangle overrides the object's.
          mesh.tris.push(
            intOr(a.v1, -1), intOr(a.v2, -1), intOr(a.v3, -1),
            intern(a.pid || mesh.pid), intOr(a.p1, -1),
          );
          break;
        }
        case 'component':
          obj?.components.push(partOf(a));
          break;
        case 'item':
          items.push(partOf(a));
          break;
        case 'basematerials':
        case 'colorgroup':
          group = [];
          if (a.id) groups.set(a.id, group);
          break;
        case 'base':
          if (group) group.push(hexRGB(a.displaycolor));
          break;
        case 'color':
          if (group) group.push(hexRGB(a.color));
          break;
        default: break;
      }
    },
    close(name) {
      if (name === 'vertices') inVertices = false;
      else if (name === 'triangles') inTriangles = false;
      else if (name === 'mesh') mesh = null;
      else if (name === 'object') { obj = null; mesh = null; }
      else if (name === 'basematerials' || name === 'colorgroup') group = null;
    },
  });

  return { objects, items, groups, keys };
}

// --- Emitting ---

function addMesh(build: MeshBuild, mesh: MeshData, m: number[], doc: Doc, obj: Obj) {
  const { verts, tris } = mesh;
  const vertN = (verts.length / 3) | 0;
  const own = obj.pid ? doc.groups.get(obj.pid) : null;

  for (let t = 0; t + STRIDE <= tris.length; t += STRIDE) {
    const a = tris[t], b = tris[t + 1], c = tris[t + 2];
    if (!(a >= 0 && a < vertN && b >= 0 && b < vertN && c >= 0 && c < vertN)) {
      throw new MeshError('This 3MF refers to vertices it does not contain');
    }
    const key = tris[t + 3];
    const from = (key >= 0 ? doc.groups.get(doc.keys[key]) : null) || own;
    const want = tris[t + 4] >= 0 ? tris[t + 4] : obj.pindex;
    // One colour per face, from p1, which is what slicers write.
    const rgb = from ? from[want >= 0 ? want : 0] || null : null;
    const p = xf(verts, a, m), q = xf(verts, b, m), r = xf(verts, c, m);
    build.tri(p[0], p[1], p[2], q[0], q[1], q[2], r[0], r[1], r[2], rgb);
  }
}

function xf(verts: number[], i: number, m: number[]) {
  const x = verts[i * 3], y = verts[i * 3 + 1], z = verts[i * 3 + 2];
  return [
    x * m[0] + y * m[3] + z * m[6] + m[9],
    x * m[1] + y * m[4] + z * m[7] + m[10],
    x * m[2] + y * m[5] + z * m[8] + m[11],
  ];
}

// --- Transforms ---
// Twelve numbers: three basis rows then a translation row; the fourth column
// (0,0,0,1) is implicit. Points are row vectors (`p * M`), so `compose(a, b)`
// is a first, then b.

const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

function matrix(raw: string | undefined): number[] | null {
  if (!raw) return null;
  const n = raw.trim().split(/\s+/).map(Number);
  if (n.length !== 12 || n.some(v => !Number.isFinite(v))) return null;
  return n;
}

function compose(a: number[], b: number[]) {
  const out = new Array(12);
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 3; col++) {
      out[row * 3 + col] =
        a[row * 3] * b[col] +
        a[row * 3 + 1] * b[3 + col] +
        a[row * 3 + 2] * b[6 + col] +
        (row === 3 ? b[9 + col] : 0);
    }
  }
  return out;
}

const intOr = (raw: string | undefined, fallback: number) => {
  if (raw == null || raw === '') return fallback;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : fallback;
};
