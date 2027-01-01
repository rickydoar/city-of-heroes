"""SDF creature sculptor. Author space: +Y up, +Z forward, +X the creature's left, feet on y=0, meters."""
import ctypes, os, sys, subprocess, math, time
import numpy as np
from PIL import Image
from scipy import ndimage, sparse
from scipy.spatial import cKDTree
from skimage import measure
import fast_simplification, xatlas
import rig as RIG

HERE = os.path.dirname(os.path.abspath(__file__))
TEX = os.path.join(HERE, '../tex')
WORK = '/tmp/monster-models'
SO = '/tmp/monster-models-core.so'
if not os.path.exists(SO) or os.path.getmtime(SO) < os.path.getmtime(HERE + '/core.cpp'):
    tmp = f'{SO}.{os.getpid()}'
    subprocess.check_call(['g++', '-O3', '-march=native', '-fopenmp', '-shared', '-fPIC', HERE + '/core.cpp', '-o', tmp]); os.replace(tmp, SO)
C = ctypes.CDLL(SO)

def f32(a): return np.ascontiguousarray(a, np.float32)
def i32(a): return np.ascontiguousarray(a, np.int32)
def ptr(a): return a.ctypes.data_as(ctypes.c_void_p)
def call(fn, *args):
    cv = [ptr(a) if isinstance(a, np.ndarray) else ctypes.c_float(a) if isinstance(a, float) else ctypes.c_int(a) for a in args]
    getattr(C, 'mo_' + fn)(*cv)

def V(*a): return np.array(a[0] if len(a) == 1 else a, float)
def unit(a): a = V(a); return a / max(np.linalg.norm(a), 1e-9)
def lerp(a, b, t): return V(a) * (1 - t) + V(b) * t
def mx(p, s=-1): p = V(p).copy(); p[..., 0] *= s; return p
def ss(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def col(h):
    """sRGB hex -> linear rgb"""
    c = np.array([(h >> 16) & 255, (h >> 8) & 255, h & 255], np.float32) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4).astype(np.float32)
def mix(a, b, t):
    t = np.asarray(t, np.float32)
    if t.ndim == 1: t = t[:, None]
    return a + (b - a) * t

def noise(P, f, oct=3, mode=0, seed=0.0):
    P = f32(P); o = np.empty(len(P), np.float32); call('noise', len(P), P, float(f), oct, mode, float(seed), o); return o

_tex = {}
def tex(name):
    if name not in _tex:
        # '<kind>/<name>' reads a texture private to one creature from kinds/<kind>_tex/
        f = os.path.join(HERE, 'kinds', name.replace('/', '_tex/')) if '/' in name else f'{TEX}/{name}'
        a = np.asarray(Image.open(f + '.jpg').convert('RGB'), np.float32) / 255
        a = np.where(a <= 0.04045, a / 12.92, ((a + 0.055) / 1.055) ** 2.4)
        h = np.asarray(Image.open(f + '_h.jpg').convert('L'), np.float32) / 255
        _tex[name] = f32(np.dstack([a, h]))
    return _tex[name]
def fetch(img, uv):
    uv = f32(uv); o = np.empty((len(uv), img.shape[2]), np.float32); call('fetch', img.shape[1], img.shape[0], img.shape[2], img, len(uv), uv, o); return o

def frame(ax, up=(0, 1, 0)):
    ax = unit(ax); up = V(up)
    if abs(ax @ unit(up)) > 0.97: up = V(0, 0, 1) if abs(ax[2]) < 0.9 else V(1, 0, 0)
    ay = unit(up - ax * (up @ ax)); return ax, ay, np.cross(ax, ay)

def spline(pts, n=12):
    P = np.asarray(pts, float); P = np.vstack([2 * P[0] - P[1], P, 2 * P[-1] - P[-2]]); out = []
    seg = len(P) - 3
    for i in range(n):
        u = i / (n - 1) * seg; k = min(int(u), seg - 1); t = u - k; a, b, c, d = P[k:k + 4]
        out.append(0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3))
    return np.array(out)

def vnormals(P, T):
    N = np.zeros_like(P); fn = np.cross(P[T[:, 1]] - P[T[:, 0]], P[T[:, 2]] - P[T[:, 0]])
    for k in range(3): np.add.at(N, T[:, k], fn)
    return N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)


