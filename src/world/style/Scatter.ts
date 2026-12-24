import * as THREE from 'three';

// Many copies of one thing (trees, lamps, parked cars): a detailed model near the player,
// a light one further off, nothing beyond `far`. Two draw calls in all.

export interface Item { matrix: THREE.Matrix4; color?: THREE.Color }

const all = new Set<Scatter>();
/** Distance multiplier for the detailed models (graphics quality). */
let reach = 1;
export function setScatterReach(k: number) { reach = k; for (const s of all) s.dirty = true; }
/** Re-sorts every scattered set around the player; cheap when they have hardly moved. */
export function updateScatter(x: number, z: number) { for (const s of all) s.update(x, z); }

export class Scatter {
  readonly group = new THREE.Group();
  dirty = true;
  private meshes: THREE.InstancedMesh[];
  private x = Infinity;
  private z = Infinity;

  constructor(private items: Item[], detailed: THREE.BufferGeometry, light: THREE.BufferGeometry, material: THREE.Material, private near = 45, private far = 420, depth?: THREE.Material) {
    this.meshes = [detailed, light].map((g) => {
      const m = new THREE.InstancedMesh(g, material, Math.max(1, items.length));
      if (items[0]?.color) m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, items.length) * 3), 3);
      m.count = 0;
      m.frustumCulled = false;
      m.castShadow = m.receiveShadow = true;
      if (depth) m.customDepthMaterial = depth;
      this.group.add(m);
      return m;
    });
    all.add(this);
    this.update(0, 0);
  }

  update(x: number, z: number) {
    if (!this.dirty && Math.hypot(x - this.x, z - this.z) < 4) return;
    this.dirty = false;
    this.x = x; this.z = z;
    const n = [0, 0], near = this.near * reach;
    for (const it of this.items) {
      const d = Math.hypot(it.matrix.elements[12] - x, it.matrix.elements[14] - z);
      if (d > this.far) continue;
      const k = d < near ? 0 : 1, m = this.meshes[k];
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
