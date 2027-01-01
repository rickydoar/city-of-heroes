"""Rigs a static creature mesh: manual joint placement + geodesic voxel skinning.
Author space: +Y up, +Z forward, +X = creature's left, feet on y=0. Output faces -Z.
"""
import numpy as np, json, gzip, struct, os, sys, math
from PIL import Image, ImageDraw
from scipy import ndimage, sparse
from scipy.sparse import csgraph
from scipy.spatial import cKDTree

W = '/tmp/assets/w'
OUT = os.path.join(os.path.dirname(__file__), '../../../public/monsters/models')

def load(name, yaw=0, height=2.0, length=None, lod='hi', ref=None):
    d = dict(np.load(f'{W}/{name}/{lod}.npz'))
    a = math.radians(yaw); c, s = math.cos(a), math.sin(a)
    R = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]], np.float32)
    P = d['P'] @ R.T; N = d['N'] @ R.T
    if ref is None:
        lo, hi = P.min(0), P.max(0); ext = hi - lo
        k = (length / ext[2]) if length else (height / ext[1])
        ref = (np.array([(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2]), k)
    d['P'] = (P - ref[0]) * ref[1]; d['N'] = N; d['ref'] = ref
    return d

def views(name, d, bones=None, out=None, S=700, only=None):
    P, N, U = d['P'], d['N'], d['U']
    tex = np.asarray(Image.open(f'{W}/{name}/albedo.png').convert('RGB').resize((512, 512)))
    col = tex[np.clip((U[:, 1] * 512).astype(int), 0, 511), np.clip((U[:, 0] * 512).astype(int), 0, 511)].astype(float)
    lo, hi = P.min(0), P.max(0); span = (hi - lo).max() * 1.12; ctr = (lo + hi) / 2
    sheet = Image.new('RGB', (S * 3, S), (25, 25, 28))
    for vi, (h, v, dep, sgn, lab) in enumerate([(2, 1, 0, 1, 'side z->'), (0, 1, 2, 1, 'front x->'), (0, 2, 1, 1, 'top x-> z^')]):
        x0 = ctr[h] - span / 2; y0 = ctr[v] - span / 2
        f = lambda a, b: ((a - x0) / span * S, S - (b - y0) / span * S)
        img = np.full((S, S, 3), 25, np.uint8)
        px, py = f(P[:, h], P[:, v]); px = px.astype(int); py = py.astype(int)
        o = np.argsort(P[:, dep] * sgn); sh = (0.45 + 0.75 * np.clip(N[:, dep] * 0.7 + N[:, 1] * 0.4, 0, 1))[:, None]
        cc = np.clip(col * sh + 15, 0, 255).astype(np.uint8)
        for dx in (0, 1, 2):
            for dy in (0, 1, 2):
                img[np.clip(py[o] + dy, 0, S - 1), np.clip(px[o] + dx, 0, S - 1)] = cc[o]
        im = Image.fromarray(img); dr = ImageDraw.Draw(im)
        st = 0.1 if span < 3 else 0.2
        for i in range(int(x0 / st) - 1, int((x0 + span) / st) + 1):
            X = f(i * st, 0)[0]; major = i % 5 == 0
            for yy in range(0, S, 6 if not major else 1): dr.point((X, yy), fill=(200, 200, 90) if major else (120, 120, 120))
            if True: dr.text((X + 1, S - 12), f'{i*st:.1f}', fill='yellow')
        for i in range(int(y0 / st) - 1, int((y0 + span) / st) + 1):
            Y = f(0, i * st)[1]; major = i % 5 == 0
            for xx in range(0, S, 6 if not major else 1): dr.point((xx, Y), fill=(200, 200, 90) if major else (120, 120, 120))
            if True: dr.text((1, Y - 5), f'{i*st:.1f}', fill='yellow')
        dr.text((S // 2, 4), lab, fill='white')
        if bones:
            for b in bones:
                if b.get('skip'): continue
                a = f(b['p'][h], b['p'][v]); e = f(b['e'][h], b['e'][v])
                c = (255, 60, 60) if b['p'][0] > 0.02 or b['e'][0] > 0.02 else (60, 160, 255) if b['e'][0] < -0.02 else (80, 255, 80)
                dr.line([a, e], fill=c, width=2); dr.ellipse([a[0] - 3, a[1] - 3, a[0] + 3, a[1] + 3], fill='white')
                if vi == 0 and not b['n'].endswith('R') and not 'R' in b['n'][-2:]: dr.text((a[0] + 4, a[1] - 4), b['n'], fill='white')
        sheet.paste(im, (vi * S, 0))
        if only is not None and vi in only: im.save((out or f'/tmp/shots/v_{name}.jpg').replace('.jpg', f'_{vi}.jpg'), quality=85)
    sheet.save(out or f'/tmp/shots/v_{name}.jpg', quality=85)

class Rig:
    def __init__(s): s.b = []; s.ix = {}; s.meta = {'sockets': {}}
    def add(s, n, parent, p, e=None, r=1.0, skip=False):
        s.ix[n] = len(s.b); s.b.append(dict(n=n, par=parent, p=np.array(p, float), e=None if e is None else np.array(e, float), r=r, skip=skip)); return s
    def chain(s, names, parent, pts, r=1.0):
        for i, n in enumerate(names):
            s.add(n, parent if i == 0 else names[i - 1], pts[i], pts[i + 1], r[i] if isinstance(r, (list, tuple)) else r)
        return s
    def sym(s, names, parent, pts, r=1.0, right=None):
        """pts given for the left (+x) side; names use {} for L/R"""
        s.chain([n.format('L') for n in names], parent.format('L'), pts, r)
        s.chain([n.format('R') for n in names], parent.format('R'), right or [(-p[0], p[1], p[2]) for p in pts], r)
        return s
    def mask(s, names, fn):
        for n in names: s.b[s.ix[n]]['mask'] = fn
        return s
    def sock(s, n, b, p): s.meta['sockets'][n] = (b, p)

def seg_dist(X, a, b):
    ab = b - a; t = np.clip(((X - a) @ ab) / max(ab @ ab, 1e-9), 0, 1)
    return np.linalg.norm(X - (a + t[:, None] * ab), axis=1)

def skin(d, rig, soft=0.3, smooth=10, bridge=0.012, euclid=False, **_):
    """Geodesic skinning over the welded surface graph."""
    _, first, wv = np.unique(d['W'], return_index=True, return_inverse=True); n = len(first)
    X = d['P'][first].astype(np.float64); T = wv[d['I'].reshape(-1, 3)]
    ext = (X.max(0) - X.min(0)).max()
    e = np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]])
    tree = cKDTree(X)
    # bridge tiny cracks and nearby shells
    dd, nb = tree.query(X, k=6, distance_upper_bound=ext * bridge)
    src = np.repeat(np.arange(n), 6).reshape(-1, 6); ok = (nb < n) & (nb != src)
    e2 = np.stack([src[ok], nb[ok]], 1)
    E_all = np.concatenate([e, e2]); L = np.linalg.norm(X[E_all[:, 0]] - X[E_all[:, 1]], axis=1) + 1e-6
    G = sparse.coo_matrix((L, (E_all[:, 0], E_all[:, 1])), shape=(n, n)).tocsr(); G = G.maximum(G.T)
    ncomp, comp = csgraph.connected_components(G, directed=False)
    act = [i for i, b in enumerate(rig.b) if not b['skip']]
    E = np.stack([seg_dist(X, rig.b[i]['p'], rig.b[i]['e']) for i in act])
    Mk = np.zeros_like(E)
    for k, i in enumerate(act):
        m = rig.b[i].get('mask')
        if m is not None: Mk[k] = m(X) * ext
    R = np.array([rig.b[i]['r'] for i in act])[:, None]
    En = (E + Mk) / R
    owner = En.argmin(0)
    D = np.empty_like(E)
    for k, i in enumerate(act if not euclid else []):
        b = rig.b[i]; Lb = np.linalg.norm(b['e'] - b['p'])
        S = b['p'] + np.linspace(0.1, 0.9, 12)[:, None] * (b['e'] - b['p'])
        dist, _ = tree.query(S)
        rad = np.clip(np.median(dist), ext * 0.01, ext * 0.15)
        seeds = np.nonzero((E[k] < rad * 1.5 + ext * 0.005) & (owner == k))[0]
        if len(seeds) < 5: seeds = np.argsort(En[k])[:20]
        g = csgraph.dijkstra(G, indices=seeds, min_only=True, limit=ext * 0.7)
        g = g + rad
        unreach = np.isinf(g)
        # components with no seed at all fall back to euclid
        D[k] = np.where(unreach, ext + E[k], np.maximum(g, E[k]))
    if euclid: D = E.copy()
    lost = (D.min(0) >= ext)
    D[:, lost] = E[:, lost]
    D = (D + Mk) / R
    dmin = D.min(0); scale = ext * 0.012
    V = np.exp(-(D - dmin) / (soft * np.minimum(dmin, ext * 0.15) * 0.6 + scale)).T
    V[V < 0.02] = 0
    Adj = sparse.coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(n, n)).tocsr(); Adj = ((Adj + Adj.T) > 0).astype(float) + sparse.eye(n)
    Adj = sparse.diags(1 / np.asarray(Adj.sum(1)).ravel()) @ Adj
    if euclid:
        _, nb2 = tree.query(X, k=12); V = V[nb2].mean(1)
    for _ in range(smooth): V = Adj @ V
    V = np.asarray(V)[wv]
    top = np.argsort(-V, 1)[:, :4]; tw = np.take_along_axis(V, top, 1); tw /= tw.sum(1, keepdims=True)
    return np.array(act)[top], tw

