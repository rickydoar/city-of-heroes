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
    # leg frame by height, continuous across the knee
    yy = q[:, 1]; J3 = np.array([ank, knee, hip])
    cx, cz = np.interp(yy, J3[:, 1], J3[:, 0]), np.interp(yy, J3[:, 1], J3[:, 2])
    ls = np.where(yy > knee[1], (hip[1] - yy) / (hip[1] - knee[1]) * T1, T1 + (knee[1] - yy) / (knee[1] - ank[1]) * T2)
    Lg = np.stack([ls, q[:, 0] - cx, q[:, 2] - cz], 1)
    return np.concatenate([p, A, Lg, arm[:, None], hand[:, None]], 1)


NECK_Y = 1.615


def neck_cut(p):
    # positive above the collar line
    return p[:, 1] - (NECK_Y - 0.3 * (p[:, 2] - 0.04) - 0.6 * np.maximum(p[:, 2] - 0.08, 0))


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
    'base':   ((0.13, 0.165, 0.25), 0.70, 0.0, 0),    # deep navy technical weave
    'accent': ((0.41, 0.08, 0.07), 0.62, 0.0, 0),  # crimson fabric
    'knit':   ((0.075, 0.08, 0.095), 0.86, 0.0, 1),  # stretch mesh at joints
    'flex':   ((0.10, 0.12, 0.17), 0.58, 0.0, 2),
    'cowl':   ((0.36, 0.07, 0.062), 0.6, 0.0, 0),   # moulded flexible panels
    'boot':   ((0.27, 0.06, 0.055), 0.50, 0.0, 2),   # leather of boots and gauntlets
    'shell':  ((0.17, 0.18, 0.21), 0.40, 0.6, 3),    # gunmetal composite
    'shell2': ((0.43, 0.085, 0.07), 0.40, 0.35, 3),  # painted composite
    'trim':   ((0.58, 0.48, 0.32), 0.42, 0.75, 3),    # brushed brass trim
    'metal':  ((0.62, 0.60, 0.56), 0.34, 1.0, 3),
    'rubber': ((0.06, 0.06, 0.065), 0.7, 0.0, 2),
    'lens':   ((0.75, 0.78, 0.8), 0.18, 0.3, 3),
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
        wear = np.maximum(wear * 0.6, sc * 0.35)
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
    """Insignia: a faceted four-point star over a pair of swept wings."""
    X = np.abs(x - cx) / s; Y = (y - cy) / s
    star = mpoly(X, Y, [(0, 1.0), (0.2, 0.22), (0.55, 0.05), (0.2, -0.18), (0, -1.0)])
    w1 = poly(X, Y, [(0.36, -0.30), (0.72, 0.12), (1.45, 0.62), (1.25, 0.22), (0.50, -0.52)])
    w2 = poly(X, Y, [(0.26, -0.62), (0.62, -0.62), (1.15, -0.12), (0.95, -0.52), (0.30, -0.92)])
    return star * s, np.minimum(w1, w2) * s


G0 = L1 + 0.07; G1 = L1 + L2 - 0.005
B0 = T1 + 0.075
BELT = 1.06


def frames(c):
    x, y, z = np.abs(c[:, 0]), c[:, 1], c[:, 2]
    s, u, w, ls, lu, lw, arm, hand = [c[:, i] for i in range(3, 11)]
    aa = np.arctan2(w, u) * 0.05
    la = np.arctan2(lu, lw) * 0.08
    return x, y, z, s, aa, ls, la, arm, hand


def rear(la):
    """Arc distance from the back centre line of the leg."""
    return np.pi * 0.08 - np.abs(la)


def yoke(x, y, z):
    """Lower edge of the coloured mantle over chest and back."""
    f = np.interp(x, [0, 0.05, 0.12, 0.17, 0.3], [1.255, 1.285, 1.325, 1.39, 1.45])
    b = np.interp(x, [0, 0.05, 0.12, 0.17, 0.3], [1.22, 1.27, 1.33, 1.39, 1.45])
    return f + (b - f) * ss(0.07, -0.01, z)


def boot_top(la):
    return B0 + 0.25 * np.minimum(np.abs(la), 0.2)


