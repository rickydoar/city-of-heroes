#!/usr/bin/env python3
"""Fetch every raw dataset into tools/world/cache and normalise it.

Each source tries its canonical host first and falls back to a public mirror
when that host is unreachable (restricted build networks). What was actually
used is recorded in cache/sources.json and copied into the baked manifest.
"""
import os, sys, json, gzip, math, subprocess, tarfile, io, pickle, re, time
from concurrent.futures import ThreadPoolExecutor
import numpy as np
import requests
from PIL import Image
from common import *

S = requests.Session()
S.headers['User-Agent'] = 'sf-world-pipeline/1.0 (offline game data bake)'
S.mount('https://', requests.adapters.HTTPAdapter(pool_maxsize=32))
SRC_FILE = cache('sources.json')
SOURCES = json.load(open(SRC_FILE)) if os.path.exists(SRC_FILE) else {}

GH = 'https://raw.githubusercontent.com'
EO = f'{GH}/duolahypercho/earthonline/c8c1f53a5e8e6f1e91e2cdf27ad36363ac568c6c/public/data/sf'
EO_FRAME = (37.778, -122.4194, 110574.0, 87986.24747640654)
DOORSTEP = 'https://github.com/aarondcarr/doorstep/releases/download/data-2026-11-18.0-elev/doorstep-raw-2026-11-18.0-elev.tar.gz'


def used(key, name, via, license, url):
    SOURCES[key] = dict(name=name, via=via, license=license, url=url)
    json.dump(SOURCES, open(SRC_FILE, 'w'), indent=1)


def reachable(url):
    try:
        return S.get(url, timeout=8, stream=True).status_code < 500
    except Exception:
        return False


def dl(url, name, tries=4):
    path = cache(name)
    if os.path.exists(path) and os.path.getsize(path) > 0:
        return path
    for i in range(tries):
        try:
            with S.get(url, timeout=120, stream=True) as r:
                r.raise_for_status()
                with open(path + '.part', 'wb') as f:
                    for c in r.iter_content(1 << 20):
                        f.write(c)
            os.replace(path + '.part', path)
            return path
        except Exception as e:
            if i == tries - 1:
                raise
            time.sleep(2 * (i + 1))


def eo_geo(x, z):
    lat0, lon0, ml, mo = EO_FRAME
    return lat0 - np.asarray(z) / ml, lon0 + np.asarray(x) / mo


def doorstep(name):
    p = cache('data', 'raw', name)
    if not os.path.exists(p):
        with tarfile.open(dl(DOORSTEP, 'doorstep.tgz')) as t:
            t.extractall(CACHE, filter='data')
    return p


# ---------------------------------------------------------------- OSM
def fetch_osm():
    out = cache('osm.ndjson')
    s, w, n, e = bbox(0.02)
    geofabrik = 'https://download.geofabrik.de/north-america/us/california/norcal-latest.osm.pbf'
    if not os.path.exists(out):
        if reachable('https://download.geofabrik.de/'):
            import osmium
            pbf = dl(geofabrik, 'norcal.osm.pbf')
            osm_pbf_to_ndjson(pbf, out, (s, w, n, e))
            via = geofabrik
        else:
            exe = cache('osmplanet')
            subprocess.check_call(['go', 'build', '-o', exe, '.'], cwd=os.path.join(HERE, 'osmplanet'))
            subprocess.check_call([exe, '-out', out + '.part', '-bbox', f'{s},{w},{n},{e}', '-workers', '24'])
            os.replace(out + '.part', out)
            via = 'https://s3.amazonaws.com/osm-pds/planet-latest.osm.pbf'
        open(cache('osm.via'), 'w').write(via)
    via = open(cache('osm.via')).read() if os.path.exists(cache('osm.via')) else 'https://s3.amazonaws.com/osm-pds/planet-latest.osm.pbf'
    used('osm', 'OpenStreetMap', via, 'ODbL 1.0, (c) OpenStreetMap contributors', 'https://www.openstreetmap.org/copyright')


