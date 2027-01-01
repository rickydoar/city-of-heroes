# Power pack G: Ice Control

## Entry points
- `src/powers/g/index.ts` exports `pack: PowerPack` (also the default export).
- `updateFx(ctx, dt)` advances effects when no runtime is installed. It is safe to call more than once per frame.
- `ice.preview(ctx, at)` loops an 8.5 s scene about 14 m wide and 8 m tall, laid out across the camera. It touches no gameplay state.

## Contents
- `ice.ts`: 5 actives (Frost Lance, Arctic Gale, Glacial Surge, Ice Rampart, Whiteout), 40 one-point talents in 4 branches, and the movement override.
- `frost.ts`: chill, freeze, shatter, frozen ground and water, thrown ice blocks.
- `synergies.ts`: Superconductor (lightning), Permafrost (earth), Absolute Zero Dash (speed), plus Avalanche Fist (strength).
- `core.ts`: gameplay helpers adapted from pack F. `vfx/`: procedural ice shapes, refraction shader, draped decals, particles.

## Behavior
- Four chill stacks freeze an ordinary enemy (elites 1.5x, bosses 3x and briefly). Statuses used: `chill`, `freeze`, `root`, `stun`, `blind`, `shield`, `empower`, `haste`, `invulnerable`, `shock`.
- Frozen water is walkable by the player through the `ice.move` override (priority 5), which also drives skating and the aerial ice bridge.
- Ice Rampart pushes enemies out of its volume and cancels damage whose source is on the far side.
- Cold Slip cancels the default dodge and grants 0.35 s of `invulnerable`.
- Whiteout saves `render.weather` once for the whole pack and restores it when the storm ends or the runtime is disposed.

## Events
- Consumed: `entity:damaged`, `entity:killed`, `kit:throwImpact`, `city:propImpact`, `city:explosion`, `powersC:ignite` (fire melts frozen ground).
- Emitted: `ability:cooldown`, `ground:cut`, `nature:gust`, `status:applied` (only without `combat.applyStatus`), and `ice:surface { point, radius, duration, water }` whenever ground or water freezes. Nothing depends on `ice:surface`.
- Sounds requested: `ice.cast`, `ice.impact`, `ice.freeze`, `ice.spike`, `ice.burst`, `ice.shatter`, `ice.loop`, `ice.ultimate`, `collapse`, `earth.quake`, `lightning.zap`, `thunder`, `whoosh`.

## Hooks for other packs
- `ctx.powers.runtime('ice').state.kit.s.frost`: `add(e, stacks)`, `freeze(e, seconds)`, `shatter(e, damage, radius)`, `frozen(e)`, `surface(point, radius, seconds)`, `melt(point, radius)`, `onIce(point)`.
- Removing the `freeze` status from an enemy shatters its shell, which is how pack C's Thermal Shock works here.
- Freezing ground calls `runtime('fire').state.k.hub.clearAt(c, r, 'fire')` and `steamAt` when pack C is installed.

## Optional engine fields used
`render.lighting.exposure`, `render.weather`, the `afterFog` post hook and depth (refraction and soft particles), `combat.applyStatus`, `player.iframes`, `player.drive`, `BaseMoveEvent.speed`, `Prop.look.frost`. Each has a fallback.

## Dependencies
None beyond three.js. `bake_textures.py` needs numpy, scipy and Pillow, and is only for rebaking.

## Synergy effects
- `src/powers/g/syn/` draws the ice synergies on top of this pack's ice and the synergy engine in `src/powers/f/syn/`. `ghost.ts` freezes a copy of the hero's pose for Absolute Zero Dash.
- Area impacts on the world travel along the ground, and Absolute Zero Dash sends one world impact for the whole run of stops, so craters and dust do not bury the effect.
- `node dev/powers-f/synergy-shots.mjs stills|video <out> [ids,...]` captures them in the real game.

## Requested contract changes
- A way to add temporary walkable or blocking colliders to the world, so monsters can also stand on frozen water and ice walls have real collision.
- A sliding locomotion animation for the hero. Skating uses `crouch`.

## Known gaps
- Only the player can stand on frozen water. Ice masses have no collision apart from ramparts holding back enemies.
- At most 14 frozen enemies show a shell and 10 chilled enemies a frost coat at once.
- Large decals drape over a coarse height grid and can stretch at roof edges.
- Balance was checked only in scripted runs.

## Harness
- `npx vite`, then open `/dev/powers-g/index.html?powers=ice&level=40&mastery=0.5`. Add `&time=14`, `&free=1`, `&clean=1`, `&quality=low`.
- `node dev/powers-g/test.mjs` exercises every ability, talent and synergy headlessly. `node dev/powers-g/test.mjs dev/powers-g/test-all.ts list` prints the tree.
- `node dev/powers-g/capture.mjs smoke|stills|video <out> [shot@t,...]` drives the harness with playwright-core. Set `ENGINE=1` to run on top of the assembled game; it finds an open road and a shoreline and stubs missing partner powers. Env: `PW`, `CHROME`, `URL`, `W`, `H`, `Q`, `FPS`, `TIME`.
