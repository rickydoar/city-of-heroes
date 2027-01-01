"""Offline bake of the foliage atlas and bark layers from CC0 photo scans.
usage: python3 bake_textures.py <source dir> <out dir>
Source files are the ambientCG / Poly Haven downloads listed in src/nature/CREDITS.md."""
import sys, os, math, json
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage as ndi

SRC, OUT = sys.argv[1], sys.argv[2]
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(7)
R = lambda a, b: float(rng.uniform(a, b))

def load(name, mode='RGB'):
    return np.asarray(Image.open(os.path.join(SRC, name)).convert(mode), dtype=np.float32) / 255

def to_img(a):
    return Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8))

def bleed(rgb, a):
    """Fill colour under transparent texels so filtering never pulls in black."""
    w = (a > 0.5).astype(np.float32)
    out = rgb * w[..., None]
    mean = (rgb * w[..., None]).sum((0, 1)) / max(w.sum(), 1)
    res = np.where(w[..., None] > 0, rgb, 0)
    filled = w.copy()
    for s in (2, 6, 16, 48):
        ww = ndi.gaussian_filter(w, s)
        cc = np.stack([ndi.gaussian_filter(out[..., i], s) for i in range(3)], -1)
        m = (filled == 0) & (ww > 0.02)
        res[m] = cc[m] / ww[m][:, None]
        filled[m] = 1
    res[filled == 0] = mean
    return res

# ---------------- leaf sprites ----------------
class Leaf:
    def __init__(s, c, n, a, r):
        s.c, s.n, s.a, s.r = c, n, a, r

def leafset(name, rot=0, minpx=3000):
    p = f'{name}_1K-JPG_'
    c, n, a, _ = load(p + 'Color.jpg'), load(p + 'NormalGL.jpg'), load(p + 'Opacity.jpg', 'L'), 0
    r = load(p + 'Roughness.jpg', 'L') if os.path.exists(os.path.join(SRC, p + 'Roughness.jpg')) else .5 + (c.mean(-1) - .3) * .5
    lab, k = ndi.label(ndi.binary_dilation(a > 0.4, iterations=4))
    out = []
    for i, sl in enumerate(ndi.find_objects(lab)):
        m = (lab[sl] == i + 1)
        if m.sum() < minpx: continue
        aa = a[sl] * m
        cc, nn, rr = c[sl].copy(), n[sl].copy(), r[sl].copy()
        if rot:
            cc, nn, aa, rr = [np.rot90(x, rot).copy() for x in (cc, nn, aa, rr)]
            if rot == 3:  # cw: left -> up
                x, y = nn[..., 0] - .5, nn[..., 1] - .5
                nn[..., 0], nn[..., 1] = .5 + y, .5 - x
        out.append(Leaf(bleed(cc, aa), nn, aa, rr))
    return out

def resize(a, w, h):
    w, h = max(2, int(w)), max(2, int(h))
    if a.ndim == 2:
        return np.asarray(Image.fromarray(a).resize((w, h), Image.BILINEAR))
    return np.stack([np.asarray(Image.fromarray(np.ascontiguousarray(a[..., i])).resize((w, h), Image.BILINEAR)) for i in range(a.shape[2])], -1)

def crop_stem(l, frac):
    h = int(l.a.shape[0] * frac)
    return Leaf(l.c[:h], l.n[:h], l.a[:h], l.r[:h])

def grade(l, target, sat=1.0, contrast=1.0):
    m = l.a > 0.5
    mean = l.c[m].mean(0)
    c = l.c / mean
    lum = c.mean(-1, keepdims=True)
    c = lum + (c - lum) * sat
    c = 1 + (c - 1) * contrast
    return Leaf(np.clip(c * np.array(target), 0, 1), l.n, l.a, l.r)

def warp(l, w, h, bend=0.0):
    """Stretch a leaf to w x h, bending it sideways like a sickle."""
    c, n, a, r = [resize(x, w, h) for x in (l.c, l.n, l.a, l.r)]
    if bend == 0: return Leaf(c, n, a, r)
    pad = int(abs(bend) * h) + 2
    W = w + pad * 2
    yy, xx = np.mgrid[0:h, 0:W].astype(np.float32)
    t = 1 - yy / h
    sx = xx - pad - bend * h * t * t
    f = lambda x: ndi.map_coordinates(x, [yy, sx], order=1, mode='nearest')
    fa = ndi.map_coordinates(a, [yy, sx], order=1, mode='constant')
    return Leaf(np.stack([f(c[..., i]) for i in range(3)], -1), np.stack([f(n[..., i]) for i in range(3)], -1), fa, f(r))

