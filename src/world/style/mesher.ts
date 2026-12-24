import * as THREE from 'three';
import type { Vec2 } from '../cityData';

// Geometry buffers for detailed buildings and props. Every vertex carries a colour and a
// surface number, so one material (surface.ts) can draw plaster, stone, glass and iron in
// a single call.

export const SURFACE = { plaster: 0, trim: 1, stone: 2, glass: 3, iron: 4, wood: 5, roof: 6, brass: 7, brick: 8, soft: 9, paint: 10, lamp: 11, gloss: 12 } as const;
export type Surface = keyof typeof SURFACE;

type P3 = readonly [number, number, number];

export class Mesher {
  private pos = new Float32Array(3 * 4096);
  private nor = new Int8Array(4 * 4096);
  private col = new Uint8Array(4 * 4096);
  private idx = new Uint32Array(3 * 4096);
  nv = 0;
  ni = 0;

  private room(v: number, i: number) {
    if (this.nv + v > this.pos.length / 3) {
      const grow = <T extends Float32Array | Int8Array | Uint8Array>(a: T, C: new (n: number) => T) => { const b = new C(a.length * 2); b.set(a as never); return b; };
      this.pos = grow(this.pos, Float32Array); this.nor = grow(this.nor, Int8Array); this.col = grow(this.col, Uint8Array);
    }
    if (this.ni + i > this.idx.length) { const b = new Uint32Array(this.idx.length * 2); b.set(this.idx); this.idx = b; }
  }

  vertex(x: number, y: number, z: number, nx: number, ny: number, nz: number, c: THREE.Color, s: number, shade = 1) {
    this.room(1, 0);
    const v = this.nv++;
    this.pos[v * 3] = x; this.pos[v * 3 + 1] = y; this.pos[v * 3 + 2] = z;
    this.nor[v * 4] = nx * 127; this.nor[v * 4 + 1] = ny * 127; this.nor[v * 4 + 2] = nz * 127;
    this.col[v * 4] = Math.min(255, Math.sqrt(c.r * shade) * 255); this.col[v * 4 + 1] = Math.min(255, Math.sqrt(c.g * shade) * 255); this.col[v * 4 + 2] = Math.min(255, Math.sqrt(c.b * shade) * 255);
    this.col[v * 4 + 3] = s;
    return v;
  }
  tri(a: number, b: number, c: number) { this.room(0, 3); this.idx[this.ni++] = a; this.idx[this.ni++] = b; this.idx[this.ni++] = c; }

  /** Adds an ordinary coloured geometry (a lathe, a tube, a sphere). */
  add(g: THREE.BufferGeometry, color: THREE.ColorRepresentation, surface: Surface, m?: THREE.Matrix4) {
    const c = new THREE.Color(color), p = g.attributes.position, n = g.attributes.normal, base = this.nv;
    const v = new THREE.Vector3(), w = new THREE.Vector3(), nm = m ? new THREE.Matrix3().getNormalMatrix(m) : null;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i); w.fromBufferAttribute(n, i);
      if (m) { v.applyMatrix4(m); w.applyMatrix3(nm!).normalize(); }
      this.vertex(v.x, v.y, v.z, w.x, w.y, w.z, c, SURFACE[surface]);
    }
    const k = g.index?.count ?? p.count;
    for (let i = 0; i < k; i += 3) {
      const t = [0, 1, 2].map((j) => base + (g.index ? g.index.getX(i + j) : i + j));
      this.tri(t[0], t[1], t[2]);
    }
    return this;
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.slice(0, this.nv * 3), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor.slice(0, this.nv * 4), 4, true));
    g.setAttribute('aTone', new THREE.BufferAttribute(this.col.slice(0, this.nv * 4), 4));
    g.setIndex(new THREE.BufferAttribute(this.nv < 65536 ? new Uint16Array(this.idx.subarray(0, this.ni)) : this.idx.slice(0, this.ni), 1));
    g.computeBoundingSphere();
    return g;
  }
}

const _w: number[] = [];

/** Draws in the plane of a wall: u along it, y up, d outward. */
export class WallPen {
  constructor(readonly out: Mesher, readonly o: Vec2, readonly ux: number, readonly uz: number, readonly nx: number, readonly nz: number) {}

  world(u: number, y: number, d: number): [number, number, number] { return [this.o[0] + this.ux * u + this.nx * d, y, this.o[1] + this.uz * u + this.nz * d]; }

  /** A convex polygon with the given local normal. `shades` darkens single corners. */
  poly(pts: readonly P3[], n: P3, s: Surface, c: THREE.Color, shades?: readonly number[]) {
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    const X = (this.ux * n[0] + this.nx * n[2]) / l, Y = n[1] / l, Z = (this.uz * n[0] + this.nz * n[2]) / l;
    const base = this.out.nv;
    _w.length = 0;
    for (let i = 0; i < pts.length; i++) {
      const [u, y, d] = pts[i], x = this.o[0] + this.ux * u + this.nx * d, z = this.o[1] + this.uz * u + this.nz * d;
      if (i < 3) _w.push(x, y, z);
      this.out.vertex(x, y, z, X, Y, Z, c, SURFACE[s], shades ? shades[i] : 1);
    }
    const e0 = _w[3] - _w[0], e1 = _w[4] - _w[1], e2 = _w[5] - _w[2], f0 = _w[6] - _w[0], f1 = _w[7] - _w[1], f2 = _w[8] - _w[2];
    const back = (e1 * f2 - e2 * f1) * X + (e2 * f0 - e0 * f2) * Y + (e0 * f1 - e1 * f0) * Z < 0;
    for (let i = 1; i < pts.length - 1; i++) back ? this.out.tri(base, base + i + 1, base + i) : this.out.tri(base, base + i, base + i + 1);
  }

