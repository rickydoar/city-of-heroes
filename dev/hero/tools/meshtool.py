"""Small numpy mesh toolkit: subdivision, smoothing, rasterizing into UV space."""
import numpy as np
import scipy.sparse as sp
import scipy.sparse.csgraph
from numba import njit
from scipy import ndimage
from scipy.spatial import cKDTree
from PIL import Image


def tri(faces):
    faces = np.asarray(faces)
    if faces.shape[1] == 3: return faces
    a = faces[:, [0, 1, 2]]; b = faces[:, [0, 2, 3]]
    return np.concatenate([a, b[faces[:, 2] != faces[:, 3]]])


def normals(v, t):
    n = np.zeros_like(v)
    fn = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]])
    for i in range(3): np.add.at(n, t[:, i], fn)
    return n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-12)


def edges(q):
    e = np.concatenate([q[:, [i, (i + 1) % q.shape[1]]] for i in range(q.shape[1])])
    e = e[e[:, 0] != e[:, 1]]
    return np.unique(np.sort(e, 1), axis=0)


def adjacency(n, q):
    e = edges(q)
    A = sp.coo_matrix((np.ones(len(e) * 2), (np.r_[e[:, 0], e[:, 1]], np.r_[e[:, 1], e[:, 0]])), (n, n)).tocsr()
    d = np.asarray(A.sum(1)).ravel()
    return sp.diags(1 / np.maximum(d, 1)) @ A


def smooth(v, M, it, mask=None, lam=0.5, taubin=False):
    v = v.copy()
    m = 1.0 if mask is None else np.asarray(mask, float)[:, None]
    for _ in range(it):
        v += lam * m * (M @ v - v)
        if taubin: v -= (lam + 0.03) * m * (M @ v - v)
    return v


def compact(v_list, q):
    used, inv = np.unique(q, return_inverse=True)
    return [a[used] for a in v_list], inv.reshape(q.shape), used


def subdivide(attrs, q, smooth_keys=('pos',)):
    """Catmull-Clark on quads. attrs: dict of per-vertex arrays. Returns (attrs, quads)."""
    n = len(attrs['pos']); nf = len(q)
    E = np.stack([q, np.roll(q, -1, 1)], -1).reshape(-1, 2)
    Es = np.sort(E, 1)
    ue, inv, cnt = np.unique(Es, axis=0, return_inverse=True, return_counts=True)
    inv = inv.ravel(); ne = len(ue)
    fe = inv.reshape(nf, 4)
    fid = np.repeat(np.arange(nf), 4)
    bnd = cnt == 1
    bv = np.zeros(n, bool); bv[ue[bnd].ravel()] = True
    def avg(idx, val, m):
        out = np.zeros((m,) + val.shape[1:]); c = np.zeros(m)
        np.add.at(out, idx, val); np.add.at(c, idx, 1)
        return out / np.maximum(c, 1).reshape((-1,) + (1,) * (val.ndim - 1)), c
    out = {}
    for k, a in attrs.items():
        fp = a[q].mean(1)
        mid = a[ue].mean(1)
        if k in smooth_keys:
            ef, _ = avg(inv, fp[fid], ne)
            ep = (mid + ef) / 2; ep[bnd] = mid[bnd]
            F, _ = avg(q.ravel(), np.repeat(fp, 4, 0), n)
            R, c = avg(ue.ravel(), np.repeat(mid, 2, 0), n)
            c = np.maximum(c, 1)[:, None]
            vp = (F + 2 * R + (c - 3) * a) / c
            B, _ = avg(ue[bnd].ravel(), np.repeat(mid[bnd], 2, 0), n)
            vp[bv] = 0.5 * a[bv] + 0.5 * B[bv]
        else:
            ep, vp = mid, a
        out[k] = np.concatenate([vp, ep, fp + 0])
    nq = []
    for i in range(4):
        nq.append(np.stack([q[:, i], n + fe[:, i], n + ne + np.arange(nf), n + fe[:, (i - 1) % 4]], 1))
    return out, np.concatenate(nq)


