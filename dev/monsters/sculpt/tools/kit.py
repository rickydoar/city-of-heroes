"""Shared growth and shading helpers for the design directions."""
import math
import numpy as np
from sculpt import *
from anatomy import *
from human import human, talons


def C(h): return col(h) if isinstance(h, int) else np.asarray(h, np.float32)
def m1(a, b, t): return a + (b - a) * t
def ramp3(a, b, c, t):
    t = np.clip(t, 0, 1); return np.where((t < 0.5)[:, None], mix(C(a), C(b), t * 2), mix(C(b), C(c), t * 2 - 1))
def sc(c, k): return C(c) * np.asarray(k, np.float32)[:, None]


class Layers:
    """Accumulates per-texel PBR layers."""
    def __init__(s, sf):
        s.sf = sf; n = sf.n; s.alb = np.zeros((n, 3), np.float32); s.rough = np.full(n, 0.6, np.float32); s.h = np.zeros(n, np.float32)
        s.metal = np.zeros(n, np.float32); s.emi = np.zeros((n, 3), np.float32)
    def put(s, mask, alb, rough=0.6, h=0.0, metal=0.0, emi=None):
        mask = np.asarray(mask, np.float32)
        if mask.ndim and not mask.any(): return s
        s.alb = mix(s.alb, C(alb), mask); s.rough = m1(s.rough, rough, mask); s.h = m1(s.h, h, mask); s.metal = m1(s.metal, metal, mask)
        s.emi = mix(s.emi, np.zeros(3, np.float32) if emi is None else C(emi), mask); return s
    def done(s, ao=0.5, cav=0.35, cavcol=(1, 1, 1), edge=0.0):
        sf = s.sf; c = np.clip(sf.cav, 0, 1); e = np.clip(-sf.cav, 0, 1)
        a = s.alb * (1 - ao * (1 - sf.ao))[:, None]
        a = a * (1 - cav * c[:, None] * (1.5 - np.float32(cavcol) * 0.5))
        a = a * (1 + edge * e)[:, None]
        return dict(alb=np.maximum(a, 0), rough=np.clip(s.rough, 0.05, 1), h=s.h, metal=s.metal, emi=s.emi)


# ---- part shaders: (u around, v base->tip)
def ptex(name, u, v, su=1, sv=1): return fetch(tex(name), np.stack([u * su, v * sv], 1))
def pnoise(u, v, f=4, st=1.0, seed=0.0):
    a = u * 2 * np.pi; return noise(np.stack([np.cos(a), np.sin(a), v * st], 1), f, 3, 0, seed)

def grad_part(c0, c1, c2=None, rough=0.4, texn='bone', amt=0.5, bump=0.6, streak=1.0, metal=0.0, emi=None, rings=0.0):
    def f(u, v):
        t = ptex(texn, u, v, 1.0, 0.5 * streak); n = pnoise(u, v, 3, 3)
        x = np.clip(v + (n - 0.5) * 0.3, 0, 1)
        a = ramp3(c0, c1, c2, x) if c2 is not None else mix(C(c0), C(c1), x)
        d = detail(t); a = sc(a, 1 + (d - 1) * amt)
        r = 0.5 + 0.5 * np.sin(v * rings * 6.28 + n * 4) if rings else 0
        o = dict(alb=a, rough=rough + (t[:, 3] - 0.5) * 0.2, h=t[:, 3] * bump + r * 0.5, metal=metal)
        if emi is not None: o['emi'] = emi(u, v, t)
        return o
    return f

def glow_part(c, k=1.0, alb=None, rough=0.15):
    return lambda u, v: dict(alb=C(alb if alb is not None else c) * 0.5, emi=sc(c, (0.35 + 0.65 * ss(0.3, 0.95, v)) * k), rough=rough)


# ---- growth helpers
def jit(s, a=0.1): return s.rng.normal(0, a, 3)

def on(s, o, d, base=False):
    """Surface point reached from inside point o along d."""
    return s.hit(o, d, 1.5, base and s.B is not None)

