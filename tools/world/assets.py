#!/usr/bin/env python3
"""Fetch CC0 photo-scanned PBR materials, decals and HDRIs (Poly Haven, ambientCG)
and pack them for the runtime texture arrays."""
import os, io, json, zipfile, math
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from PIL import Image, ImageFilter
import imagecodecs
from scipy.ndimage import map_coordinates, gaussian_filter
from common import *
from fetch import dl, reachable, used, GH

MIRROR = json.load(open(os.path.join(HERE, 'asset_sources.json')))
TEX = os.path.join(OUT, 'tex')
os.makedirs(TEX, exist_ok=True)
DIRECT = None


def direct():
    global DIRECT
    if DIRECT is None:
        DIRECT = reachable('https://api.polyhaven.com/files/asphalt_02') and reachable('https://ambientcg.com/')
    return DIRECT


def ph(name, m, res='1k'):
    fn = f'{name}_{m}_{res}.jpg'
    url = f'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/{res}/{name}/{fn}' if direct() else f'{GH}/zuujis-cc0/{MIRROR[name]}/HEAD/{name}/{res}/{fn}'
    try:
        return dl(url, 'tex/' + fn, tries=1)
    except Exception:
        return None


def hdr(name, res='1k'):
    fn = f'{name}_{res}.hdr'
    url = f'https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/{res}/{fn}' if direct() else f'{GH}/zuujis-cc0/{MIRROR[name]}/HEAD/{name}/{fn}'
    return imagecodecs.imread(dl(url, 'hdr/' + fn)).astype(np.float32)


def acg(name, m, res='1K'):
    fn = f'{name}_{res}-JPG_{m}.jpg'
    p = cache('tex', fn)
    if os.path.exists(p):
        return p
    if os.path.exists(p + '.none'):
        return None
    if direct():
        z = zipfile.ZipFile(dl(f'https://ambientcg.com/get?file={name}_{res}-JPG.zip', f'tex/{name}_{res}.zip'))
        if fn in z.namelist():
            open(p, 'wb').write(z.read(fn)); return p
    else:
        try:
            return dl(f'{GH}/zuujis-cc0/{MIRROR[name]}/HEAD/{name}/{res}-JPG/{fn}', 'tex/' + fn, tries=1)
        except Exception:
            pass
    open(p + '.none', 'w').close()
    return None


# (key, source, metres per tile). Order defines the layer index. Brick scales give a course of 7 to 8 cm.
MATERIALS = [
    ('asphalt', 'Asphalt031', 3.0), ('asphaltWorn', 'Asphalt021', 5.0), ('sidewalk', 'Concrete034', 3.0), ('concrete', 'Concrete030', 3.0),
    ('grass', 'Grass004', 2.5), ('dryGrass', 'Ground037', 4.0), ('rock', 'cliff_side', 8.0), ('sand', 'coast_sand_01', 6.0),
    ('dirt', 'park_dirt', 3.0), ('forest', 'forest_ground_04', 3.0), ('stucco', 'white_stucco', 2.5), ('plaster', 'painted_plaster_wall', 3.0),
    ('brick', 'red_brick_03', 1.1), ('brick2', 'Bricks097', 1.25), ('brick3', 'factory_brick', 1.55), ('siding', 'WoodSiding005', 2.2),
    ('stone', 'sandstone_blocks_08', 4.0), ('panel', 'concrete_wall_008', 4.0), ('cladding', 'concrete_tile_facade', 4.0), ('granite', 'granite_tile', 3.0),
    ('roof', 'bitumen', 8.0), ('gravel', 'gravel_concrete', 3.0), ('clay', 'clay_roof_tiles_02', 3.0), ('shingle', 'RoofingTiles013A', 3.0),
    ('rubble', 'rubble', 3.0), ('broken', 'damaged_concrete_floor', 3.0), ('pavers', 'brick_pavement_02', 2.5), ('corrugated', 'corrugated_iron', 2.5),
    ('metal', 'Metal032', 2.0), ('fabric', 'Fabric030', 1.5), ('planks', 'weathered_planks', 2.5), ('glazed', 'long_white_tiles', 2.0),
    ('brick4', 'Bricks085', 1.15), ('brick5', 'brick_wall_02', 1.55), ('brickPaint', 'whitewashed_brick', 2.0), ('limestone', 'marble_01', 3.0), ('precast', 'ribbed_concrete_wall', 3.0), ('slab', 'Concrete008', 4.0), ('tiles', 'rectangular_facade_tiles', 3.0), ('wornFloor', 'concrete_floor_damaged_01', 5.0), ('granite2', 'large_grey_tiles', 4.0), ('plaza', 'concrete_tiles_02', 4.0), ('shutter', 'painted_metal_shutter', 2.5), ('siding2', 'WoodSiding008', 2.0),
]
ROOMS = ['hotel_room', 'lythwood_room', 'lythwood_lounge', 'reading_room', 'relax_inn_seaview_suite', 'combination_room', 'aft_lounge', 'small_empty_room_3',
         'poly_haven_studio', 'blender_institute', 'art_studio', 'newman_lobby',
         # 12.. shop interiors by trade, two each: cafe, restaurant, retail, market, bar, lobby
         'comfy_cafe', 'de_balie', 'warm_restaurant', 'wooden_lounge', 'decor_shop', 'gear_store',
         'witsand_woolshop', 'phone_shop', 'warm_bar', 'anniversary_lounge', 'cinema_lobby', 'newman_lobby']


