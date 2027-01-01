#!/usr/bin/env python3
"""Cut, clean and pack motion capture (CMU, Microsoft Rocketbox) and Quaternius punches into public/hero/anims.bin."""
import json, os, struct, sys
import numpy as np
from scipy.spatial.transform import Rotation as Rot
from scipy.ndimage import gaussian_filter1d
from mocap import *

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../../public/hero')
FPS = 30
UAL = os.path.join(os.environ.get('HERO_ASSETS', f'{W}/assets'), 'models/animations/ual-combat-male.glb')
_cache = {}


def src(name):
    if name not in _cache:
        if name.startswith('ual:'): s = load_glb(UAL, name[4:])
        else: s = load_rb(name) if name.startswith('m_') else load_bvh(f'{W}/bvh/{name}.bvh')
        Wm, P = retarget(s)
        M = MAP[s.kind]
        R = {k: s.rpos[s.i[v]] for k, v in M.items()}
        _cache[name] = (Wm, P, s.fps, R, s.kind)
    return _cache[name]


# target skeleton
_b = open(f'{OUT}/hero.bin', 'rb').read(); _n = struct.unpack('<I', _b[:4])[0]
_h = json.loads(_b[4:4 + _n])
TH = {b['name']: np.array(b['head']) for b in _h['bones']}
CAN = Rot.from_quat(_h['canon']).as_matrix()
OFF = np.array([CAN[p] @ (TH[BONE[c]] - TH[BONE[CH[p]]]) if p >= 0 else np.zeros(3) for c, p in zip(CH, PARENT)])
TLEG = np.linalg.norm(OFF[CI['shinL']]) + np.linalg.norm(OFF[CI['footL']])
TANK = TH['foot_l'][1]
HIPC = 0.5 * (OFF[CI['thighL']] + OFF[CI['thighR']])  # hip center relative to pelvis, in hip frame
THIP = TH['thigh_l'][1]


def fk(Wm):
    J = np.zeros(Wm.shape[:2] + (3,))
    for i, p in enumerate(PARENT):
        if p >= 0: J[:, i] = J[:, p] + Wm[:, p] @ OFF[i]
    J -= (Wm[:, 0] @ HIPC)[:, None]
    return {c: J[:, i] for i, c in enumerate(CH)}


def hipc(P): return 0.5 * (P['thighL'] + P['thighR'])


