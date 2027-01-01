"""Suit geometry: undersuit body, raised armor shells, boots and helmet."""
import numpy as np
from scipy.spatial import cKDTree
from scipy import ndimage
from hull import grid_mesh, radial_profile, wrap_filter
from body import *
from meshtool import *
from suit import *



def base_body():
    (v, W, arm, hand), q, used = compact([P, WTS, ARM, HAND], BQ)
    n = normals(v, tri(q))
    A = adjacency(len(v), q)
    x, y, z = np.abs(v[:, 0]), v[:, 1], v[:, 2]
    # smooth away anatomy the suit covers
    m = np.zeros(len(v))
    m = np.maximum(m, ss(0.09, 0.04, np.hypot(x, (y - 0.90) * 0.8)) * (z > -0.02))          # groin
    m = np.maximum(m, ss(0.05, 0.02, np.hypot(x - 0.11, y - 1.36)) * (z > 0.08))            # nipples
    m = np.maximum(m, ss(0.04, 0.015, np.hypot(x, y - 1.13)) * (z > 0.08))                  # navel
    m = np.maximum(m, ss(0.05, 0.02, x) * ss(0.84, 0.9, y) * ss(1.02, 0.96, y) * (z < 0))   # gluteal cleft
    v = smooth(v, A, 25, m, 0.6)
    v = smooth(v, A, 3, (hand < 0.5).astype(float) * (y < 1.6), 0.4, True)
    n = normals(v, tri(q))
    v = v + n * (0.0025 * (1 - 0.5 * hand))[:, None]
    return v, W, arm, hand, q, used


def shell(v, n, W, q, uvq, d):
    """Cut a raised plate out of a subdivided quad mesh along the d=0 isoline.
    uvq: per-corner uvs (nf,4,2)."""
    inside = d < 0
    keep = inside[q].any(1)
    if not keep.any(): return None
    fq, fu = q[keep], uvq[keep]
    (pv, pn, pw, pd), lq, used = compact([v, n, W, d], fq)
    out = pd > 0
    # pull outside vertices onto the boundary
    if out.any():
        e = edges(lq)
        acc = np.zeros_like(pv); cnt = np.zeros(len(pv))
        for a, b in [(e[:, 0], e[:, 1]), (e[:, 1], e[:, 0])]:
            m = out[a] & ~out[b]
            a, b = a[m], b[m]
            t = (pd[a] / (pd[a] - pd[b]))[:, None]
            np.add.at(acc, a, pv[a] + (pv[b] - pv[a]) * t); np.add.at(cnt, a, 1)
        has = cnt > 0
        moved = pv.copy(); moved[has] = acc[has] / cnt[has, None]
        # diagonal-only corners: move toward the mean of moved neighbours
        for _ in range(3):
            lone = out & ~has
            if not lone.any(): break
            acc = np.zeros_like(pv); cnt = np.zeros(len(pv))
            for a, b in [(e[:, 0], e[:, 1]), (e[:, 1], e[:, 0])]:
                m = lone[a] & has[b]
                np.add.at(acc, a[m], moved[b[m]]); np.add.at(cnt, a[m], 1)
            m2 = cnt > 0; moved[m2] = acc[m2] / cnt[m2, None]; has = has | m2
    else:
        moved = pv
    # uv correction: shift corner uvs proportionally using nearest approach in the face
    fu = fu.copy()
    if out.any():
        for f in np.where(out[lq].any(1))[0]:
            ids = lq[f]
            # affine fit pos->uv within the face
            X = pv[ids] - pv[ids].mean(0); U = fu[f] - fu[f].mean(0)
            sol = np.linalg.lstsq(X, U, rcond=None)[0]
            for i in range(4):
                if out[ids[i]]: fu[f, i] = fu[f].mean(0) + (moved[ids[i]] - pv[ids].mean(0)) @ sol
    # boundary
    E = np.concatenate([lq[:, [i, (i + 1) % 4]] for i in range(4)])
    EU = np.concatenate([np.stack([fu[:, i], fu[:, (i + 1) % 4]], 1) for i in range(4)])
    key = np.sort(E, 1); _, inv, cnt = np.unique(key, axis=0, return_inverse=True, return_counts=True)
    bm = cnt[inv.ravel()] == 1
    BE, BU_ = E[bm], EU[bm]
    bverts = np.unique(BE)
    # relax boundary
    if len(BE):
        isb = np.zeros(len(pv), bool); isb[bverts] = True
        # order-preserving relaxation of the outline (Taubin keeps corners from collapsing)
        for it in range(16):
            acc = np.zeros_like(moved); c2 = np.zeros(len(pv))
            np.add.at(acc, BE[:, 0], moved[BE[:, 1]]); np.add.at(acc, BE[:, 1], moved[BE[:, 0]])
            np.add.at(c2, BE.ravel(), 1)
            lam = 0.5 if it % 2 == 0 else -0.52
            moved[isb] += lam * (acc[isb] / c2[isb, None] - moved[isb])
        # let the first interior ring follow
        Am = adjacency(len(pv), lq)
        ring = np.clip((Am @ isb.astype(float)) * 3, 0, 1) * ~isb
        moved = smooth(moved, Am, 6, ring, 0.5)
        A_, B_ = moved[BE[:, 0]], moved[BE[:, 1]]
        samp = np.concatenate([A_ + (B_ - A_) * t for t in np.linspace(0, 1, 6, endpoint=False)])
        dist = cKDTree(samp).query(moved)[0]
    else:
        dist = np.full(len(pv), 1.0)
    return moved, pn, pw, lq, fu, BE, dist


