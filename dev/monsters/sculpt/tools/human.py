"""Anatomical scaffold for humanoids: the CC0 MakeHuman body, reshaped and posed per bone, then turned into an SDF.
`python3 human.py export` refreshes human.npz from the MakeHuman checkout that dev/hero/tools/fetch_sources.sh downloads."""
import os, sys, json, math
import numpy as np
from scipy.spatial.transform import Rotation as Rot
from scipy.spatial import cKDTree
from sculpt import *

NPZ = os.path.join(HERE, 'human.npz')
MAP = {'pelvis': 'hips', 'spine_01': 'spine', 'spine_02': 'spine', 'spine_03': 'chest', 'clavicle': 'chest', 'neck_01': 'neck', 'head': 'head',
       'upperarm': 'arm', 'lowerarm': 'fore', 'hand': 'hand', 'thigh': 'thigh', 'calf': 'shin', 'foot': 'foot', 'ball': 'foot'}


def export():
    sys.path.insert(0, os.path.join(HERE, '../../../hero/tools')); import mhlib as mh
    v0, _, F, _, G = mh.load_base()
    rig = json.load(open(mh.MP + '/rigs/standard/rig.game_engine.json')); order = []
    def add(n):
        order.append(n)
        for k in sorted(rig):
            if rig[k]['parent'] == n: add(k)
    add('Root')
    W = np.zeros((len(v0), len(order)), np.float32)
    for k, l in json.load(open(mh.MP + '/rigs/standard/weights.game_engine.json'))['weights'].items():
        for i, a in l: W[i, order.index(k)] += a
    W /= np.maximum(W.sum(1, keepdims=True), 1e-9)
    jp = lambda v, d: mh.joint(v, d['cube_name']) if 'cube_name' in d else v[d['vertex_indices']].mean(0)
    Q = F[G == 'body']; T = np.concatenate([Q[:, [0, 1, 2]], Q[:, [0, 2, 3]]]); n = T.max() + 1
    out = dict(T=T.astype(np.int32), names=np.array(order), par=np.array([order.index(rig[k]['parent']) if rig[k]['parent'] else -1 for k in order]))
    top = np.argsort(-W[:n], 1)[:, :4]; out['si'] = top.astype(np.uint8); out['sw'] = np.take_along_axis(W[:n], top, 1)
    base = {'macrodetails/caucasian-male-young': 0.7, 'macrodetails/african-male-young': 0.3}
    heavy = {**base, 'macrodetails/universal-male-young-maxmuscle-maxweight': 0.6, 'macrodetails/universal-male-young-maxmuscle-averageweight': 0.6,
             'torso/torso-muscle-dorsi-incr': 1, 'torso/torso-muscle-pectoral-incr': 1, 'torso/torso-vshape-incr': 1, 'stomach/stomach-tone-incr': 1, 'neck/neck-scale-horiz-incr': 1, 'neck/neck-scale-depth-incr': 1}
    lean = {**base, 'macrodetails/universal-male-young-maxmuscle-minweight': 1.0, 'torso/torso-muscle-dorsi-incr': 0.6, 'stomach/stomach-tone-incr': 1}
    for s in 'lr':
        for t in ('upperarm-muscle', 'upperarm-shoulder-muscle', 'lowerarm-muscle', 'upperleg-muscle', 'lowerleg-muscle', 'hand-fingers-length', 'hand-fingers-diameter'):
            heavy[f'armslegs/{s}-{t}-incr'] = 1.0; lean[f'armslegs/{s}-{t}-incr'] = 0.6 if 'fingers-d' not in t else 0
        lean[f'armslegs/{s}-hand-fingers-length-incr'] = 1.5
    for nm, tg in (('heavy', heavy), ('lean', lean)):
        v = v0.copy()
        for k, a in tg.items(): v = v + mh.target(k) * a
        y0 = v[:n, 1].min(); k = 1.85 / np.ptp(v[:n, 1]); f = lambda p: ((p - [0, y0, 0]) * k).astype(np.float32)
        out[nm] = f(v[:n]); out[nm + '_h'] = f(np.array([jp(v, rig[b]['head']) for b in order])); out[nm + '_t'] = f(np.array([jp(v, rig[b]['tail']) for b in order]))
    np.savez_compressed(NPZ, **out)


