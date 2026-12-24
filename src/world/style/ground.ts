import * as THREE from 'three';
import type { CityData } from '../cityData';
import { KERB_WIDTH, ROAD_DROP, roadField, type RoadField } from './roadField';

// Pavement, granite kerbs and asphalt for the whole map. The pavement is one plane that
// the shader cuts away wherever the road field says "roadway"; the asphalt is a second
// plane a step lower, and thin upright strips close the gap along the kerb line.

const noiseGlsl = /* glsl */`
float gHash(vec2 p) { p = fract(p * vec2(0.3183099, 0.3678794) + 0.1); p *= 17.0; return fract(p.x * p.y * (p.x + p.y)); }
float gNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(gHash(i), gHash(i + vec2(1, 0)), f.x), mix(gHash(i + vec2(0, 1)), gHash(i + 1.0), f.x), f.y);
}`;

const fieldGlsl = /* glsl */`
uniform sampler2D uField;
uniform vec4 uFieldRect;
varying vec3 vWorld;
${noiseGlsl}
/** x: metres from the kerb (negative on the roadway), y: double yellow lines. */
vec2 kerb(vec2 p) {
  vec4 t = texture2D(uField, (p - uFieldRect.xy + 0.5) / uFieldRect.zw);
  float coarse = (t.r - 0.5) * 12.0, fine = (t.b - 0.5) * 2.5;
  return vec2(abs(coarse) > 1.1 ? coarse : fine, t.g);
}`;

