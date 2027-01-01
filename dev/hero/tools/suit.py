"""Original superhero suit: SDF design shared by armor geometry and baked textures."""
import numpy as np
from body import *
from meshtool import *
from texlib import img, mask01, tri3, fbm, noise

sh, el, wr = HEADS[BI['upperarm_l']], HEADS[BI['lowerarm_l']], HEADS[BI['hand_l']]
kn = HEADS[BI['middle_01_l']]
hip, knee, ank = HEADS[BI['thigh_l']], HEADS[BI['calf_l']], HEADS[BI['foot_l']]
EYE = J('joint-l-eye')
L1, L2, L3 = np.linalg.norm(el - sh), np.linalg.norm(wr - el), np.linalg.norm(kn - wr)
T1, T2 = np.linalg.norm(knee - hip), np.linalg.norm(ank - knee)


def nz(a): return a / (np.linalg.norm(a, axis=-1, keepdims=True) + 1e-12)
def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1); return b + (a - b) * h - k * h * (1 - h)
def smax(a, b, k): return -smin(-a, -b, k)


def chain(p, pts, up):
    """Coordinates along a limb chain: s (meters from first joint), and radial offsets (u=outer, w=front)."""
    best = np.full(len(p), 1e9); s = np.zeros(len(p)); u = np.zeros(len(p)); w = np.zeros(len(p))
    acc = 0
    for i in range(len(pts) - 1):
        a, b = pts[i], pts[i + 1]; d = b - a; L = np.linalg.norm(d); d = d / L
        t = (p - a) @ d
        tc = np.clip(t, -1 if i == 0 else 0, 9 if i == len(pts) - 2 else L)
        r = p - (a + tc[:, None] * d)
        dist = np.linalg.norm(r, axis=1)
        f = nz(up - d * (up @ d)); o = np.cross(f, d)
        m = dist < best
        best[m] = dist[m]; s[m] = acc + tc[m]; u[m] = (r @ o)[m]; w[m] = (r @ f)[m]
        acc += L
    return np.stack([s, u, w], 1)


def coords(p, arm, hand):
    q = p.copy(); q[:, 0] = np.abs(q[:, 0])
    # arm: u > 0 is the outer/top side of the arm, w > 0 the front
    A = chain(q, [sh, el, wr, wr + (kn - wr) * 2], np.array([0, 0, 1.0]))
    # leg: u > 0 outer, w > 0 front
    Lg = chain(q, [hip, knee, ank], np.array([0, 0, 1.0]))
    return np.concatenate([p, A, Lg, arm[:, None], hand[:, None]], 1)


NECK_Y = 1.60


def neck_cut(p):
    # positive above the collar line
    return p[:, 1] - (NECK_Y - 0.25 * (p[:, 2] - 0.04))


# ---------- 2D SDF helpers ----------
def seg(x, y, a, b):
    ax, ay = a; bx, by = b
    dx, dy = bx - ax, by - ay
    t = np.clip(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy), 0, 1)
    return np.hypot(x - ax - t * dx, y - ay - t * dy)


def line(x, y, pts):
    return np.min([seg(x, y, pts[i], pts[i + 1]) for i in range(len(pts) - 1)], 0)


def poly(x, y, pts, r=0.0):
    pts = np.asarray(pts, float)
    d = np.full(np.shape(x), 1e9); inside = np.zeros(np.shape(x), bool)
    n = len(pts)
    for i in range(n):
        a, b = pts[i], pts[(i + 1) % n]
        d = np.minimum(d, seg(x, y, a, b))
        c = ((a[1] > y) != (b[1] > y)) & (x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1] + 1e-12) + a[0])
        inside ^= c
    return np.where(inside, -d, d) - r


def mpoly(x, y, pts, r=0.0):
    """Mirrored polygon: pts run along the +x half from the center line back to it."""
    full = list(pts) + [(-a, b) for a, b in reversed(pts) if a != 0]
    return poly(x, y, full, r)


def box(x, y, cx, cy, hx, hy, r=0.0):
    dx = np.abs(x - cx) - hx + r; dy = np.abs(y - cy) - hy + r
    return np.hypot(np.maximum(dx, 0), np.maximum(dy, 0)) + np.minimum(np.maximum(dx, dy), 0) - r


