"""Style Wildgrowth: beasts of twisted root and bark crowned with antlers and luminous fungus."""
import math
import numpy as np
from kit import *

LOOK = dict(detail='bark', detailAmt=0.35, detailScale=6, wet=0.15, wetPatch=1.0, sss=0xc060a0, sssAmt=0.3, extAmt=0, grime=0.3, rimAmt=0.06, emit=2.5)
META = dict(hound=dict(stance=dict(crouch=0.06, rear=0.2), stride=1.5, jawMax=0.45, tentAmp=0.5),
            stalker=dict(stance=dict(lean=0.1, crouch=0.08, armOut=0.08, armFwd=0.1, elbow=0.25, stagger=0.1, wide=0.05), jawMax=0.45, tentAmp=0.5))
GLOW = 0xd030c8


def cap_part(u, v):
    n = pnoise(u, v, 4, 3); gill = 0.5 + 0.5 * np.sin(u * 2 * np.pi * 40)
    under = ss(0.5, 0.42, v); top = ss(0.45, 1.0, v)
    ring = 0.5 + 0.5 * np.sin(v * 60 + n * 8)
    a = sc(ramp3(0xc088b0, 0x7a1c70, 0x2c0c34, top + (n - 0.5) * 0.5), 0.8 + 0.3 * ring)
    spots = ss(0.62, 0.68, pnoise(u, v, 9, 4, 3)) * (1 - under)
    a = mix(a, C(0xd8c0c8), spots * 0.5); a = mix(a, sc(0xb080a8, 0.5 + 0.5 * gill), under)
    e = sc(GLOW, under * (0.3 + 0.7 * gill) * 0.7 + ss(0.58, 0.48, v) * (1 - under) * 0.15)
    return dict(alb=a, rough=0.45, h=gill * under + n * 0.5 + ring * 0.3, emi=e)


def leaf_part(u, v):
    n = pnoise(u, v, 3, 3); vein = ss(0.08, 0.0, np.minimum(np.abs(u - 0.5), np.minimum(u, 1 - u)))
    a = ramp3(0x1e3410, 0x46661c, 0x8a9a30, v + (n - 0.5) * 0.5)
    return dict(alb=mix(a, C(0xc8d080), vein * 0.5), rough=0.45, h=vein + n * 0.3)


PARTS = dict(horn=grad_part(0x2a1e16, 0x5a4634, 0xc8b898, 0.75, 'bark', amt=0.9, bump=1.5),
             claw=grad_part(0x3a2a1e, 0x6a5440, 0xd8c8a8, 0.6, 'bark2', amt=0.7, bump=1.0),
             tooth=grad_part(0x4a3828, 0xa89878, 0xe0d4b8, 0.5, 'bark2', amt=0.5),
             eye=glow_part(GLOW), cap=cap_part, stem=grad_part(0x6a5a50, 0xd8c8b8, 0xe8d8d0, 0.6, 'bone'),
             leaf=leaf_part, vine=grad_part(0x2a3a14, 0x4a5a20, 0x6a7a30, 0.6, 'bark2', amt=0.6),
             pod=lambda u, v: dict(alb=C(0x803060), rough=0.3, emi=sc(GLOW, 0.2 + 0.4 * np.sin(v * 3.14))))


