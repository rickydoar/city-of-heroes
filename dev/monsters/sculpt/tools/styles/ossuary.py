"""Style Ossuary: gaunt sinew-and-bone predators wearing grown ivory exoskeletons."""
import math
import numpy as np
from kit import *

LOOK = dict(detail='skin', detailAmt=0.25, detailScale=7, wet=0.12, wetPatch=1.0, sss=0xa04050, sssAmt=0.4, extAmt=0, grime=0.25, rimAmt=0.06, emit=3.0)
META = dict(hound=dict(stance=dict(crouch=0.06, rear=0.2), stride=1.6, jawMax=0.5),
            stalker=dict(stance=dict(lean=0.12, crouch=0.1, armOut=0.06, armFwd=0.15, elbow=0.3, stagger=0.12, wide=0.04), jawMax=0.5))
GLOW = 0x60e0ff
PARTS = dict(horn=grad_part(0x4a3a30, 0xbcae90, 0xe8e0cc, 0.45, amt=0.6, bump=1.0, rings=14),
             tooth=grad_part(0x6a4a40, 0xd8ccb0, 0xf2ecdc, 0.3, amt=0.3),
             claw=grad_part(0xb0a080, 0x5a4c44, 0x1c1818, 0.35, amt=0.3),
             eye=glow_part(GLOW))
B = dict(mat='bone', k=0.008)


def shade(sf, kind):
    """Materials: skin (sinew), bone, gum, socket, glow.
    s.opt: flesh (3-color ramp dark->light), bone (3-color ramp clean->stained), glow (color)."""
    o = sf.opt
    L = Layers(sf); n1 = sf.nz(3, 4); n2 = sf.nz(14, 3, seed=3)
    mu = sf.flow('muscle', 3.0, 1.3); d = detail(mu)
    fib = sf.flow('muscle', 0.9, 2.5)[:, 3]
    # sinew: bruised plum with pale fascia
    fl = ramp3(*o.get('flesh', (0x140e0e, 0x38221f, 0x664640)), np.clip((d - 0.4) * 0.8 + (n1 - 0.5) * 0.8, 0, 1))
    fas = ss(0.68, 0.85, fib) * ss(0.5, 0.65, n2)
    fl = mix(fl, C(0x9a8a84), fas * 0.5)
    vein = ss(0.72, 0.85, noise(sf.warp(5, 0.2), 9, 2, 1))
    fl = mix(fl, C(0x120a0c), vein * 0.6)
    L.put(1, fl, 0.5 + (mu[:, 3] - 0.5) * 0.25, mu[:, 3] * 0.008 + vein * 0.002)
    # bone: ivory with grime in the recesses and blood staining at the roots
    bt = sf.flow('bone', 2.5, 1.5); bd = detail(bt)
    crack = ss(0.025, 0.0, noise(sf.warp(8, 0.1), 9, 1, 3)) * ss(0.45, 0.6, n2)
    stain = np.clip((1 - sf.ao) * 1.3 + np.clip(sf.cav, 0, 1) * 0.7 + (n1 - 0.5) * 1.4 + (n2 - 0.5) * 0.4, 0, 1)
    bc = ramp3(*o.get('bone', (0xdccfb2, 0x98846a, 0x34261f)), stain + 0.08)
    grime = ss(0.45, 0.7, sf.nz(9, 4, seed=21)); bc = mix(bc, C(0x6a5440), grime * 0.45)
    bc = sc(bc, 0.6 + 0.4 * np.clip(bd, 0.3, 1.6)); bc = mix(bc, C(0x2a1c1c), crack * 0.8)
    L.put(sf.is_('bone'), bc, 0.5 + stain * 0.2, bt[:, 3] * 0.006 - crack * 0.003)
    L.put(sf.is_('gum'), sc(0x3a1418, 0.6 + d * 0.4), 0.3, mu[:, 3] * 0.003)
    L.put(sf.is_('socket'), 0x0c0608, 0.5)
    L.put(sf.is_('glow'), o.get('glow', GLOW), 0.3, emi=sc(o.get('glow', GLOW), 0.4 + 0.5 * n2))
    return L.done(ao=0.45, cav=0.3, edge=0.15)


