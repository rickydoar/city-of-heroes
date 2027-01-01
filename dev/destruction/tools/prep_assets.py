"""Offline asset prep for src/destruction. Usage: python3 prep_assets.py <shared assets dir> <generated dir> <out dir>"""
import sys, os, shutil
import numpy as np
from PIL import Image, ImageFilter
from scipy import ndimage
from scipy.spatial import cKDTree

A, G, O = sys.argv[1:4]
for d in ('tex', 'fx', 'decal'):
    os.makedirs(f'{O}/{d}', exist_ok=True)

def load(p, mode='RGB', size=None):
    im = Image.open(p).convert(mode)
    if size: im = im.resize((size, size), Image.LANCZOS)
    return np.asarray(im).astype(np.float32) / 255

def save(a, p, q=88):
    a = (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)
    im = Image.fromarray(a)
    if p.endswith('.webp'): im.save(p, quality=q, method=5, exact=True)
    elif p.endswith('.jpg'): im.convert('RGB').save(p, quality=q)
    else: im.save(p)

def seamless(a, band=0.18):
    n = a.shape[0]
    r = np.roll(np.roll(a, n // 2, 0), n // 2, 1)
    t = np.abs(np.linspace(-1, 1, n))
    w = np.clip((1 - t) / (band * 2), 0, 1)
    w = w * w * (3 - 2 * w)
    m = np.minimum(w[:, None], w[None, :])
    # sharpen the blend so the crossfade stays crisp
    m = np.clip((m - 0.5) * 2.2 + 0.5 + (ndimage.gaussian_filter(np.random.RandomState(1).rand(n, n), 6) - 0.5) * 6 * (1 - np.abs(m * 2 - 1)), 0, 1)
    if a.ndim == 3: m = m[..., None]
    return a * m + r * (1 - m)

def normal_from(h, s):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * s
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * s
    n = np.stack([-dx, dy, np.ones_like(h)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return n * 0.5 + 0.5

def desat(a, k, gain=1.0):
    l = (a * [0.3, 0.59, 0.11]).sum(-1, keepdims=True)
    return (l + (a - l) * k) * gain

# ---- generated PBR sets
for name, src, sat, gain, strength in (('rubble', 'dx_rubble', 0.45, 0.72, 9), ('broken', 'dx_broken', 0.5, 0.78, 7)):
    a = seamless(desat(load(f'{G}/{src}.jpg'), sat, gain))
    l = a.mean(-1)
    h = ndimage.gaussian_filter(l, 1.5, mode='wrap') * 0.6 + ndimage.gaussian_filter(l, 6, mode='wrap') * 0.4
    h = (h - h.min()) / (h.max() - h.min())
    ao = np.clip(1 + (h - ndimage.gaussian_filter(h, 10, mode='wrap')) * 3, 0.35, 1)
    save(a, f'{O}/tex/{name}_c.jpg')
    save(normal_from(h, strength), f'{O}/tex/{name}_n.jpg', 90)
    save(np.stack([ao, 0.82 + 0.15 * (1 - h), h], -1), f'{O}/tex/{name}_a.jpg')

# ---- library PBR sets: arm blue channel replaced by height
lib = {'concrete': 'concrete_wall_008', 'debris': 'concrete_debris', 'cracked': 'cracked_concrete', 'brick': 'red_brick_03',
       'wood': 'weathered_brown_planks', 'rust': 'rust_coarse_01', 'asphalt': 'asphalt_02', 'dirt': 'dry_ground_rocks',
       'burned': 'burned_ground_01', 'plaster': 'worn_plaster_wall', 'gravel': 'rubble', 'ice': 'Ice003'}
for k, v in lib.items():
    d = f'{A}/textures/{v}'
    s = 1024 if k in ('concrete', 'debris', 'asphalt', 'dirt', 'gravel') else 512
    a = load(f'{d}/albedo.jpg', size=s)
    if k == 'gravel': a = desat(a, 0.5, 0.8)
    save(a, f'{O}/tex/{k}_c.jpg', 85)
    save(load(f'{d}/normal.jpg', size=s), f'{O}/tex/{k}_n.jpg', 88)
    arm = load(f'{d}/arm.jpg', size=512)
    arm[..., 2] = load(f'{d}/height.jpg', 'L', 512)
    save(arm, f'{O}/tex/{k}_a.jpg', 85)

save(load(f'{G}/dx_rooms.jpg'), f'{O}/tex/rooms_c.jpg', 85)

# ---- decal mask atlas 4x2 of 512: R = coverage/darkness, G = height-ish, B = core
N = 512
yy, xx = np.mgrid[0:N, 0:N] / (N - 1) * 2 - 1
rad = np.sqrt(xx ** 2 + yy ** 2)
edge = np.clip((1 - rad) / 0.15, 0, 1)

def inv(p): return np.clip((0.93 - load(p, 'L', N)) / 0.85, 0, 1)
def alpha(p):
    a = load(p, 'RGBA', N); return a[..., 3] * (1 - a[..., :3].mean(-1) * 0.6)

masks = [
    inv(f'{G}/crack1.jpg'), inv(f'{G}/crack2.jpg'),
    alpha(f'{A}/vfx/decals/crack_impact_b/albedo.webp'), alpha(f'{A}/vfx/decals/scorch_a/albedo.webp'),
    inv(f'{G}/dx_soot.jpg'), alpha(f'{A}/vfx/decals/scorch_c/albedo.webp'),
    inv(f'{G}/dx_licht.jpg'), np.clip((load(f'{G}/dx_frost.jpg', 'L', N) - 0.06) * 1.3, 0, 1),
]
atlas = np.zeros((N * 2, N * 4, 3), np.float32)
for i, m in enumerate(masks):
    m = m * edge
    soft = ndimage.gaussian_filter(m, 5)
    wide = ndimage.gaussian_filter(m, 22)
    wide = np.clip(wide / max(wide.max(), 1e-3), 0, 1)
    atlas[(i // 4) * N:(i // 4 + 1) * N, (i % 4) * N:(i % 4 + 1) * N] = np.stack([m, soft, wide], -1)
save(atlas, f'{O}/decal/masks.jpg', 92)

g = load(f'{A}/vfx/decals/crack_glass/albedo.webp', 'RGBA', 512)
save(g[..., 3] * edge, f'{O}/decal/glass.jpg', 92)

# ---- tileable damage noise 512: R fbm, G voronoi cell id, B voronoi edge distance
rs = np.random.RandomState(7)
def fbm(n, base, oct=5, seed=0):
    r = np.random.RandomState(seed); out = np.zeros((n, n)); amp = 1; tot = 0
    for o in range(oct):
        f = base * 2 ** o
        g = r.rand(f, f)
        z = ndimage.zoom(np.tile(g, (3, 3)), n / f, order=3, mode='grid-wrap')[n:2 * n, n:2 * n]
        out += z * amp; tot += amp; amp *= 0.5
    out /= tot
    return (out - out.min()) / (out.max() - out.min())

def voronoi(n, cells, seed, warp):
    r = np.random.RandomState(seed)
    pts = r.rand(cells, 2)
    tiled = np.concatenate([pts + [i, j] for i in (-1, 0, 1) for j in (-1, 0, 1)])
    tree = cKDTree(tiled)
    gy, gx = np.mgrid[0:n, 0:n] / n
    q = np.stack([gx + warp[0], gy + warp[1]], -1).reshape(-1, 2)
    d, idx = tree.query(q, k=2)
    ids = r.rand(cells)[idx[:, 0] % cells].reshape(n, n)
    e = (d[:, 1] - d[:, 0]).reshape(n, n)
    return ids, e

w = ((fbm(N, 8, 4, 3) - 0.5) * 0.08, (fbm(N, 8, 4, 4) - 0.5) * 0.08)
ids, e = voronoi(N, 90, 5, w)
ids2, e2 = voronoi(N, 400, 6, (w[0] * 0.5, w[1] * 0.5))
crack = np.minimum(np.clip(e / 0.02, 0, 1), np.clip(e2 / 0.008, 0, 1) * 0.5 + 0.5)
save(np.stack([fbm(N, 4, 6, 1), ids, crack], -1), f'{O}/tex/noise.png')
