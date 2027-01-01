"""Grid surfaces for the cowl and boots."""
import numpy as np


def grid_mesh(G, wrap=True):
    """G: (rows, cols, 3). Returns verts, quads, uvs. Seam column duplicated when wrapping."""
    if wrap: G = np.concatenate([G, G[:, :1]], 1)
    R, C, _ = G.shape
    i, j = np.meshgrid(np.arange(R - 1), np.arange(C - 1), indexing='ij')
    a = (i * C + j).ravel()
    q = np.stack([a, a + 1, a + C + 1, a + C], 1)
    uv = np.stack(np.meshgrid(np.linspace(0, 1, C), np.linspace(0, 1, R)), -1).reshape(-1, 2)
    return G.reshape(-1, 3), q, uv