def shade(sf, kind):
    """Materials: skin (bark), root, mask (pale heartwood), gum, socket, glow.
    s.opt: glow (color), moss (bias, +0.1 more / -0.1 less), bark (rgb multiplier), lift (height where moss and sap begin)."""
    o = sf.opt; GLOW = o.get('glow', globals()['GLOW']); lift = o.get('lift', 0.5 if kind in ('hound', 'stalker') else 0.4 * sf.top)
    L = Layers(sf); n1 = sf.nz(2.5, 4); n2 = sf.nz(12, 3, seed=4)
    b1 = sf.flow('bark', 1.6, 1.3); b2 = sf.flow('bark2', 2.0, 1.5)
    bark = mix(b1[:, :3] * np.float32([0.75, 0.62, 0.52]), b2[:, :3] * 0.8, ss(0.4, 0.6, n1) * 0.6)
    bark = sc(bark, 0.55 + 0.7 * b1[:, 3]) * np.float32(o.get('bark', (1, 1, 1)))
    # glowing sap in the deepest fissures
    sap = ss(0.2, 0.05, b1[:, 3]) * ss(0.5, 0.62, sf.nz(4, 3, seed=11)) + ss(0.45, 0.9, sf.cav) * ss(0.5, 0.6, n1)
    sap = np.clip(sap, 0, 1) * (1 - sf.on('hand', 'foot', 'fore', 'shin')) * ss(lift, lift * 1.8, sf.P[:, 1])
    L.put(1, mix(bark, C(0xa02070), sap), 0.85 - b1[:, 3] * 0.15, b1[:, 3] * 0.012, emi=sc(GLOW, sap * 0.6))
    root = sc(b2[:, :3] * np.float32([1.25, 1.05, 0.85]), 0.7 + 0.6 * b2[:, 3])
    L.put(sf.is_('root'), root, 0.7, b2[:, 3] * 0.008)
    mo = sf.tri('moss', 2.5)
    mm = ss(0.55, 0.7, sf.up * 0.45 + n1 * 0.9 + (n2 - 0.5) * 0.5 + (mo[:, 3] - 0.5) * 0.3 - 0.12 + o.get('moss', 0.0)) * (1 - sf.is_('mask', 'gum', 'socket', 'glow')) * ss(lift * 0.6, lift * 1.4, sf.P[:, 1])
    mc = sc(mo[:, :3] * np.float32([0.9, 1.1, 0.6]), 0.8 + 0.6 * mo[:, 3])
    L.put(mm, mc, 0.95, 0.006 + mo[:, 3] * 0.008)
    # pale weathered heartwood mask
    w = sf.flow('bone', 2.0, 3.0); grain = 0.5 + 0.5 * np.sin(sf.F[:, 0] * 260 + n1 * 30 + n2 * 6)
    L.put(sf.is_('mask'), sc(ramp3(0x3e3024, 0x8a7860, 0xc4b498, w[:, 3] * 0.6 + grain * 0.35 + (n1 - 0.5) * 0.5 - np.clip(sf.cav, 0, 1) * 0.8 - (1 - sf.ao) * 0.5), 1 - 0.35 * ss(0.5, 0.7, n2)), 0.65, w[:, 3] * 0.006 + grain * 0.003)
    L.put(sf.is_('gum'), 0x1e0a18, 0.5, emi=sc(GLOW, 0.06 * (1 - sf.ao)))
    L.put(sf.is_('socket'), 0x0a0606, 0.8)
    L.put(sf.is_('glow'), 0xc04090, 0.3, emi=sc(GLOW, 0.6 + 0.4 * n2))
    return L.done(ao=0.5, cav=0.35, edge=0.1)


RT = dict(mat='root', k=0.012)


def antler(s, base, g, L, r, bone='head', k=1.0):
    i0 = len(s.parts); o = V(g, 0, 0)
    main = spline([base, base + (o * 0.35 + V(0, 0.3, -0.15)) * L, base + (o * 0.6 + V(0, 0.65, -0.3)) * L, base + (o * 0.6 + V(0, 1.0, -0.2)) * L, base + (o * 0.45 + V(0, 1.2, 0.0)) * L], 14)
    main = main + np.array([jit(s, 0.012 * L) for _ in main]) * np.linspace(0, 1, 14)[:, None]
    rad = np.linspace(r, 0.004, 14); s.sweep(main, rad, 'horn', sides=9, rough=0.12, ridge=0.1, nr=5)
    for j, (i, d, l) in enumerate([(3, (0.1, 0.5, 1), 0.4), (6, (0.7, 0.6, 0.2), 0.5), (8, (-0.3, 0.8, 0.5), 0.45), (10, (0.8, 0.7, -0.4), 0.4)]):
        branch(s, main[i], (d[0] * g, d[1], d[2]), L * l * k, rad[i] * 0.7, 1, 'horn', 0.5, kids=2)
    anchor_since(s, i0, base, bone)
    return main


