"""Pack Unity Labs CC0 flipbooks into one 4096x2048 atlas (premultiplied RGB).
usage: pack_flipbook.py <flipbook dir> <out.webp>
Layout must match FLIP in src/powers/c/fx/glsl.ts."""
import sys
import numpy as np
from PIL import Image

src, out = sys.argv[1:3]
atlas = np.zeros((2048, 4096, 4), np.float32)


def frames(name, c, r):
    im = Image.open(f'{src}/{name}.webp')
    mode = im.mode
    a = np.asarray(im.convert('RGBA')).astype(np.float32) / 255
    H, W = a.shape[:2]
    return mode, [a[round(y * H / r):round((y + 1) * H / r), round(x * W / c):round((x + 1) * W / c)] for y in range(r) for x in range(c)]


def rs(f, w, h):
    return np.stack([np.asarray(Image.fromarray(np.ascontiguousarray(f[..., i])).resize((w, h), Image.LANCZOS)) for i in range(4)], -1).clip(0, 1)


def put(fr, x0, y0, cols, w, h, kind, gain=1.0):
    yy, xx = np.mgrid[0:h, 0:w]
    e = np.minimum.reduce([xx, yy, w - 1 - xx, h - 1 - yy]).astype(np.float32)
    edge = np.clip(e / 4, 0, 1)[..., None]
    for i, f in enumerate(fr):
        if kind == 'add':
            rgb = np.clip(f[..., :3] * gain, 0, 1)
            a = np.clip(rgb.max(-1, keepdims=True) * 1.2, 0, 1)
            g = np.concatenate([rgb, a], -1)
        else:
            g = np.concatenate([f[..., :3] * f[..., 3:], f[..., 3:]], -1)
        g = rs(g, w, h) * edge
        x, y = x0 + (i % cols) * w, y0 + (i // cols) * h
        atlas[y:y + h, x:x + w] = g


put(frames('explosion_hd', 5, 5)[1], 0, 0, 5, 256, 256, 'alpha')            # 0,0 1280x1280
put(frames('explosion_b', 5, 5)[1], 1280, 0, 5, 192, 192, 'alpha')          # 1280,0 960
put(frames('fire_flame_a', 16, 4)[1], 2304, 0, 14, 128, 256, 'add', 1.0)    # 2304,0 1792x1280
put(frames('fireball_b', 8, 8)[1], 0, 1280, 16, 128, 128, 'add')            # 0,1280 2048x512
put(frames('smoke_billow_a', 8, 8)[1][::2], 2048, 1280, 16, 128, 128, 'alpha')  # 2048,1280 2048x256
put(frames('smoke_wispy_b', 8, 8)[1][::2], 2048, 1536, 16, 128, 128, 'alpha')   # 2048,1536
put(frames('dust_burst_sim', 5, 5)[1], 0, 1792, 25, 128, 128, 'alpha')      # 0,1792 3200x128
put(frames('fireball_c', 8, 8)[1][::2], 0, 1920, 32, 128, 128, 'add')       # 0,1920

# Store straight alpha for the encoder; the loader premultiplies again.
a = atlas[..., 3:]
rgb = np.where(a > 1e-3, atlas[..., :3] / np.maximum(a, 1e-3), 0)
img = np.concatenate([rgb, a], -1).clip(0, 1)
Image.fromarray((img * 255 + 0.5).astype(np.uint8), 'RGBA').save(out, quality=92, alpha_quality=95, method=4)
