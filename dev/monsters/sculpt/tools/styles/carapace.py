"""Style Carapace Brood: insectoid hunters in overlapping iridescent chitin."""
import math
import numpy as np
from kit import *

LOOK = dict(detail='skin', detailAmt=0.15, detailScale=8, wet=0.6, wetPatch=0.4, coatRough=0.18, irid=0.5, sss=0x80c040, sssAmt=0.3, extAmt=0, grime=0.15, rimAmt=0.08, emit=2.5)
META = dict(hound=dict(stance=dict(crouch=0.08, rear=0.25), stride=1.5, jawMax=0.5, tentAmp=0.6),
            stalker=dict(stance=dict(lean=0.1, crouch=0.1, armOut=0.1, armFwd=0.2, elbow=0.35, stagger=0.12, wide=0.05), jawMax=0.5))
GLOW = 0x9cf040
PARTS = dict(horn=grad_part(0x0a1826, 0x12404e, 0x8a9a80, 0.32, 'chitin', amt=0.5, bump=0.6, metal=0.2),
             claw=grad_part(0x0c2434, 0x0e1820, 0x8aa898, 0.28, 'chitin', amt=0.4, metal=0.2),
             tooth=grad_part(0x30402a, 0xa8b890, 0xe8f0d0, 0.3),
             eye=lambda u, v: dict(alb=C(0x203008), rough=0.08, emi=sc(GLOW, (0.08 + 0.8 * ss(0.6, 1, v)) * (0.55 + 0.45 * (np.sin(u * 70) * np.sin(v * 40) > 0)))),
             sac=lambda u, v: dict(alb=C(0x507020), rough=0.15, emi=sc(GLOW, 0.25 + 0.6 * np.sin(v * 3.14) * pnoise(u, v, 3, 2) * 1.6)))
CH = dict(mat='plate', k=0.006)


def shade(sf, kind):
    """Materials: skin (membrane), plate, gum, socket, glow.
    s.opt: shell (3-color ramp), edge (worn rim color), membrane (3-color ramp), glow (color)."""
    o = sf.opt; GLOW = o.get('glow', globals()['GLOW'])
    L = Layers(sf); n1 = sf.nz(3, 4); n2 = sf.nz(16, 3, seed=5)
    # membrane: ribbed, dark olive-black with glowing seams
    sk = sf.tri('hide', 3.0); rib = 0.5 + 0.5 * np.sin(sf.F[:, 1] * 130 + n2 * 8 + n1 * 10)
    mem = ramp3(*o.get('membrane', (0x14161a, 0x3a3e3c, 0x6e6c60)), rib * 0.45 + (sk[:, 3] - 0.5) * 0.7 + (n1 - 0.5) * 0.5)
    seam = ss(0.35, 0.8, sf.cav) * ss(0.5, 0.62, sf.nz(5, 3, seed=9))
    L.put(1, mix(mem, C(0x6a9020), seam * 0.7), 0.45, rib * 0.004 + sk[:, 3] * 0.003, emi=sc(GLOW, seam * 0.5))
    # chitin
    ch = sf.flow('chitin', 2.0, 1.3); cd = detail(ch)
    stri = 0.5 + 0.5 * np.sin(sf.F[:, 0] * 220 + n1 * 20)
    hue = np.clip(sf.id * 0.5 + (n1 - 0.5) * 1.5 + 0.25, 0, 1)
    base = ramp3(*o.get('shell', (0x101e50, 0x0c4a62, 0x146a5c)), hue)
    base = mix(sc(0x06121e, np.ones(sf.n)), base, ss(0.0, 0.6, sf.t) * 0.8 + 0.2)
    spots = ss(0.2, 0.1, sf.nz(26, 1, 2)) * ss(0.7, 0.8, sf.nz(26, 1, 4))
    edge = ss(0.15, 0.6, -sf.cav)
    c = sc(base, (0.6 + 0.4 * np.clip(cd, 0.4, 1.8)) * (0.9 + 0.2 * stri))
    c = mix(c, C(o.get('edge', 0x5aa898)), edge * 0.55); c = mix(c, C(0xa8c070), spots * 0.6)
    c = mix(c, C(0x3a3428), ss(0.2, 0.7, sf.cav) * 0.6)
    scr = ss(0.8, 0.9, sf.nz(20, 2, 1, st=(1, 3, 0.5)))
    c = mix(c, C(0x90b0b0), scr * 0.25)
    L.put(sf.is_('plate'), c, 0.3 + (ch[:, 3] - 0.5) * 0.25 + scr * 0.2 + edge * 0.15, ch[:, 3] * 0.005 + stri * 0.0015 + spots * 0.001, metal=0.25)
    L.put(sf.is_('gum'), 0x1a2410, 0.25, emi=C(GLOW) * 0.12)
    L.put(sf.is_('socket'), 0x050808, 0.3)
    L.put(sf.is_('glow'), 0x608020, 0.2, emi=sc(GLOW, 0.3 + 0.5 * n2))
    return L.done(ao=0.5, cav=0.35, edge=0.1)


