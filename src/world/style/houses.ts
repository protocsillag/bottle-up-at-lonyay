import * as THREE from 'three';
import type { Building, Vec2 } from '../cityData';
import { pointInPolygon } from '../collision';
import { PALETTE, trimFor } from './palette';
import { GROUND_FLOORS, hash, type Wall } from './facadeLayout';

// The simple houses: flat walls with facade coordinates, an eaves cornice, a pitched roof
// that turns into a gable at the firewalls, and chimneys. One mesh per 200 m tile.

type V3 = readonly [number, number, number];

export class HouseBuffer {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private fac: number[] = [];
  private grid: number[] = [];
  private sty: number[] = [];

  /** A convex polygon facing `n`. */
  poly(pts: readonly V3[], n: V3, c: THREE.Color, kind = -1, house = -1) {
    const [A, B, C] = pts, e = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], f = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
    const x = e[1] * f[2] - e[2] * f[1], y = e[2] * f[0] - e[0] * f[2], z = e[0] * f[1] - e[1] * f[0], l = Math.hypot(x, y, z);
    if (l < 1e-7) return;
    const s = x * n[0] + y * n[1] + z * n[2] < 0 ? -1 : 1;
    for (let i = 1; i < pts.length - 1; i++) for (const k of s < 0 ? [0, i + 1, i] : [0, i, i + 1]) {
      this.pos.push(...pts[k]);
      this.nor.push((x / l) * s, (y / l) * s, (z / l) * s);
      this.col.push(c.r, c.g, c.b);
      this.fac.push(0, 0, 0, house);
      this.grid.push(1, 1, 1, 0);
      this.sty.push(0, kind, 0);
    }
  }

  wall(w: Wall, house: number) {
    const e: Vec2 = [w.a[0] + w.ux * w.len, w.a[1] + w.uz * w.len], h = w.h;
    // Seen from outside, does the wall run left to right?
    const flip = w.ux * w.nz - w.uz * w.nx > 0;
    const v = [[w.a, 0, 0], [e, 0, w.len], [e, h, w.len], [w.a, h, 0]] as const;
    const kind = w.party || !w.bays ? -1 : w.style.kind, c = w.party ? w.style.wall.clone().multiplyScalar(0.94) : w.style.wall;
    for (const k of flip ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) {
      const [p, y, u] = v[k];
      this.pos.push(p[0], y, p[1]);
      this.nor.push(w.nx, 0, w.nz);
      this.col.push(c.r, c.g, c.b);
      this.fac.push(u, y, w.len, house);
      this.grid.push(w.bayW, w.groundH, w.floorH, w.floors);
      this.sty.push(w.style.seed, kind, GROUND_FLOORS.indexOf(w.style.ground));
    }
  }

  cornice(w: Wall, house: number) {
    if (w.party || w.len < 0.4) return;
    const at = (u: number, y: number, d: number): V3 => [w.a[0] + w.ux * u + w.nx * d, y, w.a[1] + w.uz * u + w.nz * d];
    const e = w.h - 0.95, c = w.style.kind === 4 ? new THREE.Color('#e4d6b4') : trimFor(w.style.wall);
    const profile: [number, number, THREE.Color][] = [[0, e, c], [0.14, e + 0.28, c], [0.56, e + 0.62, c], [0.66, e + 0.92, c], [0.78, e + 0.95, PALETTE.gutter], [0.74, e + 1.07, PALETTE.gutter], [0.5, e + 1.02, PALETTE.gutter]];
    for (let i = 0; i < profile.length - 1; i++) {
      const [d0, y0] = profile[i], [d1, y1, col] = profile[i + 1], n = [w.nx * (y1 - y0), d0 - d1, w.nz * (y1 - y0)] as const;
      this.poly([at(-d0 * w.mitre0, y0, d0), at(w.len + d0 * w.mitre1, y0, d0), at(w.len + d1 * w.mitre1, y1, d1), at(-d1 * w.mitre0, y1, d1)], n, col, -1, house);
    }
  }

  get empty() { return !this.pos.length; }

  geometry() {
    const g = new THREE.BufferGeometry();
    for (const [name, a, n] of [['position', this.pos, 3], ['normal', this.nor, 3], ['color', this.col, 3], ['aFacade', this.fac, 4], ['aGrid', this.grid, 4], ['aStyle', this.sty, 3]] as const) {
      g.setAttribute(name, new THREE.Float32BufferAttribute(a, n));
    }
    g.computeBoundingSphere();
    return g;
  }
}

const signedArea = (r: Vec2[]) => r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;

/** The ring moved inward by d[i] along each edge, or null where that would fold over. */
function inset(walls: Wall[], d: number[]): Vec2[] | null {
  const n = walls.length, out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const p = walls[(i + n - 1) % n], q = walls[i], dp = d[(i + n - 1) % n], dq = d[i];
    const cross = p.ux * q.uz - p.uz * q.ux;
    if (Math.abs(cross) < 0.05) { const m = Math.max(dp, dq); out.push([q.a[0] - q.nx * m, q.a[1] - q.nz * m]); continue; }
    // Meeting point of the two shifted edges.
    const px = q.a[0] - p.nx * dp, pz = q.a[1] - p.nz * dp, qx = q.a[0] - q.nx * dq, qz = q.a[1] - q.nz * dq;
    const t = ((qx - px) * q.uz - (qz - pz) * q.ux) / cross;
    out.push([px + p.ux * t, pz + p.uz * t]);
  }
  for (let i = 0; i < n; i++) {
    const a = out[i], b = out[(i + 1) % n], w = walls[i];
    if ((b[0] - a[0]) * w.ux + (b[1] - a[1]) * w.uz < -0.01) return null;
    if (Math.hypot(a[0] - w.a[0], a[1] - w.a[1]) > 14) return null;
  }
  return out;
}