def cluster(s, c, n, r, count=5, spread=0.12, stem=1.0):
    n = unit(n); _, u, v = frame(n)
    for i in range(count):
        a = s.rng.uniform(0, 6.28); d = spread * math.sqrt(s.rng.random()) if i else 0
        p = s.snap([V(c) + (u * math.cos(a) + v * math.sin(a)) * d], 0, base=False)[0]
        rr = r * (1.0 if i == 0 else s.rng.uniform(0.4, 0.8)); nn = unit(n + V(0, 0.8, 0) + jit(s, 0.25))
        cap(s, p, nn, rr, 'cap', 0.6, rr * 1.3 * stem, 'stem', sides=18)


def shelves(s, c, n, r, count=4):
    n = unit(V(n[0], 0, n[2]))
    for i in range(count):
        p = s.snap([V(c) + V(0, -i * r * 0.7, 0) + jit(s, r * 0.4)], 0, base=False)[0]
        cap(s, p - n * r * 0.2, unit(V(0, 1, 0) + n * 0.35), r * s.rng.uniform(0.7, 1.2) * (1 - i * 0.12), 'cap', 0.3, 0, wave=0.12)


def leaves(s, pts, L=0.12):
    for p, n in pts:
        for _ in range(3):
            d = unit(n + jit(s, 0.6) + V(0, 0.2, 0)); l = L * s.rng.uniform(0.7, 1.3)
            P = np.array([p + d * l * t + V(0, -0.3 * l * t * t, 0) for t in np.linspace(0, 1, 6)])
            s.sweep(P, [0.004, l * 0.25, l * 0.28, l * 0.2, l * 0.1, 0.002], 'leaf', sides=4, flat=0.12, up=np.cross(d, (0, 1, 0.01)))


def hangers(s, pts, L=0.3, pods=0.15):
    for p, n in pts:
        l = L * s.rng.uniform(0.5, 1.4); e = p + V(0, -l, 0) + n * 0.05 + jit(s, 0.04)
        P = spline([p, lerp(p, e, 0.5) + jit(s, 0.03), e], 8); i0 = len(s.parts)
        s.sweep(P, [0.012, 0.008, 0.004], 'vine', sides=5)
        if s.rng.random() < pods: s.ball(e, 0.016, 'pod', ax=(0, -1, 0), sc=(1.6, 1, 1), n=6)
        anchor_since(s, i0, p)


def thorns(s, pts, L=0.1, lean=(0, 0, -0.6)):
    for p, n in pts: s.horn(p, n + V(lean) + jit(s, 0.2), L * s.rng.uniform(0.6, 1.4), L * 0.22, V(lean) * 0.5, 'claw', n=6, sides=6)


