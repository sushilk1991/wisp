# Authoring a Wisp animation — Wisp format 0.1 · spec revision 0.1.9 · 0.2.0-preview

This is the long-form workflow. The single file an agent should load first is
[`skills/wisp/SKILL.md`](../skills/wisp/SKILL.md); this document explains *why* the recipes look the
way they do, and how to design a rig, a layer stack and a state machine that survive being edited.

The loop, once more, because it is the whole method:

```
write → validate → lint → sim --script → sheet/render → look → fix
```

## 1. Start from artwork, not from JSON

### 1.1 If you have an SVG

```
pnpm wisp import-svg mascot.svg -o mascot.wisp.json
```

The importer maps `id` → node id, `data-pivot="x,y"` → `origin`, `display="none"` → `visible: false`,
and converts gradients and basic shapes. Then, by hand:

1. **Name things for the future, not the file.** `head`, `eyeL`, `pupilL`, `mouth`, `armL`, `hairTuft`
   beat `Layer_4_copy`. Every id appears in clips, bindings, listeners and error messages, so a bad id
   is a permanent tax. (`E111` rejects ids that are not `[A-Za-z_][A-Za-z0-9_]*`.)
2. **Group by pivot.** Anything that rotates needs to be its own `group` with `origin` **at the joint**.
   A limb that rotates around its own centre looks detached at every angle.
3. **Put pivots at the joint, not at the shape's centre.** Shoulder for an arm, hip for a leg, neck for
   the head, the lid's outer edge for an eyelid, the eye's centre for a pupil.
4. **Overlap at joints.** Author a small circle at each shoulder/hip/neck, drawn *over* the limb, so
   rotation never opens a gap between the limb and the torso. This is cheaper than any skinning and it
   is what 2D cut-out rigs have always done.
5. **Draw order is document order.** Background first, then torso, then limbs, then head, then face
   features, then overlays (lids, highlights). A heart emitter that should appear *in front* goes last.
6. **Clip what can escape.** A pupil must never leave the sclera: give the pupil group
   `"clip": "eyeWhiteL"` and the eye white a stable id. The clip shape is still drawn where it appears
   in the tree, so nothing disappears. Same for a mouth that opens wider than the face allows.
7. **Keep morph-compatible path pairs.** If two states morph `mouth.d`, both paths must normalise to
   the same segment sequence (`M L L C Z` vs `M L L C Z`), or `E130`/`E135` fires. Two safe options:
   author every mouth shape as the *same* four-point path with different point positions, or animate a
   group's `scaleY`/`y` instead of the path at all. When in doubt, scale and translate a fixed path.
8. **Rest frame first.** Lay the art out so the untouched document already looks like a finished
   illustration. Everything the clips do is an offset from that: this is what makes "returns to rest by
   itself" work, and it is what the first contact sheet frame shows you.

### 1.2 If you have no SVG

Build with `group`s of `ellipse`/`rect`/`path`. Circles and rounded rects read as cute far more
reliably than custom paths, and they animate (scale, radius, centre) without structural morphs. A
usable baby: one big head ellipse, two eye whites, two pupils, two lid rects, a mouth path, torso
ellipse, four tube limbs, hair tuft.

## 2. Plan the layer stack before the clips

Layers are *composition channels*, not states. Order them from base to detail:

| Layer | Mode | What it holds | Why |
|---|---|---|---|
| `base` | override | breathing, blinking, idle life | always on; nothing should ever zero it |
| `mood` | override | one-shot moods (`cry`, `love`, `no`, `flail`) | a mood *overrides* the base pose and hands back when it ends |
| `sway` | add | slow offsets, oscillators | adds on top of whatever the base/mood produced, without knowing what that was |
| bindings | — | pointer-driven motion + springs | live after all layers, so they never get overwritten |

Rules of thumb:

- **A state should name the properties it changes and nothing else.** `{ "pose": "slump" }` holding two
  keys beats a clip that zeroes ten properties; the untouched eight return by themselves.
