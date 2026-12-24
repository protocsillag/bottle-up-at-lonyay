import * as THREE from 'three';
import type { Vec2 } from '../cityData';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { FlowerSpot } from './facadeDetail';
import { hash } from './facadeLayout';
import { Scatter, type Item } from './Scatter';

// Leafy things made of small cards with a painted leaf cluster on them: street trees,
// crate planters and balcony flowers. Wood parts share the material through an opaque
// corner of the texture, so every plant is one draw call.

const random = (seed: number) => { let s = seed; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };

/** Leaf cluster on transparent ground; the bottom left corner is plain white for wood. */
function leafTexture() {
  const S = 256, c = document.createElement('canvas'), rnd = random(77);
  c.width = c.height = S;
  const g = c.getContext('2d')!;
  const greens = ['#7fc142', '#5fa63a', '#96d052', '#4f9432', '#6fb53c'];
  for (let i = 0; i < 26; i++) {
    const a = rnd() * 6.28, r = Math.sqrt(rnd()) * 78, x = S / 2 + Math.cos(a) * r, y = S / 2 + Math.sin(a) * r, L = 42 + rnd() * 18;
    g.save();
    g.translate(x, y);
    g.rotate(a + (rnd() - 0.5) * 1.4);
    g.fillStyle = greens[i % 5];
    g.beginPath();
    g.moveTo(-L / 2, 0);
    g.bezierCurveTo(-L * 0.2, -L * 0.42, L * 0.25, -L * 0.36, L / 2, 0);
    g.bezierCurveTo(L * 0.25, L * 0.36, -L * 0.2, L * 0.42, -L / 2, 0);
    g.fill();
    g.strokeStyle = 'rgba(210,240,150,0.55)';
    g.lineWidth = 2;
    g.beginPath(); g.moveTo(-L / 2, 0); g.lineTo(L * 0.4, 0); g.stroke();
    g.restore();
  }
  g.fillStyle = '#ffffff';
  g.fillRect(0, S - 20, 20, 20);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const map = leafTexture();
export const plantMaterial = new THREE.MeshLambertMaterial({ map, alphaTest: 0.42, side: THREE.DoubleSide, vertexColors: true });
plantMaterial.onBeforeCompile = (s) => {
  // Cards are lit as part of the round crown, whichever way they happen to face, and let
  // a little light through.
  s.fragmentShader = s.fragmentShader
    .replace('#include <normal_fragment_begin>', 'float faceDirection = 1.0; vec3 normal = normalize(vNormal); vec3 nonPerturbedNormal = normal;')
    .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * 0.06;');
};
plantMaterial.customProgramCacheKey = () => 'plants';
export const plantDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.42, side: THREE.DoubleSide });

class Cards {
  private p: number[] = [];
  private n: number[] = [];
  private u: number[] = [];
  private c: number[] = [];
  constructor(private rnd: () => number) {}

  card(at: THREE.Vector3, normal: THREE.Vector3, size: number, color: THREE.Color) {
    const { rnd } = this, q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd() * 6.3, rnd() * 6.3, rnd() * 6.3)), v = new THREE.Vector3();
    const k = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => v.set((x * size) / 2, (y * size) / 2, 0).applyQuaternion(q).add(at).toArray());
    // Leave out the opaque corner of the texture.
    const uv = [[0.09, 0.09], [1, 0.09], [1, 1], [0.09, 1]];
    for (const i of [0, 1, 2, 0, 2, 3]) { this.p.push(...k[i]); this.n.push(normal.x, normal.y, normal.z); this.u.push(...uv[i]); this.c.push(color.r, color.g, color.b); }
  }

  geometry(wood: [THREE.BufferGeometry, THREE.ColorRepresentation][] = []) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    const parts = wood.map(([w, color]) => {
      const f = w.index ? w.toNonIndexed() : w, n = f.attributes.position.count, c = new THREE.Color(color), arr = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
      f.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      f.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2).fill(0.03), 2));
      return f;
    });
    return mergeGeometries([g, ...parts]);
  }
}

const TINTS = ['#e6f5a0', '#ffffff', '#d2ec96', '#f2f7b0'].map((c) => new THREE.Color(c));

