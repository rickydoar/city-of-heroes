# Bosses

Six multi-phase bosses, `boss.10` through `boss.60`. Code in `src/bosses/`, assets in `public/bosses/` (about 26 MB), credits in `src/bosses/CREDITS.md`.

| id | Name | Mutation | Arena |
|---|---|---|---|
| boss.10 | Mangy | Canid hyper-muscularity | Rincon Park |
| boss.20 | The Gemini | Parasitic fusion | Yerba Buena Gardens |
| boss.30 | The Broodmother | Arachnid gigantism | Civic Center Plaza |
| boss.40 | Old Ironside | Cephalopod gigantism | Aquatic Park |
| boss.50 | Chimera 9 | Engineered reptile-bat chimera | Twin Peaks |
| boss.60 | Progenitor | Primordial mutagen, source of the outbreak | Crissy Field |

## Entry points
- `createBosses(ctx)` in `src/bosses/index.ts` returns a `BossSystem & GameModule`. The engine routes `ctx.monsters.spawnBoss` to it.
- `spawnBoss(pos, level, kind?)`: an unknown or missing kind picks the boss nearest `level`. Health and damage scale with `level`.
- Extras: `preload(kind)`, `get(kind)`, `defs`. The boss nearest the player's level is preloaded on `game:phase` and `level:up`.
- Files: `roster.ts` (stats, phases, attacks), `attacks.ts` (attack patterns), `boss.ts` (entity and AI), `models.ts` / `model.ts` / `anim.ts` / `growths.ts` (look and animation), `fx.ts` (effects).

## Combat
- Tagged `boss` and `huge`. `takeDamage` applies `resist`. One blow cannot skip a phase.
- Weak points take about 2x damage and ignore resistances. Breaking one staggers the boss. Breaking Chimera 9's wing joint removes its flying attacks. Ground melee reaches low weak points, and any weak point while the boss is staggered.
- Hard crowd control fills a stagger meter and lands in full at most once per 12 s. Bosses cannot be carried (`setHeld`).
- Every boss has anti-air and gap-closing attacks. Kiters are chased faster. Speedsters and burst damage draw area attacks.
- Some phases raise a guard (15% damage taken) that drops when the adds die, a weak point breaks, or after 25 s.
- Ultimates charge for 5-6 s. Staggering cancels them; blue circles are safe.
- Adds come from `ctx.monsters.spawnGroup`, preferring related kinds, and are tagged `summoned`. They die with the boss.
- Damage tags always include `boss`. Every fired projectile (volleys, flak, falling strikes, thrown tethers) also carries `projectile`. A tether that deals no damage does not pull.
- If the target is dead or far away for 10-12 s the boss heals and resets.

## Events
Emitted: `entity:spawned`, `boss:spawned`, `notify`, and on `emitAny`:
`boss:engaged {entity}`, `boss:attack {entity, id, name, role}`, `boss:phase {entity, phase, count, name}`, `boss:adds {entity, adds}`, `boss:weakpoint {entity, index, label, point, broken}`, `boss:staggered {entity, duration}`, `boss:shield {entity, up}`, `boss:grabResisted {entity, by}`, `boss:reset {entity}`, `boss:defeated {entity, kind, level, xp, position}`.
Consumed: `level:up`, `game:phase`.

## Duck-typed fields
- On the entity: `isBoss`, `title` (same as name, for the HUD), `epithet`, `mutation`, `phase`, `phaseCount`, `phaseName`, `stagger`, `staggered`, `shielded`, `currentAttack`, `weakPoints`, `xp`, `remove()`.
- On `MonsterInfo`: `portrait`.
- Read from others: `combat.manageStatuses`, `combat.applyStatus`, `render.weather`, `render.fogLayout` (the fog bank is pushed back while a boss fights inside it), `object.userData.fogged`.

## Dependencies and contract requests
No extra runtime dependencies. Optional contract additions worth having: `MonsterInfo.portrait`, `BossSystem.preload`, and a way to clear fog around an arena.

## Harness
`/dev/bosses/index.html?boss=20&q=high&god`. WASD to move, F to fly, J to attack, K to hurt the boss, L to hit a weak point. `/dev/bosses/view.html?m=b20` inspects a model. `tools/` holds the offline asset scripts.

## Known gaps
- Balance was measured against the lightning and radiation pack only.
- Feet have no per-leg IK; bodies tilt to follow slopes.
- Bosses below level 40 are blocked by buildings. Larger bosses move through buildings, which stay standing unless `?collapse` is on.
- Poison and bleed on the player are ticked by this module, since the engine does not tick them.
