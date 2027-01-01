"""Rig the Grab3D kraken (/tmp/cc0/m/kraken.glb) and write a skinned GLB plus runtime hints.

Usage: python3 kraken_rig.py [--debug]
Input:  /tmp/work/kraken/{mesh.npz,albedo.png,normal.png,mr.png} (see prep.sh; recreated if missing)
Output: /tmp/work/kraken_rigged.glb (glTF space, faces +Z, Y up, feet on y=0, height 10)
        /tmp/work/kraken_info.json  (runtime model space: x_rt=-x_gltf, z_rt=-z_gltf, fractions of height)
--debug also dumps /tmp/work/kraken/rig_debug.npz with the skin data and a test pose.
"""
import io, json, os, struct, sys
import numpy as np
from PIL import Image
from scipy import ndimage, sparse
from scipy.sparse.csgraph import connected_components, dijkstra
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation as Rot

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import normalize
from rig import load_asset, nrmz

SRC = '/tmp/cc0/m/kraken.glb'
OUT_GLB = '/tmp/work/kraken_rigged.glb'
OUT_INFO = '/tmp/work/kraken_info.json'
H = 10.0  # authoring and output height; the runtime rescales anyway
NB = 5    # bones per tentacle

# Landmarks in glTF space at height 10, bbox-centered in x/z.
HIPS = np.array([-0.4, 5.0, 0.8])
CHEST = np.array([-0.4, 6.0, 0.4])
HEAD = np.array([-0.4, 7.6, -1.3])   # joint driving the upper mantle
HEAD_TIP = np.array([-0.5, 9.3, -3.2])
CORE = np.array([-0.4, 5.3, 0.9])    # where the arms converge
EYE_L = np.array([0.94, 6.75, 1.24])  # creature's left is +X in glTF
EYE_R = np.array([-1.69, 6.79, 1.25])
MOUTH = np.array([-0.4, 5.0, 2.5])    # no sculpted mouth: front of the arm crown below the eyes


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def mesh_graph(P, T):
    e = np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]])
    L = np.linalg.norm(P[e[:, 0]] - P[e[:, 1]], axis=1) + 1e-6
    G = sparse.coo_matrix((L, (e[:, 0], e[:, 1])), shape=(len(P),) * 2).tocsr()
    return G.maximum(G.T).tocsr()


def diffuse(A, X, n):
    for _ in range(n):
        X = A @ X
    return X


def resample(pts, n):
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(pts, axis=0), axis=1))])
    q = np.linspace(0, s[-1], n)
    return np.stack([np.interp(q, s, pts[:, k]) for k in range(3)], 1), s


def segment(P, G):
    """Geodesic distance from the head and one label per arm."""
    D = dijkstra(G, directed=False, indices=np.where(P[:, 1] > 6.5)[0], min_only=True)
    idx = np.where(D > 4.2)[0]
    _, l = connected_components(G[idx][:, idx])
    cnt = np.bincount(l)
    big = [i for i in np.argsort(-cnt) if cnt[i] > 300]
    lab = -np.ones(len(P), int)
    for j, i in enumerate(big):
        lab[idx[l == i]] = j
    _, _, src = dijkstra(G, directed=False, indices=np.where(lab >= 0)[0], min_only=True, return_predecessors=True)
    return D, lab[src], len(big)


def centerline(P, D, m):
    """Centerline of one arm from centroids of geodesic bands. Fused loops get a line through the loop."""
    ds = np.arange(1.0, D[m].max(), 0.25)
    pts, dd = [], []
    for a in ds:
        k = m & (np.abs(D - a) < 0.3)
        if k.sum() > 4:
            pts.append(P[k].mean(0)); dd.append(a)
    pts, dd = np.array(pts), np.array(dd)
    sm = ndimage.gaussian_filter1d(pts, 1.5, axis=0, mode='nearest')
    sm[-1] = 0.5 * (sm[-1] + pts[-1])
    return sm, dd


