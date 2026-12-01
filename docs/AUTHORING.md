# Authoring a Wisp animation — Wisp format 0.1 · spec revision 0.3.0

This is the long-form workflow. The single file an agent should load first is
[`skills/wisp/SKILL.md`](../skills/wisp/SKILL.md); this document explains *why* the recipes look the
way they do, and how to design a rig, a layer stack and a state machine that survive being edited.

The loop, once more, because it is the whole method:

```
write → wisp check <file> --sheet out.png → look → fix
```

`wisp check` is validate, lint, every sim script beside the document (continuity on) and a states
sheet in one call; `wisp check <file> --watch` re-runs it on every save. The single commands below
are for a closer look at one part.

## 1. Start from artwork, not from JSON

**Fastest route to something that looks finished:** `pnpm wisp new <name> --kind character|icon|scene
[--palette fresh|calm|warm|berry|night]` writes a small, working, good-looking document and its sim
script. Keep its palette roles, shading, ground shadow and timing; change the subject. The look rules
it follows (palette roles, gradient light from the upper left, artboard fill, face proportions) and
the motion table are the first sections of the skill guide. The two routes below are for when you
bring your own artwork or need a shape no starter has.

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
"obviously generated". One qualification: a sub-0.3 s clip is shorter than the default 0.2 s
transition crossfade, so set the transition's `duration` explicitly or the eyes only half-close in
playback while the `--states` sheet (which forces the state) looks perfect (§5 below). Craft-speed
*smooth* motion no longer needs a continuity exemption: `L210` reports pops, not speed (§4).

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

**`L210` reports pops, not speed (spec §11, revision 0.2.3).** A pop is a *burst* of one, two or
three consecutive frames, each changing a property by more than its limit (rotation > 14°, position >
16 px, scale > 0.25, opacity > 0.4 at 60 fps), whose smallest change is more than 2.5× the larger of
the changes on the frame just before the burst and the frame just after it (a frame outside the
script counts as no change, so a jump on the first or last frame is still a pop). Read that as "a
value that steps", and it tells you where to look:

- **A full-screen slide is legal at craft speed.** 390 px in 0.3 s peaks near 34 px/frame; every
  neighbouring frame changes by a similar amount, so the check passes. A four-frame blink (65 px in
  0.067 s) and an eased arrival (`10, 20, 40, 60, 0` px per frame) pass for the same reason, and so
  does sustained motion four or more frames long. None of them needs a `continuity` exemption any
  more, and raising `smooth` to "get under 16 px/frame" is solving a problem that no longer exists.
- **A teleport split over two or three frames is still a pop.** Changes `0, 200, 200, 0` look
  continuous to a single-frame rule, because each big frame's neighbour is equally big; a burst sees
  the zeros around the pair. The same holds for a three-frame smeared cut (`0, 130, 130, 130, 0`).
- **Springs cannot pop.** A `{smooth: T}` follow leaves rest at zero velocity and the change per
  frame is continuous, so distance alone never trips the check — even a 858 px two-screen jump. Tune
  `T` for how the motion reads (`distance / T` is its peak speed), not for the lint.
- **Things that do step**, and are worth a second look: a `hold` key followed by a jump, a
  `duration: 0` transition between states that drive different values, an unsprung `set` binding on an
  input the host changes in steps (`page` without a spring on the same property), and a `once` clip
  that restarts instead of holding its last frame. If the step is intentional — a hard cut, a snap —
  declare it in the sim script with a `reason`; the exemption is printed so it stays honest.

Peak speed still decides whether motion *reads*: peak per-frame slope ≈
`(range / seconds / 60) × peak factor`, where the peak factor is ~1.6 for `inOutSine`, 2 for
`inQuad`/`outQuad`, **3 for `outCubic`**, 4+ for `outBack` (it front-loads) and higher for
`Elastic`/`Bounce`. `outCubic` is the trap for a fast arm raise: a 134° raise at craft speed is
~21°/frame, which looks like a snap even though `L210` now lets it through.

**Short clips need short crossfades.** The default transition `duration` is 0.2 s, which is most of
a 0.22 s blink clip: left at the default, the crossfade blends the blink toward its own end state
and the eyes only about half-close in real playback — while `sheet --states` *forces* the state and
shows a full blink, so the sheet looks right and the sim/render does not. For one-shots under ~0.5 s
set `duration` explicitly (0.05–0.08 for a blink), and verify short clips in a `sim` or `render`,
not on the `--states` row alone.

