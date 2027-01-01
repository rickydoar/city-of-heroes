# citylight

Additive city-scale lighting built from a height map of the world: sun shadows beyond the shadow maps, street-canyon sky visibility with warm bounce, and volumetric sun shafts. Ported to GLSL from [slop-newyork](https://github.com/mrdoob/slop-newyork) (MIT, see `src/citylight/CREDITS.md`).

## Entry point

`src/citylight/index.ts` exports `createCityLight(ctx: GameContext): Promise<GameModule & Partial<CityLightModule>>`. The engine already loads it after the world and landmarks. Nothing else has to be wired.

The returned module also offers:

| Member | Use |
| --- | --- |
| `configure(c: CityLightConfig)` | Change strengths at runtime (below). |
| `invalidate(point?, radius = 60)` | Resample heights around a point, or everywhere when omitted. |
| `sunVisibility(p)` | 1 in sunlight, 0 in the city's shade, for gameplay or other effects. |
| `settle()` | Finish all pending work now. For loading screens and captures; takes a few seconds from cold. |
| `uniforms` | The shared uniform objects, for custom shaders. |
| `stats()` | Readiness, patched and failed material counts, shaft mode. |
| `dispose()` | Restores every patched material and removes hooks and listeners. |

### Config

| Key | Default | Meaning |
| --- | --- | --- |
| `enabled` | true | Fades the whole effect in or out. |
| `shadows`, `skyVisibility`, `bounce`, `shafts` | 1 | Multipliers. `shadows` and `skyVisibility` cap at 1. |
| `shadowReach` | -1 | Metres covered by shadow maps. -1 detects it, 0 uses height-map shadows everywhere. |
| `nearFill` | 0 | 0..1 share of height-map shadow applied inside shadow-map reach. |
| `haze` | null | Absolute street haze density per metre. null derives it. |
| `fog`, `overcast` | 0 | Weather, for engines without `render.weather`. |

The same object can be set as `ctx.render.cityLight`; it is read every frame.

URL flags: `?citylight=0` disables the module, `?citylightShafts=0|1` forces shafts off or on, `?citylightVertex=1` forces the per-vertex path.

## Events

Consumed, none emitted:

- `building:damaged {id, collapsed}` and `building:restored {id}` resample around that building's footprint. The footprint comes from `e.building`, `world.buildings.get(id)` or `byId(id)`, the world's internal building table, or footprints remembered from `buildings.near`. Without one it falls back to `e.point`, the last impact, or the area around the camera.
- `world:destroyed` (building, buildingPart, ground) and `world:impact` with `power >= 30`.
- `citylight:config` (a `CityLightConfig`), `citylight:invalidate {point?, radius?}`, `citylight:patch {object | material}` to patch something immediately.

Each invalidation resamples after 0.5 s and again after 6 s, so animated collapses are caught. Sparse background probes also notice changes that sent no event.

## What it reads

- **Required:** `ctx.render.renderer` (WebGLRenderer with float render targets), `ctx.scene`, `ctx.camera`, `ctx.world.floorHeight`. `floorHeight(x, z, 4000)` should return the highest roof. If that gives nonsense, `y` is omitted.
- **World:** `groundHeight`, `bounds`, `seaLevel`, `isWater`, `startPoint`, `buildings`.
- **Render:** `sunDirection`, `timeOfDay`, `uniforms.sunDir`, `sunColor`, `night`, `skyFill`, `haze`, `shadowFar`, `weather`, `addPostHook`, `depthTexture`. Optional engine internals: `render.sun`, `lighting.fogDensity`, `underwater`, `preset.taa`, `pipeline.atmos.tFog`.
- **World internals, all optional:** `world.col.bridge/surface` (keeps freeway decks out of the map), `world.data.b.box/h` (building lookup by id), `world.gfx.q.shadows` (when false, height-map shadows cover every distance).

## How it works

- **Height map** (`heightmap.ts`). A near window follows the camera and a coarse far level covers the whole world. Sampling and the shade sweep run on the main thread in slices of a few milliseconds per frame. Up to 400 ms of the first coarse pass runs inside `createCityLight`.
- **Far shadows.** Beyond the last cascade, sunlight is attenuated by the swept shade height. With `SunLight` the handover cross-fades exactly over the cascade's fade band. Plain `DirectionalLight` and three's `CSM` are supported too. Objects with `receiveShadow = false` get height-map shadows at every distance.
- **Canyon light** (`volume.ts`). A camera-centred volume of sky visibility and bounced sunlight is baked on the GPU over 24 to 48 frames. Sky fill cools with height and warm bounce gathers near the street. Beyond the volume a coarse openness term takes over.
- **Sun shafts** (`shafts.ts`). A low-resolution raymarch through the shade map. Below about 25 degrees of sun elevation, even haze is held back and light passing through gaps between buildings is emphasised, strongest just past the buildings that cut it. A local-contrast pass removes the part of that light which is uniform across the screen, and shaded air dims slightly.

## Material patching

`materials.ts` wraps each `MeshStandardMaterial` or `MeshPhysicalMaterial` in the scene. The existing `onBeforeCompile` runs first and `customProgramCacheKey` is extended with `|citylight2:...`. If someone later replaces the hook, it is chained again. New children of the scene are patched on the next frame and the rest of the graph is rescanned about every 1.5 s.

- One extra texture sampler (`clAtlas`) and about ten fragment fetches. If a material has no free sampler, the terms are evaluated per vertex instead.
- Custom hooks must keep `#include <lights_fragment_begin>`, `#include <lights_fragment_end>` and `vViewPosition`. Otherwise the material is left untouched. Names starting with `cl` followed by a capital are reserved.
- The SF world's shared city material composes with this. Its own canyon occlusion and bounce (the `uExt` uniform, or the equivalent terms in older builds) fade out as citylight fades in.
- Skipped: skinned and morphed meshes, transparent, transmissive, light-mapped, wireframe and non-depth-writing materials, the player avatar and entities, and names containing words such as `fx`, `vfx`, `particles`, `decal`, `sky`, `cloud`, `impostor`, `water`.
- Opt out with `userData.noCityLight = true` on a material or object (applies to its subtree). Force a material on with `userData.cityLight = true`.

## Overlay

With `render.addPostHook`, shafts draw in the `afterFog` stage on the engine's depth texture and preserve the target's alpha. Without it, a full-screen mesh named `citylight-shafts` is added to the scene, copies the bound depth buffer and blends before other transparent objects. If depth cannot be copied, rays stop at the height map.

## Quality

| | low | medium | high | ultra |
| --- | --- | --- | --- | --- |
| Height map (each level) | 512, 6 m | 768, 5 m | 1024, 4 m | 1024, 4 m |
| CPU budget per frame | 1.5 ms | 2 ms | 2 ms | 2.5 ms |
| Light volume | 48x8, 12 m | 80x12, 10 m | 128x16, 8 m | 128x16, 8 m |
| Rays x steps | 16x8 | 24x10 | 32x12 | 48x14 |
| Shaft steps, scale | off | 16, 0.3 | 24, 0.4 | 32, 0.5 |

Initial loading and window moves use 1.5x the CPU budget. On high the textures take roughly 45 MB of GPU memory and the CPU copies roughly 65 MB. Quality is read once at creation.

## Failure handling

`createCityLight` never throws. Missing prerequisites, a failed test compile, or an error in `update` disable the module, restore materials and log one `[citylight]` warning. A single material that fails to link gets its original shader back. A shaft error disables only the shafts.

## Dependencies and contract requests

No extra dependencies and no shipped assets.

Requested, all optional: `BuildingAccess.get(id)` (the world already has it), a `point` on `building:damaged`, and `RenderSystem.cityLight` in the contract. It would also help if `ctx` exposed the module so other systems can call `sunVisibility` and `settle`.

## Known gaps

- A height field cannot represent overhangs. Bridge decks more than 14 m above water are ignored, so they cast no far shadows.
- Only geometry reported by `floorHeight` casts far shadows or occludes sky. Landmarks and destruction must provide it.
- The full-resolution map takes several seconds to fill in after load; a coarse one shows first.
- The engine skips `update` while paused, so loading pauses too.
- Beams need gaps between buildings. Looking straight into the sun through dense towers, or standing inside a beam, still reads softer than an oblique view.
- The engine now stretches its shadow cascades up to 4x with altitude, so far shadows add less in high aerial views. They matter most from low vantage points and on the low preset, where the world casts no shadow-map shadows.
- Tested only on software GL, so GPU cost is unmeasured. Not tested together with the landmark, nature, detail or destruction modules.

## Harness

`npx vite`, then open `/dev/citylight/index.html`. `L` toggles, `1`-`5` switch views, WASD/QE move. Parameters: `q`, `view`, `cam=x,y,z,tx,ty,tz`, `el`, `az`, `reach`, `msaa`, `dir` (plain directional light), `direct` (no HDR target), `depthtex`, `log`, `rev`, `capture`. `await __game.checks()` runs the integration checks. `engine-world.ts` lets the engine boot with the harness city.
