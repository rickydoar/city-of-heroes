"""Pack extra explosion flipbooks and debris textures. Usage: python3 pack_vfx2.py <shared assets dir>"""
import sys
import numpy as np
from PIL import Image
src = sys.argv[1]; out = 'public/powers/a/'
fb = src + '/vfx/flipbooks/'
L = lambda n: np.asarray(Image.open(fb + n + '.webp').convert('RGBA')).astype(np.float32) / 255
save = lambda a, n, q=88: Image.fromarray((np.clip(a, 0, 1) * 255).astype(np.uint8)).save(out + n, quality=q)

def bleed(rgb, al):
    # fill transparent texels so filtering doesn't pull in black fringes
    m = rgb[al > 0.5].mean(0) if (al > 0.5).any() else np.zeros(3)
    return np.where(al[..., None] > 0.03, rgb, m)

for n, o in [('explosion_b', 'boom3'), ('explosion_dusty', 'boom4')]:
    a = L(n); save(bleed(a[..., :3], a[..., 3]), f'vfx/{o}.jpg'); save(a[..., 3], f'vfx/{o}_a.jpg')
# Ground and air blasts ship emission apart; fold it into the colour so one shader reads them.
for n, o in [('explosion_ground', 'gboom'), ('explosion_air', 'aboom')]:
    a, e = L(n), L(n + '_emissive')
    em = e[..., :3] * e[..., 3:]
    smoke = a[..., :3] * np.array([0.42, 0.42, 0.44])
    hot = np.clip(em.max(-1, keepdims=True) * 2.2, 0, 1)
    save(bleed(smoke * (1 - hot) + em * np.array([1.0, 0.85, 0.7]) * 1.1, a[..., 3]), f'vfx/{o}.jpg'); save(a[..., 3], f'vfx/{o}_a.jpg')
for n, o in [('fire_blaze', 'blaze'), ('fireball_a', 'fireball2')]:
    a = L(n); save(a[..., :3] * a[..., 3:], f'vfx/{o}.jpg')

def tex(s, o, gain=1.0, sat=1.0, con=1.0, size=1024):
    t = f'{src}/textures/{s}/'
    a = np.asarray(Image.open(t + 'albedo.jpg').convert('RGB').resize((size, size), Image.LANCZOS)).astype(np.float32) / 255
    l = a.mean(-1, keepdims=True); a = l + (a - l) * sat
    m = a.mean((0, 1)); a = ((a - m) * con + m) * gain
    save(a, f'{o}_diff.jpg', 86)
    Image.open(t + 'normal.jpg').convert('RGB').resize((size, size), Image.LANCZOS).save(out + f'{o}_nor.jpg', quality=86)
    Image.open(t + 'arm.jpg').convert('RGB').resize((512, 512), Image.LANCZOS).save(out + f'{o}_rough.jpg', quality=85)
tex('concrete_debris', 'agg', 1.08, 0.6, 1.35)
tex('cracked_concrete', 'cracked', 1.15, 0.5, 1.1)
tex('red_brick_03', 'brick', 1.0, 0.75, 1.0, 512)
tex('worn_asphalt', 'tar', 1.6, 0.35, 1.5)
