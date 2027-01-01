# Facade and rooftop detail

`src/detail/index.ts` exports `createDetail(ctx)`. It streams cornices, parapets, bay windows, fire escapes, balconies, awnings, blade signs, AC units, wiring, household clutter and rooftop plant onto `ctx.world.buildings` around the camera. Without `ctx.world.buildings` it returns an empty module.

The returned module also has `root`, `stats` (`buildings`, `instances`, `tris`, `draws`, `debris`, `pending`), `settle()` to fill everything now, and `setEnabled(on)`.

## Events consumed
- `building:damaged {id, collapsed}` hides that building's detail and shakes a few pieces loose.
- `building:restored {id}` brings it back.
- `world:impact` knocks nearby pieces off as tumbling debris. Pieces on buildings that were never reported damaged return after 90 s once the player has left.

No events are emitted. No extra dependencies and no contract changes are requested.

## How it works
- `kit.ts` builds about 100 procedural pieces, most with a low LOD. `styles.ts` maps building styles and districts to recipes. `layout.ts` places pieces per building.
- Layout reads the optional `BuildingInfo` extras of the San Francisco world (`minY`, `gridStart`, `floors`, `windowWidth`, `windowHeight`, `windowSill`, `trimColor`, `roof`, `tiers`). When `gridStart` is present the world is assumed to draw its own sills, bands, pilasters and fascia signs.
- `probe.ts` inspects `extract(id)` near the camera for the wall material, shop ids, doors and roof obstacles. It depends on the world's vertex layout and material table (checked against world commit 8b35203) and falls back to `BuildingInfo` alone if that changes.
- Everything draws through one patched `MeshStandardMaterial` in two `BatchedMesh` draw calls (shadow casters and the rest), plus one for debris. Without `WEBGL_multi_draw`, or with `?detailNoBatch`, it falls back to one `InstancedMesh` per piece.
- Budgets per quality are in `BUDGETS` in `index.ts`. At high quality a downtown street shows about 7,500 instances and 0.4-0.7 M triangles.
- Blade signs are not repeated within 70-160 m. Cables and lantern strings across streets pick an anchor clear of the pieces on both buildings.

## Development
- `dev/detail/index.html` is a standalone harness over a stub street (`?q=`, `?manual`, `?night`).
- `dev/detail/tools/build_textures.py` packs `public/detail/` and regenerates `src/detail/shops.ts`. `bake_views.py` renders the model views it uses in Blender.

## Known gaps
- Detail has no collision.
- The world's own fascia signs can still repeat along a street.
- A building first laid out beyond the probe radius is laid out again when the camera nears it, which can shift a few pieces.
