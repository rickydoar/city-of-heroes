# Game systems and UI

## Entry points

- `src/game/index.ts`: `createPowerSystem(ctx, packs)`, `createGame(ctx)`
- `src/ui/index.ts`: `createUI(ctx)`

Create them in that order and assign `ctx.powers` and `ctx.game` before `createUI`. The game boots on its first `update()` (or the first `setPhase` call), so `ctx.missions` must be set by then. Keep calling `update` on all three every frame. The UI also ticks itself if the engine stops calling it while paused.

## What the engine should know

- `Powers.update` reads the slot actions from `ctx.input` and calls `activate` on every slotted ability, **including `base.melee` and `base.throw`**. The engine should not also fire those from primary/secondary.
- Rebound slots read raw DOM input. Default slots use `ctx.input`, so gamepads keep working.
- `Powers` owns `player.level` and base `maxHealth` (`100 * powerScale(level)`). On each talent change it disposes all runtimes, restores the locomotion captured at startup, and reinstalls. Modifiers and overrides registered synchronously in `install()` are cleaned up automatically.
- Energy is charged after a successful `activate`, unless the ability already spent it. `ability:cast` and `anim` are applied unless the ability did so itself.
- The game sets `input.enabled`, `player.controlEnabled`, `player.invulnerable` and `monsters.ambientSpawning` on phase changes.
- The UI handles Esc, P, T, K, M, J, B and N, and treats losing pointer lock during play as pause. It requests pointer lock again on resume.
- Death is detected from `entity:killed` on the player, `player:died`, or health reaching 0. Respawn calls optional `player.revive()` or `player.respawn()`, then restores health.

## Progression

- Powers are picked at the levels in `POWER_PICK_LEVELS` (1, 10, 20). Owed picks are recomputed from the level on load, so older saves receive any they are missing.
- A synergy can be bought for `SYNERGY_COST` (1) talent point once all its powers are owned: `powers.learn(synergyId)`. `powers.availableSynergies()` lists the unbought ones. `autoSpend` buys them first, and `respec` refunds them.
- Saves record bought synergies in `powers.synergies`. A save without that field keeps the synergies the old rule gave it (3 points per tree, 6 for three powers) free until the next respec.
- `xpToNext(L) = 100 + 45(L-1) + 6(L-1)^2`: 100 at level 1, about 3,100 at 20, about 11,000 at 40.
- An on-level basic kill is worth `xpToNext / (6 + 0.34(L-1))`. `MonsterInfo.xp` is used as a relative weight against the median of its tier (0.5x to 3x). Elites give 3x, bosses 15x. Entities tagged `summon`, `summoned`, `noxp`, `noXp` or `structure` give none.
- Missions must call `game.addXp` themselves. `challenge:completed` only displays its `xp`.
- Saves go to localStorage (`superhuman.save.v1`) every 30 s, on level up, on power pick and when menus close. Debug and free-roam sessions are not saved.

## Missions integration

`newGame` sets phase `intro` and awaits `playOrigin()`. Switching to `playing` or `powerSelect` during the origin also ends it. `start(false)` runs after the first pick; `restore(data)` then `start(true)` on load. During `origin` the missions module controls the player. Without `ctx.missions`, a small fallback origin and bounty loop runs.

## URL parameters

Any of `level`, `powers`, `showcase`, `play`, `chapter`, `screen`, `skipintro` starts an unsaved session.

| Param | Effect |
|---|---|
| `level=1..60`, `powers=a,b,c` | Starting level and powers |
| `showcase` | Level 60 with random powers |
| `spend=N` / `spend=0`, `focus`, `talents=id,id` | Talent spending. `talents` also takes synergy ids |
| `xp=0.5` | Fraction of the current level |
| `screen=talents[:synergy]\|loadout\|map\|journal\|bestiary\|settings\|pause\|select` | Open a screen |
| `offer=a,b,c,d` | Force the first offer |
| `skipintro`, `intro` | Start at the first pick, or play the origin |
| `god`, `ambient=0`, `tod=18`, `nolock` | Invulnerable, no ambient spawns, time of day, no pointer lock |

## Events

