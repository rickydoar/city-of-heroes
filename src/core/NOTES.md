# Engine notes

`src/main.ts` boots the engine and loads every optional module with `import.meta.glob`. A missing or failing module falls back to a stub in `src/core/stubs/`.

Load order: audio, world, landmarks*, citylight, nature, city, destruction, detail, hero, player and kit, powers, monsters, bosses, game, missions, ui. The real `ui` loads only alongside the real `game`.

To try one module on this branch, check its folders out and open `/?play&level=10&powers=fire&nolock` (with `src/game`) or `/?level=10&powers=fire` (without). `window.__game` exposes `ctx`, `render`, `player`, `kit`, `rig`, `input`, `loaded`, `errors()` and `step(n, dt, draw)`.

## URL parameters
`?quality=low|medium|high|ultra`, `daynight` (run the day/night cycle), `time=<0-24|golden|sunset|midday|twilight|midnight>` (needs `daynight`), `sunbearing=<deg>`, `scale=<0-1>` (render scale), `freeze` (stop the clock), `fog=`, `overcast=`, `storm=`, `seed=`, `nohud`, `fixedres` (no dynamic resolution), `manual` (drive with `__game.step`), `stub=world,city|all|powers`, `nomonsters` (stub monsters only). `nolock` (drag to look). `level`, `powers` and the other session flags are read by the game module.

