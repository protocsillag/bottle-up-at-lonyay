import * as THREE from 'three';
import type { CityData, Vec2 } from './cityData';
import { BuildingIndex } from './placement';
import { HiddenHouses, facadeMaterial } from './facade';
import { FacadeStream, type House } from './style/FacadeStream';
import { buildingStyle, layoutRing, type LookOptions, type Opening, type Wall } from './style/facadeLayout';
import { LAWN, buildGround, groundShader } from './style/ground';
import { HouseBuffer, roof } from './style/houses';
import { buildTrees } from './style/plants';
import type { RoadField } from './style/roadField';

// Builds the static city meshes from city.json: pavement, kerbs and asphalt, green parks,
// the Danube, and every house in its simple form, merged into one mesh per 200 m tile so
// the renderer can cull whole tiles. FacadeStream adds the detailed houses near the player.

const TILE = 200;

const COLORS = {
  foot: new THREE.Color(0xdccfb4),
  plaza: new THREE.Color(0xdfd2ba),
  park: new THREE.Color(0x7db24a),
  grass: new THREE.Color(0x86bd52),
  pitch: new THREE.Color(0xb5714f),
  water: new THREE.Color(0x3a86b0),
  bridge: new THREE.Color(0x5d6064),
};

/** A polyline shifted sideways by d metres (per-segment normals, averaged at joints). */
export function offsetLine(pts: Vec2[], d: number): Vec2[] {
  return pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz) || 1;
    return [p[0] - (dz / len) * d, p[1] + (dx / len) * d] as Vec2;
  });
}

/** Collects flat-shaded, vertex-coloured triangles. */
export class TriBuffer {
  pos: number[] = [];
  nrm: number[] = [];
  col: number[] = [];

  tri(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, color: THREE.Color) {
    const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).normalize();
    for (const v of [a, b, c]) {
      this.pos.push(v.x, v.y, v.z);
      this.nrm.push(n.x, n.y, n.z);
      this.col.push(color.r, color.g, color.b);
    }
  }

  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeBoundingSphere();
    return g;
  }

  get empty() { return this.pos.length === 0; }
}

/** Triangulates a polygon (with holes) as an upward-facing surface at height y. */
function flatPolygon(buf: TriBuffer, outer: Vec2[], holes: Vec2[][] | undefined, y: number, color: THREE.Color) {
  const contour = outer.map(([x, z]) => new THREE.Vector2(x, z));
  const holeV = (holes ?? []).map((h) => h.map(([x, z]) => new THREE.Vector2(x, z)));
  const all = contour.concat(...holeV);
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, holeV)) {
    const a = new THREE.Vector3(all[i].x, y, all[i].y);
    let b = new THREE.Vector3(all[j].x, y, all[j].y);
    let c = new THREE.Vector3(all[k].x, y, all[k].y);
    // Normal y = dz1*dx2 - dx1*dz2; make it point up.
    if ((b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z) < 0) [b, c] = [c, b];
    buf.tri(a, b, c, color);
  }
}

/** Straight ribbon pieces along a polyline, extended at both ends to cover joints. */
function ribbon(buf: TriBuffer, pts: Vec2[], width: number, y: number, color: THREE.Color) {
  const hw = width / 2;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const len = Math.hypot(bx - ax, bz - az);
    if (len < 0.01) continue;
    const ux = (bx - ax) / len, uz = (bz - az) / len;
    const nx = -uz * hw, nz = ux * hw;
    const ex = ux * hw * 0.9, ez = uz * hw * 0.9;
    const p0 = new THREE.Vector3(ax - ex + nx, y, az - ez + nz);
    const p1 = new THREE.Vector3(ax - ex - nx, y, az - ez - nz);
    const p2 = new THREE.Vector3(bx + ex - nx, y, bz + ez - nz);
    const p3 = new THREE.Vector3(bx + ex + nx, y, bz + ez + nz);
    // Up-facing winding.
    const up = (p1.z - p0.z) * (p2.x - p0.x) - (p1.x - p0.x) * (p2.z - p0.z) >= 0;
    if (up) { buf.tri(p0, p1, p2, color); buf.tri(p0, p2, p3, color); } else { buf.tri(p0, p2, p1, color); buf.tri(p0, p3, p2, color); }
  }
}