def plates(c):
    x, y, z, s, aa, ls, la, arm, hand = frames(c)
    front, back = 0.02 - z, z - 0.03
    torso = (arm - 0.4) * 0.12
    onarm = (0.55 - arm) * 0.12
    onleg = np.maximum((arm - 0.3) * 0.2, y - 1.0)
    k_ = ls - T1
    D = {}
    # one broad chest shell following the pectorals
    D['chest'] = np.maximum.reduce([mpoly(x, y, [(0, 1.285), (0.05, 1.305), (0.115, 1.335), (0.155, 1.385), (0.158, 1.44), (0.125, 1.50), (0.085, 1.525), (0.05, 1.505), (0, 1.495)], 0.008), front, torso])
    # single padded abdominal panel
    D['abs'] = np.maximum.reduce([mpoly(x, y, [(0, 1.10), (0.055, 1.10), (0.075, 1.17), (0.105, 1.29), (0.06, 1.285), (0, 1.262)], 0.01), front, torso])
    # back: mantle, crest, lumbar
    D['mantle'] = np.maximum.reduce([mpoly(x, y, [(0, 1.255), (0.05, 1.295), (0.115, 1.345), (0.155, 1.40), (0.155, 1.455), (0.12, 1.515), (0.07, 1.55), (0, 1.545)], 0.008), back, torso])
    D['lumbar'] = np.maximum.reduce([mpoly(x, y, [(0, 1.10), (0.06, 1.10), (0.08, 1.17), (0.105, 1.30), (0.05, 1.265), (0, 1.228)], 0.01), back, torso])
    D['lat'] = np.maximum.reduce([poly(x, y, [(0.085, 1.20), (0.125, 1.25), (0.15, 1.33), (0.145, 1.36), (0.12, 1.325)], 0.006), back, torso])
    D['collar'] = np.maximum.reduce([np.abs(neck_cut(c[:, :3]) + 0.05) - 0.014, x - 0.13, torso])
    # belt
    yb = y + 0.12 * np.maximum(0.08 - x, 0) * (z > 0.03)
    D['belt'] = np.maximum(np.abs(yb - BELT) - 0.02, (arm - 0.3) * 0.2)
    D['buckle'] = np.maximum(mpoly(x, yb, [(0, BELT - 0.026), (0.03, BELT - 0.016), (0.036, BELT + 0.012), (0.02, BELT + 0.022), (0, BELT + 0.022)], 0.004), front)
    D['buckleb'] = np.maximum(mpoly(x, yb, [(0, BELT - 0.022), (0.05, BELT - 0.016), (0.06, BELT), (0.05, BELT + 0.018), (0, BELT + 0.024)], 0.004), back)
    # shoulders and arms
    sh_ok = np.maximum((0.3 - arm) * 0.1, 0.165 - x)
    D['pauldron'] = np.maximum(poly(s, aa, [(-0.05, -0.04), (-0.01, -0.075), (0.05, -0.072), (0.10, -0.03), (0.115, 0), (0.10, 0.03), (0.05, 0.072), (-0.01, 0.075), (-0.05, 0.04), (-0.06, 0)], 0.008), sh_ok)
    D['gauntlet'] = np.maximum.reduce([(G0 + 0.3 * np.abs(aa)) - s, s - G1, onarm])
    D['bracer'] = np.maximum(poly(s, aa, [(G0 + 0.015, 0), (G0 + 0.045, -0.05), (G1 - 0.03, -0.04), (G1 - 0.012, 0), (G1 - 0.03, 0.04), (G0 + 0.045, 0.05)], 0.006), onarm)
    # legs
    D['thigh'] = np.maximum(poly(ls, la, [(0.10, 0.10), (0.16, 0.06), (0.33, 0.07), (0.36, 0.11), (0.30, 0.16), (0.14, 0.17)], 0.008), onleg)
    D['ham'] = np.maximum(poly(ls, rear(la), [(0.16, -0.1), (0.16, 0.05), (0.22, 0.065), (0.34, 0.04), (0.36, -0.1)], 0.008), onleg)
    D['knee'] = np.maximum(poly(k_, la, [(-0.065, 0), (-0.03, -0.055), (0.03, -0.05), (0.06, 0), (0.03, 0.05), (-0.03, 0.055)], 0.008), onleg)
    D['boot'] = np.maximum(boot_top(la) - ls, onleg)
    D['shin'] = np.maximum(poly(k_, la, [(0.095, 0), (0.13, -0.07), (0.24, -0.065), (0.38, -0.035), (0.40, 0), (0.38, 0.035), (0.24, 0.065), (0.13, 0.07)], 0.007), onleg)
    D['calf'] = np.maximum(poly(k_, rear(la), [(0.15, -0.1), (0.15, 0.03), (0.18, 0.075), (0.26, 0.065), (0.36, 0.02), (0.37, -0.1)], 0.008), onleg)
    return D


