"""Gloom Weaver: Wildgrowth. A gnarled root spider crowned with fungus and carrying a brood of egg pods."""
from styles.wildgrowth import *
from kinds._mid import *

STYLE = 'wildgrowth'
BUDGET = 'medium'
FIT = 0.95
META = dict(jawMax=0.5, gait=1.2, tentAmp=0.5)
PARTS = dict(eye=lambda u, v: dict(alb=C(0x1a0818), rough=0.08, emi=sc(GLOW, 0.04 + 0.7 * ss(0.72, 0.98, v))),
             egg=lambda u, v: dict(alb=ramp3(0x4a3440, 0x8a6878, 0xb8a0a8, v), rough=0.25, h=pnoise(u, v, 5, 3) * 0.5, emi=sc(GLOW, 0.15 + 0.5 * ss(0.45, 0.7, pnoise(u, v, 3, 2)) * np.sin(v * 3.14))))


def build(h):
    s = Sculpt((-1.5, -0.05, -1.4), (1.5, 1.2, 1.35), h); ex = []
    s.opt.update(lift=0.35, moss=-0.16, bark=(0.9, 0.85, 0.95))
    hip, head = V(0, 0.46, 0.1), V(0, 0.5, 0.4)
    ab0, abc, ab1 = V(0, 0.48, -0.15), V(0, 0.6, -0.6), V(0, 0.52, -1.1)
    abx = unit((0, 0.25, -1))
    s.k = 0.05
    s.ell(hip, (0.32, 0.17, 0.27), ax=(0, 0, 1))
    s.ell(head + V(0, 0.02, 0.05), (0.2, 0.16, 0.19), ax=(0, 0, 1), bone='head')
    s.cone(hip, abc, 0.1, 0.14, bone='abdomen')
    s.ell(abc, (0.5, 0.32, 0.42), ax=abx, bone='abdomen', nz=0.03, nf=5)
    s.cone(abc, ab1, 0.3, 0.08, bone='abdomen', k=0.08)
    legs = []
    for i, (a, L) in enumerate(((0.72, 1.3), (0.25, 1.3), (-0.28, 1.25), (-0.8, 1.3))):
        d = V(math.cos(a), 0, math.sin(a)); p0 = hip + d * 0.2 + V(0, -0.03, 0)
        at = lambda r, y: V(hip[0], y, hip[2]) + d * r
        legs.append([p0, at(L * 0.55, 0.8 - 0.06 * (i == 0)), at(L * 0.88, 0.44), at(L, 0.03)])
    for g, sd in sides():
        for i, l in enumerate(legs):
            p0, p1, p2, p3 = [mx(p, g) for p in l]; n = f'leg{i}{sd}'
            braid(s, p0, p1, 0.075, 0.06, n + 'a', 3, 0.6, bulge=0.012)
            s.ell(p1, 0.075, bone=n + 'b', k=0.02, nz=0.02, nf=12)
            braid(s, p1, p2, 0.062, 0.045, n + 'b', 3, -0.6)
            s.ell(p2, 0.05, bone=n + 'c', k=0.02, nz=0.015, nf=12)
            braid(s, p2, lerp(p2, p3, 0.6), 0.045, 0.03, n + 'c', 2, 0.5)
    s.base(); s.displace({'skin': (0.014, 14, 1, 0.25), 'root': (0.008, 20, 1, 0.25)})

    # heartwood face
    fc = head + V(0, 0.06, 0.2); M = dict(mat='mask', k=0.02, bone='head')
    s.ell(fc, (0.16, 0.21, 0.25), ax=(0, -0.2, 1), **M)
    s.cone(fc + V(0, 0.12, 0.06), fc + V(0, -0.16, 0.14), 0.12, 0.06, sy=0.6, sz=1.3, up=(0, 0.3, 1), **M)
    for g, sd in sides():
        s.tube([fc + V(0.02 * g, 0.1, 0.17), fc + V(0.12 * g, 0.16, 0.12), fc + V(0.25 * g, 0.17, -0.02)], [0.03, 0.042, 0.025], **M)
        s.cone(fc + V(0.19 * g, 0.0, 0.05), fc + V(0.3 * g, 0.02, -0.15), 0.06, 0.02, **M)
        for x, y, r in ((0.07, 0.02, 0.036), (0.16, 0.06, 0.024), (0.05, 0.14, 0.016), (0.13, -0.06, 0.018)):
            p, n = on(s, fc, (x * g * 6, y * 6, 1)); n = unit(n + V(0, 0, 0.6))
            s.sub('ell', p, r * 1.35, mat='socket', k=0.01); s.ball(p - n * r * 0.5, r, 'eye', ax=n, n=8, bone='head')
        # fangs
        r0 = fc + V(0.1 * g, -0.12, 0.1); r1 = r0 + V(0.04 * g, -0.14, 0.1); r2 = r1 + V(-0.08 * g, -0.16, 0.02)
        s.cone(r0, r1, 0.055, 0.04, bulge=0.015, bone='jaw' + sd, mat='root', k=0.015)
        curve(s, [r1 - V(0, -0.03, 0.02), r1 + V(0.0, -0.1, 0.05), r2], [0.04, 0.028, 0.003], 'claw', 8, 7, bone='jaw' + sd)
        ex.append((['jaw' + sd], 'head', [r0, r2]))
        # pedipalps
        q0 = head + V(0.15 * g, -0.05, 0.1)
        tendril(s, ex, 'tent' + 'AB'[g < 0], 'head', [q0, q0 + V(0.2 * g, 0.05, 0.2), q0 + V(0.26 * g, -0.1, 0.36), q0 + V(0.22 * g, -0.28, 0.4)], 0.035, 0.015, 3, 'root')
        antler(s, fc + V(0.12 * g, 0.17, -0.02), g, 0.4, 0.045, k=0.8)
    s.sub('ell', fc + V(0, -0.12, 0.17), (0.05, 0.05, 0.05), mat='gum', k=0.01)
    s.ell(fc + V(0, -0.12, 0.13), 0.03, mat='glow', k=0.005, bone='head')

    # leg thorns and tips
    for g, sd in sides():
        for i, l in enumerate(legs):
            p0, p1, p2, p3 = [mx(p, g) for p in l]; n = f'leg{i}{sd}'; out = unit((p3 - p0) * [1, 0, 1])
            spike(s, lerp(p2, p3, 0.5), p3 - p2, np.linalg.norm(p3 - p2) * 0.52, 0.04, out * 0.05, 'claw', 0.8, out, n + 'c')
            spike(s, p1 + V(0, 0.04, 0), out * 0.5 + V(0, 1, 0), 0.2, 0.04, out * 0.4, 'claw', 0.7, out, n + 'b')
            for t in (0.35, 0.7): spike(s, lerp(p0, p1, t) + V(0, 0.05, 0), (0, 1, 0) + out * 0.3, 0.1, 0.022, mat='claw', n=4, sd=5, bone=n + 'a')
            for t in (0.3, 0.65): spike(s, lerp(p1, p2, t) + out * 0.04, out + V(0, 0.6, 0), 0.11, 0.022, mat='claw', n=4, sd=5, bone=n + 'b')

    # abdomen: a cage of roots around glowing brood chambers
    wrap(s, ab0, ab1, 12, 0.035, 0.3, reach=0.45, bone='abdomen', **RT)
    wrap(s, hip + V(0, 0, -0.2), head, 8, 0.03, 0.3, reach=0.3, **RT)
    for g in (1, -1):
        for j, (dz, dy, r) in enumerate(((0.15, 0.0, 0.13), (-0.15, 0.08, 0.11), (-0.05, -0.15, 0.08))):
            p, n = on(s, abc + V(0, 0, dz), (g, dy * 4, 0))
            s.sub('ell', p, r, mat='gum', k=0.02)
            s.ell(p - n * r * 0.7, r * 0.6, mat='glow', k=0.01, bone='abdomen')
            _, u, v = frame(n)
            for q in range(5):
                a = q * 1.26 + j; o = (u * math.cos(a) + v * math.sin(a)) * r * 0.5
                s.ball(p - n * r * 0.35 + o, r * 0.36, 'egg', ax=n, sc=(1.2, 1, 1), n=5, bone='abdomen')
    # fungal crown
    p, n = on(s, abc, (0, 1, 0.1)); grove(s, p, n, 0.22, 5, 0.25, 0.7, 'abdomen')
    for d, r in (((0.7, 0.8, -0.4), 0.14), ((-0.7, 0.8, 0.2), 0.15), ((-0.3, 0.7, -0.8), 0.11), ((0.5, 0.8, 0.6), 0.1)):
        p, n = on(s, abc, d); grove(s, p, n, r, 3, 0.14, 0.7, 'abdomen')
    for i in range(7):
        a = i / 7 * 6.28; d = V(math.cos(a), 0.7, math.sin(a)); p, n = on(s, abc, d); i0 = len(s.parts)
        branch(s, p, n + V(0, 0.6, -0.3), s.rng.uniform(0.25, 0.42), 0.04, 1 if i % 3 == 0 else 0, 'horn', 0.6)
        anchor_since(s, i0, p, 'abdomen')
    # spinnerets
    for i, x in enumerate((-0.08, 0.08)):
        r0 = ab1 + V(x, -0.05, 0.08)
        tendril(s, ex, 'tent' + 'CD'[i], 'abdomen', [r0, r0 + V(x, -0.1, -0.12), r0 + V(x * 2, -0.3, -0.15)], 0.035, 0.014, 2, 'root')
    P, N = s.surf(30000); own = s.owner(P).astype(str); body = np.isin(own, ['hips', 'abdomen'])
    sprigs(s, scatter(s, P, N, 14, 0.15, body & (N[:, 1] > 0.6)), 0.14)
    dangle(s, scatter(s, P, N, 16, 0.12, (own == 'abdomen') & (N[:, 1] < -0.4)), 0.22, 0.4)
    return s, add_extra(crawler_rig(hip, head, fc + V(0, -0.1, 0.2), legs, back=abc + V(0, 0.4, 0), abdomen=(ab0, ab1), thick=0.35, stride=1.2), ex)