def osm_pbf_to_ndjson(pbf, out, bb):
    import osmium
    s, w, n, e = bb
    keep_n, keep_w = set(), set()
    with open(out + '.part', 'w') as f:
        fp = osmium.FileProcessor(pbf).with_locations().with_filter(osmium.filter.EmptyTagFilter())
        for o in fp:
            tags = {t.k: t.v for t in o.tags}
            if o.is_node():
                la, lo = o.location.lat, o.location.lon
                if s <= la <= n and w <= lo <= e and tags.get('natural') in ('tree', 'peak') or (s <= la <= n and w <= lo <= e and 'name' in tags):
                    keep_n.add(o.id)
                    f.write(json.dumps(dict(t='n', id=o.id, lat=la, lon=lo, tags=tags)) + '\n')
            elif o.is_way():
                pts = [(nd.ref, nd.lat, nd.lon) for nd in o.nodes if nd.location.valid()]
                if not any(s <= la <= n and w <= lo <= e for _, la, lo in pts):
                    continue
                for r, la, lo in pts:
                    if r not in keep_n:
                        keep_n.add(r)
                        f.write(json.dumps(dict(t='n', id=r, lat=la, lon=lo)) + '\n')
                keep_w.add(o.id)
                f.write(json.dumps(dict(t='w', id=o.id, refs=[p[0] for p in pts], tags=tags)) + '\n')
            elif o.is_relation() and tags.get('type') in ('multipolygon', 'building', 'site', 'boundary'):
                if tags.get('boundary') == 'administrative':
                    continue
                mem = [[m.type, m.ref, m.role] for m in o.members]
                if any(m[0] == 'w' and m[1] in keep_w for m in mem):
                    f.write(json.dumps(dict(t='r', id=o.id, tags=tags, mem=mem)) + '\n')
    os.replace(out + '.part', out)


# ---------------------------------------------------------------- DataSF
def soda(dataset, select, where=None, order=':id'):
    rows, off = [], 0
    while True:
        p = {'$select': select, '$limit': 50000, '$offset': off, '$order': order}
        if where:
            p['$where'] = where
        r = S.get(f'https://data.sfgov.org/resource/{dataset}.json', params=p, timeout=300)
        r.raise_for_status()
        page = r.json()
        rows += page
        off += 50000
        if len(page) < 50000:
            return rows


def num(v, d=None):
    try:
        return float(v)
    except (TypeError, ValueError):
        return d


def fetch_datasf_buildings():
    """-> list of dict(osm, ring[(lon,lat)], h, hmax, sd, year, use, cls, storeys, units)"""
    out = cache('datasf_buildings.pkl')
    if os.path.exists(out):
        return
    recs = []
    if reachable('https://data.sfgov.org/api/views/ynuv-fyni.json'):
        log('DataSF footprints (direct)')
        roll = {r['parcel_number']: r for r in soda('wv5m-vpq2', 'parcel_number,use_code,property_class_code,number_of_stories,number_of_units,year_property_built', "closed_roll_year='2025'", 'parcel_number') if 'parcel_number' in r}
        for r in soda('ynuv-fyni', 'sf16_bldgid,mblr,gnd_min_m,hgt_median_m,peak_1st_m,hgt_stdcm,shape', order='sf16_bldgid'):
            g = r.get('shape')
            if not g:
                continue
            polys = g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]
            ring = max((p[0] for p in polys), key=len)
            a = roll.get((r.get('mblr') or '')[2:], {})
            pk, gm = num(r.get('peak_1st_m')), num(r.get('gnd_min_m'))
            recs.append(dict(osm=None, ring=np.array(ring)[:, :2], h=num(r.get('hgt_median_m'), 0),
                             hmax=(pk - gm) if pk is not None and gm is not None else 0, sd=num(r.get('hgt_stdcm'), 0) / 100,
                             year=int(num(a.get('year_property_built'), 0)), use=a.get('use_code') or '', cls=a.get('property_class_code') or '',
                             storeys=num(a.get('number_of_stories'), 0), units=num(a.get('number_of_units'), 0)))
        via = 'https://data.sfgov.org/resource/ynuv-fyni.json'
    else:
        log('DataSF footprints (mirror)')
        load = lambda f: json.load(gzip.open(dl(f'{EO}/{f}', 'eo/' + f)))
        rec = load('sf-building-record.json.gz')['records']
        pack_ = {b['id']: b for b in load('sf-footprints.json.gz')['detailBuildings']}
        for k, r in rec.items():
            l, a = r.get('lidar') or {}, r.get('assessor') or {}
            if l.get('conf') in ('weak', 'none') and not a:
                continue
            d = dict(osm=None, ring=None, h=l.get('medianM') or 0, hmax=0 if l.get('overhead') else (l.get('maxM') or 0),
                     sd=l.get('sdM') or 0, year=a.get('yearBuilt') or 0, use=a.get('useCode') or '', cls=a.get('class') or '',
                     storeys=a.get('storeys') or 0, units=a.get('units') or 0)
            if l.get('conf') in ('weak', 'none'):
                d['h'] = d['hmax'] = 0
            if k in pack_:
                p = np.array(pack_[k]['points']).reshape(-1, 2)
                la, lo = eo_geo(p[:, 0], p[:, 1])
                d['ring'] = np.stack([lo, la], 1)
            elif k.isdigit():
                d['osm'] = int(k)
            else:
                continue
            recs.append(d)
        via = EO + '/sf-building-record.json.gz'
    pickle.dump(recs, open(out, 'wb'))
    used('datasf_buildings', 'DataSF Building Footprints (ynuv-fyni, LiDAR heights) and Assessor Roll (wv5m-vpq2)', via, 'PDDL 1.0', 'https://data.sfgov.org/d/ynuv-fyni')


