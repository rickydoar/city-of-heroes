# Power pack F: Electrical Blast and Radiation Emission

## Entry points
- `src/powers/f/index.ts` exports `pack: PowerPack` (also the default export).
- `updateFx(ctx, dt)` is optional. Installed runtimes tick the effects, and rendering ticks them when no runtime exists.
- Both powers implement `preview(ctx, at)`. It stages a loop about 8 m wide and 9 m tall around `at` and touches no gameplay state.

## Contents
- `lightning.ts`, `radiation.ts`: 5 actives and 40 one-point talents each, in 4 branches.
- `synergies.ts`: the 6 required synergies plus Cherenkov Cascade (lightning+radiation) and Fusion Ignition (lightning+radiation+energy, 10 points each).
- `core.ts`: shared gameplay helpers. `vfx/`: the effects toolkit.

## Assumptions about the engine
- `ctx.render.light` intensity is in candela (three.js physically based, decay 2). Typical values are 15-300.
- Effects output HDR color (cores around 5-20) and expect bloom with a threshold near 1-1.5.
- `ctx.render.uniforms.sunDir` points toward the sun and `sunColor` is near unit range. `timeOfDay` drives extra bolt contrast in daylight.
- `install` runs before any `activate` of that power's abilities. Synergy abilities work even without `install` or with a shared runtime.
- Hold and charge abilities set `maxDuration` (Gamma Beam 3.5 s, Voltaic Lance 4 s with `maxCharge` 1 s). Every non-granting talent sets `enhances`. Both powers have a `baseAbility`, so neither needs `perk`.
- Cancelling `dodge` or `airAttack` in `before` skips the default move, and the pack then moves the player through a locomotion override.
- Talent `col` is local to its branch (0 or 1). `tier` runs 0-6.

## Events
- Consumed: `entity:damaged`, `entity:killed`.
- Emitted: `notify`, `ability:end` when Gamma Beam runs out, and `powers:blackout` `{ point, radius, duration }` through `emitAny` when the Blackout talent charges a point. The city may dim street lights there. Nothing depends on it.
- Sounds requested: `electric.zap`, `electric.charge`, `thunder`, `charge`, `beam.loop`, `explosion.small`, `explosion.large`, `impact.light`, `impact.heavy`, `fire.cast`, `ice.shatter`, `collapse`, `whoosh`.

## Hooks for other packs
- `ctx.powers.runtime('radiation').state.kit.s.addZone(pos, radius, seconds)` and `.zones`.
- `ctx.powers.runtime('lightning').state.kit.s.strike(ground, size, baseDamage)` and `.conduct(point, size)`.

## Dependencies
None beyond three.js.

## Requested contract changes
- A defined unit for `RenderSystem.light` intensity.
- A way to read and restore the current weather. Storms currently reset weather to clear.
- `Prop.anchored`, so powers can tell fixed street furniture from loose props.

## Known gaps
- Refraction copies the current render target. With a multisampled target it reads three.js internals and turns itself off if that fails.
- Ground decals are flat quads, so they can float or clip on steep slopes.
- Smoke has no depth-buffer soft fade. It fades against terrain height only.
- Balance was checked only against stubs.

## Harness
- `npx vite`, then open `/dev/powers-f/index.html?powers=lightning,radiation&level=40&mastery=0.5`. Add `&time=14` for daylight, `&free=1`, `&clean=1`, `&quality=low`.
- Keys: WASD, drag to look, LMB/RMB, 1-6, Q/E, F grab, G melee, Ctrl dodge, T talents, K free casts, N reset, H hide HUD.
- `node dev/powers-f/test.mjs` exercises every ability, talent and synergy headlessly. `node dev/powers-f/test.mjs dev/powers-f/test-all.ts list` prints the trees.
- `capture.mjs` records stills and frames with playwright-core (`PW`, `CHROME`, `URL` env vars).