**`duration: 0` is right when the destination starts hidden.** `L203` fires on a zero-duration
transition between states that drive different values, and its hint says to crossfade. That is the
wrong fix when the incoming state's frame 0 *is* the hidden pose (`opacity: 0`, `y: +26`): a crossfade
mixes from the visible underlying value (spec §5.2, `F[p] ?? U[p]`), so any positive duration drags
the incoming copy across the screen and flashes it. Keep `0` when the incoming state is an entrance
that starts off-pose or off-artboard, and leave `L203` standing as a note that the change is a step,
not a blend. Use `0.1–0.25 s` when both states are visible poses. Either way, verify with
`sim --check-continuity`: a step into a *visible* pose is a pop, an entrance from `opacity: 0` is not.

**Smooth in the binding, not in the input.** A number input with `"smooth": T` is smoothed *for every
reader*: expressions, bindings and 1D `blend` states. It is the right tool for a value nothing routes
on (a gauge driving a trim and a colour blend in lockstep). It is the wrong tool for a paging index,
because state routing reads the same smoothed value: `when: "round(page) == 1"` then flips at the
half-way point of the travel, in front of the user, and every entrance state that hides content snaps
it invisible while the incoming screen is already visible — a flash. The continuity check reports the
result as a run of `L210`s on the entrance properties, after the fact.

Keep `page` a plain step so routing happens at the click (the incoming screen is still off-artboard),
and put one spring per strip on its `x` binding:

```json
"inputs": { "page": { "type": "number", "default": 0, "min": 0, "max": 2,
                      "note": "screen index; a step, not a scroll position" } },
"bindings": [
  { "target": "bgStrip.x",   "expr": "-214 * page", "mode": "set", "spring": { "smooth": 0.46 } },
  { "target": "textStrip.x", "expr": "-351 * page", "mode": "set", "spring": { "smooth": 0.36 } },
  { "target": "artStrip.x",  "expr": "-429 * page", "mode": "set", "spring": { "smooth": 0.42 } }
]
```

That is also the only way to get a *cascade* (background slowest, artwork leading) and per-strip
travel distances: the springs sit on different bindings, so each strip is tuned rather than inherited
from one input. `--set page=1` then holds screen 1 for a sheet, and `--state` is not needed at all.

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

### 4.2 A host string that must fit a pill

When a label arrives through a string input, you do not know how long it will be at authoring time.
Give the `text` node `maxWidth` equal to the pill's inner width (`align: "center"` keeps it centred
on `at`), and embed `--range ascii` (or `--range latin1`) so every character has a glyph:

```json
"inputs": { "label": { "type": "string", "default": "Save", "maxLength": 48 } },
"nodes": [
  { "id": "pill", "type": "rect", "cx": 120, "cy": 40, "width": 160, "height": 44, "radius": 22, "fill": "#1e293b" },
  { "id": "pillText", "type": "text", "text": "${label}", "font": "ui", "size": 20, "maxWidth": 132,
    "at": [120, 47], "align": "center", "fill": "#ffffff" }
]
```

Short strings stay at `size: 20`; long strings shrink in the same step (no settling frame) so no
line's advance width exceeds `132` px. Check the fitted size in a sim or with `inspect` via the
read-only `pillText.fitSize`.

### 4.3 Limbs, reach and tails: bones

When a part has to **bend** (an elbow, a knee, a tail) rather than swing as one rigid piece, rig it
with bones (spec §22). The full guide is [`skills/wisp/RIGGING.md`](../skills/wisp/RIGGING.md)
(`wisp skill rigging`); the plan is short:

1. **A limb is its centre line with a thick round stroke**, drawn straight, with two `bone` nodes
   end to end along it and `"skin": { "bones": [...] }` on the path. An outline is the same line
   again, wider, behind it. Pose it with `rotation` on the bones.
2. **Keys or `ik`.** Keys on `<bone>.rotation` for a gesture. An `ik` entry in `constraints` when the
   end has to be somewhere: a paw on the pointer, a foot on the ground. Give it a `bend`, a `spring`
   when the target is the pointer, and a `mix` that a layer fades (`mix("reach", "out")`).
