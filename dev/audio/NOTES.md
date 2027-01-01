# Audio

Web Audio library for the game. About 310 named sounds mix CC0 recordings (impacts, punches, debris, explosions, fire, thunder, creatures, ambience, orchestral instruments) with layered synthesis. Synthesis alone covers anything whose samples fail to load.

## Entry point

```ts
import { createAudio } from '@/audio';
ctx.audio = createAudio(ctx); // synchronous; call ctx.audio.update(dt) every frame
```

- Create it in the usual init order. It only touches `ctx.events` and `ctx.params` at construction; other services are read from the first `update()` on, each guarded.
- Audio unlocks on the first click, tap or key press. One-shots requested before that return `null`; loops requested before that return a handle and start on unlock.
- If the host stops calling `update()` (loading, pause), an internal timer keeps music and menus running.
- Assets: `public/audio/{sfx,beds,orch}.mp3` (7.4 MB), fetched from `import.meta.env.BASE_URL + 'audio/'`. Sounds render in Web Workers (`src/audio/worker.ts`, bundled by Vite).
- No extra dependencies. Credits are in `src/audio/CREDITS.md`.

## Playing sounds

```ts
ctx.audio.play('fire.cast', { at: pos });
const h = ctx.audio.play('energy.beam', { at: pos, loop: true });
h?.setPosition(p); h?.setVolume(0.5); h?.setPitch(1.2); h?.stop(0.2);
```

- `volume` and `pitch` are multipliers (1 = default). `duration` cuts a sound short with a fade.
- Omit `at` for non-positional playback. UI sounds and stingers are always non-positional.
- Pass `loop: true` and keep the handle for sustained sounds. A looping sound started without `loop` or `duration` stops itself after 6 s (30 s for ambience) so it cannot leak.
- `play` returns `null` when the sound is out of range, retriggered too fast, or dropped by voice limits.

### Name matching

Exact names win. Anything else is split into words (dots, underscores, camelCase, paths) and matched by keyword, then by prefix, then falls back to `impact.medium` (or `power.beam` for loops). Examples: `frostNova` → `ice.burst`, `electric.zap` → `lightning.zap`, `building_collapse` → `destruction.collapse`, `kaiju scream` → `boss.roar`, `ui.level_up` → `ui.levelup`, `syn.meteorDive` → `synergy.strength+flight`. Passing an ability id such as `strength.groundSlam` works.

Generic calls made around an `ability:cast` take on that power's character: `charge`, `beam.loop`, `cast` and `ultimate` map to the power's own version, and `explosion.*` gains a quieter layer of the power's impact.

## Automatic sounds

The module listens to the event bus and fills in sounds itself, so other modules only need explicit calls where they want something specific.

| Event | Automatic sound |
|---|---|
| `level:up`, `power:offered`, `power:chosen`, `talent:changed`, `xp:gained` | `ui.levelup`, `ui.poweroffer`, `ui.powerup`, `ui.talent`, `ui.xp` |
| `challenge:started/completed/failed` | `ui.quest.*` |
| `notify` | `ui.notify`, `ui.warning`, `ui.reward`, `boss.warning` |
| `player:landed` | `move.land`, `move.land.heavy` (>16 m/s), `move.land.hero` (>38 m/s), splash in water |
| `player:died`, `player:respawned` | `player.death`, `player.respawn` |
| `world:destroyed` | collapse, crumble with glass, vehicle explosion, tree, prop or crater, by `kind` and `size` |
| `world:impact` | impact or blast scaled by `power` and colored by damage type |
| `ability:cast` | the power's cast or signature sound; `.ultimate` for cooldowns of 30 s or more; fused `synergy.a+b` |
| `entity:damaged` | typed impact or punch, crit/resist accents, `player.hurt`, occasional monster pain. `dot` ticks are silent |
| `entity:killed`, `entity:spawned`, `boss:spawned` | creature voices chosen by size and tags |
| `status:applied` | freeze, shock, burn, fear; shield, heal and buff on the player |
| `game:phase` | music choice, pause muffle |

