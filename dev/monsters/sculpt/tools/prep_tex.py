"""python3 prep_tex.py <generated dir> <scan dir>. Packs tileable surface textures: RGB albedo (flattened) and a height map derived from luminance or the scan's displacement."""
import os, sys, numpy as np
from PIL import Image
from scipy import ndimage
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../tex')
N = 1024

def load(p, mode='RGB'): return np.asarray(Image.open(p).convert(mode).resize((N, N), Image.LANCZOS)).astype(np.float32) / 255

def flatten(a, s=90):
    l = a.mean(-1, keepdims=True); b = ndimage.gaussian_filter(l, (s, s, 0), mode='reflect')
    return np.clip(a * (l.mean() / np.maximum(b, 0.02)), 0, 1)

def seamless(a):
    """Cross-fades with a half-offset copy so the edges wrap."""
    r = np.roll(a, (N // 2, N // 2), (0, 1))
    t = np.abs(np.linspace(-1, 1, N)); e = np.clip((np.maximum(t[:, None], t[None]) - 0.6) / 0.35, 0, 1)[..., None]
    m = a.mean((0, 1)); o = (a - m) * (1 - e) + (r - m) * e
    return np.clip(m + o / np.sqrt((1 - e) ** 2 + e ** 2), 0, 1)

def norm(h): lo, hi = np.percentile(h, [1, 99]); return np.clip((h - lo) / (hi - lo + 1e-6), 0, 1)

def save(name, a, h):
    Image.fromarray((a * 255).astype(np.uint8)).save(f'{OUT}/{name}.jpg', quality=88)
    Image.fromarray((norm(h) * 255).astype(np.uint8)).save(f'{OUT}/{name}_h.jpg', quality=90)

if __name__ == '__main__':
    gen, scan = sys.argv[1], sys.argv[2]
    for n in ['muscle', 'hide', 'chitin', 'bone']:
        a = seamless(flatten(load(f'{gen}/tex_{n}.jpg'))); l = a.mean(-1)
        save(n, a, l - ndimage.gaussian_filter(l, 40, mode='wrap'))
    for n, i in [('bark', 'Bark001'), ('bark2', 'Bark014'), ('moss', 'Moss002'), ('rock', 'Rock020'), ('lava', 'Lava001'), ('onyx', 'Onyx013')]:
        a = load(f'{scan}/{i}_Color.jpg'); hp = f'{scan}/{i}_Displacement.jpg'
        h = load(hp, 'L') if os.path.exists(hp) else a.mean(-1)
        save(n, a, h)
