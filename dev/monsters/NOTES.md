# Monsters

Regular and elite monsters, their AI, animation and attack effects. Bosses live in `src/bosses/`.

## Entry point
`createMonsters(ctx)` in `src/monsters/index.ts` returns a `MonsterSystem & GameModule`. It preloads the detail maps and up to four creatures for the starting level; the rest stream in on demand. Assets are in `public/monsters/` (about 26 MB). There are no extra runtime dependencies.

- `roster.ts`: creature stats, attacks, variants and elite affixes.
- `system.ts`: spawning, AI, attacks, projectiles, physics, deaths.
- `monster.ts`: the `Entity` implementation.
- `model.ts`, `anim.ts`: packed meshes and procedural IK animation.
- `clips.ts`: pre-animated glTF creatures with procedural layering.
- `material.ts`, `looks.ts`: skin shader and per-creature tuning.
- `fx.ts`: particles, projectiles and ground telegraphs.

## Readability
Most source textures are as dark as asphalt, so each creature's albedo is measured at load and lifted to its `value` in `looks.ts`, with a `pal` that separates it from pavement. A soft fill light and a subtle edge light, scaled by the renderer's exposure, lift monsters in shade and fade out in direct sun, where their color is deepened instead. `VARIANT_LOOKS` gives recolored variants their own palettes on top of the variant's `look` in `roster.ts`.

## Roster
| Kind | Name | Tier | Levels | Family | Cost | Weak to | Resists | Counters |
|---|---|---|---|---|---|---|---|---|
| `stalker` | Flayed Stalker | 1 | 1-22 | parasitic | 1 | fire, radiation | shadow | shadow |
| `hound` | Spineback Hound | 1 | 1-25 | mammal | 0.8 | cold, electric | kinetic | speed, energy, fire |
| `tarantula` | Sewer Tarantula | 1 | 3-28 | arachnid | 1.1 | fire, physical | radiation | speed, flight |
| `crab` | Wharf Crusher | 2 | 8-35 | crustacean | 1.6 | electric, force | physical, kinetic | strength, speed |
| `beetle` | Bombardier Scarab | 2 | 9-36 | insect | 1.5 | force, kinetic, cold | energy, fire | energy, fire, ice |
| `werewolf` | Lycan Alpha | 3 | 16-45 | mammal | 3 | fire, energy | physical, shadow | flight, shadow, strength |
| `rotstag` | Blight Stag | 3 | 18-48 | fungal | 2.2 | fire, cold | radiation, shadow | speed, radiation |
| `croc` | Culvert Crocodile | 3 | 18-46 | reptile | 2.6 | cold, electric | physical, fire | speed, strength |
| `weaver` | Gloom Weaver | 4 | 26-55 | arachnid | 4 | fire, energy | shadow, radiation | speed, flight, shadow |
| `brute` | Twin-Skull Brute | 4 | 28-58 | parasitic | 4.5 | fire, electric, shadow | physical, kinetic | strength, earth, energy |
| `kraken` | Tide Horror | 4 | 26-55 | abyssal | 4 | electric, cold | fire, force, physical | flight, telekinesis, gravity |
| `pteranodon` | Dusk Pteranodon | 3 | 20-60 | reptile | 2 | electric, cold, energy | physical | flight, earth |
| `ursine` | Shardback Bear | 5 | 36-60 | mammal | 4 | force, kinetic, fire | energy, cold | strength, energy, ice |
| `trike` | Siege Hornback | 5 | 38-60 | reptile | 5 | radiation, shadow, electric | physical, kinetic, force | telekinesis, gravity, strength, energy |
| `golem` | Geode Colossus | 6 | 46-60 | crystalline | 6 | force, kinetic | energy, electric, fire, radiation | telekinesis, gravity, lightning, energy, radiation |
| `rex` | Apex Rex | 6 | 48-60 | reptile | 8 | cold, electric, shadow | physical, fire, kinetic | flight, strength, fire, speed |

Most kinds gain a recolored variant with different resistances and an extra attack at higher levels. Elites are 1.3x larger, have 3.5x health and carry one affix: Hulking, Frenzied, Venomous, Warded, Searing, Regenerating or Snaring.

