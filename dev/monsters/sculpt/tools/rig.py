"""Skeleton description and the packed model writer read by src/monsters/model.ts.
Author space: +Y up, +Z forward, +X the creature's left. The packed model faces -Z."""
import gzip, json, os, struct, subprocess, tempfile
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
LENGTHS = ('hipY', 'thick', 'stride', 'rest', 'lift')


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
    def sock(s, n, b, p): s.meta['sockets'][n] = (b, p)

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

def lods(P, N, U, I, ratios=(0.4, 0.12)):
    """Reduced index buffers over the same vertices, keeping UV seams intact."""
    with tempfile.TemporaryDirectory() as d:
        np.asarray(P, '<f4').tofile(d + '/p'); np.c_[N, U].astype('<f4').tofile(d + '/a'); np.asarray(I, '<u4').tofile(d + '/i')
        subprocess.check_call(['node', os.path.join(HERE, 'lod.mjs'), d, *map(str, ratios)])
        return [np.fromfile(f'{d}/o{i}', '<u4') for i in range(len(ratios))]


def pack(path, rig, d, si, sw, reduced=(), fit=1.0):
    rot = lambda a: np.stack([-a[..., 0], a[..., 1], -a[..., 2]], -1)
    P = rot(d['P']) * fit; N = rot(d['N']); mn, mx = P.min(0), P.max(0)
    q = np.zeros((len(P), 4), np.uint16); q[:, :3] = np.round((P - mn) / (mx - mn) * 65535)
    n8 = np.zeros((len(P), 4), np.int8); n8[:, :3] = np.round(N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-6) * 127)
    n8[:, 3] = np.round(np.clip(d['EX'], 0, 1) * 127); at = d['AT']
    q[:, 3] = np.round(np.clip(at[:, 0], 0, 1) * 255) * 256 + np.round(np.clip(at[:, 1], 0, 1) * 255)
    w8 = np.round(sw * 255).astype(int); w8[:, 0] += 255 - w8.sum(1); w8 = np.clip(w8, 0, 255).astype(np.uint8)
    big = len(P) > 65535; it = np.uint32 if big else np.uint16
    bufs = dict(pos0=q, nrm0=n8, uv0=np.round(np.clip(d['U'], 0, 1) * 65535).astype(np.uint16), si0=si.astype(np.uint8), sw0=w8, idx0=np.asarray(d['I']).astype(it))
    heads = [dict(nv=len(P), big=big)]
    for i, r in enumerate(reduced, 1): bufs[f'idx{i}'] = r.astype(it); heads.append(dict(nv=len(P), big=big, share=0))
    layout = {}; off = 0; blob = []
    for k, v in bufs.items():
        b = np.ascontiguousarray(v).tobytes(); layout[k] = [off, v.size]; pad = (-len(b)) % 4; blob.append(b + b'\0' * pad); off += len(b) + pad
    r3 = lambda p: [round(float(-p[0]) * fit, 4), round(float(p[1]) * fit, 4), round(float(-p[2]) * fit, 4)]
    meta = dict(rig.meta); meta['sockets'] = {k: dict(b=rig.ix[b], p=r3(p)) for k, (b, p) in rig.meta['sockets'].items()}
    for k in LENGTHS:
        if k in meta: meta[k] = round(float(meta[k]) * fit, 4)
    if 'bounds' in meta: meta['bounds'] = [round(x * fit, 4) for x in meta['bounds']]
    head = dict(lods=heads, min=mn.tolist(), max=mx.tolist(), bones=[[b['n'], rig.ix[b['par']] if b['par'] else -1, *r3(b['p'])] for b in rig.b], meta=meta, layout=layout)
    js = json.dumps(head).encode(); js += b' ' * ((-len(js)) % 4)
    with open(path, 'wb') as f: f.write(gzip.compress(struct.pack('<I', len(js)) + js + b''.join(blob), 9, mtime=0))
