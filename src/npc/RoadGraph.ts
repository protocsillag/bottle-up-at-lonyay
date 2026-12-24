import type { CityData, Vec2 } from '../world/cityData';
import type { Placement } from '../world/placement';
import { pointInPolygon } from '../world/collision';

// A walking graph from the OSM ways: road edges are walked on the pavement (offset to
// the right of travel), footpath edges on the path itself. OSM ways that share a node
// share exact baked coordinates, so vertices are joined by key.

const STEP = 0.75, LANE = 0.25, SIDE = 11, LANES = SIDE * 2 + 1;

export interface GEdge { a: number; b: number; len: number; off: number; /** Half the roadway: the kerb line. */ kerb: number; road: boolean; name?: string; }
export interface GNode { x: number; z: number; edges: number[]; }

export class RoadGraph {
  readonly nodes: GNode[] = [];
  readonly edges: GEdge[] = [];
  private index = new Map<string, number>();
  /** How bad it is to stand at (x, z): 0 is free. Set once every solid thing is in place. */
  obstacle: (x: number, z: number) => number = () => 0;
  /** Per edge and direction: distance right of the road's middle, every STEP metres. */
  private walks = new Map<number, Float32Array>();
  /** Forget the walking lines (road works move between runs). */
  clearWalks() { this.walks.clear(); }

  constructor(city: CityData, place: Placement) {
    const node = ([x, z]: Vec2) => {
      const k = `${x},${z}`;
      let i = this.index.get(k);
      if (i === undefined) { i = this.nodes.length; this.nodes.push({ x, z, edges: [] }); this.index.set(k, i); }
      return i;
    };
    for (const r of city.roads) {
      if (r.bridge || r.hw === 'steps') continue;
      for (let i = 0; i < r.pts.length - 1; i++) {
        const pa = r.pts[i], pb = r.pts[i + 1];
        // Keep the network to the playable area (plus a little).
        if (!pointInPolygon(pa[0], pa[1], city.boundary) && !pointInPolygon(pb[0], pb[1], city.boundary)) continue;
        const len = Math.hypot(pb[0] - pa[0], pb[1] - pa[1]);
        if (len < 0.3) continue;
        let off = 0;
        if (r.kind === 'road') {
          // Pavement offset, pulled in where the street is too narrow for it.
          const ux = (pb[0] - pa[0]) / len, uz = (pb[1] - pa[1]) / len;
          const mx = (pa[0] + pb[0]) / 2, mz = (pa[1] + pb[1]) / 2;
          off = r.w / 2 + 1.5;
          for (const o of [r.w / 2 + 1.5, r.w / 2 + 0.9, r.w / 2 + 0.3]) {
            off = o;
            if (place.free(mx - uz * o, mz + ux * o, 0.4) && place.free(mx + uz * o, mz - ux * o, 0.4)) break;
          }
        }
        const a = node(pa), b = node(pb);
        const e = this.edges.length;
        this.edges.push({ a, b, len, off, kerb: r.kind === 'road' ? r.w / 2 : 0, road: r.kind === 'road', name: r.name });
        this.nodes[a].edges.push(e);
        this.nodes[b].edges.push(e);
      }
    }
  }

  /** Edges with a midpoint within r metres of (x, z). */
  edgesNear(x: number, z: number, rMin: number, rMax: number) {
    const out: number[] = [];
    this.edges.forEach((e, i) => {
      const a = this.nodes[e.a], b = this.nodes[e.b];
      const d = Math.hypot((a.x + b.x) / 2 - x, (a.z + b.z) / 2 - z);
      if (d >= rMin && d <= rMax) out.push(i);
    });
    return out;
  }

  /** The line people walk along edge e: the usual pavement line, bent around parked cars,
   *  planters and walls (cheapest path over a strip of side steps). */
  private walk(e: number, from: number) {
    const key = e * 2 + (from === this.edges[e].a ? 0 : 1), known = this.walks.get(key);
    if (known) return known;
    const E = this.edges[e], A = this.nodes[from], B = this.nodes[this.other(e, from)];
    const ux = (B.x - A.x) / E.len, uz = (B.z - A.z) / E.len;
    const rows = Math.max(2, Math.ceil(E.len / STEP) + 1), low = E.off - SIDE * LANE;
    const cost = new Float32Array(rows * LANES), back = new Int8Array(rows * LANES);
    for (let i = 0; i < rows; i++) {
      const t = (i / (rows - 1)) * E.len;
      for (let j = 0; j < LANES; j++) {
        const o = low + j * LANE;
        let c = Math.abs(o - E.off) * 0.4 + this.obstacle(A.x + ux * t - uz * o, A.z + uz * t + ux * o);
        if (E.road && o < E.kerb + 0.2) c += 5; // off the pavement
        if (i) {
          let best = Infinity;
          for (let k = -2; k <= 2; k++) {
            if (j + k < 0 || j + k >= LANES) continue;
            const v = cost[(i - 1) * LANES + j + k] + Math.abs(k) * 0.25;
            if (v < best) { best = v; back[i * LANES + j] = k; }
          }
          c += best;
        }
        cost[i * LANES + j] = c;
      }
    }
    let j = 0;
    for (let k = 1; k < LANES; k++) if (cost[(rows - 1) * LANES + k] < cost[(rows - 1) * LANES + j]) j = k;
    const line = new Float32Array(rows);
    for (let i = rows - 1; i >= 0; i--) { line[i] = low + j * LANE; j += back[i * LANES + j]; }
    this.walks.set(key, line);
    return line;
  }

  /** Position on edge e at distance t from `from`, on the walking line right of travel. */
  point(e: number, from: number, t: number): [number, number, number] {
    const E = this.edges[e];
    const A = this.nodes[from], B = this.nodes[this.other(e, from)];
    const ux = (B.x - A.x) / E.len, uz = (B.z - A.z) / E.len;
    const line = this.walk(e, from), n = line.length - 1, f = Math.max(0, Math.min(1, t / E.len)) * n, i = Math.min(n - 1, Math.floor(f));
    const o = line[i] + (line[i + 1] - line[i]) * (f - i), slope = ((line[i + 1] - line[i]) * n) / E.len;
    return [A.x + ux * t - uz * o, A.z + uz * t + ux * o, Math.atan2(-(ux - uz * slope), -(uz + ux * slope))];
  }

  other(e: number, n: number) { const E = this.edges[e]; return n === E.a ? E.b : E.a; }
}
