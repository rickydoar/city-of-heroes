# Credits: power pack A

## Runtime textures (`public/powers/a/`)
CC0 PBR textures from [Poly Haven](https://polyhaven.com), resized and recompressed:

| Files | Source |
|---|---|
| `asphalt_*` | asphalt_02 |
| `gravel_*` | bicolour_gravel |
| `dirt_*` | brown_mud_dry |
| `agg_*` | concrete_debris |
| `cracked_*` | cracked_concrete |
| `brick_*` | red_brick_03 |
| `tar_*` | worn_asphalt |
| `rust_*` | rust_coarse_01 |
| `debris_*` | rubble |
| `rock_*` | rock_face_03 |

`ice_*` is Ice003 from [ambientCG](https://ambientcg.com), CC0.

## Effects (`public/powers/a/vfx/`)
- `smoke_atlas`, `boom*`, `flame`, `fireball*`: [Unity Labs VFX flipbooks](https://unity.com/blog/engine-platform/free-vfx-image-sequences-flipbooks), CC0, repacked by `dev/powers-a/tools/pack_vfx.py` and `pack_vfx2.py`.
- `scorch*`, `gboom*`, `aboom*`, `blaze`: generated for this project's shared library, CC0.
- `crack*` was generated for this pack (`dev/powers-a/tools/bake_cracks.py`).

## Synergy effects (`public/powers/a/syn/`)
Packed by `dev/powers-a/tools/pack_syn.py`.
- `lava`: Lava004 from [ambientCG](https://ambientcg.com), CC0.
- `noise`: generated for this project's shared library, CC0.
- `cells`, `marks`: generated for this pack.

## Test harness only (`dev/powers-a/assets/`)
- Props `concrete_road_barrier`, `covered_car`, `barrel_03`, `old_tyre`: Poly Haven, CC0.
- `sky.hdr`, `sky_bg.jpg`: "Wide Street 02" from Poly Haven (https://polyhaven.com/a/wide_street_02), via the PlayCanvas engine examples, which list it as CC BY 4.0. Downscaled and re-encoded.
- `soldier.glb`: Mixamo "Vanguard" character from the three.js examples, used as a stand-in.
