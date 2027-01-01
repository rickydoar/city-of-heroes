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

def make(seed):
    rng = np.random.default_rng(seed)
    M = N * SS; c = M / 2
    im = Image.new('L', (M, M), 0); dr = ImageDraw.Draw(im)
    def crack(x, y, a, L, w, depth, curl=0.0):
        path = [(x, y)]; base = a; s = 0
        while s < L:
            st = rng.uniform(10, 30) * SS
            a += rng.normal(0, 0.16) + (base - a) * 0.5 + curl
            if rng.random() < 0.15: a += rng.choice([-1, 1]) * rng.uniform(0.25, 0.5)
            nx, ny = x + math.cos(a) * st, y + math.sin(a) * st
            ww = max(1.0, w * (1 - s / L) ** 0.8 * rng.uniform(0.7, 1.3))
            dr.line([(x, y), (nx, ny)], fill=255, width=max(1, int(ww)))
            dr.ellipse([nx - ww / 2, ny - ww / 2, nx + ww / 2, ny + ww / 2], fill=255)
            x, y = nx, ny; s += st; path.append((x, y))
            if depth < 3 and rng.random() < 0.10:
                crack(x, y, a + rng.choice([-1, 1]) * rng.uniform(0.35, 1.0), L * rng.uniform(0.15, 0.4), ww * 0.65, depth + 1)
        return path
    n = 16; mains = []
    for i in range(n):
        a = (i + rng.uniform(-0.4, 0.4)) / n * 6.283
        L = c * rng.uniform(0.45, 0.95)
        mains.append(crack(c + 0, c, a, L, rng.uniform(5, 10) * SS, 0))
    for i in range(n):
        A, B = mains[i], mains[(i + 1) % n]
        for f in (0.12, 0.22, 0.33, 0.47):
            if rng.random() < 0.3 + f: continue
            ia, ib = int(f * 40), int(f * 40 * rng.uniform(0.85, 1.15))
            if ia >= len(A) or ib >= len(B): continue
            (x0, y0), (x1, y1) = A[ia], B[ib]
            L = math.hypot(x1 - x0, y1 - y0); a = math.atan2(y1 - y0, x1 - x0)
            px, py = x0, y0; k = 10
            for j in range(1, k + 1):
                t = j / k; qx = x0 + (x1 - x0) * t; qy = y0 + (y1 - y0) * t
                if j < k: qx += rng.normal(0, 7); qy += rng.normal(0, 7)
                dr.line([(px, py), (qx, qy)], fill=255, width=int((5 - f * 6) * SS)); px, py = qx, qy
    cr = np.asarray(im.resize((N, N), Image.LANCZOS)) / 255.
    y, x = np.mgrid[0:N, 0:N] / N * 2 - 1; R = np.hypot(x, y)
    grit = fbm(N, rng, 96, 3); mid = fbm(N, rng, 12, 5); mac = fbm(N, rng, 4, 5)
    # erode crack edges
    soft = gaussian_filter(cr, 2.0)
    cr2 = np.clip((soft + (grit - 0.5) * 0.5 * (soft > 0.02) - 0.2) * 3, 0, 1)
    halo = np.clip(gaussian_filter(cr, 4) * 2.5 + (mid - 0.5) * 0.8, 0, 1) * (gaussian_filter(cr, 10) > 0.01)
    ang = np.arctan2(y, x)
    rays = gaussian_filter(rng.random(720), 3, mode='wrap'); rays = (rays - rays.mean()) / rays.std()
    ray = rays[((ang + np.pi) / (2 * np.pi) * 719).astype(int)]
    dust = np.clip((0.75 - R) * 2.2 + (mac - 0.5) * 1.6 + ray * 0.12, 0, 1)
    core = np.clip((0.22 - R) * 8 + (mid - 0.5) * 2, 0, 1)
    h = -gaussian_filter(cr2, 1.3) * 5 - halo * 1.2 + (grit - 0.5) * 2 * halo
    gy, gx = np.gradient(h)
    nx, ny, nz = -gx, gy, np.ones_like(gx); l = np.sqrt(nx ** 2 + ny ** 2 + 1)
    nrm = np.stack([nx / l, ny / l, nz / l], -1) * 0.5 + 0.5
    dustc = np.array([0.42, 0.39, 0.35]) * (0.8 + 0.4 * grit[..., None])
    chipc = np.array([0.24, 0.23, 0.22]) * (0.6 + 0.8 * grit[..., None])
    col = dustc * (1 - halo[..., None]) + chipc * halo[..., None]
    col = col * (1 - core[..., None]) + chipc * 0.6 * core[..., None]
    col = col * (1 - cr2[..., None]) + 0.025 * cr2[..., None]
    alpha = np.maximum.reduce([cr2, halo * 0.5, dust * 0.55 * (0.6 + 0.8 * grit), core])
    alpha *= np.clip((1 - R) * 10, 0, 1)
    Image.fromarray((np.clip(np.dstack([col, alpha]), 0, 1) * 255).astype('uint8'), 'RGBA').save(f'{out}/crack{seed}.webp', quality=88)
    Image.fromarray((nrm * 255).astype('uint8')).save(f'{out}/crack{seed}_nor.jpg', quality=88)

make(1); make(2)