def stamp_raw(C, N, A, Rg, L, base, ang, shade, lean, tint=(1, 1, 1), soft=False, fold=0.0, shadow=0.0):
    """Composite leaf L with its foot at `base`, pointing `ang` radians clockwise from up."""
    h, w = L.a.shape
    H, W = A.shape
    ca, sa = math.cos(ang), math.sin(ang)
    cs = [(base[0] + cu * ca + cv * sa, base[1] + cu * sa - cv * ca) for cu in (-w / 2, w / 2) for cv in (0, h)]
    pd = int(h * .1) + 2
    x0, x1 = max(0, int(min(c[0] for c in cs)) - pd), min(W, int(max(c[0] for c in cs)) + pd)
    y0, y1 = max(0, int(min(c[1] for c in cs)) - pd), min(H, int(max(c[1] for c in cs)) + pd)
    if x1 <= x0 or y1 <= y0: return
    yy, xx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    dx, dy = xx - base[0], yy - base[1]
    u = dx * ca + dy * sa          # across
    v = dx * sa - dy * ca          # along
    sx, sy = u + w / 2, h - 1 - v
    inside = (sx > -1) & (sx < w) & (sy > -1) & (sy < h)
    if not inside.any(): return
    co = [sy, sx]
    al = ndi.map_coordinates(L.a, co, order=1, mode='constant')
    f = lambda x: ndi.map_coordinates(x, co, order=1, mode='nearest')
    col = np.stack([f(L.c[..., i]) for i in range(3)], -1) * np.array(tint, np.float32) * shade
    nx, ny = f(L.n[..., 0]) - .5, f(L.n[..., 1]) - .5
    nx = nx + fold * np.tanh(u / (w * .15))
    # rotate normal into tile space (y up)
    rx, ry = nx * ca + ny * sa, -nx * sa + ny * ca
    nrm = np.stack([.5 + rx + lean[0], .5 + ry + lean[1], np.full_like(rx, 1)], -1)
    rg = f(L.r)
    sl = (slice(y0, y1), slice(x0, x1))
    if shadow > 0:
        sh = ndi.gaussian_filter(np.roll(al, (int(h * .06) + 1, int(h * .03)), (0, 1)), max(1.5, h * .05))
        C[sl] *= (1 - shadow * sh)[..., None]
    k = al[..., None]
    if soft: k = k * (1 - 0.6 * A[sl][..., None])
    C[sl] = C[sl] * (1 - k) + col * k
    N[sl] = N[sl] * (1 - k) + nrm * k
    Rg[sl] = Rg[sl] * (1 - k[..., 0]) + rg * k[..., 0]
    A[sl] = np.maximum(A[sl], al)

T = 1024  # supersampled tile

class Tile:
    def __init__(s):
        s.C = np.zeros((T, T, 3), np.float32); s.N = np.full((T, T, 3), .5, np.float32)
        s.A = np.zeros((T, T), np.float32); s.G = np.full((T, T), .6, np.float32)
        s.items = []
    def twig(s, pts, w0, w1, col=(.30, .25, .19)):
        im = Image.new('L', (T, T)); d = ImageDraw.Draw(im)
        for i in range(len(pts) - 1):
            w = max(1, int(w0 + (w1 - w0) * i / len(pts)))
            d.line([tuple(pts[i]), tuple(pts[i + 1])], fill=255, width=w)
            d.ellipse([pts[i][0] - w / 2, pts[i][1] - w / 2, pts[i][0] + w / 2, pts[i][1] + w / 2], fill=255)
        m = np.asarray(im, np.float32) / 255
        ys, xs = np.nonzero(m)
        if len(ys) == 0: return
        sl = (slice(ys.min(), ys.max() + 1), slice(xs.min(), xs.max() + 1))
        mm = m[sl][..., None]
        nz = rng.uniform(.8, 1.15, mm.shape).astype(np.float32)
        s.C[sl] = s.C[sl] * (1 - mm) + np.array(col, np.float32) * nz * mm
        s.N[sl] = s.N[sl] * (1 - mm) + .5 * mm
        s.G[sl] = s.G[sl] * (1 - mm[..., 0]) + .9 * mm[..., 0]
        s.A[sl] = np.maximum(s.A[sl], mm[..., 0])
    def leaf(s, L, base, ang, length, layer=None, squash=None, rough=None, var=1.0, shadow=.45):
        s.items.append((R(0, 1) if layer is None else layer, L, base, ang, length, squash, rough, var, shadow))
    def flush(s, lean=.28, fold=.12):
        s.items.sort(key=lambda i: i[0])
        for layer, L, base, ang, length, sq, rough, var, shadow in s.items:
            sq = R(.55, 1.0) if sq is None else sq
            h = int(length); w = int(L.a.shape[1] * h / L.a.shape[0] * sq)
            l2 = warp(L, w, h)
            if rough is not None: l2.r = np.clip(rough + (l2.r - l2.r.mean()) * .5, .05, 1)
            j = R(-1, 1) * var
            tint = (1 + .16 * j, 1 + .05 * j, 1 - .22 * j)
            stamp_raw(s.C, s.N, s.A, s.G, l2, base, ang, (.62 + .45 * layer) * R(.9, 1.1), (R(-lean, lean), R(-lean, lean)), tint, fold=fold, shadow=shadow)
        s.items = []

