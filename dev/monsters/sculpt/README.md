# Remade monsters

Procedurally sculpted replacements for the monster roster. `tools/core.cpp` and `tools/sculpt.py` sculpt, mesh, unwrap, bake and skin; `tools/styles/` holds the four art styles; `tools/kinds/` holds one builder per creature.

## Files per creature

Each creature `<kind>` (the roster id) owns only these paths. Workers edit nothing else.

| Path | Contents |
|---|---|
| `dev/monsters/sculpt/tools/kinds/<kind>.py` | Builder script |
| `dev/monsters/sculpt/tools/kinds/<kind>_tex/` | Optional extra textures, read as `tex('<kind>/<name>')` (`<name>.jpg` and `<name>_h.jpg`) |
| `dev/monsters/sculpt/tools/kinds/_<group>.py` | Optional helpers shared inside one batch only |
| `public/monsters/creatures/<kind>/` | Generated `model.bin`, `model_a/_n/_m/_e.webp` |
| `public/monsters/portraits/<kind>.webp` | Generated bestiary portrait |
| `src/monsters/creatures/<kind>.ts` | Runtime entry. Its presence switches the game to the new model |

Do not edit `src/monsters/roster.ts`, `system.ts`, `monster.ts`, `anim.ts`, `model.ts`, `material.ts`, `clips.ts`, `looks.ts`, `creatures.ts`, `dev/monsters/CREDITS.md`, `dev/monsters/NOTES.md` or the shared tools. Leave the old assets in `public/monsters/models/` and `clips/` alone; they are removed at assembly. If a shared helper needs a change, copy it into your own file. Report any extra licensed source in your handoff.

## Setup and commands

```
pip install numpy scipy scikit-image pillow fast-simplification xatlas   # add --break-system-packages if pip refuses
npm install --prefix /tmp/pw playwright-core && export PLAYWRIGHT=/tmp/pw/node_modules/playwright-core
npx vite --port 5173 --strictPort &

cd dev/monsters/sculpt/tools
python3 make.py <kind> --clay     # untextured preview -> /tmp/monster-models/<kind>.png
python3 make.py <kind> --draft    # quick bake -> dev/monsters/sculpt/.draft/<kind>/
python3 make.py <kind>            # final bake -> public/monsters/creatures/<kind>/
cd ../../../..
node dev/monsters/sculpt/shoot.mjs sheet <kind> [--draft] [--v] [--lod=2]   # 8 poses: views, run, attacks, death
node dev/monsters/sculpt/shoot.mjs sheet <kind> out.png "--q=act=bite&t=0.6&a=1"
node dev/monsters/sculpt/shoot.mjs street <kind,kind> [--draft]             # in the game at 4 PM
node dev/monsters/sculpt/shoot.mjs portrait <kind>                          # writes the portrait
npm run typecheck
```

`/dev/monsters/sculpt/view.html?k=<kind>&act=bite` plays live. `/dev/monsters/index.html?k=<kind>&level=10` runs a live fight. `g++` with OpenMP compiles `core.cpp` on first use.

## Builder script

```python
from styles.carapace import *   # brings in kit, anatomy, sculpt and the style's helpers

STYLE = 'carapace'              # ossuary | carapace | wildgrowth | cinderborn
BUDGET = 'small'                # small | medium | large, as assigned
FIT = 1.0                       # scales the finished model into model units
VOXEL = 0.0065                  # optional grid spacing in authored units
TRIS = 22000                    # optional body triangle override, to leave room for parts
META = dict(stride=1.0, jawMax=0.5)   # animator settings
LOOK = {}                       # optional overrides of the style's SkinLook
PARTS = {}                      # optional extra or replacement part shaders

def build(h):
    s = Sculpt((-1.2, -0.05, -1.2), (1.2, 1.2, 1.2), h)
    s.opt.update(shell=(0x101e50, 0x0c4a62, 0x146a5c))   # optional style knobs
    ...
    return s, rig

def shade(sf): ...              # optional; defaults to the style shader
```

- Author space: +Y up, +Z forward, +X is the creature's left, feet on y=0. Author every creature about 2-3 units across, because the style shaders and helpers assume that scale, then use `FIT` to reach the target size.
- Set `s.bone` (or pass `bone=`) before each primitive. Skin weights come from that assignment. `make.py` warns about bones missing from the rig and about sculpts clipped by the grid.
- Call `s.base()` after the core body and before `plate`, `band`, `wrap`, `arc` or `drape`.
- Separate parts (`s.horn`, `s.sweep`, `s.blade`, `s.shard`, `s.ball`) are rigid. `s.sheet(A, B, mat, skin=[bones])` makes a skinned membrane for wings and fins. A custom shader can start from `r = S.shade(sf, kind)` and adjust `r['alb']`, `r['rough']`, `r['metal']`, `r['h']`, `r['emi']`.
- The `hound()` and `stalker()` functions in each `styles/<style>.py` are worked examples. Reference renders are `media/monster-options/option-1..4.png` in the Project store.

