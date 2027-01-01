"""Fetches CC0 Poly Haven / ambientCG PBR sets (via the zuujis-cc0 GitHub mirror) and packs them
into the texture arrays used by src/landmarks/material.ts. Requires Pillow and numpy.
Set LM_LIB to a folder of <asset>/{albedo,normal,arm}.jpg to use local copies first.
Output per layer: <name>_c.jpg (albedo, normalized, AO folded in) and <name>_n.jpg (normal xy, roughness)."""
import os, json, subprocess, random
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

layers = [l.split() for l in open(os.path.join(HERE, 'layers.txt')) if l.strip()]
extra = dict(l.split() for l in open(os.path.join(HERE, 'extra.txt')) if l.strip())

def layer(L):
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
    if name == 'plates': r = 0.62 + (r - r.mean()) * 2 + (c[..., 1] - c[..., 1].mean()) * 0.3  # honed precast, not polished
    r = np.clip(r, 0, 1)
    lum = (c * [0.2126, 0.7152, 0.0722]).sum(-1, keepdims=True)
    c = c * (1 - desat) + lum * desat
    c = c / max(1e-3, float((c * [0.2126, 0.7152, 0.0722]).sum(-1).mean())) * 0.4
    c = c * (0.25 + 0.75 * ao[..., None])
    m = c.mean((0, 1), keepdims=True); c = np.maximum(0, m + (c - m) * con)
    n[..., :2] = 0.5 + (n[..., :2] - 0.5) * min(1, con + 0.2)
    save(srgb(c), f'{name}_c.jpg')
    save(np.stack([n[..., 0], n[..., 1], r], -1), f'{name}_n.jpg', 88)
    print(name, 'rough', round(float(r.mean()), 2), flush=True)
    return [name, float(scale), round(float(r.mean()), 3)]

for L in layers:
    if not os.path.isdir(os.path.join(os.environ.get('LM_LIB', '/nonexistent'), L[1])): files(L[4], L[1])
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

# Drip decal mask assembled from scanned leak decals.
drip = np.zeros((S, S), np.float32); rnd = random.Random(3)
leaks = [ex(n, '_Opacity.', '_Roughness.', '_Color.') for n in ['Leaking006', 'Leaking008', 'Leaking012A', 'Leaking017A']]
for i in range(26):
    l = leaks[i % 4]; w = rnd.randint(60, 220); h = rnd.randint(300, 1000)
    im = np.asarray(Image.fromarray((l * 255).astype(np.uint8)).resize((w, h))).astype(np.float32) / 255 * rnd.uniform(.4, 1)
    x = rnd.randint(0, S); cols = (np.arange(w) + x) % S
    drip[:h, cols] = np.maximum(drip[:h, cols], im)
imp = norm(ex('SurfaceImperfections003', '_Color.', '_Roughness.', '_Opacity.'))
save(np.stack([drip, imp, norm(ex('concrete', '_rough_'))], -1), 'grime2.jpg', 90)
