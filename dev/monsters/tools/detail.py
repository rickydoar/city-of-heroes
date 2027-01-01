# Packs CC0 scanned micro-detail (RG normal, B height) for the creature shader.
import numpy as np, os, sys
from PIL import Image
from scipy import ndimage
T = '/cursor/stores/bc-4669fdc2-89d7-4c92-9815-32b38520fe02/internal/assets/textures'
A = '/tmp/assets/a'
OUT = os.path.join(os.path.dirname(__file__), '../../../public/monsters/detail'); os.makedirs(OUT, exist_ok=True)
src = {
  'skin': (f'{T}/brown_leather/normal.jpg', f'{T}/brown_leather/height.jpg'),
  'scale': (f'{A}/Leather008/1K-JPG/Leather008_1K-JPG_NormalGL.jpg', f'{A}/Leather008/1K-JPG/Leather008_1K-JPG_Displacement.jpg'),
  'fur': (f'{A}/curly_teddy_natural/1k/curly_teddy_natural_nor_gl_1k.jpg', f'{A}/curly_teddy_natural/1k/curly_teddy_natural_disp_1k.jpg'),
  'rock': (f'{T}/rock_face_03/normal.jpg', f'{T}/rock_face_03/height.jpg'),
  'bark': (f'{T}/eucalyptus_bark/normal.jpg', f'{T}/eucalyptus_bark/height.jpg'),
}
for k, (n, h) in src.items():
    N = np.asarray(Image.open(n).convert('RGB').resize((512, 512), Image.LANCZOS)).astype(float) / 255 - 0.5
    H = np.asarray(Image.open(h).convert('L').resize((512, 512), Image.LANCZOS)).astype(float) / 255
    H = H - ndimage.gaussian_filter(H, 24, mode='wrap'); H = np.clip(H / (H.std() * 5 + 1e-6) + 0.5, 0, 1)
    s = 0.12 / (N[..., :2].std() + 1e-6); xy = np.clip(N[..., :2] * s + 0.5, 0, 1)
    Image.fromarray((np.dstack([xy, H]) * 255).astype(np.uint8)).save(f'{OUT}/{k}.webp', quality=90)
