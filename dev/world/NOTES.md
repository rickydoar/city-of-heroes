# San Francisco world

Entry: `src/world/index.ts` exports `createWorld(ctx, onProgress?)`. Baked data and textures are in `public/world/`. Sources are credited in `src/world/CREDITS.md` and at runtime in `world.credits`.

The world covers all of San Francisco plus the Marin Headlands, Alcatraz and Treasure Island (x -12288..6144, z -8192..10240), with about 175,000 buildings and a distant East Bay horizon. It has no extra runtime dependencies and emits or consumes no events.

## Harness
`npx vite`, then open `/dev/world/index.html?q=low&view=start|aerial|fidi|jackson`. Other parameters: `cam=x,y,z,tx,ty,tz` (negative y is height above ground), `night=1`, `manual`, `nohud`. `window.__game` exposes `world`, `go`, `look`, `frame` and `setNight`.

`node dev/world/smoke.mjs [chrome] [base url]` checks queries, collision, building access and shader compilation. It needs `puppeteer-core`.

## Extras on `ctx.world`
- `startYaw`, `sunBearing`: opening view and sun. The start is on the Embarcadero promenade at Rincon Park (1496, 3.2, -464).
- `exclusions`: landmark footprints kept clear of generic buildings.
- `originSite`: suggested spot for the origin accident, in open water off the promenade.
- `credits`: `{ name, license, url }[]`.
- `pavedHeight(x, z)`: `groundHeight` raised to the pavement drawn over it. `floorHeight` already includes pavement (about 0.1 m on roads, 0.2 m on sidewalks). `src/world/pavement.ts` builds it on demand in 64 m cells from the same triangles as the near meshes. Probes more than 400 m above the ground only see cells already built, and `collide` keeps the bare terrain.
- `settle(p)`: builds all geometry around `p` synchronously.
- `setGroundCuts([{ x, z, r, cut = true, scorch = 1 }])`: up to 24 cuts. Discards terrain and road pixels inside `0.92 r` and scorches out to about `1.7 r`. `cut: false` only scorches. Each call replaces the list. Collision is unaffected. Only `src/destruction` should call it.
- `raycast(...).object` is `{ type: 'building', id, buildingId }` for building hits.

## BuildingAccess
- All optional fields are filled. Returned objects are cached and shared, so treat them as read-only. `buildings.get(id)` looks one up by id.
- `footprint` is counter-clockwise seen from above (negative shoelace area in x/z). Walking edge i from `footprint[i]` to `footprint[i+1]` goes left to right as seen from outside. The outward normal of edge direction (dx, dz) is `(-dz, dx)`.
- `near(p, r)` is a 2D query against bounding boxes. `at(x, z)` returns the tallest building covering the point. Both still return hidden buildings.
- `setHidden` toggles visuals and collision immediately, across LOD changes.
- `extract(id)` returns one `THREE.Mesh` with world-space vertices, identity transform and `userData.buildingId`. It works for hidden buildings too. Dispose its geometry when done, but never its material, which the whole city shares.
- Styles: `victorian stucco edwardian brick glass stone office industrial chinatown modern mediterranean presidio house civic garage warehouse`.
- `baseY` sits partway up the slope under the footprint, so on hills the terrain at a given edge can be above or below it. Walls extend below `baseY` into the ground.

Extra fields on each `BuildingInfo`:
- `minY`: world y where walls start. Above `baseY` for stacked upper parts of multi-part buildings.
- `gridStart`, `floors`, `windowWidth`, `windowHeight`, `windowSill`: see below.
- `trimColor`, `roof` (`flat`, `gabled`, `hipped`; pitched roofs rise above `topY`).
- `tiers`: present on stepped towers, bottom to top, `{ footprint, minY, topY }`. `footprint` and `topY` then bound the whole tower, so place rooftop detail on the last tier. Towers over 60 m also carry a crown up to about 25 m above `topY`, without collision.

