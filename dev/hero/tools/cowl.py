"""Full-face tactical mask: fitted fabric hood with hard composite faceplate, visor and respirator."""
import numpy as np
from scipy import ndimage
from body import *
from meshtool import *
from suit import *
from hull import grid_mesh, radial_profile, wrap_filter

HC = np.array([0, EYE[1] - 0.01, 0.055])
ey, ez = EYE[1], EYE[2]


def sph(p):
    r = p - HC; rad = np.linalg.norm(r, axis=-1); d = r / rad[..., None]
    return np.arctan2(d[..., 0], d[..., 2]), np.arcsin(np.clip(d[..., 1], -1, 1)), rad


def hframe(p):
    """x, y relative to eye height (front projection), a = arc length around head, e = elevation arc."""
    th, ph, _ = sph(p)
    return np.abs(p[:, 0]), p[:, 1] - ey, p[:, 2], np.abs(th) * 0.1, ph * 0.1


def hood_grid(nt=128, nph=88):
    c = P[BQ].mean(1)
    sel = (c[:, 1] > 1.50) & (np.hypot(c[:, 0], c[:, 2] - 0.03) < np.where(c[:, 1] > 1.6, 0.2, 0.085))
    pts = sample_surface(P, tri(BQ[sel]), 250000)
    th, ph, rad = sph(pts)
    p0, p1 = -1.2, np.pi / 2
    Rm = radial_profile(th, ph, rad, nt, nph, p0, p1)
    T = (np.arange(nt) + 0.5) / nt * 2 * np.pi - np.pi
    Ph = p0 + (np.arange(nph) + 0.5) / nph * (p1 - p0)
    TT, PP = np.meshgrid(T, Ph)
    earz = (np.abs(np.abs(TT) - 1.62) < 0.36) & (PP > -0.6) & (PP < 0.3)
    idx = ndimage.distance_transform_edt(earz, return_distances=False, return_indices=True)
    Re = Rm[idx[0], idx[1]]
    sym = lambda R: 0.5 * (R + R[:, ::-1])
    gf = lambda R, s: wrap_filter(R, ndimage.gaussian_filter, sigma=s, mode='nearest')
    mf = lambda R, s: wrap_filter(R, ndimage.maximum_filter, size=s)
    # closing fills sockets and the dips beside the nose
    closed = gf(wrap_filter(mf(Re, (9, 11)), ndimage.minimum_filter, size=(7, 9)), (2.5, 3))
    tight = gf(Re, (2.0, 2.5))
    low = ss(-0.55, -0.8, PP)
    closed = closed * (1 - low) + tight * low
    soft = gf(closed, (5, 7))
    face = ss(1.0, 0.4, np.abs(TT)) * ss(0.4, 0.15, PP) * ss(-0.7, -0.5, PP)
    R = sym(closed * (1 - 0.6 * face) + np.clip(soft, closed - 0.006, closed + 0.004) * 0.6 * face) + 0.005
    # sculpted muzzle: a gentle central keel instead of a nose
    R += 0.002 * np.exp(-(TT / 0.3) ** 2) * np.exp(-((PP + 0.5) / 0.2) ** 2)
    R += 0.003 * np.exp(-((PP - 0.36) / 0.07) ** 2) * ss(1.2, 0.6, np.abs(TT))
    R = sym(gf(R, (1.5, 1.5)))
    pole = ss(1.25, 1.55, PP); R = R * (1 - pole) + R[-3:].mean() * pole
    D = np.stack([np.sin(TT) * np.cos(PP), np.sin(PP), np.cos(TT) * np.cos(PP)], -1)
    G = HC + D * R[..., None]
    G[-1] = [0, G[-1, :, 1].mean(), HC[2]]
    # tuck the lower rim into the collar along a clean line
    cut = neck_cut(G.reshape(-1, 3)).reshape(G.shape[:2]) - 0.0
    tuck = ss(0.03, -0.03, cut)
    axis = np.stack([np.zeros_like(cut), G[..., 1], np.full_like(cut, 0.035)], -1)
    G = G + (axis - G) * (0.25 * tuck)[..., None] * [1, 0, 1]
    G[..., 1] = np.maximum(G[..., 1], G[..., 1] - cut - 0.04)
    return G


