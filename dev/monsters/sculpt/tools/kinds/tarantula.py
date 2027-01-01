"""Bramble Tarantula: Wildgrowth. A spider of woven root with a caged spore sac for an abdomen."""
from styles.wildgrowth import *
from styles.wildgrowth import shade as base_shade

STYLE = 'wildgrowth'
BUDGET = 'small'
TRIS = 22000
FIT = 0.92
META = dict(stride=1.1, jawMax=0.5, gait=1.3, tentAmp=0.6, smooth=6)
PARTS = dict(pod=lambda u, v: dict(alb=C(0x803060), rough=0.3, emi=sc(GLOW, 0.25 + 0.5 * np.sin(v * 3.14) * (0.5 + pnoise(u, v, 3, 2)))))
MK = dict(mat='mask', k=0.012)


def shade(sf):
    r = base_shade(sf, 'tarantula')
    m = sf.is_('glow'); W = sf.warp(5, 0.15)
    e = noise(W, 11, 1, 3); cell = noise(W, 11, 1, 4); f1 = noise(W, 11, 1, 2)
    lit = ss(0.04, 0.2, e) * (0.25 + 0.75 * ss(0.3, 0.9, cell)) * ss(0.75, 0.2, f1)
    r['alb'] = mix(r['alb'], ramp3(0x1e0a1c, 0x6a1c58, 0xd070b8, lit), m)
    r['emi'] = mix(r['emi'], sc(GLOW, lit * 0.7), m)
    r['h'] = m1(r['h'], lit * 0.012, m)
    r['alb'] = mix(r['alb'], r['alb'] * np.float32([0.62, 0.52, 0.48]), sf.is_('root'))
    return r


def braid(s, a, b, r0, r1, bone, n=3, turns=0.8):
    """Several roots twisted around one limb segment."""
    ax, u, v = frame(V(b) - V(a))
    s.cone(a, b, r0 * 0.7, r1 * 0.7, bone=bone, k=0.015)
    ph = s.rng.uniform(0, 6)
    for i in range(n):
        t = np.linspace(-0.04, 1.04, 7); ang = ph + i * 2 * np.pi / n + t * turns * 2 * np.pi
        rr = (r0 + (r1 - r0) * np.clip(t, 0, 1)) * 0.55
        P = np.array([lerp(a, b, x) for x in t]) + (np.outer(np.cos(ang), u) + np.outer(np.sin(ang), v)) * rr[:, None]
        s.tube(P, [r0 * 0.6, r0 * 0.62, (r0 + r1) * 0.3, r1 * 0.6], n=12, bone=bone, **(RT if i % 2 == 0 else dict(k=0.012)))


