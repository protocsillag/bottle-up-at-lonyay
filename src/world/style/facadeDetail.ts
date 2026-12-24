import * as THREE from 'three';
import type { Vec2 } from '../cityData';
import { PALETTE, trimFor } from './palette';
import { groundHalf, isBlocked, type Wall } from './facadeLayout';
import { WallPen, type Mesher, type Surface } from './mesher';

// Builds one street wall in full: window reveals, frames, sills, pediments, stone courses,
// balconies and cornices. Generators, so FacadeStream can spread the work over frames.

/** An opening: u centre, w half width, y1 = top (or the springing line of an arch). */
interface Op { u: number; w: number; y0: number; y1: number; arch: boolean }

const random = (seed: number) => { let s = Math.floor(seed * 2147483000) + 1; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; };
type Rnd = () => number;

/** Wall around one opening, with the depth of the opening darkening inward. */
function cell(p: WallPen, a: number, b: number, y0: number, y1: number, o: Op | null, s: Surface, c: THREE.Color, depth = 0.24) {
  if (!o) { p.face(a, b, y0, y1, 0, s, c); return; }
  const { u, w } = o, dark = [0.95, 0.95, 0.6, 0.6];
  p.face(a, u - w, y0, y1, 0, s, c);
  p.face(u + w, b, y0, y1, 0, s, c);
  p.face(u - w, u + w, y0, o.y0, 0, s, c);
  for (const k of [-1, 1]) p.poly([[u + k * w, o.y0, 0], [u + k * w, o.y1, 0], [u + k * w, o.y1, -depth], [u + k * w, o.y0, -depth]], [-k, 0, 0], s, c, dark);
  p.poly([[u - w, o.y0, 0], [u + w, o.y0, 0], [u + w, o.y0, -depth], [u - w, o.y0, -depth]], [0, 1, 0], s, c, dark);
  if (!o.arch) {
    p.face(u - w, u + w, o.y1, y1, 0, s, c);
    p.poly([[u - w, o.y1, 0], [u + w, o.y1, 0], [u + w, o.y1, -depth], [u - w, o.y1, -depth]], [0, -1, 0], s, c, [0.8, 0.8, 0.5, 0.5]);
    return;
  }
  const n = 14;
  for (let i = 0; i < n; i++) {
    const A = (Math.PI * i) / n, B = (Math.PI * (i + 1)) / n, M = (A + B) / 2;
    const ax = u + Math.cos(A) * w, ay = o.y1 + Math.sin(A) * w, bx = u + Math.cos(B) * w, by = o.y1 + Math.sin(B) * w;
    p.poly([[ax, ay, 0], [ax, y1, 0], [bx, y1, 0], [bx, by, 0]], [0, 0, 1], s, c);
    p.poly([[ax, ay, 0], [bx, by, 0], [bx, by, -depth], [ax, ay, -depth]], [-Math.cos(M), -Math.sin(M), 0], s, c, [0.85, 0.85, 0.5, 0.5]);
  }
}