def fetch_datasf_trees():
    out = cache('datasf_trees.pkl')
    if os.path.exists(out):
        return
    if reachable('https://data.sfgov.org/api/views/tkzw-k3nq.json'):
        rows = [r for r in soda('tkzw-k3nq', 'species,mapdbh,latitude,longitude', order='treeid') if r.get('latitude')]
        rows = [r for r in rows if not re.search(r'(?i)potential|stump|landscap|shrub|permit', r.get('species') or '')]
        lat = np.array([float(r['latitude']) for r in rows]); lon = np.array([float(r['longitude']) for r in rows])
        dbh = np.array([num(r.get('mapdbh'), 0) for r in rows]); sp = [r.get('species') or '' for r in rows]
        via = 'https://data.sfgov.org/resource/tkzw-k3nq.json'
    else:
        t = json.load(gzip.open(dl(f'{EO}/sf-tree-sizes.json.gz', 'eo/sf-tree-sizes.json.gz')))
        lat, lon = eo_geo(np.array(t['x']) / 10, np.array(t['z']) / 10)
        dbh = np.maximum(np.array(t['dbh']) / 10, 0)
        sp = [t['species'][i] for i in t['sp']]
        via = EO + '/sf-tree-sizes.json.gz'
    pickle.dump(dict(lat=lat, lon=lon, dbh=dbh, sp=sp), open(out, 'wb'))
    used('datasf_trees', 'DataSF Street Tree Inventory (tkzw-k3nq)', via, 'PDDL 1.0', 'https://data.sfgov.org/d/tkzw-k3nq')


def fetch_neighborhoods():
    out = cache('neighborhoods.geojson')
    if os.path.exists(out):
        return
    if reachable('https://data.sfgov.org/api/views/j2bu-swwd.json'):
        dl('https://data.sfgov.org/api/geospatial/j2bu-swwd?method=export&format=GeoJSON', 'neighborhoods.geojson')
        used('neighborhoods', 'DataSF Analysis Neighborhoods (j2bu-swwd)', 'data.sfgov.org', 'PDDL 1.0', 'https://data.sfgov.org/d/j2bu-swwd')
    else:
        u = f'{GH}/codeforgermany/click_that_hood/48ba05ad4c6969e3b3c25735492169227ae411f1/public/data/san-francisco.geojson'
        dl(u, 'neighborhoods.geojson')
        used('neighborhoods', 'San Francisco neighborhood boundaries (SF Find / DataSF, via click_that_hood)', u, 'PDDL 1.0 / MIT', 'https://github.com/codeforgermany/click_that_hood')