def bake_ao(d, res=96, rays=24):
    """Per-vertex ambient occlusion and thinness from a voxel occupancy grid."""
    P, N = d['P'].astype(np.float64), d['N'].astype(np.float64); I = d['I'].reshape(-1, 3)
    ext = (P.max(0) - P.min(0)).max(); h = ext / res; lo = P.min(0) - 2 * h; dims = np.ceil((P.max(0) - lo) / h).astype(int) + 3
    occ = np.zeros(dims, bool); A, B, C = P[I[:, 0]], P[I[:, 1]], P[I[:, 2]]
    for u, v in [(0, 0), (1, 0), (0, 1), (.5, 0), (0, .5), (.5, .5), (.33, .33), (.2, .2), (.6, .2), (.2, .6)]:
        q = ((A + (B - A) * u + (C - A) * v - lo) / h).astype(int); occ[q[:, 0], q[:, 1], q[:, 2]] = True
    rng = np.random.default_rng(1)
    k = np.arange(rays) + 0.5; phi = np.arccos(1 - 2 * k / rays); th = np.pi * (1 + 5 ** 0.5) * k
    dirs = np.stack([np.cos(th) * np.sin(phi), np.cos(phi), np.sin(th) * np.sin(phi)], 1)
    def look(X):
        q = ((X - lo) / h).astype(int); ok = ((q >= 0) & (q < dims)).all(1); q = np.clip(q, 0, dims - 1)
        return occ[q[:, 0], q[:, 1], q[:, 2]] & ok
    o = P + N * h * 1.8; acc = np.zeros(len(P)); wsum = np.zeros(len(P))
    steps = [1.5, 3, 5, 8, 12, 17]
    for dv in dirs:
        w = np.clip(N @ dv, 0, None); hit = np.zeros(len(P))
        for st in steps[::-1]:
            hit = np.where(look(o + dv * h * st), 1 - st / 24, hit)
        acc += w * hit; wsum += w
    ao = 1 - acc / np.maximum(wsum, 1e-6)
    # thickness: distance through the body along -N
    thick = np.full(len(P), 12.0); found = np.zeros(len(P), bool); left = np.zeros(len(P), bool)
    for st in np.arange(1.0, 12, 0.75):
        inside = look(P - N * h * st)
        if st > 2: 
            newly = ~found & inside & left; thick[newly] = st; found |= newly
        left |= ~inside
    thin = np.clip(1 - (thick - 2) / 8, 0, 1)
    _, wv = np.unique(d['W'], return_inverse=True); n = wv.max() + 1; T = wv[I]
    e = np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]])
    Adj = sparse.coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(n, n)).tocsr(); Adj = ((Adj + Adj.T) > 0).astype(float) + sparse.eye(n)
    Adj = sparse.diags(1 / np.asarray(Adj.sum(1)).ravel()) @ Adj
    V = np.zeros((n, 2)); V[wv] = np.stack([ao, thin], 1)
    for _ in range(4): V = Adj @ V
    return V[wv]

