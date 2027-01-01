"""Packs flame temperature flipbooks for the synergy effects (public/powers/c/tongues.jpg).
usage: pack_tongues.py <vfx/flipbooks dir>
8x8 cells of 192x256. R = wide blaze, G = tall flame, B = turbulent fireball."""
import os, sys
import numpy as np
from PIL import Image

src = sys.argv[1]
CW, CH = 192, 256


def frames(name, c, r):
    a = np.asarray(Image.open(f'{src}/{name}.webp').convert('RGBA')).astype(np.float32) / 255
    t = (a[..., 0] * 0.45 + a[..., 1] * 0.75 + a[..., 2] * 0.3) * a[..., 3]
    H, W = t.shape
    return np.stack([t[(i // c) * H // r:(i // c + 1) * H // r, (i % c) * W // c:(i % c + 1) * W // c] for i in range(c * r)])


def fit(fr, seat=True):
    ys, xs = np.where(fr.max(0) > 0.06)
    fr = fr[:, ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    gain = 1.0 / np.percentile(fr[fr > 0.08], 98)
    out = []
    for f in fr:
        w, h = int(CW * 0.92), int(CH * 0.94)
        cell = np.zeros((CH, CW), np.float32)
        ox, oy = (CW - w) // 2, (CH - h - 6) if seat else (CH - h) // 2
        cell[oy:oy + h, ox:ox + w] = np.asarray(Image.fromarray(np.ascontiguousarray(f * gain)).resize((w, h), Image.BICUBIC))
        out.append(cell.clip(0, 1))
    return out


atlas = np.zeros((CH * 8, CW * 8, 3), np.float32)
for ch, fr in enumerate([fit(frames('fire_blaze', 8, 8)), fit(frames('fire_flame_a', 16, 4)), fit(frames('fireball_b', 8, 8), False)]):
    for i, f in enumerate(fr):
        x, y = (i % 8) * CW, (i // 8) * CH
        atlas[y:y + CH, x:x + CW, ch] = f
out = os.path.join(os.path.dirname(__file__), '../../../public/powers/c/tongues.jpg')
Image.fromarray((atlas * 255 + 0.5).astype(np.uint8), 'RGB').save(out, quality=90, subsampling=0)
