"""Builds the option models.  python3 make.py [option ...] [--only hound|stalker] [--clay] [--draft]
--clay renders an untextured preview, --draft bakes at reduced resolution into ../.draft."""
import os, sys, argparse, importlib
from multiprocessing import Pool
os.environ.setdefault('OMP_NUM_THREADS', '4')  # must precede loading the native core
from sculpt import preview, preview_baked, build, HERE
OPTIONS = ['ossuary', 'carapace', 'wildgrowth', 'cinderborn']
OUT = os.path.join(HERE, '../models')


def run(job):
    name, kind, mode = job; mod = importlib.import_module(name); tag = f'{name}_{kind}'
    h = {'clay': 0.011, 'draft': 0.011}.get(mode, 0.0065)
    s, rig = getattr(mod, kind)(h)
    if mode == 'clay': preview(s, f'/tmp/m/{tag}.png', views=((40, 12), (90, 5), (0, 8), (150, 20)), S=560); return tag
    out = f'{HERE}/../.draft/{tag}' if mode == 'draft' else f'{OUT}/{tag}'
    meta = dict(look=mod.LOOK, **mod.META.get(kind, {}))
    build(s, lambda sf: mod.shade(sf, kind), mod.PARTS, out, tris=30000 if mode == 'draft' else 70000, size=1024 if mode == 'draft' else 2048,
          strip=128 if mode == 'draft' else 256, rig=rig, meta=meta)
    preview_baked(out, f'/tmp/m/{tag}.png', views=((40, 12), (90, 5), (150, 20)), S=640)
    return tag


if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('names', nargs='*'); ap.add_argument('--only'); ap.add_argument('--clay', action='store_true')
    ap.add_argument('--draft', action='store_true'); ap.add_argument('-j', type=int, default=2); a = ap.parse_args()
    mode = 'clay' if a.clay else 'draft' if a.draft else 'full'; os.makedirs('/tmp/m', exist_ok=True)
    jobs = [(n, k, mode) for n in (a.names or OPTIONS) for k in ([a.only] if a.only else ['hound', 'stalker'])]
    with Pool(min(a.j, len(jobs))) as p:
        for t in p.imap_unordered(run, jobs): print('built', t, flush=True)