# ---------------------------------------------------------------- Overture
def fetch_overture():
    """land_use and places -> normalised pickles."""
    out = cache('overture.pkl')
    if os.path.exists(out):
        return
    import pyarrow.parquet as pq
    s, w, n, e = bbox()
    bucket = 'https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com'
    files = {}
    if reachable(bucket + '/?list-type=2&max-keys=1'):
        import duckdb
        xml = S.get(bucket + '/?list-type=2&prefix=release/&delimiter=/').text
        rel = sorted(re.findall(r'<Prefix>release/([^<]+)/</Prefix>', xml))[-1]
        con = duckdb.connect()
        con.execute("INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';")
        for theme, typ, cols in [('base', 'land_use', 'geometry,subtype,class'), ('places', 'place', 'geometry,confidence,basic_category,bbox')]:
            files[typ] = cache(f'overture_{typ}.parquet')
            con.execute(f"COPY (SELECT {cols} FROM read_parquet('s3://overturemaps-us-west-2/release/{rel}/theme={theme}/type={typ}/*', hive_partitioning=1) "
                        f"WHERE bbox.xmin>{w} AND bbox.xmax<{e} AND bbox.ymin>{s} AND bbox.ymax<{n}) TO '{files[typ]}'")
        via = f's3://overturemaps-us-west-2/release/{rel}'
    else:
        files = {t: doorstep(f'{t}.parquet') for t in ('land_use', 'place')}
        via = DOORSTEP + ' (release ' + open(doorstep('release.txt')).read().strip() + ')'
    lu = pq.read_table(files['land_use'], columns=['geometry', 'subtype', 'class']).to_pylist()
    pl = pq.read_table(files['place'], columns=['confidence', 'basic_category', 'bbox']).to_pylist()
    places = [(p['bbox']['ymin'], p['bbox']['xmin'], p['basic_category'] or '') for p in pl if (p['confidence'] or 0) > 0.5]
    pickle.dump(dict(land_use=[(r['geometry'], r['subtype'], r['class']) for r in lu], places=places), open(out, 'wb'))
    used('overture', 'Overture Maps (land use, places)', via, 'ODbL 1.0 (base) / CDLA Permissive 2.0 (places)', 'https://docs.overturemaps.org/attribution/')


# ---------------------------------------------------------------- Elevation
def tile_xy(lat, lon, z):
    n = 2 ** z
    return (lon + 180) / 360 * n, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n


