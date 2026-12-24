import * as THREE from 'three';
import type { RoadGraph } from './RoadGraph';
import type { CityData, Vec2 } from '../world/cityData';
import type { Placement } from '../world/placement';
import { merge } from '../world/items/models';
import { hourIn, hourOf } from '../state/time';
import { cosmetic, randomColors } from './looks';
import { CharacterModel, type CharacterColors, type CharacterOptions } from '../player/CharacterModel';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { pointInPolygon } from '../world/collision';
import { groundY } from '../world/style/roadField';

// Pedestrians: each one is a low-detail CharacterModel (one draw call, built when they come into
// view). Walkers follow the road graph on the pavement; bar crowds stand on Ráday utca at night,
// picnickers sit on the Nehru part lawn in the evening, and street people sit on benches or push
// trolleys.

export type NpcType = 'commuter' | 'tourist' | 'student' | 'pensioner' | 'dogwalker' | 'bar' | 'picnic' | 'street' | 'warden';
type Prop = 'none' | 'phone' | 'backpack' | 'trolley' | 'dog' | 'cart' | 'bottle' | 'bag';
type Mode = 'walk' | 'stand' | 'sit';

export interface Npc {
  type: NpcType;
  colors: CharacterColors;
  hat: boolean;
  /** Clothes and hair; the model is built from them when first drawn. */
  look: CharacterOptions;
  model: CharacterModel | null;
  prop: Prop;
  mode: Mode;
  x: number; z: number; heading: number;
  speed: number; baseSpeed: number;
  edge: number; from: number; t: number;
  phase: number;
  timer: number;
  /** Stationary NPCs belong to a group (spawned and removed together). */
  group: number;
  dropTimer: number;
}

const MAX = 60;
const SPAWN_MIN = 45, SPAWN_MAX = 115, DESPAWN = 150;

