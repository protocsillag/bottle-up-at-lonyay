import * as THREE from 'three';
import type { Placement } from './placement';
import type { GameState } from '../state/GameState';
import type { Interactable } from '../player/Interaction';
import { BIKE } from '../state/balance';
import { groundY } from './style/roadField';
import { Mesher, type Surface } from './style/mesher';
import { surfaceMaterial } from './style/surface';

// Unlocked bikes leaning on railings and lamp posts. F mounts and dismounts; a bike
// left behind stays where it was dropped.

export interface Bike { mesh: THREE.Group; x: number; z: number; heading: number; ridden: boolean; lying: boolean; droppedAt: number; }

const FRAME_COLORS = [0x1f5fa8, 0xb8332b, 0x2b6e3c, 0xe8e2d6, 0x1b1b1b, 0xd8742a, 0x6b4a7a];

export function bikeMesh(color: number) {
  const m = new Mesher(), black = '#1b1c1e', steel = '#a9afb5';
  const rod = (a: number[], b: number[], r: number, c: THREE.ColorRepresentation, s: Surface = 'gloss', sides = 8) => {
    const p = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(p), l = d.length();
    m.add(new THREE.CylinderGeometry(r, r, l, sides), c, s, new THREE.Matrix4().compose(p.addScaledVector(d, 0.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()), new THREE.Vector3(1, 1, 1)));
  };
  const axle = 0.36, R = 0.33;
  for (const z of [-0.55, 0.55]) {
    const at = new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(0, axle, z);
    m.add(new THREE.TorusGeometry(R, 0.024, 8, 32), black, 'soft', at);
    m.add(new THREE.TorusGeometry(R - 0.028, 0.012, 6, 32), steel, 'brass', at);
    rod([-0.05, axle, z], [0.05, axle, z], 0.026, steel, 'brass');
    for (let i = 0; i < 14; i++) {
      const q = (i / 14) * Math.PI * 2;
      rod([i % 2 ? 0.03 : -0.03, axle, z], [0, axle + Math.sin(q) * (R - 0.03), z + Math.cos(q) * (R - 0.03)], 0.0035, steel, 'brass', 3);
    }
    // Mudguard over the top of the wheel.
    m.add(new THREE.TorusGeometry(R + 0.045, 0.014, 5, 16, 2.1), color, 'gloss', new THREE.Matrix4().makeRotationY(-Math.PI / 2).multiply(new THREE.Matrix4().makeRotationZ(z < 0 ? 0.35 : 0.7)).setPosition(0, axle, z));
  }
  const crank = [0, 0.33, 0.08], seatTop = [0, 0.84, 0.17], headTop = [0, 0.88, -0.38], headLow = [0, 0.74, -0.43];
  rod(crank, seatTop, 0.021, color);
  rod([0, 0.78, 0.16], [0, 0.82, -0.39], 0.019, color);
  rod(crank, headLow, 0.023, color);
  rod(headTop, headLow, 0.026, color);
  for (const x of [-0.05, 0.05]) {
    rod([x, axle, 0.55], [x * 0.5, 0.33, 0.1], 0.012, color);
    rod([x, axle, 0.55], [x * 0.4, 0.77, 0.16], 0.011, color);
    rod([x, axle, -0.55], [x * 0.7, 0.74, -0.44], 0.013, color);
  }
  // Cranks, chainring and chain.
  m.add(new THREE.TorusGeometry(0.075, 0.009, 5, 20), steel, 'brass', new THREE.Matrix4().makeRotationY(Math.PI / 2).setPosition(0.06, 0.33, 0.08));
  rod([0.06, 0.405, 0.08], [0.055, 0.39, 0.55], 0.005, black, 'iron', 4);
  rod([0.06, 0.255, 0.08], [0.055, 0.33, 0.55], 0.005, black, 'iron', 4);
  for (const k of [-1, 1]) {
    rod([0.07 * k, 0.33, 0.08], [0.08 * k, 0.33 - 0.15 * k, 0.12], 0.01, steel, 'brass');
    m.add(new THREE.BoxGeometry(0.09, 0.02, 0.07), black, 'soft', new THREE.Matrix4().makeTranslation(0.13 * k, 0.33 - 0.15 * k, 0.12));
  }
  // Saddle, handlebar with grips, lamp and carrier.
  rod(seatTop, [0, 0.9, 0.185], 0.014, steel, 'brass');
  m.add(new THREE.SphereGeometry(1, 16, 10), black, 'soft', new THREE.Matrix4().makeScale(0.075, 0.03, 0.09).setPosition(0, 0.925, 0.23));
  m.add(new THREE.SphereGeometry(1, 14, 8), black, 'soft', new THREE.Matrix4().makeScale(0.032, 0.025, 0.12).setPosition(0, 0.925, 0.13));
  rod(headTop, [0, 1.0, -0.42], 0.014, steel, 'brass');
  rod([-0.26, 1.0, -0.42], [0.26, 1.0, -0.42], 0.012, steel, 'brass');
  for (const k of [-1, 1]) rod([0.19 * k, 1.0, -0.42], [0.29 * k, 1.0, -0.42], 0.018, black, 'soft');
  m.add(new THREE.SphereGeometry(0.035, 12, 8), '#fff3d8', 'brass', new THREE.Matrix4().makeTranslation(0, 0.86, -0.46));
  if (Math.random() < 0.4) {
    for (const y of [0.8, 0.88, 0.98]) for (const [p, q] of [[[-0.15, -0.79], [0.15, -0.79]], [[0.15, -0.79], [0.15, -0.55]], [[0.15, -0.55], [-0.15, -0.55]], [[-0.15, -0.55], [-0.15, -0.79]]]) rod([p[0], y, p[1]], [q[0], y, q[1]], 0.006, steel, 'brass', 5);
    for (let i = 0; i <= 5; i++) for (const z of [-0.79, -0.55]) rod([-0.15 + i * 0.06, 0.8, z], [-0.15 + i * 0.06, 0.98, z], 0.004, steel, 'brass', 4);
    for (let i = 0; i <= 5; i++) rod([-0.15 + i * 0.06, 0.8, -0.79], [-0.15 + i * 0.06, 0.8, -0.55], 0.004, steel, 'brass', 4);
  }
  const g = new THREE.Group(), mesh = new THREE.Mesh(m.geometry(), surfaceMaterial);
  mesh.castShadow = true;
  g.add(mesh);
  return g;
}

