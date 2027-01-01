"""Shardback Bear: Wildgrowth."""
from kinds._late import *
from styles import wildgrowth as S

STYLE = 'wildgrowth'
BUDGET = 'large'
VOXEL = 0.0075
FIT = 0.8
META = dict(leanAmt=0.5, stance=dict(crouch=0.05, rear=0.25), stride=1.6, jawMax=0.45)
GLOW = 0xe040c0


def resin(u, v):
    n = pnoise(u, v, 3, 4); t = ptex('onyx', u, v, 1, 1)
    a = ramp3(0x5a2a48, 0xb890c8, 0xe8f0ff, v * 1.1 + (n - 0.5) * 0.5)
    return dict(alb=sc(a, 0.8 + 0.4 * t[:, 3]), rough=0.12 + n * 0.15, h=t[:, 3] * 0.3, metal=0.1, emi=sc(0xc060e0, ss(0.7, 0.0, v) * 0.25 + ss(0.8, 0.95, t[:, 3]) * 0.15))


PARTS = dict(resin=resin, eye=glow_part(GLOW))


def shards(s, p, n, L, r, count, bone):
    i0 = len(s.parts)
    for i in range(count):
        d = unit(V(n) + (jit(s, 0.4) if i else 0)); l = L * (1 if i == 0 else s.rng.uniform(0.4, 0.75))
        s.shard(V(p) + (jit(s, r * 1.2) if i else 0), d, l, r * (0.5 + 0.5 * l / L), 'resin', sides=6, tip=0.4)
    anchor_since(s, i0, p, bone)


