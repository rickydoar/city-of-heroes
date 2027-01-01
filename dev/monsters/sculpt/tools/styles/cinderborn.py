"""Style Cinderborn: hulking beasts of fractured basalt over a molten core."""
import math
import numpy as np
from kit import *

LOOK = dict(detail='rock', detailAmt=0.4, detailScale=6, wet=0.0, sssAmt=0.0, extAmt=0, grime=0.2, rimAmt=0.05, emit=2.6)
META = dict(hound=dict(stance=dict(crouch=0.05, rear=0.2), stride=1.4, jawMax=0.45),
            stalker=dict(stance=dict(lean=0.08, crouch=0.08, armOut=0.1, armFwd=0.1, elbow=0.25, stagger=0.1, wide=0.06), jawMax=0.45))
HOT, WARM = 0xffb040, 0xff4a10


def heat(t): return ramp3(0x000000, 0xd02808, 0xffa030, t)


def obsidian(u, v):
    t = ptex('onyx', u, v, 1, 1); n = pnoise(u, v, 3, 4)
    a = ramp3(0x3a2c28, 0x26262c, 0x6a6870, v + (n - 0.5) * 0.4)
    cr = ss(0.75, 0.95, t[:, 3]) * ss(0.7, 0.1, v)
    return dict(alb=sc(a, 0.6 + t[:, 3]), rough=0.3 + n * 0.2, h=t[:, 3] * 0.5, metal=0.1, emi=heat(ss(0.12, 0.0, v + (n - 0.5) * 0.2) * 0.5 + cr * 0.2))


PARTS = dict(horn=obsidian, claw=obsidian,
             tooth=grad_part(0x602010, 0x2a2428, 0x8a8490, 0.25, 'onyx', emi=lambda u, v, t: heat(ss(0.4, 0, v) * 0.45)),
             eye=glow_part(HOT))


def shade(sf, kind):
    """Materials: skin (molten underlayer), rock, obs, core, gum, socket.
    s.opt: cell (crust frequency, match armor()), rock (3-color ramp), heat (3-color glow ramp), glow (gain)."""
    o = sf.opt; heat = (lambda t: ramp3(*o['heat'], t)) if 'heat' in o else globals()['heat']; warm = o['heat'][1] if 'heat' in o else WARM
    L = Layers(sf); n1 = sf.nz(2.5, 4); n2 = sf.nz(14, 3, seed=2)
    rk = sf.tri('rock', 2.2); rd = detail(rk); lv = sf.tri('lava', 1.8)
    W = sf.warp(6, 0.12); e1 = noise(W, 6, 1, 3)
    zone = ss(0.5, 0.65, sf.nz(2.5, 3, seed=7))
    # molten underlayer: glowing where it shows between plates, crusted over elsewhere
    e, cid = cells(sf.P, o.get('cell', 4.6 if kind == 'stalker' else 5.0))
    lh = np.clip(0.35 + lum(lv) * 1.2 + (n2 - 0.5) * 0.7, 0, 1)
    live = liveness(sf.P)
    hot = np.clip(ss(0.075, 0.0, e) * (0.3 + 0.7 * live) * (0.6 + 0.6 * lh), 0, 1) * (1 - sf.on('head', 'jaw') * 0.6)
    under = mix(sc(0x1a1414, 0.6 + rk[:, 3]), C(0xb03810), ss(0.2, 0.7, hot))
    L.put(1, under, 0.7, rk[:, 3] * 0.008 - hot * 0.004, emi=heat(hot * 0.95))
    ash = ss(0.4, 0.95, sf.up) * ss(0.42, 0.65, n1 + (n2 - 0.5) * 0.6)
    rock = ramp3(*o.get('rock', (0x18181c, 0x34343a, 0x62605e)), np.clip((rd - 0.5) * 0.9 + (rk[:, 3] - 0.5) * 0.6 + (cid - 0.5) * 0.3, 0, 1))
    rock = mix(rock, sc(0x8c8884, 0.6 + 0.5 * rk[:, 3]), ash * 0.4)
    fis = ss(0.03, 0.0, e1) * zone; rim = ss(0.25, 0.08, e) * live * (1 - sf.on('hand', 'foot', 'head', 'jaw'))
    rock = mix(rock, C(0x4a1c10), np.maximum(rim, ss(0.15, 0, e1) * zone) * 0.6)
    L.put(sf.is_('rock'), rock, 0.85 - rk[:, 3] * 0.25, rk[:, 3] * 0.014 - fis * 0.005, emi=heat(fis * 0.7) + sc(warm, rim * 0.1))
    ob = sf.tri('onyx', 1.5)
    L.put(sf.is_('obs'), sc(0x34343c, 0.5 + 1.2 * ob[:, 3] + 0.4 * rk[:, 3]), 0.4 + ob[:, 3] * 0.25, ob[:, 3] * 0.005 + rk[:, 3] * 0.006, metal=0.05, emi=heat(fis * 0.7))
    L.put(sf.is_('core'), 0xc04010, 0.5, lv[:, 3] * 0.004, emi=heat(0.55 + 0.45 * lh))
    L.put(sf.is_('gum'), 0x802008, 0.4, emi=heat(0.3 + 0.35 * n2))
    L.put(sf.is_('socket'), 0x200804, 0.5, emi=C(warm) * 0.3)
    L.emi = L.emi * o.get('glow', 1.0)
    return L.done(ao=0.4, cav=0.15, edge=0.3)


