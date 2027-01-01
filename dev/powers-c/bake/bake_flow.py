"""Bakes the tileable turbulence used by the synergy effects (public/powers/c/flow.jpg).
R: flame tongues advected through a curl field, flowing along V. G: billowing cells. B: fine ridged filaments."""
import os
import numpy as np
from PIL import Image
from scipy.ndimage import map_coordinates, gaussian_filter

N = 1024
rng = np.random.default_rng(21)
fy, fx = np.fft.fftfreq(N)[:, None] * N, np.fft.fftfreq(N)[None, :] * N
yy, xx = np.mgrid[0:N, 0:N].astype(np.float32)


def spectral(lo, hi, beta=1.0, stretch=1.0):
    f = np.hypot(fx, fy * stretch)
    amp = np.where((f >= lo) & (f <= hi), 1 / np.maximum(f, 1) ** beta, 0)
    ph = rng.standard_normal((N, N)) + 1j * rng.standard_normal((N, N))
    a = np.fft.ifft2(ph * amp).real
    return ((a - a.mean()) / a.std()).astype(np.float32)


def samp(a, y, x):
    return map_coordinates(a, [y, x], order=1, mode='grid-wrap')


def warp(a, wx, wy, k):
    return samp(a, yy + wy * k, xx + wx * k)


def norm(a, lo=1, hi=99):
    l, h = np.percentile(a, [lo, hi])
    return np.clip((a - l) / (h - l), 0, 1)


def curl(p):
    gy = (np.roll(p, -1, 0) - np.roll(p, 1, 0)) * 0.5
    gx = (np.roll(p, -1, 1) - np.roll(p, 1, 1)) * 0.5
    s = np.sqrt((gx ** 2 + gy ** 2).mean())
    return gy / s, -gx / s


wx, wy = spectral(2, 8, 1.2), spectral(2, 8, 1.2)

# Flame: smooth tongues folded by iterated curl advection, with creased bright sheets.
src = spectral(4, 48, 1.25, stretch=3.0)
c1x, c1y = curl(spectral(2, 6, 1.0))
c2x, c2y = curl(spectral(6, 16, 1.0))
c3x, c3y = curl(spectral(16, 40, 1.0))
px, py = xx.copy(), yy.copy()
for i in range(14):
    vx = samp(c1x, py, px) * 2.0 + samp(c2x, py, px) * 1.2 + samp(c3x, py, px) * 0.5
    vy = samp(c1y, py, px) * 2.0 + samp(c2y, py, px) * 1.2 + samp(c3y, py, px) * 0.5
    px += vx
    py += vy + 4.0
s = samp(src, py, px)
sheet = np.exp(-np.abs(s) * 2.2)
fine = samp(spectral(10, 90, 1.1, stretch=2.5), py, px)
r = norm(s * 1.0 + sheet * 0.7 + fine * 0.35, 4, 99.6)
r = gaussian_filter(r, 0.7, mode='wrap') ** 1.3

# Billows: summed absolute noise, warped.
b = np.zeros((N, N))
for i, f in enumerate([3, 6, 12, 24, 48]):
    b += np.abs(spectral(f, f * 2, 0.5)) * 0.55 ** i
b = warp(b, wx, wy, 22)
g = norm(b, 1, 99.5)

# Filaments: thin ridges.
m = np.zeros((N, N))
w = np.ones((N, N))
for i, f in enumerate([4, 8, 16, 32, 64]):
    n = spectral(f, f * 2, 0.5, stretch=2.0)
    ridge = np.clip(1 - np.abs(n) * 0.9, 0, 1) ** 3
    m += ridge * w * 0.6 ** i
    w = np.clip(ridge * 1.2, 0.2, 1)
m = warp(m, wx, wy, 30)
c = norm(m, 2, 99.7)

img = (np.stack([r, g, c], -1) * 255).astype(np.uint8)
out = os.path.join(os.path.dirname(__file__), '../../../public/powers/c/flow.jpg')
Image.fromarray(img).save(out, quality=92, subsampling=0)
