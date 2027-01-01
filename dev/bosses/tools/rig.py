"""Offline rigging and baking for boss models.
Model space: meters, +Y up, faces -Z, +X is the creature's right. Specs are authored at height 10 and scaled on save."""
import json, gzip, struct, os, sys, glob, subprocess
import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage, sparse
from scipy.sparse.csgraph import dijkstra
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation as Rot
import cv2
sys.path.insert(0, os.path.dirname(__file__))
from common import normalize, ortho, sample, glb_textures

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.abspath(os.path.join(HERE, '../../../public/bosses'))
WORK = '/tmp/work'
V = lambda *a: np.array(a, np.float64)

def nrmz(v): return v / (np.linalg.norm(v, axis=-1, keepdims=True) + 1e-12)

def vnormals(pos, idx, weld):
    t = idx.reshape(-1, 3); fn = np.cross(pos[t[:, 1]] - pos[t[:, 0]], pos[t[:, 2]] - pos[t[:, 0]])
    acc = np.zeros((weld.max() + 1, 3))
    for k in range(3): np.add.at(acc, weld[t[:, k]], fn)
    return nrmz(acc)[weld]

def fbm3(p, f=1.0, seed=0, oct=3):
    rng = np.random.default_rng(seed); g = rng.standard_normal((32, 32, 32)); g = ndimage.gaussian_filter(g, 1.0, mode='wrap'); g /= g.std()
    out = np.zeros(len(p)); a = 1.0; tot = 0
    for o in range(oct):
        out += a * ndimage.map_coordinates(g, (p * f * 2 ** o + o * 7.3).T, order=1, mode='grid-wrap'); tot += a; a *= 0.5
    return out / tot

def grade(img, sat=1.0, val=1.0, gamma=1.0, tint=(1, 1, 1), contrast=1.0, hue=0, shadow=None, light=None, mix=0.0):
    """Color grade an albedo. shadow/light: duotone colors blended in by `mix`."""
    a = np.asarray(img).astype(np.float32) / 255
    if hue:
        h = cv2.cvtColor(a, cv2.COLOR_RGB2HSV); h[..., 0] = (h[..., 0] + hue) % 360; a = cv2.cvtColor(h, cv2.COLOR_HSV2RGB)
    l = (a * [0.3, 0.59, 0.11]).sum(-1, keepdims=True)
    a = l + (a - l) * sat
    if shadow is not None:
        lo, hi = np.percentile(l, 3), np.percentile(l, 97); t = np.clip((l - lo) / (hi - lo + 1e-6), 0, 1)
        a = a * (1 - mix) + (np.array(shadow) * (1 - t) + np.array(light) * t) * mix
    a = np.clip(a * np.array(tint) * val, 0, 1) ** gamma
    a = np.clip((a - 0.4) * contrast + 0.4, 0, 1)
    return Image.fromarray((a * 255).astype(np.uint8))

class Part:
    def __init__(s, name, pos, nrm, uv, idx, weld, tex):
        s.name, s.pos, s.nrm, s.uv, s.idx, s.weld, s.tex = name, pos.astype(np.float64), nrm.astype(np.float64), uv.astype(np.float64), idx.astype(np.int64), weld.astype(np.int64), tex
        s.W = None; s.fx = np.zeros((len(pos), 4))  # r glow, g ao, b wet, a tint/mutation

def load_tex(d): return {k: Image.open(f'{d}/{k}.png').convert('RGB') for k in ('albedo', 'normal', 'mr')}

def load_asset(name, src, tris=90000):
    d = f'{WORK}/{name}'; os.makedirs(d, exist_ok=True)
    if not os.path.exists(d + '/mesh.npz'):
        r = subprocess.run(['blender', '-b', '-P', HERE + '/extract.py', '--', src, d, str(tris)], capture_output=True, text=True)
        if not os.path.exists(d + '/mesh.npz'): raise RuntimeError(r.stdout[-2000:] + r.stderr[-2000:])
    if not os.path.exists(d + '/albedo.png'):
        if src.endswith('.glb'): glb_textures(src, d)
        else:
            t = os.path.dirname(src) + '/textures/'
            for k, pat in (('albedo', '*diff*'), ('normal', '*nor_gl*'), ('mr', '*arm*')):
                f = glob.glob(t + pat); (Image.open(f[0]).convert('RGB') if f else Image.new('RGB', (64, 64), (255, 170, 0) if k == 'mr' else (128, 128, 255))).save(f'{d}/{k}.png')
    return d

