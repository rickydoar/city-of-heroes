#!/usr/bin/env python3
"""Build public/hero assets. Run fetch_sources.sh first.
Usage: HERO_SRC=/tmp/src python3 build_hero.py [texsize]"""
import json, os, struct, sys, time
from multiprocessing import Pool
import numpy as np
from PIL import Image
from scipy import ndimage
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation as Rot
from body import *
from meshtool import *
from suit import *
from suitgeo import *
from cowl import *
from hull import grid_mesh
from skel import CH, target_canon
from texlib import raw, TEX
import civilian

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../../public/hero')
os.makedirs(OUT, exist_ok=True)
TS = int(sys.argv[1]) if len(sys.argv) > 1 else 2048
FLIP = np.array([-1, 1, -1.0])  # authoring (+Z fwd) -> game (-Z fwd)
blob = bytearray(); meshes = []
t0 = time.time()
log = lambda *a: print(f'[{time.time() - t0:5.1f}]', *a, flush=True)


def put(a, dt):
    while len(blob) % 4: blob.append(0)
    o = len(blob); blob.extend(np.ascontiguousarray(a, dt).tobytes())
    return [o, int(np.asarray(a).size)]


def add_mesh(name, mat, form, v, n, uv, W, t, game=False):
    f = 1 if game else FLIP
    si, sw = top4(W)
    sw8 = np.round(sw * 255).astype(int); sw8[:, 0] += 255 - sw8.sum(1)
    big = len(v) > 65535
    meshes.append(dict(name=name, mat=mat, form=form, count=len(v), pos=put(v * f, '<f4'),
                       nrm=put(np.c_[np.round(nz(n) * f * 127), np.zeros(len(v))], 'i1'), uv=put(uv, '<f4'),
                       si=put(si, 'u1'), sw=put(sw8, 'u1'), idx=put(t, '<u4' if big else '<u2'), i32=big))
    log(f'{name}: {len(v)} verts {len(t)} tris')


def save(img, name, q=90, size=None):
    im = Image.fromarray((np.clip(img, 0, 1) * 255 + 0.5).astype(np.uint8))
    if size and size != im.size[0]: im = im.resize((size, size), Image.LANCZOS)
    im.save(f'{OUT}/{name}', quality=q)


HG = {n: HEADS[i] * FLIP for i, n in enumerate(order)}

# ---------- civilian ----------
cv = civilian.load_civilian(HG, order)
for mi, mname in enumerate(cv['mats']):
    part = 'head' if 'head' in mname else 'body'
    sel = cv['tm'] == mi
    t, cuv, cn = cv['tv'][sel], cv['tuv'][sel], cv['tn'][sel]
    (v, w), t, _ = compact([cv['v'], cv['w']], t)
    # weld coincident verts so subdivision doesn't crack
    _, first, inv = np.unique(np.round(v * 1e4).astype(np.int64), axis=0, return_index=True, return_inverse=True)
    v, w, t = v[first], w[first], inv.ravel()[t]
    vn = np.zeros_like(v); np.add.at(vn, t.ravel(), cn.reshape(-1, 3)); vn = nz(vn)
    v2, t2, (w2, n2), u2 = loop_subdiv(v, t, [w, vn], cuv)
    gn = normals(v2, t2); n2 = nz(nz(n2) * 0.5 + gn * 0.5)
    vi, uv_, f = split_corner(v2, t2, u2)
    add_mesh('civ_' + part, 'civ_' + part, 'civ', v2[vi], n2[vi], uv_, w2[vi], f, game=True)
    L = lambda k: np.asarray(Image.open(f'{civilian.W}/rbd/{civilian.TEXID}_{part}_{k}.tga').convert('RGB'), np.float32) / 255
    col, nrm, spec = L('color'), L('normal'), L('specular')[..., 0]
    save(col, f'civ_{part}.jpg', 90)
    save(nrm, f'civ_{part}_n.jpg', 92)
    rough = np.clip((0.62 if part == 'head' else 0.92) - spec * (0.5 if part == 'head' else 0.6), 0.3, 1)
    save(np.dstack([np.ones_like(rough), rough, np.zeros_like(rough)]), f'civ_{part}_orm.jpg', 88, 1024)

