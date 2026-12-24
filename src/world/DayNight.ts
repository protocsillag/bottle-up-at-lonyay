import * as THREE from 'three';
import { hourOf } from '../state/time';
import { cityUniforms } from './style/palette';

// Sun, moon, sky and fog from the game clock. A full day lasts 15 real minutes.
// Sunrise ~06:00, sunset ~19:00; night is dark blue, never black. Outdoors gets the warm,
// high-contrast light of the stylised city; shops, courtyards and the MOHU machines keep
// the softer light they were designed in.

export interface Lighting {
  /** 0 = full day, 1 = full night. */
  night: number;
  /** 0 = day, 1 = lamps fully on (switches on at dusk, before full night). */
  lamps: number;
}

const DAY_SKY = new THREE.Color(0x9fc3e0);
const DUSK_SKY = new THREE.Color(0xe7a27c);
const NIGHT_SKY = new THREE.Color(0x0c1730);
const DAY_SUN = new THREE.Color(0xfff1d6);
const DUSK_SUN = new THREE.Color(0xffa36b);
const MOON = new THREE.Color(0x8fa6d6);
const SUNRISE = 6, SUNSET = 19;

const c = (hex: string) => new THREE.Color(hex);
const OUT = {
  sunDay: c('#ffe6bd'), sunLow: c('#ff9d5c'),
  topDay: c('#2f76cf'), lowDay: c('#bfe0fb'),
  topDusk: c('#4a5fa8'), lowDusk: c('#ffb27d'),
  topNight: c('#050d26'), lowNight: c('#16264a'),
  hemiDay: c('#cfe2ff'), hemiNight: c('#8c9fd0'), hemiDusk: c('#d9bcd0'),
  groundDay: c('#c9b18c'), groundNight: c('#4a4a58'),
};

