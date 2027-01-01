#!/usr/bin/env python3
"""Bake cached geodata into compact runtime files under public/world/."""
import os, re, json, math, pickle, heapq, hashlib, collections
import numpy as np
import shapely
from shapely.geometry import Polygon, MultiPolygon, LineString, Point, box, shape
from shapely.strtree import STRtree
from shapely.ops import unary_union, linemerge, polygonize, transform
from scipy import ndimage as ndi
from scipy.spatial import cKDTree
from PIL import Image, ImageDraw, ImageFilter
import mapbox_earcut as earcut
from common import *
from districts import DISTRICTS
import osm

WORLD = box(MIN_X, MIN_Z, MAX_X, MAX_Z)
NT = SIZE // TILE
rng = np.random.default_rng(1849)
pk = lambda n: pickle.load(open(cache(n), 'rb'))

# ------------------------------------------------------------------ helpers
def polys(g):
    if g is None or g.is_empty:
        return []
    if g.geom_type == 'Polygon':
        return [g]
    if hasattr(g, 'geoms'):
        return [p for q in g.geoms for p in polys(q)]
    return []


def num(v, d=0.0):
    if v is None:
        return d
    m = re.match(r'\s*([0-9]*\.?[0-9]+)', str(v))
    if not m:
        return d
    f = float(m.group(1))
    return f * 0.3048 if ('ft' in str(v) or "'" in str(v)) else f


def h32(*a):
    return int.from_bytes(hashlib.md5(repr(a).encode()).digest()[:4], 'little')