| Style | Body materials | Part shaders | Helpers | `s.opt` knobs |
|---|---|---|---|---|
| ossuary | skin, bone, gum, socket, glow | horn, tooth, claw, eye | `ribs`, `vert`, `blade`, `skull`, `B` | flesh, bone, glow |
| carapace | skin, plate, gum, socket, glow | horn, claw, tooth, eye, sac | `seg`, `scythe`, `eyes`, `mandible`, `CH` | shell, edge, membrane, glow |
| wildgrowth | skin, root, mask, gum, socket, glow | horn, claw, tooth, eye, cap, stem, leaf, vine, pod | `antler`, `cluster`, `shelves`, `leaves`, `hangers`, `thorns`, `RT` | glow, moss, bark, lift |
| cinderborn | skin, rock, obs, core, gum, socket | horn, claw, tooth, eye | `armor`, `spires`, `horn`, `heat` | cell, rock, heat, glow |

Shift a palette modestly so creatures of one style differ, but keep each one recognizable as that style.

## Rigs

Builders are in `tools/anatomy.py`. All six sockets (`chest`, `head`, `mouth`, `back`, `handL`, `handR`) are required; projectiles leave from `mouth`, `back` or `handR`.

- `quad(s, tail, ...)` + `quad_rig(J)`: ready-made quadruped body. `body_rig(J)` rigs a custom one.
- `human(s, 'lean'|'heavy', ...)` + `brute_rig(J, jaw)`: humanoid.
- `crawler_rig(hip, head, mouth, legs, abdomen=, arms=, claws=)`: spiders, crabs, beetles. Legs are `leg<i>L/R` + `a/b/c`, front pair first.
- `tentacle_rig(...)` plus `tendril(s, extra, 'tentA', 'hips', pts, r0)` and `add_extra(rig, extra)`.
- `flyer_rig(J, wings)` and `thero_rig(J)`.
- `skull_head(...)` makes a jawed head. For a second head use `m = s.mark(); skull_head(...); rebind(s, m, {'head': 'head2', 'jaw': 'jaw2'})`.

Extra bones the animator drives: `jaw`, `jawL`/`jawR` (mandibles), `jawU`, `neck2`, `neckB` + `head2`, `claw*`, `sac*` (pulsing), `abdomen`, `xarm<i>L` + `xfore<i>L`, `shellL`/`shellR` (wing cases that open on leap and charge), chains `tail<n>`, `tent<A><n>`, `ant<A><n>`, `hair<A><n>`, `cape<A><n>`, and `wingL`/`wforeL`/`whandL` via `add_wings`.

`META` keys: `stride`, `thick`, `jawMax`, `tentAmp`, `leanAmt` (scales the forward lean of attacks; lower it for long, low bodies), `stance` (`lean`, `crouch`, `rear`, `armOut`, `armFwd`, `elbow`, `stagger`, `wide`, `headYaw`), `digit`, `gait` (crawler step size), `roll` (spin becomes a death roll), `flap`, `flapRate`, `tuck` (wings on a ground creature stay hidden until leap or charge), `lift` (height gained then), `rest` (flyer corpse height), `smooth` (weight smoothing), `lodBias`, `bounds` (half width, height and half length when hidden wings inflate the box).

## Runtime entry

```ts
import type { Creature } from '../creatures';
export default {
  style: 'carapace',
  desc: '...',            // only when the old text no longer fits; `name` likewise
  blood: 0x50606a,        // optional
  variants: [{ look: { hue: 0.8, emitCol: 0x60a0ff, emit: 1.3 } }],
} satisfies Creature;
```

`variants` follows the roster order. A variant keeps the model and gets a look that matches its resistances and extra attack. In variant looks `emit` multiplies the baked glow and `emitCol` recolors it. Other useful keys: `tint`, `hue`, `sat`, `gain`, `coat`, `coatCol`, `bruise`, `bruiseAmt`, `glow`, `glowMode`, `glowAmt`, `wet`, `rim`, `rimAmt`.

## Budget and acceptance

| BUDGET | Body triangles | Atlas | Total triangles, max | Folder size, max |
|---|---|---|---|---|
| small | 26k | 1536 | 40k | 2.6 MB |
| medium | 32k | 1536 | 48k | 2.8 MB |
| large | 40k | 2048 | 60k | 4 MB |

Two reduced detail levels (40% and 12%) are generated automatically. `make.py` prints the counts and size.

A creature is done when the final bake has no warnings, the pose sheet shows no tearing or floating parts in its attacks, run and death, the variant is distinguishable, the street shot reads clearly against the city, the portrait is written, and `npm run typecheck` passes.