def mask_plates(p):
    x, y, z, a, e = hframe(p)
    fr = 0.07 - z
    D = {}
    # full faceplate from hairline to chin, with a separate brow and cheek layers
    D['face'] = np.maximum(poly(a, e, [(-0.02, -0.10), (0.025, -0.098), (0.06, -0.082), (0.10, -0.054), (0.13, -0.022), (0.132, 0.035), (0.10, 0.062), (0.05, 0.078), (-0.02, 0.084)], 0.004), fr - 0.04)
    D['brow'] = np.maximum(poly(a, e, [(-0.02, 0.036), (0.02, 0.026), (0.06, 0.034), (0.118, 0.036), (0.098, 0.056), (0.05, 0.07), (0.012, 0.074), (-0.02, 0.066)], 0.003), fr - 0.03)
    D['visor'] = np.maximum(poly(a, e, [(0.014, 0.008), (0.03, 0.004), (0.058, 0.009), (0.092, 0.025), (0.066, 0.027), (0.036, 0.023), (0.018, 0.017)], 0.0015), fr - 0.03)
    D['cheek'] = np.maximum(poly(a, e, [(0.036, -0.006), (0.066, 0.0), (0.108, 0.02), (0.124, 0.012), (0.124, -0.018), (0.098, -0.046), (0.062, -0.07), (0.048, -0.05)], 0.003), fr - 0.04)
    D['chin'] = np.maximum(poly(a, e, [(-0.02, -0.094), (0.024, -0.092), (0.044, -0.08), (0.04, -0.05), (0.026, -0.012), (0.008, 0.004), (-0.02, 0.03)], 0.003), fr)
    D['crown'] = np.maximum(x - (0.02 + 0.012 * ss(0.0, 0.1, y)), np.where(z > HC[2], 0.092 - e, -0.06 - e))
    D['occ'] = poly(a, e, [(0.19, -0.01), (0.205, 0.045), (0.25, 0.065), (0.28, 0.06), (0.28, -0.04), (0.23, -0.045)], 0.005)
    D['ear'] = np.hypot(a - 0.158, e + 0.002) - 0.021
    return D


MASK_STYLE = {'occ': (0.006, 'shell', 0.006), 'crown': (0.006, 'shell', 0.006),
              'face': (0.006, 'pad', 0.006), 'visor': (0.008, 'glass', 0.003), 'ear': (0.010, 'shell', 0.006),
              'cheek': (0.011, 'shell', 0.006), 'chin': (0.010, 'shell', 0.006), 'brow': (0.012, 'shell2', 0.006)}


def _keel(w, h):
    def f(p):
        x, y, z, a, e = hframe(p); return h * np.clip(1 - a / w, 0, 1)
    return f


def _cheek(p):
    x, y, z, a, e = hframe(p)
    return 0.005 * np.clip(1 - np.abs(e - (-0.03 + 0.45 * (a - 0.07))) / 0.025, 0, 1)


MASK_RELIEF = {'chin': _keel(0.04, 0.004), 'brow': _keel(0.06, 0.004), 'cheek': _cheek, 'crown': _keel(0.03, 0.003)}


