"""Bakes looping fluid-simulated fire for the synergy effects into public/powers/c/.
usage: bake_fire.py [wing] [trail] [wall] [plume]   (needs g++)
Each atlas holds 48 frames, three per cell (R, G, B), storing temperature / 2.
wingfire.jpg: 4x4 cells, one wing in rest space. trailfire.jpg: 2x8 cells, head on the left.
wallfire.jpg: 4x4 cells, tiles horizontally. plumefire.jpg: 8x2 cells."""
import os, subprocess, sys, tempfile
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, zoom

here = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(here, '../../../public/powers/c')
N, X = 48, 12

JOBS = {
    'wing': dict(sim=(800, 640), cell=(640, 512), grid=(4, 4), warm=70, gain=1.6,
                 args='inj=0.03 cool=0.036 body=0.85 src=1.0 turb=1.2 vort=0.4 nf=13 fr=0.036 fl=0.95 det=1.0 guide=0.06 t0=0.4 lead=14 lick=0.09'),
    'trail': dict(sim=(960, 160), cell=(768, 128), grid=(2, 8), warm=110, gain=1.4,
                  args='inj=0.06 cool=0.026 speed=6 turb=1.5 sr=0.38 vort=0.3 t0=1 sl=0.8 guide=0.18 tf=0.06 det=1 core=1.25'),
    'wall': dict(sim=(640, 256), cell=(512, 256), grid=(4, 4), warm=70, gain=1.5, tile=128,
                 args='inj=0.05 speed=4 turb=1.6 vort=0.35 guide=0.12 t0=0.8 det=1 core=1.3 cool=0.024 wh=0.25 tf=0.045'),
    'plume': dict(sim=(256, 512), cell=(256, 512), grid=(8, 2), warm=80, gain=1.5,
                  args='inj=0.06 speed=5 turb=1.5 vort=0.35 guide=0.14 t0=0.9 det=1 core=1.3 tf=0.05 cool=0.02 sl=0.7 sr=0.8 pinch=0.15'),
}


def bake(name, exe, tmp):
    j = JOBS[name]
    W, H = j['sim']; cw, ch = j['cell']; cols, rows = j['grid']
    raw = os.path.join(tmp, name + '.raw')
    subprocess.run([exe, name, str(W), str(H), str(N + X), str(j['warm']), '3', raw, *j['args'].split()], check=True)
    a = np.fromfile(raw, np.float32).reshape(-1, H, W)
    a *= j['gain'] / np.percentile(a[a > 0.05], 99)
    # Crossfade the overrun into the start so the loop closes.
    for i in range(X):
        w = (i + 0.5) / X
        a[i] = a[i] * w + a[N + i] * (1 - w)
    a = a[:N]
    yy, xx = np.mgrid[0:ch, 0:cw]
    edge = np.minimum.reduce([xx / cw, 1 - xx / cw, yy / ch, 1 - yy / ch])
    mask = np.clip(edge / 0.06, 0, 1) ** 1.5
    if 'tile' in j:
        # Fold the extra width back over the left edge so the wall repeats seamlessly.
        o = j['tile']; w = (np.arange(o) + 0.5) / o
        a[:, :, :o] = a[:, :, :o] * w + a[:, :, W - o:] * (1 - w)
        a = a[:, :, :W - o]; W -= o
        mask = np.clip(yy / ch / 0.08, 0, 1) ** 1.5
    atlas = np.zeros((rows * ch, cols * cw, 3), np.float32)
    for i in range(N):
        f = gaussian_filter(a[i], 0.8)
        if (cw, ch) != (W, H):
            f = zoom(f, (ch / H, cw / W), order=1)
        f = np.clip(f * mask / 2, 0, 1)
        c = i // 3
        x, y = (c % cols) * cw, (c // cols) * ch
        atlas[y:y + ch, x:x + cw, i % 3] = f
    Image.fromarray((atlas * 255 + 0.5).astype(np.uint8), 'RGB').save(os.path.join(OUT, name + 'fire.jpg'), quality=90, subsampling=0)


with tempfile.TemporaryDirectory() as tmp:
    exe = os.path.join(tmp, 'sim')
    subprocess.run(['g++', '-O3', '-fopenmp', '-o', exe, os.path.join(here, 'fire_sim.cpp')], check=True)
    for n in sys.argv[1:] or JOBS:
        bake(n, exe, tmp)
