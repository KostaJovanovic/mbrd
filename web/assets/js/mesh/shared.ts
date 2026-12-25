// Shared types and helpers for every mesh parser. Format-agnostic.
// CAPS is mutable module state — safe only because every parser is synchronous.
// If any reader adds an `await`, CAPS must be threaded instead.

import { oversize, mb } from '../consent.ts';
import { unit, type Facet } from './brep.ts';

// Indices are expanded — a card draws once at small size, no index buffer needed.
export type MeshBounds = { min: number[]; max: number[] };
export type MeshSkin = {
  start: number;
  count: number;
  /** Index into `pictures`, or -1 for a material that is only a colour. */
  picture: number;
  tint: number[];
  /** Alpha below this is a hole. 0 for an opaque material. */
  cutoff: number;
  /** WebGL's own wrap numbers, which are glTF's too. */
  wrapS: number;
  wrapT: number;
};
export type Mesh = {
  positions: Float32Array;
  normals: Float32Array;
  count: number;
  bounds: MeshBounds;
  colors?: Float32Array | null;
  // glTF only: two per vertex, and the runs of vertices each material covers.
  uvs?: Float32Array | null;
  skins?: MeshSkin[] | null;
  // Colour pictures as the file packs them. No reader may await, so
  // canvas/model.ts decodes them.
  pictures?: Uint8Array[] | null;
  mtllib?: string | null;
  triMat?: (string | null)[] | null;
  // From the file (FBX/Collada only); parseMesh() prefers it over the format default.
  upAxis?: 'y' | 'z' | null;
};

// ~100 MB binary STL. Past this the user is asked, not refused.
export const MAX_TRIANGLES = 2_000_000;

// Pre-allocation guard: prevents a bogus count from buying a multi-GB array.
export const MAX_ELEMENTS = MAX_TRIANGLES * 3;

// Checked before decoding — atob/inflate allocate the full result at once.
export const MAX_BUFFER_BYTES = 512 * 1024 ** 2;

// One colour picture, as IMPORT_LIMITS.pixels gives any other picture.
export const MAX_PICTURE_PIXELS = 64 * 1024 * 1024;

export class MeshError extends Error {}

// --- The ceilings, for one parse ---
export const CAPS = {
  tri: MAX_TRIANGLES,
  elem: MAX_ELEMENTS,
  buf: MAX_BUFFER_BYTES,
  px: MAX_PICTURE_PIXELS,
};

// Called by parseMesh() after the user accepts the oversize warning.
export function liftCaps() {
  CAPS.tri = Infinity;
  CAPS.elem = Infinity;
  CAPS.buf = Infinity;
  CAPS.px = Infinity;
}

// Restore defaults in parseMesh()'s finally — a lifted cap must not leak.
export function resetCaps() {
  CAPS.tri = MAX_TRIANGLES;
  CAPS.elem = MAX_ELEMENTS;
  CAPS.buf = MAX_BUFFER_BYTES;
  CAPS.px = MAX_PICTURE_PIXELS;
}

// --- Bounds ---

export const newBox = (): MeshBounds =>
  ({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });

export function grow(box: MeshBounds, x: number, y: number, z: number) {
  if (x < box.min[0]) box.min[0] = x;
  if (y < box.min[1]) box.min[1] = y;
  if (z < box.min[2]) box.min[2] = z;
  if (x > box.max[0]) box.max[0] = x;
  if (y > box.max[1]) box.max[1] = y;
  if (z > box.max[2]) box.max[2] = z;
}

/** A box's diagonal, or 1 where it is empty or a single point. */
export function diagonal({ min, max }: MeshBounds) {
  const span = Number.isFinite(min[0]) ? Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) : 0;
  return span > 0 ? span : 1;
}

// --- Normals ---

// Fill zero-normal corners with the face normal, leaving supplied normals intact.
export function fillFacetGaps(p: number[] | Float32Array, nrm: number[] | Float32Array, base: number) {
  let n: number[] | null = null;
  for (let v = 0; v < 3; v++) {
    const o = base + v * 3;
    if (nrm[o] || nrm[o + 1] || nrm[o + 2]) continue;
    if (!n) n = faceNormal(p[base], p[base + 1], p[base + 2],
                           p[base + 3], p[base + 4], p[base + 5],
                           p[base + 6], p[base + 7], p[base + 8]);
    nrm[o] = n[0]; nrm[o + 1] = n[1]; nrm[o + 2] = n[2];
  }
}

