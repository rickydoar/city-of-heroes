# Power pack E: Dark Manipulation and Energy Blast

## Entry point
`src/powers/e/index.ts` exports `const pack: PowerPack` with powers `shadow` and `energy` and six synergies. Assets load from `import.meta.env.BASE_URL + 'powers/e/'`.

- `kit.ts`: per-runtime helper (combat, props, dashes, projectiles, cleanup) and tree builder.
- `energy.ts`, `shadow.ts`, `shadowFx.ts`, `synergies.ts`: content.
- `synfx/`: synergy effects, built on the kit in `src/powers/d/synfx/`.
- `vfx/`: one VFX system per `GameContext`. GPU particles (six-way lit smoke, flipbook fireballs, stretched sparks), batched ribbons for beams and trails, pooled shader meshes, screen refraction, instanced debris. It advances with `ctx.time`.

## Events
- Consumed: `entity:damaged`, `entity:killed`, `player:landed`.
- Emitted: `ability:end {abilityId}` when Energy Torrent runs out; `player:landed` at the end of a Comet Landing dive; `destruction:calm` around synergy blasts to thin destruction dust and debris.

## Optional engine fields used when present
`combat.applyStatus`, `player.sprinting`, `BaseMoveEvent.speed`, `render.weather`, `Prop.anchored`, `render.uniforms.skyFill`, `render.depthTexture`, `render.pipeline.final.uExposure`, `object.userData.fogged`.

## Dependencies and contract requests
No extra dependencies. No required contract changes.

## Harness
- `npx vite`, open `/dev/powers-e/index.html?power=energy&points=40`. Also `preview=1`, `synergy=syn.eclipse`, `shot=nova`, `mood=day`, `quality=low`.
- `node dev/powers-e/run-test.mjs [filter]` exercises every ability, talent, synergy and preview headlessly.
- `dev/powers-e/capture.mjs` records showcase frames.

## Known gaps
- Balance was only checked against stub monsters.
- Performance was only observed under software GL.
- Verified on `cursor/engine-826b` + `cursor/game-systems-ui-c440`: both trees learn fully and every active, basic melee, dodge, grab and both previews run without errors. Synergies were only run in the harness.
- `PowerDef.perk` is left unset because both powers have a `baseAbility`; the free melee perk is described in each power's description.
