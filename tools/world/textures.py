#!/usr/bin/env python3
"""Pack PBR textures into vertical strips (one 512px layer per material) for a
DataArrayTexture, plus a foliage atlas and a tileable noise/water-normal map."""
import os, json, math
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy.ndimage import gaussian_filter
from common import *
from fetch import TEXTURES

N = 512
rng = np.random.default_rng(7)


def fnoise(n, beta=2.0, seed=0, aniso=1.0):
    r = np.random.default_rng(seed)
    f = np.fft.fftfreq(n)
    fx, fy = np.meshgrid(f, f)
    k = np.sqrt((fx * aniso) ** 2 + fy ** 2)
    k[0, 0] = 1
    spec = (r.normal(size=(n, n)) + 1j * r.normal(size=(n, n))) / k ** (beta / 2)
    spec[0, 0] = 0
    a = np.fft.ifft2(spec).real
    a = (a - a.mean()) / a.std()
    return a


def u8(a):
    return (np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)


def materials():
    os.makedirs(os.path.join(OUT, 'tex'), exist_ok=True)
    alb = np.zeros((N * len(TEXTURES), N, 3), np.uint8)
    nrm = np.zeros_like(alb)
    means = []
    for i, (name, _) in enumerate(TEXTURES):
        a = np.asarray(Image.open(cache('tex', f'{name}_diff_1k.jpg')).convert('RGB').resize((N, N), Image.LANCZOS))
        n = np.asarray(Image.open(cache('tex', f'{name}_nor_gl_1k.jpg')).convert('RGB').resize((N, N), Image.LANCZOS))
        alb[i * N:(i + 1) * N] = a
        nrm[i * N:(i + 1) * N] = n
        lin = (a / 255.0) ** 2.2
        means.append([round(float(v), 4) for v in lin.reshape(-1, 3).mean(0)])
    Image.fromarray(alb).save(os.path.join(OUT, 'tex', 'albedo.webp'), quality=82, method=5)
    Image.fromarray(nrm).save(os.path.join(OUT, 'tex', 'normal.webp'), quality=85, method=5)
    return means


def noise():
    n = 512
    ch = [fnoise(n, 2.6, 1), fnoise(n, 1.8, 2), fnoise(n, 1.0, 3), fnoise(n, 2.2, 4, 6.0)]
    Image.fromarray(u8(np.stack([c * 0.2 + 0.5 for c in ch[:3]], -1))).save(os.path.join(OUT, 'tex', 'noise.png'))
    # water normals from a directional wave spectrum
    r = np.random.default_rng(11)
    f = np.fft.fftfreq(n) * n
    fx, fy = np.meshgrid(f, f)
    k = np.sqrt(fx ** 2 + fy ** 2) + 1e-6
    d = (fx * 0.8 + fy * 0.6) / k
    amp = np.exp(-1 / (k / 5) ** 2) / k ** 2.1 * (0.25 + np.abs(d) ** 2)
    amp[k > 120] = 0
    h = np.fft.ifft2(amp * (r.normal(size=(n, n)) + 1j * r.normal(size=(n, n)))).real
    h = h / h.std()
    h = -np.abs(h) * 0.4 + h * 0.6  # choppier crests
    gy, gx = np.gradient(h)
    s = 2.2
    v = np.stack([-gx * s, -gy * s, np.ones_like(h)], -1)
    v /= np.linalg.norm(v, axis=-1, keepdims=True)
    Image.fromarray(u8(v * .5 + .5)).save(os.path.join(OUT, 'tex', 'water.png'))
    # smoke puff
    m = 256
    yy, xx = np.mgrid[-1:1:m * 1j, -1:1:m * 1j]
    rad = np.sqrt(xx ** 2 + yy ** 2)
    nz = fnoise(m, 2.4, 21)
    a = np.clip((1 - rad) * 1.8 + nz * 0.35 - 0.3, 0, 1) * np.clip((1 - rad) * 4, 0, 1)
    sh = np.clip(0.75 - yy * 0.25 + nz * 0.12, 0, 1)
    Image.fromarray(u8(np.stack([sh, sh, sh, a], -1))).save(os.path.join(OUT, 'tex', 'smoke.png'))


def bleed(im):
    a = np.asarray(im.convert('RGBA')).astype(np.float32)
    w = a[..., 3:] / 255
    mean = (a[..., :3] * w).sum((0, 1)) / max(w.sum(), 1)
    rgb = a[..., :3] * w + mean * (1 - w)
    return Image.fromarray(np.concatenate([rgb, a[..., 3:]], -1).astype(np.uint8))


