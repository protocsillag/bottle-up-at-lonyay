import * as THREE from 'three';
import type { CityData } from '../cityData';
import type { Placement } from '../placement';
import { pointInPolygon } from '../collision';
import { CAR_BODIES, CAR_PAINT, carGeometry } from '../style/cars';
import { ROAD_DROP } from '../style/roadField';
import { Scatter, type Item } from '../style/Scatter';
import { paintedMaterial } from '../style/surface';

// Parked cars from Alex's photos: dense, almost no gaps, along both kerbs of the side
// streets; on Lónyay utca many stand at an angle, nose-in and half on the kerb. Main
// roads (körút) and car-free streets have none. Instanced, solid.

const NO_PARK = new Set(['Ráday utca']);

export interface Parked { x: number; z: number; rot: number; }

/** avoid: kerbside things (lamp posts, bins, planters, trees). No car is parked beside
 *  one, so there is always a way round it on a narrow pavement. */
export function buildParking(city: CityData, place: Placement, avoid: [number, number][] = []) {
  const grid = new Map<string, [number, number][]>();
  for (const p of avoid) { const k = `${Math.floor(p[0] / 8)},${Math.floor(p[1] / 8)}`; (grid.get(k) ?? grid.set(k, []).get(k)!).push(p); }
  const blockedBy = (x: number, z: number) => {
    const cx = Math.floor(x / 8), cz = Math.floor(z / 8);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      for (const [ax, az] of grid.get(`${cx + i},${cz + j}`) ?? []) if (Math.hypot(ax - x, az - z) < 3.8) return true;
    }
    return false;
  };
  const cars: Parked[] = [];
  const nodeDeg = new Map<string, number>();
  for (const r of city.roads) {
    if (r.kind !== 'road') continue;
    for (const p of [r.pts[0], r.pts[r.pts.length - 1]]) nodeDeg.set(`${p[0]},${p[1]}`, (nodeDeg.get(`${p[0]},${p[1]}`) ?? 0) + 1);
  }
  const junctions = [...nodeDeg.entries()].filter(([, n]) => n >= 2).map(([k]) => k.split(',').map(Number) as [number, number]);
  const nearJunction = (x: number, z: number) => junctions.some(([jx, jz]) => Math.abs(jx - x) < 11 && Math.abs(jz - z) < 11 && Math.hypot(jx - x, jz - z) < 11);
  let seed = 1;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (const r of city.roads) {
    if (r.kind !== 'road' || r.bridge || r.w >= 12 || r.w < 7 || !r.name || NO_PARK.has(r.name)) continue;
    if (!['residential', 'tertiary', 'unclassified', 'living_street'].includes(r.hw)) continue;
    const angled = r.name === 'Lónyay utca';
    const step = angled ? 3.1 : 4.9;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const [ax, az] = r.pts[i], [bx, bz] = r.pts[i + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 8) continue;
      const ux = (bx - ax) / len, uz = (bz - az) / len;
      for (const side of [-1, 1]) {
        for (let t = 3; t < len - 3; t += step) {
          if (rnd() < 0.1) continue; // the odd gap
          const off = r.w / 2 - (angled ? 0.55 : 1.0);
          const x = ax + ux * t - uz * off * side, z = az + uz * t + ux * off * side;
          if (!pointInPolygon(x, z, city.boundary) || nearJunction(x, z) || place.buildings.blocked(x, z, 1.0) || blockedBy(x, z)) continue;
          // Heading along the street; angled bays point the nose 35° in toward the kerb.
          let rot = Math.atan2(-ux, -uz) + (rnd() < 0.5 ? Math.PI : 0);
          if (angled) rot = Math.atan2(-ux, -uz) + side * 0.6;
          cars.push({ x, z, rot });
        }
      }
    }
  }
  const mesh = new THREE.Group();
  mesh.name = 'parked cars';
  const sets: Item[][] = CAR_BODIES.map(() => []);
  for (const p of cars) {
    const k = 0.94 + rnd() * 0.08;
    const matrix = new THREE.Matrix4().makeRotationY(p.rot).scale(new THREE.Vector3(k, k * (0.97 + rnd() * 0.07), k)).setPosition(p.x, -ROAD_DROP, p.z);
    sets[rnd() < 0.6 ? 0 : 1].push({ matrix, color: new THREE.Color(CAR_PAINT[Math.floor(rnd() * CAR_PAINT.length)]) });
  }
  sets.forEach((items, i) => mesh.add(new Scatter(items, carGeometry(CAR_BODIES[i]), carGeometry(CAR_BODIES[i], true), paintedMaterial, { near: 34, far: 320 }).group));
  return { mesh, cars };
}