class Sculpt:
    def __init__(s, lo, hi, h=0.008, seed=1):
        s.lo = f32(lo); s.h = float(h); s.dim = np.ceil((V(hi) - s.lo) / h).astype(int) + 1
        s.D = np.full(s.dim, 1.0, np.float32); s.M = np.zeros(s.dim, np.uint8); s.I = np.zeros(s.dim, np.uint16)
        s.Q = []; s.done = 0; s.B = None; s.mats = ['skin']; s.bones = ['hips']; s.bone = 'hips'; s.mat = 'skin'; s.k = 0.04
        s.grp = 0; s.parts = []; s.rng = np.random.default_rng(seed); s.opt = {}  # opt: per-creature knobs read by style shaders

    def mid(s, m):
        if m is None: return 255
        if m not in s.mats: s.mats.append(m)
        return s.mats.index(m)
    def bid(s, b):
        if b not in s.bones: s.bones.append(b)
        return s.bones.index(b)

    def _q(s, t, a, b, ra, rb, fr, sc, k=None, mat=0, op=0, bulge=0, thick=0, nz=0, nf=8, grp=0, taper=1.0, ramp=1.0, bone=None):
        q = np.zeros(32, np.float32); q[0] = t; q[1] = op; q[2] = s.k if k is None else k
        q[3] = s.mid(s.mat if mat == 0 and not isinstance(mat, str) else mat); q[4] = s.bid(bone or s.bone)
        q[5:8] = a; q[8:11] = b; q[11] = ra; q[12] = rb; q[13:22] = np.ravel(fr); q[22:25] = sc
        q[25:32] = bulge, thick, nz, nf, grp, taper, ramp; s.Q.append(q); return s

    # --- primitives. `up` orients the cross-section: sy scales along up, sz across.
    def cone(s, a, b, ra, rb=None, sy=1, sz=1, up=(0, 1, 0), **kw):
        a, b = V(a), V(b)
        if np.linalg.norm(b - a) < 1e-4: b = b + [0, 1e-3, 0]
        return s._q(0, a, b, ra, ra if rb is None else rb, frame(b - a, up), (1, sy, sz), **kw)
    def mus(s, a, b, r, ra=None, rb=None, taper=1.0, **kw):
        """Spindle-shaped muscle."""
        return s.cone(a, b, r * 0.35 if ra is None else ra, r * 0.3 if rb is None else rb, bulge=r * 0.68, taper=taper, **kw)
    def ell(s, c, r, ax=(1, 0, 0), up=(0, 1, 0), **kw):
        if np.isscalar(r): r = (r, r, r)
        return s._q(1, V(c), V(c), 0, 0, frame(ax, up), r, **kw)
    def box(s, c, r, rnd=0.01, ax=(1, 0, 0), up=(0, 1, 0), **kw):
        return s._q(2, V(c), V(c), rnd, 0, frame(ax, up), r, **kw)
    def tube(s, pts, rad, n=None, sy=1, sz=1, up=(0, 1, 0), bones=None, **kw):
        pts = np.asarray(pts, float); n = n or max(6, len(pts) * 4)
        P = spline(pts, n) if len(pts) > 2 else np.array([lerp(pts[0], pts[1], t) for t in np.linspace(0, 1, n)])
        rad = np.atleast_1d(rad).astype(float)
        if len(rad) == 1: rad = [rad[0], rad[0]]
        R = np.interp(np.linspace(0, 1, n), np.linspace(0, 1, len(rad)), rad)
        s.grp += 1; ax, ay, az = frame(P[-1] - P[0] if np.linalg.norm(P[-1] - P[0]) > 1e-3 else (0, 1, 0), up)
        for i in range(n - 1):
            d = unit(P[i + 1] - P[i]); ay = unit(ay - d * (ay @ d)); fr = (d, ay, np.cross(d, ay))
            b = bones[min(len(bones) - 1, int(i / (n - 1) * len(bones)))] if bones else kw.get('bone')
            s._q(0, P[i], P[i + 1], R[i], R[i + 1], fr, (1, sy, sz), grp=s.grp, **{**kw, 'bone': b})
        return s
    def sub(s, fn, *a, **kw): kw.setdefault('mat', None); kw.setdefault('k', 0.01); return getattr(s, fn)(*a, op=1, **kw)
    def shell(s, fn, *a, thick=0.02, **kw):
        kw.setdefault('k', 0.004); return getattr(s, fn)(*a, op=3, thick=thick, **kw)
    def sym(s, fn):
        b0 = s.bone
        for sg in (1, -1):
            s.side = 'L' if sg > 0 else 'R'; fn(sg)
        s.bone = b0; return s
    def mark(s): s.flush(); return (len(s.Q), len(s.parts))
    def b(s, name): s.bone = name + (s.side if name in ('arm', 'fore', 'hand', 'thigh', 'shin', 'foot') else ''); return s

    # --- evaluation
    def g(s): return (int(s.dim[0]), int(s.dim[1]), int(s.dim[2]), s.h, s.lo)
    def flush(s):
        if s.done < len(s.Q):
            Q = f32(s.Q[s.done:]); call('composite', *s.g(), s.D, s.B if s.B is not None else s.D, s.M, s.I, Q, len(Q), s.done); s.done = len(s.Q)
        return s
    def base(s): s.flush(); s.B = s.D.copy(); return s
    def at(s, P, base=False):
        s.flush(); P = f32(np.atleast_2d(P)); o = np.empty(len(P), np.float32); call('sample', *s.g(), s.B if base else s.D, len(P), P, o); return o
    def grad(s, P, e=1.0, base=False):
        s.flush(); P = f32(np.atleast_2d(P)); o = np.empty((len(P), 3), np.float32); call('grad', *s.g(), s.B if base else s.D, len(P), P, float(e), o); return o
    def hits(s, O, Dd, maxd=2.0, base=False):
        s.flush(); O = f32(O); Dd = f32(np.broadcast_to(Dd, O.shape)); Dd = f32(Dd / np.linalg.norm(Dd, axis=1, keepdims=True)); t = np.empty(len(O), np.float32)
        call('march', *s.g(), s.B if base else s.D, len(O), O, Dd, float(maxd), t); return (O + Dd * np.maximum(t, 0)[:, None]).astype(float), t >= 0
    def snap(s, P, off=0.0, base=True, it=4):
        """Projects points onto the surface, offset outward by `off`."""
        base = base and s.B is not None; P = np.array(np.atleast_2d(P), float)
        for _ in range(it): P = P - s.grad(P, 2.0, base) * (s.at(P, base) - off)[:, None]
        return P
    def drape(s, pts, rad, off=0.0, n=None, **kw):
        """Tube that follows the base surface."""
        pts = np.asarray(pts, float); n = n or max(8, len(pts) * 4)
        P = spline(pts, n) if len(pts) > 2 else np.array([lerp(pts[0], pts[1], t) for t in np.linspace(0, 1, n)])
        P = s.snap(P, off); P[1:-1] = (P[:-2] + 2 * P[1:-1] + P[2:]) / 4
        return s.tube(P, rad, n=n, **kw)
    def surf(s, n=200000):
        """Random points on the current surface with normals."""
        s.flush(); idx = np.argwhere(np.abs(s.D) < s.h * 0.7); idx = idx[s.rng.choice(len(idx), min(n, len(idx)), replace=False)]
        P = s.snap(idx * s.h + s.lo, base=False, it=2); return P, s.grad(P, 1.5).astype(float)
    def vox(s, P):
        g = np.clip(np.round((np.atleast_2d(P) - s.lo) / s.h).astype(int), 0, s.dim - 1); return g[:, 0], g[:, 1], g[:, 2]
    def owner(s, P):
        s.flush(); P = np.atleast_2d(P); return np.array(s.bones)[f32(s.Q)[s.I[s.vox(P - s.grad(P) * s.h)], 4].astype(int)]
    def field(s, fn, band=0.1):
        """Edits the narrow band: fn(points, dist, mat, bone) -> (dist, mat)."""
        s.flush(); idx = np.nonzero(np.abs(s.D) < band); P = np.stack(idx, 1) * s.h + s.lo
        bone = f32(s.Q)[s.I[idx], 4].astype(int); d, m = fn(P.astype(np.float32), s.D[idx], s.M[idx], bone); s.D[idx] = d; s.M[idx] = m; return s
    def hit(s, o, d, maxd=3.0, base=False):
        """First surface crossing from o along d. Returns (point, normal)."""
        s.flush(); o = f32(np.atleast_2d(o)); d = f32(np.atleast_2d(unit(d))); t = np.empty(1, np.float32)
        call('march', *s.g(), s.B if base else s.D, 1, o, d, float(maxd), t)
        p = o[0] + d[0] * max(t[0], 0); return p.astype(float), s.grad(p)[0].astype(float)
    def displace(s, table):
        """table: mat -> (amp, freq, mode, stretch). mode 0 fbm, 1 ridge, 2 plates, 3 bumps, 4 folds"""
        s.flush(); prm = f32([table.get(m, (0, 1, 0, 1)) for m in s.mats]); call('displace', *s.g(), s.D, s.M, s.I, f32(s.Q), prm, len(prm)); return s
    def mesh_base(s, P, T, mat='skin'):
        N = f32(vnormals(P, T)); band = 0.12
        call('meshsdf', *s.g(), len(P), f32(P), N, len(T), i32(T), band, s.D)
        # Fill the deep interior by flood filling the outside.
        out = s.D >= band - 1e-6; lab, _ = ndimage.label(out); inside = out & (lab != lab[0, 0, 0]); s.D[inside] = -band
        s.D = ndimage.gaussian_filter(s.D, 0.8)
        s.M[:] = s.mid(mat)

    # --- separate hard-surface parts
    def part(s, P, T, U, mat, anchor=None, N=None, bone=None, flat=False, skin=None, thin=0.5):
        """Rigid by default. skin=[bone names] blends each vertex between those bones by distance to their segments."""
        P = np.asarray(P, float); T = np.asarray(T, int); U = np.asarray(U, float)
        if flat:
            P = P[T].reshape(-1, 3); U = U[T].reshape(-1, 2); T = np.arange(len(P)).reshape(-1, 3)
        s.parts.append(dict(P=P, T=T, U=U, N=vnormals(P, T) if N is None else N, mat=mat, anchor=V(anchor) if anchor is not None else P[0], bone=bone, skin=skin, thin=thin)); return s

    def sweep(s, pts, rad, mat='horn', sides=10, flat=1.0, up=(1, 0, 0), ridge=0.0, nr=5, twist=0.0, rough=0.0, anchor=None, bone=None, prof=None, hard=False, rings=0.0):
        """Lofted tube. `flat` scales the cross-section across `up`. U runs around, V from base (0) to tip (1)."""
        pts = np.asarray(pts, float); n = len(pts); rad = np.broadcast_to(np.asarray(rad, float), (n,)) if np.ndim(rad) == 0 or len(rad) == n else np.interp(np.linspace(0, 1, n), np.linspace(0, 1, len(rad)), rad)
        d0 = unit(pts[1] - pts[0]); _, u, _ = frame(d0, up); ph = s.rng.random(4) * 6.28
        a = np.linspace(0, 2 * np.pi, sides + 1); P = []
        for i in range(n):
            t = i / (n - 1); d = unit(pts[min(i + 1, n - 1)] - pts[max(i - 1, 0)]); u = unit(u - d * (u @ d)); v = np.cross(d, u)
            aa = a + twist * t
            k = 1 + ridge * np.cos(nr * a + ph[0]) + rough * (np.sin(3 * a + ph[1] + i * 0.9) + 0.6 * np.sin(5 * a + ph[2] - i * 1.7))
            k = k * (1 + rings * np.sin(t * 40 + ph[3]) * (1 - t))
            if prof is not None: k = k * prof(a, t)
            r = rad[i] * k
            P.append(pts[i] + np.outer(np.cos(aa) * r, u) + np.outer(np.sin(aa) * r * flat, v))
        P = np.array(P).reshape(-1, 3); w = sides + 1
        i, j = np.meshgrid(np.arange(n - 1), np.arange(sides), indexing='ij'); q = (i * w + j).ravel()
        T = np.concatenate([np.stack([q, q + 1, q + w], 1), np.stack([q + 1, q + w + 1, q + w], 1)])
        U = np.stack(np.meshgrid(np.linspace(0, 1, w), np.linspace(0, 1, n)), -1).reshape(-1, 2)
        N = None
        if not hard:
            N = vnormals(P, T).reshape(n, w, 3); m = N[:, 0] + N[:, -1]; N[:, 0] = m; N[:, -1] = m; N = N.reshape(-1, 3); N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
        return s.part(P, T, U, mat, pts[0] if anchor is None else anchor, N, bone, hard)

    def horn(s, base, d, L, r, bend=(0, 0, 0), mat='horn', n=10, sides=10, pw=0.9, sink=1.0, **kw):
        d = unit(d); t = np.linspace(0, 1, n); base = V(base)
        pts = base - d * r * sink + np.outer(t, d * (L + r * sink)) + np.outer(t ** 2, V(bend) * L)
        rad = r * (1 - t) ** pw + r * 0.02; rad[0] *= 1.15
        return s.sweep(pts, rad, mat, sides, anchor=base, **kw)
    def shard(s, base, d, L, r, mat='crystal', sides=6, tip=0.3, **kw):
        d = unit(d); base = V(base); t = np.array([0, 0.15, 1 - tip, 1 - tip * 0.45, 1.0])
        pts = base - d * r + np.outer(t, d * (L + r)); rad = np.array([0.8, 1, 0.92, 0.5, 0.03]) * r
        jit = s.rng.uniform(0.8, 1.15, sides); jit = np.append(jit, jit[0])
        return s.sweep(pts, rad, mat, sides, anchor=base, hard=True, prof=lambda a, t: jit, **kw)
    def ball(s, c, r, mat='eye', ax=(0, 0, 1), sc=(1, 1, 1), n=10, **kw):
        ax = unit(ax); t = np.linspace(0.02, np.pi - 0.02, n); pts = V(c) - np.outer(np.cos(t) * r * sc[0], ax)
        return s.sweep(pts, np.sin(t) * r * sc[1], mat, sides=n + 4, flat=sc[2] / sc[1], anchor=c, **kw)
    def blade(s, pts, w, mat='horn', th=0.25, up=(0, 1, 0), n=14, **kw):
        """Flattened curved blade; width lies along `up`."""
        P = spline(pts, n); return s.sweep(P, w, mat, sides=8, flat=th, up=up, anchor=P[0], **kw)
    def sheet(s, A, B, mat, skin, n=12, m=8, sag=0.0, normal=(0, 1, 0), thick=0.006):
        """Two-sided skinned membrane spanning from edge A to edge B (point lists), for wings and fins.
        U runs along the edges, V from A (0) to B (1). `sag` bows the middle along -normal."""
        A, B = spline(A, n), spline(B, n); nr = unit(normal)
        u, v = np.meshgrid(np.linspace(0, 1, n), np.linspace(0, 1, m), indexing='ij')
        G = A[:, None] * (1 - v[..., None]) + B[:, None] * v[..., None]
        G = G - nr * (sag * np.sin(np.pi * v) * np.sin(np.pi * u))[..., None]
        i, j = np.meshgrid(np.arange(n - 1), np.arange(m - 1), indexing='ij'); q = (i * m + j).ravel()
        T = np.concatenate([np.stack([q, q + m, q + 1], 1), np.stack([q + 1, q + m, q + m + 1], 1)])
        P = G.reshape(-1, 3); U = np.stack([u, v], -1).reshape(-1, 2); N = vnormals(P, T)
        if (N @ nr).mean() < 0: T = T[:, ::-1]; N = -N
        k = len(P)
        return s.part(np.concatenate([P + N * thick / 2, P - N * thick / 2]), np.concatenate([T, T[:, ::-1] + k]), np.concatenate([U, U]), mat, P[0], np.concatenate([N, -N]), skin=skin, thin=1.0)


