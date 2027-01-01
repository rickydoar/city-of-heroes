"""Procedural mutations grafted onto scanned creatures: horns, spines, fungal shelves and crystal shards.
Their surface comes from a scanned texture packed into a strip below the body atlas."""
import glob, math
import numpy as np
from PIL import Image
from scipy.spatial import cKDTree
import rig as R

A = '/tmp/assets/a'
T = '/cursor/stores/bc-4669fdc2-89d7-4c92-9815-32b38520fe02/internal/assets/textures'
STRIP = 0.75

def scan(name):
    g = lambda *pats: next((f for p in pats for f in sorted(glob.glob(p))), None)
    return (g(f'{T}/{name}/albedo.jpg', f'{A}/{name}/*/*_diff_*', f'{A}/{name}/*/*_Color.*'),
            g(f'{T}/{name}/normal.jpg', f'{A}/{name}/*/*_nor_gl_*', f'{A}/{name}/*/*_NormalGL.*'))

def frame(d):
    d = d / np.linalg.norm(d); a = np.array([0, 1, 0.]) if abs(d[1]) < 0.9 else np.array([1, 0, 0.])
    u = np.cross(d, a); u /= np.linalg.norm(u); return d, u, np.cross(d, u)

def tube(pts, rad, sides=10, rng=None, rough=0.08, flat=1.0, cap=False):
    """Lofted tube along pts. Returns P, N, U, I."""
    pts = np.asarray(pts, float); n = len(pts); P, U, I = [], [], []
    uoff = rng.random() * 0.7; _, u, _ = frame(pts[1] - pts[0]); ph = rng.random(3) * 6
    for i in range(n):
        d = pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]; d /= np.linalg.norm(d)
        u = u - d * (u @ d); u /= np.linalg.norm(u); v = np.cross(d, u)
        for j in range(sides + 1):
            a = 2 * math.pi * j / sides
            k = 1 + rough * (math.sin(a * 3 + ph[0] + i * 0.7) + 0.6 * math.sin(a * 5 + ph[1] - i * 1.3)) + rough * 0.5 * math.sin(i * 2.1 + ph[2])
            P.append(pts[i] + (u * math.cos(a) * flat + v * math.sin(a)) * rad[i] * k); U.append((uoff + 0.25 * j / sides, 0.97 - 0.94 * i / (n - 1)))
    for i in range(n - 1):
        for j in range(sides):
            a = i * (sides + 1) + j; b = a + sides + 1; I += [a, a + 1, b, a + 1, b + 1, b]
    P = np.array(P); I = np.array(I).reshape(-1, 3)
    N = np.zeros_like(P); fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]])
    for k in range(3): np.add.at(N, I[:, k], fn)
    N = N.reshape(n, sides + 1, 3); s = N[:, 0] + N[:, -1]; N[:, 0] = s; N[:, -1] = s; N = N.reshape(-1, 3)
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
    return P, N, np.array(U), I.ravel()

def horn(base, d, length, r, bend, rng, lo=False):
    d, u, v = frame(np.asarray(d, float)); n = 5 if lo else 10; t = np.linspace(0, 1, n)
    pts = np.asarray(base) - d * r + d * length * t[:, None] + np.asarray(bend) * length * (t ** 2)[:, None]
    rad = r * (1 - t) ** 0.8 + r * 0.03; rad[0] *= 1.25
    return tube(pts, rad, 5 if lo else 10, rng)

def shelf(base, d, r, rng, lo=False):
    """Bracket fungus: a flattened, wavy half disc."""
    d = np.asarray(d, float); d = d / np.linalg.norm(d)
    up = np.array([0, 1, 0.]); side = np.cross(d, up); side /= max(np.linalg.norm(side), 1e-6); fwd = np.cross(up, side)
    nr, na = (4, 7) if lo else (8, 16); ph = rng.random() * 6; uoff = rng.random() * 0.7
    prof = [(0.0, 0.6), (0.3, 0.58), (0.55, 0.5), (0.75, 0.4), (0.92, 0.25), (1.0, 0.08), (0.93, -0.05), (0.6, -0.15), (0.0, -0.4)]
    if lo: prof = prof[::2] + [prof[-1]]
    P, U, I = [], [], []
    for i, (rr, h) in enumerate(prof):
        for j in range(na + 1):
            a = -1.9 + 3.8 * j / na; w = 1 + 0.12 * math.sin(a * 4 + ph) + 0.05 * math.sin(a * 9 + ph * 2)
            q = np.asarray(base) - fwd * r * 0.25 + (fwd * math.cos(a) + side * math.sin(a) * 1.25) * rr * r * w + up * (h + 0.06 * math.sin(a * 5 + ph) * rr) * r
            P.append(q); U.append((uoff + 0.25 * j / na, 0.95 - 0.9 * i / (len(prof) - 1)))
    for i in range(len(prof) - 1):
        for j in range(na):
            a = i * (na + 1) + j; b = a + na + 1; I += [a, a + 1, b, a + 1, b + 1, b]
    P = np.array(P); I = np.array(I).reshape(-1, 3); N = np.zeros_like(P)
    fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]])
    for k in range(3): np.add.at(N, I[:, k], fn)
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
    return P, N, np.array(U), I.ravel()