def seg(s, a, b, r, bone, n=1, out=(1, 0, 0), cover=1.0, th=0.03):
    """Overlapping shell segments along a limb."""
    d = V(b) - V(a); L = np.linalg.norm(d); d = unit(d)
    for i in range(n):
        c = lerp(a, b, (i + 0.5) / n) + V(out) * r * (1 - cover) * 1.5
        plate(s, c, (L / n * 0.6, r * 1.3, r * (0.7 + 0.7 * cover)), d, out, th * 0.5, 2.6, 'plate', bone, nz=0.012, nf=14)


def scythe(s, pts, w, up, mat='claw', bone=None, teeth_n=0):
    s.blade(pts, w, mat, th=0.3, up=up, n=20, bone=bone)
    P = spline(pts, 16)
    for i in range(teeth_n):
        k = 4 + int(i * 9 / max(teeth_n, 1)); d = unit(P[k + 1] - P[k]); inn = unit(V(up) - d * (V(up) @ d))
        j = len(s.parts); s.horn(P[k] - inn * 0.02, -inn + d * 0.6, 0.06, 0.014, mat='tooth', n=4, sides=6, bone=bone); anchor_since(s, j, P[0])


def eyes(s, c, n, r, count=3, spread=0.05, bone='head'):
    n = unit(n); _, u, v = frame(n)
    for i in range(count):
        a = i * 2.4; o = (u * math.cos(a) + v * math.sin(a)) * spread * (i > 0) * (1 + i * 0.25); rr = r * (1 - 0.18 * i)
        p = s.snap([V(c) + o], 0.0, base=False)[0]
        s.sub('ell', p, rr * 1.15, mat='socket', k=0.006); s.ball(p - n * rr * 0.2, rr, 'eye', ax=n, bone=bone)


def mandible(s, extra, root, g, L, fwd, name):
    f = V(fwd); o = V(g, 0, 0)
    pts = [root, root + (f * 0.4 + o * 0.45 + V(0, -0.15, 0)) * L, root + (f * 0.9 + o * 0.35 + V(0, -0.2, 0)) * L, root + (f * 1.25 - o * 0.05 + V(0, -0.05, 0)) * L]
    s.cone(root, lerp(root, pts[1], 0.6), L * 0.16, L * 0.12, bone=name, **CH)
    scythe(s, pts, [L * 0.13, L * 0.15, L * 0.1, 0.003], o, 'horn', name, 4)
    extra.append(([name], 'head', [root, pts[3]]))


