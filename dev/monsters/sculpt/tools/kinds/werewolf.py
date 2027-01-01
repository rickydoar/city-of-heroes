"""Lycan Alpha: Ossuary. A hunched wolf-skulled pack leader with a mane of bone spines."""
from styles.ossuary import *
from styles import ossuary as S
from kinds._mid import *

STYLE = 'ossuary'
BUDGET = 'medium'
FIT = 0.9
META = dict(stance=dict(lean=0.0, crouch=0.06, armOut=0.1, armFwd=0.05, elbow=0.3, stagger=0.12, wide=0.05), jawMax=0.55, digit=True, stride=1.9, thick=0.28)
EYE = 0xffa030
PARTS = dict(eye=glow_part(EYE), talon=grad_part(0x6a5a48, 0xc8b898, 0xeee4cc, 0.35, 'bone', amt=0.3), mane=grad_part(0x120c0e, 0x241a1c, 0x4a3c3a, 0.8, 'hide', amt=0.4, bump=1.0, streak=0.4))


def shade(sf):
    r = S.shade(sf, 'werewolf')
    # war paint: dried ochre streaks across the skull and pauldrons
    n = sf.nz(6, 3, seed=31); st = 0.5 + 0.5 * np.sin((sf.P[:, 1] * 1.0 + sf.P[:, 2] * 0.8) * 38 + n * 5)
    m = sf.is_('bone') * sf.on('head', 'arm') * ss(0.8, 0.95, st) * ss(0.5, 0.62, sf.nz(3, 2, seed=8)) * 0.5
    return over(r, m, alb=sc(0x6a1a12, 0.7 + n * 0.6), rough=0.6)


def paw(J, g):
    """Palm center, finger direction, back-of-hand normal and knuckle axis."""
    el, wr = mx(J['el'], g), mx(J['wr'], g); fd = unit(unit(wr - el) + V(0, -0.3, 0.1))
    fo = unit(V(g, 0.2, 0.5) - fd * np.dot(V(g, 0.2, 0.5), fd))
    return wr + fd * 0.1, fd, fo, np.cross(fd, fo)