def scatter(s, P, N, count, mind, mask=None):
    """Poisson-ish subset of surface samples."""
    idx = np.arange(len(P)) if mask is None else np.nonzero(mask)[0]; s.rng.shuffle(idx); out = []
    for i in idx:
        if all(np.linalg.norm(P[i] - P[j]) > mind for j in out):
            out.append(i)
            if len(out) >= count: break
    return [(P[i], N[i]) for i in out]

def wrap(s, a, b, n, r, turns=0.6, t0=0.0, t1=1.0, off=0.0, reach=0.25, phase=0.0, **kw):
    """n strands spiralling around the limb segment a-b, hugging the surface."""
    ax, u, v = frame(V(b) - V(a), (0, 0, 1) if abs(unit(V(b) - V(a))[1]) > 0.8 else (0, 1, 0))
    for i in range(n):
        ts = np.linspace(t0, t1, 7); ang = phase + i / n * 2 * np.pi + (ts - t0) * turns * 2 * np.pi + s.rng.normal(0, 0.1)
        O = np.array([lerp(a, b, t) for t in ts]); D = np.outer(np.cos(ang), u) + np.outer(np.sin(ang), v)
        P, ok = s.hits(O, D, reach * 2, s.B is not None)
        if ok.sum() < 4: continue
        P = P[ok] + D[ok] * off
        rr = r * s.rng.uniform(0.75, 1.25); k2 = dict(kw)
        if 'bone' not in kw and 'bones' not in kw: k2['bones'] = list(s.owner(P))
        s.tube(P, [rr * 0.5, rr, rr * 0.9, rr * 0.4], n=12, **k2)

def arc(s, c, ax, up, a0, a1, n=8, reach=0.8, slide=0.0):
    """Surface points around center c in the plane normal to ax, angles measured from `up`."""
    ax, u, v = frame(ax, up); A = np.linspace(a0, a1, n)
    D = np.outer(np.cos(A), u) + np.outer(np.sin(A), v); O = V(c) + np.outer(np.linspace(0, slide, n), ax)
    P, ok = s.hits(O, D, reach, s.B is not None); return P[ok]

def plate(s, c, r, ax, up, thick=0.03, ramp=1.0, mat='plate', bone=None, rnd=0.012, **kw):
    """Shell plate: ellipsoid clip of half-extents r=(along ax, along up, across)."""
    return s.shell('ell', c, r, ax=ax, up=up, thick=thick, ramp=ramp, mat=mat, bone=bone, bulge=rnd, **kw)

def band(s, c, ax, up, half, size=0.6, thick=0.03, ramp=2.0, mat='plate', bone=None, rnd=0.02, **kw):
    """Slab-shaped shell clip, for segmented armor."""
    return s.shell('box', c, (half, size, size), rnd=rnd, ax=ax, up=up, thick=thick, ramp=ramp, mat=mat, bone=bone, **kw)

def branch(s, base, d, L, r, depth=2, mat='horn', spread=0.6, up=(0, 1, 0), kids=2, curl=0.3, bone=None):
    d = unit(d); n = 8; pts = [V(base) - d * r]; dd = d.copy()
    for i in range(n):
        dd = unit(dd + jit(s, 0.18) + V(up) * curl * 0.4); pts.append(pts[-1] + dd * L / n)
    pts = np.array(pts); t = np.linspace(0, 1, n + 1); rad = r * (1 - t * 0.9) + 0.002
    s.sweep(pts, rad, mat, sides=7 if depth else 5, rough=0.12, anchor=base, bone=bone)
    if depth:
        for k in range(kids):
            i = int(n * (0.35 + 0.4 * k / max(kids - 1, 1))); nd = unit(pts[i + 1] - pts[i] + unit(jit(s, 1)) * spread + V(up) * 0.3)
            branch(s, pts[i], nd, L * 0.6, rad[i] * 0.75, depth - 1, mat, spread, up, kids, curl, bone)
            s.parts[-1]['anchor'] = V(base)
    return pts

def anchor_since(s, i, a, bone=None):
    for p in s.parts[i:]:
        p['anchor'] = V(a)
        if bone: p['bone'] = bone

