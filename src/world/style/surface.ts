import * as THREE from 'three';
import { cityUniforms } from './palette';
import { SURFACE } from './mesher';

// The one material for detailed buildings, gates, lamps and cars built with the Mesher:
// each vertex says which surface it is (plaster, stone, glass, iron…).

const f = (n: number) => `${n}.0`;

function build(instancedPaint: boolean) {
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0 });
  mat.onBeforeCompile = (s) => {
    s.uniforms.uNight = cityUniforms.uNight;
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 aTone;
varying vec3 vTone;
varying vec3 vPlace;
varying vec3 vWorldN;
flat varying float vKind;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vTone = aTone.rgb / 255.0;
vTone *= vTone;
vKind = aTone.a;
vec4 place = vec4(position, 1.0);
vec3 wn = normal;
#ifdef USE_INSTANCING
place = instanceMatrix * place;
wn = mat3(instanceMatrix) * wn;
#endif
vPlace = (modelMatrix * place).xyz;
vWorldN = mat3(modelMatrix) * wn;`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
#define USE_ROOMS ${instancedPaint ? '0.0' : '1.0'}
uniform float uNight;
varying vec3 vTone;
varying vec3 vPlace;
varying vec3 vWorldN;
flat varying float vKind;
float sHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float sNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(sHash(i), sHash(i + vec3(1, 0, 0)), f.x), mix(sHash(i + vec3(0, 1, 0)), sHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(sHash(i + vec3(0, 0, 1)), sHash(i + vec3(1, 0, 1)), f.x), mix(sHash(i + vec3(0, 1, 1)), sHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
bool is(float k) { return abs(vKind - k) < 0.5; }`)
      // The instance colour paints only the bodywork of a car.
      .replace('#include <color_fragment>', `
vec3 tone = vTone;
float rough = 0.9, metal = 0.0;
vec3 glow = vec3(0.0);
float along = dot(vPlace, normalize(vec3(-vWorldN.z, 0.0, vWorldN.x) + 1e-5));
float px = length(fwidth(vPlace));
float near1 = clamp(1.4 - px * 18.0, 0.0, 1.0);
if (is(${f(SURFACE.plaster)})) tone *= 0.955 + 0.06 * sNoise(vPlace * 0.7) + 0.05 * sNoise(vPlace * 9.0) * near1 - 0.1 * smoothstep(1.2, 0.0, vPlace.y);
else if (is(${f(SURFACE.trim)})) { tone *= 0.97 + 0.05 * sNoise(vPlace * 2.0); rough = 0.8; }
else if (is(${f(SURFACE.stone)})) tone *= 0.92 + 0.08 * sNoise(vPlace * 1.7) + 0.1 * sNoise(vPlace * 14.0) * near1;
else if (is(${f(SURFACE.glass)})) {
  rough = 0.06;
  // Warm rooms behind about half of the windows after dark, each with its own brightness.
  // Car windows stay dark.
  float room = USE_ROOMS * sHash(floor(vec3(vPlace.xz * 0.45, vPlace.y / 3.4)) + 0.5);
  glow = vec3(1.0, 0.72, 0.38) * step(0.5, room) * uNight * (0.35 + 0.5 * fract(room * 7.0));
}
else if (is(${f(SURFACE.iron)})) { rough = 0.5; metal = 0.35; }
else if (is(${f(SURFACE.wood)})) { tone *= 0.88 + 0.2 * sNoise(vPlace * vec3(30.0, 1.6, 30.0)) * near1 + 0.02; rough = 0.55; }
else if (is(${f(SURFACE.roof)})) {
  vec2 q = vec2(along / 0.26, vPlace.y / 0.2);
  q.x += mod(floor(q.y), 2.0) * 0.5;
  float d = clamp(1.3 - px * 5.0, 0.0, 1.0);
  tone *= mix(0.95, 0.82 + 0.24 * sHash(vec3(floor(q), 1.0)) * d + 0.12 * fract(q.y), d);
}
else if (is(${f(SURFACE.brass)})) { rough = 0.3; metal = 0.9; }
else if (is(${f(SURFACE.brick)})) {
  vec2 q = vec2(along / 0.28, vPlace.y / 0.09);
  q.x += mod(floor(q.y), 2.0) * 0.5;
  float d = clamp(1.3 - px * 16.0, 0.0, 1.0);
  float joint = max(step(0.86, fract(q.y)), step(0.94, fract(q.x)));
  tone *= mix(0.97, 0.88 + 0.22 * sHash(vec3(floor(q), 2.0)), d);
  tone = mix(tone, vec3(0.72, 0.64, 0.54), joint * 0.55 * d);
}
else if (is(${f(SURFACE.paint)})) { rough = 0.28; ${instancedPaint ? 'tone *= vColor.rgb;' : ''} }
else if (is(${f(SURFACE.gloss)})) rough = 0.12;
else if (is(${f(SURFACE.lamp)})) { rough = 0.3; glow = vec3(1.0, 0.8, 0.5) * uNight * 1.6; }
diffuseColor.rgb *= tone;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = rough;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metal;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += glow;');
  };
  mat.customProgramCacheKey = () => `surface-${instancedPaint}`;
  return mat;
}

export const surfaceMaterial = build(false);
/** For instanced things whose painted parts take the instance colour. */
export const paintedMaterial = build(true);