# name: (height, material, bevel)
PLATE_STYLE = {
    'abs': (0.0, 'flex', 0.006), 'lumbar': (0.0, 'flex', 0.006), 'ham': (0.0, 'flex', 0.006),
    'gauntlet': (0.0, 'boot', 0.005), 'boot': (0.0, 'boot', 0.005), 'collar': (0.0, 'flex', 0.005),
    'lat': (0.006, 'shell', 0.006), 'thigh': (0.007, 'shell2', 0.008), 'calf': (0.007, 'shell', 0.008),
    'belt': (0.008, 'trim', 0.005), 'chest': (0.009, 'shell2', 0.01), 'mantle': (0.009, 'shell2', 0.01),
    'bracer': (0.008, 'shell2', 0.008), 'shin': (0.008, 'shell2', 0.008), 'knee': (0.011, 'shell', 0.01),
    'pauldron': (0.008, 'shell2', 0.012),
    'buckle': (0.013, 'metal', 0.005), 'buckleb': (0.012, 'shell', 0.006),
}
SOFT = ('boot', 'gauntlet', 'abs', 'lumbar', 'ham', 'belt', 'collar')


def folds(along, around, p, amt, f=38.0):
    """Compression folds in cloth: warped ridges running around the limb."""
    w = fbm(p, 9, 3) * 5.0
    ph = along * f * 2 * np.pi / 3 + w * 2.2 + around * 12
    r = np.sin(ph); r = np.sign(r) * np.abs(r) ** 0.7
    return r * amt * (0.4 + 1.2 * noise(p, 16, 3))