# ---------- detail atlas: 2x2 tiles (weave, knit, leather, hard). RG normal, B albedo var, A rough var ----------
def tile(name, rep=1, nstr=1.0):
    def g(kind):
        a = raw(name, kind); s = 512 // rep
        a = np.asarray(Image.fromarray((a * 255).astype(np.uint8)).resize((s, s), Image.LANCZOS), np.float32) / 255
        return np.tile(a, (rep, rep, 1))
    n, c, r = g('NormalGL'), g('Color').mean(2), g('Roughness').mean(2)
    z = lambda a: np.clip(0.5 + (a - a.mean()) / (a.std() + 1e-4) * 0.18, 0, 1)
    return np.dstack([np.clip(0.5 + (n[..., :2] - 0.5) * nstr, 0, 1), z(c), z(r)])
wv = tile('Fabric045', 1, 1.3)
k = tile('Fabric083', 1, 1.5); k[..., 2] = 0.5 + (k[..., 2] - 0.5) * 0.45
lea = tile('Leather037', 1, 2.5)
hard = tile('Metal046A', 1, 2.0)
sm = raw('SurfaceImperfections003', 'Opacity')[::2, ::2, 0]; scr = raw('Scratches002', 'Opacity')[::2, ::2, 0]
sn_ = raw('Scratches002', 'NormalGL')[::2, ::2, :2] - 0.5
hard[..., :2] = np.clip(hard[..., :2] + sn_ * 1.5, 0, 1)
hard[..., 2] = np.clip(0.5 + (hard[..., 2] - 0.5) * 0.6 + scr * 0.5, 0, 1); hard[..., 3] = np.clip(0.45 + sm * 0.5 + scr * 0.3, 0, 1)
atlas = np.concatenate([np.concatenate([wv, k], 1), np.concatenate([lea, hard], 1)], 0)
Image.fromarray((atlas * 255).astype(np.uint8)).save(f'{OUT}/detail.png', optimize=True)

# ---------- suit geometry ----------
v, W, arm, hand, q, used = base_body()
cen = v[q].mean(1)
keep = ((neck_cut(v)[q] < 0.03).all(1) | ((neck_cut(cen) < 0.03) & (np.abs(cen[:, 0]) > 0.2))) & (cen[:, 1] > 0.07)
q, quv = q[keep], BU[keep]
(v, W, ah), q, _ = compact([v, W, np.c_[arm, hand]], q)
uu, inv = np.unique(quv, return_inverse=True); quv = inv.reshape(quv.shape); uvs = VT[uu]
A_ = adjacency(len(v), q)
c0 = coords(v, ah[:, 0], ah[:, 1]); D0 = plates(c0)
under = np.zeros(len(v))
for kname in D0: under = np.maximum(under, ss(0.015, -0.015, D0[kname]))
vs = smooth(v, A_, 60, under, 0.5, True)
vs = smooth(vs, A_, 6, under * 0.6, 0.5)
n0 = normals(v, tri(q))
vb = v + (vs - v) * under[:, None] - n0 * (0.002 * under)[:, None]
bq = np.ones(len(q), bool)  # full body kept: the aura sheath reuses this mesh
vi, ui, f = split_uv(q[bq], quv[bq])
add_mesh('suit', 'suit', 'hero', vb[vi], normals(vb, tri(q))[vi], uvs[ui], W[vi], tri(f))

hq = (ah[q, 1] < 0.6).all(1)
(sv, sW, sah), sq, _ = compact([vs, W, ah], q[hq])
a2, q2, qu2, uv2 = subdiv_uv({'pos': sv, 'W': sW, 'ah': sah}, sq, quv[hq], uvs)
sv, sW, sah = a2['pos'], a2['W'], a2['ah']
sn = nz(smooth(normals(sv, tri(q2)), adjacency(len(sv), q2), 16, None, 0.5))
D2 = plates(coords(sv, sah[:, 0], sah[:, 1]))


def merge(parts):
    off = np.cumsum([0] + [len(p[0]) for p in parts[:-1]])
    return [np.concatenate([p[i] for p in parts]) for i in range(4)] + [np.concatenate([p[4] + o for p, o in zip(parts, off)])]


def refine(v, n, W, ah, q, qu, uv, d):
    """Extra subdivision around one plate for crisp outlines."""
    sel = (d[q] < 0.03).any(1)
    (a, b, c, e), lq, _ = compact([v, n, W, ah], q[sel])
    r, q3, qu3, uv3 = subdiv_uv({'pos': a, 'n': b, 'W': c, 'ah': e}, lq, qu[sel], uv)
    return r['pos'], nz(r['n']), r['W'], r['ah'], q3, uv3[qu3]


