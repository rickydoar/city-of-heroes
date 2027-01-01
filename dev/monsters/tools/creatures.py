import sys
from rig import *
from grow import *
from multiprocessing import Pool
C = {}
def c(f): C[f.__name__] = f; return f

@c
def stalker(**k):
    r = biped(Rig(), (0, 1.10, 0.05), (0, 1.27, 0.06), (0, 1.44, 0.03), (0, 1.70, 0.01), (0, 1.80, 0.04), (0, 1.98, 0.08),
              (0.2, 1.64, -0.02), (0.31, 1.30, -0.07), (0.37, 1.02, 0.0), (0.40, 0.74, 0.04),
              (0.11, 1.07, 0.05), (0.15, 0.64, 0.04), (0.18, 0.17, -0.06), (0.24, 0.03, 0.13))
    r.mask(['handL', 'handR', 'foreL', 'foreR'], lambda P: (np.abs(P[:, 0]) < 0.235) * 1.0)
    r.mask(['thighL', 'thighR', 'shinL', 'shinR'], lambda P: ((np.abs(P[:, 0]) > 0.245) & (P[:, 1] > 0.5)) * 1.0)
    r.meta.update(stance=dict(lean=0.36, crouch=0.16, armOut=0.14, armFwd=0.3, elbow=0.5, stagger=0.1, wide=0.04), thick=0.14)
    build('stalker', 'stalker', r, size=2048, soft=0.45, smooth=16, g=grade(sat=0.75, gain=0.85, gamma=1.1, tint=(0.97, 0.96, 0.95), rough=(0.35, 0.8), contrast=1.05), **k)

V = lambda *a: np.array(a, float)
def mid(a, b, t=0.5): return np.asarray(a) * (1 - t) + np.asarray(b) * t

def tail(r, parent, pts, rad=1.0):
    n = len(pts) - 1; r.chain([f'tail{i}' for i in range(n)], parent, pts, rad)
    for i in range(n): r.meta.setdefault('ext', {})[f'tail{i}'] = (i / n * 0.7, (i + 1) / n * 0.7)

def beast(r, kind, hip, spine, chest, neck, head, nose, mouth, rear, front, rearR=None, frontR=None, jaw=None, rr=(1.6, 1.6, 1.6), hr=1.3, thick=0.2):
    """Horizontal-bodied rig. rear/front: [hip, knee, ankle, toe] for the +x side."""
    r.add('root', None, (0, 0, 0), skip=True)
    r.add('hips', 'root', hip, spine, rr[0]); r.add('spine', 'hips', spine, chest, rr[1]); r.add('chest', 'spine', chest, neck, rr[2])
    r.add('neck', 'chest', neck, head, 1.2); r.add('head', 'neck', head, nose, hr)
    if jaw: r.add('jaw', 'head', jaw[0], jaw[1], 0.8)
    r.sym(['thigh{}', 'shin{}', 'foot{}'], 'hips', rear, [1.2, 1, 1], rearR)
    r.sym(['arm{}', 'fore{}', 'hand{}'], 'chest', front, [1.1, 1, 1], frontR)
    r.meta.update(rig=kind, hipY=float(rear[0][1]), thick=thick, ext={'fore': (0, 0.6), 'hand': (0.6, 1), 'shin': (0, 0.6), 'foot': (0.6, 1)})
    if kind == 'biped': r.meta['thero'] = 1
    c = mid(chest, neck); r.sock('chest', 'chest', c); r.sock('head', 'head', mid(head, nose)); r.sock('mouth', 'head', mouth)
    r.sock('back', 'spine', mid(spine, chest) + [0, 0.15, 0])
    r.sock('handL', 'handL', front[2]); r.sock('handR', 'handR', frontR[2] if frontR is not None else V(-front[2][0], front[2][1], front[2][2]))
    return r

def recentre(r):
    """Moves the rig origin under the feet; returns the offset to subtract from geometry."""
    o = np.mean([r.b[r.ix[n]]['p'] for n in ('thighL', 'thighR')], 0) * [1, 0, 1]
    if r.meta['rig'] == 'quad': o = (o + np.mean([r.b[r.ix[n]]['p'] for n in ('armL', 'armR')], 0) * [1, 0, 1]) / 2
    for b in r.b:
        if b['n'] == 'root': continue
        b['p'] = b['p'] - o
        if b['e'] is not None: b['e'] = b['e'] - o
    r.meta['sockets'] = {k: (b, np.asarray(p) - o) for k, (b, p) in r.meta['sockets'].items()}
    return o

