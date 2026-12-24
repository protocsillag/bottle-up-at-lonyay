import * as THREE from 'three';
import { cityUniforms } from './palette';

// The sky dome (blue gradient, soft clouds, sun glow, stars at night) and the reflection
// map baked from it for shiny surfaces.

// Ambient light comes from the hemisphere light for every material, so the baked sky only
// adds reflections. Without this, glossy materials would get their sky light twice.
THREE.ShaderChunk.lights_fragment_maps = THREE.ShaderChunk.lights_fragment_maps
  .replace('iblIrradiance += getIBLIrradiance( geometryNormal );', '');

const vertexShader = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww;
}`;

const fragmentShader = /* glsl */`
varying vec3 vDir;
uniform vec3 uSun, uSkyTop, uSkyLow;
uniform float uNight, uTime;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y);
}
float fbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < 5; i++) { s += a * noise(p); p = p * 2.03 + vec2(17.0, 9.0); a *= 0.5; }
  return s;
}
void main() {
  vec3 v = normalize(vDir), s = normalize(uSun);
  float y = max(v.y, 0.0);
  float day = 1.0 - uNight;
  vec3 col = mix(uSkyLow, uSkyTop, pow(y, 0.55));
  float g = max(dot(v, s), 0.0);
  col += vec3(1.0, 0.82, 0.55) * (pow(g, 350.0) * 5.0 + pow(g, 12.0) * 0.2) * day;
  col += vec3(0.75, 0.82, 1.0) * smoothstep(0.9993, 0.9996, g) * uNight;
  if (y > 0.02) {
    vec2 p = v.xz / (y + 0.16) * 1.35 + vec2(3.1, 1.7) + uTime * 0.004;
    float q = fbm(p);
    float cover = smoothstep(0.47, 0.6, q) * smoothstep(0.0, 0.14, v.y);
    float lit = smoothstep(-0.1, 0.16, q - fbm(p + s.xz * 0.22) + 0.03);
    vec3 dayCloud = mix(mix(uSkyLow, uSkyTop, 0.25) * 0.95, vec3(1.08, 1.05, 1.0) * mix(vec3(1.0), uSkyLow, 0.18), lit);
    vec3 cloud = mix(dayCloud, uSkyLow * 1.7, uNight);
    float star = step(0.9965, hash(floor(v.xz / (y + 0.4) * 190.0))) * uNight * smoothstep(0.1, 0.4, y);
    col += star * 0.7 * (1.0 - cover);
    col = mix(col, cloud, cover * mix(0.95, 0.6, uNight));
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Sky {
  readonly dome: THREE.Mesh;
  private time = { value: 0 };

  constructor() {
    const { uNight, uSun, uSkyTop, uSkyLow } = cityUniforms;
    this.dome = new THREE.Mesh(
      new THREE.SphereGeometry(100, 32, 20),
      new THREE.ShaderMaterial({ side: THREE.BackSide, depthWrite: false, fog: false, uniforms: { uNight, uSun, uSkyTop, uSkyLow, uTime: this.time }, vertexShader, fragmentShader }),
    );
    this.dome.name = 'sky';
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -10;
    // Centred on whichever camera draws it.
    this.dome.onBeforeRender = (_r, _s, camera) => {
      this.dome.matrixWorld.makeTranslation(camera.position.x, camera.position.y, camera.position.z);
      this.dome.modelViewMatrix.multiplyMatrices(camera.matrixWorldInverse, this.dome.matrixWorld);
    };
  }

  update(dt: number) { this.time.value += dt; }

  /** Reflections of the sky as it is now (street and house colours below the horizon). */
  bakeReflections(renderer: THREE.WebGLRenderer) {
    const scene = new THREE.Scene();
    const copy = this.dome.clone();
    copy.onBeforeRender = () => {};
    copy.frustumCulled = false;
    scene.add(copy);
    // A pale band of "houses across the street" gives glass something to reflect.
    const band = new THREE.Mesh(new THREE.CylinderGeometry(60, 60, 34, 24, 1, true).translate(0, 4, 0), new THREE.MeshBasicMaterial({ color: 0x9c8d76, side: THREE.BackSide }));
    const floor = new THREE.Mesh(new THREE.CircleGeometry(60, 24).rotateX(-Math.PI / 2).translate(0, -12, 0), new THREE.MeshBasicMaterial({ color: 0x77736c }));
    scene.add(band, floor);
    const pm = new THREE.PMREMGenerator(renderer);
    const tone = renderer.toneMapping;
    renderer.toneMapping = THREE.NoToneMapping;
    const target = pm.fromScene(scene, 0.01, 0.1, 500);
    renderer.toneMapping = tone;
    pm.dispose();
    return target.texture;
  }
}
