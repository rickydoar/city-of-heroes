"""Parametric hull surfaces (helmet, boots) fitted around body points."""
import numpy as np
from scipy import ndimage


def grid_mesh(G, wrap=True):
    """G: (rows, cols, 3). Returns verts, quads, uvs. Seam column duplicated when wrapping."""
    if wrap: G = np.concatenate([G, G[:, :1]], 1)
    R, C, _ = G.shape
    i, j = np.meshgrid(np.arange(R - 1), np.arange(C - 1), indexing='ij')
    a = (i * C + j).ravel()
    q = np.stack([a, a + 1, a + C + 1, a + C], 1)
    uv = np.stack(np.meshgrid(np.linspace(0, 1, C), np.linspace(0, 1, R)), -1).reshape(-1, 2)
    return G.reshape(-1, 3), q, uv


def radial_profile(theta, h, r, nt, nh, h0, h1, fill=0.02):
    """Max radius per (h, theta) bin, holes filled."""
    ti = ((theta + np.pi) / (2 * np.pi) * nt).astype(int) % nt
    hi = np.clip(((h - h0) / (h1 - h0) * nh).astype(int), 0, nh - 1)
    ok = (h >= h0) & (h <= h1)
    R = np.zeros((nh, nt))
    np.maximum.at(R, (hi[ok], ti[ok]), r[ok])
    m = R > 0
    if not m.any(): return R + fill
    T = np.tile(R, 3); M = np.tile(m, 3)
    idx = ndimage.distance_transform_edt(~M, return_distances=False, return_indices=True)
    return T[idx[0], idx[1]][:, nt:2 * nt]


def wrap_filter(R, fn, **kw):
    nt = R.shape[1]
    T = np.concatenate([R, R, R], 1)
    return fn(T, **kw)[:, nt:2 * nt]