def fin(o=(0, 0, 0), pre=None, graft=None):
    """warp: pre(d) deforms, graft(d, G) places growths once on the high LOD, then everything shifts by -o."""
    st = {}
    def w(d, si, sw, r, lo):
        if pre: pre(d)
        res = (d, si, sw)
        if graft:
            if 'g' not in st: st['g'] = Graft(); graft(d, st['g'])
            res = st['g'].apply(d, si, sw, lo)
        d['P'] = (d['P'] - np.asarray(o)).astype(np.float32); return res
    return w

def spines(d, G, z0, z1, n, L, r, x=0.0, y=0.5, lean=-0.5, spread=0.0):
    for i in range(n):
        t = i / max(n - 1, 1); z = z0 + (z1 - z0) * t; k = 0.55 + 0.45 * math.sin(math.pi * (0.15 + 0.8 * t))
        for sx in ([0] if not spread else [-1, 1]):
            dv = V(sx * spread, 1, 0); p, _ = G.anchor(d, V(x, y, z + sx * 0.02), dv)
            j = G.rng.normal(0, 0.12, 3); G.add(horn, p, dv + V(0, 0, lean) + j, L * k * (0.8 + 0.4 * G.rng.random()), r * k, V(0, -0.1, -0.35))

BONE = dict(tex='leather_white', tint=(0.95, 0.88, 0.75), grad=((0.35, 0.25, 0.22), (0.9, 0.85, 0.78)), gain=1.1, sat=0.5, rough=0.4)

def srcquad(name, hip, spine, chest, neck, head, nose, mouth, rear, front, tails, jaw=None, thick=0.2, L=2.0):
    d = load(name, length=L); B = src_bones(name, d); g = lambda k: B[k] if isinstance(k, str) else V(*k)
    leg = lambda spec, s: [g(k.replace('#', s) if isinstance(k, str) else (k[0] if s == 'L' else -k[0], k[1], k[2])) for k in spec]
    r = beast(Rig(), 'quad', g(hip[0]), g(spine[0]), g(chest[0]), g(neck[0]), g(head[0]), V(*nose), V(*mouth),
              leg(rear, 'L'), leg(front, 'L'), leg(rear, 'R'), leg(front, 'R'), jaw=[g(j) for j in jaw] if jaw else None, thick=thick)
    M = {}
    for n, spec in [('hips', hip), ('spine', spine), ('chest', chest), ('neck', neck), ('head', head)]:
        for k in spec: M[k] = n
    for s in 'LR':
        for n, k in zip(['thigh', 'shin', 'foot'], rear): M[k.replace('#', s)] = n + s
        for n, k in zip(['arm', 'fore', 'hand'], front): M[k.replace('#', s)] = n + s
    if tails:
        tail(r, 'hips', [g(t) for t in tails])
        for i, t in enumerate(tails[:-1]): M[t] = f'tail{i}'
    if jaw: M[jaw[0]] = 'jaw'
    return r, M, B

@c
def hound(**k):
    r, M, B = srcquad('wolf', ['root', 'hips'], ['spine2'], ['chest', 'clavicle.L', 'clavicle.R'], ['neck1', 'neck_01'], ['head'],
                      (-0.03, 1.02, 1.0), (-0.03, 1.0, 0.98), ['rearUpr.#', 'rearLwr.#', 'rearHorselink.#', 'rearToe.#'],
                      ['frontUpr.#', 'frontLwr.#', 'frontHorselink.#', 'frontToe.#'], ['tail2', 'tail3', 'tail4', (0.24, 0.25, -0.9)], thick=0.16)
    M['tail1'] = 'hips'
    r.meta.update(stance=dict(crouch=0.08, rear=0.15), stride=1.5, jawMax=0)
    def pre(d): bulge(d, (-0.05, 0.95, 0.35), 0.4, 0.35)
    def gr(d, G):
        spines(d, G, -0.5, 0.55, 9, 0.2, 0.03, x=-0.04, y=0.9)
        for s in (-1, 1):
            for i in range(3):
                p, _ = G.anchor(d, V(-0.05, 0.9, 0.25 + i * 0.1), V(s, 0.6, 0)); G.add(horn, p, V(s, 0.7, -0.6), 0.13, 0.022, V(0, 0, -0.3))
    o = recentre(r)
    build('hound', 'wolf', r, length=2.0, srcmap=M, warp=fin(o, pre, gr), g=with_strip(grade(sat=0.8, gain=0.62, gamma=1.25, tint=(1.0, 0.86, 0.8), rough=(0.55, 0.95)), **BONE), **k)


