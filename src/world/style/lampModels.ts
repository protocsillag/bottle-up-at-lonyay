import * as THREE from 'three';
import { Mesher, type Surface } from './mesher';

// Cast-iron street lamps, each one geometry with its glass included (the `lamp` surface
// glows after dark). The arm points to +z, except for the two-armed candelabra.

const GREEN = '#1f6b52', COPPER = '#d98a4a', DARK = '#3b4447', GLASS = '#fff3d8';
type Profile = [number, number][];

/** Far-away lamps are built from the same shapes with fewer sides. */
let light = false;
const lathe = (p: Profile, n: number) => new THREE.LatheGeometry((light && p.length > 8 ? p.filter((_, i) => i % 3 === 0 || i === p.length - 1) : p).map(([r, y]) => new THREE.Vector2(r, y)), light ? 4 : n);
const at = (x: number, y: number, z: number) => new THREE.Matrix4().makeTranslation(x, y, z);
function tube(points: number[][], r: number, n: number, sides = 6) {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z))), light ? Math.ceil(n / 3) : n, r, light ? 3 : sides);
}
/** A scroll: a spiral in the plane of the arm. */
function scroll(m: Mesher, color: string, turn: (a: number, b: number) => number[], y: number, z: number, size: number) {
  if (light) return;
  const pts: number[][] = [];
  for (let i = 0; i <= 14; i++) { const a = (i / 14) * 8.4, r = 0.03 + size * (1 - i / 14); pts.push(turn(y + Math.sin(a - 1.2) * r, z + Math.cos(a - 1.2) * r)); }
  m.add(tube(pts, 0.017, 26, 5), color, 'iron');
}

const POST: Profile = [[0.21, 0], [0.21, 0.1], [0.17, 0.16], [0.17, 0.42], [0.19, 0.46], [0.13, 0.6], [0.11, 0.95], [0.13, 1], [0.085, 1.08], [0.062, 2.6], [0.085, 2.66], [0.085, 2.74], [0.055, 2.8], [0.045, 4.1], [0.07, 4.16], [0.05, 4.25], [0, 4.3]];
const BELL: Profile = [[0, 0.36], [0.05, 0.36], [0.06, 0.26], [0.13, 0.2], [0.24, 0.1], [0.31, 0], [0.28, 0.01], [0, 0.1]];

function lantern(m: Mesher, x: number, y: number, z: number, shade: string, metal: Surface, k = 1) {
  m.add(lathe(BELL.map(([r, h]) => [r * k, h * k]), 14), shade, metal, at(x, y, z));
  m.add(new THREE.SphereGeometry(0.155 * k, light ? 5 : 12, light ? 3 : 8), GLASS, 'lamp', at(x, y - 0.03 * k, z));
}

/** Curved arm with a scroll and one hanging lantern: most streets. */
function crook(color: string) {
  const m = new Mesher();
  m.add(lathe(POST, 12), color, 'iron');
  m.add(tube([[0, 4.15, 0], [0, 4.7, 0.04], [0, 5.05, 0.28], [0, 5.1, 0.62], [0, 4.92, 0.88], [0, 4.7, 0.9]], 0.032, 16), color, 'iron');
  scroll(m, color, (y, z) => [0, y, z], 4.62, 0.34, 0.24);
  lantern(m, 0, 4.42, 0.9, COPPER, 'brass');
  return m;
}

export const lampGeometry = () => crook(GREEN).geometry();

/** Ráday utca's version with a bracket for the hanging flower basket behind the post. */
export function radayLampGeometry() {
  const m = crook('#1c5a42');
  m.add(tube([[0, 3.95, 0], [0, 4.05, -0.3], [0, 3.92, -0.55]], 0.022, 8, 5), '#1c5a42', 'iron');
  m.add(new THREE.CylinderGeometry(0.004, 0.004, 0.5, 3), DARK, 'iron', at(0, 3.7, -0.55));
  m.add(lathe([[0, -0.3], [0.2, -0.26], [0.34, -0.1], [0.38, 0], [0.34, 0]], 12), '#6a4a2c', 'wood', at(0, 3.5, -0.55));
  return m.geometry();
}

/** Tall two-armed candelabra of the main roads. */
export function candelabraGeometry() {
  const m = new Mesher();
  m.add(lathe([[0.34, 0], [0.34, 0.14], [0.26, 0.24], [0.24, 0.95], [0.28, 1.02], [0.2, 1.2], [0.2, 1.36], [0.13, 1.5], [0.09, 5.4], [0.14, 5.5], [0.13, 5.62], [0.07, 5.7], [0.06, 6.9], [0.13, 7.02], [0.1, 7.18], [0, 7.4]], 12), DARK, 'iron');
  for (const s of [-1, 1]) {
    m.add(tube([[0, 5.7, 0], [s * 0.18, 6.4, 0], [s * 0.55, 6.85, 0], [s * 0.85, 6.72, 0], [s * 0.86, 6.42, 0]], 0.034, 16), DARK, 'iron');
    scroll(m, DARK, (y, x) => [s * x, y, 0], 6.18, 0.36, 0.2);
    lantern(m, s * 0.86, 6.1, 0, DARK, 'iron', 1.1);
  }
  return m.geometry();
}

/** The dish hung from a wire over narrow streets. */
export function dishGeometry() {
  const m = new Mesher();
  m.add(lathe([[0, 0.36], [0.05, 0.36], [0.07, 0.22], [0.16, 0.17], [0.4, 0.03], [0.44, 0], [0.4, 0.01], [0, 0.08]], 16), DARK, 'iron', at(0, 7.12, 0));
  m.add(new THREE.SphereGeometry(0.17, light ? 5 : 12, light ? 3 : 8), GLASS, 'lamp', at(0, 7.1, 0));
  return m.geometry();
}
export const wireGeometry = () => new Mesher().add(new THREE.BoxGeometry(1, 0.02, 0.02).translate(0, 7.5, 0), '#15171a', 'iron').geometry();

/** The detailed and the far-away version of one of the lamps above. */
export function lampPair(make: () => THREE.BufferGeometry): [THREE.BufferGeometry, THREE.BufferGeometry] {
  const detailed = make();
  light = true;
  const far = make();
  light = false;
  return [detailed, far];
}
