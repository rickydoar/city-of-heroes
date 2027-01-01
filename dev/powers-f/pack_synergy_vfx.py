"""Packs the synergy flipbook atlases and ground masks from the project's CC0 VFX library.
python3 dev/powers-f/pack_synergy_vfx.py <library root with vfx/ and textures/>
"""
import os, sys
import numpy as np
from PIL import Image
from scipy import ndimage

SRC = sys.argv[1]
OUT = os.path.join(os.path.dirname(__file__), '../../public/powers/f')
FB = os.path.join(SRC, 'vfx/flipbooks')


def load(p, mode='RGB'):
    return np.asarray(Image.open(p).convert(mode)).astype(np.float32) / 255


def frames(name, n=8, mode='RGB'):
    a = load(f'{FB}/{name}.webp', mode)
    h, w = a.shape[0] // n, a.shape[1] // n
    return [a[(i // n) * h:(i // n + 1) * h, (i % n) * w:(i % n + 1) * w] for i in range(n * n)]


def rs(a, s):
    ch = [np.asarray(Image.fromarray(a[..., i]).resize((s, s), Image.LANCZOS)) for i in range(a.shape[-1])]
    return np.clip(np.stack(ch, -1), 0, 1)


def save(a, name, q=90):
    Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)).save(f'{OUT}/{name}', quality=q, subsampling=0)


def bleed(c, a):
    """Spread colour into empty texels so filtering leaves no fringe."""
    m = (a > 0.08).astype(np.float32)
    if m.sum() < 10: return c
    w = ndimage.gaussian_filter(m, 6) + 1e-4
    out = c.copy()
    for i in range(c.shape[-1]):
        b = ndimage.gaussian_filter(c[..., i] * m, 6) / w
        b = np.where(w > 0.01, b, c[..., i][m > 0].mean())
        out[..., i] = np.where(m > 0, c[..., i], b)
    return out


def pick(fr, k=32, last=None):
    last = len(fr) - 1 if last is None else last
    return [fr[int(round(i * last / (k - 1)))] for i in range(k)]


# Volume atlas: 8 sheets of 32 frames (8x4), 160 px each, laid out 2 across and 4 down.
# A = (right, top, opacity)  B = (left, bottom, front) for six-way sheets 0-3
# A = (shade, heat, opacity) B = (0, 0, 0) for sheets 4-7
S = 160
A = np.zeros((16 * S, 16 * S, 3), np.float32); B = np.zeros_like(A)


def put(sheet, fa, fb=None):
    ox, oy = (sheet % 2) * 8 * S, (sheet // 2) * 4 * S
    for i in range(32):
        x, y = ox + (i % 8) * S, oy + (i // 8) * S
        A[y:y + S, x:x + S] = rs(fa[i], S)
        if fb: B[y:y + S, x:x + S] = rs(fb[i], S)


for s, n in enumerate(['smoke_puff', 'dust_impact', 'dust_ring', 'smoke_column']):
    P, N = frames(n, 8, 'RGBA'), frames(n, 8)
    if n == 'smoke_column': P, N = P[::2], N[::2]
    else: P, N = pick(P, last=60), pick(N, last=60)
    fa, fb = [], []
    for p, q in zip(P, N):
        c = bleed(np.concatenate([p[..., :2], q], -1), p[..., 3])
        fa.append(np.stack([c[..., 0], c[..., 1], p[..., 3]], -1)); fb.append(c[..., 2:])
    put(s, fa, fb)


def heat_of(c):
    return np.clip(c[..., 0] * 0.35 + c[..., 1] * 0.45 + c[..., 2] * 0.3, 0, 1)


for s, n in ((4, 'explosion_air'), (5, 'explosion_ground')):
    C, E = pick(frames(n, 8, 'RGBA'), last=60), pick(frames(n + '_emissive'), last=60)
    fa = []
    for c, e in zip(C, E):
        h = heat_of(e)
        shade = np.clip(c[..., 2] * 1.6, 0, 1) * (1 - np.clip(h * 2, 0, 1)) + 0.25 * np.clip(h * 2, 0, 1)
        sh = bleed(shade[..., None], c[..., 3])[..., 0]
        fa.append(np.stack([sh, h, c[..., 3]], -1))
    put(s, fa)


def resample(fr):
    out = []
    for i in range(32):
        t = i * 24 / 31; a = int(t); b = min(24, a + 1); f = t - a
        out.append(fr[a] * (1 - f) + fr[b] * f)
    return out


fa = []
for c in frames('explosion_hd', 5, 'RGBA'):
    warm = np.clip((c[..., 0] - c[..., 2]) * 2.2, 0, 1)
    white = np.clip((c[..., 1] - 0.7) * 4, 0, 1)
    h = np.clip(np.maximum(warm, white) * (0.25 + 0.85 * c[..., 1]), 0, 1)
    sh = bleed(np.clip(c[..., 2] * 2.2, 0, 1)[..., None] * (1 - h[..., None]) + 0.2 * h[..., None], c[..., 3])[..., 0]
    fa.append(np.stack([sh, h, c[..., 3]], -1))
put(6, resample(fa))
fa = []
for c in frames('dust_burst_sim', 5, 'RGBA'):
    sh = bleed(np.clip(c[..., :1] * 1.5, 0, 1), c[..., 3])[..., 0]
    fa.append(np.stack([sh, np.zeros_like(sh), c[..., 3]], -1))
put(7, resample(fa))
save(A, 'syn_vol_a.jpg', 88); save(B[:8 * S], 'syn_vol_b.jpg', 85)


def grid(fr, s=128):
    return np.concatenate([np.concatenate([rs(fr[r * 8 + c][..., None], s)[..., 0] for c in range(8)], 1) for r in range(8)], 0)


def crop(f, x0, x1, y0, y1):
    h, w = f.shape[:2]
    return f[int(y0 * h):int(y1 * h), int(x0 * w):int(x1 * w)]


# Emission atlas, one flipbook per channel. Left half: blaze, fireball, hot fireball. Right half: flame, sparks, wisps.
blaze = grid([heat_of(crop(f, 0.12, 0.88, 0.05, 0.95)) for f in frames('fire_blaze')])
fb1 = grid([heat_of(f) for f in frames('fireball_b')])
fb2 = grid([heat_of(f) for f in frames('fireball_a')])
fl = load(f'{FB}/fire_flame_a.webp', 'RGBA')
fl = [heat_of(fl[(i // 16) * 256:(i // 16 + 1) * 256, (i % 16) * 128:(i % 16 + 1) * 128, :3]) for i in range(64)]
sp = frames('sparks_burst')
sp = [heat_of(sp[int(i * 44 / 63)]) for i in range(64)]
wi = [np.clip(f[..., 3] * 1.3, 0, 1) for f in frames('smoke_wispy_b', 8, 'RGBA')]
L = np.stack([blaze / np.percentile(blaze, 99.8), fb1 / np.percentile(fb1, 99.5), fb2], -1)
fl = grid(fl); sp = grid(sp)
R = np.stack([fl / np.percentile(fl, 99.8), sp / np.percentile(sp, 99.7), grid(wi)], -1)
save(np.concatenate([L, R], 1), 'syn_fire.jpg', 90)

# Noise: fbm, cellular, ridged. Flow: warped, streaked, fine.
N = os.path.join(SRC, 'vfx/noise')
g = lambda n: load(f'{N}/{n}.png', 'L')
save(np.stack([g('fbm'), g('cellular'), g('ridged')], -1), 'syn_noise.jpg', 92)
rng = np.random.default_rng(7)


def spectral(n, sx, sy, beta=1.6):
    fy, fx = np.fft.fftfreq(n)[:, None] * n, np.fft.fftfreq(n)[None, :] * n
    f = np.sqrt((fx / sx) ** 2 + (fy / sy) ** 2) + 1e-3
    amp = 1 / (1 + f) ** beta; amp[0, 0] = 0
    z = np.fft.ifft2(amp * np.exp(2j * np.pi * rng.random((n, n)))).real
    z = (z - z.mean()) / z.std()
    return np.clip(z * 0.2 + 0.5, 0, 1)


warp = g('warped')
yy, xx = np.mgrid[0:512, 0:512].astype(np.float32)
st = spectral(512, 1.5, 14.0, 1.4)
st = ndimage.map_coordinates(st, [yy + (warp - 0.5) * 28, xx + (g('fbm') - 0.5) * 20], order=1, mode='wrap')
st = np.clip((st - st.mean()) / st.std() * 0.2 + 0.5, 0, 1)
fine = spectral(512, 10, 10, 1.3)
save(np.stack([warp, st, fine], -1), 'syn_flow.jpg', 92)


def figure(n, w0, length, jit, fork, depth, wob=0.0):
    fig = np.zeros((1024, 1024), np.float32)

    def branch(x, y, a, w, n, d=0):
        base = a
        for i in range(n):
            a += rng.normal(0, jit) + (base - a) * wob
            if wob and i % 9 == 0: a = base + rng.normal(0, 0.45)
            nx, ny = x + np.cos(a) * 3, y + np.sin(a) * 3
            if np.hypot(nx - 512, ny - 512) > 480: return
            r = int(np.ceil(w)) + 1; ix, iy = int(nx), int(ny)
            py, px = np.mgrid[iy - r:iy + r + 1, ix - r:ix + r + 1]
            v = np.clip(w + 0.5 - np.hypot(px - nx, py - ny), 0, 1) * (1 - d * 0.2)
            fig[iy - r:iy + r + 1, ix - r:ix + r + 1] = np.maximum(fig[iy - r:iy + r + 1, ix - r:ix + r + 1], v)
            x, y = nx, ny; w = max(0.5, w * 0.988)
            if d < depth and rng.random() < fork: branch(x, y, a + rng.choice([-1, 1]) * rng.uniform(0.4, 1.0), w * 0.7, int(n * 0.5), d + 1)

    for i in range(n):
        a = i / n * 6.283 + rng.uniform(-0.25, 0.25)
        branch(512 + np.cos(a) * 12, 512 + np.sin(a) * 12, a, w0, int(length * rng.uniform(0.6, 1.1)))
    return fig


# Ground masks: crack, crack halo, scorch.
cr = figure(12, 4.0, 180, 0.06, 0.02, 2, 0.04)
cr = np.clip(ndimage.gaussian_filter(cr, 0.7) * 1.4, 0, 1)
halo = np.clip(ndimage.gaussian_filter(cr, 8) * 3, 0, 1)
sc = load(os.path.join(SRC, 'vfx/decals/scorch_b/albedo.webp'), 'RGBA')[..., 3]
save(np.stack([cr, halo, sc], -1), 'syn_ground.jpg', 90)

# Lava: emission, height, and a branching Lichtenberg figure.
T = os.path.join(SRC, 'textures/Lava004')
em = load(f'{T}/emissive.jpg'); em = em[..., 0] * 0.4 + em[..., 1] * 0.6
em = (em - np.percentile(em, 2)) / (np.percentile(em, 99.5) - np.percentile(em, 2))
ht = load(f'{T}/height.jpg', 'L')
fig = figure(11, 2.6, 170, 0.3, 0.06, 3)
fig = np.clip(ndimage.gaussian_filter(fig, 0.8) * 1.3 + ndimage.gaussian_filter(fig, 5) * 1.5, 0, 1)
save(np.stack([em, ht, fig], -1), 'syn_lava.jpg', 90)

for src, dst in (('asphalt_02', 'syn_asphalt'), ('cliff_side', 'syn_earth')):
    save(rs(load(f'{SRC}/textures/{src}/albedo.jpg'), 768), dst + '.jpg', 85)
    save(rs(load(f'{SRC}/textures/{src}/normal.jpg'), 768), dst + '_n.jpg', 85)
