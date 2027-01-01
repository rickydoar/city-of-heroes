# Offline texture packer for src/detail.
# usage: python3 build_textures.py <shared assets dir> <bake dir> <out dir>
# Writes albedo.jpg and data.jpg (R normal x, G normal y, B roughness) as 4-column grids of 512px layers,
# plus signs.jpg. Layer order must match L in src/detail/geo.ts.
import sys, os, glob, math, random
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

A, B, O = sys.argv[1:4]
os.makedirs(O, exist_ok=True)
S = 512
rng = np.random.default_rng(7)

def load(p, size=S):
    im = Image.open(p).convert('RGB')
    if size: im = im.resize((size, size), Image.LANCZOS)
    return np.asarray(im).astype(np.float32) / 255

def lin(c): return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
def srgb(c):
    c = np.clip(c, 0, 1); return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)
def lum(c): return c @ np.array([0.2126, 0.7152, 0.0722], np.float32)

def blur(a, r):
    # wrap-around gaussian via FFT
    f = np.fft.fftfreq(a.shape[0]); g = np.fft.fftfreq(a.shape[1])
    k = np.exp(-2 * (math.pi * r) ** 2 * (f[:, None] ** 2 + g[None, :] ** 2))
    return np.real(np.fft.ifft2(np.fft.fft2(a) * k)).astype(np.float32)

def noise(r, ry=None):
    n = rng.standard_normal((S, S)).astype(np.float32)
    f = np.fft.fftfreq(S); ry = ry or r
    k = np.exp(-2 * math.pi ** 2 * ((f[:, None] * ry) ** 2 + (f[None, :] * r) ** 2))
    n = np.real(np.fft.ifft2(np.fft.fft2(n) * k)).astype(np.float32)
    return n / n.std()

def fbm(): return noise(40) * 0.5 + noise(12) * 0.3 + noise(3) * 0.2