/** A street tree about 6 m high: `leaves` cards on `sides`-sided branches. */
function treeGeometry(seed: number, leaves: number, size: number, sides: number, levels: number) {
  const rnd = random(seed), tips: THREE.Vector3[] = [], wood: [THREE.BufferGeometry, string][] = [];
  const branch = (a: THREE.Vector3, d: THREE.Vector3, L: number, r: number, level: number) => {
    const pts = [a.clone()], v = d.clone();
    let p = a.clone();
    for (let i = 0; i < 4; i++) {
      v.add(new THREE.Vector3(rnd() - 0.5, rnd() * 0.25, rnd() - 0.5).multiplyScalar(0.28)).normalize();
      p = p.clone().addScaledVector(v, L / 4);
      pts.push(p);
      if (level > 1) tips.push(p);
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    if (level < levels) {
      const n = level ? 3 : 6, tube = new THREE.TubeGeometry(curve, n, 1, sides), pos = tube.attributes.position;
      for (let i = 0; i <= n; i++) {
        const c = curve.getPointAt(i / n), k = r * (1 - (0.55 * i) / n) * (level === 0 && i === 0 ? 1.35 : 1);
        for (let j = 0; j <= sides; j++) { const x = i * (sides + 1) + j; pos.setXYZ(x, c.x + (pos.getX(x) - c.x) * k, c.y + (pos.getY(x) - c.y) * k, c.z + (pos.getZ(x) - c.z) * k); }
      }
      wood.push([tube, level ? '#75583f' : '#8f7253']);
    }
    if (level < 3) {
      const n = level === 0 ? 5 : 3;
      for (let i = 0; i < n; i++) {
        const an = (i / n) * 6.28 + rnd();
        branch(curve.getPointAt(0.62 + 0.38 * rnd()), new THREE.Vector3(Math.cos(an) * 0.75, 0.75, Math.sin(an) * 0.75).normalize(), L * (level === 0 ? 0.48 : 0.62), r * 0.42, level + 1);
      }
    }
  };
  branch(new THREE.Vector3(), new THREE.Vector3(0.02, 1, 0), 3.4, 0.14, 0);
  const centre = tips.reduce((a, b) => a.add(b), new THREE.Vector3()).multiplyScalar(1 / tips.length), cards = new Cards(random(seed + 5));
  for (let i = 0; i < leaves; i++) {
    const at = tips[Math.floor(rnd() * tips.length)].clone().add(new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5));
    const out = at.clone().sub(centre), depth = Math.min(1, out.length() / 1.9);
    out.multiply(new THREE.Vector3(1, 1.2, 1)).normalize().y += 0.35;
    cards.card(at, out.normalize(), size * (0.7 + 0.6 * rnd()), TINTS[Math.floor(rnd() * 4)].clone().multiplyScalar(0.45 + 0.55 * depth));
  }
  return cards.geometry(wood);
}

let trees: [THREE.BufferGeometry, THREE.BufferGeometry][] | null = null;

/** Street and park trees; `scale` makes young ones. */
export function buildTrees(spots: Vec2[], scale = 1): THREE.Group {
  trees ??= [[treeGeometry(11, 420, 0.72, 7, 3), treeGeometry(11, 70, 1.7, 4, 1)], [treeGeometry(29, 420, 0.72, 7, 3), treeGeometry(29, 70, 1.7, 4, 1)]];
  const group = new THREE.Group(), sets: Item[][] = [[], []];
  group.name = 'trees';
  spots.forEach(([x, z], i) => {
    const k = (0.85 + hash(`${x},${z}`) * 0.5) * scale;
    const matrix = new THREE.Matrix4().compose(new THREE.Vector3(x, 0, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), hash(`${z}`) * 6.28), new THREE.Vector3(k, k, k));
    const color = new THREE.Color().setHSL(0.18 + hash(`${x}h`) * 0.12, 0.3, 0.78 + hash(`${x}${z}`) * 0.14);
    sets[i % 2].push({ matrix, color });
  });
  sets.forEach((s, i) => { if (s.length) group.add(new Scatter(s, trees![i][0], trees![i][1], plantMaterial, { near: 38, far: 420, depth: plantDepth }).group); });
  return group;
}

