# Offline generator for the ground fracture decals. python3 bake_cracks.py <outdir>
import sys, math, numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy.ndimage import gaussian_filter, zoom

out = sys.argv[1]
N = 1024; SS = 2

def noise(n, cells, rng):
    g = rng.random((cells + 3, cells + 3))
    return zoom(g, n / cells, order=3)[:n, :n]

def fbm(n, rng, base=4, oct=6):
    s = np.zeros((n, n)); a = 0.5; t = 0
    for o in range(oct):
        c = base << o
        if c > n // 2: break
        s += a * noise(n, c, rng); t += a; a *= 0.55
    return s / t

def jag(p, q, rng, rough=0.22, depth=5):
    """Midpoint displacement: sharp kinks at every scale."""
    pts = [np.array(p, float), np.array(q, float)]
    for _ in range(depth):
        nxt = [pts[0]]
        for a, b in zip(pts, pts[1:]):
            d = b - a; n = np.array([-d[1], d[0]])
            nxt += [(a + b) / 2 + n * rng.normal(0, rough) + d * rng.normal(0, 0.08), b]
        pts = nxt
    return pts

def make(seed):
    rng = np.random.default_rng(seed)
    M = N * SS; c = M / 2
    im = Image.new('L', (M, M), 0); dr = ImageDraw.Draw(im)
    def stroke(pts, w0, w1=0.6):
        n = len(pts); ph = rng.uniform(0, 6); fr = rng.uniform(5, 14)
        L, R = [], []
        for i, p in enumerate(pts):
            t = i / (n - 1)
            d = pts[min(n - 1, i + 1)] - pts[max(0, i - 1)]; d = d / (np.linalg.norm(d) + 1e-6); nr = np.array([-d[1], d[0]])
            # width swells and pinches along the run
            w = (w1 + (w0 - w1) * (1 - t) ** 1.3) * (0.6 + 0.5 * abs(math.sin(t * fr + ph)) + rng.uniform(0, 0.25))
            L.append(tuple(p + nr * w * rng.uniform(0.42, 0.58))); R.append(tuple(p - nr * w * rng.uniform(0.42, 0.58)))
        for i in range(n - 1): dr.polygon([L[i], L[i + 1], R[i + 1], R[i]], fill=255)
    def crack(p, a, L, w, depth=0):
        q = (p[0] + math.cos(a) * L, p[1] + math.sin(a) * L)
        r = math.hypot(q[0] - c, q[1] - c)
        if r > c * 0.96: q = (c + (q[0] - c) * c * 0.96 / r, c + (q[1] - c) * c * 0.96 / r)
        pts = jag(p, q, rng, 0.11, 5 if depth == 0 else 4)
        stroke(pts, w)
        if depth < 3:
            for _ in range(rng.integers(2, 4) if depth == 0 else rng.integers(0, 2)):
                t = rng.uniform(0.15, 0.75); i = int(t * (len(pts) - 1))
                crack(pts[i], a + rng.choice([-1, 1]) * rng.uniform(0.4, 1.1), L * rng.uniform(0.25, 0.55) * (1.1 - t * 0.6), w * (1 - t) * 0.7 + 3, depth + 1)
        return pts
    n = 9; mains = []
    angs = (np.arange(n) + rng.uniform(-0.35, 0.35, n)) / n * 6.283
    for i, a in enumerate(angs):
        major = i % 2 == 0
        L = c * (rng.uniform(0.8, 1.0) if major else rng.uniform(0.55, 0.8))
        w = (rng.uniform(18, 28) if major else rng.uniform(8, 14)) * SS
        r0 = c * 0.12
        mains.append(crack((c + math.cos(a) * r0, r0 * math.sin(a) + c), a, L, w))
    # cross fractures linking neighbouring runs
    for i in range(n):
        A, B = mains[i], mains[(i + 1) % n]
        for _ in range(3):
            f = rng.uniform(0.1, 0.6)
            p, q = A[int(f * len(A))], B[min(len(B) - 1, int(f * rng.uniform(0.7, 1.3) * len(B)))]
            if np.linalg.norm(q - p) < c * 0.6: stroke(jag(p, q, rng, 0.1, 4), (10 - f * 10) * SS, 2 * SS)
    cr = np.asarray(im.resize((N, N), Image.LANCZOS)) / 255.
    y, x = np.mgrid[0:N, 0:N] / N * 2 - 1; R = np.hypot(x, y)
    grit = fbm(N, rng, 96, 3); mid = fbm(N, rng, 12, 5); mac = fbm(N, rng, 4, 5)
    # erode crack edges
    soft = gaussian_filter(cr, 1.2)
    cr2 = np.clip((soft + (grit - 0.5) * 0.7 * (soft > 0.02) - 0.25) * 3, 0, 1)
    halo = np.clip(gaussian_filter(cr, 4) * 2.5 + (mid - 0.5) * 0.8, 0, 1) * (gaussian_filter(cr, 10) > 0.01)
    ang = np.arctan2(y, x)
    rays = gaussian_filter(rng.random(720), 3, mode='wrap'); rays = (rays - rays.mean()) / rays.std()
    ray = rays[((ang + np.pi) / (2 * np.pi) * 719).astype(int)]
    dust = np.clip((0.75 - R) * 2.2 + (mac - 0.5) * 1.6 + ray * 0.12, 0, 1)
    core = np.clip((0.22 - R) * 8 + (mid - 0.5) * 2, 0, 1)
    h = -gaussian_filter(cr2, 2.0) * 7 - halo * 1.2 + (grit - 0.5) * 2 * halo
    gy, gx = np.gradient(h)
    nx, ny, nz = -gx, gy, np.ones_like(gx); l = np.sqrt(nx ** 2 + ny ** 2 + 1)
    nrm = np.stack([nx / l, ny / l, nz / l], -1) * 0.5 + 0.5
    dustc = np.array([0.42, 0.39, 0.35]) * (0.8 + 0.4 * grit[..., None])
    chipc = np.array([0.24, 0.23, 0.22]) * (0.6 + 0.8 * grit[..., None])
    col = dustc * (1 - halo[..., None]) + chipc * halo[..., None]
    col = col * (1 - core[..., None]) + chipc * 0.6 * core[..., None]
    col = col * (1 - cr2[..., None]) + 0.025 * cr2[..., None]
    alpha = np.maximum.reduce([cr2, halo * 0.6, dust * 0.4 * (0.6 + 0.8 * grit), core])
    alpha *= np.clip((1 - R) * 10, 0, 1)
    Image.fromarray((np.clip(np.dstack([col, alpha]), 0, 1) * 255).astype('uint8'), 'RGBA').save(f'{out}/crack{seed}.webp', quality=88)
    Image.fromarray((nrm * 255).astype('uint8')).save(f'{out}/crack{seed}_nor.jpg', quality=88)

make(1); make(2); make(3)