def curve(x, y, a, ln, curl, n=14, jit=.04):
    pts = [(x, y)]
    for i in range(n):
        a += curl / n + R(-jit, jit)
        x += math.sin(a) * ln / n; y -= math.cos(a) * ln / n
        pts.append((x, y))
    return pts

def at(pts, t):
    f = min(len(pts) - 1.001, t * (len(pts) - 1)); i = int(f); k = f - i
    (x0, y0), (x1, y1) = pts[i], pts[i + 1]
    return (x0 + (x1 - x0) * k, y0 + (y1 - y0) * k), math.atan2(x1 - x0, -(y1 - y0))

print('extracting leaves')
L24 = leafset('LeafSet024'); L04 = [crop_stem(l, .76) for l in leafset('LeafSet004')]
L10 = [crop_stem(l, .8) for l in leafset('LeafSet010')]; L22 = leafset('LeafSet022'); L05 = leafset('LeafSet005')[1:]; L19 = leafset('LeafSet019', rot=3); F01 = leafset('Foliage001', minpx=800)
pick = lambda ls: ls[rng.integers(len(ls))]
tiles = []

def cluster(t, leaves, n, size, rough=.6, rx=330, ry=300, cy=520, twig=(.25, .21, .17), droop=0.0, var=.8, squash=None, lobes=7, shadow=.5, spread=.5):
    """An irregular mass of leaves gathered on sub-shoots around hidden twigs."""
    cs = [(512, cy, .55)]
    for i in range(lobes):
        a = i / lobes * 6.283 + R(-.3, .3); d = R(.35, .62)
        cs.append((512 + math.cos(a) * d * rx, cy + math.sin(a) * d * ry, R(spread * .75, spread * 1.2)))
    for (x, y, k) in cs[1:]:
        t.twig(curve(512, cy + 60, math.atan2(x - 512, cy + 60 - y), math.hypot(x - 512, cy + 60 - y) * 1.1, R(-.5, .5), 8), 6, 2, twig)
    for i in range(n):
        x, y, k = cs[rng.integers(len(cs))]
        a = R(0, 6.283); d = R(0, 1) ** .6
        px, py = x + math.cos(a) * d * rx * k, y + math.sin(a) * d * ry * k
        L = size * R(.7, 1.3)
        ang = math.atan2(px - x, -(py - y)) + R(-1.0, 1.0)
        if droop: ang = math.atan2(math.sin(ang) * (1 - droop) + (px - 512) / 900, math.cos(ang) * (1 - droop) + droop) + R(-.6, .6)
        bx, by = px - math.sin(ang) * L * .5, py + math.cos(ang) * L * .5
        ex, ey = bx + math.sin(ang) * L, by - math.cos(ang) * L
        m = 30 + L * .3
        if min(bx, ex, by, ey) < m or max(bx, ex, by, ey) > 1024 - m: continue
        layer = min(1, max(0, .3 + .5 * d * R(.5, 1.2) + R(-.15, .3) - (py - cy) / 1500))
        t.leaf(pick(leaves), (bx, by), ang, L, layer=layer, rough=rough, var=var, squash=squash() if squash else None, shadow=shadow)