def hound(h):
    s = hound_grid(h, w=0.7, top=1.9, z0=-1.7, z1=1.6); ex = []
    tail = [(0, 0.86, -0.6), (0, 1.0, -1.0), (0, 1.3, -1.3), (0, 1.65, -1.25), (0, 1.8, -0.95)]
    J = quad(s, bulk=0.85, hunch=0.04, leg=0.98, headk=1.1, musc=0.8, paw=False, waist=0.7, width=1.15, heady=-0.06, chestk=1.0, tail=tail, soft=1.4)
    hp, H, hd, hu = J['hp'], J['H'], J['hd'], J['hu']
    # insect head
    s.bone = 'head'; s.mat = 'plate'
    s.ell(hp(0, 0.02, 0.08), (0.2 * H, 0.12 * H, 0.15 * H), ax=hd, up=hu, k=0.04)
    s.cone(hp(0, 0.03, 0.1), hp(0, -0.03, 0.4), 0.13 * H, 0.04 * H, sy=0.7, sz=1.2, up=hu, k=0.03)
    s.cone(hp(0, 0.1, 0.2), hp(0, 0.2, -0.25), 0.1 * H, 0.03 * H, sy=0.35, sz=1.9, up=hu, k=0.03)  # crest shield
    s.tube([hp(0, 0.22, -0.25), hp(0, 0.17, 0.05), hp(0, 0.03, 0.4)], [0.015, 0.03, 0.012], sz=0.6, k=0.015)
    for g in (1, -1):
        s.cone(hp(0.08 * g, 0.09, 0.3), hp(0.17 * g, 0.1, 0.05), 0.02, 0.05, sy=0.5, sz=1.3, up=hu, k=0.015)
        s.cone(hp(0.13 * g, -0.02, 0.15), hp(0.2 * g, -0.04, -0.12), 0.06, 0.015, sy=1.2, sz=0.5, up=hu, k=0.015)
    s.mat = 'skin'
    s.sub('ell', hp(0, -0.1, 0.25), (0.14 * H, 0.06 * H, 0.08 * H), ax=hd, up=hu, mat='gum', k=0.015)
    s.cone(hp(0, -0.12, 0.05), hp(0, -0.24, 0.3), 0.07, 0.03, sy=0.6, sz=1.2, up=hu, bone='jaw', **CH)
    for g in (1, -1): teeth(s, hp(0.05 * g, -0.15, 0.15), hp(0.015 * g, -0.22, 0.3), 5, 0.05, 0.012, hu, bone='jaw')
    # hooked feet
    for g in (1, -1):
        sd = 'L' if g > 0 else 'R'
        for bn, c in (('hand', J['front']), ('foot', J['rear'])):
            a, b = mx(c[2], g), mx(c[3], g)
            s.cone(a, b + [0, 0.02, 0], 0.05, 0.035, bone=bn + sd, **CH)
            for o in (-1, 1): s.horn(b + [o * 0.02, 0.03, 0], (o * 0.5, -0.1, 1), 0.16, 0.028, (0, -0.35, 0), 'claw', flat=0.6, up=(0, 1, 0), bone=bn + sd)
            s.horn(b + [0, 0.05, -0.03], (0, -0.2, -1), 0.1, 0.02, (0, -0.3, 0), 'claw', bone=bn + sd)
    s.base()
    # dorsal tergites, front to back so each overlaps the next
    sp = spine_pts(J, 13)[1:-1]
    for i in range(len(sp) - 1):
        c = sp[i]; ax = unit(sp[i + 1] - c); t = i / (len(sp) - 2)
        band(s, c + [0, 0.22, 0], -ax, (0, 1, 0), 0.05, 0.27, 0.018, 3.2, bone=bone_at(J, c[2]), rnd=0.03, nz=0.015, nf=12)
        p, _ = on(s, c, (0, 1, 0))
        k = math.sin(math.pi * (0.2 + 0.7 * t))
        s.horn(p - ax * 0.03, (0, 0.8, -1), 0.12 + 0.25 * k, 0.04 + 0.02 * k, (0, -0.25, -0.2), 'horn', flat=0.35, up=(0, 1, 0.5))
        if 0.2 < t < 0.85:
            for g in (1, -1):
                q, _ = on(s, c, (g, 0.3, 0)); s.horn(q, (g, 0.3, -1), 0.16 * k + 0.05, 0.03, (0, 0, -0.3), 'horn', flat=0.5, up=(0, 1, 0))
    tp = spline(tail, 12)
    for i in range(11):
        ax = unit(tp[i + 1] - tp[i]); r = 0.085 * (1 - i / 16)
        s.cone(tp[i], lerp(tp[i], tp[i + 1], 0.8), r * 1.15, r * 0.85, bone=f'tail{min(3, i * 4 // 11)}', **CH)
    s.ell(tp[-1], (0.1, 0.07, 0.07), ax=tp[-1] - tp[-2], bone='tail3', **CH)
    s.horn(tp[-1], (0, -0.1, 1), 0.4, 0.055, (0, -0.6, 0), 'claw', n=12, flat=0.7)
    s.ball(tp[-1] + [0, -0.06, 0], 0.045, 'sac', ax=(0, 0, 1), sc=(1.4, 1, 1))
    for g in (1, -1):
        sd = 'L' if g > 0 else 'R'
        for bn, a, b in limbs(J, g):
            if bn.startswith(('arm', 'thigh')): seg(s, a, b, 0.13, bn, 2, (g, 0.2, 0.2), 0.5, 0.03)
            elif bn.startswith(('fore', 'shin')):
                seg(s, a, b, 0.07, bn, 2, (g * 0.5, 0, 1), 0.7, 0.022)
                s.horn(a + [0.03 * g, 0.02, -0.05], (0.3 * g, 0.6, -1), 0.22, 0.035, (0, 0.3, -0.2), 'horn', flat=0.5, up=(0, 1, 0))
        # elytra over the shoulders
        c = J['chest'] + V(0.16 * g, 0.12, 0.05)
        s.cone(c + [0, 0.08, 0.2], c + [0.14 * g, 0.12, -0.55], 0.16, 0.03, sy=0.3, sz=1.0, up=(g * 0.8, 1, 0), bone='chest', mat='plate', k=0.01, bulge=0.05)
        s.horn(c + [0.14 * g, 0.12, -0.5], (0.2 * g, 0.1, -1), 0.25, 0.035, (0, 0.3, 0), 'horn', flat=0.5, up=(0, 1, 0))
        # raptorial forelimbs from the shoulders
        r0 = J['chest'] + V(0.15 * g, 0.15, 0.15); r1 = r0 + V(0.28 * g, 0.42, -0.05); r2 = r1 + V(0.05 * g, -0.3, 0.5)
        s.cone(r0, r1, 0.06, 0.035, bulge=0.03, taper=0.6, sy=1.3, sz=0.8, up=(0, 0, 1), bone=f'xarm0{sd}', **CH); s.ell(r1, 0.05, bone=f'xfore0{sd}', **CH)
        scythe(s, [r1, lerp(r1, r2, .5) + [0, 0.06, 0], r2, r2 + [0, -0.2, 0.15]], [0.04, 0.075, 0.05, 0.003], (0, 1, 0.6), 'horn', f'xfore0{sd}', 5)
        ex += [([f'xarm0{sd}', f'xfore0{sd}'], 'chest', [r0, r1, r2])]
        # glow vents on the flank
        for i in range(4):
            p, n = on(s, lerp(J['spine'], J['chest'], i / 3) + [0, -0.12, 0], (g, -0.2, 0))
            s.ell(p - n * 0.012, (0.012, 0.04, 0.03), ax=(0, 0.3, 1), mat='glow', k=0.01, bone=bone_at(J, p[2]))
        eyes(s, hp(0.12 * g, 0.03, 0.2), (g, 0.3, 0.6), 0.026, 3, 0.045)
        mandible(s, ex, hp(0.1 * g, -0.06, 0.15), g, 0.36, hd, 'jaw' + sd)
        teeth(s, hp(0.05 * g, -0.07, 0.2), hp(0.015 * g, -0.06, 0.36), 5, 0.05, 0.012, -hu, bone='head')
        s.horn(hp(0.12 * g, 0.15, -0.1), (g * 0.6, 0.4, -1), 0.3, 0.04, (0, 0.3, 0), 'horn', flat=0.4, up=(g, 0, 0), bone='head')
    J['jaw'] = (hp(0, -0.1, 0.05), hp(0, -0.24, 0.3)); J['nose'] = hp(0, 0, 0.42)
    return s, add_extra(quad_rig(J), ex)


