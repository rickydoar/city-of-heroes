"""Sampling of scanned CC0 (ambientCG) textures in 3D via triplanar projection."""
import os
import numpy as np
from PIL import Image
from scipy import ndimage

TEX = os.environ.get('HERO_SRC', '/tmp/src') + '/tex'
_c = {}


def img(name, kind='Color', size=512):
    k = (name, kind, size)
    if k not in _c:
        f = f'{TEX}/{name}_1K-JPG_{kind}.jpg'
        im = Image.open(f).convert('L' if kind != 'NormalGL' else 'RGB').resize((size, size), Image.LANCZOS)
        a = np.asarray(im, np.float32) / 255
        if a.ndim == 2: a = (a - a.mean()) / (a.std() + 1e-5)
        _c[k] = a
    return _c[k]


def raw(name, kind):
    return np.asarray(Image.open(f'{TEX}/{name}_1K-JPG_{kind}.jpg').convert('RGB'), np.float32) / 255


def s2(a, u, v):
    n = a.shape[0]
    return ndimage.map_coordinates(a, [v * n, u * n], order=1, mode='grid-wrap')


def tri3(a, p, n, scale):
    """Triplanar sample; scale = meters per tile. Returns normalized (zero mean) values."""
    w = np.abs(n) ** 4; w /= w.sum(1, keepdims=True) + 1e-9
    q = p / scale
    return (s2(a, q[:, 2], q[:, 1]) * w[:, 0] + s2(a, q[:, 0], q[:, 2]) * w[:, 1] + s2(a, q[:, 0], q[:, 1]) * w[:, 2])


_lat = np.random.default_rng(3).random((64, 64, 64)).astype(np.float32)


def noise(p, f=1.0, o=0.0):
    q = (p * f + o).T
    return ndimage.map_coordinates(_lat, q, order=1, mode='grid-wrap')


def fbm(p, f=1.0, oct=4, o=0.0):
    s, a, t = 0, 0.5, 0
    for i in range(oct):
        s = s + a * noise(p, f, o + i * 7.3); t += a; a *= 0.5; f *= 2.03
    return s / t


def mask01(name, kind='Opacity', size=1024):
    k = (name, kind, size, 'm')
    if k not in _c:
        im = Image.open(f'{TEX}/{name}_1K-JPG_{kind}.jpg').convert('L').resize((size, size), Image.LANCZOS)
        _c[k] = np.asarray(im, np.float32) / 255
    return _c[k]
