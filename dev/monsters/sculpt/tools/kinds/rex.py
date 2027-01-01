"""Apex Rex: Ossuary."""
from kinds._late import *
from styles import ossuary as S

STYLE = 'ossuary'
BUDGET = 'large'
VOXEL = 0.008
FIT = 0.95
META = dict(stance=dict(crouch=0.08, lean=0.05), stride=1.9, jawMax=0.4)
LOOK = dict(detailScale=5)
PARTS = dict(eye=glow_part(0x70e8ff, 1.2))


def head(s, c, H):
    hp, jp, hd, hu, jd, ju, j0 = head_frame(c, H, 0.12, gape=0.32, hinge=(0, -0.1, -0.02))
    L = 0.62; A = dict(mat='bone', k=0.03 * H, bone='head'); Jw = dict(mat='bone', k=0.022 * H, bone='jaw')
    w = lambda t: 0.15 - 0.075 * t ** 0.8
    # cranium and deep boxy snout
    s.ell(hp(0, 0.03, 0.04), V(0.2, 0.16, 0.17) * H, ax=hd, up=hu, **A)
    s.cone(hp(0, 0.0, 0.1), hp(0, -0.03, L), 0.15 * H, 0.085 * H, sy=0.95, sz=0.85, up=hu, **A)
    s.cone(hp(0, 0.1, 0.1), hp(0, 0.04, L - 0.02), 0.07 * H, 0.05 * H, sy=0.8, sz=0.9, up=hu, **A)
    s.ell(hp(0, 0.08, -0.1), V(0.08, 0.1, 0.2) * H, ax=hd, up=hu, **A)  # nuchal crest
    for i in range(7):
        t = i / 6; s.ell(hp(0, 0.165 - 0.08 * t, 0.12 + t * 0.46), V(0.04, 0.025, 0.03) * H, ax=hd, up=hu, mat='bone', k=0.012, bone='head')
    s.sub('cone', hp(0, -0.16, 0.12), hp(0, -0.13, L + 0.1), 0.12 * H, 0.08 * H, sy=0.5, sz=1.0, up=hu, mat='gum', k=0.012)
    s.sub('ell', hp(0, -0.14, 0.12), V(0.12, 0.08, 0.1) * H, ax=unit(hd + jd), up=hu, mat='gum', k=0.015)
    # lower jaw
    s.cone(jp(0, -0.07, 0.06), jp(0, -0.05, L - 0.04), 0.1 * H, 0.05 * H, sy=0.5, sz=1.1, up=ju, mat='skin', k=0.03, bone='jaw')
    for g, _ in SIDES:
        s.tube([jp(0.14 * g, -0.04, -0.06), jp(0.13 * g, -0.06, 0.15), jp(0.09 * g, -0.05, 0.4), jp(0.05 * g, -0.04, L)], [r * H for r in (0.04, 0.06, 0.045, 0.035)], sy=1.5, sz=0.6, up=ju, **Jw)
        s.sub('ell', jp(0.15 * g, -0.06, 0.14), V(0.07, 0.03, 0.03) * H, ax=jd, up=ju, mat='skin', k=0.012)
        # maxilla, cheek, brow
        s.tube([hp(0.14 * g, -0.1, 0.05), hp(w(0.4) * g, -0.1, 0.3), hp(w(1) * g * 0.8, -0.1, L)], [0.04 * H, 0.035 * H, 0.03 * H], mat='bone', k=0.02, bone='head')
        s.tube([hp(0.12 * g, -0.05, 0.3), hp(0.18 * g, -0.04, 0.12), hp(0.19 * g, -0.02, -0.02), hp(0.14 * g, 0.04, -0.1)], [0.03 * H, 0.035 * H, 0.035 * H, 0.03 * H], sy=1.4, sz=0.8, up=hu, mat='bone', k=0.02, bone='head')
        s.tube([hp(0.05 * g, 0.1, 0.32), hp(0.12 * g, 0.14, 0.22), hp(0.17 * g, 0.15, 0.1), hp(0.15 * g, 0.12, -0.06)], [0.025 * H, 0.04 * H, 0.045 * H, 0.03 * H], sy=0.8, sz=1.2, up=hu, mat='bone', k=0.02, bone='head')
        s.mus(hp(0.13 * g, 0.08, -0.06), jp(0.13 * g, -0.05, 0.06), 0.07 * H, mat='skin', k=0.03, bone='head')
        e = hp(0.14 * g, 0.07, 0.16); ed = unit(V(0.8 * g, 0, 0) + hd * 0.6)
        s.sub('ell', e + ed * 0.02 * H, V(0.06, 0.04, 0.05) * H, ax=ed, up=hu - hd * 0.4, mat='socket', k=0.01)
        s.ball(e - ed * 0.005 * H, 0.022 * H, 'eye', ax=ed, bone='head')
        s.sub('ell', hp(0.12 * g, 0.0, 0.34), V(0.1, 0.045, 0.05) * H, ax=hd - hu * 0.2, up=hu, mat='socket', k=0.012)  # antorbital
        s.sub('ell', hp(0.18 * g, 0.07, -0.01), V(0.06, 0.06, 0.05) * H, ax=hd, up=hu, mat='skin', k=0.015)
        s.sub('cone', hp(0.06 * g, 0.01, L + 0.02), hp(0.05 * g, 0.03, L - 0.1), 0.025 * H, 0.015 * H, mat='socket', k=0.008)
        teeth(s, 0, 0, 11, 0.1 * H, 0.022 * H, -hu + V(0.1 * g, 0, 0), curve=lambda t: hp(g * (w(0.2 + 0.8 * t) - 0.005), -0.12, 0.2 + t * (L - 0.2)), bone='head', prof=lambda t: 0.6 + 0.7 * math.sin(math.pi * min(1, t * 0.9 + 0.1)), bend=-hd * 0.2)
        teeth(s, 0, 0, 10, 0.075 * H, 0.018 * H, ju + V(0.1 * g, 0, 0), curve=lambda t: jp(g * (0.1 - 0.055 * t), 0.0, 0.24 + t * (L - 0.25)), bone='jaw', prof=lambda t: 0.6 + 0.6 * t, bend=-jd * 0.15)
        # crown horns
        tusk(s, [hp(0.12 * g, 0.14, 0.02), hp(0.24 * g, 0.26, -0.12), hp(0.3 * g, 0.36, -0.32), hp(0.27 * g, 0.5, -0.42)], 0.065 * H, bone='head')
        spike(s, hp(0.13 * g, 0.15, 0.2), V(0.5 * g, 0, 0) + hu, 0.13 * H, 0.035 * H, -hd * 0.5, bone='head')
        for i in range(3): spike(s, hp(0.18 * g, -0.06 + 0.07 * i, -0.06), V(g, 0.1 * i, 0) - hd, (0.2 - 0.03 * i) * H, 0.035 * H, -hd * 0.4, bone='head')
        spike(s, jp(0.13 * g, -0.1, 0.0), V(0.4 * g, 0, 0) - ju - jd, 0.14 * H, 0.03 * H, -jd * 0.4, bone='jaw')
    s.ell(jp(0, -0.05, L - 0.01), V(0.05, 0.045, 0.06) * H, ax=jd, up=ju, **Jw)
    s.sub('cone', jp(0, 0.02, 0.15), jp(0, 0.02, L), 0.09 * H, 0.04 * H, sy=0.4, sz=1.1, up=ju, mat='gum', k=0.01)
    s.cone(jp(0, -0.02, 0.1), jp(0, -0.01, L - 0.12), 0.05 * H, 0.025 * H, sy=0.45, sz=1.2, up=ju, mat='gum', k=0.008, bone='jaw')
    for i in range(4): s.horn(hp((i - 1.5) * 0.03, -0.11, L + 0.04), -hu, 0.06 * H, 0.014 * H, mat='tooth', n=4, sides=6, bone='head')
    spike(s, hp(0, 0.08, L - 0.08), hu + hd * 0.2, 0.12 * H, 0.04 * H, -hd * 0.5, bone='head')
    return dict(jaw=(j0, jp(0, -0.04, L)), nose=hp(0, 0, L + 0.08))