# ---------- materials ----------
# name: (albedo sRGB, roughness, metalness, detail class 0 weave 1 knit 2 leather 3 hard)
MATS = {
    'base':   ((0.15, 0.165, 0.20), 0.74, 0.0, 0),   # charcoal technical weave
    'accent': ((0.36, 0.085, 0.07), 0.68, 0.0, 0),   # oxblood ballistic fabric
    'knit':   ((0.085, 0.088, 0.095), 0.86, 0.0, 1),   # stretch mesh at joints
    'pad':    ((0.13, 0.13, 0.135), 0.55, 0.0, 2),    # padded leather / rubberised panels
    'strap':  ((0.09, 0.09, 0.095), 0.85, 0.0, 1),
    'shell':  ((0.27, 0.275, 0.285), 0.40, 0.6, 3),   # gunmetal composite armor
    'shell2': ((0.42, 0.10, 0.08), 0.40, 0.35, 3),    # painted composite
    'shell3': ((0.50, 0.49, 0.46), 0.45, 0.3, 3),       # worn light composite accent
    'metal':  ((0.52, 0.52, 0.53), 0.36, 1.0, 3),
    'rubber': ((0.06, 0.06, 0.065), 0.7, 0.0, 2),
    'glass':  ((0.05, 0.06, 0.07), 0.1, 0.8, 3),
}


class Surf:
    def __init__(s, p, n, mat='base', E=0.0008):
        s.p, s.n, s.E = p, n, E
        N = len(p); c, r, m, k = MATS[mat]
        s.col = np.tile(np.array(c, float), (N, 1)); s.r = np.full(N, r); s.m = np.full(N, m)
        s.h = np.zeros(N); s.g = np.zeros((N, 3)); s.k = np.zeros((N, 4)); s.k[:, k] = 1
        s.cav = np.zeros(N)

    def put(s, d, mat, hh=0.0, bev=0.004, tint=1.0):
        k = ss(s.E, -s.E, d); c, r, m, cl = MATS[mat]
        s.col += (np.array(c) * tint - s.col) * k[:, None]; s.r += (r - s.r) * k; s.m += (m - s.m) * k
        t = np.zeros(4); t[cl] = 1; s.k += (t - s.k) * k[:, None]
        if hh: s.h += hh * ss(0, -bev, d)
        return k

    def groove(s, d, w=0.0015, depth=0.0012, mask=1.0):
        g = ss(w * 2, w * 0.3, np.abs(d)) * mask
        s.h -= depth * g; s.cav = np.maximum(s.cav, g * 0.8); return g

    def seam(s, d, along, mask=1.0, stitch=True):
        """Stitched fabric seam: groove, slight pucker and a dashed stitch row."""
        s.groove(d, 0.0014, 0.0014, mask)
        s.h += 0.0007 * np.exp(-((np.abs(d) - 0.006) / 0.004) ** 2) * mask
        if stitch:
            st = ss(0.0011, 0.0004, np.abs(np.abs(d) - 0.005)) * (np.mod(along, 0.006) < 0.0038) * mask
            s.col += st[:, None] * 0.07; s.h += st * 0.0004

    def lit(s, d, w, tier, mask=1.0):
        g = ss(w * 1.4, w * 0.6, np.abs(d)) * mask
        s.groove(d, w * 2.2, 0.001, mask)
        s.g[:, tier] = np.maximum(s.g[:, tier], g)

    def fill_lit(s, d, tier, mask=1.0):
        s.g[:, tier] = np.maximum(s.g[:, tier], ss(s.E, -s.E, d) * mask)

    def rivet(s, d, r=0.004):
        k = s.put(d - r, 'metal'); s.h += 0.0015 * np.sqrt(np.clip(1 - (d / r) ** 2, 0, 1)); s.groove(d - r, 0.001, 0.0008)

    def finish(s, edge=None, grime=None, ao=None):
        """Weathering pass. edge: distance inside hard plates (negative inside) or None."""
        p, n = s.p, s.n
        hard = s.k[:, 3]; soft = 1 - hard
        macro = fbm(p, 5, 4) - 0.5
        cloth = tri3(img('Fabric034'), p, n, 0.35)
        fine = tri3(img('Fabric061'), p, n, 0.25)
        lea = tri3(img('Leather038'), p, n, 0.3)
        soft_v = cloth * (1 - s.k[:, 2]) + lea * s.k[:, 2]
        scuff = tri3(img('Metal046A'), p, n, 0.35)
        smear = tri3(mask01('SurfaceImperfections003'), p, n, 0.5)
        chips = tri3(mask01('SurfaceImperfections013'), p, n, 0.3)
        s.col *= (1 + 0.18 * macro + soft * (0.10 * soft_v + 0.05 * fine) + hard * 0.06 * scuff)[:, None]
        s.r += soft * 0.05 * soft_v + hard * (0.05 * scuff + 0.18 * smear) + 0.05 * macro
        s.h += soft * 0.0003 * soft_v
        sc = np.clip(tri3(mask01('Scratches003'), p, n, 0.28) * 2.5, 0, 1) * hard
        wear = np.zeros(len(p))
        if edge is not None:
            e = ss(-0.006, -0.0003, edge) * (edge < 0.002)
            wear = ss(0.55, 0.8, e * 0.75 + chips * 0.8 + 0.5 * (noise(p, 120) - 0.5)) * hard
        wear = np.maximum(wear, sc * 0.6)
        bare = np.array([0.50, 0.50, 0.51])
        s.col += (bare - s.col) * (wear * 0.65)[:, None]; s.m += (0.9 - s.m) * wear * 0.8; s.r += (0.35 - s.r) * wear
        s.h -= sc * 0.0003
        # dust and grime
        if grime is not None:
            gr = np.clip(grime * (0.6 + 0.5 * fbm(p, 14, 3, 9) + 0.15 * cloth), 0, 1)
            s.col += (np.array([0.30, 0.27, 0.23]) - s.col) * (gr * 0.45)[:, None]; s.r += gr * 0.15; s.m *= 1 - gr * 0.7
        s.col *= (1 - 0.6 * s.cav)[:, None]
        a = np.ones(len(p)) if ao is None else ao.copy()
        a *= 1 - 0.5 * s.cav
        gm = s.g.max(1)
        s.col = s.col * (1 - 0.8 * gm)[:, None] + 0.05 * gm[:, None]
        s.r = np.clip(s.r, 0.08, 1)
        return s.col, s.r, s.m, s.h, s.g, a, s.k


