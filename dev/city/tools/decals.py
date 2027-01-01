"""Harness road decals: combines colour and opacity into webp."""
import sys
import numpy as np
from PIL import Image
from scipy import ndimage as nd
src, shared, out = sys.argv[1:4]
def comb(n, o, size):
    c = Image.open(f'{src}/{n}_1K-JPG_Color.jpg').convert('RGB').resize(size)
    a = Image.open(f'{src}/{n}_1K-JPG_Opacity.jpg').convert('L').resize(size)
    c.putalpha(a); c.save(f'{out}/{o}.webp', quality=85)
comb('ManholeCover003', 'manhole', (256, 256))
def cracks(im, o):
    a = np.asarray(im.convert('RGBA')).astype(np.float32) / 255
    l = a[..., :3].mean(2); m = a[..., 3]
    base = nd.gaussian_filter(l, 12)
    dark = np.clip((base - l) * 9, 0, 1) * m
    rgba = np.dstack([np.full_like(l, 0.05)] * 3 + [dark * 0.85])
    Image.fromarray((rgba * 255).astype(np.uint8)).save(f'{out}/{o}.webp', quality=85)
c = Image.open(f'{src}/AsphaltDamage001_1K-JPG_Color.jpg').convert('RGB').resize((768, 768)); c.putalpha(Image.open(f'{src}/AsphaltDamage001_1K-JPG_Opacity.jpg').convert('L').resize((768, 768)))
cracks(c, 'crack')
cracks(Image.open(f'{shared}/asphalt_damage_set/albedo.webp'), 'cracks')
Image.open(f'{shared}/grime_base_a/albedo.webp').save(f'{out}/grime.webp', quality=85)