It also adds a passive `ctx.kit.addModifier` (`after` only, never mutates) for swings, grabs, throws, jumps and dodges, and drives footsteps by surface, rushing air while flying or moving fast, a low-health heartbeat and idle monster growls from player state.

**Avoiding doubles.** Automatic sounds wait about 60 ms and are skipped when an explicit sound of the same kind (hit, blast, cast, movement, voice, or the same UI sound) played nearby in the preceding 0.2–1 s. An explicit sound arriving just after cancels the automatic one. Automatic ultimates and synergies yield only to an explicit ultimate. Explicit footsteps switch automatic footsteps off for 5 s, and an explicit flight or speed loop replaces the automatic air rush.

## Music

States: `menu`, `calm`, `explore`, `tension`, `combat`, `boss`, `victory`, `none`. The score is generated live in D minor around one heroic theme, crossfades between states, and adds layers as intensity rises.

By default music follows the game: phase picks the track, nearby monsters bring tension, fighting brings combat, a live boss brings boss music, and a boss kill brings a short victory. `setMusic(state)` overrides this until the next phase change (pausing excepted). A manual `explore` or `calm` acts as the resting track and still gives way to combat and boss music. `setMusic('auto')` or the `audio:auto` event hands control back. `setIntensity(v)` pins intensity; otherwise it follows the fight.

## Ambience and mix

Beds for city, night, bay, park, wind and rain blend from `world.isWater`, `world.surfaceAt`, altitude and `render.timeOfDay`. Gulls, foghorns, sea lions near Pier 39, cable car bells, traffic, birds and distant sirens play around the listener.

Positional audio uses distance attenuation, stereo panning, air absorption and a shared city reverb. The listener sits between camera and player. Voice limits scale with `ctx.quality` (20/32/44/56), with per-sound and per-category caps and priority stealing. Big sounds duck music and ambience.

## Custom events consumed (`ctx.events.emitAny`)

| Event | Payload |
|---|---|
| `audio:play` | `'name'` or `{ name, at, volume, pitch, loop, duration }` |
| `audio:music` | `'combat'` or `{ state }`; `'auto'` releases |
| `audio:intensity` | number or `{ value }` |
| `audio:volume` | `{ bus, value }` |
| `audio:auto` | `{ music?, sfx?, steps? }` booleans; empty releases manual music |
| `audio:weather` | `{ rain: 0..1 }` (or `storm`) |
| `audio:ambience` | `'bay'`, `{ city: 0.5, rain: 1 }`, or `'auto'` |
| `audio:stopAll` | `{ fade? }` |
| `audio:preload` | `string[]` of names |

No events are emitted. URL flags: `?mute=1`, `?autoaudio=0`, `?audiodebug=1`.

## Requested contract changes

- Add `'auto'` to `setMusic` so callers can hand control back without a cast.
- Expose current weather (`storm`, `rain`) on `RenderSystem`; until then use `audio:weather`.
- Document the unit of `world:destroyed.size`. This module assumes meters (under 8 is a small collapse).

## Known gaps

- Tuned by level and spectrum analysis in headless Chrome; the mix needs a listening pass in the integrated game.
- No occlusion through buildings and no Doppler on moving sources.
- Choir, pads and the more synthetic powers (energy, gravity, telekinesis, radiation) are mostly synthesized. Some archival recordings have limited high end.
- The first play of an uncached long sound can arrive up to a few hundred ms late. Common sounds and owned powers are preloaded.
- Decoded audio uses roughly 50–120 MB over a session.

## Harness and tools

- `npm run dev`, then open `/dev/audio/`. `window.__game` exposes the audio system, stub events and `renderReel()`.
- `node dev/audio/tools/run.mjs match-test [names...]` checks name matching.
- `node dev/audio/tools/run.mjs analyze [filter] [outDir] [--synth]` renders every sound and reports levels (needs ffmpeg).
- `python3 dev/audio/tools/build_samples.py` rebuilds the sample packs from `tools/samples.json` (needs numpy and ffmpeg). Layering lives in `src/audio/sounds/recorded.ts`.