/** Pitched roof with gables on the firewalls and a flat top behind the ridge. */
export function roof(buf: HouseBuffer, b: Building, walls: Wall[]) {
  const { roof: tile, wall } = walls[0].style, ring = b.outer, holes = b.holes ?? [];
  let top: Vec2[] | null = null, rise = 0;
  if (b.h >= 7 && ring.length < 60) for (const depth of [4.4, 3, 1.8]) {
    const r = inset(walls, walls.map((w) => (w.party ? 0 : depth)));
    if (!r || Math.sign(signedArea(r)) !== Math.sign(signedArea(ring)) || Math.abs(signedArea(r)) < 6) continue;
    if (holes.some((h) => h.some((p) => !pointInPolygon(p[0], p[1], r)))) continue;
    top = r;
    rise = depth * 0.68;
    break;
  }
  const y = b.h + rise, outline = top ?? ring;
  if (top) walls.forEach((w, i) => {
    const c = ring[(i + 1) % ring.length], p = top![i], q = top![(i + 1) % top!.length];
    if (w.party) buf.poly([[w.a[0], b.h, w.a[1]], [c[0], b.h, c[1]], [q[0], y, q[1]], [p[0], y, p[1]]], [w.nx, 0, w.nz], wall.clone().multiplyScalar(0.94));
    else buf.poly([[w.a[0] + w.nx * 0.55, b.h, w.a[1] + w.nz * 0.55], [c[0] + w.nx * 0.55, b.h, c[1] + w.nz * 0.55], [q[0], y, q[1]], [p[0], y, p[1]]], [w.nx, 1, w.nz], tile, -2);
  });
  const all = [outline, ...holes].flat(), flat = tile.clone().lerp(PALETTE.roof[2], 0.6);
  const tris = THREE.ShapeUtils.triangulateShape(outline.map(([x, z]) => new THREE.Vector2(x, z)), holes.map((h) => h.map(([x, z]) => new THREE.Vector2(x, z))));
  for (const t of tris) buf.poly(t.map((k) => [all[k][0], y, all[k][1]] as const), [0, 1, 0], flat);
  if (top) for (const h of holes) h.forEach((p, i) => { // courtyard walls up to the ridge
    const q = h[(i + 1) % h.length], cx = h.reduce((a, r) => a + r[0], 0) / h.length, cz = h.reduce((a, r) => a + r[1], 0) / h.length;
    buf.poly([[p[0], b.h, p[1]], [q[0], b.h, q[1]], [q[0], y, q[1]], [p[0], y, p[1]]], [cx - p[0], 0, cz - p[1]], tile, -2);
  });
  if (!top || b.h < 9) return;
  // Chimneys just behind the ridge.
  walls.forEach((w, i) => {
    if (w.party || w.len < 8) return;
    const seed = hash(b.id + i), depth = rise / 0.68;
    for (let u = 3 + seed * 4; u < w.len - 3; u += 8 + seed * 7) {
      const cx = w.a[0] + w.ux * u - w.nx * depth, cz = w.a[1] + w.uz * u - w.nz * depth;
      if (!pointInPolygon(cx, cz, ring) || holes.some((h) => pointInPolygon(cx, cz, h))) continue;
      box(buf, w, cx, cz, 0.55, 0.38, b.h + rise * 0.6, y + 1.25, PALETTE.chimney);
      box(buf, w, cx, cz, 0.63, 0.46, y + 1.25, y + 1.4, PALETTE.stone[2]);
      for (const s of [-0.27, 0.27]) box(buf, w, cx + w.ux * s, cz + w.uz * s, 0.11, 0.11, y + 1.4, y + 1.85, PALETTE.roof[0]);
    }
  });
}

function box(buf: HouseBuffer, w: Wall, x: number, z: number, hu: number, hd: number, y0: number, y1: number, c: THREE.Color) {
  const at = (a: number, d: number, y: number): V3 => [x + w.ux * a * hu + w.nx * d * hd, y, z + w.uz * a * hu + w.nz * d * hd];
  for (const [a0, d0, a1, d1] of [[-1, 1, 1, 1], [1, 1, 1, -1], [1, -1, -1, -1], [-1, -1, -1, 1]]) {
    const m = [(a0 + a1) / 2, (d0 + d1) / 2];
    buf.poly([at(a0, d0, y0), at(a1, d1, y0), at(a1, d1, y1), at(a0, d0, y1)], [w.ux * m[0] + w.nx * m[1], 0, w.uz * m[0] + w.nz * m[1]], c);
  }
  buf.poly([at(-1, -1, y1), at(1, -1, y1), at(1, 1, y1), at(-1, 1, y1)], [0, 1, 0], c);
}
