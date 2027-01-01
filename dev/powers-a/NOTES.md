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

## Events
- Emits `powersA:flight` `{ flying: boolean }` through `emitAny`, and `player:landed` after scripted landings.
- Listens to `entity:killed`.

## Integration assumptions
- `player.flying` is owned by this pack. Double-tap jump, or jump again in the air, starts flight; double-tap stops it. The engine should not toggle it too.
- Super Leap takes over the jump key (override priority 15). Flight runs at 25 and scripted moves at 60.
- Street Ripper sets `e.prop` in the `grab` `before` hook. If the kit emits nothing on an empty grab, the pack polls the interact key and the slot holding `base.throw`.
- Synergies need `install` to be called, and read the base powers through `ctx.powers.runtime(id)`.
- Jump, dodge and land hooks also watch input, so they work if the kit does not emit those moves.
- Refraction copies the current render target. It turns itself off on `low` quality, with MRT targets, and on an antialiased default framebuffer.

## Dependencies
None beyond three.js.

## Requested contract changes
- A way to tell that a grab was attempted with nothing in reach (always emit `grab`).
- A `projectile` or `ranged` tag guaranteed on ranged monster attacks, and optionally access to live projectiles so they can really be caught.
- Knockback resistance for the player.

## Known gaps
- Craters are raised geometry over the floor. Real depressions depend on the world's `destruction.impact`.
- Caught projectiles are shown as a chunk of debris.
- Balance was only checked against harness dummies.