def transfer(src, si, sw, dst):
    _, j = cKDTree(src['P']).query(dst['P']); return si[j], sw[j]

def pack(kind, rig, parts):
    """parts: list of (d, si, sw) for hi and lo"""
    rot = lambda a: np.stack([-a[..., 0], a[..., 1], -a[..., 2]], -1)
    allP = np.concatenate([rot(p[0]['P']) for p in parts]); mn, mx = allP.min(0), allP.max(0)
    bufs = {}; lods = []
    for li, (d, si, sw) in enumerate(parts):
        P = rot(d['P']); N = rot(d['N'])
        q = np.zeros((len(P), 4), np.uint16); q[:, :3] = np.round((P - mn) / (mx - mn) * 65535)
        n8 = np.zeros((len(P), 4), np.int8); n8[:, :3] = np.round(N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-6) * 127)
        if 'EX' in d: n8[:, 3] = np.round(np.clip(d['EX'], 0, 1) * 127)
        at = d.get('AT', np.tile([1.0, 0.0], (len(P), 1)))
        q[:, 3] = np.round(np.clip(at[:, 0], 0, 1) * 255) * 256 + np.round(np.clip(at[:, 1], 0, 1) * 255)
        uv = np.round(np.clip(d['U'], 0, 1) * 65535).astype(np.uint16)
        w8 = np.round(sw * 255).astype(int); w8[:, 0] += 255 - w8.sum(1); w8 = np.clip(w8, 0, 255).astype(np.uint8)
        big = len(P) > 65535
        for k, v in dict(pos=q, nrm=n8, uv=uv, si=si.astype(np.uint8), sw=w8, idx=d['I'].astype(np.uint32 if big else np.uint16)).items(): bufs[f'{k}{li}'] = v
        lods.append(dict(nv=len(P), big=big))
    layout = {}; off = 0; blob = []
    for k, v in bufs.items():
        b = np.ascontiguousarray(v).tobytes(); layout[k] = [off, v.size]; pad = (-len(b)) % 4; blob.append(b + b'\0' * pad); off += len(b) + pad
    r3 = lambda p: [round(float(-p[0]), 4), round(float(p[1]), 4), round(float(-p[2]), 4)]
    meta = dict(rig.meta); meta['sockets'] = {k: dict(b=rig.ix[b], p=r3(p)) for k, (b, p) in rig.meta['sockets'].items()}
    head = dict(lods=lods, min=mn.tolist(), max=mx.tolist(), bones=[[b['n'], rig.ix[b['par']] if b['par'] else -1, *r3(b['p'])] for b in rig.b], meta=meta, layout=layout)
    js = json.dumps(head).encode(); js += b' ' * ((-len(js)) % 4)
    os.makedirs(OUT, exist_ok=True)
    with open(f'{OUT}/{kind}.bin', 'wb') as f: f.write(gzip.compress(struct.pack('<I', len(js)) + js + b''.join(blob), 9))

