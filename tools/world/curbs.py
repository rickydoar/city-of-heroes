#!/usr/bin/env python3
"""Refine the baked roads with surveyed downtown curbs and pavement condition.

Rewrites roads.bin in place with measured curb-to-curb widths, a per-piece
wear value and curbs.bin, which holds draped sidewalk and carriageway meshes per 512 m tile.
Inputs live in cache/shared/ (streets.json and street-attributes.json.gz from the shared geodata set)."""
import os, json, gzip, shutil, collections
import numpy as np
import shapely
from shapely.geometry import Polygon, LineString, Point, box
import shapely.geometry
from shapely.strtree import STRtree
from shapely.ops import unary_union
from scipy.spatial import cKDTree
from scipy import ndimage as ndi
import mapbox_earcut as earcut
from PIL import Image
from rasterio import features
from affine import Affine
from common import *
from ground import unpack, buildings

NT = SIZE // TILE
SRC = os.environ.get('WORLD_SHARED_GEO', os.path.join(CACHE, 'shared'))
CELL = 16
START = (1496.0, -464.0)  # Embarcadero promenade at Rincon Park, facing the skyline
ORIGIN = (1560.0, -520.0)  # open water off the promenade
QUAY_Y = 3.2
QUAY = 70  # half width of the waterfront corridor paved around the Embarcadero


def polys(g):
    if g is None or g.is_empty:
        return []
    if g.geom_type == 'Polygon':
        return [g]
    return [p for q in getattr(g, 'geoms', []) for p in polys(q)]


def ring(a):
    return np.asarray(a, float).reshape(-1, 2)


def samples(lines, step=4.0):
    pts, own, dirs = [], [], []
    for i, l in enumerate(lines):
        if len(l) < 2:
            continue
        for a, b in zip(l[:-1], l[1:]):
            d = b - a; L = np.hypot(*d)
            if L < 1e-6:
                continue
            k = max(1, int(L / step))
            for j in range(k):
                pts.append(a + d * (j + .5) / k); own.append(i); dirs.append(d / L)
    return np.array(pts), np.array(own), np.array(dirs)


def pristine(name, fresh):
    """The untouched bake output, so this script can rerun."""
    keep, cur = cache(name.replace('.', '.orig.')), os.path.join(OUT, name)
    if fresh or not os.path.exists(keep):
        shutil.copy(cur, keep)
    shutil.copy(keep, cur)
    return unpack(name)


def load_decks():
    return [k for k in json.loads(gzip.decompress(open(os.path.join(OUT, 'decks.json.gz'), 'rb').read())) if k['k'] != 3]


def deck_polys(decks):
    out = []
    for k in decks:
        if k['k'] == 2:
            continue
        v, e = ring(k['v']), [0] + k['r']
        rs = [v[a:b] for a, b in zip(e[:-1], e[1:])]
        out.append(Polygon(rs[0], rs[1:]).buffer(0))
    return unary_union(out)


def lines_of(g):
    if g.is_empty:
        return []
    if g.geom_type == 'LineString':
        return [g]
    return [l for q in getattr(g, 'geoms', []) for l in lines_of(q)]