parts = []; occ = [sample_surface(vb, tri(q), 60000)]
for kname, (hh, mat, bev) in PLATE_STYLE.items():
    if kname in ('boot', 'gauntlet', 'vest', 'strap', 'belt', 'collar'):
        r = plate(sv, sn, sW, q2, uv2[qu2], D2[kname], hh, bev)
    else:
        pv, pn, pw, pah, pq, pqu = refine(sv, sn, sW, sah, q2, qu2, uv2, D2[kname])
        r = plate(pv, pn, pw, pq, pqu, plates(coords(pv, pah[:, 0], pah[:, 1]))[kname], hh, bev, relief=RELIEF.get(kname))
    if r is None: log('empty plate', kname); continue
    parts.append(r); occ.append(sample_surface(r[0], r[4], max(300, len(r[4]) * 2)))
add_mesh('armor', 'suit', 'hero', *merge(parts))

# ---------- baking ----------
FN = {}
def _run(args):
    key, pts = args
    return [np.asarray(a, np.float32) for a in FN[key](pts)]


def bake(name, S, uv, t, attr, fn, nstr=1.0, small=None):
    FN[name] = fn
    img_, mask = raster(uv, t, attr, S)
    dm = ndimage.binary_dilation(mask, iterations=3)
    full = dilate(img_, mask)
    pts = full[dm].astype(np.float64)
    with Pool(8) as pool: res = pool.map(_run, [(name, c) for c in np.array_split(pts, 32)])
    def im(i):
        a = np.concatenate([r[i] for r in res]); o = np.zeros((S, S) + a.shape[1:], np.float32); o[dm] = a; return o
    col, rough, metal, h, glow, ao, kk = [im(i) for i in range(7)]
    nmap = normal_from_height(ndimage.gaussian_filter(h, 0.6 * S / 2048 + 0.3), full[..., :3], dm, nstr)
    idx = ndimage.distance_transform_edt(~dm, return_distances=False, return_indices=True)
    col, rough, metal, glow, ao, nmap, kk = [a[idx[0], idx[1]] for a in (col, rough, metal, glow, ao, nmap, kk)]
    sm_ = small or S
    save(col, f'{name}.jpg', 92); save(nmap, f'{name}_n.jpg', 93)
    save(np.dstack([ao, rough, metal]), f'{name}_orm.jpg', 92, sm_)
    save(glow, f'{name}_glow.jpg', 92, sm_)
    save(kk[..., 1:], f'{name}_mask.jpg', 90, min(sm_, 1024))
    log('baked', name)


occ = np.concatenate(occ)
aov = smooth(vertex_ao(vb + n0 * 0.004, n0, occ, rays=32, dist=0.2)[:, None], A_, 2)[:, 0]
aop = smooth(vertex_ao(v + n0 * 0.02, n0, occ, rays=24, dist=0.2)[:, None], A_, 2)[:, 0]
vi, ui, f = split_uv(q, quv)
bake('suit', TS, uvs[ui], tri(f), np.c_[c0, n0, aov, aop][vi], lambda c: surface(c[:, :11], nz(c[:, 11:14]), c[:, 14], c[:, 15]), 1.0, min(TS, 2048))

# ---------- mask ----------
G = hood_grid()
hv, hqd, huv = grid_mesh(G)
_, winv = weld_normals(hv, tri(hqd))
first = np.unique(winv, return_index=True)[1]
wv_ = hv[first]; wq = winv[hqd]
good = (wq[:, 0] != wq[:, 1]) & (wq[:, 2] != wq[:, 3])
wn = normals(wv_, tri(wq))
bodytree = cKDTree(P[:13380])
def transfer(p, k=8):
    d, i = bodytree.query(p, k); w = 1 / (d + 0.004); w /= w.sum(1, keepdims=True)
    return (WTS[i] * w[..., None]).sum(1)
def head_w(p):
    w = transfer(p); r = np.zeros_like(w); r[:, BI['head']] = 1
    k = np.maximum(ss(1.60, 1.65, p[:, 1]), ss(0.09, 0.12, p[:, 2]) * ss(1.57, 1.6, p[:, 1]))[:, None]
    return w * (1 - k) + r * k
wW = head_w(wv_)
MD = mask_plates(wv_)
cov = np.zeros(len(wv_), bool)
for kname in MD: cov |= MD[kname] < -0.012
hk = ~cov[wq].all(1)
(a, b, c, e), t, _ = compact([hv, wn[winv], huv, wW[winv]], tri(hqd[hk]))
add_mesh('hood', 'mask', 'hero', a, b, c, e, t)
parts = []
gq, gqu = wq[good], huv[hqd[good]]
for kname, (hh, mat, bev) in MASK_STYLE.items():
    r = plate(wv_, wn, wW, gq, gqu, MD[kname], hh, bev, relief=MASK_RELIEF.get(kname))
    if r is not None: parts.append(r)