def ribs(s, centers, ax, up, a0, a1, r, slide, g, bone):
    for i, c in enumerate(centers):
        k = (0.65 + 0.35 * math.sin(math.pi * (i + 0.5) / len(centers))) * s.rng.uniform(0.85, 1.15)
        P = arc(s, c, ax, up, a0 * g, a1 * g * (0.75 + 0.25 * k), 9, slide=slide * s.rng.uniform(0.8, 1.2))
        if len(P) > 3:
            s.tube(P, [r * 1.5 * k, r * 1.1 * k, r * 1.2 * k, r * 0.9 * k, r * 0.35], n=12, sy=0.75, sz=1.3, up=unit(P[len(P) // 2] - c), bone=bone(c) if callable(bone) else bone, **B)


def vert(s, p, ax, r, bone, up=(0, 1, 0)):
    ax, u, v = frame(ax, up)
    s.ell(p, (r * 0.7, r * 0.8, r * 1.3), ax=ax, up=u, bone=bone, **B)
    for g in (1, -1): s.cone(p, p + v * g * r * 2.2 - ax * r * 0.8, r * 0.5, r * 0.25, bone=bone, **B)


def blade(s, p, d, L, r, back=(0, 0, -1), side=(1, 0, 0), **kw):
    d = unit(d); w = unit(np.cross(side, d)); b = V(back)
    s.sweep(spline([V(p) - d * r, V(p) + d * L * 0.4 - b * L * 0.04, V(p) + d * L * 0.75 + b * L * 0.12, V(p) + d * L * 0.95 + b * L * 0.42], 14), [r * 1.1, r, r * 0.75, r * 0.4, 0.002], 'horn', sides=10, flat=0.38, up=w, ridge=0.08, nr=4, rough=0.05, anchor=p, **kw)


def hound(h):
    s = hound_grid(h, w=0.6, top=1.5, z0=-1.75, z1=1.55)
    tail = [(0, 0.95, -0.62), (0, 0.98, -0.95), (0, 0.9, -1.28), (0, 0.72, -1.58)]
    J = quad(s, bulk=0.95, hunch=0.12, leg=1.04, headk=1.15, musc=1.05, waist=0.72, width=1.05, heady=-0.06, chestk=1.05, tail=tail, soft=0.6)
    s.base(); s.displace({'skin': (0.007, 26, 1, 0.18)})
    with_head(J, skull_head(s, J['head'] + V(0, 0, 0.04), 1.2, 0.25, 0.3, 0.36, mat='bone', flesh='skin', saber=1.6, fang=1.15, eye=0.013))
    hp, H = J['hp'], J['H']; s.bone = 'head'
    for g in (1, -1):
        s.sweep(spline([hp(0.06 * g, 0.09, -0.04), hp(0.15 * g, 0.17, -0.16), hp(0.21 * g, 0.2, -0.34), hp(0.19 * g, 0.3, -0.5)], 16), [0.045, 0.036, 0.02, 0.002], 'horn', sides=12, ridge=0.06, nr=6, rings=0.05, bone='head')
        s.horn(hp(0.11 * g, -0.01, -0.04), (g, -0.2, -0.8), 0.16, 0.025, (0, 0, -0.4), 'horn', flat=0.6, bone='head')
    # vertebrae and dorsal blades
    sp = spine_pts(J, 20)[:-2]; top, ok = s.hits(sp, (0, 1, 0), 1, True)
    for i in range(len(top)):
        ax = unit(top[min(i + 1, len(top) - 1)] - top[max(i - 1, 0)]); t = i / (len(top) - 1)
        vert(s, top[i], ax, 0.035 + 0.012 * t, bone_at(J, top[i][2]))
        k = math.exp(-((t - 0.68) / 0.3) ** 2)
        if i % 2 == 0 and t < 0.93: blade(s, top[i] + [0, 0.01, 0], (0, 1, -0.25 - 0.3 * (1 - t)), 0.1 + 0.42 * k * s.rng.uniform(0.85, 1.15), 0.03 + 0.025 * k)
        elif k > 0.3:
            for g in (1, -1): s.horn(top[i] + [0.05 * g, -0.02, 0], (g * 0.7, 1, -0.5), 0.3 * k, 0.03, (0, -0.1, -0.5), 'horn', flat=0.6)
    # tail vertebrae
    tp = spline(tail, 14)
    for i in range(1, 13):
        r = 0.05 * (1 - i / 15); vert(s, tp[i], tp[i + 1] - tp[i], r, f'tail{min(2, i * 3 // 13)}')
        if i % 2 == 0: blade(s, tp[i] + [0, r * 0.6, 0], (0, 1, -0.6), 0.1 * (1 - i / 18), 0.022)
    s.horn(tp[-2], tp[-1] - tp[-2], 0.3, 0.04, (0, 0.3, 0), 'horn', flat=0.35, up=(0, 1, 0))
    # rib cage, sternum, pelvis
    cs = [lerp(J['spine'] + [0, -0.02, -0.08], J['chest'] + [0, -0.08, 0.1], t) for t in np.linspace(0, 1, 6)]
    for g in (1, -1):
        ribs(s, cs, (0, 0, 1), (0, 1, 0), 0.25, 2.8, 0.024, -0.14, g, lambda c: bone_at(J, c[2]))
        th, kn, an, to = [mx(p, g) for p in J['rear']]; sh, el, wr, pw = [mx(p, g) for p in J['front']]
        sd = 'L' if g > 0 else 'R'
        # scapula shield with spurs
        c = lerp(sh, J['chest'] + [0.12 * g, 0.15, 0], 0.35)
        plate(s, c + [0.08 * g, 0, 0], (0.2, 0.14, 0.11), (0, -1, 0.5), (g, 0, 0), 0.03, 0.5, 'bone', 'chest')
        p, n = on(s, c, (g, 0.5, 0))
        for i in range(3): blade(s, p + V(0, -0.07 * i, 0.06 - 0.07 * i), (g * 0.8, 0.8 - 0.2 * i, -0.5), 0.26 - 0.05 * i, 0.045, side=(0, 0.3, 1))
        plate(s, J['hip'] + [0.12 * g, 0.08, 0], (0.16, 0.12, 0.09), (0, -0.3, 1), (g, 0.6, 0), 0.025, 0.6, 'bone', 'hips')
        # limb greaves
        s.drape([lerp(el, wr, 0.05) + [0.06 * g, 0, 0.04], lerp(el, wr, 0.5) + [0.05 * g, 0, 0.04], lerp(el, wr, 0.95) + [0.03 * g, 0, 0.03]], [0.03, 0.028, 0.018], bone='fore' + sd, **B)
        s.drape([lerp(kn, an, 0.0) + [0.03 * g, 0, 0.08], lerp(kn, an, 0.5) + [0.03 * g, 0, 0.05], an + [0.02 * g, 0, 0.04]], [0.032, 0.024, 0.018], bone='shin' + sd, **B)
        s.ell(kn + [0.02 * g, 0, 0.07], (0.04, 0.05, 0.035), bone='shin' + sd, **B)
        s.horn(el + [0.02 * g, 0, -0.07], (0.3 * g, 0.5, -1), 0.2, 0.03, (0, 0.4, 0), 'horn', flat=0.6)
        s.horn(an + [0, 0.02, -0.04], (0.2 * g, 0.6, -1), 0.13, 0.022, (0, 0.4, 0), 'horn')
        for i in range(3): s.horn(lerp(el, wr, 0.2 + 0.25 * i) + [0.06 * g, 0, 0], (g, 0.5, -0.6), 0.09, 0.018, (0, 0.3, -0.2), 'horn', n=6, sides=7)
        # neck tendons
        for i in range(3):
            s.drape([hp(0.09 * g, -0.06 + 0.06 * i, -0.04), lerp(J['neck'], J['head'], 0.5) + [0.15 * g, -0.12 + 0.1 * i, 0], sh + [0, -0.15 + 0.15 * i, 0.08]], [0.012, 0.022, 0.012], k=0.012, bone='neck')
    s.drape([J['neck'] + [0, -0.3, 0.1], J['chest'] + [0, -0.4, 0.1], J['spine'] + [0, -0.3, 0.1]], [0.03, 0.035, 0.015], bone='chest', **B)
    s.displace({'bone': (0.004, 22, 0, 1)})
    return s, quad_rig(J)


def skull(s, c, H=1.0):
    Hd = skull_head(s, c, H, 0.3, 0.13, 0.42, wide=1.1, tall=1.1, mat='bone', flesh='skin', dome=1.25, saber=1.2, nteeth=7, fang=1.1, eye=0.013)
    hp = Hd['hp']
    for g in (1, -1):
        s.sweep(spline([hp(0.07 * g, 0.09, -0.06), hp(0.16 * g, 0.18, -0.17), hp(0.22 * g, 0.32, -0.2), hp(0.2 * g, 0.46, -0.1)], 18), [0.05, 0.038, 0.022, 0.002], 'horn', sides=12, ridge=0.06, nr=6, rings=0.05, bone='head')
        s.horn(hp(0.11 * g, -0.01, -0.04), (g, -0.1, -0.7), 0.14, 0.022, (0, 0.2, -0.4), 'horn', bone='head')
    return Hd


def stalker(h):
    s = biped_grid(h, w=1.0, top=2.4, z0=-0.6, z1=1.1)
    J = human(s, 'lean', 1.15, girth={'spine_03': (1.25, 1.15), 'spine_01': 0.8, 'spine_02': 0.9, 'upperarm': 1.2, 'lowerarm': 1.25, 'hand': 1.35, 'thigh': 1.2, 'calf': 1.15, 'neck_01': 1.1, 'foot': 1.15},
              length={'clavicle': 1.4, 'upperarm': 1.3, 'lowerarm': 1.4, 'spine_02': 1.1, 'neck_01': 1.3},
              bend={'spine_01': 0.12, 'spine_02': 0.2, 'spine_03': 0.25, 'neck_01': 0.5},
              aim={'upperarm': (0.45, -1, 0.1), 'lowerarm': (0.2, -1, 0.6), 'thigh': (0.2, -1, 0.3), 'calf': (0.05, -1, -0.3)}, curl=0.22, inflate=0.002)
    s.base(); s.displace({'skin': (0.006, 28, 1, 0.18)})
    cp, up, fw = J['cp'], J['up'], J['fw']
    Hd = skull(s, J['head'] + V(0, 0.08, 0.08), 1.3)
    # spine
    bp = back_pts(J, 16); bk, _ = s.hits(bp, -fw, 1, True)
    for i in range(len(bk)):
        t = i / (len(bk) - 1); vert(s, bk[i], up, 0.03, bbone(J, bk[i][1]), up=-fw)
        k = math.exp(-((t - 0.75) / 0.25) ** 2)
        if i % 2 == 0 or k > 0.5: blade(s, bk[i], -fw + up * 0.9, 0.08 + 0.4 * k, 0.025 + 0.03 * k, back=-up)
    cs = [cp(0, y, 0.03) for y in np.linspace(-0.2, 0.14, 6)]
    for g in (1, -1):
        sd = 'L' if g > 0 else 'R'; X = lambda k: mx(J[k], g)
        sh, el, wr, th, kn, an = map(X, ('sh', 'el', 'wr', 'hp', 'kn', 'an'))
        ribs(s, cs, up, -fw, 0.2, 2.95, 0.021, -0.12, -g, lambda c: bbone(J, c[1]))
        s.drape([cp(0.02 * g, 0.2, 0.2), cp(0.15 * g, 0.22, 0.15), sh + fw * 0.06], [0.02, 0.022, 0.025], bone='chest', **B)  # clavicle
        # pauldron of stacked bone
        plate(s, lerp(sh, el, 0.05) + V(0.05 * g, 0.06, 0), (0.2, 0.14, 0.15), el - sh, (g, 0.6, 0), 0.045, 0.5, 'bone', 'arm' + sd, nz=0.02, nf=12)
        p, _ = on(s, sh, (g * 0.6, 1, 0))
        for i in range(3): blade(s, p + V(0.03 * g * i, -0.04 * i, 0.06 - 0.07 * i), (g * (0.4 + 0.3 * i), 1, -0.2), 0.34 - 0.08 * i, 0.05, back=(g * 0.3, 0, -1))
        # forearm scythe
        o = V(g, 0, -0.3)
        s.drape([el + o * 0.06, lerp(el, wr, .5) + o * 0.06, wr + o * 0.04], [0.035, 0.035, 0.022], bone='fore' + sd, **B)
        d = unit(wr - el); b0 = lerp(el, wr, 0.15) + o * 0.04
        s.blade([b0, lerp(el, wr, 0.6) + o * 0.13, wr + d * 0.25 + o * 0.12, wr + d * 0.55 + o * 0.0], [0.03, 0.06, 0.04, 0.002], 'horn', th=0.22, up=o, bone='fore' + sd)
        s.horn(el + o * 0.04, -d + o * 0.5, 0.2, 0.03, o * 0.3, 'horn', flat=0.5, up=o)
        # pelvis crest, knee, shin
        s.drape([J['hip'] + V(0.05 * g, 0.08, -0.2), J['hip'] + V(0.25 * g, 0.1, 0), J['hip'] + V(0.1 * g, -0.02, 0.2)], [0.02, 0.035, 0.02], bone='hips', **B)
        s.ell(kn + V(0, 0.01, 0.07), (0.05, 0.065, 0.04), bone='shin' + sd, **B)
        s.horn(kn + V(0, 0.03, 0.09), (0, 0.8, 0.6), 0.12, 0.025, (0, 0.3, -0.3), 'horn')
        s.drape([kn + V(0, -0.05, 0.08), lerp(kn, an, .5) + V(0.01 * g, 0, 0.07), an + V(0, 0.05, 0.05)], [0.035, 0.03, 0.02], bone='shin' + sd, **B)
        plate(s, lerp(th, kn, 0.45) + V(0.08 * g, 0, 0.03), (0.17, 0.1, 0.08), kn - th, (g, 0, 0.4), 0.025, 0.5, 'bone', 'thigh' + sd, nz=0.03, nf=12)
        plate(s, cp(0.14 * g, 0.1, -0.16), (0.17, 0.12, 0.1), up + V(0.5 * g, 0, 0), -fw, 0.03, 0.6, 'bone', 'chest', nz=0.03, nf=12)
        plate(s, lerp(el, wr, 0.45) + o * 0.04, (0.2, 0.08, 0.08), d, o, 0.025, 0.6, 'bone', 'fore' + sd, nz=0.02, nf=14)
        for i in range(4):  # exposed tendons
            a_ = i * 1.57 + 0.5; off = V(math.cos(a_), 0, math.sin(a_)) * 0.12
            s.drape([lerp(sh, el, 0.25) + off, lerp(sh, el, 0.6) + off, lerp(sh, el, 0.95) + off], [0.01, 0.024, 0.01], k=0.01, bone='arm' + sd)
            s.drape([lerp(th, kn, 0.15) + off, lerp(th, kn, 0.55) + off, lerp(th, kn, 0.95) + off], [0.012, 0.03, 0.012], k=0.012, bone='thigh' + sd)
        for i in range(2): s.drape([Hd['hp'](0.08 * g, -0.02, -0.08 + 0.06 * i), lerp(J['neck'], J['head'], .5) + V(0.1 * g, 0, 0.02 * i), cp(0.05 * g + 0.1 * g * i, 0.2, 0.2)], [0.012, 0.02, 0.012], k=0.012, bone='neck')
    s.drape([cp(0, 0.18, 0.25), cp(0, 0.0, 0.25), cp(0, -0.15, 0.25)], [0.03, 0.03, 0.012], bone='chest', **B)
    s.displace({'bone': (0.004, 22, 0, 1)})
    talons(s, J, 0.13, 0.015)
    J['top'] = J['head'] + V(0, 0.25, 0.1)
    return s, brute_rig(J, Hd['jaw'])
