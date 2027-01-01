"""Repacks Unity Labs (CC0) Houdini flipbooks for src/city/fx/particles.ts.
usage: fx.py <flipbook dir> <out dir>
Smoke sheets store R = normalised shading (0.5 = mean), G = density, B = thickness."""
import sys, shutil
import numpy as np
from PIL import Image
from scipy import ndimage as nd
src, out = sys.argv[1:3]

def frames(name, c, r, n, size):
    im = Image.open(f'{src}/{name}.webp').convert('RGBA'); W, H = im.size
    res = []
    for k in range(n):
        x, y = k % c, k // c
        f = im.crop((round(x * W / c), round(y * H / r), round((x + 1) * W / c), round((y + 1) * H / r)))
        a = np.asarray(f).astype(np.float32) / 255
        res.append(np.dstack([np.asarray(Image.fromarray(a[..., i]).resize(size, Image.BICUBIC)) for i in range(4)]).clip(0, 1))
    return res

def smoke(fr, gain=1.0, per_frame=False):
    def mean(fs):
        w = sum(f[..., 3].sum() for f in fs); return sum((f[..., 0] * f[..., 3]).sum() for f in fs) / max(w, 1e-3)
    g = mean(fr); res = []
    S = fr[0].shape[0]
    e = np.minimum.reduce(list(np.meshgrid(np.arange(S), np.arange(S))) + [S - 1 - v for v in np.meshgrid(np.arange(S), np.arange(S))])
    edge = np.clip(e / (S * 0.04), 0, 1)
    for f in fr:
        l, a = f[..., 0], f[..., 3]
        m = mean([f]) if per_frame else g
        m = max(m, 0.05)
        # bleed shading outward so filtering has no dark rims
        fill = nd.gaussian_filter(l * a, S / 16) / np.maximum(nd.gaussian_filter(a, S / 16), 1e-3)
        fill = np.where(nd.gaussian_filter(a, S / 16) > 0.01, fill, m)
        l = np.where(a > 0.15, l, fill * (1 - a / 0.15) + l * (a / 0.15))
        res.append(np.dstack([np.clip(l / m * 0.5, 0, 1), np.clip(a * gain, 0, 1) * edge, nd.gaussian_filter(a, S / 12)]))
    return res

def sheet(fr, cols, rows, name, mode='RGB', q=90):
    h, w, ch = fr[0].shape
    s = np.zeros((h * rows, w * cols, ch), np.float32)
    if ch == 3 and name != 'fx_fire': s[..., 0] = 0.5
    for i, f in enumerate(fr): s[(i // cols) * h:(i // cols + 1) * h, (i % cols) * w:(i % cols + 1) * w] = f
    Image.fromarray((s * 255 + 0.5).astype(np.uint8), mode).save(f'{out}/{name}.webp', quality=q)

sheet(smoke(frames('smoke_billow_a', 8, 8, 64, (128, 128))) + smoke(frames('smoke_wispy_b', 8, 8, 64, (128, 128)), 1.5), 16, 8, 'fx_smoke')
sheet(smoke(frames('dust_burst_sim', 5, 5, 24, (256, 256)), 1.0, True) + smoke(frames('smoke_burst_dark', 5, 5, 24, (256, 256)), 1.0, True), 8, 6, 'fx_burst')
shutil.copy(f'{src}/explosion_hd.webp', f'{out}/fx_blast.webp')

fire = np.zeros((2048, 2048, 3), np.float32)
for i, f in enumerate(frames('fire_flame_a', 16, 4, 64, (128, 256))):
    fire[(i // 16) * 256:(i // 16 + 1) * 256, (i % 16) * 128:(i % 16 + 1) * 128] = f[..., :3] * f[..., 3:]
for j, n in enumerate(['fireball_b', 'fireball_a']):
    for i, f in enumerate(frames(n, 8, 8, 64, (128, 128))):
        y, x = 1024 + (i // 8) * 128, j * 1024 + (i % 8) * 128
        fire[y:y + 128, x:x + 128] = f[..., :3]
Image.fromarray((fire * 255).astype(np.uint8)).save(f'{out}/fx_fire.webp', quality=88)