def mask_surface(p, n):
    x, y, z, a, e = hframe(p)
    S = Surf(p, n, 'base', 0.0005)
    nk = -0.07 - 0.045 * ss(0.14, 0.04, a)
    S.put(e - nk, 'knit')
    S.h += 0.0004 * np.sin(e * 2 * np.pi / 0.007) * (e < nk)
    S.h += 0.0014 * folds(e, a, p, ss(nk, nk - 0.03, e))
    S.seam(e - nk, a)
    S.seam(np.where((e > nk) & (a > 0.14), e - 0.3 * (a - 0.16) + 0.06, 1), a)
    S.seam(np.where(e > 0.06, x - 0.05, 1), z)
    D = mask_plates(p)
    names = sorted(MASK_STYLE, key=lambda k: MASK_STYLE[k][0])
    top = np.full(len(p), -1); edge = np.ones(len(p)); contact = np.zeros(len(p))
    for i, k in enumerate(names):
        hh, mat, _ = MASK_STYLE[k]; d = D[k]; ins = d < 0
        contact = np.where(ins, 0, np.maximum(contact, ss(0.012, 0, d) * (d > 0)))
        S.g[ins] = 0; S.h[ins] = 0; S.cav[ins] = 0
        S.put(d, mat); top[ins] = i; edge[ins] = d[ins]
    on = lambda k: (top == names.index(k)).astype(float)
    M_ = lambda k, d: np.where(top == names.index(k), d, 1.0)
    m = on('brow'); d = D['brow']
    S.groove(d + 0.005, 0.0009, 0.001, m)
    S.groove(seg(a, e, (0.035, 0.036), (0.05, 0.068)), 0.001, 0.001, m)
    S.put(M_('brow', (a / 0.012 + np.abs(e - 0.05) / 0.016 - 1) * 0.01), 'metal', 0.001, 0.004)
    m = on('visor')
    lens = D['visor'] + 0.0035
    S.fill_lit(lens, 0, m)
    S.g[:, 0] *= (0.12 + 0.5 * ss(0.0, -0.005, lens))
    m = on('cheek'); d = D['cheek']
    S.groove(d + 0.005, 0.0009, 0.001, m)
    S.put(M_('cheek', np.maximum((e - (-0.03 + 0.45 * (a - 0.07))) * -1, d + 0.007)), 'shell2', 0.0004, 0.002, 0.9)
    for i in range(3): S.groove(seg(a, e, (0.07 + i * 0.008, -0.05 + i * 0.006), (0.074 + i * 0.008, -0.04 + i * 0.006)), 0.0013, 0.0015, m)
    S.rivet(np.where(m > 0, np.hypot(a - 0.112, e + 0.012), 1), 0.0025)
    m = on('chin'); d = D['chin']
    S.groove(d + 0.005, 0.0009, 0.001, m)
    for i in range(4):
        S.groove(seg(a, e, (0.006, -0.056 - i * 0.008), (0.024 - i * 0.002, -0.052 - i * 0.008)), 0.0016, 0.002, m)
    m = on('crown'); S.groove(D['crown'] + 0.006, 0.001, 0.001, m)
    S.groove(np.mod(z, 0.06) - 0.03, 0.001, 0.001, m * (D['crown'] < -0.006))
    S.lit(x, 0.0014, 2, m * (z < HC[2] + 0.03) * (D['crown'] < -0.01))
    m = on('occ'); S.groove(D['occ'] + 0.007, 0.001, 0.001, m)
    for i in range(3): S.groove(seg(a, e, (0.225, -0.025 + i * 0.012), (0.262, -0.025 + i * 0.012)), 0.0016, 0.0015, m)
    S.lit(seg(a, e, (0.222, 0.028), (0.262, 0.036)), 0.0012, 1, m)
    m = on('ear'); rr = np.hypot(a - 0.158, e + 0.002)
    S.put(M_('ear', rr - 0.013), 'rubber', -0.001, 0.002); S.put(M_('ear', np.abs(rr - 0.0165) - 0.0012), 'metal', 0.0005, 0.001)
    S.lit(rr - 0.008, 0.0011, 1, m)
    S.col *= (1 - 0.35 * contact)[:, None]
    edge = np.where(top == names.index('visor'), -1, edge)
    return S.finish(edge, None, 1 - 0.5 * contact)