def spray(t, leaves, size, n=6, per=9, shoots=5, rough=.65, twig=(.24, .21, .17), spread=1.9, length=720, var=.5, squash=None):
    """Branching sprays: visible twigs carrying separate tufts of small leaves, with sky between them."""
    for i in range(n):
        f = (i + .5) / n - .5
        a0 = f * spread + R(-.12, .12)
        L = length * R(.8, 1.05) * (1 - abs(f) * .55)
        pts = curve(512 + f * 40, 960, a0, L, -f * .5 + R(-.2, .2), 12, .06)
        t.twig(pts, 9, 3, twig)
        for k in range(shoots):
            u = .3 + .7 * (k + R(.2, .9)) / shoots
            p0, a = at(pts, min(u, .99)); sd = 1 if (k + i) % 2 else -1
            sa = a + (sd * R(.45, 1.0) if k < shoots - 1 else R(-.2, .2))
            sl = R(110, 200) * (1.15 - u * .4)
            sh = curve(p0[0], p0[1], sa, sl, R(-.4, .4), 5); t.twig(sh, 4, 2, twig)
            lay = R(.35, .85)
            for j in range(per):
                q, qa = at(sh, R(.35, 1))
                la = qa + R(-1.5, 1.5); ll = size * R(.75, 1.25)
                ex, ey = q[0] + math.sin(la) * ll, q[1] - math.cos(la) * ll
                if min(ex, ey) < 40 or max(ex, ey) > 984: continue
                t.leaf(pick(leaves), q, la, ll, layer=min(1, max(0, lay + R(-.2, .2))), rough=rough, var=var, squash=squash() if squash else None, shadow=.35)

# 0,1 London plane
pl = [grade(l, (.26, .32, .17), .5, 1.3) for l in L10]
for k in range(2):
    t = Tile(); spray(t, pl, 92, n=6, per=8, shoots=6); t.flush(); tiles.append(t)
print('plane')
# 2,3 ficus: dense small glossy leaves
fi = [grade(warp(l, 90, 160), (.21, .27, .15), .6, 1.1) for l in L22 + L24[:3]]
for k in range(2):
    t = Tile(); spray(t, fi, 68, n=7, per=16, shoots=6); t.flush(lean=.32); tiles.append(t)
print('ficus')
# 4 Monterey cypress: a wide, flat, ragged pad of scale foliage
cy = [grade(l, (.21, .26, .17), .5, 1.4) for l in L19]
t = Tile()
for i in range(220):
    x = R(-1, 1); y = R(-1, 1)
    if x * x + y * y > 1: continue
    px, py = 512 + x * 370, 520 + y * 250 * (1 - .4 * abs(x))
    ang = x * 1.3 + R(-.6, .6); L = R(170, 260)
    t.leaf(pick(cy), (px - math.sin(ang) * L / 2, py + math.cos(ang) * L / 2), ang, L, layer=min(1, max(0, .55 - y * .4 + R(-.2, .2))), squash=R(1.0, 1.5), rough=.8, var=.5, shadow=.55)
t.flush(lean=.3); tiles.append(t)
# 5 Monterey pine: tufts of long needles
nd = [grade(warp(l, 9, 160), (.22, .28, .17), .6) for l in F01[:6]]
t = Tile()
for i in range(11):
    a = i / 11 * 6.283 + R(-.2, .2); d = R(120, 290) if i else 0
    cx, cyy = 512 + math.cos(a) * d, 512 + math.sin(a) * d * .85
    t.twig([(512, 800), (cx, cyy)], 8, 5)
    lay = R(.2, .8)
    for k in range(150):
        t.leaf(pick(nd), (cx + R(-25, 25), cyy + R(-20, 20)), R(-2.4, 2.4), R(100, 160), layer=min(1, lay + R(-.2, .3)), squash=1.0, rough=.7, shadow=.2, var=.5)
t.flush(); tiles.append(t)
print('conifers')
# 6,7 eucalyptus: hanging sickle leaves, grey green
eu = [grade(warp((L22 + L05)[i % 8], 30, 200, bend=R(-.3, .3)), (.29, .35, .25), .35, 1.1) for i in range(8)]
for k in range(2):
    t = Tile(); cluster(t, eu, 1000, 140, rough=.65, rx=420, ry=440, droop=.55, var=.5, twig=(.33, .26, .22), squash=lambda: R(.6, 1.1), lobes=6); t.flush(lean=.35); tiles.append(t)
