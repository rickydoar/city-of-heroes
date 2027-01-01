"""Pack shared simulated flipbooks and textures for pack A. Usage: python3 pack_vfx.py <shared assets dir>"""
import sys, os, shutil
import numpy as np
from PIL import Image, ImageFilter
src = sys.argv[1]; out = 'public/powers/a/'
os.makedirs(out + 'vfx', exist_ok=True)
fb = src + '/vfx/flipbooks/'

def load(n): return np.asarray(Image.open(fb + n + '.webp').convert('RGBA')).astype(np.float32) / 255

# Smoke atlas, 2x2 quadrants: R = baked shading, G = density, B = blurred density (for relighting).
atlas = np.zeros((2048, 2048, 3), np.uint8)
for i, n in enumerate(['dust_burst_sim', 'smoke_billow_a', 'smoke_billow_b', 'smoke_wispy_b']):
    a = load(n); lum, al = a[..., 0], a[..., 3]
    m = lum[al > 0.4].mean() if (al > 0.4).any() else lum[al > 0.1].mean()
    shade = np.where(al > 0.02, np.clip(lum / m * 0.5, 0, 1), 0.5)
    blur = np.asarray(Image.fromarray((al * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(10)))
    y, x = (i // 2) * 1024, (i % 2) * 1024
    atlas[y:y + 1024, x:x + 1024] = np.dstack([(shade * 255).astype(np.uint8), (al * 255).astype(np.uint8), blur])
Image.fromarray(atlas).save(out + 'vfx/smoke_atlas.jpg', quality=92, subsampling=0)

# Explosions keep colour and alpha apart so lossy alpha can't eat the colour.
for n, o, s in [('explosion_hd', 'boom', 2048), ('explosion_a', 'boom2', 1024)]:
    im = Image.open(fb + n + '.webp').convert('RGBA')
    im.convert('RGB').save(out + f'vfx/{o}.jpg', quality=90)
    im.getchannel('A').save(out + f'vfx/{o}_a.jpg', quality=90)
for n, o in [('fire_flame_a', 'flame'), ('fireball_b', 'fireball')]:
    im = Image.open(fb + n + '.webp').convert('RGBA')
    bg = Image.new('RGB', im.size); bg.paste(im, mask=im.getchannel('A'))
    bg.save(out + f'vfx/{o}.jpg', quality=90)

d = src + '/vfx/decals/'
shutil.copy(d + 'scorch_a/albedo.webp', out + 'vfx/scorch.webp')
shutil.copy(d + 'scorch_a/emissive.webp', out + 'vfx/scorch_em.webp')
for s, o in [('rubble', 'debris'), ('rock_face_03', 'rock'), ('Ice003', 'ice'), ('chipped_concrete', 'chipped')]:
    t = f'{src}/textures/{s}/'
    for a, b in [('albedo', 'diff'), ('normal', 'nor'), ('arm', 'rough')]:
        if os.path.exists(t + a + '.jpg'):
            im = Image.open(t + a + '.jpg').convert('RGB')
            if o == 'ice' or b == 'rough': im = im.resize((512, 512), Image.LANCZOS)
            im.save(out + f'{o}_{b}.jpg', quality=85)
