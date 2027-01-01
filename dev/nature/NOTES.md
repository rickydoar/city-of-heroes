# Nature

Entry: `src/nature/index.ts` exports `createNature(ctx)`. Work in progress.

Harness: `npx vite`, open `/dev/nature/index.html?mode=grove|lineup|city&at=lat,lon&q=high`.

Events emitted: `world:destroyed` (kind `tree`), `nature:ignite`, `nature:treefall`.
Events consumed: `nature:wind {strength}`, `nature:gust {point,radius,strength}`, `nature:ignite-at {point,radius}`, `nature:reset`.