print('eucalyptus')
# 8 shrub (pittosporum / coyote brush)
sh = [grade(l, (.24, .30, .17), .6, 1.1) for l in L04 + L05 + L24[:2]]
t = Tile(); cluster(t, sh, 520, 100, rough=.6, rx=450, ry=440, spread=.6); t.flush(lean=.3); tiles.append(t)
# 9 fine broadleaf
fb = [grade(warp(l, 70, 160), (.26, .32, .18), .5, 1.1) for l in L24]
t = Tile(); spray(t, fb, 78, n=6, per=12, shoots=6); t.flush(); tiles.append(t)
# 10 palm frond: one half-pair, rachis up the middle, leaflets angled forward
pf = [grade(warp(l, 22, 300, bend=R(-.06, .06)), (.27, .34, .17), .55, 1.0) for l in F01]
t = Tile()
# A length of frond; geometry shapes the taper. Leaflets wrap so segments join.
n = 40
for i in range(n):
    y = 1008 - i / n * 992
    for sd in (-1, 1):
        L = R(520, 600); a = sd * R(.85, 1.05); lay = R(.55, 1); lf = pick(pf); yy = y + R(-4, 4)
        for off in (0, 992):
            t.leaf(lf, (512, yy + off), a, L, squash=1.25, rough=.6, var=.5, shadow=.25, layer=lay)
t.flush(lean=.15, fold=.2)
t.twig([(512, 1020 - i * 60) for i in range(18)], 18, 18, (.46, .47, .25))
tiles.append(t)
# 11 grass clump
gr = [grade(warp(l, 26, 400, bend=R(-.15, .15)), (.26, .33, .16), .6) for l in F01]
dry = [grade(warp(l, 22, 400, bend=R(-.15, .15)), (.50, .45, .28), .6) for l in F01]
t = Tile()
for i in range(340):
    x = 512 + rng.normal(0, 170); x = min(860, max(160, x))
    a = (x - 512) / 900 + R(-.35, .35)
    t.leaf(pick(dry if R(0, 1) < .08 else gr), (x, 1015), a, R(250, 850) * (1 - abs(x - 512) / 800), squash=R(.6, 1.0), rough=.65, var=1.2, shadow=.3)
t.flush(lean=.3); tiles.append(t)
# 12 fan palm leaf
t = Tile()
for i in range(60):
    a = -2.2 + 4.4 * i / 59 + R(-.03, .03)
    L = 470 * (1 - .3 * (abs(a) / 2.1) ** 2) * R(.93, 1.03)
    t.leaf(pick(pf), (512 + math.sin(a) * 30, 640 - math.cos(a) * 30), a, L, squash=2.6, rough=.6, var=.5, shadow=.3, layer=R(.6, 1))
t.flush(lean=.12, fold=.3)
t.twig([(512, 1010), (512, 640)], 16, 12, (.40, .40, .24))
tiles.append(t)
# 13 second cypress pad, rounder
t = Tile()
for i in range(170):
    x = R(-1, 1); y = R(-1, 1)
    if x * x + y * y > 1: continue
    px, py = 512 + x * 340, 520 + y * 260
    ang = x * 1.4 + R(-.7, .7); L = R(160, 240)
    t.leaf(pick(cy), (px - math.sin(ang) * L / 2, py + math.cos(ang) * L / 2), ang, L, layer=min(1, max(0, .55 - y * .4 + R(-.2, .2))), squash=R(1.0, 1.5), rough=.8, var=.5, shadow=.55)
t.flush(lean=.3); tiles.append(t)
# 14 loose outer spray for silhouettes
t = Tile(); spray(t, pl, 95, n=4, per=7, shoots=5); t.flush(); tiles.append(t)
# 15 flowering-free coastal scrub, small grey-green leaves
sc = [grade(warp(l, 60, 140), (.27, .32, .19), .5, 1.1) for l in L22]
t = Tile(); cluster(t, sc, 800, 75, rough=.7, rx=460, ry=400, spread=.6); t.flush(lean=.3); tiles.append(t)
print('rest')