def _g(x, c, w): return np.exp(-((x - c) / w) ** 2)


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
    # the mantle colour runs unbroken from chest over the shoulders and down the outer arm
    acc_t = yoke(x, y, z) - y
    acc_a = np.maximum(s - (L1 - 0.06) + 0.7 * np.abs(aa), np.abs(aa) - 0.11 + 0.25 * np.maximum(s - 0.05, 0))
    acc = np.where(isleg, 1.0, np.where(isarm, np.minimum(acc_a, np.where(s < 0.02, acc_t, 1.0)), np.minimum(acc_t, np.where(arm > 0.25, acc_a, 1.0))))
    S.put(acc, 'accent', 0.0006, 0.003); S.seam(acc, pv + pu)
    # thin trim line under the mantle
    S.put(only(T_, np.abs(acc_t - 0.012) - 0.003), 'trim', 0.0008, 0.002)
    S.put(only(T_, -(neck_cut(p) + 0.05)), 'flex')
    # outer leg stripe sweeping from the belt to the knee
    stripe = only(~isarm & (y < BELT), np.abs(la - (0.13 + 0.1 * (ls - 0.2))) - (0.012 + 0.02 * ss(0.4, 0.0, ls)))
    stripe = np.where(ls > T1 + 0.1, 1.0, stripe)
    S.put(stripe, 'accent', 0.0006, 0.003); S.seam(stripe, ls)
    # stretch knit at the flanks and joints
    kn_t = only(T_, np.maximum.reduce([0.125 - x + 0.25 * np.maximum(y - 1.25, 0), y - 1.36, 1.09 - y]))
    kn_a = only(isarm, np.minimum(0.115 - np.abs(aa), np.abs(s - L1) - 0.035))
    kn_l = only(isleg, np.minimum(la + 0.12, np.maximum(np.abs(ls - T1) - 0.06, rear(la) - 0.09)))
    kn = np.minimum.reduce([kn_t, kn_a, kn_l])
    S.put(kn, 'knit', -0.0006, 0.003); S.seam(kn, pv + pu)
    S.h += 0.0004 * np.sin(pv * 2 * np.pi / 0.008) * (kn < 0)
    # construction seams
    S.seam(only(T_ & (y < 1.03), x - 0.0), y, stitch=False)
    S.seam(only(isleg, la + 0.02 + 0.08 * ls), ls)
    S.seam(only(isleg & (ls < 0.15), rear(la) - 0.0), ls)
    S.seam(only(T_, y - (0.95 + 0.5 * x)), x)
    S.seam(only(isarm & (s < G0), aa + 0.1 * (s - 0.15)), s, (s > 0.15).astype(float))
    # sculpted muscle definition pressed into the fabric
    S.h += 0.004 * _g(ls, 0.22, 0.1) * _g(la, 0.0, 0.05) * isleg
    S.h -= 0.002 * _g(la, -0.05 + 0.1 * ls, 0.008) * _g(ls, 0.28, 0.1) * isleg
    S.h += 0.003 * _g(s, 0.17, 0.06) * _g(np.abs(aa), 0.07, 0.04) * isarm
    S.h -= 0.0015 * _g(aa, 0.03, 0.008) * _g(s, 0.18, 0.06) * isarm
    S.h -= 0.0015 * _g(np.mod(y + 0.6 * x, 0.045) - 0.022, 0, 0.006) * _g(y, 1.27, 0.05) * ss(0.09, 0.12, x) * T_ * (z > 0.03)
    # cloth folds at joints
    fa = np.where(isarm, np.exp(-((s - L1) / 0.06) ** 2) + 0.5 * np.exp(-((s - 0.08) / 0.05) ** 2), 0)
    fl = np.where(isleg, np.exp(-((ls - T1) / 0.07) ** 2) + 0.7 * np.exp(-((ls - 0.06) / 0.06) ** 2), 0)
    ft = np.where(T_, 0.7 * np.exp(-((y - 1.11) / 0.04) ** 2) + 0.7 * np.exp(-((y - 1.0) / 0.04) ** 2) + 0.6 * np.exp(-((y - 1.36) / 0.05) ** 2) * (x > 0.12), 0)
    S.h += 0.0022 * folds(pv, pu, p, np.minimum(fa + fl + ft, 1.2) + 0.12)
    # gloves continue the gauntlet
    gl = only(isarm, (G1 - 0.01) - s)
    S.h *= 1 - (gl < 0)
    S.put(gl, 'boot', 0)
    hs = s - (L1 + L2)
    knuckle = only(isarm & (u > -0.005), box(hs, aa, L3 - 0.005, 0.0, 0.012, 0.045, 0.006))
    S.put(knuckle, 'shell', 0.002, 0.004)
    back_hand = only(isarm & (u > 0.0), poly(hs, aa, [(0.0, -0.03), (0.06, -0.03), (0.075, 0), (0.06, 0.03), (0.0, 0.03)], 0.006))
    S.put(back_hand, 'shell2', 0.0012, 0.004)
    S.lit(only(T_ & (y > 1.10) & (y < 1.30), kn_t - 0.012), 0.0014, 2)
    S.lit(only(isleg & (ls > 0.05) & (ls < 0.38), stripe - 0.01), 0.0014, 2)
    S.lit(only(isarm & (s > 0.15) & (s < G0), np.abs(aa) - 0.125), 0.0013, 2)

    D = plates(c)
    names = sorted(PLATE_STYLE, key=lambda k: PLATE_STYLE[k][0])
    top = np.full(N, -1); edge = np.full(N, 1.0); contact = np.zeros(N)
    for i, k in enumerate(names):
        hh, mat, bev = PLATE_STYLE[k]; d = D[k]
        sh_ = ss(0.006 + hh, 0.0, d) * (d > 0) * (1 if hh else 0.5)
        ins = d < 0
        contact = np.where(ins, 0, np.maximum(contact, sh_))
        S.g[ins] = 0; S.h[ins] = 0; S.cav[ins] = 0
        S.put(d, mat, 0 if hh else 0.004, 0.008)
        top[ins] = i; edge[ins] = d[ins]
    on = lambda k: (top == names.index(k)).astype(float)
    M_ = lambda k, d: np.where(top == names.index(k), d, 1.0)

    # abdomen: one panel with soft sculpted relief
    m = on('abs'); d = D['abs']
    S.seam(d + 0.007, x + y, m)
    inner = ss(-0.008, -0.025, d) * m
    rows = np.mod(y - 1.12 + 0.15 * x, 0.058) / 0.058
    S.h += inner * (0.0035 * np.sin(rows * np.pi) ** 0.8 * ss(0.0, 0.02, x) * ss(0.085, 0.05, x))
    S.cav = np.maximum(S.cav, inner * 0.35 * (1 - np.sin(rows * np.pi)) ** 3 * ss(0.08, 0.05, x) + inner * 0.3 * _g(x, 0, 0.006))
    # lumbar: sculpted erectors and a recessed spine
    m = on('lumbar'); d = D['lumbar']
    S.seam(d + 0.007, x + y, m)
    inner = ss(-0.008, -0.025, d) * m
    S.h += inner * 0.005 * _g(x, 0.04, 0.025)
    S.cav = np.maximum(S.cav, inner * 0.4 * _g(x, 0, 0.008))
    S.put(M_('lumbar', np.maximum(np.abs(x - (0.012 + 0.35 * np.maximum(y - 1.12, 0))) - 0.004, d + 0.012)), 'accent', 0.001, 0.002)
    S.lit(x, 0.002, 1, m * (d < -0.02))

    # chest and mantle
    for k, sgn in (('chest', 1), ('mantle', -1)):
        m = on(k); d = D[k]
        S.groove(d + 0.009, mask=m); S.h += 0.0015 * ss(-0.009, -0.015, d) * m
        edge_y = yoke(x, y, np.full(N, 0.1 if sgn > 0 else -0.1))
        band = y - (edge_y + 0.055)
        S.put(M_(k, np.maximum(band, d + 0.013)), 'shell', 0.0008, 0.003)
        S.put(M_(k, np.maximum(np.abs(band - 0.008) - 0.0035, d + 0.013)), 'trim', 0.001, 0.002)
        S.groove(line(x, y, [(0.07, 1.47), (0.12, 1.47), (0.16, 1.44)]), mask=m * (d < -0.012))
        S.lit(band + 0.014, 0.0018, 1, m * (d < -0.02) * (x > 0.04))
    for k, cy, sc in (('chest', 1.425, 0.06), ('mantle', 1.435, 0.078)):
        m = on(k)
        e1, e2 = emblem(x, y, 0, cy, sc)
        e = np.minimum(e1, e2)
        S.g *= (1 - ss(0.012, 0.006, e) * m)[:, None]
        S.put(M_(k, e - 0.004), 'rubber', 0.001, 0.003)
        S.put(M_(k, e), 'trim', 0.003, 0.004, 1.15)
        S.h += 0.003 * ss(0, -0.012, e1) * m
        S.fill_lit(e1 + 0.004, 0, m * 0.45); S.fill_lit(e2 + 0.003, 1, m * 0.4)
    m = on('collar'); S.seam(D['collar'] + 0.006, ang, m)
    S.put(M_('collar', np.abs(neck_cut(p) + 0.056) - 0.003), 'trim', 0.001, 0.002)
    m = on('lat'); S.groove(D['lat'] + 0.006, mask=m)
    # belt
    m = on('belt'); S.groove(D['belt'] + 0.006, mask=m)
    S.put(M_('belt', np.abs(np.mod(ang, 0.09) - 0.045) - 0.006), 'shell', 0.0015, 0.003)
    m = on('buckle'); S.put(M_('buckle', D['buckle'] + 0.007), 'rubber', -0.001); S.fill_lit(mpoly(x, y, [(0, BELT - 0.018), (0.014, BELT - 0.008), (0, BELT + 0.004)]), 0, m)
    m = on('buckleb'); S.groove(D['buckleb'] + 0.006, mask=m); S.lit(y - BELT, 0.002, 0, m * (x < 0.03))

    for k in ['thigh', 'knee', 'shin', 'calf', 'bracer', 'pauldron']:
        m = on(k); d = D[k]
        S.groove(d + 0.008, mask=m); S.h += 0.0012 * ss(-0.008, -0.013, d) * m
    m = on('pauldron'); d = D['pauldron']
    S.put(M_('pauldron', np.maximum(np.abs(s - 0.06 + 0.5 * np.abs(aa)) - 0.006, d + 0.014)), 'trim', 0.0008, 0.002)
    S.put(M_('pauldron', np.maximum(0.075 - s + 0.5 * np.abs(aa), d + 0.014)), 'shell', 0.0006, 0.003)
    S.lit(s - 0.03 + 0.5 * np.abs(aa), 0.0018, 1, m * (np.abs(aa) < 0.05))
    m = on('bracer'); d = D['bracer']
    S.put(M_('bracer', np.maximum(np.abs(aa) - 0.012, d + 0.016)), 'shell', 0.001, 0.003)
    S.lit(aa, 0.002, 0, m * (np.abs(s - G0 - 0.1) < 0.04))
    S.put(M_('bracer', np.maximum(np.abs(s - G1 + 0.05 - 0.5 * np.abs(aa)) - 0.004, d + 0.014)), 'trim', 0.0008, 0.002)
    m = on('gauntlet'); S.seam(D['gauntlet'] + 0.008, aa, m)
    S.put(M_('gauntlet', np.abs(D['gauntlet'] + 0.016) - 0.005), 'shell', 0.002, 0.003)
    m = on('thigh'); d = D['thigh']
    S.put(M_('thigh', np.maximum(np.abs(la - 0.125) - 0.014, d + 0.016)), 'shell', 0.001, 0.003)
    S.lit(la - 0.125, 0.0016, 2, m * (np.abs(ls - 0.23) < 0.05))
    m = on('ham'); d = D['ham']; S.seam(d + 0.007, ls + la, m)
    S.h += 0.004 * _g(rear(la), 0.03, 0.02) * ss(-0.005, -0.02, d) * m
    S.put(M_('ham', np.maximum(np.abs(ls - 0.2 - 0.5 * rear(la)) - 0.006, d + 0.012)), 'accent', 0.001, 0.002)
    m = on('knee'); S.put(M_('knee', D['knee'] + 0.02), 'shell2', 0.0015, 0.004)
    m = on('shin'); d = D['shin']; k_ = ls - T1
    S.put(M_('shin', np.maximum(np.abs(la) - 0.014, d + 0.016)), 'shell', 0.0012, 0.003)
    S.put(M_('shin', np.maximum(np.abs(k_ - 0.16 - 0.6 * np.abs(la)) - 0.005, d + 0.014)), 'trim', 0.0008, 0.002)
    S.lit(la, 0.0018, 1, m * (np.abs(k_ - 0.26) < 0.05))
    m = on('calf'); d = D['calf']
    S.put(M_('calf', np.maximum(np.abs(k_ - 0.2 - 0.6 * rear(la)) - 0.008, d + 0.014)), 'shell2', 0.001, 0.003)
    S.h += 0.003 * _g(rear(la), 0.03, 0.02) * _g(k_, 0.23, 0.06) * m
    S.lit(rear(la), 0.0018, 2, m * (np.abs(k_ - 0.27) < 0.04))
    m = on('boot')
    S.seam(D['boot'] + 0.01, la, m); S.seam(rear(la), ls, m)
    S.put(M_('boot', np.abs(D['boot'] + 0.016) - 0.006), 'shell', 0.002, 0.003)
    S.put(M_('boot', np.abs(D['boot'] + 0.028) - 0.0025), 'trim', 0.001, 0.002)
    S.put(M_('boot', np.abs(np.abs(la) - 0.125) - 0.012), 'flex', 0.0008, 0.003)
    S.h += 0.0012 * folds(ls, la, p, np.exp(-((ls - (T1 + T2 - 0.07)) / 0.035) ** 2)) * m

    ins = ss(0.002, -0.002, edge)
    ao = ao_b * (1 - ins) + ao_p * ins
    ao = (0.3 + 0.7 * ao) * (1 - 0.5 * contact)
    S.col *= (1 - 0.3 * contact)[:, None]
    grime = ss(0.4, 0.0, y) * 0.4 + 0.15 * ss(0.1, 0.0, np.abs(ls - T1)) * isleg + contact * 0.2
    return S.finish(edge, grime, ao)


def _dome(h, cx, cy, rx, ry):
    return lambda p: h * np.clip(1 - np.hypot((np.abs(p[:, 0]) - cx) / rx, (p[:, 1] - cy) / ry), 0, 1)


def _ridge(h, kind, w=0.05):
    def f(p):
        c = coords(p, np.ones(len(p)) if kind == 'a' else np.zeros(len(p)), np.zeros(len(p)))
        x, y, z, s, aa, ls, la, *_ = frames(c)
        return h * np.clip(1 - np.abs(aa if kind == 'a' else la) / w, 0, 1)
    return f


RELIEF = {'chest': _dome(0.008, 0.08, 1.40, 0.11, 0.11), 'mantle': _dome(0.010, 0.09, 1.42, 0.08, 0.11),
                    'bracer': _ridge(0.005, 'a'), 'shin': _ridge(0.007, 'l'), 'knee': _ridge(0.008, 'l'), 'pauldron': _ridge(0.003, 'a', 0.08)}