def stalker(h):
    s = biped_grid(h, w=1.15, top=2.6, z0=-1.0, z1=1.2); ex = []
    J = human(s, 'lean', 1.12, girth={'spine_03': (1.25, 1.15), 'spine_01': 0.8, 'spine_02': 0.85, 'upperarm': 1.1, 'lowerarm': 1.2, 'hand': 1.2, 'thigh': 1.15, 'calf': 1.05, 'foot': 1.1},
              length={'clavicle': 1.3, 'upperarm': 1.15, 'lowerarm': 1.25, 'spine_01': 1.2, 'spine_02': 1.2},
              bend={'spine_01': 0.1, 'spine_02': 0.12, 'spine_03': 0.15, 'neck_01': 0.4},
              aim={'upperarm': (0.55, -1, 0.0), 'lowerarm': (0.25, -0.8, 0.8), 'thigh': (0.25, -1, 0.35), 'calf': (0.05, -1, -0.35)}, curl=0.25)
    cp, up, fw = J['cp'], J['up'], J['fw']
    c = J['head'] + V(0, 0.08, 0.08); hd = unit((0, -0.35, 1)); hu = unit(np.cross(hd, (1, 0, 0)))
    hp = lambda x, y, z: c + (V(x, 0, 0) + hu * y + hd * z) * 1.25
    s.bone = 'head'; s.mat = 'plate'
    s.ell(hp(0, 0.02, 0.0), (0.21, 0.15, 0.15), ax=hd, up=hu, k=0.04)
    s.cone(hp(0, 0.0, 0.06), hp(0, -0.06, 0.24), 0.135, 0.05, sy=0.75, sz=1.1, up=hu, k=0.03)
    s.cone(hp(0, 0.08, 0.1), hp(0, 0.22, -0.42), 0.135, 0.05, sy=0.4, sz=1.7, up=hu, k=0.03)
    s.tube([hp(0, 0.25, -0.42), hp(0, 0.17, -0.05), hp(0, 0.0, 0.26)], [0.015, 0.03, 0.012], sz=0.6, k=0.015)
    for g in (1, -1):
        s.cone(hp(0.03 * g, 0.06, 0.2), hp(0.14 * g, 0.09, 0.0), 0.02, 0.055, sy=0.5, sz=1.3, up=hu, k=0.015)
        s.cone(hp(0.11 * g, -0.04, 0.08), hp(0.17 * g, -0.06, -0.15), 0.06, 0.015, sy=1.2, sz=0.5, up=hu, k=0.015)
    s.mat = 'skin'
    s.sub('ell', hp(0, -0.12, 0.14), (0.125, 0.06, 0.085), ax=hd, up=hu, mat='gum', k=0.015)
    s.cone(hp(0, -0.1, -0.02), hp(0, -0.22, 0.16), 0.07, 0.03, sy=0.6, sz=1.2, up=hu, bone='jaw', **CH)
    # abdomen
    ab = [J['hip'] + V(0, 0.0, -0.08), J['hip'] + V(0, -0.05, -0.35), J['hip'] + V(0, -0.2, -0.6), J['hip'] + V(0, -0.4, -0.75)]
    s.tube(ab, [0.1, 0.17, 0.14, 0.04], n=12, bones=['tail0', 'tail1', 'tail2'], k=0.04); ex.append((['tail0', 'tail1', 'tail2'], 'hips', ab))
    s.base()
    # torso plates
    for i, y in enumerate(np.linspace(-0.4, 0.25, 8)):
        cc = cp(0, y, 0.0) if y > -0.15 else lerp(J['chest'], J['hip'], (-y - 0.1) / 0.35)
        band(s, cc - fw * 0.2, -up, fw, 0.04, 0.24, 0.016, 3, bone=bbone(J, cc[1]), rnd=0.03, nz=0.012, nf=12)  # back
        if y < -0.05: plate(s, cc + fw * 0.15, (0.04, 0.1, 0.09), -up, fw, 0.012, 2.2, 'plate', bbone(J, cc[1]))
    for g in (1, -1):
        sd = 'L' if g > 0 else 'R'; X = lambda k: mx(J[k], g)
        sh, el, wr, th, kn, an = map(X, ('sh', 'el', 'wr', 'hp', 'kn', 'an'))
        for i in range(3): plate(s, cp((0.13 - 0.02 * i) * g, 0.16 - 0.1 * i, 0.17), (0.15 - 0.02 * i, 0.12, 0.065), V(g, 0.5, 0) + up * 0.2, fw, 0.045 - 0.008 * i, 0.5, 'plate', 'chest', nz=0.01, nf=14)
        plate(s, cp(0.13 * g, 0.08, -0.18), (0.24, 0.14, 0.13), up, -fw, 0.05, 0.6, 'plate', 'chest')
        # swept pauldrons
        for i in range(3):
            cc = lerp(sh, el, i * 0.17 - 0.05) + V(0.05 * g, 0.05, 0)
            plate(s, cc, (0.1, 0.15, 0.15), el - sh, (g, 0.7, 0), 0.025, 2.4, 'plate', 'arm' + sd)
        p, _ = on(s, sh, (g * 0.5, 1, 0))
        s.cone(p - [0.05 * g, 0.04, 0], p + [0.3 * g, 0.22, -0.12], 0.12, 0.02, sy=0.3, up=(g * 0.3, 1, 0.3), bone='arm' + sd, **CH)
        s.horn(p + [0.26 * g, 0.2, -0.11], (g, 0.8, -0.4), 0.25, 0.035, (0, 0.4, -0.2), 'horn', flat=0.5, bone='arm' + sd)
        seg(s, lerp(sh, el, .4), el, 0.07, 'arm' + sd, 1, (g, 0, 0), 0.8, 0.02)
        seg(s, el, wr, 0.07, 'fore' + sd, 2, (g, 0.3, 0), 0.8, 0.028)
        d = unit(wr - el); o = unit(V(g * 0.5, 0.6, -0.4))
        scythe(s, [lerp(el, wr, 0.2) + o * 0.04, wr + o * 0.16, wr + d * 0.4 + o * 0.14, wr + d * 0.7 - o * 0.08], [0.035, 0.075, 0.05, 0.003], o, 'horn', 'fore' + sd, 5)
        s.horn(el + o * 0.03, -d + o * 0.6, 0.22, 0.03, o * 0.3, 'horn', bone='fore' + sd)
        seg(s, th, kn, 0.11, 'thigh' + sd, 2, (g, 0, 0.5), 0.5, 0.03)
        seg(s, kn, an, 0.08, 'shin' + sd, 2, (g * 0.3, 0, 1), 0.7, 0.025)
        s.horn(kn + V(0, 0.02, 0.08), (0, 0.9, 0.6), 0.18, 0.035, (0, 0.3, -0.4), 'horn', flat=0.5)
        # dorsal scythe arms
        r0 = cp(0.12 * g, 0.15, -0.12); r1 = r0 + V(0.5 * g, 0.5, -0.3); r2 = r1 + V(0.25 * g, 0.05, 0.6)
        s.cone(r0, r1, 0.065, 0.035, bulge=0.035, taper=0.6, sy=1.3, sz=0.8, up=(0, 0, 1), bone=f'xarm0{sd}', **CH)
        for i in range(3): s.horn(lerp(r0, r1, 0.4 + 0.2 * i) + [0, 0.03, -0.03], (0.3 * g, 0.6, -1), 0.12, 0.022, (0, 0.2, 0), 'horn', bone=f'xarm0{sd}'); s.ell(r1, 0.055, bone=f'xfore0{sd}', **CH)
        scythe(s, [r1, lerp(r1, r2, .5) + [0, 0.06, 0], r2, r2 + [0, -0.3, 0.2]], [0.045, 0.085, 0.055, 0.003], (0, 1, 0.5), 'horn', f'xfore0{sd}', 6)
        ex.append(([f'xarm0{sd}', f'xfore0{sd}'], 'chest', [r0, r1, r2]))
        for i in range(3):
            p, _ = on(s, lerp(J['spine'], J['chest'], 0.3 + i * 0.35), (g, 0, 0.5)); s.ell(p, (0.035, 0.01, 0.02), mat='glow', k=0.008, bone='spine')
        eyes(s, hp(0.085 * g, 0.01, 0.12), (g * 0.8, 0.1, 0.8), 0.03, 3, 0.05)
        mandible(s, ex, hp(0.08 * g, -0.08, 0.08), g, 0.32, hd, 'jaw' + sd)
        teeth(s, hp(0.04 * g, -0.1, 0.12), hp(0.01 * g, -0.09, 0.22), 4, 0.04, 0.01, -hu, bone='head')
        s.horn(hp(0.1 * g, 0.15, -0.2), (g * 0.5, 0.5, -1), 0.3, 0.035, (0, 0.3, 0), 'horn', flat=0.4, up=(g, 0, 0), bone='head')
        s.sweep(spline([hp(0.05 * g, 0.1, 0.12), hp(0.15 * g, 0.3, 0.15), hp(0.3 * g, 0.42, -0.1), hp(0.4 * g, 0.4, -0.4)], 14), [0.012, 0.008, 0.003], 'claw', sides=6, bone='head')
    ap = spline(ab, 8)
    for i in range(1, 7):
        ax = unit(ap[i + 1] - ap[i]); band(s, ap[i] + [0, 0.05, -0.05], ax, (0, 1, -0.5), 0.045, 0.25, 0.015, 3, bone=f'tail{min(2, i * 3 // 7)}')
    s.horn(ap[-2], ap[-1] - ap[-2], 0.3, 0.045, (0, -0.3, 0.4), 'claw')
    talons(s, J, 0.12, 0.016)
    J['top'] = c + V(0, 0.2, 0)
    return s, add_extra(brute_rig(J, (tuple(map(float, hp(0, -0.1, -0.02))), tuple(map(float, hp(0, -0.22, 0.16))))), ex)
