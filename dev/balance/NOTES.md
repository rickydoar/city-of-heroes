# Balance harness

Runs the real game in headless Chrome without drawing. A scripted bot (`bot.ts`) plays with human-like reaction time, aim error and dodge rate. Tuning values live in `src/core/balance.ts`.

```
node dev/balance/run.mjs opening,pack,hits,elite --levels 1,3,6,10 --seeds 4
node dev/balance/run.mjs talents --powers lightning      # each early talent on its own
node dev/balance/run.mjs boss --bosses 10,20
node dev/balance/run.mjs pack --root ../other-checkout   # measure another checkout with this harness
node dev/balance/report.mjs before.json after.json
node dev/balance/live.mjs all                            # scripted checks in the full game
```

Suites: `targets` (late-game fight lengths against the ranges in `report.mjs`), `opening`, `pack` (roaming pack, cooldowns ready), `growth` (the same four monsters at each level), `hits` (basic attacks to kill one monster), `talents`, `group` (cooldowns partly spent), `elite`, `boss`, `dummy`, `synergy`, `freeze`, `pace`, `all`.

Options: `--powers`, `--levels`, `--bosses`, `--seeds`, `--bossSeeds`, `--workers`, `--build solo|campaign` (packs and bosses default to campaign), `--out`, `--root`, `--job '<json>'`, `--timeout`.

Results go to `dev/balance/out/`. Tables show seconds / damage taken as % of max health / deaths. Fights happen on open flat ground with a few street props; `live.mjs` uses the real city; `node dev/balance/live.mjs unlocks` checks when new powers are offered. Builds are in `builds.ts`.
