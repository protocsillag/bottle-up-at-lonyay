import * as THREE from 'three';
import type { CityData } from './cityData';
import type { Placement } from './placement';
import { merge } from './items/models';
import { pointInPolygon } from './collision';
import { hash } from './style/facadeLayout';
import { Mesher, WallPen } from './style/mesher';
import { PALETTE } from './style/palette';
import { paintedMaterial } from './style/surface';

// Street lamps along every road (every ~30 m, alternating sides) and lit shop windows
// from the OSM shop list. Both switch on at dusk. Light pools on the ground are cheap
// additive decals; a handful of real point lights follow the lamps nearest the player.

const SPACING = 30;
const POOL_LIGHTS = 5;

function colored(g: THREE.BufferGeometry, color: number) {
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

/** Budapest-style curly street lamp: dark green post, scroll arm, lantern head. Head is a separate mesh. */
function postGeometry() {
  return merge([
    colored(new THREE.CylinderGeometry(0.16, 0.22, 0.6, 8).translate(0, 0.3, 0), 0x24352c),
    colored(new THREE.CylinderGeometry(0.07, 0.1, 4.4, 8).translate(0, 2.6, 0), 0x24352c),
    colored(new THREE.TorusGeometry(0.35, 0.035, 5, 12, Math.PI * 1.5).rotateY(Math.PI / 2).translate(0, 4.6, 0.35), 0x24352c),
    colored(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 6).rotateX(Math.PI / 2).translate(0, 4.95, 0.45), 0x24352c),
  ]);
}
function headGeometry() {
  return new THREE.CylinderGeometry(0.22, 0.12, 0.42, 6).translate(0, 4.62, 0.9);
}

/** Ráday utca lamp (reference/raday-utca/lamp-flower-basket-bollards.jpg): fluted green
 *  post, a scroll arm, a copper bell shade over a glass globe and a hanging flower basket. */
function radayPostGeometry() {
  const green = 0x1f3a2c;
  const parts = [
    colored(new THREE.CylinderGeometry(0.2, 0.26, 0.8, 12).translate(0, 0.4, 0), green),
    colored(new THREE.CylinderGeometry(0.15, 0.2, 0.12, 12).translate(0, 0.86, 0), green),
    colored(new THREE.CylinderGeometry(0.075, 0.1, 4.0, 10).translate(0, 2.9, 0), green),
    colored(new THREE.TorusGeometry(0.3, 0.035, 5, 12, Math.PI * 1.5).rotateY(Math.PI / 2).translate(0, 4.65, 0.3), green),
    colored(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 6).rotateX(Math.PI / 2).translate(0, 4.95, 0.45), green),
    // Copper bell shade over the globe.
    colored(new THREE.CylinderGeometry(0.06, 0.34, 0.3, 12, 1, true).translate(0, 4.88, 0.9), 0xb0683a),
    colored(new THREE.SphereGeometry(0.06, 6, 4).translate(0, 5.06, 0.9), 0xb0683a),
    // Flower basket on a bracket at 3.5 m, on the far side of the post.
    colored(new THREE.BoxGeometry(0.04, 0.04, 0.5).translate(0, 3.9, -0.25), green),
    colored(new THREE.CylinderGeometry(0.42, 0.28, 0.32, 10).translate(0, 3.45, -0.55), 0x3b2a1a),
    colored(new THREE.IcosahedronGeometry(0.5, 0).scale(1, 0.75, 1).translate(0, 3.55, -0.55), 0x4a2a52),
    colored(new THREE.IcosahedronGeometry(0.4, 0).scale(1, 1.2, 1).translate(0.15, 3.2, -0.45), 0x8ab83a),
    colored(new THREE.IcosahedronGeometry(0.33, 0).scale(1, 1.3, 1).translate(-0.2, 3.15, -0.68), 0x5a2a62),
  ];
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    parts.push(colored(new THREE.IcosahedronGeometry(0.07, 0).translate(Math.cos(a) * 0.45, 3.5 + (i % 2) * 0.15, -0.55 + Math.sin(a) * 0.45), 0xc8202c));
  }
  return merge(parts);
}
function globeGeometry() {
  return new THREE.SphereGeometry(0.2, 10, 8).translate(0, 4.58, 0.9);
}

/** Hung lamp (reference/erkel-torok-pal-utca/): a round dish on a wire strung across a
 *  narrow street at about 7.5 m. The wire is scaled per instance along local x. */
function dishGeometry() {
  return merge([
    colored(new THREE.CylinderGeometry(0.42, 0.12, 0.2, 14, 1, true).translate(0, 7.25, 0), 0x2b2f30),
    colored(new THREE.CylinderGeometry(0.1, 0.1, 0.18, 8).translate(0, 7.42, 0), 0x2b2f30),
  ]);
}
function wireGeometry() {
  return colored(new THREE.BoxGeometry(1, 0.02, 0.02).translate(0, 7.5, 0), 0x1a1a1a);
}
function hungHeadGeometry() {
  return new THREE.CylinderGeometry(0.36, 0.36, 0.03, 14).translate(0, 7.15, 0);
}

/** Main-street candelabra (reference/kalvin-ter/): tall dark grey cast iron with a fluted
 *  base, scroll ironwork and two bell lanterns hanging from curly arms. */