def hound(h):
    s = hound_grid(h, w=0.7, top=1.6, z0=-1.75, z1=1.6); ex = []
    tail = [(0, 0.9, -0.62), (0, 0.85, -0.95), (0, 0.7, -1.28), (0, 0.62, -1.6)]
    J = quad(s, bulk=1.0, hunch=0.1, leg=1.0, headk=1.15, musc=1.0, waist=0.8, width=1.05, heady=-0.05, chestk=1.1, tail=tail, soft=1.0)
    s.base(); s.displace({'skin': (0.014, 16, 1, 0.25)})
    with_head(J, skull_head(s, J['head'] + V(0, 0, 0.04), 1.2, 0.25, 0.28, 0.34, mat='mask', flesh='skin', saber=1.2, fang=1.15, eye=0.018))
    hp = J['hp']
    for g in (1, -1): antler(s, hp(0.07 * g, 0.1, -0.04), g, 0.55, 0.05)
    # twisting roots along the body
    wrap(s, J['hip'] + [0, 0, -0.1], J['neck'], 9, 0.035, 0.35, reach=0.3, **RT)
    wrap(s, J['neck'], J['head'], 7, 0.03, 0.3, reach=0.25, bone='neck', **RT)
    wrap(s, tail[0], tail[2], 3, 0.025, 0.8, reach=0.1, bones=['tail0', 'tail1'], **RT)
    for g in (1, -1):
        for bn, a, b in limbs(J, g):
            r = 0.03 if bn.startswith(('arm', 'thigh')) else 0.022
            wrap(s, a, b, 4, r, 0.5 * g, reach=0.15, bone=bn, **RT)
    # root mane and back growth
    sp = spine_pts(J, 12); top, _ = s.hits(sp, (0, 1, 0), 1, True)
    for i in range(1, 9):
        t = i / 11; k = math.exp(-((t - 0.65) / 0.3) ** 2); i0 = len(s.parts)
        branch(s, top[i] + [s.rng.normal(0, 0.04), -0.02, 0], (s.rng.normal(0, 0.3), 1, -0.7), 0.15 + 0.4 * k, 0.03 + 0.03 * k, 1 if k > 0.4 else 0, 'horn', 0.6, (0, 0.6, -0.8))
        anchor_since(s, i0, top[i])
    for g, z in ((1, 0.25), (-1, -0.3), (1, -0.45), (-1, 0.3)):
        p, n = on(s, (0, 0.95, z), (g * 0.7, 1, 0)); cluster(s, p, n, 0.15 if z > 0 else 0.1, 6, 0.16)
    for g in (1, -1):
        p, n = on(s, J['rear'][0] * [g, 1, 1] + [0, 0.05, 0], (g, 0.2, 0)); shelves(s, p, n, 0.09, 3)
    P, N = s.surf(30000); own = s.owner(P); body = np.isin(own, ['hips', 'spine', 'chest', 'neck'])
    leaves(s, scatter(s, P, N, 26, 0.12, body & (N[:, 1] > 0.5)))
    hangers(s, scatter(s, P, N, 22, 0.1, body & (N[:, 1] < -0.5)), 0.28)
    thorns(s, scatter(s, P, N, 16, 0.16, np.char.startswith(own.astype(str), 'fore') | np.char.startswith(own.astype(str), 'shin') | np.char.startswith(own.astype(str), 'tail')), 0.1)
    return s, add_extra(quad_rig(J), ex)


