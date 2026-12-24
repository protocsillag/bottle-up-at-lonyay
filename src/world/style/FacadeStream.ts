import * as THREE from 'three';
import type { HiddenHouses } from '../facade';
import type { Wall } from './facadeLayout';
import { buildWall, type FlowerSpot } from './facadeDetail';
import { Mesher } from './mesher';
import { surfaceMaterial } from './surface';
import { flowerMesh } from './plants';

// Swaps the simple houses near the player for fully built ones, a little work per frame.

export interface House { id: number; walls: Wall[]; /** Bounding box: centre and half size. */ x: number; z: number; rx: number; rz: number }

interface Built { group: THREE.Group; triangles: number }

export class FacadeStream {
  readonly group = new THREE.Group();
  /** How close a house must be to be drawn in detail. */
  reach = 85;
  /** Detailed houses closer than this cast their own shadows (window ledges, balconies). */
  shadowReach = 45;
  private built = new Map<number, Built>();
  private job: { house: House; steps: Generator<void>; mesher: Mesher; flowers: FlowerSpot[] } | null = null;
  private wait = 0;

  constructor(private houses: House[], private hidden: HiddenHouses) { this.group.name = 'detailed houses'; }

  get triangles() { let n = 0; for (const b of this.built.values()) n += b.triangles; return n; }
  get count() { return this.built.size; }

  /** Works for at most `budget` ms; pass Infinity to finish everything in reach. */
  update(dt: number, x: number, z: number, budget = 2.5) {
    const end = performance.now() + budget;
    const away = (h: House) => Math.hypot(Math.max(0, Math.abs(h.x - x) - h.rx), Math.max(0, Math.abs(h.z - z) - h.rz));
    this.wait -= dt;
    if (this.wait <= 0 || budget === Infinity) {
      this.wait = 0.5;
      for (const h of this.houses) {
        const b = this.built.get(h.id);
        if (!b) continue;
        const d = away(h);
        if (d > this.reach + 25) this.drop(h);
        else b.group.children[0].castShadow = d < this.shadowReach;
      }
    }
    do {
      if (!this.job && !this.next(away)) return;
      const job = this.job!;
      if (job.steps.next().done) { this.finish(job); this.job = null; }
    } while (performance.now() < end);
  }

  private next(away: (h: House) => number) {
    let best: House | null = null, bd = this.reach;
    for (const h of this.houses) {
      if (this.built.has(h.id)) continue;
      const d = away(h);
      if (d < bd) { bd = d; best = h; }
    }
    if (!best) return false;
    const mesher = new Mesher(), flowers: FlowerSpot[] = [], house = best;
    const steps = (function* () { for (const w of house.walls) yield* buildWall(mesher, w, flowers); })();
    this.job = { house, steps, mesher, flowers };
    return true;
  }

  private finish({ house, mesher, flowers }: { house: House; mesher: Mesher; flowers: FlowerSpot[] }) {
    const group = new THREE.Group(), mesh = new THREE.Mesh(mesher.geometry(), surfaceMaterial);
    mesh.receiveShadow = true;
    group.add(mesh);
    if (flowers.length) group.add(flowerMesh(flowers));
    this.group.add(group);
    this.built.set(house.id, { group, triangles: mesher.ni / 3 });
    this.hidden.set(house.id, true);
  }

  private drop(h: House) {
    const b = this.built.get(h.id)!;
    this.hidden.set(h.id, false);
    this.group.remove(b.group);
    for (const m of b.group.children) (m as THREE.Mesh).geometry.dispose();
    this.built.delete(h.id);
  }
}