def cells(P, f=6.5):
    W = P + np.stack([noise(P, 4, 3, 0, k) - 0.5 for k in range(3)], 1) * 0.3
    W = W * np.float32([1.0, 1.25, 0.8])
    return noise(W, f, 1, 3), noise(W, f, 1, 4)


def liveness(P): return ss(0.42, 0.6, noise(P, 1.8, 3, 0, 13.0))


def armor(s, f=5.0, th=0.04, gap=0.07, thin=('hand', 'foot')):
    """Raises a crust of fractured basalt cells over the molten body. Bones starting with `thin` get a thin crust."""
    s.opt.setdefault('cell', f)
    rock = s.mid('rock'); skip = [i for i, b in enumerate(s.bones) if b.startswith(tuple(thin))]
    def fn(P, d, m, b):
        e, i = cells(P, f); ext = np.isin(b, skip); lv = liveness(P)
        g = gap * (0.5 + 0.6 * lv)
        k = ss(g, g + 0.07, e) * (0.5 + 0.8 * i) * np.where(ext, 0.2, 1.0)
        return d - th * k, np.where((e > g * 0.9) | ext | (lv < 0.15), rock, m).astype(np.uint8)
    s.field(fn, 0.11); s.displace({'rock': (0.012, 11, 1, 1)})


def spires(s, p, n, L, r, count=4, mat='horn', bone=None):
    """Cluster of basalt columns / obsidian spikes."""
    i0 = len(s.parts)
    for i in range(count):
        d = unit(V(n) + (jit(s, 0.35) if i else 0)); l = L * (1 if i == 0 else s.rng.uniform(0.4, 0.75))
        s.shard(V(p) + (jit(s, r) if i else 0), d, l, r * (0.55 + 0.45 * l / L), mat, sides=6, tip=0.35)
    anchor_since(s, i0, p, bone)


def horn(s, pts, r):
    s.sweep(spline(pts, 18), [r, r * 0.8, r * 0.5, 0.004], 'horn', sides=9, ridge=0.1, nr=5, rough=0.05, rings=0.04, bone='head')


def hound(h):
    s = hound_grid(h, w=0.75, top=1.7, z0=-1.7, z1=1.7)
    tail = [(0, 0.86, -0.62), (0, 0.8, -0.95), (0, 0.68, -1.25), (0, 0.6, -1.5)]
    J = quad(s, bulk=1.12, hunch=0.12, leg=0.95, headk=1.3, musc=1.1, waist=0.95, width=1.2, heady=-0.02, chestk=1.12, tail=tail, soft=1.2)
    s.base()
    armor(s)
    with_head(J, skull_head(s, J['head'] + V(0, 0, 0.05), 1.4, 0.25, 0.2, 0.36, wide=1.2, tall=1.05, mat='obs', flesh='skin', saber=1.3, fang=1.3, crest=1.4, hollow=0.7, eye=0.018))
    hp = J['hp']
    for g in (1, -1):
        horn(s, [hp(0.08 * g, 0.08, -0.05), hp(0.2 * g, 0.12, -0.12), hp(0.28 * g, 0.2, -0.04), hp(0.27 * g, 0.3, 0.12)], 0.065)
        spires(s, hp(0.11 * g, -0.02, -0.07), (g, 0.1, -1), 0.16, 0.03, 2, bone='head')
        sh = mx(J['front'][0], g); sd = 'L' if g > 0 else 'R'
        plate(s, sh + V(0.1 * g, 0.08, 0), (0.2, 0.16, 0.16), (0, -1, 0.4), (g, 0.5, 0), 0.07, 0.6, 'obs', 'arm' + sd, nz=0.04, nf=8)
        p, n = on(s, sh, (g, 0.9, -0.1)); spires(s, p, (g * 0.7, 1, -0.7), 0.32, 0.055, 4)
        el = mx(J['front'][1], g); spires(s, el + [0.06 * g, 0.05, -0.07], (g * 0.5, 0.5, -1), 0.18, 0.035, 2)
        p, n = on(s, mx(J['rear'][0], g), (g, 0.7, 0)); spires(s, p, (g * 0.6, 1, -0.6), 0.2, 0.04, 3)
    sp = spine_pts(J, 10); top, _ = s.hits(sp, (0, 1, 0), 1)
    for i in range(1, 9):
        k = math.exp(-((i / 9 - 0.65) / 0.3) ** 2); g = 1 if i % 2 else -1
        spires(s, top[i] + [0.04 * g, -0.02, 0], (0.25 * g, 1, -0.55), 0.14 + 0.36 * k, 0.035 + 0.035 * k, 3)
    spires(s, V(*tail[-1]), (0, 0.2, -1), 0.25, 0.05, 4)
    return s, quad_rig(J)