/** Casement window set back in its opening, some with a blind or curtains. */
function windowUnit(p: WallPen, o: Op, tall: boolean, rnd: Rnd) {
  const d = -0.17, f = 0.055, { u, w, y0, y1 } = o, white = PALETTE.frame;
  const glass = PALETTE.glass[Math.floor(rnd() * 3)], blind = rnd(), curtain = rnd();
  p.poly([[u - w, y0, d - 0.03], [u + w, y0, d - 0.03], [u + w, y1, d - 0.03], [u - w, y1, d - 0.03]], [0, 0, 1], 'glass', glass, [1.5, 1.5, 0.8, 0.8]);
  if (o.arch) {
    const n = 12;
    for (let i = 0; i < n; i++) {
      const A = (Math.PI * i) / n, B = (Math.PI * (i + 1)) / n;
      p.poly([[u, y1, d - 0.03], [u + Math.cos(A) * w, y1 + Math.sin(A) * w, d - 0.03], [u + Math.cos(B) * w, y1 + Math.sin(B) * w, d - 0.03]], [0, 0, 1], 'glass', glass, [0.8, 0.7, 0.7]);
    }
    p.arc(u, y1, w - f, w, d - 0.03, d + 0.03, 0, Math.PI, 12, 'trim', white);
  }
  if (blind < 0.16) {
    const h = (y1 - y0) * (0.25 + 0.6 * rnd()), c = PALETTE.curtain.clone().multiplyScalar(0.8 + 0.2 * rnd());
    p.face(u - w + f, u + w - f, y1 - h, y1, d - 0.012, 'soft', c);
    for (let y = y1 - h; y < y1; y += 0.11) p.face(u - w + f, u + w - f, y, y + 0.018, d - 0.006, 'soft', c.clone().multiplyScalar(0.62));
  } else if (curtain < 0.45) {
    const c = PALETTE.curtain.clone().multiplyScalar(0.72);
    for (const s of [-1, 1]) p.poly([[u + s * w * 0.95, y0 + 0.05, d - 0.02], [u + s * w * 0.62, y0 + 0.05, d - 0.02], [u + s * w * 0.42, y1 - 0.05, d - 0.02], [u + s * w * 0.95, y1 - 0.05, d - 0.02]], [0, 0, 1], 'soft', c);
  }
  const bar = (a: number, b: number, c: number, e: number, t = 0.035) => p.bar(a, b, c, e, d - 0.03, d + t, 'trim', white, e - c > b - a);
  bar(u - w, u - w + f, y0, y1);
  bar(u + w - f, u + w, y0, y1);
  bar(u - w, u + w, y0, y0 + f * 1.3);
  bar(u - w, u + w, y1 - f, y1);
  bar(u - f * 0.7, u + f * 0.7, y0, y1, 0.045);
  if (tall) { const t = y1 - (y1 - y0) * 0.28; bar(u - w, u + w, t - f * 0.7, t + f * 0.7, 0.05); }
}

/** Wrought-iron balcony rail on three sides. */
function rail(p: WallPen, a: number, b: number, y: number, h: number, d0: number, d1: number) {
  const c = PALETTE.iron, n = Math.round((b - a) / 0.12), m = Math.round((d1 - d0) / 0.13);
  for (let i = 0; i <= n; i++) {
    const u = a + ((b - a) * i) / n;
    p.face(u - 0.01, u + 0.01, y, y + h, d1, 'iron', c);
    p.poly([[u, y, d1 - 0.012], [u, y, d1 + 0.012], [u, y + h, d1 + 0.012], [u, y + h, d1 - 0.012]], [1, 0, 0], 'iron', c);
    if (i % 2) p.box(u - 0.035, u + 0.035, y + h * 0.42, y + h * 0.42 + 0.08, d1 - 0.008, d1 + 0.01, 'iron', c);
  }
  for (const u of [a, b]) for (let i = 0; i < m; i++) { const d = d0 + ((d1 - d0) * i) / m; p.box(u - 0.01, u + 0.01, y, y + h, d - 0.01, d + 0.01, 'iron', c); }
  for (const [y0, y1, t] of [[y + h, y + h + 0.045, 0.026], [y + 0.07, y + 0.095, 0.013]]) {
    p.box(a - t, b + t, y0, y1, d1 - t, d1 + t, 'iron', c);
    for (const u of [a, b]) p.box(u - t, u + t, y0, y1, d0, d1, 'iron', c);
  }
}

function stoneBlock(p: WallPen, u0: number, u1: number, y0: number, y1: number, d: number, b: number, s: Surface, c: THREE.Color) {
  p.face(u0 + b, u1 - b, y0 + b, y1 - b, d, s, c);
  p.poly([[u0, y0, 0], [u0 + b, y0 + b, d], [u0 + b, y1 - b, d], [u0, y1, 0]], [-d, 0, b], s, c);
  p.poly([[u1, y0, 0], [u1 - b, y0 + b, d], [u1 - b, y1 - b, d], [u1, y1, 0]], [d, 0, b], s, c);
  p.poly([[u0, y1, 0], [u0 + b, y1 - b, d], [u1 - b, y1 - b, d], [u1, y1, 0]], [0, d, b], s, c);
  p.poly([[u0, y0, 0], [u0 + b, y0 + b, d], [u1 - b, y0 + b, d], [u1, y0, 0]], [0, -d, b], s, c);
}

