import * as THREE from 'three';
import type { CityData } from '../world/cityData';
import { pointInPolygon } from '../world/collision';
import { merge } from '../world/items/models';
import { CAR_PAINT, carGeometry } from '../world/style/cars';
import { paintedMaterial } from '../world/style/surface';
import { hourIn, hourOf } from '../state/time';
import { TRAFFIC } from '../state/balance';
import { laneOffset } from './lanes';
import { groundY } from '../world/style/roadField';

// Moving cars on the OSM roads. Drive on the right at ~8 m/s, slow down at junctions,
// keep their distance, honk and brake for a player standing in the road ahead, and
// can't stop in time if you step out close in front. One-way rules come from OSM when
// the baked map has them. Each car looks along the way it is about to drive, so it stops
// behind whatever is there, and takes turns at junctions; two cars never share a spot.
// Pedestrian ways and car-free roads stay empty.

interface Node { x: number; z: number; edges: number[]; }
interface Edge { a: number; b: number; len: number; w: number; oneway: 0 | 1 | -1; }
/** Another vehicle on the road (sweeper, garbage truck). */
export interface Vehicle { x: number; z: number; heading: number }
interface Car {
  edge: number; from: number; t: number; speed: number;
  x: number; z: number; heading: number;
  color: number; taxi: boolean;
  honkCd: number; hold: number;
  /** The edge after this one, chosen early so the car can look round the corner (−1: none). */
  next: number;
  /** Seconds spent standing behind other traffic. */
  wait: number;
}

const MAX = 32;
const SPAWN_MIN = 70, SPAWN_MAX = 190, DESPAWN = 240;
const NO_CARS = new Set(['pedestrian', 'service', 'footway', 'path', 'cycleway', 'steps', 'track']);

const TOUCH = 2.0;
/** Smallest distance between two vehicles, each taken as three circles along its length. */
function spacing(x: number, z: number, heading: number, o: Vehicle) {
  const ax = Math.sin(heading), az = Math.cos(heading), bx = Math.sin(o.heading), bz = Math.cos(o.heading);
  let best = Infinity;
  for (const i of [-1.25, 0, 1.25]) for (const j of [-1.25, 0, 1.25]) best = Math.min(best, Math.hypot(x + ax * i - o.x - bx * j, z + az * i - o.z - bz * j));
  return best;
}

export class Traffic {
  readonly group = new THREE.Group();
  readonly cars: Car[] = [];
  private nodes: Node[] = [];
  private edges: Edge[] = [];
  private body: THREE.InstancedMesh;
  private lights: THREE.InstancedMesh;
  private lightMat: THREE.MeshBasicMaterial;
  private signs: THREE.InstancedMesh;
  private spawnTimer = 0;
  /** Cars that have the right to be in each junction. */
  private junctions = new Map<number, Map<Car, { from: number; inn: number; out: number }>>();
  private m = new THREE.Matrix4();
  /** Called when a car hits the player. */
  onHit: () => void = () => {};
  /** Called when a car honks (with distance to the player). */
  onHonk: (d: number) => void = () => {};

