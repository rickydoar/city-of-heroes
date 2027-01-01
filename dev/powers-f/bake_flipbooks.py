"""Offline baker: raymarches 3D noise volumes into lit flipbooks.
smoke_a.png: R = light from +X, G = light from +Y, B = light from front, A = density
smoke_b.png: R = light from -X, G = light from -Y, B = inner emission (temperature)
Frames 0-31 explosion, 32-63 four looping-ish puffs of 8 frames.
Run: python3 dev/powers-f/bake_flipbooks.py  (needs numpy + ffmpeg)"""
import numpy as np, subprocess, os, sys
from multiprocessing import Pool
OUT = os.path.join(os.path.dirname(__file__), '../../public/powers/f')
rng = np.random.default_rng(7)
N = 64

def vnoise(per, seed):
    r = np.random.default_rng(seed).random((per, per, per)).astype(np.float32)
    x = np.arange(N) * per / N
    i = x.astype(int); f = x - i; f = f * f * (3 - 2 * f); j = (i + 1) % per
    g = lambda A, B, C: r[np.ix_(A, B, C)]
    fx, fy, fz = f[:, None, None], f[None, :, None], f[None, None, :]
    c = lambda B, C: g(i, B, C) * (1 - fx) + g(j, B, C) * fx
    d = lambda C: c(i, C) * (1 - fy) + c(j, C) * fy
    return (d(i) * (1 - fz) + d(j) * fz).astype(np.float32)

def worley(per, seed):
    r = np.random.default_rng(seed)
    pts = r.random((per, per, per, 3)).astype(np.float32)
    x = (np.arange(N) + .5) * per / N
    X, Y, Z = np.meshgrid(x, x, x, indexing='ij')
    I = np.floor(X).astype(int), np.floor(Y).astype(int), np.floor(Z).astype(int)
    best = np.full(X.shape, 9., np.float32)
    for a in (-1, 0, 1):
        for b in (-1, 0, 1):
            for c in (-1, 0, 1):
                ci = [I[0] + a, I[1] + b, I[2] + c]
                p = pts[ci[0] % per, ci[1] % per, ci[2] % per]
                d = np.sqrt((ci[0] + p[..., 0] - X) ** 2 + (ci[1] + p[..., 1] - Y) ** 2 + (ci[2] + p[..., 2] - Z) ** 2)
                best = np.minimum(best, d)
    return (1 - np.clip(best, 0, 1)).astype(np.float32)

def up(v, M):
    # trilinear upsample of tileable volume
    n = v.shape[0]; x = np.arange(M) * n / M; i = x.astype(int); f = (x - i).astype(np.float32); j = (i + 1) % n
    v = v[i] * (1 - f)[:, None, None] + v[j] * f[:, None, None]
    v = v[:, i] * (1 - f)[None, :, None] + v[:, j] * f[None, :, None]
    return v[:, :, i] * (1 - f) + v[:, :, j] * f

M = 192
def build():
    w = worley(4, 1) * .5 + worley(8, 2) * .32 + worley(16, 3) * .18
    f = vnoise(4, 4) * .5 + vnoise(8, 5) * .3 + vnoise(16, 6) * .2
    base = up(w * .8 + f * .2, M)
    det = worley(8, 8) * .5 + worley(16, 9) * .3 + vnoise(32, 10) * .2
    det2 = np.tile(det, (3, 3, 3))
    n = base * .78 + det2 * .22
    n = (n - n.mean()) / n.std()
    return n.astype(np.float32), up((f - f.mean()) / f.std(), M)

NOISE = WARP = None
def init():
    global NOISE, WARP
    NOISE = np.load('/tmp/n1.npy'); WARP = np.load('/tmp/n2.npy')

