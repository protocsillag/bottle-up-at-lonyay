import * as THREE from 'three';
import type { CityData } from './cityData';
import type { Placement } from './placement';
import { pointInPolygon } from './collision';
import { hash } from './style/facadeLayout';
import { Mesher, WallPen, type Surface } from './style/mesher';
import { PALETTE } from './style/palette';
import { paintedMaterial, surfaceMaterial } from './style/surface';
import type { FlowerSpot } from './style/facadeDetail';
import { candelabraGeometry, dishGeometry, lampGeometry, lampPair, radayLampGeometry, wireGeometry } from './style/lampModels';
import { flowerMesh } from './style/plants';
import { Scatter, type Item } from './style/Scatter';

// Street lamps along every road (every ~30 m, alternating sides) and lit shop windows
// from the OSM shop list. Both switch on at dusk. Light pools on the ground are cheap
// additive decals; a handful of real point lights follow the lamps nearest the player.

const SPACING = 30;
const POOL_LIGHTS = 5;

export interface ShopWindow { x: number; z: number; /** Turns local +z outward. */ angle: number }

/** Where the OSM shops get a shopfront: the nearest wall within 12 m. */
export function findShopWindows(city: CityData): ShopWindow[] {
  const out: ShopWindow[] = [];
  for (const s of city.shops) {
    if (!pointInPolygon(s.p[0], s.p[1], city.boundary)) continue;
    let best: { d: number; w: ShopWindow } | null = null;
    for (const b of city.buildings) {
      const [cx, cz] = b.outer[0];
      if (Math.abs(cx - s.p[0]) > 120 || Math.abs(cz - s.p[1]) > 120) continue;
      const ring = b.outer;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], c = ring[(i + 1) % ring.length];
        const dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz);
        if (len < 4) continue;
        const t = THREE.MathUtils.clamp(((s.p[0] - a[0]) * dx + (s.p[1] - a[1]) * dz) / (len * len), 1.7 / len, 1 - 1.7 / len);
        const x = a[0] + dx * t, z = a[1] + dz * t, d = Math.hypot(x - s.p[0], z - s.p[1]);
        if (best && d >= best.d) continue;
        let nx = dz / len, nz = -dx / len;
        if (pointInPolygon(x + nx * 0.3, z + nz * 0.3, ring)) { nx = -nx; nz = -nz; }
        best = { d, w: { x, z, angle: Math.atan2(nx, nz) } };
      }
    }
    // One shopfront per spot, however many shops the map lists there.
    if (best && best.d <= 12 && !out.some((o) => Math.hypot(o.x - best!.w.x, o.z - best!.w.z) < 3.6)) out.push(best.w);
  }
  return out;
}

