"""Twin-Skull Brute: Ossuary."""
from kinds._late import *
from styles import ossuary as S

STYLE = 'ossuary'
BUDGET = 'large'
VOXEL = 0.0075
FIT = 1.0
META = dict(stance=dict(lean=0.1, crouch=0.1, armOut=0.1, armFwd=0.15, elbow=0.3, stagger=0.1, wide=0.06), stride=1.5, jawMax=0.5)
LOOK = dict(detailScale=5)
GLOW = 0xffb050
PARTS = dict(eye=glow_part(GLOW, 1.2))


def skull(s, c, H, g, mapping=None):
    m = s.mark()
    Hd = skull_head(s, c, H, 0.3, 0.13, 0.42, wide=1.15, tall=1.1, mat='bone', flesh='skin', dome=1.25, saber=1.3, nteeth=7, fang=1.2, eye=0.015)
    hp = Hd['hp']
    tusk(s, [hp(0.07 * g, 0.09, -0.05), hp(0.2 * g, 0.14, -0.1), hp(0.28 * g, 0.28, -0.02), hp(0.26 * g, 0.4, 0.12)], 0.075, bone='head')
    spike(s, hp(-0.07 * g, 0.1, -0.05), (-0.3 * g, 1, -0.3), 0.2, 0.05, (0, 0, 0.4), flat=0.8, bone='head')
    for q in (1, -1): spike(s, hp(0.11 * q, -0.01, -0.04), (q, -0.1, -0.7), 0.18, 0.03, (0, 0.2, -0.4), bone='head')
    if mapping: rebind(s, m, mapping)
    return Hd


