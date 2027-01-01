"""Bakes the tileable noise atlas used by power pack C shaders.
R: fbm value noise, G: worley cells, B: ridged fbm. (Opaque RGB: browsers premultiply alpha.)"""
import zlib, struct, sys, os
import numpy as np

N = 512
rng = np.random.default_rng(7)
y, x = np.mgrid[0:N, 0:N] / N


def vnoise(f):
    g = rng.random((f, f))
    u, v = x * f, y * f
    i, j = np.floor(u).astype(int), np.floor(v).astype(int)
    fu, fv = u - i, v - j
    fu, fv = fu * fu * (3 - 2 * fu), fv * fv * (3 - 2 * fv)
    a, b = g[j % f, i % f], g[j % f, (i + 1) % f]
    c, d = g[(j + 1) % f, i % f], g[(j + 1) % f, (i + 1) % f]
    return (a + (b - a) * fu) * (1 - fv) + (c + (d - c) * fu) * fv


def norm(a):
    lo, hi = np.percentile(a, 0.5), np.percentile(a, 99.5)
    return np.clip((a - lo) / (hi - lo), 0, 1)


def fbm(base=4, oct=6):
    s, amp, tot = 0, 1, 0
    for o in range(oct):
        s = s + amp * vnoise(base << o)
        tot += amp
        amp *= 0.5
    return norm(s / tot)


def ridged(base=4, oct=6):
    s, amp = 0, 1
    for o in range(oct):
        n = 1 - np.abs(vnoise(base << o) * 2 - 1)
        s = s + amp * n * n
        amp *= 0.5
    return norm(s)


def worley(f):
    pts = rng.random((f, f, 2))
    u, v = x * f, y * f
    i, j = np.floor(u).astype(int), np.floor(v).astype(int)
    d1 = np.full((N, N), 9.0)
    d2 = np.full((N, N), 9.0)
    for dj in (-1, 0, 1):
        for di in (-1, 0, 1):
            ci, cj = (i + di) % f, (j + dj) % f
            d = np.hypot(i + di + pts[cj, ci, 0] - u, j + dj + pts[cj, ci, 1] - v)
            d2 = np.where(d < d1, d1, np.minimum(d2, d))
            d1 = np.minimum(d1, d)
    return d1, d2


def warp(img, wx, wy, amt):
    xi = ((x + (wx - 0.5) * amt) * N).astype(int) % N
    yi = ((y + (wy - 0.5) * amt) * N).astype(int) % N
    return img[yi, xi]


wx, wy = fbm(4, 4), fbm(4, 4)
r = norm(warp(fbm(4, 7), wx, wy, 0.18))
d1, d2 = worley(8)
g = norm(1 - d1)
b = norm(warp(ridged(4, 6), wx, wy, 0.12))
img = (np.stack([r, g, b], -1) * 255).astype(np.uint8)


def png(path, arr):
    h, w, c = arr.shape
    raw = b''.join(b'\0' + arr[k].tobytes() for k in range(h))
    def ch(t, d):
        return struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d) & 0xffffffff)
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n' + ch(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + ch(b'IDAT', zlib.compress(raw, 9)) + ch(b'IEND', b''))


out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), '../../public/powers/c/noise.png')
png(out, img)
