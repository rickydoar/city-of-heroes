"""Packs the synergy effect textures in public/powers/d/synfx from the shared CC0 asset library.
Usage: python3 dev/powers-d/build_synfx.py <assets dir>"""
import sys, os, math, random
import numpy as np
from PIL import Image, ImageDraw, ImageFilter

src = sys.argv[1]
out = os.path.join(os.path.dirname(__file__), '../../public/powers/d/synfx')
os.makedirs(out, exist_ok=True)

def load(p, mode='RGBA'):
    return Image.open(os.path.join(src, p)).convert(mode)

def frame(im, cols, rows, i, size):
    w, h = im.width / cols, im.height / rows
    x, y = (i % cols) * w, (i // cols) * h
    f = im.crop((round(x), round(y), round(x + w), round(y + h)))
    return np.asarray(f.resize(size, Image.LANCZOS)).astype(np.float32) / 255

def edge(n, m=None):
    m = m or n
    y, x = np.mgrid[0:n, 0:m]
    d = np.minimum.reduce([x, y, m - 1 - x, n - 1 - y]) / (min(n, m) * 0.06)
    return np.clip(d, 0, 1)

def save(a, name, q=88):
    Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)).save(os.path.join(out, name), quality=q, subsampling=0)

C = 256
atlas = np.zeros((2048, 2048, 3), np.float32)
E = edge(C)

def put(clip, i, r, g, b):
    k = clip * 16 + i
    x, y = (k % 8) * C, (k // 8) * C
    atlas[y:y + C, x:x + C] = np.dstack([r * E, g * E, b])

ex = load('vfx/flipbooks/explosion_hd.webp')
dust = load('vfx/flipbooks/dust_burst_sim.webp')
ball = load('vfx/flipbooks/fireball_b.webp')
wisp = load('vfx/flipbooks/smoke_wispy_b.webp')
for i in range(16):
    f = frame(ex, 5, 5, round(2 + i * 21 / 15), (C, C))
    heat = np.clip((f[..., 0] - f[..., 2] * 0.8) * 1.1 + f[..., 1] * 0.45 * (f[..., 0] > 0.6), 0, 1)
    lum = f[..., :3].mean(-1)
    put(0, i, heat, f[..., 3], np.clip(lum * 2.2, 0, 1))
    f = frame(dust, 5, 5, round(2 + i * 20 / 15), (C, C))
    put(1, i, np.zeros_like(E), f[..., 3], np.clip(f[..., 0] / 0.8, 0, 1))
    f = frame(ball, 8, 8, i * 2, (C, C))
    heat = np.clip(f[..., 0] * 0.45 + f[..., 1] * 0.8, 0, 1)
    put(2, i, heat, np.clip(f[..., 0] * 1.6, 0, 1), np.zeros_like(E))
    f = frame(wisp, 8, 8, i * 2, (C, C))
    put(3, i, np.zeros_like(E), np.clip(f[..., 3] * 1.25, 0, 1), np.clip((f[..., 0] - 0.1) / 0.5, 0, 1))
save(atlas, 'atlas.jpg')

# flames: 32 frames of 128x256 in an 8x4 grid
fl = load('vfx/flipbooks/fire_flame_a.webp')
fa = np.zeros((1024, 1024), np.float32)
E2 = edge(256, 128)
for i in range(32):
    f = frame(fl, 16, 4, i, (128, 256))
    h = f[..., 3] * (0.35 + 0.65 * f[..., 1])
    x, y = (i % 8) * 128, (i // 8) * 256
    fa[y:y + 256, x:x + 128] = np.clip(h * 1.3, 0, 1) * E2
save(fa, 'flame.jpg')

# noise: R fbm, G warped, B ridged
ch = [np.asarray(load(f'vfx/noise/{n}.png', 'L')).astype(np.float32) / 255 for n in ('fbm', 'warped', 'ridged')]
ch = [np.clip((c - np.percentile(c, 1)) / (np.percentile(c, 99) - np.percentile(c, 1)), 0, 1) for c in ch]
save(np.dstack(ch), 'noise.jpg', 92)

# ice: R fractures, G frost grain, B broad cloud
ice = np.asarray(load('textures/Ice003/albedo.jpg', 'L').resize((512, 512), Image.LANCZOS)).astype(np.float32) / 255
ice = np.clip((ice - np.percentile(ice, 20)) / (np.percentile(ice, 99.5) - np.percentile(ice, 20)), 0, 1)
cell = np.asarray(load('vfx/noise/cellular.png', 'L')).astype(np.float32) / 255
save(np.dstack([ice, np.clip(ch[2] * 0.6 + cell * 0.5, 0, 1), ch[1]]), 'ice.jpg')

# ground masks: R branching discharge scar, G radial scorch, B cracks
N = 1024
def scar(seed, arms, width, wander):
    rnd = random.Random(seed)
    im = Image.new('L', (N * 2, N * 2), 0); d = ImageDraw.Draw(im)
    def branch(x, y, a, L, w, depth):
        steps = int(L / 14)
        for s in range(steps):
            a += rnd.gauss(0, wander)
            nx, ny = x + math.cos(a) * 16, y + math.sin(a) * 16
            ww = max(1.5, w * (1 - s / steps))
            d.line((x, y, nx, ny), fill=255, width=int(ww) + 1)
            x, y = nx, ny
            if depth < 4 and rnd.random() < 0.13:
                branch(x, y, a + rnd.choice((-1, 1)) * rnd.uniform(0.4, 1.0), L * (1 - s / steps) * rnd.uniform(0.4, 0.8), ww * 0.75, depth + 1)
    for k in range(arms):
        branch(N, N, k / arms * 6.283 + rnd.uniform(-0.3, 0.3), rnd.uniform(600, 950), width, 0)
    core = np.asarray(im.resize((N, N), Image.LANCZOS)).astype(np.float32) / 255
    halo = np.asarray(im.resize((N, N)).filter(ImageFilter.GaussianBlur(10))).astype(np.float32) / 255
    return np.clip(core * 0.8 + halo * 1.6, 0, 1)

scorch = np.asarray(load('vfx/decals/scorch_a/albedo.webp').resize((N, N)))[..., 3].astype(np.float32) / 255
crack = np.asarray(load('vfx/decals/crack_impact_a/albedo.webp').resize((N, N)))[..., 3].astype(np.float32) / 255
save(np.dstack([scar(4, 9, 16, 0.28), scorch, crack]), 'masks.jpg')