def emblem(x, y, cx, cy, s):
    """Insignia: a faceted four-point compass star (long vertical axis) over a split chevron."""
    X = np.abs(x - cx) / s; Y = (y - cy) / s; A = np.abs(Y)
    ky = np.where(Y > 0, 1.15, 0.9)
    star = np.minimum((X / 0.24 + A / ky - 1) * 0.22, (X / 0.8 + A / 0.2 - 1) * 0.19)
    chev = np.maximum(np.abs(Y - (-0.75 + X * 0.7)) - 0.08, np.maximum(X - 0.85, 0.3 - X))
    return star * s, chev * s


G0 = L1 + 0.075; G1 = L1 + L2 - 0.01
B0 = T1 + 0.085


def frames(c):
    x, y, z = np.abs(c[:, 0]), c[:, 1], c[:, 2]
    s, u, w, ls, lu, lw, arm, hand = [c[:, i] for i in range(3, 11)]
    aa = np.arctan2(w, u) * 0.05
    la = np.arctan2(lu, lw) * 0.08
    return x, y, z, s, aa, ls, la, arm, hand


def plates(c):
    x, y, z, s, aa, ls, la, arm, hand = frames(c)
    front, back = -z, z - 0.05
    torso = (arm - 0.4) * 0.12
    onarm = (0.55 - arm) * 0.12
    onleg = np.maximum((arm - 0.3) * 0.2, y - 1.0)
    D = {}
    # vest underlayer spanning chest and back
    vest = mpoly(x, y, [(0, 1.20), (0.07, 1.215), (0.125, 1.27), (0.15, 1.36), (0.135, 1.44), (0.12, 1.60), (0.075, 1.60), (0.06, 1.52), (0, 1.505)], 0.006)
    vestb = mpoly(x, y, [(0, 1.17), (0.08, 1.19), (0.13, 1.27), (0.15, 1.37), (0.135, 1.45), (0.12, 1.60), (0.075, 1.60), (0.06, 1.545), (0, 1.54)], 0.006)
    D['vest'] = np.maximum(np.where(z > 0.025, vest, vestb), torso)
    # cuirass: broad lower shell, raised pectoral layer, sternum housing
    D['cuirass'] = np.maximum.reduce([mpoly(x, y, [(0, 1.285), (0.06, 1.295), (0.12, 1.325), (0.142, 1.37), (0.14, 1.43), (0.118, 1.49), (0.085, 1.515), (0.06, 1.50), (0, 1.485)], 0.006), front, torso])
    D['pec'] = np.maximum.reduce([poly(x, y, [(0.03, 1.345), (0.075, 1.33), (0.118, 1.352), (0.13, 1.40), (0.122, 1.445), (0.10, 1.478), (0.07, 1.482), (0.045, 1.455), (0.04, 1.40)], 0.005), front, torso])
    D['sternum'] = np.maximum.reduce([mpoly(x, y, [(0, 1.378), (0.02, 1.398), (0.03, 1.425), (0.02, 1.452), (0, 1.466)], 0.004), front, torso])
    # collar
    D['collar'] = np.maximum.reduce([np.abs(neck_cut(c[:, :3]) + 0.018) - 0.014, x - 0.11, torso])
    # abdominal lames
    ab = np.full(len(c), 1.0)
    for i in range(4):
        y0 = 1.10 + i * 0.046; hw = 0.068 + i * 0.011
        yy = y - 0.18 * x
        ab = np.minimum(ab, poly(x, yy, [(0.007, y0), (hw - 0.01, y0), (hw, y0 + 0.012), (hw + 0.004, y0 + 0.037), (0.007, y0 + 0.037)], 0.002))
    D['abs'] = np.maximum.reduce([ab, front, torso])
    # scapula + spine
    D['scap'] = np.maximum.reduce([poly(x, y, [(0.04, 1.32), (0.095, 1.30), (0.138, 1.355), (0.14, 1.44), (0.11, 1.505), (0.055, 1.51), (0.036, 1.45)], 0.005), back, torso])
    sp = np.full(len(c), 1.0)
    for i in range(8):
        y0 = 1.12 + i * 0.052; hw = 0.018 + 0.006 * np.sin(i / 7 * np.pi)
        sp = np.minimum(sp, mpoly(x, y - 0.35 * x, [(0, y0), (hw, y0), (hw + 0.004, y0 + 0.036), (0, y0 + 0.042)], 0.002))
    D['spine'] = np.maximum.reduce([sp, back, torso])
    # belt and buckle
    D['belt'] = np.maximum(np.abs(y - 1.055) - 0.026, (arm - 0.3) * 0.2)
    D['buckle'] = np.maximum(box(x, y, 0, 1.055, 0.034, 0.024, 0.006), front)
    ang = np.arctan2(x, z - 0.03) * 0.15
    pouch = np.full(len(c), 1.0)
    for a0 in (0.14, 0.36):
        pouch = np.minimum(pouch, box(ang, y, a0, 1.05, 0.03, 0.036, 0.008))
    D['pouch'] = np.maximum(pouch, (arm - 0.3) * 0.2)
    # shoulder lames
    sh_ok = np.maximum((0.3 - arm) * 0.1, 0.165 - x)
    D['pauldron'] = np.maximum(poly(s, aa, [(-0.06, -0.06), (-0.01, -0.095), (0.06, -0.085), (0.085, -0.04), (0.085, 0.04), (0.06, 0.085), (-0.01, 0.095), (-0.06, 0.06), (-0.075, 0)], 0.006), sh_ok)
    D['lame'] = np.maximum(poly(s, aa, [(0.07, -0.075), (0.125, -0.06), (0.14, 0), (0.125, 0.06), (0.07, 0.075)], 0.005), onarm)
    # forearm
    D['gauntlet'] = np.maximum.reduce([G0 - s, s - G1, onarm])
    D['bracer'] = np.maximum(poly(s, aa, [(G0 + 0.005, -0.035), (G0 + 0.03, -0.055), (G1 - 0.02, -0.045), (G1 - 0.008, -0.02), (G1 - 0.008, 0.02), (G1 - 0.02, 0.045), (G0 + 0.03, 0.055), (G0 + 0.005, 0.035)], 0.004), onarm)
    D['elbow'] = np.maximum(np.hypot((s - L1 - 0.01) / 1.2, aa + 0.07) - 0.035, onarm)
    # legs
    D['thigh'] = np.maximum(poly(ls, la, [(0.14, 0.03), (0.27, 0.02), (0.31, 0.06), (0.30, 0.14), (0.25, 0.17), (0.15, 0.165), (0.12, 0.10)], 0.006), onleg)
    st = np.minimum(np.abs(ls - 0.17), np.abs(ls - 0.27)) - 0.014
    D['strap'] = np.maximum(st, onleg)
    D['knee'] = np.maximum(poly(ls - T1, la, [(-0.06, -0.03), (-0.035, -0.062), (0.03, -0.06), (0.065, -0.025), (0.065, 0.025), (0.03, 0.06), (-0.035, 0.062), (-0.06, 0.03)], 0.006), onleg)
    D['kneecap'] = np.maximum(poly(ls - T1, la, [(-0.035, 0), (-0.01, -0.035), (0.03, -0.025), (0.04, 0), (0.03, 0.025), (-0.01, 0.035)], 0.004), onleg)
    D['boot'] = np.maximum((B0 + 0.15 * np.abs(la)) - ls, onleg)
    D['shin'] = np.maximum(poly(ls - T1, la, [(0.10, -0.03), (0.13, -0.065), (0.25, -0.06), (0.37, -0.04), (0.39, 0), (0.37, 0.04), (0.25, 0.06), (0.13, 0.065), (0.10, 0.03)], 0.005), onleg)
    D['calf'] = np.maximum(poly(ls - T1, np.abs(la), [(0.14, 0.09), (0.26, 0.085), (0.28, 0.13), (0.16, 0.15)], 0.005), onleg)
    return D


