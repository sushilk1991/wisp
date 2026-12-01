# Cookbook — 16 small documents, each one idea · Wisp format 0.1 · spec revision 0.3.0

Every file in [`examples/cookbook/`](../examples/cookbook/) is a complete, valid Wisp format 0.1 document with a
matching sim script. Copy one and grow it; run its script to see the behaviour before you change it.

```
cd wisp
./bin/wisp.mjs check examples/cookbook/<name>.wisp.json --sheet out/<name>.png
```

`check` validates, lints, runs `<name>.sim.json` with the continuity check and writes the states
sheet; run `sim`, `sheet --clip` or `render` on their own for a closer look.

| Document | The idea it teaches | Drive it with | Look for on the sheet |
|---|---|---|---|
| `pulse-button` | hover is a state, press is a one-shot clip; listener `pointerenter`/`pointerleave`/`click` | the pointer | the glow at 0.42 opacity on hover, a squash to 0.93 scale on press, then back |
| `toggle-lamp` | a bool input + two poses: color and opacity change together over 0.3 s | click, or `set on=true` | the bulb switching from grey `#3a3f4a` to `#ffd76a`, and the glow fading in |
| `loader` | oscillators only — no clip, no loop seam: a `saw` turns a rotation, phase-offset sines pulse the dots | nothing | dots peaking out of phase, ring rotating at a constant rate |
| `eyes-follow` | `lookX`/`lookY` + `clip` on the eye + a fast critically damped spring | pointer anywhere | pupils inside the whites at every pointer position, never touching the edge |
| `ghost-wave` | a one-shot gesture on an `add`-free second layer, `onDone` returning to idle, squash and stretch with volume preserved | click | arm rotating up `−26°` then back, body widening to 1.12 while flattening to 0.88 |
| `heart-burst` | an emitter whose `rate` is animated by a `once` clip; particles outlive the clip | click | hearts spawning from the box, drifting up, fading over 1.2–1.8 s |
| `tab-bar` | three states selected by a number input with `"*"` transitions and `outBack` | click a tab or `set tab=0|1|2` | the indicator sliding 108 px in 0.28 s with a slight overshoot |
| `progress-ring` | four bindings on a number input — a rotating knob, a `stroke.trimEnd` arc, a widening bar, an opacity — each with its own spring | `set p=0..1` | knob at 90° for `p=0.25`, 270° for `p=0.75`, blue arc trailing to the knob and the readout bar growing with it |
| `sleepy-cat` | `pointer.idle` as a condition, a trigger from a `pointermove` listener, sleeping vs waking clips | move the pointer, then hold still | eyes closing into arcs after 2 s of stillness, head lifting on wake |
| `check-draw` | `stroke.trimEnd` draw-on confirmation badge (`once` clip + `outBack` pop) | click, or fire `done` / `reset` | ring and checkmark drawing on cleanly, then popping into place |
| `spinner` | looping `stroke.trimOffset` (`0 → 1`) with a gently breathing arc span | nothing | arc chasing around the circle seamlessly with no seam at 12 o'clock |
| `progress-ring-trim` | `stroke.trimEnd` bound to a `0..1` `progress` input through a smooth spring | `set progress=0..1` | arc sweeping clockwise from 12 o'clock smoothly as `progress` changes |
| `text-stagger` | static glyph paths baked by `wisp text`, staggered per-glyph `outBack` pops | fire `go` | letters of `"hello!"` popping up from their baseline one after another |
| `counter` | 0.2 preview `text` node with embedded subsetted font (`wisp font embed`) and `${value:0}` template | click, or fire `increment` / `set value=n` | live counter text incrementing and popping on each step |
| `arm-reach` | bones (0.3.0): a limb is one stroked line bent by two bones; an `ik` constraint puts the hand on the pointer through a spring, `mix("reach", "out")` fades it in and out with a layer, and the target is kept off the shoulder | the pointer | the hand on the pointer when it is in reach, a straight arm pointing at it when it is not, a round elbow at every angle; add `--bones` to see the skeleton and the target |
| `tail-wag` | bones (0.3.0): a tapered shape on a run of six bones (`"type": "bones"`); `wave` sways it, `follow` makes it trail the body, `falloff` of one bone length makes it curve | `set turn=-1..1` | the tail curving, never showing joints, and whipping behind the body when `turn` changes |