export function faceNormal(
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
) {
  const ux = bx - ax, uy = by - ay, uz = bz - az;
  const vx = cx - ax, vy = cy - ay, vz = cz - az;
  const x = uy * vz - uz * vy;
  const y = uz * vx - ux * vz;
  const z = ux * vy - uy * vx;
  const len = Math.hypot(x, y, z);
  // Degenerate triangle (collinear points) — fallback so it still shades.
  return len ? [x / len, y / len, z / len] : [0, 0, 1];
}

// --- Finishing ---

export function finish(positions: Float32Array, normals: Float32Array, box: MeshBounds): Mesh {
  if (!Number.isFinite(box.min[0])) throw new MeshError('This model has no geometry in it');
  // All six, not the first: one vertex at infinity on any axis leaves a box
  // no camera can frame, and the card draws blank with nothing to say why.
  // Rounded to float first, since that is what the positions are stored as.
  if (![...box.min, ...box.max].every(v => Number.isFinite(Math.fround(v)))) {
    throw new MeshError('This model has a vertex at an impossible position');
  }
  // Normalize once so the shader never has to.
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]);
    // !(len > 0) catches NaN from malformed files, where !NaN would leave x/y dirty.
    if (!(len > 0)) { normals[i] = 0; normals[i + 1] = 0; normals[i + 2] = 1; continue; }
    normals[i] /= len; normals[i + 1] /= len; normals[i + 2] /= len;
  }
  return { positions, normals, count: positions.length / 3, bounds: box };
}

// Expand an indexed mesh (verts xyz, tris 3-per-face, optional cols rgb 0..1)
// into the flat buffers every reader returns. Ceiling checked before allocation.
export function fromIndexed(
  verts: ArrayLike<number>,
  tris: ArrayLike<number>,
  cols?: ArrayLike<number> | null,
): Mesh {
  const n = (tris.length / 3) | 0;
  if (n > CAPS.tri) throw oversize('mesh-triangles', tooBig(n));
  if (!n) throw new MeshError('This model has no faces in it');
  const vertN = (verts.length / 3) | 0;
  const positions = new Float32Array(n * 9);
  const normals = new Float32Array(n * 9);
  const colors = cols ? new Float32Array(n * 9) : null;
  const box = newBox();

  for (let t = 0; t < n; t++) {
    const base = t * 9;
    for (let c = 0; c < 3; c++) {
      const vi = tris[t * 3 + c];
      // Out-of-range index = corrupt file, not oversize — throw Error, not Oversize.
      // So is 1.5, which is in range and reads half a vertex: NaN.
      if (!(Number.isInteger(vi) && vi >= 0 && vi < vertN)) {
        throw new MeshError('This model refers to vertices it does not contain');
      }
      const o = base + c * 3, s = vi * 3;
      positions[o] = verts[s];
      positions[o + 1] = verts[s + 1];
      positions[o + 2] = verts[s + 2];
      if (colors) {
        colors[o] = cols![s] ?? 1;
        colors[o + 1] = cols![s + 1] ?? 1;
        colors[o + 2] = cols![s + 2] ?? 1;
      }
      grow(box, positions[o], positions[o + 1], positions[o + 2]);
    }
    fillFacetGaps(positions, normals, base);
  }
  const mesh = finish(positions, normals, box);
  if (colors) mesh.colors = colors;
  return mesh;
}

// Fan a convex n-gon into triangles from its first corner.
export function fanInto(tris: number[], corners: ArrayLike<number>) {
  for (let i = 1; i + 1 < corners.length; i++) {
    if (tris.length / 3 >= CAPS.tri) throw oversize('mesh-triangles', tooBig(CAPS.tri));
    tris.push(corners[0], corners[i], corners[i + 1]);
  }
}

// Incremental mesh builder for formats with per-face colour (not per-vertex).
// Colours are lazily allocated — most files never use them.
export class MeshBuild {
  p: number[] = [];
  n: number[] = [];
  c: number[] = [];
  coloured = false;
  box = newBox();

  tri(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    rgb?: number[] | null,
  ) {
    if (this.p.length / 9 >= CAPS.tri) throw oversize('mesh-triangles', tooBig(CAPS.tri));
    const base = this.p.length;
    this.p.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    this.n.push(0, 0, 0, 0, 0, 0, 0, 0, 0);
    grow(this.box, ax, ay, az);
    grow(this.box, bx, by, bz);
    grow(this.box, cx, cy, cz);
    fillFacetGaps(this.p, this.n, base);
    if (rgb) {
      // Backfill white up to here so the colour array stays aligned.
      if (!this.coloured) { for (let k = this.c.length; k < base; k++) this.c.push(1); }
      this.coloured = true;
      for (let v = 0; v < 3; v++) this.c.push(rgb[0], rgb[1], rgb[2]);
    } else if (this.coloured) {
      for (let v = 0; v < 9; v++) this.c.push(1);
    }
  }

