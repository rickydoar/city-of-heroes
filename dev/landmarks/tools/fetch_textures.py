"""Fetches CC0 Poly Haven / ambientCG PBR sets (via the zuujis-cc0 GitHub mirror) and packs them
into the texture arrays used by src/landmarks/material.ts. Requires Pillow and numpy.
Set LM_LIB to a folder of <asset>/{albedo,normal,arm}.jpg to use local copies first.
Output per layer: <name>_c.jpg (albedo, normalized, AO folded in) and <name>_n.jpg (normal xy, roughness)."""
import os, json, subprocess
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '../../..'))
OUT = os.path.join(ROOT, 'public/landmarks/tex'); os.makedirs(OUT, exist_ok=True)
CACHE = '/tmp/lmcache'; os.makedirs(CACHE, exist_ok=True)
BASE = 'https://raw.githubusercontent.com/zuujis-cc0/'
S = 1024

def get(repo, path):
    f = os.path.join(CACHE, repo, path)
    if not os.path.exists(f):
        os.makedirs(os.path.dirname(f), exist_ok=True)
        subprocess.run(['curl', '-sSfL', '--retry', '3', '-o', f, BASE + repo + '/main/' + path], check=True)
    return f

man = {}
def files(repo, asset):
    if repo not in man: man[repo] = [l.split('\t')[0] for l in open(get(repo, 'MANIFEST.tsv'))]
    return [f for f in man[repo] if f.startswith(asset + '/') and ('/1k/' in f or '/1K-JPG/' in f)]

def find(repo, asset, *keys):
    for f in files(repo, asset):
        if any(k in f for k in keys) and f.endswith(('.jpg', '.png')): return get(repo, f)

def load(f, mode='RGB', s=S):
    return np.asarray(Image.open(f).convert(mode).resize((s, s), Image.LANCZOS)).astype(np.float32) / 255

def save(a, name, q=85):
    Image.fromarray((np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)).save(os.path.join(OUT, name), quality=q)

def lin(c): return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
def srgb(c): c = np.clip(c, 0, 1); return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)

