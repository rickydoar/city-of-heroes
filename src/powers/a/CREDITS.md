# Credits: power pack A

## Runtime textures (`public/powers/a/`)
CC0 PBR textures from [Poly Haven](https://polyhaven.com), resized and recompressed:

| Files | Source |
|---|---|
| `asphalt_*` | asphalt_02 |
| `gravel_*` | bicolour_gravel |
| `dirt_*` | brown_mud_dry |
| `concrete_*` | concrete_floor_worn_02 |
| `rubble_*` | concrete_debris |
| `rust_*` | rust_coarse_01 |
| `debris_*` | rubble |
| `rock_*` | rock_face_03 |
| `chipped_*` | chipped_concrete |

`ice_*` is Ice003 from [ambientCG](https://ambientcg.com), CC0.

## Effects (`public/powers/a/vfx/`)
- `smoke_atlas`, `boom*`, `flame`, `fireball`: [Unity Labs VFX flipbooks](https://unity.com/blog/engine-platform/free-vfx-image-sequences-flipbooks), CC0, repacked by `dev/powers-a/tools/pack_vfx.py`.
- `scorch*`: generated for this project's shared library, CC0.
- `crack*` was generated for this pack (`dev/powers-a/tools/bake_cracks.py`).

## Test harness only (`dev/powers-a/assets/`)
- Props `concrete_road_barrier`, `covered_car`, `barrel_03`, `old_tyre`: Poly Haven, CC0.
- `sky.hdr`, `sky_bg.jpg`: "Wide Street 02" from Poly Haven (https://polyhaven.com/a/wide_street_02), via the PlayCanvas engine examples, which list it as CC BY 4.0. Downscaled and re-encoded.
- `soldier.glb`: Mixamo "Vanguard" character from the three.js examples, used as a stand-in.
