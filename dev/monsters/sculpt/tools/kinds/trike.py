"""Siege Hornback: Carapace."""
from kinds._late import *
from styles import carapace as S

STYLE = 'carapace'
BUDGET = 'large'
VOXEL = 0.008
FIT = 0.55
META = dict(leanAmt=0.6, stance=dict(crouch=0.05, rear=0.08), stride=1.7, jawMax=0.35)
GLOW = 0xb8f040
PARTS = dict(horn=grad_part(0x0a1a2a, 0x14505a, 0xb0b090, 0.32, 'chitin', amt=0.5, bump=0.6, metal=0.2, rings=18),
             ram=grad_part(0x1a2a2a, 0x8a8a70, 0xe0dcc0, 0.35, 'chitin', amt=0.5, bump=0.8, rings=22))


def build(h):
    s = grid(h, 1.1, 2.4, -2.2, 2.2)
    s.opt.update(shell=(0x0c2440, 0x0e5658, 0x1c7a58), edge=0x70b8a0, membrane=(0x1a1414, 0x4a3a34, 0x8a7060), glow=GLOW)
    J = dict(hip=V(0, 1.05, -0.6), spine=V(0, 1.08, -0.2), chest=V(0, 1.02, 0.25), neck=V(0, 0.95, 0.65), head=V(0, 0.95, 0.95),
             rear=[V(0.3, 1.0, -0.62), V(0.36, 0.58, -0.42), V(0.34, 0.22, -0.66), V(0.34, 0.05, -0.58)],
             front=[V(0.32, 0.92, 0.38), V(0.44, 0.52, 0.28), V(0.4, 0.18, 0.42), V(0.4, 0.05, 0.48)],
             tail=[V(0, 1.02, -0.95), V(0, 0.9, -1.3), V(0, 0.75, -1.6), V(0, 0.68, -1.85)])
    s.k = 0.1
    s.tube([V(0, 1.0, -1.0), J['hip'] + [0, -0.05, 0], J['spine'] + [0, -0.12, 0], J['chest'] + [0, -0.1, 0], J['neck'] + [0, -0.05, -0.05]], [0.25, 0.4, 0.48, 0.44, 0.3], n=16, sy=1.05, sz=0.95,
           bones=['hips', 'hips', 'spine', 'spine', 'chest', 'chest'])
    s.cone(J['neck'] + [0, -0.05, -0.1], J['head'], 0.3, 0.24, bone='neck')
    s.ell(J['neck'] + [0, 0.1, 0.1], (0.3, 0.25, 0.28), ax=(0, 0, 1), bone='neck')
    tn = ['tail0', 'tail1', 'tail2']
    s.tube([J['hip']] + J['tail'], [0.3, 0.24, 0.16, 0.1, 0.05], n=14, bones=['hips'] + tn, k=0.08)
    for g, sd in SIDES:
        a, b, c, d = limb(s, g, sd, ('thigh', 'shin', 'foot'), J['rear'], (0.24, 0.15, 0.12, 0.13), 1.0, 0.05, flat=0.9)
        foot(s, g, d, 0.15, 'foot' + sd, 3, 0.5, 1.0, 'ram', flat=1.1)
        a, b, c, d = limb(s, g, sd, ('arm', 'fore', 'hand'), J['front'], (0.2, 0.14, 0.11, 0.12), 1.0, 0.05, flat=0.9)
        foot(s, g, d, 0.14, 'hand' + sd, 3, 0.5, 1.0, 'ram', flat=1.1)
        s.mus(J['chest'] + V(0.2 * g, 0.3, -0.05), a, 0.2, sy=0.7, up=(g, 0, 0), k=0.06, bone='chest')
    s.base()
    # overlapping dorsal tergites
    sp = [J['tail'][3], J['tail'][2], J['tail'][1], J['tail'][0], J['hip'], J['spine'], J['chest'], J['neck']]
    P, T = along(sp, 13); names = nearest(P, sp, ['tail2', 'tail1', 'tail0', 'hips', 'hips', 'spine', 'chest'])
    for i in range(12):
        t = i / 11; c = P[i]; ax = -T[i]; R = 0.12 + 0.42 * ss(0.1, 0.55, t)
        band(s, c + [0, R * 0.75, 0], ax, (0, 1, 0), 0.1, R * 0.85 + 0.08, 0.025, 3.0, bone=names[i], rnd=0.05, nz=0.02, nf=8)
        p, _ = on(s, c, (0, 1, 0)); k = math.sin(math.pi * (0.15 + 0.8 * t))
        spike(s, p + ax * 0.05, (0, 1, -0.7), 0.15 + 0.3 * k, 0.06 + 0.05 * k, (0, -0.2, -0.3), flat=0.4, bone=names[i])
        if 0.3 < t < 0.98:
            for g, _ in SIDES:
                q, n = on(s, c, (g * 0.8, 0.6, 0)); spike(s, q, (g * 0.8, 0.6, -0.7), 0.22 * k + 0.05, 0.05, (0, 0, -0.3), bone=names[i])
    tp = J['tail'][3]
    s.ell(tp, (0.16, 0.11, 0.13), ax=(0, 0, 1), bone='tail2', **S.CH)
    for d in ((1, 0.2, -0.3), (-1, 0.2, -0.3), (0.6, 0.8, -0.5), (-0.6, 0.8, -0.5), (0, 0.1, -1)): spike(s, tp + V(d) * 0.08, d, 0.3, 0.05, (0, 0.1, -0.3), 'horn', flat=0.8, bone='tail2')
    for g, sd in SIDES:
        a, b, c, d = [mx(p, g) for p in J['rear']]; sh, el, wr, pw = [mx(p, g) for p in J['front']]
        S.seg(s, a, b, 0.24, 'thigh' + sd, 2, (g, 0.2, 0.3), 0.45, 0.05)
        S.seg(s, b, c, 0.14, 'shin' + sd, 2, (g * 0.5, 0, 1), 0.7, 0.04)
        S.seg(s, sh, el, 0.2, 'arm' + sd, 2, (g, 0.3, 0.4), 0.6, 0.06)
        S.seg(s, el, wr, 0.14, 'fore' + sd, 2, (g * 0.6, 0, 1), 0.8, 0.05)
        spike(s, el + V(0.1 * g, 0.03, -0.08), (g * 0.6, 0.5, -1), 0.3, 0.06, (0, 0.3, -0.2), bone='fore' + sd)
        spike(s, b + V(0.08 * g, 0.03, 0.1), (g * 0.5, 0.6, 1), 0.18, 0.05, (0, 0.4, 0), bone='shin' + sd)
        for i in range(3): plate(s, lerp(sh, J['chest'] + [0.3 * g, 0.25, 0], 0.6 - 0.4 * i) + [0.15 * g, 0, 0.05], (0.2, 0.2, 0.26), (0, -1, 0), (g, 0.3, 0.2), 0.03, 2.6, 'plate', 'chest', rnd=0.03)
        # exposed flank with glowing vents
        for i in range(5):
            c0 = lerp(J['hip'], J['chest'], 0.3 + i * 0.1) + [0, -0.25, 0]
            p, n = on(s, c0, (g, -0.05 + 0.1 * (i % 2), 0))
            s.ell(p - n * 0.01, (0.07, 0.025, 0.022), ax=(0, 1, 0.3), up=n, mat='glow', k=0.012, bone=torso_bone(J, c0))
    # head
    hp, jp, hd, hu, jd, ju, j0 = head_frame(J['head'] + V(0, 0, 0.05), 1.0, 0.3, gape=0.22, hinge=(0, -0.12, 0.05))
    A = dict(mat='plate', k=0.04, bone='head')
    s.ell(hp(0, 0.0, 0.1), (0.3, 0.24, 0.26), ax=hd, up=hu, **A)
    s.cone(hp(0, 0.0, 0.25), hp(0, -0.12, 0.78), 0.22, 0.1, sy=1.15, sz=0.75, up=hu, **A)
    s.tube([hp(0, 0.25, 0.0), hp(0, 0.22, 0.35), hp(0, 0.05, 0.75)], [0.04, 0.05, 0.03], sz=0.6, mat='plate', k=0.02, bone='head')
    s.sub('cone', hp(0, -0.25, 0.25), hp(0, -0.27, 0.8), 0.13, 0.08, sy=0.5, up=hu, mat='gum', k=0.015)
    s.cone(jp(0, -0.06, 0.05), jp(0, -0.1, 0.68), 0.15, 0.06, sy=0.6, sz=1.0, up=ju, mat='plate', k=0.03, bone='jaw')
    s.sweep(spline([hp(0, -0.1, 0.72), hp(0, -0.16, 0.9), hp(0, -0.32, 0.95)], 10), [0.11, 0.09, 0.005], 'ram', sides=10, flat=0.7, up=hu, bone='head')
    s.sweep(spline([jp(0, -0.1, 0.62), jp(0, -0.08, 0.76), jp(0, 0.0, 0.82)], 8), [0.07, 0.05, 0.005], 'ram', sides=8, flat=0.7, up=ju, bone='jaw')
    # frill: a broad curved shield
    fc = hp(0, 0.12, -0.02); fu = unit(hu * 0.8 - hd * 0.75); fn = unit(np.cross((1, 0, 0), fu)) * -1
    if fn @ hd < 0: fn = -fn
    rim = []
    for i, a in enumerate(np.linspace(-1.75, 1.75, 21)):
        d = unit(fu * math.cos(a) * 1.15 + V(0.85, 0, 0) * math.sin(a)); L = 0.8 - 0.25 * (abs(a) / 1.75) ** 1.5 + 0.1 * math.exp(-((abs(a) - 0.6) / 0.3) ** 2) - (0.07 if i % 2 else 0)
        e = fc + d * L + fn * 0.2 * (abs(a) / 1.75) ** 1.5 - fn * 0.08
        mid = fc + d * L * 0.5 - fn * 0.06
        s.tube([fc + d * 0.05, mid, e], [0.09, 0.06, 0.035], n=8, sy=0.6, sz=1.6, up=fn, mat='plate', k=0.05, bone='head')
        rim.append((e, d, a))
    for i, (e, d, a) in enumerate(rim):
        if i % 2 == 0:
            s.tube([fc + d * 0.2 + fn * 0.04, lerp(fc, e, 0.55) - fn * 0.02, e + fn * 0.02], [0.04, 0.035, 0.03], n=8, mat='plate', k=0.015, bone='head')
            L = 0.18 + 0.25 * math.cos(a * 0.8)
            spike(s, e, d - fn * 0.1, L, 0.075, -fn * 0.3, 'ram' if abs(a) < 1 else 'horn', flat=0.6, bone='head')
        elif abs(a) < 1.6:
            s.ell(lerp(fc, e, 0.68) + fn * 0.0, (0.07, 0.035, 0.03), ax=d, up=fn, mat='glow', k=0.01, bone='head')
    s.tube([e for e, _, _ in rim], [0.03, 0.04, 0.04, 0.03], n=60, mat='plate', k=0.02, bone='head')
    for g, _ in SIDES:
        # brow horns
        s.ell(hp(0.15 * g, 0.17, 0.25), (0.12, 0.1, 0.1), ax=hd, up=hu, **A)
        tusk(s, [hp(0.15 * g, 0.18, 0.25), hp(0.26 * g, 0.36, 0.48), hp(0.3 * g, 0.42, 0.8), hp(0.22 * g, 0.58, 1.08)], 0.11, 'ram', n=18, sides=12, bone='head')
        s.cone(hp(0.2 * g, -0.05, 0.2), hp(0.36 * g, -0.2, 0.05), 0.12, 0.05, sy=0.8, up=hu, mat='plate', k=0.03, bone='head')
        spike(s, hp(0.36 * g, -0.2, 0.05), (g, -0.5, 0.3), 0.25, 0.06, (0, 0, 0.4), 'ram', bone='head')
        s.cone(hp(0.1 * g, 0.08, 0.45), hp(0.24 * g, 0.1, 0.22), 0.04, 0.07, sy=0.5, sz=1.3, up=hu, mat='plate', k=0.02, bone='head')
        S.eyes(s, hp(0.2 * g, 0.0, 0.36), (g, 0.1, 0.6), 0.04, 3, 0.07)
        teeth(s, hp(0.12 * g, -0.2, 0.35), hp(0.07 * g, -0.22, 0.65), 5, 0.06, 0.018, -hu, bone='head')
    tusk(s, [hp(0, 0.02, 0.62), hp(0, 0.18, 0.72), hp(0, 0.36, 0.74)], 0.08, 'ram', n=10, bone='head')
    J.update(jaw=(j0, jp(0, -0.1, 0.7)), nose=hp(0, -0.1, 0.9))
    r = body_rig(J, thick=0.5); r.sock('back', 'spine', J['spine'] + [0, 0.45, 0])
    ground(s); trim(s, 18500)
    return s, r