def load(p, n, mode='RGB', default=None):
    if p is None:
        return np.full((n, n, len(mode) if mode != 'L' else 1), default, np.float32).squeeze() if default is not None else None
    return np.asarray(Image.open(p).convert(mode).resize((n, n), Image.LANCZOS), np.float32) / 255


def maps(src, n):
    if src[0].isupper():
        g = lambda m: acg(src, m)
        c, nr, r, ao, me = g('Color'), g('NormalGL'), g('Roughness'), g('AmbientOcclusion'), g('Metalness')
        return load(c, n), load(nr, n), load(r, n, 'L', .8), load(ao, n, 'L', 1.), load(me, n, 'L', 0.)
    arm = ph(src, 'arm')
    c, nr = load(ph(src, 'diff'), n), load(ph(src, 'nor_gl'), n)
    if arm:
        a = load(arm, n); return c, nr, a[..., 1], a[..., 0], a[..., 2]
    return c, nr, load(ph(src, 'rough'), n, 'L', .8), load(ph(src, 'ao'), n, 'L', 1.), np.zeros((n, n), np.float32)


def u8(a):
    return (np.clip(a, 0, 1) * 255 + .5).astype(np.uint8)


def save_grid(layers, name, cols=4, q=88):
    n = layers[0].shape[0]
    rows = math.ceil(len(layers) / cols)
    g = np.zeros((rows * n, cols * n, 3), np.uint8)
    for i, l in enumerate(layers):
        g[(i // cols) * n:(i // cols + 1) * n, (i % cols) * n:(i % cols + 1) * n] = u8(l)
    Image.fromarray(g).save(os.path.join(TEX, name), quality=q, method=5)


def materials():
    N = 1024
    with ThreadPoolExecutor(8) as ex:
        res = list(ex.map(lambda m: maps(m[1], N), MATERIALS))
    alb, nra, meta = [], [], []
    for (k, src, sc), (c, nr, r, ao, _) in zip(MATERIALS, res):
        c = c * (0.35 + 0.65 * ao[..., None])
        lin = c ** 2.2
        mean = lin.reshape(-1, 3).mean(0)
        alb.append(c); nra.append(np.stack([nr[..., 0], nr[..., 1], r], -1))
        meta.append(dict(key=k, src=src, scale=sc, mean=[round(float(v), 4) for v in mean]))
    for i in range(0, len(alb), 16):
        save_grid(alb[i:i + 16], f'mat_a{i // 16}.webp')
        save_grid([a[::2, ::2] for a in nra[i:i + 16]], f'mat_n{i // 16}.webp', q=90)
    return meta


def tonemap(a, exposure=None):
    if exposure is None:
        l = a.mean(-1)
        exposure = 0.22 / max(np.exp(np.log(l + 1e-4).mean()), 1e-4)
    x = a * exposure
    x = (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)
    return np.clip(x, 0, 1) ** (1 / 2.2)


def equi(img, d):
    h, w = img.shape[:2]
    d = d / np.linalg.norm(d, axis=-1, keepdims=True)
    u = (np.arctan2(d[..., 0], -d[..., 2]) / (2 * np.pi) + .5) * w
    v = np.arccos(np.clip(d[..., 1], -1, 1)) / np.pi * h
    return np.stack([map_coordinates(img[..., i], [v, u], order=1, mode='wrap') for i in range(3)], -1)


def rooms():
    """Interior-mapping tiles: a perspective view of a unit room box, seen from 1 unit in front of the opening.
    The runtime intersects the view ray with the same box and projects the hit back into this image."""
    N = 512
    yy, xx = np.mgrid[0:N, 0:N]
    sx, sy = (xx + .5) / N * 2 - 1, 1 - (yy + .5) / N * 2
    # camera at (0,0,1), opening plane z=0 spanning [-1,1], room extends to z=-2
    d = np.stack([sx, sy, -np.ones_like(sx)], -1)
    o = np.array([0, 0, 1.0])
    with np.errstate(divide='ignore'):
        tx = (np.sign(d[..., 0]) - o[0]) / d[..., 0]; ty = (np.sign(d[..., 1]) - o[1]) / d[..., 1]
    t = np.minimum(np.minimum(tx, ty), 3.0)
    hit = o + d * t[..., None]
    center = np.array([0, -0.1, -1.0])

    def one(i_n):
        i, n = i_n
        img = hdr(n)
        img = np.roll(img, (i * 197) % img.shape[1], axis=1)
        img = np.minimum(img, np.percentile(img, 99.7) * 2)
        t = tonemap(equi(img, hit - center))
        l = t.mean(-1, keepdims=True)
        return np.clip(l + (t - l) * 0.7, 0, 1)  # tame saturated casts
    with ThreadPoolExecutor(8) as ex:
        tiles = list(ex.map(one, enumerate(ROOMS)))
    save_grid(tiles, 'rooms.webp', q=85)


def decals():
    N = 512
    # grime: R leaking streaks, G broad stains, B fine speckle
    def op(n):
        return load(acg(n, 'Opacity'), N, 'L', 0.)
    norm = lambda x: np.clip((x - np.percentile(x, 5)) / max(np.percentile(x, 99.5) - np.percentile(x, 5), 1e-3), 0, 1)
    a = np.maximum(norm(op('Leaking001')), norm(op('Leaking006')) * .8)
    b = norm(gaussian_filter(load(ph('concrete_floor_worn_001', 'diff'), N, 'L'), 3))
    c = norm(load(acg('SurfaceImperfections003', 'Color'), N, 'L', .5) if acg('SurfaceImperfections003', 'Color') else op('SurfaceImperfections003'))
    Image.fromarray(u8(np.stack([a, b, c], -1))).save(os.path.join(TEX, 'grime.webp'), quality=88)
    tiles = []
    for n in ('ManholeCover001', 'ManholeCover005', 'AsphaltDamage001', 'Door001'):
        c = load(acg(n, 'Color'), N); o = op(n)
        tiles.append(np.concatenate([c, o[..., None]], -1))
    g = np.concatenate([np.concatenate(tiles[:2], 1), np.concatenate(tiles[2:], 1)], 0)
    Image.fromarray(u8(g)).save(os.path.join(TEX, 'decals.webp'), quality=88)


def fnoise(n, beta=2.0, seed=0, aniso=1.0):
    r = np.random.default_rng(seed)
    f = np.fft.fftfreq(n)
    fx, fy = np.meshgrid(f, f)
    k = np.sqrt((fx * aniso) ** 2 + fy ** 2); k[0, 0] = 1
    spec = (r.normal(size=(n, n)) + 1j * r.normal(size=(n, n))) / k ** (beta / 2); spec[0, 0] = 0
    a = np.fft.ifft2(spec).real
    return (a - a.mean()) / a.std()


def noise():
    n = 512
    ch = [fnoise(n, 2.6, 1), fnoise(n, 1.8, 2), fnoise(n, 1.0, 3)]
    Image.fromarray(u8(np.stack([c * 0.2 + 0.5 for c in ch], -1))).save(os.path.join(TEX, 'noise.png'))
    r = np.random.default_rng(11)
    f = np.fft.fftfreq(n) * n
    fx, fy = np.meshgrid(f, f)
    k = np.sqrt(fx ** 2 + fy ** 2) + 1e-6
    d = (fx * 0.8 + fy * 0.6) / k
    amp = np.exp(-1 / (k / 5) ** 2) / k ** 2.1 * (0.25 + np.abs(d) ** 2); amp[k > 120] = 0
    h = np.fft.ifft2(amp * (r.normal(size=(n, n)) + 1j * r.normal(size=(n, n)))).real
    h = h / h.std(); h = -np.abs(h) * 0.4 + h * 0.6
    gy, gx = np.gradient(h)
    v = np.stack([-gx * 2.2, -gy * 2.2, np.ones_like(h)], -1); v /= np.linalg.norm(v, axis=-1, keepdims=True)
    Image.fromarray(u8(v * .5 + .5)).save(os.path.join(TEX, 'water.png'))


SKY = 'table_mountain_1_puresky'


def sky():
    """Golden-hour sky for the dev harness."""
    import shutil
    hdr(SKY, '2k')
    d = os.path.abspath(os.path.join(HERE, '..', '..', 'dev', 'world'))
    os.makedirs(d, exist_ok=True)
    shutil.copy(cache('hdr', SKY + '_2k.hdr'), os.path.join(d, 'sky.hdr'))


ALL = [m[1] for m in MATERIALS] + ROOMS + [
    SKY, 'Leaking001', 'Leaking006', 'SurfaceImperfections003', 'concrete_floor_worn_001',
    'ManholeCover001', 'ManholeCover005', 'AsphaltDamage001', 'Door001']

if __name__ == '__main__':
    import sys
    if '--refresh' in sys.argv:
        meta = json.load(open(os.path.join(TEX, 'materials.json')))
        meta['materials'] = materials()
        if '--rooms' in sys.argv: rooms()
    else:
        meta = dict(size=1024, materials=materials(), rooms=len(ROOMS))
        rooms(); decals(); noise(); sky()
    json.dump(meta, open(os.path.join(TEX, 'materials.json'), 'w'))
    via = 'polyhaven.com, ambientcg.com' if direct() else 'github.com/zuujis-cc0 (mirror of Poly Haven and ambientCG)'
    used('textures', 'Poly Haven and ambientCG PBR materials, decals and HDRIs', via, 'CC0 1.0', 'https://polyhaven.com/license')
