# Living city, props and debris

## Entry point
```ts
import { createCity } from '@/city';
const mod = await createCity(ctx); // { city, props, update, dispose }
ctx.city = mod.city; ctx.props = mod.props;
```
Traffic, parked cars, street props and pedestrians are built from `ctx.world.roadsNear()` and streamed around the player. Boats follow `isWater`. Assets (15 MB) load from `public/city/`. No extra runtime dependencies. Construction touches only `scene`, `world`, `destruction` and `events`.

## What it provides
- Traffic with IDM car following, signals, stop signs, 25 vehicle types (Muni bus, robotaxi, taxi, emergency vehicles, cable car, streetcar) and parked cars.
- Boats, ferries, gulls, pigeons and distant airliners.
- Pedestrians that walk in pairs, chat, sit, wait at crossings, flee, cower, gawk and cheer.
- About 60 street prop types, most of them loose and under 60 kg.
- Rigid-body props, vehicle dents, broken glass, fire, explosions, hydrant geysers and sparking poles.
- The shared debris, dust, glass and smoke service.

## Conventions
- `destruction.debris(point, kind, amount, speed, dir)`: `amount` is roughly a chunk count (10 small hit, 50 wall breach, 200 floor collapse, 600+ tower); `speed` in m/s.
- `props.spawn(kind, p, size, object?)`: `size` is the largest dimension in meters. Kinds: `boulder`, `slab`, `rubble`, `ice`, `girder`, `car`, or any model id (`bus`, `crate`, `barrel`, `bin`, ...). Unknown kinds become rubble. Mass is about 500 kg × size³ for rock.
- Explicit mass for spawned props: set `object.userData.mass` (kg) before `spawn`, pass a fifth argument `{ mass }`, or assign `prop.mass` afterwards. Without one, custom meshes weigh 800 kg/m³ of their bounding box (500 for ice).
- `props.query` returns nearest first. `Prop.kind` is `car`, `bus`, `truck`, `tram`, `boat`, `lamppost`, `trafficlight`, `hydrant`, `sign`, `bin`, `crate`, `box`, `barrel`, `bench`, ...
- `Prop.anchored` is true for fixed props (lamps, signals, hydrants, signs) until torn loose.
- `Prop.object` is a proxy at the centre of mass; rotating it rotates the prop. Its `scale` and `visible` affect only how the prop is drawn.
- Held props ignore `destruction.impact`, explosions and `Prop.damage` tagged `aoe`, `dot` or `explosion`. Other direct `Prop.damage` calls still apply.
- Surviving props keep `health >= 1`, wrecks included, so they stay grabbable. `health` is 0 only once removed.
- Props launched with damage info fall at 9.81 m/s² to match the aim lead used by the engine and powers. Other bodies fall at 20.
- Unempowered `base.melee` hits only bruise vehicles. With `kit.stats.meleeDestruction > 0` they dent and throw them.
- `world:destroyed.size` is emitted in meters (prop radius).
- The nearest civilians (16-40 by quality) are registered in `ctx.entities` with team `civilian`.
- `city.density` scales traffic and crowds (0-2). `city.clear` removes traffic, people, props and fires in a radius.
- Extras on `ctx.city`: `cheer(point, radius)`, `fx` (the effects service), `debug`.
- Destroyed street furniture returns after 60 s when the player is over 90 m away.
- Building damage and rubble are left to `src/destruction`. A collapsed or heavily damaged building (`building:damaged` with `collapsed` or `heavy`) alarms the neighbourhood. Only when `world.buildings` is absent does this module add collapse dust and rubble on `world:destroyed`.