- **`add` layers cannot drive `visible`, colors or `d`** (`E146`). Use `override` layers for discrete
  changes and `add` only for numeric offsets.
- **One concern per layer.** If `mood` also breathes, leaving `cry` will fight `base`. Layers that
  fight produce pops you cannot see in JSON, only on the sheet.
- **Bindings are not a layer**: they run last, every step, and they accumulate. Two bindings on one
  property is legal and sequential, but three is a smell.
- **A rest state is a normal design, not a missing one.** A layer whose `initial` state drives
  nothing (blink layer `open: {}`, arms layer `down: {}`) is how you let other layers supply the
  motion. `L211` is document-level in spec 0.1.6 — it reports only when *no* layer's initial state
  plays a looping clip or oscillator and the document has no bindings. Do not add filler motion to
  a rest layer to silence an older per-layer reading of `L211`: a constant pose there will
  override the base layer's idle life (e.g. killing breathing arm-sway).

## 3. Plan the states

For each layer write down: the states, what each drives, how it is entered, how it leaves. Then check:

- every state is reachable from `initial` (`L204`);
- every state that is not `initial` has a way out (`L204`) — either a `when`, an `after`, or `onDone`
  on a `once` clip (`E147` if the clip is not `once`);
- no two states have conditions that can hold at the same time in both directions (`L213`, and a
  `wisp:transition-loop` event at run time);
- moods that should end by themselves use `"loop": "once"` + `onDone`, not a timer you have to fire;
- a trigger is consumed by at most one transition per layer, in one step. If two layers both watch it,
  both fire — that is usually what you want; if one layer watches it twice, only the first match wins.
- conditions on one transition combine with **AND**: `{after: 1.8, when: "password"}` means "after
  1.8 s *and* while `password` holds" — this is how you write "peeks only while still covering" or
  guard a blink with `{after: [2.5, 5.5], when: "!password"}` so it cannot fire under covered eyes.

Timings come from the craft sheet (idle 1.6–2.4 s, blink 0.18–0.25 s every 2.5–5.5 s, saccades
0.08–0.12 s, head lag 0.08–0.16 s, shake 0.6–0.85 s, arms 1.5–3 Hz, legs 1–2 Hz). Use those numbers
directly in `duration`, `after` and keyframe times — they are the difference between "alive" and
"obviously generated". One qualification: the blink timing assumes you also handle its transition
`duration` and the continuity limits (§4) — a scale-blink authored at craft speed will trip `L210`
unless the sim script declares it (recipe §4.2 in the skill guide shows both parts).

## 4. Choosing springs and easings

Two different tools for two different jobs:

- **Springs (bindings)** for anything driven by the pointer or by a live expression. `{smooth: T}` is a
  critically damped follow: `T` is roughly "how long it takes to get 63% of the way there". Practical
  values: pupils 0.05–0.08, head 0.12–0.18, torso 0.25–0.35, floppy extras 0.2–0.3 with
  `{stiffness: 180, damping: 9}` for a little overshoot.
- **Easings (keyframes)** for authored moves. `inOutSine` for anything organic and ongoing; `inQuad`
  for something gathering speed into an impact; `outQuad`/`outCubic` for settling; `outBack` for
  overshoot; a bezier like `[0.22, 1, 0.36, 1]` for a crisp snappy turnaround; `hold` for a stepped
  value you want to keep until the next key.

Do not put a spring and a keyframed move on the same property from two places: a binding adds on top
of the layer output, so a clip that also animates that property will fight the spring and the result
vibrates. Animate the clip, or bind it — not both.

`L206` flags pointer-driven bindings without a spring (mechanical motion) and `L212` flags a binding
that reads `wx`/`wy`/`lookX` of a node it also moves without a spring (a one-step feedback loop that
will jitter).

**Budget motion against the continuity limits (`L210`, spec §11).** At 60 fps a frame may change a
property by at most: rotation 14°, position 16 px, scale 0.25, opacity 0.4. Two places where this
bites authors who did everything else right:

- **Springs over long distances.** A `{smooth: T}` follow's peak speed scales with
  `distance / T`, not with the body part. The "pupils 0.05–0.08" values above are safe because a
  pupil only ever travels ~20 px; the same `T: 0.08` on a caret bar that can jump 288 px peaked at
  ~47 px/frame in sim (limit 16) and needed `T ≈ 0.28`. Rule of thumb for a binding whose target
  can jump the full distance `D` px: start with `T ≳ D/1000` seconds and confirm with
  `--check-continuity` on a script that makes the full jump.
- **Eased keyframes and crossfades.** Peak per-frame slope ≈ `(range / seconds / 60) × peak factor`,
  where the peak factor is ~1.6 for `inOutSine`, 2 for `inQuad`/`outQuad`, and 4+ for `outBack`
  (it front-loads). A 193° arm swing in 0.38 s with `outBack` peaked at 37°/frame; 0.55 s with
  `inOutSine` peaks at ~9°. For big rotations, pick the duration from the limit, then the ease.

**Short clips need short crossfades.** The default transition `duration` is 0.2 s, which is most of
a 0.22 s blink clip: left at the default, the crossfade blends the blink toward its own end state
and the eyes only about half-close in real playback — while `sheet --states` *forces* the state and
shows a full blink, so the sheet looks right and the sim/render does not. For one-shots under ~0.5 s
set `duration` explicitly (0.05–0.08 for a blink), and verify short clips in a `sim` or `render`,
not on the `--states` row alone. Deliberately fast authored motion that is still above the `L210`
limits belongs in the sim script as a declared exemption —
`"continuity": {"ignore": ["lidUp.scaleY"], "reason": "blinks close in 4 frames"}` (spec §10) —
the exemption is printed in the output, so it stays honest.

### 4.1 Follow-through (`output: "lag"`, `gain`)

Secondary motion is not "the same motion, slower" — it is the *trailing* part of a spring. Bind the part
to a spring whose target is the thing it hangs from, then output the difference:

```json
{ "target": "hair.rotation", "expr": "prop(\"head.rotation\")",
  "spring": { "stiffness": 90, "damping": 7 }, "output": "lag", "gain": 1.2, "mode": "add" }
```

`s − g` is 0 when the spring is caught up, opposes the motion while it trails, and with `damping` below
`2·sqrt(stiffness·mass)` it overshoots and rings out. That single binding gives hair, ears, cheeks, hands
and feet their weighty jiggle. Vary `stiffness` per part to get the 0.08–0.17 s cascade (head → hair/ears
→ hands/feet); `gain` scales how far each part throws, so a light tuft gets 1.2 and a heavy hand 0.6.

`prop("head.rotation")` is what makes this composable: the hair follows the head's *final* value for this
step, including whatever a mood clip and an earlier binding did to it. In `when` conditions it is the
previous step's value, which is what you want for "has the head turned far enough yet".

## 5. Debugging

```
pnpm wisp inspect doc.wisp.json --t 1.2 --pointer 300,140 --state mood=cry
```

Prints the node tree with world bounds, inputs, layers/states/transitions, clips and bindings at that
instant. Use it to answer:

- *which state am I actually in?* (a transition's `from` may not be the current state)
- *where is this node, really?* (world bounds vs what you expected — catches a wrong `origin`)
- *what is driving this property?* (a clip track, an `osc`, or a binding)

```
pnpm wisp describe doc.wisp.json
```

Prints a plain-language description plus a Mermaid state diagram per layer. Paste the diagram into
your reasoning: it shows unreachable states and dead ends faster than reading JSON.

```
pnpm wisp sim doc.wisp.json --script doc.sim.json
```

Prints a trace (`statechange`, `event`, `input` with timestamps) and then `SIM FAILED` with the exact
expectation that failed. The trace is the ground truth for "did the transition I think happened
actually happen, and when".

Common debugging patterns:

| Question | How to answer it |
|---|---|
| Did the trigger arrive? | `fire` in a sim step, then look for the `statechange` line |
| Why did it snap? | two states both drive the property; add `--check-continuity` |
| Why is nothing moving? | `inspect` bounds at `--t 0` vs `--t 1`: if the bounds are identical, nothing is driven |
| Why does it vibrate? | `L212`/`L206`: a spring fighting a clip, or reading `wx` of itself |
| Is my clip even playing? | `sheet --clip <name>` fails with `E140` if no state uses that clip |
| Need to inspect multi-layer input combinations on a sheet | `--states`, `--layer`, and `--clip` all hold the target state automatically; pass `--set name=value` / `--pointer x,y` to combine with inputs or other layers |
| `SNAPSHOT_EXISTS` when re-running `sim` | `sim` writes `snapshot` files inside `--out dir` (default `out/` beside the script; prefer bare filenames like `"cry.png"`) and refuses to overwrite without `--force`. Pass `--no-snapshots` for repeatable assertion runs or `--force` to regenerate |
| Blink is full on the sheet, half in playback | the default 0.2 s crossfade spans the sub-0.3 s clip (§4); shorten the transition `duration` and check with `sim`/`render` |
| `L210` on a spring that "used the cookbook value" | peak speed scales with distance/`T` (§4); lengthen `smooth` for long-travel bindings |

## 6. Performance notes

- A document is small if it is **specific**: every clip should key the properties it means to move.
  Keying 40 properties per state costs validation time and makes every transition a crossfade of 40
  morphs.
- Particles are the only unbounded cost: `rate · max_life` should stay under `max` (`L208`), and `max`
  above ~120 is rarely worth it. Emit at 3–20/s for tears/hearts.
- Springs are cheap but `smooth: 0.02` at 60 fps is numerically stiff; keep `smooth ≥ 0.04`.
- Deep hierarchies cost a matrix multiply per node per frame; flatten static decorations (a fixed
  background, a title card) into as few nodes as possible.
- Clips and oscillators do not cost more when longer — duration is free, so prefer fewer, longer,
  well-eased clips over many short ones.
- Bindings run every step. A binding that only matters in one mood still costs its expression every
  frame; that is fine for a handful and wasteful for dozens.

## 7. Delivering

- Keep `description` current: it is what the next agent (or the browser page) reads to know which
  inputs to wire and what the pointer does.
- Ship a sim script next to the document (`*.sim.json`) with at least two `expect` steps; it is the
  only executable statement of intent the document has.
- If the animation is embedded by the browser player, `pointer: "window"` is the default — the pointer
  follows the cursor anywhere on the page, not just over the canvas. In that mode lean on
  `pointer.present` ("someone is there", true until leave) for absence logic, not `pointer.inside`
  (present **and** within the artboard rectangle — false over page buttons while the user is still
  around). For "cry when the user leaves", latch visited-ness in a small presence layer and fire
  the mood from its `gone` state (recipe §4.13 in `skills/wisp/SKILL.md`); a touch lifting off is a
  `pointerup`, never a leave, so it cannot trigger it.
- The host-contract tools are shipped: `pnpm wisp schema [--search text]` answers key/type/default/
  animatable questions live (prefer it over guessing; `docs/FORMAT.md` is the same reference on
  paper), `pnpm wisp typegen <file> -o <file>.d.ts` generates TypeScript declarations for a
  document's inputs, triggers, layers and states, `pnpm wisp diff <a> <b>` compares two documents
  semantically, `pnpm wisp font embed <doc> --name n --file f.ttf --from-doc` subsets TrueType
  fonts for 0.2 `text` nodes (`pnpm wisp text` bakes static glyph paths), `pnpm wisp export <file>
  --html out.html` writes a self-contained page, and `pnpm wisp record <file> --script <s.json> -o
  out.mp4` renders a sim script to video. `pnpm wisp --help` is the current command list.
