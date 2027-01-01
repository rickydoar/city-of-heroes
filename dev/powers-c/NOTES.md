# Power pack C: Fire Control

## Entry points

`src/powers/c/index.ts` exports:

- `pack: PowerPack` with Fire Control and the four fire-first synergies.
- `updateFx(ctx, dt)`: engine clock that keeps effects advancing when no runtime is installed. `stepPackC` is the same function. Without it, previews run on `requestAnimationFrame`. In play, effects advance through `PowerRuntime.run`.
- `setLightUnit(u)`: optional multiplier on light intensity (default 1).
- `procLog`: per-talent trigger counts, used by the test suite.

Layout: `fire.ts` (abilities and tree), `synergies.ts`, `preview.ts`, `core/` (runtime kit, builders, base-move helpers, world fire simulation), `fx/` (particles, decals, ribbons, refraction, recipes), `syn/` (synergy visuals).

## Content

- Actives: Fire Bolt (free), Flame Jet (hold, `maxDuration` 5), Ring of Fire, Firestorm.
- 40 one-point talents in four branches. Every non-granting node sets `enhances`. Base melee and throw are changed through `ctx.kit.addModifier`; movement through `player.locomotion` and overrides. Modifier and override ids start with `powersC.`.
- Synergies: `syn.thermalShock` (fire+ice), `syn.phoenixWings` (fire+flight), `syn.infernoOrbit` (fire+telekinesis), `syn.primalCataclysm` (fire+ice+lightning, 8 points each). Each has an active and a passive.
- Synergy passives recognize other packs by `DamageInfo.type` (`cold`, `electric`), `chill`/`freeze` statuses, `player.flying` and base `throw` events.

### Synergy visuals
`src/powers/c/syn/` holds one visual class per synergy. `synergies.ts` keeps the mechanics and calls into them. Shared pieces: `common.ts` (fire ramp, strips, wakes), `sprites.ts` (pooled lit volume and fire sprites), `ice.ts` (instanced ice blades and shards), `pieces.ts` (ground, flame walls, lightning, blasts), `herolight.ts` (light cast on the hero).

Textures in `public/powers/c/`, rebuilt from `dev/powers-c/bake/`:
- `wingfire.jpg`, `trailfire.jpg`, `wallfire.jpg`, `plumefire.jpg`: looping 2D fluid simulations from `bake_fire.py` (needs g++).
- `flow.jpg`: tileable turbulence from `bake_flow.py`.
- `tongues.jpg`, `volumes.jpg`, `fracture.jpg`: from `pack_tongues.py` and `pack_syn.py`, using CC0 Unity Labs and project-generated flipbooks plus generated fracture masks.

## Events

Emitted with `emitAny`:
- `ability:end {abilityId}` when a hold reaches its limit.
- `ability:cooldown {abilityId, seconds}` from the Stoke talent.
- `destruction:calm` before synergy blasts, to thin the world's dust, fire and debris around them.
- `powersC:<kind> {point, data}` for world reactions: `ignite`, `spread`, `propIgnite`, `propExplode`, `steam`, `melt`, `quench`, `freezeWater`, `conduct`.

Consumed: `entity:damaged`, `entity:killed`, `kit:throwImpact`.

## Integration assumptions

- Particles fade softly against `render.depthTexture` when the host exposes it, and against the floor height otherwise.
- Lights use the engine's artistic 1-4 scale, capped at 4 with range capped at 45 m. Screen flashes and shockwaves are capped too. When `render.uniforms.skyFill` exists, `sunColor` and `skyFill` are treated as irradiance and emission is compensated with `render.lighting.exposure`.
- Statuses go through `combat.applyStatus` when present.
- Ice refraction and heat haze ride three's transmission pass, which adds one extra scene render while such an object is visible. Haze is off at `low`.
- Dodge frames and invulnerability (`player.iframes`, `player.invulnerable`) suppress defensive procs, and Jet Hover yields while `player.drive` is set.
- Flammable and fuel props are recognized by `surface` and by keywords in `Prop.kind` (`tree`, `crate`, `car`, `barrel`, `fuel`...).
- Fire spread reads `world.surfaceAt`; grass, foliage and wood burn readily.

## Dependencies

None beyond three. `dev/powers-c/capture.mjs` needs `puppeteer-core` (set `PUPPETEER` to its path).

## Requested contract changes

None.

## Harness

`npx vite`, then open `/dev/powers-c/index.html`. Params: `q`, `points`, `level`, `powers`, `clean`. `window.__game` exposes `sim`, `ctx`, `pack`, `procLog`, `scene(name)`, `suite(filter)`.

- `node dev/powers-c/capture.mjs suite [filter]` runs every ability, talent and synergy.
- In the real engine, `await import('/dev/powers-c/engine-driver.ts')` exposes `window.__c` for staging abilities.
- `node dev/powers-c/capture.mjs shots <dir> hero@2.5` and `video <dir> 20 hero,storm`.

## Known gaps

- Primal Cataclysm and Inferno Orbit were checked with the real lightning and telekinesis packs. Ice and flight were stand-ins.
- Ground decals are flat quads and can clip on steep slopes.
- The fire simulation is separate from pack G's ice, so fire does not melt ice that pack G lays down. Enemy statuses do interact.
- Performance was measured only on software GL.
