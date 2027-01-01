"""Helpers shared by the late-game creatures."""
import math
import numpy as np
from kit import *

SIDES = ((1, 'L'), (-1, 'R'))


def grid(h, w, top, z0, z1, seed=1):
    return Sculpt((-w, -0.06, z0), (w, top, z1), h, seed)


def along(pts, n):
    """n samples along a polyline with tangents and arc fraction."""
    P = spline(pts, n); T = np.gradient(P, axis=0); T /= np.linalg.norm(T, axis=1, keepdims=True)
    return P, T


def nearest(P, chain, names):
    """Name of the chain segment nearest each point."""
    C_ = np.asarray(chain, float); P = np.atleast_2d(P); D = []
    for a, b in zip(C_[:-1], C_[1:]):
        ab = b - a; t = np.clip(((P - a) @ ab) / (ab @ ab), 0, 1); D.append(np.linalg.norm(P - (a + t[:, None] * ab), axis=1))
    return [names[i] for i in np.argmin(D, 0)]


def torso_bone(J, p):
    ch = [J['hip'] + (J['hip'] - J['spine']) * 0.5, J['spine'], J['chest'], J['neck'], J['head']]
    return nearest(p, ch, ['hips', 'spine', 'chest', 'neck'])[0]


def limb(s, g, sd, names, ch, radii, musc=1.0, k=0.04, flat=0.85):
    """Heavy four-point limb with muscle masses. ch = [root, knee, ankle, toe] on the left side."""
    a, b, c, d = [mx(p, g) for p in ch]; r0, r1, r2, r3 = radii; O = lambda x, y, z: V(x * g, y, z)
    n0, n1, n2 = [n + sd for n in names]; m = musc
    s.cone(a, b, r0, r1, sz=flat, up=(0, 0, 1), k=k * 1.5, bone=n0)
    s.mus(a + O(r0 * 0.25, r0 * 0.3, r0 * 0.55), b + O(r1 * 0.2, 0.02, r1 * 0.5), r0 * 0.7 * m, k=k, bone=n0)
    s.mus(a + O(r0 * 0.2, r0 * 0.2, -r0 * 0.7), lerp(b, c, 0.25) + O(r1 * 0.1, 0, -r1 * 0.6), r0 * 0.68 * m, k=k, bone=n0)
    s.mus(lerp(a, b, 0.1) + O(r0 * 0.6, 0, 0), lerp(a, b, 0.85) + O(r1 * 0.6, 0, 0), r0 * 0.5 * m, k=k * 0.8, bone=n0)
    s.ell(b, r1 * 1.05, k=k, bone=n1)
    s.cone(b, c, r1, r2, k=k, bone=n1)
    s.mus(b + O(r1 * 0.1, 0, -r1 * 0.6), lerp(b, c, 0.75) + O(0, 0, -r2 * 0.6), r1 * 0.85 * m, taper=0.7, k=k * 0.8, bone=n1)
    s.mus(b + O(r1 * 0.3, 0, r1 * 0.5), lerp(b, c, 0.7) + O(r2 * 0.2, 0, r2 * 0.5), r1 * 0.6 * m, taper=0.7, k=k * 0.7, bone=n1)
    s.cone(c, d + V(0, r3 * 0.5, -r3 * 0.3), r2, r3, k=k * 0.8, bone=n2)
    return a, b, c, d


