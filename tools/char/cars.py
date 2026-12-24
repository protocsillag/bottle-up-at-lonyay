# Bakes the parked and moving cars to public/models/cars.bin: two bodies (hatchback, estate),
# each in a detailed and a light version. Run: cd tools/char; OPENBLAS_NUM_THREADS=1 python3 cars.py
#
# Format: magic BUAC, u32 header length, JSON {scale, parts: {name: [{v, nv, i, ni} detailed, light]}},
# then vertices (i16 x3 position, i16 pad, i8 x3 normal, i8 pad, u8 x3 sqrt colour, u8 surface)
# and u16 indices. Surfaces are the numbers in src/world/style/mesher.ts. The nose points to -z.
import gzip, json, os, struct
from concurrent.futures import ProcessPoolExecutor
from sdf import *
from scipy.interpolate import PchipInterpolator as PC
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../public/models/cars.bin')
PAINT, GLASS, SOFT, IRON, GLOSS = 10, 3, 9, 4, 12
Z = [-2.13, -2.05, -1.85, -1.40, -1.02, -.55, -.20, .30, .85, 1.35, 1.72, 1.95, 2.08, 2.13]
BODIES = {
    'hatch': dict(top=[.55, .68, .80, .915, .965, 1.235, 1.405, 1.465, 1.45, 1.375, 1.20, .98, .86, .60],
                  side=[(-.86, .945), (-.40, 1.225), (-.10, 1.345), (.30, 1.385), (.86, 1.365), (1.28, 1.28), (1.46, 1.10), (1.44, 1.005), (.4, .965)],
                  rear=1.42, pillars=(.27, 1.02)),
    'estate': dict(top=[.55, .68, .80, .915, .965, 1.235, 1.405, 1.475, 1.485, 1.465, 1.43, 1.33, .98, .62],
                   side=[(-.86, .945), (-.40, 1.225), (-.10, 1.345), (.30, 1.39), (1.0, 1.39), (1.62, 1.35), (1.83, 1.13), (1.80, 1.01), (.4, .965)],
                   rear=1.80, pillars=(.27, 1.14)),
}

def body(cfg):
    top = PC(Z, cfg['top']); bot = PC([-2.13, -2.0, -1.6, 1.6, 2.0, 2.13], [.30, .21, .19, .19, .25, .34])
    belt = lambda z: np.interp(z, [-1.1, 0, 1.6], [.90, .93, .98])
    def width(z, y):
        plan = .885 * (1 - np.clip((np.abs(z) - 1.25) / .92, 0, 1) ** 2.6 * .17); low = 1 - .05 * np.clip((.45 - y) / .3, 0, 1) ** 1.5
        t = np.clip((y - belt(z)) / .52, 0, 1); crease = .012 * np.exp(-((y - .74) / .035) ** 2) - .010 * np.exp(-((y - .60) / .10) ** 2)
        return plan * low * (1 - .30 * t ** 1.15) + crease
    def shell(q):
        z, y, x = q[:, 2], q[:, 1], np.abs(q[:, 0]); zz = np.clip(z, -2.13, 2.13); d = (y - top(zz)) / np.sqrt(1 + np.clip(top(zz, 1), -3, 3) ** 2)
        d = smax(d + .05 * (x / .8) ** 2.4 * (y > .6), bot(zz) - y, .05); d = smax(d, np.abs(z) - 2.13 + .16 * (x / .9) ** 2.6, .10)
        return smax(d, (x - width(z, y)) * .97, .11)
    arch = lambda q, r: np.minimum(np.hypot(q[:, 2] + 1.30, q[:, 1] - .325), np.hypot(q[:, 2] - 1.28, q[:, 1] - .325)) - r
    return lambda q: smax(shell(q), -(np.maximum(arch(q, .352), .60 - np.abs(q[:, 0]))), .018)

def split(v, n, t, f, near):
    """Cuts the triangles for which near(centre, normal) holds exactly along f = 0, so that painted borders are clean."""
    d = f(v); s = d > 0; k = s[t].sum(1); hit = (k > 0) & (k < 3) & near(v[t].mean(1), n[t].mean(1)); keep = t[~hit]; m = t[hit]
    if not len(m): return v, n, t
    sm = s[m]; lone = np.where(sm.sum(1) == 1, sm.argmax(1), (~sm).argmax(1)); r = np.arange(len(m)); A = m[r, lone]; B = m[r, (lone + 1) % 3]; C = m[r, (lone + 2) % 3]
    def cut(i, j): w = (d[i] / (d[i] - d[j]))[:, None]; return v[i] * (1 - w) + v[j] * w, n[i] * (1 - w) + n[j] * w
    e = np.concatenate([np.stack([A, B], 1), np.stack([A, C], 1)]); u, ix = np.unique(np.sort(e, 1), axis=0, return_inverse=True); ix = ix.reshape(-1)
    p, q = cut(u[:, 0], u[:, 1]); o = len(v); i1 = o + ix[:len(m)]; i2 = o + ix[len(m):]; nn = np.concatenate([n, q])
    return np.concatenate([v, p]).astype(F), (nn / ln(nn)[:, None]).astype(F), np.concatenate([keep, np.stack([A, i1, i2], 1), np.stack([i1, B, C], 1), np.stack([i1, C, i2], 1)])

