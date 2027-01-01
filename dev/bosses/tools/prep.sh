#!/bin/bash
# prep.sh name src.glb [tris] [yaw] [height]
D=$(dirname "$0"); W=/tmp/work/$1; mkdir -p $W
[ -f $W/mesh.npz ] || blender -b -P $D/extract.py -- $2 $W ${3:-90000} 2>&1 | grep -E 'EXTRACTED|Error|Traceback' 
python3 - "$W" "$2" "${4:-180}" "${5:-10}" "$D" <<'PY'
import sys; sys.path.insert(0, sys.argv[5])
from common import *
W, src, yaw, h = sys.argv[1], sys.argv[2], float(sys.argv[3]), float(sys.argv[4])
if not os.path.exists(W + '/albedo.png'): glb_textures(src, W)
m = np.load(W + '/mesh.npz'); p, n, _ = normalize(m['pos'], m['nrm'], yaw, h)
print(W, p.min(0), p.max(0))
ortho(p, n, sample(Image.open(W + '/albedo.png'), m['uv']).astype(float), W + '/ortho.png')
PY