def palm(n=512):
    im = Image.new('RGBA', (n * 2, n * 2), (0, 0, 0, 0))
    d = ImageDraw.Draw(im)
    S_ = n * 2
    cx = S_ / 2
    for i in range(46):
        t = i / 46
        y = S_ * (0.97 - t * 0.9)
        L = S_ * 0.46 * math.sin(math.pi * min(1, t * 0.9 + 0.12)) ** 0.7
        for sgn in (-1, 1):
            ang = math.radians(55 - 25 * t + rng.uniform(-6, 6))
            ex, ey = cx + sgn * L * math.sin(ang), y - L * math.cos(ang)
            g = int(rng.uniform(85, 125))
            col = (int(g * .62), g, int(g * .32), 255)
            d.polygon([(cx, y + 9), (cx, y - 9), ((cx + ex) / 2, (y + ey) / 2 - 12), (ex, ey), ((cx + ex) / 2, (y + ey) / 2 + 6)], fill=col)
    d.line([(cx, S_), (cx, S_ * 0.06)], fill=(120, 115, 60, 255), width=12)
    return im.resize((n, n), Image.LANCZOS)


def foliage():
    # 4x2 atlas: oak, ash, pine, aspen | palm, cypress clump, eucalyptus, flowers
    n = 512
    tiles = [Image.open(cache('tex', f'leaf_{k}.png')).convert('RGBA').resize((n, n), Image.LANCZOS) for k in ('oak', 'ash', 'pine', 'aspen')]
    a = np.asarray(tiles[3]).astype(np.float32)
    l = a[..., :3].mean(-1, keepdims=True)
    a[..., :3] = np.clip(l * np.array([.62, .85, .38]), 0, 255)
    tiles[3] = Image.fromarray(a.astype(np.uint8))
    tiles.append(palm())
    # dense clump built from many small copies
    def clump(src, count, scale, tint, spread=0.36):
        im = Image.new('RGBA', (n, n), (0, 0, 0, 0))
        for i in range(count):
            s = int(n * scale * rng.uniform(.7, 1.2))
            t = src.resize((s, s)).rotate(rng.uniform(0, 360), expand=False)
            a = np.asarray(t).astype(np.float32)
            k = 0.55 + 0.5 * i / count
            a[..., :3] = np.clip(a[..., :3] * np.array(tint) * k, 0, 255)
            ang, r = rng.uniform(0, 6.283), spread * n * math.sqrt(rng.uniform(0, 1)) * (1 - .3 * i / count)
            im.alpha_composite(Image.fromarray(a.astype(np.uint8)), (int(np.clip(n / 2 + math.cos(ang) * r - s / 2, 0, n - s)), int(np.clip(n / 2 + math.sin(ang) * r - s / 2, 0, n - s))))
        return im
    tiles.append(clump(tiles[2], 90, .3, (.8, .95, .75), .34))
    tiles.append(clump(tiles[1], 40, .45, (.85, .95, .95)))
    fl = clump(tiles[0], 40, .4, (.8, .95, .7))
    d = ImageDraw.Draw(fl)
    for _ in range(70):
        ang, r = rng.uniform(0, 6.283), .33 * n * math.sqrt(rng.uniform())
        x, y = n / 2 + math.cos(ang) * r, n / 2 + math.sin(ang) * r
        c = [(235, 70, 120), (250, 150, 190), (240, 240, 235), (220, 50, 60)][rng.integers(4)]
        for _ in range(5):
            ox, oy = rng.normal(0, 6, 2)
            d.ellipse([x + ox - 5, y + oy - 5, x + ox + 5, y + oy + 5], fill=c + (255,))
    tiles.append(fl)
    atlas = Image.new('RGBA', (n * 4, n * 2))
    for i, t in enumerate(tiles):
        atlas.paste(bleed(t), ((i % 4) * n, (i // 4) * n))
    atlas.save(os.path.join(OUT, 'tex', 'foliage.webp'), quality=88, method=5, exact=True)


if __name__ == '__main__':
    means = materials()
    noise()
    foliage()
    json.dump({'layers': [t[0] for t in TEXTURES], 'means': means, 'size': N}, open(os.path.join(OUT, 'tex', 'materials.json'), 'w'))
