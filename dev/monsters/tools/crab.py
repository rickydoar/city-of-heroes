# Unpacks the Grab3D crab (CC0) from Ironhaven's coastal-meshes.json into the extract.py layout.
import json, base64, os, shutil, sys
import numpy as np
src, out = sys.argv[1], sys.argv[2]; os.makedirs(out, exist_ok=True)
sp = json.load(open(f'{src}/coastal-meshes.json'))['species']['runner']
for name, m in [('hi', sp['body']), ('lo', sp['low']['body'])]:
    n = m['vertices']; b = base64.b64decode(m['data']); uo = (21 * n + 3) // 4 * 4
    P = np.frombuffer(b, '<f4', n * 3).reshape(-1, 3).copy()
    N = np.frombuffer(b, '<i2', n * 3, 12 * n).reshape(-1, 3) / 32767.0
    U = np.frombuffer(b, '<f4', n * 2, uo).reshape(-1, 2).copy(); U[:, 1] = 1 - U[:, 1]
    L = np.frombuffer(b, 'u1', n, uo + 8 * n)
    I = np.frombuffer(base64.b64decode(m['indices']), '<u2' if m['indexType'] == 'u16' else '<u4').reshape(-1, 3)
    print(name, np.unique(L, return_counts=True))
    I = I[L[I[:, 0]] == 5]; keep, I = np.unique(I, return_inverse=True)
    P, N, U = P[keep], N[keep].astype(np.float32), U[keep]
    _, W = np.unique(np.round(P * 1e5).astype(np.int64), axis=0, return_inverse=True)
    np.savez(f'{out}/{name}.npz', P=P, N=N, U=U, I=I.reshape(-1).astype(np.int32), W=W.reshape(-1))
shutil.copy(f'{src}/crab-color.png', f'{out}/albedo.png'); shutil.copy(f'{src}/crab-normal.png', f'{out}/normal.png')
