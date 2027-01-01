# Credits (dev/powers-e harness assets)

| File | Asset | Author | License | Source |
|---|---|---|---|---|
| `assets/overcast_soil_puresky_2k.hdr` | Overcast Soil (Pure Sky) HDRI, default dusk look, graded at runtime | Poly Haven | CC0 1.0 | https://polyhaven.com/a/overcast_soil_puresky |
| `assets/venice_sunset_2k.hdr` | Venice Sunset HDRI (`?mood=day`) | Greg Zaal / Poly Haven | CC0 1.0 | https://polyhaven.com/a/venice_sunset |
| `assets/asphalt_diff.jpg`, `asphalt_nor.jpg`, `asphalt_rough.jpg` | Asphalt 02 (recompressed) | Rob Tuytel / Poly Haven | CC0 1.0 | https://polyhaven.com/a/asphalt_02 |
| `assets/crate.glb` | Wooden Crate 01 (packed to GLB) | Poly Haven | CC0 1.0 | https://polyhaven.com/a/wooden_crate_01 |
| `assets/barrel.glb` | Barrel 01 (packed to GLB) | Poly Haven | CC0 1.0 | https://polyhaven.com/a/barrel_01 |
| `assets/barrier.glb` | Concrete Road Barrier (packed to GLB) | Poly Haven | CC0 1.0 | https://polyhaven.com/a/concrete_road_barrier |
| `assets/soldier.glb` (optional) | "Vanguard" soldier with Idle/Walk/Run | Adobe Mixamo, via three.js examples (`examples/models/gltf/Soldier.glb`) | Mixamo royalty-free terms | https://github.com/mrdoob/three.js |

Poly Haven's hosts were unreachable at build time, so the CC0 files were taken from public GitHub mirrors
(BabylonJS/Assets, repositories/1401428799, creikey/lighthouse-scramble, nikola977/Night-Chase, rsasaki0109/RobotNativeEngine, 8cheh/EAI-Lab).

The Mixamo character is not CC0 or CC-BY. Adobe allows royalty-free use in projects but restricts redistribution of the raw files.
Keep `assets/soldier.glb` out of git: when it is absent, `scene.ts` loads it at runtime from
https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/Soldier.glb.