function smooth(a: number, b: number, x: number) {
  const t = THREE.MathUtils.clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Outdoor exposure. Indoors it is set to −1, which means "leave the colours alone": switching
 *  the tone mapping itself would make every material build a new shader at the door. */
export const EXPOSURE = 0.92;
THREE.ShaderChunk.tonemapping_pars_fragment = THREE.ShaderChunk.tonemapping_pars_fragment
  .replace(/(vec3 NeutralToneMapping\( vec3 color \) \{)/, '$1\n\tif ( toneMappingExposure < 0.0 ) return color;');

/** What NeutralToneMapping makes of a colour. Fog is mixed in after tone mapping, so it needs
 *  this to meet the sky without a line at the horizon. */
function neutralTone(c: THREE.Color, exposure: number) {
  c.multiplyScalar(exposure);
  const low = Math.min(c.r, c.g, c.b), off = low < 0.08 ? low - 6.25 * low * low : 0.04;
  c.setRGB(c.r - off, c.g - off, c.b - off);
  const peak = Math.max(c.r, c.g, c.b);
  if (peak < 0.76) return;
  const top = 1 - 0.0576 / (peak - 0.52);
  c.multiplyScalar(top / peak).lerp(new THREE.Color(top, top, top), 1 - 1 / (0.15 * (peak - top) + 1));
}

export class DayNight {
  readonly offset = new THREE.Vector3();
  private sky = new THREE.Color();

  /** Set while the player is inside a building or shop. */
  indoors = false;

  constructor(private scene: THREE.Scene, private hemi: THREE.HemisphereLight, private sun: THREE.DirectionalLight, private renderer: THREE.WebGLRenderer) {}

  update(minute: number): Lighting {
    const h = hourOf(minute);
    // Daylight 0..1 with soft twilight either side of sunrise and sunset.
    const day = smooth(SUNRISE - 0.6, SUNRISE + 0.9, h) * (1 - smooth(SUNSET - 0.9, SUNSET + 0.6, h));
    const night = 1 - day;
    // Dusk/dawn glow peaks around sunrise and sunset.
    const glow = Math.max(Math.exp(-(((h - SUNSET) / 0.9) ** 2)), Math.exp(-(((h - SUNRISE) / 0.8) ** 2)));

    // Sun path: rises in the east (+x), south at noon (+z), sets in the west.
    const t = (h - SUNRISE) / (SUNSET - SUNRISE);
    if (day > 0.02) {
      const az = Math.PI * THREE.MathUtils.clamp(t, -0.1, 1.1);
      const el = Math.max(0.12, Math.sin(Math.PI * THREE.MathUtils.clamp(t, 0, 1)) * 1.0);
      this.offset.set(Math.cos(az) * 200, Math.sin(el) * 200 + 20, Math.sin(az) * 120 + 40);
      this.sun.color.copy(DAY_SUN).lerp(DUSK_SUN, glow * 0.8);
      this.sun.intensity = 2.3 * day;
    } else {
      // Moonlight from the south-west.
      this.offset.set(-120, 180, 90);
      this.sun.color.copy(MOON);
      this.sun.intensity = 0;
    }
    if (night > 0.5) {
      this.offset.set(-120, 180, 90);
      this.sun.color.copy(MOON);
      this.sun.intensity = 0.45 * night;
    }

    cityUniforms.uSun.value.copy(this.offset).normalize();
    this.renderer.toneMappingExposure = this.indoors ? -1 : EXPOSURE;
    if (!this.indoors) this.outdoors(night, glow);
    else this.inside(night, glow);
    document.body.style.background = `#${this.sky.getHexString()}`;

    const lamps = 1 - smooth(SUNRISE + 0.2, SUNRISE + 1, h) * (1 - smooth(SUNSET - 1.2, SUNSET - 0.3, h));
    cityUniforms.uNight.value = lamps;
    return { night, lamps };
  }

  private outdoors(night: number, glow: number) {
    const { uSkyTop, uSkyLow } = cityUniforms, dusk = glow * 0.8;
    uSkyTop.value.copy(OUT.topDay).lerp(OUT.topNight, night).lerp(OUT.topDusk, dusk * 0.6);
    uSkyLow.value.copy(OUT.lowDay).lerp(OUT.lowNight, night).lerp(OUT.lowDusk, dusk);
    this.scene.background = null; // the sky dome draws it
    const fog = this.scene.fog as THREE.Fog;
    this.sky.copy(uSkyLow.value);
    neutralTone(fog.color.copy(this.sky), EXPOSURE);
    fog.near = 110 - 50 * night;
    fog.far = 900 - night * 250;
    if (night <= 0.5) {
      this.sun.color.copy(OUT.sunDay).lerp(OUT.sunLow, dusk);
      this.sun.intensity = 4.2 * (1 - night);
    } else this.sun.intensity = 0.9 * night;
    this.hemi.color.copy(OUT.hemiDay).lerp(OUT.hemiNight, night).lerp(OUT.hemiDusk, dusk * 0.6);
    this.hemi.groundColor.copy(OUT.groundDay).lerp(OUT.groundNight, night);
    this.hemi.intensity = 2.15 - 0.35 * night;
    this.scene.environmentIntensity = 1 - 0.8 * night;
  }

  private inside(night: number, glow: number) {
    this.scene.background = this.sky;
    this.sky.copy(DAY_SKY).lerp(NIGHT_SKY, night).lerp(DUSK_SKY, glow * 0.55);
    this.scene.fog!.color.copy(this.sky);
    Object.assign(this.scene.fog!, { near: 250, far: 1300 - night * 700 });
    this.scene.environmentIntensity = 0.5 - 0.3 * night;
    this.hemi.intensity = 1.6 - 1.05 * night;
    this.hemi.color.setHex(0xdcecff).lerp(new THREE.Color(0x6f86c0), night);
    this.hemi.groundColor.setHex(0x8a8172).lerp(new THREE.Color(0x2a2620), night);
  }
}