COLS, ROWS, TS = 4, 4, 512
AC = np.zeros((ROWS * TS, COLS * TS, 3), np.float32); AA = np.zeros((ROWS * TS, COLS * TS), np.float32); AN = np.zeros_like(AC)
meta = []
for i, t in enumerate(tiles):
    # keep a clear gutter
    g = 16 if i != 10 else 4; t.A[:g] = 0; t.A[-g:] = 0; g = 16; t.A[:, :g] = 0; t.A[:, -g:] = 0
    a = resize(t.A, TS, TS)
    c = resize(t.C * t.A[..., None], TS, TS) / np.maximum(a, 1e-3)[..., None]
    nn = np.dstack([t.N[..., 0], t.N[..., 1], t.G])
    nn = resize(nn * t.A[..., None], TS, TS) / np.maximum(a, 1e-3)[..., None]
    c = bleed(c, a); nn = bleed(nn, a)
    y, x = (i // COLS) * TS, (i % COLS) * TS
    AC[y:y + TS, x:x + TS] = c; AA[y:y + TS, x:x + TS] = a; AN[y:y + TS, x:x + TS] = nn
    m = a > .5
    meta.append({'mean': [round(float(v), 4) for v in c[m].mean(0)], 'coverage': round(float(m.mean()), 3)})
to_img(AC).save(f'{OUT}/leaves_c.webp', quality=88, method=6)
to_img(AA).save(f'{OUT}/leaves_a.webp', quality=90, method=6)
to_img(AN).save(f'{OUT}/leaves_n.webp', quality=85, method=6)
prev = Image.new('RGB', (COLS * TS, ROWS * TS), (120, 130, 150)); prev.paste(to_img(AC), (0, 0), to_img(AA)); prev.save(os.path.join(SRC, '_atlas.jpg'))

# ---------------- bark ----------------
B = 1024
def pnoise(scale, aniso=(1, 1), seed=0):
    g = np.random.default_rng(seed).standard_normal((B, B))
    fy = np.fft.fftfreq(B)[:, None] * aniso[1]; fx = np.fft.fftfreq(B)[None, :] * aniso[0]
    f = np.fft.ifft2(np.fft.fft2(g) * np.exp(-(fx ** 2 + fy ** 2) * (scale ** 2))).real
    return (f - f.mean()) / f.std()
def nrm_from(h, k):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * k; dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * k
    n = np.dstack([-dx, dy, np.ones_like(h)]); n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return n * .5 + .5
def sq(a):
    if a.shape[1] * 2 == a.shape[0]: a = np.concatenate([a, a], 1)
    return resize(a, B, B)
def acg(i):
    p = f'Bark{i}_1K-JPG_'; return sq(load(p + 'Color.jpg')), sq(load(p + 'NormalGL.jpg')), sq(load(p + 'Roughness.jpg', 'L'))
def tone(c, target, sat=.7, con=1.0):
    m = c.mean((0, 1)); c = c / m; l = c.mean(-1, keepdims=True); c = l + (c - l) * sat
    return np.clip((1 + (c - 1) * con) * np.array(target), 0, 1)
def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)