def shard(base, d, length, r, rng, lo=False):
    """Faceted crystal prism with split normals."""
    d, u, v = frame(np.asarray(d, float)); base = np.asarray(base) - d * r
    k = 6; ang = np.arange(k) * 2 * math.pi / k + rng.random(); rr = r * (0.8 + 0.4 * rng.random(k))
    ring = lambda h, s: [base + d * h + (u * math.cos(a) + v * math.sin(a)) * q * s for a, q in zip(ang, rr)]
    A0, A1 = ring(0, 1), ring(length * 0.7, 0.85); tip = base + d * length + u * r * 0.2
    P, N, U = [], [], []; uo = rng.random() * 0.7
    def tri(a, b, c, ua, ub, uc):
        n = np.cross(b - a, c - a); n /= np.linalg.norm(n); P.extend([a, b, c]); N.extend([n] * 3); U.extend([ua, ub, uc])
    for i in range(k):
        j = (i + 1) % k; s0, s1 = uo + i * 0.04, uo + (i + 1) * 0.04
        tri(A0[i], A0[j], A1[i], (s0, .95), (s1, .95), (s0, .35)); tri(A0[j], A1[j], A1[i], (s1, .95), (s1, .35), (s0, .35)); tri(A1[i], A1[j], tip, (s0, .35), (s1, .35), (s0, .05))
    P = np.array(P); return P, np.array(N), np.array(U), np.arange(len(P))

class Graft:
    """Collects growths anchored on the high LOD and appends them to both LODs."""
    def __init__(s, seed=3): s.rng = np.random.default_rng(seed); s.items = []; s.seed = seed
    def anchor(s, d, near, direction=None):
        """Surface point nearest `near`, or the outermost point along `direction` from `near`."""
        P = d['P']; near = np.asarray(near, float)
        if direction is None: i = cKDTree(P).query(near)[1]
        else:
            dv = np.asarray(direction, float); dv /= np.linalg.norm(dv); rel = P - near; t = rel @ dv
            off = np.linalg.norm(rel - t[:, None] * dv, axis=1); ok = np.nonzero((off < 0.05) & (t > -0.1) & (t < 0.8))[0]
            i = ok[np.argmax(t[ok])] if len(ok) else cKDTree(P).query(near)[1]
        return P[i].astype(float), d['N'][i].astype(float)
    def add(s, fn, base, *a): s.items.append((fn, np.asarray(base, float), a))
    def apply(s, d, si, sw, lo):
        rng = np.random.default_rng(s.seed); tree = cKDTree(d['P'])
        Ps, Ns, Us, Is, SI, SW, AT, EX = [d['P']], [d['N']], [d['U'] * [1, STRIP]], [d['I'].ravel()], [si], [sw], [d['AT']], [d['EX']]
        off = len(d['P'])
        for k, (fn, base, a) in enumerate(s.items):
            P, N, U, I = fn(base, *a, np.random.default_rng(s.seed * 100 + k), lo)
            j = tree.query(base)[1]; m = len(P)
            Ps.append(P); Ns.append(N); Us.append(np.stack([U[:, 0], STRIP + 0.01 + U[:, 1] * (1 - STRIP - 0.02)], 1)); Is.append(I + off); off += m
            SI.append(np.tile(si[j], (m, 1))); SW.append(np.tile(sw[j], (m, 1)))
            AT.append(np.stack([0.55 + 0.45 * (1 - U[:, 1]), np.full(m, 0.5)], 1)); EX.append(np.zeros(m))
        c = np.concatenate
        d.update(P=c(Ps).astype(np.float32), N=c(Ns).astype(np.float32), U=c(Us), I=c(Is).astype(np.int32), AT=c(AT), EX=c(EX))
        return d, c(SI), c(SW)

def with_strip(g, tex, tint=(1, 1, 1), grad=((1, 1, 1), (1, 1, 1)), gain=1.0, sat=1.0, rough=0.5):
    """Texture writer that keeps the graded body in the top of the atlas and a growth scan below it."""
    def w(name, kind, size):
        R.textures(name, kind, g, size)
        ca, cn = scan(tex); S = 2048; top = int(S * STRIP); h = S - top
        def strip(path, dflt):
            im = Image.open(path).convert('RGB').resize((h, h), Image.LANCZOS) if path else Image.new('RGB', (h, h), dflt)
            return np.tile(np.asarray(im).astype(np.float32) / 255, (1, 4, 1))
        a = strip(ca, (128, 128, 128)); l = a.mean(-1, keepdims=True); a = (l + (a - l) * sat) * gain * np.array(tint)
        t = np.linspace(0, 1, h)[:, None, None]; a = a * (np.array(grad[1]) * (1 - t) + np.array(grad[0]) * t)
        n = strip(cn, (128, 128, 255)); m = np.ones((h, S, 3)); m[..., 1] = np.clip(rough + (l[..., 0] - l.mean()) * 0.8, 0.05, 1)
        for suf, st, out in [('a', a, size), ('n', n, 1024), ('m', m, 512)]:
            f = f'{R.OUT}/{kind}_{suf}.webp'; body = Image.open(f).convert('RGB').resize((S, top), Image.LANCZOS)
            full = Image.new('RGB', (S, S)); full.paste(body, (0, 0)); full.paste(Image.fromarray((np.clip(st, 0, 1) * 255).astype(np.uint8)), (0, top))
            full.resize((out, out), Image.LANCZOS).save(f, quality=86)
    w.custom = True; return w

def bulge(d, c, r, amt):
    """Pushes vertices outward around c (asymmetric muscle or tumor growth)."""
    c = np.asarray(c, float); rel = d['P'] - c; q = np.linalg.norm(rel, axis=1) / r
    f = np.clip(1 - q, 0, 1) ** 2; d['P'] = (d['P'] + rel * (f * amt)[:, None]).astype(np.float32)