/** Painted wooden shopfront with a striped awning, 3.2 m wide, wall plane z = 0. */
function shopfrontGeometry() {
  const out = new Mesher(), p = new WallPen(out, [0, 0], 1, 0, 0, 1), W = 1.55, white = new THREE.Color(0xffffff), cream = PALETTE.cream, glass = PALETTE.glass[0];
  p.box(-W, W, 0, 0.12, 0, 0.24, 'stone', PALETTE.plinth, 0.02);
  p.box(-W, W, 0.12, 0.62, 0, 0.16, 'paint', white, 0.02);
  for (const u of [-1.06, 0.06, 0.62]) p.box(u - (u > 0.5 ? 0 : 0.4), u + (u > 0.5 ? 0.78 : 0.42), 0.2, 0.54, 0.16, 0.185, 'paint', new THREE.Color(0.7, 0.7, 0.7), 0.015);
  p.face(-W, W, 0.62, 2.75, 0.05, 'glass', glass);
  p.face(0.5, 1.45, 0.14, 2.6, 0.175, 'glass', PALETTE.glass[1]);
  for (const u of [-W, 0.42, W - 0.1]) p.box(u, u + 0.1, 0.12, 2.75, 0, 0.2, 'paint', white, 0.015);
  p.box(-0.6, -0.54, 0.62, 2.75, 0, 0.14, 'paint', white, 0.01);
  p.box(-W, 0.42, 2.18, 2.25, 0, 0.13, 'paint', white, 0.01);
  p.box(1.3, 1.34, 1.0, 1.35, 0.17, 0.23, 'brass', new THREE.Color('#c49a45'), 0.008);
  p.box(-W - 0.05, W + 0.05, 2.75, 3.3, 0, 0.22, 'paint', white, 0.02);
  p.box(-W + 0.15, W - 0.15, 2.86, 3.19, 0.22, 0.235, 'paint', new THREE.Color(1.5, 1.5, 1.5));
  p.sweep(-W - 0.1, W + 0.1, [[0, 3.3], [0.26, 3.32], [0.32, 3.4], [0.32, 3.45], [0, 3.5]], 'trim', cream);
  // Awning.
  const n = 10, y = 2.78, d = 1.25, drop = 0.5;
  for (let i = 0; i < n; i++) {
    const a = -W + (2 * W * i) / n, b = a + (2 * W) / n, s = i % 2 ? 'soft' : 'paint', c = i % 2 ? cream : white;
    p.poly([[a, y, 0.22], [b, y, 0.22], [b, y - drop, d], [a, y - drop, d]], [0, d, drop], s, c);
    p.poly([[a, y, 0.21], [b, y, 0.21], [b, y - drop, d - 0.01], [a, y - drop, d - 0.01]], [0, -d, -drop], s, c, [0.55, 0.55, 0.7, 0.7]);
    p.poly([[a, y - drop, d], [b, y - drop, d], [b, y - drop - 0.17, d], [(a + b) / 2, y - drop - 0.23, d], [a, y - drop - 0.17, d]], [0, 0, 1], s, c);
  }
  return out.geometry();
}

const RADAY = 'Ráday utca';
const RADAY_SPACING = 20;

export class Lamps {
  readonly group = new THREE.Group();
  readonly positions: THREE.Vector3[] = [];
  /** Post positions, for collision. */
  readonly posts: [number, number][] = [];
  private poolMat: THREE.MeshBasicMaterial;
  /** The real lights, kept apart: hiding a light makes every material build a new shader. */
  readonly lightGroup = new THREE.Group();
  private lights: THREE.PointLight[] = [];
  /** A pooled light lent out (the M13 fire barrel); it keeps the scene's light count fixed. */
  private lent: THREE.PointLight | null = null;
  borrowLight(): THREE.PointLight { if (!this.lent) this.lent = this.lights[this.lights.length - 1]; return this.lent; }
  private refresh = 0;