def tile_of(x, z):
    return min(NT - 1, max(0, int((z - MIN_Z) // TILE))) * NT + min(NT - 1, max(0, int((x - MIN_X) // TILE)))


def tile_origin(t):
    return MIN_X + (t % NT) * TILE, MIN_Z + (t // NT) * TILE


def inside(x, z, m=0):
    return MIN_X + m <= x < MAX_X - m and MIN_Z + m <= z < MAX_Z - m


def geo_geom(g):
    return transform(lambda lon, lat, *_: to_world(np.asarray(lat), np.asarray(lon)), g)


# ------------------------------------------------------------------ load
D = osm.load()
AREAS, LINES, POIS = D['areas'], D['lines'], D['pois']
demf = np.load(cache('dem.npz'))
STEP = int(demf['step'])
dem = demf['dem'].astype(np.float32)
NG = dem.shape[0]
canopy = np.load(cache('canopy.npy')).astype(np.float32)
CS = 4
NC = SIZE // CS
LANDMARKS = json.load(open(os.path.join(HERE, 'landmarks.json')))
for l in LANDMARKS:
    l['x'], l['z'] = map(float, to_world(l['lat'], l['lon']))
EXCL = [l for l in LANDMARKS if l['radius'] > 0]
ov = pk('overture.pkl')


def H(x, z):
    fx = np.clip((np.asarray(x, float) - MIN_X) / STEP, 0, NG - 1.001)
    fz = np.clip((np.asarray(z, float) - MIN_Z) / STEP, 0, NG - 1.001)
    i, j = fx.astype(int), fz.astype(int)
    u, v = fx - i, fz - j
    return (dem[j, i] * (1 - u) + dem[j, i + 1] * u) * (1 - v) + (dem[j + 1, i] * (1 - u) + dem[j + 1, i + 1] * u) * v


def raster(geoms, n=NC, step=CS, off=0.0, width=None):
    im = Image.new('L', (n, n), 0)
    draw(mkdraw(im), geoms, 1, step, off, width)
    return np.asarray(im).astype(bool)


def mkdraw(im):
    d = ImageDraw.Draw(im); d.im_ref = im
    return d


def draw(dr, geoms, val, step=CS, off=0.0, width=None):
    for g in geoms:
        if width is not None:
            pts = [((x - MIN_X) / step + off, (z - MIN_Z) / step + off) for x, z in g]
            if len(pts) > 1:
                dr.line(pts, fill=val, width=max(1, int(round(width / step))))
            continue
        for p in polys(g):
            ext = [((x - MIN_X) / step + off, (z - MIN_Z) / step + off) for x, z in p.exterior.coords]
            if p.interiors and len(p.interiors):
                x0, z0, x1, z1 = p.bounds
                a, b = int((x0 - MIN_X) / step + off) - 1, int((z0 - MIN_Z) / step + off) - 1
                w, h = int((x1 - x0) / step) + 4, int((z1 - z0) / step) + 4
                if w * h > 4e7:
                    continue
                m = Image.new('L', (w, h), 0)
                md = ImageDraw.Draw(m)
                md.polygon([(x - a, y - b) for x, y in ext], fill=255)
                for r in p.interiors:
                    md.polygon([((x - MIN_X) / step + off - a, (z - MIN_Z) / step + off - b) for x, z in r.coords], fill=0)
                dr.im_ref.paste(val, (a, b), m)
            else:
                dr.polygon(ext, fill=val)


# ------------------------------------------------------------------ land mask from coastline
log('coastline')
coast = [LineString(c) for _, t, c, _ in LINES if t.get('natural') == 'coastline']
big = box(MIN_X - 1500, MIN_Z - 1500, MAX_X + 1500, MAX_Z + 1500)
merged = unary_union([c.intersection(big) for c in coast] + [big.exterior])
faces = list(polygonize(merged))
# OSM coastline keeps land on the left in lon/lat; with z flipped south that is the right side in x/z.
ctree = STRtree(coast)
land_faces = []
for f in faces:
    rp = f.representative_point()
    c = coast[ctree.nearest(rp)]
    s = c.project(rp)
    a, b = c.interpolate(max(0, s - 1)), c.interpolate(min(c.length, s + 1))
    p = c.interpolate(s)
    cross = (b.x - a.x) * (rp.y - p.y) - (b.y - a.y) * (rp.x - p.x)
    if cross < 0:
        land_faces.append(f)
land = unary_union(land_faces).intersection(WORLD.buffer(100))
log('land area km2', round(land.area / 1e6, 1))

# ------------------------------------------------------------------ piers
pier_geoms = [g for _, t, g in AREAS if t.get('man_made') == 'pier' and g.intersects(WORLD)]
for _, t, c, _ in LINES:
    if t.get('man_made') == 'pier' and len(c) > 1:
        ls = LineString(c)
        if ls.intersects(WORLD) and ls.length > 6:
            pier_geoms.append(ls.buffer(max(1.2, num(t.get('width'), 3) / 2), cap_style=2, join_style=2))
piers_u = unary_union([g.buffer(0.05) for g in pier_geoms]).buffer(-0.05)
piers = [p for p in polys(piers_u) if p.area > 20 and inside(p.centroid.x, p.centroid.y, 50)]
log('piers', len(piers))

# ------------------------------------------------------------------ terrain conditioning
land_g = raster([land], NG, STEP, 0.5)
pier_g = raster(piers, NG, STEP, 0.5)
# light smoothing removes lidar striping in the flats
sm = ndi.gaussian_filter(dem, 1.2)
gy, gx = np.gradient(ndi.gaussian_filter(dem, 3), STEP)
slope = np.hypot(gx, gy)
w = np.clip(1 - slope * 4, 0.25, 1)
dem = dem * (1 - w) + sm * w
solid = land_g & ~pier_g
dist_in = ndi.distance_transform_edt(solid) * STEP
dist_out = ndi.distance_transform_edt(~solid) * STEP
# remove spikes (bridge remnants, piers in the old DEM)
dem = np.where(solid, np.maximum(dem, 1.2 + np.minimum(dist_in, 40) * 0.02), np.minimum(dem, -1.5 - np.minimum(dist_out, 80) * 0.08))
dem = np.maximum(dem, -40)
# soften the seawall step a little
edge = (dist_in < 12) & (dist_out < 12)
dem = np.where(edge, ndi.gaussian_filter(dem, 0.7), dem).astype(np.float32)
dem = np.round(dem * 20) / 20  # 5 cm quantisation, identical to runtime

# ------------------------------------------------------------------ districts
DX = np.array([to_world(d[2], d[3]) for d in DISTRICTS], float)
DR = np.array([d[4] for d in DISTRICTS], float)


def district_idx(x, z):
    d = np.hypot(DX[:, 0] - x, DX[:, 1] - z) / DR
    return int(np.argmin(d))


# ------------------------------------------------------------------ land use
LU = {}  # class -> geoms
def lu_add(k, g):
    LU.setdefault(k, []).append(g)

OV_MAP = {'park': 'park', 'dog_park': 'park', 'village_green': 'park', 'recreation_ground': 'park', 'golf_course': 'park',
          'fairway': 'grass', 'green': 'grass', 'tee': 'grass', 'grass': 'grass', 'garden': 'garden', 'flowerbed': 'flowers',
          'allotments': 'garden', 'meadow': 'meadow', 'bunker': 'sand', 'pitch': 'pitch', 'track': 'track', 'playground': 'play',
          'pedestrian': 'plaza', 'plaza': 'plaza', 'industrial': 'industrial', 'commercial': 'commercial', 'retail': 'commercial',
          'construction': 'dirt', 'brownfield': 'dirt', 'railway': 'dirt', 'cemetery': 'grass', 'residential': 'residential',
          'school': 'school', 'university': 'school', 'college': 'school', 'military': 'military', 'zoo': 'park'}
for wkb, sub, cls in ov['land_use']:
    k = OV_MAP.get(cls)
    if k:
        g = geo_geom(shapely.from_wkb(wkb))
        if g.geom_type in ('Polygon', 'MultiPolygon'):
            lu_add(k, g)
for _, t, g in AREAS:
    if not g.intersects(WORLD) or 'building' in t:
        continue
    n, le, lu, am = t.get('natural'), t.get('leisure'), t.get('landuse'), t.get('amenity')
    k = None
    if n == 'water' or t.get('water') or lu in ('reservoir', 'basin'):
        k = 'lake' if t.get('water') not in ('bay',) else None
    elif le == 'swimming_pool':
        k = 'pool'
    elif n in ('wood',) or lu == 'forest':
        k = 'forest'
    elif n in ('scrub', 'heath', 'shrubbery'):
        k = 'scrub'
    elif n == 'grassland':
        k = 'meadow'
    elif n in ('beach', 'sand', 'dune'):
        k = 'sand'
    elif n in ('bare_rock', 'scree', 'shingle', 'rock'):
        k = 'rock'
    elif n == 'wetland':
        k = 'wetland'
    elif am == 'parking' and t.get('parking', 'surface') == 'surface':
        k = 'parking'
    elif t.get('highway') == 'pedestrian' or t.get('place') == 'square' or 'area:highway' in t:
        k = 'plaza'
    elif le == 'pitch':
        k = 'court' if t.get('sport') in ('tennis', 'basketball', 'pickleball', 'volleyball') else 'pitch'
    elif le in ('common', 'nature_reserve'):
        k = 'park' if le == 'common' else 'meadow'
    else:
        k = OV_MAP.get(le) or OV_MAP.get(lu)
    if k:
        lu_add(k, g)

# ------------------------------------------------------------------ roads
HW = {'motorway': (0, 4), 'trunk': (0, 4), 'motorway_link': (0, 1), 'trunk_link': (0, 1),
      'primary': (1, 4), 'secondary': (1, 3), 'primary_link': (1, 1), 'secondary_link': (1, 1), 'busway': (1, 2),
      'tertiary': (2, 2), 'tertiary_link': (2, 1), 'residential': (2, 2), 'unclassified': (2, 2), 'living_street': (2, 1),
      'service': (6, 1), 'pedestrian': (3, 0), 'footway': (3, 0), 'path': (3, 0), 'cycleway': (3, 0), 'track': (3, 0), 'steps': (7, 0)}
F_BRIDGE, F_ONEWAY, F_BRICK, F_WALK, F_DIRT, F_RED, F_LOMBARD, F_BIKE = 1, 2, 4, 8, 16, 32, 64, 128

big_spans = unary_union([g for i, t, g in AREAS if i in (1006027483, 1000066963, 1011568818, -21407754, -21407755, 1560010161, 1560010166, 1000066953)
                         or (t.get('man_made') == 'bridge' and re.search('Golden Gate Bridge|Bay Bridge', t.get('name', '')))]).buffer(15)
shapely.prepare(big_spans)
LOMBARD = None
roads = []
for wid, t, c, refs in LINES:
    hw, rw = t.get('highway'), t.get('railway')
    if t.get('tunnel') in ('yes', 'building_passage', 'culvert') or t.get('indoor') == 'yes' or t.get('covered') == 'yes' and hw == 'footway':
        continue
    if num(t.get('layer'), 0) < 0 and hw not in ('motorway', 'trunk'):
        continue
    flags = 0
    bridge = t.get('bridge', 'no') != 'no'
    if hw in HW:
        kind, lanes = HW[hw]
        fw = t.get('footway')
        if fw in ('sidewalk', 'traffic_island', 'access_aisle', 'link'):
            continue
        if hw == 'service' and t.get('service') in ('driveway', 'parking_aisle', 'drive-through', 'emergency_access'):
            continue
        if t.get('access') == 'private' and kind in (3, 6):
            continue
        oneway = t.get('oneway') in ('yes', '1', '-1') or hw in ('motorway', 'motorway_link')
        if t.get('oneway') == '-1':
            c, refs = c[::-1], refs[::-1]
        if oneway and kind in (1, 2):
            lanes = max(1, lanes // 2)
        lanes = int(min(8, num(t.get('lanes'), lanes))) or lanes
        surf = t.get('surface', '')
        if kind == 0:
            width = lanes * 3.7 + 2.5
        elif kind == 1:
            width = lanes * 3.4 + (2.5 if oneway else 5)
            if hw.endswith('link'):
                width = lanes * 3.6 + 2
        elif kind == 2:
            width = max(7.5, lanes * 3.3 + (3 if oneway else 4.6))
            if hw == 'living_street':
                width = 6
        elif kind == 6:
            width = 5.5 if t.get('service') != 'alley' else 5
        elif kind == 7:
            width = 2.5
        else:
            width = {'pedestrian': 6, 'cycleway': 3, 'track': 3.5}.get(hw, 2.4)
            if fw == 'crossing':
                if t.get('crossing') == 'unmarked' or t.get('crossing:markings') == 'no':
                    continue
                kind, width = 8, 3.2
            elif surf in ('dirt', 'ground', 'gravel', 'unpaved', 'compacted', 'fine_gravel', 'earth', 'sand', 'woodchips') or hw in ('path', 'track') and surf not in ('asphalt', 'paved', 'concrete'):
                flags |= F_DIRT
        if t.get('width') and kind != 8:
            wv = num(t['width'])
            if 1.5 < wv < 40:
                width = wv
        if oneway and kind < 3:
            flags |= F_ONEWAY
        if surf in ('bricks', 'brick', 'sett', 'paving_stones', 'cobblestone'):
            flags |= F_BRICK
        if t.get('wikidata') == 'Q930276':
            flags |= F_LOMBARD | F_BRICK
            LOMBARD = c.copy()
        if kind in (1, 2) and not (flags & F_LOMBARD) and t.get('sidewalk') not in ('no', 'none') and t.get('sidewalk:both') != 'no':
            flags |= F_WALK
        if hw == 'busway' or any(k.startswith('busway') or k.startswith('lanes:bus') or k.startswith('bus:lanes') for k in t):
            flags |= F_RED
        if any(k.startswith('cycleway') and v in ('lane', 'track') for k, v in t.items()):
            flags |= F_BIKE
    elif rw in ('rail', 'light_rail', 'tram'):
        kind, lanes, width = (4 if t.get('cable_tram') or 'cable' in t.get('name', '').lower() else 5), 0, 3.0
        if rw == 'rail':
            flags |= F_DIRT  # ballasted heavy rail
            width = 4.0
    else:
        continue
    if not (inside(*c[0]) or inside(*c[-1])):
        continue
    if bridge:
        nm = t.get('bridge:name', '') + t.get('name', '')
        if 'Golden Gate Bridge' in nm or 'Bay Bridge' in nm or 'Alexander Zuckermann' in nm:
            continue
        ls = LineString(c)
        if big_spans.intersects(ls) and ls.intersection(big_spans).length > 0.5 * ls.length:
            continue
        flags |= F_BRIDGE
    roads.append(dict(id=wid, c=np.asarray(c, float), refs=list(refs), kind=kind, lanes=lanes, w=width, f=flags,
                      layer=max(1, num(t.get('layer'), 1)), name=t.get('name', '')))
log('roads', len(roads))

# node degree for junction trimming
deg = collections.Counter()
for r in roads:
    if r['kind'] in (0, 1, 2, 6):
        for i, n in enumerate(r['refs']):
            deg[n] += 1 if i in (0, len(r['refs']) - 1) else 2

# ---- bridge deck heights: relax a graph of bridge nodes
bn, bedges = {}, []
ground_nodes = set()
for r in roads:
    if not r['f'] & F_BRIDGE:
        ground_nodes.update(r['refs'])
for r in roads:
    if r['f'] & F_BRIDGE:
        # densify
        c, refs = [r['c'][0]], [r['refs'][0]]
        for i in range(1, len(r['c'])):
            L = np.linalg.norm(r['c'][i] - r['c'][i - 1])
            k = int(L // 20)
            for j in range(1, k + 1):
                c.append(r['c'][i - 1] + (r['c'][i] - r['c'][i - 1]) * j / (k + 1)); refs.append(('m', r['id'], i, j))
            c.append(r['c'][i]); refs.append(r['refs'][i])
        r['c'], r['refs'] = np.array(c), refs
        for i, n in enumerate(refs):
            if n not in bn:
                bn[n] = [len(bn), c[i][0], c[i][1], 0.0, r['kind']]
            bn[n][3] = max(bn[n][3], r['layer'])
            if i:
                bedges.append((bn[refs[i - 1]][0], bn[n][0]))
B = list(bn.values())
bidx_keys = list(bn.keys())
bx = np.array([b[1] for b in B]); bz = np.array([b[2] for b in B])
bg = np.maximum(H(bx, bz), 2.5)
fixed = np.array([k in ground_nodes for k in bidx_keys])
E = np.array(bedges)
elen = np.hypot(bx[E[:, 0]] - bx[E[:, 1]], bz[E[:, 0]] - bz[E[:, 1]])
adj = collections.defaultdict(list)
for (a, b), l in zip(bedges, elen):
    adj[a].append((b, l)); adj[b].append((a, l))
dist = np.full(len(B), 1e9)
hq = [(0.0, i) for i in np.nonzero(fixed)[0]]
dist[fixed] = 0
heapq.heapify(hq)
anchor_h = bg.copy()
while hq:
    d0, i = heapq.heappop(hq)
    if d0 > dist[i]:
        continue
    for j, l in adj[i]:
        if d0 + l < dist[j]:
            dist[j] = d0 + l; anchor_h[j] = anchor_h[i]
            heapq.heappush(hq, (d0 + l, j))
dist[dist > 1e8] = 200
kinds = np.array([b[4] for b in B]); layers = np.array([b[3] for b in B])
clear = np.where(kinds == 0, 8 + 5 * (np.minimum(layers, 3) - 1), np.where(kinds <= 2, 6.5, np.where(kinds == 5, 6, 4.5)))
grade = np.where(kinds == 0, 0.07, 0.12)
target = np.maximum(bg + np.minimum(clear, dist * grade), anchor_h)
target = np.where(kinds == 0, np.maximum(target, bg + np.minimum(clear, dist * grade)), target)
y = np.where(fixed, bg, target)
for _ in range(60):
    acc = np.zeros(len(B)); cnt = np.zeros(len(B))
    np.add.at(acc, E[:, 0], y[E[:, 1]]); np.add.at(acc, E[:, 1], y[E[:, 0]])
    np.add.at(cnt, E[:, 0], 1); np.add.at(cnt, E[:, 1], 1)
    y = np.where(fixed, bg, np.maximum(0.5 * y + 0.5 * acc / np.maximum(cnt, 1), bg + np.minimum(1.0, dist * 0.1)))
for r in roads:
    if r['f'] & F_BRIDGE:
        r['y'] = np.array([y[bn[n][0]] for n in r['refs']])

# ------------------------------------------------------------------ pier decks
pier_tree = STRtree(piers)
pier_h = []
for p in piers:
    pts = np.array(p.exterior.coords)
    hs = H(pts[:, 0], pts[:, 1])
    hs = hs[hs > 0.8]
    pier_h.append(float(np.clip(np.median(hs) if len(hs) else 2.6, 2.2, 4.0)) if p.area > 400 else 1.6)


def surface_h(x, z):
    h = float(H(x, z))
    for i in pier_tree.query(Point(x, z), predicate='intersects'):
        h = max(h, pier_h[i])
    return h

# ------------------------------------------------------------------ buildings
log('buildings')
dsf = pk('datasf_buildings.pkl')
dsf_osm = {r['osm']: r for r in dsf if r['osm']}
dsf_geo = []
for r in dsf:
    if r['ring'] is not None and len(r['ring']) >= 3:
        x, z = to_world(r['ring'][:, 1], r['ring'][:, 0])
        g = Polygon(np.stack([x, z], 1))
        if not g.is_valid:
            g = g.buffer(0)
        if not g.is_empty:
            dsf_geo.append((g, r))
dsf_tree = STRtree([g for g, _ in dsf_geo])

SKIP_B = {'roof', 'carport', 'no', 'construction', 'bridge', 'tent', 'grandstand', 'ruins', 'ship', 'greenhouse'}
parts, outers = [], []
for wid, t, g in AREAS:
    if t.get('location') == 'underground' or num(t.get('layer'), 0) < 0:
        continue
    if 'building:part' in t and t['building:part'] not in ('no', 'window', 'roof') and 'building' not in t:
        if t.get('height') or t.get('building:levels'):
            parts.append((wid, t, g))
    elif 'building' in t and t['building'] not in SKIP_B:
        outers.append((wid, t, g))
part_tree = STRtree([p[2].representative_point() for p in parts])

lu_ind = unary_union([g.buffer(0) for g in LU.get('industrial', [])]); shapely.prepare(lu_ind)
lu_com = unary_union([g.buffer(0) for g in LU.get('commercial', [])]); shapely.prepare(lu_com)

SHOP = re.compile('restaurant|store|cafe|coffee|bar$|eatery|bakery|beauty|shopping|bank|gallery|laundry|pub|pharmacy|salon|food|bookstore|nightlife|dessert|ice_cream|gym|fitness')
shops = np.array([to_world(la, lo) for la, lo, c in ov['places'] if SHOP.search(c)], float)
shop_tree = cKDTree(shops)
osm_shops = np.array([(x, z) for x, z, t in POIS if 'shop' in t or t.get('amenity') in ('restaurant', 'cafe', 'bar', 'pub', 'bank', 'pharmacy', 'fast_food')])
if len(osm_shops):
    shop_tree = cKDTree(np.concatenate([shops, osm_shops]))

# styles (keep in sync with src/world/styles.ts)
VIC, STUCCO, EDW, BRICK, GLASS, STONE, CONC, IND, CHINA, MODERN, MEDIT, PRESIDIO, HOUSE, CIVIC, GARAGE, SHED = range(16)
PAL = {  # palette sizes per style, must match styles.ts
    VIC: 12, STUCCO: 12, EDW: 10, BRICK: 6, GLASS: 8, STONE: 8, CONC: 6, IND: 8, CHINA: 8, MODERN: 8, MEDIT: 8, PRESIDIO: 4, HOUSE: 10, CIVIC: 4, GARAGE: 3, SHED: 4}
BF_SHOP, BF_PITCH, BF_HIP, BF_CROWN, BF_HERO = 1, 2, 4, 8, 16
HERO = {'downtown', 'modern', 'soma', 'chinatown', 'edwardian', 'wharf', 'civic', 'victorian', 'marina'}


def pick(r, opts):
    tot = sum(w for _, w in opts)
    v = (r % 10000) / 10000 * tot
    for s, w in opts:
        v -= w
        if v <= 0:
            return s
    return opts[-1][0]


def classify(prof, h, area, rec, t, r, on_pier, pt):
    year = rec.get('year', 0) if rec else 0
    if not year:
        year = int(num(t.get('start_date'), 0))
    use = rec.get('use', '') if rec else ''
    cls = rec.get('cls', '') if rec else ''
    b = t.get('building', 'yes')
    mat = t.get('building:material', '')
    if on_pier:
        return SHED if h < 25 else MODERN
    if b == 'parking' or t.get('amenity') == 'parking':
        return GARAGE
    if mat == 'glass':
        return GLASS
    if mat == 'brick' and h < 60:
        return BRICK
    if b in ('church', 'cathedral', 'chapel') or t.get('amenity') == 'place_of_worship':
        return CIVIC
    if prof == 'chinatown' and h < 30:
        return CHINA
    if prof == 'presidio' and h < 20:
        return PRESIDIO
    if h > 45:
        if year and year < 1945:
            return STONE
        if year and year < 1985:
            return pick(r, [(CONC, 5), (GLASS, 3), (STONE, 2)])
        if use in ('MRES', 'SRES') or b in ('apartments', 'residential'):
            return pick(r, [(GLASS, 5), (MODERN, 4)])
        return pick(r, [(GLASS, 7), (CONC, 2), (STONE, 1)])
    if prof == 'civic' and (use in ('GOVT', '') and area > 1500):
        return CIVIC
    if use == 'GOVT' or b in ('civic', 'public', 'government', 'museum', 'train_station'):
        return CIVIC if area > 600 else STONE
    industrial = use == 'IND' or b in ('industrial', 'warehouse') or (not use and area > 500 and lu_ind.contains(pt))
    if industrial:
        return BRICK if (year and year < 1935) or (prof in ('soma', 'wharf') and r % 3) else IND
    if b in ('school', 'university', 'college', 'hospital'):
        return pick(r, [(STONE, 2), (CONC, 2), (BRICK, 1)])
    commercial = use.startswith('COM') or b in ('commercial', 'retail', 'office', 'hotel')
    if year >= 1990 and h > 9:
        return MODERN if not (commercial and h > 25 and r % 2) else GLASS
    if h > 22:
        if year and year < 1945:
            return pick(r, [(STONE, 5), (BRICK, 3), (EDW, 2)])
        if year and year < 1990:
            return pick(r, [(CONC, 5), (MODERN, 1), (EDW, 2)])
        return pick(r, [(STONE, 3), (CONC, 3), (MODERN, 2), (BRICK, 1)])
    if commercial or (prof in ('downtown', 'soma', 'wharf') and not use):
        if prof == 'downtown' or prof == 'civic':
            return pick(r, [(STONE, 4), (BRICK, 3), (EDW, 2)])
        if prof in ('soma', 'wharf', 'industrial'):
            return pick(r, [(BRICK, 5), (IND, 3), (STONE, 1)])
        if year and year < 1915:
            return pick(r, [(VIC, 3), (EDW, 3), (BRICK, 1)])
        return pick(r, [(EDW, 5), (BRICK, 2), (STUCCO, 2), (MEDIT, 1)])
    if prof == 'marin' or b == 'houseboat':
        return HOUSE
    if prof == 'soma':
        return pick(r, [(BRICK, 3), (VIC, 2), (MODERN, 2), (IND, 1)])
    if prof == 'modern':
        return MODERN
    multi = h > 12.5 or area > 380 or (rec and rec.get('units', 0) >= 5) or b == 'apartments'
    if multi:
        if prof == 'marina':
            return MEDIT
        return pick(r, [(EDW, 6), (BRICK, 1), (MEDIT, 1), (CONC, 1 if year > 1950 else 0)])
    if prof == 'marina':
        return pick(r, [(MEDIT, 6), (STUCCO, 2), (VIC, 1)])
    if year and year < 1912:
        return VIC if r % 10 < 8 else EDW
    if year and year < 1922:
        return pick(r, [(VIC, 5), (EDW, 2), (STUCCO, 3)]) if prof in ('victorian', 'edwardian') else pick(r, [(STUCCO, 5), (VIC, 3)])
    if year and year >= 1950:
        return pick(r, [(STUCCO, 6), (HOUSE, 2), (MODERN, 1)])
    if prof in ('victorian', 'edwardian'):
        return pick(r, [(VIC, 5), (STUCCO, 3), (EDW, 2)])
    return pick(r, [(STUCCO, 8), (MEDIT, 1), (HOUSE, 1)])


def clean(p, tol):
    p = shapely.geometry.polygon.orient(Polygon(p.exterior), 1.0)
    q = p.simplify(tol, preserve_topology=True)
    while len(q.exterior.coords) > 120:
        tol *= 1.6
        q = p.simplify(tol, preserve_topology=True)
    if q.geom_type != 'Polygon' or q.is_empty:
        return None
    # nearly rectangular -> exact rectangle
    mrr = q.minimum_rotated_rectangle
    if mrr.geom_type == 'Polygon' and q.area / max(mrr.area, 1e-6) > 0.93 and q.area < 3000:
        q = mrr
    return shapely.geometry.polygon.orient(q, 1.0)


blds = []
used_dsf = set()


def excluded(x, z):
    return any((x - l['x']) ** 2 + (z - l['z']) ** 2 < l['radius'] ** 2 for l in EXCL)


def add_building(g, h, minh, rec, t, key):
    for p in polys(g):
        if p.area < 18:
            continue
        c = p.centroid
        if not inside(c.x, c.y, 20) or excluded(c.x, c.y):
            continue
        di = district_idx(c.x, c.y)
        prof = DISTRICTS[di][7]
        hero = prof in HERO
        q = clean(p, 0.35 if hero else 0.6)
        if q is None:
            continue
        r = h32(key, round(c.x), round(c.y))
        on_pier = len(pier_tree.query(c, predicate='intersects')) > 0
        st = classify(prof, h, q.area, rec, t, r, on_pier, c)
        blds.append(dict(g=q, h=float(np.clip(h, 2.8, 400)), minh=minh, st=st, r=r, prof=prof, hero=hero, rec=rec, t=t, pier=on_pier, c=(c.x, c.y)))


def osm_h(t):
    h = num(t.get('height'))
    if not h and t.get('building:levels'):
        h = num(t['building:levels']) * 3.4 + 0.8
    return h


def dsf_h(rec):
    if not rec or not rec['h']:
        return 0
    h, mx = rec['h'], rec['hmax']
    if mx > 40 and mx > 1.6 * h:
        return 0.85 * mx
    return h


for wid, t, g in outers:
    rec = dsf_osm.get(wid)
    c = g.representative_point()
    if rec is None:
        hit = dsf_tree.query(c, predicate='intersects')
        if len(hit):
            rec = dsf_geo[hit[0]][1]; used_dsf.add(int(hit[0]))
    h = osm_h(t) or dsf_h(rec)
    if rec and h < 400:
        dh = dsf_h(rec)
        if dh and (not t.get('height') or abs(dh - h) / max(h, 1) > 0.6 and h < 30):
            h = dh
    if not h:
        a = g.area
        r = h32(wid) % 100 / 100
        prof = DISTRICTS[district_idx(c.x, c.y)][7]
        base = {'downtown': 18, 'modern': 16, 'soma': 12, 'chinatown': 12, 'edwardian': 11, 'civic': 14}.get(prof, 7)
        h = base * (0.75 + 0.5 * r) * (1.3 if a > 800 else 1)
        if t.get('building') in ('shed', 'garage', 'garages', 'hut', 'kiosk'):
            h = 3
    inner = part_tree.query(g, predicate='contains') if len(parts) else []
    if len(inner):
        cover = sum(parts[i][2].area for i in inner)
        if cover > 0.5 * g.area:
            for i in inner:
                pw, pt, pg = parts[i]
                ph = osm_h(pt)
                mh = num(pt.get('min_height')) or num(pt.get('building:min_level')) * 3.4
                if ph - mh < 1:
                    continue
                tt = dict(t); tt.update({k: v for k, v in pt.items() if k != 'building:part'})
                add_building(pg, ph, mh, rec, tt, pw)
            continue
    add_building(g, h, num(t.get('min_height')), rec, t, wid)

# DataSF footprints OSM lacks
otree = STRtree([b['g'] for b in blds])
extra = 0
for i, (g, rec) in enumerate(dsf_geo):
    if i in used_dsf or not rec['h']:
        continue
    if len(otree.query(g.representative_point(), predicate='intersects')) == 0:
        add_building(g, dsf_h(rec), 0, rec, {}, i); extra += 1
log('buildings kept', len(blds), 'datasf-only', extra)

# ---- edge analysis
btree = STRtree([b['g'] for b in blds])
street_lines = [LineString(r['c']) for r in roads if r['kind'] in (1, 2, 6) and not r['f'] & F_BRIDGE]
stree = STRtree(street_lines)
allc, owner, mids, nrms, lens = [], [], [], [], []
for bi, b in enumerate(blds):
    c = np.array(b['g'].exterior.coords)[:-1]
    c = np.round(c * 10) / 10
    keep = np.r_[True, np.any(np.diff(c, axis=0) != 0, axis=1)]
    c = c[keep]
    if len(c) > 1 and np.all(c[0] == c[-1]):
        c = c[:-1]
    b['v'] = c
    b['e0'] = len(mids)
    d = np.roll(c, -1, 0) - c
    L = np.hypot(d[:, 0], d[:, 1]) + 1e-9
    n = np.stack([d[:, 1] / L, -d[:, 0] / L], 1)  # outward for CCW in x/z math orientation
    mids.extend(c + d / 2); nrms.extend(n); lens.extend(L); owner.extend([bi] * len(c))
mids, nrms, lens, owner = map(np.array, (mids, nrms, lens, owner))
probe = shapely.points(mids + nrms * 1.0)
pi, pj = btree.query(probe, predicate='intersects')
nb_h = np.zeros(len(mids))
ok = pj != owner[pi]
bh = np.array([b['h'] + 0 for b in blds])
np.maximum.at(nb_h, pi[ok], bh[pj[ok]])
front_probe = shapely.points(mids + nrms * 6)
_, sdist = stree.query_nearest(front_probe, return_distance=True, all_matches=False)
log('edges analysed', len(mids))

# ---- encode
order = sorted(range(len(blds)), key=lambda i: (tile_of(*blds[i]['c']), -blds[i]['h']))
cols = collections.defaultdict(list)
tstart = np.zeros(NT * NT + 1, np.uint32)
shop_n = shop_tree.query_ball_point([b['c'] for b in blds], 14, return_length=True)
for bi in order:
    b = blds[bi]
    v = b['v']
    n = len(v)
    if n < 3:
        b['skip'] = True
        continue
    tri = earcut.triangulate_float64(v, np.array([n], np.uint32))
    if len(tri) == 0:
        b['skip'] = True
        continue
    t = tile_of(*b['c'])
    tstart[t + 1] += 1
    ox, oz = tile_origin(t)
    e = slice(b['e0'], b['e0'] + n)
    gh = H(v[:, 0], v[:, 1])
    if b['pier']:
        base = lo = surface_h(*b['c'])
    else:
        lo, hi = float(gh.min()), float(gh.max())
        base = lo + (hi - lo) * 0.6
    base = max(base, 0.5)
    h = b['h']
    st, r = b['st'], b['r']
    party = nb_h[e] > 0
    sd = sdist[e]
    L = lens[e]
    score = np.where((~party) & (L > 3.5), sd - np.minimum(L, 12) * 0.3, 1e9)
    front = int(np.argmin(score)) if score.min() < 30 else 255
    ef = np.where(party, 1, 0) | np.where((~party) & (sd < 14), 2, 0)
    # party wall fully hidden when neighbour is at least as tall
    ef = ef | np.where(nb_h[e] >= h - 0.5, 4, 0)
    flags = BF_HERO if b['hero'] else 0
    rec = b['rec'] or {}
    use, cls = rec.get('use', ''), rec.get('cls', '')
    if front != 255 and st not in (HOUSE, PRESIDIO, GARAGE, SHED, IND) and (use in ('COMR', 'COMM', 'COMH') or cls.startswith('F') and cls != 'F' or cls in ('C', 'M', 'T') or shop_n[bi] >= (2 if use in ('SRES', 'MRES') else 1) or st in (CHINA, GLASS)):
        if not (st == VIC and shop_n[bi] < 2 and not use.startswith('COM')):
            flags |= BF_SHOP
    rs = b['t'].get('roof:shape')
    area = b['g'].area
    if n == 4 and h < 20 and area < 900:
        pitched = rs in ('gabled', 'hipped', 'pyramidal') or (rs is None and (
            st in (PRESIDIO, HOUSE) or (st == MEDIT and r % 3 == 0) or (st == VIC and r % 4 == 0) or (st == STUCCO and r % 5 == 0) or (st == CIVIC)))
        if pitched and min(L) > 4:
            flags |= BF_PITCH | (BF_HIP if (st in (PRESIDIO, HOUSE, MEDIT) and r % 2) or rs == 'hipped' else 0)
    if h > 70 and area > 500:
        flags |= BF_CROWN
    q = np.round((v - [ox, oz]) * 10).astype(np.int32)
    dq = np.diff(q, axis=0, prepend=[[0, 0]])
    cols['vx'].append(dq[:, 0]); cols['vz'].append(dq[:, 1]); cols['ef'].append(ef)
    cols['tri'].append(tri); cols['ntri'].append(len(tri) // 3)
    cols['nv'].append(n); cols['base'].append(round(base * 10)); cols['drop'].append(min(255, round((base - lo) * 10)))
    cols['h'].append(round(h * 10)); cols['minh'].append(round(b['minh'] * 10))
    cols['style'].append(st); cols['color'].append((r >> 8) % PAL[st]); cols['flags'].append(flags)
    cols['front'].append(front); cols['seed'].append((r >> 16) & 255)
    b['base'] = base
blds_kept = [blds[i] for i in order if not blds[i].get('skip')]
cat = lambda k, dt: np.concatenate(cols[k]).astype(dt)
col = lambda k, dt: np.array(cols[k], dt)
write_gz('buildings.bin', pack({
    'tstart': np.cumsum(tstart).astype(np.uint32), 'nv': col('nv', np.uint8), 'ntri': col('ntri', np.uint8),
    'base': col('base', np.int16), 'drop': col('drop', np.uint8), 'h': col('h', np.uint16), 'minh': col('minh', np.uint16),
    'style': col('style', np.uint8), 'color': col('color', np.uint8), 'flags': col('flags', np.uint8), 'front': col('front', np.uint8),
    'seed': col('seed', np.uint8), 'vx': cat('vx', np.int16), 'vz': cat('vz', np.int16), 'ef': cat('ef', np.uint8), 'tri': cat('tri', np.uint8)}))
log('styles', collections.Counter(cols['style']).most_common())

# ------------------------------------------------------------------ encode roads (split at junctions and into <=200 m pieces)
pieces = []
for r in roads:
    c = r['c']
    br = bool(r['f'] & F_BRIDGE)
    if r['kind'] in (0, 1, 2, 6) and not br:
        cuts = [0] + [i for i in range(1, len(c) - 1) if deg[r['refs'][i]] > 2] + [len(c) - 1]
    else:
        cuts = [0, len(c) - 1]
    for a, b in zip(cuts[:-1], cuts[1:]):
        seg = c[a:b + 1]
        if br:
            ys = r['y'][a:b + 1]
        else:
            seg = np.array(LineString(seg).simplify(0.25 if r['f'] & F_LOMBARD else 0.5).coords)
            ys = None
        seglen = np.r_[0, np.cumsum(np.hypot(*np.diff(seg, axis=0).T))]
        if seglen[-1] < 1.5:
            continue
        j0 = (not br) and r['kind'] in (0, 1, 2, 6) and deg[r['refs'][a]] > 2
        j1 = (not br) and r['kind'] in (0, 1, 2, 6) and deg[r['refs'][b]] > 2
        k = max(1, int(math.ceil(seglen[-1] / 240)))
        bounds = np.linspace(0, seglen[-1], k + 1)
        for s in range(k):
            s0, s1 = bounds[s], bounds[s + 1]
            ss = np.r_[s0, seglen[(seglen > s0 + 0.5) & (seglen < s1 - 0.5)], s1]
            p = np.stack([np.interp(ss, seglen, seg[:, 0]), np.interp(ss, seglen, seg[:, 1])], 1)
            m = p[len(p) // 2]
            if not inside(*m):
                continue
            pieces.append((tile_of(*m), r, p, None if ys is None else np.interp(ss, seglen, ys),
                           (1 if j0 and s == 0 else 0) | (2 if j1 and s == k - 1 else 0)))
pieces.sort(key=lambda q: (q[0], q[1]['kind']))
rc = collections.defaultdict(list)
rstart = np.zeros(NT * NT + 1, np.uint32)
for t, r, p, ys, j in pieces:
    rstart[t + 1] += 1
    ox, oz = tile_origin(t)
    q = np.round((p - [ox, oz]) * 10).astype(np.int32)
    dq = np.diff(q, axis=0, prepend=[[0, 0]])
    rc['x'].append(dq[:, 0]); rc['z'].append(dq[:, 1])
    if ys is not None:
        rc['y'].append(np.round(ys * 10))
    rc['n'].append(len(p)); rc['kind'].append(r['kind']); rc['w'].append(min(255, round(r['w'] * 5)))
    rc['f'].append(r['f']); rc['lanes'].append(r['lanes'] | (j << 4))
write_gz('roads.bin', pack({
    'tstart': np.cumsum(rstart).astype(np.uint32), 'n': np.array(rc['n'], np.uint16), 'kind': np.array(rc['kind'], np.uint8),
    'w': np.array(rc['w'], np.uint8), 'f': np.array(rc['f'], np.uint8), 'lanes': np.array(rc['lanes'], np.uint8),
    'x': np.concatenate(rc['x']).astype(np.int16), 'z': np.concatenate(rc['z']).astype(np.int16), 'y': np.concatenate(rc['y']).astype(np.int16)}))
log('road pieces', len(pieces))

# ------------------------------------------------------------------ decks: piers and lakes
def encode_polys(items):
    out = []
    for g, hgt, kind in items:
        for p in polys(g.simplify(0.4)):
            if p.area < 10:
                continue
            p = shapely.geometry.polygon.orient(p, 1.0)
            rings_ = [np.array(p.exterior.coords)[:-1]] + [np.array(i.coords)[:-1] for i in p.interiors]
            v = np.concatenate(rings_)
            ends = np.cumsum([len(r_) for r_ in rings_]).astype(np.uint32)
            tri = earcut.triangulate_float64(v, ends)
            if len(tri):
                out.append(dict(k=kind, y=round(hgt, 2), v=np.round(v, 1).ravel().tolist(), r=ends.tolist(), t=tri.tolist()))
    return out


decks = encode_polys([(p, h, 0 if p.area > 1500 else 1) for p, h in zip(piers, pier_h)])
lakes = []
for g in LU.get('lake', []) + LU.get('pool', []):
    g = g.buffer(0).intersection(land)
    for p in polys(g):
        if p.area < 60 or not inside(p.centroid.x, p.centroid.y):
            continue
        pts = np.array(p.exterior.coords)
        lvl = float(np.percentile(H(pts[:, 0], pts[:, 1]), 30)) + 0.15
        lakes.append((p, max(lvl, 0.3), 2))
# carve lake beds
for p, lvl, _ in lakes:
    if p.area > 800:
        x0, z0, x1, z1 = p.bounds
        i0, i1 = max(0, int((x0 - MIN_X) / STEP)), min(NG, int((x1 - MIN_X) / STEP) + 2)
        j0, j1 = max(0, int((z0 - MIN_Z) / STEP)), min(NG, int((z1 - MIN_Z) / STEP) + 2)
        if i1 <= i0 or j1 <= j0:
            continue
        X, Z = np.meshgrid(MIN_X + np.arange(i0, i1) * STEP, MIN_Z + np.arange(j0, j1) * STEP)
        m = shapely.contains_xy(p.buffer(-3), X, Z)
        sub = dem[j0:j1, i0:i1]
        sub[m] = np.minimum(sub[m], lvl - 2.0)
        sub[m] = np.maximum(sub[m], 0.1)
decks += encode_polys(lakes)
write_gz('decks.json.gz', json.dumps(decks, separators=(',', ':')).encode())

# ------------------------------------------------------------------ cover raster
log('cover')
C_WATER, C_URBAN, C_GRASS, C_FOREST, C_DRY, C_SAND, C_ROCK, C_ASPHALT, C_PLAZA, C_DIRT, C_PITCH, C_YARD, C_ROAD, C_BLD, C_WET, C_FLOWER = range(16)
land_c = raster([land])
bmask = raster([b['g'] for b in blds_kept])
dens = ndi.uniform_filter(bmask[::4, ::4].astype(np.float32), 9)
dens = np.kron(dens, np.ones((4, 4), np.float32))
up = lambda a: ndi.zoom(a[:-1, :-1], 2, order=1)
slope_c = up(slope)
hc = up(dem)
cov = np.full((NC, NC), C_DRY, np.uint8)
cov[dens > 0.12] = C_YARD
cov[dens > 0.42] = C_URBAN
im = Image.fromarray(cov)
dr = mkdraw(im)
for k, val in [('residential', C_YARD), ('commercial', C_URBAN), ('industrial', C_URBAN), ('school', C_URBAN), ('dirt', C_DIRT),
               ('meadow', C_DRY), ('scrub', C_DRY), ('park', C_GRASS), ('wetland', C_WET), ('grass', C_GRASS), ('garden', C_GRASS),
               ('forest', C_FOREST), ('sand', C_SAND), ('rock', C_ROCK), ('plaza', C_PLAZA), ('parking', C_ASPHALT),
               ('pitch', C_PITCH), ('court', C_ASPHALT), ('track', C_DIRT), ('play', C_DIRT), ('flowers', C_FLOWER)]:
    gs = LU.get(k, [])
    if k == 'park':  # big wild parks (headlands, Twin Peaks) read as dry coastal grass
        wild = [g for g in gs if g.area > 1.5e6 and g.centroid.y < -3500]
        gs = [g for g in gs if not (g.area > 1.5e6 and g.centroid.y < -3500)]
        draw(dr, wild, C_DRY)
    if k == 'residential':
        continue
    draw(dr, gs, val)
# Embarcadero plaza is paved
draw(dr, [g for _, t, g in AREAS if t.get('name') in ('Embarcadero Plaza', 'Harry Bridges Plaza', 'Union Square', 'Justin Herman Plaza')], C_PLAZA)
cov = np.array(im)
# steep natural ground -> drier / rock
nat = (cov == C_GRASS) | (cov == C_DRY)
cov[(cov == C_GRASS) & (slope_c > 0.38)] = C_DRY
cov[nat & (slope_c > 0.75)] = C_ROCK
can = ndi.uniform_filter(canopy, 3)
cov[((cov == C_GRASS) | (cov == C_DRY) | (cov == C_YARD) & (dens < 0.2)) & (can > 7)] = C_FOREST
# Lombard planters
if LOMBARD is not None:
    lm = raster([LineString(LOMBARD).buffer(9)])
    cov[lm] = C_FLOWER
cov[~land_c] = C_WATER
im = Image.fromarray(cov)
dr = mkdraw(im)
draw(dr, [p for p, _, _ in lakes], C_WATER)
for r in roads:
    if r['kind'] in (0, 1, 2, 6) and not r['f'] & F_BRIDGE:
        draw(dr, [r['c']], C_ROAD, width=r['w'])
    elif r['kind'] == 3 and not r['f'] & F_BRIDGE and r['w'] >= 3:
        draw(dr, [r['c']], C_DIRT if r['f'] & F_DIRT else C_PLAZA, width=r['w'])
draw(dr, [b['g'] for b in blds_kept], C_BLD)
cov = np.array(im)

# ------------------------------------------------------------------ trees
log('trees')
T_BROAD, T_PLANE, T_PINE, T_CYPRESS, T_EUC, T_PALM, T_SMALL, T_BUSH = range(8)


def species(s):
    s = s.lower()
    if re.search('palm|phoenix|washingtonia|trachycarpus|syagrus|cordyline', s): return T_PALM
    if re.search('eucalyptus|corymbia', s): return T_EUC
    if re.search('cupressus|hesperocyparis|sequoia|juniperus', s): return T_CYPRESS
    if re.search('pinus|cedrus|pine|araucaria', s): return T_PINE
    if re.search('platanus|ficus|ulmus|london plane|metrosideros|magnolia|quercus', s): return T_PLANE
    if re.search('prunus|tristania|lophostemon|arbutus|pittosporum|olea|cercis|lagerstroemia|pyrus', s): return T_SMALL
    return T_BROAD


tr = pk('datasf_trees.pkl')
tx, tz = to_world(tr['lat'], tr['lon'])
spc = {s: species(s) for s in set(tr['sp'])}
trees = []
for x, z, dbh, s in zip(tx, tz, tr['dbh'], tr['sp']):
    k = spc[s]
    d_in = dbh if dbh > 0 else 8
    hgt = np.clip(3.5 + 1.25 * math.sqrt(d_in) * 1.6, 4, 22)
    if k == T_PALM: hgt = np.clip(6 + d_in * 0.45, 7, 18)
    if k == T_SMALL: hgt *= 0.75
    trees.append((x, z, k, hgt))
have = cKDTree(np.array([(t[0], t[1]) for t in trees]))
for x, z, t in POIS:
    if t.get('natural') == 'tree' and have.query((x, z))[0] > 4:
        trees.append((x, z, species(t.get('species', '') + t.get('genus', '') + t.get('taxon', '')), num(t.get('height'), 9)))
for _, t, c, _ in LINES:
    if t.get('natural') == 'tree_row':
        ls = LineString(c)
        for s in np.arange(0, ls.length, 9):
            p = ls.interpolate(s)
            if have.query((p.x, p.y))[0] > 5:
                trees.append((p.x, p.y, species(t.get('species', '') + t.get('genus', '')), 10))
n_inv = len(trees)
# canopy-derived trees on a jittered grid
have = cKDTree(np.array([(t[0], t[1]) for t in trees]))
G = 9.0
gx_, gz_ = np.meshgrid(np.arange(MIN_X, MAX_X, G), np.arange(MIN_Z, MAX_Z, G))
px = (gx_ + rng.uniform(0, G, gx_.shape)).ravel(); pz = (gz_ + rng.uniform(0, G, gx_.shape)).ravel()
ci = np.clip(((px - MIN_X) / CS).astype(int), 0, NC - 1); cj = np.clip(((pz - MIN_Z) / CS).astype(int), 0, NC - 1)
ch = canopy[cj, ci]; cc = cov[cj, ci]
keep = (ch >= 4) & np.isin(cc, [C_GRASS, C_FOREST, C_DRY, C_YARD, C_URBAN, C_DIRT, C_WET])
u = rng.uniform(size=len(px))
keep &= np.where(np.isin(cc, [C_YARD, C_URBAN]), u < 0.45, u < 0.8)
px, pz, ch, cc = px[keep], pz[keep], ch[keep], cc[keep]
far_ = have.query(np.stack([px, pz], 1))[0] > 7
px, pz, ch, cc = px[far_], pz[far_], ch[far_], cc[far_]
grove = ndi.gaussian_filter(rng.normal(size=(NC // 16, NC // 16)), 2)
grove = (grove - grove.mean()) / grove.std()
for x, z, h_, c_ in zip(px, pz, ch, cc):
    gv = grove[min(int((z - MIN_Z) / 64), grove.shape[0] - 1), min(int((x - MIN_X) / 64), grove.shape[1] - 1)] + rng.normal() * 0.6
    if c_ in (C_YARD, C_URBAN):
        k = [T_BROAD, T_SMALL, T_PLANE, T_PINE][rng.integers(4)]
    elif gv > 0.7 or h_ > 24:
        k = T_EUC
    elif gv < -0.6:
        k = T_CYPRESS
    elif gv < 0.1:
        k = T_PINE
    else:
        k = T_BROAD
    trees.append((x, z, k, float(np.clip(h_ * 1.25 + 3, 5, 38))))
log('trees inventory', n_inv, 'canopy', len(trees) - n_inv)
# Lombard hedges
if LOMBARD is not None:
    ls = LineString(LOMBARD)
    bed = ls.buffer(8).difference(ls.buffer(4.2))
    x0, z0, x1, z1 = bed.bounds
    for x in np.arange(x0, x1, 1.8):
        for z in np.arange(z0, z1, 1.8):
            jx, jz = x + rng.uniform(-.6, .6), z + rng.uniform(-.6, .6)
            if bed.contains(Point(jx, jz)):
                trees.append((jx, jz, T_BUSH, rng.uniform(0.9, 1.8)))
T = np.array(trees)
T = T[(T[:, 0] > MIN_X) & (T[:, 0] < MAX_X) & (T[:, 1] > MIN_Z) & (T[:, 1] < MAX_Z)]
ci = ((T[:, 0] - MIN_X) / CS).astype(int); cj = ((T[:, 1] - MIN_Z) / CS).astype(int)
okm = (cov[cj, ci] != C_WATER) & (cov[cj, ci] != C_BLD)
for l in EXCL:
    if l['id'] in ('oraclePark', 'cityHall', 'salesforce', 'transamerica', 'ferryBuilding', 'conservatory', 'ghirardelli'):
        okm &= np.hypot(T[:, 0] - l['x'], T[:, 1] - l['z']) > l['radius'] * 0.8
T = T[okm]
tid = ((T[:, 1] - MIN_Z) // TILE).astype(int) * NT + ((T[:, 0] - MIN_X) // TILE).astype(int)
o = np.argsort(tid, kind='stable'); T, tid = T[o], tid[o]
tst = np.r_[0, np.cumsum(np.bincount(tid, minlength=NT * NT))].astype(np.uint32)
lx = ((T[:, 0] - MIN_X) % TILE * 4).astype(np.uint16); lz = ((T[:, 1] - MIN_Z) % TILE * 4).astype(np.uint16)
write_gz('trees.bin', pack({'tstart': tst, 'x': lx, 'z': lz, 'k': T[:, 2].astype(np.uint8), 'h': np.clip(T[:, 3] * 5, 1, 255).astype(np.uint8)}))
log('trees total', len(T))

# ------------------------------------------------------------------ write terrain + cover
q = np.round(dem * 20).astype(np.int32)
dq = np.diff(q, axis=1, prepend=0).astype(np.int16)
far = np.maximum(demf['far'], -60)
fq = np.round(far).astype(np.int16)
write_gz('terrain.bin', pack({'h': dq, 'far': np.diff(fq, axis=1, prepend=0).astype(np.int16)},
                             dict(n=NG, step=STEP, scale=0.05, farN=far.shape[0], farStep=int(demf['far_step']), farMinX=FAR_MIN_X, farMinZ=FAR_MIN_Z)))
write_gz('cover.bin', pack({'c': cov}, dict(n=NC, step=CS)))

# shore distance field for water shading (16 m)
wm = (cov[::4, ::4] == C_WATER)
sd = ndi.distance_transform_edt(wm) * 16
shore = np.clip(sd / 4, 0, 255).astype(np.uint8)
Image.fromarray(shore).save(os.path.join(OUT, 'shore.png'), optimize=True)

# ------------------------------------------------------------------ map
MC = np.array([(38, 62, 84), (92, 94, 98), (74, 104, 66), (52, 80, 54), (128, 120, 86), (176, 164, 132), (110, 104, 98), (70, 72, 76),
               (130, 126, 118), (120, 100, 80), (84, 124, 70), (96, 100, 90), (150, 150, 150), (118, 116, 114), (70, 96, 90), (130, 90, 110)], np.float32)
M = 2048
idx = (np.arange(M) * NC / M).astype(int)
img = MC[cov[idx][:, idx]]
gy, gx = np.gradient(ndi.zoom(dem, M / NG, order=1)[:M, :M])
shade = np.clip(1 + (gx + gy) * 0.12, 0.6, 1.4)[..., None]
img = np.where((cov[idx][:, idx] == C_WATER)[..., None], img, img * shade)
mim = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8))
md = mkdraw(mim)
sc = M / SIZE
for kinds_, colr, wd in [((2,), (170, 170, 168), 1), ((1,), (225, 215, 190), 2), ((0,), (240, 190, 110), 3)]:
    for r in roads:
        if r['kind'] in kinds_:
            md.line([((x - MIN_X) * sc, (z - MIN_Z) * sc) for x, z in r['c']], fill=colr, width=wd)
draw(md, piers, (120, 120, 120), step=1 / sc)
mim.save(os.path.join(OUT, 'map.webp'), quality=80)

# ------------------------------------------------------------------ manifest
def W(lat, lon):
    x, z = to_world(lat, lon)
    return float(x), float(z)

sx, sz = W(37.79485, -122.39425)  # Harry Bridges Plaza, in front of the Ferry Building
start = [round(sx, 1), round(surface_h(sx, sz), 2), round(sz, 1)]
ox_, oz_ = W(37.7990, -122.3968)
pois_out = [('lombard', 'Lombard Street', 37.80214, -122.41874, 80), ('unionSquare', 'Union Square', 37.78799, -122.40752, 90),
            ('twinPeaks', 'Twin Peaks', 37.7544, -122.4477, 200), ('doloresPark', 'Dolores Park', 37.7596, -122.4269, 180),
            ('pier39', 'Pier 39', 37.8087, -122.4098, 150), ('chaseCenter', 'Chase Center', 37.7680, -122.3877, 120),
            ('oceanBeach', 'Ocean Beach', 37.7594, -122.5107, 400), ('landsEnd', "Lands End", 37.7840, -122.5060, 300),
            ('crissyField', 'Crissy Field', 37.8040, -122.4650, 400), ('alamoSquare', 'Alamo Square', 37.7764, -122.4346, 120),
            ('graceCathedral', 'Grace Cathedral', 37.7919, -122.4130, 60), ('embarcaderoPlaza', 'Embarcadero Plaza', 37.7950, -122.3948, 80)]
manifest = dict(
    version=1, origin=[LAT0, LON0], mPerDeg=[M_LAT, M_LON], bounds=[MIN_X, MIN_Z, MAX_X, MAX_Z], tile=TILE, nt=NT,
    start=start, origin_site=[round(ox_, 1), round(max(surface_h(ox_, oz_), 0), 2), round(oz_, 1)],
    districts=[dict(id=d[0], name=d[1], x=round(float(DX[i, 0]), 1), z=round(float(DX[i, 1]), 1), r=d[4], min=d[5], max=d[6], style=d[7]) for i, d in enumerate(DISTRICTS)],
    places=[dict(id=i, name=n, x=round(W(a, b)[0], 1), z=round(W(a, b)[1], 1), r=r) for i, n, a, b, r in pois_out],
    exclusions=[dict(id=l['id'], x=round(l['x'], 1), z=round(l['z'], 1), r=l['radius']) for l in EXCL],
    counts=dict(buildings=len(blds_kept), roads=len(pieces), trees=len(T), piers=len(piers), lakes=len(lakes)),
    sources=json.load(open(cache('sources.json'))))
json.dump(manifest, open(os.path.join(OUT, 'manifest.json'), 'w'), indent=1)
log('done')
