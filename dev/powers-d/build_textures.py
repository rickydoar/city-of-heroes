"""Pack CC0 scans and flipbooks into public/powers/d. python3 build_textures.py <src_root> <out>"""
import sys, os, glob, numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage
SRC, OUT = sys.argv[1], sys.argv[2]
rng = np.random.default_rng(11)
def find(p): return sorted(glob.glob(f'{SRC}/**/{p}', recursive=True))[0]
def load(p, n=None):
    im = Image.open(find(p)).convert('RGB')
    return im.resize((n, n), Image.LANCZOS) if n else im
def arr(im): return np.asarray(im).astype(np.float32) / 255
def img(a): return Image.fromarray((np.clip(a, 0, 1) * 255 + .5).astype(np.uint8))
def save(a, name, q=86):
    im = a if isinstance(a, Image.Image) else img(a)
    if name.endswith('.png'): im.save(f'{OUT}/{name}', optimize=True)
    else: im.save(f'{OUT}/{name}', quality=q, subsampling=0 if 'nor' in name or 'fx' in name else 2)
def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def norm(a, lo=1, hi=99):
    l, h = np.percentile(a, [lo, hi]); return np.clip((a - l) / (h - l + 1e-9), 0, 1)
def fbm(n, base=4, octaves=6, gain=0.5, aniso=1.0):
    fy = np.fft.fftfreq(n)[:, None] * n; fx = np.fft.fftfreq(n)[None, :] * n
    f = np.sqrt((fx * aniso) ** 2 + fy ** 2)
    amp = np.where(f >= base * 0.7, 1 / np.maximum(f, 1) ** (1 + gain * 1.6), 0); amp[f > base * 2 ** octaves] = 0
    ph = rng.normal(size=(n, n)) + 1j * rng.normal(size=(n, n))
    return norm(np.real(np.fft.ifft2(ph * amp)))
def grade(a, sat=0.62, target=0.36):
    l = a @ np.array([.3, .59, .11], np.float32)
    a = l[..., None] + (a - l[..., None]) * sat
    return a * (target / max(l.mean(), .05))

# ---- rock scan atlas (order must match build_rocks.py)
SCANS = ['namaqualand_boulder_03', 'namaqualand_boulder_04', 'boulder_01', 'namaqualand_boulder_06',
         'namaqualand_boulder_02', 'namaqualand_boulder_05', 'rock_07', 'namaqualand_cliff_01']