def textures(name, kind, grade=None, size=2048):
    if callable(grade) and getattr(grade, 'custom', False): return grade(name, kind, size)
    a = Image.open(f'{W}/{name}/albedo.png').convert('RGB')
    n = Image.open(f'{W}/{name}/normal.png').convert('RGB') if os.path.exists(f'{W}/{name}/normal.png') else Image.new('RGB', (64, 64), (128, 128, 255))
    m = Image.open(f'{W}/{name}/mr.png').convert('RGB') if os.path.exists(f'{W}/{name}/mr.png') else Image.new('RGB', (64, 64), (255, 160, 0))
    A = np.asarray(a).astype(np.float32) / 255; Mr = np.asarray(m.resize((1024, 1024))).astype(np.float32) / 255
    if grade: A, Mr = grade(A, Mr)
    Image.fromarray((np.clip(A, 0, 1) * 255).astype(np.uint8)).resize((min(size, a.width),) * 2, Image.LANCZOS).save(f'{OUT}/{kind}_a.webp', quality=86)
    n.resize((min(size, n.width, 1024),) * 2, Image.LANCZOS).save(f'{OUT}/{kind}_n.webp', quality=88)
    Image.fromarray((np.clip(Mr, 0, 1) * 255).astype(np.uint8)).resize((512, 512)).save(f'{OUT}/{kind}_m.webp', quality=85)

