"""Helpers shared by the mid-game creatures."""
import math
import numpy as np
from kit import *


def sides():
    return ((1, 'L'), (-1, 'R'))


def spike(s, p, d, L, r, bend=(0, 0, 0), mat='horn', flat=0.6, up=(1, 0, 0), bone=None, n=7, sd=7, **kw):
    """Cheaper tapered spike."""
    return s.horn(p, d, L, r, bend, mat, n=n, sides=sd, flat=flat, up=up, bone=bone, **kw)


def curve(s, pts, rad, mat='horn', n=12, sd=8, **kw):
    return s.sweep(spline(pts, n), rad, mat, sides=sd, **kw)


def braid(s, a, b, r0, r1, bone, n=3, turns=0.5, core=0.6, mat='root', k=0.01, bulge=0.0):
    """Free-standing bundle of twisted strands from a to b."""
    a, b = V(a), V(b); ax, u, v = frame(b - a)
    s.cone(a, b, r0 * core, r1 * core, bone=bone, k=k, bulge=bulge)
    ph = s.rng.random() * 6.28
    for i in range(n):
        ts = np.linspace(0, 1, 7); ang = ph + i * 2 * np.pi / n + ts * turns * 2 * np.pi
        rr = (r0 + (r1 - r0) * ts) * 0.55 + bulge * np.sin(ts * np.pi)
        P = [lerp(a, b, t) + (u * math.cos(q) + v * math.sin(q)) * r for t, q, r in zip(ts, ang, rr)]
        w = s.rng.uniform(0.85, 1.15)
        s.tube(P, [r0 * 0.55 * w, (r0 + r1) * 0.3 * w, r1 * 0.55 * w], n=10, bone=bone, mat=mat, k=k)


def foot(s, p, g, bone, size=1.0, toes=4, claw=0.08, spread=1.0, mat='claw', fwd=(0, 0, 1)):
    """Splayed clawed foot resting at p (y ignored)."""
    p = V(p[0], 0.05 * size, p[2]); f = unit(fwd); o = unit(np.cross((0, 1, 0), f))
    s.ell(p, (0.09 * size, 0.05 * size, 0.08 * size * spread), ax=f, bone=bone, k=0.03)
    for i in range(toes):
        t = (i - (toes - 1) / 2) / max((toes - 1) / 2, 1)
        d = unit(f + o * t * 0.55 * spread); e = p + d * (0.15 - 0.03 * abs(t)) * size; e[1] = 0.028 * size
        s.cone(p + o * t * 0.04 * size, e, 0.032 * size, 0.024 * size, bone=bone, k=0.012)
        spike(s, e + d * 0.01, d + V(0, 0.05, 0), claw * size, 0.02 * size, (0, -0.4, 0), mat, 0.75, (0, 1, 0), bone, n=5, sd=6)


def over(r, mask, alb=None, rough=None, h=None, metal=None, emi=None):
    """Layers extra shading over a finished style result."""
    m = np.asarray(mask, np.float32)
    if alb is not None: r['alb'] = mix(r['alb'], C(alb), m)
    if rough is not None: r['rough'] = m1(r['rough'], rough, m)
    if h is not None: r['h'] = m1(r['h'], h, m)
    if metal is not None: r['metal'] = m1(r['metal'], metal, m)
    if emi is not None: r['emi'] = mix(r['emi'], C(emi), m)
    return r


def jawpts(a, b): return (tuple(map(float, a)), tuple(map(float, b)))


def fin(s, p, d, L, r, back=(0, 0, -1), side=(1, 0, 0), mat='horn', flat=0.38, **kw):
    """Swept-back dorsal blade."""
    p, d, b = V(p), unit(d), V(back); w = unit(np.cross(side, d))
    s.sweep(spline([p - d * r, p + d * L * 0.4 - b * L * 0.04, p + d * L * 0.75 + b * L * 0.12, p + d * L * 0.95 + b * L * 0.42], 9), [r * 1.1, r, r * 0.75, r * 0.4, 0.002], mat, sides=6, flat=flat, up=w, ridge=0.08, nr=3, anchor=p, **kw)


