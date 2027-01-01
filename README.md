# city-of-heroes

Open-world superhero game in the browser, set in San Francisco and built with three.js, Vite and TypeScript.

```
npm install
npm run dev
```

Open `http://localhost:5173` and choose **New game**. `npm run build` makes a production build and `npm run typecheck` checks types.

## What's in it

- San Francisco built from real map data, with fifteen landmarks including the Golden Gate and Bay bridges, traffic, pedestrians, trees and damageable buildings.
- An origin sequence and a six-chapter story, plus side challenges and city emergencies.
- Twelve powers with talent trees and synergies between them.
- Sixteen monster kinds and six multi-phase bosses, from level 1 to 60.
- Attacks punch holes in buildings and leave cracks, broken glass, scorch, fire, rubble and craters. Buildings stay standing; bridges can collapse.

## Controls

WASD move, hold right mouse and drag to look, scroll to zoom, Shift sprint, Space jump (double-tap to fly with Flight), C descend, Ctrl or V dodge, left click melee, right click or F grab and throw, F interact, 1-6 abilities, Q and E synergies, R utility, T talents, K abilities, M map, J journal, B bestiary, U unstick, Esc pause. Hold Enter to skip the origin.

The mouse cursor stays visible and free at all times, and attacks aim at the crosshair in the center of the screen.

- **Look around:** hold the right mouse button and drag. This does not trigger the secondary ability. The middle mouse button works too.
- **Secondary ability:** right click. For abilities you hold or that repeat, such as Fire Bolt, hold the right button still for a moment to start, then drag to aim.
- **Primary attack:** left click, or hold left to keep attacking. Dragging while you hold left turns the camera as you attack.

## Quick starts

| URL | Effect |
|---|---|
| `?skipintro&offer=ice,strength,fire,flight` | Go straight to power selection |
| `?level=40&powers=lightning,fire` | Play with a built loadout |
| `?level=10&powers=strength&chapter=1&boss` | Start at the first boss |
| `?quality=low` | Pick `low`, `medium`, `high` or `ultra` |
| `?time=midday` | Set the time of day |
| `?collapse` | Let buildings and landmarks collapse (off by default, see `BUILDING_COLLAPSE` in `src/destruction/config.ts`) |

More flags are in [src/core/NOTES.md](src/core/NOTES.md), [dev/game/NOTES.md](dev/game/NOTES.md) and [dev/missions/NOTES.md](dev/missions/NOTES.md). Each module documents itself in `dev/<module>/NOTES.md`, and the shared contract is [src/contracts/index.ts](src/contracts/index.ts).

## Credits

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL). The in-game **Credits** screen, on the main and pause menus, lists every module's `CREDITS.md` from `src/` and `dev/`.
