import * as THREE from 'three';
import { cityUniforms } from './style/palette';

// The simple version of every house, for anything further away than FacadeStream's reach:
// flat walls whose windows, frames, sills and stone courses are drawn in the fragment
// shader on the same grid as the detailed version (style/facadeLayout.ts). Attributes:
//   aFacade = (metres along the wall, height, wall length, house number or −1)
//   aGrid   = (bay width, ground floor height, storey height, storeys)
//   aStyle  = (seed 0–1, kind, ground floor type); kind −1 = plain, −2 = roof tiles
// Houses that are currently drawn in detail are switched off by number through uHidden.

const HIDDEN_WIDTH = 64;

/** Which houses the simple mesh leaves out. */
export class HiddenHouses {
  private data: Uint8Array;
  readonly texture: THREE.DataTexture;
  constructor(count: number) {
    const rows = Math.ceil(count / HIDDEN_WIDTH) || 1;
    this.data = new Uint8Array(HIDDEN_WIDTH * rows);
    this.texture = new THREE.DataTexture(this.data, HIDDEN_WIDTH, rows, THREE.RedFormat);
    this.texture.needsUpdate = true;
  }
  set(i: number, hidden: boolean) { this.data[i] = hidden ? 255 : 0; this.texture.needsUpdate = true; }
}