def stalker(h):
    s = biped_grid(h, w=1.3, top=2.6, z0=-0.8, z1=1.2)
    J = human(s, 'heavy', 1.1, girth={'spine_03': (1.4, 1.35), 'spine_02': (1.25, 1.25), 'spine_01': (1.1, 1.1), 'pelvis': (1.1, 1.1), 'upperarm': 1.5, 'lowerarm': 1.7, 'hand': 1.6, 'thigh': 1.35, 'calf': 1.4, 'neck_01': 1.6, 'foot': 1.4},
              length={'clavicle': 1.45, 'upperarm': 1.15, 'lowerarm': 1.25, 'thigh': 0.9, 'calf': 0.9},
              bend={'spine_01': 0.1, 'spine_02': 0.15, 'spine_03': 0.2, 'neck_01': 0.45},
              aim={'upperarm': (0.6, -1, 0.05), 'lowerarm': (0.25, -1, 0.4), 'thigh': (0.28, -1, 0.25), 'calf': (0.05, -1, -0.25)}, curl=0.5, inflate=0.006)
    cp, up, fw = J['cp'], J['up'], J['fw']
    s.ell(cp(0, 0.16, -0.14), (0.32, 0.2, 0.2), up=up, k=0.08, bone='chest')
    c = J['head'] + V(0, 0.12, 0.16); s.cone(J['neck'], c, 0.14, 0.12, k=0.05, bone='neck')
    for g in (1, -1):
        sd = 'L' if g > 0 else 'R'; sh, el, wr = [mx(J[k], g) for k in ('sh', 'el', 'wr')]
        s.ell(sh + V(0.05 * g, 0.0, 0), 0.15, k=0.06, bone='arm' + sd)
        s.cone(lerp(el, wr, 0.2), wr, 0.1, 0.13, k=0.05, bone='fore' + sd)
    s.base()
    hc, _ = on(s, cp(0, 0.08, 0), fw, True)
    armor(s, 4.6, 0.045)
    # furnace in the chest
    s.sub('ell', hc + fw * 0.05, (0.12, 0.14, 0.12), mat='core', k=0.03, nz=0.03, nf=10)
    for i in range(3):
        y = -0.08 + i * 0.08; s.tube([hc + V(-0.17, y + 0.03, -0.05), hc + V(0, y - 0.02, 0.0), hc + V(0.17, y + 0.03, -0.05)], [0.035, 0.022, 0.035], bone='chest', mat='obs', k=0.015)
    Hd = skull_head(s, c, 1.45, 0.25, 0.12, 0.4, wide=1.3, tall=1.1, mat='obs', flesh='skin', saber=1.2, fang=1.3, nteeth=7, crest=1.3, hollow=0.7, eye=0.02)
    hp = Hd['hp']
    for g in (1, -1):
        sd = 'L' if g > 0 else 'R'; sh, el, wr, th, kn, an = [mx(J[k], g) for k in ('sh', 'el', 'wr', 'hp', 'kn', 'an')]
        horn(s, [hp(0.08 * g, 0.09, -0.04), hp(0.2 * g, 0.13, -0.08), hp(0.27 * g, 0.25, -0.02), hp(0.25 * g, 0.38, 0.08)], 0.07)
        plate(s, sh + V(0.08 * g, 0.1, 0), (0.22, 0.2, 0.22), el - sh, (g, 0.8, 0), 0.08, 0.6, 'obs', 'arm' + sd, nz=0.05, nf=7)
        p, n = on(s, sh, (g * 0.6, 1, 0)); spires(s, p, (g * 0.6, 1, -0.3), 0.42 if g > 0 else 0.3, 0.07, 5)
        d = unit(wr - el); o = unit(V(g, 0.2, -0.2))
        plate(s, lerp(el, wr, 0.6) + o * 0.1, (0.24, 0.15, 0.15), d, o, 0.04, 1.8, 'obs', 'fore' + sd, nz=0.03, nf=9)
        for i in range(3): spires(s, lerp(el, wr, 0.35 + 0.25 * i) + o * 0.16, o - d * 0.7, 0.22 - 0.04 * i, 0.045, 1)
        plate(s, kn + V(0, 0, 0.1), (0.12, 0.1, 0.11), (0, 1, 0), (0, 0.2, 1), 0.05, 0.7, 'obs', 'shin' + sd, nz=0.02, nf=10)
    for i in range(5):
        p, n = on(s, cp(0, 0.3 - i * 0.12, 0), -fw + up * (0.6 - i * 0.2))
        spires(s, p + V(0.05 * (-1) ** i, 0, 0), n + up, 0.4 - 0.06 * i, 0.065, 3)
    talons(s, J, 0.1, 0.026)
    J['top'] = c + V(0, 0.2, 0)
    return s, brute_rig(J, Hd['jaw'])
