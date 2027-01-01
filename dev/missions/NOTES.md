# Missions

Origin sequence, main story, repeatable challenges, world events and city health.

## Entry point

```ts
import { createMissions } from '@/missions';
ctx.missions = createMissions(ctx); // synchronous; call update(dt) every frame, also during 'intro' and 'origin'
```

- Implements `MissionSystem` including `skip()` and `reset()`. Extras read by the UI: `journal()` returns `{ title, description, done }[]`, and `prompt` holds the current interaction.
- Assets live in `public/missions` (43 MB) and load in the background from `BASE_URL + 'missions/'`. `playOrigin` waits up to 15 s for them. No extra runtime dependencies. Credits are in `CREDITS.md`.
- `update` should keep running in every phase. It idles while paused and hides its overlay.

## Origin

About 70 s: establishing shot, walk to the demonstration, ignition, containment failure, an optional rescue of a trapped technician, the blast, waking and rising. Hold Enter or Backspace to skip, or call `skip()`.

- Switches between phases `intro` (walking) and `origin` (directed shots) and leaves the phase at `origin` when it resolves. The avatar stays in civilian form; the game module handles the change to hero form.
- While it runs, the player is invulnerable, locomotion is slowed, ambient spawning is off and kit moves other than jump, land and sprint are cancelled. All of it is restored afterwards.
- `stats['origin.rescuedTech']` records the rescue and adds one line of dialogue.
- `findSite` searches 800 m around `world.startPoint` for open water that fits the hull and a dry, flat quay. In world `8b35203` it picks the promenade near (1448, -514), about 400 m south of the Ferry Building. With no usable water the rig is staged on land.
- The wreck stays in the world afterwards and is rebuilt on resume. The stormy weather clears 40 s into play.

## Story

Six chapters in `src/missions/story.ts`, each with four missions and a boss (`boss.10` to `boss.60`) at the arenas from the boss roster. Names come from the live catalog.

| Chapter | Theme | Boss arena |
|---|---|---|
| 1 Ground Zero | feral beasts | Rincon Park |
| 2 Patient Record | parasites | Yerba Buena Gardens |
| 3 Under the Streets | insects and spiders | Civic Center Plaza |
| 4 Red Tide | sea creatures | Aquatic Park |
| 5 The Chimera Files | engineered hybrids | Twin Peaks |
| 6 Specimen Zero | mixed | Crissy Field |

- Locations are latitude and longitude, snapped to open ground. If that fails, a district matching the name or level is used.
- A mission unlocks one level below its rating and a boss two below. Until then the objective asks the player to gain levels and points at side content. Story XP grows when the player is behind.
- Failing, dying or leaving resets the step for a retry. Fourteen seconds after the last boss falls, `game.setPhase('victory')` is called.

## Activities

`clear`, `defend` (civilians until evacuation), `rampage` (stop a brute before the district is wrecked), `nests`, `holdout` (waves against a relay), `hunt` (follow a trail, chase fleeing prey), `race`, `rescue`, `recover`, `purge` (timed cull).

- Four challenges are offered around the player, one of them always a race. Start them with F.
- A world event appears every 70 to 120 s, faster while the story is gated or the city is hurting. Ignoring one costs city health.
- Races adapt to owned powers: aerial gates for flight, long fast ground courses for speed, hop and rooftop courses for powers that lift the hero, and themed street courses otherwise. Gold, silver and bronze scale the reward.
- Eight creature families (insect, fungal, marine, reptile, avian, beast, crystal, parasite) each have their own nest model and wording. Monsters are sorted by `family` or tags first, then by name.
- Encounters are budgeted in basic monsters. When the catalog publishes `cost`, budgets are sized from it so heavy late-game creatures come in smaller numbers.
- Nests are entities tagged `structure`, `noxp` and `static`. Civilians and relays are not entities; damage to them is computed from nearby monsters.
- Rewards are fractions of a level on the game's XP curve (0.3 to 0.55 for side content).

`cityHealth` rises with completed missions, bosses and kills, and falls with failed or ignored events, dead civilians and heavily damaged or destroyed buildings. It drifts toward a floor that rises with story progress. Above 75% rewards pay 10% more.

## Events

Emitted: `challenge:started`, `challenge:completed`, `challenge:failed`, `notify`, and on the custom bus:

| Event | Payload |
|---|---|
| `missions:origin` | `{ state: 'start' \| 'beat' \| 'end', beat?, skipped? }` |
| `missions:originBlast` | `{ point }` |
| `missions:cinematic` | `{ active }` |
| `missions:bossDefeated` | `{ kind, chapter }` |
| `hero:charge` | `{ amount, color }` or `0` |
| `story:line`, `ui:banner`, `ui:prompt`, `cinematic` | Only when the game UI is present. Otherwise the module draws its own overlay. |

Consumed: `entity:killed`, `entity:damaged`, `world:destroyed`, `player:died`, `level:up`, `power:chosen`, `boss:defeated`, `boss:reset`, `game:reset`.

## Debug

URL flags: `chapter=1..6`, `step=0..4`, `boss`, `nogate`, `events=0`, `nosite`, `skipOrigin`, `ownui`. A fresh session started above level 10 begins in the matching chapter.

`ctx.missions.debug` has `challenge(kind)`, `event(kind)`, `goto(chapterIndex, step)`, `complete()` and `activities()`. `ctx.missions.origin?.goto(beat)` jumps within the origin.

## Requested contract changes

- `MonsterInfo.family` and `MonsterInfo.cost` (both read optionally today).
- `BossSystem.preload(kind)` and a `boss:defeated` event.
- `combat.applyStatus(target, status)` and `avatar.animations()`.
- A way to send a live monster to a point. Raiders are spawned with `SpawnOpts.target`; others are nudged by hand when idle.

## Known gaps

- In world `8b35203` the level 50-56 Bay Bridge district covers the shoreline around Rincon Park, where the wreck and the first boss arena are. Missions pause ambient spawning there for low-level players. Fixing the district bounds in the world would be cleaner.
- Balance was checked with scripted bots only. Late chapters lean on a few heavy creatures because the bestiary has one or two per family at those levels.
- Flight and speed race pacing is estimated from invested points.
- The ship and nests have no collision. Civilians have no death animation and tip over.
- Dialogue is text only. An active step restarts from its beginning after loading a save.
- Not tested with the live city, destruction, nature or detail modules.

## Harness and tools

- `npm run dev`, then `/dev/missions/`. Flags: `q`, `play`, `level`, `powers`, `real` (use the game and UI modules if present), `capture`, `idle`. `window.__game.bot.on = true` plays automatically.
- `node dev/missions/capture.mjs <url> <dir>` records the origin from the full game.
- `blender -b --python dev/missions/tools/build_set.py -- public/missions/props` rebuilds the set. `convert_people.py` converts Rocketbox avatars.
