# landmarks3

Eight San Francisco landmarks: `paintedLadies`, `palaceFineArts`, `oraclePark`, `sutro`, `alcatraz`, `cityHall`, `conservatory`, `ghirardelli`.

## Entry point
`src/landmarks3/index.ts` exports `createLandmarks(ctx): Promise<LandmarkSystem & GameModule>`.
`?landmarks3=cityHall,sutro` limits loading to the listed ids.

- Each landmark is anchored with `ctx.world.geoToWorld` at its contract coordinates and seated on `ctx.world.groundHeight`. Foundations extend below the lowest sampled ground.
- Generic buildings overlapping a modelled footprint are hidden with `ctx.world.buildings.setHidden`. `exclusions` holds the contract circle plus extra circles over structure that reaches outside it.
- One draw call per landmark. LOD 2 is built at load; LOD 1 and 0 are built on approach (at most one per frame) and LOD 0 is released when far away.
- Night lighting follows `ctx.render.uniforms.night`. A few nearby lights go through `ctx.render.light` (0/2/4/6 by quality).
- `raycast` hits carry `object: { landmark, part }`. Roofs, decks, stairs and seating are walkable.

## Destruction
A handler is registered with `ctx.destruction.register`. Impacts leave scorch, frost and holes, capped in size, and landmarks stay standing. The rest of this paragraph applies only with `BUILDING_COLLAPSE` in `src/destruction/config.ts` (or `?collapse`) on. Each landmark is split into chunks; a chunk at zero health collapses into walkable rubble and takes supported chunks with it. Damage per hit is `90 * (power / 40) ^ 2.4`, so power 40 fells a house and power 90 drops a tower section. Sutro Tower sections topple over. Damage repairs itself after 90 s once the camera is more than 900 m away.

## Events
- Emitted: `world:destroyed` (`buildingPart`, then `building` when every chunk is down), `landmark:damaged { id, part, destroyed, point }`, `landmark:destroyed { id, name, point }`, `landmark:repaired { id }`.
- Consumed: `landmarks:repair { id? }` restores one or all landmarks.

No extra runtime dependencies and no contract changes requested. Optional duck-typed input: `ctx.world.buildings` (`near`, `at`, `setHidden`).

## Code
- `builder.ts`: geometry, collider, chunk and light builder. `kit.ts`: shared architectural parts.
- `materials.ts`: patched `MeshStandardMaterial` with texture arrays, interior-mapped windows, weathering and damage.
- `collision.ts`: grid-hashed boxes, cylinders, ramps and gables.
- `models/`: one file (plus helpers) per landmark. `geo.json`: footprints in metres from each anchor.

## Tools
- Harness: `npx vite`, open `/dev/landmarks3/index.html?l=cityHall`. Params: `night=1`, `lod=0..2`, `v=<view>`, `sun=<deg>`, `bare`, `flat`. Shift+click hits.
- `tools/shoot.mjs`: headless harness capture. `tools/engine-shoot.mjs`: capture inside the real engine.
- `tools/check.ts`: headless model check (usage in the file header).
- `tools/pack_textures.py`, `make_atlas.py`: offline texture baking. `make_leaves.py` bakes the harness-only tree cards.

## Known gaps
- Buildings have no playable interiors. Collision approximates curved and open structures with boxes and cylinders.
- Sculpture (statues, the Oracle Park glove, fountain figures) is simplified and looks coarse up close.
- Vegetation, the Palace lagoon and the Alcatraz island terrain belong to the nature and world modules. Ghirardelli planters are empty.
- The Alcatraz recreation yard and second guard tower have no OSM footprint and are placed by hand.
- The Oracle Park bowl section and outfield layout are approximate, and the cove promenade is wider than the real one.
- Irregular Ghirardelli footprints are simplified to rectangles.
- The Conservatory's whitewashed look comes from pale strips laid over the glazing.
- Building a LOD 0 mesh takes roughly 15-100 ms on the main thread, which can cause a hitch on approach.

## Credits
- Footprints in `src/landmarks3/geo.json` and harness context: © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright); DataSF (PDDL). Extracted through [slop-sanfrancisco](https://github.com/unable12/slop-sanfrancisco) (MIT, © 2026 Mr.doob and Kamil (@unable0_)). Harness terrain derives from USGS 3DEP.
- PBR textures and harness skies: Poly Haven and ambientCG, CC0.
- Relief decals: public-domain photos of Palace of Fine Arts reliefs (Wikimedia Commons, DSC02444, DSC02458, DSC02466) and "Marble sarcophagus fragment MET DP310512" (CC0).
- Ghirardelli sign outlines derive from DejaVu Serif Bold (Bitstream Vera / DejaVu license).