def level_quay(zone, solid, fresh):
    """The DEM blurs the seawall into a ramp. Level the waterfront and sink the terrain under its outer edge,
    which a collision deck and a vertical seawall then cover."""
    tm, ts = pristine('terrain.bin', fresh)
    n, st, sc = tm['n'], tm['step'], tm['scale']
    q = np.cumsum(ts['h'].reshape(n, n).astype(np.int32), axis=1)
    x0, z0, x1, z1 = zone.buffer(160).bounds
    i0, i1, j0, j1 = int((x0 - MIN_X) / st), int((x1 - MIN_X) / st), int((z0 - MIN_Z) / st), int((z1 - MIN_Z) / st)
    X, Z = np.meshgrid(MIN_X + np.arange(i0, i1) * st, MIN_Z + np.arange(j0, j1) * st)
    h = q[j0:j1, i0:i1] * sc
    land = shapely.contains_xy(solid, X, Z)
    d_in = ndi.distance_transform_edt(land) * st
    inz = shapely.contains_xy(zone, X, Z)
    wgt = np.clip(1 - ndi.distance_transform_edt(~inz) * st / 40, 0, 1)
    flat = np.where(d_in > 60, h, QUAY_Y + (h - QUAY_Y) * np.clip((d_in - 30) / 30, 0, 1))
    flat = np.where(h > 6, h, flat)
    out = np.where(d_in > 9, flat, np.minimum(h, -3.5))
    h = h + (out - h) * wgt
    q[j0:j1, i0:i1] = np.round(h / sc).astype(np.int32)
    write_gz('terrain.bin', pack({'h': np.diff(q, axis=1, prepend=0).astype(np.int16), 'far': ts['far']}, tm))