def split_corner(V, Q, QU):
    qk = np.round(QU.reshape(-1, 2) * 8192).astype(np.int64)
    key = np.stack([Q.ravel(), qk[:, 0], qk[:, 1]], 1)
    _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True)
    return Q.ravel()[first], QU.reshape(-1, 2)[first], inv.reshape(Q.shape)


def subdiv_uv(attrs, q, quv, uvs):
    a2, q2 = subdivide(attrs, q)
    u3 = np.c_[uvs, np.zeros(len(uvs))]
    b2, qu2 = subdivide({'pos': u3}, quv, smooth_keys=())
    return a2, q2, qu2, b2['pos'][:, :2]


def build_suit():
    v, W, arm, hand, q, used = base_body()
    keep = (neck_cut(v)[q] < 0.01).all(1)
    q, quv = q[keep], BU[keep]
    # drop the toes region; boots cover it
    attrs = {'pos': v, 'W': W, 'ah': np.c_[arm, hand]}
    (attrs['pos'], attrs['W'], attrs['ah']), q, _ = compact([attrs['pos'], attrs['W'], attrs['ah']], q)
    uu, inv = np.unique(quv, return_inverse=True)
    a2, q2, qu2, uv2 = subdiv_uv(attrs, q, inv.reshape(quv.shape), VT[uu])
    return a2, q2, qu2, uv2


def build_boot(nt=48, nh=40):
    """Left boot foot (below the ankle), lofted along z."""
    fv = sample_surface(P, tri(BQ), 200000)
    fv = fv[(fv[:, 0] > 0.05) & (fv[:, 1] < 0.16)]
    z0, z1 = fv[:, 2].min() - 0.008, fv[:, 2].max() + 0.012
    zs = np.linspace(z0, z1, nh)
    cx = np.zeros(nh); hw = np.zeros(nh); top = np.zeros(nh)
    for i, z in enumerate(zs):
        s = fv[np.abs(fv[:, 2] - np.clip(z, z0 + 0.015, z1 - 0.02)) < 0.012]
        s2 = s[s[:, 1] < 0.11] if (s[:, 1] < 0.11).sum() > 10 else s
        cx[i] = 0.5 * (s2[:, 0].min() + s2[:, 0].max()); hw[i] = 0.5 * np.ptp(s2[:, 0]) + 0.008
        top[i] = min(s[:, 1].max(), 0.13) + 0.01
    cx = ndimage.gaussian_filter1d(cx, 4, mode='nearest'); hw = ndimage.gaussian_filter1d(ndimage.maximum_filter1d(hw, 5), 3, mode='nearest')
    top = ndimage.gaussian_filter1d(top, 3, mode='nearest')
    t = np.linspace(0, 1, nh)
    cap = np.sqrt(np.clip(1 - (1 - np.minimum(t / 0.10, 1)) ** 2, 0, 1)) * np.sqrt(np.clip(1 - (1 - np.minimum((1 - t) / 0.16, 1)) ** 2, 0, 1))
    cap = np.maximum(cap, 0.02)
    a = np.linspace(0, 2 * np.pi, nt, endpoint=False) - np.pi  # seam underneath
    ca, sa = np.cos(a), np.sin(a)
    G = np.zeros((nh, nt, 3))
    for i in range(nh):
        H = top[i] * (0.35 + 0.65 * cap[i]) if t[i] > 0.5 else top[i] * (0.6 + 0.4 * cap[i])
        if i in (0, nh - 1): H = 0.03
        ex = np.sign(sa) * np.abs(sa) ** 0.8
        ey = np.sign(ca) * np.abs(ca) ** 0.7
        yy = np.where(ey > 0, 0.03 + ey * (H - 0.03), 0.03 + ey * 0.03)
        wid = hw[i] * cap[i] * (1 - 0.25 * np.clip(ey, 0, 1) * (t[i] < 0.5))
        G[i] = np.stack([cx[i] + ex * wid, yy - 0.004, np.full(nt, zs[i])], 1)
    return G