def build(h):
    s = Sculpt((-1.25, -0.04, -1.3), (1.25, 2.6, 1.5), h); ex = []
    s.opt.update(flesh=(0x16121a, 0x3c2a30, 0x74584e), bone=(0xe2d6bc, 0xa08c70, 0x3a2a22), glow=EYE)
    J = human(s, 'heavy', 1.18, girth={'spine_03': (1.45, 1.35), 'spine_02': (1.15, 1.15), 'spine_01': 0.9, 'pelvis': 1.05, 'upperarm': 1.55, 'lowerarm': 1.6, 'hand': 1.7, 'thigh': 1.4, 'calf': 1.2, 'neck_01': 1.6, 'foot': 1.2},
              length={'clavicle': 1.5, 'upperarm': 1.25, 'lowerarm': 1.35, 'spine_02': 1.1, 'thigh': 1.0, 'calf': 1.0, 'neck_01': 1.2},
              bend={'spine_01': 0.05, 'spine_02': 0.1, 'spine_03': 0.15, 'neck_01': 0.3},
              aim={'upperarm': (0.5, -1, 0.15), 'lowerarm': (0.2, -1, 0.5), 'thigh': (0.25, -1, 0.45), 'calf': (0.05, -1, -0.6)}, curl=0.3, inflate=0.004)
    cp, up, fw = J['cp'], J['up'], J['fw']
    # replace the human lower legs with digitigrade wolf legs
    kn0 = J['kn'].copy(); hp0 = J['hp']
    low = [i for i, b in enumerate(s.bones) if b.startswith(('shin', 'foot'))]
    s.field(lambda P, d, m, b: (np.where(np.isin(b, low) & (P[:, 1] < kn0[1] - 0.03), np.maximum(d, 0.05), d), m), 0.2)
    kn = kn0 + V(0, 0.08, 0.06); an = V(kn[0] + 0.02, 0.34, kn[2] - 0.34); to = V(an[0] + 0.01, 0.05, an[2] + 0.16)
    J.update(kn=kn, an=an, toe=to + V(0, 0, 0.15))
    s.ell(cp(0, 0.16, -0.12), (0.32, 0.2, 0.2), up=up, k=0.08, bone='chest')
    s.ell(cp(0, 0.02, 0.06), (0.26, 0.26, 0.24), up=up, k=0.08, bone='chest')
    c = J['head'] + V(0, 0.15, 0.12)
    s.cone(cp(0, 0.2, -0.05), c, 0.2, 0.15, k=0.06, bone='neck')
    for g, sd in sides():
        sh, el, wr, th, k_, a_, t_ = [mx(p, g) for p in (J['sh'], J['el'], J['wr'], hp0, kn, an, to)]
        s.ell(sh + V(0.04 * g, 0.03, 0), 0.13, k=0.06, bone='arm' + sd)
        s.mus(sh, el, 0.14, k=0.04, bone='arm' + sd)
        s.mus(el, wr, 0.12, ra=0.09, rb=0.06, taper=0.6, k=0.04, bone='fore' + sd)
        pc, fd, fo, fs = paw(J, g)
        s.ell(pc, (0.11, 0.06, 0.1), ax=fd, up=fo, k=0.03, bone='hand' + sd)
        for i in range(4):
            o = (i - 1.5) / 1.5; k0 = pc + fd * 0.07 + fs * o * 0.075
            s.cone(k0, k0 + unit(fd + fs * o * 0.3 - fo * 0.2) * 0.1, 0.036, 0.028, k=0.015, bone='hand' + sd)
        s.mus(cp(0.05 * g, 0.3, -0.1), sh + V(0, 0.06, 0), 0.13, k=0.05, bone='chest')
        s.cone(th, k_, 0.17, 0.1, k=0.05, bone='thigh' + sd)
        s.mus(th + V(0.03 * g, 0.05, 0.08), k_ + V(0, 0.03, 0.05), 0.15, k=0.04, bone='thigh' + sd)
        s.mus(th + V(0, 0, -0.12), lerp(k_, a_, 0.25) + V(0, 0, -0.06), 0.12, k=0.04, bone='thigh' + sd)
        s.cone(k_, a_, 0.1, 0.055, k=0.03, bone='shin' + sd)
        s.mus(k_ + V(0, 0, -0.07), lerp(k_, a_, 0.75) + V(0, 0, -0.05), 0.09, taper=0.6, k=0.03, bone='shin' + sd)
        s.cone(a_, t_ + V(0, 0.04, -0.03), 0.055, 0.06, k=0.03, bone='foot' + sd)
        s.cone(lerp(k_, a_, 0.4) + V(0, 0, -0.1), a_ + V(0, 0.03, -0.05), 0.025, 0.03, k=0.02, bone='shin' + sd)
        foot(s, t_, g, 'foot' + sd, 1.35, 4, 0.09)
    tail = [J['hip'] + V(0, 0.02, -0.15), J['hip'] + V(0, -0.12, -0.45), J['hip'] + V(0, -0.3, -0.72), J['hip'] + V(0, -0.45, -1.0)]
    s.tube(tail, [0.08, 0.07, 0.045, 0.02], n=12, bones=['tail0', 'tail1', 'tail2'], k=0.04)
    ex.append((['tail0', 'tail1', 'tail2'], 'hips', tail))
    s.base(); s.displace({'skin': (0.008, 24, 1, 0.18)})

    # long wolf skull with swept ears of bone
    Hd = skull_head(s, c, 1.3, 0.15, 0.28, 0.4, wide=1.1, tall=1.05, mat='bone', flesh='skin', saber=1.5, fang=1.3, nteeth=7, crest=1.5, eye=0.017, dome=1.1)
    hp = Hd['hp']
    for g, sd in sides():
        e0 = hp(0.07 * g, 0.09, -0.06)
        curve(s, [e0, e0 + V(0.06 * g, 0.14, -0.06), e0 + V(0.1 * g, 0.28, -0.16)], [0.07, 0.075, 0.004], 'horn', 10, 8, flat=0.35, up=(g * 0.6, 0, 1), bone='head')
        curve(s, [hp(0.1 * g, 0.07, -0.02), hp(0.2 * g, 0.1, -0.14), hp(0.27 * g, 0.2, -0.26), hp(0.27 * g, 0.34, -0.3)], [0.05, 0.04, 0.022, 0.003], 'horn', 14, 9, ridge=0.07, nr=5, rings=0.05, bone='head')
        for i in range(3): spike(s, hp(0.11 * g, 0.0 - 0.03 * i, 0.04 - 0.05 * i), (g, 0.1 - 0.3 * i, -1), 0.22 - 0.04 * i, 0.03, (0, 0, -0.3), up=(0, 1, 0), bone='head')
        spike(s, Hd['jp'](0.08 * g, -0.04, 0.05), (g * 0.5, -0.6, -1), 0.14, 0.025, bone='jaw')

    # spine and mane
    bp = spline([J['hip'], J['spine'], J['chest'], cp(0, 0.15, 0), J['neck'], lerp(J['neck'], c, 0.6)], 18)
    ax_ = np.gradient(bp, axis=0); dirs = np.array([unit(np.cross(a, (1, 0, 0))) for a in ax_])
    bk, _ = s.hits(bp, dirs, 1, True)
    for i in range(len(bk)):
        t = i / (len(bk) - 1); bn = 'neck' if i > 14 else bbone(J, bk[i][1])
        vert(s, bk[i], ax_[i], 0.04, bn, up=dirs[i])
        k = math.exp(-((t - 0.72) / 0.25) ** 2)
        if i % 2 == 0 or k > 0.4: fin(s, bk[i], dirs[i] + V(0, 0.5, 0), 0.1 + 0.42 * k, 0.03 + 0.035 * k, back=-unit(ax_[i]))
        if k > 0.3:
            for g in (1, -1):
                p, n = on(s, bp[i], dirs[i] + V(0.7 * g, 0, 0), True)
                spike(s, p, n + V(0, 0.4, -0.5), 0.3 * k * s.rng.uniform(0.8, 1.2), 0.035, (0, -0.2, -0.4), up=(0, 1, 0))
    # coarse hackles between the spines
    P, N = s.surf(30000); own = s.owner(P).astype(str)
    mask = np.isin(own, ['chest', 'neck']) & (P[:, 1] > J['chest'][1]) & ((N @ fw) < 0.2)
    for p, n in scatter(s, P, N, 50, 0.08, mask):
        spike(s, p, n + V(0, -0.5, -0.8) + jit(s, 0.2), s.rng.uniform(0.14, 0.26), 0.035, (0, -0.3, 0), 'mane', 0.5, (0, 1, 0.2), n=4, sd=5)
    for p, n in scatter(s, P, N, 26, 0.06, np.char.startswith(own, 'tail')):
        spike(s, p, n * 0.6 + V(0, -0.8, -0.8), 0.2, 0.035, (0, -0.2, 0), 'mane', 0.6, (1, 0, 0), n=5, sd=5)
    tp = spline(tail, 9)
    for i in range(1, 8): vert(s, tp[i] + V(0, 0.05, -0.02), tp[i + 1] - tp[i], 0.04 - 0.003 * i, f'tail{min(2, i * 3 // 8)}')
    spike(s, tp[-2], tp[-1] - tp[-2], 0.3, 0.045, (0, 0.4, 0), flat=0.4, up=(0, 1, 0))

    cs = [cp(0, y, 0.05) for y in np.linspace(-0.24, 0.14, 6)]
    for g, sd in sides():
        sh, el, wr, th, k_, a_ = [mx(J[k], g) for k in ('sh', 'el', 'wr', 'hp', 'kn', 'an')]
        ribs(s, cs, up, -fw, 0.25, 2.9, 0.028, -0.14, -g, lambda q: bbone(J, q[1]))
        s.drape([cp(0.03 * g, 0.22, 0.3), cp(0.2 * g, 0.25, 0.25), sh + fw * 0.1], [0.028, 0.03, 0.035], bone='chest', **B)
        # pauldron: a lesser skull-like shield
        plate(s, sh + V(0.08 * g, 0.08, 0), (0.22, 0.16, 0.18), el - sh, (g, 0.6, 0), 0.045, 0.5, 'bone', 'arm' + sd, nz=0.02, nf=12)
        plate(s, lerp(sh, el, 0.4) + V(0.1 * g, 0, 0), (0.14, 0.12, 0.12), el - sh, (g, 0.3, 0), 0.03, 0.6, 'bone', 'arm' + sd, nz=0.02, nf=12)
        p, _ = on(s, sh, (g * 0.6, 1, 0))
        for i in range(4): fin(s, p + V(0.04 * g * i, -0.05 * i, 0.1 - 0.08 * i), (g * (0.4 + 0.3 * i), 1, -0.2), 0.42 - 0.08 * i, 0.06, back=(g * 0.3, 0, -1), bone='arm' + sd)
        # forearm greave and spurs
        d = unit(wr - el); o = unit(V(g, 0.5, -0.4))
        plate(s, lerp(el, wr, 0.5) + o * 0.07, (0.26, 0.12, 0.12), d, o, 0.035, 0.6, 'bone', 'fore' + sd, nz=0.02, nf=14)
        for i in range(4):
            q, n = on(s, lerp(el, wr, 0.1 + 0.22 * i), o)
            spike(s, q, o - d * 0.9, 0.26 - 0.04 * i, 0.035, -d * 0.3, up=d, bone='fore' + sd)
        # pelvis, thigh, knee, shin
        s.drape([J['hip'] + V(0.05 * g, 0.1, -0.25), J['hip'] + V(0.3 * g, 0.12, 0), J['hip'] + V(0.1 * g, -0.04, 0.25)], [0.025, 0.045, 0.025], bone='hips', **B)
        plate(s, lerp(th, k_, 0.45) + V(0.12 * g, 0, 0.04), (0.2, 0.12, 0.11), k_ - th, (g, 0, 0.4), 0.03, 0.5, 'bone', 'thigh' + sd, nz=0.03, nf=12)
        q, n = on(s, k_, (0, 0.2, 1), True)
        s.ell(q, (0.07, 0.09, 0.06), bone='shin' + sd, **B)
        spike(s, q + V(0, 0.03, 0.04), (0, 0.8, 0.6), 0.18, 0.035, (0, 0.3, -0.3), bone='shin' + sd)
        s.drape([lerp(k_, a_, 0.1) + V(0, 0, 0.1), lerp(k_, a_, 0.5) + V(0.01 * g, 0, 0.08), lerp(k_, a_, 0.95) + V(0, 0, 0.06)], [0.045, 0.035, 0.025], bone='shin' + sd, **B)
        spike(s, a_ + V(0, 0.02, -0.05), (0.2 * g, 0.5, -1), 0.18, 0.03, (0, 0.4, 0), bone='foot' + sd)
        plate(s, cp(0.18 * g, 0.1, -0.25), (0.2, 0.14, 0.13), up + V(0.5 * g, 0, 0), -fw, 0.035, 0.6, 'bone', 'chest', nz=0.03, nf=12)
        for i in range(4):
            a2 = i * 1.57 + 0.5; off = V(math.cos(a2), 0, math.sin(a2)) * 0.16
            s.drape([lerp(sh, el, 0.3) + off, lerp(sh, el, 0.65) + off, lerp(sh, el, 0.95) + off], [0.012, 0.03, 0.012], k=0.012, bone='arm' + sd)
            s.drape([lerp(th, k_, 0.15) + off, lerp(th, k_, 0.55) + off, lerp(th, k_, 0.95) + off], [0.015, 0.035, 0.015], k=0.012, bone='thigh' + sd)
        for i in range(3): s.drape([hp(0.08 * g, -0.04 + 0.04 * i, -0.08), lerp(J['neck'], c, .5) + V(0.2 * g, -0.1 + 0.08 * i, 0), cp(0.08 * g + 0.08 * g * i, 0.22, 0.25)], [0.015, 0.028, 0.015], k=0.012, bone='neck')
    s.drape([cp(0, 0.2, 0.35), cp(0, 0.0, 0.35), cp(0, -0.2, 0.3)], [0.04, 0.04, 0.015], bone='chest', **B)
    s.displace({'bone': (0.005, 20, 0, 1)})
    # long raking claws
    for g, sd in sides():
        pc, fd, fo, fs = paw(J, g)
        for i in range(4):
            o = (i - 1.5) / 1.5; d = unit(fd + fs * o * 0.3 - fo * 0.2)
            s.horn(pc + fd * 0.07 + fs * o * 0.075 + d * 0.1, unit(d + fs * o * 0.15 + fo * 0.15), 0.27 - 0.05 * abs(o), 0.034, -fo * 0.5, 'talon', n=9, sides=8, flat=0.65, up=fo, bone='hand' + sd)
    J['top'] = c + V(0, 0.25, 0.1)
    r = add_extra(brute_rig(J, Hd['jaw']), ex)
    r.sock('mouth', 'head', Hd['jaw'][1]); r.sock('head', 'head', hp(0, 0, 0.1))
    return s, r
