"""Canonical skeleton shared with src/hero/rig.ts. Game space: +Y up, -Z forward, +X = character right.
Canonical frame: limbs hang along -Y, palms inward, thumbs forward (-Z), elbows/knees hinge about X."""
import numpy as np
from scipy.spatial.transform import Rotation as Rot

CH = ['hips', 'spine', 'chest', 'upper', 'neck', 'head',
      'clavL', 'armL', 'foreL', 'handL', 'clavR', 'armR', 'foreR', 'handR',
      'thighL', 'shinL', 'footL', 'toeL', 'thighR', 'shinR', 'footR', 'toeR']
CI = {c: i for i, c in enumerate(CH)}
BONE = dict(hips='pelvis', spine='spine_01', chest='spine_02', upper='spine_03', neck='neck_01', head='head')
PAR = dict(hips=None, spine='hips', chest='spine', upper='chest', neck='upper', head='neck')
for U, s in (('L', 'l'), ('R', 'r')):
    BONE.update({f'clav{U}': f'clavicle_{s}', f'arm{U}': f'upperarm_{s}', f'fore{U}': f'lowerarm_{s}', f'hand{U}': f'hand_{s}',
                 f'thigh{U}': f'thigh_{s}', f'shin{U}': f'calf_{s}', f'foot{U}': f'foot_{s}', f'toe{U}': f'ball_{s}'})
    PAR.update({f'clav{U}': 'upper', f'arm{U}': f'clav{U}', f'fore{U}': f'arm{U}', f'hand{U}': f'fore{U}',
                f'thigh{U}': 'hips', f'shin{U}': f'thigh{U}', f'foot{U}': f'shin{U}', f'toe{U}': f'foot{U}'})
PARENT = [CI[PAR[c]] if PAR[c] else -1 for c in CH]
FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky']


def nz(a):
    a = np.asarray(a, float); return a / (np.linalg.norm(a, axis=-1, keepdims=True) + 1e-12)


def frame_z(d, ref):
    """Rotation whose -Y is d and +Z is ref (orthogonalized). Columns are axes."""
    y = -nz(d); z = nz(ref - y * (ref * y).sum(-1, keepdims=True)); x = np.cross(y, z)
    return np.stack([x, y, z], -1)


def frame_x(d, ref):
    y = -nz(d); x = nz(ref - y * (ref * y).sum(-1, keepdims=True)); z = np.cross(x, y)
    return np.stack([x, y, z], -1)


def T(m): return np.swapaxes(m, -1, -2)


def slerp_m(a, b, t):
    ra, rb = Rot.from_matrix(a), Rot.from_matrix(b)
    return (ra * Rot.from_rotvec((ra.inv() * rb).as_rotvec() * t)).as_matrix()


def limb_frames(J):
    """J: dict joint->pos (...,3). Returns dict channel->canonical world frame for limbs."""
    F = {}
    for U in 'LR':
        ua = J['el' + U] - J['sh' + U]; fa = J['wr' + U] - J['el' + U]
        across = J['pk' + U] - J['ix' + U]
        F['hand' + U] = frame_z(J['mid' + U] - J['wr' + U], across)
        F['fore' + U] = frame_z(fa, across)
    return F


def target_canon(H):
    """H: bone name -> rest head (game space). Returns canon matrices (rest -> canonical) per channel."""
    C = np.tile(np.eye(3), (len(CH), 1, 1))
    for U, s in (('L', 'l'), ('R', 'r')):
        sh, el, wr = H['upperarm_' + s], H['lowerarm_' + s], H['hand_' + s]
        ua, fa = nz(el - sh), nz(wr - el)
        hinge = nz(np.cross(ua, fa))
        across = H['pinky_01_' + s] - H['index_01_' + s]
        rest = {'arm' + U: frame_x(ua, hinge),
                'fore' + U: slerp_m(frame_x(fa, hinge), frame_z(fa, across), 0.5),
                'hand' + U: frame_z(H['middle_01_' + s] - wr, across),
                'thigh' + U: frame_z(H['calf_' + s] - H['thigh_' + s], np.array([0, 0, 1.0])),
                'shin' + U: frame_z(H['foot_' + s] - H['calf_' + s], np.array([0, 0, 1.0]))}
        for k, m in rest.items(): C[CI[k]] = m.T
    return C
