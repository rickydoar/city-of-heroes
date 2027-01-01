"""Heroic physique warp applied to finished geometry and joints: broader shoulders and chest,
narrower waist, heavier limbs. The suit is designed in the original body space."""
import numpy as np
from scipy.interpolate import PchipInterpolator
from body import BI, HEADS, order
from suit import sh, el, wr, kn, hip, knee, ank, L1, L2, T1, T2, ss, nz

DROP = 0.018  # shorter, thicker-set neck
SHOULDER = 0.022  # outward shift of each shoulder joint
ARM_B = np.array([n.startswith(('upperarm', 'lowerarm', 'hand', 'index', 'middle', 'ring', 'pinky', 'thumb')) for n in order])
LEG_B = np.array([n.startswith(('thigh', 'calf', 'foot', 'ball')) for n in order])

_ys = [0.80, 0.92, 1.02, 1.12, 1.20, 1.30, 1.40, 1.48, 1.55, 1.60, 1.66, 2.0]
_sx = PchipInterpolator(_ys, [1.0, 0.99, 0.97, 0.93, 0.97, 1.10, 1.12, 1.11, 1.10, 1.06, 1.0, 1.0])
_szf = PchipInterpolator(_ys, [1.0, 1.0, 0.97, 0.93, 0.96, 1.06, 1.12, 1.10, 1.06, 1.03, 1.0, 1.0])
_szb = PchipInterpolator(_ys, [1.0, 1.0, 0.98, 0.95, 0.98, 1.06, 1.12, 1.12, 1.10, 1.06, 1.0, 1.0])


def _along(q, pts):
    best = np.full(len(q), 1e9); c = np.zeros_like(q); s = np.zeros(len(q)); acc = 0
    for i in range(len(pts) - 1):
        a, b = pts[i], pts[i + 1]; d = b - a; L = np.linalg.norm(d); d = d / L
        t = (q - a) @ d
        tc = np.clip(t, -0.2 if i == 0 else 0, 9 if i == len(pts) - 2 else L)
        cc = a + tc[:, None] * d; dist = np.linalg.norm(q - cc, axis=1); m = dist < best
        best[m] = dist[m]; c[m] = cc[m]; s[m] = acc + tc[m]; acc += L
    return c, s


def _g(x, c, w): return np.exp(-((x - c) / w) ** 2)


def torso(q):
    x, y, z = q.T; yc = np.clip(y, _ys[0], _ys[-1])
    o = q.copy()
    o[:, 0] = x * _sx(yc)
    dz = z - 0.03
    o[:, 2] = 0.03 + dz * np.where(dz > 0, _szf(yc), _szb(yc))
    # pectorals, lats and trapezius mass
    o[:, 2] += 0.014 * _g(x, 0.09, 0.06) * _g(y, 1.39, 0.055) * ss(0.05, 0.12, z)
    o[:, 2] -= 0.010 * _g(x, 0.10, 0.06) * _g(y, 1.40, 0.08) * ss(0.0, -0.07, z)
    o[:, 0] += 0.012 * _g(y, 1.33, 0.07) * ss(0.08, 0.17, x)
    trap = _g(x, 0.11, 0.06) * _g(y, 1.56, 0.05) * (1 - ss(0.06, 0.12, z))
    o[:, 1] += 0.022 * trap; o[:, 0] += 0.010 * trap
    # thicker neck
    nk = _g(y, 1.60, 0.04) * ss(0.11, 0.07, x)
    o[:, 0] += 0.12 * x * nk; o[:, 2] += 0.08 * (z - 0.035) * nk
    return o


def arm(q):
    c, s = _along(q, [sh, el, wr, wr + (kn - wr) * 2])
    r = q - c
    k = 1 + 0.12 * _g(s, 0.04, 0.08) + 0.20 * _g(s, 0.15, 0.08) + 0.08 * _g(s, L1, 0.05) + 0.20 * _g(s, L1 + 0.07, 0.08) + 0.08 * _g(s, L1 + L2, 0.06)
    k = k + 0.06 * ss(L1 + L2, L1 + L2 + 0.05, s)
    o = c + r * k[:, None]
    o[:, 0] += SHOULDER
    return o


def leg(q):
    c, s = _along(q, [hip, knee, ank])
    r = q - c
    k = 1 + 0.13 * _g(s, 0.16, 0.13) + 0.06 * _g(s, T1, 0.06) + 0.20 * _g(s, T1 + 0.15, 0.09) + 0.10 * _g(s, T1 + 0.36, 0.08)
    k = 1 + (k - 1) * ss(T1 + T2 + 0.02, T1 + T2 - 0.06, s)
    o = c + r * k[:, None]
    o[:, 0] = np.maximum(o[:, 0], np.minimum(q[:, 0], 0.006))
    return o


def warp(p, W):
    sg = np.where(p[:, 0] < 0, -1.0, 1.0)
    q = p.copy(); q[:, 0] = np.abs(q[:, 0])
    a = W[:, ARM_B].sum(1); l = W[:, LEG_B].sum(1)
    l = np.maximum(l, ss(0.86, 0.78, q[:, 1]) * (1 - a))
    a = np.clip(a, 0, 1); l = np.clip(l, 0, 1 - a)
    o = torso(q) * (1 - a - l)[:, None] + arm(q) * a[:, None] + leg(q) * l[:, None]
    o[:, 1] -= DROP * ss(1.55, 1.66, q[:, 1]) * (1 - a)
    o[:, 0] *= sg
    return o


def warp_n(p, n, W, e=0.004):
    J = np.stack([(warp(p + d, W) - warp(p - d, W)) / (2 * e) for d in np.eye(3) * e], -1)
    return nz(np.linalg.solve(np.swapaxes(J, 1, 2), n[..., None])[..., 0])


def warp_joints(H):
    H = H.copy()
    H[ARM_B, 0] += np.sign(H[ARM_B, 0]) * SHOULDER
    H[:, 1] -= np.where(ARM_B, 0, DROP * ss(1.55, 1.66, H[:, 1]))
    return H