## Sound names

### Powers and damage types

Every family has `<family>.cast`, `.impact`, `.loop`, `.charge`, `.burst` (heavy or area blast) and `.ultimate`. `cold` maps to `ice` and `electric` to `lightning`. `synergy.<a>+<b>[+<c>]` or `syn.<synergyName>` plays a fused ultimate.

| Family | Signature extras |
|---|---|
| `strength` | `strength.slam`: Ground slam shockwave<br>`strength.clap`: Thunderclap<br>`strength.leap`: Super jump launch<br>`strength.lift`: Heaving a heavy object<br>`strength.throw`: Hurling a heavy object<br>`strength.rip`: Tearing a slab out of the street |
| `flight` | `flight.takeoff`: Launching into flight<br>`flight.sonicboom`: Breaking the sound barrier (double N-wave crack)<br>`flight.dive`: Diving whistle<br>`flight.gust`: Blast of wind<br>`flight.hover` (loop): Soft hovering air |
| `speed` | `speed.dash`: Lightning-fast dash<br>`speed.flurry`: Hundred-punch flurry<br>`speed.slowmo`: Time slows down<br>`speed.speedup`: Time snaps back<br>`speed.zip`: Quick zip past |
| `earth` | `earth.quake`: Rolling earthquake<br>`earth.spike`: Stone spike erupting<br>`earth.wall`: Rock wall grinding up<br>`earth.crumble`: Rock crumbling apart |
| `telekinesis` | `telekinesis.grab`: Psychic grip closing<br>`telekinesis.throw`: Telekinetic hurl<br>`telekinesis.push`: Telekinetic shockwave push |
| `gravity` | `gravity.implode`: Implosion: inward suck then crush<br>`gravity.well` (loop): Gravity well / singularity drone<br>`gravity.crush`: Crushing gravity increase<br>`gravity.lift`: Gravity reversal lift |
| `shadow` | `shadow.teleport`: Shadow step<br>`shadow.drain`: Life drain<br>`shadow.fear`: Terrifying shriek of darkness |
| `energy` | `energy.beam` (loop): Sustained energy beam<br>`energy.laser`: Quick laser bolt<br>`energy.shield`: Energy shield forming<br>`energy.blast`: Big charged energy blast |
| `fire` | `fire.ignite`: Ignition whump<br>`fire.burn` (loop): Burning fire crackle<br>`fire.explode`: Fiery explosion |
| `ice` | `ice.shatter`: Ice shattering<br>`ice.freeze`: Creeping freeze crackle<br>`ice.spike`: Ice spike forming |
| `lightning` | `lightning.zap`: Short electric zap<br>`lightning.strike`: Lightning bolt strike from the sky<br>`lightning.chain`: Chain lightning arcs<br>`lightning.shock`: Electric shock on a target |
| `radiation` | `radiation.geiger`: Geiger counter burst<br>`radiation.pulse`: Radiation pulse wave<br>`radiation.meltdown`: Nuclear meltdown blast |
| `physical` | none |
| `kinetic` | none |
| `force` | none |

### explosion

| Name | Sound |
|---|---|
| `explosion.small` | Small blast (grenade, barrel pop) |
| `explosion.medium` | Medium explosion (car blowing up) |
| `explosion.large` | Large explosion |
| `explosion.huge` | Colossal, block-levelling explosion |
| `explosion.distant` | Far-off muffled boom |
| `explosion.debris` | Explosion showering metal and concrete |

### impact

| Name | Sound |
|---|---|
| `impact.light` | Light hit |
| `impact.medium` | Solid hit |
| `impact.heavy` | Heavy, crunching hit |
| `impact.huge` | Massive cinematic impact |
| `impact.shockwave` | Expanding shockwave |
| `impact.concrete` | Hit on concrete |
| `impact.metal` | Hit on metal / car body |
| `impact.wood` | Hit on wood |
| `impact.glass` | Hit on glass (crack) |
| `impact.dirt` | Hit on dirt or grass |
| `impact.flesh` | Hit on a body |
| `impact.water` | Splash into water |