def plate(v, n, W, q, uvq, d, height, bevel, base=0.0, relief=None):
    """Hard-surface plate with an explicit chamfer strip and side wall.
    Returns (V, N, UV, W, T)."""
    r = shell(v, n, W, q, uvq, d)
    if r is None: return None
    P0, N0, W0, lq, fu, BE, dist = r
    nv = len(P0)
    ch = min(bevel * 0.6, 0.004, height * 0.5)
    # inward direction on the boundary
    inw = np.zeros_like(P0)
    e = P0[BE[:, 1]] - P0[BE[:, 0]]
    side = nz(np.cross(N0[BE[:, 0]], e))  # left of edge = inside for CCW
    np.add.at(inw, BE[:, 0], side); np.add.at(inw, BE[:, 1], side)
    inw = nz(inw)
    shift = inw * ch
    if len(BE):
        bv = np.unique(BE); dd, j = cKDTree(P0[bv]).query(P0)
        near = (dd > 0) & (dd < ch * 2)
        shift[near] = inw[bv[j[near]]] * (ch * (1 - dd[near] / (ch * 2)) * 0.8)[:, None]
    crown = 0.0025 * ss(0, 0.05, dist) * (height > 0.011)
    if relief is not None: crown = crown + relief(P0) * ss(0.0, 0.012, dist)
    top = P0 + shift + N0 * (height + crown)[:, None]
    # keep interior verts from crossing the inset ring
    mid = P0 + N0 * (height - ch)
    bot = P0 + N0 * (base - 0.004) - inw * 0.0005
    isb = np.zeros(nv, bool); isb[BE.ravel()] = True
    # rim uvs: sample from the nearest well-inside corner of an adjacent face (stays in the same UV island)
    fu2 = fu.copy()
    deep = dist > 0.006
    if deep.any():
        ci = np.where(deep[lq.ravel()])[0]
        cp, cu = P0[lq.ravel()[ci]], fu.reshape(-1, 2)[ci]
        tree = cKDTree(cp)
        bi = np.where(isb[lq.ravel()])[0]
        _, j = tree.query(P0[lq.ravel()[bi]], k=min(8, len(cp)))
        j = j.reshape(len(bi), -1)
        orig = fu.reshape(-1, 2)[bi]
        cand = cu[j]; duv = np.linalg.norm(cand - orig[:, None], axis=2)
        score = duv + np.arange(j.shape[1]) * 0.0005
        pick = cand[np.arange(len(bi)), score.argmin(1)]
        ok = score.min(1) < 0.03
        flat = fu2.reshape(-1, 2); flat[bi[ok]] = pick[ok]
    # map directed edge -> its two corner uvs
    E = np.concatenate([lq[:, [i, (i + 1) % 4]] for i in range(4)])
    EU = np.concatenate([np.stack([fu2[:, i], fu2[:, (i + 1) % 4]], 1) for i in range(4)])
    lut = {(int(e0), int(e1)): k for k, (e0, e1) in enumerate(E)}
    # inward uv direction per edge, so strips keep a valid tangent frame
    cen = fu.mean(1); EU0 = np.concatenate([np.stack([fu[:, i], fu[:, (i + 1) % 4]], 1) for i in range(4)])
    INW = np.tile(cen, (4, 1)) - EU0.mean(1)
    INW /= np.linalg.norm(INW, axis=1, keepdims=True) + 1e-9
    Nt = normals(top, tri(lq))
    Vs, Ns, Ws, Us, Ts = [], [], [], [], []
    cnt = [0]
    def add(V, N, Wt, U, Tt):
        Vs.append(V); Ns.append(N); Ws.append(Wt); Us.append(U); Ts.append(Tt + cnt[0]); cnt[0] += len(V)
    vi, uv_, f = split_corner(top, lq, fu2)
    add(top[vi], Nt[vi], W0[vi], uv_, tri(f))
    if len(BE):
        a, b = BE[:, 0], BE[:, 1]
        li = [lut[(int(i), int(j))] for i, j in BE]
        eu = EU[li]; iw = INW[li] * 0.0015
        ring = np.unique(BE); idx = -np.ones(nv, int); idx[ring] = np.arange(len(ring)); R = len(ring)
        Q = np.stack([idx[b], idx[a], idx[a] + R, idx[b] + R], 1)
        for k_, (A, Bq) in enumerate([(top, mid), (mid, bot)]):
            u0, u1 = eu + iw[:, None] * (2 - k_), eu + iw[:, None] * (1 - k_)
            QU = np.stack([u0[:, 1], u0[:, 0], u1[:, 0], u1[:, 1]], 1)
            V = np.concatenate([A[ring], Bq[ring]])
            Nn = normals(V, tri(Q)); Wr = np.concatenate([W0[ring]] * 2)
            vi, uv_, f = split_corner(V, Q, QU)
            add(V[vi], Nn[vi], Wr[vi], uv_, tri(f))
    return [np.concatenate(z) for z in (Vs, Ns, Us, Ws, Ts)]


def weld_normals(v, t):
    key = np.round(v * 2e4).astype(np.int64); _, inv = np.unique(key, axis=0, return_inverse=True); inv = inv.ravel()
    wv = np.zeros((inv.max() + 1, 3)); wv[inv] = v
    return normals(wv, inv[t])[inv], inv
