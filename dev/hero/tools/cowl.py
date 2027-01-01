"""Sleek full cowl: a sculpted head form with a defined jaw, sharp angular lenses and a swept brow shell."""
import numpy as np
from scipy import ndimage
from body import *
from meshtool import *
from suit import *
from hull import grid_mesh

ey, ez = EYE[1], EYE[2]
HC = np.array([0, ey - 0.01, 0.06])


def _ell(p, c, r):
    q = (p - c) / r
    k0 = np.linalg.norm(q, axis=-1); k1 = np.linalg.norm(q / r, axis=-1)
    return k0 * (k0 - 1) / np.maximum(k1, 1e-6)


def _cap(p, a, b, ra, rb):
    a, b = np.array(a), np.array(b); d = b - a
    t = np.clip(((p - a) @ d) / (d @ d), 0, 1)
    return np.linalg.norm(p - a - t[..., None] * d, axis=-1) - (ra + (rb - ra) * t)


def head_sdf(p):
    q = p.copy(); q[..., 0] = np.abs(q[..., 0]); q[..., 1] -= ey
    x, y, z = q[..., 0], q[..., 1], q[..., 2]
    d = _ell(q, np.array([0, 0.026, 0.056]), np.array([0.077, 0.092, 0.102]))          # cranium
    d = smin(d, _ell(q, np.array([0, -0.028, 0.098]), np.array([0.066, 0.074, 0.062])), 0.03)  # face mass
    d = smin(d, _cap(q, (0.052, -0.058, 0.068), (0.018, -0.090, 0.132), 0.017, 0.014), 0.03)  # jaw line
    d = smin(d, _ell(q, np.array([0, -0.090, 0.136]), np.array([0.025, 0.016, 0.018])), 0.02)   # chin
    d = smin(d, _ell(q, np.array([0, -0.062, 0.138]), np.array([0.03, 0.02, 0.022])), 0.02)     # mouth
    d = smin(d, _cap(q, (0.03, -0.022, 0.140), (0.060, -0.012, 0.10), 0.013, 0.012), 0.02)     # cheekbone
    d = smin(d, _cap(q, (0.0, 0.016, 0.151), (0.05, 0.026, 0.128), 0.011, 0.010), 0.018)       # brow
    d = smin(d, _cap(q, (0.0, 0.004, 0.152), (0.0, -0.034, 0.166), 0.008, 0.010), 0.022)       # nose bridge
    d = smax(d, -_ell(q, np.array([0.034, -0.002, 0.166]), np.array([0.022, 0.012, 0.015])), 0.015)  # eye socket
    d = smax(d, -_ell(q, np.array([0.066, -0.055, 0.125]), np.array([0.012, 0.02, 0.02])), 0.02)
    # neck, slightly inside the body's own neck at its base
    nq = q - [0, 0, 0.035]
    neck = np.hypot(nq[..., 0], nq[..., 2] * 0.98) - 0.058
    neck = np.maximum(neck, y - 0.0)
    neck = smin(neck, _cap(q, (0.046, -0.05, 0.04), (0.018, -0.15, 0.085), 0.013, 0.011), 0.02)
    neck = smin(neck, _cap(q, (0.0, -0.085, 0.115), (0.0, -0.13, 0.07), 0.02, 0.025), 0.03)
    return smin(d, neck, 0.03)


def sph(p):
    r = p - HC; rad = np.linalg.norm(r, axis=-1); d = r / rad[..., None]
    return np.arctan2(d[..., 0], d[..., 2]), np.arcsin(np.clip(d[..., 1], -1, 1)), rad


def hframe(p):
    """x, y relative to eye height (front projection), a = arc length around head, e = elevation arc."""
    th, ph, _ = sph(p)
    return np.abs(p[:, 0]), p[:, 1] - ey, p[:, 2], np.abs(th) * 0.1, ph * 0.1


def hood_grid(nt=128, nph=96):
    T = (np.arange(nt) + 0.5) / nt * 2 * np.pi - np.pi
    Ph = np.linspace(-1.4, np.pi / 2 - 0.01, nph)
    TT, PP = np.meshgrid(T, Ph)
    D = np.stack([np.sin(TT) * np.cos(PP), np.sin(PP), np.cos(TT) * np.cos(PP)], -1).reshape(-1, 3)
    t = np.full(len(D), 0.03)
    for _ in range(160):
        d = head_sdf(HC + D * t[:, None])
        t = np.minimum(t + np.clip(-d, -0.01, 0.01) * 0.7, 0.26)
    G = (HC + D * t[:, None]).reshape(nph, nt, 3)
    G[-1] = [0, G[-1, :, 1].mean(), HC[2]]
    # tuck the lower rim into the collar
    cut = neck_cut(G.reshape(-1, 3)).reshape(G.shape[:2])
    tuck = ss(0.02, -0.03, cut)
    axis = np.stack([np.zeros_like(cut), G[..., 1], np.full_like(cut, 0.035)], -1)
    G = G + (axis - G) * (0.18 * tuck)[..., None] * [1, 0, 1]
    G[..., 1] = np.maximum(G[..., 1], G[..., 1] - cut - 0.05)
    return G


