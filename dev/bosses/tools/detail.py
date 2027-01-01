# Packs the shared tileable detail texture: r fine height, g thin veins, b macro noise.
import os, sys, numpy as np
from PIL import Image
from scipy import ndimage
from scipy.spatial import cKDTree
LIB = sys.argv[1]; N = 1024
def L(p): return np.asarray(Image.open(f'{LIB}/{p}').convert('L').resize((N, N), Image.LANCZOS)).astype(float) / 255
def norm(a): lo, hi = np.percentile(a, [1, 99]); return np.clip((a - lo) / (hi - lo), 0, 1)
def tn(sig, seed): return norm(ndimage.gaussian_filter(np.random.default_rng(seed).standard_normal((N, N)), sig, mode='wrap'))
def veins(cells, width, seed):
    rng = np.random.default_rng(seed); pts = rng.uniform(0, N, (cells, 2)); tree = cKDTree(pts, boxsize=N)
    y, x = np.mgrid[0:N, 0:N].astype(float); x = (x + (tn(30, seed + 1) - .5) * 160 + (tn(6, seed + 2) - .5) * 14) % N; y = (y + (tn(30, seed + 3) - .5) * 160 + (tn(6, seed + 4) - .5) * 14) % N
    d, _ = tree.query(np.stack([x.ravel(), y.ravel()], 1) % (N - 1e-6), k=2, workers=-1); e = (d[:, 1] - d[:, 0]).reshape(N, N)
    w = width * (0.3 + 1.4 * tn(40, seed + 5)); return np.clip(1 - e / w, 0, 1)
fine = norm(L('brown_leather/height.jpg') * 0.6 + L('rock_face_03/height.jpg') * 0.4)
v = np.maximum(veins(28, 9, 10), veins(110, 4, 20) * 0.6 * (tn(50, 7) > 0.5))
v = np.clip(v + ndimage.gaussian_filter(v, 6, mode='wrap') * 0.8, 0, 1)
mac = norm(tn(60, 1) + 0.5 * tn(20, 2) + 0.25 * tn(7, 3))
Image.fromarray((np.stack([fine, v, mac], -1) * 255).astype(np.uint8)).save(os.path.join(os.path.dirname(os.path.abspath(__file__)), '../../../public/bosses/detail.webp'), quality=90)