  constructor(city: CityData) {
    const index = new Map<string, number>();
    const node = (x: number, z: number) => {
      const k = `${x},${z}`;
      let i = index.get(k);
      if (i === undefined) { i = this.nodes.length; this.nodes.push({ x, z, edges: [] }); index.set(k, i); }
      return i;
    };
    for (const r of city.roads) {
      if (r.kind !== 'road' || r.bridge || r.nocars || NO_CARS.has(r.hw)) continue;
      for (let i = 0; i < r.pts.length - 1; i++) {
        const [ax, az] = r.pts[i], [bx, bz] = r.pts[i + 1];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 0.5) continue;
        const near = (x: number, z: number) => pointInPolygon(x, z, city.boundary) || pointInPolygon(x + 15, z, city.boundary) || pointInPolygon(x - 15, z, city.boundary) || pointInPolygon(x, z + 15, city.boundary) || pointInPolygon(x, z - 15, city.boundary);
        if (!near(ax, az) && !near(bx, bz)) continue;
        const a = node(ax, az), b = node(bx, bz);
        const e = this.edges.length;
        this.edges.push({ a, b, len, w: r.w, oneway: r.oneway ?? 0 });
        this.nodes[a].edges.push(e);
        this.nodes[b].edges.push(e);
      }
    }
    this.body = new THREE.InstancedMesh(carGeometry('hatch'), paintedMaterial, MAX);
    this.body.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX * 3), 3);
    this.body.count = 0;
    this.body.castShadow = this.body.receiveShadow = true;
    this.body.frustumCulled = false;
    // Headlights: two bright quads at the front, on at night.
    const hl = new THREE.BufferGeometry();
    const quads = [new THREE.PlaneGeometry(0.26, 0.09).rotateY(Math.PI).translate(-0.62, 0.665, -2.1), new THREE.PlaneGeometry(0.26, 0.09).rotateY(Math.PI).translate(0.62, 0.665, -2.1)];
    hl.copy(merge(quads.map((q) => { q.deleteAttribute('uv'); return q; })));
    this.lightMat = new THREE.MeshBasicMaterial({ color: 0x8a8a80 });
    this.lights = new THREE.InstancedMesh(hl, this.lightMat, MAX);
    this.lights.count = 0;
    this.lights.frustumCulled = false;
    // Roof sign on taxis.
    this.signs = new THREE.InstancedMesh(new THREE.BoxGeometry(0.6, 0.18, 0.25).translate(0, 1.54, 0.3), new THREE.MeshLambertMaterial({ color: 0xf2e8a0, emissive: 0x403a10 }), MAX);
    this.signs.count = 0;
    this.signs.frustumCulled = false;
    this.group.add(this.body, this.lights, this.signs);
  }

  reset() { this.cars.length = 0; this.junctions.clear(); }

  private other(e: number, n: number) { const E = this.edges[e]; return n === E.a ? E.b : E.a; }

  /** May a car drive edge e starting at node `from`? */
  private allowed(e: number, from: number) {
    const E = this.edges[e];
    return E.oneway === 0 || (E.oneway === 1 ? from === E.a : from === E.b);
  }

  /** Lane position and heading at distance t along edge e, entered at node `from`. */
  private lane(e: number, from: number, t: number): [number, number, number] {
    const E = this.edges[e], A = this.nodes[from], B = this.nodes[this.other(e, from)];
    const ux = (B.x - A.x) / E.len, uz = (B.z - A.z) / E.len, off = laneOffset(E.w, E.oneway !== 0);
    return [A.x + ux * t - uz * off, A.z + uz * t + ux * off, Math.atan2(-ux, -uz)];
  }

  private place(c: Car) {
    const [x, z, want] = this.lane(c.edge, c.from, c.t);
    c.x = x; c.z = z;
    let d = want - c.heading;
    d = Math.atan2(Math.sin(d), Math.cos(d));
    c.heading += Math.abs(d) > 1.2 ? d : d * 0.25;
  }

  /** Where the car goes after its edge: any allowed street, back only from a dead end. */
  private choose(e: number, from: number) {
    const node = this.other(e, from), opts = this.nodes[node].edges.filter((o) => o !== e && this.allowed(o, node));
    return opts.length ? opts[Math.floor(Math.random() * opts.length)] : this.allowed(e, node) ? e : -1;
  }

  /** Metres the car can drive before it would touch another vehicle, up to `far`. */
  private clearAhead(c: Car, others: readonly Vehicle[], far: number) {
    const around = others.filter((o) => o !== c && Math.abs(o.x - c.x) < far + 8 && Math.abs(o.z - c.z) < far + 8);
    if (!around.length) return far;
    const len = this.edges[c.edge].len;
    for (let s = 0.5; s <= far; s += 0.75) {
      const t = c.t + s;
      let p: [number, number, number];
      if (t <= len) p = this.lane(c.edge, c.from, t);
      else if (c.next >= 0) p = this.lane(c.next, this.other(c.edge, c.from), Math.min(t - len, this.edges[c.next].len));
      else return far;
      for (const o of around) {
        const now = spacing(c.x, c.z, c.heading, o);
        const then = spacing(p[0], p[1], p[2], o);
        // Already touching (it was dropped there): only driving deeper counts.
        if (then < TOUCH && then < now - 0.05) return s;
      }
    }
    return far;
  }

  /** One car at a time through a junction, unless they follow each other or pass straight by. */
  private mayEnter(c: Car, node: number) {
    const inn = this.lane(c.edge, c.from, 0)[2], out = c.next < 0 ? inn : this.lane(c.next, node, 0)[2];
    const straight = (a: number, b: number) => Math.cos(a - b) > 0.85;
    const held = this.junctions.get(node) ?? this.junctions.set(node, new Map()).get(node)!;
    for (const [o, w] of held) {
      if (o === c) return true;
      if (!this.cars.includes(o) || Math.hypot(o.x - this.nodes[node].x, o.z - this.nodes[node].z) > 11) { held.delete(o); continue; }
      const follows = w.from === c.from, passes = straight(inn, out) && straight(w.inn, w.out) && Math.cos(inn - w.inn) < -0.85;
      if (!follows && !passes) return false;
    }
    held.set(c, { from: c.from, inn, out });
    return true;
  }

  private spawn(px: number, pz: number) {
    const cand: number[] = [];
    this.edges.forEach((e, i) => {
      const A = this.nodes[e.a], B = this.nodes[e.b];
      const d = Math.hypot((A.x + B.x) / 2 - px, (A.z + B.z) / 2 - pz);
      if (d > SPAWN_MIN && d < SPAWN_MAX) cand.push(i);
    });
    if (!cand.length) return;
    const e = cand[Math.floor(Math.random() * cand.length)];
    const E = this.edges[e];
    let from = Math.random() < 0.5 ? E.a : E.b;
    if (!this.allowed(e, from)) from = this.other(e, from);
    const t = Math.random() * E.len;
    const [sx, sz] = this.lane(e, from, t);
    if (this.cars.some((c) => Math.hypot(c.x - sx, c.z - sz) < 11)) return;
    const taxi = Math.random() < 0.18;
    const c: Car = { edge: e, from, t, speed: TRAFFIC.speed, x: 0, z: 0, heading: 0, color: taxi ? 0xf2c418 : CAR_PAINT[Math.floor(Math.random() * CAR_PAINT.length)], taxi, honkCd: 0, hold: 0, next: this.choose(e, from), wait: 0 };
    this.place(c);
    const A = this.nodes[from], B = this.nodes[this.other(e, from)];
    c.heading = Math.atan2(-(B.x - A.x), -(B.z - A.z));
    this.cars.push(c);
  }

  private target(minute: number) {
    const h = hourOf(minute);
    if (hourIn(h, 2, 6)) return TRAFFIC.near[2];
    if (hourIn(h, 20, 2)) return TRAFFIC.near[1];
    return TRAFFIC.near[0];
  }

  update(dt: number, minute: number, player: { x: number; z: number }, night: number, trucks: readonly Vehicle[] = []) {
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const c = this.cars[i];
      const d = Math.hypot(c.x - player.x, c.z - player.z);
      // A knot of cars that cannot sort itself out disappears once nobody is close.
      const stuck = d > 40 && (c.wait > 10 || this.cars.some((o, j) => j < i && Math.abs(o.x - c.x) < 5 && spacing(c.x, c.z, c.heading, o) < 1.8));
      if (d > DESPAWN || c.hold > 100 || stuck) this.cars.splice(i, 1);
    }
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = 0.4;
      const want = Math.min(MAX, this.target(minute));
      // Fill up quickly at the start of a run, then trickle.
      for (let k = 0; k < (this.cars.length < want / 2 ? 6 : 1) && this.cars.length < want; k++) this.spawn(player.x, player.z);
    }
    const vehicles: Vehicle[] = [...this.cars, ...trucks];
    for (const c of this.cars) this.step(c, dt, player, vehicles);
    this.draw(night);
  }

  private step(c: Car, dt: number, player: { x: number; z: number }, vehicles: readonly Vehicle[]) {
    c.honkCd -= dt;
    if (c.hold > 0) { c.hold -= dt; c.speed = 0; return; }
    const E = this.edges[c.edge];
    const fx = -Math.sin(c.heading), fz = -Math.cos(c.heading);
    let want = TRAFFIC.speed;
    // Slow for junctions.
    const toEnd = E.len - c.t;
    const end = this.other(c.edge, c.from);
    if (this.nodes[end].edges.length >= 3 && toEnd < 14) {
      want = Math.min(want, 4 + toEnd * 0.3);
      // Wait at the corner until the junction is free.
      if (toEnd > 6 ? !this.mayEnter(c, end) : !this.junctions.get(end)?.has(c) && !this.mayEnter(c, end)) want = Math.min(want, Math.max(0, (toEnd - 7) * 0.9));
    }
    // Keep a gap to whatever stands or drives ahead, round the corner too.
    const room = this.clearAhead(c, vehicles, 14);
    if (room < 14) want = Math.min(want, Math.max(0, (room - 1.4) * 1.1));
    c.wait = c.speed < 0.3 && want < 0.3 ? c.wait + dt : 0;
    // The player in the road ahead: honk and brake; too close and fast means a hit.
    {
      const dx = player.x - c.x, dz = player.z - c.z;
      const ahead = dx * fx + dz * fz;
      const lat = Math.abs(dx * fz - dz * fx);
      if (ahead > -2.2 && ahead < 18 && lat < 1.3) {
        if (ahead > 2.6) {
          want = Math.min(want, Math.max(0, (ahead - 4) * 0.8));
          if (c.honkCd <= 0) { c.honkCd = 3; this.onHonk(Math.hypot(dx, dz)); }
        } else if (c.speed > 2.5) {
          c.hold = 1.5;
          c.speed = 0;
          this.onHit();
          return;
        } else want = 0;
      }
    }
    const acc = want > c.speed ? 3 : 7;
    c.speed += Math.sign(want - c.speed) * Math.min(Math.abs(want - c.speed), acc * dt);
    c.t += Math.min(c.speed * dt, Math.max(0, room - 0.4));
    if (c.t >= E.len) {
      const node = end, next = c.next;
      // Dead end: a U-turn if the road allows it, otherwise it drove off the map.
      if (next < 0) { c.t = 0; c.hold = 999; return; }
      c.t -= E.len;
      c.from = node;
      c.edge = next;
      if (c.t > this.edges[next].len) c.t = 0;
      c.next = this.choose(next, node);
    }
    this.place(c);
  }

  /** Pushes a circle out of the cars (they are solid). */
  pushOut(x: number, z: number, r: number): [number, number] {
    for (const c of this.cars) {
      const fx = -Math.sin(c.heading), fz = -Math.cos(c.heading);
      for (const k of [-1.3, 0, 1.3]) {
        const cx = c.x + fx * k, cz = c.z + fz * k;
        const dx = x - cx, dz = z - cz, d = Math.hypot(dx, dz), min = r + 0.95;
        if (d < min && d > 1e-4) { x = cx + (dx / d) * min; z = cz + (dz / d) * min; }
      }
    }
    return [x, z];
  }

  private draw(night: number) {
    const col = new THREE.Color();
    let s = 0;
    this.cars.forEach((c, i) => {
      this.m.makeRotationY(c.heading).setPosition(c.x, groundY(c.x, c.z), c.z);
      this.body.setMatrixAt(i, this.m);
      this.body.setColorAt(i, col.setHex(c.color));
      this.lights.setMatrixAt(i, this.m);
      if (c.taxi) this.signs.setMatrixAt(s++, this.m);
    });
    this.body.count = this.lights.count = this.cars.length;
    this.signs.count = s;
    this.body.instanceMatrix.needsUpdate = this.lights.instanceMatrix.needsUpdate = this.signs.instanceMatrix.needsUpdate = true;
    if (this.body.instanceColor) this.body.instanceColor.needsUpdate = true;
    this.lights.visible = night > 0.05;
    this.lightMat.color.setRGB(1 + night, 0.95 + night, 0.8 + night * 0.8);
  }
}