def foot(s, g, p, r, bone, toes=3, claw=1.0, spread=1.0, mat='claw', flat=0.75, bend=-0.4):
    """Broad foot with clawed toes. p is on the ground under the ball of the foot."""
    p = V(p[0], r * 0.55, p[2])
    s.ell(p, (r * 1.15, r * 0.62, r), ax=(0, 0, 1), k=r * 0.35, bone=bone)
    for i in range(toes):
        o = (i - (toes - 1) / 2) / max((toes - 1) / 2, 1)
        a = p + V(o * r * 0.5, -r * 0.05, r * 0.4); b = p + V(o * r * 0.95 * spread, -r * 0.22, r * (1.45 - 0.3 * abs(o)))
        tr = r * (0.42 if toes <= 3 else 0.32)
        s.cone(a, b, tr * 1.1, tr, k=r * 0.15, bone=bone)
        if claw: s.horn(b + V(0, 0.0, tr * 0.6), (o * 0.4 * spread, -0.15, 1), r * 0.9 * claw, tr * 0.85, (0, bend, 0), mat, n=6, sides=8, flat=flat, up=(0, 1, 0), bone=bone)


def spike(s, p, d, L, r, bend=(0, 0, -0.4), mat='horn', flat=0.5, up=None, **kw):
    d = unit(d); b = V(bend)
    if up is None:
        up = np.cross(d, b) if np.linalg.norm(np.cross(d, b)) > 0.05 else V(1, 0, 0)
        up = np.cross(up, d)
    kw.setdefault('n', 8); kw.setdefault('sides', 8)
    s.horn(p, d, L, r, b, mat, flat=flat, up=up, **kw)


def tusk(s, pts, r, mat='horn', n=16, sides=10, **kw):
    kw.setdefault('ridge', 0.06); kw.setdefault('nr', 6); kw.setdefault('rings', 0.04)
    s.sweep(spline(pts, n), [r, r * 0.85, r * 0.6, r * 0.3, 0.003], mat, sides=sides, **kw)


def head_frame(c, H, pitch=0.15, yaw=0.0, gape=0.3, hinge=(0, -0.08, 0.0)):
    """Returns (hp, jp, hd, hu, jd, ju, j0) for a custom head."""
    c = V(c); cy, sy_ = math.cos(yaw), math.sin(yaw)
    X = V(cy, 0, -sy_); hd = unit(V(sy_, -pitch, cy)); hu = unit(np.cross(hd, X))
    hp = lambda x, y, z: c + (X * x + hu * y + hd * z) * H
    jd = unit(hd * math.cos(gape) - hu * math.sin(gape)); ju = unit(np.cross(jd, X)); j0 = hp(*hinge)
    jp = lambda x, y, z: j0 + (X * x + ju * y + jd * z) * H
    return hp, jp, hd, hu, jd, ju, j0


def recolor(r, mask, alb=None, emi=None, rough=None, h=None, metal=None):
    """Overlays a layer on a finished style shading result."""
    m = np.asarray(mask, np.float32)
    if alb is not None: r['alb'] = mix(r['alb'], C(alb), m)
    if emi is not None: r['emi'] = mix(r['emi'], C(emi), m)
    if rough is not None: r['rough'] = m1(r['rough'], rough, m)
    if h is not None: r['h'] = m1(r['h'], h, m)
    if metal is not None: r['metal'] = m1(r['metal'], metal, m)
    return r


def trim(s, limit=18000):
    """Keeps separate parts within the triangle budget by thinning the denser sweeps."""
    total = sum(len(p['T']) for p in s.parts)
    if total <= limit: return s
    k = limit / total
    for p in s.parts:
        n = len(p['T'])
        if n < 60: continue
        P, T, col = fast_simplification.simplify(f32(p['P']), i32(p['T']), target_count=max(24, int(n * k)), return_collapses=True)
        _, T2, mp = fast_simplification.replay_simplification(f32(p['P']), i32(p['T']), col)
        first = np.full(len(P), -1); first[mp[::-1]] = np.arange(len(mp))[::-1]
        ok = first >= 0
        if not ok.all(): continue
        p.update(P=np.asarray(P, float), T=np.asarray(T2, int), U=p['U'][first], N=p['N'][first])
    return s


def ground(s):
    """Flattens soles resting on the floor."""
    y = np.arange(s.dim[1]) * s.h + s.lo[1]; s.flush(); s.D = np.maximum(s.D, (-0.02 - y)[None, :, None]).astype(np.float32)
