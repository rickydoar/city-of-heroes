"""Bombardier Scarab: Cinderborn. A basalt-shelled beetle with a furnace in its abdomen."""
from styles.cinderborn import *
from styles.cinderborn import shade as base_shade

STYLE = 'cinderborn'
BUDGET = 'small'
FIT = 0.9
META = dict(stride=1.0, jawMax=0.45, gait=1.2, smooth=4, lift=0.35, bounds=(1.1, 1.3, 1.3))
OB = dict(mat='obs', k=0.012)


def wing(u, v):
    n = pnoise(u, v, 4, 2); vein = ss(0.06, 0.0, np.abs(np.sin(v * 14 + u * 3 + n * 2))) * (1 - u * 0.5)
    edge = ss(0.15, 0.0, v)
    return dict(alb=mix(C(0x2a1a14), C(0x8a3a14), np.clip(vein + edge, 0, 1)), rough=0.35, h=vein, emi=heat(np.clip(vein * 0.55 + edge * 0.6 + (1 - u) * 0.25 * n, 0, 1)))


PARTS = dict(wing=wing)


def shade(sf):
    r = base_shade(sf, 'beetle')
    # molten chevrons across the wing cases
    m = sf.on('shell'); P = sf.P; n = sf.nz(8, 3, seed=31)
    x = np.abs(P[:, 0]); z = P[:, 2] + x * 0.7 + (n - 0.5) * 0.12
    chev = ss(0.022, 0.004, np.abs((z * 4.2) % 1 - 0.5) / 4.2) * ss(0.06, 0.14, x) * ss(0.62, 0.7, P[:, 1]) * m
    seam = ss(0.05, 0.0, x) * m * ss(0.6, 0.8, P[:, 1])
    k = np.clip(chev + seam, 0, 1)
    r['alb'] = mix(r['alb'], C(0xb03810), k); r['emi'] = r['emi'] + heat(k * 0.7); r['h'] = r['h'] - k * 0.006
    return r