## Player collision
`city.collide(pos, radius): boolean` has the same shape as `nature.collide`. It moves `pos` horizontally out of vehicles and large solid props and returns true when it did. Chain it in `src/main.ts`:
```ts
player.extraCollide = (p, r) => { const a = nature?.collide?.(p, r) ?? false; const b = city.city.collide?.(p, r) ?? false; return a || b; };
```
- `pos` is the bottom of the probe, which the engine places 0.5 m above the feet. Nothing blocks once `pos` is above the top of the box.
- Solid: land vehicles and props of 150 kg or more with a chunky box (dumpsters, containers, barriers, carts, boulders). Poles, signs, shelters, thin slabs and small loose props are skipped, as are held, airborne and thrown props and anything moving faster than 4 m/s.
- A player who ends up deep inside a box, for example after dropping through a roof or teleporting, walks out freely.
- Plowing needs no gating by the integrator. Above 20 m/s horizontally with `kit.stats.meleeDestruction > 0` or `player.mass >= 400`, and above 32 m/s for anyone, the player is not blocked and the obstacle is knocked aside. Base dodges and lunges (`player.drive`) only plow above 32 m/s. The same rule runs in `update`, so powers that move the player without `moveAndCollide` plow too.

`powers:timeDilation` is left to the engine, which scales the `dt` passed to `update`.

## World data
- Signals, stop signs, bus stops, hydrants, benches, meters and other furniture come from real survey data (`public/city/geo.bin`) when the world's roads line up with San Francisco. Elsewhere placement is procedural.
- Optional `RoadPath` fields `oneway`, `lanes`, `bridge`, `sidewalk` are honored. Without them the module reads the same facts from the San Francisco world's internal road table (`world.data.r`, `world.col.roadsNear`) and matches its painted lanes, road lift (0.07 m) and sidewalk lift (0.16 m).
- Props avoid `world.exclusions`.
- Bridge traffic uses `decks` from `world.decks`, `ctx.decks`, `ctx.landmarks[].decks` or `window.__game.landmarks[].decks` (the only one the engine fills today), or deck entries appended to `world.roadsNear`. After `bridge:collapse`, cars on the span fall and others wait until the deck is back.

## Events
Emitted:
- `world:destroyed` (`vehicle`, `prop`)
- `city:explosion { point, radius, byPlayer }`
- `city:hydrant { point }`
- `city:propImpact { prop, point, normal, speed, power, by }`

Consumed: `world:destroyed`, `ability:cast`, `player:landed`, `entity:killed`, `level:up`, `challenge:completed`, `boss:spawned`, `powers:blackout`, `building:damaged`, `bridge:collapse`, `bridge:repair`, `preview:start`, `preview:end`, and:
- `city:cheer { point?, radius? }`
- `city:alarm { point, radius? }`
- `city:fx { kind, point, size?, radius?, height?, duration?, surface? }`, kind one of `explosion collapse splash fire smoke geyser sparks steam`.

## Requested contract changes
- Add optional `oneway`, `lanes`, `bridge`, `sidewalk` to `RoadPath`.
- Forward landmark `decks` to `world.decks` in `mergeLandmarks`.
- Add an optional `{ mass }` argument to `props.spawn`, or document `object.userData.mass`.
- Document the units of `debris` `amount` and `world:destroyed.size`, and add optional `cheer`, `collide` and `exclusions`.

## Known gaps
- The player can pass over vehicles but not stand on them.
- Resting bodies don't stack on each other, and cars don't change lanes.
- Cable cars, streetcars, boats and birds are modelled in code and look simpler than the sourced cars.
- Traffic vanishes at the Yerba Buena tunnel portals and at the Oakland end of the Bay Bridge, where no road continues.
- Knocked-down pedestrians tip over rigidly.
- Rebuilding the road graph costs about 10 ms every 90 m of travel.

## Harness and tools
`npm run dev`, then `/dev/city/`. Flags: `?q=low`, `?night`, `?plain`, `?manual`, `?sun=<rad>`. `window.__game` exposes `dbg`, `sim`, `look`, `hit`, `stats`.
`dev/city/tools/` holds the offline converters (need `@gltf-transform/*`, `meshoptimizer`, `sharp`, numpy, Pillow, scipy).