@c
def ursine(**k):
    r, M, B = srcquad('bear', ['root', 'hips', 'spine2', 'tail1'], ['spine_03'], ['spine_04', 'chest'], ['neck_01', 'neck1'], ['head', 'head_02', 'jaw_01'],
                      (0, 0.85, 1.0), (0, 0.82, 0.98), ['rearUpr.#', 'rearLwr.#', 'rearHorselink.#', 'rearToe.#'],
                      ['clavicle.#', 'frontLwr.#', 'frontHorselink.#', 'frontToe.#'], None, thick=0.32)
    r.meta.update(stance=dict(crouch=0.06), stride=1.3)
    def pre(d): bulge(d, (0.1, 1.0, 0.2), 0.55, 0.45)
    def gr(d, G):
        # basalt-like crystal growth erupting from one shoulder and down the spine
        for i in range(16):
            z = G.rng.uniform(-0.6, 0.45); a = G.rng.uniform(-0.5, 1.1); dv = V(math.sin(a), math.cos(a), 0)
            p, _ = G.anchor(d, V(0, 0.8, z), dv); L = G.rng.uniform(0.12, 0.3) * (1.3 if z > 0 else 0.8)
            G.add(shard, p, dv + V(0, 0.3, -0.5) + G.rng.normal(0, 0.2, 3), L, L * 0.24)
    o = recentre(r)
    build('ursine', 'bear', r, length=2.0, srcmap=M, warp=fin(o, pre, gr),
          g=with_strip(grade(sat=0.7, gain=0.8, gamma=1.15, tint=(0.95, 0.95, 1.0), rough=(0.55, 0.95)), 'Onyx006', tint=(0.6, 0.72, 0.82), gain=1.1, sat=0.3, grad=((0.4, 0.4, 0.45), (1.1, 1.2, 1.3)), rough=0.15), **k)

@c
def rotstag(**k):
    r, M, B = srcquad('stag', ['spine_07', 'hips', 'tail1'], ['root', 'spine_06', 'spine_02'], ['spine_03', 'chest', 'clavicle.L', 'clavicle.R'], ['neck_01', 'neck_02'], ['neck2', 'head', 'jaw_01'],
                      (0.1, 1.45, 0.95), (0.1, 1.4, 0.95), ['rearUpr.#', 'rearHorselink.#', 'rearFoot.#', 'rearToe.#'],
                      ['frontUpr.#', 'frontHorselink.#', 'frontFoot.#', 'frontToe.#'], None, thick=0.22)
    r.meta.update(stance=dict(crouch=0.06, lean=0.15), stride=1.7)
    def pre(d): bulge(d, (0.25, 1.05, -0.2), 0.35, 0.5); bulge(d, (-0.05, 1.15, 0.2), 0.3, 0.4)
    def gr(d, G):
        for i in range(34):
            z = G.rng.uniform(-0.75, 0.4); a = G.rng.uniform(-1.7, 1.7); dv = V(math.sin(a), math.cos(a) * 0.9, 0)
            p, _ = G.anchor(d, V(0.12, 0.95, z), dv); G.add(shelf, p, V(dv[0] + 0.01, 0, G.rng.normal(0, 0.3)), G.rng.uniform(0.05, 0.12))
        for i in range(10):  # cordyceps stalks from the back and skull
            z = G.rng.uniform(-0.6, 0.5); p, _ = G.anchor(d, V(0.1, 1.0 if z < 0.3 else 1.25, z), V(G.rng.normal(0, 0.3), 1, 0))
            if p[1] > 1.75: continue
            G.add(horn, p, V(G.rng.normal(0, 0.4), 1, G.rng.normal(-0.2, 0.3)), G.rng.uniform(0.2, 0.4), 0.022, G.rng.normal(0, 0.3, 3))
    o = recentre(r)
    build('rotstag', 'stag', r, length=2.0, srcmap=M, warp=fin(o, pre, gr),
          g=with_strip(grade(sat=0.5, gain=0.7, gamma=1.2, tint=(0.98, 0.97, 0.92), rough=(0.5, 0.95), contrast=1.2), 'coral_ground_02', tint=(1.0, 0.78, 0.55), gain=1.5, sat=0.6, grad=((0.5, 0.38, 0.3), (1.1, 0.95, 0.8)), rough=0.6), **k)

