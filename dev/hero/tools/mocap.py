"""Load CMU BVH and Rocketbox clips and retarget them to canonical rotations."""
import json, os, re, struct
import numpy as np
from scipy.spatial.transform import Rotation as Rot, Slerp
from scipy.ndimage import gaussian_filter1d
from skel import *

W = os.environ.get('HERO_SRC', '/tmp/src')
FLIP = np.diag([-1, 1, -1.0])


class Src:
    """names, parent, rest world pos/rot, per-frame world pos (F,J,3) and rot (F,J,3,3), in game space."""
    def __init__(s, names, pos, rot, rpos, rrot, fps, kind):
        s.names = list(names); s.i = {n: k for k, n in enumerate(s.names)}
        s.pos, s.rot, s.rpos, s.rrot, s.fps, s.kind = pos, rot, rpos, rrot, fps, kind


def load_bvh(path, step=4):
    txt = open(path).read()
    head, mot = txt.split('MOTION')
    names, par, off, chans, stack = [], [], [], [], []
    cur = -1; end = False
    for line in head.splitlines():
        t = line.split()
        if not t: continue
        if t[0] in ('ROOT', 'JOINT'):
            names.append(t[1]); par.append(cur); cur = len(names) - 1; end = False
        elif t[0] == 'End':
            names.append(names[cur] + '_end'); par.append(cur); chans.append([]); cur = len(names) - 1
        elif t[0] == '{': stack.append(cur)
        elif t[0] == '}': stack.pop(); cur = stack[-1] if stack else -1
        elif t[0] == 'OFFSET': off.append([float(x) for x in t[1:4]])
        elif t[0] == 'CHANNELS': chans.append(t[2:])
    lines = mot.strip().splitlines()
    ft = float(lines[1].split(':')[1])
    data = np.array(' '.join(lines[2:]).split(), float).reshape(len(lines) - 2, -1)
    data = np.concatenate([data[:1], data[1::step]])
    F, Jn = len(data), len(names)
    off = np.array(off)
    pos = np.zeros((F, Jn, 3)); rot = np.zeros((F, Jn, 3, 3)); c = 0
    for j in range(Jn):
        ch = chans[j]; loc = np.tile(off[j], (F, 1)); R = np.tile(np.eye(3), (F, 1, 1))
        rc = [k for k, n in enumerate(ch) if n.endswith('rotation')]
        for k, n in enumerate(ch):
            if n.endswith('position'): loc[:, 'XYZ'.index(n[0])] = data[:, c + k] + (off[j]['XYZ'.index(n[0])] if par[j] >= 0 else 0)
        if rc: R = Rot.from_euler(''.join(ch[k][0] for k in rc), data[:, [c + k for k in rc]], degrees=True).as_matrix()
        c += len(ch)
        p = par[j]
        if p < 0: pos[:, j], rot[:, j] = loc, R
        else:
            pos[:, j] = pos[:, p] + np.einsum('fij,fj->fi', rot[:, p], loc); rot[:, j] = rot[:, p] @ R
    pos = pos @ FLIP.T; rot = FLIP @ rot @ FLIP
    # scale to meters using leg length ~0.93
    i = names.index
    L = np.linalg.norm(pos[0, i('LeftUpLeg')] - pos[0, i('LeftLeg')]) + np.linalg.norm(pos[0, i('LeftLeg')] - pos[0, i('LeftFoot')])
    pos = pos * (0.92 / L)
    return Src(names, pos[1:], rot[1:], pos[0], rot[0], 1 / ft / step, 'cmu')


_ref = None
def load_rb(name):
    global _ref
    if _ref is None: _ref = np.load(f'{W}/rbx/Male_Adult_12.npz')
    d = np.load(f'{W}/rbx/{name}.npz')
    names = list(d['names']); rn = list(_ref['names'])
    keep = [n for n in names if n in rn]
    a = [names.index(n) for n in keep]; b = [rn.index(n) for n in keep]
    fr = d['frames'][:, a].astype(float); r = _ref['rest'][b]
    return Src(keep, fr[..., :3, 3], fr[..., :3, :3], r[:, :3, 3], r[:, :3, :3], float(d['fps']), 'rb')


