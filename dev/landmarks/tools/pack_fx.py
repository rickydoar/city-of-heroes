"""Packs CC0 smoke flipbooks and damage decals from the shared library ($LM_VFX)."""
import os, shutil, sys
import numpy as np
from PIL import Image, ImageFilter
V = sys.argv[1]
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../../public/landmarks/fx'); os.makedirs(OUT, exist_ok=True)
for k in ('pos', 'neg'): shutil.copy(f'{V}/flipbooks/smoke_puff_six_{k}.webp', f'{OUT}/smoke_{k}.webp')
def ch(f, c): return Image.open(f'{V}/decals/{f}').convert('RGBA').getchannel(c).resize((1024, 1024))
crack = ch('crack_wall/albedo.webp', 'A').filter(ImageFilter.MaxFilter(3))
scorch = ch('scorch_a/albedo.webp', 'A')
ember = ch('scorch_a/emissive.webp', 'R')
Image.merge('RGB', (crack, scorch, ember)).save(f'{OUT}/damage.jpg', quality=90)