def build(h):
    s = grid(h, 1.4, 2.6, -0.9, 1.3, seed=3)
    s.opt.update(flesh=(0x1a0e12, 0x4a2428, 0x80504c), glow=GLOW)
    J = human(s, 'heavy', 1.12, girth={'spine_03': (1.6, 1.4), 'spine_02': (1.4, 1.35), 'spine_01': (1.25, 1.25), 'pelvis': (1.2, 1.2), 'upperarm': 1.6, 'lowerarm': 1.8, 'hand': 1.7, 'thigh': 1.45, 'calf': 1.45, 'neck_01': 1.5, 'foot': 1.4},
              length={'clavicle': 1.7, 'upperarm': 1.2, 'lowerarm': 1.3, 'thigh': 0.9, 'calf': 0.9},
              bend={'spine_01': 0.1, 'spine_02': 0.15, 'spine_03': 0.2, 'neck_01': 0.45},
              aim={'upperarm': (0.6, -1, 0.05), 'lowerarm': (0.25, -1, 0.45), 'thigh': (0.28, -1, 0.25), 'calf': (0.05, -1, -0.25)}, curl=0.5, inflate=0.008)
    cp, up, fw = J['cp'], J['up'], J['fw']
    s.ell(cp(0, 0.2, -0.15), (0.42, 0.24, 0.24), up=up, k=0.08, bone='chest')
    s.ell(lerp(J['hip'], J['chest'], 0.5) + [0, 0, 0.1], (0.22, 0.2, 0.15), k=0.08, bone='spine')
    base = J['neck'].copy()
    c1 = base + V(0.3, 0.26, 0.24); c2 = base + V(-0.32, 0.14, 0.28)
    n2 = base + V(-0.16, -0.06, 0)
    s.cone(base + V(0.12, -0.04, 0), c1, 0.15, 0.12, k=0.05, bone='neck'); s.cone(n2, c2, 0.14, 0.11, k=0.05, bone='neckB')
    for g, sd in SIDES:
        sh, el, wr = [mx(J[k], g) for k in ('sh', 'el', 'wr')]; big = 1.25 if g < 0 else 1.0
        s.ell(sh + V(0.05 * g, 0.02, 0), 0.17 * big, k=0.06, bone='arm' + sd)
        s.mus(sh, el, 0.15 * big, k=0.05, bone='arm' + sd)
        s.cone(lerp(el, wr, 0.15), wr, 0.11 * big, 0.13 * big, k=0.05, bone='fore' + sd)
    s.base(); s.displace({'skin': (0.008, 22, 1, 0.18)})
    H1 = skull(s, c1, 1.35, 1); H2 = skull(s, c2, 1.2, -1, {'head': 'head2', 'jaw': 'jaw2'})
    # twin spines
    for g, _ in SIDES:
        bp = spline([J['hip'], J['spine'], J['chest'], J['c'], base], 14) + np.outer(np.linspace(0.02, 0.2, 14), (g, 0, 0))
        bk, _ = s.hits(bp, -fw, 1, True)
        for i in range(len(bk)):
            t = i / 13; bn = bbone(J, bk[i][1]); S.vert(s, bk[i], up, 0.04, bn, up=-fw)
            k = math.exp(-((t - 0.8) / 0.25) ** 2)
            if i % 2 == 0: S.blade(s, bk[i], -fw + up * 1.0 + V(0.3 * g, 0, 0), 0.1 + 0.45 * k, 0.035 + 0.035 * k, back=-up, bone=bn)
    cs = [cp(0, y, 0.03) for y in np.linspace(-0.28, 0.16, 7)]
    for g, sd in SIDES:
        sh, el, wr, th, kn, an = [mx(J[k], g) for k in ('sh', 'el', 'wr', 'hp', 'kn', 'an')]
        S.ribs(s, cs, up, -fw, 0.5, 2.9, 0.03, -0.14, -g, lambda c: bbone(J, c[1]))
        s.drape([cp(0.03 * g, 0.24, 0.3), cp(0.22 * g, 0.27, 0.25), sh + fw * 0.1], [0.03, 0.035, 0.04], bone='chest', **S.B)
        plate(s, lerp(sh, el, 0.05) + V(0.08 * g, 0.1, 0), (0.28, 0.22, 0.24), el - sh, (g, 0.6, 0), 0.06, 0.5, 'bone', 'arm' + sd, nz=0.03, nf=10)
        p, _ = on(s, sh, (g * 0.6, 1, 0))
        for i in range(4): S.blade(s, p + V(0.04 * g * i, -0.05 * i, 0.1 - 0.08 * i), (g * (0.4 + 0.3 * i), 1, -0.2), 0.45 - 0.08 * i, 0.065, back=(g * 0.3, 0, -1), bone='arm' + sd)
        o = unit(V(g, 0.1, -0.2)); d = unit(wr - el)
        for i in range(3): plate(s, lerp(el, wr, 0.3 + 0.27 * i) + o * 0.1, (0.1, 0.2, 0.2), d, o, 0.03 if g < 0 else 0.02, 2.2, 'bone', 'fore' + sd, nz=0.03, nf=10)
        for i in range(4): spike(s, lerp(el, wr, 0.15 + 0.25 * i) + o * (0.17 if g < 0 else 0.13), o - d * 0.6, (0.28 if g < 0 else 0.2) - 0.03 * i, 0.045, -d * 0.3, bone='fore' + sd)
        if g > 0: s.blade([lerp(el, wr, 0.2) + o * 0.1, wr + o * 0.24, wr + d * 0.25 + o * 0.22 + [0, 0.05, 0.1], wr + d * 0.35 + o * 0.1 + [0, 0.1, 0.3]], [0.04, 0.09, 0.06, 0.003], 'horn', th=0.25, up=o, bone='fore' + sd)
        s.drape([J['hip'] + V(0.05 * g, 0.1, -0.25), J['hip'] + V(0.3 * g, 0.12, 0), J['hip'] + V(0.12 * g, -0.02, 0.25)], [0.03, 0.05, 0.03], bone='hips', **S.B)
        s.ell(kn + V(0, 0.01, 0.12), (0.08, 0.1, 0.06), bone='shin' + sd, **S.B)
        spike(s, kn + V(0, 0.04, 0.15), (0, 0.8, 0.6), 0.16, 0.035, (0, 0.3, -0.3), bone='shin' + sd)
        s.drape([kn + V(0, -0.06, 0.12), lerp(kn, an, .5) + V(0.01 * g, 0, 0.1), an + V(0, 0.05, 0.08)], [0.05, 0.04, 0.03], bone='shin' + sd, **S.B)
        plate(s, lerp(th, kn, 0.45) + V(0.14 * g, 0, 0.05), (0.2, 0.14, 0.12), kn - th, (g, 0, 0.4), 0.035, 0.5, 'bone', 'thigh' + sd, nz=0.03, nf=10)
        plate(s, cp(0.25 * g, 0.12, -0.25), (0.22, 0.16, 0.14), up + V(0.5 * g, 0, 0), -fw, 0.04, 0.6, 'bone', 'chest', nz=0.03, nf=10)
        for i in range(5):
            a_ = i * 1.26 + 0.5; off = V(math.cos(a_), 0, math.sin(a_)) * 0.18
            s.drape([lerp(sh, el, 0.3) + off, lerp(sh, el, 0.6) + off, lerp(sh, el, 0.95) + off], [0.015, 0.035, 0.015], k=0.015, bone='arm' + sd)
            s.drape([lerp(th, kn, 0.15) + off, lerp(th, kn, 0.55) + off, lerp(th, kn, 0.95) + off], [0.015, 0.04, 0.015], k=0.015, bone='thigh' + sd)
    s.drape([cp(0, 0.22, 0.35), cp(0, 0.0, 0.35), cp(0, -0.2, 0.35)], [0.045, 0.045, 0.02], bone='chest', **S.B)
    s.displace({'bone': (0.005, 20, 0, 1)})
    talons(s, J, 0.12, 0.028)
    J['neck'] = base + V(0.12, -0.04, 0); J['head'] = c1 - V(0.03, 0.05, 0.08); J['top'] = c1 + V(0, 0.25, 0.05)
    r = brute_rig(J, H1['jaw']); r.meta['thick'] = 0.35
    r.add('neckB', 'chest', n2, c2); r.add('head2', 'neckB', c2 - V(-0.03, 0.05, 0.08), c2 + V(0, 0.2, 0.05)); r.add('jaw2', 'head2', *H2['jaw'])
    r.sock('mouth', 'head', H1['jaw'][1]); r.sock('back', 'chest', cp(0, 0.3, -0.4)); r.sock('chest', 'chest', cp(0, 0.05, 0.25))
    ground(s); trim(s, 18500)
    return s, r
