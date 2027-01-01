"""Textures for the synergy effects of packs A and B. Usage: python3 pack_syn.py <shared assets dir>"""
import sys, os, math
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
src = sys.argv[1]; out = 'public/powers/a/syn/'
os.makedirs(out, exist_ok=True)
rng = np.random.default_rng(7)

def L(p): return Image.open(p).convert('L')
def arr(im): return np.asarray(im).astype(np.float32) / 255
def img(a): return Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8))
def norm(a): lo, hi = np.percentile(a, [1, 99]); return np.clip((a - lo) / (hi - lo), 0, 1)
def save(a, n, q=90): img(a).save(out + n, quality=q, subsampling=0)

# noise: R warped, G ridged, B fbm
N = src + '/vfx/noise/'
save(np.dstack([norm(arr(L(N + n + '.png'))) for n in ['warped', 'ridged', 'fbm']]), 'noise.jpg', 92)

# lava: R heat, G crust height, B crust detail
T = src + '/textures/Lava004/'
em = np.asarray(Image.open(T + 'emissive.jpg').convert('RGB')).astype(np.float32) / 255
heat = norm(em[..., 0] * 0.5 + em[..., 1] * 0.5)
save(np.dstack([heat, norm(arr(L(T + 'height.jpg'))), norm(arr(L(T + 'albedo.jpg')))]), 'lava.jpg')

# tileable fracture cells: R distance to edge (1 at edge), G per-cell value, B fine cracks
def cells(n, k, warp=0.0):
    pts = rng.random((k, 2)) * n
    y, x = np.mgrid[0:n, 0:n].astype(np.float32)
    w = np.asarray(L(N + 'fbm.png').resize((n, n))).astype(np.float32) / 255 - 0.5
    w2 = np.roll(w, n // 3, axis=0)
    x = x + w * warp * n; y = y + w2 * warp * n
    d1 = np.full((n, n), 1e9, np.float32); d2 = d1.copy(); idx = np.zeros((n, n), np.float32)
    for i, (px, py) in enumerate(pts):
        dx = np.abs(x - px) % n; dx = np.minimum(dx, n - dx); dy = np.abs(y - py) % n; dy = np.minimum(dy, n - dy)
        d = np.sqrt(dx * dx + dy * dy)
        c = d < d1; d2 = np.where(c, d1, np.minimum(d2, d)); idx = np.where(c, i / k, idx); d1 = np.where(c, d, d1)
    return d2 - d1, idx
e1, i1 = cells(512, 22, 0.12); e2, _ = cells(512, 70, 0.1)
save(np.dstack([np.exp(-e1 / 7), (i1 * 7.31) % 1, np.exp(-e2 / 3.5)]), 'cells.jpg')

# ground marks, 2x1 atlas. R core line, G halo, B scorch. Left: radial fracture. Right: Lichtenberg burn.
S = 2048
def stroke(dr, pts, w0, w1):
    for i in range(len(pts) - 1):
        t = i / len(pts); w = max(1, int(w0 + (w1 - w0) * t))
        dr.line([pts[i], pts[i + 1]], fill=255, width=w); dr.ellipse([pts[i][0] - w / 2, pts[i][1] - w / 2, pts[i][0] + w / 2, pts[i][1] + w / 2], fill=255)
def walk(dr, x, y, a, length, w, step, jit, branch, depth, spread, snap=False):
    pts = [(x, y)]; n = int(length / step); base = a
    for i in range(n):
        if snap: a = base + rng.normal(0, jit) + 0.25 * math.sin(i * 0.5 + base * 9)
        else: a += rng.normal(0, jit); a += (base - a) * 0.12
        x += math.cos(a) * step; y += math.sin(a) * step; pts.append((x, y))
        if depth > 0 and rng.random() < branch:
            walk(dr, x, y, a + rng.choice([-1, 1]) * rng.uniform(0.4, spread), length * (1 - i / n) * rng.uniform(0.4, 0.8), w * (1 - i / n) * 0.7, step, jit, branch, depth - 1, spread, snap)
    stroke(dr, pts, w, 1)
def scorch(seed):
    y, x = np.mgrid[0:1024, 0:1024] / 512 - 1; r = np.hypot(x, y)
    f = np.roll(norm(arr(L(N + 'fbm.png').resize((1024, 1024)))), seed, axis=1); g = norm(arr(L(N + 'ridged.png').resize((1024, 1024))))
    return np.clip((0.85 - r + (f - 0.5) * 0.6) * 2.2, 0, 1) * (0.55 + 0.45 * g) * np.clip((1 - r) * 6, 0, 1)
def mark(draw, seed, halo):
    im = Image.new('L', (S, S)); draw(ImageDraw.Draw(im)); im = im.resize((1024, 1024), Image.LANCZOS)
    core = arr(im); h = arr(im.filter(ImageFilter.GaussianBlur(halo))) * 3 + arr(im.filter(ImageFilter.GaussianBlur(halo * 3))) * 2.5
    return np.dstack([core, np.clip(h, 0, 1), scorch(seed)])
def fracture(dr):
    c = S / 2
    for i in range(13):
        a = i / 13 * 6.283 + rng.uniform(-0.2, 0.2)
        walk(dr, c + math.cos(a) * 20, c + math.sin(a) * 20, a, rng.uniform(450, 960), rng.uniform(9, 18), 30, 0.55, 0.1, 3, 1.1, True)
    for ring in [130, 240, 390, 580]:
        a = rng.uniform(0, 6.28)
        while a < 6.28 + 3:
            span = rng.uniform(0.3, 0.9); r = ring * rng.uniform(0.9, 1.1); pts = []
            for k in range(12):
                b = a + span * k / 11; rr = r + rng.normal(0, 10); pts.append((c + math.cos(b) * rr, c + math.sin(b) * rr))
            stroke(dr, pts, 9 * (1 - ring / 800), 2); a += span + rng.uniform(0.3, 1.4)
def lichten(dr):
    c = S / 2
    for i in range(9):
        a = i / 9 * 6.283 + rng.uniform(-0.3, 0.3)
        walk(dr, c, c, a, rng.uniform(650, 980), 10, 14, 0.22, 0.16, 4, 0.9)
save(np.hstack([mark(fracture, 0, 4), mark(lichten, 300, 4)]), 'marks.jpg')
