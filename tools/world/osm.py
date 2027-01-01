"""Parse the cached OSM extract into projected features."""
import os, pickle
import orjson as json
import numpy as np
import shapely
from shapely.geometry import LineString, Polygon, MultiPolygon
from shapely.ops import linemerge, polygonize, unary_union
from common import *

KEEP = ('building', 'building:part', 'highway', 'railway', 'landuse', 'leisure', 'natural', 'man_made', 'amenity',
        'water', 'waterway', 'tourism', 'historic', 'bridge', 'place', 'aeroway', 'area:highway')


def rings(lines):
    if not lines:
        return []
    merged = linemerge(lines)
    return list(polygonize(merged))


def load():
    p = cache('osm.pkl')
    if os.path.exists(p):
        return pickle.load(open(p, 'rb'))
    nodes, pois, ways, rels = {}, [], {}, []
    with open(cache('osm.ndjson')) as f:
        for line in f:
            o = json.loads(line)
            t = o['t']
            if t == 'n':
                x = (o['lon'] - LON0) * M_LON
                z = -(o['lat'] - LAT0) * M_LAT
                nodes[o['id']] = (x, z)
                if 'tags' in o:
                    tg = o['tags']
                    if tg.get('natural') in ('tree', 'peak') or 'name' in tg or 'man_made' in tg or tg.get('highway') in ('traffic_signals', 'crossing', 'street_lamp'):
                        pois.append((x, z, tg))
            elif t == 'w':
                ways[o['id']] = o
            else:
                rels.append(o)
    log('osm raw', len(nodes), len(ways), len(rels))

    def coords(w):
        return [nodes[r] for r in w['refs'] if r in nodes]

    lines, areas = [], []
    for wid, w in ways.items():
        tg = w.get('tags')
        if not tg or not any(k in tg for k in KEEP):
            continue
        c = coords(w)
        if len(c) < 2:
            continue
        closed = w['refs'][0] == w['refs'][-1] and len(c) >= 4
        linear = ('highway' in tg and tg.get('area') != 'yes') or 'railway' in tg or tg.get('natural') in ('coastline', 'cliff', 'tree_row') \
            or ('waterway' in tg and tg['waterway'] not in ('riverbank', 'dock')) or tg.get('man_made') in ('breakwater', 'groyne') and not closed
        if closed and not linear:
            g = Polygon(c)
            if not g.is_valid:
                g = g.buffer(0)
            if not g.is_empty:
                areas.append((wid, tg, g))
        else:
            lines.append((wid, tg, np.array(c), w['refs']))
    for r in rels:
        tg = r.get('tags', {})
        if tg.get('type') not in ('multipolygon', 'boundary') or not any(k in tg for k in KEEP):
            continue
        outer = [LineString(coords(ways[m[1]])) for m in r.get('mem', []) if m[0] == 'w' and m[1] in ways and m[2] != 'inner' and len(ways[m[1]]['refs']) > 1]
        inner = [LineString(coords(ways[m[1]])) for m in r.get('mem', []) if m[0] == 'w' and m[1] in ways and m[2] == 'inner' and len(ways[m[1]]['refs']) > 1]
        try:
            o = rings(outer)
            if not o:
                continue
            g = unary_union([q.buffer(0) for q in o])
            i = rings(inner)
            if i:
                g = g.difference(unary_union([q.buffer(0) for q in i]))
            if not g.is_empty:
                areas.append((-r['id'], tg, g))
        except Exception:
            pass
    d = dict(lines=lines, areas=areas, pois=pois)
    pickle.dump(d, open(p, 'wb'), protocol=5)
    log('osm parsed', len(lines), len(areas), len(pois))
    return d


if __name__ == '__main__':
    load()
