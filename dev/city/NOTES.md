# Living city, props and debris

## Entry point
```ts
import { createCity } from '@/city';
const mod = await createCity(ctx); // { city, props, update, dispose }
```
Traffic, parked cars, street props and pedestrians are generated from `ctx.world.roadsNear()` and streamed around the player. Assets load from `public/city/`. No extra runtime dependencies.

## Conventions
- `destruction.debris(point, kind, amount, speed, dir)`: `amount` is roughly a chunk count (10 small hit, 50 wall breach, 200 floor collapse, 600+ tower); `speed` in m/s.
- `props.spawn(kind, p, size)`: `size` is the largest dimension in meters. Kinds: `boulder`, `slab`, `rubble`, `ice`, `girder`, any vehicle or prop id (`car`, `bus`, `crate`, `barrel`, ...). Unknown kinds become rubble.
- `Prop.anchored` is true for fixed props (lamps, signals, hydrants, signs) until torn loose.
- Surviving props keep `health >= 1`, including wrecks, so they stay grabbable. `health` is 0 only once removed.
- Thrown props launched with damage fall at 9.81 m/s² to match the engine's aim lead.
- `world:destroyed.size` is emitted in meters (prop radius).
- Nearby civilians are registered in `ctx.entities` with team `civilian`.
- Extras on `ctx.city`: `cheer(point, radius)`, `fx`, `debug`.

## Events
Emitted: `world:destroyed` (vehicle, prop), `city:explosion {point, radius, byPlayer}`, `city:hydrant {point}`, `city:propImpact {prop, point, normal, speed, power, by}`.

Consumed: `world:destroyed`, `ability:cast`, `player:landed`, `entity:killed`, `level:up`, `challenge:completed`, `boss:spawned`, `powers:blackout {point, radius, duration}`, `building:damaged`, `city:cheer {point, radius}`, `city:alarm {point, radius}`, `city:fx {kind, point, size, radius, height, duration, surface}` where kind is explosion, collapse, splash, fire, smoke, geyser, sparks or steam.

## Harness
`npm run dev`, open `/dev/city/`. `?q=low`, `?night`, `?plain`, `?manual`. `window.__game` exposes the systems.

## Known gaps
Work in progress.
