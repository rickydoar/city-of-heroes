"""Packs simulated flipbooks and debris textures for the hero auras.

Usage: python3 build_fx.py <asset library root>
Atlas layout (3x2 blocks of 8x8 frames): R density or heat, G shading.
"""
import json, os, sys
import numpy as np
from PIL import Image

SRC = sys.argv[1] if len(sys.argv) > 1 else os.environ.get('HERO_ASSETS', '/tmp/src/assets')
OUT = os.path.join(os.path.dirname(__file__), '../../../public/hero')
meta = json.load(open(f'{SRC}/vfx/vfx.json'))
N = 128

# name, kind, gain
BOOKS = [('smoke_billow_a', 'smoke', 1.0), ('fire_flame_a', 'fire', 1.0), ('smoke_wispy_b', 'smoke', 1.5),
         ('smoke_puff', 'smoke', 1.0), ('dust_ring', 'smoke', 1.2), ('fireball_b', 'fire', 1.25)]

atlas = np.zeros((2 * 8 * N, 3 * 8 * N, 3), np.float32)
edge = np.minimum(np.arange(N), np.arange(N)[::-1]) / 6.0
edge = np.clip(np.minimum(edge[:, None], edge[None, :]), 0, 1)
for b, (name, kind, gain) in enumerate(BOOKS):
    m = meta[f'flipbooks/{name}.webp']
    im = np.asarray(Image.open(f'{SRC}/vfx/flipbooks/{name}.webp').convert('RGBA')).astype(np.float32) / 255
    c, r = m['cols'], m['rows']
    h, w = im.shape[0] // r, im.shape[1] // c
    rgb, a = im[..., :3], im[..., 3]
    if kind == 'fire':
        lum = (rgb[..., 0] * 0.5 + rgb[..., 1] * 0.4 + rgb[..., 2] * 0.1) * a
        d, s = lum * gain, lum
    else:
        lum = rgb.mean(-1)
        sel = lum[a > 0.3]
        lo, hi = np.percentile(sel, 3), np.percentile(sel, 97)
        d, s = a * gain, np.clip((lum - lo) / max(hi - lo, 1e-3), 0, 1)
        s = np.where(a > 0.05, s, 0.5)
    for f in range(64):
        y, x = (f // c) * h, (f % c) * w
        fr = np.stack([d[y:y + h, x:x + w], s[y:y + h, x:x + w], np.zeros((h, w), np.float32)], -1)
        fr = np.asarray(Image.fromarray((np.clip(fr, 0, 1) * 255).astype(np.uint8)).resize((N, N), Image.LANCZOS)).astype(np.float32) / 255
        fr[..., 0] *= edge
        oy, ox = ((b // 3) * 8 + f // 8) * N, ((b % 3) * 8 + f % 8) * N
        atlas[oy:oy + N, ox:ox + N] = fr
Image.fromarray((atlas * 255).astype(np.uint8)).save(f'{OUT}/fx.jpg', quality=90, subsampling=0)

for src, dst in [('rock_face_03', 'rock'), ('Ice003', 'ice')]:
    Image.open(f'{SRC}/textures/{src}/albedo.jpg').convert('RGB').resize((512, 512), Image.LANCZOS).save(f'{OUT}/{dst}.jpg', quality=85)
    Image.open(f'{SRC}/textures/{src}/normal.jpg').convert('RGB').resize((512, 512), Image.LANCZOS).save(f'{OUT}/{dst}_n.jpg', quality=88)