def split_uv(q, quv):
    """Return (vidx, uvidx, faces) with unique (v,uv) pairs."""
    key = q.astype(np.int64) * 1000000 + quv
    u, inv = np.unique(key, return_inverse=True)
    return (u // 1000000).astype(int), (u % 1000000).astype(int), inv.reshape(q.shape)


@njit(cache=True)
def _raster(uv, t, attr, out, mask):
    H, W = mask.shape
    C = attr.shape[1]
    for f in range(t.shape[0]):
        i0, i1, i2 = t[f, 0], t[f, 1], t[f, 2]
        x0, y0 = uv[i0, 0] * W, (1 - uv[i0, 1]) * H
        x1, y1 = uv[i1, 0] * W, (1 - uv[i1, 1]) * H
        x2, y2 = uv[i2, 0] * W, (1 - uv[i2, 1]) * H
        den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
        if abs(den) < 1e-9: continue
        for y in range(max(0, int(min(y0, y1, y2)) - 1), min(H, int(max(y0, y1, y2)) + 2)):
            for x in range(max(0, int(min(x0, x1, x2)) - 1), min(W, int(max(x0, x1, x2)) + 2)):
                px, py = x + 0.5, y + 0.5
                a = ((y1 - y2) * (px - x2) + (x2 - x1) * (py - y2)) / den
                b = ((y2 - y0) * (px - x2) + (x0 - x2) * (py - y2)) / den
                c = 1 - a - b
                if a < -0.02 or b < -0.02 or c < -0.02: continue
                mask[y, x] = True
                for k in range(C): out[y, x, k] = a * attr[i0, k] + b * attr[i1, k] + c * attr[i2, k]


def raster(uv, t, attr, S):
    out = np.zeros((S, S, attr.shape[1]), np.float32); mask = np.zeros((S, S), np.bool_)
    _raster(uv.astype(np.float64), t.astype(np.int64), attr.astype(np.float32), out, mask)
    return out, mask


def dilate(img, mask):
    idx = ndimage.distance_transform_edt(~mask, return_distances=False, return_indices=True)
    return img[idx[0], idx[1]]


def vertex_ao(v, n, occ, rays=48, dist=0.25, seed=1):
    """Cheap point-cloud ambient occlusion."""
    rng = np.random.default_rng(seed)
    d = rng.normal(size=(rays, 3)); d /= np.linalg.norm(d, axis=1, keepdims=True)
    tree = cKDTree(occ)
    hit = np.zeros(len(v)); tot = np.zeros(len(v))
    steps = np.geomspace(0.012, dist, 9)
    for r in d:
        c = n @ r
        w = np.maximum(c, 0)
        o = np.zeros(len(v))
        for s in steps:
            dd, _ = tree.query(v + n * 0.004 + r * s, distance_upper_bound=0.006 + s * 0.12)
            o = np.maximum(o, np.where(np.isfinite(dd), 1 - 0.6 * s / dist, 0))
        hit += o * w; tot += w
    return 1 - hit / np.maximum(tot, 1e-6)


def sample_surface(v, t, count, seed=0):
    rng = np.random.default_rng(seed)
    a, b, c = v[t[:, 0]], v[t[:, 1]], v[t[:, 2]]
    ar = np.linalg.norm(np.cross(b - a, c - a), axis=1)
    i = rng.choice(len(t), count, p=ar / ar.sum())
    r1, r2 = rng.random(count)[:, None], rng.random(count)[:, None]
    s = np.sqrt(r1)
    return a[i] * (1 - s) + b[i] * s * (1 - r2) + c[i] * s * r2


@njit(cache=True)
def _zbuf(sv, t, col, img, zb):
    H, W = zb.shape
    for f in range(t.shape[0]):
        i0, i1, i2 = t[f, 0], t[f, 1], t[f, 2]
        x0, y0, z0 = sv[i0]; x1, y1, z1 = sv[i1]; x2, y2, z2 = sv[i2]
        den = (y1 - y2) * (x0 - x2) + (x2 - x1) * (y0 - y2)
        if abs(den) < 1e-9: continue
        for y in range(max(0, int(min(y0, y1, y2))), min(H, int(max(y0, y1, y2)) + 1)):
            for x in range(max(0, int(min(x0, x1, x2))), min(W, int(max(x0, x1, x2)) + 1)):
                px, py = x + 0.5, y + 0.5
                a = ((y1 - y2) * (px - x2) + (x2 - x1) * (py - y2)) / den
                b = ((y2 - y0) * (px - x2) + (x0 - x2) * (py - y2)) / den
                c = 1 - a - b
                if a < 0 or b < 0 or c < 0: continue
                z = a * z0 + b * z1 + c * z2
                if z > zb[y, x]:
                    zb[y, x] = z
                    for k in range(3): img[y, x, k] = a * col[i0, k] + b * col[i1, k] + c * col[i2, k]


def preview(meshes, path, views=(0, 40, 90, 180), H=900, center=(0, 0.93, 0), span=2.0, aspect=0.7):
    W = int(H * aspect)
    sheet = np.zeros((H, W * len(views), 3))
    L = np.array([0.5, 0.6, 0.65]); L /= np.linalg.norm(L)
    for i, a in enumerate(views):
        a = np.radians(a); R = np.array([[np.cos(a), 0, np.sin(a)], [0, 1, 0], [-np.sin(a), 0, np.cos(a)]])
        img = np.full((H, W, 3), 0.18); zb = np.full((H, W), -1e9)
        for v, t, c in meshes:
            n = normals(v, t) @ R.T
            p = (v - center) @ R.T
            sv = np.stack([p[:, 0] / span * H + W / 2, H / 2 - p[:, 1] / span * H, p[:, 2]], 1)
            sh = 0.25 + 0.8 * np.maximum(n @ L, 0) + 0.3 * np.maximum(n @ L * 0 + (n[:, 2] * 0.7 + n[:, 0] * 0.3 + n[:, 1] * 0.6), 0) ** 20
            c = np.broadcast_to(np.asarray(c, float), v.shape)
            _zbuf(sv, t.astype(np.int64), c * sh[:, None], img, zb)
        sheet[:, i * W:(i + 1) * W] = img
    Image.fromarray((np.clip(sheet, 0, 1) * 255).astype(np.uint8)).save(path)


def repack(quv, uvs, margin=0.006):
    """Shelf-pack UV islands into [0,1]^2 to reclaim unused space. Returns new uvs."""
    n = len(uvs)
    e = edges(quv)
    g = sp.coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), (n, n))
    _, lab = sp.csgraph.connected_components(g, directed=False)
    isl = []
    for l in np.unique(lab[quv.ravel()]):
        i = np.where(lab == l)[0]; lo, hi = uvs[i].min(0), uvs[i].max(0)
        isl.append((i, lo, hi - lo))
    isl.sort(key=lambda t: -t[2][1])
    def pack(sc):
        x = y = rowh = 0; out = np.zeros_like(uvs)
        for i, lo, sz in isl:
            w, h = sz * sc + margin
            if x + w > 1: x = 0; y += rowh; rowh = 0
            if y + h > 1 or w > 1: return None
            out[i] = (uvs[i] - lo) * sc + [x + margin / 2, y + margin / 2]
            x += w; rowh = max(rowh, h)
        return out
    lo, hi = 0.5, 3.0
    for _ in range(20):
        mid = (lo + hi) / 2
        if pack(mid) is None: hi = mid
        else: lo = mid
    return pack(lo), lo