def srcbiped(name, hand, **meta):
    d = load(name); B = src_bones(name, d); g = lambda k: tuple(float(x) for x in B[k])
    sh, el, wr = B['LeftArm'], B['LeftForeArm'], B['LeftHand']; hd = wr + (wr - el) / np.linalg.norm(wr - el) * hand
    r = biped(Rig(), g('Hips'), g('Spine02'), g('Spine01'), g('neck'), g('Head'), g('head_end'), g('LeftArm'), g('LeftForeArm'), g('LeftHand'), tuple(hd),
              g('LeftUpLeg'), g('LeftLeg'), g('LeftFoot'), tuple(B['LeftToeBase'] + [0, 0, 0.08]))
    r.sock('mouth', 'head', g('headfront'))
    M = {'Hips': 'hips', 'Spine02': 'spine', 'Spine01': 'chest', 'neck': 'neck', 'Head': 'head'}
    for s, S in [('L', 'Left'), ('R', 'Right')]:
        M.update({S + 'Arm': 'arm' + s, S + 'ForeArm': 'fore' + s, S + 'Hand': 'hand' + s, S + 'UpLeg': 'thigh' + s, S + 'Leg': 'shin' + s, S + 'Foot': 'foot' + s})
    r.meta.update(meta); return r, M


@c
def golem(**k):
    r, M = srcbiped('golem', 0.3, stance=dict(lean=0.18, crouch=0.08, armOut=-0.12, armFwd=0.15, elbow=0.3), thick=0.3, stride=1.5)
    def gr(d, G):
        for i in range(18):
            c0 = V(0.3, 1.7, -0.05) if i < 11 else V(-0.25, 1.65, -0.1); dv = V(c0[0] * 2, 1, -0.5) + G.rng.normal(0, 0.35, 3)
            p, _ = G.anchor(d, c0, dv); L = G.rng.uniform(0.15, 0.45) * (1 if i < 11 else 0.7); G.add(shard, p, dv, L, L * 0.2)
    build('golem', 'golem', r, srcmap=M, warp=fin(graft=gr),
          g=with_strip(grade(sat=0.35, gain=0.75, gamma=1.15, tint=(0.95, 0.95, 1.05), rough=(0.5, 0.95)), 'Onyx006', tint=(0.75, 0.68, 0.85), gain=1.0, sat=0.2, grad=((0.3, 0.28, 0.35), (1.0, 0.95, 1.1)), rough=0.12), **k)


def P3(*a): return [V(*p) for p in a]



@c
def trike(**k):
    r = beast(Rig(), 'quad', V(0, 0.48, -0.22), V(0, 0.5, 0.0), V(0, 0.48, 0.22), V(0, 0.47, 0.45), V(0, 0.5, 0.58), V(0, 0.45, 0.98), V(0, 0.4, 0.98),
              P3((0.16, 0.46, -0.22), (0.18, 0.27, -0.17), (0.18, 0.1, -0.24), (0.18, 0.02, -0.16)), P3((0.15, 0.42, 0.3), (0.16, 0.25, 0.27), (0.16, 0.1, 0.35), (0.16, 0.02, 0.44)),
              P3((-0.2, 0.46, -0.2), (-0.22, 0.27, -0.15), (-0.23, 0.1, -0.27), (-0.24, 0.02, -0.2)), P3((-0.16, 0.42, 0.34), (-0.19, 0.25, 0.33), (-0.16, 0.1, 0.46), (-0.15, 0.02, 0.56)),
              rr=(2.2, 2.2, 2.2), hr=2.2, thick=0.28)
    tail(r, 'hips', P3((0, 0.47, -0.4), (0.03, 0.41, -0.58), (0.12, 0.35, -0.76), (0.3, 0.32, -0.98)), 1.3)
    r.mask(['head'], lambda P: ((P[:, 2] < 0.42) | (P[:, 1] < 0.28)) * 1.0)
    r.mask(['armL', 'armR', 'foreL', 'foreR'], lambda P: ((P[:, 1] > 0.55) | (P[:, 2] > 0.62)) * 1.0)
    r.meta.update(stance=dict(crouch=0.06, rear=0.08), stride=0.8)
    o = recentre(r)
    build('trike', 'trike', r, length=2.0, warp=fin(o), soft=0.5, smooth=20, g=grade(sat=0.45, gain=0.8, gamma=1.15, tint=(1.0, 0.95, 0.9), rough=(0.4, 0.9)), **k)


