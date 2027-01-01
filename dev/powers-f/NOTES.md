# Power pack F: Electrical Blast and Radiation Emission

## Entry points
- `src/powers/f/index.ts` exports `pack: PowerPack` (also the default export).
- `updateFx(ctx, dt)` is optional. Installed runtimes tick the effects, and rendering ticks them when no runtime exists.
- Both powers implement `preview(ctx, at)`. It stages a loop about 8 m wide and 9 m tall around `at` and touches no gameplay state.

## Contents
- `lightning.ts`, `radiation.ts`: 5 actives and 40 one-point talents each, in 4 branches.
- `synergies.ts`: the 6 required synergies plus Cherenkov Cascade (lightning+radiation) and Fusion Ignition (lightning+radiation+energy, 10 points each).
- `core.ts`: shared gameplay helpers. `vfx/`: the effects toolkit.

## Engine integration
Tested in the real engine (`cursor/engine-826b` at 5e478d8) with the game module (`cursor/game-systems-ui-c440`) on the stub world.
- `Fx.light` maps internal strengths to the engine's artistic scale (0.3-3.5), caps range at 45 m and lifts timed lights off the floor.
- Emissive output is scaled against `render.lighting.exposure`, and smoke is lit from `uniforms.sunColor` and `uniforms.skyFill`. Without those extras (the harness) a simpler fallback is used.
- Soft particles and refraction masking use `render.depthTexture` when present. Custom blending preserves the target's alpha.
- Screen effects pass through a wrapper in `Fx.sfx` that scales them down.
- Weather effects save `render.weather` and restore it when the last one ends or its runtime is disposed. Without the getter they fall back to `setWeather({})`.
- Anchored props (`Prop.anchored`) conduct current and can be irradiated, and Overcharge prefers them, but they are never lifted, launched or destroyed by the pack.
- Charged Bolts prefers the `secondary` slot, which the game grants to base abilities.
- Kit hooks skip cancelled moves and unavailable air jumps, use unique ids, filter `land` by `e.speed`, and treat `airAttack` step 1 as the engine's slam. `shock` is paired with a slow or short stun because the engine gives it no effect.
- `install` runs before any `activate` of that power's abilities. Synergy abilities work even without `install` or with a shared runtime.
- Hold and charge abilities set `maxDuration` (Gamma Beam 3.5 s, Voltaic Lance 4 s with `maxCharge` 1 s). Every non-granting talent sets `enhances`. Both powers have a `baseAbility`, so neither needs `perk`.
- Cancelling `dodge` or `airAttack` in `before` skips the default move, and the pack then moves the player through a locomotion override.
- Talent `col` is local to its branch (0 or 1). `tier` runs 0-6.

## Events
- Consumed: `entity:damaged`, `entity:killed`, `kit:throwImpact`.
- Emitted: `notify`, `ability:end` when Gamma Beam runs out, and `powers:blackout` `{ point, radius, duration }` through `emitAny` when the Blackout talent charges a point. The city may dim street lights there. Nothing depends on it.
- Sounds requested: `electric.zap`, `electric.charge`, `thunder`, `charge`, `beam.loop`, `explosion.small`, `explosion.large`, `impact.light`, `impact.heavy`, `fire.cast`, `ice.shatter`, `collapse`, `whoosh`.

## Hooks for other packs
- `ctx.powers.runtime('radiation').state.kit.s.addZone(pos, radius, seconds)` and `.zones`.
- `ctx.powers.runtime('lightning').state.kit.s.strike(ground, size, baseDamage)` and `.conduct(point, size)`.

## Dependencies
None beyond three.js.

## Synergy effects
- `src/powers/f/syn/` draws the synergies of packs F and G. `kit.ts` is the shared effect engine (one per game context, advanced by `updateFx`), `common.ts` holds reusable pieces, and `storm.ts` and `rad.ts` hold one function per synergy. `synergies.ts` keeps the rules and calls these at the same moments as before.
- The engine reads scene depth and colour through an `afterFog` post hook, only while an effect is alive. Without that hook, projected decals and heat haze are skipped.
- Each synergy emits `destruction:calm` before it damages the world, which thins destruction dust, fire and debris around it. Large effects also open a shallow `ground:cut` bed at their centre so a deep crater does not swallow them.
- Atlases `public/powers/f/syn_*.jpg` come from `python3 dev/powers-f/pack_synergy_vfx.py <library root>`.
- `node dev/powers-f/synergy-shots.mjs stills|video <out> [ids,...] [--root dir]` captures synergies in the real game at 4 PM. `--root` points at another checkout for comparison shots.

## Requested contract changes
- A shared way to layer weather effects, so overlapping effects from different packs restore correctly.

## Known gaps
- Refraction copies the current render target. With a multisampled target it reads three.js internals and turns itself off if that fails.
- Ground decals are flat quads, so they can float or clip on steep slopes.
- Not yet checked against the real world, monsters or destruction modules. Balance was checked only against stubs.

## Harness
- `npx vite`, then open `/dev/powers-f/index.html?powers=lightning,radiation&level=40&mastery=0.5`. Add `&time=14` for daylight, `&free=1`, `&clean=1`, `&quality=low`.
- Keys: WASD, drag to look, LMB/RMB, 1-6, Q/E, F grab, G melee, Ctrl dodge, T talents, K free casts, N reset, H hide HUD.
- `node dev/powers-f/test.mjs` exercises every ability, talent and synergy headlessly. `node dev/powers-f/test.mjs dev/powers-f/test-all.ts list` prints the trees.
- `capture.mjs` records stills and frames with playwright-core (`PW`, `CHROME`, `URL` env vars).
- With the engine and game module checked out alongside, `URL=http://localhost:5190 node dev/powers-f/engine-run.mjs exercise|stills|eval|video <outdir> [args]` drives the pack in the real renderer (`stills golden lightning.bolt radiation.atomicBlast@3.5`, `video bolts beam fulg storm nuke` at 24 fps). `Q`, `W`, `H` and `QS` set quality, size and extra query flags.
