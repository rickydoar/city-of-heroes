#!/usr/bin/env python3
"""Derive ground colour and sky-occlusion maps from the baked cover, buildings and Sentinel-2 imagery."""
import os, json, gzip, struct
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage as ndi
from common import *

DT = {'f4': '<f4', 'i4': '<i4', 'u4': '<u4', 'i2': '<i2', 'u2': '<u2', 'i1': 'i1', 'u1': 'u1'}


def unpack(name):
    b = gzip.decompress(open(os.path.join(OUT, name), 'rb').read())
    hl = struct.unpack('<I', b[4:8])[0]
    h = json.loads(b[8:8 + hl])
    return h['meta'], {k: np.frombuffer(b, DT[t], n, 8 + hl + o) for k, (t, o, n) in h['sections'].items()}


def buildings():
    _, s = unpack('buildings.bin')
    nt = SIZE // TILE
    vo = np.r_[0, np.cumsum(s['nv'].astype(np.int64))]
    for t in range(nt * nt):
        o = np.array([MIN_X + (t % nt) * TILE, MIN_Z + (t // nt) * TILE])
        for i in range(s['tstart'][t], s['tstart'][t + 1]):
            v = np.cumsum(np.stack([s['vx'][vo[i]:vo[i + 1]], s['vz'][vo[i]:vo[i + 1]]], 1).astype(np.int64), 0) / 10 + o
            yield v, s['h'][i] / 10, s['style'][i], s['seed'][i]


def grade(img):
    """Sentinel TCI is dark and flat; lift it toward a plausible albedo."""
    a = img.astype(np.float32) / 255
    a = np.clip(a * 1.25, 0, 1) ** 0.9
    l = a.mean(-1, keepdims=True)
    return np.clip(l + (a - l) * 1.05, 0, 1)


def fill(img, bad):
    idx = ndi.distance_transform_edt(bad, return_distances=False, return_indices=True)
    return img[idx[0], idx[1]]


def main():
    cm, cs = unpack('cover.bin')
    cov = cs['c'].reshape(cm['n'], cm['n'])
    im = np.load(cache('imagery.npz'))
    sat = grade(im['near'])
    sat = fill(sat, im['near'].sum(-1) < 10)

    N = 4096
    sc = N / SIZE
    idx = (np.arange(N) * cov.shape[0] / N).astype(int)
    c = cov[idx][:, idx]
    S = np.asarray(Image.fromarray((sat * 255).astype(np.uint8)).resize((N, N), Image.BICUBIC), np.float32) / 255
    pal = np.array([(60, 62, 58), (112, 108, 102), (78, 92, 52), (48, 58, 36), (128, 116, 84), (170, 156, 128), (104, 96, 88), (70, 70, 72),
                    (140, 134, 124), (118, 100, 80), (74, 104, 56), (92, 94, 76), (62, 62, 64), (120, 118, 114), (80, 90, 70), (80, 96, 56)], np.float32) / 255
    mixw = np.array([0, .45, .6, .6, .75, .5, .6, .3, .3, .6, .3, .55, .15, .5, .6, .3], np.float32)
    base = pal[c] * (1 - mixw[c, None]) + S * mixw[c, None]
    g = Image.fromarray((base * 255).astype(np.uint8))
    d = ImageDraw.Draw(g)
    # roof tones and heights
    M = 2048
    hm = Image.new('F', (M, M), 0); hd = ImageDraw.Draw(hm)
    roofs = [(150, 146, 140), (170, 166, 160), (120, 118, 116), (96, 94, 94), (182, 178, 170), (134, 128, 120)]
    for v, h, st, seed in buildings():
        col = roofs[seed % 6]
        if st in (10, 11):
            col = (140, 92, 72) if seed % 2 else col
        elif st == 12:
            col = (96, 90, 86)
        k = 0.85 + (seed % 7) * 0.04
        d.polygon([((x - MIN_X) * sc, (z - MIN_Z) * sc) for x, z in v], fill=tuple(int(q * k) for q in col))
        hd.polygon([((x - MIN_X) * M / SIZE, (z - MIN_Z) * M / SIZE) for x, z in v], fill=float(h))
    g.save(os.path.join(OUT, 'ground.webp'), quality=84, method=5)

    far = grade(im['far'])
    bad = im['far'].sum(-1) < 10
    # suppress clouds
    cloud = (far.min(-1) > 0.62) & (far.std(-1) < 0.06)
    cloud = ndi.binary_dilation(cloud & (np.arange(2048)[:, None] > 1500) & (np.arange(2048)[None] < 700), iterations=12)
    far = fill(far, bad | cloud)
    Image.fromarray((far * 255).astype(np.uint8)).save(os.path.join(OUT, 'far.webp'), quality=82, method=5)

    # sky visibility + building height field (9 m)
    H = np.asarray(hm, np.float32)
    occ = np.zeros_like(H)
    for r, w in ((1.5, .5), (4, .3), (10, .2)):
        occ += w * np.clip(ndi.gaussian_filter(np.minimum(H, 80), r) / (6 + r * 4), 0, 1)
    can = np.load(cache('canopy.npy')).astype(np.float32)
    can = np.asarray(Image.fromarray(can).resize((M, M), Image.BILINEAR))
    ao = np.clip(1 - occ * 0.9 - np.clip(can / 20, 0, 1) * 0.35, 0.25, 1)
    enc = np.stack([ao * 255, np.clip(np.sqrt(H / 400) * 255, 0, 255), np.clip(ndi.gaussian_filter(H, 6) * 2, 0, 255)], -1)
    Image.fromarray(enc.astype(np.uint8)).save(os.path.join(OUT, 'skyvis.png'), optimize=True)
    # absolute height field for traced reflections: RG = (h+64)*64, B = building mask
    tm, ts = unpack('terrain.bin')
    dem = np.cumsum(ts['h'].reshape(tm['n'], tm['n']).astype(np.int32), axis=1) * tm['scale']
    dem = np.asarray(Image.fromarray(dem.astype(np.float32)).resize((M, M), Image.BILINEAR))
    q = np.clip((np.maximum(dem, 0) + H + 64) * 64, 0, 65535).astype(np.uint32)
    hf = np.stack([q >> 8, q & 255, (H > 0) * 255], -1).astype(np.uint8)
    Image.fromarray(hf).save(os.path.join(OUT, 'height.png'), optimize=True)
    log('ground maps written')


if __name__ == '__main__':
    main()
