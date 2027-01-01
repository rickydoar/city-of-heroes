# Hero module

Entry point: `export async function createHero(ctx: GameContext): Promise<HeroAvatarEx>` in `src/hero/index.ts`.
Assets load from `public/hero/`. There are no extra runtime dependencies.

The avatar faces -Z with its feet at the origin. It starts in civilian form. Effects live in a `heroFx` group added to `ctx.scene` on the first `update`.

## API beyond the contract
- `animations()` lists every built-in animation, `currentAction()` names the one playing, `dispose()` frees everything.

## Behavior callers can rely on
- **Animation names**: every `HeroAnim` exists. Unknown names resolve through aliases and keyword rules, falling back to `castOne` for actions and `run`/`idle` for locomotion. Extra clips: `hook`, `punch3`, `punch4`, `kick2`, `kickRound`, `kickSide`, `kickTornado`, `kickAir`, `kickFly`, `chop`, `grab`, `liftHeavy`, `carryHigh`, `throw2`, `throwHeavy`, `press`, `push`, `castOneL`, `block`, `duck`, `dodgeSide`, `mantle`, `getUp`, `guard`, `crouch`, `flex`, `transform`.
- **Timing**: `duration` is the total length and already includes `speed`. Timed melee clips land their impact about 28% in, matching the engine kit's windup. Strikes keep their full body through a lunge, share one left-foot-forward stance, and hold their follow-through briefly past very short swings. Repeated punches and kicks cycle through variants. `kick` becomes `kickAir` in the air and `kickFly` while sprinting; a backward `dodge` becomes `dodgeSide`.
- **Holds**: `hold: true` freezes a one-shot at its key pose. `beam`, `channel`, `block` and `push` hold by default unless a `duration` is given. A held action is released when its ability slot goes inactive, or after 20 s, but never while `player.controlEnabled` is false.
- **Carrying**: hands track `ctx.kit.held()`. Large or heavy objects and entities go overhead; `grabRange > 8` uses a telekinetic pose. `hit` and `land` don't interrupt a carry.
- **Transformation**: `setForm('hero', t)` with `t >= 1.2` plays the full sequence and ignores other animations until near its end.
- **Aura**: `setAura(power, color, 0..1)`. Effects spread from the hands over the body as intensity rises. Strength, flight and earth use only dust, steam, wind and debris. `setAura(null, color, > 0)` shows raw energy in that color on the body. If `setAura` is never called, the aura follows the most invested owned power.
- `setOpacity` uses dithering, so materials stay opaque.

## Events
- Emits `hero:transformed { form }` at the burst of a transformation.
- Consumes `ability:cast`, `entity:damaged`, `level:up`, `player:mantled`.
- `hero:combat` (seconds, or `false`) holds or drops the fighting stance.
- `hero:charge` (0..1, or `{ amount, color }`) drives the energy veins on the body.
- Plays the sound `player.transform`.

## Requested contract changes
None required. An optional `hitAt` in `play()` options would let the impact frame match each move exactly.

## Known gaps
- One fixed hero design and one civilian.
- Flight, casting, slams and the transformation are hand-keyed. The guard, jab and cross come from Quaternius' keyframed library. Locomotion, kicks, other punches, lifting, throwing, dodging and death are motion capture.
- Feet are clamped to the root's ground plane and don't adapt to slopes.
- The suited hero is about 120k triangles.

## Harness and build
- `npx vite`, then open `/dev/hero/index.html` (`?q=low`, `?form=civ`, `?power=fire&m=0.8`, `?studio`).
- Rebuild assets: `dev/hero/tools/fetch_sources.sh`, then in that folder `python3 build_hero.py 2048` and `HERO_ASSETS=<assets> python3 build_anims.py` (numpy, scipy, numba, pillow, Blender). `<assets>` is the shared asset library, which holds `models/animations/ual-combat-male.glb`.
- `build_fx.py <assets>` and `build_rock.py` repack the effect flipbooks and debris from the shared asset library.
