"""Culvert Crocodile: Cinderborn. A long, low crocodile armored in basalt scutes over a molten core."""
from styles.cinderborn import *
from styles import cinderborn as S
from kinds._mid import *

STYLE = 'cinderborn'
BUDGET = 'medium'
FIT = 0.92
META = dict(leanAmt=0.2, stance=dict(crouch=0.0, rear=0.15), stride=1.1, jawMax=0.4, roll=True)
O = dict(mat='obs', k=0.012)
PARTS = dict(tooth=grad_part(0x5a2a18, 0x8a7a68, 0xd8ccb8, 0.3, 'bone', amt=0.3, emi=lambda u, v, t: heat(ss(0.25, 0, v) * 0.4)))


def shade(sf):
    r = S.shade(sf, 'croc')
    # the gullet burns at the throat and cools toward the snout
    n = sf.nz(12, 3, seed=5); deep = ss(1.35, 0.8, sf.P[:, 2]); e = noise(sf.warp(8, 0.08), 14, 1, 3)
    t = np.clip(deep ** 1.5 * (0.2 + 0.6 * n) + ss(0.06, 0, e) * 0.4, 0, 1)
    over(r, sf.is_('core') * sf.on('head', 'jaw'), emi=heat(0.4 + 0.4 * n))
    return over(r, sf.is_('gum'), alb=mix(C(0x241210), C(0x8a2a10), t), rough=0.4, h=n * 0.006 - ss(0.06, 0, e) * 0.004, emi=heat(t * 0.7))