  // Override corner normals on the last triangle (call after tri()).
  normals(a: number[], b: number[], c: number[]) {
    const base = this.n.length - 9;
    if (base < 0) return;
    for (const [i, v] of [a, b, c].entries()) {
      if (!v || (!v[0] && !v[1] && !v[2])) continue;
      this.n[base + i * 3] = v[0];
      this.n[base + i * 3 + 1] = v[1];
      this.n[base + i * 3 + 2] = v[2];
    }
  }

  // tri() gave all three corners the first one's colour: set the other two
  // (call after tri(), only when `coloured`).
  cornerColours(b: number[] | null, c: number[] | null) {
    for (const [i, v] of [b, c].entries()) {
      if (!v) continue;
      const o = this.c.length - 6 + i * 3;
      this.c[o] = v[0]; this.c[o + 1] = v[1]; this.c[o + 2] = v[2];
    }
  }

  get count() { return this.p.length / 9; }

  done(): Mesh {
    if (!this.p.length) throw new MeshError('This model has no geometry in it');
    const mesh = finish(new Float32Array(this.p), new Float32Array(this.n), this.box);
    if (this.coloured) mesh.colors = new Float32Array(this.c);
    return mesh;
  }
}

// --- Placements ---

/** Where a thing lands: p -> m p + t, m a row-major 3x3. */
export type Place = { m: number[]; t: number[] };
export const SAME_PLACE: Place = { m: [1, 0, 0, 0, 1, 0, 0, 0, 1], t: [0, 0, 0] };

/** m n, without the offset: how a direction moves. */
export const turnBy = (x: Place, n: number[]) => [
  x.m[0] * n[0] + x.m[1] * n[1] + x.m[2] * n[2],
  x.m[3] * n[0] + x.m[4] * n[1] + x.m[5] * n[2],
  x.m[6] * n[0] + x.m[7] * n[1] + x.m[8] * n[2],
];

// Written out, not turnBy() then add: this runs per vertex.
export const applyPlace = (x: Place, p: number[]) => [
  x.m[0] * p[0] + x.m[1] * p[1] + x.m[2] * p[2] + x.t[0],
  x.m[3] * p[0] + x.m[4] * p[1] + x.m[5] * p[2] + x.t[1],
  x.m[6] * p[0] + x.m[7] * p[1] + x.m[8] * p[2] + x.t[2],
];

/** `inner` first, then `outer`. */
export function composePlace(outer: Place, inner: Place): Place {
  const m = new Array<number>(9);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      m[r * 3 + c] = outer.m[r * 3] * inner.m[c] + outer.m[r * 3 + 1] * inner.m[3 + c] + outer.m[r * 3 + 2] * inner.m[6 + c];
    }
  }
  return { m, t: applyPlace(outer, inner.t) };
}

/** Add one face's facets to the build, placed. The ceiling is build.tri()'s. */
export function addFacets(build: MeshBuild, facets: Facet[], rgb: number[] | null, place: Place | null) {
  for (const facet of facets) {
    const p = place ? facet.p.map(q => applyPlace(place, q)) : facet.p;
    const n = place ? facet.n.map(q => unit(turnBy(place, q))) : facet.n;
    build.tri(p[0][0], p[0][1], p[0][2], p[1][0], p[1][1], p[1][2], p[2][0], p[2][1], p[2][2], rgb);
    build.normals(n[0], n[1], n[2]);
  }
}

// --- Words ---

export const tooBig = (n: number) =>
  `This model has ${n.toLocaleString()} triangles, past the ${MAX_TRIANGLES.toLocaleString()} a card `
  + `normally shows - about ${mb(n * 36)} of geometry.`;

export const clamp01 = (v: number) => (Number.isFinite(v) ? (v < 0 ? 0 : v > 1 ? 1 : v) : 1);

// Hex colour to [r, g, b] in 0..1. Alpha is parsed and dropped (no blend state).
export function hexRGB(raw: string | undefined | null): number[] | null {
  const s = (raw || '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]+$/.test(s)) return null;
  const at = (i: number, w: number) => parseInt(s.slice(i, i + w), 16) / (w === 1 ? 15 : 255);
  if (s.length === 3 || s.length === 4) return [at(0, 1), at(1, 1), at(2, 1)];
  if (s.length === 6 || s.length === 8) return [at(0, 2), at(2, 2), at(4, 2)];
  return null;
}
