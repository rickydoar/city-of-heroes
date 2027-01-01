"""Bake a leaf-cluster card (RGBA) and a dense tile from the ambientCG LeafSet024 atlas.
usage: python3 make_leaves.py LeafSet024/albedo.webp out_card.webp out_dense.png"""
import sys, math, random
import numpy as np
from PIL import Image, ImageEnhance, ImageFilter
src = Image.open(sys.argv[1]).convert('RGBA')
c = src.width // 3
leaves = []
for j in range(3):
    for i in range(3):
        if (i, j) == (2, 2): continue
        l = src.crop((i * c, j * c, i * c + c, j * c + c)); leaves.append(l.crop(l.getbbox()))
R = random.Random(5)
def leaf(size, k):
    l = R.choice(leaves); l = l.resize((int(size * l.width / l.height), size), Image.LANCZOS)
    a = np.asarray(l).astype(np.float32)
    a[..., :3] *= np.array([0.62, 0.72, 0.5]) * k * R.uniform(0.85, 1.15)
    return Image.fromarray(np.clip(a, 0, 255).astype(np.uint8)).rotate(R.uniform(0, 360), expand=True, resample=Image.BICUBIC)
S = 512
card = Image.new('RGBA', (S, S))
N = 420
for n in range(N):
    t = n / N; r = math.sqrt(R.random()) * S * 0.40; a = R.uniform(0, 6.283)
    l = leaf(R.randint(34, 58), 0.45 + 0.75 * t)
    card.alpha_composite(l, (int(S / 2 + math.cos(a) * r - l.width / 2), int(S / 2 + math.sin(a) * r - l.height / 2)))
a = np.asarray(card).astype(np.float32)
m = a[..., 3] > 128; mean = a[m][:, :3].mean(0)
a[~m, :3] = mean * 0.8
Image.fromarray(a.astype(np.uint8)).save(sys.argv[2], quality=88)
dense = Image.new('RGBA', (S, S), (18, 26, 12, 255))
for n in range(900):
    l = leaf(R.randint(30, 50), 0.4 + 0.8 * n / 900); x, y = R.randrange(S), R.randrange(S)
    for ox in (-S, 0):
        for oy in (-S, 0):
            dense.paste(l, (x + ox, y + oy), l)
dense.convert('RGB').save(sys.argv[3])