MAP = {
    'cmu': dict(hips='Hips', spine='LowerBack', chest='Spine', upper='Spine1', neck='Neck', head='Head',
                **{k + U: S + v for U, S in (('L', 'Left'), ('R', 'Right')) for k, v in
                   dict(clav='Shoulder', arm='Arm', fore='ForeArm', hand='Hand', thigh='UpLeg', shin='Leg', foot='Foot', toe='ToeBase',
                        mid='FingerBase').items()}),
    'rb': dict(hips='Bip01 Pelvis', spine='Bip01 Spine', chest='Bip01 Spine1', upper='Bip01 Spine2', neck='Bip01 Neck', head='Bip01 Head',
               **{k + U: f'Bip01 {U} ' + v for U in 'LR' for k, v in
                  dict(clav='Clavicle', arm='UpperArm', fore='Forearm', hand='Hand', thigh='Thigh', shin='Calf', foot='Foot', toe='Toe0',
                       mid='Finger2', ix='Finger1', pk='Finger4').items()}),
}


def retarget(s):
    """Returns canonical world rotations (F,22,3,3) and source joint positions dict."""
    M = MAP[s.kind]; I = lambda k: s.i[M[k]]
    rp = lambda k: s.rpos[I(k)]
    F = len(s.pos)
    ref = {c: np.eye(3) for c in CH}
    fwd, back = np.array([0, 0, -1.0]), np.array([0, 0, 1.0])
    for U in 'LR':
        ua, fa = nz(rp('fore' + U) - rp('arm' + U)), nz(rp('hand' + U) - rp('fore' + U))
        if s.kind == 'cmu':
            hinge = nz(np.cross(ua, fwd))
            across = back  # T pose, palms down, thumbs forward
            hd = nz(rp('mid' + U) - rp('hand' + U))
            if np.linalg.norm(rp('mid' + U) - rp('hand' + U)) < 1e-4: hd = fa
        else:
            across = rp('pk' + U) - rp('ix' + U); hd = nz(rp('mid' + U) - rp('hand' + U))
            hinge = nz(np.cross(ua, fa))
            if np.linalg.norm(np.cross(ua, fa)) < 0.15: hinge = nz(np.cross(ua, fwd))
        ref['arm' + U] = frame_x(ua, hinge)
        ref['fore' + U] = slerp_m(frame_x(fa, hinge), frame_z(fa, across), 0.5)
        ref['hand' + U] = frame_z(hd, across)
        ref['thigh' + U] = frame_z(rp('shin' + U) - rp('thigh' + U), back)
        ref['shin' + U] = frame_z(rp('foot' + U) - rp('shin' + U), back)
    out = np.zeros((F, len(CH), 3, 3))
    for c in CH:
        j = I(c)
        out[:, CI[c]] = s.rot[:, j] @ s.rrot[j].T @ ref[c]
    if s.kind == 'cmu':
        # CMU wrists and clavicles are noisy: tame them toward their parents
        for U in 'LR':
            out[:, CI['hand' + U]] = blend_m(out[:, CI['fore' + U]], out[:, CI['hand' + U]], 0.5)
            out[:, CI['clav' + U]] = blend_m(out[:, CI['upper']], out[:, CI['clav' + U]], 0.6)
        out[:, CI['neck']] = blend_m(out[:, CI['upper']], out[:, CI['head']], 0.5)
    P = {k: s.pos[:, I(k)] for k in M}
    return out, P


def blend_m(a, b, t):
    ra, rb = Rot.from_matrix(a), Rot.from_matrix(b)
    d = (ra.inv() * rb).as_rotvec()
    t = np.asarray(t, float)
    if t.ndim: t = t[:, None]
    return (ra * Rot.from_rotvec(d * t)).as_matrix()