export class Bikes {
  readonly group = new THREE.Group();
  readonly bikes: Bike[] = [];
  current: Bike | null = null;
  /** Set by main: mount or dismount the given bike. */
  onToggle: (b: Bike) => void = () => {};

  constructor(private place: Placement, private state: GameState) {}

  reset() {
    for (const b of this.bikes) this.group.remove(b.mesh);
    this.bikes.length = 0;
    this.current = null;
    const rng = this.state.rng;
    const n = rng.int(BIKE.count[0], BIKE.count[1]);
    const spots = this.place.spots.filter((s) => !s.green);
    for (let i = 0; i < n; i++) {
      const s = rng.pick(spots);
      const mesh = bikeMesh(rng.pick(FRAME_COLORS));
      const b: Bike = { mesh, x: s.x, z: s.z, heading: s.dir, ridden: false, lying: false, droppedAt: 0 };
      this.place_(b, 0.18); // leaning
      this.group.add(mesh);
      this.bikes.push(b);
    }
  }

  private place_(b: Bike, lean: number) {
    b.mesh.position.set(b.x, groundY(b.x, b.z), b.z);
    b.mesh.rotation.set(0, b.heading, 0);
    b.mesh.rotateZ(lean);
  }

  /** Puts the bike down at (x, z); lying after a crash. */
  drop(b: Bike, x: number, z: number, heading: number, crashed: boolean) {
    b.x = x; b.z = z; b.heading = heading; b.ridden = false; b.lying = crashed;
    b.droppedAt = performance.now();
    this.place_(b, crashed ? 1.45 : 0.18);
    if (crashed) b.mesh.position.y = 0.05;
    if (this.current === b) this.current = null;
  }

  /** Keeps the ridden bike under the player. */
  follow(x: number, z: number, heading: number, lean: number) {
    const b = this.current;
    if (!b) return;
    b.mesh.position.set(x, groundY(x, z), z);
    b.mesh.rotation.set(0, heading, 0);
    b.mesh.rotateZ(lean);
  }

  *interactables(px: number, pz: number): Iterable<Interactable> {
    if (this.current) return;
    for (const b of this.bikes) {
      if (Math.abs(b.x - px) > 3 || Math.abs(b.z - pz) > 3) continue;
      // Just got off: don't offer it again under the same key press.
      if (performance.now() - b.droppedAt < 400) continue;
      yield {
        x: b.x, z: b.z, reach: 1.7, hold: 0, key: 'KeyF',
        label: () => this.current ? null : b.lying ? 'Pick up the bike' : 'Ride the bike',
        act: () => this.onToggle(b),
      } as Interactable;
    }
  }
}
