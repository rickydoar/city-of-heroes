# Power pack A: Super Strength and Flight

## Entry points
- `src/powers/a/index.ts` exports `pack: PowerPack` (also the default export) and `updateFx(ctx, dt)`.
- `strength.ts`, `flight.ts`: 40 one-point talents and 4 actives each. Both have `baseAbility: ''`.
- `synergies.ts`: 8 synergies. `preview.ts`: select-screen loops. `core.ts`: shared runtime helpers. `building.ts`: sections torn from real buildings. `fx/`: effects.

## Design rule
Super Strength is muscle only and Flight is the hero's own movement and momentum. Neither uses glow, conjured objects or borrowed effects. Elemental effects and size changes appear only in synergies.

## Harness
`npx vite --port 5181`, then open `/dev/powers-a/index.html?powers=strength,flight&points=20&q=medium`. Add `&open` to hide the test blocks.
- Tests: `node dev/powers-a/capture.mjs dev/powers-a/shots/test.mjs 320 200 'manual&q=low'`
- Reel: `OUT=/tmp/show.mp4 node dev/powers-a/capture.mjs dev/powers-a/shots/showcase.mjs 1280 720 'manual&q=high&open'`


In the real game (this pack copied over a checkout of `main`, served on port 5190):
`PAGE='/?manual&fixedres&freeze&nohud&nolock&god&ambient=0&level=60&powers=strength' URL=http://127.0.0.1:5190 MODE=test node dev/powers-a/capture.mjs dev/powers-a/shots/engine.mjs 320 200 '&quality=low'`. Use `MODE=city` for flight, car and building checks in San Francisco, or `MODE=shots IDS=strength.slam@0.5` for stills.
Reel in the real city: the same command with `dev/powers-a/shots/reel.mjs 1280 720 '&quality=medium'` and `OUT=file.mp4` (`ONLY=`, `STILLS=dir`, `FPS=`). `GL=llvmpipe` selects Mesa software GL, which renders the city much faster than SwiftShader.

## Events
- Emits `powersA:flight` `{ flying: boolean }` through `emitAny`.
- Emits `ground:cut` `{ id, x, z, r, scorch, duration }` for craters of 3 m or more, and `r: 0` when the crater is removed. Without a handler the raised crater stands in.
- Emits `building:damaged`, `building:restored` and `world:destroyed` when a building section is torn off.
- Listens to `entity:killed` and `city:propImpact`.

## Integration
- This pack owns `player.flying`. Double-tap jump, or jump again in the air, starts flight; double-tap stops it. Flight survives a talent reinstall.
- Super Leap takes over the jump key (override priority 15). Flight runs at 25 and scripted moves at 60.
- Street Ripper and Airlift rely on the `grab` `before` hook running with nothing in reach.
- Dodge hooks also watch input, because the engine ignores dodge while an override drives.
- Synergies need `install` and read the base powers through `ctx.powers.runtime(id)`.
- Effects read the engine's `lighting`, `skyFill`, `groundFill` and `depthTexture` when present. Lights stay within 0.5-4 and 45 m.
- Tear Up the Block cuts a section out of `world.buildings.extract()`. Without a destruction module the building is hidden, the remainder is drawn and given collision, and the building returns after 90 s. When something listens to `ground:cut`, the source building is left to the destruction module and hit with a heavy impact instead.
- With the destruction module loaded, buildings in reach take full power through tight impacts on their walls. The area-wide impact that reaches props is compressed below 70 so ordinary blows dent and shove cars.
- Big held props are lowered onto the hero's hands, because the kit floats them `radius * 0.8` overhead.
- Refraction copies the current render target. It is off on `low` quality.

## Dependencies
None beyond three.js.

## Requested contract changes
- Access to live projectiles, so a caught projectile can be the real object.
- A way to ask the destruction module to remove a given volume of a building.

## Known gaps
- Caught projectiles are shown as a chunk of debris.
- Tested on `main` (519a1c6), which has stub monsters and no destruction module. Balance against real monsters and real `ground:cut` holes is unchecked.