## What each one demonstrates technically

### `pulse-button` — hover/press with listeners and a one-shot

Two poses (`rest`, `hover`) plus a `once` clip for the press. The machine has four transitions: idle↔hover
on the `over` input (set by `pointerenter`/`pointerleave`), and either state → `press` on the `tap`
trigger, with `press → idle` on `onDone`. `outBack` on the hover entrance is what gives the lift.

### `toggle-lamp` — bool input, poses, and no reset keys

`off` and `on` states hold poses that name only what changes (`bulb.fill`, `glow.opacity`, `shade.fill`).
Everything else is left alone and returns by itself, so there is no "reset" key anywhere.

### `loader` — oscillators, no clips

The ring's rotation is `osc` with `wave: "saw"`, `amp: 180`, `bias: 180`: a 0..360 ramp each cycle, which
reads as continuous rotation (360° and 0° are the same pose, so the wrap is invisible). The three dots
each pulse with the same `freq` and `phase` 0, 0.33, 0.66. An oscillator is *added* to the value the
layer already has, so the dots' `bias` stays 0 and the rest scale (1) is the base.

### `eyes-follow` — gaze with a radial clamp

`lookX("pupilL", 9, 260)` and `lookY("pupilL", 9, 260)` are the x and y of **one** vector, so the pupil
stays inside a 9 px circle in every direction (a diagonal pointer cannot push it to 12.7 px). The pupil
groups carry `"clip": "eyeWhiteL"` so even an extreme value cannot leave the sclera. `smooth: 0.06` is a
saccade; the head's `0.18` is the lag that makes the eyes lead. To look at something that is not the
pointer — a text caret, another node — use `aimX("pupilL", tx, ty, 9, 260)`/`aimY(…)` with the same
springs and clip (`lookX` is exactly `aimX` at `pointer.x, pointer.y`); the form-companion recipe
(skill guide §3.15, in full in `AUTHORING.md` §9) switches between the two on a `typing` input.

### `ghost-wave` — gesture layer + squash preserving volume

The gesture lives on its own layer so it never fights the float loop: `none` holds a still pose,
`wave` plays a `once` clip and returns via `onDone`. Volume is preserved by construction (`scaleY 0.88`
with `scaleX 1.12`, then `1.08 / 0.95`), and the arm's `origin` is at the shoulder.

### `heart-burst` — an emitter driven by a clip

`hearts.rate` is the only animatable emitter property: the `burst` clip ramps it 0 → 8 → 0 over 0.9 s, so
hearts spawn during the burst and keep living afterwards (their own lifetime is 1.2–1.8 s). `angle`
250–290 degrees points them up-and-out (`90` is straight down in Wisp), and negative gravity makes them
accelerate upward. For confetti in several colors, one emitter now suffices: add
`"colors": ["#ff5f8f", "#ffc93c", "#5ec8b8"]` and each particle takes a seeded pick at spawn as its
fill (skill guide §3.10).

### `tab-bar` — three states, one input

Three `"*"` transitions, one per value of `tab`, each guarded by `tab == n`. The `"*"` form means the
indicator slides from whichever tab was active, without writing 6 transitions. `outBack` gives the
overshoot; the poses only name `indicator.x` and the three icon colors.

### `progress-ring` — bindings from an input

Four bindings read one number input: `knobG.rotation = 360 * p` (a group whose `origin` is the ring's
centre, so the knob orbits it), `glow.stroke.trimEnd = p` (the arc grows clockwise from 3 o'clock to
meet the knob), `readout.width = 8 + 52 * p` and `readout.opacity = 0.4 + 0.6 * p`. Each gets its own
`{ "smooth": 0.14 }` spring — a host sets `p` in steps (`0` → `0.75`), and an unsprung binding would
teleport; a spring per binding keeps the parts in step while letting you tune one of them later.
Bindings on different nodes do not interact at all; bindings on the *same* node compose in document
order, which is what the readout's two bindings do.

