import * as THREE from 'three';
import type { CityData } from '../cityData';

// Distance to the nearest kerb, on a 1 m grid over the whole map: negative on the
// roadway, positive on the pavement. The ground shader draws asphalt, kerbs and pavement
// from it, and groundY() tells people and cars how high the ground is.

/** How far the roadway lies below the pavement. */
export const ROAD_DROP = 0.12;
export const KERB_WIDTH = 0.3;
const REACH = 6;
/** Corners where two kerbs meet are rounded with about this radius. */
const ROUND = 2.4;

export class RoadField {
  readonly x0: number;
  readonly z0: number;
  readonly nx: number;
  readonly nz: number;
  readonly dist: Float32Array;
  /** 1 where the kerb has double yellow lines. */
  private yellow: Uint8Array;
  readonly texture: THREE.DataTexture;

  constructor(city: CityData, level: Set<string>, yellowLines: Set<string>) {
    const pad = 60, e = city.extent;
    this.x0 = Math.floor(e.minX - pad); this.z0 = Math.floor(e.minZ - pad);
    this.nx = Math.ceil(e.maxX + pad) - this.x0; this.nz = Math.ceil(e.maxZ + pad) - this.z0;
    this.dist = new Float32Array(this.nx * this.nz).fill(REACH);
    this.yellow = new Uint8Array(this.nx * this.nz);
    for (const r of city.roads) {
      if (r.kind !== 'road' || r.bridge || level.has(r.name ?? '')) continue;
      for (let i = 0; i < r.pts.length - 1; i++) this.stamp(r.pts[i], r.pts[i + 1], r.w / 2, yellowLines.has(r.name ?? ''));
    }
    const data = new Uint8Array(this.nx * this.nz * 4);
    for (let i = 0; i < this.dist.length; i++) {
      data[i * 4] = Math.round(THREE.MathUtils.clamp(this.dist[i] / (2 * REACH) + 0.5, 0, 1) * 255);
      data[i * 4 + 1] = this.yellow[i] * 255;
      // The low byte of the distance, so the kerb line is smooth to a centimetre.
      const fine = THREE.MathUtils.clamp(this.dist[i] / 2.5 + 0.5, 0, 1);
      data[i * 4 + 2] = Math.round(fine * 255);
      data[i * 4 + 3] = 255;
    }
    this.texture = new THREE.DataTexture(data, this.nx, this.nz);
    this.texture.magFilter = this.texture.minFilter = THREE.LinearFilter;
    this.texture.needsUpdate = true;
  }

  private stamp(a: [number, number], b: [number, number], half: number, yellow: boolean) {
    const m = half + REACH;
    const i0 = Math.max(0, Math.floor(Math.min(a[0], b[0]) - m - this.x0)), i1 = Math.min(this.nx - 1, Math.ceil(Math.max(a[0], b[0]) + m - this.x0));
    const j0 = Math.max(0, Math.floor(Math.min(a[1], b[1]) - m - this.z0)), j1 = Math.min(this.nz - 1, Math.ceil(Math.max(a[1], b[1]) + m - this.z0));
    const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = this.x0 + i, z = this.z0 + j;
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2));
      const d = Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz) - half;
      if (d >= REACH) continue;
      const k = j * this.nx + i, was = this.dist[k];
      const h = Math.max(ROUND - Math.abs(was - d), 0) / ROUND;
      if (d < was + 0.5 && yellow) this.yellow[k] = 1;
      this.dist[k] = Math.min(was, d) - h * h * ROUND * 0.25;
    }
  }

  /** Metres from the kerb: negative on the roadway. */
  at(x: number, z: number) {
    const u = x - this.x0, v = z - this.z0;
    const i = Math.floor(u), j = Math.floor(v);
    if (i < 0 || j < 0 || i >= this.nx - 1 || j >= this.nz - 1) return REACH;
    const fu = u - i, fv = v - j, k = j * this.nx + i, d = this.dist;
    return (d[k] * (1 - fu) + d[k + 1] * fu) * (1 - fv) + (d[k + this.nx] * (1 - fu) + d[k + this.nx + 1] * fu) * fv;
  }
}

let field: RoadField | null = null;
export const setRoadField = (f: RoadField) => { field = f; };
export const roadField = () => field!;

/** Height of the ground: 0 on the pavement, ROAD_DROP lower on the roadway, with a short step at the kerb. */
export function groundY(x: number, z: number) {
  if (!field) return 0;
  return -ROAD_DROP * THREE.MathUtils.clamp(0.5 - field.at(x, z) / 0.24, 0, 1);
}