function candelabraGeometry() {
  const grey = 0x34383a;
  const parts = [
    colored(new THREE.CylinderGeometry(0.26, 0.34, 1.2, 8).translate(0, 0.6, 0), grey),
    colored(new THREE.CylinderGeometry(0.2, 0.26, 0.2, 8).translate(0, 1.3, 0), grey),
    colored(new THREE.CylinderGeometry(0.09, 0.13, 5.6, 6).translate(0, 4.2, 0), grey),
    colored(new THREE.SphereGeometry(0.14, 8, 6).translate(0, 7.1, 0), grey),
  ];
  for (const s of [-1, 1]) {
    parts.push(colored(new THREE.TorusGeometry(0.42, 0.035, 3, 8, Math.PI).rotateY(s > 0 ? 0 : Math.PI).translate(s * 0.42, 6.6, 0), grey));
    parts.push(colored(new THREE.TorusGeometry(0.16, 0.025, 3, 8).translate(s * 0.35, 6.25, 0), grey));
    parts.push(colored(new THREE.CylinderGeometry(0.05, 0.24, 0.26, 8).translate(s * 0.84, 6.38, 0), grey));
  }
  return merge(parts);
}
function candelabraHeadGeometry() {
  return merge([-1, 1].map((s) => new THREE.CylinderGeometry(0.17, 0.12, 0.34, 8).translate(s * 0.84, 6.1, 0).toNonIndexed()));
}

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
  private headMat = new THREE.MeshLambertMaterial({ color: 0x3a3a32, emissive: 0xffd9a0, emissiveIntensity: 0 });
  private poolMat: THREE.MeshBasicMaterial;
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
    const count = (k: number) => kinds.filter((v) => v === k).length;
    const postMat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const posts = new THREE.InstancedMesh(postGeometry(), postMat, count(0));
    const heads = new THREE.InstancedMesh(headGeometry(), this.headMat, count(0));
    const rPosts = new THREE.InstancedMesh(radayPostGeometry(), postMat, count(1));
    const rHeads = new THREE.InstancedMesh(globeGeometry(), this.headMat, count(1));
    const cPosts = new THREE.InstancedMesh(candelabraGeometry(), postMat, count(3));
    const cHeads = new THREE.InstancedMesh(candelabraHeadGeometry(), this.headMat, count(3));
    const dishes = new THREE.InstancedMesh(dishGeometry(), postMat, count(2));
    const wires = new THREE.InstancedMesh(wireGeometry(), postMat, count(2));
    const hHeads = new THREE.InstancedMesh(hungHeadGeometry(), this.headMat, count(2));
    const poolTex = poolTexture();
    this.poolMat = new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16 });
    const pools = new THREE.InstancedMesh(new THREE.PlaneGeometry(9, 9).rotateX(-Math.PI / 2), this.poolMat, n);
    const m = new THREE.Matrix4();
    const at = [0, 0, 0, 0];
    this.positions.forEach((p, i) => {
      const k = kinds[i];
      m.makeRotationY(p.y).setPosition(p.x, 0, p.z);
      if (k === 0) { posts.setMatrixAt(at[0], m); heads.setMatrixAt(at[0]++, m); }
      else if (k === 1) { rPosts.setMatrixAt(at[1], m); rHeads.setMatrixAt(at[1]++, m); }
      else if (k === 3) {
        cPosts.setMatrixAt(at[3], m); cHeads.setMatrixAt(at[3]++, m);
        this.posts.push([p.x, p.z]);
        pools.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p.x, 0.06, p.z));
        p.y = 5.5;
        return;
      }
      else {
        // p.y is the angle of the across-street axis; the wire spans wall to wall.
        const [wl, wr] = spans[i];
        dishes.setMatrixAt(at[2], m); hHeads.setMatrixAt(at[2], m);
        const c = Math.cos(p.y), s2 = -Math.sin(p.y);
        const mid = (wr - wl) / 2;
        wires.setMatrixAt(at[2]++, new THREE.Matrix4().makeRotationY(p.y).scale(new THREE.Vector3(wl + wr, 1, 1)).setPosition(p.x + c * mid, 0, p.z + s2 * mid));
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
    cPosts.castShadow = true;
    this.group.add(dishes, wires, hHeads, cPosts, cHeads);
    rPosts.castShadow = true;
    this.group.add(rPosts, rHeads);
    posts.castShadow = true;
    this.group.add(posts, heads, pools);
    for (let i = 0; i < POOL_LIGHTS; i++) {
      // Always visible: toggling lights changes the light count and recompiles every shader.
      const l = new THREE.PointLight(0xffd29a, 0, 22, 1.6);
      this.lights.push(l);
      this.group.add(l);
    }
    this.buildShopWindows(shopWindows);
    this.buildBenches(city, place);
  }

  /** OSM benches: wooden slats on two iron legs. */
  private buildBenches(city: CityData, place: Placement) {
    const pts = city.benches.filter(([x, z]) => pointInPolygon(x, z, city.boundary) && place.free(x, z, 0.3));
    const geo = merge([
      colored(new THREE.BoxGeometry(1.6, 0.06, 0.42).translate(0, 0.45, 0), 0x8a5a32),
      colored(new THREE.BoxGeometry(1.6, 0.36, 0.05).translate(0, 0.72, 0.22).rotateX(-0.12), 0x8a5a32),
      colored(new THREE.BoxGeometry(0.06, 0.45, 0.4).translate(-0.7, 0.22, 0), 0x2b2b2b),
      colored(new THREE.BoxGeometry(0.06, 0.45, 0.4).translate(0.7, 0.22, 0), 0x2b2b2b),
    ]);
    const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }), pts.length);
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
    this.headMat.emissiveIntensity = lamps * 1.6;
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
