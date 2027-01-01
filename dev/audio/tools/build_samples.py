#!/usr/bin/env python3
"""Rebuilds the recorded-sample packs in public/audio from the CC0 sources listed in samples.json.
Needs Python 3, numpy and ffmpeg. Usage: python3 dev/audio/tools/build_samples.py [cache_dir]"""
import hashlib, json, os, subprocess, sys, urllib.request, urllib.parse
from concurrent.futures import ThreadPoolExecutor
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '../../..'))
CACHE = sys.argv[1] if len(sys.argv) > 1 else '/tmp/audio-src'
SR = 32000
GAP = 0.12
os.makedirs(CACHE, exist_ok=True)
spec = json.load(open(os.path.join(HERE, 'samples.json')))


def fetch(url):
    path = os.path.join(CACHE, hashlib.md5(url.encode()).hexdigest())
    if not os.path.exists(path):
        for attempt in range(4):
            try:
                req = urllib.request.Request(url, headers={'User-Agent': 'game-audio-build/1.0'})
                with urllib.request.urlopen(req, timeout=180) as r:
                    data = r.read()
                open(path, 'wb').write(data)
                break
            except Exception as e:
                if attempt == 3:
                    raise RuntimeError(f'{url}: {e}')
    return path


def decode(path, ch):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-t', '120', '-af', 'highpass=f=30', '-ac', str(ch), '-ar', str(SR), '-f', 'f32le', '-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, ch).copy()


