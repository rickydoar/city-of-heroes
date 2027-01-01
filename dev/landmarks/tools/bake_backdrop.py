"""Bakes the harness-only downtown backdrop (terrain, ground mask, footprints, facades).
usage: python3 bake_backdrop.py <shared assets dir>"""
import os, sys, json, gzip, subprocess, io
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
A = sys.argv[1]; G = A + '/geodata/'
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '../assets')
X0, Z0, S, N = -1000, -2300, 5, 640  # 3.2 km square
SEA = 0.97

def grid(name):
    m = json.load(open(G + name)); d = np.fromfile(G + os.path.dirname(name) + '/' + m['file'], '<u2').reshape(m['h'], m['w']) * 0.02 - 150
    return m, d
def samp(m, d, x, z):
    i = np.clip(((x - m['x0']) / m['stepX']).round().astype(int), 0, m['w'] - 1); j = np.clip(((z - m['z0']) / m['stepZ']).round().astype(int), 0, m['h'] - 1)
    return d[j, i]
m, d = grid('core/terrain.json')
xs, zs = np.meshgrid(X0 + np.arange(N + 1) * S, Z0 + np.arange(N + 1) * S)
h = samp(m, d, xs, zs)
shore = json.load(open(G + 'shoreline.json'))
R = 2048; k = R / (N * S)
def poly(dr, r, v): dr.polygon([((r[i] - X0) * k, (r[i + 1] - Z0) * k) for i in range(0, len(r), 2)], fill=v)
land = Image.new('L', (R, R), 0); dr = ImageDraw.Draw(land)
for r in shore['land']: poly(dr, r, 255)
pier = Image.new('L', (R, R), 0); dp = ImageDraw.Draw(pier)
for r in shore['piers']: poly(dp, r, 255); poly(dr, r, 255)
L = np.asarray(land) > 0; Pm = np.asarray(pier) > 0
gi = np.clip((np.arange(N + 1) * S * k).astype(int), 0, R - 1)
hl = L[gi][:, gi]; hp = Pm[gi][:, gi]
h = np.where(hl, np.maximum(h - SEA, 1.8), -6.0); h = np.where(hp, np.maximum(h, 2.2), h)
(h * 10).round().astype('<i2').tofile(OUT + '/core.bin')

gm = json.load(open(G + 'core/ground-mask.json')); g = np.asarray(Image.open(G + 'core/ground-mask.png'))
c = X0 + (np.arange(R) + .5) / k; r_ = Z0 + (np.arange(R) + .5) / k
gx, gz = np.meshgrid(c, r_); cls = samp(gm, g, gx, gz)
lm = json.load(open(G + 'landuse-mask.json')); lu = samp(lm, np.asarray(Image.open(G + 'landuse-mask.png')), gx, gz)
grass = ((cls == 2) | (lu == 2) | (lu == 5)) & (cls != 0) | (lu == 5)
mask = np.stack([(cls == 0) & ~Pm & ~grass, grass, (lu == 5)], -1).astype(np.float32) * 255
Image.fromarray(mask.astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.6)).save(OUT + '/coremask.jpg', quality=88)

# footprints
EX = [(414.7, -792.4, 45), (929.4, -196.7, 45), (146.5, -1589.4, 25), (167.7, -297.2, 12)]
def clear(x, z):
    if any((x - a) ** 2 + (z - b) ** 2 < r * r for a, b, r in EX): return False
    dx, dz = x - 1234.3, z + 830.9; a = np.radians(233.6); fx, fz = np.sin(a), -np.cos(a)
    u, v = dx * -fz + dz * fx, dx * fx + dz * fz
    return not (abs(u) < 115 and -45 < v < 40)
B = json.load(gzip.open(G + 'core/buildings-styled.json.gz'))
out = []
for row in B['rows']:
    base, roof, typ, fac, ring = row[0], row[1], row[5], row[14], row[16]
    pts = np.array(ring).reshape(-1, 2); cx, cz = pts.mean(0)
    if not (X0 < cx < X0 + 3200 and Z0 < cz < Z0 + 3200) or not clear(cx, cz) or typ == 9: continue
    keep = [pts[0]]
    for p in pts[1:]:
        if np.hypot(*(p - keep[-1])) > 2.5: keep.append(p)
    if len(keep) < 3: continue
    hgt = roof - base
    st = 0 if fac == 1 or (typ == 7 and fac in (0, 4)) else 1 if typ in (6, 7) else 2 if typ in (4, 5, 8) else 3
    out += [len(keep), st, round((base - SEA) * 10), round((roof - SEA) * 10)] + [int(round(v * 8)) for p in keep for v in p]
np.array(out, '<i2').tofile(OUT + '/city.bin')

def get(f, kind):
    u = f'https://raw.githubusercontent.com/zuujis-cc0/ambientcg-materials-facade/main/{f}/1K-JPG/{f}_1K-JPG_{kind}.jpg'
    return Image.open(io.BytesIO(subprocess.run(['curl', '-sSfL', u], capture_output=True, check=True).stdout)).convert('RGB').resize((512, 512), Image.LANCZOS)
F = ['Facade006', 'Facade019A', 'Facade018A', 'Facade020A']
col = Image.new('RGB', (1024, 1024)); aux = Image.new('RGB', (1024, 1024))
for i, f in enumerate(F):
    o = (i % 2 * 512, i // 2 * 512); col.paste(get(f, 'Color'), o)
    em = get('Facade007' if i == 0 else f, 'Emission').convert('L')
    aux.paste(Image.merge('RGB', (em, get(f, 'Roughness').convert('L'), get(f, 'Metalness').convert('L'))), o)
col.save(OUT + '/facades.jpg', quality=85); aux.save(OUT + '/facades_aux.jpg', quality=85)
for src, dst in [('asphalt_02', 'asphalt'), ('brushed_concrete', 'walk'), ('Grass004', 'grass')]:
    Image.open(f'{A}/textures/{src}/albedo.jpg').convert('RGB').resize((512, 512)).save(f'{OUT}/{dst}.jpg', quality=82)