class Cut:
    def __init__(s, name, t0=0.0, t1=None, face='start', speed=1.0, move=0.0, mirror=False, ground=None, yaw=0.0, keep_y=1.0, plant=True, inplace=False):
        Wm, P, fps, R, kind = src(name)
        a = int(t0 * fps); b = len(Wm) if t1 is None else min(len(Wm), int(t1 * fps) + 1)
        s.W = Wm[a:b].copy(); s.P = {k: v[a:b].copy() for k, v in P.items()}; s.kind = kind
        s.rest_h = hipc(R)[1]; s.rest_ank = R['footL'][1]
        n = len(s.W)
        # facing
        if isinstance(face, (int, float)): ang = face
        elif face == 'start': ang = yaw_of(s.W[0, 0])
        elif face == 'mean':
            f = s.W[:, 0] @ [0, 0, -1.0]; f = f.mean(0); ang = np.arctan2(-f[0], -f[2])
        elif face == 'chest':
            f = (s.W[:, CI['upper']] @ [0, 0, -1.0]).mean(0); ang = np.arctan2(-f[0], -f[2])
        elif face == 'travel':
            d = hipc(s.P)[-1] - hipc(s.P)[0]; ang = np.arctan2(-d[0], -d[2])
        elif face == 'none': ang = 0.0
        elif face == 'end': ang = yaw_of(s.W[-1, 0])
        elif face == 'body':
            d = (s.P['head'] - hipc(s.P)).mean(0); ang = np.arctan2(-d[0], -d[2])
        elif face[0] == 'vel':  # aim along a limb's velocity
            _, limb, tt = face; k = min(n - 2, int((tt - t0) * fps))
            d = s.P[limb][k + 1] - s.P[limb][k - 1]; ang = np.arctan2(-d[0], -d[2])
        else:  # (limb, time) aim that limb's reach forward
            limb, tt = face; k = min(n - 1, int((tt - t0) * fps))
            d = s.P[limb][k] - hipc(s.P)[k]; ang = np.arctan2(-d[0], -d[2])
        Ry = roty(-ang + np.radians(yaw))
        s.W = Ry @ s.W
        h0 = hipc(s.P)[0] * [1, 0, 1]
        s.P = {k: (v - h0) @ Ry.T for k, v in s.P.items()}
        h = hipc(s.P)
        # ground
        if ground is None:
            ground = 0.0 if kind == 'rb' else np.percentile(np.minimum(P['footL'][:, 1], P['footR'][:, 1]), 5) - 0.075
        s.ground = ground
        # root motion removal
        tr = gaussian_filter1d(h[:, [0, 2]], 6, axis=0, mode='nearest') if n > 3 else h[:, [0, 2]]
        if kind == 'rb': tr = np.linspace(h[0, [0, 2]], h[-1, [0, 2]], n)
        if inplace: tr = np.zeros_like(tr)
        s.travel = np.linalg.norm(h[-1, [0, 2]] - h[0, [0, 2]])
        off = np.zeros((n, 3)); off[:, [0, 2]] = (h[:, [0, 2]] - tr) + (tr - tr[0]) * move
        off[:, [0, 2]] = np.clip(off[:, [0, 2]], -0.6, 0.6)
        off[:, 1] = h[:, 1] - ground
        # clearance of the lowest ankle above its standing height
        stand = s.rest_ank if kind == 'rb' else 0.075
        s.clear = np.maximum(np.minimum(s.P['footL'][:, 1], s.P['footR'][:, 1]) - ground - stand, 0)
        s.src_leg = np.linalg.norm(R['thighL'] - R['shinL']) + np.linalg.norm(R['shinL'] - R['footL'])
        s.root = off  # absolute hip-center position
        s.fit(keep_y, plant)
        if speed != 1.0: s.retime(speed)
        if mirror: s.mirror()

    def fit(s, keep_y, plant):
        """Place the target hips so the lowest foot has the same clearance as in the capture."""
        k = TLEG / s.src_leg
        s.root *= k
        if plant:
            J = fk(s.W)
            low = np.minimum(J['footL'][:, 1], J['footR'][:, 1])
            want = TANK + s.clear * k * keep_y - low
            # lying or inverted: fall back to scaled height
            up = s.W[:, 0, 1, 1]
            w = np.clip((up - 0.5) / 0.3, 0, 1) * np.clip((s.root[:, 1] - 0.35) / 0.2, 0, 1)
            y = s.root[:, 1] * (1 - w) + want * w
            s.root[:, 1] = gaussian_filter1d(y, 1.0, mode='nearest') if len(y) > 4 else y
        else:
            s.root[:, 1] = THIP + (s.root[:, 1] - s.root[:, 1].mean()) * keep_y

    def retime(s, speed):
        n = len(s.W); m = max(2, int(round((n - 1) / speed)) + 1)
        s.resample(np.linspace(0, n - 1, m))

    def resample(s, idx):
        i0 = np.minimum(idx.astype(int), len(s.W) - 1); i1 = np.minimum(i0 + 1, len(s.W) - 1); t = idx - i0
        s.W = np.stack([blend_m(s.W[i0, c], s.W[i1, c], t) for c in range(len(CH))], 1)
        s.root = s.root[i0] * (1 - t[:, None]) + s.root[i1] * t[:, None]

    def mirror(s):
        Mx = np.diag([-1, 1, 1.0])
        sw = [CI[c[:-1] + ('R' if c[-1] == 'L' else 'L')] if c[-1] in 'LR' else i for i, c in enumerate(CH)]
        s.W = Mx @ s.W[:, sw] @ Mx; s.root = s.root * [-1, 1, 1]

    def loop(s, blend=10):
        """Crossfade the tail into the head."""
        n = len(s.W); blend = min(blend, n // 3)
        for i in range(blend):
            t = (i + 1) / (blend + 1); j = n - blend + i
            s.W[j] = blend_m(s.W[j], s.W[i], t); s.root[j] = s.root[j] * (1 - t) + s.root[i] * t
        s.W = s.W[blend:]; s.root = s.root[blend:]
        return s

    def add(s, ch, axis, deg):
        """Additive local rotation."""
        L = to_local(s.W); r = Rot.from_euler(axis, deg, degrees=True).as_matrix()
        L[:, CI[ch]] = r @ L[:, CI[ch]]; s.W = to_world(L); return s

    def warp(s, pts):
        """pts: list of (out_time, src_offset_time) to retime non-uniformly."""
        o, i = np.array(pts).T
        s.resample(np.interp(np.arange(0, o[-1] + 1e-6, 1 / FPS), o, i) * FPS); return s

    def hold(s, sec):
        k = int(sec * FPS); s.W = np.concatenate([s.W, np.repeat(s.W[-1:], k, 0)]); s.root = np.concatenate([s.root, np.repeat(s.root[-1:], k, 0)]); return s

    def shift(s, k):
        s.W = np.roll(s.W, -k, 0); s.root = np.roll(s.root, -k, 0); return s


CLIPS = {}
def clip(name, c, **meta): CLIPS[name] = (c, meta); return c


def cycle(name, src_):
    c = Cut(src_, face='none')
    n = len(c.W) - 1; speed = c.travel / (n / FPS)
    J = fk(c.W)
    k = int(np.argmin(J['footL'][:n, 2]))  # phase 0 = left foot furthest forward
    c.W, c.root = c.W[:n], c.root[:n]
    c.shift(k)
    c.W = np.concatenate([c.W, c.W[:1]]); c.root = np.concatenate([c.root, c.root[:1]])
    clip(name, c, loop=True, speed=round(float(speed * TLEG / c.src_leg), 3))


def strike(name, src_, limb, t, pre=0.3, post=0.4, out=(0.16, 0.34), **kw):
    """Cut around an impact and retime so the hit lands quickly."""
    c = Cut(src_, t - pre, t + post, face=(limb, t), **kw)
    c.warp([(0, 0), (out[0], pre), (out[0] + 0.12, pre + 0.05), (out[0] + out[1], pre + post)])
    L = limb
    if kw.get('mirror'): L = limb[:-1] + ('L' if limb[-1] == 'R' else 'R')
    return clip(name, c, hit=round(out[0] / (out[0] + out[1]), 3), limb=L)


def ease(x): x = np.clip(x, 0, 1); return x * x * (3 - 2 * x)


def joints(c): return {k: v + c.root for k, v in fk(c.W).items()}


def leg_ik(c, U, target, pole, foot, toe=None):
    """Solve one leg so the ankle reaches `target`, with a clean knee hinge."""
    th, sh, ft, to = (CI[k + U] for k in ('thigh', 'shin', 'foot', 'toe'))
    l1, l2 = np.linalg.norm(OFF[sh]), np.linalg.norm(OFF[ft])
    d = target - joints(c)['thigh' + U]
    dist = np.clip(np.linalg.norm(d, axis=1), 0.15, (l1 + l2) * 0.995)[:, None]; d = nz(d)
    b = nz(pole - d * (pole * d).sum(1, keepdims=True))
    ca = np.clip((l1 * l1 + dist ** 2 - l2 * l2) / (2 * l1 * dist), -1, 1)
    d1 = d * ca + b * np.sqrt(1 - ca ** 2); d2 = nz(d * dist - d1 * l1)
    c.W[:, th] = frame_z(d1, -b); c.W[:, sh] = frame_z(d2, -b)
    c.W[:, ft] = foot
    c.W[:, to] = foot if toe is None else toe


def clean_legs(c):
    """Rebuild the legs as pure hinges, keeping ankle and knee placement."""
    J = joints(c); L = to_local(c.W)
    for U in 'LR':
        th, sh, ft, to = (CI[k + U] for k in ('thigh', 'shin', 'foot', 'toe'))
        d = nz(J['foot' + U] - J['thigh' + U]); k = J['shin' + U] - J['thigh' + U]
        k = k - d * (k * d).sum(1, keepdims=True)
        pole = gaussian_filter1d(k - (c.W[:, th] @ [0, 0, 1.0]) * 0.04, 1.0, axis=0, mode='nearest')
        leg_ik(c, U, J['foot' + U], pole, c.W[:, ft].copy(), c.W[:, ft] @ L[:, to])
    return c


def foot_rot(yaw, heel=0.0):
    yaw, heel = np.broadcast_arrays(np.asarray(yaw, float), np.asarray(heel, float))
    return Rot.from_euler('YX', np.stack([yaw, -heel], -1)).as_matrix()


GUARD = {}
def set_guard(c):
    J = joints(c)
    GUARD.update(W=c.W[0].copy(), root=c.root[0].copy(), J={k: v[0].copy() for k, v in J.items()})


def plant(c, drive, lunge=0.08, drop=0.0, keep=0.5):
    """Stand a captured punch in the shared fighting stance. `drive` (0..1 per frame) pivots the rear foot."""
    g = GUARD; n = len(c.W)
    y = c.root[:, 1] - c.root[:, 1].mean()
    c.root = np.repeat(g['root'][None], n, 0)
    c.root[:, 1] += np.clip(y * keep, -0.12, 0.06) - drop * drive
    c.root[:, 2] -= lunge * drive
    for U, sd in (('L', -1), ('R', 1)):
        base = g['J']['foot' + U]; yaw0 = yaw_of(g['W'][CI['foot' + U]])
        if U == 'L': yaw, heel = yaw0 + 0.25 * drive, np.zeros(n)
        else: yaw, heel = yaw0 + 0.7 * drive, 0.55 * drive
        ball = OFF[CI['toe' + U]] * [1, 0, 1]
        pivot = base + foot_rot(yaw0) @ ball
        R = foot_rot(yaw, heel)
        tgt = pivot - R @ OFF[CI['toe' + U]] + foot_rot(yaw) @ (OFF[CI['toe' + U]] * [0, 1, 0])
        pole = foot_rot(yaw) @ [0, 0, -1.0] + [sd * 0.15, 0, 0]
        leg_ik(c, U, tgt, pole, R, foot_rot(yaw))
    return c


def drive_curve(n, hit):
    u = np.arange(n) / (n - 1)
    return np.where(u < hit, ease(u / hit), 1 - ease((u - hit - 0.15) / (0.85 - hit)))


def settle(c, hit, lead=0.0, tail=0.4):
    """Ease the ends of a clip into the shared guard so chained strikes stay coherent."""
    n = len(c.W); u = np.arange(n) / (n - 1)
    w = ease((u - (1 - tail)) / tail)
    if lead: w = np.maximum(w, 1 - ease(u / lead))
    L, G = to_local(c.W), to_local(GUARD['W'][None])[0]
    for i in range(len(CH)): L[:, i] = blend_m(L[:, i], np.repeat(G[i][None], n, 0), w)
    c.W = to_world(L); c.root = c.root * (1 - w[:, None]) + GUARD['root'] * w[:, None]
    return c


def anchor(c, U='L'):
    """Keep the support foot of a kick planted near the guard's lead foot."""
    f = joints(c)['foot' + U]
    want = GUARD['J']['foot' + U] * [0.6, 0, 0.6]
    c.root[:, [0, 2]] += (want - f)[:, [0, 2]]
    return c


def limit_ankles(c):
    L = to_local(c.W)
    for U in 'LR':
        i = CI['foot' + U]
        e = np.degrees(Rot.from_matrix(L[:, i]).as_euler('YXZ'))
        e = np.clip(e, [-20, -55, -12], [20, 28, 12])
        L[:, i] = Rot.from_euler('YXZ', e, degrees=True).as_matrix()
        e = np.degrees(Rot.from_matrix(L[:, i + 1]).as_euler('XYZ'))
        L[:, i + 1] = Rot.from_euler('x', np.clip(e[:, :1], 0, 40), degrees=True).as_matrix()
    c.W = to_world(L)
    return c


def tidy(c):
    """Adapt a stylized keyframed clip: narrower stance, knees over the toes, straighter wrists."""
    J = joints(c); L = to_local(c.W)
    c.root[:, 1] += 0.03
    for U, sd in (('L', -1), ('R', 1)):
        ft = CI['foot' + U]
        tgt = J['foot' + U] * [0.85, 1, 0.9]
        yaw = yaw_of(c.W[:, ft]) * 0.7
        R = roty((yaw - yaw_of(c.W[:, ft]))[:, None]) @ c.W[:, ft]
        leg_ik(c, U, tgt, foot_rot(yaw) @ [0, 0, -1.0] + [sd * 0.1, 0, 0], R, R @ L[:, ft + 1])
        h = CI['hand' + U]
        c.W[:, h] = blend_m(c.W[:, h - 1], c.W[:, h], 0.4)
    return c


def ual(name, src_, limb, pts, hit):
    c = Cut('ual:' + src_, face='none', inplace=True).warp(pts)
    return clip(name, tidy(c), hit=round(hit / pts[-1][0], 3), limb=limb)


def punch(name, src_, limb, t, pre=0.25, post=0.35, out=(0.14, 0.4), **kw):
    c = strike(name, src_, limb, t, pre, post, out)
    h = CLIPS[name][1]['hit']
    return settle(plant(c, drive_curve(len(c.W), h), **kw), h, 0.15, 0.35)


def kick(name, src_, limb, t, pre, post, out):
    c = strike(name, src_, limb, t, pre, post, out)
    return settle(anchor(clean_legs(c)), CLIPS[name][1]['hit'], 0.2, 0.35)


def build():
    # locomotion
    clip('idle', Cut('m_idle_neutral_01', face='none'), loop=True)
    g = tidy(Cut('ual:punch_cross', 0, 0.1, face='none', inplace=True)); set_guard(g)
    n = 37; ph = np.linspace(0, 2 * np.pi, n)
    g.W = np.repeat(GUARD['W'][None], n, 0); g.root = np.repeat(GUARD['root'][None], n, 0)
    g.root[:, 1] -= 0.012 * (1 - np.cos(ph)); g.root[:, 0] += 0.012 * np.sin(ph)
    L = to_local(g.W)
    for U, o in (('L', 0.0), ('R', 1.3)):
        L[:, CI['fore' + U]] = L[:, CI['fore' + U]] @ Rot.from_euler('x', 4 * np.sin(ph + o)[:, None], degrees=True).as_matrix()
    L[:, CI['chest']] = Rot.from_euler('x', 1.5 * np.sin(ph)[:, None], degrees=True).as_matrix() @ L[:, CI['chest']]
    g.W = to_world(L)
    for U in 'LR':
        J = GUARD['J']; pole = np.repeat((J['shin' + U] - 0.5 * (J['thigh' + U] + J['foot' + U]))[None], n, 0)
        leg_ik(g, U, np.repeat(J['foot' + U][None], n, 0), pole, g.W[:, CI['foot' + U]].copy(), g.W[:, CI['toe' + U]].copy())
    clip('guard', g, loop=True)
    cycle('walk', 'm_walk_neutral'); cycle('jog', 'm_run_slow_01'); cycle('run', 'm_run_neutral'); cycle('sprint', 'm_run_fast_01')
    clip('crouch', Cut('m_crouch_idle', 0, 6, face='none').loop(15), loop=True)
    # air
    clip('jump', Cut('16_03', 1.38, 1.85, keep_y=0.0))
    clip('land', Cut('16_03', 2.1, 2.6, keep_y=0.0, speed=1.2))
    clip('dodge', Cut('127_23', 0.55, 2.0, face='travel', speed=1.9, keep_y=0.3))
    clip('dodgeSide', Cut('141_05', 0.45, 1.25, face='start', speed=1.4, keep_y=0.5))
    clip('dead', Cut('90_18', 0.55, 2.2, move=0.6, ground=0.17))
    clip('getUp', Cut('140_08', 2.6, 6.0, face='end', speed=2.2))
    sw = Cut('126_10', 2.6, 4.9, face='body', plant=False, keep_y=0.3)
    clip('swim', sw.loop(9), loop=True)
    # melee
    # every strike shares one left-foot-forward stance
    ual('punch', 'punch_cross', 'handR', [(0, 0.1), (0.14, 0.26), (0.28, 0.5), (0.5, 1.0)], 0.14)
    ual('punchAlt', 'punch_jab', 'handL', [(0, 0.1), (0.12, 0.2), (0.24, 0.33), (0.44, 0.8)], 0.12)
    punch('punch3', '14_01', 'handR', 27.70, 0.25, 0.35)
    punch('punch4', '13_17', 'handR', 3.23, 0.2, 0.4, drop=0.05, lunge=0.12)
    punch('hook', '14_01', 'handR', 19.37, 0.25, 0.35)
    punch('uppercut', '17_10', 'handR', 18.07, 0.3, 0.45, (0.18, 0.42), keep=0.8, lunge=0.06)
    kick('kick', '144_05', 'footR', 3.00, 0.4, 0.45, (0.2, 0.42))
    kick('kick2', '135_04', 'footR', 3.13, 0.35, 0.45, (0.2, 0.42))
    kick('kickRound', '135_07', 'footR', 6.43, 0.4, 0.5, (0.22, 0.44))
    kick('kickSide', '135_11', 'footR', 5.07, 0.4, 0.5, (0.22, 0.44))
    strike('kickTornado', '87_01', 'footL', 2.2, 0.75, 0.6, (0.5, 0.45), keep_y=0.6)
    # spinning back kick: a captured side kick carried through one full turn
    c = Cut('135_11', 4.55, 5.75, face=('footR', 5.07))
    c.warp([(0, 0), (0.34, 0.52), (0.46, 0.58), (0.86, 1.2)])
    clean_legs(c)
    u = np.arange(len(c.W)) / FPS
    ang = np.where(u < 0.4, 2 * np.pi * 0.85 * (1 - ease(u / 0.34)), -2 * np.pi * 0.15 * ease((u - 0.46) / 0.4))
    Ry = roty(ang[:, None])
    c.W = Ry[:, None] @ c.W; c.root = np.einsum('fij,fj->fi', Ry, c.root)
    clip('kickSpin', settle(c, 0.4, 0.0, 0.3), hit=round(0.34 / 0.86, 3), limb='footR')
    strike('kickAir', '75_16', 'footR', 2.0, 0.3, 0.4, (0.22, 0.36), keep_y=0.0)
    strike('kickFly', '90_05', 'footL', 2.43, 0.5, 0.55, (0.32, 0.42), keep_y=0.5)
    # grab / carry / throw
    clip('lift', Cut('115_06', 0.4, 1.7, speed=1.5).warp([(0, 0), (0.22, 0.27), (0.3, 0.32), (0.75, 0.86)]), hit=0.35)
    clip('liftHeavy', Cut('137_40', 8.6, 12.4).warp([(0, 0), (0.35, 1.1), (0.6, 2.0), (1.2, 3.8)]), hit=0.3)
    c = Cut('115_06', 1.55, 2.1); c.W = np.concatenate([c.W, c.W[::-1]]); c.root = np.concatenate([c.root, c.root[::-1]])
    clip('carry', c, loop=True)
    clip('press', Cut('79_93', 2.4, 3.5, speed=1.6))
    c = Cut('79_93', 3.2, 3.8); c.W = np.concatenate([c.W, c.W[::-1]]); c.root = np.concatenate([c.root, c.root[::-1]])
    clip('carryHigh', c, loop=True)
    c = Cut('124_01', 3.25, 4.4, face=('vel', 'handR', 3.7)).warp([(0, 0), (0.22, 0.45), (0.7, 1.15)])
    clip('throw', c, hit=0.31, limb='handR')
    c = Cut('143_20', 3.75, 4.7, face=('vel', 'handL', 4.2), mirror=True).warp([(0, 0), (0.2, 0.45), (0.6, 0.95)])
    clip('throw2', c, hit=0.33, limb='handR')
    c = Cut('79_01', 0.6, 1.5, face='chest').warp([(0, 0), (0.25, 0.35), (0.4, 0.6), (0.75, 0.9)])
    clip('chop', c, hit=0.5, limb='both')
    # misc
    clip('push', Cut('82_06', 3.0, 6.0, face='travel').loop(15), loop=True)
    clip('duck', Cut('77_09', 1.8, 3.6, speed=1.8))
    clip('flex', Cut('79_94', 3.6, 6.2, speed=1.3))


def write():
    blob = bytearray(); meta = {}
    for name, (c, m) in CLIPS.items():
        if c.kind == 'cmu': limit_ankles(c)
        L = to_local(c.W)
        q = Rot.from_matrix(L.reshape(-1, 3, 3)).as_quat().reshape(len(L), len(CH), 4)
        for i in range(1, len(q)):
            flip = (q[i] * q[i - 1]).sum(-1) < 0; q[i][flip] *= -1
        root = c.root - c.W[:, 0] @ HIPC - TH['pelvis']
        o = len(blob)
        blob.extend(np.round(q * 32767).astype('<i2').tobytes())
        blob.extend(np.round(root * 8000).astype('<i2').tobytes())
        while len(blob) % 4: blob.append(0)
        meta[name] = dict(o=o, n=len(L), **m)
        print(f'{name:12s} {len(L) / FPS:5.2f}s  y[{root[:, 1].min():+.2f},{root[:, 1].max():+.2f}] {m}')
    hdr = json.dumps(dict(fps=FPS, clips=meta)).encode()
    while len(hdr) % 4: hdr += b' '
    open(f'{OUT}/anims.bin', 'wb').write(struct.pack('<I', len(hdr)) + hdr + blob)
    print(len(blob) // 1024, 'KB')


if __name__ == '__main__':
    build(); write()
