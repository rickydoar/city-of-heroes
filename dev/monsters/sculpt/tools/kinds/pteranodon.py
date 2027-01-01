"""Dusk Pteranodon: Carapace. A crested flier with chitin wing spars and ribbed membranes."""
from styles.carapace import *
from styles import carapace as S
from kinds._mid import *

STYLE = 'carapace'
BUDGET = 'medium'
FIT = 1.0
META = dict(jawMax=0.5)
LOOK = dict(sss=0x60c0a0, sssAmt=0.8, grime=0.0)
GL = 0x50f0b0


def shade(sf):
    r = S.shade(sf, 'pteranodon')
    n = sf.nz(18, 3, seed=3); vein = ss(0.1, 0.0, noise(sf.warp(10, 0.05), 22, 1, 3))
    over(r, sf.is_('glow'), alb=mix(C(0x1c5048), C(0x0c1c24), vein), rough=0.25, h=vein * 0.003, emi=sc(GL, (0.1 + 0.35 * n) * (1 - vein * 0.8)))
    return over(r, sf.is_('gum'), emi=sc(GL, np.full(sf.n, 0.04)))


def wing_part(u, v):
    """u runs root to tip, v from the leading spar to the trailing edge."""
    Q = np.stack([u * 3, v, u * 0], 1).astype(np.float32)
    t = ptex('hide', u, v, 3, 1.2); n = noise(Q, 3, 4); n2 = noise(Q, 11, 3, 0, 4.0)
    w = u * 9 + v * 0.8 + (n - 0.5) * 0.8
    vein = ss(0.88, 1.0, np.abs((w % 1) - 0.5) * 2)
    net = ss(0.06, 0.0, noise(Q + (n[:, None] - 0.5) * 0.3, 7, 1, 3)) * ss(0.1, 0.5, v)
    fine = 0.5 + 0.5 * np.sin(v * 90 + n * 14 + u * 20)
    a = ramp3(0x14223e, 0x3c4484, 0x9a5a88, v * 0.85 + (n - 0.5) * 0.8 + (t[:, 3] - 0.5) * 0.3)
    a = mix(a, C(0x0c1222), np.maximum(vein * 0.85, net * 0.5)); a = sc(a, 0.88 + 0.24 * fine)
    spot = ss(0.22, 0.12, noise(Q, 16, 1, 2)) * ss(0.55, 0.65, noise(Q, 16, 1, 4)) * ss(0.35, 0.5, v) * ss(0.9, 0.75, v)
    a = mix(a, C(0x60c0a0), spot * 0.6)
    a = mix(a, C(0x1a1428), ss(0.88, 1.0, v + (n2 - 0.5) * 0.1) * 0.7)
    return dict(alb=a, rough=0.5 - vein * 0.15, h=vein * 1.5 + net * 0.6 + fine * 0.25 + t[:, 3] * 0.5, emi=sc(GL, spot * 0.35 + net * ss(0.6, 0.2, v) * 0.1))


PARTS = dict(wing=wing_part, eye=glow_part(GL),
             horn=grad_part(0x141838, 0x1c3a6a, 0xa8b8b0, 0.32, 'chitin', amt=0.5, bump=0.6, metal=0.2))


def membrane(s, lead, trail, skin, n=45, m=10, sag=0.07, ribs=9):
    A, B = spline(lead, n), spline(trail, n)
    u, v = np.meshgrid(np.linspace(0, 1, n), np.linspace(0, 1, m), indexing='ij')
    sc_ = np.sin(np.pi * ((u * ribs) % 1)) * 0.1 * np.sin(np.pi * np.clip(u * 1.1, 0, 1))
    vv = v * (1 - sc_)
    G = A[:, None] * (1 - vv[..., None]) + B[:, None] * vv[..., None]
    G[..., 1] += sag * np.sin(np.pi * v) * np.sin(np.pi * u)
    i, j = np.meshgrid(np.arange(n - 1), np.arange(m - 1), indexing='ij'); q = (i * m + j).ravel()
    T = np.concatenate([np.stack([q, q + m, q + 1], 1), np.stack([q + 1, q + m, q + m + 1], 1)])
    P = G.reshape(-1, 3); U = np.stack([u, v], -1).reshape(-1, 2); N = vnormals(P, T)
    if N[:, 1].mean() < 0: T = T[:, ::-1]; N = -N
    k = len(P)
    s.part(np.concatenate([P + N * 0.003, P - N * 0.003]), np.concatenate([T, T[:, ::-1] + k]), np.concatenate([U, U]), 'wing', P[0], np.concatenate([N, -N]), skin=skin, thin=1.0)


