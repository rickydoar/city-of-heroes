"""Bakes real San Francisco street furniture and signals into public/city/geo.bin.
usage: geodata.py <geodata dir> <out file>
Layout (gzip): u32 json length, json header, then per layer Int16 x,z pairs in 0.5 m units."""
import sys, gzip, json, struct
import numpy as np
src, out = sys.argv[1:3]
F = json.load(gzip.open(f'{src}/street-furniture.json.gz'))
feat = F['features']

def pts(k, codes=None):
    f = feat[k]; a = np.array(f['xz'], np.float32).reshape(-1, 2)
    if codes is None: return a
    attr = f.get('attr', '-' * len(a))
    return a[np.array([c in codes for c in attr], bool)] if len(a) else a

def thin(a, d):
    seen, keep = {}, []
    for x, z in a:
        cx, cz = int(x // d), int(z // d)
        if any((x - p) ** 2 + (z - q) ** 2 < d * d for i in (-1, 0, 1) for j in (-1, 0, 1) for p, q in seen.get((cx + i, cz + j), [])): continue
        seen.setdefault((cx, cz), []).append((x, z)); keep.append((x, z))
    return np.array(keep, np.float32).reshape(-1, 2)

meters = np.array([r[:2] for r in F['parkingMeters']['rows'] if not r[3]], np.float32)
mid = np.array([r[1:3] for r in F['midblockSignals']['rows'] if r[0] == 1], np.float32).reshape(-1, 2)
layers = {
    'signal': np.concatenate([pts('trafficSignal'), mid]),
    'sigcross': pts('crossingNode', 'SI'),
    'stop': pts('stopSign'),
    'shelter': thin(pts('busStop', 'Ss'), 12),
    'busstop': thin(pts('busStop', 'fb-'), 15),
    'hydrant': pts('hydrant', 'p-'),
    'bench': thin(pts('bench'), 2.5),
    'bikerack': thin(pts('bicycleParking'), 3),
    'bin': thin(pts('wasteBasket'), 3),
    'mailbox': pts('postBox'),
    'bollard': pts('bollard'),
    'utility': thin(pts('streetCabinet'), 3),
    'meter': meters,
}
head, body, off = {}, b'', 0
for k, a in layers.items():
    a = a[(np.abs(a) < 16000).all(1)]
    q = np.round(a * 2).astype('<i2')
    head[k] = [off, len(q)]; off += len(q); body += q.tobytes()
    print(k, len(q))
j = json.dumps({'scale': 0.5, 'layers': head, 'credit': '(c) OpenStreetMap contributors, ODbL 1.0; DataSF/SFMTA, PDDL'}).encode()
j += b' ' * (-len(j) % 4)
open(out, 'wb').write(gzip.compress(struct.pack('<I', len(j)) + j + body, 9))