def stalker(h):
    s = biped_grid(h, w=1.2, top=2.5, z0=-0.8, z1=1.2); ex = []
    J = human(s, 'heavy', 1.12, girth={'spine_03': (1.3, 1.25), 'spine_02': (1.1, 1.1), 'upperarm': 1.3, 'lowerarm': 1.45, 'hand': 1.4, 'thigh': 1.2, 'calf': 1.25, 'neck_01': 1.4, 'foot': 1.3},
              length={'clavicle': 1.35, 'upperarm': 1.2, 'lowerarm': 1.3},
              bend={'spine_01': 0.12, 'spine_02': 0.18, 'spine_03': 0.22, 'neck_01': 0.4},
              aim={'upperarm': (0.5, -1, 0.05), 'lowerarm': (0.2, -1, 0.45), 'thigh': (0.22, -1, 0.25), 'calf': (0.05, -1, -0.25)}, curl=0.3, inflate=0.004)
    cp, up, fw = J['cp'], J['up'], J['fw']
    s.ell(cp(0, 0.2, -0.12), (0.3, 0.2, 0.2), up=up, k=0.08, bone='chest')  # hump
    c = J['head'] + V(0, 0.12, 0.14)
    s.cone(J['neck'], c, 0.13, 0.11, k=0.05, bone='neck')
    s.base(); s.displace({'skin': (0.014, 16, 1, 0.25)})
    Hd = skull_head(s, c, 1.35, 0.3, 0.16, 0.4, wide=1.15, tall=1.1, mat='mask', flesh='skin', saber=1.1, nteeth=7, fang=1.15, eye=0.019, dome=1.15)
    hp = Hd['hp']
    for g in (1, -1): antler(s, hp(0.08 * g, 0.1, -0.05), g, 0.6, 0.06)
    # beard of roots
    for i, x in enumerate((-0.07, 0.0, 0.07)):
        r0 = hp(x, -0.1, -0.02); tendril(s, ex, f'tent{"ABC"[i]}', 'head', [r0, r0 + V(x * 0.8, -0.15, 0.1), r0 + V(x * 1.5, -0.3, 0.16), r0 + V(x * 2, -0.42 + abs(x), 0.16)], 0.03, 0.012, 3, 'root')
    wrap(s, J['hip'], cp(0, 0.25, 0), 11, 0.04, 0.3, reach=0.35, **RT)
    # hollow heart
    hc, _ = on(s, cp(0, 0.05, 0), fw)
    s.sub('ell', hc, (0.1, 0.13, 0.1), mat='gum', k=0.02); s.ell(hc - fw * 0.07, 0.06, mat='glow', k=0.01, bone='chest')
    for i in range(4):
        y = -0.09 + i * 0.06; s.tube([hc + V(-0.13, y, -0.03), hc + V(0, y + 0.03 * (i % 2 - 0.5), 0.0), hc + V(0.13, y - 0.02, -0.03)], [0.02, 0.014, 0.02], bone='chest', **RT)
    for g in (1, -1):
        sd = 'L' if g > 0 else 'R'; sh = mx(J['sh'], g)
        for bn, a, b in limbs(J, g):
            if bn.startswith(('hand', 'foot')): continue
            wrap(s, a, b, 5, 0.032 if bn.startswith(('arm', 'thigh', 'fore')) else 0.026, 0.45 * g, reach=0.18, bone=bn, **RT)
        s.ell(sh + V(0.03 * g, 0.06, 0), (0.17, 0.13, 0.17), k=0.05, bone='arm' + sd, nz=0.03, nf=8)
        for i in range(3):
            b0 = sh + V(0.05 * g * i, 0.12, 0.08 - 0.09 * i); i0 = len(s.parts)
            branch(s, b0, (g * (0.5 + 0.3 * i), 1, -0.2 - 0.3 * i), 0.45 - 0.08 * i + (0.15 if g > 0 else 0), 0.05, 2, 'horn', 0.6); anchor_since(s, i0, b0, 'arm' + sd)
        el, wr = mx(J['el'], g), mx(J['wr'], g)
        for i in range(3): s.horn(lerp(el, wr, 0.1 + 0.3 * i) + V(0.08 * g, 0, -0.03), (g, 0.6, -0.5), 0.2 - 0.04 * i, 0.035, (0, 0.4, 0), 'claw')
    p, n = on(s, mx(J['sh'], 1), (0.8, 1, -0.3)); cluster(s, p, n, 0.18, 7, 0.18)
    p, n = on(s, cp(-0.1, 0.2, 0), (-0.4, 0.6, -1)); cluster(s, p, n, 0.13, 7, 0.18)
    p, n = on(s, cp(0.1, -0.05, 0), (0.6, 0, -1)); shelves(s, p, n, 0.12, 4)
    p, n = on(s, lerp(mx(J['hp']), mx(J['kn']), 0.4), (-1, 0, 0.3)); shelves(s, p, n, 0.08, 3)
    P, N = s.surf(30000); own = s.owner(P).astype(str); body = np.isin(own, ['hips', 'spine', 'chest', 'armL', 'armR'])
    leaves(s, scatter(s, P, N, 30, 0.13, body & (N[:, 1] > 0.5)), 0.14)
    hangers(s, scatter(s, P, N, 24, 0.1, (np.char.startswith(own, 'arm') | np.char.startswith(own, 'fore') | (own == 'hips')) & (N[:, 1] < -0.3)), 0.3)
    talons(s, J, 0.14, 0.022)
    J['top'] = c + V(0, 0.2, 0)
    return s, add_extra(brute_rig(J, Hd['jaw']), ex)