def main():
    orig = cache('roads.orig.bin')
    _, r = unpack('roads.bin')
    fresh = 'wear' not in r
    if not fresh:
        shutil.copy(orig, os.path.join(OUT, 'roads.bin')); _, r = unpack('roads.bin')
    else:
        shutil.copy(os.path.join(OUT, 'roads.bin'), orig)
    r = {k: v.copy() for k, v in r.items()}
    vo = np.r_[0, np.cumsum(r['n'].astype(np.int64))]
    N = len(r['n'])
    lines = [None] * N
    for t in range(NT * NT):
        o = np.array([MIN_X + (t % NT) * TILE, MIN_Z + (t // NT) * TILE])
        for i in range(r['tstart'][t], r['tstart'][t + 1]):
            lines[i] = np.cumsum(np.stack([r['x'][vo[i]:vo[i + 1]], r['z'][vo[i]:vo[i + 1]]], 1).astype(np.int64), 0) / 10 + o
    surf = np.array([(r['kind'][i] in (0, 1, 2, 6)) and not r['f'][i] & 1 for i in range(N)])

    def mid(i):
        l = LineString(lines[i]); m = l.interpolate(.5, normalized=True); m2 = l.interpolate(min(1, .5 + 2 / max(l.length, 4)), normalized=True)
        d = np.array([m2.x - m.x, m2.y - m.y]); return l, np.array([m.x, m.y]), d / (np.hypot(*d) + 1e-9)

    # ---- pavement condition: wear 0 (fresh) .. 255 (worn)
    att = json.load(gzip.open(os.path.join(SRC, 'street-attributes.json.gz')))
    pav = [p for p in att['pavement']['rows'] if p[1] is not None and len(p[3]) >= 4]
    P, own, D = samples([ring(p[3]) for p in pav])
    tree = cKDTree(P)
    rng = np.random.default_rng(7)
    wear = (rng.uniform(.3, .75, N) * 255).astype(np.uint8)
    mids = {}
    hit = 0
    for i in np.nonzero(surf)[0]:
        l, m, d = mids[i] = mid(i)
        for k in tree.query_ball_point(m, 9):
            if abs(D[k] @ d) > .85:
                pci = pav[own[k]][1]
                wear[i] = int(np.clip((100 - pci) / 55, .08, 1) * 255); hit += 1
                break
    log('pavement matched', hit)

    # ---- curbs
    S = json.load(open(os.path.join(SRC, 'streets.json')))
    blocks = []
    for b in S['blocks']:
        g = Polygon(ring(b['ring'])).buffer(0)
        for p in polys(g):
            if p.area > 4:
                blocks.append((p, b['kind'], b.get('theta', 0)))
    geo = [b[0] for b in blocks]
    hull = unary_union([g.buffer(18, join_style=2) for g in geo]).buffer(-14, join_style=2)

    # ---- Embarcadero waterfront, which the surveyed blocks leave open
    G = S['roadGraph']; nodes = ring(G['nodes']); emb = G['names'].index('THE EMBARCADERO')
    emb_l = [LineString(np.vstack([nodes[l[0]], ring(l[6]).reshape(-1, 2), nodes[l[1]]])) for l in G['links'] if l[2] == emb and nodes[l[0]][0] > 300]
    emb_u = unary_union(emb_l)
    prom = emb_u.buffer(45)
    land = Polygon(ring(S['land'][0])).buffer(0)
    decks = load_decks()
    piers = deck_polys(decks)
    zone = emb_u.buffer(QUAY, quad_segs=6)
    # the source shoreline is stair-stepped
    shore = land.intersection(zone.buffer(200)).buffer(5).buffer(-10).buffer(5).simplify(1.0)
    solid = shore.difference(piers)
    level_quay(zone, solid, fresh)
    shapely.prepare(zone)
    surveyed = unary_union(geo)
    road = []
    for i, (l, m, d) in mids.items():
        if r['kind'][i] in (1, 2) and zone.intersects(l):
            w = r['w'][i] / 5
            if r['f'][i] & 2 and r['kind'][i] == 1 and w > 11:
                w = 11.0; r['w'][i] = 55; r['lanes'][i] = (r['lanes'][i] & 0xF0) | min(r['lanes'][i] & 15, 3)
            road.append(l.buffer(w / 2, cap_style=1, quad_segs=4))
    road = unary_union(road)
    road = road.buffer(1.5).buffer(-1.5)
    quay = zone.intersection(solid).difference(road).difference(surveyed)
    quay = quay.buffer(-1.2, join_style=2).buffer(1.2, join_style=2).simplify(.15)
    nq = 0
    for p in polys(quay):
        if p.area < 25:
            continue
        c = p.representative_point()
        l = min(emb_l, key=c.distance); a, b = np.array(l.coords[0]), np.array(l.coords[-1])
        blocks.append((p, 'quay', float(np.arctan2(b[1] - a[1], b[0] - a[0])))); nq += 1
    log('quay pieces', nq)
    # collision for the overhanging edge, split so point queries stay cheap
    lip = zone.intersection(solid).difference(solid.buffer(-24))
    walls = []
    lx0, lz0, lx1, lz1 = lip.bounds
    for gx in np.arange(lx0, lx1, 96):
        for gz in np.arange(lz0, lz1, 96):
            for p in polys(lip.intersection(box(gx, gz, gx + 96, gz + 96)).simplify(.3)):
                if p.area > 2:
                    rs = [np.array(p.exterior.coords)[:-1]] + [np.array(i.coords)[:-1] for i in p.interiors]
                    decks.append(dict(k=3, y=QUAY_Y, v=np.round(np.concatenate(rs), 1).ravel().tolist(), r=np.cumsum([len(a) for a in rs]).tolist(), t=[]))
    write_gz('decks.json.gz', json.dumps(decks, separators=(',', ':')).encode())
    for p in polys(solid):
        for e in lines_of(shapely.geometry.polygon.orient(p, 1.0).exterior.intersection(zone.buffer(-1)).difference(piers.buffer(1))):
            if e.length > 1:
                walls.append(np.array(e.coords))
    geo = [b[0] for b in blocks]
    btree = STRtree(geo)
    hull = unary_union([hull, zone.intersection(solid)])
    shapely.prepare(hull)
    etree = STRtree([g.exterior for g in geo])

    def reach(m, d, lim=22):
        ray = LineString([m, m + d * lim])
        best = lim
        for k in etree.query(ray):
            x = ray.intersection(geo[k].exterior)
            if not x.is_empty:
                best = min(best, Point(m).distance(x))
        return best

    curbed = np.zeros(N, np.uint8)
    cut = []
    for i, (l, m, d) in mids.items():
        if not hull.contains(Point(m)):
            continue
        inside = len(btree.query(l, predicate='intersects')) and sum(l.intersection(geo[k]).length for k in btree.query(l)) > .3 * l.length
        if inside:
            if r['kind'][i] in (1, 2) and not r['f'][i] & 64:
                cut.append(l.buffer(r['w'][i] / 10, cap_style=2))
            continue
        curbed[i] = 1
        nrm = np.array([-d[1], d[0]])
        ws = []
        for f in (.3, .5, .7):
            q = l.interpolate(f, normalized=True); q = np.array([q.x, q.y])
            a, b = reach(q, nrm), reach(q, -nrm)
            if a < 22 and b < 22:
                ws.append((a, b))
        if ws and r['kind'][i] != 0:
            a, b = np.median(ws, 0)
            # keep markings centred on the centreline, inside the nearer curb
            w = np.clip(2 * min(a, b) if abs(a - b) > 3 else a + b, 4, 40)
            r['w'][i] = min(255, round(w * 5))
            lanes = r['lanes'][i] & 15
            lanes = max(1, min(lanes, int(w / 2.8)))
            r['lanes'][i] = (r['lanes'][i] & 0xF0) | lanes
    log('curbed pieces', int(curbed.sum()), 'cutting', len(cut))

    # ---- sidewalks
    bb = box(*hull.bounds)
    bl = [Polygon(v).buffer(0) for v, *_ in buildings() if bb.contains(Point(v[0]))]
    blt = STRtree(bl)
    cutt = STRtree(cut) if cut else None
    pk_ = [(Polygon(ring(p['rings'][0])).buffer(0), p['cat']) for p in S['parks'] if p['rings']]
    parks = [g for g, c in pk_ if c not in ('Civic Plaza or Square', 'Library', 'Concession')]
    plazas = unary_union([g for g, c in pk_ if c == 'Civic Plaza or Square'])
    pkt = STRtree(parks)
    # lawn from the 1 m ground mask
    gm = json.load(open(os.path.join(SRC, 'ground-mask.json')))
    lawn = (np.array(Image.open(os.path.join(SRC, 'ground-mask.png'))) == 2).astype(np.uint8)
    tr = Affine(gm['stepX'], 0, gm['x0'], 0, gm['stepZ'], gm['z0'])
    lawns = [shapely.geometry.shape(s).simplify(1.5).buffer(0) for s, _ in features.shapes(lawn, mask=lawn > 0, transform=tr)]
    lawns = [l for l in lawns if l.area > 60]
    lt = STRtree(lawns)
    roadside = road.buffer(.6)
    cm, cs = pristine('cover.bin', fresh)
    cov = cs['c'].reshape(cm['n'], cm['n'])

    def cover(x, z):
        return cov[int((z - MIN_Z) / cm['step']), int((x - MIN_X) / cm['step'])]

    walks, curbl, fills, greens = [], [], [], []
    for g, kind, th in blocks:
        g0 = g
        if cutt is not None:
            ks = cutt.query(g, predicate='intersects')
            if len(ks):
                g = g.difference(unary_union([cut[k] for k in ks]))
        for p in polys(g):
            if p.area < 4:
                continue
            ext = shapely.geometry.polygon.orient(p, 1.0).exterior
            if kind == 'quay':  # curbs only where the quay meets the carriageway
                for e in lines_of(ext.intersection(roadside)):
                    if e.length > 1:
                        curbl.append(np.array(e.coords))
            else:
                curbl.append(np.array(ext.coords))
            ks = blt.query(p, predicate='intersects')
            occ = unary_union([bl[k] for k in ks]) if len(ks) else Polygon()
            ls = [lawns[k] for k in lt.query(p, predicate='intersects')]
            gs = ls + [parks[k] for k in pkt.query(p, predicate='intersects')]
            grass = unary_union(gs).intersection(p) if gs else Polygon()
            c = p.representative_point()
            if not len(ks) and not gs and cover(c.x, c.y) in (2, 3, 4, 5, 10, 14, 15) and not plazas.contains(c):
                grass = p
            band = p.difference(p.buffer(-7, join_style=2))
            if kind == 'quay':
                w = p
                grass = grass.difference(lip)
            elif kind == 'island' or p.area < 2500 or (not len(ks) and grass.area < .2 * p.area and p.area < 30000):
                w = p
            else:
                w = band
                if len(ks):
                    w = unary_union([w, p.intersection(occ.buffer(5, join_style=2))])
                if p.intersects(plazas) or p.intersects(prom):
                    w = unary_union([w, p.intersection(plazas), p.intersection(prom)])
            if not grass.is_empty:
                greens.append(grass.difference(p.difference(p.buffer(-3, join_style=2))).buffer(0))
                w = unary_union([w.difference(grass), p.difference(p.buffer(-3, join_style=2))])
            if len(ks):
                w = w.difference(occ.buffer(-.6, join_style=2))
            for q in polys(w.buffer(0)):
                if q.area > 1:
                    walks.append((q, th, kind == 'quay'))
    near = unary_union([mids[i][0].buffer(r['w'][i] / 10 + 6) for i in np.nonzero(curbed)[0]] + [road.intersection(zone)])
    fill = hull.intersection(near).difference(unary_union(geo))
    fills = [p for p in polys(fill) if p.area > 20]

    # ---- mesh per tile
    tiles = collections.defaultdict(lambda: dict(v=[], t=[], k=[], c=[]))

    def emit(p, kind, th):
        x0, z0, x1, z1 = p.bounds
        for gx in range(int(np.floor(x0 / CELL)), int(np.floor(x1 / CELL)) + 1):
            for gz in range(int(np.floor(z0 / CELL)), int(np.floor(z1 / CELL)) + 1):
                cell = box(gx * CELL, gz * CELL, gx * CELL + CELL, gz * CELL + CELL)
                for q in polys(p.intersection(cell)):
                    if q.area < .05:
                        continue
                    rs = [np.array(q.exterior.coords)[:-1]] + [np.array(h.coords)[:-1] for h in q.interiors]
                    v = np.concatenate(rs)
                    tri = earcut.triangulate_float64(v, np.cumsum([len(a) for a in rs]).astype(np.uint32))
                    if not len(tri):
                        continue
                    t = int((gz * CELL - MIN_Z) // TILE) * NT + int((gx * CELL - MIN_X) // TILE)
                    T = tiles[t]
                    T['t'].append(tri + T.get('n', 0)); T['n'] = T.get('n', 0) + len(v)
                    T['v'].append(v); T['k'].append(np.full(len(v), kind | ((int(round((th % (np.pi / 2)) / (np.pi / 2) * 63)) & 63) << 2)))

    for p, th, _ in walks:
        emit(p, 1, th)
    log('walks meshed')
    for p in fills:
        for t in range(NT * NT):
            ox, oz = MIN_X + (t % NT) * TILE, MIN_Z + (t // NT) * TILE
            x0, z0, x1, z1 = p.bounds
            if ox > x1 or ox + TILE < x0 or oz > z1 or oz + TILE < z0:
                continue
            for q in polys(p.intersection(box(ox, oz, ox + TILE, oz + TILE))):
                emit(q, 0, 0)
    log('fill meshed')
    for c, wall in [(c, 0) for c in curbl] + [(c, 1) for c in walls]:
        c = np.array(LineString(c).segmentize(6).coords)
        cur, ct = [], None
        for a in c:
            t = int((a[1] - MIN_Z) // TILE) * NT + int((a[0] - MIN_X) // TILE)
            if ct is not None and t != ct:
                cur.append(a); tiles[ct]['c'].append((np.array(cur), wall)); cur = []
            cur.append(a); ct = t
        if len(cur) > 1:
            tiles[ct]['c'].append((np.array(cur), wall))

    ids, nv, nt_, nc = [], [], [], []
    V, I, K, C, CN, CK = [], [], [], [], [], []
    for t in sorted(tiles):
        T = tiles[t]
        o = np.array([MIN_X + (t % NT) * TILE, MIN_Z + (t // NT) * TILE])
        v = np.concatenate(T['v']) if T['v'] else np.zeros((0, 2))
        tri = np.concatenate(T['t']) if T['t'] else np.zeros(0, np.uint32)
        k = np.concatenate(T['k']) if T['k'] else np.zeros(0)
        ids.append(t); nv.append(len(v)); nt_.append(len(tri)); nc.append(len(T['c']))
        V.append(np.round((v - o) * 50)); I.append(tri); K.append(k)
        for c, wall in T['c']:
            C.append(np.round((c - o) * 50)); CN.append(len(c)); CK.append(wall)
    V = np.concatenate(V).astype(np.int32); C = np.concatenate(C).astype(np.int32)
    dl = lambda a: np.diff(a, axis=0, prepend=0).astype(np.int16)
    write_gz('curbs.bin', pack({
        'tile': np.array(ids, np.uint16), 'nv': np.array(nv, np.uint32), 'ni': np.array(nt_, np.uint32), 'nc': np.array(nc, np.uint32),
        'x': dl(V[:, 0]), 'z': dl(V[:, 1]), 'k': np.concatenate(K).astype(np.uint8), 'i': np.concatenate(I).astype(np.uint32),
        'cx': dl(C[:, 0]), 'cz': dl(C[:, 1]), 'cn': np.array(CN, np.uint16), 'ck': np.array(CK, np.uint8)}))
    # paths and track on the quay: paths vanish into the paving, track rides on top of it
    paved = unary_union([w for w, th, k in walks if k]).buffer(.5)
    shapely.prepare(paved)
    for i in range(N):
        if r['kind'][i] in (3, 4, 5) and not r['f'][i] & 1 and len(lines[i]) > 1 and zone.contains(Point(lines[i][0])):
            l = LineString(lines[i])
            if l.length > 0 and l.intersection(paved).length > .6 * l.length:
                curbed[i] = 1
    r['wear'] = wear; r['curb'] = curbed
    write_gz('roads.bin', pack(r))
    mp = os.path.join(OUT, 'manifest.json'); man = json.load(open(mp))
    man['sources']['curbs'] = dict(name='DataSF curbs, street centerlines and pavement condition (3psu-pn9h and related), with OpenStreetMap',
                                   via='github.com/unable12/slop-sanfrancisco and github.com/duolahypercho/earthonline',
                                   license='PDDL 1.0 (DataSF); ODbL 1.0, (c) OpenStreetMap contributors', url='https://data.sfgov.org/')
    man['start'] = [START[0], QUAY_Y, START[1]]
    man['origin_site'] = [ORIGIN[0], 0, ORIGIN[1]]
    # mark the quay as paving so surface queries agree with the mesh
    cov = cov.copy()
    ctr = Affine(cm['step'], 0, MIN_X, 0, cm['step'], MIN_Z)
    m = features.rasterize([quay.buffer(6).intersection(solid.buffer(8))], out_shape=cov.shape, transform=ctr).astype(bool)
    cov[m & np.isin(cov, (0, 1, 4, 9, 11))] = 8
    m = features.rasterize([lip], out_shape=cov.shape, transform=ctr).astype(bool)
    cov[m & (cov != 13)] = 8
    m = features.rasterize([road.intersection(zone)], out_shape=cov.shape, transform=ctr).astype(bool)
    cov[m & (cov != 13)] = 12
    # lawn left open inside paved blocks
    greens = [g for g in greens if not g.is_empty]
    m = features.rasterize(greens, out_shape=cov.shape, transform=ctr, all_touched=True).astype(bool)
    cov[m & np.isin(cov, (1, 4, 7, 8, 9, 11, 12))] = 2
    write_gz('cover.bin', pack({'c': cov}, cm))
    json.dump(man, open(mp, 'w'), indent=1)


if __name__ == '__main__':
    main()