3. **A tail is a tapered filled shape on a run of bones** (`"type": "bones"`, six to eight of them,
   `falloff` about one bone length), moved by `wave` and `follow`.
4. **Look at it with `--bones`**: `wisp render … --bones` draws the skeleton and a cross on every `ik`
   target; `wisp inspect` says how far each target is and whether it is in reach.

Follow-through on something rigid (a hat, a bow) is still `output: "lag"` (§4.1). Follow-through
on something that bends is `follow`. `examples/cookbook/arm-reach` and `tail-wag` are the two
recipes; `examples/bones/` is a whole character.

## 5. Debugging

```
pnpm wisp inspect doc.wisp.json --t 1.2 --pointer 300,140 --state mood=cry
```

Prints the node tree with world bounds, inputs, layers/states/transitions, clips and bindings at that
instant. Use it to answer:

- *which state am I actually in?* (a transition's `from` may not be the current state)
- *where is this node, really?* (world bounds vs what you expected). This catches the classic silent
  layout bug: **`origin` is a pivot, not a position.** A group placed with `origin: [390, 0]` and no
  `x` sits at its authored position, exactly like one with no `origin` at all, so two "pages" land on
  top of each other and neither `validate` nor `lint` says anything (there is no
  overlapping-`text` check). Move the group with `x`/`y`
- *what is driving this property?* (a clip track, an `osc`, or a binding)

```
pnpm wisp describe doc.wisp.json
```

Prints a plain-language description plus a Mermaid state diagram per layer. Paste the diagram into
your reasoning: it shows unreachable states and dead ends faster than reading JSON. The listener list
is the host contract, so it prints each listener's **`when` guard** and **`pass: true`**: a click that
only fires on screen 2, and one that lets the listeners behind it run as well, must not look
unconditional in the printed contract (`--json` exposes the same fields under `listeners`).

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
| Need to inspect multi-layer input combinations on a sheet | `--states`, `--layer`, and `--clip` all hold the target state automatically; pass `--set name=value` / `--pointer x,y` to combine with inputs or other layers. `render`/`inspect --state layer=state` hold it the same way (they print `note: holding …`) |
| A `--states` sheet is 8000 px tall and shows nothing | every layer × every state of a phone artboard is huge; the default scale shrinks it to fit and the error/notes say what fits. Sheet **one layer with its inputs**: `--layer habits --set page=1`, and `--scale`/`--cols` to taste |
| `SNAPSHOT_EXISTS` when re-running `sim` | `sim` writes `snapshot` files inside `--out dir` (default `out/` beside the script; prefer bare filenames like `"cry.png"`) and refuses to overwrite without `--force`. Pass `--no-snapshots` for repeatable assertion runs or `--force` to regenerate |
| Blink is full on the sheet, half in playback | the default 0.2 s crossfade spans the sub-0.3 s clip (§4); shorten the transition `duration` and check with `sim`/`render` |
| `L210` on a value that steps | a `hold` key, a `duration: 0` transition between different values, or an unsprung `set` binding on an input the host sets in steps — springs are smooth and never pop (§4). A step smeared over two or three frames is still a pop |
| Is the animation still working while idle? | `inspect --t 2 --why-awake`: `settled` plus the reasons it is not at rest (a looping clip, a spring still settling, a pending `after`, a live particle). `sim` can assert `"settled": true` |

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
  the mood from its `gone` state (§8 below); a touch lifting off is a
  `pointerup`, never a leave, so it cannot trigger it.
- The host-contract tools are shipped: `pnpm wisp schema [--search text]` answers key/type/default/
  animatable questions live (prefer it over guessing; `docs/FORMAT.md` is the same reference on
  paper), `pnpm wisp typegen <file> -o <file>.d.ts` generates TypeScript declarations for a
  document's inputs, triggers, layers and states (0.2.1: string inputs become `string`, and
  `inst.settled` / `inst.awake()` tell a host when it may stop the frame loop — a state that loops
  forever never rests, which is right for a mascot and wrong for a button), `pnpm wisp diff <a> <b>`
  compares two documents
  semantically, `pnpm wisp font embed <doc> --name n --file f.ttf --from-doc` subsets TrueType
  fonts for 0.2 `text` nodes with a built-in subsetter — no Python, no FontTools; it reports the
  embedded size and glyph count, and `--subsetter fonttools` is opt-in for anyone who has
  `pyftsubset` (`--range ascii|latin1|digits` embeds what a host may send; `pnpm wisp text` bakes
  static glyph paths), `pnpm wisp export <file>
  --html out.html` writes a self-contained page, and `pnpm wisp record <file> --script <s.json> -o
  out.mp4` renders a sim script to video (set `WISP_ENCODE_WRAPPER` to a command prefix, such as a
  job queue's run command, to run ffmpeg through it; unset or `off` runs it directly). `pnpm wisp
  --help` is the current command list.
  Use `-o out.webm`, `-o out.mov` (ProRes 4444), or `-o frames/` (numbered PNGs) to preserve alpha. MP4 and GIF composite transparency over white. Override the artboard with `--background '#rrggbb'` or `--background transparent`.

## 8. Presence: cry when the user leaves

`pointer.present` is false both before the first pointer event and after leave, so "left" needs a
visited latch — a tiny `presence` layer that fires the mood triggers (skill guide §3.13 is the short form):

```json
{ "name": "presence", "initial": "never",
  "states": {
    "never": {},
    "here": {},
    "gone": { "onEnter": [{ "fire": "cry" }] },
    "back": { "onEnter": [{ "fire": "calm" }] }
  },
  "transitions": [
    { "from": "never", "to": "here", "when": "pointer.present", "duration": 0 },
    { "from": "here", "to": "gone", "when": "!pointer.present", "after": 4, "duration": 0 },
    { "from": "gone", "to": "back", "when": "pointer.present", "duration": 0 },
    { "from": "back", "to": "here", "when": "pointer.present && !is(\"mood\", \"cry\")", "duration": 0 }
  ] }
```

The `after: 4` forgives brief exits (the transition only fires if still away after 4 s in `here`).
Do not put `when: "!pointer.present"` directly on the mood layer — it is true at load, so the baby
would start out crying. Do not use `pointer.inside` for "away" either: with window tracking it is
false whenever the cursor is over page buttons. Touch end is not a leave, so lifting a finger
never triggers this.

## 9. Form companion (watch the caret, hide for the password, react to submit)

A creature above a login form — the complete example with sim scripts is
`examples/proof/login-buddy/` ("Pip"). Host contract (in `description`): `typing` (bool), `caret`
(number 0..1 across the field), `password` (bool), `success` / `error` (triggers). Four layers:
`base` (breathe, skill guide §3.1), `blink` (§3.2), `mood` (one-shots returning via `onDone`, §3.11) and `arms`
(poses). Map `caret` to the field's pixels once, in the expressions (here x 96…384 at y 320), and
make gaze one ternary per property — covered beats typing beats pointer:

```json
{ "target": "pupilL.x", "expr": "password ? 0 : (typing ? aimX(\"pupilL\", 96 + 288 * caret, 320, 10, 260) : lookX(\"pupilL\", 10, 280))", "mode": "add", "spring": { "smooth": 0.09 } },
{ "target": "head.rotation", "expr": "password ? 0 : (typing ? aimX(\"head\", 96 + 288 * caret, 320, 16, 320) * 0.7 : lookX(\"head\", 12, 320) * 0.7)", "mode": "add", "spring": { "smooth": 0.16 }, "clamp": [-14, 14] },
{ "target": "caretBar.cx", "expr": "96 + 288 * caret", "mode": "set", "spring": { "smooth": 0.28 } }
```

`password ? 0 : …` inside the expression lets the spring glide the gaze home when the hands come
up (a `weight` switch would cut it). `aimX` is a true vector, so the eyes converge a little under
the nose and look *down* at the field's ends: correct, do not flatten it. Covering is a pose layer
with a peek that happens only while still covered (`after` + `when` combine with AND, §3 above):

```json
"poses": { "cover": { "armL.rotation": 193, "armR.rotation": -193 },
           "peek":  { "$extends": "cover", "fingL1.x": -10, "fingL3.x": 10 } },
{ "name": "arms", "initial": "down",
  "states": { "down": {}, "covered": { "pose": "cover" }, "peek": { "pose": "peek" } },
  "transitions": [
    { "from": ["covered", "peek"], "to": "down", "when": "!password", "duration": 0.5 },
    { "from": "down", "to": "covered", "when": "password", "duration": 0.55 },
    { "from": "covered", "to": "peek", "after": 1.8, "when": "password", "duration": 0.45 } ] }
```

Choose `193` (not the equivalent `-167`) so the arm swings outside the body (keyframes inside a
clip interpolate numerically); over 0.55 s of
`inOutSine` it reads as a swing. Guard the blink with `"when": "!password"` or Pip blinks under its
hands. Verify the caret takeover in a sim with the pointer parked on the *opposite* side.

## 10. Small recipes from the examples

Each of these is taken from a working example in the repository and holds as written.

**A control that toggles from a click, a host trigger and a host bool** (`examples/icons/`). One layer,
four states; the animated states set the bool themselves, so all three ways in agree:

```json
"inputs": { "press": { "type": "trigger" }, "saved": { "type": "bool", "default": false } },
"states": {
  "off": {}, "on": { "pose": "on" },
  "turnOn":  { "clip": "turnOn",  "onEnter": [ { "set": { "saved": true } },  { "emit": "change", "data": true } ] },
  "turnOff": { "clip": "turnOff", "onEnter": [ { "set": { "saved": false } }, { "emit": "change", "data": false } ] } },
"transitions": [
  { "from": "off", "to": "turnOn",  "when": "press || saved",  "duration": 0.05 },
  { "from": "on",  "to": "turnOff", "when": "press || !saved", "duration": 0.05 },
  { "from": "turnOn",  "to": "turnOff", "when": "(press || !saved) && state.time > 0", "duration": 0.08 },
  { "from": "turnOff", "to": "turnOn",  "when": "(press || saved) && state.time > 0",  "duration": 0.08 },
  { "from": "turnOn",  "to": "on",  "onDone": true, "duration": 0.08 },
  { "from": "turnOff", "to": "off", "onDone": true, "duration": 0.08 } ]
```

The `state.time > 0` guard is needed because an `onEnter` `set` is only visible from the next step:
without it the state would read the old `saved` on its first step and leave at once. `emit` data is
literal JSON (`true`, `"cry"`), never an expression.

**A rotary knob** (`examples/synth/`). Store the pointer's angle at the last move and add the *wrapped*
difference, so crossing the top never jumps:

```json
{ "on": "pointermove", "when": "turning && pointer.down", "do": [ { "set": {
    "knobRaw": "clamp(knobRaw + ((deg(atan2(pointer.x - 532, 150 - pointer.y)) - pa + 540) % 360 - 180) / 270, 0, 1)",
    "pa": "deg(atan2(pointer.x - 532, 150 - pointer.y))" } } ] }
```

`532, 150` is the knob's centre and `270` the degrees of travel for the whole 0..1 range. Both keys of
one `set` read the values from before the action, so `knobRaw` uses the previous `pa`. Set `pa` on
`pointerdown` as well, and stop on `pointerup` **and** `pointerleave`: an artboard-wide `pointermove`
or `pointerup` listener does not fire while the pointer is outside the artboard, and a leave keeps
`pointer.down` true. Keep a detent (the stepped value states route on) in its own unsmoothed input;
`smooth` belongs on the value the artwork follows.

**A raw input in the parent, a smoothed one in the component** (`examples/mood/`). Drag thresholds and
routing need the value as the host set it; the rig wants it eased. Keep the public input a plain
number in the parent and map it to a component input that has `"smooth"`: both behaviours stay
declarative, and nothing routes on a smoothed value.

**A composition that must come to rest.** A component input mapped from a raw per-frame difference
keeps changing by tiny amounts after everything looks still, so `settled` never turns true. Put a
small continuous deadband on the mapped signal (`sign(d) * max(0, abs(d) - 0.02)`). For follow-through in a part that must
sleep, prefer lagged keys or a near-critically damped spring: an underdamped `output: "lag"` spring
rings on for a second or two below what the eye can see.

**Sheeting a 1D blend.** `sheet --layer` shows a blend state at one input value. Pass `--set` for the
value you want and run it once per stop (`--set mood=0`, `--set mood=0.5`, `--set mood=1`).