export function facadeMaterial(hidden: HiddenHouses) {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, cityUniforms, { uHidden: { value: hidden.texture } });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 aFacade;
attribute vec4 aGrid;
attribute vec3 aStyle;
uniform sampler2D uHidden;
varying vec3 vFacade;
varying vec3 vPos;
varying vec3 vNor;
flat varying vec4 vGrid;
flat varying vec3 vStyle;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vFacade = aFacade.xyz;
vGrid = aGrid;
vStyle = aStyle;
vPos = position;
vNor = normal;
if (aFacade.w > -0.5) {
  int house = int(aFacade.w + 0.5);
  if (texelFetch(uHidden, ivec2(house % ${HIDDEN_WIDTH}, house / ${HIDDEN_WIDTH}), 0).r > 0.5) transformed = vec3(0.0, -1000.0, 0.0);
}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uNight;
uniform vec3 uSun, uSkyTop, uSkyLow;
varying vec3 vFacade;
varying vec3 vPos;
varying vec3 vNor;
flat varying vec4 vGrid;
flat varying vec3 vStyle;
float fhash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float fnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(fhash(vec3(i, 0.0)), fhash(vec3(i + vec2(1, 0), 0.0)), f.x), mix(fhash(vec3(i + vec2(0, 1), 0.0)), fhash(vec3(i + 1.0, 0.0)), f.x), f.y);
}
// Anti-aliased "inside": 1 within h of the middle.
float within(float x, float h, float aa) { return 1.0 - smoothstep(h - aa * 0.5, h + aa * 0.5, abs(x)); }
float rect(vec2 p, vec2 h, vec2 aa) { return within(p.x, h.x, aa.x) * within(p.y, h.y, aa.y); }
/** A window with a round top: p from the middle of the springing line, w half width, down: height below it. */
float arched(vec2 p, float w, float down, vec2 aa) {
  float r = 1.0 - smoothstep(w - aa.x * 0.5, w + aa.x * 0.5, length(p));
  return max(rect(p + vec2(0.0, down * 0.5), vec2(w, down * 0.5), aa), r * step(0.0, p.y));
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
float lit = 0.0, shade = 1.0, ambientOnly = 0.0;
vec3 mirror = vec3(0.0);
if (vStyle.y > 0.5) {
  float seed = vStyle.x, kind = vStyle.y, ground = vStyle.z;
  float u = vFacade.x, v = vFacade.y, len = vFacade.z, bw = vGrid.x, gh = vGrid.y, fh = vGrid.z, floors = vGrid.w;
  vec2 aa = max(vec2(fwidth(u), fwidth(v)), 0.001) * 1.2;
  vec3 wall = diffuseColor.rgb, trim = mix(wall, vec3(1.0, 0.955, 0.87), 0.62), stone = vec3(0.70, 0.62, 0.47);
  if (kind > 3.5) trim = vec3(0.78, 0.67, 0.46);
  float col = floor(u / bw), fx = (fract(u / bw) - 0.5) * bw;
  float glass = 0.0, frame = 0.0, light = 0.0, dark = 0.0;
  vec2 g = vec2(0.0);              // position inside the opening, from its top edge down
  if (kind > 1.5 && kind < 2.5) {  // courtyard side: plain rows of windows
    float fy = v < gh ? v : mod(v - gh, fh);
    glass = rect(vec2(fx, fy - 1.9), vec2(0.55, 0.85), aa);
    light = rect(vec2(fx, fy - 1.9), vec2(0.67, 0.97), aa);
    g = vec2(fx / 0.55, 2.75 - fy);
  } else if (v < gh) {
    wall = kind > 3.5 ? wall : mix(wall, stone, 0.25);
    if (ground < 0.5) {
      // Stone blocks with barred windows.
      float row = floor(v / 0.46), q = u / 0.85 + mod(row, 2.0) * 0.5;
      float joint = max(1.0 - smoothstep(0.02, 0.03 + aa.y, abs(fract(v / 0.46 + 0.5) - 0.5) * 0.46), 1.0 - smoothstep(0.02, 0.03 + aa.x, abs(fract(q + 0.5) - 0.5) * 0.85));
      wall = stone * (0.9 + 0.2 * fhash(vec3(floor(q), row, seed)));
      wall *= 1.0 - 0.3 * joint / (1.0 + aa.y * 12.0);
      float w = min(bw * 0.3, 0.62);
      glass = rect(vec2(fx, v - 2.3), vec2(w, 1.05), aa);
      light = rect(vec2(fx, v - 2.42), vec2(w + 0.1, 1.33), aa);
      float bars = 1.0 - smoothstep(0.02, 0.03 + aa.x, abs(fract(fx / 0.125) - 0.5) * 0.125);
      wall = mix(wall, stone * 1.1, light);
      light = 0.0;
      g = vec2(fx / w, 3.35 - v);
      dark = glass * mix(bars, 0.35, clamp(aa.x * 14.0, 0.0, 1.0));
    } else if (ground < 1.5) {
      // An arcade of tall round-topped windows in rusticated plaster.
      float joint = 1.0 - smoothstep(0.015, 0.03 + aa.y, abs(fract(v / 0.44 + 0.5) - 0.5) * 0.44);
      if (kind < 3.5) wall *= 1.0 - 0.18 * joint / (1.0 + aa.y * 12.0);
      float w = kind > 3.5 ? 0.8 : min(bw * 0.36, 1.08), top = gh - 0.76 - w;
      vec2 q = vec2(fx, v - top);
      glass = arched(q, w, top - 0.32, aa);
      float ring = arched(q, w + 0.3, 0.1, aa) * step(0.0, q.y);
      wall = mix(wall, kind > 3.5 ? trim : wall * 1.05, ring);
      wall = mix(wall, vec3(0.50, 0.42, 0.29) * 1.05, step(v, 0.82));
      g = vec2(fx / w, top + sqrt(max(w * w - fx * fx, 0.0)) - v);
      frame = within(q.y, 0.05, aa.y) * glass;
    } else {
      // Shopfronts with coloured boards.
      float w = bw * 0.37;
      glass = rect(vec2(fx, v - 2.02), vec2(w, 1.47), aa);
      g = vec2(fx / w, 3.5 - v);
      float pick = floor(fhash(vec3(seed, floor(col / 3.0), 4.0)) * 4.0);
      vec3 board = pick < 1.0 ? vec3(0.03, 0.19, 0.14) : pick < 2.0 ? vec3(0.39, 0.05, 0.03) : pick < 3.0 ? vec3(0.02, 0.07, 0.19) : vec3(0.57, 0.25, 0.02);
      float sign = rect(vec2(fx, v - 3.18), vec2(w, 0.3), aa);
      wall = mix(wall, board, sign);
      glass *= 1.0 - sign;
    }
    if (ground > 0.5) wall *= 1.0;
    float band = smoothstep(gh - 0.34 - aa.y, gh - 0.34, v);
    wall = mix(wall, trim, band);
    glass *= 1.0 - band;
    shade *= 1.0 - 0.25 * smoothstep(gh - 0.75, gh - 0.34, v) * (1.0 - band);
    wall *= 0.9 + 0.1 * smoothstep(0.0, 1.2, v);
  } else if (v < gh + fh * floors) {
    float fl = floor((v - gh) / fh), fy = v - gh - fl * fh;
    bool palace = kind > 2.5 && kind < 3.5;
    if (kind > 3.5) {
      float spring = min(2.6, fh - 0.75);
      vec2 q = vec2(abs(fx) - 0.46, fy - spring);
      glass = arched(q, 0.36, spring - 0.85, aa);
      light = max(rect(vec2(fx, fy - (spring + 0.75) * 0.5), vec2(0.97, (spring - 0.75) * 0.5), aa), arched(q, 0.49, 0.1, aa));
      g = vec2(q.x / 0.36, q.y < 0.0 ? 0.36 - q.y : 0.2);
      float bricks = step(0.86, fract(v / 0.09));
      wall *= 1.0 - 0.12 * bricks * clamp(1.3 - aa.y * 14.0, 0.0, 1.0);
    } else {
      bool arch = palace || (seed > 0.55 && fl > floors - 1.5);
      float w = min(palace ? 0.85 : 0.62, bw * 0.24);
      float top = min(0.85 + (fl < 0.5 ? 2.1 : 1.9) + (palace ? 0.5 : 0.0) - (arch ? w * 0.7 : 0.0), fh - 0.35 - (arch ? w : 0.0));
      vec2 q = vec2(fx, fy - top);
      glass = arch ? arched(q, w, top - 0.85, aa) : rect(vec2(fx, fy - (top + 0.85) * 0.5), vec2(w, (top - 0.85) * 0.5), aa);
      light = arch ? arched(q, w + 0.15, top - 0.85, aa) : rect(vec2(fx, fy - (top + 0.99) * 0.5), vec2(w + 0.15, (top - 0.71) * 0.5), aa);
      light = max(light, rect(vec2(fx, fy - 0.77), vec2(w + 0.24, 0.08), aa));
      if (!arch) light = max(light, rect(vec2(fx, fy - top - 0.24), vec2(w + 0.3, 0.08), aa));
      if (!arch && fl < 0.5) light = max(light, step(abs(fx) / (w + 0.3) + (fy - top - 0.3) / 0.36, 1.0) * step(top + 0.3, fy));
      // Shade cast by the sill and the hood.
      shade *= 1.0 - 0.22 * rect(vec2(fx, fy - 0.58), vec2(w + 0.2, 0.12), aa) * (1.0 - light);
      g = vec2(fx / w, top + (arch ? sqrt(max(w * w - fx * fx, 0.0)) : 0.0) - fy);
      float transom = top - (top - 0.85) * 0.28;
      frame = max(within(fx, 0.04, aa.x), within(fy - transom, 0.04, aa.y)) * glass;
    }
    if (fl > 0.5) light = max(light, within(fy - 0.02, 0.07, aa.y));
  }
  // Openings: a pale frame at the edge, a shaded head, and the sky in the glass.
  float edge = 1.0 - smoothstep(0.86, 0.9, abs(g.x));
  frame = max(frame, glass * (1.0 - edge));
  vec3 base = mix(wall, trim, light);
  float room = fhash(vec3(seed * 13.0, col, floor(v / 3.4)));
  vec3 pane = mix(vec3(0.028, 0.072, 0.125), vec3(0.05, 0.12, 0.19), room);
  if (room < 0.24) pane = mix(pane, vec3(0.6, 0.55, 0.44), step(g.y, 0.5 + room * 5.0));
  base = mix(base, pane, glass);
  base = mix(base, vec3(0.90, 0.86, 0.76), frame);
  base = mix(base, vec3(0.016, 0.02, 0.025), dark);
  shade *= 1.0 - 0.5 * glass * (1.0 - smoothstep(0.0, 0.3, g.y));
  lit = glass * (1.0 - frame) * (1.0 - dark) * step(0.5, fract(room * 5.0));
  vec3 view = normalize(vPos - cameraPosition), refl = reflect(view, vNor);
  float fres = 0.1 + 0.55 * pow(1.0 - abs(dot(view, vNor)), 3.0);
  mirror = mix(uSkyLow, uSkyTop, smoothstep(0.0, 0.8, refl.y)) * fres * glass * (1.0 - frame) * (1.0 - dark);
  diffuseColor.rgb = base * (0.965 + 0.06 * fnoise(vec2(u, v) * 0.7)) * shade;
} else if (vStyle.y < -1.5) {
  // Roof tiles, in rows up the slope.
  float along = dot(vPos, normalize(vec3(-vNor.z, 0.0, vNor.x) + 1e-5));
  vec2 q = vec2(along / 0.26, vPos.y / 0.2);
  q.x += mod(floor(q.y), 2.0) * 0.5;
  float d = clamp(1.3 - length(fwidth(vPos)) * 5.0, 0.0, 1.0) * step(vNor.y, 0.97);
  diffuseColor.rgb *= mix(0.95, 0.82 + 0.24 * fhash(vec3(floor(q), 1.0)) + 0.12 * fract(q.y), d);
}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance += mirror + vec3(1.0, 0.72, 0.38) * lit * uNight * 0.6;`);
  };
  mat.customProgramCacheKey = () => 'facade-v2';
  return mat;
}