def h2n(h, k=4.0):
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * k
    dy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * k
    n = np.stack([-dx, dy, np.ones_like(h)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return n * 0.5 + 0.5

layers = []
def add(alb, nrm, rough, ao=None, nstr=1.0):
    if ao is not None: alb = srgb(lin(alb) * (0.35 + 0.65 * ao)[..., None])
    n = (nrm[..., :2] - 0.5) * nstr + 0.5
    layers.append((np.clip(alb, 0, 1), np.clip(np.dstack([n, rough]), 0, 1)))

def neutral(alb, contrast=1.0, chroma=0.0, flat=0.0):
    l = lin(alb); y = lum(l)
    if flat: y = y / (1 - flat + flat * blur(y, 60) / y.mean())
    y = y / y.mean()
    y = np.clip(1 + (y - 1) * contrast, 0.15, 1.9)
    c = l / l.mean((0, 1))
    c = y[..., None] * (1 - chroma) + np.clip(c, 0.1, 2) * chroma
    return srgb(c * 0.5)

def natural(alb, gain=1.0, sat=1.0):
    l = lin(alb) * gain; y = lum(l)[..., None]
    return srgb(y + (l - y) * sat)

def tex(n):
    d = f'{A}/textures/{n}/'
    arm = load(d + 'arm.jpg')
    return load(d + 'albedo.jpg'), load(d + 'normal.jpg'), arm[..., 1], arm[..., 0]

def rr(r, mid, spread=1.0): return np.clip(mid + (r - r.mean()) * spread, 0.05, 1)

def glb(p): return load(glob.glob(f'{B}/{p}')[0], 0)
def crop(a, x0, y0, x1, y1):
    im = Image.fromarray((a[y0:y1, x0:x1] * 255).astype(np.uint8)).resize((S, S), Image.LANCZOS)
    return np.asarray(im).astype(np.float32) / 255
def tileable(a):
    # mirror-blend edges so a crop repeats
    w = np.abs(np.linspace(-1, 1, S)); m = np.clip((np.maximum(w[:, None], w[None, :]) - 0.7) / 0.3, 0, 1)
    if a.ndim == 3: m = m[..., None]
    return a * (1 - m) + np.roll(a, (S // 2, S // 2), (0, 1)) * m

yy, xx = np.mgrid[0:S, 0:S].astype(np.float32) / S

# 0 plaster
a, n, r, o = tex('white_plaster_02'); add(neutral(a, 0.8, 0.1, 0.5), n, rr(r, 0.85), 0.5 + 0.5 * o / o.max())
# 1 cast stone
a, n, r, o = tex('chipped_concrete'); add(neutral(a, 0.9, 0.15, 0.4), n, rr(r, 0.85, 2), o)
# 2 concrete
a, n, r, o = tex('concrete_wall_008'); add(neutral(a, 1.6, 0.1), n, rr(r, 0.8, 1.5), o)
# 3 stucco
a, n, r, o = tex('beige_wall_001'); add(neutral(a, 1.8, 0.1), n, rr(r, 0.88, 1.5), o, 1.6)
# 4 clapboard
a, n, r, o = tex('WoodSiding009'); add(neutral(a, 1.1, 0.05), n, rr(r, 0.6), o, 1.3)
# 5 painted wood
a, n, r, o = tex('white_planks_clean'); add(neutral(a, 1.6, 0.05), n, rr(r, 0.5, 1.5), o, 1.5)
# 6 brick
a, n, r, o = tex('red_brick_03'); add(natural(a, 1.1, 0.95), n, rr(r, 0.85, 0.6), o)
# 7 staves (vertical boards)
a, n, r, o = tex('weathered_brown_planks')
a, n, r, o = [np.rot90(x) for x in (a, n, r, o)]
n = np.dstack([1 - n[..., 1], n[..., 0], n[..., 2]])
add(natural(a, 1.25, 0.75), n, rr(r, 0.85, 0.6), o)
# 8 iron (from the fire escape scan)
ia = tileable(crop(glb('fe_diff.jpg'), 40, 40, 560, 560)); inn = tileable(crop(glb('fe_nor.jpg'), 40, 40, 560, 560))
ir = tileable(crop(glb('fe_arm.jpg'), 40, 40, 560, 560))
add(neutral(ia, 0.7, 0.5, 0.3), inn, rr(ir[..., 1], 0.55, 1.2), None, 0.8)
# 9 galvanized sheet
ga = tileable(crop(glb('duct_diff.jpg'), 20, 340, 265, 452)); gn = tileable(crop(glb('duct_nor.jpg'), 20, 340, 265, 452))
gr = tileable(crop(glb('duct_arm.jpg'), 20, 340, 265, 452))
a, n, r, o = tex('Metal032')
spang = noise(6) * 0.5 + noise(20) * 0.5
add(neutral(a * (1 + 0.05 * spang)[..., None] * (0.85 + 0.3 * ga / ga.mean()), 1.2, 0.2, 0.5), n + (gn - 0.5) * 0.3, rr(gr[..., 1] + r * 0.5 + spang * 0.05, 0.42, 1.5))
# 10 rust
a, n, r, o = tex('rust_coarse_01'); add(natural(a, 0.9, 0.7), n, rr(r, 0.8), o)
# 11 canvas
a, n, r, o = tex('cotton_jersey')
weave = (np.sin(xx * math.pi * 256) * np.sin(yy * math.pi * 256)) * 0.5
fold = noise(30, 60) * 0.5 + noise(8, 40) * 0.3
h = fold * 1.2 + weave * 0.05
add(srgb(np.repeat((0.5 * (1 + 0.07 * fold + 0.05 * fbm() + 0.03 * weave))[..., None], 3, -1) * (lum(lin(a)) / lum(lin(a)).mean())[..., None]), h2n(h, 6), rr(r, 0.85))
# 12 clay tile
a, n, r, o = tex('clay_roof_tiles_02'); add(natural(a, 0.85, 0.8), n, rr(r, 0.8), o)
# 13 glazed tile (neutral)
add(neutral(a, 0.8, 0.0), n, rr(r, 0.35, 1.5), o)
# 14 corrugated
a, n, r, o = tex('corrugated_iron_02'); add(neutral(a, 0.9, 0.3), n, rr(r, 0.5), o)
# 15 shingle
a, n, r, o = tex('grey_roof_01'); add(neutral(a, 0.8, 0.3), n, rr(r, 0.9), o)
# 16 louver
t = (yy * 16) % 1.0
h = t * 1.0
frame = ((xx < 0.04) | (xx > 0.96) | (yy < 0.04) | (yy > 0.96)).astype(np.float32)
h = h * (1 - frame) + frame
shade = (0.25 + 0.75 * t ** 1.5) * (1 - frame) + frame
g = 1 + 0.08 * fbm()
add(srgb(np.repeat((0.5 * shade * g)[..., None], 3, -1)), h2n(blur(h, 1), 5), np.full_like(h, 0.5) + 0.1 * fbm())
# 17 fan grille
cx, cy = xx - 0.5, yy - 0.5; rad = np.hypot(cx, cy); ang = np.arctan2(cy, cx)
inside = rad < 0.45
blade = (((ang / (2 * math.pi) * 5 + rad * 1.6) % 1.0) < 0.55) & inside
ring = (np.abs(((rad * 22) % 1.0) - 0.5) < 0.13) & inside
spoke = (np.abs(((ang / (2 * math.pi) * 8) % 1.0) - 0.5) * rad < 0.012) & inside
hub = rad < 0.08
v = np.where(inside, 0.04, 1.0).astype(np.float32)
v = np.where(blade, 0.22 + 0.2 * rad, v); v = np.where(ring | spoke, 0.55, v); v = np.where(hub, 0.5, v)
rim = (rad > 0.45) & (rad < 0.48); v = np.where(rim, 0.7, v)
h = np.where(inside, 0.0, 1.0) + (ring | spoke) * 0.6 + hub * 0.7 + blade * 0.2
add(srgb(np.repeat((0.5 * v * g)[..., None], 3, -1)), h2n(blur(h.astype(np.float32), 1.2), 4), np.where(inside, 0.6, 0.45).astype(np.float32))
# 18 interior (seen through glass): curtains, blinds, dim room. 2x2 variants
img = np.zeros((S, S, 3), np.float32)
H = S // 2; y2, x2 = np.mgrid[0:H, 0:H].astype(np.float32) / H
for i in range(4):
    room = np.zeros((H, H, 3), np.float32) + np.array([0.10, 0.085, 0.07]) * (0.5 + 0.8 * (1 - y2))[..., None]
    room += (np.exp(-((x2 - 0.5) ** 2 + (y2 - 0.25) ** 2) * 12) * 0.25)[..., None] * np.array([1, 0.8, 0.55])
    room[(y2 > 0.62) & (x2 > 0.2) & (x2 < 0.75)] *= 0.5
    room[(y2 > 0.3) & (y2 < 0.5) & (x2 > 0.55) & (x2 < 0.8)] *= 1.8
    folds = 0.75 + 0.25 * np.sin(x2 * 60 + i)
    cur = np.array([[0.55, 0.5, 0.42], [0.5, 0.5, 0.5], [0.45, 0.36, 0.3], [0.6, 0.58, 0.55]])[i]
    if i in (0, 2):
        wdt = 0.22 if i == 0 else 0.36
        m = ((x2 < wdt) | (x2 > 1 - wdt * 0.8))[..., None]
        room = np.where(m, cur * folds[..., None], room)
    else:
        drop = 0.45 if i == 1 else 0.8
        slat = 0.7 + 0.3 * ((y2 * 40) % 1.0)
        room = np.where((y2 < drop)[..., None], cur * slat[..., None], room)
    room *= (0.6 + 0.4 * np.minimum(1, np.minimum.reduce([x2, 1 - x2, y2, 1 - y2]) * 8))[..., None]
    img[(i // 2) * H:(i // 2 + 1) * H, (i % 2) * H:(i % 2 + 1) * H] = room
add(srgb(img), h2n(np.zeros((S, S), np.float32)), np.full((S, S), 0.08, np.float32))

def baked(name, box, fill=(0.03, 0.03, 0.03)):
    out = []
    for m, f in (('albedo', fill), ('normal', (0.5, 0.5, 1)), ('arm', (0.3, 0.6, 0))):
        im = Image.open(f'{B}/{name}_{m}.png').convert('RGBA').crop(box).resize((S, S), Image.LANCZOS)
        q = np.asarray(im).astype(np.float32) / 255
        out.append(q[..., :3] * q[..., 3:] + np.array(f, np.float32) * (1 - q[..., 3:]))
    return out
# 19, 20, 21 air conditioner
for nm, box in (('exterior_aircon_unit_front', (16, 6, 628, 400)), ('exterior_aircon_unit_rusted_front', (16, 6, 628, 400)), ('exterior_aircon_unit_side', (32, 4, 204, 404))):
    a, n, q = baked(nm, box); add(a, n, q[..., 1], q[..., 0])
# 22 grime: R macro, G streaks, B speckle (stored raw in albedo slot; decoded as sRGB in shader)
st = noise(2.5, 50) * 0.6 + noise(8, 90) * 0.6
gm = np.dstack([fbm(), st, noise(1.5) * 0.6 + noise(6) * 0.6])
add(np.clip(gm * 0.22 + 0.5, 0, 1), h2n(gm[..., 0], 3), np.clip(0.5 + gm[..., 1] * 0.2, 0, 1))
# 23 granite
a, n, r, o = tex('Granite002A'); add(neutral(a, 0.6, 0.3), n, rr(r, 0.3, 3), o)
# 24 ashlar
a, n, r, o = tex('white_sandstone_blocks_02'); add(neutral(a, 0.8, 0.2), n, rr(r, 0.8, 0.8), o)
# 25 bitumen
a, n, r, o = tex('bitumen'); add(neutral(a, 0.7, 0.5), n, rr(r, 0.9), o)
# 26 bar grating
gx = ((xx * 32) % 1.0 < 0.3); gy = ((yy * 6) % 1.0 < 0.08)
h = (gx | gy).astype(np.float32)
v = 0.12 + 0.88 * h
add(srgb(np.repeat((0.5 * v * g)[..., None], 3, -1)), h2n(blur(h, 1), 3), np.full_like(h, 0.6))
# 27 foliage
f = noise(5) + noise(14) * 0.7 + noise(2) * 0.5
leaf = np.clip(0.5 + f * 0.3, 0.05, 1.2)
col = np.array([0.07, 0.12, 0.035], np.float32) * leaf[..., None] * (1 + 0.3 * noise(20))[..., None]
add(srgb(col), h2n(f, 2.5), np.full_like(f, 0.7))
# 28 solar cells
cell = (((xx * 6) % 1.0 > 0.03) & ((yy * 10) % 1.0 > 0.04)).astype(np.float32)
bus = (((xx * 18) % 1.0) < 0.03).astype(np.float32)
col = np.where(cell[..., None] > 0, np.array([0.02, 0.03, 0.06]) + bus[..., None] * 0.05, np.array([0.25, 0.26, 0.28]))
add(srgb(col.astype(np.float32)), h2n(np.zeros((S, S), np.float32)), np.full((S, S), 0.12, np.float32))

rows = math.ceil(len(layers) / 4)
for k, nm in ((0, 'albedo.jpg'), (1, 'data.jpg')):
    sheet = np.zeros((rows * S, 4 * S, 3), np.float32)
    for i, L in enumerate(layers):
        sheet[(i // 4) * S:(i // 4 + 1) * S, (i % 4) * S:(i % 4 + 1) * S] = L[k]
    Image.fromarray((sheet * 255 + 0.5).astype(np.uint8)).save(f'{O}/{nm}', quality=88 if k == 0 else 90, subsampling=0 if k else 2)
print(len(layers), 'layers')

# ---------- signs: 2048x2048 atlas.
# 0-15 tall blades 128x512 (y 0), 16-47 small blades 128x256 (y 512), 48-79 fascia 512x128 (y 1024).
# Small blades and fascia follow the 32 invented storefronts of the world's shop table, so one record drives all three.
F = '/usr/share/fonts/truetype/'
FONTS = {'serif': 'croscore/Tinos-Bold.ttf', 'sans': 'croscore/Arimo-Bold.ttf', 'italic': 'croscore/Tinos-BoldItalic.ttf',
         'light': 'liberation/LiberationSans-Regular.ttf', 'cjk': 'wqy/wqy-microhei.ttc'}
def font(k, s): return ImageFont.truetype(F + FONTS[k], s)
SHOPS = [
    ('FOG LINE COFFEE', 0, 'sans', '#23302b', '#e8dcc0', 1), ('Harbor & Pine Bakery', 0, 'italic', '#5a2a22', '#f0e2c8', 1),
    ('TIDEWATER DELI', 1, 'sans', '#7a2420', '#f4ecd8', 1), ('Osteria Lanterna', 1, 'serif', '#1f2a24', '#d8b878', 1),
    ('MARLOW BOOKS', 2, 'serif', '#1e2c44', '#e6d6b0', 1), ('CORNER MARKET', 3, 'sans', '#2c5a34', '#f2e6a0', 1),
    ('The Brass Anchor', 4, 'serif', '#1a1a1c', '#c9a45a', 0), ('NORTHPOINT PHARMACY', 3, 'sans', '#e8e6e0', '#a3262a', 0),
    ('Juniper Florist', 2, 'italic', '#3e4a3a', '#f0e8dc', 1), ('PACIFIC TAILORS', 2, 'serif', '#2a2622', '#d9c7a0', 0),
    ('SALTBOX RAMEN', 1, 'sans', '#202020', '#e8e0d0', 1), ('BAYVIEW CLEANERS', 2, 'sans', '#dfe6ea', '#23467a', 0),
    ('Little Fern Cafe', 0, 'italic', '#e9e1cf', '#3a4a36', 1), ('KEARNY WINE BAR', 4, 'serif', '#4a1c26', '#e8cfa0', 1),
    ('MISSION OPTICAL', 2, 'light', '#f0f0ee', '#222222', 0), ('GOLDEN CRUMB', 0, 'sans', '#b8862e', '#2a1c10', 1),
    ('Taqueria Sol', 1, 'italic', '#a8442a', '#f6e7c1', 1), ('ALDER & ASH', 2, 'light', '#2b2b2b', '#e0e0e0', 0),
    ('UNION HARDWARE', 3, 'sans', '#8a3a1e', '#f0e0c0', 0), ('Blue Door Bistro', 1, 'serif', '#24406a', '#f0ead8', 1),
    ('MERIDIAN TRUST', 5, 'serif', '#1c1e22', '#c8a860', 0), ('HALCYON CAPITAL', 5, 'light', '#30343a', '#e8e8e8', 0),
    ('ONE HARBOR PLAZA', 5, 'serif', '#3a3632', '#e0d4bc', 0), ('SUMMIT SAVINGS', 5, 'sans', '#1e3a5a', '#ffffff', 0),
    ('金龍酒家 GOLDEN DRAGON', 1, 'cjk', '#8e1c18', '#f2c85a', 1), ('福記茶莊 TEA HOUSE', 0, 'cjk', '#1f5a44', '#f0e0b0', 1),
    ('永安藥房 HERBS', 3, 'cjk', '#e8dcc0', '#8e1c18', 1), ('美華餅家 BAKERY', 0, 'cjk', '#c89a2a', '#6a1410', 1),
    ('新華市場 MARKET', 3, 'cjk', '#1e4a7a', '#ffffff', 1), ('寶光珠寶 JEWELRY', 2, 'cjk', '#1a1a1a', '#e0b850', 0),
    ('PIZZA VESUVIA', 1, 'serif', '#f0ece0', '#a02020', 1), ('Caffe Notte', 0, 'italic', '#203a2c', '#e8d8b0', 1),
]
SHORT = ['COFFEE', 'BAKERY', 'DELI', 'OSTERIA', 'BOOKS', 'MARKET', 'PUB', 'PHARMACY', 'FLOWERS', 'TAILOR', 'RAMEN', 'CLEANERS', 'CAFE', 'WINE',
         'OPTICAL', 'BAKERY', 'TACOS', 'GOODS', 'HARDWARE', 'BISTRO', 'BANK', 'OFFICES', 'LOBBY', 'SAVINGS', '酒家', '茶莊', '藥房', '餅家', '市場', '珠寶', 'PIZZA', 'CAFFE']
sheet = Image.new('RGB', (2048, 2048), (40, 40, 40)); mask = Image.new('L', (2048, 2048), 0)
d, m = ImageDraw.Draw(sheet), ImageDraw.Draw(mask)
def fit(text, k, w, h, s=160):
    while s > 8:
        f = font(k, s); b = d.textbbox((0, 0), text, font=f)
        if b[2] - b[0] <= w and b[3] - b[1] <= h: return f
        s -= 2
    return font(k, 8)
def text(x, y, t, f, fg):
    b = d.textbbox((0, 0), t, font=f); p = (x - (b[0] + b[2]) / 2, y - (b[1] + b[3]) / 2)
    d.text(p, t, font=f, fill=fg); m.text(p, t, font=f, fill=255)
def panel(x, y, w, h, bg, fg):
    d.rectangle([x, y, x + w - 1, y + h - 1], fill=bg); d.rectangle([x + 7, y + 7, x + w - 8, y + h - 8], outline=fg, width=3)
def rgb(h): return tuple(int(h[i:i + 2], 16) for i in (1, 3, 5))
tall = ['HOTEL', 'BAR', 'CAFE', 'DELI', 'BOOKS', 'PARK', 'DINER', 'JAZZ', 'INN', 'RAMEN', '金龍酒家', '福記茶莊', '永安藥房', '美華餅家', '新華市場', '寶光珠寶']
pal = [('#5a1a1a', '#f0d8a0'), ('#1a2a3a', '#f0f0f0'), ('#e8e0c8', '#8a1a1a'), ('#1a1a1a', '#f0b040'), ('#1f3a2c', '#ecdcb0')]
for i, t in enumerate(tall):
    cj = i >= 10
    bg, fg = (SHOPS[24 + i - 10][3], SHOPS[24 + i - 10][4]) if cj else pal[i % 5]
    x = i * 128; panel(x, 0, 128, 512, bg, fg)
    step = min(112, 470 / len(t)); f = font('cjk' if cj else ('serif' if i % 2 else 'sans'), int(min(96, step * 0.92)))
    for j, ch in enumerate(t): text(x + 64, 256 + (j - (len(t) - 1) / 2) * step, ch, f, fg)
for i, (name, trade, fk, bg, fg, awn) in enumerate(SHOPS):
    x, y = (i % 16) * 128, 512 + (i // 16) * 256
    panel(x, y, 128, 256, bg, fg); t = SHORT[i]
    if fk == 'cjk':
        f = font('cjk', 84)
        for j, ch in enumerate(t): text(x + 64, y + 82 + j * 92, ch, f, fg)
    else:
        words = name.upper().replace('&', '').split()
        text(x + 64, y + 112, t, fit(t, fk if fk != 'light' else 'sans', 100, 48), fg)
        sub = words[0] if words[0] != t and words[0] != 'THE' else (words[-1] if words[-1] != t else 'EST. 1952')
        text(x + 64, y + 160, sub, fit(sub, 'sans', 84, 18), fg)
        d.line([x + 34, y + 140, x + 94, y + 140], fill=fg, width=2)
    x, y = (i % 4) * 512, 1024 + (i // 4) * 128
    panel(x, y, 512, 128, bg, fg); text(x + 256, y + 64, name, fit(name, fk, 450, 60), fg)
q = np.asarray(sheet).astype(np.float32) / 255
big = np.tile(fbm(), (4, 4)); streak = np.tile(st, (4, 4)); fine = np.tile(noise(1.2), (4, 4))
q = q * (1 + 0.06 * big + 0.04 * streak + 0.02 * fine)[..., None] * 0.92 + 0.03
Image.fromarray((np.clip(q, 0, 1) * 255).astype(np.uint8)).save(f'{O}/signs.jpg', quality=88)
mask.resize((1024, 1024), Image.LANCZOS).save(f'{O}/signmask.jpg', quality=85)
with open(os.path.join(os.path.dirname(__file__), '../../../src/detail/shops.ts'), 'w') as fh:
    fh.write('// Generated by dev/detail/tools/build_textures.py. trade: 0 cafe, 1 restaurant, 2 retail, 3 market, 4 bar, 5 lobby.\n')
    fh.write('export interface ShopRec { trade: number; bg: number; fg: number; awning: boolean; tall: number }\n')
    fh.write('export const SHOPS: ShopRec[] = [\n')
    tallmap = [2, 2, 3, 6, 4, -1, 1, -1, -1, -1, 9, -1, 2, 1, -1, 2, 6, -1, -1, 6, -1, -1, 0, -1, 10, 11, 12, 13, 14, 15, 6, 2]
    for i, (name, trade, fk, bg, fg, awn) in enumerate(SHOPS):
        fh.write(f'  {{ trade: {trade}, bg: 0x{bg[1:]}, fg: 0x{fg[1:]}, awning: {"true" if awn else "false"}, tall: {tallmap[i]} }}, // {name}\n')
    fh.write('];\n')