export interface BuildCityOptions extends LookOptions {
  /** Building ids replaced by hand-built landmarks. */
  skip?: Set<string>;
  roads: RoadField;
  index: BuildingIndex;
  /** Gates and shopfronts: the walls leave room for them. */
  openings: Opening[];
}

export interface CityMeshes { group: THREE.Group; facades: FacadeStream; walls: Map<string, Wall[]> }

export function buildCity(city: CityData, opts: BuildCityOptions): CityMeshes {
  const group = new THREE.Group();
  group.name = 'city';
  group.add(buildGround(city, opts.roads));

  // Areas: water and plazas below parks and grass.
  const areaBuf = new TriBuffer();
  const order = ['water', 'plaza', 'park', 'pitch', 'grass'] as const;
  for (const kind of order) {
    for (const a of city.areas.filter((a) => a.kind === kind)) {
      flatPolygon(areaBuf, a.outer, a.holes, 0.01 + order.indexOf(kind) * 0.004, COLORS[kind]);
    }
  }
  const lawn = (offset: number) => groundShader(new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -offset, polygonOffsetUnits: -offset * 4 }), opts.roads, 'areas', LAWN);
  const areas = new THREE.Mesh(areaBuf.geometry(), lawn(1));
  areas.receiveShadow = true;
  group.add(areas);

  const footBuf = new TriBuffer();
  const bridgeBuf = new TriBuffer();
  for (const r of city.roads) {
    if (r.bridge) ribbon(bridgeBuf, r.pts, r.w + 2, 7, COLORS.bridge);
    else if (r.kind === 'foot') ribbon(footBuf, r.pts, r.w, 0.035, COLORS.foot);
  }
  if (!footBuf.empty) {
    const m = new THREE.Mesh(footBuf.geometry(), lawn(2));
    m.receiveShadow = true;
    group.add(m);
  }
  if (!bridgeBuf.empty) {
    const bridges = new THREE.Mesh(bridgeBuf.geometry(), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    bridges.castShadow = true;
    group.add(bridges);
  }

  // Houses in their simple form, merged per tile.
  const tiles = new Map<string, HouseBuffer>(), houses: House[] = [], wallsOf = new Map<string, Wall[]>();
  for (const b of city.buildings) {
    if (opts.skip?.has(b.id)) continue;
    const [cx, cz] = b.outer[0];
    const key = `${Math.floor(cx / TILE)},${Math.floor(cz / TILE)}`;
    let buf = tiles.get(key);
    if (!buf) tiles.set(key, (buf = new HouseBuffer()));
    const style = buildingStyle(b, opts), walls = layoutRing(b, b.outer, false, style, opts.index, opts.openings);
    wallsOf.set(b.id, walls);
    const detailed = !b.scenery && style.kind !== 0, id = detailed ? houses.length : -1;
    for (const w of walls) { buf.wall(w, id); if (style.kind) buf.cornice(w, id); }
    for (const h of b.holes ?? []) for (const w of layoutRing(b, h, true, { ...style, kind: 2, wall: style.wall.clone().multiplyScalar(0.92) }, opts.index, [])) buf.wall(w, -1);
    roof(buf, b, walls);
    if (!detailed) continue;
    const xs = b.outer.map((p) => p[0]), zs = b.outer.map((p) => p[1]);
    const x = (Math.min(...xs) + Math.max(...xs)) / 2, z = (Math.min(...zs) + Math.max(...zs)) / 2;
    houses.push({ id, walls, x, z, rx: Math.max(...xs) - x, rz: Math.max(...zs) - z });
  }
  const hidden = new HiddenHouses(houses.length), material = facadeMaterial(hidden);
  for (const [key, buf] of tiles) {
    if (buf.empty) continue;
    const m = new THREE.Mesh(buf.geometry(), material);
    m.name = `buildings ${key}`;
    m.castShadow = true;
    m.receiveShadow = true;
    group.add(m);
  }
  const facades = new FacadeStream(houses, hidden);
  group.add(facades.group, buildTrees(city.trees));
  return { group, facades, walls: wallsOf };
}
