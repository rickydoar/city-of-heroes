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
| 55+ / 80+ | One / two extra holes open around the main one |
| ~38 / ~62 / ~82 | One hit heavily damages a house / mid-rise / tower. Smaller hits accumulate. |

### Buildings stay standing
By default buildings never collapse and never lose whole sections. `src/destruction/holes.ts` places and limits the holes (`HOLE_LIMITS`).

- Hitting a hole again widens it. Once it is at its limit, further hits open new holes nearby with intact wall between them.
- Holes are sized to their wall, kept clear of corners and the roofline, and stop short of the far wall.
- A building holds at most 12 holes. Holes may open about 40% of one floor's walls, 30% of its floor area, 30% of the whole facade and half of any stretch of one wall. Past that, hits add only chips, dust, cracks, broken glass and fire.
- Damage types tint stains, glow, dust and debris. Fire, and to a lesser degree energy, radiation and electric damage, leave lingering fires. Cold puts fires out.
- Rubble piles, craters and exposed floors have collision through `floorHeight`, `collide` and `raycast`. Openings in walls let bodies through.
- Buildings rebuild one at a time after about 75 s once the player is 320 m or more away. `?rebuild=N` sets the delay and drops the distance requirement.
- Budgets per `ctx.quality` are in `src/destruction/config.ts`.
- Without `ctx.world.buildings`, hits leave decals, dust, debris and fire. Without `world.setGroundCuts`, craters are raised rims.

### Collapse switch
`BUILDING_COLLAPSE` in `src/destruction/config.ts` is off. Setting it to `true`, adding `?collapse` to the URL, or setting `settings.collapse = true` at runtime restores the earlier behavior. The constant and URL flag also restore section collapse in `src/landmarks` and `src/landmarks3`. Bridges collapse either way.

- At power 28+ corners and roof sections break off and fall.
- Collapse modes: `pancake`, `topple`, `progressive` (floor by floor), `crumble`. Losing about 40% of one floor's support also brings down what is above, and unsupported overhangs break away.
- Collapse dust is one shared cloud that steers around buildings and runs down open streets.
- Falling masonry damages monsters when the player caused it.

## Extra impact fields
`explosive: true` (or `tags: ['explosive']`, or `kind: 'explosion'`) adds a fireball, scorch and a chance of fire. Undirected fire blasts of power 25+ and energy blasts of 50+ count as explosive by default. Pass `explosive: false` to opt out.

Impacts with a near-horizontal `dir` at ground level (charges, fissures) scuff a trail and dig no crater. Vehicle explosions from the city module only scorch the street.

## Events
Emitted:
- `world:destroyed` with kind `buildingPart` or `ground`, and `building` only when collapse is on. `size` is in metres.
- `building:damaged { id, collapsed, point, radius, damage, heavy, byPlayer, size, top?, mode? }`. `damage` is 0-1. With collapse off, `heavy` is true on the one event where `damage` reaches 1, and `size` is the building's larger dimension in metres. City health and the city's alarm treat it like a collapse. `top` is the world y of the remaining stump.
- `building:restored { id }`.

Consumed:
- `ground:cut { id, x, z, r, scorch?, duration }`, see below.
- `destruction:reset`, `destruction:rebuild { id? }`, `destruction:collapse { id, mode?, type?, dir? }` (ignored unless collapse is on).
- `destruction:ignite { point, normal?, size?, duration? }`, `destruction:extinguish { point, radius? }`.
- `destruction:calm { point, radius, duration?, dust?, fire?, debris?, slabs?, depth?, id? }` thins destruction visuals around a large power effect (`src/core/calm.ts`). Shares are fractions kept, defaulting to 0.25 dust, 0.35 fire, 0.5 debris and 0.3 slabs over 6 s. Emit it before the damage. Damage, holes and sound are unchanged. Collision changes only when `depth` caps how deep new craters dig.

## Ground cuts
This module owns `world.setGroundCuts`. Other modules emit `ground:cut`; `r: 0` removes the cut. Cuts from other modules take priority (up to 16 of the 24 slots), and cuts without a duration expire after 600 s.

- `shape: 'bed'` (default): a shallow rubble bed. Collision sinks about 0.4 m, so callers that probe the floor see the hole. Used by pack A's craters.
- `shape: 'pit'` (default for ids starting `powersD.`): a steep shaft 2-5 m deep with no collision, for effects that draw their own interior. Own craters are suppressed around it.
- Other optional fields: `depth`, `cut: false` (scorch only), `fill: false` (no fill mesh), `collide`, `debris`, `type`.

## Control API
On `__game.destruction` in the engine: `reset()`, `collapse(id, mode?, type?, dir?)`, `rebuild(id?)`, `stats()`, `settings { rebuildDelay, rebuildDistance, enabled, collapse }`.

## Harness
`npx vite`, then `/dev/destruction/index.html`. It uses the real renderer and world when present, otherwise a stub city.
Click to fire, wheel for power, 1-9 for damage type, X to collapse (with `?collapse`), B to rebuild, R to reset.
Params: `quality`, `fxq` (destruction budget only), `time`, `sun`, `cam=x,y,z,tx,ty,tz`, `stub`, `plain`, `noaccess`, `manual`, `nohud`, `range`.

## Known gaps
- In `src/world/roads.ts` the crater cut is skipped when `(fl&1)!=0 && kind<20`, so those road surfaces stay drawn over craters.
- The first hit on a building extracts its mesh and builds interiors on the main thread (tens of milliseconds).
- Each building holds up to 16 damage volumes. With collapse on, older ones merge.
- Broken windows follow the world's window grid, so they can be misaligned on photo facades.
- Performance was only measured in software rendering.
