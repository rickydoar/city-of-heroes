"""Pack smoke and fire flipbooks into two atlases. Usage: python3 prep_fx.py <shared assets dir> <out dir>"""
import sys, os
import numpy as np
from PIL import Image
from scipy import ndimage

A, O = sys.argv[1:3]
F = f'{A}/vfx/flipbooks/'
os.makedirs(f'{O}/fx', exist_ok=True)

def frames(name, c, r):
    im = Image.open(F + name + '.webp').convert('RGBA')
    w, h = im.size[0] / c, im.size[1] / r
    return [im.crop((round((k % c) * w), round((k // c) * h), round((k % c + 1) * w), round((k // c + 1) * h))) for k in range(c * r)]

S = 256
def arr(im): return np.asarray(im.resize((S, S), Image.LANCZOS)).astype(np.float32) / 255

def recenter(fr):
    a = np.asarray(fr).astype(np.float32) / 255
    m = a[..., 3]
    cy, cx = ndimage.center_of_mass(m)
    ys, xs = np.where(m > 0.08)
    ext = max(cx - xs.min(), xs.max() - cx, cy - ys.min(), ys.max() - cy) * 1.08
    return cx, cy, ext

def relight(a):
    """Derive six-way lighting from a prelit greyscale puff."""
    L, al = a[..., 0], a[..., 3]
    m = al > 0.3
    mean = L[m].mean() if m.any() else 0.4
    det = np.clip(L / max(mean, 0.05), 0.2, 2.2)
    det = np.where(al > 0.02, det, 1)
    h = ndimage.gaussian_filter(al, 14) * 1.0 + ndimage.gaussian_filter(L * al, 3) * 0.5
    gy, gx = np.gradient(h)
    k = 60
    nx, ny = -gx * k, gy * k  # +y up
    def trans(dx, dy):
        acc = np.zeros_like(al)
        for s in range(1, 9):
            acc += ndimage.shift(al, (dy * s * 7, -dx * s * 7), order=1, mode='constant')
        return np.exp(-acc * 0.28)
    def side(dx, dy, nd):
        t = trans(dx, dy)
        return np.clip((0.18 + 0.85 * t) * (0.75 + 0.45 * np.clip(nd, -1, 1)) * (0.45 + 0.55 * det), 0, 1)
    right, left, top, bot = side(1, 0, nx), side(-1, 0, -nx), side(0, 1, ny), side(0, -1, -ny)
    front = np.clip(0.62 * det, 0, 1)
    back = np.clip(0.75 * (1 - ndimage.gaussian_filter(al, 8)) + 0.08 * det, 0, 1)
    return np.stack([right, top, back, al], -1), np.stack([left, bot, front], -1)

pos = np.zeros((2048, 2048, 4), np.float32); neg = np.zeros((2048, 2048, 3), np.float32)
def put(i, p, n):
    y, x = (i // 8) * S, (i % 8) * S
    # bleed colour outward so filtering stays clean
    pos[y:y + S, x:x + S] = p; neg[y:y + S, x:x + S] = n

# 0..31: dense Houdini billow, recentred and normalised in size
src = frames('dust_burst_sim', 5, 5)
info = np.array([recenter(f) for f in src])
info = ndimage.uniform_filter1d(info, 5, axis=0, mode='nearest')
def crop(i):
    cx, cy, e = info[i]
    return arr(src[i].transform((S, S), Image.EXTENT, (cx - e, cy - e, cx + e, cy + e), Image.BICUBIC))
cache = {i: crop(i) for i in range(2, 25)}
for j in range(32):
    t = 2 + j / 31 * 21
    i0 = int(t); i1 = min(i0 + 1, 24); f = t - i0
    put(j, *relight(cache[i0] * (1 - f) + cache[i1] * f))

# 32..63: softer six-way puff
sp, sn = frames('smoke_puff_six_pos', 8, 8), frames('smoke_puff_six_neg', 8, 8)
for j in range(32):
    k = 6 + int(j / 31 * 54)
    p, n = arr(sp[k]), arr(sn[k])[..., :3]
    put(32 + j, p, n)

def out(a, path, q=90):
    Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)).save(path, quality=q, method=5, exact=True, alpha_quality=90)
out(pos, f'{O}/fx/smoke_pos.webp'); out(neg, f'{O}/fx/smoke_neg.webp')

# fire atlas 2048x2048: top half 64 frames 128x256 (16x4) flame; bottom-left 32 frames blaze 8x4 of 256; bottom-right fireball
fire = Image.new('RGB', (2048, 2048))
for k, f in enumerate(frames('fire_flame_a', 16, 4)):
    a = np.asarray(f).astype(np.float32) / 255
    rgb = a[..., :3] * a[..., 3:]
    fire.paste(Image.fromarray((rgb * 255).astype(np.uint8)).resize((128, 256)), ((k % 16) * 128, (k // 16) * 256))
bl = frames('fire_blaze', 8, 8); fb = frames('fireball_a', 8, 8)
for k in range(16):
    fire.paste(bl[k * 2].convert('RGB').resize((256, 256)), ((k % 8) * 256, 1024 + (k // 8) * 256))
    fire.paste(fb[k * 4].convert('RGB').resize((256, 256)), ((k % 8) * 256, 1536 + (k // 8) * 256))
fire.save(f'{O}/fx/fire.webp', quality=88, method=5)
Image.open(F + 'explosion_hd.webp').save(f'{O}/fx/explosion.webp', quality=88, method=5, exact=True)
