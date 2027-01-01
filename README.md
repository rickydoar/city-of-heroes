# city-of-heroes

Open-world superhero game in the browser, built with three.js, Vite and TypeScript.

```
npm install
npm run dev
```

`npm run build` makes a production build and `npm run typecheck` checks types.

Engine conventions, URL parameters and integration hooks are in [src/core/NOTES.md](src/core/NOTES.md). The shared module contract is [src/contracts/index.ts](src/contracts/index.ts).

Open `http://localhost:5173`. Add `?skipintro&offer=lightning,fire,energy,speed` to jump to power selection, or `?level=40&powers=lightning,fire` to play with a built loadout. More flags are in [dev/game/NOTES.md](dev/game/NOTES.md).

## Controls

WASD move, mouse look, Shift sprint, Space jump, Ctrl or V dodge, left click melee, right click or F grab and throw, 1-6 abilities, Q and E synergies, R utility, T talents, K abilities, M map, B bestiary, Esc pause.

## Credits

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL), with Overture Maps, DataSF and USGS data. The full source list is in `public/world/manifest.json`. Asset credits are in each module's `CREDITS.md`.