class Model:
    def __init__(s, name, src, yaw=180, tris=90000, height=10.0):
        s.name = name; s.dir = load_asset(name, src, tris); m = np.load(s.dir + '/mesh.npz')
        pos, nrm, s.xf = normalize(m['pos'], m['nrm'], yaw, height)
        s.body = Part('body', pos, nrm, m['uv'], m['idx'], m['weld'], load_tex(s.dir))
        s.parts = [s.body]; s.bones = []; s.bi = {}; s.sockets = {}; s.meta = {}; s.weak = []
        s.src = m; s.H = height
        s.bone('root', None, (0, 0, 0), (0, 0.1, 0), skin=False)

    # ---------- skeleton ----------
    def bone(s, name, parent, head, tail, r=1.0, skin=True, only=None):
        s.bi[name] = len(s.bones)
        s.bones.append(dict(name=name, parent=s.bi[parent] if parent else -1, head=np.array(head, float), tail=np.array(tail, float), r=r, skin=skin, only=only))
        return name
    def chain(s, names, parent, pts, r=1.0):
        if isinstance(names, str): names = [f'{names}{i}' for i in range(len(pts) - 1)]
        for i, n in enumerate(names):
            parent = s.bone(n, parent, pts[i], pts[i + 1], r if np.isscalar(r) else r[i])
        return names
    def B(s, n): return s.bones[s.bi[n]]
    def sock(s, name, bone, pos, snap=False):
        p = np.array(pos, float)
        if snap: p = s.body.pos[cKDTree(s.body.pos).query(p)[1]]
        s.sockets[name] = [bone, p]
    def weakpoint(s, bone, pos, radius, label=''):
        i = len(s.weak); s.sock(f'weak{i}', bone, pos, snap=True); s.weak.append(dict(r=radius, label=label))

    def center(s, axis, v, w=0.15, mask=None):
        """Centroid of the cross-section at coordinate v along axis."""
        p = s.body.pos; m = np.abs(p[:, axis] - v) < w
        if mask is not None: m &= mask(p)
        c = (p[m].min(0) + p[m].max(0)) / 2; c[axis] = v; return c
    def surf(s, origin, d):
        """First surface hit of a ray (approx, via vertices)."""
        o = np.array(origin, float); d = nrmz(np.array(d, float)); rel = s.body.pos - o; t = rel @ d
        perp = np.linalg.norm(rel - t[:, None] * d, axis=1)
        for tol in (0.08, 0.15, 0.3, 0.6):
            m = (t > 0) & (perp < tol)
            if m.any(): i = np.where(m)[0][np.argmin(t[m])]; return s.body.pos[i].copy(), s.body.nrm[i].copy()
        raise ValueError(f'no hit {origin} {d}')

    # ---------- skinning ----------
    def skin(s, res=110, soft=0.035, overrides=()):
        b = s.body; P = b.pos; lo = P.min(0) - 0.5; ext = (P.max(0) - lo).max() + 0.5; h = ext / res
        shape = np.ceil((P.max(0) - lo + 0.5) / h).astype(int) + 1
        occ = np.zeros(shape, bool)
        t = s.body.idx.reshape(-1, 3); A, B_, C = P[t[:, 0]], P[t[:, 1]], P[t[:, 2]]
        for u, v in ((0, 0), (0.5, 0), (0, 0.5), (0.33, 0.33), (0.5, 0.5)):
            q = ((A + (B_ - A) * u + (C - A) * v - lo) / h).astype(int); occ[q[:, 0], q[:, 1], q[:, 2]] = True
        occ = ndimage.binary_closing(occ, iterations=1) | occ
        solid = ndimage.binary_fill_holes(occ)
        # open meshes: also fill each horizontal slice
        for y in range(shape[1]): solid[:, y, :] |= ndimage.binary_fill_holes(occ[:, y, :])
        ids = -np.ones(shape, int); cells = np.argwhere(solid); ids[solid] = np.arange(len(cells)); cp = cells * h + lo + h / 2
        rows, cols, w = [], [], []
        for off in [(1, 0, 0), (0, 1, 0), (0, 0, 1), (1, 1, 0), (1, -1, 0), (1, 0, 1), (1, 0, -1), (0, 1, 1), (0, 1, -1)]:
            n = cells + off; ok = ((n >= 0) & (n < shape)).all(1); j = -np.ones(len(cells), int); j[ok] = ids[tuple(n[ok].T)]
            k = j >= 0; rows.append(np.where(k)[0]); cols.append(j[k]); w.append(np.full(k.sum(), np.linalg.norm(off) * h))
        G = sparse.coo_matrix((np.concatenate(w), (np.concatenate(rows), np.concatenate(cols))), shape=(len(cells),) * 2).tocsr()
        sk = [i for i, bn in enumerate(s.bones) if bn['skin']]
        D = np.full((len(cells), len(sk)), np.inf)
        tree = cKDTree(cp)
        for c, i in enumerate(sk):
            bn = s.bones[i]; a, e = bn['head'], bn['tail']; L = np.linalg.norm(e - a)
            pts = a + (e - a) * np.linspace(0.1, 0.95, max(3, int(L / h)))[:, None]
            dd, src = tree.query(pts)
            src = np.unique(src[dd < max(h * 2.5, dd.min() + h)])
            D[:, c] = dijkstra(G, directed=False, indices=src, min_only=True, limit=ext * 0.6) / bn['r']
        bad = ~np.isfinite(D).any(1)
        if bad.any():
            good = np.where(~bad)[0]; D[bad] = D[good[cKDTree(cp[good]).query(cp[bad])[1]]]
        sig = soft * ext
        Wc = np.exp(-(D - D.min(1, keepdims=True)) / sig); Wc[Wc < 0.02] = 0; Wc /= Wc.sum(1, keepdims=True)
        dd, nn = tree.query(P, k=6); kw = 1 / (dd + h * 0.3); kw /= kw.sum(1, keepdims=True)
        W = np.zeros((len(P), len(s.bones)))
        W[:, sk] = (Wc[nn] * kw[..., None]).sum(1)
        for fn in overrides: fn(P, W, s.bi)
        b.W = W / W.sum(1, keepdims=True)
        s.smooth_w(4)

    def smooth_w(s, n=3):
        b = s.body; t = b.weld[b.idx.reshape(-1, 3)]; N = b.weld.max() + 1
        e = np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]])
        A = sparse.coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(N, N)).tocsr(); A = ((A + A.T) > 0).astype(float) + sparse.eye(N)
        A = sparse.diags(1 / np.asarray(A.sum(1)).ravel()) @ A
        X = np.zeros((N, b.W.shape[1])); X[b.weld] = b.W
        for _ in range(n): X = A @ X
        b.W = X[b.weld]

    def skin_from_src(s, mapping):
        """Reuse source weights. mapping: src bone -> my bone."""
        names = list(s.src['srcNames']); W = np.zeros((len(s.body.pos), len(s.bones)))
        for i, n in enumerate(names): W[:, s.bi[mapping[n]]] += s.src['srcW'][:, i]
        W[W.sum(1) == 0, 1] = 1; s.body.W = W / W.sum(1, keepdims=True)

    def wsum(s, *prefixes):
        cols = [i for i, b in enumerate(s.bones) if any(b['name'] == p or (p.endswith('*') and b['name'].startswith(p[:-1])) for p in prefixes)]
        return s.body.W[:, cols].sum(1)

    # ---------- deformation ----------
    def repose(s, rots=None, scales=None):
        """Bake a pose. rots: bone -> (x,y,z) degrees local; scales: bone -> scalar or vec3 (about bone head, inherited)."""
        rots = rots or {}; scales = scales or {}
        M = [None] * len(s.bones)
        for i, b in enumerate(s.bones):
            R = Rot.from_euler('YXZ', [rots.get(b['name'], (0, 0, 0))[k] for k in (1, 0, 2)], degrees=True).as_matrix()
            S = np.diag(np.broadcast_to(scales.get(b['name'], 1.0), 3))
            L = np.eye(4); L[:3, :3] = R @ S; L[:3, 3] = b['head'] - L[:3, :3] @ b['head']
            M[i] = L if b['parent'] < 0 else M[b['parent']] @ L
        M = np.array(M)
        for p in s.parts:
            T = np.einsum('vb,bij->vij', p.W, M)
            p.pos = np.einsum('vij,vj->vi', T[:, :3, :3], p.pos) + T[:, :3, 3]
            p.nrm = nrmz(np.einsum('vij,vj->vi', T[:, :3, :3], p.nrm))
        for k, (bn, p) in s.sockets.items(): s.sockets[k][1] = (M[s.bi[bn]] @ np.append(p, 1))[:3]
        for i, b in enumerate(s.bones):
            b['head'] = (M[i] @ np.append(b['head'], 1))[:3]; b['tail'] = (M[i] @ np.append(b['tail'], 1))[:3]

    def warp(s, fn):
        """fn(pos)->pos applied to everything."""
        for p in s.parts:
            p.pos = fn(p.pos.copy()); p.nrm = vnormals(p.pos, p.idx, p.weld)
        for b in s.bones[1:]: b['head'], b['tail'] = fn(np.array([b['head'], b['tail']]))
        for k in s.sockets: s.sockets[k][1] = fn(s.sockets[k][1][None].copy())[0]

    def bulge(s, c, r, amt, mask=None):
        b = s.body; d = np.linalg.norm(b.pos - c, axis=1); f = np.clip(1 - d / r, 0, 1) ** 2
        if mask is not None: f = f * mask
        b.pos = b.pos + b.nrm * (f * amt)[:, None]; b.nrm = vnormals(b.pos, b.idx, b.weld)

    def ground(s, shift=(0, 0)):
        dy = -min(p.pos[:, 1].min() for p in s.parts[:1]); o = V(shift[0], dy, shift[1])
        for p in s.parts: p.pos = p.pos + o
        for b in s.bones[1:]: b['head'] = b['head'] + o; b['tail'] = b['tail'] + o
        for k in s.sockets: s.sockets[k][1] = s.sockets[k][1] + o

    # ---------- attachments ----------
    def attach(s, group, tex, pos, idx, uv, bone=None, nrm=None, weld=None, fx=None):
        """Add geometry to a named extra part. Rigid to `bone`, or inherits nearest body weights."""
        pos = np.asarray(pos, float); idx = np.asarray(idx).ravel()
        if weld is None: _, weld = np.unique(np.round(pos, 4), axis=0, return_inverse=True); weld = weld.ravel()
        if nrm is None: nrm = vnormals(pos, idx, weld)
        W = np.zeros((len(pos), len(s.bones)))
        if bone: W[:, s.bi[bone]] = 1
        else: W = s.body.W[cKDTree(s.body.pos).query(pos)[1]]
        fx = np.zeros((len(pos), 4)) if fx is None else np.broadcast_to(fx, (len(pos), 4)).copy()
        g = next((p for p in s.parts if p.name == group), None)
        if g is None:
            g = Part(group, pos, nrm, uv, idx, weld, tex); g.W = W; g.fx = fx; s.parts.append(g)
        else:
            n = len(g.pos); g.idx = np.concatenate([g.idx, idx + n]); g.weld = np.concatenate([g.weld, weld + g.weld.max() + 1])
            for k, v in (('pos', pos), ('nrm', nrm), ('uv', uv), ('W', W), ('fx', fx)): setattr(g, k, np.concatenate([getattr(g, k), v]))
        return g

    def stamp(s, group, asset, at, up, size, spin=0.0, stretch=(1, 1, 1), sink=0.2, bone=None, fwd=None, fx=None, taper=0.0, bend=0.0):
        """Place a scanned asset (see load_stamp) with its base at `at`, +Y along `up`."""
        a = asset; p = a['pos'] * np.array(stretch)
        y = np.clip(p[:, 1], 0, 1)
        if taper: p = p * np.stack([1 - taper * y, np.ones_like(y), 1 - taper * y], 1)
        if bend: p = p + np.stack([np.zeros_like(y), np.zeros_like(y), bend * y ** 2], 1)
        p = p - V(0, sink, 0)
        p = Rot.from_euler('y', spin, degrees=True).apply(p) * size
        u = nrmz(np.array(up, float)); f = np.array(fwd if fwd is not None else (0, 0, 1), float)
        if abs(u @ nrmz(f)) > 0.95: f = V(1, 0, 0)
        x = nrmz(np.cross(u, f)); z = np.cross(x, u); R = np.stack([x, u, z], 1)
        w = p @ R.T + at
        if bone is None:
            bone = s.bones[np.argmax(s.body.W[cKDTree(s.body.pos).query(at)[1]])]['name']
        return s.attach(group, a['tex'], w, a['idx'], a['uv'], bone=bone, weld=a['weld'], fx=fx)

    # ---------- fx masks ----------
    def glow(s, c, r, amt=1.0, ch=0, noise=0.5, part=None):
        p = part or s.body; d = np.linalg.norm(p.pos - np.array(c), axis=1) / r
        d = d + noise * fbm3(p.pos, 1.5 / r * 2, 3) * 0.5
        p.fx[:, ch] = np.maximum(p.fx[:, ch], np.clip(1 - d, 0, 1) ** 0.8 * amt)

    def bake_ao(s, res=96):
        allp = np.concatenate([p.pos for p in s.parts]); lo = allp.min(0) - 2; ext = (allp.max(0) - lo).max() + 2; h = ext / res
        shape = np.ceil((allp.max(0) - lo + 2) / h).astype(int) + 1; occ = np.zeros(shape)
        for p in s.parts:
            t = p.idx.reshape(-1, 3); c = p.pos[t].mean(1)
            for q in (p.pos, c):
                i = ((q - lo) / h).astype(int); occ[i[:, 0], i[:, 1], i[:, 2]] = 1
        f1 = ndimage.gaussian_filter(occ, 1.5); f2 = ndimage.gaussian_filter(occ, 5)
        for p in s.parts:
            a = ndimage.map_coordinates(f1, ((p.pos + p.nrm * h * 2 - lo) / h).T, order=1)
            b = ndimage.map_coordinates(f2, ((p.pos + p.nrm * h * 5 - lo) / h).T, order=1)
            p.fx[:, 1] = np.clip(1.15 - a * 1.6 - b * 2.2, 0.25, 1)

    # ---------- output ----------
    def preview(s, path=None):
        b = s.body; col = sample(b.tex['albedo'], b.uv).astype(float)
        ortho(b.pos, b.nrm, col, path or s.dir + '/rig.png', s.bones[1:], {k: v[1] for k, v in s.sockets.items()})
        pal = np.random.default_rng(1).uniform(40, 255, (len(s.bones), 3))
        ortho(b.pos, b.nrm, b.W @ pal, (path or s.dir + '/rig.png').replace('.png', '_w.png'), s.bones[1:], S=600)

    def save(s, out, height, texsize=2048, quality=85):
        s.bake_ao()
        k = height / s.H; os.makedirs(OUT, exist_ok=True)
        allp = np.concatenate([p.pos for p in s.parts]) * k; lo, hi = allp.min(0), allp.max(0)
        blobs = []; groups = []; vo = io_ = 0; arrs = {n: [] for n in 'ipnuswf'}
        for p in s.parts:
            W = np.zeros((len(p.pos), len(s.bones))); W[:, :p.W.shape[1]] = p.W
            top = np.argsort(-W, 1)[:, :4]; w = np.take_along_axis(W, top, 1); w /= w.sum(1, keepdims=True)
            wq = np.round(w * 255).astype(int); wq[:, 0] += 255 - wq.sum(1)
            arrs['i'].append((p.idx + vo).astype(np.uint32))
            arrs['p'].append(np.round((p.pos * k - lo) / (hi - lo) * 65535).astype(np.uint16))
            arrs['n'].append(np.concatenate([np.round(p.nrm * 127), np.zeros((len(p.pos), 1))], 1).astype(np.int8))
            arrs['u'].append(np.round(np.clip(p.uv, 0, 1) * 65535).astype(np.uint16))
            arrs['s'].append(top.astype(np.uint8)); arrs['w'].append(wq.astype(np.uint8))
            arrs['f'].append(np.round(np.clip(p.fx, 0, 1) * 255).astype(np.uint8))
            ts = texsize if p is s.body else min(1024, texsize)
            base = f'{out}_{p.name}'
            for key, sz in (('albedo', ts), ('normal', ts), ('mr', min(ts, 1024))):
                im = p.tex[key]
                if im.width > sz: im = im.resize((sz, sz), Image.LANCZOS)
                im.save(f'{OUT}/{base}_{key}.webp', quality=quality if key != 'normal' else 88)
            groups.append(dict(name=p.name, start=io_, count=len(p.idx), tex=base, **getattr(p, 'mat', {})))
            vo += len(p.pos); io_ += len(p.idx)
        r3 = lambda v: [round(float(x), 4) for x in np.asarray(v) * k]
        hdr = dict(nv=vo, ni=io_, lo=lo.tolist(), hi=hi.tolist(), size=height, groups=groups,
                   bones=[dict(name=b['name'], parent=b['parent'], pos=r3(b['head']), tail=r3(b['tail'])) for b in s.bones],
                   sockets={n: dict(bone=b, pos=r3(p)) for n, (b, p) in s.sockets.items()},
                   weak=[dict(r=w['r'] * k, label=w['label']) for w in s.weak], meta=s.meta)
        hb = json.dumps(hdr).encode(); hb += b' ' * (-len(hb) % 4)
        data = b'BOS2' + struct.pack('<I', len(hb)) + hb
        for n in 'ipnuswf':
            bb = np.concatenate(arrs[n]).tobytes(); data += bb + b'\0' * (-len(bb) % 4)
        open(f'{OUT}/{out}.bin', 'wb').write(gzip.compress(data, 9))
        tot = sum(os.path.getsize(f) for f in glob.glob(f'{OUT}/{out}[._]*'))
        print(f'{out}: {vo} verts {io_ // 3} tris {len(s.bones)} bones {tot / 1e6:.1f} MB')