### destruction

| Name | Sound |
|---|---|
| `destruction.collapse` | Whole building collapsing |
| `destruction.collapse.small` | Partial collapse (floor, wall section, kiosk) |
| `destruction.crumble` | Wall section breaking apart |
| `destruction.debris` | Falling rubble and debris |
| `destruction.debris.light` | Trickle of small debris |
| `destruction.crack` | Concrete cracking |
| `destruction.glass` | Window shattering |
| `destruction.glass.large` | Curtain wall of glass cascading down |
| `destruction.metal` | Metal crumpling and tearing |
| `destruction.wood` | Wood splintering |
| `destruction.tree` | Tree cracking and crashing down |
| `destruction.vehicle` | Vehicle destroyed in a fireball |
| `destruction.prop` | Street prop smashed |
| `destruction.ground` | Street cratering |

### melee

| Name | Sound |
|---|---|
| `melee.punch` | Punch connecting |
| `melee.punch.heavy` | Heavy punch / haymaker |
| `melee.kick` | Kick connecting |
| `melee.kick.heavy` | Heavy kick |
| `melee.finisher` | Combo finisher with cinematic weight |
| `melee.swing` | Fist swing whoosh |
| `melee.swing.heavy` | Heavy swing / kick whoosh |
| `melee.block` | Blocked hit |
| `melee.grab` | Grabbing an object or enemy |
| `melee.throw` | Throwing an object |
| `melee.throw.heavy` | Throwing something heavy |
| `melee.hitmarker` | Subtle hit confirmation tick |
| `melee.crit` | Weak-point / critical hit accent |
| `melee.resist` | Resisted hit: dull clank |

### whoosh

| Name | Sound |
|---|---|
| `whoosh.small` | Quick light whoosh |
| `whoosh.medium` | Standard whoosh |
| `whoosh.large` | Big, heavy whoosh |
| `whoosh.flyby` | Doppler fly-by |

### move

| Name | Sound |
|---|---|
| `move.jump` | Jump effort |
| `move.dodge` | Dodge roll / dash |
| `move.land` | Soft landing |
| `move.land.heavy` | Hard landing |
| `move.land.hero` | Superhero landing crater |

### step

| Name | Sound |
|---|---|
| `step.concrete` | Footstep on pavement |
| `step.grass` | Footstep on grass |
| `step.dirt` | Footstep on dirt / gravel |
| `step.metal` | Footstep on metal |
| `step.wood` | Footstep on wood |
| `step.water` | Footstep in water |
| `step.giant` | Giant / kaiju footstep |

### player

| Name | Sound |
|---|---|
| `player.hurt` | Player takes damage |
| `player.heartbeat` | Low-health heartbeat |
| `player.heal` | Healing shimmer |
| `player.buff` | Power-up buff |
| `player.shield` | Shield activating |
| `player.transform` | Hero transformation |
| `player.death` | Player death |
| `player.respawn` | Player respawn |

### power

| Name | Sound |
|---|---|
| `power.charge` | Generic charge-up riser |
| `power.beam` | Generic energy beam loop (loop) |
| `power.riser` | Long cinematic riser |
| `power.teleport` | Generic teleport blink |
| `power.projectile` | Generic projectile launch |

### weather

| Name | Sound |
|---|---|
| `weather.thunder` | Close thunder crack and roll |
| `weather.thunder.distant` | Distant rolling thunder |

### monster

Voices: `monster.<small|medium|large|flyer>.<growl|roar|attack|hurt|death>`. Plain `monster.roar` picks medium.

| Name | Sound |
|---|---|
| `monster.spawn` | Monster emerging in a burst of gamma sludge |
| `monster.spit` | Spitting acid / projectile |
| `monster.splat` | Wet acid splat |
| `monster.claw` | Claw swipe |
| `monster.bite` | Snapping bite |
| `monster.wings` | Wing flap |
| `monster.screech` | Piercing screech |

### boss