def paint(cfg, v, n, t, fine):
    X = lambda p: np.abs(p[:, 0]); Y = lambda p: p[:, 1]; Zc = lambda p: p[:, 2]; SW = cfg['side']; p1, p2 = cfg['pillars']; rz = cfg['rear']
    side = lambda p: poly(Zc(p), Y(p), SW)
    P1 = lambda p: np.abs(Zc(p) - p1 - .05 * (Y(p) - .9)) - .028; P2 = lambda p: np.abs(Zc(p) - p2 - .12 * (Y(p) - 1.)) - .020
    WX = lambda p: X(p) - (.79 - .34 * (Y(p) - .95)); RX = lambda p: X(p) - (.70 - .25 * (Y(p) - 1.)); HL = lambda p: np.abs(Y(p) - .665 - .10 * (X(p) - .6)) - .055; TL = lambda p: np.abs(Y(p) - .86) - .115
    lines = [lambda p, z=z: np.abs(Zc(p) - z - .05 * (Y(p) - .5)) - .007 for z in (-.93, .18, p2)]
    flanks = lambda c, m: (np.abs(m[:, 0]) > .3) & (Y(c) > .85) & (np.abs(Zc(c)) < 1.95); front = lambda c, m: (Zc(c) > -1.15) & (Zc(c) < -.1) & (Y(c) > .9) & (np.abs(m[:, 0]) < .5); back = lambda c, m: (Zc(c) > rz - .15) & (Y(c) > .95) & (np.abs(m[:, 0]) < .5)
    nose = lambda c, m: (Zc(c) < -1.65) & (Y(c) < .85) & (Y(c) > .25); tail = lambda c, m: (Zc(c) > 1.7) & (Y(c) < 1.05) & (Y(c) > .65); door = lambda c, m: (np.abs(m[:, 0]) > .5) & (Y(c) > .3) & (Y(c) < .96)
    cuts = [(side, flanks), (WX, front), (lambda p: Y(p) - .985, front), (lambda p: Zc(p) + .20, front), (RX, back), (lambda p: Y(p) - 1.02, back), (lambda p: Y(p) - 1.325, back), (lambda p: Zc(p) - rz, back), (HL, nose), (lambda p: X(p) - .47, nose), (TL, tail), (lambda p: X(p) - .60, tail)]
    if fine: cuts += [(lambda p: Y(p) - .285, lambda c, m: Y(c) < .4), (lambda p: np.abs(Y(p) - .40) - .09, nose), (lambda p: X(p) - .505, nose), (lambda p: side(p) - .02, flanks), (P1, flanks), (P2, flanks)] + [(f, door) for f in lines]
    for f, near in cuts: v, n, t = split(v, n, t, f, near)
    c = v[t].mean(1); m = n[t].mean(1); x, y, z = np.abs(c[:, 0]), c[:, 1], c[:, 2]; flank = np.abs(m[:, 0]) > .40; no = np.zeros(len(t), bool)
    glass = (side(c) < 0) & flank & (WX(c) > -.05)
    if fine: glass &= (P1(c) > 0) & (P2(c) > 0)
    seal = (side(c) < .02) & flank & ~glass & (WX(c) > -.03) if fine else no
    glass |= ((z > -1.05) & (z < -.20) & (y > .985) & (WX(c) < 0) & (m[:, 2] < 0)) | ((z > rz) & (y > 1.02) & (y < 1.325) & (RX(c) < 0) & (m[:, 2] > .1))
    grille = (z < -1.7) & (np.abs(y - .40) < .09) & (x < .505); trim = (y < .285) | seal | grille
    gaps = flank & (y > .32) & (y < .95) & np.any([f(c) < 0 for f in lines], 0) if fine else no
    lab = np.zeros(len(t), int); lab[trim | gaps] = 2; lab[glass] = 1; lab[(z < -1.70) & (HL(c) < 0) & (x > .47)] = 3; lab[(z > 1.74) & (TL(c) < 0) & (x > .60) & (m[:, 2] > -.2)] = 4
    for k, (col, s) in enumerate(((V(1, 1, 1), PAINT), (hexc('#16242e'), GLASS), (hexc('#141516'), SOFT), (hexc('#eef3f5'), GLOSS), (hexc('#b0121a'), GLOSS))):
        if (lab == k).any(): u, i = np.unique(t[lab == k], return_inverse=True); yield v[u], n[u], i.reshape(-1, 3), col, s