# ---------- meshing, unwrapping, baking ----------
class Surf:
    """Per-texel attributes handed to a shading function."""
    def __init__(s, **kw): s.__dict__.update(kw)
    def tri(s, name, scale=2.0, off=0.0):
        img = tex(name); w = np.abs(s.N) ** 4; w /= w.sum(1, keepdims=True) + 1e-9; P = s.P * scale + off; o = 0
        for i, (a, b) in enumerate([(2, 1), (0, 2), (0, 1)]): o = o + fetch(img, np.stack([P[:, a], -P[:, b]], 1)) * w[:, i:i + 1]
        return o
    def flow(s, name, scale=2.0, stretch=1.0):
        """Texture running along each sculpted primitive (image V follows the axis)."""
        return fetch(tex(name), np.stack([s.F[:, 0] * scale, s.F[:, 1] * scale / stretch], 1))
    def nz(s, f, oct=3, mode=0, seed=0.0, st=(1, 1, 1)): return noise(s.P * np.float32(st), f, oct, mode, seed)
    def warp(s, f=4, a=0.1, seed=0.0): return s.P + np.stack([noise(s.P, f, 2, 0, seed + k) - 0.5 for k in range(3)], 1) * a
    def is_(s, *m): return np.isin(s.M, [s.mats.index(x) for x in m if x in s.mats]).astype(np.float32)