# name: (height, material, bevel)
PLATE_STYLE = {
    'vest': (0.006, 'pad', 0.006), 'strap': (0.004, 'strap', 0.003), 'gauntlet': (0.005, 'pad', 0.005), 'boot': (0.006, 'pad', 0.005),
    'abs': (0.010, 'shell', 0.006), 'lame': (0.011, 'shell', 0.006), 'belt': (0.011, 'strap', 0.004),
    'cuirass': (0.012, 'shell', 0.007), 'pec': (0.018, 'shell2', 0.008), 'collar': (0.006, 'pad', 0.004), 'scap': (0.015, 'shell2', 0.008), 'spine': (0.013, 'shell', 0.005),
    'thigh': (0.012, 'shell2', 0.008), 'knee': (0.014, 'shell', 0.008), 'shin': (0.013, 'shell2', 0.008), 'calf': (0.011, 'shell', 0.006),
    'bracer': (0.012, 'shell2', 0.007), 'elbow': (0.010, 'shell', 0.008),
    'sternum': (0.023, 'metal', 0.006), 'buckle': (0.017, 'metal', 0.004), 'pauldron': (0.019, 'shell2', 0.01),
    'kneecap': (0.020, 'shell2', 0.006), 'pouch': (0.02, 'accent', 0.008),
}