def build(h):
    s = grid(h, 0.8, 2.1, -2.1, 2.2)
    s.opt.update(flesh=(0x180c0c, 0x46221e, 0x7a4a3e), bone=(0xe0d2b4, 0x9c866a, 0x3a2820))
    J = dict(hip=V(0, 1.12, -0.3), spine=V(0, 1.15, 0.05), chest=V(0, 1.17, 0.4), neck=V(0, 1.22, 0.72), head=V(0, 1.36, 1.02),
             rear=[V(0.2, 1.08, -0.3), V(0.27, 0.66, -0.02), V(0.24, 0.3, -0.36), V(0.25, 0.05, -0.2)],
             front=[V(0.17, 1.02, 0.6), V(0.24, 0.86, 0.56), V(0.2, 0.8, 0.72), V(0.18, 0.74, 0.8)],
             tail=[V(0, 1.12, -0.55), V(0, 1.1, -0.9), V(0, 1.05, -1.25), V(0, 1.0, -1.58), V(0, 1.0, -1.9)])
    s.k = 0.08
    s.tube([V(0, 1.1, -0.6), J['hip'], J['spine'] + [0, -0.04, 0], J['chest'] + [0, -0.08, 0], J['neck'] + [0, -0.08, -0.05]], [0.2, 0.26, 0.29, 0.29, 0.22], n=16, sy=1.3, sz=0.95,
           bones=['hips', 'hips', 'spine', 'spine', 'chest', 'chest'])
    s.ell(J['chest'] + [0, -0.2, 0.05], (0.32, 0.2, 0.2), ax=(0, 0.2, 1), bone='chest')
    s.ell(J['hip'] + [0, -0.25, 0.05], (0.12, 0.12, 0.08), ax=(0, 0, 1), bone='hips')  # pubic boot
    s.cone(J['neck'] + [0, -0.06, -0.08], J['head'] + [0, -0.02, 0], 0.24, 0.17, sy=1.2, sz=0.95, bone='neck')
    s.mus(J['chest'] + [0, 0.2, 0], J['head'] + [0, 0.1, -0.08], 0.12, k=0.05, bone='neck')
    s.mus(J['neck'] + [0, -0.25, 0], J['head'] + [0, -0.15, 0.05], 0.1, k=0.05, bone='neck')
    tn = [f'tail{i}' for i in range(4)]
    s.tube([J['hip']] + J['tail'], [0.24, 0.21, 0.15, 0.1, 0.06, 0.03], n=20, sy=1.2, sz=0.95, bones=['hips'] + tn, k=0.06)
    for g, sd in SIDES:
        a, b, c, d = limb(s, g, sd, ('thigh', 'shin', 'foot'), J['rear'], (0.24, 0.13, 0.075, 0.08), 1.2)
        s.mus(a + V(0, 0.05, -0.1), J['tail'][1] + V(0.08 * g, -0.04, 0), 0.13, k=0.05, bone='tail0')
        foot(s, g, d, 0.13, 'foot' + sd, 3, 1.3, 1.2)
        spike(s, c + V(0, -0.12, -0.04), (0, -0.3, -1), 0.1, 0.025, (0, -0.4, 0), 'claw', bone='foot' + sd)
        sh, el, wr, hn = [mx(p, g) for p in J['front']]
        s.cone(sh, el, 0.06, 0.04, k=0.03, bone='arm' + sd); s.cone(el, wr, 0.04, 0.03, k=0.02, bone='fore' + sd); s.cone(wr, hn, 0.03, 0.025, k=0.015, bone='hand' + sd)
        for o in (-1, 1): s.horn(hn + V(o * 0.015, 0, 0), (0, -0.6, 1), 0.12, 0.018, (0, -0.6, -0.2), 'claw', n=6, sides=7, bone='hand' + sd)
        s.mus(J['chest'] + V(0.12 * g, 0.18, -0.1), sh, 0.12, sy=0.7, up=(g, 0, 0), k=0.04, bone='chest')
        s.mus(J['head'] + V(0.1 * g, 0, -0.05), sh + V(0, 0, 0.05), 0.09, k=0.04, bone='neck')
    s.base(); s.displace({'skin': (0.008, 22, 1, 0.18)})
    J.update(head(s, J['head'] + V(0, 0.04, 0.06), 1.25))
    # spine and dorsal blades
    sp = [J['tail'][4], J['tail'][3], J['tail'][2], J['tail'][1], J['tail'][0], J['hip'], J['spine'], J['chest'], J['neck'], J['head'] + [0, 0, -0.1]]
    P, T = along(sp, 34); top, _ = s.hits(P, (0, 1, 0), 1, True)
    names = nearest(P, sp, tn[::-1] + ['hips', 'hips', 'spine', 'chest', 'neck'])
    for i in range(1, 33):
        t = i / 33; k = math.exp(-((t - 0.68) / 0.22) ** 2)
        S.vert(s, top[i], T[i], 0.022 + 0.035 * min(1, t * 1.6), names[i])
        if i % 2 == 0: S.blade(s, top[i], (0, 1, -0.35), 0.1 + 0.42 * k * s.rng.uniform(0.85, 1.1) + 0.06 * (t < 0.2), 0.03 + 0.04 * k, bone=names[i])
        elif k > 0.35:
            for g, _ in SIDES: spike(s, top[i] + [0.07 * g, -0.03, 0], (g * 0.8, 1, -0.5), 0.3 * k, 0.035, bone=names[i])
    # tail blade
    tp = J['tail'][4]
    s.sweep(spline([J['tail'][3] + [0, 0, -0.2], tp, tp + [0, 0.03, -0.3], tp + [0, 0.12, -0.5]], 12), [0.04, 0.13, 0.1, 0.003], 'horn', sides=8, flat=0.25, up=(0, 1, 0), bone='tail3')
    for g, _ in SIDES:
        for i in range(4): spike(s, lerp(J['tail'][2], tp, i / 4.5) + [0.05 * g * (1 - i / 5), 0, 0], (g, 0.2, -1), 0.2 - 0.02 * i, 0.03, bone=f'tail{2 + (i > 1)}')
    cs = [lerp(J['spine'] + [0, -0.05, -0.12], J['chest'] + [0, -0.1, 0.18], t) for t in np.linspace(0, 1, 7)]
    for g, sd in SIDES:
        S.ribs(s, cs, (0, 0, 1), (0, 1, 0), 0.3, 2.75, 0.036, -0.16, g, lambda c: torso_bone(J, c))
        a, b, c, d = [mx(p, g) for p in J['rear']]
        plate(s, J['hip'] + [0.2 * g, 0.15, 0], (0.28, 0.14, 0.12), (0, -0.1, 1), (g, 0.6, 0), 0.035, 0.6, 'bone', 'hips', nz=0.02, nf=10)
        p, _ = on(s, J['hip'] + [0, 0.1, 0], (g, 0.6, 0))
        for i in range(3): S.blade(s, p + V(0, -0.02 * i, 0.15 - 0.14 * i), (g * 0.8, 0.7, -0.6), 0.3 - 0.05 * i, 0.05, side=(0, 0.3, 1), bone='hips')
        plate(s, J['chest'] + [0.22 * g, 0.08, 0.12], (0.22, 0.14, 0.12), (0, -1, 0.7), (g, 0.2, 0), 0.035, 0.5, 'bone', 'chest', nz=0.02, nf=10)
        p, _ = on(s, J['chest'] + [0, 0.05, 0.15], (g, 0.5, 0))
        for i in range(3): S.blade(s, p + V(0, -0.08 * i, 0.05 - 0.08 * i), (g * 0.9, 0.7 - 0.2 * i, -0.5), 0.3 - 0.06 * i, 0.05, side=(0, 0.3, 1), bone='chest')
        plate(s, lerp(a, b, 0.45) + [0.17 * g, 0, 0.05], (0.2, 0.12, 0.1), b - a, (g, 0, 0.3), 0.03, 0.5, 'bone', 'thigh' + sd, nz=0.03, nf=10)
        s.ell(b + V(0.02 * g, 0.02, 0.13), (0.06, 0.08, 0.05), bone='shin' + sd, **S.B)
        spike(s, b + V(0.02 * g, 0.05, 0.15), (0.2 * g, 0.7, 0.8), 0.16, 0.035, (0, 0.4, -0.3), bone='shin' + sd)
        s.drape([lerp(b, c, 0.1) + [0.04 * g, 0, 0.1], lerp(b, c, 0.5) + [0.03 * g, 0, 0.08], c + [0.02 * g, 0, 0.06]], [0.045, 0.035, 0.025], bone='shin' + sd, **S.B)
        s.drape([c + [0, -0.02, 0.07], lerp(c, d, 0.5) + [0, 0, 0.07], d + [0, 0.1, 0.02]], [0.03, 0.035, 0.025], bone='foot' + sd, **S.B)
        spike(s, c + [0, 0.02, -0.06], (0.2 * g, 0.6, -1), 0.18, 0.03, (0, 0.4, 0), bone='shin' + sd)
        for i in range(5):
            o = V(g * 0.2, 0, (i - 2) * 0.07)
            s.drape([lerp(a, b, 0.15) + o, lerp(a, b, 0.55) + o * 0.8, lerp(a, b, 0.95) + o * 0.4], [0.015, 0.035, 0.015], k=0.015, bone='thigh' + sd)
        for i in range(4):
            y = -0.15 + 0.09 * i
            s.drape([J['head'] + [0.12 * g, y * 0.6, -0.05], lerp(J['neck'], J['head'], 0.4) + [0.2 * g, y, 0], J['chest'] + [0.22 * g, y * 1.3, 0.2]], [0.015, 0.03, 0.015], k=0.015, bone='neck')
        for i in range(3):
            s.drape([J['tail'][0] + [0.2 * g, 0.1 - 0.1 * i, 0], J['tail'][1] + [0.15 * g, 0.05 - 0.07 * i, 0], J['tail'][2] + [0.1 * g, -0.04 * i, 0]], [0.03, 0.025, 0.01], k=0.015, bones=['tail0', 'tail1'])
    s.drape([J['neck'] + [0, -0.35, 0.05], J['chest'] + [0, -0.5, 0.05], J['spine'] + [0, -0.45, 0]], [0.04, 0.045, 0.02], bone='chest', **S.B)
    s.displace({'bone': (0.005, 20, 0, 1)})
    r = thero_rig(J, thick=0.3)
    r.sock('back', 'spine', J['spine'] + [0, 0.35, 0])
    ground(s); trim(s, 18500)
    return s, r