def build(P, T):
    G = mesh_graph(P, T)
    A = (G > 0).astype(float) + sparse.eye(len(P))
    A = (sparse.diags(1 / np.asarray(A.sum(1)).ravel()) @ A).tocsr()
    D, lab, n = segment(P, G)
    Ds = diffuse(A, D, 10)

    arms = []
    for j in range(n):
        m = lab == j
        pts, dd = centerline(P, Ds, m)
        # root: where the arm leaves the crown
        r = np.linalg.norm((pts - CORE) * [1, 1.3, 1], axis=1)
        out = np.where((r > 1.75) & (dd > 1.6))[0]
        k0 = out[0] if len(out) else 0
        k0 = min(k0, len(pts) // 3)
        pts, dd = pts[k0:], dd[k0:]
        _, s = resample(pts, 2)
        cen = P[m & (Ds > dd[0])].mean(0)
        arms.append(dict(j=j, pts=pts, dd=dd, s=s, cen=cen, n=int((m & (Ds > dd[0])).sum())))

    # Merge the closest pair of arms (preferring thin ones) until at most 8 chains remain.
    groups = [[a] for a in arms]
    gc = lambda g: np.mean([a['cen'] for a in g], 0)
    gn = lambda g: sum(a['n'] for a in g)
    while len(groups) > 8:
        best = min(((np.linalg.norm(gc(groups[a]) - gc(groups[b])) * (gn(groups[a]) + gn(groups[b])), a, b)
                    for a in range(len(groups)) for b in range(a + 1, len(groups))))
        _, a, b = best
        groups[a] += groups.pop(b)

    chains = []
    for g in groups:
        line = np.mean([resample(a['pts'], 40)[0] for a in g], 0)
        joints, _ = resample(line, NB + 1)
        c = gc(g)
        d = c - CORE
        chains.append(dict(arms=g, joints=joints, cen=c, dir=d, ang=np.arctan2(d[2], d[0])))
    # Order around the body, starting at the front.
    chains.sort(key=lambda c: (c['ang'] - np.pi / 2 + 0.3) % (2 * np.pi))

    bones = [('hips', -1, HIPS), ('chest', 0, CHEST), ('head', 1, HEAD)]

    # Body weights along the hips -> chest -> head axis.
    # chest takes the face and lower mantle, head the upper mantle
    wc = smoothstep(CHEST[1] - 0.8, CHEST[1] + 0.6, P[:, 1] - 0.15 * (P[:, 2] - CHEST[2]))
    wh = smoothstep(-1.1, 1.1, (P - HEAD) @ nrmz(HEAD_TIP - HEAD))
    body = np.stack([1 - wc, wc * (1 - wh), wc * wh], 1)

    nc = len(chains)
    share = np.zeros((len(P), nc + 1)); share[:, nc] = 1  # last column: body
    along = np.zeros((len(P), nc))
    for ci, c in enumerate(chains):
        b0 = len(bones)
        for k in range(NB):
            bones.append((f'tent{ci}_{k}', b0 + k - 1 if k else 0, c['joints'][k]))
        for a in c['arms']:
            m = lab == a['j']
            L = a['s'][-1]
            # arc length along the arm; negative inside the root
            slope = L / (a['dd'][-1] - a['dd'][0])
            s = np.interp(Ds[m], a['dd'], a['s']) + np.minimum(Ds[m] - a['dd'][0], 0) * slope
            f = s / L * NB  # in bone units
            amt = smoothstep(-0.8, 1.0, f)
            # the underside hub where all arms meet stays with the body
            hub = np.linalg.norm((P[m] - CORE)[:, [0, 2]], axis=1)
            amt = amt * np.maximum(smoothstep(0.5, 1.6, hub), smoothstep(2.6, 3.4, CORE[1] - P[m, 1]))
            share[m, ci] = amt; share[m, nc] = 1 - amt
            along[m, ci] = f
    # Widen the blend between neighbouring arms, carrying each arm's parameter across the seam.
    X = diffuse(A, np.concatenate([share, along * share[:, :nc]], 1), 150)
    share, along = X[:, :nc + 1], X[:, nc + 1:] / np.maximum(X[:, :nc], 1e-9)
    # where several arms overlap, give the overlap back to the body
    mix = share[:, :nc].sum(1) - share[:, :nc].max(1)
    keep = 1 - smoothstep(0.1, 0.6, mix) * 0.6
    share[:, :nc] *= keep[:, None]
    share[:, nc] = 1 - share[:, :nc].sum(1)
    W = np.zeros((len(P), 3 + NB * nc))
    W[:, :3] = body * share[:, nc:]
    rows = np.arange(len(P))
    for ci in range(nc):
        x = np.clip(along[:, ci] - 0.5, 0, NB - 1)
        i0 = np.minimum(x.astype(int), NB - 2)
        fr = x - i0
        fr = 0.5 * fr + 0.5 * fr * fr * (3 - 2 * fr)
        W[rows, 3 + ci * NB + i0] = (1 - fr) * share[:, ci]
        W[rows, 4 + ci * NB + i0] = fr * share[:, ci]
    W = diffuse(A, W, 20)
    # keep 4 influences; subtracting the 5th keeps the cut continuous across edges
    top = np.argsort(-W, 1)[:, :5]
    w = np.take_along_axis(W, top, 1)
    w = np.maximum(w[:, :4] - np.maximum(w[:, 4:], 0.005), 0); top = top[:, :4]
    w /= w.sum(1, keepdims=True)
    top[w == 0] = 0
    return bones, chains, top, w


def pose_mats(bones, rots):
    M = []
    for i, (name, par, p) in enumerate(bones):
        L = np.eye(4)
        if name in rots:
            R = rots[name]
            L[:3, :3] = R; L[:3, 3] = p - R @ p
        M.append(L if par < 0 else M[par] @ L)
    return np.array(M)


def skin_pose(P, top, w, M):
    T = (M[top] * w[..., None, None]).sum(1)
    return np.einsum('vij,vj->vi', T[:, :3, :3], P) + T[:, :3, 3]


def curl(chains, which, deg=60, yaw=0.0):
    """Same lift convention as the runtime kraken animator, in glTF space."""
    rots = {}
    gains = np.array([1.6, 1.6, 0.6, 0.6, 0.6]); gains /= gains.sum()
    for ci in which:
        a = chains[ci]['ang']
        axis = np.array([-np.sin(a), 0, np.cos(a)])
        for k in range(NB):
            R = Rot.from_rotvec(axis * np.radians(deg) * gains[k]) * Rot.from_rotvec([0, np.radians(yaw) / NB, 0])
            rots[f'tent{ci}_{k}'] = R.as_matrix()
    return rots


# ---------------- GLB ----------------
def textures(d):
    """Original embedded images when available, else re-encoded PNGs."""
    names = ['albedo', 'normal', 'mr']
    if os.path.exists(SRC):
        b = open(SRC, 'rb').read(); l = struct.unpack('<I', b[12:16])[0]
        j = json.loads(b[20:20 + l]); blob = b[28 + l:]
        m = j['materials'][0]; p = m['pbrMetallicRoughness']
        out = []
        for t in (p['baseColorTexture'], m['normalTexture'], p['metallicRoughnessTexture']):
            im = j['images'][j['textures'][t['index']]['source']]
            bv = j['bufferViews'][im['bufferView']]; o = bv.get('byteOffset', 0)
            out.append((blob[o:o + bv['byteLength']], im['mimeType']))
        return out
    out = []
    for n in names:
        buf = io.BytesIO(); Image.open(f'{d}/{n}.png').convert('RGB').save(buf, 'PNG'); out.append((buf.getvalue(), 'image/png'))
    return out


def write_glb(path, pos, nrm, uv, idx, joints, weights, bones, tex):
    blob = bytearray(); views, accs = [], []

    def view(data, target=None):
        blob.extend(b'\0' * (-len(blob) % 4))
        v = dict(buffer=0, byteOffset=len(blob), byteLength=len(data))
        if target: v['target'] = target
        blob.extend(data); views.append(v); return len(views) - 1

    def acc(a, ctype, typ, target=None, mm=False):
        e = dict(bufferView=view(a.tobytes(), target), componentType=ctype, count=len(a), type=typ)
        if mm: e['min'] = a.min(0).tolist(); e['max'] = a.max(0).tolist()
        accs.append(e); return len(accs) - 1

    f32 = lambda a: np.ascontiguousarray(a, np.float32)
    attrs = dict(POSITION=acc(f32(pos), 5126, 'VEC3', 34962, True), NORMAL=acc(f32(nrm), 5126, 'VEC3', 34962),
                 TEXCOORD_0=acc(f32(uv), 5126, 'VEC2', 34962),
                 JOINTS_0=acc(np.ascontiguousarray(joints, np.uint8), 5121, 'VEC4', 34962),
                 WEIGHTS_0=acc(f32(weights), 5126, 'VEC4', 34962))
    ind = acc(np.ascontiguousarray(idx, np.uint16 if len(pos) < 65536 else np.uint32), 5123 if len(pos) < 65536 else 5125, 'SCALAR', 34963)
    ibm = np.tile(np.eye(4), (len(bones), 1, 1))
    for i, (_, _, p) in enumerate(bones): ibm[i, 3, :3] = -p  # column-major
    ibm_a = acc(f32(ibm.reshape(-1, 16)), 5126, 'MAT4')

    images = [dict(name=n, bufferView=view(data), mimeType=mt) for n, (data, mt) in zip(['albedo', 'normal', 'mr'], tex)]
    nodes = [dict(name='kraken', children=[1, 2]), dict(name='kraken_mesh', mesh=0, skin=0)]
    for i, (name, par, p) in enumerate(bones):
        t = p - (bones[par][2] if par >= 0 else 0)
        nd = dict(name=name, translation=[float(x) for x in t])
        ch = [2 + k for k, b in enumerate(bones) if b[1] == i]
        if ch: nd['children'] = ch
        nodes.append(nd)
    blob.extend(b'\0' * (-len(blob) % 4))
    g = dict(asset=dict(version='2.0', generator='kraken_rig.py', copyright='CC0-1.0, grab3d.com'),
             scene=0, scenes=[dict(name='Scene', nodes=[0])], nodes=nodes,
             skins=[dict(name='kraken_skin', inverseBindMatrices=ibm_a, skeleton=2, joints=list(range(2, 2 + len(bones))))],
             meshes=[dict(name='kraken_mesh', primitives=[dict(attributes=attrs, indices=ind, material=0, mode=4)])],
             materials=[dict(name='kraken', doubleSided=True, normalTexture=dict(index=1),
                             pbrMetallicRoughness=dict(baseColorTexture=dict(index=0), metallicRoughnessTexture=dict(index=2),
                                                       metallicFactor=1.0, roughnessFactor=1.0))],
             samplers=[dict(magFilter=9729, minFilter=9987, wrapS=10497, wrapT=10497)],
             textures=[dict(sampler=0, source=i, name=images[i]['name']) for i in range(3)],
             images=images, accessors=accs, bufferViews=views, buffers=[dict(byteLength=len(blob))])
    js = json.dumps(g, separators=(',', ':')).encode(); js += b' ' * (-len(js) % 4)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 28 + len(js) + len(blob)))
        f.write(struct.pack('<II', len(js), 0x4E4F534A) + js)
        f.write(struct.pack('<II', len(blob), 0x004E4942) + bytes(blob))


