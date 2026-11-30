# Fresh-Agent Authoring Findings — Wisp Weather Widget

## 1. Iteration count

- **Document authoring / visual polish iterations**: **2** full passes (`v1` initial build → visual inspection → `v2` polish pass addressing 6 visual defects).
- **Validate iterations**: **2** (0 errors on first try; 0 errors after polish pass).
- **Lint iterations**: **2** (0 warnings/findings on first try; 0 after polish pass).
- **Sim + continuity runs**: **3** runs (Run 1 passed first try; Run 2 hit `SNAPSHOT_EXISTS` when re-running a script with `snapshot` steps without `--force`; Run 3 passed across all 3 sim scripts with `--check-continuity` and 0 waivers).
- **Sheet/render passes**: **2** full render + visual inspection passes, plus 1 final pass assembling `out/all-states.png` (12 rendered states) because `wisp sheet --states` omits input-guarded states.

---

## 2. Where the instructions were wrong, missing, ambiguous, or misleading

Found **8** concrete doc/CLI mismatches:

1. **`docs/SPEC.md` §15 ("Not in 0.1") contradicts §3.3 and Revision 0.1.5**:
   - Exact sentence: `"Text nodes, images, bones/skinning/meshes, IK, nested documents, data binding, scripting, audio, stroke trim, animated gradients, .riv interop."`
   - **Problem**: `stroke trim` is still listed under "Not in 0.1" even though it was shipped in Revision 0.1.5 and documented in §3.3 and `SKILL.md` §4.14.

2. **`skills/wisp/SKILL.md` §5 ("Sheeting input-guarded states") misdescribes what `wisp sheet --states` actually renders**:
   - Exact sentence: `"`sheet --states` forces each state under *default* inputs and then lets transitions run, so a state whose exit is input-guarded (`covered`, exited by `when: "!password"`) shows itself leaving within a few frames and looks identical to its rest state."`
   - **Problem**: In actual CLI output (`out/states.png`), states that exit at `t=0.02` (`weather=partlyCloudy`, `rain`, `storm`, `snow`, `dayNight=night`) were **completely omitted (0 frames rendered)** rather than rendered as a row that leaves, AND the remaining states' frames wrapped across row boundaries into a packed 5-column grid (so `refreshFx=idle` started in column 5 of row 5).

3. **`skills/wisp/SKILL.md` §5 does not warn that `wisp sheet --clip <name>` is ALSO aborted by input-guarded transitions**:
   - Exact sentence: §5 only warns about input guards under `"Sheeting input-guarded states"` for `--states`, and earlier in §5 states `"in a --clip sheet a blink is open at t=0... the sheet forces the clip"`.
   - **Problem**: Running `wisp sheet weather.wisp.json -o out/clip-storm.png --clip weatherStorm --frames 8` produced only **1 frame** (`wrote clip-storm.png (1 frames, 4×1)`) because `weatherStorm` immediately exited via `condition < 0.5` at `t=0.02`. It only worked after adding `--set condition=3`.

4. **Missing `--force` flag documentation for `wisp sim` with `snapshot` steps**:
   - Exact sections: `AGENTS.md` ("Commands"), `docs/SPEC.md` §10 ("CLI"), `skills/wisp/SKILL.md` §5, and `pnpm wisp --help`.
   - **Problem**: None of them mention that re-running a sim script containing `snapshot` fails with `SNAPSHOT_EXISTS` unless `--force` is passed. Also, `SKILL.md` §5 recommends putting `snapshot` steps in the main sim script ("A sim `snapshot` step taken while the script drives the input is equally good evidence, and travels with the script"), which causes `pnpm wisp sim doc.wisp.json --script doc.sim.json` to fail on any second run unless the caller knows to pass `--force`!

5. **Missing `snapshot` path resolution rule in `docs/SPEC.md` §10**:
   - Exact section: `SPEC.md` §10 ("Sim script").
   - **Problem**: Does not state whether `"snapshot": "out/foo.png"` resolves relative to the current working directory or relative to the sim script's directory. (Empirically it resolves relative to the sim script's directory, which is great, but I had to check the filesystem to be sure.)

6. **`--set` flag on `sheet` is missing from `docs/SPEC.md` §10 and `pnpm wisp --help`**:
   - Exact line in `wisp --help`: `sheet <file> -o out.png (--clip name | --states | --layer name) [--frames n] [--cols n] [--scale n]`
   - Exact line in `SPEC.md` §10 table: `sheet -o sheet.png (--clip name | --states | --layer name) [--frames n] [--cols n] [--scale n]`
   - **Problem**: Both omit `[--set name=value]` (and `[--pointer x,y]`), even though `AGENTS.md`, `SKILL.md` §5, and the CLI runtime itself support and recommend `--set` on `sheet`.

