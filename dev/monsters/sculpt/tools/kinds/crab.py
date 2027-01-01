"""Wharf Crusher: Carapace Brood. A broad armored crab with one oversized crusher claw and a soft, glowing rear."""
from styles.carapace import *

STYLE = 'carapace'
BUDGET = 'small'
TRIS = 22000
FIT = 0.85
VOXEL = 0.0075
META = dict(stride=1.0, jawMax=0.4, gait=1.1, smooth=6)
LOOK = dict(wet=0.7, wetPatch=0.3)
PARTS = dict(molar=grad_part(0x1a2a30, 0x6a7a70, 0xa8b098, 0.35, 'chitin'))


def spike(s, *a, **kw):
    kw.setdefault('n', 7); kw.setdefault('sides', 7); s.horn(*a, **kw)


def limb(s, a, b, r0, r1, bone, flat=0.7, up=(0, 1, 0)):
    d = V(b) - V(a)
    s.cone(a, b, r0 * 0.6, r1 * 0.6, bone=bone, k=0.015)
    s.cone(a + d * 0.12, b - d * 0.06, r0, r1, bulge=r0 * 0.25, taper=0.7, sy=1.15, sz=flat, up=up, bone=bone, **CH)


def pincer(s, g, sd, arm, hinge, tip, k):
    a, b, c, t = [mx(p, g) for p in arm]; hinge, tip = mx(hinge, g), mx(tip, g)
    d = unit(t - c); up = unit(V(0.5 * g, 1, 0) - d * (V(0.5 * g, 1, 0) @ d)); side = np.cross(d, up)
    if side[0] * g < 0: side = -side
    limb(s, a, b, 0.1 * k, 0.09 * k, 'arm' + sd, 0.85)
    s.ell(b, 0.1 * k, bone='fore' + sd, k=0.02)
    s.cone(b, c, 0.1 * k, 0.13 * k, bulge=0.03 * k, bone='fore' + sd, **CH)
    # palm
    pc = lerp(c, hinge, 0.55); L = np.linalg.norm(hinge - c)
    s.ell(pc, (L * 0.7, 0.19 * k, 0.12 * k), ax=d, up=up, bone='fore' + sd, mat='plate', k=0.03)
    s.cone(c, hinge - up * 0.05 * k, 0.12 * k, 0.16 * k, sz=0.65, up=up, bone='fore' + sd, mat='plate', k=0.03)
    for o in (-0.5, 0.1, 0.6):  # ridges
        s.tube([c + side * 0.1 * k + up * o * 0.08 * k, pc + side * 0.125 * k + up * o * 0.17 * k, hinge + side * 0.11 * k + up * (o * 0.12 - 0.05) * k], [0.015, 0.03 * k, 0.012], bone='fore' + sd, **CH)
    for i in range(4):
        s.horn(lerp(c, hinge, 0.1 + 0.28 * i) + up * (0.14 + 0.03 * (i % 3 > 0)) * k, up - d * 0.3 + side * 0.2, (0.16 - 0.02 * i) * k, 0.04 * k, -d * 0.3, 'horn', flat=0.6, up=d, bone='fore' + sd)
    s.horn(b, -d + side, 0.18 * k, 0.04 * k, up * 0.3, 'horn', bone='fore' + sd)
    # fixed finger
    f0 = hinge - up * 0.14 * k; fl = np.linalg.norm(tip - hinge)
    f2 = t; f1 = lerp(f0, f2, 0.5) - up * 0.07 * k
    s.tube([f0 - d * 0.05, f1, lerp(f1, f2, 0.7)], [0.1 * k, 0.065 * k, 0.04 * k], sz=0.6, up=up, bone='hand' + sd, **CH)
    s.horn(lerp(f1, f2, 0.6), f2 - f1, fl * 0.35, 0.05 * k, up * 0.4, 'claw', flat=0.7, up=up, bone='hand' + sd)
    # moving finger
    m1 = lerp(hinge, tip, 0.5) + up * 0.1 * k
    s.tube([hinge, m1, lerp(m1, tip, 0.7)], [0.09 * k, 0.06 * k, 0.036 * k], sz=0.6, up=up, bone='claw' + sd, **CH)
    s.horn(lerp(m1, tip, 0.6), tip - m1, fl * 0.35, 0.045 * k, -up * 0.4, 'claw', flat=0.7, up=up, bone='claw' + sd)
    for i in range(5):
        u = 0.15 + 0.16 * i
        q = 2 * u * (1 - u); F = (1 - u) ** 2 * f0 + q * (2 * f1 - (f0 + f2) / 2) + u * u * f2; M = (1 - u) ** 2 * hinge + q * (2 * m1 - (hinge + tip) / 2) + u * u * tip
        spike(s, F + up * (0.07 - 0.05 * u) * k, up + d * 0.2, (0.06 - 0.006 * i) * k, 0.03 * k, mat='molar', n=4, sides=6, bone='hand' + sd)
        spike(s, M - up * (0.065 - 0.05 * u) * k, -up + d * 0.2, (0.055 - 0.006 * i) * k, 0.028 * k, mat='molar', n=4, sides=6, bone='claw' + sd)