def wheel():
    def tyre(p): R = np.hypot(p[:, 1], p[:, 2]); return smax(smax(R - .322, np.abs(p[:, 0]) - .098, .03), .215 - R, .01)
    def rim(p):
        R = np.hypot(p[:, 1], p[:, 2]); a = np.arctan2(p[:, 1], p[:, 2]); ring = np.maximum(np.abs(R - .205) - .014, np.abs(p[:, 0] - .02) - .075); k = np.abs(((a / (2 * np.pi) * 5) % 1) - .5) * 2 * np.pi / 5 * R
        spokes = smax(smax(k - .030, R - .205, .008), np.abs(p[:, 0] - (.062 + .03 * R / .2)) - .012, .01); return smin(np.minimum(ring, spokes), smax(R - .045, np.abs(p[:, 0] - .065) - .016, .008), .015)
    lo, hi = V(-.13, -.34, -.34), V(.13, .34, .34); T = mesh(tyre, lo, hi, .011, tris=[420, 60]); R = mesh(rim, lo, hi, .008, tris=[520, 0]); D = mesh(lambda p: np.maximum(np.hypot(p[:, 1], p[:, 2]) - .21, np.abs(p[:, 0]) - .012), lo, hi, .011, tris=[60, 24])
    return [[(*T[0], hexc('#141414'), SOFT), (*R[0], hexc('#c3c8cc'), IRON), (*D[0], hexc('#1c1c1d'), SOFT)], [(*T[1], hexc('#141414'), SOFT), (*D[1], hexc('#8e9397'), IRON)]]

def details():
    m = lambda p: np.stack([np.abs(p[:, 0]), p[:, 1], p[:, 2]], -1)
    mirror = mesh(lambda p: ell(m(p), (.965, 1.0, -.70), (.095, .065, .055)), V(-1.1, .88, -.8), V(1.1, 1.1, -.6), .012, tris=[200, 40])
    handle = mesh(lambda p: np.minimum(*[rbox(m(p), (.872, .80, z), (.014, .012, .085), .01) for z in (.02, .92)]), V(-.92, .75, -.15), V(.92, .86, 1.1), .008, tris=[120, 1])
    def plate(z, y, s): return V((-.26, y - .055, z), (.26, y - .055, z), (.26, y + .055, z), (-.26, y + .055, z)), np.repeat(V(0, 0, s)[None], 4, 0), np.array([[0, 1, 2], [0, 2, 3]] if s > 0 else [[0, 2, 1], [0, 3, 2]])
    plates = [plate(-2.137, .52, -1), plate(2.132, .72, 1)]
    r = [[(*mirror[k], V(1, 1, 1), PAINT)] + [(*p, hexc('#e9ebea'), GLOSS) for p in plates] for k in (0, 1)]; r[0].append((*handle[0], hexc('#1a1b1c'), SOFT)); return r

def bake(name):
    cfg = BODIES[name]; f = body(cfg); lo, hi = V(-.98, .12, -2.2), V(.98, 1.55, 2.2); hulls = [*mesh(f, lo, hi, .018, tris=[2800]), *mesh(f, lo, hi, .05, tris=[380])]; W, D = wheel(), details(); out = []
    for lod in (0, 1):
        parts = list(paint(cfg, *hulls[lod], lod == 0)) + D[lod]
        for v, n, t, c, s in W[lod]:
            for sx in (1, -1):
                for z in (-1.30, 1.28): k = V(sx, 1, sx); parts.append((v * k + V(sx * .775, .325, z), n * k, t, c, s))
        R = []; I = []; b = 0
        for v, n, t, c, s in parts:
            r = np.zeros(len(v), np.dtype([('p', '<i2', 4), ('n', 'i1', 4), ('c', 'u1', 3), ('s', 'u1')])); r['p'][:, :3] = np.round(v * 8000); r['n'][:, :3] = np.round(n * 127); r['c'] = np.round(np.sqrt(np.clip(c, 0, 1)) * 255); r['s'] = s
            R.append(r); I.append(np.asarray(t, np.uint32).reshape(-1) + b); b += len(v)
        assert b < 65536; I = np.concatenate(I).astype('<u2'); out.append((np.concatenate(R).tobytes(), I.tobytes(), b, len(I)))
    return name, out

if __name__ == '__main__':
    blob = b''; head = {}
    with ProcessPoolExecutor(2) as ex:
        for name, lods in ex.map(bake, BODIES):
            head[name] = []; print(name, [x[3] // 3 for x in lods], 'triangles')
            for v, i, nv, ni in lods: i += b'\0' * (-len(i) % 4); head[name].append(dict(v=len(blob), nv=nv, i=len(blob) + len(v), ni=ni)); blob += v + i
    j = json.dumps(dict(scale=8000, parts=head), separators=(',', ':')).encode(); j += b' ' * (-len(j) % 4); d = b'BUAC' + struct.pack('<I', len(j)) + j + blob
    open(OUT, 'wb').write(d); print(len(d) // 1024, 'KB, gzipped', len(gzip.compress(d)) // 1024, 'KB')