### `sleepy-cat` — idle detection and waking

`when: "pointer.idle > 2"` puts the cat to sleep; a `pointermove` listener fires the `wake` trigger, and
`from: "*"` sends any state to `waking`, whose `onDone` returns to `awake`. The sleeping clip's tail sway
is an oscillator, so the loop has no seam.

### `check-draw`, `spinner`, and `progress-ring-trim` — stroke trim (`SPEC.md` §3.3)

`check-draw` animates `stroke.trimEnd` from `0` to `1` in a `once` clip when clicked or when `done`
fires (`reset` returns to `idle`). `spinner` loops `stroke.trimOffset` linearly `0 → 1` over a fixed
short arc so it wraps seamlessly around the circle. `progress-ring-trim` binds `stroke.trimEnd` to the
`progress` (`0..1`) input through a smooth spring.

### `text-stagger` — baked glyph paths (`wisp text`)

`wisp text` converts a string and TrueType font into per-glyph `path` nodes whose `origin` sits on the
baseline, so each letter can scale with a staggered `outBack` pop when `go` fires — pure Wisp 0.1 vector
paths with zero runtime font dependency.

### `counter` — live `text` node with embedded font (`SPEC.md` §18, 0.2 preview)

Embeds a subsetted TrueType font under root `fonts` (via `wisp font embed … --from-doc`) and renders
`${value:0}` dynamically in a `type: "text"` node. Clicking or firing `increment` updates `value` and
triggers a short pop state.

## Writing your own from these

1. Copy the closest document and rename its nodes to your parts.
2. Keep `description` honest about how to drive it.
3. Add two `expect` steps to the sim script: one for a state, one for a driven value. If you cannot
   think of a value to assert, the animation is not doing anything you can verify — add motion or a
   binding until it is. Remember asserted values are final output (bindings included), and prefer
   a `drawn: ["nodeId"]` expectation when the point is that something is *visible* — a state-only
   test passes while the face is missing.
4. Run `--check-continuity` before you call it done; it catches the pops a sheet cannot show.
   `L210` reports a **pop**: a burst of one, two or three consecutive frames, each changing a
   property by more than its limit (rotation > 14°, position > 16 px, scale > 0.25, opacity > 0.4 at
   60 fps), whose smallest change is more than 2.5× the larger of the changes just before and just
   after the burst. Fast but *smooth* motion is fine — 108 px of tab indicator in 0.28 s and a
   four-frame blink both pass — so do not slow a good move down to satisfy it. What does fail is a
   value that steps, even smeared over two or three frames: a `hold` key, a `duration: 0` transition
   between different visible poses, an unsprung `set` binding on an input the host changes in steps. A deliberate jump declares a
   `continuity` exemption with a `reason` in the script; the exemption is printed.
5. Sheet every state: `wisp sheet --states`, `--layer`, and `--clip` hold each state automatically
   (disabling that layer's transitions for the row). On a large document the default scale shrinks the
   grid to fit; sheet one layer at a time with the inputs it depends on (`--layer … --set …`) to
   actually see it. Use `--set` / `--pointer` to inspect
   multi-layer input combinations, and prefer bare filenames in sim `snapshot` steps (written inside
   `--out dir`, default `out/` beside the script; pass `--force` to overwrite or `--no-snapshots`
   to skip writes).

## Beyond the cookbook: complete proofs

These 16 teach one idea each; a production widget composes several at once.
[`examples/proof/login-buddy/`](../examples/proof/login-buddy/) ("Pip") is a complete login-form
companion — pointer gaze, caret following with `aimX/aimY`, password eye-cover with a peek,
success hop with multi-color confetti, error shake, click wiggle — and
[`examples/proof/weather/`](../examples/proof/weather/) is a live weather card combining animated
gradients, smoothed number inputs, shortest-path 360° spin crossfades, and `0.2` embedded-font
`${temp:0}°` text readouts. `AUTHORING.md` §9 distils Pip into a copyable skeleton; start
from the proofs when composing many layers, and from these 16 when you want one behaviour.