7. **`L214` is missing from `docs/SPEC.md` §11 and `docs/FORMAT.md` ("Diagnostics")**:
   - **Problem**: `pnpm wisp schema` lists `L214 shape can never be seen: transparent paint, zero area, or hidden with nothing animating visible/opacity (CLI lint)`, but neither `SPEC.md` §11 nor `FORMAT.md` mentions `L214`.

8. **`InputDef.note` is missing from `docs/FORMAT.md` and `skills/wisp/SKILL.md` §3.5**:
   - Exact line in `FORMAT.md`: `{"type": "bool", default?: boolean} · {"type": "number", default?: number, min?: number, max?: number} · {"type": "trigger"}`
   - **Problem**: Cookbook examples (`progress-ring-trim`, `tab-bar`) and `wisp schema InputDef` include `"note": string` on inputs (and `wisp describe` prints it!), but `FORMAT.md` and `SKILL.md` omit `note` from `InputDef`.

---

## 3. Error / warning messages that did not tell you how to fix the problem

1. **`wisp sheet --states` banner/note on `onDone` states is misleading**:
   - Exact message (printed both to stdout AND painted as a red banner across `out/states.png`):
     `note: state celestialFx=happy exited at t=0.80 via onDone (to idle) — hold its inputs with --set/--pointer to sheet it settled`
     `note: state refreshFx=updating exited at t=1.15 via onDone (to idle) — hold its inputs with --set/--pointer to sheet it settled`
   - **Why it is unhelpful**: You **cannot** hold an `onDone` state with `--set` or `--pointer` — a `once` clip finishes at `duration` by definition! Showing a red warning banner on the sheet telling the author to use `--set/--pointer` for `onDone` is a false alarm.

2. **`SNAPSHOT_EXISTS` was clear on the fix (`--force`),** so no complaint about the wording itself — only that `--force` wasn't documented in `wisp --help` or `SPEC.md` §10, and there is no `--no-snapshots` flag for CI/re-verification runs of scripts that include snapshots.

---

## 4. Things I wanted to express but could not

Found **5** real expressive gaps:

1. **Animated gradients (or gradient stop colors)** (`SPEC.md` §3.1 / §15):
   - A weather widget lives and dies by rich sky gradients smoothly morphing across 5 weather conditions AND day/night. Because gradients are static, I had to stack **6 full-bleed sky gradient rects** (`skyClearGrad`, `skyCloudyGrad`, `skyRainGrad`, `skyStormGrad`, `skySnowGrad`, `skyNightGrad`) and crossfade their `opacity`, rather than interpolating a single sky gradient's stop colors.

2. **Repeatable 360° one-shot spin without unwinding or tripping `L210`**:
   - Because rotation is strictly numeric with no modulo/shortest-path or relative-rotation clip action, a one-shot clip that spins `0° → 360°` and returns to `idle` (`0°`) either unwinds backwards 360° during crossfade or jumps `360° → 0°` (tripping `L203` + `L210`).
   - Workaround: I had to introduce an internal number input `celestialTurns` incremented by a click action (`"celestialTurns": "celestialTurns + 1"`) feeding a spring binding (`celestialTurns * 360`). It works beautifully, but leaks an internal counter input into the host contract (`wisp describe` / `typegen`).

3. **Smoothly spring-damped color transitions on abrupt input jumps**:
   - Bindings only support numeric targets (`E160`), and 1D `blend` states evaluate instantaneously on the input without spring damping. When `temp` jumps from `-10` to `40`, `tempArcFill.stroke.trimEnd` glides smoothly via a spring (`smooth: 0.26`) while `tempArcFill.stroke.color` (driven by a 1D `blend` state) jumps immediately to the destination color. Having either a smoothed/springed input or color-valued spring/blend damping would let the arc fill AND color sweep together in lockstep.

4. **A single built-in all-states contact sheet for documents with input-guarded states**:
   - Because `wisp sheet --states` drops input-guarded states under default inputs and `--set` applies globally to every row, there is no CLI flag or sheet manifest to produce one combined all-states visual sheet without stitching separate `render`/`sheet` outputs externally (which I had to do to produce `out/all-states.png`).

5. **Text nodes (even simple formatted temperature readouts like `22°`)** (`SPEC.md` §15):
   - Expected since §15 explicitly excludes text nodes in 0.1, so I expressed the temperature visually via a 240° stroked arc gauge + orbiting tip dot + mercury thermometer glyph + linear heat bar. Still worth noting for a phone weather widget: dynamic numeric text is the #1 thing a real home-screen weather widget wants next.

---

## 5. What I liked

