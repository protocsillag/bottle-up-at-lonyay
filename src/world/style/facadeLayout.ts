import * as THREE from 'three';
import type { Building, CityData, Vec2 } from '../cityData';
import { pointInPolygon } from '../collision';
import type { BuildingIndex } from '../placement';
import { PALETTE, sunnyWall } from './palette';

// Works out how every street wall is divided: ground floor, storeys, bays and openings.
// The far-away shader facade and the detailed one built near the player both read this, so
// windows stay in place when one replaces the other.

/** Facade kinds: 0 plain, 1 tenement, 2 courtyard, 3 palace, 4 brick school. */
export type Kind = 0 | 1 | 2 | 3 | 4;
/** Ground floor: stone blocks with barred windows, an arcade, or shopfronts. */
export type GroundFloor = 'stone' | 'arch' | 'shop';
export const GROUND_FLOORS: GroundFloor[] = ['stone', 'arch', 'shop'];

export interface Style { seed: number; kind: Kind; wall: THREE.Color; ground: GroundFloor; groundColor: THREE.Color; roof: THREE.Color }

/** Part of the ground floor hidden behind a gate or shopfront. */
export interface Blocked { u0: number; u1: number }

export interface Wall {
  b: Building;
  style: Style;
  a: Vec2;
  /** Along the wall, and outward. */
  ux: number; uz: number; nx: number; nz: number;
  len: number;
  h: number;
  /** A firewall shared with a neighbour: no windows. `open` is where it rises above that neighbour. */
  party: boolean;
  /** How far mouldings run on past each end, per metre of projection, to meet around the corner. */
  mitre0: number; mitre1: number;
  groundH: number;
  floors: number;
  floorH: number;
  bays: number;
  bayW: number;
  blocked: Blocked[];
}

export interface Opening { x: number; z: number; r: number }

const CORNICE = 1.0;

/** Outward unit normal of ring edge i. */
function normal(ring: Vec2[], i: number, hole: boolean): Vec2 {
  const a = ring[i], c = ring[(i + 1) % ring.length], len = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
  const nx = (c[1] - a[1]) / len, nz = -(c[0] - a[0]) / len;
  const inside = pointInPolygon((a[0] + c[0]) / 2 + nx * 0.05, (a[1] + c[1]) / 2 + nz * 0.05, ring);
  return inside !== hole ? [-nx, -nz] : [nx, nz];
}

/** Tangent of half the outside angle between two edges, 0 for a straight run. */
function mitre(ax: number, az: number, bx: number, bz: number, n: Vec2) {
  // a, b: directions of the previous and next edge; n: outward normal of the previous edge.
  const dot = ax * bx + az * bz, convex = bx * n[0] + bz * n[1] < 0;
  const half = Math.acos(THREE.MathUtils.clamp(dot, -1, 1)) / 2;
  return THREE.MathUtils.clamp(Math.tan(Math.min(half, 1.2)) * (convex ? 1 : -1), -1.5, 1.5);
}

export function layoutRing(b: Building, ring: Vec2[], hole: boolean, style: Style, index: BuildingIndex, openings: Opening[]): Wall[] {
  const n = ring.length;
  const dirs = ring.map((a, i) => { const c = ring[(i + 1) % n], l = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1; return [(c[0] - a[0]) / l, (c[1] - a[1]) / l, l] as const; });
  const normals = ring.map((_, i) => normal(ring, i, hole));
  const party = ring.map((a, i) => {
    if (hole || dirs[i][2] < 0.6) return false;
    return [0.2, 0.5, 0.8].every((t) => {
      const o = index.at(a[0] + dirs[i][0] * dirs[i][2] * t + normals[i][0] * 0.9, a[1] + dirs[i][1] * dirs[i][2] * t + normals[i][1] * 0.9);
      return !!o && o !== b;
    });
  });
  return ring.map((a, i) => {
    const [ux, uz, len] = dirs[i], [nx, nz] = normals[i], prev = (i + n - 1) % n, next = (i + 1) % n;
    const { seed, kind } = style;
    const palace = kind === 3;
    const slot = kind === 2 ? 3 : palace ? 3.9 + seed * 0.6 : kind === 4 ? 3.3 : style.ground === 'stone' ? 2.6 + seed * 1.2 : 2.9 + seed * 0.7;
    const groundH = kind === 0 ? b.h : kind === 2 ? 3.6 : Math.min(4.7, b.h * 0.62);
    const upper = b.h - groundH - CORNICE;
    const floors = kind === 0 ? 0 : Math.max(1, Math.floor((upper + 0.4) / (palace ? 4.3 : 3.5)));
    const bays = Math.max(1, Math.round(len / slot));
    const w: Wall = {
      b, style, a, ux, uz, nx, nz, len, h: b.h, party: party[i],
      mitre0: party[prev] ? 0 : mitre(dirs[prev][0], dirs[prev][1], ux, uz, normals[prev]),
      mitre1: party[next] ? 0 : mitre(ux, uz, dirs[next][0], dirs[next][1], normals[i]),
      groundH, floors, floorH: floors ? upper / floors : 0,
      bays: len < 1.8 ? 0 : bays, bayW: len / bays, blocked: [],
    };
    if (!hole) for (const o of openings) {
      const u = (o.x - a[0]) * ux + (o.z - a[1]) * uz, d = (o.x - a[0]) * nx + (o.z - a[1]) * nz;
      if (d > -0.6 && d < 1.8 && u > -o.r && u < len + o.r) w.blocked.push({ u0: u - o.r, u1: u + o.r });
    }
    return w;
  });
}

