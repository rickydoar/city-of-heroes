#!/usr/bin/env bash
# Downloads the open source assets used by the hero build into $HERO_SRC (default /tmp/src).
set -euo pipefail
HERE=$(cd "$(dirname "$0")" && pwd)
S=${HERO_SRC:-/tmp/src}
mkdir -p "$S"/{tex,bvh,rbd}
cd "$S"
RAW=https://raw.githubusercontent.com
get() { [ -s "$2" ] || curl -sfL --retry 3 -o "$2" "$1"; }

[ -d mh ] || git clone -q --depth 1 https://github.com/makehumancommunity/makehuman mh
if [ ! -d mpfb2 ]; then
  git clone -q --depth 1 --filter=blob:none --sparse https://github.com/makehumancommunity/mpfb2 mpfb2
  git -C mpfb2 sparse-checkout set src/mpfb/data/rigs/standard src/mpfb/data/mesh_metadata
fi

for t in ambientcg-materials-fabric-2/Fabric034 ambientcg-materials-fabric-2/Fabric045 ambientcg-materials-fabric-3/Fabric061 \
  ambientcg-materials-fabric-4/Fabric083 ambientcg-materials-leather-2/Leather037 ambientcg-materials-leather-2/Leather038 \
  ambientcg-materials-metal-2/Metal046A ambientcg-materials-more-6/Scratches002 ambientcg-materials-more-6/Scratches003 \
  ambientcg-materials-surface-imperfections/SurfaceImperfections003 ambientcg-materials-surface-imperfections/SurfaceImperfections013; do
  id=${t#*/}
  for k in Color NormalGL Roughness Opacity; do get "$RAW/zuujis-cc0/${t%%/*}/main/$id/1K-JPG/${id}_1K-JPG_$k.jpg" "tex/${id}_1K-JPG_$k.jpg" || true; done
done

RB=$RAW/microsoft/Microsoft-Rocketbox/master/Assets
get "$RB/Avatars/Adults/Male_Adult_12/Export/Male_Adult_12.fbx" rbd/Male_Adult_12.fbx
for p in body head; do for k in color normal specular; do get "$RB/Avatars/Adults/Male_Adult_12/Textures/m007_${p}_$k.tga" "rbd/m007_${p}_$k.tga"; done; done
for a in all_animations_max_motextr_static/m_crouch_idle.max.fbx all_animations_max_motextr_static/m_idle_neutral_01.max.fbx all_animations_max_motextr_xy/m_run_fast_01.max.fbx all_animations_max_motextr_xy/m_run_neutral.max.fbx all_animations_max_motextr_xy/m_run_slow_01.max.fbx all_animations_max_motextr_xy/m_walk_neutral.max.fbx ; do get "$RB/Animations/$a" "rbd/$(basename "$a")"; done
[ -s rbx/Male_Adult_12.npz ] || blender -b --python "$HERE/blender_extract.py" -- "$S/rbx" "$S"/rbd/*.fbx

for c in 115_06 124_01 126_10 127_23 13_17 135_04 135_07 135_11 137_40 140_08 14_01 141_05 143_20 144_05 144_20 144_21 16_03 17_10 75_16 77_09 79_01 79_93 79_94 82_06 87_01 90_05 90_18 ; do get "$RAW/una-dinosauria/cmu-mocap/master/data/$(printf %03d "${c%_*}")/$c.bvh" "bvh/$c.bvh"; done
