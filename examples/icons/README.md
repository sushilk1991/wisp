# Interactive line icons

Twelve line icons that share one grid, one stroke and one motion language, each a Wisp component with
its own small state machine. Hover previews the move, pressing squashes the glyph, releasing plays the
full move; one-shot icons return exactly to their rest drawing and stateful icons hold until pressed
again. Drop one into an app as a 64 × 64 document, or use the whole set.

![The icon set: the pointer hovers and presses each icon in turn](../../docs/media/icons.gif)

| On dark | On light |
|---|---|
| ![contact sheet on dark](out/icons-dark.png) | ![contact sheet on light](out/icons-light.png) |

Each row of a sheet is one icon: rest · hover · pressed · three moments of the move · done.

## The icons

| Icon | Kind | Hover preview | The move |
|---|---|---|---|
| `search` | one-shot | lens leans in | sweeps across and back, a glint wipes the glass |
| `bell` | one-shot | tilts | swings from its crown, the clapper trails a beat behind, two ring arcs flash |
| `mail` | one-shot | flap lifts | flap flips open, a letter rises out with one overshoot, tucks back in |
| `send` | one-shot | leans to take off | dips, flies out top right with two speed lines, a fresh plane glides back |
| `bookmark` | stateful `saved` | lifts, a drop of colour at the fold | fills from the fold outward; unsaving drains it back in |
| `copy` | one-shot | top sheet lifts | ducks into the back sheet, slides out as the copy, a check draws on and off |
| `trash` | one-shot | lid cracks open | lid tips on its hinge, a scrap drops in, the lid slams and the can squashes |
| `settings` | one-shot | cog turns a little | turns exactly one tooth (60°) on a spring: one overshoot, then it locks |
| `lock` | stateful `locked` | shackle starts to lift | keyhole turns and the shackle lifts; locking drops it with a squash |
| `mic` | stateful `muted` + `level` | tilts | `level` 0..1 lights three bars; muting draws a slash cut out of the mic |
| `theme` | stateful `dark` | rays turn | rays tuck in while the sun is bitten into a crescent and a spark twinkles on |
| `play` | stateful `playing` | nudges forward | the triangle splits into pause bars (a path morph) as a ring ripples out |

**Design.** A 24-unit grid, a 1.75 stroke with round caps and joins, 2.6 corners on the large frames
(envelope, lock body, sheets), and two colours from the palette: `ink` (every line) and `accent` (one
detail per icon: the glint, the clapper, the letter, the check, the level bars). Every press move takes
300–320 ms with at most one overshoot; mail and copy then hold their result (the letter, the check) for
0.14 s and tuck it away, 0.62 s and 0.72 s in all. The press state answers on `pointerdown` within two
frames: the glyph squashes to 86 % on a 40 ms spring. `play` is the one solid glyph, as play/pause is
in most line sets: its two halves are filled and stroked in `ink`, which hides the seam where they meet
and lets them part into the pause bars.

## Files

| File | What |
|---|---|
| `build.mjs` | the one component source: every icon is a function returning its art, clips and poses; the script assembles components, documents and sim scripts. Edit this, never the JSON. |
| `icon-set.wisp.json` | the showcase: all twelve as components on a 4 × 3 grid with labels and hover tiles, 552 × 428, transparent |
| `icons/<name>.wisp.json` | one document per icon, 64 × 64: the icon at 48 px with 8 px of room for overshoot, transparent |
| `icon-set.sim.json` | the tour: hover and press every icon, toggle each stateful one on and off again, leave mid-press and come back, end settled |
| `icon-set-host.sim.json` | the same icons driven by the host alone (triggers and `micLevel`), no pointer |
| `icon-set-demo.sim.json` | the ~16 s demo that `record-media.mjs` records to `docs/media/icons.gif` |
| `icons/<name>.sim.json`, `icons/<name>-host.sim.json` | per icon: a pointer script (hover, press, leave, settled) and a host script |
| `render-sheets.ts` | writes `out/icons-dark.png`, `out/icons-light.png`, `out/set-*.png`, then the rest check (below) |
| `record-media.mjs` | records the GIF |

## Host contract

