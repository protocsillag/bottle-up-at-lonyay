import * as THREE from 'three';

// Many copies of one thing (trees, lamps, gates, parked cars): a detailed model near the
// player, a light one further off (only ahead of the camera), nothing beyond `far`.
// Three draw calls in all: near, middle (still inside the sun's shadow box) and far.

export interface Item { matrix: THREE.Matrix4; color?: THREE.Color }
export interface ScatterOptions { near?: number; far?: number; depth?: THREE.Material; shadows?: boolean }

const all = new Set<Scatter>();
/** Beyond this nothing reaches the shadow map, and copies behind the camera are skipped. */
const MIDDLE = 75;
/** Distance multiplier for the detailed models (graphics quality). */
let reach = 1;
export function setScatterReach(k: number) { reach = k; for (const s of all) s.dirty = true; }
/** Re-sorts every scattered set around the player; `yaw` is the camera's. Cheap when neither has changed much. */
export function updateScatter(x: number, z: number, yaw: number) { for (const s of all) s.update(x, z, yaw); }

export class Scatter {
  readonly group = new THREE.Group();
  /** Set this after changing an item's matrix. */
  dirty = true;
  private meshes: THREE.InstancedMesh[];
  private x = Infinity;
  private z = Infinity;
  private yaw = 0;
  private near: number;
  private far: number;

  constructor(private items: Item[], detailed: THREE.BufferGeometry, light: THREE.BufferGeometry, material: THREE.Material, { near = 45, far = 420, depth, shadows = true }: ScatterOptions = {}) {
    this.near = near;
    this.far = far;
    this.meshes = [detailed, light, light].map((g, k) => {
      const m = new THREE.InstancedMesh(g, material, Math.max(1, items.length));
      if (items[0]?.color) m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, items.length) * 3), 3);
      m.count = 0;
      m.frustumCulled = false;
      m.receiveShadow = true;
      m.castShadow = shadows && k < 2;
      if (depth) m.customDepthMaterial = depth;
      this.group.add(m);
      return m;
    });
    all.add(this);
    this.update(0, 0, 0);
  }

  update(x: number, z: number, yaw: number) {
    const turned = Math.abs(Math.atan2(Math.sin(yaw - this.yaw), Math.cos(yaw - this.yaw)));
    if (!this.dirty && turned < 0.2 && Math.hypot(x - this.x, z - this.z) < 4) return;
    this.dirty = false;
    this.x = x; this.z = z; this.yaw = yaw;
    // The camera looks along (-sin yaw, -cos yaw).
    const n = [0, 0, 0], near = this.near * reach, far = this.far * Math.max(0.6, reach), fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    for (const it of this.items) {
      const dx = it.matrix.elements[12] - x, dz = it.matrix.elements[14] - z, d = Math.hypot(dx, dz);
      if (d > far || (d > MIDDLE && dx * fx + dz * fz < d * 0.2)) continue;
      const k = d < near ? 0 : d < MIDDLE ? 1 : 2, m = this.meshes[k];
      m.setMatrixAt(n[k], it.matrix);
      if (it.color) m.setColorAt(n[k], it.color);
      n[k]++;
    }
    this.meshes.forEach((m, k) => {
      m.count = n[k];
      m.visible = n[k] > 0;
      m.instanceMatrix.needsUpdate = true;
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    });
  }
}
