# Power pack B: Telekinesis and Gravity Control

## Entry point
`src/powers/b/index.ts` exports `pack: PowerPack`, `updateFx(ctx, dt)` (advances effects when no runtime drives them) and `procs` (a debug counter map of how often each talent fired).
Assets load lazily from `public/powers/b/` (about 6 MB) through `import.meta.env.BASE_URL`. No extra runtime dependencies.

| File | Contents |
| --- | --- |
| `telekinesis.ts`, `gravity.ts` | The two trees: 40 one-point nodes each in 4 branches, 4 actives each |
| `synergies.ts` | 8 active synergies and 1 passive pairing |
| `core/tree.ts` | Tree, ability, synergy and preview builders |
| `core/kit.ts`, `core/moves.ts` | Combat helpers, base-kit hooks, gripping and hurling bodies |
| `fx/` | Particles, ribbons, refraction, debris and composite effects |

## Content
Both powers have `baseAbility: ''` and a `perk`. Every talent that modifies something sets `enhances`. All actives are instant, so `maxDuration` is unused.

- **Telekinesis** (perk Distant Grip: long-range grab, grabs enemies, ranged strikes). Actives: Repulse, Suspension, Debris Storm, Upheaval.
- **Gravity Control** (perk Heavy Hands: heavier blows and throws, no fall damage). Actives: Gravity Well, Crush, Gravity Inversion, Singularity.
- **Synergies**: Orbital Barrage, Glacier Lance Volley, Tesla Puppets, Boulder Storm, Event Horizon, Gamma Singularity, Orbit Breaker, Cosmic Collapse (triple), Tidal Grip (passive, telekinesis + gravity).

## Integration assumptions
- **Base kit**: one aggregated `ctx.kit.addModifier` per runtime, priority 10. Some talents cancel `dodge` and `melee` in `before`. Quarry claims an empty `grab` in `before`. Torn-up slabs and rubble always come from the ground. Moves cancelled by other modifiers are ignored. A dodge replaced by this pack restores `player.iframes`.
- **Held bodies**: enemies and props are moved by calling `setHeld(true)` and writing `position` each frame. Enemies also get the `held` status. Entities tagged `boss`, `huge`, `anchored` or `immovable` are never gripped. Grips time out after 12-14 s. A gripped prop's `health` is padded and restored on release, so the power's own area damage does not shatter it. Abilities that top up with torn pavement prefer substantial props and skip litter.
- **Spawned props**: `ctx.props.spawn(kind, p, size, object)` is always given this pack's own fractured mesh. Geometry and materials are shared, so the prop system should not rely on disposing them permanently. `mass` is capped to the city's native scale for that size. `object.scale` is shrunk while a prop is swallowed and restored before removal.
- **Combat**: statuses go through `combat.applyStatus` when present. `shock` is paired with `stun`. Defensive modifiers skip hits the player is invulnerable to. Overlapping weak `destruction.impact` calls are dropped.
- **Damage tags** sent: `aoe`, `dot`, `proc`, `thrown`, `antiAir`, `execute`, `ultimate`. Defensive talents read `projectile` on incoming damage.
- **Movement**: dashes and hovers use `player.addOverride`. Talents raise `locomotion.airJumps`, `jumpSpeed`, `noFallDamage` and `canHover` and expect the game to reset locomotion on loadout changes.
- **Rendering**: one effect system per `GameContext`, added to `ctx.scene` as `powersB.fx`. `render.light` intensities are mapped to 0.5-4 with ranges up to 45 m. Emissive output is scaled by `render.lighting.exposure`, and smoke is lit from `uniforms.sunColor` and `uniforms.skyFill`. Screen flashes and shockwaves are capped. Ultimates raise `overcast` through one shared saved state and restore it when the last one ends.
- **Refraction**: `fx/grab.ts` copies the current render target once per frame with `blitFramebuffer` before the first refractive effect. It supports single-attachment UnsignedByte, HalfFloat and Float targets and draws at render order 3.5-4.5, ahead of the city's smoke. `render.depthTexture` (or a copied depth buffer) softens particles and keeps foreground objects out of the distortion. On `low` quality, or if the copy fails, effects fall back to plain translucency.
- **Previews**: `preview()` is driven by `updateFx`. Without that call, a hidden clock mesh inside the scene drives it.

## Events and sounds
Consumed: `entity:damaged`, `entity:killed`, `ability:cast`, `kit:throwImpact`. No custom events are emitted.
Sounds: `telekinesis.grab|push|throw`, `gravity.well|crush|lift|singularity`, `impact.heavy`, `explosion.small|medium|large`, `collapse`, `charge`, `ice.spike`, `lightning.chain`.

## Requested contract changes
- An official way to obtain the scene color for refraction, and `render.depthTexture`, `render.lighting.exposure`, `uniforms.skyFill`, `combat.applyStatus` and `player.iframes` in the contract.
- A way to keep held props from being shattered by their holder's own area damage.
- A way to scale or hide a held prop that also applies to instanced props.

## Harness
`npm run dev`, then open `/dev/powers-b/index.html`. Params: `?power=gravity&pts=20&q=low|medium|high|ultra&manual&clean`.
`window.__game` exposes the sim plus `testAll(only?)`, `scene(name)`, `advance(sec)` and `render()`.
- `dev/powers-b/test.ts` checks tree structure, fires every talent and synergy, and checks for stuck bodies and leaked effects.
- `node dev/powers-b/capture.mjs dev/powers-b/stills.mjs <out>` and `video.mjs` record media (needs `puppeteer-core`; set `PUPPETEER`, `PORT`, `SHOTS`, `CLIPS`).
- `node dev/powers-b/engine-check.mjs <out> [w] [h] [quality]` runs the pack inside the assembled game (`POWERS`, `ONLY`, `QUERY`).

## Synergy effects
`src/powers/b/synfx.ts` draws the synergies, built on the kit in `src/powers/a/synfx/`. Blasts pass `fx: false` and replay the stock explosion's shake, hit stop and sound. Spawned boulders get their rock mesh after spawning, so their collision size is unchanged. Orbit Breaker and Gamma Singularity cap crater depth below a metre through `destruction:calm`. Capture them with `dev/powers-a/synergy-capture.mjs`.

## Known gaps
- Tested in the harness and in the assembled build on `main` (519a1c6). Glacier Lance Volley and Orbit Breaker were only tested in the harness, because ice and flight were not in that build.
- In the living-city module, native props are drawn instanced, so the shrink while being swallowed is invisible for them.
- Balance has only been checked against harness targets, and frame rate only on software GL.
- The showcase video was recorded in the harness.
- The first cast of an effect compiles its shaders.