def cap(s, c, n, r, mat='cap', h=0.45, stem=0.0, stemmat=None, sides=14, wave=0.08, bone=None):
    """Mushroom cap: V runs from the gill center (0) over the rim (0.5) to the crown (1)."""
    n = unit(n); c = V(c); top = c + n * stem
    if stem > 0:
        mid = lerp(c, top, 0.5) + jit(s, stem * 0.1)
        s.sweep(spline([c - n * 0.02, mid, top], 6), [r * 0.28, r * 0.2, r * 0.18], stemmat or mat, sides=8, anchor=c, bone=bone)
    prof = [(-0.16, 0.15), (-0.12, 0.5), (-0.08, 0.85), (-0.04, 1.0), (0.05, 1.0), (0.38, 0.9), (0.7, 0.65), (0.93, 0.35), (1.0, 0.03)]
    pts = np.array([top + n * y * r * h * 1.6 for y, _ in prof]); rad = np.array([q * r for _, q in prof])
    ph = s.rng.random() * 6
    s.sweep(pts, rad, mat, sides=sides, up=(1, 0, 0) if abs(n[0]) < 0.9 else (0, 0, 1), prof=lambda a, t: 1 + wave * np.sin(5 * a + ph) * math.sin(t * 3.14), anchor=c, bone=bone)

def tendril(s, rig_extra, name, parent, pts, r0, r1=0.012, segs=3, mat=None, **kw):
    """Animated tendril chain bound to its own bones."""
    P = spline(pts, 13); names = [f'{name}{i}' for i in range(segs)]
    kw.setdefault('k', 0.02)
    if mat: kw['mat'] = mat
    s.tube(P, [r0, r0 * 0.8, (r0 + r1) * 0.4, r1], n=13, bones=names, **kw)
    rig_extra.append((names, parent, [P[int(i * 12 / segs)] for i in range(segs + 1)]))
    return P

def add_extra(rig, extra):
    for names, parent, pts in extra: rig.chain(names, parent, [tuple(map(float, p)) for p in pts])
    return rig

def hound_grid(h=0.007, w=0.75, top=1.9, z0=-1.7, z1=1.6): return Sculpt((-w, -0.04, z0), (w, top, z1), h)
def biped_grid(h=0.007, w=1.15, top=2.6, z0=-0.9, z1=1.2): return Sculpt((-w, -0.04, z0), (w, top, z1), h)

def spine_pts(J, n):
    """Points along the hound's spine from tail base to skull."""
    return spline([J['tail'][0], J['hip'], J['spine'], J['chest'], J['neck'], J['head']], n)

def back_pts(J, n):
    return spline([J['hip'], J['spine'], J['chest'], J['c'], J['neck']], n)

def bone_at(J, z):
    return 'hips' if z < J['spine'][2] - 0.1 else 'spine' if z < J['chest'][2] - 0.1 else 'chest' if z < J['neck'][2] else 'neck'

def bbone(J, y): return 'hips' if y < J['spine'][1] else 'spine' if y < J['chest'][1] else 'chest'

def limbs(J, g):
    """(bone, a, b) for each limb segment on side g."""
    sd = 'L' if g > 0 else 'R'
    if 'front' in J: ch = [(('arm', 'fore', 'hand'), J['front']), (('thigh', 'shin', 'foot'), J['rear'])]
    else: ch = [(('arm', 'fore', 'hand'), [J['sh'], J['el'], J['wr'], J['hand']]), (('thigh', 'shin', 'foot'), [J['hp'], J['kn'], J['an'], J['toe']])]
    return [(n + sd, mx(c[i], g), mx(c[i + 1], g)) for ns, c in ch for i, n in enumerate(ns)]


def with_head(J, Hd):
    J.update(hp=Hd['hp'], jp=Hd['jp'], hd=Hd['hd'], hu=Hd['hu'], jd=Hd['jd'], ju=Hd['ju'], jaw=Hd['jaw'], nose=Hd['nose'], H=Hd['H'], L=Hd['L'], eyes=Hd['eyes'])
    return J