## Window layout
- Along an edge of length L: `n = max(1, floor(L / bayWidth + 0.5))`, `bw = L / n`. Window k is centred at `(k + 0.5) * bw` from `footprint[i]` and is `windowWidth * bw` wide.
- Vertically, storey f starts at `baseY + gridStart + f * floorHeight`. The window spans `windowSill * floorHeight` to `(windowSill + windowHeight) * floorHeight` above that. `floors` storeys exist.
- `gridStart` is 4.4 when the building has shops (then `groundFloorHeight` is 4.4), otherwise 0 (then `groundFloorHeight` equals `floorHeight` and storey 0 is the ground floor).
- Shops: `n = max(1, floor(L / 7.5 + 0.5))` units per `shop` edge (9 m on towers). Each unit steps down with the hill. Glass runs from about 0.6 to 3.25 m, recessed 0.45 m, with an entry set 1.1 m deeper. The fascia sign spans 3.36 to 4.24 m and a ledge caps 4.4 m. Tower glass reaches 3.9 m, recessed 0.9 m, with a 2.4 m deep canopy over the middle lobby unit.
- Near the camera, window glass is recessed 0.16-0.22 m. Sills, lintels, floor bands and pilasters protrude 0.1-0.35 m, tower fins and bands 0.1-0.3 m.
- `party` edges on buildings under 12 m outside downtown and edges under 2.2 m have no windows.

The world builds walls, windows, sills, lintels, floor bands, pilasters, tower fins, storefronts with fascia signs, doors and stoops, plain roof boxes, and tower setbacks and crowns. Cornices, parapets, rooftop clutter, fire escapes, awnings, blade signs, AC units, balconies and bay windows are left to `src/detail`.

## Materials
- Every building uses one shared `MeshStandardMaterial` patched in `onBeforeCompile` (`src/world/cityShader.ts`, `src/world/gfx.ts`).
- Attributes: `position`, `normal` (int8 normalized, 4), `aA` (float4: u, v, wall length, height), `aB` (uint8x4: mode, layer, seed, aux), `aC` (uint8x4 normalized: sRGB tint, AO), `aD` (uint8x4: grid). Geometry is indexed.
- Keep all attributes when cutting geometry. `aB` and `aD` are flat-interpolated, so don't blend them across different faces. `material.clone()` drops the shader hook; reuse the same instance.
- The shader derives its tangent frame from the world normal and assumes upright walls. Rotating an extracted mesh works, but window interiors and weathering shift as it tilts.
- `world.gfx.u.tAlb` / `tNrm` are texture arrays of the PBR sets listed in `public/world/tex/materials.json` (layers 24 rubble, 25 broken concrete).
- Sidewalks, medians and paved ground share `paving()` in `src/world/terrain.ts`. Its base albedo is about 0.12 linear.
- Window and shop interiors are furnished rooms traced per pixel in `src/world/interior.ts`. Furniture is traced within about 45 m and the rooms fade out by 80 m.

## Lakes and Alcatraz
- `src/world/lakes.ts` lines every inland lake with a sloped mud and turf bank, or stone coping beside paving. Shallows are shaded in the lake water shader. Reeds and stones are built only for lakes within about 250 m. Banks, reeds and stones are visual only.
- Alcatraz has its own 2 m heightfield (`public/world/island.bin`, made by `tools/world/island.py`) with sea cliffs and ledges. `groundHeight` and collision follow it. Ground under buildings, the recreation yard, the guard tower at the road and paths keeps its original height. The yard and tower positions are copied from the landmark model in `src/landmarks3`, so update `island.py` if they move.

## Rebuilding the data
Python 3 with numpy, scipy, shapely, pillow, requests, rasterio, mapbox_earcut, orjson, imagecodecs, pyproj, pyarrow, duckdb and osmium. Go is needed only for the OSM planet fallback. From `tools/world/`:

```
python fetch.py      # raw geodata into cache/
python assets.py     # PBR arrays, interiors, decals
python shops.py      # storefront signs
python bake.py       # terrain, buildings, roads, cover
python curbs.py      # downtown curbs, pavement wear, waterfront quay
python ground.py     # ground colour and sky visibility
python island.py     # Alcatraz cliffs
```

`curbs.py` reads `streets.json`, `ground-mask.json`, `ground-mask.png` and `street-attributes.json.gz` from `cache/shared/` (or `$WORLD_SHARED_GEO`). They come from the shared geodata set, originally github.com/unable12/slop-sanfrancisco and github.com/duolahypercho/earthonline.

## Requested contract changes
None required. `setGroundCuts` and the extra `BuildingInfo` fields could become optional contract fields.

## Known gaps
- Surveyed curbs cover downtown only. Elsewhere sidewalks are generated along road centrelines.
- Buildings have no interiors. Facades are generated from style, age and land use.
- Beyond the mid distance, low buildings merge into block masses that ignore `setHidden`.
