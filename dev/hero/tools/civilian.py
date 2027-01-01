"""Rebind a Microsoft Rocketbox avatar (MIT) onto the hero skeleton."""
import os
import numpy as np
from scipy.spatial.transform import Rotation as Rot
from skel import nz, FINGERS, frame_z

W = os.environ.get('HERO_SRC', '/tmp/src')
AVATAR, TEXID = 'Male_Adult_12', 'm007'


def mapping():
    m = {'Bip01 Pelvis': 'pelvis', 'Bip01 Spine': 'spine_01', 'Bip01 Spine1': 'spine_02', 'Bip01 Spine2': 'spine_03', 'Bip01 Neck': 'neck_01', 'Bip01 Head': 'head'}
    for U, s in (('L', 'l'), ('R', 'r')):
        for a, b in [('Clavicle', 'clavicle'), ('UpperArm', 'upperarm'), ('Forearm', 'lowerarm'), ('Hand', 'hand'), ('Thigh', 'thigh'), ('Calf', 'calf'), ('Foot', 'foot'), ('Toe0', 'ball')]:
            m[f'Bip01 {U} {a}'] = f'{b}_{s}'
        for i, f in enumerate(FINGERS):
            for j in range(3): m[f'Bip01 {U} Finger{i}{j or ""}'] = f'{f}_0{j + 1}_{s}'
    return m


def align(a, b):
    a, b = nz(a), nz(b); ax = np.cross(a, b); s = np.linalg.norm(ax)
    if s < 1e-8: return np.eye(3)
    return Rot.from_rotvec(ax / s * np.arctan2(s, a @ b)).as_matrix()


def load_civilian(H, order):
    """H: target bone heads in game space. Returns mesh in game space."""
    d = np.load(f'{W}/rbx/{AVATAR}.npz')
    names = list(d['names']); mp = mapping()
    src = {mp[n]: d['rest'][i, :3, 3] for i, n in enumerate(names) if n in mp}
    BI = {n: i for i, n in enumerate(order)}
    wt = np.zeros((len(d['v']), len(order)))
    for i, n in enumerate(names):
        if n in mp: wt[:, BI[mp[n]]] += d['w'][:, i]
    wt /= wt.sum(1, keepdims=True)
    v = d['v'].copy()
    sc = (H['calf_l'][1] - H['foot_l'][1] + H['thigh_l'][1] - H['calf_l'][1]) / (src['thigh_l'][1] - src['foot_l'][1])
    sc = float(np.clip(sc, 0.97, 1.06))
    # Per-bone affine: move each joint onto the target joint, rotating limbs to the target direction.
    child = {}
    for s in 'lr':
        child.update({f'upperarm_{s}': f'lowerarm_{s}', f'lowerarm_{s}': f'hand_{s}', f'hand_{s}': f'middle_01_{s}',
                      f'thigh_{s}': f'calf_{s}', f'calf_{s}': f'foot_{s}'})
        for f in FINGERS:
            child[f'{f}_01_{s}'] = f'{f}_02_{s}'; child[f'{f}_02_{s}'] = f'{f}_03_{s}'
    X = {}
    # torso: piecewise vertical remap + uniform scale, keeps the torso shape intact
    ys = np.array([0, src['thigh_l'][1], src['upperarm_l'][1], src['head'][1] + 0.3])
    yt = np.array([0, H['thigh_l'][1], H['upperarm_l'][1], H['upperarm_l'][1] + (src['head'][1] + 0.3 - src['upperarm_l'][1]) * sc])
    zoff = H['upperarm_l'][2] - src['upperarm_l'][2] * sc
    def torso(p):
        q = p * sc; q = q.copy(); q[..., 1] = np.interp(p[..., 1], ys, yt); q[..., 2] += zoff; return q
    def limb(b, R=None, k=None):
        a, t = src[b], H[b]
        if b in child:
            c = child[b]; ds, dt = src[c] - a, H[c] - t
            if R is None: R = align(ds, dt)
            k = np.linalg.norm(dt) / np.linalg.norm(ds)
            ax = nz(ds); S = np.eye(3) * sc + (k - sc) * np.outer(ax, ax)
        else:
            S = np.eye(3) * (k or sc)
        X[b] = (R @ S, a, t); return R
    for s in 'lr':
        limb(f'upperarm_{s}'); limb(f'lowerarm_{s}')
        fs = frame_z(src[f'middle_01_{s}'] - src[f'hand_{s}'], src[f'pinky_01_{s}'] - src[f'index_01_{s}'])
        ft = frame_z(H[f'middle_01_{s}'] - H[f'hand_{s}'], H[f'pinky_01_{s}'] - H[f'index_01_{s}'])
        Rh = ft @ fs.T
        limb(f'hand_{s}', Rh)
        for f in FINGERS:
            for j in (1, 2):
                b, c = f'{f}_0{j}_{s}', f'{f}_0{j + 1}_{s}'
                R = align(Rh @ (src[c] - src[b]), H[c] - H[b]) @ Rh
                limb(b, R)
            limb(f'{f}_03_{s}', R)
        limb(f'thigh_{s}'); limb(f'calf_{s}')
        # feet: keep flat on the ground, shift under the target ankle
        for b in (f'foot_{s}', f'ball_{s}'):
            a = src[f'foot_{s}']; t = np.array([H[f'foot_{s}'][0], a[1] * sc, H[f'foot_{s}'][2]])
            X[b] = (np.eye(3) * sc, a, t)
        # re-aim the calf at the shifted ankle
        a, c = src[f'calf_{s}'], src[f'foot_{s}']; t = H[f'calf_{s}']; tc = X[f'foot_{s}'][2]
        k = np.linalg.norm(tc - t) / np.linalg.norm(c - a); ax = nz(c - a)
        X[f'calf_{s}'] = (align(c - a, tc - t) @ (np.eye(3) * sc + (k - sc) * np.outer(ax, ax)), a, t)
    out = np.zeros_like(v); nacc = np.zeros((len(v), 3, 3))
    tv_ = torso(v)
    for b, i in BI.items():
        w = wt[:, i]
        if w.max() == 0: continue
        if b in X:
            A, a, t = X[b]; q = (v - a) @ A.T + t
        else:
            A, q = np.eye(3), tv_
        out += q * w[:, None]; nacc += A * w[:, None, None]
    return dict(v=out, w=wt, tv=d['tv'], tuv=d['tuv'], tn=nz(np.einsum('tkij,tkj->tki', nacc[d['tv']], d['tn'])), tm=d['tm'], mats=list(d['mats']))