/** Courses of bevelled stones, cut around the openings. */
function courses(p: WallPen, a: number, b: number, y0: number, y1: number, ops: Op[], row: number, block: number, out: number, s: Surface, color: () => THREE.Color, bevel: number, rnd: Rnd) {
  const rows = Math.max(1, Math.round((y1 - y0) / row)), h = (y1 - y0) / rows;
  for (let r = 0; r < rows; r++) {
    const ya = y0 + r * h, yb = ya + h, cuts: Vec2[] = [];
    for (const o of ops) {
      if (yb <= o.y0 + 0.01) continue;
      let w = 0;
      if (ya < o.y1 - 0.01) w = o.w;
      else if (o.arch && ya < o.y1 + o.w + 0.3) w = Math.sqrt(Math.max(0, (o.w + 0.34) ** 2 - (ya - o.y1) ** 2));
      if (w > 0) cuts.push([o.u - w, o.u + w]);
    }
    cuts.sort((q, t) => q[0] - t[0]);
    let x = a;
    const spans: Vec2[] = [];
    for (const [q, t] of cuts) { if (q > x) spans.push([x, Math.min(q, b)]); x = Math.max(x, t); }
    if (x < b) spans.push([x, b]);
    for (const [q, t] of spans) {
      const L = t - q;
      if (L < 0.06) continue;
      const n = Math.max(1, Math.round(L / block)), shift = r % 2 ? 0.25 : -0.25;
      for (let i = 0; i < n; i++) {
        const e0 = i ? q + (L * (i + shift)) / n : q, e1 = i < n - 1 ? q + (L * (i + 1 + shift)) / n : t;
        const d1 = s === 'stone' ? out * (0.75 + 0.5 * rnd()) : out;
        // Sloping edges all the way down to the wall: no side faces needed.
        stoneBlock(p, e0 + 0.008, e1 - 0.008, ya + 0.008, yb - 0.008, d1, bevel, s, color());
      }
    }
  }
}

/** The flower box colours a balcony or sill gets. */
export interface FlowerSpot { x: number; y: number; z: number; ux: number; uz: number; nx: number; nz: number; half: number }