def grade(sat=1.0, gain=1.0, tint=(1, 1, 1), gamma=1.0, rough=(0.35, 0.9), metal=0.0, contrast=1.0):
    def g(A, M):
        l = (A * [0.3, 0.59, 0.11]).sum(-1, keepdims=True)
        A = l + (A - l) * sat; A = np.clip(A, 0, 1) ** gamma * gain * np.array(tint)
        A = 0.4 + (A - 0.4) * contrast
        r = M[..., 1]; M = M.copy(); M[..., 1] = rough[0] + (rough[1] - rough[0]) * r; M[..., 2] *= metal; M[..., 0] = 1
        return A, M
    return g

def build(kind, name, rig, yaw=0, height=2.0, length=None, g=None, preview=False, warp=None, size=1536, srcmap=None, skinner=None, **kw):
    hi = load(name, yaw, height, length); lo = load(name, yaw, height, length, 'lo', hi['ref'])
    for b in rig.b:
        if b['e'] is None and not b['skip']:
            ch = [c for c in rig.b if c['par'] == b['n']]; b['e'] = ch[0]['p'] if ch else b['p'] + [0, 0.1, 0]
    if preview: views(name, hi, rig.b, f'/tmp/shots/r_{kind}.jpg'); return
    if skinner: si, sw = skinner(hi); li, lw = transfer(hi, si, sw, lo)
    elif srcmap:
        M = {k: rig.ix[v] for k, v in srcmap.items() if k in json.load(open(f'{W}/{name}/bones.json'))}
        si, sw = src_skin(name, hi, M); li, lw = src_skin(name, lo, M)
    else:
        si, sw = skin(hi, rig, **kw); li, lw = transfer(hi, si, sw, lo)
    hi['AT'] = bake_ao(hi); lo['AT'] = hi['AT'][cKDTree(hi['P']).query(lo['P'])[1]]
    ext = rig.meta.get('ext', {})
    hi['EX'] = extremity(hi, si, sw, rig); rig.meta['ext'] = ext; lo['EX'] = extremity(lo, li, lw, rig)
    parts = [(hi, si, sw), (lo, li, lw)]
    if warp: parts = [warp(d, i, w, rig, bool(k)) or (d, i, w) for k, (d, i, w) in enumerate(parts)]
    pack(kind, rig, parts); textures(name, kind, g or grade(), size)
    print(kind, 'ok', os.path.getsize(f'{OUT}/{kind}.bin') // 1024, 'KB')

def biped(r, hip, spine, chest, neck, head, top, sh, el, wr, hand, hp, kn, an, toe, jaw=None, clav=None, rr=(1.3, 1.3, 1.4)):
    r.add('root', None, (0, 0, 0), skip=True)
    r.add('hips', 'root', hip, spine, rr[0]); r.add('spine', 'hips', spine, chest, rr[1]); r.add('chest', 'spine', chest, neck, rr[2])
    r.add('neck', 'chest', neck, head, 0.9); r.add('head', 'neck', head, top, 1.1)
    if jaw: r.add('jaw', 'head', jaw[0], jaw[1], 0.8)
    r.sym(['arm{}', 'fore{}', 'hand{}'], 'chest', [sh, el, wr, hand], [1, 1, 1.1])
    r.sym(['thigh{}', 'shin{}', 'foot{}'], 'hips', [hp, kn, an, toe], [1.1, 1, 1])
    r.meta.update(rig='biped', hipY=hip[1], ext={'fore': (0, 0.6), 'hand': (0.6, 1), 'shin': (0, 0.6), 'foot': (0.6, 1)})
    r.sock('chest', 'chest', (chest[0], chest[1] + 0.1, chest[2] + 0.12)); r.sock('head', 'head', top)
    r.sock('mouth', 'head', (0, head[1] + 0.02, head[2] + 0.12)); r.sock('back', 'chest', (0, chest[1] + 0.1, chest[2] - 0.12))
    m = [(a + b) / 2 for a, b in zip(wr, hand)]; r.sock('handL', 'handL', m); r.sock('handR', 'handR', (-m[0], m[1], m[2]))
    return r

def src_bones(name, d, yaw=0):
    a = math.radians(yaw); c, s = math.cos(a), math.sin(a)
    R = np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])
    B = json.load(open(f'{W}/{name}/bones.json'))
    return {k: (np.array([p[0], p[2], -p[1]]) @ R.T - d['ref'][0]) * d['ref'][1] for k, (p, _) in B.items()}