def load_stamp(name, src, tris=3000, rot=(0, 0, 0), crop=None):
    """Load a prop normalized to unit height, base centered at origin."""
    d = load_asset('st_' + name, src, tris); m = np.load(d + '/mesh.npz')
    R = Rot.from_euler('xyz', rot, degrees=True).as_matrix(); p = m['pos'] @ R.T; idx = m['idx'].reshape(-1, 3); uv = m['uv']; weld = m['weld']
    if crop is not None:
        lo, hi = p.min(0), p.max(0); keep = crop((p - lo) / (hi - lo)); idx = idx[keep[idx].all(1)]
        used, inv = np.unique(idx, return_inverse=True); p, uv, weld, idx = p[used], uv[used], weld[used], inv.reshape(-1, 3)
    lo, hi = p.min(0), p.max(0); c = (lo + hi) / 2; c[1] = lo[1]
    return dict(pos=(p - c) / (hi[1] - lo[1]), idx=idx.ravel(), uv=uv, weld=np.unique(weld, return_inverse=True)[1], tex=load_tex(d))

def horn_geo(L=1.0, r=0.2, bend=0.4, flat=1.0, seg=14, sides=12, rough=0.12, seed=0, ridge=0.0):
    """Organic tapered horn along +Y, bending toward +Z. Returns a stamp-like dict (no tex)."""
    rng = np.random.default_rng(seed); t = np.linspace(0, 1, seg + 1)
    ang = np.linspace(0, 2 * np.pi, sides + 1)
    T, A = np.meshgrid(t, ang, indexing='ij')
    rad = r * (1 - T) ** 0.85 + 0.002
    rad = rad * (1 + 0.25 * np.exp(-T * 8)) * (1 + ridge * np.sin(T * 40))
    q = np.stack([np.cos(A) * 1.5, T * 5, np.sin(A) * 1.5], -1).reshape(-1, 3)
    rad = rad * (1 + rough * fbm3(q, 1.3, seed).reshape(T.shape) * 1.5)
    cy = T * L; cz = bend * L * T ** 2
    # frame tilt
    dz = 2 * bend * T; n = np.sqrt(1 + dz ** 2); ty, tz = 1 / n, dz / n
    x = np.cos(A) * rad * flat; o = np.sin(A) * rad
    pos = np.stack([x, cy - o * tz, cz + o * ty], -1).reshape(-1, 3)
    uv = np.stack([A / (2 * np.pi), 1 - T], -1).reshape(-1, 2)
    i = np.arange(seg)[:, None] * (sides + 1) + np.arange(sides)[None]; i = i.ravel()
    idx = np.stack([i, i + sides + 1, i + 1, i + 1, i + sides + 1, i + sides + 2], 1).ravel()
    weld = (np.round(T * seg) * sides + np.round(A / (2 * np.pi) * sides) % sides).astype(int).ravel()
    return dict(pos=pos, idx=idx, uv=uv * [0.999, 0.999], weld=weld)