# ---------------- runtime hints ----------------
FLIP = np.array([-1, 1, -1])


def rt(p):
    return [round(float(x), 4) + 0.0 for x in np.asarray(p) * FLIP / H]


def outer(P, c, d, reach=3.0, tol=0.25):
    """Outermost surface point along a ray from c."""
    d = nrmz(np.asarray(d, float)); rel = P - c; t = rel @ d
    k = np.where((t > -0.3) & (t < reach) & (np.linalg.norm(rel - t[:, None] * d, axis=1) < tol))[0]
    return k[np.argmax(t[k])]


def make_info(P, bones, chains, top):
    tree = cKDTree(P)
    bn = lambda i: bones[top[i, 0]][0]
    sock = lambda i: dict(bone=bn(i), at=rt(P[i]))
    angs = [round(float(np.arctan2(-c['dir'][2], -c['dir'][0])), 4) for c in chains]

    # low front weak point on the front-most chain
    front = max(range(len(chains)), key=lambda i: np.sin(chains[i]['ang']))
    own = np.where((top[:, 0] >= 3 + front * NB + 2) & (top[:, 0] < 3 + (front + 1) * NB))[0]
    low = own[P[own, 1] < np.percentile(P[own, 1], 35)]
    w0 = low[np.argmax(P[low, 2])]
    # beside the creature's right eye, on the brow/temple
    w1 = tree.query(EYE_R + [-0.2, 0.6, -0.35])[1]
    # on the mantle, upper front-left flank so it is reachable from the front
    w2 = outer(P, HEAD + [0, 0.2, -0.8], [0.8, 0.55, 0.25])
    info = dict(
        space='runtime model space (x=-x_gltf, z=-z_gltf, front=-z); points are fractions of model height, x/z from bbox center, y from ground; tentAngles in radians',
        glbHeight=H,
        tentAngles=angs,
        chains={f'tent{i}': [f'tent{i}_{k}' for k in range(NB)] for i in range(len(chains))},
        mouth=rt(MOUTH),
        eyes=dict(left=rt(EYE_L), right=rt(EYE_R)),
        sockets=dict(mouth=dict(bone='hips', at=rt(MOUTH)), eyeL=sock(tree.query(EYE_L)[1]), eyeR=sock(tree.query(EYE_R)[1]),
                     core=dict(bone='chest', at=rt(CHEST))),
        weak=[dict(sock(w0), r=0.08, label='Torn tentacle'),
              dict(sock(w1), r=0.07, label='Ruptured brow'),
              dict(sock(w2), r=0.1, label='Split mantle')],
    )
    info['sockets']['eyeL']['at'] = rt(EYE_L); info['sockets']['eyeR']['at'] = rt(EYE_R)
    return info, [P[w0], P[w1], P[w2]]