def frame(args):
    k, total, seed, kind = args
    t = k / (total - 1)
    r = np.random.default_rng(seed)
    off = r.integers(0, M, 3)
    sh = int(t * (40 if kind == 'blast' else 24))
    n = np.roll(NOISE, (off[0] + sh // 3, off[1] - sh, off[2] + sh // 4), (0, 1, 2))
    w = np.roll(WARP, (off[2], off[0] - sh // 2, off[1]), (0, 1, 2))
    ax = np.linspace(-1, 1, M, dtype=np.float32)
    X, Y, Z = np.meshgrid(ax, ax, ax, indexing='ij')  # X right, Y up, Z toward viewer
    d = np.full(X.shape, -9, np.float32)
    grow = 0.6 + 0.4 * (1 - (1 - t) ** 3) if kind == 'blast' else 0.92 + 0.08 * t
    for _ in range(14):
        c = r.normal(size=3); c /= np.linalg.norm(c); c *= r.uniform(.25, .5) * grow
        rad = r.uniform(.3, .42) * grow
        d = np.maximum(d, (1 - np.sqrt((X - c[0]) ** 2 + (Y - c[1]) ** 2 + (Z - c[2]) ** 2) / rad) * rad / .6)
    R = np.sqrt(X * X + Y * Y + Z * Z)
    d = np.maximum(d, 1 - R / (.62 * grow))
    er = (0.02 + 0.6 * t ** 1.7) if kind == 'blast' else 0.08 + 0.1 * t
    amp = (.2 + .14 * t) if kind == 'blast' else .22
    dens = np.clip((d + n * amp + w * .06 - er) * (5.0 if kind == 'blast' else 3.0), 0, 1)
    dens *= np.clip((0.97 - R) * 8, 0, 1)
    sig = dens * (0.2 if kind == 'blast' else 0.13) * (128 / M) * (1 - .5 * t if kind == 'blast' else 1)
    def trans(axis, rev):
        s = np.flip(sig, axis) if rev else sig
        c = np.cumsum(s, axis=axis) * 0.9
        tr = np.exp(-c * 1.2) * .7 + np.exp(-c * .2) * .3
        return np.flip(tr, axis) if rev else tr
    # view from +Z
    sz = sig[:, :, ::-1]
    T = np.exp(-np.cumsum(sz, axis=2))
    Tprev = np.concatenate([np.ones((M, M, 1), np.float32), T[:, :, :-1]], 2)
    wgt = (Tprev - T)[:, :, ::-1]
    A = wgt.sum(2)
    acc = lambda L: (L * wgt).sum(2) / np.maximum(A, 1e-3)
    fill = lambda img, v: np.where(A > 0.02, img, v)
    px, nx, py, ny, pz = [acc(trans(a, rv)) for a, rv in ((0, True), (0, False), (1, True), (1, False), (2, True))]
    temp = np.clip((d * 1.4 + (.95 if kind == 'blast' else .6) - n * .35 - t * (1.9 if kind == 'blast' else 1.5)), 0, 1.5) / 1.5
    # emission seen through thinner optical depth
    Te = np.exp(-np.cumsum(sz * .35, axis=2))[:, :, ::-1]
    em = (temp * dens * Te).sum(2) * .1 * 128 / M
    o1 = np.stack([fill(px, .5), fill(py, .6), fill(pz, .6), A], -1)
    o2 = np.stack([fill(nx, .5), fill(ny, .3), np.clip(em, 0, 1)], -1)
    f = lambda o: np.transpose(o, (1, 0, 2))[::-1]
    return f(o1), f(o2)

def save(img, name):
    h, w, c = img.shape
    fmt = 'rgba' if c == 4 else 'rgb24'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', fmt, '-s', f'{w}x{h}', '-i', '-', os.path.join(OUT, name)], input=(np.clip(img, 0, 1) * 255).astype(np.uint8).tobytes(), check=True)

if __name__ == '__main__':
    n, w = build(); np.save('/tmp/n1.npy', n); np.save('/tmp/n2.npy', w)
    G = 8
    jobs = [(k, 32, 3, 'blast') for k in range(32)] + [(k, 8, 20 + v, 'puff') for v in range(4) for k in range(8)]
    with Pool(8, init) as p:
        fr = p.map(frame, jobs)
    for idx, suf in ((0, 'a'), (1, 'b')):
        sheet = np.concatenate([np.concatenate([fr[r * G + c][idx] for c in range(G)], 1) for r in range(G)], 0)
        save(sheet, f'smoke_{suf}.png')