def build(h):
    s = Sculpt((-1.15, -0.05, -1.35), (1.15, 1.5, 1.35), h, seed=11); ex = []
    hip = V(0, 0.55, 0.05)
    # abdomen furnace under the cases
    s.ell(hip + [0, -0.02, -0.35], (0.62, 0.26, 0.42), ax=(0, 0, 1), mat='skin', k=0.05, nz=0.02, nf=10)
    for i in range(6):
        z = 0.05 - 0.17 * i; w = 0.44 - 0.012 * i * i
        s.ell(hip + [0, -0.06, z - 0.05], (0.07, 0.25 - 0.006 * i * i, w), ax=(0, 0, 1), mat='rock', k=0.01)
    s.ell(hip + [0, -0.05, 0.3], (0.3, 0.22, 0.36), ax=(0, 0, 1), k=0.05)
    # wing cases
    for g, sd in ((1, 'L'), (-1, 'R')):
        b = 'shell' + sd
        s.ell(V(0.2 * g, 0.66, -0.38), (0.7, 0.32, 0.32), ax=(-0.08 * g, -0.12, -1), mat='rock', bone=b, k=0.02, nz=0.02, nf=7)
        s.cone(V(0.3 * g, 0.62, 0.1), V(0.42 * g, 0.55, -0.6), 0.16, 0.14, mat='rock', bone=b, k=0.05)
    # pronotum
    s.ell(V(0, 0.68, 0.36), (0.28, 0.27, 0.48), ax=(0, -0.25, 1), mat='rock', k=0.03)
    s.base()
    armor(s, 6.0, 0.035, 0.06, thin=())
    # split the cases and hollow beneath them
    s.sub('box', V(0, 0.95, -0.5), (0.012, 0.25, 0.7), rnd=0.005, mat='core', k=0.01)
    for g, sd in ((1, 'L'), (-1, 'R')):
        b = 'shell' + sd
        for j, x in enumerate((0.14, 0.3, 0.44)):
            s.drape([V(x * g, 1.0, 0.12), V((x + 0.04) * g, 1.0, -0.35), V(x * 0.8 * g, 0.9, -0.8), V(x * 0.4 * g, 0.6, -1.05)], [0.02, 0.035, 0.03, 0.012], off=0.02, bone=b, **OB)
        for i in range(4):
            p, n = on(s, V(0.2 * g, 0.6, 0.0 - 0.24 * i), (0.5 * g, 1, 0))
            spires(s, p, n + [0, 0.2, -0.8], 0.26 - 0.04 * i, 0.05, 2, bone=b)
        p, n = on(s, V(0.2 * g, 0.6, 0.05), (g, 0.5, 0.3)); spires(s, p, (g, 0.6, 0.3), 0.28, 0.06, 3, bone=b)
        p, n = on(s, V(0, 0.62, 0.36), (g, 0.5, 0.4)); spires(s, p, (g, 0.7, 0.8), 0.3, 0.055, 2, bone='hips')
    # pronotal horn reaching over the head
    s.sweep(spline([V(0, 0.85, 0.3), V(0, 1.02, 0.5), V(0, 1.08, 0.75), V(0, 1.0, 0.95)], 14), [0.11, 0.08, 0.05, 0.005], 'horn', sides=9, ridge=0.1, nr=5, rough=0.05, rings=0.05, bone='hips')
    # exhaust vent at the tail
    s.cone(V(0, 0.45, -0.9), V(0, 0.42, -1.12), 0.12, 0.08, bone='hips', **OB)
    s.sub('cone', V(0, 0.43, -1.05), V(0, 0.41, -1.25), 0.05, 0.07, mat='core', k=0.01)

    # head
    s.bone = 'head'; hc = V(0, 0.52, 0.68)
    s.ell(hc, (0.2, 0.16, 0.24), ax=(0, -0.2, 1), mat='obs', k=0.03)
    s.cone(hc + [0, 0.05, 0.05], hc + [0, 0.0, 0.28], 0.16, 0.08, sy=0.6, sz=1.3, **OB)
    s.sub('ell', hc + [0, -0.1, 0.2], (0.12, 0.06, 0.12), mat='core', k=0.015)
    # great forked horn
    hp_ = spline([hc + [0, 0.05, 0.15], hc + [0, 0.12, 0.42], hc + [0, 0.32, 0.62], hc + [0, 0.55, 0.62]], 16)
    s.sweep(hp_, [0.12, 0.1, 0.07, 0.045], 'horn', sides=8, ridge=0.15, nr=4, rough=0.06, rings=0.06, flat=0.6, up=(0, 1, -1), bone='head')
    for g, sd in ((1, 'L'), (-1, 'R')):
        s.horn(hp_[-2], (0.7 * g, 1, -0.2), 0.28, 0.05, (-0.3 * g, 0, -0.4), 'horn', bone='head')
        s.horn(hp_[8] + [0.04 * g, 0, 0], (g, 0.6, 0.2), 0.12, 0.03, (0, 0.4, 0), 'horn', n=6, bone='head')
        e = hc + [0.19 * g, 0.03, 0.1]; d = unit((g, 0.2, 0.6))
        s.sub('ell', e, (0.07, 0.05, 0.07), ax=d, mat='socket', k=0.01); s.ball(e - d * 0.02, 0.05, 'eye', ax=d, sc=(0.8, 1.2, 0.8), bone='head')
        s.cone(hc + [0.08 * g, 0.1, 0.2], hc + [0.26 * g, 0.12, 0.0], 0.03, 0.06, sy=0.6, **OB)
        r0 = hc + [0.13 * g, -0.1, 0.14]; pts = [r0, r0 + [0.14 * g, -0.04, 0.16], r0 + [0.1 * g, -0.04, 0.34], r0 + [-0.06 * g, 0.0, 0.44]]
        s.cone(r0, lerp(r0, pts[1], 0.6), 0.05, 0.04, bone='jaw' + sd, **OB)
        s.blade(pts, [0.05, 0.06, 0.04, 0.003], 'tooth', th=0.4, up=(g, 0, 0), bone='jaw' + sd)
        ex.append((['jaw' + sd], 'head', [r0, pts[3]]))
        a0 = hc + [0.2 * g, 0.0, 0.05]
        s.sweep(spline([a0, a0 + [0.15 * g, 0.08, 0.1], a0 + [0.25 * g, 0.1, 0.28]], 8), [0.015, 0.012, 0.03], 'claw', sides=6, bone='head')
    s.bone = 'hips'

    legs = []
    for i, (z, f) in enumerate(((0.38, 0.45), (0.08, 0.0), (-0.22, -0.5))):
        legs.append([V(0.28, 0.42, z), V(0.68, 0.62, z + f * 0.5), V(0.88, 0.16, z + f * 0.9), V(0.98, 0.02, z + f * 1.1)])
    for g, sd in ((1, 'L'), (-1, 'R')):
        for i, l in enumerate(legs):
            a, b, c, t = [mx(p, g) for p in l]; n = f'leg{i}{sd}'; out = unit((t - a) * [1, 0, 1])
            s.cone(a - out * 0.1, b, 0.07, 0.05, bone=n + 'a', mat='core', k=0.02)
            s.cone(lerp(a, b, 0.15), lerp(a, b, 0.9), 0.12, 0.085, bulge=0.035, sz=0.75, bone=n + 'a', mat='rock', k=0.01, nz=0.02, nf=12)
            s.ell(b, 0.08, bone=n + 'b', **OB)
            s.cone(b, c, 0.085, 0.055, bulge=0.015, taper=0.6, sz=0.7, up=out, bone=n + 'b', **OB)
            spires(s, b + [0, 0.04, 0], out + [0, 1, 0], 0.16, 0.04, 1, bone=n + 'b')
            for j in range(3): s.horn(lerp(b, c, 0.25 + 0.25 * j) + out * 0.05, out + [0, 0.2, 0], 0.09, 0.022, (0, -0.3, 0), 'claw', n=5, sides=5, bone=n + 'b')
            s.cone(c, lerp(c, t, 0.7), 0.05, 0.035, bone=n + 'c', **OB)
            for o in (-1, 1):
                sd2 = np.cross(out, (0, 1, 0)) * o
                s.horn(lerp(c, t, 0.6), out + sd2 * 0.5 - [0, 0.2, 0], 0.12, 0.025, (0, -0.4, 0), 'claw', n=6, sides=6, bone=n + 'c')

    r = crawler_rig(hip, hc - [0, 0, 0.15], hc + [0, -0.1, 0.32], legs, back=V(0, 1.0, -0.3), thick=0.35)
    r.sym(['shell{}'], 'hips', [V(0.12, 0.85, 0.2), V(0.25, 0.7, -1.0)])
    W = [V(0.25, 0.8, 0.0), V(0.75, 0.95, 0.05), V(1.25, 1.0, -0.05), V(1.75, 0.95, -0.3)]
    add_wings(r, W, 'hips', tuck=True, flap=0.5, flapRate=34)
    for g, sd in ((1, 'L'), (-1, 'R')):
        A = [mx(p, g) for p in W]; B = [mx(p, g) for p in (V(0.3, 0.78, -0.5), V(0.75, 0.88, -0.75), V(1.3, 0.93, -0.7), V(1.72, 0.94, -0.38))]
        bones = ['wing' + sd, 'wfore' + sd, 'whand' + sd]
        s.sheet(A, B, 'wing', bones, n=14, m=8, sag=0.05)
        s.sweep(spline(A, 12), [0.03, 0.02, 0.006], 'claw', sides=6); s.parts[-1]['skin'] = bones
    return s, add_extra(r, ex)
