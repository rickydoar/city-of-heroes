"""Pack three flame variants and an alternate fireball as temperature into one 2048x1024 atlas.
usage: pack_flames.py <flipbook dir> <out.webp>
Top 2048x768: 16x4 cells of 128x192, R = flame A, G = flame B, B = wide blaze.
Bottom 2048x256: 16x2 cells of 128x128 holding fireball A, frames 0-31 in R and 32-63 in G. Layout must match FLAMES in src/powers/c/fx/glsl.ts."""
import sys
import numpy as np
from PIL import Image

src, out = sys.argv[1:3]


def frames(name, c, r):
    a = np.asarray(Image.open(f'{src}/{name}.webp').convert('RGBA')).astype(np.float32) / 255
    t = (a[..., 0] * 0.6 + a[..., 1] * 0.6) * a[..., 3]
    H, W = t.shape
    return [t[(i // c) * H // r:(i // c + 1) * H // r, (i % c) * W // c:(i % c + 1) * W // c] for i in range(c * r)]


def fit(fr, w, h, fill=0.9):
    """Crop all frames to their shared bounds and seat them at the bottom of the cell."""
    m = np.max(fr, 0) > 0.08
    ys, xs = np.where(m)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    gain = 1.0 / np.percentile(np.stack(fr)[np.stack(fr) > 0.1], 97)
    res = []
    for f in fr:
        im = Image.fromarray(np.ascontiguousarray(f[y0:y1, x0:x1] * gain))
        cw, ch = int(w * fill), int(h * fill)
        cell = np.zeros((h, w), np.float32)
        ox, oy = (w - cw) // 2, h - ch - int(h * 0.04)
        cell[oy:oy + ch, ox:ox + cw] = np.asarray(im.resize((cw, ch), Image.BICUBIC))
        res.append(cell.clip(0, 1))
    return res


atlas = np.zeros((1024, 2048, 3), np.float32)
for ch, (n, c, r) in enumerate([('fire_flame_a', 16, 4), ('fire_flame_b', 16, 4), ('fire_blaze', 8, 8)]):
    for i, f in enumerate(fit(frames(n, c, r), 128, 192)):
        x, y = (i % 16) * 128, (i // 16) * 192
        atlas[y:y + 192, x:x + 128, ch] = f
for i, f in enumerate(frames('fireball_a', 8, 8)):
    j = i % 32
    x, y = (j % 16) * 128, 768 + (j // 16) * 128
    atlas[y:y + 128, x:x + 128, i // 32] = (f * 0.75).clip(0, 1)
Image.fromarray((atlas * 255 + 0.5).astype(np.uint8), 'RGB').save(out, quality=90, method=4)