def course(c, n, ao):
    """Lays scanned stone grain into crisp running-bond ashlar: 8 courses of 4 blocks, each block a different cut."""
    rnd = np.random.default_rng(7); rows, cols = 8, 4; bh, bw = S // rows, S // cols
    oc, on, oa = np.zeros_like(c), np.zeros_like(n), np.ones_like(ao)
    yy, xx = np.mgrid[0:bh, 0:bw].astype(np.float32)
    dl, dr, dt, db = xx, bw - 1 - xx, yy, bh - 1 - yy
    e = np.minimum(np.minimum(dl, dr), np.minimum(dt, db))
    bev = np.clip(1 - (e - 1.5) / 5, 0, 1); joint = np.clip(1 - (e - 1) / 1.5, 0, 1)
    bx = np.where(dl < dr, -1, 1) * np.clip(1 - (np.minimum(dl, dr) - 1.5) / 5, 0, 1)
    by = np.where(dt < db, 1, -1) * np.clip(1 - (np.minimum(dt, db) - 1.5) / 5, 0, 1)
    mean = c.mean((0, 1))
    for r in range(rows):
        for k in range(cols):
            oy, ox = rnd.integers(0, S - bh), rnd.integers(0, S - bw)
            g = c[oy:oy + bh, ox:ox + bw]; g = mean + (g - g.mean((0, 1))) * 0.9
            t = rnd.uniform(0.93, 1.06); warm = rnd.uniform(-0.03, 0.03)
            g = g * t * np.array([1 + warm, 1, 1 - warm], np.float32)
            g = g * (1 - 0.45 * joint[..., None]) * (1 - 0.12 * bev[..., None])
            gn = n[oy:oy + bh, ox:ox + bw].copy()
            gn[..., 0] = 0.5 + (gn[..., 0] - gn[..., 0].mean()) * 1.2 + bx * 0.35
            gn[..., 1] = 0.5 + (gn[..., 1] - gn[..., 1].mean()) * 1.2 + by * 0.35
            xs = (np.arange(bw) + k * bw + (r % 2) * bw // 2) % S
            oc[r * bh:(r + 1) * bh, xs] = g; on[r * bh:(r + 1) * bh, xs] = gn
    return oc, np.clip(on, 0, 1), oa

layers = [l.split() for l in open(os.path.join(HERE, 'layers.txt')) if l.strip()]
extra = dict(l.split() for l in open(os.path.join(HERE, 'extra.txt')) if l.strip())

def layer(L):
    if L[1] == '-': return [L[0], float(L[2]), 0.8]  # reserved slot, not shipped
    name, asset, scale, desat, repo, con = L; desat = float(desat); con = float(con)
    lib = os.path.join(os.environ.get('LM_LIB', '/nonexistent'), asset)
    if os.path.isdir(lib): cf, nf, arm = [os.path.join(lib, k + '.jpg') for k in ('albedo', 'normal', 'arm')]
    else: cf, nf, arm = find(repo, asset, '_diff_', '_Color.'), find(repo, asset, '_nor_gl_', '_NormalGL.'), find(repo, asset, '_arm_')
    c = lin(load(cf))
    n = load(nf)
    if arm: a = load(arm); ao, r = a[..., 0], a[..., 1]
    else:
        f = find(repo, asset, '_rough_', '_Roughness.'); r = load(f, 'L') if f else np.full((S, S), .8, np.float32)
        f = find(repo, asset, '_ao_', '_AmbientOcclusion.'); ao = load(f, 'L') if f else np.ones((S, S), np.float32)
    if name in ('ashlar', 'block'): r = 0.78 + (r - r.mean())
    if name == 'plates':  # crushed quartz: bright chips glint
        l = c.mean(-1); l = (l - l.mean()) / (l.std() + 1e-5); r = np.clip(0.62 - 0.3 * np.clip(l - 0.8, 0, 1.5), 0.2, 0.8)
    r = np.clip(r, 0, 1)
    lum = (c * [0.2126, 0.7152, 0.0722]).sum(-1, keepdims=True)
    c = c * (1 - desat) + lum * desat
    c = c / max(1e-3, float((c * [0.2126, 0.7152, 0.0722]).sum(-1).mean())) * 0.4
    c = c * (0.25 + 0.75 * ao[..., None])
    m = c.mean((0, 1), keepdims=True); c = np.maximum(0, m + (c - m) * con)
    n[..., :2] = 0.5 + (n[..., :2] - 0.5) * (con if name == 'plates' else min(1, con + 0.2))
    if name == 'ashlar': c, n, ao = course(c, n, ao)
    save(srgb(c), f'{name}_c.jpg')
    save(np.stack([n[..., 0], n[..., 1], r], -1), f'{name}_n.jpg', 88)
    print(name, 'rough', round(float(r.mean()), 2), flush=True)
    return [name, float(scale), round(float(r.mean()), 3)]

for L in layers:
    if L[1] != '-' and not os.path.isdir(os.path.join(os.environ.get('LM_LIB', '/nonexistent'), L[1])): files(L[4], L[1])
with ThreadPoolExecutor(8) as ex: meta = list(ex.map(layer, layers))
json.dump(meta, open(os.path.join(ROOT, 'src/landmarks/texlayers.json'), 'w'))

def norm(a):
    lo, hi = np.percentile(a, 2), np.percentile(a, 98); return np.clip((a - lo) / (hi - lo + 1e-6), 0, 1)
def ex(n, *k, mode='L'): return load(find(extra[n], n, *k), mode)

# Weathering masks: R macro grime, G vertical streaks, B fine smudges.
macro = norm(ex('dirty_concrete', '_diff_'))
streak = norm(ex('concrete', '_diff_'))
smudge = norm(ex('Smear002', '_Color.', '_Roughness.'))
save(np.stack([macro, streak, smudge], -1), 'grime.jpg', 90)