N = 1024
for kind, fn in (('diff', 'scan_albedo.jpg'), ('nor_gl', 'scan_normal.jpg'), ('arm', 'scan_arm.jpg')):
    A = Image.new('RGB', (N * 4, N * 2))
    for i, s in enumerate(SCANS):
        im = load(f'{s}_{kind}_*.jpg', N)
        if kind == 'diff': im = img(grade(arr(im), 0.6, 0.34))
        A.paste(im, ((i % 4) * N, (i // 4) * N))
    if kind == 'arm': A = A.resize((N * 2, N), Image.LANCZOS)
    save(A, fn, 84)

def pbr(name, diff, nor, arm=None, ao=None, rough=None, n=1024, sat=0.7, target=None):
    m = 512 if name in ('sand', 'rubble', 'asphalt', 'dirt') else n
    d = arr(load(diff, n))
    if target: d = grade(d, sat, target)
    save(d, f'{name}_albedo.jpg')
    save(load(nor, m), f'{name}_normal.jpg')
    if arm: save(load(arm, m), f'{name}_arm.jpg')
    else:
        o = arr(load(ao, m))[..., 0]; r = arr(load(rough, m))[..., 0]
        save(np.dstack([o, r, np.zeros_like(o)]), f'{name}_arm.jpg')
pbr('rock', 'rock_face_03/diff.jpg', 'rock_face_03/nor.jpg', ao='rock_face_03/ao.jpg', rough='rock_face_03/rough.jpg', sat=.6, target=.34)
pbr('concrete', 'chipped_concrete/albedo.jpg', 'chipped_concrete/normal.jpg', 'chipped_concrete/arm.jpg', sat=.5, target=.4)
pbr('asphalt', 'asphalt_02_diff_*', 'asphalt_02_nor_gl_*', 'asphalt_02_arm_*')
pbr('dirt', 'dry_ground_rocks/diffuse_*', 'dry_ground_rocks/nor_gl_*', 'dry_ground_rocks/arm_*', sat=.65, target=.36)
pbr('sand', 'gravelly_sand/diff.jpg', 'gravelly_sand/nor.jpg', ao='gravelly_sand/ao.jpg', rough='gravelly_sand/rough.jpg', sat=.6, target=.5)
pbr('rubble', 'rubble_diff_*', 'rubble_nor_gl_*', 'rubble_arm_*', sat=.5, target=.4)
save(load('Lava004/emissive.jpg', 1024), 'lava_emit.jpg')

# ---- noise
n = 512
a = fbm(n, 3, 7)
r = norm(sum((1 - np.abs(fbm(n, 4 * 2 ** o, 3) * 2 - 1)) ** 2 * .5 ** o for o in range(4)))
save(np.dstack([a, r, fbm(n, 10, 5, .6)]), 'noise.png')

# ---- flipbooks: 16x16 cells of 128, four 64-frame clips
def frames(p, cx, cy):
    im = Image.open(find(p)).convert('RGBA'); w, h = im.size[0] / cx, im.size[1] / cy
    return [im.crop((round(x * w), round(y * h), round((x + 1) * w), round((y + 1) * h))) for y in range(cy) for x in range(cx)]
C = 128
yy, xx = (np.mgrid[0:C, 0:C] + .5) / C * 2 - 1
win = ss(1.0, .82, np.maximum(abs(xx), abs(yy)))
def cell(im): return arr(im.resize((C, C), Image.LANCZOS))
def atlas(clips):
    A = np.zeros((C * 16, C * 16, 3), np.float32)
    for k, clip in enumerate(clips):
        for i, c in enumerate(clip):
            j = k * 64 + i; A[(j // 16) * C:(j // 16 + 1) * C, (j % 16) * C:(j % 16 + 1) * C] = c * win[..., None]
    return A
def smoke_cell(c, gain=1.0):
    al = np.clip(c[..., 3] * gain, 0, 1); l = c[..., :3].mean(-1)
    l = np.where(c[..., 3] > .02, l, .4)
    l = np.clip((l - .15) / .5, 0, 1)
    # B: thickness proxy for self shadowing
    th = ndimage.gaussian_filter(al, 6)
    return np.dstack([l, al, th])
cloud = [smoke_cell(cell(f)) for f in frames('Cloud01_8x8.png', 8, 8)]
wisp = [smoke_cell(cell(f), 1.4) for f in frames('smoke_wispy_b.webp', 8, 8)]
ex = [cell(f) for f in frames('Explosion02HD_5x5.png', 5, 5)]
def ex_smoke(c):
    l = c[..., :3].mean(-1); heat = np.clip((c[..., 0] - c[..., 2]) * 2.5, 0, 1)
    l2 = np.clip(l * 2.2, 0, 1) * (1 - heat * .5)
    l2 = np.where(c[..., 3] > .02, l2, .4)
    return np.dstack([l2, c[..., 3], ndimage.gaussian_filter(c[..., 3], 6)])
def resample(fr, k=64):
    out = []
    for i in range(k):
        t = i / (k - 1) * (len(fr) - 1); j = int(t); f = t - j
        out.append(fr[j] * (1 - f) + fr[min(j + 1, len(fr) - 1)] * f)
    return out
burst = resample([smoke_cell(cell(f)) for f in frames('dust_burst_sim.webp', 5, 5)])
# billow: cloud eroded over time by noise, denser core
nz = fbm(C, 3, 5)
billow = []
for i, c in enumerate(cloud):
    t = i / 63; m = np.roll(nz, i, 0)
    al = np.clip(c[..., 1] * 1.25 - ss(.2, 1, t) * (1 - m) * .9, 0, 1)
    billow.append(np.dstack([c[..., 0], al, ndimage.gaussian_filter(al, 6)]))
save(atlas([cloud, wisp, burst, billow]), 'fx_smoke.jpg', 90)

def heat(c): 
    l = (c[..., :3] @ np.array([.45, .45, .1], np.float32)) * c[..., 3]; return l
def fire_cell(l, g=1.0):
    l = np.clip(l * g, 0, 1); return np.dstack([l, l, l])
fb1 = [fire_cell(heat(cell(f))) for f in frames('FireBall02_8x8.png', 8, 8)]
fb2 = [fire_cell(heat(cell(f)), 1.5) for f in frames('FireBall04_8x8.png', 8, 8)]
fl = [fire_cell(heat(cell(f))) for f in frames('Flame02_16x4.png', 16, 4)]
exh = [fire_cell(heat(cell(f)), 1.3) for f in frames('explosion_air_emissive.webp', 8, 8)[:40]]
exh = resample(exh)
save(atlas([fb1, fb2, fl, exh]), 'fx_fire.jpg', 90)

# ---- decal masks 2x2 of 1024: R coverage, G crack depth, B height
S = 1024
yy, xx = (np.mgrid[0:S, 0:S] + .5) / S * 2 - 1
R = np.sqrt(xx * xx + yy * yy); ANG = np.arctan2(yy, xx)
def crack_lines(starts, steps, width, branch=.06):
    im = Image.new('L', (S, S), 0); d = ImageDraw.Draw(im)
    stack = list(starts)
    while stack:
        x, y, a, w, n = stack.pop()
        for _ in range(n):
            a += rng.normal(0, .2); L = S * .012
            nx, ny = x + np.cos(a) * L, y + np.sin(a) * L
            d.line([(x, y), (nx, ny)], fill=255, width=max(1, int(w)))
            x, y = nx, ny; w *= .975
            if w < .8: break
            if rng.random() < branch: stack.append((x, y, a + rng.choice([-1, 1]) * rng.uniform(.4, 1.1), w * .6, n // 2))
    m = arr(im)
    # roughen with noise displacement
    dx = (fbm(S, 24, 4) - .5) * 10; dy = (fbm(S, 24, 4) - .5) * 10
    gy, gx = np.mgrid[0:S, 0:S]
    return ndimage.map_coordinates(m, [gy + dy, gx + dx], order=1)
def warp(m, amt):
    dx = (fbm(S, 8, 5) - .5) * amt; dy = (fbm(S, 8, 5) - .5) * amt
    gy, gx = np.mgrid[0:S, 0:S]; return ndimage.map_coordinates(m, [gy + dy, gx + dx], order=1)
c0 = S / 2
w1, w2, f = fbm(S, 4, 7), fbm(S, 6, 6), fbm(S, 32, 4)
cr = crack_lines([(c0 + np.cos(a) * 60, c0 + np.sin(a) * 60, a, rng.uniform(6, 12), 40) for a in np.linspace(0, 6.28, 10)[:-1] + rng.normal(0, .2, 9)], 40, 12)
ring = crack_lines([(c0 + np.cos(a) * rr, c0 + np.sin(a) * rr, a + 1.57, 4, 10) for a in rng.uniform(0, 6.28, 9) for rr in [rng.uniform(120, 300)]], 14, 6, .03)
cr = np.maximum(cr, ring)
core = ss(.42, .26, R + (w1 - .5) * .3 + (f - .5) * .08)
halo = ss(.95, .3, R + (w2 - .5) * .5 + (f - .5) * .2)
near = ndimage.gaussian_filter(cr, 10)
cov = np.clip(np.maximum(core, np.maximum(cr, near * 2.2)) + halo * .35 * f, 0, 1) * ss(1, .85, R)
ca = arr(Image.open(find('crack.webp')).convert('RGBA').resize((S, S)))[..., 3]
d0 = np.dstack([np.maximum(cov * .85, ca), np.maximum(np.maximum(cr * .7, ca), core * ss(.3, .05, R + (w1 - .5) * .2) * .8), f * .5 + w1 * .5])
# scorch
streak = ndimage.gaussian_filter1d(rng.random(720), 3, mode='wrap'); streak = norm(streak)
st = streak[((ANG + np.pi) / (2 * np.pi) * 719).astype(int)]
m = ss(.95, .15, R + (w1 - .5) * .5 - st * .25 + (f - .5) * .15)
sa = arr(Image.open(find('scorch.webp')).convert('RGBA').resize((S, S)))
se = arr(Image.open(find('scorch_e.webp')).convert('RGBA').resize((S, S)))
d1 = np.dstack([sa[..., 3], np.clip(se[..., 0] * se[..., 3] * 1.6, 0, 1), f])
# fissure along y
off = (fbm(S, 3, 5)[:, 100] - .5)[:, None] * .3 + (f[:, 300:301] - .5) * .04
dist = np.abs(xx - off)
taper = ss(1, .6, np.abs(yy))
wid = (.025 + .07 * w2[:, 500:501] + .03 * (f - .5)) * taper
coref = 1 - ss(wid * .6, wid + .01, dist)
br = crack_lines([(c0 + off[int(y), 0] * c0, y, rng.choice([0, np.pi]) + rng.normal(0, .6), 8, 22) for y in rng.uniform(150, 870, 26)], 22, 8)
halo = ss(.75, .1, dist + (w1 - .5) * .5 + (f - .5) * .15) * taper
d2 = np.dstack([np.clip(np.maximum(coref, br) + halo * .85, 0, 1) * ss(1, .85, np.abs(xx)), np.maximum(coref, br * .8), f * .5 + w2 * .5])
# sand swirl
sw = .5 + .5 * np.sin(ANG * 4 + R * 18 + w1 * 5)
m = ss(.95, .55, R + (w1 - .5) * .35 + (f - .5) * .1)
d3 = np.dstack([m, ss(.7, 0, R) * .8, np.clip(sw * .6 + f * .4, 0, 1)])
save(np.vstack([np.hstack([d0, d1]), np.hstack([d2, d3])]), 'decals.jpg', 88)
print('ok')