function colored(g: THREE.BufferGeometry, color: number) {
  g.deleteAttribute('uv');
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

type HeldProp = 'phone' | 'bottle' | 'trolley' | 'cart';
const PROPS: Record<HeldProp, () => THREE.BufferGeometry> = {
  phone: () => colored(new RoundedBoxGeometry(0.075, 0.145, 0.012, 2, 0.006), 0x111111),
  bottle: () => colored(new THREE.LatheGeometry(BOTTLE.map(([r, y]) => new THREE.Vector2(r, y)), 10), 0x2f7a3a),
  trolley: () => merge([
    colored(new RoundedBoxGeometry(0.34, 0.52, 0.24, 2, 0.05).translate(0, 0.42, 0), 0x7a2a2a), colored(new RoundedBoxGeometry(0.36, 0.09, 0.26, 2, 0.04).translate(0, 0.68, 0), 0x9a3a34),
    ...[-0.1, 0.1].map((x) => colored(new THREE.CylinderGeometry(0.009, 0.009, 0.32, 6).translate(x, 0.84, 0.12), 0x55595e)),
    colored(new THREE.CapsuleGeometry(0.014, 0.2, 3, 8).rotateZ(Math.PI / 2).translate(0, 1.0, 0.12), 0x1c1c1e),
    ...[-0.16, 0.16].map((x) => colored(new THREE.CylinderGeometry(0.08, 0.08, 0.035, 14).rotateZ(Math.PI / 2).translate(x, 0.08, 0.1), 0x222222)),
  ]).translate(0.36, 0, 0.42),
  cart: () => merge([
    ...[0.55, 0.68, 0.81, 0.94].flatMap((y) => { const k = 0.82 + (y - 0.55) * 0.45; return [
      ...[-1, 1].map((s) => colored(new THREE.CylinderGeometry(0.008, 0.008, 0.9 * k, 5).rotateX(Math.PI / 2).translate(0.29 * k * s, y, 0), 0x9aa0a6)),
      ...[-1, 1].map((s) => colored(new THREE.CylinderGeometry(0.008, 0.008, 0.58 * k, 5).rotateZ(Math.PI / 2).translate(0, y, 0.45 * k * s), 0x9aa0a6))]; }),
    ...[-0.4, -0.2, 0, 0.2, 0.4].flatMap((z) => [-1, 1].map((s) => colored(new THREE.CylinderGeometry(0.007, 0.007, 0.42, 4).rotateZ(-0.12 * s).translate(0.265 * s, 0.75, z), 0x9aa0a6))),
    colored(new RoundedBoxGeometry(0.46, 0.03, 0.72, 1, 0.01).translate(0, 0.54, 0), 0x80868c),
    colored(new THREE.CapsuleGeometry(0.017, 0.56, 3, 8).rotateZ(Math.PI / 2).translate(0, 1.02, 0.5), 0xb23428),
    colored(new THREE.SphereGeometry(0.3, 10, 8).scale(0.85, 0.75, 1.15).translate(0, 0.9, -0.05), 0x2a5fb4), // a sack of collected stuff
    colored(new THREE.SphereGeometry(0.17, 8, 6).translate(0.08, 1.1, -0.2), 0xd8cfb8),
    ...[[-0.22, -0.34], [0.22, -0.34], [-0.22, 0.34], [0.22, 0.34]].flatMap(([x, z]) => [colored(new THREE.CylinderGeometry(0.06, 0.06, 0.03, 12).rotateZ(Math.PI / 2).translate(x, 0.06, z), 0x222222), colored(new THREE.CylinderGeometry(0.01, 0.01, 0.42, 5).translate(x, 0.32, z), 0x80868c)]),
  ]).translate(0, 0, -0.95),
};
const BOTTLE: [number, number][] = [[0, -0.1], [0.03, -0.1], [0.031, 0.03], [0.014, 0.075], [0.012, 0.13], [0, 0.13]];

const TYPE_PROPS: Record<NpcType, Prop[]> = {
  commuter: ['none', 'bag', 'none'], tourist: ['phone', 'backpack', 'phone'], student: ['backpack', 'backpack', 'phone'],
  pensioner: ['trolley', 'bag', 'trolley'], dogwalker: ['dog'], bar: ['bottle', 'bottle', 'none'], picnic: ['bottle', 'none'],
  street: ['cart', 'none', 'bag'],
  warden: ['phone', 'none'],
};
const TYPE_SPEED: Record<NpcType, number> = { commuter: 1.45, tourist: 1.0, student: 1.35, pensioner: 0.8, dogwalker: 1.1, bar: 0, picnic: 0, street: 0.75, warden: 0.9 };

/** Walker mix by hour. */
function walkerMix(h: number): Record<string, number> {
  if (hourIn(h, 7, 10)) return { commuter: 0.45, student: 0.2, pensioner: 0.13, dogwalker: 0.12, street: 0.06, tourist: 0.04 };
  if (hourIn(h, 10, 18)) return { tourist: 0.3, pensioner: 0.2, student: 0.2, commuter: 0.1, dogwalker: 0.1, street: 0.1, warden: 0.05 };
  if (hourIn(h, 18, 2)) return { student: 0.35, tourist: 0.2, commuter: 0.15, dogwalker: 0.1, street: 0.2 };
  return { street: 0.55, student: 0.3, dogwalker: 0.15 };
}
/** Target number of walkers around the player by hour (stationary groups come on top, all within MAX). */
function walkerTarget(h: number) {
  if (hourIn(h, 7, 10)) return 40;
  if (hourIn(h, 10, 18)) return 36;
  if (hourIn(h, 18, 22)) return 34;
  if (hourIn(h, 22, 2)) return 26;
  if (hourIn(h, 2, 5)) return 5;
  return 12;
}

export interface CrowdHooks {
  /** An NPC finished a drink and dropped it. */
  drop(x: number, z: number): void;
  /** A dog walker's dog left a pile. */
  dogMess(x: number, z: number): void;
  /** A street person greets the player. */
  greet(): void;
}

export class Crowd {
  readonly group = new THREE.Group();
  readonly npcs: Npc[] = [];
  /** Cap on visible people (graphics quality). */
  maxNpcs = MAX;
  private propGeometry = {} as Record<HeldProp, THREE.BufferGeometry>;
  private propMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
  private groupId = 1;
  private spawnTimer = 0;
  private greetCooldown = 0;
  private benches: Vec2[];
  private radayEdges: number[];
  private nehruSpots: Vec2[];
  /** Extra places where evening bar groups stand (the riverside pubs). */
  private barSpots: Vec2[] = [];
  addBarSpots(spots: Vec2[]) { this.barSpots.push(...spots); }

  constructor(city: CityData, private graph: RoadGraph, place: Placement, private hooks: CrowdHooks) {
    this.group.name = 'crowd';
    for (const k of Object.keys(PROPS) as HeldProp[]) this.propGeometry[k] = PROPS[k]();
    this.benches = city.benches.filter(([x, z]) => pointInPolygon(x, z, city.boundary) && place.free(x, z, 0.3));
    this.radayEdges = graph.edges.map((e, i) => [e, i] as const).filter(([e]) => e.name === 'Ráday utca' && e.road).map(([, i]) => i);
    this.nehruSpots = place.spots.filter((s) => s.zone === 'nehru' && s.green).map((s) => [s.x, s.z] as Vec2);
  }

  reset() { for (const n of this.npcs) this.release(n); this.npcs.length = 0; this.spawnTimer = 0; this.graph.clearWalks(); }

  private make(type: NpcType, x: number, z: number, heading: number, mode: Mode, group = 0): Npc {
    const colors = randomColors(cosmetic);
    if (type === 'street') { colors.top = cosmetic.pick([0x5a4a3a, 0x4a4f3a, 0x3a3a3a, 0x6a5a48]); colors.bottoms = 0x3a3530; }
    if (type === 'commuter') { colors.top = cosmetic.pick([0x2c3445, 0x1f1f1f, 0x4a4036, 0x5a5a5a]); }
    // Parking wardens (parkolóőr): yellow hi-vis vests, dark trousers, walking in pairs.
    if (type === 'warden') { colors.top = 0xd8e02a; colors.bottoms = 0x23262e; colors.hat = 0x23262e; }
    const prop = cosmetic.pick(TYPE_PROPS[type]);
    const speed = TYPE_SPEED[type] * (0.85 + Math.random() * 0.3);
    const hat = type === 'street' || type === 'pensioner' ? Math.random() < 0.7 : Math.random() < 0.15;
    return {
      type, colors, hat, look: clothes(type, hat, prop), model: null, prop, mode,
      x, z, heading, speed, baseSpeed: speed, edge: -1, from: -1, t: 0, phase: Math.random() * 10, timer: 0, group,
      dropTimer: 30 + Math.random() * 300,
    };
  }

  private spawnWalker(px: number, pz: number, h: number, rMin: number) {
    let edges = this.graph.edgesNear(px, pz, rMin, SPAWN_MAX);
    if (!edges.length) return;
    // Busy streets at night: Ráday utca gets a share.
    if (hourIn(h, 18, 3) && this.radayEdges.length && Math.random() < 0.3) {
      const near = edges.filter((e) => this.radayEdges.includes(e));
      if (near.length) edges = near;
    }
    const e = edges[Math.floor(Math.random() * edges.length)];
    const E = this.graph.edges[e];
    const type = pickWeighted(walkerMix(h)) as NpcType;
    const from = Math.random() < 0.5 ? E.a : E.b;
    const t = Math.random() * E.len;
    const [x, z, hd] = this.graph.point(e, from, t);
    const n = this.make(type, x, z, hd, 'walk');
    n.edge = e; n.from = from; n.t = t;
    this.npcs.push(n);
    if (type === 'warden' && t + 1.3 < E.len) {
      const [x2, z2] = this.graph.point(e, from, t + 1.3);
      const m = this.make('warden', x2, z2, hd, 'walk');
      m.edge = e; m.from = from; m.t = t + 1.3; m.baseSpeed = m.speed = n.baseSpeed;
      this.npcs.push(m);
    }
  }

  private spawnGroup(kind: 'bar' | 'picnic' | 'bench', px: number, pz: number) {
    const id = this.groupId++;
    if (kind === 'bench') {
      const b = this.benches.filter(([x, z]) => { const d = Math.hypot(x - px, z - pz); return d > SPAWN_MIN && d < SPAWN_MAX; });
      if (!b.length) return;
      const [x, z] = b[Math.floor(Math.random() * b.length)];
      this.npcs.push(this.make('street', x, z, Math.random() * 6.28, 'sit', id));
      return;
    }
    let cx: number, cz: number;
    const pubs = this.barSpots.filter(([x, z]) => { const d = Math.hypot(x - px, z - pz); return d > 25 && d < SPAWN_MAX + 30; });
    if (kind === 'bar' && pubs.length && Math.random() < 0.5) {
      [cx, cz] = pubs[Math.floor(Math.random() * pubs.length)];
    } else if (kind === 'bar') {
      const edges = this.radayEdges.filter((e) => {
        const E = this.graph.edges[e], A = this.graph.nodes[E.a];
        const d = Math.hypot(A.x - px, A.z - pz);
        return d > 30 && d < SPAWN_MAX + 30;
      });
      if (!edges.length) return;
      const e = edges[Math.floor(Math.random() * edges.length)];
      const E = this.graph.edges[e];
      [cx, cz] = this.graph.point(e, Math.random() < 0.5 ? E.a : E.b, Math.random() * E.len);
    } else {
      const s = this.nehruSpots.filter(([x, z]) => { const d = Math.hypot(x - px, z - pz); return d > 30 && d < SPAWN_MAX + 30; });
      if (!s.length) return;
      [cx, cz] = s[Math.floor(Math.random() * s.length)];
    }
    const n = kind === 'bar' ? 3 + Math.floor(Math.random() * 3) : 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
      const r = kind === 'bar' ? 0.75 : 0.9;
      const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
      // Face the middle of the circle.
      const heading = Math.atan2(x - cx, z - cz);
      const npc = this.make(kind === 'bar' ? 'bar' : 'picnic', x, z, heading, kind === 'bar' ? 'stand' : 'sit', id);
      this.npcs.push(npc);
    }
  }

  /** Pushes a circle at (x, z) out of pedestrians. */
  pushOut(x: number, z: number, r: number): [number, number] {
    for (const n of this.npcs) {
      const dx = x - n.x, dz = z - n.z, d = Math.hypot(dx, dz), min = r + 0.28;
      if (d < min && d > 1e-4) { x = n.x + (dx / d) * min; z = n.z + (dz / d) * min; }
    }
    return [x, z];
  }

  /** True if anyone stands within r of (x, z). */
  hit(x: number, z: number, r: number) {
    return this.npcs.some((n) => Math.hypot(n.x - x, n.z - z) < r + 0.28);
  }

  update(dt: number, minute: number, px: number, pz: number, visible: boolean) {
    const h = hourOf(minute);
    this.greetCooldown -= dt;

    // Despawn far away.
    for (let i = this.npcs.length - 1; i >= 0; i--) {
      const n = this.npcs[i];
      if (Math.hypot(n.x - px, n.z - pz) > DESPAWN) this.release(...this.npcs.splice(i, 1));
    }
    // Remove stationary groups out of their hours.
    for (let i = this.npcs.length - 1; i >= 0; i--) {
      const n = this.npcs[i];
      if ((n.type === 'bar' && !hourIn(h, 18, 3)) || (n.type === 'picnic' && !hourIn(h, 16, 23))) {
        if (Math.hypot(n.x - px, n.z - pz) > 40) this.release(...this.npcs.splice(i, 1));
      }
    }

    // Spawn toward the targets.
    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      this.spawnTimer = 0.25;
      const walkers = this.npcs.filter((n) => n.mode === 'walk').length;
      const first = this.npcs.length === 0;
      const scale = this.maxNpcs / MAX;
      for (let k = 0; k < (first ? 30 : 2) && walkers + k < walkerTarget(h) * scale && this.npcs.length < this.maxNpcs; k++) this.spawnWalker(px, pz, h, first ? 15 : SPAWN_MIN);
      const groups = (type: NpcType) => new Set(this.npcs.filter((n) => n.type === type).map((n) => n.group)).size;
      if (hourIn(h, 18, 3) && groups('bar') < 4 && this.npcs.length < this.maxNpcs - 5) this.spawnGroup('bar', px, pz);
      if (hourIn(h, 16, 23) && groups('picnic') < 3 && this.npcs.length < this.maxNpcs - 4) this.spawnGroup('picnic', px, pz);
      if (this.npcs.filter((n) => n.type === 'street' && n.mode === 'sit').length < 3 && this.npcs.length < this.maxNpcs) this.spawnGroup('bench', px, pz);
    }

    for (const n of this.npcs) this.step(n, dt, h, px, pz);
    if (visible) this.draw(px, pz);
    this.group.visible = visible;
  }

  private step(n: Npc, dt: number, h: number, px: number, pz: number) {
    const dp = Math.hypot(n.x - px, n.z - pz);
    // Street people greet you as you pass.
    if (n.type === 'street' && dp < 2.5 && this.greetCooldown <= 0) {
      this.greetCooldown = 25;
      if (Math.random() < 0.35) this.hooks.greet();
    }
    // Finishing a drink.
    n.dropTimer -= dt * (hourIn(h, 18, 2) ? 1 : 0.3);
    if (n.dropTimer <= 0) {
      n.dropTimer = 400 + Math.random() * 900;
      if (n.type === 'bar' || n.type === 'picnic' || n.type === 'student' || n.type === 'tourist') this.hooks.drop(n.x + (Math.random() - 0.5), n.z + (Math.random() - 0.5));
    }
    if (n.mode !== 'walk') { n.phase += dt; return; }

    // Pause for the player standing right in front.
    const fx = -Math.sin(n.heading), fz = -Math.cos(n.heading);
    const ahead = (px - n.x) * fx + (pz - n.z) * fz;
    const lateral = Math.abs((px - n.x) * fz - (pz - n.z) * fx);
    n.speed = ahead > 0 && ahead < 1.3 && lateral < 0.6 ? Math.max(0, n.speed - dt * 4) : Math.min(n.baseSpeed, n.speed + dt * 2);
    // Tourists stop for photos now and then.
    if (n.type === 'tourist') {
      n.timer -= dt;
      if (n.timer < -12) n.timer = 2 + Math.random() * 3;
      if (n.timer > 0) n.speed = 0;
    }
    if (n.type === 'dogwalker') {
      n.timer += dt;
      if (n.timer > 70 + Math.random() * 60) {
        n.timer = 0;
        const s = Math.sin(n.heading), c = Math.cos(n.heading);
        // Where the dog walks: 0.75 left, 0.35 ahead.
        this.hooks.dogMess(n.x - c * 0.75 - s * 0.35, n.z + s * 0.75 - c * 0.35);
      }
    }

    // The line jumps at street corners: people walk over to it, and wait for themselves.
    const [gx, gz] = this.graph.point(n.edge, n.from, n.t);
    if (Math.hypot(gx - n.x, gz - n.z) < 0.6) n.t += n.speed * dt;
    const E = this.graph.edges[n.edge];
    if (n.t >= E.len) {
      // Next edge at the far node: anything but straight back, unless it is a dead end.
      const node = this.graph.other(n.edge, n.from);
      const opts = this.graph.nodes[node].edges.filter((e) => e !== n.edge);
      const next = opts.length ? opts[Math.floor(Math.random() * opts.length)] : n.edge;
      n.t -= E.len;
      n.from = node;
      n.edge = next;
      if (n.t > this.graph.edges[next].len) n.t = 0;
    }
    const [x, z, hd] = this.graph.point(n.edge, n.from, n.t);
    const dx = x - n.x, dz = z - n.z, gap = Math.hypot(dx, dz), go = Math.min(gap, n.speed * 1.4 * dt);
    if (gap > 1e-4) { n.x += (dx / gap) * go; n.z += (dz / gap) * go; }
    let diff = (gap > 0.6 ? Math.atan2(-dx, -dz) : hd) - n.heading;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    n.heading += diff * Math.min(1, dt * 6);
    n.phase += (n.speed / 1.25) * Math.PI * dt;
  }

  private release(...gone: Npc[]) {
    for (const n of gone) {
      if (!n.model) continue;
      this.group.remove(n.model.root);
      n.model.dispose();
      n.model = null;
    }
  }

  private build(n: Npc) {
    const m = new CharacterModel(n.colors, n.look);
    const held = (k: HeldProp) => {
      const o = new THREE.Mesh(this.propGeometry[k], this.propMaterial);
      o.castShadow = o.receiveShadow = true;
      return o;
    };
    if (n.prop === 'phone') { const o = held('phone'); o.position.set(0, -0.36, -0.045); o.rotation.x = -0.35; m.giveRight(o, false); }
    if (n.prop === 'bottle') { const o = held('bottle'); o.position.set(0, -0.35, -0.03); o.rotation.x = 1.1; m.giveRight(o, false); }
    // Props on the ground stay level.
    if (n.prop === 'trolley' || n.prop === 'cart') m.root.add(held(n.prop));
    n.model = m;
    this.group.add(m.root);
  }

  private draw(px: number, pz: number) {
    // A few new people per frame, so a busy street does not stall when it fills up.
    let budget = 6;
    for (const n of this.npcs) {
      if (!n.model) {
        if (budget-- <= 0) continue;
        this.build(n);
      }
      const model = n.model!;
      model.root.position.set(n.x, groundY(n.x, n.z), n.z);
      model.root.rotation.y = n.heading;
      model.shadows = Math.hypot(n.x - px, n.z - pz) < 45;
      const moving = n.mode === 'walk' ? Math.min(1, n.speed / 1.2) : 0;
      const s = Math.sin(n.phase);
      const swing = 0.55 * moving;
      const sit = n.mode === 'sit';
      const arm = (side: -1 | 1): [number, number, number] => {
        const right = side === 1;
        if (right && n.prop === 'phone') return [1.0, 0.0, 1.2];
        if (right && n.prop === 'bottle') return [n.mode === 'walk' ? 0.4 : 0.6 + Math.max(0, Math.sin(n.phase * 0.5)) * 0.7, 0.05, 1.5];
        if (n.prop === 'cart') return [0.85, 0.0, 0.45];
        if (right && n.prop === 'trolley') return [-0.4, 0.05, 0.1];
        if (sit) return [0.55, 0.05, 0.75];
        return [-s * swing * side * 0.9, 0.04, 0.25 + 0.2 * moving];
      };
      const leg = (side: -1 | 1): [number, number] => sit
        ? [1.5, n.type === 'picnic' ? -0.35 : -1.45]
        : [s * swing * side, -Math.max(0, Math.cos(n.phase) * side) * swing * 1.3];
      model.setPose({
        time: n.phase, speed: n.mode === 'walk' ? n.speed : 0,
        y: sit ? (n.type === 'picnic' ? -0.8 : -0.45) : Math.abs(Math.cos(n.phase)) * 0.04 * moving,
        lean: -0.06 * moving - Math.sin(n.phase * 1.7) * 0.01,
        // Bar crowds and picnickers turn their heads while chatting.
        look: n.mode === 'walk' ? 0 : Math.sin(n.phase * 0.7 + n.x) * 0.5,
        armL: arm(-1), armR: arm(1), legL: leg(-1), legR: leg(1),
      });
    }
  }
}

