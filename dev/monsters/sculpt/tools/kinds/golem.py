"""Geode Colossus: Cinderborn."""
from kinds._late import *
from styles import cinderborn as S

STYLE = 'cinderborn'
BUDGET = 'large'
VOXEL = 0.0075
FIT = 0.9
META = dict(stance=dict(lean=0.08, crouch=0.06, armOut=0.08, armFwd=0.12, elbow=0.25, stagger=0.08, wide=0.05), stride=1.5, jawMax=0.4, smooth=8)
LOOK = dict(detailScale=4)


def geode(u, v):
    n = pnoise(u, v, 3, 4); t = ptex('onyx', u, v, 1, 1)
    a = ramp3(0x40180c, 0xc05a18, 0xf0b060, v + (n - 0.5) * 0.4)
    return dict(alb=sc(a, 0.7 + 0.6 * t[:, 3]), rough=0.15 + n * 0.15, h=t[:, 3] * 0.3, metal=0.1, emi=S.heat(0.7 - 0.5 * v + (n - 0.5) * 0.3) * 0.45)


PARTS = dict(crystal=geode)


def shade(sf):
    r = S.shade(sf, 'golem'); r['alb'] = r['alb'] * np.float32([0.95, 1.0, 1.08]); return r


def rock(s, c, r, bone, ax=(1, 0, 0), up=(0, 1, 0), mat='skin', k=0.02, nz=0.03):
    """Chipped boulder: a rounded block fused with an offset lump."""
    ax = unit(V(ax) + jit(s, 0.15)); up = unit(V(up) + jit(s, 0.15)); r = V(r)
    s.ell(c, r * 1.12, ax=ax, up=up, mat=mat, k=k * 1.5, bone=bone, nz=nz, nf=6)
    s.box(V(c) + jit(s, r.min() * 0.1), r * 0.85, rnd=r.min() * 0.4, ax=unit(ax + jit(s, 0.25)), up=unit(up + jit(s, 0.25)), mat=mat, k=k, bone=bone, nz=nz, nf=7)


def column(s, a, b, r0, r1, bone, n=3, out=(1, 0, 0)):
    d = unit(V(b) - V(a)); L = np.linalg.norm(V(b) - V(a))
    s.cone(a, b, r0 * 0.8, r1 * 0.8, k=0.03, bone=bone)
    for i in range(n):
        t = (i + 0.5) / n; r = r0 + (r1 - r0) * t
        rock(s, lerp(a, b, t) + jit(s, r * 0.08), (L / n * 0.55, r * 0.9, r * 0.85), bone, d, out)