- **The mental model is extraordinarily clean and predictable.** Rest-is-identity, disjoint `override` layers, automatic return-to-rest without reset keys, and post-layer spring bindings let me design a 104-node, 5-layer, 18-binding interactive widget that passed `validate`, `lint`, and `sim --check-continuity` on the **very first try** without ever reading the engine source.
- **Deterministic simulation + `--check-continuity` is a superpower for an agent.** Being able to assert `states`, `values`, `drawn`/`notDrawn` (including emitter particles like `rainNear#*`), `events`, and frame-to-frame smoothness (`L210`) caught real timing math before I even wrote JSON.
- **Stroke trim (`trimStart`, `trimEnd`, `trimOffset`) is a joy to author.** Both the 240° temperature arc gauge and the refresh updating spinner worked cleanly and accurately on the first attempt.
- **`SKILL.md` is genuinely great.** The continuity math rules of thumb (`T ≳ D/1000`, peak slope factors, `smooth >= 0.04`), emitter `L208` formula, `pointer.present` vs `pointer.inside`, and `origin` pivot rules prevented almost every rookie mistake before it happened.
- **`wisp schema` and `wisp describe` (with Mermaid diagrams)** make inspecting allowed keys and verifying state-machine topology effortless without guessing.
- **Visual inspection actually mattered.** Even with clean `validate` + `lint` + `sim`, looking at the PNGs immediately exposed 6 real craft flaws (harsh cloud highlight cap on storm clouds, raindrops spawning over the cloud face, vertical vs wind-slanted rain streaks, ghosted semi-transparent cloud overlap, rounded vs faceted lightning bolt, murky dimmed sun behind storm clouds). Fixing them turned a "passing" animation into something I'd genuinely put on a home screen.

---

## Round 2 — Docs & Spec 0.1.8 / 0.2 Follow-up

Verified every claim against the live CLI (`pnpm wisp --help`, `pnpm wisp schema`, `pnpm wisp sheet`, `pnpm wisp sim`; currently `schemaVersion 0.1.7`):

- **Addressed in `docs/SPEC.md` (orchestrator)**: §2 items 1 (stroke trim removed from "Not in 0.1"), 5 (snapshot path resolution + `--out`/`--force`/`--no-snapshots`), 6 (`--set`/`--pointer` on `sheet`), and 7 (`L214` + `L215` listed); plus spec 0.1.8 (animated gradients, shortest-path rotation in crossfades, smoothed number inputs, held sheets) and 0.2.0-preview (text nodes with `${…}` templates).
- **Addressed in authoring docs (this pass)**:
  - `skills/wisp/SKILL.md`: fixed §2 items 2, 3, 4, 8 and §3 item 1 (accurate pre-0.1.8 `--states` omission & `--clip` 1-frame abort behavior, `onDone` banner workaround, `--out`/`--force`/`SNAPSHOT_EXISTS`, `InputDef.note`); added §8 covering 0.1.8 and 0.2 preview recipes gated on `wisp schema`.
  - `docs/FORMAT.md`: added `InputDef.note` (live), `InputDef.smooth` (0.1.8, gated on `wisp schema`), `L214` (live), `L215` (0.2 preview), and `E137`/`E180`/`E181`.
  - `docs/AUTHORING.md`, `docs/COOKBOOK.md`, `AGENTS.md`: aligned `sheet` (`--states`/`--clip`/`--set`/`--pointer`) and `sim` (`--out`/`--force`/`SNAPSHOT_EXISTS`) guidance with the live CLI.
- **Still open in live engine/CLI (`schemaVersion 0.1.7`)**: 6 runtime/CLI items currently being implemented — (1) animated gradients (`fill.stops.*`), (2) shortest-path crossfade rotation, (3) `InputDef.smooth`, (4) `sheet` holding each state & removing the false-alarm `onDone` banner, (5) `sim --no-snapshots` flag (`USAGE: unknown flag` today), and (6) 0.2 text nodes (`TextNode`, `wisp font embed`, `L215`).

---

## Round 3 — Dogfooding Spec 0.1.8 + 0.2 Text Preview (`weather-v1.wisp.json` → `weather.wisp.json` v2)

### Metrics (v1 → v2)

| Metric | `weather-v1.wisp.json` | `weather.wisp.json` (v2) | Notes |
|---|---:|---:|---|
| Nodes | 104 | **96** (−8) | Replaced 6 sky rects + `celestialSpin` + 4 thermometer shapes + 4 wrapper/bar shapes with 1 `skyGrad` + 8 `text` nodes |
| Clips | 12 | **12** (0) | Same layer/clip structure; removed sky opacity tracks, added gradient stop & label tracks |
| Inputs | 6 | **5** (−1) | Deleted `celestialTurns` workaround; `temp` gained `"smooth": 0.26` |
| Bindings | 18 | **17** (−1) | Deleted `celestialSpin.rotation`, 2 `tempStemFill` bindings, and 5 redundant per-binding springs; added 2 `tempReadout` pop bindings |
| File size (pretty) | 76.3 KB | **94.9 KB** (+18.6 KB) | Includes 7.8 KB base64 embedded Lato subset (`wisp font embed` also expanded compact JSON objects to multi-line 2-space indent) |
| File size (compact) | 33.6 KB | **40.0 KB** (32.2 KB excl. font) | Actual document logic shrank by ~1.4 KB even after adding 8 text nodes + pop animation |