def to_local(Wm):
    L = Wm.copy()
    for i, p in enumerate(PARENT):
        if p >= 0: L[:, i] = T(Wm[:, p]) @ Wm[:, i]
    return L


def to_world(L):
    Wm = L.copy()
    for i, p in enumerate(PARENT):
        if p >= 0: Wm[:, i] = Wm[:, p] @ L[:, i]
    return Wm


def yaw_of(m):
    f = m @ np.array([0, 0, -1.0])
    return np.arctan2(-f[..., 0], -f[..., 2])


def roty(a): return Rot.from_euler('y', a).as_matrix()


_glb = {}
def load_glb(path, clip, fps=30):
    """Sample one clip of a skeleton-only glTF (Bip01 rig, +Z forward)."""
    if path not in _glb:
        b = open(path, 'rb').read(); n = struct.unpack('<I', b[12:16])[0]
        _glb[path] = (json.loads(b[20:20 + n]), b[28 + n:])
    j, buf = _glb[path]
    def acc(i):
        a = j['accessors'][i]; v = j['bufferViews'][a['bufferView']]
        k = {'SCALAR': 1, 'VEC3': 3, 'VEC4': 4}[a['type']]
        return np.frombuffer(buf, '<f4', a['count'] * k, v.get('byteOffset', 0) + a.get('byteOffset', 0)).reshape(-1, k).astype(float)
    nodes = j['nodes']; N = len(nodes)
    par = [-1] * N
    for i, nd in enumerate(nodes):
        for c in nd.get('children', []): par[c] = i
    order = []
    def visit(i):
        order.append(i)
        for c in nodes[i].get('children', []): visit(c)
    for r in j['scenes'][0]['nodes']: visit(r)
    T0 = np.array([nd.get('translation', [0, 0, 0]) for nd in nodes], float)
    R0 = Rot.from_quat([nd.get('rotation', [0, 0, 0, 1]) for nd in nodes]).as_matrix()
    S0 = np.array([nd.get('scale', [1, 1, 1])[0] for nd in nodes], float)
    def world(Tr, Rr):
        P = np.zeros_like(Tr); R = np.zeros_like(Rr); S = np.ones(N)
        for i in order:
            p = par[i]
            if p < 0: P[:, i], R[:, i], S[i] = Tr[:, i], Rr[:, i], S0[i]
            else:
                P[:, i] = P[:, p] + np.einsum('fij,fj->fi', R[:, p], Tr[:, i] * S[p]); R[:, i] = R[:, p] @ Rr[:, i]; S[i] = S[p] * S0[i]
        return P @ FLIP.T, FLIP @ R @ FLIP
    an = next(a for a in j['animations'] if a['name'] == clip)
    dur = max(acc(s['input'])[-1, 0] for s in an['samplers'])
    ts = np.linspace(0, dur, max(2, int(round(dur * fps)) + 1)); F = len(ts)
    Tr = np.repeat(T0[None], F, 0); Rr = np.repeat(R0[None], F, 0)
    for ch in an['channels']:
        s = an['samplers'][ch['sampler']]; t = acc(s['input'])[:, 0]; v = acc(s['output'])
        i, kind = ch['target']['node'], ch['target']['path']
        t, u = np.unique(t, return_index=True); v = v[u]
        if kind == 'translation': Tr[:, i] = np.stack([np.interp(ts, t, v[:, k]) for k in range(3)], 1)
        elif kind == 'rotation': Rr[:, i] = Slerp(t, Rot.from_quat(v))(np.clip(ts, t[0], t[-1])).as_matrix() if len(t) > 1 else Rot.from_quat(v[0]).as_matrix()
    P, R = world(Tr, Rr); rp, rr = world(T0[None], R0[None])
    return Src([nd.get('name', '') for nd in nodes], P, R, rp[0], rr[0], (F - 1) / dur, 'rb')