def build(h):
    s = Sculpt((-0.95, -0.04, -1.85), (0.95, 0.95, 1.7), h)
    s.opt.update(rock=(0x1a1c1a, 0x3a3a36, 0x6e6a5e))
    y = 0.3
    hip, spine, chest, neck, head = V(0, y, -0.45), V(0, y + 0.02, -0.12), V(0, y + 0.02, 0.22), V(0, y + 0.01, 0.5), V(0, y + 0.03, 0.72)
    tail = [V(0, y, -0.68), V(0, y - 0.05, -0.95), V(0, y - 0.11, -1.22), V(0, y - 0.17, -1.48), V(0, y - 0.2, -1.72)]
    rear = [V(0.2, y - 0.02, -0.48), V(0.46, y + 0.04, -0.36), V(0.5, 0.1, -0.5), V(0.54, 0.04, -0.4)]
    front = [V(0.2, y - 0.02, 0.3), V(0.44, y + 0.02, 0.22), V(0.48, 0.1, 0.32), V(0.52, 0.04, 0.42)]
    tb = [f'tail{i}' for i in range(4)]
    s.k = 0.06
    s.tube([tail[0], hip, spine, chest, neck, head], [0.2, 0.25, 0.29, 0.28, 0.23, 0.2], n=18, sy=0.75, sz=1.15, bones=['hips', 'hips', 'spine', 'spine', 'chest', 'neck'])
    s.tube([hip] + tail, [0.22, 0.19, 0.14, 0.1, 0.06, 0.02], n=18, sy=1.05, sz=0.8, bones=['hips'] + tb, k=0.05)
    for g, sd in sides():
        for (a, b, c), ch, r in ((('thigh', 'shin', 'foot'), rear, 1.3), (('arm', 'fore', 'hand'), front, 1.15)):
            p0, p1, p2, p3 = [mx(p, g) for p in ch]
            s.cone(p0, p1, 0.12 * r, 0.08 * r, bulge=0.02, bone=a + sd, k=0.05)
            s.cone(p1, p2, 0.08 * r, 0.055 * r, bone=b + sd, k=0.03)
            s.cone(p2, p3, 0.055 * r, 0.05 * r, bone=c + sd, k=0.03)
            foot(s, p3, g, c + sd, 1.0 * r, 4, 0.08, 1.3, fwd=(0.4 * g, 0, 1))
    s.base()
    armor(s, 6.0, 0.035, 0.075)

    # skull: broad flat wedge with a long snout
    c = head + V(0, 0.0, 0.05); hd = unit((0, 0.14, 1)); hu = unit(np.cross(hd, (1, 0, 0)))
    K = 1.2; hp = lambda x, yy, z: c + (V(x, 0, 0) + hu * yy + hd * z) * K
    gape = 0.22; jd = unit(hd * math.cos(gape) - hu * math.sin(gape)); ju = unit(np.cross(jd, (1, 0, 0)))
    j0 = hp(0, -0.06, -0.06); jp = lambda x, yy, z: j0 + (V(x, 0, 0) + ju * yy + jd * z) * K
    L = 0.62
    wz = lambda t: np.interp(t, [0, 0.25, 0.5, 0.75, 0.9, 1], [0.19, 0.16, 0.125, 0.115, 0.095, 0.1])
    s.bone = 'head'
    s.box(hp(0, 0.04, 0.04), (0.19, 0.11, 0.2), rnd=0.06, ax=hd, up=hu, mat='obs', k=0.04)
    zs = np.linspace(0.05, L, 8)
    s.tube([hp(0, 0.0, z) for z in zs], [wz(z / L) * K for z in zs], n=16, sy=0.62, sz=1.05, up=hu, mat='obs', k=0.03)
    s.ell(hp(0, 0.04, L - 0.03), (0.07, 0.05, 0.08), ax=hd, up=hu, **O)  # nostril boss
    s.tube([hp(0, 0.12, -0.1), hp(0, 0.1, 0.2), hp(0, 0.05, L - 0.1)], [0.03, 0.025, 0.012], sz=0.7, up=hu, **O)
    s.sub('box', hp(0, -0.13, 0.42), (0.5, 0.11, 0.4), rnd=0.01, ax=hd, up=hu, k=0.01)
    s.sub('cone', hp(0, -0.03, 0.1), hp(0, -0.03, L - 0.04), 0.15, 0.07, sy=0.35, sz=1.1, up=hu, mat='gum', k=0.01)
    for g, sd in sides():
        s.cone(hp(0.15 * g, 0.0, 0.1), hp(0.22 * g, -0.03, -0.14), 0.08, 0.07, **O)  # jowl
        s.cone(hp(0.06 * g, 0.1, 0.2), hp(0.12 * g, 0.15, 0.0), 0.03, 0.06, sy=0.7, up=hu, **O)  # brow
        s.sub('ell', hp(0.15 * g, 0.09, 0.1), (0.06, 0.035, 0.05), ax=hd, up=hu, mat='socket', k=0.008)
        s.ball(hp(0.135 * g, 0.09, 0.1), 0.03, 'eye', ax=unit(V(g, 0.3, 0.6)), bone='head')
        s.sub('ell', hp(0.03 * g, 0.08, L - 0.02), 0.016, mat='socket', k=0.005)
        curve(s, [hp(0.11 * g, 0.1, -0.06), hp(0.2 * g, 0.2, -0.2), hp(0.24 * g, 0.26, -0.38), hp(0.2 * g, 0.28, -0.52)], [0.055, 0.042, 0.025, 0.004], 'horn', 12, 8, ridge=0.1, nr=5, bone='head')
        for i in range(3): spike(s, hp(0.23 * g, -0.02 + 0.03 * i, -0.1 + 0.08 * i), (g, 0.2, -1), 0.16 - 0.03 * i, 0.03, up=(0, 1, 0), bone='head')
        for i in range(4): spike(s, hp(0.05 * g, 0.07 - 0.008 * i, 0.26 + 0.08 * i), (0.3 * g, 1, -0.5), 0.05, 0.018, n=4, sd=5, bone='head')
    # lower jaw
    s.sub('ell', hp(0, -0.1, 0.05), (0.14, 0.1, 0.16), ax=hd, up=hu, mat='core', k=0.02)
    s.tube([jp(0, -0.03, z + 0.06) for z in zs], [wz(z / L) * 0.92 * K for z in zs], n=16, sy=0.48, sz=1.05, up=ju, mat='obs', k=0.02, bone='jaw')
    for g in (1, -1): s.cone(jp(0.15 * g, -0.03, 0.0), jp(0.12 * g, -0.03, 0.25), 0.05, 0.04, bone='jaw', **O)
    s.sub('box', jp(0, 0.09, 0.5), (0.5, 0.11, 0.4), rnd=0.01, ax=jd, up=ju, k=0.01)
    s.sub('cone', jp(0, 0.0, 0.15), jp(0, 0.0, L), 0.13, 0.06, sy=0.35, sz=1.1, up=ju, mat='gum', k=0.01)
    s.cone(jp(0, -0.01, 0.12), jp(0, -0.01, 0.4), 0.06, 0.02, sy=0.3, sz=1.2, up=ju, mat='core', k=0.005, bone='jaw')
    for g in (1, -1):
        for i in range(11):
            t = 0.18 + i * 0.08; z = t * L; w = wz(t) * 0.95; big = 1.6 if i in (3, 7, 10) else 1.0
            spike(s, hp(g * w, -0.025, z), -hu + V(0.15 * g, 0, 0), 0.065 * big * s.rng.uniform(0.7, 1.15), 0.018 * big, -hd * 0.2, mat='tooth', flat=1, n=5, sd=6, bone='head')
            if i < 10: spike(s, jp(g * w * 0.88, -0.01, z + 0.09), ju + V(0.2 * g, 0, 0), 0.055 * (1.5 if i == 9 else 1) * s.rng.uniform(0.7, 1.15), 0.016, -jd * 0.2, mat='tooth', flat=1, n=5, sd=6, bone='jaw')
    s.displace({'obs': (0.008, 14, 2, 1)})

    # rows of keeled scutes
    J = dict(hip=hip, spine=spine, chest=chest, neck=neck, head=head, rear=rear, front=front, tail=tail, nose=hp(0, 0, L), jaw=jawpts(j0, jp(0, -0.03, L)))
    for i, z in enumerate(np.linspace(0.62, -0.7, 12)):
        k = math.exp(-((z - 0.15) / 0.5) ** 2); bn = bone_at(J, z)
        for row, x in enumerate((0.08, 0.22)):
            for g in (1, -1):
                p, n = on(s, (x * g * 0.8, y, z + 0.05 * row), (x * g * 2, 1, 0))
                sz = (0.055 - 0.01 * row) * (0.8 + 0.4 * k)
                s.box(p, (sz, 0.03, sz * 0.9), rnd=0.015, ax=(0, 0, 1), up=n, bone=bn, nz=0.012, nf=14, **O)
                if row == 0: fin(s, p + n * 0.02, n + V(0.15 * g, 0, -0.3), 0.08 + 0.16 * k, 0.04 + 0.02 * k)
                elif i % 2 == 0: s.shard(p + n * 0.02, n + V(0, 0, -0.4), 0.06 + 0.08 * k, 0.03, 'horn', sides=5, tip=0.5)
        if i % 2 == 1 and -0.4 < z < 0.3:
            for g in (1, -1):
                p, n = on(s, (0, y, z), (g, 0.15, 0)); s.sub('ell', p, (0.05, 0.025, 0.05), ax=(0, 0, 1), mat='core', k=0.01)
    tp = spline(tail, 16)
    for i in range(15):
        t = i / 15; r = 0.19 * (1 - t) + 0.02; bn = tb[min(3, i * 4 // 15)]
        for g in ((1, -1) if i < 6 else (0,)):
            p = tp[i] + V(g * r * 0.4, r * 0.85, 0)
            fin(s, p, (0.2 * g, 1, -0.5), 0.2 * (1 - t * 0.6) + 0.03, 0.045 * (1 - t * 0.5), bone=bn)
    s.shard(tp[-2], (0, 0.1, -1), 0.16, 0.04, 'horn', sides=5, tip=0.6, bone='tail3')
    for g, sd in sides():
        for (a, b), ch in ((('thigh', 'shin'), rear), (('arm', 'fore'), front)):
            p0, p1, p2 = [mx(p, g) for p in ch[:3]]
            plate(s, lerp(p0, p1, 0.7) + V(0, 0.08, 0), (0.14, 0.1, 0.1), p1 - p0, (0, 1, 0), 0.04, 0.6, 'obs', a + sd, nz=0.02, nf=10)
            plate(s, lerp(p1, p2, 0.4) + V(0.06 * g, 0, 0), (0.1, 0.08, 0.08), p2 - p1, (g, 0, 0), 0.03, 0.6, 'obs', b + sd, nz=0.015, nf=10)
            spires(s, p1 + V(0.04 * g, 0.06, 0), (g * 0.6, 1, -0.5), 0.12, 0.035, 3, bone=a + sd)
    return s, body_rig(J, 0.25)