def folds(along, around, p, amt, f=38.0):
    """Compression folds in cloth: warped ridges running around the limb."""
    w = fbm(p, 9, 3) * 5.0
    ph = along * f * 2 * np.pi / 3 + w * 2.2 + around * 12
    r = np.sin(ph); r = np.sign(r) * np.abs(r) ** 0.7
    return r * amt * (0.4 + 1.2 * noise(p, 16, 3))


def surface(c, n, ao_b, ao_p):
    x, y, z, s, aa, ls, la, arm, hand = frames(c)
    p = c[:, :3]; u = c[:, 4]
    N = len(c)
    isarm = arm > 0.5; isleg = (~isarm) & (y < 0.93); T_ = (~isarm) & (~isleg)
    ang = np.arctan2(x, z - 0.03) * 0.15
    pu = np.where(isarm, aa, np.where(isleg, la, ang)); pv = np.where(isarm, s, np.where(isleg, ls, y))
    S = Surf(p, n, 'base')
    only = lambda m, d: np.where(m, d, 1.0)

    # --- fabric panelling ---
    # accent panels: shoulders and outer upper arm, outer thigh yoke
    acc_t = only(T_, np.maximum(1.40 - 0.5 * (x - 0.12) - y, 0.10 - x))
    acc_a = only(isarm, np.maximum(s - (L1 - 0.05) + 0.6 * np.abs(aa), np.abs(aa) - 0.10))
    acc_l = only(isleg, np.maximum(np.abs(la - 0.08) - (0.12 - 0.16 * ls), ls - 0.42))
    acc = np.minimum.reduce([acc_t, acc_a, acc_l])
    S.put(acc, 'accent', 0.0006, 0.003); S.seam(acc, pv + pu)
    # stretch knit: flanks, inner arm, inner thigh, joints, neck
    kn_t = only(T_, np.maximum(np.maximum(0.115 - x + 0.3 * np.maximum(y - 1.25, 0), y - 1.36), 1.08 - y))
    kn_t = np.minimum(kn_t, only(T_, 1.555 - y + 0.2 * np.maximum(z - 0.06, 0)))
    kn_a = only(isarm, np.minimum(0.105 - np.abs(aa), np.abs(s - L1) - 0.045))
    kn_l = only(isleg, np.minimum(la + 0.10, np.maximum(np.abs(ls - T1) - 0.06, 0.10 - np.abs(la))))
    kn = np.minimum.reduce([kn_t, kn_a, kn_l])
    S.put(kn, 'knit', -0.0006, 0.003); S.seam(kn, pv + pu)
    rib = np.sin(pv * 2 * np.pi / 0.008)
    S.h += 0.0005 * rib * (kn < 0)
    # construction seams
    S.seam(only(T_ & (y < 1.03), x - 0.0), y, stitch=False)
    S.seam(only(isleg, la + 0.01 + 0.05 * ls), ls)
    S.seam(only(isleg, np.abs(la) - 0.235), ls)
    S.seam(only(T_, y - (0.95 + 0.5 * x)), x)
    S.seam(only(isarm & (s < G0), aa - 0.0 + 0.1 * (s - 0.15)), s, (s > 0.15).astype(float))
    # cloth folds concentrated at joints and waist
    fa = np.where(isarm, np.exp(-((s - L1) / 0.07) ** 2) + 0.6 * np.exp(-((s - 0.08) / 0.05) ** 2), 0)
    fl = np.where(isleg, np.exp(-((ls - T1) / 0.08) ** 2) + 0.8 * np.exp(-((ls - 0.06) / 0.06) ** 2) + 0.5 * np.exp(-((ls - 0.36) / 0.05) ** 2), 0)
    ft = np.where(T_, np.exp(-((y - 1.12) / 0.05) ** 2) + 0.8 * np.exp(-((y - 0.99) / 0.04) ** 2) + 0.7 * np.exp(-((y - 1.36) / 0.05) ** 2) * (x > 0.12), 0)
    S.h += 0.0026 * folds(pv, pu, p, np.minimum(fa + fl + ft, 1.2) + 0.18)
    # gloves
    gl = only(isarm, (G1 - 0.01) - s)
    S.h *= 1 - (gl < 0)
    S.put(gl, 'pad', 0, tint=0.7)
    hs = s - (L1 + L2)
    knuckle = only(isarm & (u > -0.005), box(hs, aa, L3 - 0.005, 0.0, 0.014, 0.05, 0.006))
    S.put(knuckle, 'shell', 0.002, 0.004)
    back_hand = only(isarm & (u > 0.0), box(hs, aa, 0.055, 0.0, 0.025, 0.035, 0.01))
    S.put(back_hand, 'rubber', 0.0012, 0.004); S.seam(back_hand, hs + aa)
    # subtle conduits in fabric (high mastery)
    S.lit(only(T_ & (y > 1.10) & (y < 1.30), kn_t - 0.012), 0.0014, 2)
    S.lit(only(isleg & (ls > 0.05) & (ls < 0.38), acc_l - 0.012), 0.0014, 2)
    S.lit(only(isarm & (s > 0.15) & (s < G0), np.abs(aa) - 0.118), 0.0013, 2)

    D = plates(c)
    names = sorted(PLATE_STYLE, key=lambda k: PLATE_STYLE[k][0])
    top = np.full(N, -1); edge = np.full(N, 1.0); contact = np.zeros(N)
    for i, k in enumerate(names):
        hh, mat, bev = PLATE_STYLE[k]; d = D[k]
        sh_ = ss(0.006 + hh, 0.0, d) * (d > 0)
        ins = d < 0
        contact = np.where(ins, 0, np.maximum(contact, sh_))
        S.g[ins] = 0; S.h[ins] = 0; S.cav[ins] = 0
        S.put(d, mat, tint=0.55 if k == 'pouch' else 1.0)
        top[ins] = i; edge[ins] = d[ins]
    on = lambda k: (top == names.index(k)).astype(float)
    M_ = lambda k, d: np.where(top == names.index(k), d, 1.0)

    # vest quilting and webbing
    m = on('vest')
    S.seam(D['vest'] + 0.008, x + y, m)
    q = np.abs(np.mod(y + 0.3 * x, 0.03) - 0.015)
    S.groove(q, 0.0015, 0.001, m * (y < 1.33)); S.h += 0.0012 * ss(0, 0.012, q) * m * (y < 1.33)
    web = np.abs(np.mod(y, 0.035) - 0.0175) - 0.011
    S.put(M_('vest', np.maximum(web, np.maximum(y - 1.32, 0.09 - x))), 'strap', 0.0015, 0.002)
    m = on('cuirass'); d = D['cuirass']
    S.groove(d + 0.007, mask=m)
    for i in range(3): S.groove(seg(x, y, (0.07 + i * 0.014, 1.312 + i * 0.006), (0.074 + i * 0.014, 1.324 + i * 0.006)), 0.0018, 0.002, m)
    S.lit(seg(x, y, (0.0, 1.30), (0.0, 1.35)), 0.0018, 1, m)
    for a, b in [(0.098, 1.498), (0.132, 1.37)]: S.rivet(np.where(m > 0, np.hypot(x - a, y - b), 1), 0.003)
    m = on('pec'); d = D['pec']
    S.groove(d + 0.008, mask=m); S.h += 0.0015 * ss(-0.008, -0.013, d) * m
    cut_ = line(x, y, [(0.04, 1.385), (0.085, 1.395), (0.13, 1.425)])
    S.groove(cut_, mask=m * (d < -0.009))
    S.put(M_('pec', np.maximum(y - np.interp(x, [0.04, 0.085, 0.13], [1.385, 1.395, 1.425]), d + 0.011)), 'shell', 0.0006, 0.003, 0.8)
    S.lit(line(x, y, [(0.058, 1.44), (0.075, 1.462), (0.098, 1.46)]), 0.0013, 1, m)
    m = on('sternum')
    e1, e2 = emblem(x, y, 0, 1.424, 0.026)
    S.put(M_('sternum', D['sternum'] + 0.004), 'rubber', -0.0015, 0.002)
    S.put(M_('sternum', e1 - 0.001), 'metal', 0.002, 0.004)
    S.fill_lit(e1 + 0.0012, 0, m); S.fill_lit(e2, 1, m)
    m = on('collar'); S.seam(D['collar'] + 0.006, ang, m)
    S.put(M_('collar', box(x, neck_cut(p) + 0.018, 0, 0, 0.018, 0.008, 0.003) + (z < 0.03)), 'shell', 0.0015, 0.003)
    m = on('abs'); S.groove(D['abs'] + 0.006, mask=m)
    S.put(M_('abs', D['abs'] + 0.009), 'pad', -0.0005, 0.003)
    S.h += 0.0005 * np.sin(x * 2 * np.pi / 0.008) * m * (D['abs'] < -0.011)
    # back
    m = on('scap'); d = D['scap']
    S.groove(d + 0.009, mask=m); S.h += 0.0015 * ss(-0.009, -0.014, d) * m
    S.put(M_('scap', np.maximum(y - (1.43 - 0.45 * (x - 0.05)), d + 0.013)), 'shell', 0.0008, 0.003, 0.8)
    for i in range(4): S.groove(seg(x, y, (0.06, 1.35 + i * 0.014), (0.105, 1.365 + i * 0.014)), 0.0022, 0.002, m)
    S.lit(seg(x, y, (0.058, 1.425), (0.115, 1.40)), 0.0016, 1, m)
    for a, b in [(0.065, 1.49), (0.122, 1.435), (0.09, 1.325)]: S.rivet(np.where(m > 0, np.hypot(x - a, y - b), 1), 0.0035)
    m = on('spine'); S.lit(x, 0.0025, 0, m * (D['spine'] < -0.008) * (y > 1.3)); S.lit(x, 0.0025, 1, m * (D['spine'] < -0.008) * (y <= 1.3))
    # belt, buckle, pouches
    m = on('belt'); S.seam(D['belt'] + 0.006, ang, m); S.h += 0.0004 * np.sin(ang * 2 * np.pi / 0.004) * m
    m = on('buckle'); S.put(M_('buckle', D['buckle'] + 0.008), 'rubber', -0.001); S.fill_lit(box(x, y, 0, 1.055, 0.014, 0.003, 0.002), 0, m)
    m = on('pouch')
    S.put(M_('pouch', 1.055 - y), 'pad', 0.0015, 0.003); S.groove(y - 1.055, mask=m); S.seam(D['pouch'] + 0.006, ang + y, m)
    for a0 in (0.14, 0.36): S.put(M_('pouch', box(ang, y, a0, 1.052, 0.008, 0.012, 0.002)), 'shell', 0.002, 0.002)
    # generic hard plate treatment
    for k in ['lame', 'thigh', 'knee', 'shin', 'calf', 'bracer', 'elbow', 'pauldron', 'kneecap']:
        m = on(k); d = D[k]
        S.groove(d + 0.008, mask=m); S.h += 0.0012 * ss(-0.008, -0.012, d) * m
    m = on('pauldron'); d = D['pauldron']
    S.put(M_('pauldron', np.maximum(np.abs(s - 0.04 + 0.25 * np.abs(aa)) - 0.007, d + 0.014)), 'shell3', 0.0006, 0.002, 0.8)
    S.groove(s - 0.0 - 0.2 * np.abs(aa), mask=m * (d < -0.01))
    S.lit(s - 0.062, 0.0016, 1, m * (np.abs(aa) < 0.04))
    for b in (-0.07, 0.07): S.rivet(np.where(m > 0, np.hypot(s - 0.0, aa - b), 1))
    m = on('bracer'); d = D['bracer']
    S.put(M_('bracer', np.maximum(np.abs(aa) - 0.016, d + 0.016)), 'shell', 0.001, 0.003)
    for i in range(3): S.fill_lit(box(s, aa, G0 + 0.07 + i * 0.03, 0, 0.009, 0.004, 0.002), 0 if i == 0 else 1, m)
    S.groove(np.abs(aa) - 0.03, mask=m * (d < -0.012))
    m = on('gauntlet')
    for o in (0.05, 0.15):
        S.put(M_('gauntlet', np.abs(s - G0 - o) - 0.011), 'strap', 0.0015, 0.002)
        S.put(M_('gauntlet', box(s, aa, G0 + o, 0.085, 0.014, 0.01, 0.003)), 'metal', 0.002, 0.002)
    S.seam(D['gauntlet'] + 0.008, aa, m)
    m = on('strap'); S.h += 0.0004 * np.sin(la * 2 * np.pi / 0.004) * m
    m = on('thigh'); d = D['thigh']
    S.put(M_('thigh', np.maximum(np.abs(la - 0.12) - 0.02, d + 0.016)), 'shell', 0.001, 0.003)
    S.groove(ls - 0.22 + 0.3 * (la - 0.1), mask=m * (d < -0.01))
    for a, b in [(0.155, 0.05), (0.165, 0.145), (0.285, 0.06), (0.28, 0.13)]: S.rivet(np.where(m > 0, np.hypot(ls - a, la - b), 1))
    S.lit(la - 0.06, 0.0015, 2, m * (np.abs(ls - 0.22) < 0.04))
    m = on('shin'); d = D['shin']; k_ = ls - T1
    S.put(M_('shin', np.maximum(np.abs(la) - 0.018, d + 0.014)), 'shell', 0.0012, 0.003)
    S.groove(np.mod(k_, 0.09) - 0.045 + np.abs(la) * 0.4, mask=m * (d < -0.012) * (np.abs(la) > 0.02))
    S.lit(la, 0.0016, 1, m * (np.abs(k_ - 0.2) < 0.05))
    m = on('boot')
    S.seam(D['boot'] + 0.01, la, m); S.seam(np.abs(la) - 0.2, ls, m)
    S.h += 0.0015 * folds(ls, la, p, np.exp(-((ls - (T1 + T2 - 0.06)) / 0.04) ** 2)) * m
    for o in (0.2, 0.32): S.put(M_('boot', np.abs(k_ - o) - 0.012), 'strap', 0.0015, 0.002)

    ins = ss(0.002, -0.002, edge)
    ao = ao_b * (1 - ins) + ao_p * ins
    ao = (0.3 + 0.7 * ao) * (1 - 0.55 * contact)
    S.col *= (1 - 0.35 * contact)[:, None]
    grime = ss(0.45, 0.0, y) * 0.6 + 0.25 * ss(0.1, 0.0, np.abs(ls - T1)) * isleg + contact * 0.3
    return S.finish(edge, grime, ao)