export function* buildWall(out: Mesher, w: Wall, flowers: FlowerSpot[]): Generator<void> {
  const p = new WallPen(out, w.a, w.ux, w.uz, w.nx, w.nz);
  const { seed, kind } = w.style, wall = w.style.wall, trim = trimFor(wall), L = w.len, h = w.h;
  const skin: Surface = kind === 4 ? 'brick' : 'plaster', cream = kind === 4 ? new THREE.Color('#e4d6b4') : trim;
  if (w.party) { p.face(0, L, 0, h, 0, skin, wall.clone().multiplyScalar(0.94)); return; }
  const rnd = random((seed * 7.31 + Math.abs(w.a[0] * 0.137 + w.a[1] * 0.071)) % 1);
  const { bays: n, bayW: bw, groundH: gh, floors: fl, floorH: fh } = w, type = w.style.ground, gc = w.style.groundColor, stone = PALETTE.stone;

  if (!n) p.face(0, L, 0, h, 0, skin, wall);
  // ---- ground floor
  const ops: Op[] = [];
  const half = groundHalf(w);
  for (let i = 0; i < n; i++) {
    const u = (i + 0.5) * bw;
    if (isBlocked(w, u - half - 0.1, u + half + 0.1)) { p.face(i * bw, (i + 1) * bw, 0, gh, 0, skin, gc); continue; }
    const top = gh - 0.34;
    const o: Op = type === 'stone' ? { u, w: half, y0: 1.25, y1: Math.min(3.35, top - 0.5), arch: false }
      : type === 'arch' ? { u, w: half, y0: 0.32, y1: top - half - 0.42, arch: true }
        : { u, w: half, y0: 0.55, y1: Math.min(3.5, top - 0.2), arch: false };
    ops.push(o);
    cell(p, i * bw, (i + 1) * bw, 0, gh, o, skin, gc, 0.3);
    windowUnit(p, o, type !== 'stone', rnd);
    if (type === 'stone') {
      const c = PALETTE.iron;
      for (let x = u - half + 0.06; x < u + half; x += 0.125) p.bar(x - 0.011, x + 0.011, o.y0, o.y1, -0.07, -0.045, 'iron', c);
      for (const y of [o.y0 + 0.3, (o.y0 + o.y1) / 2, o.y1 - 0.3]) p.bar(u - half, u + half, y - 0.02, y + 0.02, -0.075, -0.04, 'iron', c, false);
      p.box(u - half - 0.12, u + half + 0.12, o.y0 - 0.16, o.y0, 0, 0.17, 'stone', stone[2], 0.03);
      p.box(u - half - 0.1, u + half + 0.1, o.y1, o.y1 + 0.36, 0, 0.1, 'stone', stone[2], 0.03);
    } else if (type === 'arch') {
      p.arc(u, o.y1, half, half + 0.34, 0, 0.075, 0, Math.PI, 9, kind === 4 ? 'trim' : 'plaster', kind === 4 ? cream : gc.clone().multiplyScalar(1.03), 0.02);
      p.box(u - 0.14, u + 0.14, o.y1 + half - 0.05, Math.min(top, o.y1 + half + 0.42), 0, 0.15, 'trim', cream, 0.03);
    } else {
      const c = PALETTE.shopfront[Math.floor(seed * 40 + i / 3) % 4];
      p.box(u - half, u + half, o.y1 - 0.62, o.y1 - 0.02, -0.12, 0.05, 'soft', c, 0.02);
      p.box(u - half, u + half, o.y0 - 0.02, o.y0 + 0.22, -0.12, -0.02, 'soft', c, 0.02);
      // A striped awning over some of the shops.
      if ((i * 5 + Math.floor(seed * 60)) % 4 === 0) awning(p, u, half + 0.05, o.y1 - 0.55, c);
    }
    yield;
  }
  if (n) {
    const cut = ops.map((o) => (type === 'stone' ? { ...o, y0: o.y0 - 0.16, w: o.w + 0.12, y1: o.y1 + 0.36 } : o));
    for (const b of w.blocked) cut.push({ u: (b.u0 + b.u1) / 2, w: (b.u1 - b.u0) / 2, y0: 0, y1: gh, arch: false });
    const top = gh - 0.34;
    if (type === 'stone') courses(p, 0, L, 0, top, cut, 0.46, 0.85, 0.085, 'stone', () => stone[Math.floor(rnd() * 3)].clone().multiplyScalar(0.92 + 0.16 * rnd()), 0.035, rnd);
    else {
      if (kind !== 4) courses(p, 0, L, 0.85, top, cut, 0.44, 1.0, 0.05, 'plaster', () => gc.clone().multiplyScalar(0.97 + 0.06 * rnd()), 0.03, rnd);
      courses(p, 0, L, 0, 0.82, cut, 0.82, 1.5, 0.1, 'stone', () => PALETTE.plinth.clone().multiplyScalar(0.95 + 0.1 * rnd()), 0.02, rnd);
    }
    yield;
  }
  p.sweep(0, L, [[0, gh - 0.34], [0.07, gh - 0.32], [0.07, gh - 0.2], [0.16, gh - 0.1], [0.22, gh - 0.06], [0.22, gh], [0, gh + 0.06]], 'trim', cream, w.mitre0, w.mitre1);

  // ---- upper floors
  for (let f = 0; f < fl && n; f++) {
    const y0 = gh + f * fh, y1 = y0 + fh;
    for (let i = 0; i < n; i++) {
      if (kind === 4) pairedWindow(p, i * bw, bw, y0, y1, wall, cream, rnd);
      else upperBay(p, w, i, f, y0, y1, wall, trim, rnd, flowers);
      if (i % 2) yield;
    }
    if (f > 0) p.sweep(0, L, [[0, y0 - 0.06], [0.06, y0 - 0.03], [0.1, y0], [0.1, y0 + 0.06], [0, y0 + 0.09]], 'trim', cream, w.mitre0, w.mitre1);
  }
  const wallTop = gh + fl * fh;
  if (n) p.face(0, L, wallTop, h, 0, skin, wall);
  // Quoins at the corners of the building.
  if (L > 4) for (const [end, on] of [[0, w.mitre0 > 0.3], [1, w.mitre1 > 0.3]] as const) {
    if (!on) continue;
    for (let r = 0; r < Math.floor((h - gh - 1.1) / 0.5); r++) {
      const q = r % 2 ? 0.62 : 0.4, y = gh + 0.1 + r * 0.5;
      p.box(end ? L - q : 0, end ? L + 0.06 : q, y, y + 0.46, 0, 0.06, 'trim', cream, 0.025);
    }
  }
  yield;
  cornice(p, w, cream, true);
}