### A single icon (`icons/<name>.wisp.json`)

| Input | Kind | Meaning |
|---|---|---|
| `hover` | bool | the pointer sets it; set it yourself for keyboard focus to show the same preview |
| `press` | trigger | does what a click does: plays the move, or toggles the state |
| `saved` / `locked` / `muted` / `dark` / `playing` | bool | stateful icons only: set it to drive the state (it animates), click toggles it |
| `level` | number 0..1 | mic only: lights 0–3 bars, ignored while muted |
| `notch` | number | settings only, internal: presses so far (the cog rests at `notch × 60°`) |

Events: one-shots emit `press` each time the move plays. `bookmark`, `mic` and `theme` emit `change`
with `true`/`false`; `lock` emits `unlock`/`lock`; `play` emits `play`/`pause`. State events fire for
every change, from the pointer or from the host.

```js
import { load } from "wisp-anim/player";
const lock = await load("icons/lock.wisp.json", canvas, { pointer: "canvas" });
lock.on("event", (e) => e.name === "unlock" && api.unlockVault());
lock.set("locked", vault.locked);           // reflect app state; it animates
button.onfocus = () => lock.set("hover", true);
button.onblur = () => lock.set("hover", false);
```

**Colour.** The defaults (`#1F2330` ink, `#FF5D3A` accent) are for light surfaces. The palette is read
at load, so on a dark surface load the document with your own ink (the dark sheet uses `#ECEEF4`); the
artboards are transparent.

```js
const doc = await (await fetch("icons/lock.wisp.json")).json();
doc.palette.ink = matchMedia("(prefers-color-scheme: dark)").matches ? "#ECEEF4" : "#1F2330";
const lock = await load(doc, canvas, { pointer: "canvas" });
```

### The set (`icon-set.wisp.json`)

One trigger per icon, named after it (`search`, `bell`, `mail`, `send`, `bookmark`, `copy`, `trash`,
`settings`, `lock`, `mic`, `theme`, `play`), does what a click does, and `micLevel` (0..1) feeds the
mic. Events arrive with `source` set to the instance (`lockIcon`, `micIcon`, …). The palette adds
`label` and `tile`.

## Run and verify

```sh
node examples/icons/build.mjs                                      # regenerate documents and scripts
./bin/wisp.mjs check examples/icons/icon-set.wisp.json --strict   # 3 scripts, continuity on
for f in examples/icons/icons/*.wisp.json; do ./bin/wisp.mjs check "$f" --strict; done
pnpm exec tsx examples/icons/render-sheets.ts                     # sheets + the rest check
./bin/wisp.mjs dev examples/icons/icon-set.wisp.json              # play with it
```

**The rest check** in `render-sheets.ts` hovers and presses every single icon (stateful ones twice, so
they end where they began), lets the pointer leave, waits for `settled`, and compares the last frame
with the first pixel by pixel at 4×: every icon matches exactly (max channel difference 0). The cog
is pressed six times: one press leaves it a tooth on, the same six-fold shape, but a rasteriser
anti-aliases a 60°-rotated edge differently (156 edge channels differ, by up to 219), while a full
turn gives back exactly the rest pixels.

## Notes from building it

- The hit area is a rectangle filled with `#80808001`. A fully transparent fill is hit-tested fine,
  but it is lint `L214` ("can never be seen"), which `--strict` fails; one step of alpha is invisible
  and passes.
- The bell's clapper follows through with keys written a beat behind the bell, not a `lag` spring: an
  underdamped `lag` spring kept the document awake for two seconds after the bell stopped (settle
  rule 8 asks for a change below 1e-9 per frame).
- Reveals that grow from nothing start at scale `0.01`, not `0`: lint `L207` rejects a scale key of 0.
- On touch screens there is no leave after a tap, so `hover` (the preview and the tile) stays on until
  the next touch lands elsewhere. A host that knows it is on touch can clear it with `set("hover", false)`
  after the `press` / `change` event.

Labels in the set use Inter Regular (© The Inter Project Authors, SIL Open Font License 1.1), subset
from `examples/recap/fonts/` to the label characters by `wisp font embed --from-doc`.