barks = []
# 0 London plane: flaking camouflage patches over scanned platanus bark
c, n, r = load('bark_platanus_d.jpg'), load('bark_platanus_n.jpg'), load('bark_platanus_arm.jpg')[..., 1]
c3, n3, r3 = acg('003')
f1 = pnoise(220, (1, 1.6), 1) + .35 * pnoise(40, (1, 1.5), 2); f2 = pnoise(110, (1, 1.5), 3) + .3 * pnoise(30, (1, 1), 4)
base = tone(c, (.43, .41, .35), .5, .6); cream = tone(c3, (.60, .58, .49), .4, 1.6); olive = tone(c3, (.49, .48, .39), .5, 1.6)
m1 = ss(.2, .35, f1)[..., None]; m2 = ss(.5, .65, f2)[..., None]
inner = cream * (1 - m2) + olive * m2
edge = (ss(.0, .25, f1) * (1 - ss(.25, .5, f1)))[..., None]
pc = (base * (1 - m1) + inner * m1) * (1 - .2 * edge)
pn = n * (1 - m1) + n3 * m1 + (nrm_from(ndi.gaussian_filter(1 - m1[..., 0], 2), 6) - .5) * np.array([1, 1, 0])
barks.append((pc, pn, r * .3 + .6))
# 1 ficus: smooth pale grey
barks.append((tone(c3, (.50, .49, .45), .3, 1.8), n3, r3 * .3 + .55))
# 2 Canary date palm: diamond lattice of cut leaf bases
yy, xx = np.mgrid[0:B, 0:B] / B
warp_n = pnoise(60, seed=5) * .08
u = (xx * 8 + yy * 12 + warp_n); v = (xx * 8 - yy * 12 + warp_n)
fu, fv = u % 1 - .5, v % 1 - .5
cell = (np.floor(u) * 7 + np.floor(v) * 13) % 4
hgt = np.clip(1.25 - (np.abs(fu) + np.abs(fv)) * 1.5, 0, 1) ** .7
hgt = hgt * (0.85 + 0.15 * np.sin(cell * 12.9898)) + .07 * pnoise(10, (1, 3), 6) + .1 * pnoise(120, seed=9)
pc0 = load('palm_tree_bark_diff_1k.jpg')[1100:2048]
pc0 = resize(pc0, B, B)
blendw = (np.abs(yy - .5) * 2)[..., None] ** 4
pc0 = pc0 * (1 - blendw) + np.roll(pc0, B // 2, 0) * blendw
det = np.clip(pc0 / pc0.mean((0, 1)), .6, 1.4)
ring = 0.5 + 0.5 * np.sin(yy * 2 * np.pi * 24 + pnoise(80, seed=8) * 1.5)
pc = np.array([.47, .43, .37]) * det * (.5 + .7 * np.clip(hgt, 0, 1))[..., None] * (.92 + .12 * ring)[..., None]
barks.append((pc, nrm_from(hgt, 16), np.full((B, B), .9)))
# 3 cypress: fibrous grey-brown
c, n, r = load('bark_willow_diff_1k.jpg'), load('bark_willow_nor_1k.jpg'), load('bark_willow_rough_1k.jpg', 'L')
c14, n14, r14 = acg('014')
barks.append((tone(c14, (.38, .33, .29), .5, 1.3), n14, r14))
# 4 eucalyptus: smooth cream-grey with hanging tan strips
ec, en = load('eucalyptus_bark_d.jpg'), load('eucalyptus_bark_n.jpg')
s1 = pnoise(50, (1, 7), 11) + .4 * pnoise(15, (1, 5), 12); s2 = pnoise(200, (1, 3), 13)
pale = tone(ec, (.66, .63, .56), .3, 1.0); tan = tone(ec, (.55, .46, .37), .5, 1.2); grey = tone(ec, (.55, .54, .50), .3, 1.0)
m1 = ss(.9, 1.1, s1)[..., None]; m2 = ss(-.3, .8, s2)[..., None]
ec2 = (pale * (1 - m2) + grey * m2) * (1 - m1) + tan * m1
barks.append((ec2, en + (nrm_from(ndi.gaussian_filter(m1[..., 0], 1.5), 4) - .5) * np.array([1, 1, 0]), np.full((B, B), .7)))
# 5 furrowed
c, n, r = acg('001'); barks.append((tone(c, (.36, .33, .29), .7, 1.1), n, r))
# 6 fresh split wood
w = np.rot90(load('plywood_d.jpg')).copy(); wn = np.rot90(load('plywood_n.jpg')).copy()
fib = pnoise(6, (1, 20), 21)
barks.append((tone(w, (.72, .58, .40), .8, 1.5) * (1 + .12 * fib)[..., None], nrm_from(fib, 1.5), np.full((B, B), .8)))
# 7 pine
c, n, r = load('pine_bark_diff_1k.jpg'), load('pine_bark_nor_1k.jpg'), load('pine_bark_rough_1k.jpg', 'L')
barks.append((tone(c, (.36, .29, .24), .8, 1.1), n, r))

BC = np.concatenate([b[0] for b in barks], 0)
BN = np.concatenate([np.dstack([b[1][..., 0], b[1][..., 1], b[2]]) for b in barks], 0)
to_img(BC).save(f'{OUT}/bark_c.webp', quality=85, method=6)
to_img(BN).save(f'{OUT}/bark_n.webp', quality=85, method=6)
prev = Image.new('RGB', (1024, 512))
for i, b in enumerate(barks): prev.paste(to_img(b[0]).resize((256, 256)), ((i % 4) * 256, (i // 4) * 256))
prev.save(os.path.join(SRC, '_bark.jpg'))
json.dump({'cols': COLS, 'rows': ROWS, 'tiles': meta, 'barkLayers': len(barks)}, open(f'{OUT}/atlas.json', 'w'))
print(meta)
