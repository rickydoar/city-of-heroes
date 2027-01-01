# Landmarks (downtown set)

Hand-built Transamerica Pyramid, Salesforce Tower, Coit Tower, Ferry Building and Dragon Gate. The other landmarks live in `src/landmarks2` and `src/landmarks3`.

## Entry point
`src/landmarks/index.ts` exports `createLandmarks(ctx): Promise<LandmarkRuntime>`. Call it after the world exists and before the engine layers landmark collision over `ctx.world`.

`LandmarkRuntime` implements `LandmarkSystem` (`landmarks`, `exclusions`, `raycast`, `collide`, `floorHeight`, `update`, `dispose`) and adds:
- `group`: the root `THREE.Group`.
- `integrity(id)`: 0..1 structural integrity.
- `repair(id?)`: restores one landmark or all of them.
- `debug`: frames, sections, triangle counts and `setLod` for inspection.

`?landmarks=coit,transamerica` builds only the listed landmarks.

## Events
- Emitted: `world:destroyed` (`buildingPart`, or `building` when the last section falls), `landmark:damaged {id, section, point, power}`, `landmark:destroyed {id, name, section, point, integrity, byPlayer}`, `landmark:repaired {id}`.
- Consumed: `landmarks:repair {id?}`.
- Also calls `destruction.register`, `destruction.debris`, `audio.play('collapse')` and `cam.shake`.

## How it works
- `kit.ts` builds merged geometry and colliders. `defs/*.ts` describe each landmark at three LODs.
- `material.ts` is one patched `MeshStandardMaterial` per landmark over shared PBR texture arrays. It reads `render.uniforms` `night`, `time`, `sunDir`, `sunColor` and `skyFill`, and uses the engine's screen-space reflections when present.
- Seating samples `world.groundHeight`. Over water it uses `world.floorHeight`, so the Ferry Building sits on the pier deck. The Dragon Gate recentres and narrows itself to fit between neighbouring `world.buildings`.
- Damage: hits leave cracks and holes, capped in size, and landmarks stay standing. With `BUILDING_COLLAPSE` in `src/destruction/config.ts` (or `?collapse`) on, repeated heavy hits break sections, and a single hit of power 80 or more drops the section struck. Damaged landmarks rebuild after 150 s once the player is more than 900 m away.

## Cost
About 380k triangles if every landmark were at full detail at once, one draw call per landmark. Roughly 11 MB of assets in `public/landmarks`. No extra runtime dependencies.

## Harness and tools
- `npx vite`, then `/dev/landmarks/index.html?solo=coit&night=1&city&q=high&az=250&el=20`. Click to hit, shift-click for a heavy hit.
- `tools/fetch_textures.py`, `bake_rooms.py`, `pack_fx.py`, `bake_glyphs.py` and `bake_backdrop.py` regenerate the assets. Textures and HDRIs are CC0 from Poly Haven and ambientCG. Footprints are from OpenStreetMap (ODbL).

## Contract changes requested
None.

## Known gaps
- The "PORT OF SAN FRANCISCO" roof lettering faces the Embarcadero spawn. On the real building it faces the bay.
- Transamerica is about 10% broader than its published 53 m base.
- The Ferry Building forecourt covers a strip of low ground between the pier and the Embarcadero in the current world build.
- Landmarks have no enterable interiors.
- Colliders are boxes and cylinders, so curved and sloped surfaces are approximated.