def terrarium(bb, z):
    s, w, n, e = bb
    x0, y0 = map(int, tile_xy(n, w, z)); x1, y1 = map(int, tile_xy(s, e, z))
    jobs = [(x, y) for y in range(y0, y1 + 1) for x in range(x0, x1 + 1)]
    with ThreadPoolExecutor(24) as ex:
        paths = list(ex.map(lambda t: dl(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{t[0]}/{t[1]}.png', f'dem/{z}_{t[0]}_{t[1]}.png'), jobs))
    m = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256), np.float32)
    for (x, y), p in zip(jobs, paths):
        a = np.asarray(Image.open(p).convert('RGB'), np.float32)
        m[(y - y0) * 256:(y - y0 + 1) * 256, (x - x0) * 256:(x - x0 + 1) * 256] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    return m, (z, x0, y0)


def sample_terrarium(m, t, lat, lon):
    from scipy.ndimage import map_coordinates
    z, x0, y0 = t
    n = 2 ** z
    px = ((lon + 180) / 360 * n - x0) * 256 - 0.5
    py = ((1 - np.arcsinh(np.tan(np.radians(lat))) / np.pi) / 2 * n - y0) * 256 - 0.5
    return map_coordinates(m, [py, px], order=1, mode='nearest')


def fetch_dem():
    out = cache('dem.npz')
    if os.path.exists(out):
        return
    from scipy.ndimage import map_coordinates, gaussian_filter
    step = 8
    n = SIZE // step + 1
    X, Z = np.meshgrid(MIN_X + np.arange(n) * step, MIN_Z + np.arange(n) * step)
    lat, lon = to_geo(X, Z)
    m, t = terrarium(bbox(0.01), 14)
    base = sample_terrarium(m, t, lat, lon)
    url = 'https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/13/TIFF/current/n38w123/USGS_13_n38w123.tif'
    if reachable(url):
        import rasterio
        from rasterio.windows import from_bounds
        s, w, nn, e = bbox(0.01)
        with rasterio.open(url) as r:
            win = from_bounds(w, s, e, nn, r.transform).round_offsets().round_lengths()
            el = r.read(1, window=win); tr = r.window_transform(win)
        west, north, px = tr.c, tr.f, tr.a
        via = url
    else:
        d = np.load(doorstep('dem-sf.npz'))
        el, west, north, px = d['elevation'].astype(np.float32), float(d['west']), float(d['north']), float(d['pixel'])
        via = DOORSTEP + ' (dem-sf.npz crop of ' + url + ')'
    el = np.where(el < -1000, np.nan, el)
    valid = ~np.isnan(el)
    c, r_ = (lon - west) / px - 0.5, (north - lat) / px - 0.5
    inside = (c > 1) & (r_ > 1) & (c < el.shape[1] - 2) & (r_ < el.shape[0] - 2)
    usgs = map_coordinates(np.nan_to_num(el), [r_, c], order=1, mode='nearest')
    wgt = map_coordinates(valid.astype(np.float32), [r_, c], order=1, mode='constant') * inside
    # 3DEP hydro-flattens water; keep bathymetry from the terrain tiles there.
    wgt = wgt * (usgs > 0.6)
    wgt = gaussian_filter(wgt.astype(np.float32), 2) * (wgt > 0.5)
    dem = base * (1 - wgt) + usgs * wgt
    # far field
    fs = 160
    fx, fz = np.meshgrid(np.arange(FAR_MIN_X, FAR_MAX_X + 1, fs), np.arange(FAR_MIN_Z, FAR_MAX_Z + 1, fs))
    flat, flon = to_geo(fx, fz)
    fm, ft = terrarium((flat.min() - .01, flon.min() - .01, flat.max() + .01, flon.max() + .01), 10)
    far = sample_terrarium(fm, ft, flat, flon)
    np.savez(out, dem=dem.astype(np.float32), far=far.astype(np.float32), step=step, far_step=fs)
    used('usgs', 'USGS 3D Elevation Program 1/3 arc-second DEM', via, 'Public domain', 'https://www.usgs.gov/3d-elevation-program')
    used('terrarium', 'Terrain Tiles on AWS (Mapzen/Tilezen; USGS 3DEP/NED, SRTM, NOAA bathymetry)', 'https://s3.amazonaws.com/elevation-tiles-prod/', 'Open (see attribution)', 'https://github.com/tilezen/joerd/blob/master/docs/attribution.md')


# ---------------------------------------------------------------- Canopy
def quadkey(x, y, z):
    return ''.join(str(((x >> i) & 1) + 2 * ((y >> i) & 1)) for i in range(z - 1, -1, -1))


def fetch_canopy():
    out = cache('canopy.npy')
    if os.path.exists(out):
        return
    import rasterio
    from rasterio.windows import from_bounds
    from rasterio.enums import Resampling
    from pyproj import Transformer
    step = 4
    n = SIZE // step
    X, Z = np.meshgrid(MIN_X + (np.arange(n) + .5) * step, MIN_Z + (np.arange(n) + .5) * step)
    lat, lon = to_geo(X, Z)
    mx, my = Transformer.from_crs(4326, 3857, always_xy=True).transform(lon, lat)
    s, w, nn, e = bbox()
    x0, y0 = map(int, tile_xy(nn, w, 9)); x1, y1 = map(int, tile_xy(s, e, 9))
    res = np.zeros((n, n), np.uint8)
    base = 'https://s3.amazonaws.com/dataforgood-fb-data/forests/v1/alsgedi_global_v6_float/chm/'
    for ty in range(y0, y1 + 1):
        for tx in range(x0, x1 + 1):
            k = quadkey(tx, ty, 9)
            p = dl(base + k + '.tif', f'chm/{k}.tif')
            with rasterio.open(p) as r:
                b = r.bounds
                l, rr, bt, tp = max(b.left, mx.min()), min(b.right, mx.max()), max(b.bottom, my.min()), min(b.top, my.max())
                if l >= rr or bt >= tp:
                    continue
                win = from_bounds(l, bt, rr, tp, r.transform).round_offsets().round_lengths()
                f = 4
                a = r.read(1, window=win, out_shape=(int(win.height // f), int(win.width // f)), resampling=Resampling.average)
                tr = r.window_transform(win)
                ci = ((mx - tr.c) / (tr.a * win.width / a.shape[1])).astype(int)
                ri = ((my - tr.f) / (tr.e * win.height / a.shape[0])).astype(int)
                ok = (ci >= 0) & (ri >= 0) & (ci < a.shape[1]) & (ri < a.shape[0])
                v = a[ri[ok], ci[ok]]
                res[ok] = np.where(v > 100, 0, v)
    np.save(out, res)
    used('canopy', 'Meta & WRI High Resolution Canopy Height Maps', base, 'CC BY 4.0', 'https://registry.opendata.aws/dataforgood-fb-forests/')


# ---------------------------------------------------------------- Textures
TEXTURES = [  # layer order must match src/world/materials.ts
    ('asphalt_02', 'asphalt-and-bitumen'), ('concrete_pavement', 'brick-and-block-2'),
    ('leafy_grass', 'ground-and-terrain-3'), ('aerial_grass_rock', 'stone'),
    ('cliff_side', 'stone'), ('coast_sand_01', 'ground-and-terrain'),
    ('park_dirt', 'ground-and-terrain-4'), ('forest_ground_04', 'ground-and-terrain-2'),
    ('white_stucco', 'concrete-3'), ('red_brick', 'brick-and-block-3'),
    ('concrete_floor_02', 'concrete'), ('white_planks_clean', 'wood-3'),
    ('gravel_concrete', 'concrete-2'), ('clay_roof_tiles_02', 'ceramic'),
    ('rubble', 'concrete-3'), ('white_sandstone_blocks_02', 'brick-and-block-4'),
    ('brick_pavement_02', 'brick-and-block'), ('corrugated_iron', 'metal'),
    ('roof_09', 'ceramic'), ('damaged_concrete_floor', 'concrete-2'),
]


def fetch_textures():
    direct = reachable('https://api.polyhaven.com/files/asphalt_02')
    jobs = []
    for name, grp in TEXTURES:
        for m in ('diff', 'nor_gl'):
            fn = f'{name}_{m}_1k.jpg'
            url = f'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/{name}/{fn}' if direct else f'{GH}/zuujis-cc0/polyhaven-textures-{grp}/HEAD/{name}/1k/{fn}'
            jobs.append((url, 'tex/' + fn))
    ez = 'https://media.githubusercontent.com/media/dgreenheck/ez-tree/dcf309bd86bd521083d9c70f01f2de45fdc7c457/src/app/public/textures/leaves/'
    jobs += [(ez + f'{k}.png', f'tex/leaf_{k}.png') for k in ('oak', 'ash', 'pine', 'aspen')]
    with ThreadPoolExecutor(12) as ex:
        list(ex.map(lambda j: dl(*j), jobs))
    used('textures', 'Poly Haven PBR textures', 'dl.polyhaven.org' if direct else 'github.com/zuujis-cc0 (Poly Haven mirror)', 'CC0 1.0', 'https://polyhaven.com/license')
    used('leaves', 'EZ-Tree leaf textures (Daniel Greenheck)', ez, 'MIT', 'https://github.com/dgreenheck/ez-tree')


def check_google():
    keys = [k for k in ('GOOGLE_MAPS_API_KEY', 'GOOGLE_MAPS_KEY', 'MAPS_API_KEY') if os.environ.get(k)]
    SOURCES['google'] = dict(name='Google Maps Platform', via='not used', license='', url='',
                             note=('A key is present, but Google Maps Platform terms forbid caching or extracting map content into an offline bake, so it is not used.' if keys
                                   else 'No Google Maps API key available; the world is built from open data only.'))
    json.dump(SOURCES, open(SRC_FILE, 'w'), indent=1)
    log(SOURCES['google']['note'])


STEPS = dict(google=check_google, textures=fetch_textures, neighborhoods=fetch_neighborhoods, overture=fetch_overture,
             buildings=fetch_datasf_buildings, trees=fetch_datasf_trees, dem=fetch_dem, canopy=fetch_canopy, osm=fetch_osm)

if __name__ == '__main__':
    for k in (sys.argv[1:] or STEPS):
        log('fetch', k)
        STEPS[k]()