def src_skin(name, d, mapping):
    """Reuses the source rig's weights. mapping: source bone -> our bone; unmapped bones inherit from their parent."""
    B = json.load(open(f'{W}/{name}/bones.json')); G = json.load(open(f'{W}/{name}/groups.json'))
    def res(g):
        while g is not None and g not in mapping: g = B[g][1] if g in B else None
        return mapping.get(g, 1)
    M = np.array([res(g) for g in G]); nb = max(mapping.values()) + 1
    gi, gw = M[d['GI']], d['GW']; V = np.zeros((len(gi), nb))
    for j in range(4): np.add.at(V, (np.arange(len(gi)), gi[:, j]), gw[:, j])
    V[V.sum(1) == 0, 1] = 1
    top = np.argsort(-V, 1)[:, :4]; tw = np.take_along_axis(V, top, 1); tw /= tw.sum(1, keepdims=True)
    return top, tw

def extremity(d, si, sw, rig):
    """0 at the torso, rising to 1 toward hands, feet, tail and wing tips."""
    amt = rig.meta.pop('ext', {})
    val = np.zeros(len(d['P'])); X = d['P']
    for i, b in enumerate(rig.b):
        e = amt.get(b['n'].rstrip('LR') if b['n'] not in amt else b['n'])
        if e is None or b['e'] is None: continue
        ab = b['e'] - b['p']; t = np.clip(((X - b['p']) @ ab) / max(ab @ ab, 1e-9), 0, 1)
        w = (sw * (si == i)).sum(1); val += w * (e[0] + (e[1] - e[0]) * t)
    return np.clip(val, 0, 1)

