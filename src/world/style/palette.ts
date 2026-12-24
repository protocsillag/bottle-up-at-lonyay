import * as THREE from 'three';

// Shared look of the stylised city: colours, and the uniforms every city shader reads.

/** Set once per frame by DayNight. */
export const cityUniforms = {
  /** 0 = day, 1 = lamps and windows lit. */
  uNight: { value: 0 },
  /** Direction toward the sun or moon. */
  uSun: { value: new THREE.Vector3(0.4, 0.8, 0.3) },
  /** Sky colours, for the dome and for reflections in far-away windows. */
  uSkyTop: { value: new THREE.Color() },
  uSkyLow: { value: new THREE.Color() },
};

const c = (hex: string) => new THREE.Color(hex);

export const PALETTE = {
  frame: c('#f4efe2'),
  glass: [c('#2f4c63'), c('#3f6079'), c('#5d7f94')],
  curtain: c('#e8dfca'),
  iron: c('#23282c'),
  gutter: c('#6b7378'),
  stone: [c('#d9cdb4'), c('#cfc1a6'), c('#e2d8c3')],
  plinth: c('#b9aa92'),
  wood: c('#7a3f1e'),
  roof: [c('#b5523a'), c('#a6573f'), c('#6f7680'), c('#9c4b38')],
  chimney: c('#c27a5a'),
  shopfront: [c('#2f7a68'), c('#a8402f'), c('#284a78'), c('#c78a2a')],
  cream: c('#fffaf0'),
};

/** Turns a building's plaster colour from the map into the cleaner, sunnier version of it. */
export function sunnyWall(color: THREE.Color) {
  const hsl = { h: 0, s: 0, l: 0 };
  color.getHSL(hsl);
  return new THREE.Color().setHSL(hsl.h, Math.min(0.62, hsl.s * 1.12 + 0.03), Math.min(0.78, hsl.l * 1.03));
}

export const trimFor = (wall: THREE.Color) => wall.clone().lerp(PALETTE.cream, 0.62);
