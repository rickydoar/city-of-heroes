# Hero module

Entry point: `createHero(ctx)` in `src/hero/index.ts`, returning a `HeroAvatar`. Assets load from `public/hero/`. No extra runtime dependencies.

- Extras on the avatar: `animations()`, `currentAction()`, `dispose()`.
- Emits `hero:transformed { form }` at the burst of the transformation.
- Consumes `ability:cast`, `entity:damaged`, `level:up`, `hero:combat` (seconds or `false`) and `hero:charge` (0..1 or `{ amount, color }`).
- Harness: `npx vite` and open `/dev/hero/index.html`.