/** Adds world position and the road field to a Lambert material and runs `code` on diffuseColor. */
export function groundShader(mat: THREE.MeshLambertMaterial, field: RoadField, key: string, code: string) {
  mat.onBeforeCompile = (s) => {
    s.uniforms.uField = { value: field.texture };
    s.uniforms.uFieldRect = { value: new THREE.Vector4(field.x0, field.z0, field.nx, field.nz) };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWorld = (modelMatrix * vec4(position, 1.0)).xyz;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${fieldGlsl}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n{ vec2 p = vWorld.xz; float px = max(length(dFdx(p)), length(dFdy(p))); vec2 k = kerb(p); float d = k.x;\n${code}\n}`);
  };
  mat.customProgramCacheKey = () => `ground-${key}`;
  return mat;
}

const PAVEMENT = /* glsl */`
if (d < 0.0) discard;
// Slabs along Lónyay utca's direction, fading out before they shimmer.
vec2 q = vec2(p.x * 0.307 + p.y * 0.952, -p.x * 0.952 + p.y * 0.307) / vec2(0.6, 0.4);
q.x += mod(floor(q.y), 2.0) * 0.5;
vec2 e = min(fract(q), 1.0 - fract(q)) * vec2(0.6, 0.4);
float detail = clamp(1.3 - px * 14.0, 0.0, 1.0);
float joint = 1.0 - smoothstep(0.004, 0.012 + px, min(e.x, e.y));
diffuseColor.rgb *= 0.97 + 0.05 * mix(0.5, gHash(floor(q)), detail) - joint * 0.12 * detail;
diffuseColor.rgb *= 0.95 + 0.1 * gNoise(p * 0.35);
// Granite kerb stones.
float kerbStone = 1.0 - smoothstep(${KERB_WIDTH.toFixed(2)} - 0.005 - px, ${KERB_WIDTH.toFixed(2)} + 0.005 + px, d);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.78, 0.735, 0.63) * (0.96 + 0.08 * gNoise(p * 3.0)), kerbStone);
diffuseColor.rgb *= 1.0 - 0.2 * (1.0 - smoothstep(0.0, 0.02 + px, abs(d - ${KERB_WIDTH.toFixed(2)})));`;

const ASPHALT = /* glsl */`
float grain = gNoise(p * 26.0) * clamp(1.2 - px * 20.0, 0.0, 1.0);
diffuseColor.rgb *= 0.93 + 0.08 * gNoise(p * 0.22) + 0.05 * gNoise(p * 1.3) + 0.05 * grain;
// Dust and shade gather in the gutter.
diffuseColor.rgb *= 1.0 - 0.22 * smoothstep(-0.55, 0.0, d);
// Repaired strips.
float patchy = step(0.86, gHash(floor(p / vec2(5.0, 7.0)))) * step(abs(fract(p.x / 5.0) - 0.5), 0.3) * step(abs(fract(p.y / 7.0) - 0.5), 0.36);
diffuseColor.rgb *= 1.0 - 0.09 * patchy;
float line = max(1.0 - smoothstep(0.035, 0.045 + px, abs(d + 0.30)), 1.0 - smoothstep(0.035, 0.045 + px, abs(d + 0.46)));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.87, 0.55, 0.06) * (0.85 + 0.2 * gNoise(p * 9.0)), line * step(0.5, k.y) * 0.95);`;

/** For parks and squares: cut away where a road crosses them. */
export const LAWN = /* glsl */`
if (d < 0.0) discard;
if (diffuseColor.g > diffuseColor.r * 1.15 && diffuseColor.g > diffuseColor.b) {
  float blades = gNoise(p * vec2(38.0, 31.0)) * clamp(1.2 - px * 22.0, 0.0, 1.0);
  diffuseColor.rgb *= 0.8 + 0.3 * gNoise(p * 0.5) + 0.12 * gNoise(p * 4.0) + 0.16 * blades;
} else diffuseColor.rgb *= 0.95 + 0.1 * gNoise(p * 0.6);`;

/** For paving laid over a square: leaves the roadway open. */
export const cutAtKerb = (mat: THREE.MeshLambertMaterial) => groundShader(mat, roadField(), 'cut', 'if (d < 0.0) discard;');

export function buildGround(city: CityData, field: RoadField) {
  const group = new THREE.Group();
  group.name = 'ground';
  const e = city.extent, cx = (e.minX + e.maxX) / 2, cz = (e.minZ + e.maxZ) / 2;
  const size = Math.max(e.maxX - e.minX, e.maxZ - e.minZ) + 4000;
  const plane = (y: number, mat: THREE.Material) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(cx, y, cz);
    m.receiveShadow = true;
    group.add(m);
  };
  plane(0, groundShader(new THREE.MeshLambertMaterial({ color: 0xcfc4ae }), field, 'pavement', PAVEMENT));
  plane(-ROAD_DROP, groundShader(new THREE.MeshLambertMaterial({ color: 0x73747c }), field, 'asphalt', ASPHALT));
  group.add(kerbSides(field));
  return group;
}

/** Upright kerb faces along the zero line of the road field (marching squares, 1 m cells), in 128 m tiles. */
function kerbSides(field: RoadField) {
  const group = new THREE.Group();
  const T = 128, { nx, nz, dist, x0, z0 } = field;
  const mat = new THREE.MeshLambertMaterial({ color: 0xc9c0ae });
  for (let tj = 0; tj < nz - 1; tj += T) for (let ti = 0; ti < nx - 1; ti += T) {
    const pos: number[] = [], nor: number[] = [];
    for (let j = tj; j < Math.min(tj + T, nz - 1); j++) for (let i = ti; i < Math.min(ti + T, nx - 1); i++) {
      const k = j * nx + i, a = dist[k], b = dist[k + 1], c = dist[k + nx + 1], d = dist[k + nx];
      if ((a < 0) === (b < 0) && (b < 0) === (c < 0) && (c < 0) === (d < 0)) continue;
      const x = x0 + i, z = z0 + j, cut: [number, number][] = [];
      if ((a < 0) !== (b < 0)) cut.push([x + a / (a - b), z]);
      if ((b < 0) !== (c < 0)) cut.push([x + 1, z + b / (b - c)]);
      if ((d < 0) !== (c < 0)) cut.push([x + d / (d - c), z + 1]);
      if ((a < 0) !== (d < 0)) cut.push([x, z + a / (a - d)]);
      // Toward the roadway: down the slope of the distance.
      let gx = a + d - b - c, gz = a + b - c - d;
      const gl = Math.hypot(gx, gz) || 1;
      gx /= gl; gz /= gl;
      for (let s = 0; s + 1 < cut.length; s += 2) {
        let [p, q] = [cut[s], cut[s + 1]];
        if (-(q[1] - p[1]) * gx + (q[0] - p[0]) * gz < 0) [p, q] = [q, p]; // front side to the road
        const v = [[p, -ROAD_DROP], [q, -ROAD_DROP], [q, 0], [p, 0]] as const;
        for (const n of [0, 1, 2, 0, 2, 3]) { pos.push(v[n][0][0], v[n][1], v[n][0][1]); nor.push(gx, 0.2, gz); }
      }
    }
    if (!pos.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    group.add(m);
  }
  return group;
}