def trace_limbs(d, core, count, segs=4, tips=None, sep=0.35, minlen=0.3):
    """Finds limbs leaving a core region. core(X)->bool. Returns [(points[segs+1], mask_fn)] and a per-vertex limb id."""
    _, first, wv = np.unique(d['W'], return_index=True, return_inverse=True); n = len(first)
    X = d['P'][first].astype(float); T = wv[d['I'].reshape(-1, 3)]
    e = np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]]); tree = cKDTree(X)
    ext = np.ptp(X, 0).max(); dd, nb = tree.query(X, k=5, distance_upper_bound=ext * 0.01)
    s = np.repeat(np.arange(n), 5).reshape(-1, 5); ok = (nb < n) & (nb != s); e = np.concatenate([e, np.stack([s[ok], nb[ok]], 1)])
    L = np.linalg.norm(X[e[:, 0]] - X[e[:, 1]], axis=1) + 1e-6
    G = sparse.coo_matrix((L, (e[:, 0], e[:, 1])), shape=(n, n)).tocsr(); G = G.maximum(G.T)
    C = core(X); D = csgraph.dijkstra(G, indices=np.nonzero(C)[0], min_only=True); D[np.isinf(D)] = -1
    out = ~C; keep = out[e[:, 0]] & out[e[:, 1]]; e2 = e[keep]; L2 = L[keep]
    G2 = sparse.coo_matrix((L2, (e2[:, 0], e2[:, 1])), shape=(n, n)).tocsr(); G2 = G2.maximum(G2.T)
    if tips is None:
        tips = []; cand = D.copy(); cand[D < minlen] = -1
        while len(tips) < count:
            i = cand.argmax()
            if cand[i] < 0: break
            g = csgraph.dijkstra(G2, indices=i, limit=sep); near = np.isfinite(g); cand[near] = -1; cand[i] = -1
            if near.sum() > 150: tips.append(i)
    else: tips = [tree.query(t)[1] for t in tips]
    _, _, src = csgraph.dijkstra(G2, indices=tips, min_only=True, return_predecessors=True)
    lab = np.full(n, -1)
    for k, t in enumerate(tips): lab[src == t] = k
    limbs = []
    for k, t in enumerate(tips):
        m = lab == k; Dm = D[t]; pts = []
        for q in np.linspace(0.05, 0.95, segs + 1):
            sel = m & (np.abs(D - q * Dm) < Dm * 0.07)
            pts.append(X[sel].mean(0) if sel.sum() > 2 else X[t])
        limbs.append(np.array(pts))
    return limbs, X, lab, D

def limb_skin(d, X, lab, D, chains, core_w, blend=0.12, smooth=6):
    """Weights each traced limb along its chain by geodesic distance. core_w(P)->(idx[n,2], w[n,2])."""
    tree = cKDTree(X); j = tree.query(d['P'])[1]; L, Dj = lab[j], D[j]
    nb = 1 + max(max(c) for c in chains); nb = max(nb, 64); V = np.zeros((len(j), nb)); ar = np.arange(len(j))
    ci, cw = core_w(d['P']); f = np.zeros(len(j))
    for k, ch in enumerate(chains):
        m = L == k
        if not m.any(): continue
        Dm = D[lab == k].max(); S = len(ch); t = np.clip(Dj[m] / Dm, 0, 1) * S - 0.5
        a = np.clip(np.floor(t), 0, S - 1).astype(int); b = np.clip(a + 1, 0, S - 1); u = np.clip(t - a, 0, 1)
        ff = np.clip(Dj[m] / (Dm * blend * 2), 0, 1); f[m] = ff; ch = np.array(ch)
        np.add.at(V, (ar[m], ch[a]), (1 - u) * ff); np.add.at(V, (ar[m], ch[b]), u * ff)
    for q in range(ci.shape[1]): np.add.at(V, (ar, ci[:, q]), cw[:, q] * (1 - f))
    _, first, wv = np.unique(d['W'], return_index=True, return_inverse=True); n = len(first); T = wv[d['I'].reshape(-1, 3)]
    e = np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]])
    Adj = sparse.coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(n, n)).tocsr(); Adj = ((Adj + Adj.T) > 0).astype(float) + sparse.eye(n)
    Adj = sparse.diags(1 / np.asarray(Adj.sum(1)).ravel()) @ Adj; V = V[first]
    if euclid:
        _, nb2 = tree.query(X, k=12); V = V[nb2].mean(1)
    for _ in range(smooth): V = Adj @ V
    V = np.asarray(V)[wv]; top = np.argsort(-V, 1)[:, :4]; tw = np.take_along_axis(V, top, 1); tw /= tw.sum(1, keepdims=True)
    return top, tw