def build(h):
    s = Sculpt((-1.35, -0.05, -1.35), (1.35, 1.5, 1.35), h, seed=4); s.opt.update(lift=0.3, moss=-0.1, bark=(1.1, 0.95, 0.9)); ex = []
    hip = V(0, 0.5, 0.12); head = V(0, 0.52, 0.34); ab0 = V(0, 0.52, -0.16); abc = V(0, 0.66, -0.56); abax = unit((0, 0.3, -1))
    # cephalothorax
    s.ell(hip, (0.3, 0.15, 0.25), ax=(0, 0.05, 1), k=0.05)
    s.cone(hip, ab0 + abax * 0.1, 0.1, 0.09, k=0.04, bone='abdomen')
    # abdomen core: a spore sac
    s.ell(abc, (0.4, 0.27, 0.3), ax=abax, mat='glow', bone='abdomen', k=0.04, nz=0.03, nf=9)
    s.ell(abc - abax * 0.25 - [0, 0.08, 0], (0.2, 0.16, 0.2), ax=abax, bone='abdomen', k=0.05)
    s.ell(abc - [0, 0.13, 0], (0.4, 0.19, 0.3), ax=abax, bone='abdomen', k=0.05)

    legs = []
    for i, (ang, L, kh) in enumerate([(0.55, 1.12, 0.98), (1.2, 1.05, 0.92), (1.85, 1.02, 0.9), (2.5, 1.15, 0.96)]):
        d = V(math.sin(ang), 0, math.cos(ang)); o = hip + d * 0.2
        legs.append([o, o + d * 0.42 * L + [0, kh - 0.5, 0], (o + d * 0.78 * L) * [1, 0, 1] + [0, 0.42, 0], (o + d * 0.92 * L) * [1, 0, 1] + [0, 0.02, 0]])
    for g, sd in ((1, 'L'), (-1, 'R')):
        for i, l in enumerate(legs):
            a, b, c, t = [mx(p, g) for p in l]; n = f'leg{i}{sd}'; out = unit((t - a) * [1, 0, 1])
            braid(s, a, b, 0.08, 0.058, n + 'a'); braid(s, b, c, 0.058, 0.04, n + 'b')
            s.ell(b, (0.065, 0.07, 0.065), bone=n + 'b', k=0.02, nz=0.02, nf=14); s.ell(c, 0.042, bone=n + 'c', k=0.015)
            s.cone(c, lerp(c, t, 0.55), 0.036, 0.026, bone=n + 'c', **RT)
            s.horn(lerp(c, t, 0.45), t - c, np.linalg.norm(t - c) * 0.58, 0.03, out * 0.12, 'claw', n=8, sides=8, bone=n + 'c')
            s.horn(b + [0, 0.04, 0], out * 0.5 + [0, 1, 0], 0.2 if i in (0, 3) else 0.15, 0.035, out * 0.5, 'horn', n=8, sides=7, bone=n + 'b')
            for j in range(3):
                s.horn(lerp(b, c, 0.2 + 0.25 * j) + out * 0.035, out + [0, 0.5, 0], 0.11 - 0.02 * j, 0.02, (0, 0.4, 0), 'claw', n=5, sides=5, bone=n + 'b')
            s.horn(lerp(a, b, 0.6) + [0, 0.04, 0], (0, 1, 0) - out * 0.2, 0.1, 0.022, out * 0.3, 'claw', n=5, sides=5, bone=n + 'a')
    s.base(); s.displace({'skin': (0.012, 18, 1, 0.3)})

    # woven thorax
    wrap(s, hip - [0, 0, 0.25], hip + [0, 0, 0.25], 10, 0.035, 0.4, reach=0.3, bone='hips', **RT)
    # cage of roots over the sac
    _, au, av = frame(abax)
    for i in range(11):
        ang = i / 11 * 2 * np.pi + s.rng.normal(0, 0.1); pts = []
        for t in np.linspace(0.08, 0.97, 8):
            th = t * np.pi; aa = ang + 0.5 * math.sin(t * 5 + i)
            rad = au * math.cos(aa) * 0.29 + av * math.sin(aa) * 0.32
            pts.append(abc - abax * math.cos(th) * 0.42 + rad * math.sin(th))
        s.tube(pts, [0.05, 0.045, 0.036, 0.028, 0.018], n=16, bone='abdomen', **(RT if i % 2 else dict(k=0.012)))
    for t in (0.3, 0.55, 0.78):
        th = t * np.pi; c = abc - abax * math.cos(th) * 0.42
        pts = [c + (au * math.cos(q) * 0.3 + av * math.sin(q) * 0.33) * math.sin(th) + jit(s, 0.015) for q in np.linspace(-2.2, 2.2, 10)]
        s.tube(pts, [0.015, 0.028, 0.03, 0.028, 0.015], n=18, bone='abdomen', k=0.012)
    tip = abc + abax * 0.42
    for g in (1, -1): s.horn(tip + [0.05 * g, -0.05, 0.03], (0.4 * g, -0.3, -1), 0.14, 0.03, (0, 0.4, 0), 'claw', bone='abdomen')

    # heartwood mask
    s.bone = 'head'; hc = head + [0, 0.05, 0.06]; hd = unit((0, -0.1, 1)); hu = unit(np.cross(hd, (1, 0, 0)))
    K = 1.2; hc = hc + [0, 0.04, 0.04]
    hp = lambda x, y, z: hc + (V(x, 0, 0) + hu * y + hd * z) * K
    s.ell(hp(0, 0.02, 0), (0.2 * K, 0.14 * K, 0.2 * K), ax=hd, up=hu, mat='mask', k=0.03)
    s.cone(hp(0, 0.0, 0.08), hp(0, -0.05, 0.24), 0.14 * K, 0.07 * K, sy=0.8, sz=1.2, up=hu, mat='mask', k=0.03)
    s.tube([hp(0, 0.0, 0.27), hp(0, 0.13, 0.15), hp(0, 0.17, -0.05), hp(0, 0.14, -0.22)], [0.015, 0.03, 0.035, 0.015], sz=0.6, up=hu, **MK)
    s.sub('ell', hp(0, -0.12, 0.2), (0.1 * K, 0.05 * K, 0.08 * K), ax=hd, up=hu, mat='gum', k=0.01)
    for g, sd in ((1, 'L'), (-1, 'R')):
        s.tube([hp(0.02 * g, 0.05, 0.25), hp(0.1 * g, 0.1, 0.18), hp(0.19 * g, 0.1, 0.05), hp(0.2 * g, 0.06, -0.12)], [0.018, 0.03, 0.03, 0.015], sy=0.7, sz=1.2, up=hu, **MK)
        s.cone(hp(0.17 * g, -0.03, 0.08), hp(0.26 * g, -0.02, -0.15), 0.05 * K, 0.015, sy=1.2, sz=0.5, up=hu, **MK)
        for (x, y, z, r) in ((0.065, 0.02, 0.22, 0.036), (0.14, 0.03, 0.15, 0.026), (0.05, 0.1, 0.17, 0.018), (0.17, -0.03, 0.12, 0.018)):
            r *= 1.2; d = unit(V(x * 5 * g, y * 4, 1)); p = s.snap([hp(x * g, y, z)], 0, base=False)[0]
            s.sub('ell', p, r * 1.25, mat='socket', k=0.006); s.ball(p - d * r * 0.35, r, 'eye', ax=d, bone='head', n=8)
        # chelicerae and fangs
        r0 = hp(0.08 * g, -0.08, 0.18); r1 = hp(0.12 * g, -0.2, 0.28)
        s.cone(r0, r1, 0.075, 0.05, bulge=0.015, bone='jaw' + sd, **MK)
        s.horn(r1, (-0.3 * g, -0.8, 0.4), 0.22, 0.04, (-0.6 * g, 0.1, -0.4), 'claw', n=10, bone='jaw' + sd)
        ex.append((['jaw' + sd], 'head', [r0, r1]))
        # pedipalps
        p0 = hp(0.16 * g, -0.08, 0.1)
        tendril(s, ex, 'ant' + sd, 'head', [p0, p0 + [0.16 * g, 0.06, 0.14], p0 + [0.2 * g, -0.06, 0.28], p0 + [0.16 * g, -0.18, 0.34]], 0.035, 0.016, 3)
        # antler crown
        antler(s, hp(0.12 * g, 0.13, 0.0), g, 0.5, 0.05, k=0.8)
    s.bone = 'hips'

    # growth on the back
    i0 = len(s.parts)
    cluster(s, abc + au * 0.3 + av * 0.08, au + av * 0.3, 0.13, 5, 0.14)
    cluster(s, abc - av * 0.25 + abax * 0.15 + au * 0.12, -av + au * 0.5, 0.09, 4, 0.1)
    for j, t in enumerate((0.25, 0.45, 0.7)):
        th = t * np.pi
        for g in (1, -1):
            p = abc - abax * math.cos(th) * 0.42 + (au * 0.24 + av * g * 0.18) * math.sin(th)
            branch(s, p, au + av * g * 0.8 + abax * 0.5, 0.26 - 0.04 * j, 0.03, 1 if j == 1 else 0, 'horn', 0.5, (0, 1, -0.4))
    anchor_since(s, i0, abc, 'abdomen')
    P, N = s.surf(20000); own = s.owner(P).astype(str)
    leaves(s, scatter(s, P, N, 12, 0.1, (own == 'hips') & (N[:, 1] > 0.5)), 0.13)
    hangers(s, scatter(s, P, N, 8, 0.1, (own == 'abdomen') & (N[:, 1] < -0.5)), 0.16, 0.6)
    r = crawler_rig(hip, head, hp(0, -0.12, 0.3), legs, back=abc + [0, 0.3, 0], abdomen=(ab0, tip), thick=0.3)
    return s, add_extra(r, ex)
