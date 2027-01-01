"""Bakes interior-mapping tiles from CC0 Poly Haven HDRIs into a 4x4 atlas (rooms.jpg).
Tiles 0-5 offices, 6-11 shops, 12-15 halls and lobbies. Each tile views a unit box (x,y in -1..1, z in -2..0) from (0,0,1)."""
import os, subprocess
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '../../../public/landmarks/tex/rooms.jpg')
CACHE = '/tmp/lmcache/hdr'; os.makedirs(CACHE, exist_ok=True)
N = 512

def read_hdr(f):
    b = open(f, 'rb').read(); i = b.index(b'\n\n') + 2; j = b.index(b'\n', i)
    _, h, _, w = b[i:j].split(); h, w = int(h), int(w); p = j + 1
    out = np.zeros((h, 4, w), np.uint8)
    for y in range(h):
        p += 4
        for c in range(4):
            x = 0; row = out[y, c]
            while x < w:
                n = b[p]; p += 1
                if n > 128: n -= 128; row[x:x + n] = b[p]; p += 1
                else: row[x:x + n] = np.frombuffer(b, np.uint8, n, p); p += n
                x += n
    o = out.transpose(0, 2, 1).astype(np.float32)
    return o[..., :3] * np.exp2(o[..., 3:] - 136)

yy, xx = np.mgrid[0:N, 0:N]
sx, sy = (xx + .5) / N * 2 - 1, 1 - (yy + .5) / N * 2
t = np.minimum(np.minimum(1 / np.maximum(abs(sx), 1e-6), 1 / np.maximum(abs(sy), 1e-6)), 3.0)
hit = np.stack([sx * t, sy * t, 1 - t], -1) - [0, -0.15, -0.8]
d = hit / np.linalg.norm(hit, axis=-1, keepdims=True)

def one(L):
    n, repo, rot = L; f = f'{CACHE}/{n}.hdr'
    if not os.path.exists(f): subprocess.run(['curl', '-sSfL', '--retry', '3', '-o', f, f'https://raw.githubusercontent.com/zuujis-cc0/{repo}/main/{n}/{n}_1k.hdr'], check=True)
    img = read_hdr(f); h, w = img.shape[:2]
    u = ((np.arctan2(d[..., 0], -d[..., 2]) / (2 * np.pi) + .5 + float(rot)) % 1 * w).astype(int) % w
    v = np.clip((np.arccos(np.clip(d[..., 1], -1, 1)) / np.pi * h).astype(int), 0, h - 1)
    a = img[v, u]; l = a.mean(-1)
    x = a * (0.2 / max(np.exp(np.log(l + 1e-4).mean()), 1e-4))
    x = np.clip((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0, 1)
    m = x.mean((0, 1)); x = np.clip(x * (m.mean() / m) ** 0.8, 0, 1)  # remove colour casts
    g = x.mean(-1, keepdims=True); x = g + (x - g) * 0.8
    return (x ** (1 / 2.2) * 255).astype(np.uint8)

rows = [l.split() for l in open(os.path.join(HERE, 'rooms.txt')) if l.strip()]
with ThreadPoolExecutor(8) as ex: tiles = list(ex.map(one, rows))
g = np.zeros((4 * N, 4 * N, 3), np.uint8)
for i, tl in enumerate(tiles): g[i // 4 * N:i // 4 * N + N, i % 4 * N:i % 4 * N + N] = tl
Image.fromarray(g).save(OUT, quality=85)
