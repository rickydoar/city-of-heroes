"""Bakes public/nature/trees.bin and cover.bin from the shared SF geodata folder
(street-trees.json.gz, park-trees.json.gz, landuse.json.gz, landuse-mask.png, paths.json.gz, terrain.bin).
usage: python3 bake_geodata.py <geodata dir>
Tree positions are stored as latitude/longitude so the runtime converts them with ctx.world.geoToWorld."""
import sys, os, json, gzip, math, re, struct
import numpy as np
from PIL import Image, ImageDraw
Image.MAX_IMAGE_PIXELS = None

G = sys.argv[1]
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '../../../public/nature'); DEV = os.path.join(HERE, '../data')
os.makedirs(OUT, exist_ok=True); os.makedirs(DEV, exist_ok=True)
J = lambda f: json.load(gzip.open(os.path.join(G, f)) if f.endswith('.gz') else open(os.path.join(G, f)))
KX = 111320 * math.cos(math.radians(37.788))
rng = np.random.default_rng(1850)

PLANE, FICUS, PALM, CYP, EUC, BROAD, PINE, FAN = range(8)
PURPLE, PARK = 16, 32

def classify(name, kind):
    n = name.split('::')[0].strip()
    flag = PURPLE if re.search(r"cerasifera|Atropurpurea|Krauter|Thundercloud|Purpurea|Crimson King|Forest Pansy", n) else 0
    if re.match(r'(Phoenix|Syagrus|Archontophoenix|Butia|Arecastrum|Jubaea|Howea)', n): return PALM
    if re.match(r'(Washingtonia|Trachycarpus|Chamaerops|Brahea|Livistona|Sabal)', n): return FAN
    if re.match(r'(Cordyline|Dracaena|Yucca)', n): return FAN
    if re.match(r'(Eucalyptus|Corymbia|Angophora)', n): return EUC
    if re.match(r'(Cupressus|Hesperocyparis|Callitropsis|Juniperus|Cupressocyparis|Thuja|Chamaecyparis|Taxus|Calocedrus)', n) or n.startswith('Pinus pinea'): return CYP
    if kind == 'conifer' or re.match(r'(Pinus|Sequoia|Cedrus)', n): return PINE
    if re.match(r'(Platanus|Liquidambar|Acer|Liriodendron|Fraxinus|Tilia|Aesculus|Catalpa|Quercus rubra|Ginkgo)', n): return PLANE | flag
    if re.match(r'(Ficus|Magnolia|Metrosideros|Pittosporum|Laurus|Ligustrum|Eriobotrya|Lophostemon|Tristaniopsis|Arbutus|Ceratonia|Quercus|Lagunaria|Myoporum|Syzygium|Photinia|Hymenosporum|Umbellularia)', n): return FICUS
    return BROAD | flag