export const isBlocked = (w: Wall, u0: number, u1: number) => w.blocked.some((b) => u1 > b.u0 && u0 < b.u1);

/** Half width of a ground-floor opening. */
export const groundHalf = (w: Wall) =>
  w.style.kind === 4 ? 0.8 : w.style.ground === 'stone' ? Math.min(w.bayW * 0.3, 0.62) : w.style.ground === 'arch' ? Math.min(w.bayW * 0.36, 1.08) : w.bayW * 0.37;

export const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0) / 4294967295;
};

// Eclectic Pest plaster colours: cream, ochre, grey, brick red, salmon, pale green, pale yellow.
const PLASTER = [0xe6d9bd, 0xe2bf7c, 0xe3c58d, 0xc9c6be, 0xc07058, 0xe0a68a, 0xb8c9a6, 0xeadc9a, 0xe0dcd2, 0xaebfc9, 0xd6a26e, 0xdcc8a8];

export interface LookOptions {
  /** Plaster colour overrides per building id (street palettes from Alex's photos). */
  colors?: Map<string, number>;
  /** Red-brick buildings with cream bands. */
  brick?: Set<string>;
  /** Buildings drawn as palaces (big arched windows). */
  palace?: Set<string>;
  /** Fixed ground floor per building id. */
  ground?: Map<string, GroundFloor>;
}

export function buildingStyle(b: CityData['buildings'][number], opts: LookOptions): Style {
  const seed = hash(b.id), name = b.name ?? '';
  let color = opts.colors?.get(b.id) ?? PLASTER[Math.floor(seed * PLASTER.length)];
  let kind: Kind = 1;
  if (/palota|Múzeum|Egyetem|Corvinus|Sóház|Bánffy|Wenckheim|Almássy|Pálffy|Zichy|Hadik|Károlyi/i.test(name)) { kind = 3; color = [0xe8dcc0, 0xd8c8a8, 0xe3d3b0][Math.floor(seed * 3)]; }
  if (/templom|plébánia|kápolna/i.test(name)) { kind = 3; color = 0xe0d6c0; }
  if (/Corvinus Egyetem$/.test(name)) color = 0xd7c9a8;
  // Hand-picked looks from the M11 photo passes win over the name rules.
  if (opts.brick?.has(b.id)) { kind = 4; color = opts.colors?.get(b.id) ?? 0xb2553c; }
  if (opts.palace?.has(b.id)) kind = 3;
  if (b.h < 7) kind = 0; // kiosks, sheds, garages
  const base = new THREE.Color(color);
  // Slight per-building variation so neighbours never match exactly.
  base.offsetHSL(0, (seed - 0.5) * 0.05, (hash(b.id + 'l') - 0.5) * 0.06);
  const wall = kind === 4 ? base : sunnyWall(base);
  const ground = opts.ground?.get(b.id) ?? (kind === 3 || kind === 4 ? 'arch' : b.h < 9.5 || seed < 0.42 ? 'stone' : seed < 0.72 ? 'arch' : 'shop');
  const groundColor = kind === 4 ? wall : wall.clone().lerp(PALETTE.stone[0], 0.25);
  return { seed, kind, wall, ground, groundColor, roof: PALETTE.roof[Math.floor(hash(b.id + 'r') * PALETTE.roof.length)] };
}