function awning(p: WallPen, u: number, half: number, y: number, c: THREE.Color) {
  const n = Math.max(4, Math.round((half * 2) / 0.3)), d = 1.0, drop = 0.55;
  for (let i = 0; i < n; i++) {
    const a = u - half + (2 * half * i) / n, b = u - half + (2 * half * (i + 1)) / n, col = i % 2 ? PALETTE.cream : c;
    p.poly([[a, y, 0.03], [b, y, 0.03], [b, y - drop, d], [a, y - drop, d]], [0, d, drop], 'soft', col);
    p.poly([[a, y, 0.02], [b, y, 0.02], [b, y - drop, d - 0.01], [a, y - drop, d - 0.01]], [0, -d, -drop], 'soft', col, [0.55, 0.55, 0.7, 0.7]);
    p.poly([[a, y - drop, d], [b, y - drop, d], [b, y - drop - 0.17, d], [(a + b) / 2, y - drop - 0.23, d], [a, y - drop - 0.17, d]], [0, 0, 1], 'soft', col);
  }
}

function upperBay(p: WallPen, wl: Wall, i: number, f: number, y0: number, y1: number, wall: THREE.Color, trim: THREE.Color, rnd: Rnd, flowers: FlowerSpot[]) {
  const { bayW: bw, bays: n } = wl, { seed, kind } = wl.style, palace = kind === 3;
  const u = (i + 0.5) * bw, arch = palace || (seed > 0.55 && f === wl.floors - 1), w = Math.min(palace ? 0.85 : 0.62, bw * 0.24), t = 0.15;
  const o: Op = { u, w, y0: y0 + 0.85, y1: Math.min(y0 + 0.85 + (f === 0 ? 2.1 : 1.9) + (palace ? 0.5 : 0) - (arch ? w * 0.7 : 0), y1 - 0.35 - (arch ? w : 0)), arch };
  const balcony = f === 0 && wl.floorH > 3 && (i * 7 + Math.floor(seed * 97)) % 5 === 0 && i > 0 && i < n - 1
    && !wl.blocked.some((b) => b.u1 - b.u0 > 5 && u + 1.6 > b.u0 && u - 1.6 < b.u1); // a shop's neon sign hangs there
  if (balcony) o.y0 = y0 + 0.12;
  cell(p, i * bw, (i + 1) * bw, y0, y1, o, 'plaster', wall);
  windowUnit(p, o, true, rnd);
  for (const s of [-1, 1]) p.box(u + s * (w + t / 2) - t / 2, u + s * (w + t / 2) + t / 2, o.y0 - 0.02, o.y1, 0, 0.065, 'trim', trim, 0.015);
  if (arch) {
    p.arc(u, o.y1, w, w + t, 0, 0.065, 0, Math.PI, 12, 'trim', trim);
    p.box(u - 0.09, u + 0.09, o.y1 + w - 0.02, o.y1 + w + 0.3, 0, 0.13, 'trim', trim, 0.02);
  } else p.box(u - w - t, u + w + t, o.y1, o.y1 + 0.16, 0, 0.07, 'trim', trim, 0.015);

  if (!balcony) {
    p.sweep(u - w - 0.24, u + w + 0.24, [[0, o.y0 - 0.16], [0.12, o.y0 - 0.1], [0.19, o.y0 - 0.08], [0.19, o.y0 - 0.02], [0, o.y0]], 'trim', trim);
    for (const s of [-1, 1]) p.box(u + s * (w + 0.04) - 0.07, u + s * (w + 0.04) + 0.07, o.y0 - 0.4, o.y0 - 0.12, 0, 0.11, 'trim', trim, 0.025);
    if (f < 2) p.box(u - w + 0.06, u + w - 0.06, o.y0 - 0.62, o.y0 - 0.22, 0, 0.025, 'plaster', wall.clone().lerp(trim, 0.35), 0.015);
    if (rnd() < 0.05) flower(p, wl, u, o.y0 + 0.14, 0.12, w * 0.9, flowers);
  }
  if (!arch && o.y1 + 0.16 < y1 - 0.5) hood(p, u, o.y1 + 0.16, w + 0.3, f, i, seed, trim);
  if (balcony) {
    const B = w + 0.62, yb = y0 + 0.02;
    p.box(u - B, u + B, yb - 0.16, yb + 0.06, 0, 0.95, 'trim', trim, 0.03);
    for (const s of [-1, 1]) {
      const c = u + s * (B - 0.2);
      p.sweep(c - 0.09, c + 0.09, [[0, yb - 0.72], [0.1, yb - 0.66], [0.2, yb - 0.4], [0.55, yb - 0.26], [0.8, yb - 0.16], [0, yb - 0.16]], 'trim', trim);
    }
    rail(p, u - B + 0.05, u + B - 0.05, yb + 0.06, 0.92, 0.04, 0.9);
    flower(p, wl, u, yb + 0.8, 0.98, B - 0.1, flowers);
  }
}