  face(u0: number, u1: number, y0: number, y1: number, d: number, s: Surface, c: THREE.Color) {
    if (u1 - u0 > 0.002 && y1 - y0 > 0.002) this.poly([[u0, y0, d], [u1, y0, d], [u1, y1, d], [u0, y1, d]], [0, 0, 1], s, c);
  }

  /** A block standing on the wall (its back is left out), with an optional bevel. */
  box(u0: number, u1: number, y0: number, y1: number, d0: number, d1: number, s: Surface, c: THREE.Color, b = 0) {
    this.face(u0 + b, u1 - b, y0 + b, y1 - b, d1, s, c);
    const e = d1 - b;
    if (b) {
      this.poly([[u0, y0, e], [u0 + b, y0 + b, d1], [u0 + b, y1 - b, d1], [u0, y1, e]], [-1, 0, 1], s, c);
      this.poly([[u1, y0, e], [u1 - b, y0 + b, d1], [u1 - b, y1 - b, d1], [u1, y1, e]], [1, 0, 1], s, c);
      this.poly([[u0, y1, e], [u0 + b, y1 - b, d1], [u1 - b, y1 - b, d1], [u1, y1, e]], [0, 1, 1], s, c);
      this.poly([[u0, y0, e], [u0 + b, y0 + b, d1], [u1 - b, y0 + b, d1], [u1, y0, e]], [0, -1, 1], s, c);
    }
    if (e - d0 < 0.004) return;
    this.poly([[u0, y0, d0], [u0, y0, e], [u0, y1, e], [u0, y1, d0]], [-1, 0, 0], s, c);
    this.poly([[u1, y0, d0], [u1, y0, e], [u1, y1, e], [u1, y1, d0]], [1, 0, 0], s, c);
    this.poly([[u0, y1, d0], [u1, y1, d0], [u1, y1, e], [u0, y1, e]], [0, 1, 0], s, c);
    this.poly([[u0, y0, d0], [u1, y0, d0], [u1, y0, e], [u0, y0, e]], [0, -1, 0], s, c);
  }

  /** A bar without its hidden ends: upright (sides left and right) or lying (top and bottom). */
  bar(u0: number, u1: number, y0: number, y1: number, d0: number, d1: number, s: Surface, c: THREE.Color, upright = true) {
    this.face(u0, u1, y0, y1, d1, s, c);
    if (upright) for (const [u, k] of [[u0, -1], [u1, 1]]) this.poly([[u, y0, d0], [u, y0, d1], [u, y1, d1], [u, y1, d0]], [k, 0, 0], s, c);
    else for (const [y, k] of [[y0, -1], [y1, 1]]) this.poly([[u0, y, d0], [u1, y, d0], [u1, y, d1], [u0, y, d1]], [0, k, 0], s, c);
  }

  /** A moulding: a profile of [d, y] points, bottom to top, drawn along the wall. The mitres
   *  lengthen it with its projection so that it meets its neighbour around a corner. */
  sweep(u0: number, u1: number, profile: readonly Vec2[], s: Surface, c: THREE.Color, m0 = 0, m1 = 0) {
    for (let i = 0; i < profile.length - 1; i++) {
      const [d0, y0] = profile[i], [d1, y1] = profile[i + 1];
      this.poly([[u0 - d0 * m0, y0, d0], [u1 + d0 * m1, y0, d0], [u1 + d1 * m1, y1, d1], [u0 - d1 * m0, y1, d1]], [0, d0 - d1, y1 - y0], s, c);
    }
    if (!m0) this.poly(profile.map(([d, y]) => [u0, y, d] as P3), [-1, 0, 0], s, c);
    if (!m1) this.poly(profile.map(([d, y]) => [u1, y, d] as P3), [1, 0, 0], s, c);
  }

  /** A band following an arc; `gap` (0–0.5) opens joints between its stones. */
  arc(u: number, y: number, r0: number, r1: number, d0: number, d1: number, a0: number, a1: number, n: number, s: Surface, c: THREE.Color, gap = 0) {
    for (let i = 0; i < n; i++) {
      const A = a0 + ((a1 - a0) * (i + gap)) / n, B = a0 + ((a1 - a0) * (i + 1 - gap)) / n, M = (A + B) / 2;
      const q = (r: number, a: number, d: number): P3 => [u + Math.cos(a) * r, y + Math.sin(a) * r, d];
      this.poly([q(r0, A, d1), q(r0, B, d1), q(r1, B, d1), q(r1, A, d1)], [0, 0, 1], s, c);
      this.poly([q(r1, A, d0), q(r1, B, d0), q(r1, B, d1), q(r1, A, d1)], [Math.cos(M), Math.sin(M), 0], s, c);
      this.poly([q(r0, A, d0), q(r0, B, d0), q(r0, B, d1), q(r0, A, d1)], [-Math.cos(M), -Math.sin(M), 0], s, c);
    }
  }
}