def normal_from_height(h, pos, mask, strength=1.0):
    """Tangent-space normal map (OpenGL, +Y up in UV) from a height field in meters."""
    def grad(a):
        gx = np.zeros_like(a); gy = np.zeros_like(a)
        gx[:, 1:-1] = (a[:, 2:] - a[:, :-2]) / 2; gy[1:-1] = (a[:-2] - a[2:]) / 2  # gy: +v direction
        return gx, gy
    px, py = grad(pos)
    sx = np.linalg.norm(px, axis=-1); sy = np.linalg.norm(py, axis=-1)
    med = np.median(sx[mask])
    sx = np.where((sx > med * 0.2) & (sx < med * 5), sx, med); sy = np.where((sy > med * 0.2) & (sy < med * 5), sy, med)
    gx, gy = grad(h)
    inner = ndimage.binary_erosion(mask, iterations=2)
    gx = np.where(inner, gx / sx, 0) * strength; gy = np.where(inner, gy / sy, 0) * strength
    n = np.stack([-gx, -gy, np.ones_like(h)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return n * 0.5 + 0.5


def loop_subdiv(v, t, attrs, cuv):
    """One level of Loop-style subdivision on a triangle mesh with per-corner uvs.
    Returns v, t, attrs, cuv."""
    n = len(v)
    E = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]); O = np.concatenate([t[:, 2], t[:, 0], t[:, 1]])
    ue, inv, cnt = np.unique(np.sort(E, 1), axis=0, return_inverse=True, return_counts=True); inv = inv.ravel()
    ne = len(ue); bnd = cnt != 2
    opp = np.zeros((ne, 3)); np.add.at(opp, inv, v[O])
    mid = v[ue].mean(1)
    ep = np.where(bnd[:, None], mid, 0.75 * mid + 0.125 * opp)
    A = sp.coo_matrix((np.ones(ne * 2), (np.r_[ue[:, 0], ue[:, 1]], np.r_[ue[:, 1], ue[:, 0]])), (n, n)).tocsr()
    k = np.asarray(A.sum(1)).ravel(); beta = np.where(k > 3, 3 / (8 * np.maximum(k, 1)), 3 / 16)
    vp = (1 - k * beta)[:, None] * v + beta[:, None] * (A @ v)
    bv = np.unique(ue[bnd]); vp[bv] = v[bv]
    # soften the shrink a little
    vp = 0.5 * vp + 0.5 * v; ep = 0.5 * ep + 0.5 * mid
    out = [np.concatenate([a, a[ue].mean(1)]) for a in attrs]
    m = n + inv.reshape(3, -1).T
    a, b, c = t.T; ab, bc, ca = m.T
    T2 = np.concatenate([np.c_[a, ab, ca], np.c_[ab, b, bc], np.c_[ca, bc, c], np.c_[ab, bc, ca]])
    ua, ub, uc = cuv[:, 0], cuv[:, 1], cuv[:, 2]; uab, ubc, uca = (ua + ub) / 2, (ub + uc) / 2, (uc + ua) / 2
    U2 = np.concatenate([np.stack(z, 1) for z in [(ua, uab, uca), (uab, ub, ubc), (uca, ubc, uc), (uab, ubc, uca)]])
    return np.concatenate([vp, ep]), T2, out, U2