def main():
    d = load_asset('kraken', SRC, 90000)
    m = np.load(d + '/mesh.npz')
    pos, nrm, _ = normalize(m['pos'], m['nrm'], 0, H)
    pos = pos.astype(np.float64); pos[:, 1] -= pos[:, 1].min()
    weld = m['weld'].astype(np.int64); idx = m['idx'].astype(np.int64)
    P = np.zeros((weld.max() + 1, 3)); P[weld] = pos
    T = weld[idx.reshape(-1, 3)]
    bones, chains, top, w = build(P, T)
    write_glb(OUT_GLB, pos, nrmz(nrm.astype(np.float64)), m['uv'], idx, top[weld], w[weld], bones, textures(d))
    info, wk = make_info(P, bones, chains, top)
    json.dump(info, open(OUT_INFO, 'w'), indent=1)
    print(f'{len(T)} tris, {len(pos)} verts, {len(bones)} bones, {len(chains)} chains -> {OUT_GLB} ({os.path.getsize(OUT_GLB) / 1e6:.1f} MB)')
    for i, c in enumerate(chains):
        print(f'tent{i}: {len(c["arms"])} arm(s) ang_rt={info["tentAngles"][i]:.2f}', c['joints'].round(1).tolist())

    # stretch check: lift each chain 60 degrees on its own
    e = np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]])
    L0 = np.linalg.norm(P[e[:, 0]] - P[e[:, 1]], axis=1)
    for i in range(len(chains)):
        Q = skin_pose(P, top, w, pose_mats(bones, curl(chains, [i])))
        L1 = np.linalg.norm(Q[e[:, 0]] - Q[e[:, 1]], axis=1)
        r = L1 / np.maximum(L0, 0.03)
        print(f'  curl tent{i} 60deg: stretch p99.9={np.percentile(r, 99.9):.2f} max={r.max():.2f} max growth={np.max(L1 - L0):.3f}')
    if '--debug' in sys.argv:
        np.savez(d + '/rig_debug.npz', P=P, T=T, top=top, w=w, joints=np.array([c['joints'] for c in chains]),
                 marks=np.array([MOUTH, EYE_L, EYE_R, *wk, HIPS, CHEST, HEAD]))


if __name__ == '__main__':
    main()
