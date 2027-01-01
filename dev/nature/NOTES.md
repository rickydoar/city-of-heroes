# Nature

Entry: `src/nature/index.ts` exports `createNature(ctx): Promise<NatureModule>`. Assets live in `public/nature/` (about 9 MB).

## What it does
- About 210k trees from the DataSF street tree inventory and lidar-measured park trees, converted with `world.geoToWorld` and seated with `world.groundHeight`.
- Species: Canary Island date palm, Mexican fan palm, London plane, ficus, a generic broadleaf, Monterey cypress, eucalyptus, Monterey pine, park shrubs and coastal scrub.
- Trees stream in 128 m cells. Two instanced mesh LODs morph into each other and hand over to impostors baked at startup from 12 azimuths and 4 elevations. `ctx.quality` sets distances, budgets and density (`src/nature/util.ts`).
- Trees surveyed inside a `roadsNear` ribbon move onto the kerb. Water and building footprints are skipped. Green ground the survey left empty gets procedural fill.
- `src/nature/landmarks.ts` reads the coarsest LOD meshes under scene groups named `landmarks*` at startup and maps their footprint from above. Trees keep clear of that structure, overhangs and pergolas included, and crowns beside it are narrowed or dropped. Trees under high bridge decks are shortened to fit. Surveyed trees may stand on low landmark paving; grass and shrubs may not. The Conservatory's front garden (apart from four palms) and the lagoon side of the Palace of Fine Arts rotunda stay open.
- Near-field grass grows only on `grass` or `foliage` surfaces, clear of roads, pavements and paths.

## API beyond GameModule
- `collide(pos, radius)` pushes a capsule out of trunks.
- `settle(radius?)` builds everything around the camera at once, for teleports and screenshots.
- `setWind(k)`, `impact(info)`, `reset()`, `stats()`.
- `debug.field.query(p, r)` and `debug.models[i].crownR` are read by `src/main.ts` for `world.treesNear`. Keep them.

## Destruction
Registers with `ctx.destruction`. Impacts shake, splinter, fell or launch trees. Fire ignites and spreads, cold puts out fire and frosts trees, making them easier to break. Felled trees regrow when the player is far away.
With `kit.stats.maxLiftMass` of 300 or more, grabbing a tree uproots it as a `tree` prop (modifier `nature.uproot`, priority -10).

## Events
Emitted: `world:destroyed` (kind `tree`), `nature:ignite {point, height}`, `nature:treefall {point, height}`.
Consumed: `nature:wind {strength}`, `nature:gust {point, radius, strength}`, `nature:ignite-at {point, radius, byPlayer}`, `nature:reset`, `powersC:ignite|spread|quench`, `city:explosion`, `ground:cut`, `player:landed`.

## Optional world internals
When present, the module reads `world.exclusions`, `world.data.cover` (finer land cover) and `world.data.r.f` with `world.col.roadsNear` (which roads have pavement). It falls back to the contract API without them.

## Harness and tools
`npx vite`, then `/dev/nature/index.html?mode=grove|lineup|city&at=lat,lon&q=high`.
`tools/bake_geodata.py` and `tools/bake_textures.py` rebuild the assets.