def our(n):
    b, _, sd = n.partition('_') if not n.startswith(('spine', 'neck')) else (n, '', '')
    if b in ('index', 'middle', 'ring', 'pinky', 'thumb'): return 'hand' + n[-1].upper()
    if b == 'clavicle': return 'chest'
    return MAP.get(b, 'hips') + sd.upper()


def adjacency(n, T):
    e = np.concatenate([T[:, [0, 1]], T[:, [1, 2]], T[:, [2, 0]]])
    A = sparse.coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), shape=(n, n)).tocsr(); A = ((A + A.T) > 0).astype(float) + sparse.eye(n)
    return sparse.diags(1 / np.asarray(A.sum(1)).ravel()) @ A


def human(s, shape='heavy', scale=1.1, girth=None, length=None, aim=None, bend=None, curl=0.35, mat='skin', inflate=0.0):
    """girth/length: bone -> factor (or (x, z) for girth). aim: bone -> target direction for the left side.
    bend: bone -> forward pitch in radians. Returns joint dict."""
    d = np.load(NPZ); names = list(d['names']); par = d['par']; P = d[shape].astype(float); H = d[shape + '_h'].astype(float); Tl = d[shape + '_t'].astype(float)
    T = d['T'].astype(int); nb = len(names); ix = {n: i for i, n in enumerate(names)}
    girth = girth or {}; length = length or {}; aim = aim or {}; bend = bend or {}
    key = lambda n: n[:-2] if n.endswith(('_l', '_r')) else n
    Rw = [None] * nb; A = [None] * nb; Hn = np.zeros_like(H); Tn = np.zeros_like(Tl)
    for i, n in enumerate(names):
        k = key(n); g = -1 if n.endswith('_r') else 1; ax = unit(Tl[i] - H[i]); L = length.get(k, 1.0); gi = girth.get(k, 1.0)
        gx, gz = (gi, gi) if np.isscalar(gi) else gi
        r = Rw[par[i]] if par[i] >= 0 else np.eye(3)
        if k == 'foot': r = np.eye(3)
        if k in bend: r = Rot.from_rotvec([bend[k], 0, 0]).as_matrix() @ r
        if k in aim:
            tgt = unit(mx(aim[k], g)); cur = r @ ax; c = np.cross(cur, tgt); sn = np.linalg.norm(c)
            if sn > 1e-6: r = Rot.from_rotvec(c / sn * math.atan2(sn, cur @ tgt)).as_matrix() @ r
        if k.split('_')[0] in ('index', 'middle', 'ring', 'pinky') and curl:
            hi = ix['hand_' + n[-1]]; palm = unit(np.cross(Tl[ix['index_01_' + n[-1]]] - H[hi], Tl[ix['pinky_01_' + n[-1]]] - H[hi])) * -g
            r = r @ Rot.from_rotvec(unit(np.cross(ax, palm)) * curl).as_matrix()
        Rw[i] = r
        if k in ('pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head'): S = np.diag([gx, L, gz])
        elif k in ('foot', 'ball', 'clavicle'): S = np.diag([gx, gx, gx]) if k != 'clavicle' else np.diag([L, gx, gx])
        else: S = np.outer(ax, ax) * L + (np.eye(3) - np.outer(ax, ax)) * gx
        A[i] = r @ S
        Hn[i] = Hn[par[i]] + A[par[i]] @ (H[i] - H[par[i]]) if par[i] >= 0 else H[i]
        Tn[i] = Hn[i] + A[i] @ (Tl[i] - H[i])
    W = np.zeros((len(P), nb)); np.add.at(W, (np.repeat(np.arange(len(P)), 4), d['si'].ravel()), d['sw'].ravel())
    Adj = adjacency(len(P), T)
    for _ in range(6): W = Adj @ W
    X = np.zeros_like(P)
    for i in range(nb):
        m = W[:, i] > 1e-4; X[m] += ((P[m] - H[i]) @ A[i].T + Hn[i]) * W[m, i:i + 1]
    X /= W.sum(1, keepdims=True)
    y0 = X[:, 1].min(); f = lambda p: (p - [0, y0, 0]) * scale; X, Hn, Tn = f(X), f(Hn), f(Tn)
    h = lambda n: Hn[ix[n]].copy(); t = lambda n: Tn[ix[n]].copy()
    # shrink the skull into the neck so a sculpted head replaces it
    hw = W[:, ix['head']][:, None]; c = h('head') + [0, 0.03, 0.01]
    X = X + (c + (X - c) * 0.4 - X) * ss(0.2, 0.8, hw)
    # one proxy primitive per game bone gives each scaffold voxel a bone and a flow axis
    segs = {'hips': (h('pelvis') - [0, .1, 0], h('spine_01')), 'spine': (h('spine_01'), h('spine_03')), 'chest': (h('spine_03'), h('neck_01')),
            'neck': (h('neck_01'), h('head')), 'head': (h('head'), t('head'))}
    for sd in 'lr':
        for a_, b_, o in (('upperarm', 'upperarm', 'arm'), ('lowerarm', 'lowerarm', 'fore'), ('hand', 'middle_02', 'hand'), ('thigh', 'thigh', 'thigh'), ('calf', 'calf', 'shin'), ('foot', 'ball', 'foot')):
            segs[o + sd.upper()] = (h(f'{a_}_{sd}'), t(f'{b_}_{sd}'))
    proxy = {}
    for o, (a_, b_) in segs.items(): proxy[o] = len(s.Q); s.cone(a_, b_, 0.05, bone=o, mat=mat)
    s.done = len(s.Q)
    s.mesh_base(X, T, mat); s.D -= inflate
    own = np.array([proxy[our(n)] for n in names])[W.argmax(1)]
    near = np.abs(s.D) < 0.119; idx = np.argwhere(near); pts = idx * s.h + s.lo
    _, j = cKDTree(X).query(pts, workers=-1); s.I[near] = own[j]
    up = unit(h('neck_01') - h('spine_03')); fw = unit(np.cross((1, 0, 0), up)); ch = lerp(h('spine_03'), h('neck_01'), 0.25)
    J = dict(hip=h('pelvis') * [0, 1, 1], spine=h('spine_02') * [0, 1, 1], chest=h('spine_03') * [0, 1, 1], neck=h('neck_01'), head=h('head'), top=h('head') + [0, 0.22, 0.05],
             sh=h('upperarm_l'), el=h('lowerarm_l'), wr=h('hand_l'), hand=t('middle_02_l'), hp=h('thigh_l'), kn=h('calf_l'), an=h('foot_l'), toe=t('ball_l'),
             up=up, fw=fw, cp=lambda x, y, z: ch + V(x, 0, 0) + up * y + fw * z, c=ch)
    J['fingers'] = [(h(f'{fn}_03_l'), t(f'{fn}_03_l')) for fn in ('index', 'middle', 'ring', 'pinky', 'thumb')]
    s.bone = 'neck'; s.cone(lerp(J['neck'], J['head'], -0.3), J['head'] + [0, 0.04, 0.03], 0.075 * scale, 0.065 * scale, k=0.04, mat=mat)
    return J


def talons(s, J, L=0.1, r=0.016, mat='claw', toes=True):
    for g in (1, -1):
        for a, b in J['fingers']:
            a, b = mx(a, g), mx(b, g); d = unit(b - a); s.horn(b - d * 0.015, d, L, r, (-g * 0.4, -0.1, -0.15), mat, n=7, sides=8, bone='hand' + ('L' if g > 0 else 'R'))
        if toes:
            for o in (-1, 0, 1):
                p = mx(J['toe'], g) + V(o * 0.035, 0, -0.1); p[1] = 0.03; p, n = s.hit(p, (o * 0.3, 0, 1), 0.3)
                s.horn(p, (o * 0.3, 0.0, 1), L * 0.7, r * 1.2, (0, -0.3, 0), mat, n=6, sides=8)


if __name__ == '__main__' and sys.argv[1:] == ['export']: export()
