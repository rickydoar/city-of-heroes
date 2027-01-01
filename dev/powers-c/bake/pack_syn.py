"""Packs the volume flipbooks and surface masks used by the synergy effects.
usage: pack_syn.py <assets dir>
volumes.jpg: 16x8 cells of 192px, four 32-frame sequences. R = heat, G = shading, B = opacity.
  0 ground explosion, 1 air explosion, 2 expanding puff, 3 looping column.
fracture.jpg: tileable. R = lava cracks, G = frost veins, B = frost grain."""
import os, sys
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.spatial import cKDTree

src = sys.argv[1]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../../public/powers/c')
C = 192


def load(name):
    a = np.asarray(Image.open(f'{src}/vfx/flipbooks/{name}.webp').convert('RGBA')).astype(np.float32) / 255
    s = a.shape[0] // 8
    return [a[(i // 8) * s:(i // 8 + 1) * s, (i % 8) * s:(i % 8 + 1) * s] for i in range(0, 64, 2)]


def rs(f):
    return np.asarray(Image.fromarray(np.ascontiguousarray(f)).resize((C, C), Image.LANCZOS)).clip(0, 1)


def save(a, name):
    Image.fromarray((a.clip(0, 1) * 255 + 0.5).astype(np.uint8), 'RGB').save(os.path.join(OUT, name), quality=90, subsampling=0)


yy, xx = np.mgrid[0:C, 0:C]
edge = np.clip(np.minimum.reduce([xx, yy, C - 1 - xx, C - 1 - yy]) / 6, 0, 1)
atlas = np.zeros((C * 8, C * 16, 3), np.float32)
for q, name in enumerate(['explosion_ground', 'explosion_air', 'smoke_puff', 'smoke_column']):
    fr = load(name)
    em = load(name + '_emissive') if 'explosion' in name else None
    lum = [f[..., :3].mean(-1) for f in fr]
    vals = np.concatenate([l[f[..., 3] > 0.5] for l, f in zip(lum[12:], fr[12:])])
    lo, hi = np.percentile(vals, [3, 99])
    if em:
        heat = [(e[..., 0] * 0.4 + e[..., 1] * 0.7 + e[..., 2] * 0.3) * e[..., 3] for e in em]
        gain = 1 / np.percentile(np.concatenate([h[h > 0.05] for h in heat[:8]]), 97)
    for i, f in enumerate(fr):
        a = f[..., 3]
        sh = ((lum[i] - lo) / (hi - lo)).clip(0, 1)
        if em:
            sh = np.where(heat[i] > 0.1, sh * 0.5, sh)
        sh = np.where(a > 0.05, sh, 0.4)
        h = (heat[i] * gain).clip(0, 1) if em else np.zeros_like(a)
        k = q * 32 + i
        x, y = (k % 16) * C, (k // 16) * C
        atlas[y:y + C, x:x + C] = np.stack([rs(h) * edge, rs(sh), rs(a) * edge], -1)
save(atlas, 'volumes.jpg')

# ---- fracture masks ----
N = 1024
rng = np.random.default_rng(5)
fy, fx = np.fft.fftfreq(N)[:, None] * N, np.fft.fftfreq(N)[None, :] * N
Y, X = np.mgrid[0:N, 0:N].astype(np.float32)


def noise(lo, hi, beta=1.0):
    f = np.hypot(fx, fy)
    amp = np.where((f >= lo) & (f <= hi), 1 / np.maximum(f, 1) ** beta, 0)
    a = np.fft.ifft2((rng.standard_normal((N, N)) + 1j * rng.standard_normal((N, N))) * amp).real
    return ((a - a.mean()) / a.std()).astype(np.float32)


def norm(a, lo=1, hi=99.5):
    l, h = np.percentile(a, [lo, hi])
    return ((a - l) / (h - l)).clip(0, 1)


def cells(n, warp):
    pts = rng.random((n, 2)) * N
    tree = cKDTree(pts, boxsize=N)
    q = np.stack([((X + warp[0]) % N).ravel(), ((Y + warp[1]) % N).ravel()], -1)
    d, idx = tree.query(q, k=2)
    return (d[:, 1] - d[:, 0]).reshape(N, N), idx[:, 0].reshape(N, N)


def jag(k):
    return [noise(3, 90, 1.5) * k, noise(3, 90, 1.5) * k]


# Lava: wide irregular fissures with finer branches.
e1, _ = cells(28, jag(16))
e2, _ = cells(140, jag(8))
w = norm(noise(2, 10))
lava = np.exp(-e1 / (4 + 10 * w)) + 0.25 * np.exp(-e1 / 30) + 0.5 * np.exp(-e2 / 3.5) * np.clip(noise(3, 12) + 0.6, 0, 1)
lava = gaussian_filter(lava, 1.0, mode='wrap') * (0.8 + 0.2 * norm(noise(10, 80)))
lava = norm(lava, 0, 99)

# Frost veins: sharp thin fractures.
f1, id1 = cells(40, jag(6))
f2, id2 = cells(260, jag(4))
veins = np.exp(-f1 / 2.2) + 0.6 * np.exp(-f2 / 1.6) * np.clip(noise(4, 16) + 0.5, 0, 1)
veins = gaussian_filter(veins, 0.6, mode='wrap')

# Frost grain: feathery dendrites.
g = np.zeros((N, N), np.float32)
for i, f in enumerate([6, 12, 24, 48, 96, 192]):
    g += (1 - np.abs(noise(f, f * 2, 0.5))) ** 2 * 0.7 ** i
wx, wy = noise(3, 12), noise(3, 12)
g = map_coordinates(g, [Y + wy * 25, X + wx * 25], order=1, mode='grid-wrap')
tone = rng.random(260)[id2] * 0.25 + rng.random(40)[id1] * 0.25
grain = norm(norm(g) * 0.7 + tone + 0.5 * np.exp(-f1 / 14))
save(np.stack([lava, veins.clip(0, 1), grain], -1), 'fracture.jpg')
