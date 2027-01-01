"""Shared body state in meters. Authoring frame: +Y up, +Z forward, +X = character left."""
import json
import numpy as np
from mhlib import *
from meshtool import *

HEIGHT = 1.84
v0, VT, F, FU, G = body_shape()
_b = v0[:13380]
S = HEIGHT / (_b[:, 1].max() - _b[:, 1].min())
Y0 = _b[:, 1].min()


def M(p): return (p - [0, Y0, 0]) * S


P = M(v0)
J = lambda n: joint(P, n)

rig = json.load(open(MP + '/rigs/standard/rig.game_engine.json'))
order = []
def _add(n):
    order.append(n)
    for k in sorted(rig):
        if rig[k]['parent'] == n: _add(k)
_add('Root')
BI = {n: i for i, n in enumerate(order)}
wj = json.load(open(MP + '/rigs/standard/weights.game_engine.json'))['weights']
WT = np.zeros((len(P), len(order)))
for k, l in wj.items():
    for i, a in l: WT[i, BI[k]] += a
WT /= np.maximum(WT.sum(1, keepdims=True), 1e-9)


def jpos(d):
    return J(d['cube_name']) if 'cube_name' in d else P[d['vertex_indices']].mean(0)


HEADS = np.array([jpos(rig[n]['head']) for n in order])
TAILS = np.array([jpos(rig[n]['tail']) for n in order])
HEADS[0] = 0
# Rebalance the spine: MakeHuman packs spine joints low. Move them up along the torso.
for n, y in [('spine_01', 1.10), ('spine_02', 1.22), ('spine_03', 1.34)]:
    HEADS[BI[n]] = [0, y, 0.02]
HEADS[BI['pelvis']] = [0, 1.0, 0.01]

BQ = F[G == 'body']; BU = FU[G == 'body']


def wsum(*prefixes):
    return WT[:, [i for i, n in enumerate(order) if n.startswith(prefixes)]].sum(1)


ARM = wsum('upperarm', 'lowerarm', 'hand', 'index', 'middle', 'ring', 'pinky', 'thumb')
HAND = wsum('hand', 'index', 'middle', 'ring', 'pinky', 'thumb')
LEG = wsum('thigh', 'calf', 'foot', 'ball')
HEADW = wsum('head')
NECKW = wsum('neck')


def rebalance_spine(W, pos):
    """Redistribute torso weights smoothly by height to match the moved joints."""
    ids = [BI[n] for n in ['pelvis', 'spine_01', 'spine_02', 'spine_03']]
    tot = W[:, ids].sum(1)
    ys = np.array([1.04, 1.16, 1.28, 1.40])
    y = np.clip(pos[:, 1], ys[0], ys[-1])
    k = np.clip(np.searchsorted(ys, y, 'right') - 1, 0, 2)
    t = (y - ys[k]) / (ys[k + 1] - ys[k]); t = t * t * (3 - 2 * t)
    W = W.copy(); W[:, ids] = 0
    r = np.arange(len(W))
    W[r, np.array(ids)[k]] += tot * (1 - t); W[r, np.array(ids)[k + 1]] += tot * t
    return W


WTS = rebalance_spine(WT, P)


def top4(W):
    i = np.argsort(-W, 1)[:, :4]
    w = np.take_along_axis(W, i, 1)
    w = w / np.maximum(w.sum(1, keepdims=True), 1e-9)
    return i, w