def build(h):
    s = Sculpt((-1.65, 0.0, -1.15), (1.65, 1.1, 1.35), h)
    s.opt.update(shell=(0x1a1450, 0x1c3c78, 0x14688a), edge=0x7aa8d0, glow=GL, membrane=(0x16141e, 0x3a3646, 0x6a6478))
    y = 0.4
    hip, spine, chest, neck, head = V(0, y, -0.3), V(0, y + 0.02, -0.1), V(0, y + 0.04, 0.1), V(0, y + 0.06, 0.3), V(0, y + 0.16, 0.55)
    rear = [V(0.09, y - 0.04, -0.32), V(0.2, y - 0.14, -0.42), V(0.2, y - 0.24, -0.62), V(0.22, y - 0.28, -0.72)]
    tail = [V(0, y, -0.42), V(0, y, -0.65), V(0, y + 0.02, -0.88), V(0, y + 0.04, -1.05)]
    W = [V(0.12, y + 0.1, 0.14), V(0.5, y + 0.26, 0.02), V(0.92, y + 0.4, 0.32), V(1.55, y + 0.3, -0.35)]
    s.k = 0.05
    s.tube([hip + V(0, 0, -0.12), hip, spine, chest, neck], [0.06, 0.1, 0.13, 0.17, 0.11], n=14, sy=1.1, sz=0.95, bones=['hips', 'hips', 'spine', 'chest', 'chest'])
    s.ell(chest + V(0, -0.08, 0.02), (0.2, 0.1, 0.1), ax=(0, 0, 1), bone='chest')
    s.tube([neck, lerp(neck, head, 0.5) + V(0, -0.02, 0), head], [0.09, 0.065, 0.06], n=8, bone='neck')
    s.tube(tail, [0.05, 0.035, 0.022, 0.012], n=10, bones=['tail0', 'tail1', 'tail2'], k=0.03)
    tipc = [W[2], lerp(W[2], W[3], 0.4) + V(0.03, 0.03, 0.06), W[3]]
    for g, sd in sides():
        w = [mx(p, g) for p in W]; r = [mx(p, g) for p in rear]
        s.ell(w[0], 0.09, bone='chest')
        s.cone(w[0], w[1], 0.07, 0.045, bulge=0.015, bone='wing' + sd, k=0.03)
        s.cone(w[1], w[2], 0.045, 0.035, bulge=0.01, bone='wfore' + sd, k=0.02)
        s.cone(r[0], r[1], 0.055, 0.035, bone='thigh' + sd, k=0.03); s.cone(r[1], r[2], 0.032, 0.02, bone='shin' + sd, k=0.015, mat='plate')
        s.cone(r[2], r[3], 0.022, 0.018, bone='foot' + sd, k=0.01, mat='plate')
    s.base()

    # head: long spear beak and swept crest
    c = head + V(0, 0.02, 0.04); hd = unit((0, -0.12, 1)); hu = unit(np.cross(hd, (1, 0, 0)))
    K = 1.15; hp = lambda x, yy, z: c + (V(x, 0, 0) + hu * yy + hd * z) * K
    gape = 0.22; jd = unit(hd * math.cos(gape) - hu * math.sin(gape)); ju = unit(np.cross(jd, (1, 0, 0)))
    j0 = hp(0, -0.04, -0.02); jp = lambda x, yy, z: j0 + (V(x, 0, 0) + ju * yy + jd * z) * K
    s.bone = 'head'
    s.ell(hp(0, 0.02, 0.02), (0.17, 0.115, 0.105), ax=hd, up=hu, mat='plate', k=0.03)
    s.cone(hp(0, 0.02, 0.08), hp(0, -0.01, 0.6), 0.085, 0.012, sy=0.9, sz=0.7, up=hu, mat='plate', k=0.03)
    s.sub('box', hp(0, -0.1, 0.42), (0.4, 0.09, 0.2), rnd=0.005, ax=hd, up=hu, mat='gum', k=0.005)
    s.tube([hp(0, 0.06, 0.1), hp(0, 0.14, -0.12), hp(0, 0.22, -0.35), hp(0, 0.26, -0.6)], [0.07, 0.11, 0.07, 0.012], n=14, sy=1.0, sz=0.25, up=hu, mat='plate', k=0.03)
    s.tube([hp(0, 0.27, -0.6), hp(0, 0.28, -0.35), hp(0, 0.24, -0.12), hp(0, 0.12, 0.12), hp(0, 0.01, 0.58)], [0.012, 0.022, 0.026, 0.022, 0.01], sz=0.8, up=hu, **CH)
    for q in range(3): s.cone(hp(0, 0.08, -0.02), hp(0, 0.2 - 0.04 * q + 0.06 * (q == 0), -0.5 + 0.1 * q), 0.03, 0.012, sz=1.3, up=hu, **CH)
    s.cone(jp(0, -0.01, 0.05), jp(0, 0.0, 0.56), 0.058, 0.012, sy=0.6, sz=0.8, up=ju, bone='jaw', **CH)
    s.ell(jp(0, -0.05, 0.1), (0.1, 0.035, 0.032), ax=jd, up=ju, mat='glow', k=0.015, bone='jaw')  # acid throat sac
    for g, sd in sides():
        s.cone(hp(0.03 * g, 0.06, 0.16), hp(0.09 * g, 0.08, -0.06), 0.015, 0.035, sy=0.6, up=hu, **CH)
        eyes(s, hp(0.08 * g, 0.02, 0.06), (g, 0.15, 0.4), 0.026, 2, 0.05)
        teeth(s, hp(0.04 * g, -0.02, 0.15), hp(0.014 * g, -0.02, 0.5), 8, 0.04, 0.009, -hu, bone='head', prof=lambda t: 1.2 - 0.6 * t)
        teeth(s, jp(0.035 * g, 0.02, 0.18), jp(0.012 * g, 0.005, 0.48), 6, 0.03, 0.008, ju, bone='jaw')
        spike(s, hp(0.07 * g, 0.0, -0.06), (g * 0.6, 0.1, -1), 0.22, 0.03, (0, 0.2, 0), flat=0.4, up=(0, 1, 0), bone='head')
        spike(s, hp(0.04 * g, 0.12, -0.15), (g * 0.5, 0.5, -1), 0.25, 0.025, flat=0.4, up=(0, 1, 0), bone='head')

    J = dict(hip=hip, spine=spine, chest=chest, neck=neck, head=head, rear=rear, tail=tail, nose=hp(0, 0, 0.6), jaw=jawpts(j0, jp(0, 0, 0.56)))
    sp = spline([tail[0], hip, spine, chest, neck, lerp(neck, head, 0.7)], 10)
    for i in range(9):
        ax = unit(sp[i + 1] - sp[i]); t = i / 8; k = math.sin(math.pi * (0.15 + 0.75 * t))
        band(s, sp[i] + [0, 0.14, 0], -ax, (0, 1, 0), 0.04, 0.2, 0.014, 3, bone=bone_at(J, sp[i][2]), rnd=0.02, nz=0.01, nf=12)
        plate(s, sp[i] - [0, 0.16, 0], (0.045, 0.1, 0.1), -ax, (0, -1, 0), 0.012, 2.2, 'plate', bone_at(J, sp[i][2]))
        p, _ = on(s, sp[i], (0, 1, 0)); fin(s, p, (0, 0.8, -0.8), 0.06 + 0.1 * k, 0.028)
    tp = spline(tail, 8)
    for i in range(7): s.cone(tp[i], lerp(tp[i], tp[i + 1], 0.8), 0.055 - 0.005 * i, 0.04 - 0.004 * i, bone=f'tail{min(2, i * 3 // 7)}', **CH)
    s.sweep([tp[-2], tp[-1] + V(0, 0, -0.1), tp[-1] + V(0, 0, -0.25)], [0.02, 0.12, 0.005], 'horn', sides=6, flat=0.12, up=(1, 0, 0), bone='tail2')

    for g, sd in sides():
        w = [mx(p, g) for p in W]; r = [mx(p, g) for p in rear]; tc = [mx(p, g) for p in tipc]
        plate(s, chest + V(0.1 * g, -0.08, 0.08), (0.16, 0.1, 0.1), (0, 0, -1), (g, -0.6, 0), 0.03, 0.6, 'plate', 'chest')
        seg(s, w[0], w[1], 0.07, 'wing' + sd, 2, (0, 1, 0.6), 0.8, 0.022)
        seg(s, w[1], w[2], 0.05, 'wfore' + sd, 3, (0, 1, 0.6), 0.9, 0.02)
        seg(s, r[0], r[1], 0.05, 'thigh' + sd, 1, (g, 0.5, 0), 0.7, 0.015)
        s.ell(w[1], 0.055, bone='wfore' + sd, **CH); s.ell(w[2], 0.055, bone='whand' + sd, **CH)
        # finger spar
        F = spline(tc, 12)
        s.tube(F, [0.04, 0.03, 0.02, 0.012], n=12, bone='whand' + sd, **CH)
        spike(s, F[-2], F[-1] - F[-3], 0.15, 0.018, mat='claw', bone='whand' + sd)
        # wrist claws
        for q in range(3): spike(s, w[2] + V(0.02 * g * (q - 1), 0, 0.04), (g * (0.2 + 0.4 * q), 0.1, 1), 0.16, 0.022, (g * 0.4, -0.3, -0.2), 'claw', up=(0, 0, 1), bone='whand' + sd)
        spike(s, w[1], (g * 0.2, 0.6, -1), 0.16, 0.025, bone='wfore' + sd, up=(0, 1, 0))
        for q in range(3): spike(s, lerp(w[1], w[2], 0.25 + 0.25 * q) + V(0, 0.04, 0), (g * 0.3, 1, -0.5), 0.08, 0.018, n=4, sd=5, bone='wfore' + sd)
        # membrane
        lead = [w[0] - V(0.05 * g, 0.02, 0.02), w[1], w[2], F[5], F[-1]]
        trail = [V(0.12 * g, y, -0.5), V(0.5 * g, y + 0.12, -0.52), V(0.95 * g, y + 0.26, -0.45), V(1.3 * g, y + 0.3, -0.42), F[-1] + V(0, 0, -0.02)]
        skin = ['chest', 'wing' + sd, 'wfore' + sd, 'whand' + sd]
        membrane(s, lead, trail, skin)
        membrane(s, [neck + V(0.05 * g, 0, 0), lerp(w[0], w[2], 0.5) + V(0, 0, 0.12), w[2]], [w[0], w[1], w[2]], ['chest', 'wing' + sd, 'wfore' + sd], n=10, m=4, sag=0.0, ribs=2)
        for q in (-1, 0, 1): spike(s, r[3], (q * 0.4, -0.5, -0.6), 0.1, 0.016, (0, -0.2, 0.6), 'claw', n=5, sd=5, bone='foot' + sd)
        for i in range(3):
            p, n = on(s, lerp(spine, chest, i / 2) + V(0, -0.06, 0), (g, -0.4, 0)); s.ell(p, (0.03, 0.012, 0.02), ax=(0, 0, 1), mat='glow', k=0.008, bone='chest')
    return s, flyer_rig(J, W, flap=0.55, flapRate=5.5)