## Behavior
- **Counters.** Flight is answered by spit, volleys, rocks, grapples that pull fliers down, anti-air leaps and a flier. Speed is answered by webs, slowing zones, roots and lead prediction. Telekinesis and gravity are answered by anchored creatures. Tanking is answered by thorns and guard-breaking slams. Kiting is answered by charges, leaps and flankers.
- **Spawning.** `spawnGroup` spends `budget` against each kind's `cost` and leans toward kinds that counter the player's powers. Without `kinds` the budget grows by 3.5% per level above 8. With `kinds` it is spent as given. Groups named `boss-*` draw from lighter kinds. An unknown kind falls back to a level-appropriate one.
- **Ambient spawning.** Groups appear 70-120 m from the player at the player's level clamped to the district band. At most 3 groups and 8/12/16 monsters (low/medium/high). A roaming elite appears every 2-3 minutes from level 5. Idle ambient monsters hunt civilians and smash props.
- **AI.** 2-4 melee attack tokens per target by level, a shared gap between ranged shots, flanking, kiting, orbiting, separation, dodging of player casts, and better prediction at higher tiers. Charging into a wall dazes the charger. Elites and tier 5+ enrage below 40% health.
- **Damage.** Every attack that fires a projectile (spit, volley, grapple, lob) includes `'projectile'` in `DamageInfo.tags`; lobs also carry `'aoe'`. All monster damage carries `'monster'` and an `abilityId` of `monster.<kind>.<attack>`. Statuses and grapple pulls apply only if damage got through. Stuns and roots on the player last at most 1.5 s and are followed by 4 s of immunity.
- **Armor.** Armored kinds take reduced physical, kinetic and energy damage from the front and 25% more from behind. Stunning, freezing or knocking them down removes the guard.
- **Statuses.** `stun`, `freeze`, `lift`, `knockdown` and `held` disable. `shock` disables for up to 1 s with a lockout. Elites and heavy creatures get shorter crowd control and 3 s of immunity afterward. Anchored creatures turn `lift` into `slow` and ignore knockback. `confuse` turns monsters on each other. `taunt`, `fear`, `blind`, `root`, `slow`, `chill`, `haste` and `stealth` are honored.
- **Holding and throwing.** `setHeld` suspends the AI. An impulse right after release is used unscaled as throw velocity. Hard wall and ground impacts deal damage.
- **Conversion.** `convert(e, seconds)` makes a monster an ally. `summonAlly(kind, pos, level, seconds)` (extra) spawns a temporary one.
- **Deaths.** Fire, energy, electric, radiation and shadow kills dissolve; cold kills shatter; others fall and fade.
- **Fallback boss.** `spawnBoss` makes an oversized elite with an escort, used only when no boss module is loaded.

## Extra fields
- `MonsterInfo`: `portrait` (image URL), `family`, `cost`.
- Entity tags: `tier<n>`, the family, `elite`, the affix id, `grabbable` or `immovable`, `anchored`, `antiAir`, `antiSpeed`, `antiTelekinesis`, `antiTank`, `antiRanged`, `armored`, `summoned`, `converted`, `enraged`.
- `monsters.passive`: freezes AI for staging.

## Events
Emitted: `entity:killed`, `status:applied` (through `combat.applyStatus`), `notify` (roaming elite), `boss:spawned` (fallback only), and on the untyped bus:
- `monster:alerted { entity, target }`
- `monster:attack { entity, attack, kind, target, windup }`
- `monster:blocked { entity, info }`
- `monster:grappled { entity, target }`
- `monster:converted { entity, duration }`
- `monster:elite { entity }`

Consumed: `player:died`, `ability:cast`, `monsters:passive { on }`.

Sounds: `monster.<small|medium|large|flyer>.<growl|roar|attack>`, `monster.bite`, `monster.claw`, `monster.spit`, `monster.splat`, `impact.heavy`, `explosion.small`, `step.giant`, `whoosh`, `fire.cast`, `ice.shatter`.

## URL flags
`?ambient=0` or `?nomonsters` disables ambient spawning. `?passive` freezes AI.

## Requested contract changes
- Add optional `portrait`, `family` and `cost` to `MonsterInfo`.
- Add optional `summonAlly` to `MonsterSystem`.
- Have `kit` skip entities tagged `immovable` when choosing an enemy to grab.

## Harness
Run `npx vite` and open `/dev/monsters/index.html?k=stalker,hound&level=10`. Keys 1-4 hit the first monster, F freezes, C converts, G spawns a group. `&ambient`, `&powers=flight` and `&q=low` are supported. `view.html` and `clips.html` inspect single models.

`node dev/monsters/tools/smoke.mjs [baseUrl]` runs the gameplay smoke test (needs `playwright-core` and Chrome). `tools/showcase.js` stages the lineup and action reel inside the running engine.

`tools/*.py` and `tools/clips.mjs` are the offline asset scripts. They read source files from local scratch paths.

## Known gaps
- Navigation is local steering around obstacles, with no pathfinding, so monsters can get hung up on large buildings.
- Ground telegraphs are flat quads and can clip on slopes and stairs.
- Pre-animated creatures have no reduced mesh LOD (they only drop shadows) and reuse a few clips across attacks. Five of them die with a procedural topple.
- Stalkers, hounds, crocodiles and hornbacks have no base answer to a flier; the spawner compensates by mixing in anti-air kinds.
- Balance and frame rate were checked under software rendering only.
- Eight models are CC BY 4.0, so the credits in `CREDITS.md` must be shown to players.
