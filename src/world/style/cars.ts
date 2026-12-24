import * as THREE from 'three';

// The sculpted cars from tools/char/cars.py (public/models/cars.bin). Drawn with
// `paintedMaterial`, so the bodywork takes each instance's colour. The nose points to −z.

export type CarBody = 'hatch' | 'estate';
export const CAR_BODIES: CarBody[] = ['hatch', 'estate'];
/** Cheerful but believable paint. */
export const CAR_PAINT = [0xe8483a, 0xf2f0ea, 0x2f6fb3, 0x3c4a57, 0x5aa06a, 0xe8e4da, 0x9aa3ab, 0x232629, 0xf2f0ea, 0x8fb7cf, 0xb8372e, 0xf5b52a];

const geometry = new Map<string, THREE.BufferGeometry>();

export async function loadCars(url = `${import.meta.env.BASE_URL}models/cars.bin`) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load ${url}: ${res.status}`);
  const buf = await res.arrayBuffer(), n = new DataView(buf).getUint32(4, true), at = 8 + n;
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, n))) as { scale: number; parts: Record<CarBody, { v: number; nv: number; i: number; ni: number }[]> };
  for (const body of CAR_BODIES) head.parts[body].forEach((r, lod) => {
    const src = new DataView(buf, at + r.v, r.nv * 16), pos = new Float32Array(r.nv * 3), nor = new Int8Array(r.nv * 4), tone = new Uint8Array(r.nv * 4);
    for (let i = 0; i < r.nv; i++) {
      for (let a = 0; a < 3; a++) { pos[i * 3 + a] = src.getInt16(i * 16 + a * 2, true) / head.scale; nor[i * 4 + a] = src.getInt8(i * 16 + 8 + a); }
      for (let a = 0; a < 4; a++) tone[i * 4 + a] = src.getUint8(i * 16 + 12 + a);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 4, true));
    g.setAttribute('aTone', new THREE.BufferAttribute(tone, 4));
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(buf.slice(at + r.i, at + r.i + r.ni * 2)), 1));
    geometry.set(`${body}/${lod}`, g);
  });
}

export const carGeometry = (body: CarBody, light = false) => geometry.get(`${body}/${light ? 1 : 0}`)!;