def lum(a): return a[..., :3] @ np.array([0.2126, 0.7152, 0.0722], np.float32)
def detail(t):
    """Luminance of a fetched texture normalized around 1."""
    l = lum(t); return l / max(float(l.mean()), 1e-4)


def build(s, shade, parts, out, tris=30000, size=1536, strip=None, ao_reach=0.35, rig=None, meta=None, fit=1.0, tag='model'):
    """Meshes, unwraps, bakes and skins a sculpt into the folder `out`."""
    t0 = time.time(); strip = strip or size // 8
    s.flush(); Q = f32(s.Q)
    edge = np.concatenate([s.D[0].ravel(), s.D[-1].ravel(), s.D[:, 0].ravel(), s.D[:, -1].ravel(), s.D[:, :, 0].ravel(), s.D[:, :, -1].ravel()])
    if (edge < 0).any(): print(f'  WARNING {tag}: sculpt touches the grid boundary and will have holes; enlarge the grid', flush=True)
    P, T, _, _ = measure.marching_cubes(s.D, 0.0, spacing=(s.h,) * 3); P = P + s.lo
    # drop crumbs
    e = np.concatenate([T[:, [0, 1]], T[:, [1, 2]]]); G = sparse.coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(len(P),) * 2)
    nc, lab = sparse.csgraph.connected_components(G, directed=False)
    if nc > 1:
        cnt = np.bincount(lab); keep = cnt[lab] > 400; T = T[keep[T[:, 0]]]
        used, inv = np.unique(T, return_inverse=True); P = P[used]; T = inv.reshape(-1, 3)
    if ((P - P.mean(0)) * vnormals(P, T)).sum() < 0: T = T[:, ::-1]
    P, T = fast_simplification.simplify(f32(P), i32(T), target_count=min(tris, len(T)))
    P = f32(P); T = i32(T); N = f32(s.grad(P))
    print(f'  mesh {len(T)} tris {time.time() - t0:.0f}s', flush=True)
    A = np.empty(len(P), np.float32); TH = np.empty(len(P), np.float32); call('ao', *s.g(), s.D, len(P), P, N, float(ao_reach), A, TH)
    at = xatlas.Atlas(); at.add_mesh(P, T.astype(np.uint32), N)
    co = xatlas.ChartOptions(); co.max_iterations = 1; po = xatlas.PackOptions(); po.resolution = size; po.padding = 4; po.bilinear = True
    at.generate(co, po); vm, T2, UV = at[0]; T2 = i32(T2)
    print(f'  unwrap {time.time() - t0:.0f}s', flush=True)
    H = size - strip; W = size
    S = f32(np.c_[UV[:, 0] * W, UV[:, 1] * H, np.zeros(len(UV))])
    tid = np.empty((H, W), np.int32); bc = np.zeros((H, W, 3), np.float32); call("raster", W, H, len(S), S, len(T2), T2, tid, bc, 0)
    m = tid >= 0; ti = vm[T2[tid[m]]]; w = bc[m][..., None]
    ip = lambda X: (X[ti] * w).sum(1) if X.ndim == 2 else (X[ti] * w[..., 0]).sum(1)
    tp = f32(ip(P)); tn = ip(N); tn = f32(tn / np.maximum(np.linalg.norm(tn, axis=1, keepdims=True), 1e-9))
    jit = np.stack([noise(tp, 60, 2, seed=k) - 0.5 for k in range(3)], 1) * s.h * 2.2
    g = np.clip(np.round((tp - tn * s.h * 0.6 + jit - s.lo) / s.h).astype(int), 0, s.dim - 1)
    M = s.M[g[:, 0], g[:, 1], g[:, 2]]; I = s.I[g[:, 0], g[:, 1], g[:, 2]].astype(int)
    # cavity from the difference between the field and its blurred copy
    cav = np.empty(len(tp), np.float32)
    for sig, wgt, first in ((1.5, 0.6, 1), (5, 0.4, 0)):
        Bl = ndimage.gaussian_filter(np.clip(s.D, -0.1, 0.1), sig); o = np.empty(len(tp), np.float32); call('sample', *s.g(), Bl, len(tp), tp, o)
        cav = cav * (1 - first) + np.clip(o / (sig * s.h * 0.5), -1, 1) * wgt
    q = Q[I]; l = tp - q[:, 5:8]; ax, ay, az = q[:, 13:16], q[:, 16:19], q[:, 19:22]
    lx = (l * ax).sum(1); ly = (l * ay).sum(1); lz = (l * az).sum(1)
    # planar flow coords: along axis and across, choosing the dominant cross axis
    across = np.where(np.abs((tn * ay).sum(1)) > np.abs((tn * az).sum(1)), lz, ly)
    gid = np.where(q[:, 29] > 0, q[:, 29], I)
    L = np.where(q[:, 0] == 0, np.linalg.norm(q[:, 8:11] - q[:, 5:8], axis=1), q[:, 22] * 2)
    tt = np.where(q[:, 0] == 0, lx / np.maximum(L, 1e-4), lx / np.maximum(L, 1e-4) + 0.5)
    sf = Surf(P=tp, N=tn, M=M, mats=s.mats, ao=ip(A), thick=ip(TH), cav=cav, F=np.stack([across + (gid % 7) * 0.37, lx], 1), id=((gid * 0.618034) % 1).astype(np.float32), t=np.clip(tt, 0, 1),
              bone=q[:, 4].astype(int), bones=s.bones, n=len(tp), grid=s, up=tn[:, 1], opt=s.opt, top=float(P[:, 1].max()))
    sf.on = lambda *pre: np.isin(sf.bone, [i for i, b in enumerate(s.bones) if b.startswith(pre)]).astype(np.float32)
    R = shade(sf)
    alb = np.asarray(R['alb'], np.float32); n = len(tp)
    bc1 = lambda k, d: np.broadcast_to(np.asarray(R.get(k, d), np.float32), (n,))
    rough, metal, hgt = bc1('rough', 0.6), bc1('metal', 0.0), bc1('h', 0.0)
    emi = np.broadcast_to(np.asarray(R.get('emi', 0), np.float32), (n, 3))
    # tangent frames per triangle
    p0, p1, p2 = [P[vm[T2[:, k]]] for k in range(3)]; u0, u1, u2 = [UV[T2[:, k]] for k in range(3)]
    e1, e2, d1, d2 = p1 - p0, p2 - p0, u1 - u0, u2 - u0; r = d1[:, 0] * d2[:, 1] - d2[:, 0] * d1[:, 1]; r = np.where(np.abs(r) < 1e-12, 1e-12, r)
    Tg = (e1 * d2[:, 1:] - e2 * d1[:, 1:]) / r[:, None]; Bt = (e2 * d1[:, :1] - e1 * d2[:, :1]) / r[:, None]
    texel = np.linalg.norm(Tg, axis=1) / W
    def img(x, c):
        o = np.zeros((H, W, c), np.float32); o[m] = np.asarray(x).reshape(n, c); return o
    _, near = ndimage.distance_transform_edt(~m, return_indices=True)
    fill = lambda o: o[near[0], near[1]]
    hm = fill(img(hgt, 1))[..., 0]; tm = fill(img(texel[tid[m]], 1))[..., 0]
    gy, gx = np.gradient(hm); same = np.zeros((H, W), bool); same[1:-1, 1:-1] = m[1:-1, 1:-1] & m[:-2, 1:-1] & m[2:, 1:-1] & m[1:-1, :-2] & m[1:-1, 2:]
    gx = np.where(same, gx, 0) / np.maximum(tm, 1e-5); gy = np.where(same, gy, 0) / np.maximum(tm, 1e-5)
    gx = np.clip(gx, -3, 3)[m]; gy = np.clip(gy, -3, 3)[m]
    t_ = Tg[tid[m]]; t_ = t_ - tn * (t_ * tn).sum(1, keepdims=True); t_ /= np.maximum(np.linalg.norm(t_, axis=1, keepdims=True), 1e-9)
    b_ = np.cross(tn, t_); b_ *= np.where((b_ * Bt[tid[m]]).sum(1, keepdims=True) < 0, -1, 1)
    # carry the full-resolution sculpt normal into the map, then add the shading height
    hn = s.grad(tp, 0.8); hn = np.where((hn * tn).sum(1, keepdims=True) > 0.3, hn, tn)
    nx = (hn * t_).sum(1); ny = (hn * b_).sum(1); nz = np.maximum((hn * tn).sum(1), 0.3)
    # three.js flips the bitangent for flipY=false textures without tangents, so +G points toward -V.
    nm = np.stack([nx / nz - gx, -(ny / nz - gy), np.ones(n)], 1); nm /= np.linalg.norm(nm, axis=1, keepdims=True)
    atlas = {k: np.zeros((size, W, c), np.float32) for k, c in (('a', 3), ('n', 3), ('m', 3), ('e', 3))}
    atlas['a'][:H] = fill(img(alb, 3)); atlas['n'][:H] = fill(img(nm * 0.5 + 0.5, 3))
    atlas['m'][:H] = fill(img(np.stack([sf.ao, rough, metal], 1), 3)); atlas['e'][:H] = fill(img(emi, 3))
    print(f'  shade {time.time() - t0:.0f}s', flush=True)

    # part strip
    used = {p['mat'] for p in s.parts}; miss = used - set(parts)
    if miss: raise KeyError(f'{tag}: no part shader for {sorted(miss)}')
    names = [k for k in parts if k in used]; cw = W // max(len(names), 1)
    allP = [P[vm]]; allN = [N[vm]]; allU = [np.c_[UV[:, 0], UV[:, 1] * H / size]]; allT = [T2]; allA = [np.c_[A[vm], np.clip(1 - TH[vm] / 0.1, 0, 1)]]
    anc = [P[vm]]; fix = [np.full(len(vm), -1)]; off = len(vm); skinned = []
    for ci, nme in enumerate(names):
        yy, xx = np.mgrid[0:strip, 0:cw]; u = (xx.ravel() + 0.5) / cw; v = (yy.ravel() + 0.5) / strip
        r_ = parts[nme](u.astype(np.float32), v.astype(np.float32)); k = len(u)
        g1 = lambda key, d: np.broadcast_to(np.asarray(r_.get(key, d), np.float32), (k,))
        sl = (slice(H, size), slice(ci * cw, (ci + 1) * cw))
        atlas['a'][sl] = np.broadcast_to(r_['alb'], (k, 3)).reshape(strip, cw, 3)
        atlas['e'][sl] = np.broadcast_to(r_.get('emi', 0), (k, 3)).reshape(strip, cw, 3)
        atlas['m'][sl] = np.stack([np.ones(k), g1('rough', 0.5), g1('metal', 0)], 1).reshape(strip, cw, 3)
        hh = g1('h', 0).reshape(strip, cw); dy, dx = np.gradient(hh.astype(np.float32))
        nn = np.dstack([-dx * 20, dy * 20, np.ones_like(hh)]); nn /= np.linalg.norm(nn, axis=2, keepdims=True); atlas['n'][sl] = nn * 0.5 + 0.5
    for p in s.parts:
        ci = names.index(p['mat']); k = len(p['P'])
        uu = (ci * cw + 3 + p['U'][:, 0] * (cw - 6)) / W; vv = (H + 3 + p['U'][:, 1] * (strip - 6)) / size
        pa = np.empty(k, np.float32); pt = np.empty(k, np.float32); call('ao', *s.g(), s.D, k, f32(p['P']), f32(p['N']), float(ao_reach), pa, pt)
        allP.append(p['P']); allN.append(p['N']); allU.append(np.c_[uu, vv]); allT.append(p['T'] + off); allA.append(np.c_[np.maximum(pa, 0.35), np.full(k, p['thin'])])
        if p['skin']: skinned.append((off, k, p['skin']))
        anc.append(np.tile(p['anchor'], (k, 1))); fix.append(np.full(k, s.bid(p['bone']) if p['bone'] else -1)); off += k
    mesh = dict(P=np.concatenate(allP), N=np.concatenate(allN), U=np.concatenate(allU), I=np.concatenate(allT).ravel(), AT=np.concatenate(allA))
    os.makedirs(out, exist_ok=True); pre = out + '/model'
    srgb = lambda a: np.where(a <= 0.0031308, a * 12.92, 1.055 * np.maximum(a, 0) ** (1 / 2.4) - 0.055)
    u8 = lambda a: Image.fromarray((np.clip(np.nan_to_num(a), 0, 1) * 255 + 0.5).astype(np.uint8))
    u8(srgb(np.clip(atlas['a'], 0, 1))).save(pre + '_a.webp', quality=85)
    u8(atlas['n']).save(pre + '_n.webp', quality=85)
    u8(atlas['m']).resize((size // 2,) * 2, Image.LANCZOS).save(pre + '_m.webp', quality=88)
    lit = bool(atlas['e'].max() > 0)
    if lit: u8(srgb(np.clip(atlas['e'], 0, 1))).resize((size // 2,) * 2, Image.LANCZOS).save(pre + '_e.webp', quality=85)
    elif os.path.exists(pre + '_e.webp'): os.remove(pre + '_e.webp')
    counts = skin_and_pack(s, rig, mesh, P, T, vm, np.concatenate(anc), np.concatenate(fix), skinned, pre, {**(meta or {}), 'emissive': lit, 'metal': bool(atlas['m'][..., 2].max() > 0.01)}, fit)
    os.makedirs(WORK, exist_ok=True); np.savez(f'{WORK}/{tag}.npz', **mesh)
    kb = sum(os.path.getsize(f'{out}/{f}') for f in os.listdir(out)) // 1024
    print(f'  done {tag}: {"/".join(map(str, counts))} tris, {kb} KB, {time.time() - t0:.0f}s', flush=True)


def skin_and_pack(s, rig, mesh, P, T, vm, anc, fix, skinned, out, meta, fit=1.0):
    """Weights come from the bone each sculpted primitive was assigned to, smoothed over the surface."""
    R = RIG
    nb = len(rig.b); mp = np.array([rig.ix.get(b, 1) for b in s.bones]); Q = f32(s.Q)
    lost = [b for b in s.bones if b not in rig.ix]
    if lost: print(f'  WARNING bones missing from the rig (bound to {rig.b[1]["n"]}): {lost}', flush=True)
    if nb > 255: raise ValueError('at most 255 bones')
    for i, b in enumerate(rig.b):
        if b['par'] and rig.ix[b['par']] > i: raise ValueError(f'bone {b["n"]} precedes its parent')
        if b['e'] is None: b['e'] = next((c['p'] for c in rig.b if c['par'] == b['n']), b['p'] + [0, 0.1, 0])
    N = s.grad(P); g = np.clip(np.round((P - N * s.h - s.lo) / s.h).astype(int), 0, s.dim - 1)
    own = mp[Q[s.I[g[:, 0], g[:, 1], g[:, 2]], 4].astype(int)]
    Wt = np.zeros((len(P), nb), np.float32); Wt[np.arange(len(P)), own] = 1
    e = np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]]); n = len(P)
    Adj = sparse.coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(n, n)).tocsr(); Adj = ((Adj + Adj.T) > 0).astype(np.float32) + sparse.eye(n, dtype=np.float32)
    Adj = sparse.diags(1 / np.asarray(Adj.sum(1)).ravel()) @ Adj
    for _ in range(max(1, round(meta.pop('smooth', 14) * len(T) / 70000))): Wt = Adj @ Wt
    _, j = cKDTree(P).query(anc); Wf = np.asarray(Wt)[j]
    f = fix >= 0; Wf[f] = 0; Wf[f, mp[fix[f]]] = 1
    for o, k, names in skinned:
        X = mesh['P'][o:o + k]; ids = [rig.ix[b] for b in names]; D = []
        for i in ids:
            a, ab = rig.b[i]['p'], rig.b[i]['e'] - rig.b[i]['p']; t = np.clip(((X - a) @ ab) / max(ab @ ab, 1e-9), 0, 1)
            D.append(np.linalg.norm(X - (a + t[:, None] * ab), axis=1))
        D = np.stack(D, 1); w = np.exp(-(D - D.min(1, keepdims=True)) / (0.04 * np.ptp(X, 0).max() + 1e-6))
        Wf[o:o + k] = 0; Wf[o:o + k, ids] = w / w.sum(1, keepdims=True)
    top = np.argsort(-Wf, 1)[:, :4]; tw = np.take_along_axis(Wf, top, 1); tw /= tw.sum(1, keepdims=True)
    mesh['EX'] = R.extremity(mesh, top, tw, rig)
    rig.meta.update(meta); red = R.lods(mesh['P'], mesh['N'], mesh['U'], mesh['I'])
    R.pack(out + '.bin', rig, mesh, top, tw, red, fit)
    return [len(mesh['I']) // 3] + [len(r) // 3 for r in red]


# ---------- quick preview ----------
def render(meshes, path, views=((35, 12), (90, 5), (0, 5)), S=520, dist=None):
    """meshes: list of (P, N, T, C[n,3] or (U, teximg)). Orthographic-ish preview sheet."""
    allp = np.concatenate([m[0] for m in meshes]); c = (allp.min(0) + allp.max(0)) / 2; ext = np.ptp(allp, 0).max() * 1.08
    sheet = Image.new('RGB', (S * len(views), S))
    L = unit((0.5, 0.8, 0.6))
    for vi, (yaw, pit) in enumerate(views):
        y, p = math.radians(yaw), math.radians(pit); f = V(math.sin(y) * math.cos(p), math.sin(p), math.cos(y) * math.cos(p))
        r = unit(np.cross((0, 1, 0), f)); u = np.cross(f, r)
        Ps, Ns, Ts, Cs, Us = [], [], [], [], []; off = 0
        for m in meshes:
            Ps.append(m[0]); Ns.append(m[1]); Ts.append(m[2] + off); off += len(m[0])
        P = np.concatenate(Ps); N = np.concatenate(Ns); T = i32(np.concatenate(Ts)); X = P - c
        Sc = f32(np.c_[(X @ r / ext + 0.5) * S, (0.5 - X @ u / ext) * S, -(X @ f)])
        tid = np.empty((S, S), np.int32); bc = np.zeros((S, S, 3), np.float32); call("raster", S, S, len(P), Sc, len(T), T, tid, bc, 1)
        m_ = tid >= 0; ti = T[tid[m_]]; w = bc[m_][..., None]; n = (N[ti] * w).sum(1); n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
        if isinstance(meshes[0][3], tuple):
            U, im = meshes[0][3]; cc = fetch(im, (U[ti] * w).sum(1))
        else: cc = (np.concatenate([m[3] for m in meshes])[ti] * w).sum(1)
        Lw = unit(r * 0.5 + u * 0.8 + f * 0.6)
        sh = (0.25 + 0.2 * n[:, 1:2]) * np.array([0.8, 0.9, 1.1]) + 1.0 * np.clip(n @ Lw, 0, 1)[:, None] * np.array([1.1, 1.0, 0.9])
        o = np.full((S, S, 3), 0.12); o[m_] = cc[:, :3] * sh
        sheet.paste(Image.fromarray((np.clip(o, 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)), (vi * S, 0))
    sheet.save(path)


PAL = np.array([[.5, .45, .4], [.8, .75, .6], [.5, .1, .08], [.1, .3, .5], [.2, .5, .15], [.8, .4, .05], [.4, .2, .5], [.1, .1, .1], [.9, .9, .2], [.3, .7, .8]])
def preview(s, path, **kw):
    s.flush(); P, T, _, _ = measure.marching_cubes(s.D, 0.0, spacing=(s.h,) * 3); P = P + s.lo; N = vnormals(P, T)
    if ((P - P.mean(0)) * N).sum() < 0: N = -N
    g = np.clip(np.round((P - N * s.h * 0.5 - s.lo) / s.h).astype(int), 0, s.dim - 1)
    ms = [(P, N, T, PAL[s.M[g[:, 0], g[:, 1], g[:, 2]] % 10])]
    names = sorted({p['mat'] for p in s.parts})
    for p in s.parts: ms.append((p['P'], p['N'], p['T'], np.tile(PAL[(names.index(p['mat']) + 5) % 10], (len(p['P']), 1))))
    render(ms, path, **kw)

def preview_baked(out, tag, path, **kw):
    d = np.load(f'{WORK}/{tag}.npz'); out = out + '/model'; a = np.asarray(Image.open(out + '_a.webp').convert('RGB'), np.float32) / 255
    m = np.asarray(Image.open(out + '_m.webp').convert('RGB').resize(a.shape[1::-1]), np.float32) / 255
    im = a ** 2.2 * (0.4 + 0.6 * m[..., :1])
    if os.path.exists(out + '_e.webp'): im = im + (np.asarray(Image.open(out + '_e.webp').convert('RGB').resize(a.shape[1::-1]), np.float32) / 255) ** 2.2 * 2
    render([(d['P'], d['N'], d['I'].reshape(-1, 3), (d['U'], f32(im)))], path, **kw)