def envelope(x, hop=320):
    n = max(1, len(x) // hop)
    return np.sqrt((x[:n * hop].mean(1) ** 2).reshape(n, hop).mean(1) + 1e-12)


def fade(x, fi, fo):
    a, b = min(len(x), int(fi * SR)), min(len(x), int(fo * SR))
    if a: x[:a] *= np.linspace(0, 1, a)[:, None]
    if b: x[-b:] *= (np.linspace(1, 0, b) ** 1.5)[:, None]
    return x


def cut(x, s):
    H, dur, mode = 320, s['dur'], s['mode']
    L = int(dur * SR)
    env = envelope(x)
    W = max(1, int(dur * 100))
    tight = s.get('tight')
    if mode == 'inst':
        a = max(0, int(np.argmax(env > env.max() * 0.03)) * H - 160)
        seg = x[a:a + L].copy()
        return [fade(seg, 0.003, len(seg) / SR * 0.3)]
    if mode == 'one':
        idx = np.where(env > env.max() * 0.04)[0]
        a = max(0, idx[0] * H - 160)
        if tight:
            a = max(0, int(np.argmax(env > env.max() * 0.3)) * H - 480)
        b = min(len(x), a + L, (idx[-1] + 3) * H)
        seg = x[a:b].copy()
        return [fade(seg, 0.002, min(0.5, len(seg) / SR * 0.25) if b - a >= L else 0.02)]
    if mode == 'peak':
        c = int(np.argmax(np.convolve(env, np.ones(50), 'same'))) * H
        a = max(0, min(len(x) - L, c - L // 2))
        return [fade(x[a:a + L].copy(), dur * 0.3, dur * 0.4)]
    if mode == 'bed':
        if len(x) <= L:
            return [fade(x.copy(), 0.01, 0.01)]
        # steadiest reasonably loud window
        best, ba = -1e9, 0
        db = 20 * np.log10(env)
        for a in range(0, len(env) - W, 50):
            w = db[a:a + W]
            sc = w.mean() - 2.5 * w.std()
            if sc > best: best, ba = sc, a
        return [x[ba * H:ba * H + L].copy()]
    # events: loudest non-overlapping windows, aligned to their onset
    energy = np.convolve(env ** 2, np.ones(W), 'full')[W - 1:] if len(env) > W else np.array([1.0])
    energy = energy[:max(1, len(env) - W // 2)].copy()
    out = []
    for _ in range(s.get('n', 1)):
        if energy.max() <= 0: break
        a = int(np.argmax(energy))
        w = env[a:a + W]
        pk = int(np.argmax(w))
        if tight:
            lo = max(0, pk - 25)
            pk = lo + int(np.argmax(w[lo:pk + 1] > w[pk] * 0.5))
        top = w.max()
        on = pk
        lim, back_max = (0.25, 4) if tight else (0.12, 60)
        while on > 0 and w[on] > top * lim and pk - on < back_max: on -= 1
        if on == 0:
            back = 0
            while a - back > 0 and env[a - back] > top * lim and back < min(40, back_max): back += 1
            st = a - back
        else:
            st = a + on
        i = max(0, st * H - 160)
        seg = x[i:i + L].copy()
        out.append(fade(seg, 0.004, min(1.2, len(seg) / SR * 0.35)))
        energy[max(0, a - W):a + W] = 0
    return out


def level(x):
    env = envelope(x)
    loud = np.sqrt(np.convolve(env ** 2, np.ones(10) / 10, 'same').max()) if len(env) >= 10 else env.max()
    g = min(0.25 / loud, 4.0 / (np.abs(x).max() + 1e-9))
    y = x * g
    a = np.abs(y)
    return np.where(a > 0.7, np.sign(y) * (0.7 + 0.28 * np.tanh((a - 0.7) / 0.28)), y).astype(np.float32)


urls = sorted({s['url'] for p in spec.values() for g in p.values() for s in g})
with ThreadPoolExecutor(8) as ex:
    list(ex.map(fetch, urls))

os.makedirs(os.path.join(ROOT, 'public/audio'), exist_ok=True)
index = {}
for pack, ch, br in (('sfx', 1, '80k'), ('beds', 2, '96k'), ('orch', 1, '80k')):
    parts, pos, table = [np.zeros((int(GAP * SR), ch), np.float32)], int(GAP * SR), {}
    for name, srcs in spec[pack].items():
        table[name] = []
        for s in srcs:
            x = decode(fetch(s['url']), ch)
            for seg in cut(x, s):
                seg = level(seg)
                table[name].append([round(pos / SR, 4), round(len(seg) / SR, 4)] + ([s['midi']] if 'midi' in s else []))
                parts += [seg, np.zeros((int(GAP * SR), ch), np.float32)]
                pos += len(seg) + int(GAP * SR)
    data = np.concatenate(parts)
    out = os.path.join(ROOT, f'public/audio/{pack}.mp3')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', str(ch), '-i', '-', '-c:a', 'libmp3lame', '-b:a', br, out], input=data.tobytes(), check=True)
    index[pack] = table
    print(pack, f'{len(data) / SR:.0f}s', f'{os.path.getsize(out) / 1e6:.1f}MB')

with open(os.path.join(ROOT, 'src/audio/samples.json'), 'w') as f:
    json.dump(index, f, separators=(',', ':'))

credits = {}
for p in spec.values():
    for g, srcs in p.items():
        for s in srcs:
            credits.setdefault((s['by'], s['src']), set()).add(g)
with open(os.path.join(ROOT, 'src/audio/CREDITS.md'), 'w') as f:
    f.write('# Audio credits\n\nAll recorded samples are CC0 1.0 or otherwise in the public domain (marked where so). They were trimmed, levelled and layered with original synthesis.\n'
            'The exact source files are listed in `dev/audio/tools/samples.json`.\n\n'
            'Sources were retrieved from the Internet Archive (USC sound effect archive), the zuujis-cc0 mirror of OpenGameArt, '
            'Robj1925/free-sfx-library (lavenderdotpet/CC0-Public-Domain-Sounds), sgossner/VSCO-2-CE and Wikimedia Commons.\n\n| Author | Source | Used for |\n|---|---|---|\n')
    for (by, src), gs in sorted(credits.items()):
        f.write(f'| {by} | {urllib.parse.unquote(src)} | {", ".join(sorted(gs))} |\n')
