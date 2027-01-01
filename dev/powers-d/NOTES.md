# Power pack D: Super Speed and Earth Mastery

## Entry point
`src/powers/d/index.ts` exports `pack: PowerPack` with `speed`, `earth` and eight synergies. It also exports `updateFx(ctx, dt)`, which the engine calls every frame. Importing it in a browser starts preloading `public/powers/d`.

- `core.ts`: runtime helper, talent and ability builders.
- `speed/`, `earth/`: the two trees (40 one-point nodes, 4 actives each, free perk via `install`).
- `synergies.ts`, `synfx/`: Living Lightning, Fire Tornado, Phantom Rush, Volcano, Tectonic Upheaval, Fault Runner (speed+earth), Fallout Storm (speed+radiation), Pyroclastic Storm (earth+fire+lightning).
- `fx/`: one shared VFX service per `GameContext`, ticked by the installed runtimes.
- `synfx/`: synergy effects, also used by pack E. `kit.ts` holds the particles, ribbons and scheduling, `fx.ts` the depth-projected ground marks, raymarched volumes and bursts, `solid.ts` the lit rock materials. Textures are packed by `dev/powers-d/build_synfx.py`. Ground marks, volumes and world dimming need `render.addPostHook` and are skipped without it.

Every talent sets `enhances`, both powers set `perk`, and hold/toggle synergies set `maxDuration`.

## Events
Emitted:
- `ground:cut {id, x, z, r, scorch, duration}` for wide chasms, at most 8 live at once, and under synergy effects that draw their own ground damage (shallow non-colliding beds or small pits). `r: 0` removes one.
- `destruction:calm {id, point, radius, duration, dust, fire, debris, slabs}` before a synergy's damaging blasts, to thin destruction dust and debris around it (`calm()` in `synfx/fx.ts`).
- `powers:timeDilation {center, radius, scale, duration, source}` when Accelerated Perception starts. Informational; the slow itself is applied as a status.
- `ability:end {abilityId}` when Living Lightning runs out of targets.

Consumed: `player:landed`, `entity:killed`, `status:applied`, `ability:cast`.

## Engine integration
- Chasms are projected from scene depth in `render.addPostHook('afterOpaque')`, so they sit on whatever ground was drawn and fill holes left by `ground:cut`. Without the hook they fall back to a strip over `floorHeight`.
- Lights are sent in the engine's 0.5-4 range, capped at 45 m. Emissive output is scaled by `1 / render.lighting.exposure`. Smoke and decal lighting follow `render.uniforms` when `skyFill` is present.
- Duck-typed extras, all optional: `player.sprinting`, `player.drive`, `player.canAct`, `combat.applyStatus`. While an override drives, dodge input is forwarded to `kit.perform('dodge')` and `sprinting` is restored so melee becomes a sprint attack.
- Damage from this pack carries the `proc` tag.

## Dependencies and contract requests
No extra dependencies. Optional contract additions: `render.addPostHook`, `combat.applyStatus`, `player.sprinting`, and a way for overrides to receive dodge input.

## Harness
- `node dev/powers-d/test.mjs [entry] [filter]` runs every ability, talent and synergy headlessly and checks for leaks.
- `npx vite`, then `/dev/powers-d/index.html?powers=speed,fire&mastery=1&free`. T opens the talent panel.
- `node dev/powers-d/capture.mjs <dir> <url>` records the showcase shots.

## Known gaps
- Raised rocks and chasms have no collision. Rampart pushes enemies back and blocks their damage in code.
- Chasm interiors ignore shadows cast by buildings.
- Flat decals can clip on very uneven ground.
- Tested in the assembled game on main with the real fire, lightning and shadow packs. Gravity and radiation pairings were tested against stubs only.
- `shock` is paired with a slow and a brief stun, since the engine gives it no effect.