Contract events emitted: `game:phase`, `xp:gained`, `level:up`, `power:offered`, `power:chosen`, `talent:changed` (empty `nodeId` after respec or auto-assign), `loadout:changed`, `ability:cast`, `player:died`, `player:respawned`, `notify`.

Contract events consumed: `entity:killed`, `entity:damaged`, `world:destroyed`, `boss:spawned`, `challenge:*`, `player:died`, `notify`, `ability:cast`.

Custom events emitted:
- `ability:unlocked {ability, slot}`, `synergy:available {synergies}`, `synergy:unlocked {synergy}`, `ability:denied {slot, reason}`
- `game:reset`, `game:saved`
- `settings:changed {quality, master, music, sfx, ambience, sensitivity, invertY, fov, shake, difficulty, ...}`
- `bindings:changed {slot: code}`, `waypoint:set {position, objective}`
- `preview:start {at}`, `preview:end` around the power select stage

Custom events consumed (first name is preferred, the rest are aliases):
- `story:line {who, text, duration, color, interrupt}` (also `dialogue`, `subtitle`, `ui:subtitle`, `missions:dialogue`, `dialog`). A null payload clears.
- `ui:banner {title, subtitle, body}` (also `story:chapter`, `missions:chapter`, `chapter:started`)
- `ui:prompt {text, key, progress}` or null (also `interact:prompt`, `interaction:prompt`, `prompt`)
- `cinematic {on, title, sub, fade, fadeColor, duration, skip}` (also `ui:cinematic`, `cutscene`, `cinematic:start`, `cinematic:end`), `ui:fade`, `ui:title`
- `ui:hide`, `hud:hide`, `ui:show`, `ui:open {screen, arg}`
- `game:victory` (also `story:completed`, `story:complete`, `missions:victory`, `missions:complete`, `campaign:completed`)
- `origin:complete` (also `origin:completed`, `origin:done`, `intro:complete`, `intro:done`)
- `game:addXp {amount, reason}`
- `ability:cooldown {abilityId | '*', seconds}`, `ability:end {abilityId}`

## Optional fields read

- `TalentNode.enhances`: `melee`, `throw`, `jump`, `dodge`, `sprint`, `defense`, `passive` or an ability id. Otherwise inferred from the description.
- `PowerDef.perk {name, description, enhances}`: the free perk shown for powers with `baseAbility: ''`.
- `PowerDef.previewDistance` (default 16), `previewHeight` (3.6), `previewWithHero`. The preview camera prefers looking toward -Z from +Z.
- `AbilityDef.energyPerSecond`, `maxDuration` (default 20 s for hold and charge), `maxCharge` (meter only).
- `missions.skip()`, `missions.reset()`, `missions.prompt`, `missions.journal`.
- `MonsterInfo.portrait`, `Entity.title` for bosses.
- `cam.sensitivity`, `cam.invertY`, `cam.baseFov`, `cam.shakeScale`, `render.setQuality()`.

Sounds requested: `ui.click`, `ui.hover`, `ui.confirm`, `ui.error`, `ui.equip`, `ui.learn`, `ui.respec`, `ui.success`, `ui.synergy`, `ui.powerOffered`, `ui.powerChosen`, `ui.levelup`.

## Requested contract changes

- Add `TalentNode.enhances` and `PowerDef.perk`.
- Add `MissionSystem.skip()` and `MissionSystem.reset()`.
- Promote `story:line`, `ui:prompt`, `cinematic`, `game:victory` and `ability:cooldown` to typed events.
- Add `player.revive()` and camera settings fields.

## Dependencies

None beyond three.

## Harness

`npx vite` then open `/dev/game/index.html`. Extra params: `q`, `seed`, `passive` (monsters stand still), `fallback` (no missions module), `real` (load any `src/powers/*` packs present), `manual`. `window.__game` exposes `ctx`, `game`, `powers`, `ui`, `step`, `advance`. Run `node dev/game/e2e.mjs` for the smoke test.

## Known gaps

- Tested against stubs and power pack F only.
- Enhancement categories are guessed from text when `enhances` is absent.
- Very tall talent trees (about nine rows or more) need panning.
- The working title `ASCENDANT` lives in `src/game/game.ts`.