function flower(p: WallPen, w: Wall, u: number, y: number, d: number, half: number, flowers: FlowerSpot[]) {
  p.box(u - half, u + half, y - 0.2, y - 0.02, d - 0.1, d + 0.1, 'wood', PALETTE.wood, 0.01);
  const [x, , z] = p.world(u, y, d);
  flowers.push({ x, y, z, ux: w.ux, uz: w.uz, nx: w.nx, nz: w.nz, half });
}

/** The ledge, pediment or curved hood over a window. */
function hood(p: WallPen, u: number, y: number, W: number, f: number, i: number, seed: number, trim: THREE.Color) {
  if (f > 0) { p.sweep(u - W, u + W, [[0, y], [0.08, y + 0.03], [0.16, y + 0.07], [0.16, y + 0.12], [0, y + 0.14]], 'trim', trim); return; }
  p.sweep(u - W, u + W, [[0, y], [0.12, y + 0.04], [0.22, y + 0.08], [0.22, y + 0.14], [0, y + 0.16]], 'trim', trim);
  if ((i + Math.floor(seed * 9)) % 2 || seed < 0.3) {
    const H = 0.34, b = y + 0.15;
    p.poly([[u - W, b, 0.05], [u + W, b, 0.05], [u, b + H, 0.05]], [0, 0, 1], 'trim', trim.clone().multiplyScalar(0.9));
    for (const s of [-1, 1]) {
      const q: Vec2[] = [[u + s * W, b], [u, b + H], [u, b + H + 0.09], [u + s * (W + 0.02), b + 0.09]];
      p.poly(q.map(([a, c]) => [a, c, 0.22] as const), [0, 0, 1], 'trim', trim);
      p.poly([[...q[2], 0], [...q[3], 0], [...q[3], 0.22], [...q[2], 0.22]], [s * 0.4, 1, 0], 'trim', trim);
      p.poly([[...q[0], 0], [...q[1], 0], [...q[1], 0.22], [...q[0], 0.22]], [-s * 0.4, -1, 0], 'trim', trim, [0.6, 0.6, 1, 1]);
    }
  } else {
    const R = W * 1.2, a = Math.acos(W / (W * 1.25));
    p.arc(u, y + 0.15 - R + 0.36, R - 0.02, R + 0.08, 0, 0.22, a, Math.PI - a, 10, 'trim', trim);
  }
}

