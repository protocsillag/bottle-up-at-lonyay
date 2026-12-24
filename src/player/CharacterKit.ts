import * as THREE from 'three';

// The sculpted character pieces from tools/char/kit.py (public/models/people.bin).
// buildCharacterGeometry() merges the chosen pieces into one skinned geometry with the
// look's colours baked in, so a whole person is a single draw call.

/** Colour slots stored per vertex; 0 keeps the colour sculpted into the piece. */
export type Slot = 'skin' | 'hair' | 'hat' | 'top' | 'bottoms' | 'shoes';
const SLOTS: Slot[] = ['skin', 'hair', 'hat', 'top', 'bottoms', 'shoes'];

export type Detail = 'high' | 'low';

interface Range { v: number; nv: number; i: number; ni: number }
interface Header { stride: number; scale: number; abd: number; bones: string[]; parts: Record<string, Range[]> }

let header: Header;
let view: DataView;

/** Arm angle away from the body in the sculpted rest pose, in radians. */
export const restArmAngle = () => header.abd;

export async function loadCharacterKit(url = `${import.meta.env.BASE_URL}models/people.bin`) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url}: ${res.status}`);
  const buf = await res.arrayBuffer();
  const n = new DataView(buf).getUint32(4, true);
  header = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n))) as Header;
  view = new DataView(buf, 8 + n);
}

/** One material for every sculpted mesh: roughness and metalness come from the vertices. */
export const kitMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1 });
kitMaterial.onBeforeCompile = (s) => {
  s.vertexShader = s.vertexShader
    .replace('#include <common>', '#include <common>\nattribute vec2 aSurface;\nvarying vec2 vSurface;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvSurface = aSurface;');
  s.fragmentShader = s.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec2 vSurface;')
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor *= vSurface.x;')
    .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= vSurface.y;');
};
kitMaterial.customProgramCacheKey = () => 'character-kit';

export interface Shading {
  /** 0–1: clipped hair on the sides of the head. */
  shaved?: number;
  /** 0–1: stubble on the jaw. */
  stubble?: number;
}

/** Merges pieces into one geometry. Unknown pieces are an error; pieces with no low version are left out of it. */
export function buildCharacterGeometry(parts: string[], colors: Partial<Record<Slot, number>>, detail: Detail, shading: Shading = {}): THREE.BufferGeometry {
  const lod = detail === 'high' ? 0 : 1;
  const ranges = parts.map((p) => {
    const r = header.parts[p];
    if (!r) throw new Error(`No character piece called ${p}`);
    return r[lod];
  });
  const nv = ranges.reduce((a, r) => a + r.nv, 0), ni = ranges.reduce((a, r) => a + r.ni, 0);
  const pos = new Float32Array(nv * 3), nor = new Int8Array(nv * 4), col = new Float32Array(nv * 3), surf = new Uint8Array(nv * 2);
  const bi = new Uint8Array(nv * 4), bw = new Uint8Array(nv * 4), idx = nv < 65536 ? new Uint16Array(ni) : new Uint32Array(ni);
  const slot = SLOTS.map((s) => new THREE.Color(colors[s] ?? 0xffffff));
  const skin = slot[0], hair = slot[1];
  // Eyebrows follow natural hair colours; dyed hair keeps brown ones.
  const hsl = hair.getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace), dyed = hsl.s > 0.4 && (hsl.h > 0.16 || hsl.h < 0.02);
  slot.push(new THREE.Color(0x4a3322));
  if (!dyed) slot[6].copy(hair).multiplyScalar(0.7);
  // Clipped hair and stubble read as skin with a little of the hair colour in it.
  const shade = new THREE.Color().copy(skin).multiplyScalar(0.62).lerp(hair, 0.22);
  let v = 0, k = 0;
  for (const r of ranges) {
    const base = v;
    for (let i = 0; i < r.nv; i++, v++) {
      const o = r.v + i * header.stride;
      for (let a = 0; a < 3; a++) {
        pos[v * 3 + a] = view.getInt16(o + a * 2, true) / header.scale;
        nor[v * 4 + a] = view.getInt8(o + 6 + a);
      }
      const s = view.getUint8(o + 9), c = s ? slot[s - 1] : null;
      const tint = (a: number) => (view.getUint8(o + 10 + a) / 255) ** 2 * 2;
      let R = tint(0) * (c ? c.r : 1), G = tint(1) * (c ? c.g : 1), B = tint(2) * (c ? c.b : 1);
      const m = Math.max((view.getUint8(o + 15) / 255) * (shading.shaved ?? 0), (view.getUint8(o + 16) / 255) * (shading.stubble ?? 0));
      if (m > 0) { R += (shade.r - R) * m; G += (shade.g - G) * m; B += (shade.b - B) * m; }
      col[v * 3] = R; col[v * 3 + 1] = G; col[v * 3 + 2] = B;
      surf[v * 2] = view.getUint8(o + 13); surf[v * 2 + 1] = view.getUint8(o + 14);
      for (let a = 0; a < 4; a++) { bi[v * 4 + a] = view.getUint8(o + 17 + a); bw[v * 4 + a] = view.getUint8(o + 21 + a); }
    }
    for (let i = 0; i < r.ni; i++) idx[k++] = view.getUint16(r.i + i * 2, true) + base;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aSurface', new THREE.BufferAttribute(surf, 2, true));
  g.setAttribute('skinIndex', new THREE.BufferAttribute(bi, 4));
  g.setAttribute('skinWeight', new THREE.BufferAttribute(bw, 4, true));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  return g;
}

const loose = new Map<string, THREE.BufferGeometry>();
/** A loose prop from the kit (bag, broom, dog…), sharing its geometry between uses. */
export function kitProp(name: string, detail: Detail = 'high') {
  const key = `${name}/${detail}`;
  let g = loose.get(key);
  if (!g) loose.set(key, (g = buildCharacterGeometry([name], {}, detail)));
  const m = new THREE.Mesh(g, kitMaterial);
  m.castShadow = m.receiveShadow = true;
  return m;
}