st = J('street-trees.json.gz')
cls = [classify(n, k) for n, k in zip(st['species'], st['speciesType'])]
trees = []
occ = set()
seen = set(); local = {}
for x, z, s, dbh, h, cd in st['rows']:
    c = cls[s]; sp = c & 15
    k2 = (round(x / 1.5), round(z / 1.5))
    if k2 in seen: continue
    seen.add(k2)
    if sp not in (PALM, FAN): local.setdefault((int(x // 80), int(z // 80)), np.zeros(8))[sp] += 1
    name = st['species'][s]
    if sp == PALM: h = min(max(h * 0.8, 11 if name.startswith('Phoenix') else 8), 16); cd = h * 0.75
    elif sp == FAN:
        if name.startswith(('Cordyline', 'Dracaena', 'Yucca', 'Chamaerops')): h = min(max(h, 3), 6)
        elif name.startswith('Washingtonia'): h = min(max(h * 1.3, 10), 22)
        else: h = min(max(h, 4), 9)
        cd = 0
    trees.append((x, z, c, max(h, 3.5), cd / 2))
    occ.add((int(x // 5), int(z // 5)))

pt = J('park-trees.json.gz')
MIX = {'cypress': CYP, 'windbreak_cypress': CYP, 'windshorn_cypress': CYP, 'pine': PINE, 'old_pine': PINE, 'blue_gum': EUC, 'stand_gum': EUC,
       'live_oak': FICUS, 'multi_stem_oak': FICUS, 'acacia': BROAD, 'willow': BROAD}
GGP = {'cypress': .34, 'pine': .26, 'blue_gum': .24, 'acacia': .06, 'live_oak': .06, 'willow': .04}
mixes = []
for a in pt['areas']:
    w = np.zeros(8)
    for k, v in a.get('mix', GGP).items(): w[MIX.get(k, BROAD)] += v
    mixes.append(w)
# Stands: one species tends to dominate a 60 m patch.
stand = {}
for x, z, h, r, a in pt['rows']:
    if any((int(x // 5) + i, int(z // 5) + j) in occ for i in (-1, 0, 1) for j in (-1, 0, 1)): continue
    w = mixes[a].copy()
    if a == 0:
        # Unnamed greens take after the surveyed trees around them; downtown plazas are broadleaf.
        ci, cj = int(x // 80), int(z // 80)
        nb = sum((local[(ci + i, cj + j)] for i in (-1, 0, 1) for j in (-1, 0, 1) if (ci + i, cj + j) in local), np.zeros(8))
        urban = x > -2600 and z < 3200
        if nb.sum() >= 4:
            w = w / w.sum() * (0.15 if urban else 0.6) + nb / nb.sum() * (0.85 if urban else 0.4)
        elif urban: w = np.array([.35, .3, 0, .05, .05, .2, .05, 0])
    # Height and slenderness inform the species.
    slender = h / max(r, 1)
    w[EUC] *= np.clip((h - 8) / 18, 0.05, 2.5) * np.clip(slender / 3.5, 0.5, 2)
    w[PINE] *= np.clip((h - 5) / 12, 0.2, 1.5)
    w[CYP] *= np.clip(1.6 - (h - 20) / 20, 0.3, 1.6)
    w[FICUS] *= np.clip((24 - h) / 12, 0.03, 1.5); w[PLANE] *= np.clip((26 - h) / 12, 0.05, 1.5)
    w[BROAD] *= np.clip((20 - h) / 12, 0.03, 2)
    w /= w.sum()
    key = (int(x // 60), int(z // 60))
    if key not in stand: stand[key] = rng.random()
    q = stand[key] if rng.random() < 0.6 else rng.random()
    sp = int(min(7, np.searchsorted(np.cumsum(w), q)))
    trees.append((x, z, sp | PARK, min(h, 60), r))

# ---- encode ----
LAT0, LON0, CELL, NC = 37.69, -122.54, 0.005, 48
cells = {}
for x, z, c, h, r in trees:
    lon = -122.4075 + x / KX; lat = 37.788 - z / 110574
    fi, fj = (lon - LON0) / CELL, (lat - LAT0) / CELL
    ci, cj = int(fi), int(fj)
    if not (0 <= ci < NC and 0 <= cj < NC): continue
    cells.setdefault(cj * NC + ci, []).append(struct.pack('<HHBBB', min(65535, round((fi - ci) * 65535)), min(65535, round((fj - cj) * 65535)), c, min(255, round(h * 4)), min(255, round(r * 10))))
keys = sorted(cells)
buf = b'NTR2' + struct.pack('<I', len(keys)) + b''.join(struct.pack('<II', k, len(cells[k])) for k in keys) + b''.join(b''.join(cells[k]) for k in keys)
open(os.path.join(OUT, 'trees.bin'), 'wb').write(gzip.compress(buf, 9))
print('trees', len(trees), np.bincount([t[2] & 15 for t in trees]))

# ---- cover grid, 4 m ----
# 0 none, 1 park, 2 wood, 3 open grassland, 4 sand/bare, 5 scrub, 6 kept clear (lawn, pitch), 7 garden, 8 path/water/paved
X0, Z0, C, W, H = -10000, -6400, 4, 3700, 4100
def sample(meta, arr, X, Z, fill):
    i = ((X - meta['x0']) / meta['stepX']).astype(int); j = ((Z - meta['z0']) / meta['stepZ']).astype(int)
    ok = (i >= 0) & (j >= 0) & (i < meta['w']) & (j < meta['h'])
    return np.where(ok, arr[np.clip(j, 0, meta['h'] - 1), np.clip(i, 0, meta['w'] - 1)], fill)
X, Z = np.meshgrid(X0 + (np.arange(W) + .5) * C, Z0 + (np.arange(H) + .5) * C)
mm = J('landuse-mask.json'); base = sample(mm, np.array(Image.open(os.path.join(G, mm['file']))), X, Z, 8)
lut = np.array([0, 8, 1, 4, 4, 2, 1, 0, 8], np.uint8)
cov = lut[base]
north = Z < -2600  # Marin headlands: open coastal grassland
cov[north & (cov == 0)] = 3
cov[north & (cov == 1)] = 3

img = Image.fromarray(cov); dr = ImageDraw.Draw(img)
P = lambda r: [((r[i] - X0) / C, (r[i + 1] - Z0) / C) for i in range(0, len(r) - 1, 2)]
def val(a):
    k, g = a['kind'], a.get('ground')
    if k in ('beach', 'sand'): return 4
    if k == 'pitch': return 6 if g == 'vegetated' else 8
    if g in ('paved', 'lid'): return 8
    if g in ('bare', 'rock', 'bunker', 'mixed'): return 4
    return {'wood': 2, 'forest': 2, 'scrub': 5, 'heath': 5, 'grassland': 3, 'meadow': 3, 'nature_reserve': 3, 'wetland': 3,
            'garden': 7, 'allotments': 7, 'grass': 6, 'golf_course': 6, 'dog_park': 6, 'recreation_ground': 6, 'village_green': 6}.get(k, 1)
lu = J('landuse.json.gz')
for a in sorted(lu['areas'], key=lambda a: -a['area']):
    v = val(a); pts = P(a['ring'])
    if len(pts) < 3: continue
    if a.get('holes'):
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        bx, by = int(min(xs)), int(min(ys)); m = Image.new('L', (int(max(xs)) - bx + 2, int(max(ys)) - by + 2))
        md = ImageDraw.Draw(m); md.polygon([(p[0] - bx, p[1] - by) for p in pts], fill=255)
        for hl in a['holes']:
            hp = P(hl)
            if len(hp) > 2: md.polygon([(p[0] - bx, p[1] - by) for p in hp], fill=0)
        img.paste(v, (bx, by), m)
    else: dr.polygon(pts, fill=v)
for a in lu['water']: dr.polygon(P(a['ring']), fill=8)
for a in lu['parkingLots']:
    if a.get('parking') != 'underground': dr.polygon(P(a['ring']), fill=8)
paths = J('paths.json.gz')
for p in paths['paths']:
    if not p.get('tunnel') and len(p['pts']) >= 4: dr.line(P(p['pts']), fill=9, width=1)
cov = np.array(img)
cov[base == 1] = 8
cm = J('core/ground-mask.json'); core = sample(cm, np.array(Image.open(os.path.join(G, 'core', cm['file']))), X, Z, 255)
cov[(core == 1) & (cov == 1)] = 0  # paved plazas downtown
hdr = json.dumps({'x0': X0, 'z0': Z0, 'cell': C, 'w': W, 'h': H}).ljust(128).encode()
open(os.path.join(OUT, 'cover.bin'), 'wb').write(gzip.compress(hdr + cov.tobytes(), 9))

# ---- harness terrain, 16 m ----
tm = J('terrain.json'); T = np.fromfile(os.path.join(G, tm['file']), '<u2').reshape(tm['h'], tm['w'])
hs = (-150 + sample(tm, T, X[2::4, 2::4], Z[2::4, 2::4], 7000) * 0.02 - 0.97)
dev = cov[2::4, 2::4].copy(); dev[dev == 9] = 1; dev[base[2::4, 2::4] == 1] = 10; dev[base[2::4, 2::4] == 8] = 11
open(os.path.join(DEV, 'terrain.bin'), 'wb').write(gzip.compress((hs * 10).astype('<i2').tobytes() + dev.tobytes(), 9))
pal = np.array([[60, 60, 60], [90, 160, 70], [20, 90, 40], [190, 170, 90], [230, 220, 180], [120, 120, 60], [150, 220, 120], [200, 100, 160], [30, 40, 90], [255, 255, 255]], np.uint8)
if os.environ.get('PREVIEW'): Image.fromarray(pal[cov]).resize((925, 1025), Image.NEAREST).save(os.environ['PREVIEW'])