def build(h):
    s = Sculpt((-1.75, -0.05, -1.1), (1.75, 1.5, 1.85), h, seed=7); ex = []
    s.opt.update(shell=(0x0e1c48, 0x0c5068, 0x1a7a68), edge=0x78c0a8)
    hip = V(0, 0.62, 0)
    # body mass
    s.ell(hip + [0, -0.06, 0], (0.62, 0.2, 0.48), k=0.06)
    s.ell(hip + [0, 0.08, 0.02], (0.8, 0.3, 0.6), k=0.06)
    s.ell(hip + [0, 0.18, 0.1], (0.48, 0.26, 0.4), k=0.08)
    for g in (1, -1):
        s.ell(hip + [0.45 * g, 0.08, 0.12], (0.34, 0.22, 0.32), ax=(g, 0, -0.4), k=0.06)
        s.cone(hip + [0.5 * g, 0.06, 0.1], hip + [0.98 * g, 0.12, 0.02], 0.2, 0.05, sy=0.55, k=0.05)
    s.base()
    # carapace: overlapping shields from front to back, leaving the rear soft
    plate(s, hip + [0, 0.25, 0.3], (0.3, 0.3, 0.36), (0, -0.3, -1), (0, 1, 0.3), 0.03, 2.4, nz=0.015, nf=10)
    plate(s, hip + [0, 0.3, -0.02], (0.26, 0.3, 0.3), (0, -0.1, -1), (0, 1, 0), 0.025, 2.4, nz=0.015, nf=10)
    for g in (1, -1):
        plate(s, hip + [0.5 * g, 0.2, 0.22], (0.42, 0.3, 0.26), (g, 0, -0.5), (0.3 * g, 1, 0.2), 0.03, 2.2, nz=0.015, nf=10)
        plate(s, hip + [0.45 * g, 0.18, -0.12], (0.34, 0.3, 0.18), (g, 0, -0.7), (0.3 * g, 1, -0.2), 0.025, 2.2, nz=0.015, nf=10)
        plate(s, hip + [0.4 * g, 0.0, 0.45], (0.36, 0.2, 0.14), (g, 0, -0.5), (0.4 * g, 0, 1), 0.04, 1.0, nz=0.015, nf=10)  # frontal wall
    for g in (1, -1):
        for i in range(4):  # radiating keels
            a = 0.5 + i * 0.4; d = V(math.sin(a) * g, 0, math.cos(a))
            s.drape([hip + d * 0.2 + [0, 0.5, 0], hip + d * 0.45 + [0, 0.45, 0], hip + d * 0.75 + [0, 0.3, 0]], [0.02, 0.04, 0.015], off=0.04, **CH)
    # rim spines
    for g in (1, -1):
        for i in range(7):
            a = 0.35 + i * 0.24; d = V(math.sin(a) * g, 0.05, math.cos(a)); p, n = on(s, hip + [0, 0.06, 0], d)
            big = i == 5
            s.horn(p, d + [0, 0.25, 0.3], 0.42 if big else 0.14 + 0.02 * i, 0.08 if big else 0.045, (0, 0.2, 0.3), 'horn', flat=0.5, up=(0, 0.3, 1), bone='hips')
        for i in range(4):  # dorsal spines
            p, n = on(s, hip + [0.12 * g + 0.13 * g * i, 0, 0.25 - 0.1 * i], (0.2 * g, 1, 0))
            s.horn(p, n + [0.2 * g, 0, -0.6], 0.2 - 0.03 * i, 0.05, (0, -0.1, -0.4), 'horn', flat=0.5, up=(0, 0, 1), bone='hips')
    for i in range(3):
        p, n = on(s, hip + [0, 0, 0.3 - 0.2 * i], (0, 1, 0)); s.horn(p, (0, 1, -0.7), 0.26 - 0.05 * i, 0.06, (0, -0.2, -0.4), 'horn', flat=0.45, up=(0, 0.5, 1), bone='hips')
    # exposed rear: ribbed membrane and glowing gill sacs
    for i in range(7):
        x = (i - 3) * 0.11; p, n = on(s, hip + [x * 0.6, 0.0, -0.1], (x, 0.3, -1))
        s.sub('ell', p, (0.05, 0.11 - abs(i - 3) * 0.015, 0.03), ax=n, mat='glow', k=0.012)
    for i in range(3):
        band(s, hip + [0, -0.25, 0.2 - 0.18 * i], (0, 0, -1), (0, -1, 0), 0.07, 0.16, 0.015, 2.5)

    # face
    s.bone = 'head'; fc = hip + [0, 0.0, 0.5]
    s.ell(fc, (0.24, 0.16, 0.16), mat='plate', k=0.04)
    s.cone(fc + [0, 0.14, -0.05], fc + [0, 0.1, 0.26], 0.14, 0.03, sy=0.4, sz=1.6, **CH)
    s.sub('ell', fc + [0, -0.07, 0.16], (0.13, 0.09, 0.1), mat='gum', k=0.015)
    for g, sd in ((1, 'L'), (-1, 'R')):
        # eye stalks
        e0 = fc + [0.1 * g, 0.06, 0.1]; e1 = fc + [0.2 * g, 0.24, 0.2]
        s.cone(e0, e1, 0.035, 0.025, bone='ant' + sd + '0', **CH); s.ball(e1 + [0.01 * g, 0.03, 0.01], 0.045, 'eye', ax=(0.3 * g, 0.4, 1), sc=(1.2, 1, 1), bone='ant' + sd + '0')
        ex.append((['ant' + sd + '0'], 'head', [e0, e1]))
        eyes(s, fc + [0.2 * g, 0.0, 0.1], (g * 0.6, 0, 1), 0.025, 2, 0.05)
        mandible(s, ex, fc + [0.12 * g, -0.1, 0.1], g, 0.24, (0, -0.3, 1), 'jaw' + sd)
        teeth(s, fc + [0.08 * g, 0.0, 0.15], fc + [0.02 * g, 0.01, 0.17], 3, 0.06, 0.014, (0, -1, 0.2), bone='head')
    s.bone = 'hips'

    legs = []
    for i, z in enumerate((0.18, 0.0, -0.17, -0.32)):
        f = (1.2 - i) * 0.28; L = 1 - 0.07 * i
        a = V(0.5 - 0.05 * i, 0.5, z); b = V(a[0] + 0.55 * L, 0.92 - 0.04 * i, z + f * 0.5)
        c = V(a[0] + 0.9 * L, 0.5, z + f * 0.9); t = V(a[0] + 1.02 * L, 0.02, z + f * 1.1)
        legs.append([a, b, c, t])
    for g, sd in ((1, 'L'), (-1, 'R')):
        for i, l in enumerate(legs):
            a, b, c, t = [mx(p, g) for p in l]; n = f'leg{i}{sd}'; out = unit((t - a) * [1, 0, 1])
            limb(s, a - out * 0.1, b, 0.1, 0.075, n + 'a'); limb(s, b, c, 0.08, 0.055, n + 'b')
            s.ell(b, 0.06, bone=n + 'b', k=0.01); s.ell(c, 0.045, bone=n + 'c', k=0.01)
            s.cone(c, lerp(c, t, 0.4), 0.05, 0.04, bone=n + 'c', **CH)
            s.horn(lerp(c, t, 0.3), t - c, np.linalg.norm(t - c) * 0.72, 0.045, -out * 0.1, 'claw', flat=0.7, up=out, bone=n + 'c')
            s.horn(b + [0, 0.04, 0], out + [0, 0.8, 0], 0.18, 0.04, out * 0.4, 'horn', flat=0.6, up=(0, 1, 0), bone=n + 'b')
            for j in range(2): s.horn(lerp(a, b, 0.5 + 0.25 * j) + [0, 0.08, 0], out * 0.5 + [0, 1, 0], 0.1, 0.028, out * 0.3, 'horn', n=6, sides=6, bone=n + 'a')

    arm = [V(0.42, 0.52, 0.36), V(0.92, 0.62, 0.55), V(0.95, 0.72, 0.8), V(0.45, 0.62, 1.6)]
    hinge, tip = V(0.8, 0.9, 1.08), V(0.5, 0.9, 1.62)
    pincer(s, -1, 'R', arm, hinge, tip, 1.4); pincer(s, 1, 'L', arm, hinge, tip, 1.1)
    r = crawler_rig(hip, fc - [0, 0, 0.15], fc + [0, -0.07, 0.25], legs, back=hip + [0, 0.4, 0], arms=arm, claws=(hinge, tip), thick=0.4)
    return s, add_extra(r, ex)
