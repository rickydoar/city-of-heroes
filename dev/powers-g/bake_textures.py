"""Bakes the packed ice and frost textures in public/powers/g from source images.

usage: python3 bake_textures.py <src_dir> <out_dir>
src_dir holds ice_cracks.jpg, frost_decal.jpg, frost_stars.jpg, ice_color.jpg, ice_normal.jpg, ice_rough.jpg, snow_normal.jpg, snow_height.jpg
"""
import math, sys, os
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage

src, out = sys.argv[1], sys.argv[2]
N = 1024
rng = np.random.default_rng(7)

def load(n, mode='L', size=N):
    return np.asarray(Image.open(os.path.join(src, n)).convert(mode).resize((size, size), Image.LANCZOS), np.float32) / 255

def save(a, n, q=92):
    im = Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8))
    im.save(os.path.join(out, n), quality=q, subsampling=0)

def norm(a, lo=1, hi=99.5):
    l, h = np.percentile(a, [lo, hi]); return np.clip((a - l) / (h - l), 0, 1)

def fbm(n=N, beta=1.8, seed=0):
    r = np.random.default_rng(seed)
    f = np.fft.fftfreq(n); k = np.sqrt(f[:, None] ** 2 + f[None, :] ** 2); k[0, 0] = 1
    s = (r.normal(size=(n, n)) + 1j * r.normal(size=(n, n))) / k ** beta; s[0, 0] = 0
    return norm(np.real(np.fft.ifft2(s)))

def tileable(a):
    """Hide seams by blending a half-offset copy through a noisy mask."""
    n = a.shape[0]; y, x = np.mgrid[0:n, 0:n] / n
    d = np.minimum(np.minimum(x, 1 - x), np.minimum(y, 1 - y))
    m = np.clip((d - 0.03 + (fbm(n, 1.5, 3) - 0.5) * 0.12) / 0.12, 0, 1)
    b = np.roll(a, (n // 2, n // 2), (0, 1))
    return a * m + b * (1 - m)

def dendrites(n=N, seeds=90, wrap=True):
    S = 2; W = n * S
    im = Image.new('L', (W, W), 0); d = ImageDraw.Draw(im)
    def line(x0, y0, x1, y1, v, w):
        for ox in (-W, 0, W):
            for oy in (-W, 0, W):
                if -50 < x0 + ox < W + 50 and -50 < y0 + oy < W + 50:
                    d.line([(x0 + ox, y0 + oy), (x1 + ox, y1 + oy)], fill=int(v), width=w)
    def grow(x, y, a, L, depth, v, bend):
        steps = int(L / 6); gap = rng.uniform(8, 16); acc = 0
        for i in range(steps):
            a += bend + rng.normal(0, 0.03)
            nx, ny = x + math.cos(a) * 6, y + math.sin(a) * 6
            t = i / steps
            line(x, y, nx, ny, v * (1 - 0.5 * t), max(1, 3 - depth))
            acc += 6
            if depth < 3 and acc > gap:
                acc = 0
                for s in (-1, 1):
                    if rng.random() < 0.85:
                        grow(nx, ny, a + s * rng.uniform(0.8, 1.15), L * (1 - t) * rng.uniform(0.25, 0.5) + 8, depth + 1, v * 0.85, bend * 0.5)
            x, y = nx, ny
    for _ in range(seeds):
        x, y = rng.uniform(0, W, 2); base = rng.uniform(0, 6.28); bend = rng.normal(0, 0.012)
        for k in range(rng.integers(2, 5)):
            grow(x, y, base + k * rng.uniform(0.9, 2.2), rng.uniform(120, 420), 1, rng.uniform(150, 255), bend)
    return np.asarray(im.resize((n, n), Image.LANCZOS), np.float32) / 255

# ice_pack: R internal fractures, G crystal facets, B frost dendrites
cracks = norm(tileable(load('ice_cracks.jpg')), 5, 99.7)
facets = norm(load('ice_color.jpg'), 2, 99.5)
den = dendrites()
grain = fbm(N, 0.6, 11)
stars = load('frost_stars.jpg')
frost = np.clip(den * 1.1 + ndimage.gaussian_filter(den, 6, mode='wrap') * 1.2 + (grain - 0.5) * 0.35 + stars * 0.18, 0, 1)
save(np.dstack([cracks, facets, norm(frost, 0.5, 99.5)]), 'ice_pack.jpg')

# ice_surf: RG surface normal, B roughness
nm = load('ice_normal.jpg', 'RGB')
# add gentle melt ripples so flat faces break up reflections
h = fbm(N, 2.2, 5) + 0.25 * fbm(N, 1.4, 6)
gy, gx = np.gradient(np.pad(h, 1, mode='wrap')); gx, gy = gx[1:-1, 1:-1], gy[1:-1, 1:-1]
s = 0.12 / (np.std(gx) + 1e-6)
nx = (nm[..., 0] * 2 - 1) * 1.5 - gx * s; ny = (nm[..., 1] * 2 - 1) * 1.5 + gy * s
rough = norm(load('ice_rough.jpg'))
save(np.dstack([nx * 0.5 + 0.5, ny * 0.5 + 0.5, rough]), 'ice_surf.jpg')

# snow: RG normal, B height
sn = load('snow_normal.jpg', 'RGB'); sh = norm(load('snow_height.jpg'))
save(np.dstack([sn[..., 0], sn[..., 1], sh]), 'snow_pack.jpg')

# frost decal: R coverage, G growth order (0 centre .. 1 edge), B relief
m = load('frost_decal.jpg'); m = np.clip((m - 0.06) / 0.85, 0, 1)
y, x = (np.mgrid[0:N, 0:N] - N / 2) / (N / 2); r = np.sqrt(x * x + y * y)
m = m * np.clip((1 - r) / 0.08, 0, 1)
soft = ndimage.gaussian_filter(m, 40); soft /= soft.max()
order = np.clip(r * 0.75 + (1 - soft) * 0.35 - m * 0.12 + (fbm(N, 1.8, 9) - 0.5) * 0.35 - 0.05, 0, 1)
relief = norm(ndimage.gaussian_filter(m, 1.2) - ndimage.gaussian_filter(m, 10))
save(np.dstack([m, order, relief]), 'frost_decal.jpg')

# noise: R fbm, G ridged, B fine fbm
M = 512
a = fbm(M, 1.7, 21); b = fbm(M, 1.9, 22); rid = 1 - np.abs(b * 2 - 1)
c = fbm(M, 1.2, 23)
save(np.dstack([a, norm(rid ** 3), c]), 'noise.jpg')