| Name | Sound |
|---|---|
| `boss.roar` | Kaiju boss roar |
| `boss.growl` | Boss low growl |
| `boss.attack` | Boss attack bellow |
| `boss.hurt` | Boss pain grunt |
| `boss.death` | Boss death throes and earth-shaking fall |
| `boss.charge` | Boss charging a big attack (telegraph) |
| `boss.slam` | Boss ground slam |
| `boss.beam` | Boss breath beam loop (loop) |
| `boss.warning` | Boss incoming warning: braam and alarm |

### civilian

| Name | Sound |
|---|---|
| `civilian.scream` | Distant civilian scream |
| `civilian.cheer` | Crowd cheering |

### ui

| Name | Sound |
|---|---|
| `ui.click` | Button click |
| `ui.hover` | Hover tick |
| `ui.confirm` | Confirm |
| `ui.back` | Back / cancel |
| `ui.open` | Panel opening |
| `ui.close` | Panel closing |
| `ui.tab` | Tab switch |
| `ui.error` | Denied / not enough energy |
| `ui.drag` | Pick up a draggable |
| `ui.drop` | Drop into a slot / equip |
| `ui.ready` | Cooldown ready |
| `ui.notify` | Info notification |
| `ui.warning` | Warning notification |
| `ui.reward` | Reward notification |
| `ui.xp` | XP gained |
| `ui.talent` | Talent point spent |
| `ui.objective` | Objective updated |
| `ui.countdown` | Countdown tick |
| `ui.map` | Map opening |
| `ui.pause` | Game paused |
| `ui.levelup` | Level up fanfare |
| `ui.powerup` | New power acquired |
| `ui.poweroffer` | Power choice offered: mysterious swell |
| `ui.quest.start` | Challenge / mission started |
| `ui.quest.complete` | Challenge / mission complete |
| `ui.quest.fail` | Challenge failed |
| `ui.victory` | Victory fanfare |
| `ui.discover` | Landmark / district discovered |

### amb

| Name | Sound |
|---|---|
| `amb.city` | City bed: traffic rumble, passing cars, distant crowd (loop) |
| `amb.night` | Night city bed: sparse traffic, hum, crickets (loop) |
| `amb.bay` | Bay shore: lapping waves and wash (loop) |
| `amb.wind` | High-altitude wind (loop) |
| `amb.park` | Park: leaves rustling, soft breeze (loop) |
| `amb.rain` | Rainfall (loop) |
| `amb.crowd` | Busy crowd murmur (loop) |
| `amb.tension` | Ominous low drone for the origin / danger (loop) |
| `amb.gull` | Seagull calls |
| `amb.bird` | Songbird chirps |
| `amb.foghorn` | Golden Gate foghorn |
| `amb.shiphorn` | Distant ship horn |
| `amb.cablecar` | Cable car bell |
| `amb.siren` | Distant police siren |
| `amb.horn` | Car horn |
| `amb.carpass` | Car passing by |
| `amb.sealion` | Sea lions barking at Pier 39 |
| `amb.buoy` | Buoy bell on the bay |
| `amb.dog` | Distant dog bark |

### world

| Name | Sound |
|---|---|
| `world.caralarm` | Car alarm loop (loop) |
| `world.engine` | Vehicle engine loop (loop) |
| `world.skid` | Tire skid |
| `world.splash` | Big water splash |
| `world.steam` | Steam / hydrant hiss |
| `world.sparks` | Electrical sparks |
| `world.alarm` | Facility alarm klaxon loop (loop) |
| `world.siren` | Emergency siren loop (loop) |
| `world.hum` | Machinery / reactor hum loop (loop) |
| `world.door` | Door thud |
| `world.helicopter` | Helicopter rotor loop (loop) |

### origin

| Name | Sound |
|---|---|
| `origin.geiger` | Rising geiger counter loop (loop) |
| `origin.meltdown` | Reactor running out of control before the accident |
| `origin.blast` | The gamma accident blast, with ringing aftermath |
| `origin.awaken` | Waking with powers: heartbeat into a heroic swell |
