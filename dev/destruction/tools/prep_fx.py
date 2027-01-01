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

# 32..47: softer six-way puff
sp, sn = frames('smoke_puff_six_pos', 8, 8), frames('smoke_puff_six_neg', 8, 8)
for j in range(16):
    k = 8 + int(j / 15 * 50)
    put(32 + j, arr(sp[k]), arr(sn[k])[..., :3])

# 48..63: broad cloud masses composited from many billows, so one sprite already reads as a connected bank
rs = np.random.RandomState(4)
yy, xx = np.mgrid[0:S, 0:S] / (S - 1) * 2 - 1
for v in range(4):
    blobs = []
    for b in range(16):
        a = rs.rand() * 6.283; d = np.sqrt(rs.rand()) * 0.55
        blobs.append((np.cos(a) * d * 1.15, np.sin(a) * d * 0.8 + 0.05, 0.28 + rs.rand() * 0.25, rs.randint(6, 16), rs.rand() < .5, rs.rand()))
    blobs.sort(key=lambda q: q[5])
    for t in range(4):
        acc = np.zeros((S, S)); L = np.zeros((S, S))
        for (bx, by, br, fi, fl, z) in blobs:
            src_f = cache[min(24, fi + t * 2)]
            if fl: src_f = src_f[:, ::-1]
            grow = 1 + t * 0.06
            n = int(S * br * grow * 1.25)
            im = np.asarray(Image.fromarray((src_f * 255).astype(np.uint8)).resize((n, n), Image.BILINEAR)).astype(np.float32) / 255
            cx = int((bx * grow * .5 + .5) * S) - n // 2; cy = int((by * grow * .5 + .5) * S) - n // 2
            x0, y0, x1, y1 = max(cx, 0), max(cy, 0), min(cx + n, S), min(cy + n, S)
            sub = im[y0 - cy:y1 - cy, x0 - cx:x1 - cx]
            al = sub[..., 3] * 0.85
            L[y0:y1, x0:x1] = L[y0:y1, x0:x1] * (1 - al) + sub[..., 0] * (0.8 + 0.4 * z) * al
            acc[y0:y1, x0:x1] = acc[y0:y1, x0:x1] * (1 - al) + al
        lum = L / np.maximum(acc, 1e-3)
        edge = np.clip((1 - np.sqrt(xx ** 2 + yy ** 2)) / 0.25, 0, 1)
        a = np.stack([lum, lum, lum, np.clip(acc * 1.3, 0, 1) * edge * (1 - t * 0.12)], -1)
        put(48 + v * 4 + t, *relight(a))

def out(a, path, q=90):
    Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)).save(path, quality=q, method=5, exact=True, alpha_quality=90)
out(pos, f'{O}/fx/smoke_pos.webp'); out(neg, f'{O}/fx/smoke_neg.webp')

# Fire atlas of simulated flipbooks, stored as heat (R) so the shader can ramp it without clipping to white.
def heat(f):
    a = np.asarray(f).astype(np.float32) / 255
    c = a[..., :3] * a[..., 3:]
    return np.clip(c[..., 0] * 0.45 + c[..., 1] * 0.4 + c[..., 2] * 0.35, 0, 1)
H = np.zeros((2048, 2048), np.float32)
def place(h, x, y, w, hh):
    H[y:y + hh, x:x + w] = np.asarray(Image.fromarray((h * 255).astype(np.uint8)).resize((w, hh), Image.LANCZOS)).astype(np.float32) / 255
for k, f in enumerate(frames('fire_flame_a', 16, 4)):
    place(heat(f), (k % 16) * 128, (k // 16) * 192, 128, 192)          # 0..768
for k, f in enumerate(frames('fire_flame_b', 16, 4)):
    place(heat(f), (k % 16) * 128, 768 + (k // 16) * 192, 128, 192)    # 768..1536
for k, f in enumerate(frames('fireball_b', 8, 8)[::2]):
    place(heat(f), (k % 16) * 128, 1536 + (k // 16) * 128, 128, 128)   # 1536..1792
for k, f in enumerate(frames('fireball_c', 8, 8)[::2]):
    h = heat(f); place(np.clip(h * 1.5, 0, 1), (k % 16) * 128, 1792 + (k // 16) * 128, 128, 128)
Image.fromarray((H * 255).astype(np.uint8)).convert('RGB').save(f'{O}/fx/fire.webp', quality=90, method=5)
Image.open(F + 'explosion_hd.webp').save(f'{O}/fx/explosion.webp', quality=88, method=5, exact=True)
