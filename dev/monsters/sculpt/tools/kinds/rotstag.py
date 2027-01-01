"""Blight Stag: Wildgrowth. A tall root stag whose antler rack is heavy with luminous fungus."""
from styles.wildgrowth import *
from kinds._mid import *

STYLE = 'wildgrowth'
BUDGET = 'medium'
FIT = 0.92
META = dict(stance=dict(crouch=0.04, rear=0.3), stride=1.8, jawMax=0.4, tentAmp=0.5)
PARTS = dict(hoof=grad_part(0x2a201a, 0x3e3228, 0x6a5a48, 0.5, 'bark2', amt=0.6))


def rack(s, base, g):
    """Wide antler with fungus growing along the beam."""
    i0 = len(s.parts); o = lambda x, y, z: base + V(x * g * 0.85, y * 0.95, z)
    main = spline([o(0, -0.03, 0), o(0.16, 0.1, -0.12), o(0.4, 0.22, -0.24), o(0.62, 0.42, -0.24), o(0.72, 0.66, -0.1), o(0.66, 0.84, 0.1)], 14)
    main = main + np.array([jit(s, 0.012) for _ in main]) * np.linspace(0, 1, 14)[:, None]
    rad = np.interp(np.linspace(0, 1, 14), [0, 0.1, 0.5, 0.75, 1], [0.075, 0.06, 0.06, 0.045, 0.006])
    s.sweep(main, rad, 'horn', sides=9, rough=0.12, ridge=0.1, nr=5, flat=0.75, up=(0, 1, 0.3))
    tines = [(2, (0.1, 0.2, 1), 0.34), (4, (0.4, 0.6, 1), 0.3), (6, (0.0, 1, 0.4), 0.42), (8, (0.7, 1, -0.5), 0.38), (9, (-0.3, 1, 0.5), 0.4), (11, (0.9, 0.8, -0.2), 0.3), (12, (0.2, 1, 0.7), 0.24)]
    for i, d, l in tines:
        d = unit((d[0] * g, d[1], d[2])); p = main[i]
        curve(s, [p, p + d * l * 0.5, p + d * l * 0.85 + V(0, l * 0.3, 0)], [rad[i] * 0.75, rad[i] * 0.5, 0.004], 'horn', 6, 6, rough=0.1)
        if l > 0.33: spike(s, p + d * l * 0.5, d + V(-0.6 * g, 0.3, -0.5), l * 0.45, rad[i] * 0.4, (0, 0.3, 0), n=4, sd=5, flat=1)
    for i, r, z in ((5, 0.13, 0.03), (7, 0.16, -0.04), (9, 0.11, 0.05), (6, 0.08, 0.08)):
        shroom(s, main[i] + V(0.02 * g, 0.04, z), unit((0.3 * g, 1, z * 4)), r, 0.4, 0.02, 12, 0.12)
    for i in (4, 7, 10):
        p = main[i]; e = p + V(0, -s.rng.uniform(0.16, 0.3), 0) + jit(s, 0.02)
        s.sweep(spline([p, lerp(p, e, .5) + jit(s, 0.02), e], 4), [0.01, 0.007, 0.005], 'vine', sides=4); pod(s, e, 0.025)
    anchor_since(s, i0, base, 'head')


