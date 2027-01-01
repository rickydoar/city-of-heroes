#!/usr/bin/env python3
"""Bake a 2 m detail heightfield for Alcatraz Island (island.bin).

The 8 m DEM rounds the island's quarried cliffs into smooth mounds. This patch restores a steep
sea cliff along the mapped coastline and breaks open slopes into ledges and crags. Ground under
buildings, yards and paths keeps its original height so landmarks seat as before."""
import json, os
import numpy as np
import shapely
from shapely.geometry import Polygon, LineString, Point
from scipy import ndimage as ndi
from common import *
from ground import unpack
import osm

STEP = 2.0


def noise(shape, scale, seed):
    r = np.random.default_rng(seed)
    a = ndi.gaussian_filter(r.normal(size=shape), scale / STEP, mode='wrap')
    return (a - a.mean()) / a.std()


def smooth(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def main():
    man = json.load(open(os.path.join(OUT, 'manifest.json')))
    site = next(e for e in man['exclusions'] if e['id'] == 'alcatraz')
    c = Point(site['x'], site['z'])
    D = osm.load()
    areas = [(t, g) for _, t, g in D['areas'] if g.area < 1e6 and g.distance(c) < 400]
    lines = [(t, LineString(l)) for _, t, l, _ in D['lines'] if len(l) > 1 and abs(l[0][0] - c.x) < 600 and abs(l[0][1] - c.y) < 600]
    coast = next(Polygon(l.coords) for t, l in lines if t.get('natural') == 'coastline' and Polygon(l.coords).contains(c))

    tm, ts = unpack('terrain.bin')
    dem = np.cumsum(ts['h'].reshape(tm['n'], tm['n']).astype(np.int32), axis=1) * tm['scale']
    st = tm['step']
    x0, z0, x1, z1 = coast.buffer(48).bounds
    # snap to the coarsest terrain cell (64 m) so the runtime can cut the patch out cleanly
    g = 8
    i0, j0 = int((x0 - MIN_X) // st) // g * g, int((z0 - MIN_Z) // st) // g * g
    i1, j1 = -(-int((x1 - MIN_X) // st + 1) // g) * g, -(-int((z1 - MIN_Z) // st + 1) // g) * g
    k = int(st / STEP)
    nx, nz = (i1 - i0) * k + 1, (j1 - j0) * k + 1
    X, Z = np.meshgrid(MIN_X + i0 * st + np.arange(nx) * STEP, MIN_Z + j0 * st + np.arange(nz) * STEP)

    # base height with the same triangulation the runtime uses
    gi, gj = np.meshgrid(i0 + np.arange(nx) / k, j0 + np.arange(nz) / k)
    a, b = np.minimum(gi.astype(int), i1 - 1), np.minimum(gj.astype(int), j1 - 1)
    u, v = gi - a, gj - b
    h00, h10, h01, h11 = dem[b, a], dem[b, a + 1], dem[b + 1, a], dem[b + 1, a + 1]
    base = np.where(u + v <= 1, h00 + (h10 - h00) * u + (h01 - h00) * v, h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v))

    land = shapely.contains_xy(coast, X, Z)
    d_in = ndi.distance_transform_edt(land) * STEP
    d_out = ndi.distance_transform_edt(~land) * STEP

    # protected ground
    keep = [g.buffer(5) for t, g in areas if 'building' in t or 'highway' in t or 'man_made' in t or t.get('name') == 'Guard Gallery']
    keep += [l.buffer(3.5 if t['highway'] == 'service' else 2) for t, l in lines if 'highway' in t]
    # the landmark model adds a recreation yard and a guard tower in the prison's frame
    rot = 0.772
    to_w = lambda x, z: (c.x + x * np.cos(rot) + z * np.sin(rot), c.y - x * np.sin(rot) + z * np.cos(rot))
    keep += [Polygon([to_w(*p) for p in ((-35, -114), (8, -114), (8, -27), (27, -27), (27, 64), (-29, 64), (-29, -31), (-35, -31))]), Point(to_w(-4, -160)).buffer(10), c.buffer(10)]
    prot = shapely.contains_xy(shapely.union_all(keep), X, Z)
    free = smooth(0, 7, ndi.distance_transform_edt(~prot) * STEP)

    # lift the blurred coastal ramp into a cliff: carry inland heights out toward the shore
    inner = d_in > 22
    idx = ndi.distance_transform_edt(~inner, return_distances=False, return_indices=True)
    ref = ndi.gaussian_filter(base[idx[0], idx[1]], 3)
    n1, n2, n3, n4 = noise(X.shape, 30, 1), noise(X.shape, 9, 2), noise(X.shape, 3, 3), noise(X.shape, 1.2, 4)
    top = np.maximum(base, np.minimum(ref * (0.62 + 0.15 * n1), base + 9))
    face = 5 + 3 * smooth(-1, 1, n2)
    rise = smooth(-1.5, face, d_in - d_out + n3 * 1.5)
    foot = np.minimum(base, -2.5)
    h = foot + (top - foot) * rise
    h = h + (base - h) * smooth(14, 30, d_in)

    # ledges and crags on open slopes
    gy, gx = np.gradient(ndi.gaussian_filter(h, 2), STEP)
    slope = np.hypot(gx, gy)
    rough = np.maximum(smooth(0.1, 0.4, slope), smooth(0.3, 1.2, n1) * 0.6)
    per = 6.0
    q = (h + n2 * 2.5) / per
    f = q - np.floor(q)
    terr = (np.floor(q) + smooth(0.45, 0.85, f)) * per - n2 * 2.5
    ridge = 1 - np.abs(n3)
    crag = (terr - h) * 0.8 + (n2 * 1.2 + (ridge - 0.6) * 2.2 + n4 * 0.5)
    h = h + crag * rough * smooth(-1, 3, h)
    # boulders at the waterline
    rocks = smooth(0.6, 1.6, n3 + n4 * 0.4) * (1 - smooth(2, 12, d_out)) * (~land)
    h = np.maximum(h, np.where(rocks > 0, -2 + rocks * 4.5, -1e3))

    out = base + (h - base) * free
    # meet the coarse terrain at the border
    e = np.minimum.reduce([X - X.min(), X.max() - X, Z - Z.min(), Z.max() - Z])
    out = base + (out - base) * smooth(0, 24, e)

    rock = np.clip(rough * free * 1.2 + (1 - smooth(4, 18, d_in)) * free + rocks, 0, 1)
    rock = np.where(d_out > 14, 0, rock)
    qh = np.round(out * 50).astype(np.int32)
    write_gz('island.bin', pack({'h': np.diff(qh, axis=1, prepend=0).astype(np.int16), 'rock': (rock * 255).astype(np.uint8)},
                                dict(x0=float(X[0, 0]), z0=float(Z[0, 0]), nx=nx, nz=nz, step=STEP, scale=0.02)))
    log('island', nx, nz, 'max change', float(np.abs(out - base).max()))


if __name__ == '__main__':
    main()
