# Power pack C: Fire Control

## Entry points

`src/powers/c/index.ts` exports:

- `pack: PowerPack` with Fire Control and the four fire-first synergies.
- `updateFx(ctx, dt)`: engine clock that keeps effects advancing when no runtime is installed. `stepPackC` is the same function. Without it, previews run on `requestAnimationFrame`. In play, effects advance through `PowerRuntime.run`.
- `setLightUnit(u)`: optional multiplier on light intensity (default 1).
- `procLog`: per-talent trigger counts, used by the test suite.

Layout: `fire.ts` (abilities and tree), `synergies.ts`, `preview.ts`, `core/` (runtime kit, builders, base-move helpers, world fire simulation), `fx/` (particles, decals, ribbons, refraction, recipes).

## Content

- Actives: Fire Bolt (free), Flame Jet (hold, `maxDuration` 5), Ring of Fire, Firestorm.
- 40 one-point talents in four branches. Every non-granting node sets `enhances`. Base melee and throw are changed through `ctx.kit.addModifier`; movement through `player.locomotion` and overrides. Modifier and override ids start with `powersC.`.
- Synergies: `syn.thermalShock` (fire+ice), `syn.phoenixWings` (fire+flight), `syn.infernoOrbit` (fire+telekinesis), `syn.primalCataclysm` (fire+ice+lightning, 8 points each). Each has an active and a passive.
- Synergy passives recognize other packs by `DamageInfo.type` (`cold`, `electric`), `chill`/`freeze` statuses, `player.flying` and base `throw` events.

## Events

Emitted with `emitAny`:
- `ability:end {abilityId}` when a hold reaches its limit.
- `ability:cooldown {abilityId, seconds}` from the Stoke talent.
- `powersC:<kind> {point, data}` for world reactions: `ignite`, `spread`, `propIgnite`, `propExplode`, `steam`, `melt`, `quench`, `freezeWater`, `conduct`.

Consumed: `entity:damaged`, `entity:killed`.

## Integration assumptions

- Lights use the engine's artistic 1-4 scale. When `render.uniforms.skyFill` exists, `sunColor` and `skyFill` are treated as irradiance and emission is compensated with `render.lighting.exposure`.
- Statuses go through `combat.applyStatus` when present.
- Ice refraction and heat haze ride three's transmission pass, which adds one extra scene render while such an object is visible. Haze is off at `low`.
- Flammable and fuel props are recognized by `surface` and by keywords in `Prop.kind` (`tree`, `crate`, `car`, `barrel`, `fuel`...).
- Fire spread reads `world.surfaceAt`; grass, foliage and wood burn readily.

## Dependencies

None beyond three. `dev/powers-c/capture.mjs` needs `puppeteer-core` (set `PUPPETEER` to its path).

## Requested contract changes

None.

## Harness

`npx vite`, then open `/dev/powers-c/index.html`. Params: `q`, `points`, `level`, `powers`, `clean`. `window.__game` exposes `sim`, `ctx`, `pack`, `procLog`, `scene(name)`, `suite(filter)`.

- `node dev/powers-c/capture.mjs suite [filter]` runs every ability, talent and synergy.
- `node dev/powers-c/capture.mjs shots <dir> hero@2.5` and `video <dir> 20 hero,storm`.

## Known gaps

- Synergies were tested against stub partner powers only.
- Ground decals are flat quads and can clip on steep slopes.
- The fire simulation is separate from pack G's ice, so fire does not melt ice that pack G lays down. Enemy statuses do interact.
- Performance was measured only on software GL.