## Conventions the engine assumes
- **Camera**: `cam.pitch > 0` looks up. `cam.yaw` uses the same convention as `player.yaw`.
- **Input**: with `input.enabled = false`, `pause`, `talents` and `map` still register. Disabling input releases pointer lock. `V` also dodges; `U` unsticks the player. Gamepads work.
- **Pause**: while `game.state.phase === 'paused'` the simulation stops; `game`, `ui` and `audio` keep updating with real dt.
- **Combat**: modifiers run first, then empower/weaken/vulnerable, then shield absorption, then `target.takeDamage(info)`. `takeDamage` is expected to apply `resist`. Combat applies `info.knockback` through `applyImpulse` and emits `entity:damaged` and `entity:killed` (duplicate kill events for one life are dropped).
- Combat counts down `status.duration`, removes expired statuses, and ticks `burn`, `irradiated` and `regen` every 0.5 s. `combat.applyStatus(target, s)` adds a status and emits `status:applied`.
- `cone` half angles are radians (values above PI are read as degrees). `damageArea` without a source hits monsters.
- **Locomotion**: `moveAndCollide` integrates velocity without gravity. Overrides are tried from highest priority down. The engine does not reset `player.locomotion` on loadout changes; `player.resetLocomotion()` is available.
- **Player extras**: `player.revive()` (in place), `player.respawn(point?)`, `player.setLevel(n)`, `player.swimming`, `player.sprinting`. With the real game module, it owns level, death and respawn. Without it the engine respawns the player after 8 s (`player.autoRespawn = 0` disables).
- **Flight**: the engine never writes `player.flying`; the flight power owns it. The engine only reads it for camera framing and air moves. While an override is active the engine applies no gravity, mantling or locomotion animation.
- **Avatar extras**: if `avatar.animations()` lists `mantle`, `kickAir` or `kickFly`, the engine uses them.
- **Camera settings**: `cam.sensitivity`, `cam.invertY`, `cam.baseFov`, `cam.shakeScale`. `render.setQuality(q)` saves the choice and adjusts resolution; effect passes change on reload.
- **Audio**: the engine plays no explicit movement or combat sounds. The audio module derives them from events and its own kit hook. The engine emits `audio:weather {rain, storm}`.
- **Lights**: `render.light` intensity is artistic: 1-4 is the useful range. Larger values, including candela-style tens or hundreds, are compressed smoothly.
- **Weather**: default is fog 0.15, overcast 0, storm 0. Omitted fields keep their value. Tints are normalized to keep their hue without darkening the sky. `render.weather` returns the weather currently in effect.
- **Overlapping weather**: every `setWeather` change is a temporary layer owned by the module or power pack that made it, so effects from different modules can overlap and end in any order. The newest layer wins for each field it sets. Preferred: `const off = render.pushWeather({ storm: 1 }, 1.5)` and later `off(3)` (an engine extra, so feature-detect it). The existing pattern also works unchanged: read `render.weather`, call `setWeather(...)` in the same function call, and later pass the saved values back (the whole object, a copy, or just the fields you changed). That removes only your layer. Restoring all three fields also ends any later layers from your module. A `setWeather` call without a fresh read extends your module's latest layer and moves it to the top. `setWeather({})` or all-zero values end your module's layers and leave other modules' layers alone. `render.setBaseWeather(w)` sets the lasting weather underneath all layers, which is where `?fog=`, `?overcast=` and `?storm=` go.
- **Time of day**: the clock is fixed at 4 PM (`DAYLIGHT_HOUR`) and `setTimeOfDay`, `setPreset` and `daySpeed` have no effect. `DAY_NIGHT_CYCLE` in `src/render/daytime.ts`, or `?daynight`, restores the cycle that starts at golden hour and runs one game hour per 150 s. With fixed daylight, missions leave the weather clear.
- **Fog**: applied in screen space between opaque and transparent geometry. Transparent materials that write depth are fogged; set `object.userData.fogged = true|false` to override.
- **Time dilation**: `events.emitAny('powers:timeDilation', { center, radius, scale, duration, source })` slows only the `city` update (traffic, civilians and the city's own props and effects) to `scale` (0.02-1) for `duration` seconds (max 30). Monsters, bosses, destruction, the player, powers, combat timers, `ctx.dt` and `ctx.time` keep full speed, so the emitting power is responsible for slowing enemies, for example with a `slow` status. The city ticks as a whole, so `radius` only decides whether the effect applies: full strength while the player is within `radius` of `source` (or `center`), fading out by 1.5x. A new event from the same source replaces the old one, and `duration: 0` ends it.
- **Integration glue**: `nature.collide` pushes the player out of trunks, `world.treesNear` lists canopies, `destruction.impact` is ignored between `preview:start` and `preview:end`, and a pack's optional `updateFx(ctx, dt)` runs after the power system.
- **World**: optional `world.startYaw` sets the opening view; otherwise the camera faces the origin. Optional `world.sunBearing` (degrees) aims the opening sun; otherwise the engine aims a 22 degree sun just off the dominant street-grid axis near the start. Landmark exclusions are collected in `world.exclusions`.
- **Destruction**: optional `raycast`, `collide` and `floorHeight` from `src/destruction` are layered over `ctx.world`. Return `null` where nothing changed. A floor below `world.groundHeight` at a point where the world's floor is the terrain counts as a crater and replaces the terrain height. The stub world implements `world.buildings` for testing.

## Rendering extras (beyond the contract)
- `render.addPostHook('afterOpaque' | 'afterFog', fn)` runs `fn({ renderer, camera, target, depth, width, height, frame, pass })` on the HDR target and returns a remover. Keep the alpha channel: opaque standard materials store `2 + roughness` there for SSR. `render.depthTexture` is raw R32F depth.
- `render.setFallbackReflections(texture)` supplies premultiplied screen-space reflections where SSR misses.
- Extra `render.uniforms`: `interiorGlow`, `wetness`, `haze`, `shadowFar`, `skyFill`, `groundFill`. `render.lighting` holds the blended preset; `render.sun` is a two-cascade `SunLight`; `render.fill` is the hemisphere fill.
- `render.fogLayout` places the marine fog. At the default `fog` of 0.15 the bank sits offshore (x = -10500) with a low layer under the Golden Gate; raising `fog` advances and thickens it.
- `render.setPreset(name)`, `render.aimSun(bearing)`, `render.exposureBias`, `render.groundLevel`, `render.fogLayout`, `render.pipeline.settings`, `render.pipeline.cut()`.
- The renderer uses `BasicShadowMap` with a custom PCSS filter. HDR values are in the range of a sun intensity near 5; bloom starts around 1.2 after exposure.
- `onBeforeCompile` hooks on standard materials keep working. Avoid replacing `opaque_fragment` or `lights_fragment_begin` wholesale.

## Base kit
- `base.melee` and `base.throw` fire only through the power system's ability slots. `F` (interact) also grabs and throws, except while a `ui:prompt` or `missions.prompt` is showing.
- Anchored props (`prop.anchored`) can be grabbed only when `maxLiftMass` is above its base of 60, and melee knocks them loose only when `meleeDestruction > 0`.
- While `meleeDestruction` is 0, melee only shoves loose props through `prop.damage` with a short `knockback` and reduced damage, and its hit dust is a brief wisp. With `meleeDestruction > 0` it launches props and sends `destruction.impact`, and the dust grows with that power.
- Hooks run highest `priority` first; `stats` hooks run lowest first so higher priority wins. `kit.recompute()` re-applies stats.
- `after` hooks run even when a move was cancelled, so check `e.cancelled` if that matters.
- Melee `before` runs at the moment of impact with `targets` filled. `damage.knockback` is a vector; its horizontal length is reapplied per target.
- `jump`: step 0 grounded, 1+ airborne. Airborne presses reach `before` even without air jumps (`e.available === false`), which is where flight can claim a double tap.
- `land`: step 1 for hard landings, `e.speed` is impact speed. `dodge`: step 1 airborne. `airAttack`: step 0 strike, step 1 ground slam. `sprint` fires once per sprint.
- `grab`: `before` runs even with nothing in reach; set `e.prop` to supply an object. Grabbed enemies are in `e.targets[0]`. `grabRange > 8` switches to a floating telekinetic hold.
- `throw`: for props `e.targets` holds the aimed enemy, if any.

## Events
Emitted: `engine:ready`, `audio:weather`, `kit:move` (BaseMoveEvent), `kit:grabFailed`, `kit:throwImpact`, `player:jumped`, `player:step`, `player:mantled`, `player:swim`, `player:evaded`, `player:noEnergy`, `shield:absorbed`, `shield:broken`.
Consumed: `powers:timeDilation`, `preview:start`, `preview:end`, `player:respawn {point?}`, `settings:quality {quality, reload?}`, `settings:input {sensitivity?, invertY?, fov?, shake?}`, `render:daySpeed {speed}`.