add_mesh('maskplates', 'mask', 'hero', *merge(parts))
bake('mask', 2048 if TS >= 2048 else 1024, huv, tri(hqd), np.c_[hv, wn[winv]], lambda c: mask_surface(c[:, :3], nz(c[:, 3:])), 1.0, 1024)

# ---------- boots ----------
B = build_boot(64, 56)
bv, bq_, buv = grid_mesh(B); bq_ = bq_[:, ::-1]; bt = tri(bq_)
bn, _ = weld_normals(bv, bt)
z0, z1 = bv[:, 2].min(), bv[:, 2].max()
def boot_fn(c):
    p, n = c[:, :3], nz(c[:, 3:]); y, z = p[:, 1], p[:, 2]
    S = Surf(p, n, 'pad')
    side = np.abs(p[:, 0] - np.interp(z, B[:, 0, 2], B[:, :, 0].mean(1)))
    toe = (z1 - 0.07) - z + side * 0.4
    heel = z - (z0 + 0.075) + (y - 0.05) * 0.6
    S.h += 0.0012 * folds(z, y, p, np.exp(-((z - 0.1) / 0.04) ** 2))
    S.h[np.minimum(toe, heel) < 0] = 0
    S.put(toe, 'rubber', 0.003, 0.005); S.put(heel, 'shell', 0.003, 0.005)
    S.seam(toe - 0.008, y + side); S.groove(heel + 0.008)
    lace = np.maximum(side - 0.018, np.maximum(0.06 - z, z - 0.15))
    S.put(lace, 'knit', -0.001)
    S.put(np.maximum(np.abs(np.mod(z + side * 0.5, 0.016) - 0.008) - 0.003, lace - 0.004), 'strap', 0.002, 0.002, 1.8)
    st = np.abs((z - 0.07) - (y - 0.06) * 0.8) - 0.014
    S.put(st, 'strap', 0.002, 0.002); S.put(np.maximum(np.abs(y - 0.07) - 0.012, np.maximum(st + 0.002, 0.03 - side)), 'metal', 0.002, 0.002)
    sole = y - 0.026 - 0.006 * ss(0.05, 0.0, z)
    S.h[sole < 0] = 0
    S.put(sole, 'rubber', 0.003, 0.002, 1.3)
    S.groove(np.mod(z, 0.014) - 0.007, 0.002, 0.002, (y < 0.012).astype(float))
    S.groove(sole + 0.008, 0.001, 0.001)
    return S.finish(np.where(sole < 0, -1, heel), 0.4 + 0.4 * ss(0.08, 0.0, y))
bake('boot', 1024, buv, bt, np.c_[bv, bn], boot_fn, 1.0, 512)
bW = np.zeros((len(bv), len(order)))
ballz = HEADS[BI['ball_l'], 2]
tb = ss(ballz - 0.03, ballz + 0.03, bv[:, 2]); tc = ss(0.09, 0.15, bv[:, 1]) * 0.6
bW[:, BI['ball_l']] = tb; bW[:, BI['calf_l']] = tc * (1 - tb); bW[:, BI['foot_l']] = (1 - tb) * (1 - tc)
mir = [BI[n[:-2] + '_r'] if n.endswith('_l') else i for i, n in enumerate(order)]
add_mesh('boots', 'boot', 'hero', np.r_[bv, bv * [-1, 1, 1]], np.r_[bn, bn * [-1, 1, 1]], np.r_[buv, buv], np.r_[bW, bW[:, mir]], np.r_[bt, bt[:, ::-1] + len(bv)])

# ---------- write ----------
canon = Rot.from_matrix(target_canon(HG)).as_quat()
bones = [dict(name=n, parent=BI[rig[n]['parent']] if rig[n]['parent'] else -1,
              head=(HEADS[i] * FLIP).round(5).tolist(), tail=(TAILS[i] * FLIP).round(5).tolist()) for i, n in enumerate(order)]
hdr = json.dumps(dict(height=HEIGHT, bones=bones, meshes=meshes, canon=canon.round(6).tolist())).encode()
while len(hdr) % 4: hdr += b' '
with open(f'{OUT}/hero.bin', 'wb') as fh:
    fh.write(struct.pack('<I', len(hdr))); fh.write(hdr); fh.write(blob)
log('done', len(blob) // 1024, 'KB')