def blob_geo(seed=0, n=16, rough=0.25, f=1.5):
    """Lumpy unit blob centered at y=0.5."""
    th = np.linspace(0, np.pi, n + 1); ph = np.linspace(0, 2 * np.pi, n * 2 + 1); T, A = np.meshgrid(th, ph, indexing='ij')
    d = np.stack([np.sin(T) * np.cos(A), np.cos(T), np.sin(T) * np.sin(A)], -1).reshape(-1, 3)
    rr = 0.5 * (1 + rough * fbm3(d, f, seed)); pos = d * rr[:, None] + [0, 0.5, 0]
    uv = np.stack([A / (2 * np.pi), T / np.pi], -1).reshape(-1, 2) * 0.999
    w = n * 2 + 1; i = (np.arange(n)[:, None] * w + np.arange(n * 2)[None]).ravel()
    idx = np.stack([i, i + 1, i + w, i + 1, i + w + 1, i + w], 1).ravel()
    _, weld = np.unique(np.round(d, 5), axis=0, return_inverse=True)
    return dict(pos=pos, idx=idx, uv=uv, weld=weld.ravel())

def pbr(folder):
    """Load an ambientCG or polyhaven texture folder as a tex dict."""
    fs = glob.glob(folder + '/**/*.jpg', recursive=True) + glob.glob(folder + '/**/*.png', recursive=True)
    pick = lambda *ks: next((f for k in ks for f in sorted(fs) if k in os.path.basename(f).lower()), None)
    c = Image.open(pick('_color', 'diff')).convert('RGB').resize((1024, 1024)); n = Image.open(pick('normalgl', 'nor_gl')).convert('RGB').resize((1024, 1024))
    r = pick('rough'); r = Image.open(r).convert('L').resize((512, 512)) if r else Image.new('L', (512, 512), 160)
    ao = pick('ambientocclusion', '_ao'); ao = Image.open(ao).convert('L').resize((512, 512)) if ao else Image.new('L', (512, 512), 255)
    return dict(albedo=c, normal=n, mr=Image.merge('RGB', (ao, r, Image.new('L', (512, 512), 0))))