@c
def crab(**k):
    d = load('crab', length=2.0); r = Rig(); c0 = V(0, 0.62, -0.15)
    r.add('root', None, (0, 0, 0), skip=True); r.add('hips', 'root', c0, c0 + [0, 0.1, 0.3]); r.add('head', 'hips', c0 + [0, 0, 0.3], c0 + [0, 0, 0.5])
    tips = [(0.73, .05, .81), (1.32, .05, .55), (1.49, .05, -.22), (1.19, .05, -.52), (-0.48, .05, .91), (-1.11, .05, .74), (-1.47, .05, -.05), (-1.19, .05, -.92), (0.12, 0.3, 0.72), (0.0, 0.3, 0.62)]
    core = lambda X: np.linalg.norm((X - c0) / [0.6, 0.6, 0.52], axis=1) < 1
    limbs, X, lab, D = trace_limbs(d, core, 10, segs=3, tips=tips)
    chains, legs = [], []; ext = {}
    for i, l in enumerate(limbs):
        s = 'L' if i < 4 or i == 8 else 'R'
        if i < 8: names = [f'leg{i % 4}{s}{q}' for q in 'abc']; legs.append(dict(n=f'leg{i % 4}{s}', i=i % 4, sd=-1 if s == 'L' else 1))
        else: names = ['arm' + s, 'fore' + s, 'hand' + s]
        r.chain(names, 'hips', l); chains.append([r.ix[n] for n in names])
        ext.update({names[0]: (0, .2), names[1]: (.2, .6), names[2]: (.6, 1)})
    r.meta.update(rig='crawler', hipY=0.6, legs=legs, thick=0.5, stride=1.0, ext=ext)
    r.sock('chest', 'hips', c0); r.sock('head', 'head', c0 + [0, .1, .45]); r.sock('mouth', 'head', c0 + [0, 0, .55]); r.sock('back', 'hips', c0 + [0, .4, 0])
    r.sock('handL', 'handL', limbs[8][3]); r.sock('handR', 'handR', limbs[9][3])
    cw = lambda P: (np.full((len(P), 1), 1), np.ones((len(P), 1)))
    build('crab', 'crab', r, length=2.0, skinner=lambda h: limb_skin(h, X, lab, D, chains, cw, smooth=3), g=grade(sat=0.6, gain=0.75, gamma=1.15, tint=(0.95, 0.92, 0.95), rough=(0.2, 0.6)), **k)

@c
def kraken(**k):
    d = load('kraken', length=2.0); r = Rig(); c0 = V(0, 0.95, 0.05)
    r.add('root', None, (0, 0, 0), skip=True); r.add('hips', 'root', c0, V(0, 1.25, -0.1)); r.add('head', 'hips', V(0, 1.25, -0.1), V(0, 1.5, -0.8))
    core = lambda X: (np.linalg.norm((X - [0, 1.3, -0.25]) / [0.45, 0.6, 0.8], axis=1) < 1) | (X[:, 1] > 1.05)
    limbs, X, lab, D = trace_limbs(d, core, 8, segs=4, sep=0.7, minlen=0.6)
    chains, ext = [], {}
    for i, l in enumerate(limbs):
        names = [f'tent{chr(65 + i)}{q}' for q in range(4)]; r.chain(names, 'hips', l); chains.append([r.ix[n] for n in names])
        for q, n in enumerate(names): ext[n] = (q / 4, (q + 1) / 4)
    r.meta.update(rig='crawler', hipY=0.9, thick=0.5, stride=1.2, ext=ext, tentAmp=0.45)
    r.sock('chest', 'hips', c0); r.sock('head', 'head', V(0, 1.4, 0)); r.sock('mouth', 'hips', V(0, 0.9, 0.5)); r.sock('back', 'head', V(0, 1.7, -0.3))
    r.sock('handL', 'hips', V(0.4, 0.6, 0.5)); r.sock('handR', 'hips', V(-0.4, 0.6, 0.5))
    def cw(P):
        t = np.clip((P[:, 1] - 1.0) / 0.4 + (-P[:, 2]) * 0.3, 0, 1); return np.tile([1, 2], (len(P), 1)), np.stack([1 - t, t], 1)
    build('kraken', 'kraken', r, length=2.0, skinner=lambda h: limb_skin(h, X, lab, D, chains, cw, blend=0.2, smooth=20), g=grade(sat=0.7, gain=1.1, gamma=1.0, tint=(0.85, 0.95, 1.1), rough=(0.15, 0.6)), **k)

def run(a):
    n, pv = a
    try: C[n](preview=pv)
    except Exception:
        import traceback; print(n, 'FAILED'); traceback.print_exc()

if __name__ == '__main__':
    pv = '-p' in sys.argv; names = [a for a in sys.argv[1:] if a != '-p'] or list(C)
    with Pool(7) as p: p.map(run, [(n, pv) for n in names])
