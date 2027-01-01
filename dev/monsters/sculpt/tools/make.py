"""Builds creature models from kinds/<kind>.py.
  python3 make.py <kind> [...] [--clay | --draft] [-j N]
--clay renders an untextured preview; --draft bakes quickly into ../.draft/<kind>/ (view with &draft).
Previews land in /tmp/monster-models/<kind>.png."""
import os, sys, argparse, importlib, glob
from multiprocessing import Pool
os.environ.setdefault('OMP_NUM_THREADS', '4')  # must precede loading the native core
from sculpt import preview, preview_baked, build, HERE, WORK

OUT = os.path.abspath(os.path.join(HERE, '../../../../public/monsters/creatures'))
DRAFT = os.path.abspath(os.path.join(HERE, '../.draft'))
# body triangles and atlas size per budget class
BUDGET = dict(small=(26000, 1536), medium=(32000, 1536), large=(40000, 2048))
VIEWS = ((40, 12), (90, 5), (0, 8), (150, 20))


def run(job):
    kind, mode = job; mod = importlib.import_module('kinds.' + kind); st = importlib.import_module('styles.' + mod.STYLE)
    h = getattr(mod, 'VOXEL', 0.0065) * (1 if mode == 'full' else 1.7)
    s, rig = mod.build(h)
    if mode == 'clay': preview(s, f'{WORK}/{kind}.png', views=VIEWS, S=560); return kind
    tris, size = BUDGET[getattr(mod, 'BUDGET', 'medium')]; tris = getattr(mod, 'TRIS', tris)
    if mode == 'draft': tris, size = min(tris, 20000), 1024
    out = f'{DRAFT if mode == "draft" else OUT}/{kind}'
    meta = dict(look={**st.LOOK, **getattr(mod, 'LOOK', {})}, style=mod.STYLE, **({} if getattr(mod, 'META', None) is st.META else getattr(mod, 'META', {})))
    shade = getattr(mod, 'shade', None)
    if shade is None or shade is st.shade: shade = lambda sf: st.shade(sf, kind)
    build(s, shade, {**st.PARTS, **getattr(mod, 'PARTS', {})}, out, tris=tris, size=size, rig=rig, meta=meta, fit=getattr(mod, 'FIT', 1.0), tag=kind)
    preview_baked(out, kind, f'{WORK}/{kind}.png', views=VIEWS, S=560)
    return kind


if __name__ == '__main__':
    ap = argparse.ArgumentParser(); ap.add_argument('kinds', nargs='*'); ap.add_argument('--all', action='store_true')
    ap.add_argument('--clay', action='store_true'); ap.add_argument('--draft', action='store_true'); ap.add_argument('-j', type=int, default=2); a = ap.parse_args()
    kinds = sorted(os.path.basename(f)[:-3] for f in glob.glob(HERE + '/kinds/[!_]*.py')) if a.all else a.kinds
    if not kinds: ap.error('name a kind or pass --all')
    mode = 'clay' if a.clay else 'draft' if a.draft else 'full'; os.makedirs(WORK, exist_ok=True)
    jobs = [(k, mode) for k in kinds]
    if len(jobs) == 1: print('built', run(jobs[0]))
    else:
        with Pool(min(a.j, len(jobs))) as p:
            for t in p.imap_unordered(run, jobs): print('built', t, flush=True)
