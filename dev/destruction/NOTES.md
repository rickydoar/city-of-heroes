# Destruction

`src/destruction/index.ts` exports `createDestruction(ctx)`. Assets live in `public/destruction/` (about 10 MB). No extra dependencies.

## What it does
Every `ctx.destruction.impact` is handled here, scaled by `power`:

| Power | Result |
|---|---|
| 2-4 | Decal and a little dust |
| 4-10 | Cracks, scorch, broken glass |
| 11+ | Jagged hole with wall thickness, exposed floors, rooms, rebar, and a rubble pile at the foot of the wall |
| 16+ | Crater in the ground (12+ on soil) |
| 28+ | Corners and roof sections break off and fall |
| ~38 / ~62 / ~82 | One hit collapses a house / mid-rise / tower. Smaller hits accumulate. |

- Collapse modes: `pancake`, `topple`, `progressive` (floor by floor), `crumble`. Losing about 40% of one floor's support also brings down what is above.
- Collapse dust is one shared cloud that steers around buildings and runs down open streets.
- Damage types tint stains, glow, dust and debris. Fire, and to a lesser degree energy, radiation and electric damage, leave lingering fires. Cold puts fires out.
- Rubble piles, craters and exposed floors have collision through `floorHeight`, `collide` and `raycast`. Openings in walls let bodies through.
- Falling masonry damages monsters when the player caused it.
- Buildings rebuild one at a time after about 75 s once the player is 320 m or more away. `?rebuild=N` sets the delay and drops the distance requirement.
- Budgets per `ctx.quality` are in `src/destruction/config.ts`.
- Without `ctx.world.buildings`, hits leave decals, dust, debris and fire. Without `world.setGroundCuts`, craters are raised rims.

## Extra impact fields
`explosive: true` (or `tags: ['explosive']`, or `kind: 'explosion'`) adds a fireball, scorch and a chance of fire. Undirected fire blasts of power 25+ and energy blasts of 50+ count as explosive by default. Pass `explosive: false` to opt out.

Impacts with a near-horizontal `dir` at ground level (charges, fissures) scuff a trail and dig no crater. Vehicle explosions from the city module only scorch the street.

## Events
Emitted:
- `world:destroyed` with kind `building`, `buildingPart` or `ground`. `size` is in metres.
- `building:damaged { id, collapsed, point, radius, damage, top?, mode? }`. `damage` is 0-1 and `top` is the world y of the remaining stump.
- `building:restored { id }`.

Consumed:
- `ground:cut { id, x, z, r, scorch?, duration }`, see below.
- `destruction:reset`, `destruction:rebuild { id? }`, `destruction:collapse { id, mode?, type?, dir? }`.
- `destruction:ignite { point, normal?, size?, duration? }`, `destruction:extinguish { point, radius? }`.

## Ground cuts
This module owns `world.setGroundCuts`. Other modules emit `ground:cut`; `r: 0` removes the cut. Cuts from other modules take priority (up to 16 of the 24 slots), and cuts without a duration expire after 600 s.

- `shape: 'bed'` (default): a shallow rubble bed. Collision sinks about 0.4 m, so callers that probe the floor see the hole. Used by pack A's craters.
- `shape: 'pit'` (default for ids starting `powersD.`): a steep shaft 2-5 m deep with no collision, for effects that draw their own interior. Own craters are suppressed around it.
- Other optional fields: `depth`, `cut: false` (scorch only), `fill: false` (no fill mesh), `collide`, `debris`, `type`.

## Control API
On `__game.destruction` in the engine: `reset()`, `collapse(id, mode?, type?, dir?)`, `rebuild(id?)`, `stats()`, `settings { rebuildDelay, rebuildDistance, enabled }`.

## Harness
`npx vite`, then `/dev/destruction/index.html`. It uses the real renderer and world when present, otherwise a stub city.
Click to fire, wheel for power, 1-9 for damage type, X to collapse, B to rebuild, R to reset.
Params: `quality`, `fxq` (destruction budget only), `time`, `sun`, `cam=x,y,z,tx,ty,tz`, `stub`, `plain`, `noaccess`, `manual`, `nohud`, `range`.

## Known gaps
- In `src/world/roads.ts` the crater cut is skipped when `(fl&1)!=0 && kind<20`, so those road surfaces stay drawn over craters.
- The first hit on a building extracts its mesh and builds interiors on the main thread (tens of milliseconds).
- Each building holds up to 16 damage volumes; older ones merge.
- Broken windows follow the world's window grid, so they can be misaligned on photo facades.
- Performance was only measured in software rendering.