  /** extraRaday: additional Ráday-style lamps (Bakáts tér paths): position and arm angle. */
  constructor(city: CityData, place: Placement, shopWindows: ShopWindow[], extraRaday: { x: number; z: number; angle: number }[] = []) {
    this.group.name = 'lamps';
    let side = 1;
    const kinds: (0 | 1 | 2 | 3)[] = [];
    const spans: [number, number][] = [];
    for (const r of city.roads) {
      if (r.kind !== 'road' || r.bridge) continue;
      const isRaday = r.name === RADAY;
      const spacing = isRaday ? RADAY_SPACING : SPACING;
      // Walk the polyline and drop a lamp every `spacing` metres, alternating sides.
      let next = spacing / 2, walked = 0;
      for (let i = 0; i < r.pts.length - 1; i++) {
        const [ax, az] = r.pts[i], [bx, bz] = r.pts[i + 1];
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 0.01) continue;
        const ux = (bx - ax) / len, uz = (bz - az) / len;
        while (next <= walked + len) {
          const t = next - walked;
          next += spacing;
          side = -side;
          // Ráday lamps stand at the edge of the drive strip, everywhere else by the kerb.
          // Narrow side streets (facades on both sides within 6.5 m): a lamp on a wire.
          const cx = ax + ux * t, cz = az + uz * t;
          const wall = (s2: number) => { for (let d = 2; d <= 6.5; d += 0.5) if (place.buildings.at(cx - uz * d * s2, cz + ux * d * s2)) return d; return 0; };
          const wl = isRaday || r.w >= 12 ? 0 : wall(-1), wr = wl ? wall(1) : 0;
          if (wl && wr) {
            if (this.positions.some((p) => Math.abs(p.x - cx) < 9 && Math.abs(p.z - cz) < 9)) continue;
            this.positions.push(new THREE.Vector3(cx, Math.atan2(-ux, -uz), cz)); // local +x points across the street
            kinds.push(2);
            spans.push([wl, wr]);
            continue;
          }
          const off = isRaday ? 3.3 : r.w / 2 + 0.7;
          const x = ax + ux * t - uz * off * side, z = az + uz * t + ux * off * side;
          const gap = isRaday ? 6 : 9;
          if (!place.free(x, z, 0.6) || this.positions.some((p) => Math.abs(p.x - x) < gap && Math.abs(p.z - z) < gap)) continue;
          // y temporarily holds the angle the arm points (out over the road).
          this.positions.push(new THREE.Vector3(x, Math.atan2(uz * side, -ux * side), z));
          kinds.push(isRaday ? 1 : r.w >= 14 ? 3 : 0);
          spans.push([0, 0]);
        }
        walked += len;
      }
    }
    for (const e of extraRaday) {
      this.positions.push(new THREE.Vector3(e.x, e.angle, e.z));
      kinds.push(1);
      spans.push([0, 0]);
    }
    const n = this.positions.length;
    // One list per kind: crook lamps, Ráday lamps, hung dishes (with their wires), candelabras.
    const posts: Item[] = [], rPosts: Item[] = [], dishes: Item[] = [], wires: Item[] = [], cPosts: Item[] = [];
    const baskets: FlowerSpot[] = [];
    const poolTex = poolTexture();
    this.poolMat = new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16 });
    const pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(9, 9).rotateX(-Math.PI / 2), this.poolMat, n);
    const m = new THREE.Matrix4();
    this.positions.forEach((p, i) => {
      const k = kinds[i];
      m.makeRotationY(p.y).setPosition(p.x, 0, p.z);
      if (k === 0) posts.push({ matrix: m.clone() });
      else if (k === 1) {
        rPosts.push({ matrix: m.clone() });
        const sin = Math.sin(p.y), cos = Math.cos(p.y);
        baskets.push({ x: p.x - sin * 0.55, y: 3.56, z: p.z - cos * 0.55, ux: cos, uz: -sin, nx: sin, nz: cos, half: 0.42 });
      }
      else if (k === 3) {
        cPosts.push({ matrix: m.clone() });
        this.posts.push([p.x, p.z]);
        pools.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p.x, 0.06, p.z));
        p.y = 5.5;
        return;
      }
      else {
        // p.y is the angle of the across-street axis; the wire spans wall to wall.
        const [wl, wr] = spans[i];
        dishes.push({ matrix: m.clone() });
        const c = Math.cos(p.y), s2 = -Math.sin(p.y);
        const mid = (wr - wl) / 2;
        wires.push({ matrix: new THREE.Matrix4().makeRotationY(p.y).scale(new THREE.Vector3(wl + wr, 1, 1)).setPosition(p.x + c * mid, 0, p.z + s2 * mid) });
        pools.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p.x, 0.06, p.z));
        p.y = 4.5;
        return;
      }
      this.posts.push([p.x, p.z]);
      // Pool under the lantern head (0.9 m out along the arm).
      const hx = p.x + Math.sin(p.y) * 0.9, hz = p.z + Math.cos(p.y) * 0.9;
      pools.setMatrixAt(i, new THREE.Matrix4().makeTranslation(hx, 0.06, hz));
      p.set(hx, p.y, hz); // keep head position (y holds the angle until here)
      p.y = 4.5;
    });
    this.group.add(pools);
    for (const [items, make] of [[posts, lampGeometry], [rPosts, radayLampGeometry], [cPosts, candelabraGeometry], [dishes, dishGeometry]] as const)
      this.group.add(new Scatter(items, ...lampPair(make), surfaceMaterial, { near: 40, far: 360, shadows: items !== dishes }).group);
    const wire = wireGeometry();
    this.group.add(new Scatter(wires, wire, wire, surfaceMaterial, { near: 40, far: 200, shadows: false }).group);
    if (baskets.length) this.group.add(flowerMesh(baskets));
    for (let i = 0; i < POOL_LIGHTS; i++) {
      // Always visible: toggling lights changes the light count and recompiles every shader.
      const l = new THREE.PointLight(0xffd29a, 0, 22, 1.6);
      this.lights.push(l);
      this.lightGroup.add(l);
    }
    this.buildShopWindows(shopWindows);
    this.buildBenches(city, place);
  }

  /** OSM benches: wooden slats on two iron legs. */
  private buildBenches(city: CityData, place: Placement) {
    const pts = city.benches.filter(([x, z]) => pointInPolygon(x, z, city.boundary) && place.free(x, z, 0.3));
    const out = new Mesher(), box = (w: number, h: number, d: number, x: number, y: number, z: number, rx: number, c: string, s: Surface) =>
      out.add(new THREE.BoxGeometry(w, h, d), c, s, new THREE.Matrix4().makeRotationX(rx).setPosition(x, y, z));
    for (let i = 0; i < 4; i++) box(1.6, 0.035, 0.085, 0, 0.46, -0.17 + i * 0.105, 0, i % 2 ? '#a86a38' : '#9a5f31', 'wood');
    for (let i = 0; i < 3; i++) box(1.6, 0.085, 0.03, 0, 0.6 + i * 0.115, 0.215 + i * 0.022, 0.18, i % 2 ? '#a86a38' : '#9a5f31', 'wood');
    for (const x of [-0.66, 0.66]) {
      box(0.05, 0.03, 0.46, x, 0.43, 0, 0, '#23282c', 'iron');
      box(0.05, 0.46, 0.05, x, 0.22, -0.17, 0.12, '#23282c', 'iron');
      box(0.05, 0.92, 0.05, x, 0.44, 0.215, 0.12, '#23282c', 'iron');
    }
    const mesh = new THREE.InstancedMesh(out.geometry(), surfaceMaterial, pts.length);
    const m = new THREE.Matrix4();
    pts.forEach(([x, z], i) => mesh.setMatrixAt(i, m.makeRotationY(((x * 7 + z * 13) % 4) * (Math.PI / 2)).setPosition(x, 0, z)));
    mesh.castShadow = true;
    this.group.add(mesh);
  }

  /** A small shopfront on the facade nearest each OSM shop, lit after dark. */
  private buildShopWindows(windows: ShopWindow[]) {
    const m = new THREE.Matrix4(), color = new THREE.Color();
    const fronts = new THREE.InstancedMesh(shopfrontGeometry(), paintedMaterial, Math.max(1, windows.length));
    fronts.count = windows.length;
    windows.forEach((w, i) => {
      fronts.setMatrixAt(i, m.makeRotationY(w.angle).setPosition(w.x, 0, w.z));
      fronts.setColorAt(i, color.copy(PALETTE.shopfront[Math.floor(hash(`${w.x}`) * 4)]));
    });
    fronts.castShadow = fronts.receiveShadow = true;
    this.group.add(fronts);
  }

  update(dt: number, lamps: number, px: number, pz: number) {
    this.poolMat.opacity = lamps * 0.55;
    this.refresh -= dt;
    if (this.refresh > 0) return;
    this.refresh = 0.4;
    const on = lamps > 0.3;
    const pool = this.lights.filter((l) => l !== this.lent);
    if (!on) { for (const l of pool) l.intensity = 0; return; }
    // Move the few real lights to the nearest lamps.
    const near = this.positions
      .map((p) => [p, (p.x - px) ** 2 + (p.z - pz) ** 2] as const)
      .sort((a, b) => a[1] - b[1])
      .slice(0, pool.length);
    near.forEach(([p], i) => {
      const l = pool[i];
      l.position.set(p.x, 4.2, p.z);
      l.intensity = 18 * lamps;
    });
  }
}

function poolTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, 'rgba(255,214,150,0.9)');
  grad.addColorStop(0.5, 'rgba(255,200,130,0.35)');
  grad.addColorStop(1, 'rgba(255,190,120,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}