### Feature-by-Feature Evaluation

1. **Animated gradients (`SPEC.md` §3.4)** — **Worked great.**
   - Replaced all 6 cross-faded sky rectangles with a single `skyGrad` rect animating `skyGrad.fill.stops.0/1/2.color` across the 5 `weather` states AND `dayNight`'s `night` override state. Zero validation/lint issues, smooth crossfades everywhere.
   - Minor limitation: because `dayNight` overrides all 3 stops with one midnight palette, `night` storm vs `night` clear share the same sky gradient stops unless you add a separate tint or condition×night states.

2. **Smoothed number inputs (`InputDef.smooth`, `SPEC.md` §5)** — **Worked great.**
   - Setting `"smooth": 0.26` on `temp` let me delete 5 per-binding springs (`tempArcFill`, `tempArcGlow`, `tempTipOrbit`, `tempBarFill` width/cx) and brought the arc fill, orbiting bead, heat bar, 4-stop color `blend` state, AND `${temp:0}°` text readout into 100% mathematical lockstep (visually confirmed in `out/sheet-snow.png`: frame 1 is amber `22°` at 64%, gliding smoothly to icy blue `-6°` at 8% by frame 2).
   - **Doc confusion fixed**: `SKILL.md` §3.7 previously said `"clamp: [lo, hi] bounds the result"`, which caused `tempReadout.y` (`output: "lag"`, `gain: 0.25`, `clamp: [-4, 4]`) to clamp `temp` to `[-4, 4]` *before* the spring instead of clamping the post-spring lag output. Fixed `SKILL.md` §3.7 to state `clamp` bounds pre-spring `g`.

3. **Shortest-path rotation in crossfades (`SPEC.md` §5.2)** — **Worked great.**
   - Deleted the `celestialTurns` input, `celestialSpin` group, and `celestialSpin.rotation` spring binding. A plain `0 → -12 → 364 → 360` one-shot clip on `celestialReact.rotation` returned to `idle` (`0°`) across a `0.16 s` crossfade with zero unwinding and zero `L210` pops across repeated clicks (day sun + night moon).
   - Note: keyframes *inside* the clip remain numeric, so the 376° spin still needs `0.96 s` duration to stay under `L210`'s 14°/frame inside the clip.

4. **Text nodes + `wisp font embed --from-doc` (`SPEC.md` §18)** — **Worked on the first try.**
   - `./bin/wisp.mjs font embed ... --name ui --file test/fixtures/fonts/WispTestSans-Regular.ttf --from-doc` automatically detected `${temp:0}°` and kept digits `0–9`, `-`, `.`, `°` plus all static label glyphs in just **5,988 bytes** (zero `L215` warnings, super crisp outlines in `22°`, `-8°`, `Clear`, `Partly Cloudy`, `Thunderstorm`, `Snow`, `Day`, `Night`).
   - **What is still missing**:
     - `TextNode.text` is static (cannot be keyframed or select strings in `${expr}`), so the 5-state condition label and Day/Night label required 7 separate `text` nodes crossfaded by `opacity`.
     - `wisp font embed` reformats the whole document with verbose 2-space pretty-printing, and `wisp font --help` prints the root help instead of subcommand help.

5. **Held-state sheets (`sheet --states` / `--layer`) & `sim --no-snapshots`** — **Huge improvement, with 2 CLI bugs filed.**
   - `wisp sheet --states` now renders all 12 states across all 5 layers in one clean image (`48 frames, 4×12`, zero `--set` tricks, zero false-alarm `onDone` banners!), and `wisp sheet --layer` holds every state too. `wisp sim --no-snapshots` works as expected.
   - **CLI bug #1 (filed)**: `wisp sheet --clip weatherStorm` still does NOT hold the clip's owning state — it exited at `t=0.02` via `"condition < 0.5"` and wrote only 1 frame unless `--set condition=3` was passed.
   - **CLI bug #2 (filed)**: `wisp sim` now defaults `--out` to `out/` beside the script, so copying `"snapshot": "out/cry.png"` from `SPEC.md` §10 / `SKILL.md` §5 silently writes to `out/out/cry.png` (leaving stale files in `out/`). Fixed the example and warning in `SKILL.md` §5, `AUTHORING.md`, `COOKBOOK.md`, and `AGENTS.md`, and filed the bug in the project's bug list.