def build(h):
    s = Sculpt((-0.6, -0.04, -1.15), (0.6, 2.2, 1.5), h); ex = []
    s.opt.update(moss=-0.06, bark=(0.95, 0.9, 0.95), lift=0.9)
    hip, spine, chest, neck, head = V(0, 1.12, -0.55), V(0, 1.13, -0.15), V(0, 1.18, 0.25), V(0, 1.24, 0.52), V(0, 1.62, 0.9)
    rear = [V(0.15, 1.08, -0.58), V(0.19, 0.74, -0.4), V(0.17, 0.46, -0.74), V(0.17, 0.08, -0.66)]
    front = [V(0.16, 1.08, 0.36), V(0.19, 0.8, 0.26), V(0.17, 0.42, 0.36), V(0.17, 0.08, 0.4)]
    tail = [V(0, 1.2, -0.78), V(0, 1.12, -0.92), V(0, 1.0, -0.98)]
    s.k = 0.07
    s.tube([hip + V(0, 0.02, -0.18), hip, spine + V(0, 0.03, 0), chest + V(0, -0.06, 0), neck + V(0, -0.12, -0.04)], [0.13, 0.19, 0.15, 0.25, 0.2], n=16, sy=1.25, sz=0.9, bones=['hips', 'hips', 'spine', 'chest', 'chest'])
    s.ell(chest + V(0, 0.14, 0.05), (0.32, 0.16, 0.16), ax=(0, 0.1, 1), bone='chest')
    nk = [neck + V(0, -0.08, -0.06), V(0, 1.36, 0.74), head]
    s.tube(nk, [0.2, 0.14, 0.1], n=10, sy=1.2, sz=0.9, bone='neck', k=0.06)
    s.mus(chest + V(0, 0.2, 0.1), head + V(0, 0.04, -0.06), 0.09, bone='neck', k=0.05)
    s.mus(neck + V(0, -0.25, 0.08), head + V(0, -0.08, 0), 0.09, bone='neck', k=0.05)
    s.tube(tail, [0.05, 0.04, 0.015], n=6, bones=['tail0', 'tail1'], k=0.03)
    for g, sd in sides():
        th, kn, an, to = [mx(p, g) for p in rear]; sh, el, wr, pw = [mx(p, g) for p in front]; O = lambda x, y, z: V(x * g, y, z)
        s.mus(chest + O(0.08, 0.2, -0.05), sh + O(0.03, 0, 0.03), 0.12, sy=0.7, up=(g, 0, 0), bone='chest', k=0.04)
        s.mus(sh + O(0, -0.05, -0.05), spine + O(0.08, 0.06, -0.1), 0.09, sy=0.6, up=(g, 0, 0), bone='chest', k=0.04)
        s.cone(sh, el, 0.11, 0.07, bone='arm' + sd, k=0.05); s.mus(sh + O(0.02, 0.05, -0.08), el + O(0, 0.02, -0.06), 0.09, bone='arm' + sd, k=0.03)
        s.cone(el, wr, 0.075, 0.042, bone='fore' + sd, k=0.03); s.mus(el + O(0.01, 0, 0.03), lerp(el, wr, .6) + O(0, 0, 0.02), 0.06, taper=0.6, bone='fore' + sd, k=0.02)
        s.ell(wr, 0.045, bone='hand' + sd, k=0.02); s.cone(wr, pw, 0.04, 0.036, bone='hand' + sd, k=0.02)
        s.mus(hip + O(0.08, 0.1, 0.1), th + O(0.04, -0.05, -0.1), 0.12, bone='hips', k=0.05)
        s.cone(th, kn, 0.15, 0.075, sz=0.8, up=(0, 0, 1), bone='thigh' + sd, k=0.05)
        s.mus(th + O(0.04, 0.05, 0.1), kn + O(0.01, 0.03, 0.04), 0.11, bone='thigh' + sd, k=0.03)
        s.mus(th + O(0.02, 0.02, -0.14), lerp(kn, an, .4) + O(0, 0, -0.05), 0.1, bone='thigh' + sd, k=0.03)
        s.cone(kn, an, 0.08, 0.042, bone='shin' + sd, k=0.03); s.mus(kn + O(0, 0, -0.05), lerp(kn, an, .7), 0.06, taper=0.6, bone='shin' + sd, k=0.02)
        s.ell(an + O(0, 0.02, -0.03), 0.042, bone='foot' + sd, k=0.02); s.cone(an, to, 0.042, 0.036, bone='foot' + sd, k=0.02)
        for bn, p in (('hand', pw), ('foot', to)):
            s.ell(p, 0.042, bone=bn + sd, k=0.02)
            for q in (-1, 1): s.sweep([p + V(q * 0.025, 0.0, 0), p + V(q * 0.032, -0.04, 0.02), p + V(q * 0.036, -0.08, 0.04)], [0.035, 0.045, 0.05], 'hoof', sides=7, flat=0.6, up=(0, 0, 1), bone=bn + sd)
    s.base(); s.displace({'skin': (0.012, 16, 1, 0.25)})

    Hd = skull_head(s, head + V(0, 0.02, 0.05), 1.25, 0.35, 0.3, 0.3, wide=1.0, tall=1.0, mat='mask', flesh='skin', saber=1.1, fang=1.0, nteeth=6, eye=0.02, crest=0.8, dome=1.05)
    hp = Hd['hp']
    J = dict(hip=hip, spine=spine, chest=chest, neck=neck, head=head, rear=rear, front=front, tail=tail, nose=Hd['nose'], jaw=Hd['jaw'])
    for g, sd in sides():
        rack(s, hp(0.06 * g, 0.1, -0.04), g)
        e0 = hp(0.09 * g, 0.05, -0.06)
        curve(s, [e0, e0 + V(0.12 * g, 0.04, -0.06), e0 + V(0.24 * g, 0.05, -0.12)], [0.02, 0.05, 0.004], 'leaf', 7, 6, flat=0.25, up=(0, 1, 0.3), bone='head')
    # roots
    wrap(s, hip + [0, 0, -0.12], neck, 11, 0.032, 0.35, reach=0.3, **RT)
    wrap(s, nk[0], head, 9, 0.028, 0.4, reach=0.22, bone='neck', **RT)
    for g, sd in sides():
        for bn, a, b in limbs(J, g):
            if bn.startswith(('hand', 'foot')): wrap(s, a, lerp(a, b, 0.8), 3, 0.016, 0.6 * g, reach=0.08, bone=bn, **RT)
            else: wrap(s, a, b, 4, 0.028 if bn.startswith(('arm', 'thigh')) else 0.02, 0.5 * g, reach=0.15, bone=bn, **RT)
        # hollow ribcage with a glowing heart
        c = lerp(spine, chest, 0.75) + V(0, -0.06, 0); p, n = on(s, c, (g, 0, 0))
        s.sub('ell', p, (0.2, 0.13, 0.1), ax=(0, 0, 1), mat='gum', k=0.02)
        s.ell(p - n * 0.08, (0.12, 0.08, 0.06), ax=(0, 0, 1), mat='glow', k=0.01, bone='chest')
        for i in range(5):
            z = -0.16 + i * 0.08
            P = arc(s, c + V(0, 0, z), (0, 0, 1), (0, 1, 0), 0.5 * g, 2.7 * g, 8, slide=-0.08)
            s.tube(P, [0.02, 0.026, 0.024, 0.014], n=10, bone=bone_at(J, P[0][2]), **RT)
    # beard and throat tendrils
    for i, x in enumerate((-0.06, 0.0, 0.06)):
        r0 = Hd['jp'](x, -0.06, 0.02)
        tendril(s, ex, f'tent{"ABC"[i]}', 'head', [r0, r0 + V(x, -0.15, 0.02), r0 + V(x * 1.5, -0.3, -0.02), r0 + V(x * 2, -0.42 + abs(x), 0.02)], 0.025, 0.01, 3, 'root')
    # back growth
    sp = spline([hip + V(0, 0, -0.15), hip, spine, chest, neck], 10); top, _ = s.hits(sp, (0, 1, 0), 1, True)
    for i in range(1, 9):
        k = math.exp(-((i / 9 - 0.7) / 0.3) ** 2); i0 = len(s.parts)
        branch(s, top[i] + [s.rng.normal(0, 0.04), -0.02, 0], (s.rng.normal(0, 0.3), 1, -0.6), 0.12 + 0.3 * k, 0.025 + 0.025 * k, 1 if k > 0.7 else 0, 'horn', 0.6, (0, 0.6, -0.8))
        anchor_since(s, i0, top[i])
    for g, z, r in ((1, 0.3, 0.17), (-1, 0.15, 0.14), (-1, -0.5, 0.15), (1, -0.35, 0.1), (1, -0.62, 0.09)):
        p, n = on(s, (0, 1.15, z), (g * 0.6, 1, 0)); grove(s, p, n, r, 4, 0.16)
    for g, z in ((1, -0.6), (-1, 0.4), (-1, -0.62)):
        p, n = on(s, (0, 1.1, z), (g, 0.1, 0)); ledges(s, p, n, 0.1, 3)
    # spore pods along the flanks
    for g in (1, -1):
        for i in range(4):
            p, n = on(s, lerp(hip, spine, i / 3) + V(0, 0.05 * (i % 2), 0), (g, 0.3, 0)); pod(s, p, 0.03 + 0.01 * (i % 2), n)
    P, N = s.surf(30000); own = s.owner(P).astype(str); body = np.isin(own, ['hips', 'spine', 'chest', 'neck'])
    sprigs(s, scatter(s, P, N, 18, 0.13, body & (N[:, 1] > 0.5)), 0.14)
    dangle(s, scatter(s, P, N, 20, 0.1, body & (N[:, 1] < -0.5)), 0.32, 0.3)
    return s, add_extra(body_rig(J, 0.22), ex)