def build(h):
    s = grid(h, 0.95, 2.1, -1.35, 1.9, seed=4)
    s.opt.update(glow=GLOW, bark=(1.05, 0.9, 0.8), moss=-0.08, lift=0.45)
    J = dict(hip=V(0, 0.95, -0.6), spine=V(0, 1.0, -0.2), chest=V(0, 1.08, 0.22), neck=V(0, 1.05, 0.62), head=V(0, 1.0, 0.9),
             rear=[V(0.25, 0.9, -0.62), V(0.3, 0.52, -0.42), V(0.28, 0.16, -0.66), V(0.29, 0.05, -0.5)],
             front=[V(0.3, 1.0, 0.35), V(0.4, 0.58, 0.25), V(0.37, 0.18, 0.42), V(0.37, 0.05, 0.55)],
             tail=[V(0, 0.95, -0.98), V(0, 0.85, -1.12)])
    s.k = 0.09
    s.tube([V(0, 0.92, -0.95), J['hip'] + [0, -0.05, 0], J['spine'] + [0, -0.12, 0], J['chest'] + [0, -0.1, 0], J['neck'] + [0, -0.08, -0.05]], [0.25, 0.36, 0.38, 0.42, 0.32], n=16, sy=1.05, sz=0.95,
           bones=['hips', 'hips', 'spine', 'spine', 'chest', 'chest'])
    s.ell(J['chest'] + [0, 0.25, 0.02], (0.4, 0.25, 0.3), ax=(0, 0, 1), bone='chest')
    s.cone(J['neck'] + [0, -0.05, -0.1], J['head'] + [0, 0, 0.02], 0.34, 0.25, bone='neck')
    s.ell(lerp(J['neck'], J['head'], 0.4) + [0, 0.08, 0], (0.3, 0.24, 0.3), ax=(0, 0, 1), bone='neck')
    s.cone(J['tail'][0], J['tail'][1], 0.08, 0.04, bone='tail0', k=0.04)
    for g, sd in SIDES:
        *_, d = limb(s, g, sd, ('thigh', 'shin', 'foot'), J['rear'], (0.23, 0.14, 0.11, 0.12), 1.0, 0.05, flat=0.9)
        foot(s, g, d, 0.14, 'foot' + sd, 4, 1.0, 1.0)
        a, b, c, d = limb(s, g, sd, ('arm', 'fore', 'hand'), J['front'], (0.22, 0.16, 0.12, 0.13), 1.1, 0.05, flat=0.9)
        foot(s, g, d, 0.15, 'hand' + sd, 4, 1.4, 1.0)
    s.base(); s.displace({'skin': (0.016, 13, 1, 0.25)})
    # bear skull of heartwood
    Hd = skull_head(s, J['head'] + V(0, -0.02, 0.1), 1.95, 0.3, 0.12, 0.38, wide=1.3, tall=1.1, mat='mask', flesh='skin', dome=1.2, saber=1.3, fang=1.2, nteeth=7, eye=0.016, hollow=0.6)
    with_head(J, Hd); hp = J['hp']
    wrap(s, J['hip'] + [0, -0.05, -0.3], J['neck'], 11, 0.065, 0.3, reach=0.55, **S.RT)
    wrap(s, J['neck'], J['head'], 9, 0.04, 0.3, reach=0.4, bone='neck', **S.RT)
    for g, sd in SIDES:
        s.ell(hp(0.1 * g, 0.12, -0.1), (0.07, 0.08, 0.04), ax=(g, 0, -0.5), mat='mask', k=0.02, bone='head')  # ear
        s.sub('ell', hp(0.1 * g, 0.12, -0.07), (0.04, 0.05, 0.03), ax=(g, 0, -0.5), mat='socket', k=0.01)
        i0 = len(s.parts); b0 = hp(0.08 * g, 0.1, -0.02)
        branch(s, b0, (g * 0.8, 0.8, -0.6), 0.35, 0.04, 1, 'horn', 0.6); anchor_since(s, i0, b0, 'head')
        for bn, a, b in limbs(J, g):
            if bn.startswith(('hand', 'foot')): continue
            wrap(s, a, b, 5, 0.05 if bn.startswith(('arm', 'thigh')) else 0.04, 0.5 * g, reach=0.3, bone=bn, **S.RT)
        sh, el, wr, _ = [mx(p, g) for p in J['front']]; th, kn, an, _ = [mx(p, g) for p in J['rear']]
        p, n = on(s, sh, (g, 0.8, 0)); shards(s, p, (g * 0.7, 1, -0.3), 0.32, 0.06, 4, 'arm' + sd)
        p, n = on(s, th, (g, 0.7, -0.2)); shards(s, p, (g * 0.8, 0.8, -0.5), 0.22, 0.05, 3, 'thigh' + sd)
        for i in range(4):
            q, n = on(s, lerp(el, wr, 0.1 + 0.22 * i), (g, 0.2, -0.6))
            spike(s, q, n + V(0, 0.5, -0.4), 0.24 - 0.03 * i, 0.04, (0, 0.3, -0.3), 'claw', flat=0.8, bone='fore' + sd)
        # mane of branches
        for i in range(3):
            q, n = on(s, lerp(J['chest'], J['neck'], 0.4 + 0.3 * i), (g, 0.5 - 0.3 * i, 0)); i0 = len(s.parts)
            branch(s, q, n + V(0, 0.4, -0.8), 0.4, 0.045, 1, 'horn', 0.6, (0, 0.5, -1)); anchor_since(s, i0, q, 'chest')
    # dorsal crystal ridge
    P, T = along([J['hip'] + [0, 0, -0.3], J['hip'], J['spine'], J['chest'], J['neck']], 9)
    for i in range(8):
        t = i / 7; k = math.exp(-((t - 0.7) / 0.4) ** 2); g = 1 if i % 2 else -1
        p, n = on(s, P[i], (0.25 * g, 1, 0))
        shards(s, p, (0.3 * g, 1, -0.45), 0.18 + 0.32 * k, 0.045 + 0.035 * k, 3, torso_bone(J, P[i]))
    for g, z, r in ((1, -0.35, 0.13), (-1, 0.0, 0.12), (-1, -0.7, 0.09)):
        p, n = on(s, (0, 1.0, z), (g, 0.7, 0)); S.cluster(s, p, n, r, 5, 0.18)
    for g, sd in SIDES:
        p, n = on(s, mx(J['rear'][0], g), (g, 0, 0)); S.shelves(s, p, n, 0.12, 3)
    P, N = s.surf(30000); own = s.owner(P).astype(str); body = np.isin(own, ['hips', 'spine', 'chest', 'neck'])
    S.leaves(s, scatter(s, P, N, 22, 0.15, body & (N[:, 1] > 0.4)), 0.16)
    S.hangers(s, scatter(s, P, N, 18, 0.12, body & (N[:, 1] < -0.5)), 0.3, 0.3)
    S.thorns(s, scatter(s, P, N, 50, 0.14, (body & (np.abs(N[:, 0]) > 0.5)) | np.char.startswith(own, 'shin') | np.char.startswith(own, 'thigh')), 0.16)
    r = body_rig(J, thick=0.4); r.sock('back', 'spine', J['spine'] + [0, 0.45, 0])
    ground(s); trim(s, 18500)
    return s, r