def eye_d(x, y):
    # sharp, upswept lens in front projection
    return poly(x, y, [(0.010, -0.008), (0.030, -0.014), (0.046, -0.010), (0.068, 0.014), (0.042, 0.007), (0.024, 0.002)], 0.0)


def mask_plates(p):
    x, y, z, a, e = hframe(p)
    fr = 0.09 - z
    D = {}
    # crown shell: sweeps from the brow back over the skull to the nape
    low = np.interp(a, [0, 0.08, 0.14, 0.32], [0.010, 0.034, 0.012, -0.06])
    D['shell'] = low - e
    # swept temple blade
    D['blade'] = poly(a, e, [(0.085, 0.012), (0.12, 0.0), (0.20, 0.03), (0.235, 0.055), (0.16, 0.045), (0.11, 0.035)], 0.002)
    D['rim'] = np.maximum(eye_d(x, y) - 0.005, fr)
    D['visor'] = np.maximum(eye_d(x, y), fr)
    return D


MASK_STYLE = {'shell': (0.003, 'shell2', 0.005), 'rim': (0.0035, 'rubber', 0.003), 'blade': (0.006, 'shell', 0.004), 'visor': (0.005, 'lens', 0.002)}


def _keel(p):
    x, y, z, a, e = hframe(p); return 0.004 * np.clip(1 - x / 0.03, 0, 1)


def _blade(p):
    x, y, z, a, e = hframe(p); return 0.004 * ss(0.1, 0.22, a)


MASK_RELIEF = {'shell': _keel, 'blade': _blade}


def mask_surface(p, n):
    x, y, z, a, e = hframe(p)
    S = Surf(p, n, 'base', 0.0005)
    S.col *= 1.25
    # crimson cheek sweep continuing the shell
    S.put(np.maximum(np.interp(a, [0.05, 0.1, 0.2, 0.32], [0.0, -0.03, -0.06, -0.08]) - e, 0.06 - a), 'cowl', 0.0005)
    # jaw panel and seams following the anatomy
    jaw = np.interp(a, [0, 0.05, 0.1, 0.16, 0.32], [-0.092, -0.088, -0.08, -0.07, -0.075])
    S.put(e - jaw, 'flex', -0.0005)
    S.seam(e - jaw, a)
    S.h += 0.0006 * folds(e, a, p, ss(jaw, jaw - 0.04, e) * 0.7)
    S.seam(np.where(e < jaw, np.abs(a - (0.10 - 0.6 * (e - jaw))), 1), e)
    S.seam(np.where((e > jaw) & (a > 0.05), seg(a, e, (0.07, -0.03), (0.13, -0.07)), 1), a + e, stitch=False)
    S.h -= 0.0008 * np.exp(-((y + 0.064) / 0.0025) ** 2) * ss(0.025, 0.01, x) * (z > 0.1)
    D = mask_plates(p)
    names = sorted(MASK_STYLE, key=lambda k: MASK_STYLE[k][0])
    top = np.full(len(p), -1); edge = np.ones(len(p)); contact = np.zeros(len(p))
    for i, k in enumerate(names):
        hh, mat, _ = MASK_STYLE[k]; d = D[k]; ins = d < 0
        contact = np.where(ins, 0, np.maximum(contact, ss(0.01, 0, d) * (d > 0)))
        S.g[ins] = 0; S.h[ins] = 0; S.cav[ins] = 0
        S.put(d, mat); top[ins] = i; edge[ins] = d[ins]
    on = lambda k: (top == names.index(k)).astype(float)
    M_ = lambda k, d: np.where(top == names.index(k), d, 1.0)
    m = on('shell'); d = D['shell']
    S.groove(d + 0.006, 0.0009, 0.001, m)
    # dark centre stripe with a brass edge running front to back
    w = 0.008 + 0.014 * ss(0.12, -0.04, z)
    S.put(M_('shell', np.maximum(x - w, d + 0.008)), 'shell', 0.0008, 0.002)
    S.put(M_('shell', np.maximum(np.abs(x - w - 0.004) - 0.002, d + 0.008)), 'trim', 0.0008, 0.0015)
    S.groove(np.abs(a - 0.27) - 0.0 + 0.3 * (e - 0.0), 0.001, 0.001, m * (d < -0.008) * (e < 0.08))
    S.lit(x, 0.0016, 1, m * (z < 0.06) * (d < -0.012))
    m = on('blade'); S.groove(D['blade'] + 0.004, 0.0008, 0.0008, m)
    S.lit(seg(a, e, (0.13, 0.018), (0.20, 0.04)), 0.0013, 1, m)
    m = on('visor')
    lens = D['visor'] + 0.0012
    S.fill_lit(lens, 0, m)
    S.g[:, 0] *= (0.15 + 0.3 * ss(0.0, -0.006, lens))
    S.col *= (1 - 0.35 * contact)[:, None]
    edge = np.where(top == names.index('visor'), -1, edge)
    lensc = S.col.copy(); lr = S.r.copy()
    out = list(S.finish(edge, None, 1 - 0.5 * contact))
    lm = (m > 0) & (lens < 0)
    out[0][lm] = lensc[lm]; out[1][lm] = lr[lm]; out[2][lm] = 0.3
    return tuple(out)