def shroom(s, c, n, r, h=0.5, stem=0.0, sd=11, wave=0.1, bone=None, anchor=None):
    """Lighter mushroom; V runs gill center 0, rim 0.5, crown 1."""
    n = unit(n); c = V(c); top = c + n * stem; a = c if anchor is None else anchor
    if stem > 0: s.sweep(spline([c - n * 0.02, lerp(c, top, 0.5) + jit(s, stem * 0.1), top], 4), [r * 0.28, r * 0.2, r * 0.18], 'stem', sides=6, anchor=a, bone=bone)
    prof = [(-0.16, 0.15), (-0.11, 0.6), (-0.05, 1.0), (0.12, 0.98), (0.55, 0.78), (0.88, 0.42), (1.0, 0.04)]
    pts = np.array([top + n * y * r * h * 1.6 for y, _ in prof]); ph = s.rng.random() * 6
    s.sweep(pts, [q * r for _, q in prof], 'cap', sides=sd, up=(1, 0, 0) if abs(n[0]) < 0.9 else (0, 0, 1), prof=lambda t_, t: 1 + wave * np.sin(4 * t_ + ph) * math.sin(t * 3.14), anchor=a, bone=bone)


def grove(s, c, n, r, count=4, spread=0.12, stem=1.0, bone=None):
    n = unit(n); _, u, v = frame(n)
    for i in range(count):
        a = s.rng.uniform(0, 6.28); d = spread * (0.5 + 0.5 * s.rng.random()) if i else 0
        p = s.snap([V(c) + (u * math.cos(a) + v * math.sin(a)) * d], 0, base=False)[0]
        rr = r if i == 0 else r * s.rng.uniform(0.4, 0.75)
        shroom(s, p, unit(n + V(0, 0.8, 0) + jit(s, 0.25)), rr, 0.6, rr * 1.2 * stem, 14 if i == 0 else 9, bone=bone)


def ledges(s, c, n, r, count=3, bone=None):
    n = unit(V(n[0], 0, n[2]))
    for i in range(count):
        p = s.snap([V(c) + V(0, -i * r * 0.7, 0) + jit(s, r * 0.4)], 0, base=False)[0]
        shroom(s, p - n * r * 0.2, unit(V(0, 1, 0) + n * 0.35), r * s.rng.uniform(0.8, 1.15) * (1 - i * 0.15), 0.3, 0, 11, 0.12, bone)


def pod(s, p, r, ax=(0, -1, 0), **kw): s.ball(p, r, 'pod', ax=ax, sc=(1.4, 1, 1), n=5, **kw)


def dangle(s, pts, L=0.3, pods=0.25):
    for p, n in pts:
        l = L * s.rng.uniform(0.5, 1.4); e = p + V(0, -l, 0) + n * 0.05 + jit(s, 0.04); e[1] = max(e[1], 0.06); i0 = len(s.parts)
        s.sweep(spline([p, lerp(p, e, 0.5) + jit(s, 0.03), e], 5), [0.013, 0.009, 0.004], 'vine', sides=4)
        if s.rng.random() < pods: pod(s, e, 0.02)
        anchor_since(s, i0, p)


def sprigs(s, pts, L=0.12, k=2):
    for p, n in pts:
        for _ in range(k):
            d = unit(n + jit(s, 0.6) + V(0, 0.2, 0)); l = L * s.rng.uniform(0.7, 1.3)
            P = np.array([p + d * l * t + V(0, -0.3 * l * t * t, 0) for t in np.linspace(0, 1, 5)])
            s.sweep(P, [0.004, l * 0.26, l * 0.26, l * 0.14, 0.002], 'leaf', sides=4, flat=0.12, up=np.cross(d, (0, 1, 0.01)))
