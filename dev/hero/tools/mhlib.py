"""MakeHuman (CC0) loading helpers for build_hero.py."""
import json, os
import numpy as np

W = os.environ.get('HERO_SRC', '/tmp/src')
MH = W + '/mh/makehuman/data'
A = W + '/mha'
MP = W + '/mpfb2/src/mpfb/data'


def load_base():
    v, vt, faces, fuv, grp = [], [], [], [], []
    g = ''
    for line in open(MH + '/3dobjs/base.obj'):
        t = line.split()
        if not t: continue
        if t[0] == 'v': v.append([float(x) for x in t[1:4]])
        elif t[0] == 'vt': vt.append([float(x) for x in t[1:3]])
        elif t[0] == 'g': g = t[1]
        elif t[0] == 'f':
            p = [x.split('/') for x in t[1:]]
            faces.append([int(a[0]) - 1 for a in p]); fuv.append([int(a[1]) - 1 for a in p]); grp.append(g)
    return np.array(v), np.array(vt), np.array(faces), np.array(fuv), np.array(grp)


def target(name):
    d = np.loadtxt(f'{MH}/targets/{name}.target', comments='#', ndmin=2)
    out = np.zeros((19158, 3))
    if len(d): out[d[:, 0].astype(int)] = d[:, 1:4]
    return out


GROUPS = json.load(open(MP + '/mesh_metadata/basemesh_vertex_groups.json'))


def gidx(name):
    return np.concatenate([np.arange(a, b + 1) for a, b in GROUPS[name]])


def joint(v, name):
    return v[gidx(name)].mean(0)


def load_proxy(path, v):
    p = np.load(f'{A}/{path}.mhpxy'); m = np.load(f'{A}/{path}.npz')
    ref = p['ref_vIdxs'].astype(int).reshape(-1, int(p['num_refverts'])); w = p['weights'].astype(float).reshape(ref.shape)
    sc = np.ones(3)
    if 'tmat_scale' in p.files:
        s, si = p['tmat_scale'], p['tmat_scale_idx']
        for i in range(3):
            if not np.isnan(s[i]): sc[i] = abs(v[si[2 * i], i] - v[si[2 * i + 1], i]) / s[i]
    off = p['offsets'] * sc if 'offsets' in p.files else 0
    fit = lambda vv: (vv[ref] * w[..., None]).sum(1)
    dele = p['deleteVerts'] if 'deleteVerts' in p.files else np.zeros(len(v), bool)
    return dict(pos=fit(v) + off, fit=fit, ref=ref, w=w, faces=m['fvert'].astype(int), fuv=m['fuvs'].astype(int), uv=m['texco'].astype(float), dele=dele)


def body_shape():
    v, vt, faces, fuv, grp = load_base()
    T = {
        'macrodetails/caucasian-male-young': 0.6, 'macrodetails/african-male-young': 0.3, 'macrodetails/asian-male-young': 0.1,
        'macrodetails/universal-male-young-maxmuscle-averageweight': 0.6,
        'macrodetails/proportions/male-young-maxmuscle-averageweight-idealproportions': 0.5,
        'torso/torso-vshape-incr': 0.1, 'torso/torso-muscle-dorsi-incr': 0.3,
        'stomach/stomach-tone-incr': 0.6, 'neck/neck-scale-horiz-incr': 0.2,
    }
    for s in 'lr':
        T.update({f'armslegs/{s}-upperarm-muscle-incr': 0.35, f'armslegs/{s}-upperarm-shoulder-muscle-incr': 0.4,
                  f'armslegs/{s}-lowerarm-muscle-incr': 0.4, f'armslegs/{s}-upperleg-muscle-incr': 0.3, f'armslegs/{s}-lowerleg-muscle-incr': 0.3})
    for k, a in T.items(): v = v + target(k) * a
    return v, vt, faces, fuv, grp