/** The school's paired round-arched windows in a cream surround. */
function pairedWindow(p: WallPen, a: number, bw: number, y0: number, y1: number, wall: THREE.Color, cream: THREE.Color, rnd: Rnd) {
  const m = a + bw / 2, w = 0.36, spring = Math.min(y0 + 2.6, y1 - 0.75);
  for (const s of [-1, 1]) {
    const o: Op = { u: m + s * 0.46, w, y0: y0 + 0.85, y1: spring, arch: true };
    cell(p, s < 0 ? a : m, s < 0 ? m : a + bw, y0, y1, o, 'brick', wall);
    windowUnit(p, o, false, rnd);
    p.arc(o.u, spring, w, w + 0.13, 0, 0.07, 0, Math.PI, 9, 'trim', cream, 0.02);
    p.box(m + s * 0.9 - 0.07, m + s * 0.9 + 0.07, o.y0 - 0.02, spring, 0, 0.07, 'trim', cream, 0.015);
  }
  p.box(m - 0.1, m + 0.1, y0 + 0.83, spring, -0.12, 0.09, 'trim', cream, 0.03);
  p.box(m - 0.14, m + 0.14, spring - 0.16, spring + 0.02, -0.1, 0.13, 'trim', cream, 0.02);
  p.sweep(m - 1.1, m + 1.1, [[0, y0 + 0.68], [0.12, y0 + 0.74], [0.17, y0 + 0.77], [0.17, y0 + 0.83], [0, y0 + 0.85]], 'trim', cream);
}

/** Eaves cornice and gutter, shared with the simple far-away houses (without the brackets). */
export function cornice(p: WallPen, w: Wall, trim: THREE.Color, brackets: boolean) {
  const e = w.h - 0.95, L = w.len;
  const profile: Vec2[] = brackets
    ? [[0, e], [0.06, e + 0.02], [0.06, e + 0.22], [0.14, e + 0.28], [0.14, e + 0.4], [0.5, e + 0.58], [0.56, e + 0.62], [0.56, e + 0.72], [0.66, e + 0.84], [0.66, e + 0.92], [0, e + 1]]
    : [[0, e], [0.14, e + 0.28], [0.56, e + 0.62], [0.66, e + 0.92], [0, e + 1]];
  p.sweep(0, L, profile, 'trim', trim, w.mitre0, w.mitre1);
  if (brackets) for (let x = 0.25; x < L - 0.1; x += 0.52) p.box(x - 0.08, x + 0.08, e + 0.3, e + 0.56, 0.1, 0.44, 'trim', trim);
  p.sweep(0, L, [[0.62, e + 0.92], [0.76, e + 0.94], [0.8, e + 1.06], [0.72, e + 1.07], [0.6, e + 1]], 'iron', PALETTE.gutter, w.mitre0, w.mitre1);
  if (brackets && L > 5) {
    const u = 0.34;
    for (let i = 0; i < 6; i++) {
      const A = (Math.PI * i) / 3, B = (Math.PI * (i + 1)) / 3, r = 0.055, d = 0.17;
      p.poly([[u + Math.cos(A) * r, 0.3, d + Math.sin(A) * r], [u + Math.cos(B) * r, 0.3, d + Math.sin(B) * r], [u + Math.cos(B) * r, e + 0.5, d + Math.sin(B) * r], [u + Math.cos(A) * r, e + 0.5, d + Math.sin(A) * r]], [Math.cos((A + B) / 2), 0, Math.sin((A + B) / 2)], 'iron', PALETTE.gutter);
    }
    for (let y = 1.6; y < w.h - 1; y += 2.4) p.box(u - 0.08, u + 0.08, y, y + 0.05, 0, 0.235, 'iron', PALETTE.gutter);
  }
}