/** Lónyay utca's wooden crates with a clipped shrub. */
export function buildPlanters(at: THREE.Matrix4[]): THREE.Group {
  const make = (leaves: number, size: number, slats: number) => {
    const X = 0.6, Z = 0.36, H = 0.56, wood: [THREE.BufferGeometry, string][] = [], h = 0.55 / slats;
    const box = (w: number, hh: number, d: number, x: number, y: number, z: number, c: string) => wood.push([new THREE.BoxGeometry(w, hh, d).translate(x, y, z), c]);
    for (let i = 0; i < slats; i++) {
      const y = 0.04 + (i + 0.5) * h, c = i % 2 ? '#a5703f' : '#98663a';
      for (const s of [-1, 1]) { box(2 * X, h * 0.86, 0.03, 0, y, s * Z, c); box(0.03, h * 0.86, 2 * Z, s * X, y, 0, c); }
    }
    for (const a of [-1, 1]) for (const b of [-1, 1]) box(0.07, H + 0.04, 0.07, a * (X - 0.02), H / 2 + 0.01, b * (Z - 0.02), '#8a5a32');
    box(2 * X - 0.05, 0.02, 2 * Z - 0.05, 0, H - 0.05, 0, '#2a2018');
    wood.push([new THREE.CylinderGeometry(0.02, 0.03, 0.55, 5).translate(0, H + 0.2, 0), '#75583f']);
    const rnd = random(5), cards = new Cards(random(9)), up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < leaves * 0.3; i++) cards.card(new THREE.Vector3((rnd() - 0.5) * 1.1, H + rnd() * 0.12, (rnd() - 0.5) * 0.64), up, size * 0.95, new THREE.Color('#d6f090').multiplyScalar(0.7 + 0.3 * rnd()));
    for (let i = 0; i < leaves * 0.7; i++) {
      const a = rnd() * 6.28, r = Math.cbrt(rnd()) * 0.42, e = Math.acos(2 * rnd() - 1), n = new THREE.Vector3(Math.sin(e) * Math.cos(a), Math.cos(e), Math.sin(e) * Math.sin(a));
      cards.card(new THREE.Vector3(0, H + 0.6, 0).addScaledVector(n, r), n, size, new THREE.Color('#ffffff').multiplyScalar(0.45 + 1.2 * r));
    }
    return cards.geometry(wood);
  };
  return new Scatter(at.map((matrix) => ({ matrix })), make(190, 0.3, 6), make(40, 0.55, 2), plantMaterial, { near: 40, far: 260, depth: plantDepth }).group;
}

/** Balcony and window-sill flowers of one house. */
export function flowerMesh(spots: FlowerSpot[]) {
  const rnd = random(31), cards = new Cards(random(17)), red = new THREE.Color('#ff4a55'), pink = new THREE.Color('#ff9ac0'), n = new THREE.Vector3(), white = new THREE.Color('#ffffff');
  spots.forEach((s, k) => {
    const bloom = k % 3 === 2 ? pink : red;
    for (let i = 0; i < s.half * 80; i++) {
      const u = (rnd() * 2 - 1) * s.half, d = (rnd() - 0.5) * 0.24, y = (rnd() - 0.5) * 0.36;
      n.set(s.nx, 0.8, s.nz).normalize();
      // Blossoms are brighter than the leaf texture is green, so they read as petals.
      cards.card(new THREE.Vector3(s.x + s.ux * u + s.nx * d, s.y + y, s.z + s.uz * u + s.nz * d), n, 0.19 + 0.08 * rnd(), rnd() < 0.38 ? bloom.clone().multiply(new THREE.Color(9, 1.5, 6)) : white);
    }
  });
  const m = new THREE.Mesh(cards.geometry(), plantMaterial);
  m.receiveShadow = true;
  return m;
}

/** A clipped, slightly lumpy bush of radius r, for props that merge plain coloured shapes. */
export function bush(r: number) {
  const g = new THREE.IcosahedronGeometry(1, 3), p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const k = r * (1 + 0.07 * Math.sin(v.x * 9 + v.y * 5) * Math.sin(v.z * 8 - v.y * 7) + 0.04 * Math.sin(v.x * 17 + v.z * 15));
    p.setXYZ(i, v.x * k, v.y * k, v.z * k);
  }
  return g; // the sphere's own normals keep it smooth
}
