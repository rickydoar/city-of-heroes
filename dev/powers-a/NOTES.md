# Power pack A: Super Strength and Flight

## Entry points
- `src/powers/a/index.ts` exports `pack: PowerPack` (also the default export).
- `strength.ts`, `flight.ts`: 40 one-point talents and 4 actives each. Both have `baseAbility: ''`.
- `synergies.ts`: 8 synergies. `preview.ts`: select-screen loops. `core.ts`: shared runtime helpers. `fx/`: effects.

## Design rule
Super Strength is muscle only and Flight is the hero's own movement and momentum. Neither uses glow, conjured objects or borrowed effects. Elemental effects and size changes appear only in synergies.

## Harness
`npx vite --port 5181`, then open `/dev/powers-a/index.html?powers=strength,flight&points=20&q=medium`. Add `&open` to hide the test blocks.
- Tests: `node dev/powers-a/capture.mjs dev/powers-a/shots/test.mjs 320 200 'manual&q=low'`
- Reel: `OUT=/tmp/show.mp4 node dev/powers-a/capture.mjs dev/powers-a/shots/showcase.mjs 1280 720 'manual&q=high&open'`


In the real engine (a checkout of the engine and game branches with this pack copied in, served on port 5190):
`PAGE='/?manual&fixedres&freeze&nohud&nolock&god&ambient=0&level=60&powers=strength' URL=http://127.0.0.1:5190 MODE=test node dev/powers-a/capture.mjs dev/powers-a/shots/engine.mjs 320 200 '&quality=low'`. Use `MODE=shots IDS=strength.slam@0.5` for stills.

## Events
- Emits `powersA:flight` `{ flying: boolean }` through `emitAny`.
- Emits `ground:cut` `{ id, x, z, r, scorch, duration }` for craters of 3 m or more, and `r: 0` when the crater is removed. Without a handler the raised crater stands in.
- Listens to `entity:killed`.

## Integration
- This pack owns `player.flying`. Double-tap jump, or jump again in the air, starts flight; double-tap stops it. Flight survives a talent reinstall.
- Super Leap takes over the jump key (override priority 15). Flight runs at 25 and scripted moves at 60.
- Street Ripper and Airlift rely on the `grab` `before` hook running with nothing in reach.
- Dodge hooks also watch input, because the engine ignores dodge while an override drives.
- Synergies need `install` and read the base powers through `ctx.powers.runtime(id)`.
- Effects read the engine's `lighting`, `skyFill`, `groundFill` and `depthTexture` when present. Lights stay within 0.5-4 and 45 m.
- Refraction copies the current render target. It is off on `low` quality.

## Dependencies
None beyond three.js.

## Requested contract changes
- Access to live projectiles, so a caught projectile can be the real object.

## Known gaps
- Caught projectiles are shown as a chunk of debris.
- Tested in the engine's stub world only. Balance has not been checked against real monsters.