/** Everyday clothes by type of pedestrian. */
function clothes(type: NpcType, hat: boolean, prop: Prop): CharacterOptions {
  const pick = cosmetic.pick;
  const tops: Record<NpcType, NonNullable<CharacterOptions['top']>[]> = {
    commuter: ['tweed', 'coat', 'parka'], tourist: ['tee', 'hoodie', 'parka'], student: ['hoodie', 'tee', 'leather'], pensioner: ['tweed', 'coat', 'parka'],
    dogwalker: ['parka', 'hoodie'], bar: ['tee', 'leather', 'hoodie', 'tweed'], picnic: ['tee', 'hoodie'], street: ['coat', 'parka', 'hoodie'], warden: ['parka'],
  };
  const hats: Record<NpcType, NonNullable<CharacterOptions['hat']>[]> = {
    commuter: ['flatcap', 'beanie'], tourist: ['bucket', 'cap'], student: ['cap', 'beanie'], pensioner: ['flatcap', 'bucket'],
    dogwalker: ['cap', 'beanie'], bar: ['cap', 'flatcap'], picnic: ['bucket', 'cap'], street: ['beanie', 'flatcap'], warden: ['cap'],
  };
  const summer = type === 'tourist' || type === 'picnic';
  return {
    detail: 'low',
    top: pick(tops[type]),
    hat: hat || type === 'warden' ? pick(hats[type]) : 'none',
    hairStyle: pick(['short', 'short', 'long', 'long', type === 'pensioner' ? 'short' : 'bald'] as const),
    face: pick(['none', 'none', 'none', 'stubble', 'moustache', 'beard'] as const),
    bottomsStyle: summer ? pick(['shorts', 'jeans', 'trousers'] as const) : type === 'student' ? pick(['jeans', 'tracksuit'] as const) : pick(['jeans', 'trousers'] as const),
    shoesStyle: type === 'commuter' || type === 'warden' ? 'boots' : summer ? pick(['sneakers', 'sandals'] as const) : 'sneakers',
    accessory: prop === 'backpack' ? 'backpack' : prop === 'dog' ? 'dog' : type === 'tourist' && Math.random() < 0.5 ? 'sunglasses' : 'none',
    prop: prop === 'bag' ? 'bag' : undefined,
    width: 0.92 + Math.random() * 0.18,
    scale: 0.92 + Math.random() * 0.12,
  };
}

function pickWeighted(w: Record<string, number>) {
  let total = 0;
  for (const v of Object.values(w)) total += v;
  let r = Math.random() * total;
  for (const [k, v] of Object.entries(w)) if ((r -= v) < 0) return k;
  return Object.keys(w)[0];
}