def build(h):
    s = grid(h, 1.5, 2.8, -1.0, 1.1, seed=7)
    s.opt.update(rock=(0x1c1a1e, 0x3c383c, 0x6e6660), glow=0.7)
    J = dict(hip=V(0, 0.95, 0), spine=V(0, 1.15, 0.02), chest=V(0, 1.38, 0.06), neck=V(0, 1.8, 0.2), head=V(0, 1.95, 0.34), top=V(0, 2.2, 0.38),
             sh=V(0.55, 1.68, 0.08), el=V(0.82, 1.25, 0.08), wr=V(0.92, 0.82, 0.3), hand=V(0.94, 0.58, 0.38),
             hp=V(0.24, 0.92, 0), kn=V(0.36, 0.52, 0.12), an=V(0.38, 0.16, 0.0), toe=V(0.4, 0.05, 0.28))
    # core
    s.ell(J['hip'], (0.3, 0.18, 0.2), k=0.05, bone='hips')
    s.cone(J['hip'], J['chest'], 0.17, 0.27, k=0.05, bone='spine')
    s.ell(J['chest'] + [0, 0.18, 0], (0.46, 0.32, 0.3), k=0.05, bone='chest')
    s.ell(J['chest'] + [0, 0.42, -0.15], (0.4, 0.22, 0.25), k=0.05, bone='chest')
    s.cone(J['neck'] - [0, 0.05, 0.05], J['head'], 0.16, 0.13, k=0.04, bone='neck')
    rock(s, J['hip'] + [0, -0.02, 0.02], (0.3, 0.14, 0.2), 'hips')
    rock(s, J['hip'] + [0, -0.15, 0.15], (0.12, 0.14, 0.06), 'hips')
    for i in range(3): rock(s, lerp(J['hip'], J['chest'], 0.35 + 0.25 * i) + [0, 0, 0.02], (0.19 + 0.05 * i, 0.07, 0.17 + 0.03 * i), 'spine')
    rock(s, J['chest'] + [0, 0.2, -0.12], (0.42, 0.28, 0.2), 'chest')
    rock(s, J['chest'] + [0, 0.48, -0.18], (0.32, 0.16, 0.2), 'chest', up=(0, 1, 0.3))
    for g, sd in SIDES:
        sh, el, wr, hn, th, kn, an, to = [mx(J[k], g) for k in ('sh', 'el', 'wr', 'hand', 'hp', 'kn', 'an', 'toe')]
        rock(s, J['chest'] + [0.24 * g, 0.25, 0.14], (0.2, 0.17, 0.14), 'chest', ax=(g, 0.3, -0.3))
        rock(s, J['chest'] + [0.34 * g, 0.42, -0.04], (0.15, 0.1, 0.16), 'chest', ax=(g, -0.4, 0))
        s.ell(sh, 0.2, k=0.04, bone='arm' + sd)
        rock(s, sh + V(0.08 * g, 0.1, 0), (0.24, 0.17, 0.26), 'arm' + sd, ax=(g, -0.4, 0))
        column(s, sh, el, 0.16, 0.13, 'arm' + sd, 2, (g, 0, 0))
        s.ell(el, 0.13, k=0.03, bone='fore' + sd)
        column(s, el, wr, 0.14, 0.2, 'fore' + sd, 2, (g, 0, 0))
        rock(s, lerp(wr, hn, 0.45), (0.15, 0.15, 0.17), 'hand' + sd, ax=hn - wr, up=(g, 0, 0))
        for i in range(4): rock(s, hn + V(0.03 * g, 0.02, (i - 1.5) * 0.085), (0.07, 0.1, 0.045), 'hand' + sd, ax=(0, -1, 0), up=(g, 0, 0), nz=0.01)
        rock(s, lerp(wr, hn, 0.5) + V(-0.08 * g, 0, 0.16), (0.09, 0.06, 0.06), 'hand' + sd, ax=(0, -1, 0.3), nz=0.01)
        column(s, th, kn, 0.19, 0.15, 'thigh' + sd, 2, (g, 0, 0.5))
        rock(s, kn + V(0, 0, 0.08), (0.12, 0.12, 0.1), 'shin' + sd)
        column(s, kn, an, 0.15, 0.16, 'shin' + sd, 2, (g, 0, 0.5))
        rock(s, V(an[0], 0.1, 0.08), (0.18, 0.1, 0.24), 'foot' + sd, ax=(1, 0, 0))
        for o in (-1, 0, 1): rock(s, V(an[0] + o * 0.12, 0.07, 0.33 - abs(o) * 0.03), (0.06, 0.065, 0.08), 'foot' + sd, nz=0.01)
    s.base()
    S.armor(s, 3.2, 0.06, 0.055, thin=('hand', 'foot'))
    # furnace core in the chest
    hc, _ = on(s, J['chest'] + [0, 0.2, 0], (0, 0, 1), True)
    s.sub('ell', hc + [0, 0, 0.05], (0.17, 0.2, 0.2), mat='core', k=0.03, nz=0.04, nf=9)
    for i in range(7):
        a = i / 7 * 6.28; d = V(math.cos(a), math.sin(a), 0)
        s.shard(hc + d * 0.17 - [0, 0, 0.05], -d + V(0, 0, 0.5), 0.1 + 0.05 * (i % 2), 0.035, 'crystal', bone='chest')
    s.ball(hc - [0, 0, 0.1], 0.08, 'eye', bone='chest')
    # head
    hp, jp, hd, hu, jd, ju, j0 = head_frame(J['head'] + V(0, 0.02, 0.08), 1.25, 0.15, gape=0.25, hinge=(0, -0.08, -0.02))
    O = dict(mat='obs', k=0.02, bone='head', nz=0.015, nf=12)
    s.box(hp(0, 0.04, 0.02), (0.21, 0.16, 0.19), rnd=0.07, ax=hd, up=hu, **O)
    s.cone(hp(0, 0.0, 0.1), hp(0, -0.03, 0.26), 0.15, 0.1, sy=0.7, sz=1.2, up=hu, **O)
    s.sub('ell', hp(0, -0.1, 0.18), (0.18, 0.065, 0.13), ax=hd, up=hu, mat='gum', k=0.01)
    s.box(jp(0, -0.06, 0.14), (0.19, 0.06, 0.16), rnd=0.04, ax=jd, up=ju, mat='obs', k=0.02, bone='jaw', nz=0.012, nf=12)
    for g, _ in SIDES:
        s.cone(hp(0.02 * g, 0.06, 0.22), hp(0.17 * g, 0.13, 0.12), 0.05, 0.075, sy=0.7, up=hu, **O)
        e = hp(0.085 * g, 0.03, 0.2); ed = unit(V(0.4 * g, 0, 1))
        s.sub('ell', e, (0.07, 0.032, 0.065), ax=ed, up=hu + V(0.4 * g, 0, 0), mat='socket', k=0.008)
        s.ball(e - ed * 0.015, 0.03, 'eye', ax=ed, sc=(1, 0.7, 1.4), bone='head')
        teeth(s, hp(0.1 * g, -0.08, 0.15), hp(0.03 * g, -0.08, 0.3), 4, 0.08, 0.022, -hu, bone='head')
        s.horn(jp(0.11 * g, -0.03, 0.24), ju + V(0.4 * g, 0, 0.2), 0.16, 0.035, -jd * 0.2, 'tooth', bone='jaw')
        S.horn(s, [hp(0.13 * g, 0.1, 0.0), hp(0.3 * g, 0.16, 0.0), hp(0.38 * g, 0.32, 0.08), hp(0.34 * g, 0.48, 0.18)], 0.08)
    for i in range(5): s.shard(hp((i - 2) * 0.06, 0.14, 0.0), hu + V((i - 2) * 0.3, 0, -0.2), 0.22 - abs(i - 2) * 0.05, 0.04, 'crystal', bone='head')
    for g, sd in SIDES:
        sh, el, wr, hn, th, kn, an, to = [mx(J[k], g) for k in ('sh', 'el', 'wr', 'hand', 'hp', 'kn', 'an', 'toe')]
        p, n = on(s, sh, (g * 0.5, 1, 0))
        S.spires(s, p, (g * 0.5, 1, -0.2), 0.6 if g > 0 else 0.42, 0.1, 5, bone='arm' + sd)
        p, n = on(s, sh, (g, 0.4, -0.6)); S.spires(s, p, n, 0.3, 0.06, 4, 'crystal', bone='arm' + sd)
        d = unit(wr - el)
        plate(s, lerp(el, wr, 0.6) + V(0.15 * g, 0, 0), (0.24, 0.16, 0.18), d, (g, 0, 0), 0.04, 1.6, 'obs', 'fore' + sd, nz=0.03, nf=9)
        for i in range(3):
            p, n = on(s, lerp(el, wr, 0.25 + 0.28 * i), (g, 0.1, -0.3)); S.spires(s, p, n - d * 0.7, 0.28 - 0.05 * i, 0.055, 1, bone='fore' + sd)
        for i in range(4): s.shard(hn + V(0.1 * g, 0.06, (i - 1.5) * 0.085), (g, -0.6, 0), 0.1, 0.035, 'horn', bone='hand' + sd)
        p, n = on(s, kn, (0.3 * g, 0.3, 1)); S.spires(s, p, (0.3 * g, 0.8, 0.6), 0.18, 0.05, 2, bone='shin' + sd)
        p, n = on(s, J['chest'] + [0.15 * g, 0.3, 0], (g * 0.5, 0.5, -1)); S.spires(s, p, n + V(0, 0.6, 0), 0.32, 0.06, 4, 'crystal', bone='chest')
    for i in range(4):
        c = lerp(J['chest'] + [0, 0.45, 0], J['spine'], i / 3.5); p, n = on(s, c, (0.15 * (-1) ** i, 0.6 - 0.2 * i, -1))
        S.spires(s, p, n + V(0, 0.8, 0), 0.6 - 0.1 * i, 0.1 - 0.015 * i, 3, bone='chest' if i < 3 else 'spine')
    r = brute_rig(J, (tuple(map(float, j0)), tuple(map(float, jp(0, -0.05, 0.3)))))
    r.meta['thick'] = 0.35; r.sock('mouth', 'head', hp(0, -0.1, 0.3)); r.sock('back', 'chest', J['chest'] + [0, 0.5, -0.4]); r.sock('chest', 'chest', hc)
    ground(s); trim(s, 18500)
    return s, r
