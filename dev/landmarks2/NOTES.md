# Bridges (src/landmarks2)

Golden Gate Bridge and both crossings of the San Francisco–Oakland Bay Bridge, at real scale and alignment.

## Entry point
`createLandmarks(ctx: GameContext): Promise<BridgeSystem>` in `src/landmarks2/index.ts`. `BridgeSystem` is `LandmarkSystem & GameModule` plus:
- `decks: (RoadPath & { id, bridge, oneway })[]`: deck centrelines sampled every 20 m. `oneway` is 1 for travel along the points, -1 against them, 0 both ways. Ids: `goldenGate`, `bayBridgeWestUpper`, `bayBridgeWestLower`, `bayBridgeEastbound`, `bayBridgeWestbound`.
- `repairAll()`: clears all damage.

Landmarks `goldenGate` and `bayBridge` have their `position` on the deck. `exclusions` is empty because the world already omits these bridges.

## Behaviour
- Collision: walkable decks (both levels of the double deck), side rails, tower legs, struts, piers and anchorages. Main cables have no collision.
- Road joins: at build time each deck end looks for the matching loose highway end through `ctx.world.roadsNear` and snaps to its position, heading, width and height. Without one it lands on `ctx.world.groundHeight` at the mapped point.
  - Golden Gate: between the two carriageways at the toll plaza and at Vista Point.
  - Bay Bridge west: upper deck onto the elevated I-80 viaduct on Rincon Hill, lower deck onto the eastbound I-80 below it.
  - Bay Bridge east: eastbound deck starts where the world's highway on Yerba Buena Island ends.
- Yerba Buena tunnel: the world's terrain is solid, so each side has a two-level portal. Walking into a portal moves the player out of the same level on the other side.
- Generic building slabs left entirely inside a tower footprint are hidden with `ctx.world.buildings.setHidden`.
- Night lighting follows `ctx.render.uniforms.night`. Three geometry LODs per chunk; distances, lamp counts and debris budgets follow `ctx.quality`.
- Damage through `ctx.destruction.register`: scars and decals from power 2, holes from power 35, and collapse of deck sections at power 80 or after repeated heavy hits. Damage rebuilds after 150 s once the camera is over 700 m away.
- When the engine's fog uniforms are reachable (`render.pipeline.fog` and `.atmos`), suspenders, lamp glare and smoke evaluate the same atmosphere.

## Events
- Emits `world:destroyed` (`buildingPart` for hits of power 10+, `building` for a collapsed section).
- Emits `bridge:collapse { point, length }` and `bridge:tunnel { level: 'upper' | 'lower' }` with `emitAny`.
- Consumes `bridge:repair` with `onAny`.

## Dependencies and contract requests
No extra dependencies. No required contract changes. Optional: expose `decks` on `LandmarkSystem` so traffic can use the bridges, and add a `'bridge'` `DestroyKind`.

## Known gaps
- The engine's default marine fog bank (`render.fogLayout`, frontX -4200, top 260) covers the whole Golden Gate. Moving the front west of about x = -8000 or lowering the top shows the bridge.
- On Rincon Hill one minor on-ramp in the world data ends on the ground beneath the lower deck.
- The Oakland end of the east span lies outside the world's playable bounds and lands on its coarse far terrain.
- Towers take surface damage only. Collapsed sections fall through and disappear.
- The Yerba Buena transition parts the two east-span decks sooner than the real one.

## Harness
`/dev/landmarks2/index.html` (`?q=low`, `?look=golden|day|dusk|night`, `?shot=gg|bbWest|bbEast|...`). 1-9 views, drag to look, WASD to move, G walk, N night, X blast, B collapse, R repair. `window.__game` exposes `sys`, `shot`, `step` and `stats`.