def _pec_relief(p):
    x, y = np.abs(p[:, 0]), p[:, 1]
    return 0.006 * np.clip(1 - np.hypot((x - 0.085) / 0.06, (y - 1.40) / 0.07), 0, 1) + 0.003 * (y > np.interp(x, [0.04, 0.085, 0.13], [1.385, 1.395, 1.425]))


def _dome(h, cx, cy, rx, ry):
    return lambda p: h * np.clip(1 - np.hypot((np.abs(p[:, 0]) - cx) / rx, (p[:, 1] - cy) / ry), 0, 1)


def _ridge(h, kind):
    def f(p):
        c = coords(p, np.ones(len(p)) if kind == 'a' else np.zeros(len(p)), np.zeros(len(p)))
        x, y, z, s, aa, ls, la, *_ = frames(c)
        return h * np.clip(1 - np.abs(aa if kind == 'a' else la) / 0.04, 0, 1)
    return f


RELIEF = {'pec': _pec_relief, 'scap': _dome(0.006, 0.085, 1.42, 0.06, 0.1), 'sternum': _dome(0.004, 0, 1.424, 0.04, 0.06),
          'bracer': _ridge(0.005, 'a'), 'shin': _ridge(0.007, 'l'), 'kneecap': _ridge(0.006, 'l'), 'pauldron': _ridge(0.005, 'a')}
