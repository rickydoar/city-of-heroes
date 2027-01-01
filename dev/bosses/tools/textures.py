# Builds the shared textures in public/bosses/fx from generated and CC0 sources.
import os, sys, numpy as np
from PIL import Image
from scipy import ndimage
GEN, LIB = sys.argv[1:3]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../../public/bosses/fx'); os.makedirs(OUT, exist_ok=True)

def load(p, n=1024): return np.asarray(Image.open(p).convert('RGB').resize((n, n), Image.LANCZOS)).astype(np.float32) / 255
def save(a, name, q=85): Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8)).save(f'{OUT}/{name}.webp', quality=q)
def tile(a):
    n = a.shape[0]; r = np.roll(a, (n // 2, n // 2), (0, 1)); x = np.abs(np.linspace(-1, 1, n))
    w = np.clip((np.maximum(x[:, None], x[None]) - 0.7) / 0.25, 0, 1)[..., None]; return a * (1 - w) + r * w
def normal(h, k):
    dx = ndimage.sobel(h, 1, mode='wrap') * k; dy = ndimage.sobel(h, 0, mode='wrap') * k
    v = np.stack([-dx, dy, np.ones_like(h)], -1); v /= np.linalg.norm(v, axis=-1, keepdims=True); return v * 0.5 + 0.5
def lum(a): return a @ np.array([0.3, 0.59, 0.11], np.float32)
def norm(a): lo, hi = np.percentile(a, [1, 99]); return np.clip((a - lo) / (hi - lo), 0, 1)

for n, k in (('hide', 3), ('keratin', 2), ('flesh', 2.5)):
    a = tile(load(f'{GEN}/{n}.jpg')); h = norm(ndimage.gaussian_filter(lum(a), 1.2, mode='wrap'))
    save(a, n + '_a'); save(normal(h, k), n + '_n')
for n, src in (('rock', 'concrete_debris'), ('stone', 'rock_face_03'), ('ice', 'Ice003')):
    save(load(f'{LIB}/{src}/albedo.jpg', 512), n + '_a'); save(load(f'{LIB}/{src}/normal.jpg', 512), n + '_n')

# tileable noise: r fbm, g warped fbm, b ridged
N = 512; rng = np.random.default_rng(5)
def fbm(seed):
    g = np.random.default_rng(seed); o = np.zeros((N, N))
    for i, s in enumerate((48, 24, 12, 6, 3)):
        f = ndimage.gaussian_filter(g.standard_normal((N, N)), s, mode='wrap'); o += f / f.std() * 0.55 ** i
    return norm(o)
a, b, c2 = fbm(1), fbm(2), fbm(3)
yy, xx = np.mgrid[0:N, 0:N]
w = ndimage.map_coordinates(c2, [yy + (a - .5) * 120, xx + (b - .5) * 120], order=1, mode='grid-wrap')
save(np.dstack([a, norm(w), norm(1 - np.abs(b * 2 - 1)) ** 3]), 'noise', 92)

# flipbooks and decals from the shared CC0 library
V = f'{LIB}/../vfx'
for s, d, n in (('smoke_puff_six_pos', 'smoke', 1536), ('smoke_puff_six_neg', 'smoke_neg', 1536), ('dust_impact_six_pos', 'plume', 1536), ('dust_impact_six_neg', 'plume_neg', 1536),
                ('explosion_ground', 'explosion', 2048), ('explosion_ground_emissive', 'explosion_e', 1024), ('explosion_air', 'airburst', 1536), ('explosion_air_emissive', 'airburst_e', 1024),
                ('fireball_b', 'fireball', 1024), ('fire_blaze', 'flame', 1536)):
    im = Image.open(f'{V}/flipbooks/{s}.webp')
    if im.width > n: im = im.resize((n, n), Image.LANCZOS)
    im.save(f'{OUT}/{d}.webp', quality=88)
for s, d in (('crack_impact_a/albedo.webp', 'crater'), ('crack_impact_a/normal.jpg', 'crater_n'), ('scorch_a/albedo.webp', 'scorch'), ('scorch_a/emissive.webp', 'scorch_e')):
    Image.open(f'{V}/decals/{s}').save(f'{OUT}/{d}.webp', quality=88)
