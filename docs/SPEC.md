# Wisp 0.1 specification

Wisp is an agent-first interactive animation system: vector artwork, timeline clips, a layered state machine and pointer interactivity, authored as one readable JSON document and played by a small deterministic runtime. The author is expected to be an AI coding agent that cannot watch the animation, so every part of the system is built around a text loop: **write → validate → lint → simulate → render frames → look → fix**.

The type contract is `src/core/types.ts`. This document defines the semantics. If they disagree, that is a bug in both: fix them together.

> **Revision 0.3.0**: **bones** — a `bone` node carries what is inside it and bends the paths that name it in a `skin`; **constraints** place bones: `ik` reaches for a target with one or two bones, `follow` makes a run trail, `wave` sends a wave down it (§22). New codes `E200`–`E207`, `L219`–`L224`.
>
> **Revision 0.2.5** (from the showcase builders' findings): a text node's `maxWidth` shrinks text to fit a width, so a name or a title from the host never overflows (§18); a clip shape clips by its geometry whatever its own opacity or visibility (§2); `L207` does not apply to clips played only by additive layers (§11).
>
> **Revision 0.2.4** (from replaying every example through both engines): a trimmed stroke whose range is at most `1e-9` of the path draws nothing (§3.3).
>
> **Revision 0.2.3** (from the third fresh-agent proof, `examples/onboarding/FINDINGS.md`): `L210` flags abrupt jumps — bursts of up to three frames — not sustained fast motion (§11); `L209` ignores nodes that something moves into view (§11).
>
> **Revision 0.2.2**: **components** — reusable scenes with their own state machine, placed as `instance` nodes, with inputs going down and events coming up (§21).
>
> **Revision 0.2.1**: **rest detection** — `settled` tells the host when it may stop its frame loop (§19); **string inputs** for text set by the host or by actions (§20). C ABI contract revision 4.
>
> **Revision 0.1.9** (from an independent re-review of the native boundary; a defect fix after the feature freeze): `pointerCancel()` — a press that the system takes away ends without a click and without moving the pointer (§5.3, §9, §10, §16); scaled-radius arcs are exact half ellipses and the arc conversion is pinned (§3); text is always nonzero (§18).
>
> **Revision 0.2.0-preview** (from the second fresh-agent proof, `examples/proof/weather/FINDINGS.md`; both proofs asked for text): **text nodes** with embedded fonts and `${…}` templates (§18).
>
> **Revision 0.1.8** (same source): animatable gradients (§3.1, §3.4); crossfades take the shortest angular path for `rotation` (§5.2); smoothed number inputs (§5); sheets that hold each state and accept `--set`/`--pointer`, snapshot path rules (§10); `L214` listed (§11); `E137` (§12).
>
> **Revision 0.1.7** (from an independent code review of the TypeScript engine): continuous `mix()` weights through interruptions (§5.2); click needs the *immediately preceding* down (§5.3); enter/leave ordering uses the front-most hit shape (§5.3); `blend` states emit no clip events (§4); engine limits and `E170` (§17); easing overshoot never clamped (§4); full-span trim untouched (§3.3).
>
> **Revision 0.1.6** (from the fresh-agent authoring proof, `examples/proof/login-buddy/FINDINGS.md`): `aimX/aimY` look at any point (§6); emitter `colors` (§3.2); `L211` is now document-level (§11); `after` + `when` combine with AND, stated explicitly (§5.1); rotation interpolates numerically (§3.1).
>
> **Revision 0.1.5**: stroke trim (`stroke.trimStart`, `trimEnd`, `trimOffset`) and `stroke.dashOffset`, all animatable (§3.1, §3.3, §8).
>
> **Revision 0.1.4**: `pointer.present` added and `pointer.inside` pinned to the artboard rectangle (§6); when hosts call `pointerLeave` (§9, §16); listener precedence by the front-most hit shape, nearest target wins (§5.3); bindings never accumulate across steps (§7); quoted string arguments (§6); sim continuity overrides (§10).
>
> **Revision 0.1.3** (conformance ambiguities A1–A3): the firing step applies `w = 0` (§5.1); stroke-only hit area and `hitTest` results defined (§5.3).
>
> **Revision 0.1.2** (after a gap analysis of agent authoring workflows, and builder questions). Added: `prop(path)` in expressions and `output: "lag"` + `gain` on bindings for follow-through (§6, §7); exact trigger-consumption rule (§5.1); what `advance(0)` leaves untouched (§7); sim step ordering and visual expectations (§10); `wisp schema` and `wisp typegen` (§10); shadow and view-transform notes (§8); platform targets (§16).
>
> **Revision 0.1.1** (errata after a design review of state-machine, sampling and pointer semantics). Changed: determinism wording (§1), stepped properties and cross-state path morphs (§3.1), exact sampling boundaries and noise (§4), transition loop, trigger buffering, state entry resets, `onDone` (§5.1), live underlying values (§5.2), pointer event queue and listener precedence (§5.3), `lookX/lookY` wording (§6), sequential bindings and `advance(0)` (§7), new codes `E135 E136 E147 E148 L212 L213`.

## 1. Design rules

1. **One text file is the source of truth.** `*.wisp.json`, plain JSON, stable human-readable ids, no numeric keys, no binary.
2. **Rest is identity.** Every node's transform defaults to identity and artwork is drawn in place. Animation is expressed as offsets from rest (`head.rotation: 8`), so a document with no clips renders the rest pose.
3. **No leaks, no pops.** A property that the current state does not drive returns to its underlying value, blended over the transition. Transitions always start from a snapshot of the current output.
4. **Deterministic per step sequence.** Same document + seed + the same sequence of `advance(dt)` values + the same input and pointer calls ⇒ identical display lists. No wall clock, no `Math.random`. Random draws come from independent streams derived from the seed (one per layer for `after` delays, one per emitter keyed by node id, one for `rand()`), so adding content never shifts another stream. The CLI always steps at a fixed 1/60 s, which makes `render` and `sim` reproducible bit for bit.
5. **Errors teach.** Every error has a stable code, a JSON pointer, and a hint that says how to fix it.
6. **The engine has no DOM and no Node APIs.** It turns a document and inputs into a display list. Renderers are thin.

## 2. Coordinates and transforms

- Artboard origin is top-left; x right, y down. Units are pixels of the artboard.
- Rotation and skew are in degrees; positive rotation is clockwise on screen.
- A node's local matrix is `T(x, y) · T(ox, oy) · R(rotation) · SkewX(skewX) · S(scaleX, scaleY) · T(-ox, -oy)` where `[ox, oy] = origin`. `x`/`y` are offsets from rest; `origin` is the pivot in local space (like CSS `transform-origin`).
- World matrix = parent world · local. Opacity multiplies down the tree. `visible: false` hides the node and its descendants.
- `clip: "<id>"` intersects drawing of the node and its descendants with the filled geometry of shape node `<id>`, using that shape's own world transform. The clip shape is still drawn normally where it appears in the tree. Only that shape's geometry and world transform decide the clip region: its paints, `opacity` and `visible` do not, so a mask with `opacity: 0` or `visible: false` clips without being drawn.

## 3. Nodes

`group` (has `children`), `path` (`d`: SVG path data), `ellipse` (`cx, cy, rx, ry`), `rect` (center-based: `cx, cy, width, height, radius`), `emitter` (particles), `bone` (a rigid container with a pivot and a tip, §22; `bones` is a run of them). Draw order is document order: first is furthest back.

Path data accepts the full SVG grammar (`MmLlHhVvCcSsQqTtAaZz`). The engine normalizes to absolute `M/L/C/Z` segments (arcs and quadratics become cubics). Arcs follow SVG 1.1 Appendix F.6: out-of-range radii are scaled up (F.6.6), the endpoint form is converted to the center form (F.6.5), the sweep is split into `n = ceil(|Δθ| / (π/2) − 1e-9)` equal parts (at least 1), and each part becomes one cubic whose handles have length `(4/3)·tan(Δθ/(4n))` times the radii along the tangents; an arc with a zero radius is a line, and an arc whose endpoints coincide is dropped. When the radii had to be scaled up (F.6.6, λ > 1) the arc is exactly half an ellipse: the center is the midpoint of the two endpoints and the sweep is exactly ±π (sign from the sweep flag), so no trigonometric round-off can change the number of parts. Implementations must agree on the resulting control points to 1e-9; the reference engine's order of operations is normative and is pinned by the conformance suite.

Paints: a color string or a `linear`/`radial` gradient in local coordinates. Colors: `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`, or `$name` from `palette`.

### 3.1 Animatable properties

| Property | Type | Interpolation |
| --- | --- | --- |
| `x, y, rotation, scaleX, scaleY, skewX, opacity` | number | linear in value (rotation is not shortest-path: −167 → 0 and 193 → 0 end in the same pose but swing opposite ways; choose the number for the direction you want) |
| `scale` | number | write-only alias: sets `scaleX` and `scaleY` |
| `cx, cy, rx, ry, width, height, radius` | number | linear |
| `d` | path | morph: both paths must normalize to the same segment-type sequence; numbers are interpolated. Within one clip a mismatch is error `E130`. |
| `fill`, `stroke.color` | color (solid only) | linear in sRGB with straight alpha |
| `stroke.width` | number | linear |
| `stroke.trimStart`, `stroke.trimEnd`, `stroke.trimOffset` | number (fractions of path length) | linear |
| `stroke.dashOffset` | number (px) | linear |
| `fill.stops.<i>.color`, `fill.stops.<i>.offset`, `fill.x1` `y1` `x2` `y2` (linear), `fill.cx` `cy` `r` `fx` `fy` (radial) | color / number | linear; see §3.4 |
| `visible` | boolean | stepped, never mixed: within a clip it holds the previous key's value until the next key; in a crossfade it takes the destination state's value as soon as the transition fires |
| emitter `rate` | number | linear |
| `x, y, rotation, opacity, visible` of a bone | as above | as above; a bone has no scale and no skew (§22.1) |

Path morphs across states are checked too: for every pair of states in one layer that both drive the same `d` and are joined by a transition, and every pair of clips in one `blend`, a structure mismatch is error `E135` (reports both structures and the transition). If a mismatch is ever met at run time the property holds the from-value until the crossfade completes instead of throwing.

Everything else (`origin`, a paint's kind and stop count, `clip`, `blend`, `shadow`, emitter settings, a bone's `from` and `to`, a path's `skin`) is static in 0.1. Targeting a static or unknown property is error `E120` with a hint naming the animatable alternatives.

### 3.3 Stroke trim

`stroke.trimStart` (default 0), `stroke.trimEnd` (default 1) and `stroke.trimOffset` (default 0) select the part of the path that is stroked, as fractions of its total length: the visible range is `[trimStart + trimOffset, trimEnd + trimOffset]`, wrapping around the end of the path when the offset pushes it past 1 (then two pieces are stroked). `trimEnd − trimStart` is clamped to 0..1; when it is at most `1e-9` nothing is stroked (a blend that should have reached zero can leave a residue around `1e-14`, and under a round cap that would draw a dot); when it is 1 the stroke is untouched whatever `trimOffset` is (the path is stroked as authored and `strokeSegs` is omitted, so a closed path keeps its proper join; to move dashes along a full stroke animate `dashOffset`). The fill is never trimmed. Length runs through all subpaths in order; a closed subpath includes its closing segment.

To keep every engine identical, length is measured this way: each cubic is sampled at 16 uniform parameter steps and treated as a polyline for measuring; a cut position inside a step maps linearly to a parameter `t`; the cubic is then split exactly at `t` (De Casteljau), so the trimmed stroke is still made of true curves. Lines are measured exactly.

Typical uses: draw-on checkmarks and signatures (`trimEnd` 0 → 1), spinners (`trimOffset` looping 0 → 1 with a fixed short range), progress rings (`trimEnd` bound to a number input).

### 3.4 Animated gradients

A gradient's parts are individually animatable through dotted paths into the paint: `sky.fill.stops.0.color`, `sky.fill.stops.1.offset`, `sky.fill.y2`, `glow.fill.r`. Tracks, poses, oscillators (numbers only) and bindings (numbers only) may target them. The kind of paint (solid, linear, radial) and the number of stops never change: a path that names a missing stop, or a gradient part on a solid fill, is error `E120`; two states joined by a transition that would need a different paint kind or stop count for the same node is error `E137`. One sky rectangle with animated stops replaces a stack of cross-faded rectangles.

### 3.2 Emitters

Particles spawn at `rate` per second (fractional accumulation), up to `max` live. Each gets seeded random `life`, `speed`, `angle`, `spawnX/Y`, `spin` from the given ranges. Per fixed step (§7): `v += gravity·h; v *= max(0, 1 − drag·h); p += v·h; rot += spin·h`. Scale and opacity follow `scaleOverLife` / `opacityOverLife` linearly over normalized age. When the emitter has `colors` (a list of colors), each particle takes one of them at spawn (seeded pick) as its solid fill, replacing the particle shape's own fill; this gives multi-color confetti from one emitter. Particles are drawn in the emitter's local space with id `"<emitterId>#<n>"`, oldest first. Particles keep living after `rate` returns to 0.

## 4. Poses and clips

A **pose** is a partial map `propPath → value` (optionally `$extends` another pose). A **clip** has a `duration`, a `loop` mode, and any of:

- `tracks`: `propPath → keyframes` (`{t, v, ease}` sorted by `t`). A bare value is a constant track. `ease` on a key shapes the segment **arriving** at that key from the previous one (default `inOutSine`). Sampling is right-continuous: at exactly `t == t_k` the value is key *k*'s; `ease: "hold"` on key *k* means every `t` in `[t_{k-1}, t_k)` yields key *k−1*'s value; `t ≤ t_0` yields key 0 and `t ≥ t_last` yields the last key.
- `poses`: pose keys `{t, pose, ease}`. They expand to keyframes on every property the pose names. An explicit track for the same property wins.
- `osc`: additive oscillators per numeric property. Value `= bias + amp · wave(2π(freq·τ + phase))` where `τ` is **seconds since the state was entered** (monotonic, never wraps, so oscillators have no loop seam). `noise` is 1D value noise in −1..1: hash the integer lattice points (seeded by the document seed and the property path), interpolate with cubic smoothstep `3t² − 2t³` (not the quintic variant). `oscEnvelope.in` ramps amplitude from 0 over `in` seconds of state time after entry (any loop mode). `oscEnvelope.out` ramps to 0 over the last `out` seconds of clip time and applies only to `once` clips.
- `events`: `{t, name, data}` emitted when playback crosses `t`: for clip time moving from `t_prev` to `t_new`, events with `t ∈ (t_prev, t_new]` fire (after wrapping), at most once per event per step even when `dt ≥ duration`. An event at `t = 0` fires on state entry. Only states that play a single `clip` emit clip events; `blend` states emit none.

Clip time: `loop` wraps (`t mod duration`; `t == duration` samples as `t == 0`) and increments `state.loops`; `pingpong` reflects; `once` clamps at `duration` and sets `state.done`. `state.done` is always false for `loop`/`pingpong` clips and for states without a clip.

Easings: `linear`, `hold`, and `in|out|inOut` × `Sine|Quad|Cubic|Quart|Expo|Back|Elastic|Bounce`, or `[x1,y1,x2,y2]` cubic-bezier. The eased factor is used as is: `Back`, `Elastic` and bezier curves with control points outside 0..1 produce factors below 0 or above 1, and interpolation extrapolates accordingly (that is the overshoot). Only color channels and `opacity` drawing are clamped to their valid range after interpolation.

## 5. State machine

`machine.inputs`: `bool`, `number` (optional `min`/`max` clamp, optional `smooth: seconds`), `trigger`. A number input with `smooth` is followed by a critically damped spring with that time constant (the same response as a binding's `{smooth: T}`, integrated in the fixed substeps): expressions, `blend` states and bindings read the smoothed value, so everything driven by the input moves in lockstep; `getInput` returns the target that was set. `machine.layers` run in order; each layer is always in exactly one state.

### 5.1 Per step, per layer

1. Advance the current state's time by `dt · speed`.
2. Evaluate the layer's `transitions` in array order against the **current** state (during a crossfade the current state is the destination, so transitions are interruptible). A transition matches when `from` includes the current state (or is `"*"` and `to` differs from it) and all present conditions hold: `when` is truthy; state time ≥ `after`; `onDone` and the `once` clip has finished. The three conditions combine with AND: `{after: 1.8, when: "password"}` fires only once 1.8 s have passed **and** `password` is true. A transition with none of the three is error `E145`. `onDone` on a transition none of whose from-states plays a `once` clip is error `E147`.
3. The first match fires. On firing: run the old state's `onExit`, snapshot the values this layer is currently outputting (only properties it drives) as the crossfade source, enter the new state, run its `onEnter`, emit `statechange`. Entering a state sets `state.time = 0`, `state.loops = 0`, `state.done = false` and redraws any `after: [min, max]` delay. The step that fires a transition applies the snapshot at full weight (`w = 0`, so numeric output is exactly what it was); `w` starts advancing by `dt / duration` on the following step. `layer().state`, `is()` and stepped properties switch immediately.
4. Repeat steps 2–3 against the state just entered, up to 8 transitions per layer per step, so routing states resolve within one step and are never visible at a step boundary. Reaching the bound stops the loop for this step and emits an `event` named `wisp:transition-loop` with the layer name (validation reports the obvious cases as `L213`).
5. Compute the layer output once (§5.2).

Triggers are double-buffered. `fire(name)` — from the host, from an action, or before the first `advance` — adds the trigger to the *next* pending set. Each step reads the *current* pending set, which was filled before the step began, and clears only that set at its end. So a trigger is readable for exactly one whole step (all layers see it), and a trigger fired during a step is never lost: it is read in the following step. Within one layer a trigger satisfies at most one transition per step. A transition *consumes* exactly those pending triggers whose names its `when` expression read as true during the evaluation that made it fire (a name that was short-circuited away, or read while the transition did not fire, is not consumed). After that, the remaining evaluations in that layer for that step treat the consumed triggers as false. Other layers still see them.

`after: [min, max]` draws a seeded random delay each time the from-state is entered.

Actions (`onEnter`, `onExit`, listener `do`): `{fire}`, `{set: {input: value-or-expression}}`, `{toggle: boolInput}`, `{emit: eventName, data}`. Input changes made by actions are visible from the next step.

### 5.2 Layer output and composition

Let `U[p]` be the underlying value of property `p`: the document's rest value, as modified by layers earlier in the list. For a layer in state `S` with eased crossfade weight `w` (1 when no crossfade is running) and snapshot `F` taken when the transition fired:

- `override` layers: for every `p` driven by `S` or present in `F`: `out[p] = mix(F[p] ?? U[p], S[p] ?? U[p], w)`.
- `add` layers: the state's values are **offsets**: `out[p] = U[p] + mix(F[p] ?? 0, S[p] ?? 0, w)` (numeric properties only; anything else is error `E146`).

`U[p]` is read live every step at the moment the layer's output is computed; it is never frozen with `F`. `F` holds only properties this layer was driving when the transition fired (for `add` layers, the offsets it was contributing). A property that neither `F` nor `S` names is not written by the layer at all. Stepped properties (`visible`) are not mixed: they take `S`'s value (or `U`'s if `S` does not drive them) as soon as the transition fires.

Worked example: an `override` layer `mood` plays a head-shake clip on `head.rotation`; an `add` layer above it contributes a slow sway offset; a binding then adds a spring-damped `lookX` offset. The head shakes, sways and still leans toward the pointer, and leaving the shake state blends `head.rotation` back to sway + look with no reset keys.

State weights: each layer keeps one weight per state, always summing to 1 (initially 1 for `initial`). When a transition fires, the current weights are snapshotted together with the values; during the crossfade the weights are `(1 − w) · snapshot + w · [target state]`. `mix(layer, state)` returns that weight, so it stays continuous through any number of interruptions (A→B interrupted back to A and then to C never makes `mix("…","b")` jump). `is(layer, state)` is 1 only for the current (target) state.

Rotation in crossfades takes the shortest way around: before mixing, the snapshot value of a `rotation` property is shifted by whole turns so that it lies within 180° of the destination value (a one-shot spin that ends at 360° returns to a 0° rest without unwinding). Keyframes inside a clip stay numeric (§3.1). The continuity check (`L210`) and `L203` compare rotation modulo 360°.

When `w` reaches 1 the snapshot is dropped. `mix` is the property's interpolation from §3.1. A state's value for `p` is its clip track value at the clip time (or the pose value, or the 1D blend of clip values by the input), plus oscillators.

Because a state that does not drive `p` yields `U[p]`, leaving a state always returns its properties to what is underneath. Authors never write "reset" keys.

### 5.3 Listeners and hit testing

Pointer calls on the instance (`pointerMove/Down/Up/Leave/Cancel`) enqueue an event that carries its own `(x, y)` (none for `Leave` and `Cancel`). At the start of the next step the queue is reduced, then dispatched in order: consecutive `pointermove` events collapse to the last one, so a step dispatches at most one `pointermove` between other events. Each event is hit-tested at its own coordinates against the world geometry computed by the previous step. The pointer built-ins (§6) take the last queued position.

`pointerenter`/`pointerleave` fire when the hit state of `target` changes (every target whose hit state changed fires, ordered like other events: by the front-most shape through which the target is — or, for leave, was last — hit, nearest target first on ties). `click` fires on `up` when the immediately preceding `down` and this `up` both hit `target` (every `down` replaces the pressed set, so an earlier press on the target does not count after a later press elsewhere). For `pointerdown`, `pointerup`, `click` and `pointermove`, listeners are tried in this order: by the front-most shape each listener's target actually hits at that point (later in draw order first); when two listeners hit the same front-most shape, the one whose target is nearer to that shape in the tree goes first (a listener on `nose` beats one on its ancestor `head`); then document order; artboard-wide listeners last. After a listener's `do` has run, dispatch of that event stops unless the listener sets `pass: true`.

`pointerCancel()` ends a press that the system took away (a browser `pointercancel`, an iOS cancelled touch, Android `ACTION_CANCEL`). When dispatched it sets `pointer.down` to false and empties the pressed set, so no `click` can follow from that press; no `pointerup`, `click`, `pointerenter` or `pointerleave` listener fires because of it; `pointer.x/y`, `pointer.vx/vy`, `pointer.speed`, `pointer.idle`, `pointer.present` and `pointer.inside` are left exactly as they were. A cancel with no press in progress does nothing. It is never coalesced with other events.

The point is inside a target if it lies in the filled area of the target or any visible descendant (curves flattened to 0.5 px tolerance). A stroke-only shape is hit anywhere inside the bounding box of its geometry expanded by half the stroke width (so thin outlines are easy to hit). `hitTest(x, y)` returns the ids of the shape nodes under the point, front-most first; ancestor groups are not listed, but a listener whose `target` is a group matches when any descendant shape is hit. `worldBounds` uses geometry bounds, expanded by half the stroke width for stroke-only shapes. Without `target`, the surface is the artboard rectangle. A `target` that names an emitter is error `E148`.

## 6. Expressions

Used by `when`, `weight`, binding `expr`, `speed`, and `set` values. Pure, side-effect free, parsed once at load. A parse error is `E150` with the column.

- Literals: numbers, `true`, `false`, quoted strings (function arguments, and the right or left side of a string input's `==` / `!=`, §20).
- Operators: `+ - * / %`, `< <= > >= == !=`, `&& || !`, `a ? b : c`, parentheses. Booleans are 1/0 in arithmetic; a number is truthy when non-zero.
- Names: any input by name; `time` (seconds), `dt`; `pointer.x`, `pointer.y` (artboard coordinates, may be outside), `pointer.present` (true from the first pointer event until the host calls `pointerLeave()`: "someone is there"), `pointer.inside` (present **and** within the artboard rectangle), `pointer.down`, `pointer.vx`, `pointer.vy`, `pointer.speed` (px/s; velocity is smoothed exponentially once per `advance`: `s += (raw − s)·(1 − e^(−dt/0.1))`), `pointer.idle` (seconds since the pointer last moved); in transitions also `state.time`, `state.loops`, `state.done`.
- Functions: `min max clamp(x,lo,hi) abs sign floor ceil round sqrt pow sin cos tan atan2 deg rad lerp(a,b,t) map(x,a,b,c,d)` (clamped remap) `smoothstep(e0,e1,x) step(e,x) dist(x1,y1,x2,y2) noise(x)`;
  - `is(layer, state)` → 1 if that layer is in (or crossfading to) that state, else 0;
  - `mix(layer, state)` → the layer's current weight of that state, 0..1, following the crossfade (smooth by construction; use it for weights);
  - `wx(node)`, `wy(node)` → world position of the node's `origin` point, from the previous step;
  - `lookX(node, maxOffset, falloff)`, `lookY(…)` → the x and y components of **one** vector pointing from `wx/wy(node)` to the pointer with length `maxOffset · smoothstep(0, falloff, distance)`. Because both come from the same vector, a pupil driven by the pair stays within `maxOffset` of its rest position in every direction;
  - `aimX(node, targetX, targetY, maxOffset, falloff)`, `aimY(…)` → the same vector as `lookX/lookY` but toward any point in artboard coordinates (`lookX(n, m, f)` is exactly `aimX(n, pointer.x, pointer.y, m, f)`). Use it to look at a text caret, another node (`aimX("eyeL", wx("ball"), wy("ball"), 6, 200)`) or a blend of targets;
  - `noise(x)` → the same 1D value noise as the `noise` oscillator (§4), seeded by the document seed;
  - `prop(path)` → the current numeric value of a property (`prop('head.rotation')`): in a binding it is the value after all layers and every earlier binding in this step; in `when`/`speed`/`weight` it is the previous step's final value. Non-numeric or unknown paths are error `E152`;
  - `rand()` → seeded uniform [0,1). Allowed in actions only (error `E151` elsewhere).
- Node ids, layer names, state names and property paths passed to functions are quoted strings: `wx("head")`, `lookX("eyeL", 7, 220)`, `mix("mood", "cry")`, `prop("head.rotation")`. Single or double quotes.
- Unknown names or functions are error `E152` listing close matches.

Before the pointer has ever moved, `pointer.x/y` are the artboard center, `pointer.present` and `pointer.inside` are false and `pointer.idle` is large (1e9). After `pointerLeave()`, `pointer.x/y` keep their last values, `present` and `inside` are false, and `pointer.idle` keeps counting. Use `pointer.present` for "the user went away" logic: with window tracking the pointer is often outside the artboard (over page buttons) while the user is still there.

## 7. Bindings and stepping

After all layers, bindings run in document order; after the bindings, constraints (§22.3) place bones, and once the transforms are final, skins (§22.2) move the points of the paths that name them. For each binding: `g = expr`, clamped by `clamp` if present; if `spring` is present the binding keeps a state `(s, v)` that follows `g`; then the result `r` (`s` or `g`) is applied with `weight` `k` (default 1):

- `add` (default): `value += r · k`
- `set`: `value = lerp(value, r, k)`
- `mul`: `value *= lerp(1, r, k)`

Bindings do not accumulate across steps: every step starts again from the layer output, so `{mode: "set", weight: "0.5", expr: "100"}` on a property resting at 0 yields 50 on every step, and an `add` binding never drifts. Only a spring carries state from step to step.

Bindings are sequential: each one reads property values as left by the layers and by every earlier binding in the same step. `wx/wy` (and therefore `lookX/lookY`) are the exception: they always read the previous step's world transforms, so a binding that reads `wx/wy` of a node it also moves is a one-step feedback loop and must have a `spring` (`L212`).

Follow-through: with `output: "lag"` (requires `spring`) the result is `r = s − g`, the amount by which the spring trails its target. It is 0 at rest, opposes motion while the target moves, and with an underdamped spring overshoots and settles — the classic secondary motion for hair, ears, cheeks, hands and feet (`{target: "hair.rotation", expr: "prop('head.rotation')", spring: {stiffness: 90, damping: 7}, output: "lag", gain: 1.2}`). `gain` (default 1) multiplies `r` before it is applied, for either output.

Springs: `{stiffness, damping, mass=1}` integrates `a = (stiffness·(g − s) − damping·v) / mass` with semi-implicit Euler. `{smooth: T}` is a critically damped follow that reaches ~63% in `T` seconds. A spring starts at rest on its first target value.

`advance(dt)` runs the machine once with `dt`, then integrates springs and emitters in fixed substeps of `h = 1/120 s` using an accumulator (leftover time carries to the next call), then computes world transforms and the display list. `advance(0)` re-evaluates clip values, layer output, bindings and the display list but moves no time, fires no transitions, integrates no spring or emitter, leaves the pointer event queue undispatched, does not rotate the pending trigger sets and runs no actions. Large `dt` is clamped to 0.25 s.

`forceState(layer, state)` performs a normal state entry (exit actions, entry resets, `onEnter`) with no crossfade: any snapshot is discarded and the new state has full weight immediately.

## 8. Display list

`displayList()` returns `{width, height, background, ops}` (types in `types.ts`). Shapes are emitted as normalized segments in local space plus a world matrix; the renderer draws in order:

- `save` / `restore` scope clips.
- `clip` intersects the clip region with the transformed path.
- `path` fills then strokes with the effective opacity. When the op carries `strokeSegs` (a trimmed stroke), the stroke is drawn along `strokeSegs` instead of `segs`; the fill always uses `segs`. Gradients are in the same local space as the segments. Strokes scale with the transform. A `shadow` is applied to the fill pass only (to the stroke pass when there is no fill).

`drawDisplayList(ctx, list, view?)` takes one optional view matrix multiplied over every op; it paints the background only inside the artboard rectangle.

Invisible and fully transparent nodes emit nothing. A renderer needs only: set transform, build path, fill, stroke, clip, alpha, shadow, composite mode.

## 9. Runtime API

`src/core/index.ts` exports `parse`, `lint`, `createInstance` (`CoreApi` in `types.ts`). `WispInstance` is specified there. Events: `event` (clip events and `emit` actions), `statechange`, `input`.

`src/player` (browser) exports:

```ts
load(src: string | WispDoc, canvas: HTMLCanvasElement, opts?: {
  autoplay?: boolean;          // default true
  fit?: "contain" | "cover";   // default "contain"
  pointer?: "canvas" | "window" | "none";  // default "window": track the pointer anywhere on the page
  seed?: number;
  reducedMotion?: "respect" | "ignore";    // default "respect": pause autoplay when the user prefers reduced motion
}): Promise<WispPlayer>

interface WispPlayer {
  instance: WispInstance;
  play(): void; pause(): void; readonly playing: boolean;
  set(name, value): void; fire(name): void;
  on(type, cb): () => void;
  resize(): void;        // re-read canvas size and devicePixelRatio
  destroy(): void;
}
```

Leave semantics: in `canvas` mode the player calls `pointerLeave()` when the pointer leaves the canvas; in `window` mode when the pointer leaves the page (`mouseleave` on the document element) or the window loses focus. Lifting a finger is **not** a leave: a touch `pointerup` only calls `pointerUp`, so the last touch position stays present.

plus a custom element `<wisp-player src="…" pointer="window">` wrapping the same thing. The player renders with `src/canvas` (`drawDisplayList(ctx, list, viewTransform)`), which must work unchanged on a browser `CanvasRenderingContext2D` and on `@napi-rs/canvas`.

## 10. CLI

`wisp <command> <file> [options]`. Every command accepts `--json` and then prints one JSON object on stdout. Exit code 0 = ok, 1 = errors/failed expectations, 2 = usage.

| Command | Purpose |
| --- | --- |
| `check [--script s.json]… [--sheet out.png] [--strict] [--watch]` | The whole authoring rule in one call: validate, lint, run every sim script that belongs to the document with the continuity check (no snapshots), and optionally write a states sheet. One result; exit 1 if any part fails. A script belongs to the document whose file name is the longest prefix of its own (`name.sim.json`, `name-variant.sim.json`, `name.variant.sim.json`), beside it or in `sim/`; a script in `sim/` that names no document belongs to the document named like the folder. |
| `validate` | Schema + semantic errors (`E…`). |
| `lint` | Motion-quality findings (`L…`), see §11. |
| `inspect [--state layer=state]… [--set name=value]… [--t s] [--pointer x,y] [--skin pathId]` | Text tree: nodes with world bounds, inputs, layers/states/transitions, clips, bindings, and the rig: bones, skins, constraints (§22.6). `--skin` prints one skinned path's points and weights. |
| `describe` | Plain-language summary of how to drive the animation, plus a Mermaid state diagram per layer. |
| `render -o out.png [--scale n] [--state layer=state]… [--set name=value]… [--pointer x,y] [--t s] [--seed n] [--bones]` | One frame: apply sets, force states, place the pointer, advance `t` seconds in 1/60 steps, draw. |
| `sheet -o sheet.png (--clip name \| --states \| --layer name) [--frames n] [--cols n] [--scale n] [--set name=value]… [--pointer x,y] [--bones]` | Labeled contact sheet: frames across a clip, or a row per state. The agent's way to look at motion. Each state row (and the state that owns a `--clip`) is rendered with that layer **held** in the state (the layer's transitions are disabled for that row), so input-guarded and self-exiting states show their real pose and motion under default inputs; `--set` and `--pointer` apply to every row. |
| `sim --script s.json [--check-continuity]` | Scripted run: prints the trace (state changes, events), checks `expect` steps, optionally writes snapshots. |
| `schema [type] [--search text] [--animatable]` | The queryable authoring schema, generated from the same metadata the validator uses: every key with type, default, unit, range, whether it is animatable, accepted values (easings, events, functions), and all error and lint codes. `--json` output carries a `schemaVersion`. |
| `typegen <file> -o bindings.d.ts` | TypeScript declarations for a document's host contract: input names and types, trigger names, layer and state names, event names. |
| `import-svg in.svg -o out.wisp.json` | Convert layered SVG: `id` → node id, `data-pivot="x,y"` → `origin`, `display="none"` → `visible:false`, gradients and basic shapes mapped. |
| `new <name>` | Scaffold a minimal valid document and its sim script (`<name>.sim.json`), so `check` passes from the start. |
| `skill [rigging]` | Print the authoring guide for agents (`skills/wisp/SKILL.md`); `skill rigging` prints the guide to bones, skins and ik (`skills/wisp/RIGGING.md`). |
| `dev <file> [--port n]` | Serve the studio with live reload. |
| `diff a.wisp.json b.wisp.json` | Structural difference between two documents (nodes, clips, states, inputs, bindings added, removed or changed). |
| `export <file> --html out.html` | One self-contained HTML file (runtime and document inlined) that plays offline. |
| `record <file> --script s.json -o out.mp4\|out.gif\|out.webm` | Deterministic video of a sim script (needs `ffmpeg`). |
| `font embed <doc> --name n --file f.ttf [--chars "…" \| --from-doc]` | Subset a TrueType font and write it into the document's `fonts` (§18); the rest of the file is left byte-for-byte. |
| `mcp` | Model Context Protocol server over stdio exposing the commands above as tools. |
| `install-skill [--dir path] [--yes]` | Install the authoring skill for other agents; dry-run unless `--yes`. |

Sim script:

```json
{
  "seed": 1, "fps": 60, "until": 6,
  "steps": [
    { "at": 0.0, "pointer": [300, 200] },
    { "at": 1.0, "fire": "cry" },
    { "at": 1.5, "expect": { "states": { "mood": "cry" }, "values": { "tears.rate": { "gt": 0 } } } },
    { "at": 2.0, "click": [300, 330], "snapshot": "out/after-click.png" },
    { "at": 3.0, "set": { "energy": 0.8 }, "pointer": null }
  ]
}
```

Snapshots: a step's `snapshot` is a relative path resolved inside the output directory (`--out dir`, default a folder named `out` beside the script) and never outside it (absolute paths and `..` are rejected); a single leading segment equal to the output directory's own name is dropped, so `"snapshot": "out/cry.png"` and `"cry.png"` both write `out/cry.png`. An existing file is not overwritten unless `--force` is given (`--no-snapshots` skips them).

`expect` also accepts `"settled": true|false` (§19). `inspect --why-awake` prints why the document is not at rest; `sheet --component <name>` renders one component on its own (§21).

Step keys: `pointer` (`[x,y]` move, `null` leave), `down`, `up`, `cancel` (`true`: `pointerCancel()`), `click` (`[x,y]`: a `down` and an `up` at that point, queued together), `set`, `fire`, `expect`, `snapshot`.

Ordering: steps are applied in `at` order (stable for ties). The sim advances in 1/60 s frames; a step is applied once the simulation time has reached its `at` (steps with `at ≤ 0` before the first frame). Within one step object, `expect` and `snapshot` are evaluated first, against the state before that step's drives are applied; a drive takes effect in the following frame. Put an `expect` at least one frame after the drive it checks.

`expect` keys: `states` (layer → state; a key `instance/layer`, or `tabs/t2/look` when nested, reads a layer inside a component instance, §21; a key that names no layer fails and lists the layers and instance paths that exist); `values` (property or input → `eq|gt|lt|gte|lte|near`+`tol`); `drawn` (list of node ids that must each emit at least one visible `path` op with non-zero area and opacity > 0.01; `"tears#*"` matches particles); `notDrawn` (ids that must emit none); `bounds` (node id → `{within: [x,y,w,h]}` and/or `{minWidth, minHeight}` on its world bounds); `events` (names that must have been emitted since the previous `expect`). A state-only test can pass while the face is missing: use `drawn`. `--check-continuity` records every animated numeric property each frame and fails when a per-frame change exceeds the limits in §11 `L210`. A script may declare deliberate fast motion: `"continuity": { "ignore": ["lidL.y", "lidR.y"], "limits": { "position": 40 }, "reason": "blinks close in 4 frames" }` — ignored properties are listed in the output so the exemption stays visible.

## 11. Lints

A finding is about the document, not about how it is spelled: lint gives the same findings, at the same paths, for a document as written and for the same document as `parse` returns it. A lint therefore never asks whether a default was written out or left out.

| Code | Finding |
| --- | --- |
| `L201` | Looping clip track whose first and last values differ (loop seam). |
| `L202` | Keyframe segment shorter than 2 frames at 60 fps (unreadable motion) unless `ease: "hold"`. |
| `L203` | Transition with `duration: 0` between states that drive different values (pop). |
| `L204` | State unreachable from `initial`; or a state with no way out (unless it is `initial`). |
| `L205` | Input, clip or pose defined but never used; trigger never read by any `when`; a bone that no skin lists, no constraint names and that carries nothing. |
| `L206` | Binding reads `pointer.*` or `lookX/lookY` with no `spring` (motion will feel mechanical). |
| `L207` | Opacity or scale key outside a sensible range (`opacity` ∉ 0..1, `scale` ≤ 0). Not reported for a clip that is played only by `mode: "add"` layers (as a state's `clip` or in its `blend`): there the keys are offsets from rest, so `0` and negative values are normal. A clip that no state plays, or that any non-additive layer plays, is checked. |
| `L208` | Emitter can exceed `max` at its highest keyed `rate` (`rate · life_max > max`). |
| `L209` | Node drawn entirely outside the artboard at rest, when nothing can bring it in: no clip, pose or binding drives the position, scale or rotation of the node or of any ancestor. (Off-screen pages that slide in are fine.) |
| `L210` | (sim) A pop: a burst of one, two or three consecutive frames at 60 fps, each changing a property by more than its limit (rotation > 14°, position > 16 px, scale > 0.25, opacity > 0.4), whose smallest change is more than 2.5 times the larger of the changes on the frame just before the burst and the frame just after it (a missing frame counts as no change). Motion that stays above the limit for four frames or more passes, however fast, and so does a fast start that keeps going (an ease-out) or a fast arrival (an ease-in). A teleport spread over two or three frames is still a pop. |
| `L211` | The document has no always-on life: no layer's `initial` state plays a looping clip or oscillator and there are no bindings or constraints (info, reported once per document — a rest state that drives nothing is a normal design when another layer supplies the idle motion). |
| `L212` | Binding reads `wx/wy/lookX/lookY` of a node it also moves, with no `spring` (one-step feedback loop). |
| `L213` | Two states transition into each other with conditions that can hold at the same time (e.g. both `when: "true"`), or a cycle of unconditional-`after: 0` transitions. |
| `L214` | A shape that can never be seen: fully transparent paint, zero area, or hidden with nothing ever animating `visible`/`opacity`. |
| `L215` | (text) A character has no glyph in the node's font. |
| `L218` | `blend` on a group or an instance. A blend mode applies to what a shape draws (path, ellipse, rect, text); on a container it has no effect. Hint: put the blend on the shapes inside. |
| `L219` | (bones) A listed bone moves no point of its skin, or a point of a skinned path is farther than twice the longest listed bone from every one of them: the bones are probably not where the path is. |
| `L220` | (bones) An `ik` over two bones drawn in line with no `bend`: it bends clockwise by default; say which way. |
| `L221` | (bones) An `ik` target that will not behave as meant: it reads `pointer.*` with no `spring` (the limb snaps to the cursor; the twin of `L206`), or it is an ellipse or rect whose `origin` is (0, 0), left out or written, while its centre (`cx`, `cy`) is somewhere else: its target point is the (0, 0) of its coordinates and not its centre. |
| `L222` | (bones) A clip, pose or binding drives `x`, `y`, `rotation`, `scale` or `skewX` of a skinned path. The bones place its points, so this moves nothing. |
| `L223` | (bones) A closed skinned path whose fold will show: `fillRule: "evenodd"` (the overlap is a hole); or an outline bent by an `ik`, or a stroked outline keyed past 100°, which crosses itself inside the joint. Hint: draw a limb as an open centre line with a thick round stroke. |
| `L224` | (bones) Keys or bindings on the rotation of a bone that an `ik` with a constant `mix` of 1 always overwrites. |

## 12. Error codes (validation)

`E100` not JSON / wrong root type; `E101` missing or wrong `wisp` version; `E102` schema: unknown key (lists the allowed keys and the closest match); `E103` wrong type; `E110` duplicate node id; `E111` invalid id; `E112` unknown node id reference; `E113` unknown palette color; `E114` invalid color; `E115` invalid path data (with the offset); `E120` unknown or static property in a path; `E121` value type does not match property; `E130` path morph structure mismatch inside a clip (reports both structures); `E135` path morph structure mismatch between two states joined by a transition, or two clips of one `blend`; `E136` (warning) clips of one `blend` drive different property sets; `E137` two states joined by a transition need a different paint kind or gradient stop count for the same node; `E131` keyframes out of order or outside `0..duration`; `E132` unknown easing; `E133` unknown pose; `E140` unknown clip; `E141` unknown state; `E142` unknown layer; `E143` unknown input; `E144` wrong input type for the action; `E145` transition with no condition; `E146` non-numeric property in an `add` layer or oscillator; `E147` `onDone` where no from-state plays a `once` clip; `E148` listener target is an emitter; `E150`–`E152` expression errors; `E160` binding target is not numeric. `E170` engine resource limit exceeded (§17); `E180` unknown font on a `text` node (§18); `E181` malformed, unsupported or oversized embedded font (§18); `E182` a string input used in a numeric expression, other than `name == "text"` / `name != "text"` (§20); `E190` unknown component in `of`; `E191` components nested in a cycle or deeper than 4; `E192` unknown or wrongly typed input on an instance; `E193` something outside an instance targets a node inside it, or an action names an unknown `instance.input` (§21); `E200` a `bones` list names something that is not a bone of the scope; `E201` a bone of zero length, or with no `from` where its parent is not a bone; `E202` a bad skin: on a node that is not a path, an empty list, a bone listed twice, or a listed bone that is not a child bone of one listed before it; `E203` `weights` with the wrong number of rows or columns, a negative weight or a row that does not sum to 1; `E204` a key, pose or blend drives the `d` of a skinned path with a structure other than the authored one; `E205` an `ik` with no bones or more than two, whose second bone is not a child bone of the first, or sharing a bone with another `ik`; `E206` an `ik` target that is one of its own bones or inside the first, or neither a node id nor `{x, y}`; `E207` a `follow` or `wave` whose bones are not a run (§22).

## 13. Acceptance: the baby

The showcase is `examples/baby/baby.wisp.json` played by `examples/baby/index.html`.

1. `wisp validate` and `wisp lint` report no errors.
2. The page contains no drawing code: it loads the player, wires controls to `fire`/`set`, and shows the current states. The baby is the document.
3. **Follows the cursor**: pupils, head and body respond to pointer position anywhere on the page, with spring lag and no jitter. Far-left vs far-right pointer changes `head.rotation` by ≥ 10° and pupil x by ≥ 8 px with the right sign; up/down moves pupils in y.
4. **States**: `idle`, `cry`, `love`, `no` (head shake), `flail` (arms and legs), plus at least two extras. Each is reachable by a control and by a pointer interaction, and each returns to idle or holds as designed. Verified by `wisp sim` scripts with `expect`.
5. **No pops**: `wisp sim --check-continuity` passes on a script that visits every transition.
6. **Browser**: headless run loads the page with no console errors, drives it, reads `window.__wisp.instance.states()`, and screenshots each state. Average `advance + draw` under 4 ms.
7. **Looks good**: a reviewer looks at a contact sheet of every state. No broken joints, no clipping errors, readable expressions, appealing timing.

## 14. Agent-authoring proof

A fresh agent given only `AGENTS.md`, `docs/`, and the CLI authors a new small interactive animation that passes validate, lint and its own sim script, and whose contact sheet reads correctly. Record how many validate/render iterations it needed.

## 15. Not in 0.1

Images, meshes, bone length scale, IK over more than two bones, riding a bone without being its child, physics, data binding beyond inputs, scripting, audio, text shaping and wrapping, `.riv` interop. (Stroke trim, animated gradients, basic text, string inputs, components, and bones with skinning and two-bone IK have since been added: §3.3, §3.4, §18, §20, §21, §22.) Design decisions here should not block adding them.

## 16. Platforms

The document format and its semantics are platform-neutral. Two engines implement this specification and must pass the same conformance suite (`test/conformance`):

- **`wisp-core` (Rust)** — the native engine: a C ABI for iOS (Swift package `WispKit`, `WispView`) and Android (Kotlin library, `WispView`), a WebAssembly build for the web, and a software rasterizer so every platform can draw the display list with identical pixels.
- **`src/core` (TypeScript)** — the reference implementation and the zero-WASM web runtime, used by the Node CLI and the browser player.

Touch hosts (iOS, Android) map touch began/moved/ended to `pointerDown`/`pointerMove`/`pointerUp` and never call `pointerLeave` on touch end; they may call it when the view goes to the background. A cancelled touch (`touchesCancelled`, `ACTION_CANCEL`, a browser `pointercancel`) calls `pointerCancel()` — never a synthetic `pointerUp` (which could click or move the pointer) and never `pointerLeave` (the user did not leave).

A host integration needs only: load a document, call `advance(dt)` each frame, forward pointer or touch positions in artboard coordinates, set inputs and fire triggers, and draw the display list (or blit the rasterized frame).

## 17. Limits

A document may come from an untrusted source, so engines enforce fixed limits and reject or clamp beyond them:

| Limit | Value | Beyond it |
| --- | --- | --- |
| Document size | 8 MiB of JSON | `E170` |
| Nodes | 20,000 | `E170` |
| Tree depth | 64 | `E170` |
| Path segments per shape / in total | 20,000 / 400,000 | `E170` |
| Keyframes per track | 10,000 | `E170` |
| Expression length / nesting depth | 4,000 characters / 64 | `E150` |
| Layers / states per layer / transitions per layer | 64 / 256 / 2,048 | `E170` |
| Emitter `max` | clamped to 2,000 | clamp |
| Particles spawned per emitter per step | at most `max` (excess spawn credit is discarded arithmetically, never iterated) | clamp |
| Numbers | finite; magnitude ≤ 1e9 for geometry and time values | `E103` |
| String inputs / length | 64 / `maxLength` ≤ 4,096 code points | `E170` / cut |
| Component instances after expansion / nesting depth | 1,000 (their nodes count toward the node limit) / 4 | `E170` / `E191` |
| Bones in one skin / constraints per scope | 32 / 256 | `E170` |
| Parts a segment of a skinned path is split into | 64 (the subdivided segments count toward the path segment limits) | clamp (`E170`) |

`E170` reports which limit was exceeded and the measured value. Work per `advance` is bounded by the document's size: event collection, transition routing (8 per layer) and emitter stepping never loop in proportion to elapsed time or to authored rates. Maps keyed by document-defined names (poses, clips, inputs, tracks) must not be affected by names such as `__proto__` or `constructor`.

## 18. Text (0.2 preview)

Text is drawn as vector outlines taken from a font embedded in the document, so it needs no platform text engine and both engines emit identical display lists.

```json
"fonts": { "ui": { "data": "<base64 TrueType font, ideally a subset>" } },
"nodes": [ { "id": "readout", "type": "text", "text": "${temp:0}°", "font": "ui", "size": 44,
             "at": [210, 300], "align": "center", "fill": "#ffffff" } ]
```

- **`fonts`**: name → `{ data }`, a base64 TrueType font with `glyf` outlines (≤ 2 MiB decoded). Unsupported or malformed fonts (CFF outlines, variable fonts, collections) are error `E181`. `wisp font embed <doc> --name ui --file Font.ttf [--chars "…" | --from-doc]` subsets a font at authoring time and writes it into the document; the font's license is the author's responsibility.
- **`text` node**: `text` (string), `font` (a key of `fonts`, else `E180`), `size` (px per em, animatable), `at: [x, y]` (the anchor on the first line's baseline, static), `align` (`left` default, `center`, `right` — relative to `at`), `letterSpacing` (px, animatable, default 0), `lineHeight` (multiplier, default 1.2), `maxWidth` (px, static like `at` — targeting it is `E120` —, optional, > 0 else `E103`: shrink to fit, below), plus the usual transform, `fill`, `stroke`, `opacity`, `visible`, `clip`. `origin` defaults to `at`.
- **Templates**: `${expr}` inside `text` is an expression (§6) evaluated every step. `${expr}` prints the number rounded to at most 3 decimals without trailing zeros; `${expr:N}` prints exactly `N` decimals (0–6). Booleans print as `1`/`0`. A literal `${` is written `$${`. Parse errors are `E150` with the offset inside the string.
- **Layout** (deliberately simple and exactly specified): characters are Unicode code points mapped through the font's `cmap` (formats 4 and 12); a missing glyph uses glyph 0 and raises lint `L215`; advances come from `hmtx`; pair kerning from a `kern` table (format 0) when present, otherwise none; no ligatures, shaping, bidi or wrapping; `\n` starts a new line `size · lineHeight` below; each line is aligned independently. Scale is `size / unitsPerEm`; font y points up, so outlines are flipped into artboard space.
- **Fit** (0.2.5): with `maxWidth`, text that would be too wide is laid out smaller instead of overflowing. A line's width is the pen distance from the origin of its first glyph to the end of its last glyph's advance — the width `align` already uses — and it is linear in the size: `w(s) = s · a + c`. Here `a` is the sum of the line's glyph advances and of the kerning between each adjacent pair, in font units divided by `unitsPerEm`, and `c = letterSpacing · (n − 1)` for a line of `n` glyphs (letter spacing is added between glyphs, never after the last one). This is the advance width, not the ink box: `worldBounds` can be narrower or wider by the glyphs' side bearings. Empty lines have no width and are ignored. The node is laid out at `fitSize = clamp(min over lines with a > 0 of (maxWidth − c) / a, 0, size)`: the authored `size` when every line already fits, otherwise the largest size at which no line is wider than `maxWidth`. `fitSize` replaces `size` everywhere in layout — glyph scale and the `size · lineHeight` line advance — while `letterSpacing` stays in px. Alignment, bounds, hit testing and clipping use the fitted outlines. The fit is recomputed whenever the text, `size` or `letterSpacing` changes, in the same step, so there is no settling frame. Text with no glyphs has `fitSize = size`. At `fitSize = 0` the node draws nothing and has no bounds.
- **Output**: all glyph contours of the node are emitted as one `path` op (always `fillRule: "nonzero"` — TrueType outlines are defined by winding; `fillRule` is not a key of text nodes and is rejected with `E102`; id = the node id), with quadratic outlines converted to cubics the same way as path data (§3) and composite glyphs resolved. Hit testing, bounds, clipping and stroking therefore work as for any path.
- **Inspection**: `value("<id>.text")` returns the resolved string (templates already substituted) as of the latest step; `value("<id>.size")` and `value("<id>.letterSpacing")` return the animated numbers; `value("<id>.fitSize")` returns the size the text was laid out at in the latest step (equal to `size` without `maxWidth` or when nothing was shrunk). `fitSize` is read-only: it is not a property a clip, pose, binding or `prop()` can target or read (`E120`/`E152`).
- **Not in the preview**: fonts by system name, CFF/OpenType-CFF outlines, variable fonts, emoji and color fonts, text on a path, wrapping to a width.

## 19. Rest (0.2.1)

An interactive animation spends most of its life doing nothing. `settled` tells the host when it can stop the frame loop, which is what keeps a screen full of small components from draining a battery.

After every `advance` the instance exposes `settled`. It is true only when **all** of the following hold. Engines compute it exactly as written, so both report the same value on every step:

1. **The step was quiet.** Since the previous `advance` the host made no state-changing call (`setInput` with a different value, `fire`, any pointer call, `forceState`), and during this step no pointer event was dispatched, no trigger was pending or consumed, no state changed, no action ran and no event was emitted.
2. **No layer is in a transition** (every crossfade has finished).
3. **No current state is still playing.** For each layer's current state, every clip it plays (its `clip`, or each clip of its `blend`) is non-looping, has reached its end and contains no oscillator. A state without clips (rest, or a held pose) qualifies.
4. **No timed exit is pending.** No transition leaving a current state (including `*` transitions) has an `after` greater than the time already spent in that state.
5. **Every spring is at rest.** For each binding spring, `lag` output and smoothed input: `|value − target| ≤ 1e-3 · max(1, |target|)` and `|velocity| ≤ 1e-3` per second.
6. **No particles.** No emitter is emitting and none has a live particle.
7. **Nothing reads the clock.** No binding, text template, instance input mapping (§21) or condition of a transition leaving a current state reads `time`, `dt`, `state.time`, `noise()` or `pointer.idle`; and if any of them reads `pointer.vx`, `pointer.vy` or `pointer.speed`, those are at most 1e-3 in magnitude.
8. **No binding is still moving.** Every binding's output on this step is within `1e-9 · max(1, |value|)` of its output on the previous step. (A binding can feed on the previous frame through `prop()` or world geometry such as `wx()` and `lookX()`; this catches a loop that has not converged.)

**What the host may rely on**: while `settled` is true and the host makes no state-changing call, further `advance(dt)` calls leave every number in the display list within 1e-3 of its current value, emit no events and change no state. So the host may stop calling `advance` and stop redrawing. Any state-changing call clears `settled` at once (before the next `advance`), and the host resumes its loop; the first `advance` after resuming gets an ordinary frame `dt` (hosts pass at most 1/30 s), never the time spent asleep.

`settled` is false before the first `advance`. `advance(0)` leaves it unchanged. A document with components is settled when the root and every instance are.

- **API**: `instance.settled`, and `instance.awake()` — the reasons it is not settled, in a stable order, as short sentences for tools (`layer breath: state breathing plays a looping clip`, `spring head.rotation`, `binding lookX reads pointer.idle`); empty when settled.
- **Player**: stops its animation-frame loop while settled and resumes on input, pointer events, `resize()` and `play()`; it emits `rest` and `wake`. `load(…, { rest: false })` keeps the loop running.
- **C ABI** (contract revision 4): `int wisp_is_settled(const WispInstance *)` returns 1 or 0 (0 for NULL). The iOS and Android views stop their display link or frame callback while settled and resume on any input or touch.
- **Tools**: `sim` accepts `expect: { "settled": true }`; `wisp inspect --why-awake` prints `awake()`; Studio shows whether the document is at rest and why not.

## 20. String inputs (0.2.1)

Text that only the application knows — a name, a label, a translated button title — arrives through a string input:

```json
"inputs": { "title": { "type": "string", "default": "Welcome", "maxLength": 64 } },
"nodes":  [ { "id": "headline", "type": "text", "text": "${title}", "font": "ui", "size": 28 } ]
```

- **Declaring**: `{ "type": "string", "default": "", "maxLength": 256 }`; `maxLength` is 1–4,096 code points.
- **Setting**: `setInput(name, "text")` from the host (`wisp_set_string(instance, name, utf8)` in the C ABI, contract revision 4), `"set": { "title": "Hi" }` in a sim step, or a `set` action — for a string input the JSON string is the literal value, so a state's `onEnter` can change a label: `{ "set": { "label": "Saved" } }`. Control characters are removed first (U+0000–U+001F except `\n`, and U+007F–U+009F), then the value is cut to `maxLength` code points. An `input` event is emitted only when the stored value actually changes — this holds for number and bool inputs too, so setting an input to the value it already has is not a state-changing call for §19 — and `getInput` returns the string.
- **Using**: a template whose body is exactly the name of a string input, with no spaces — `${title}` — inserts its value. In an expression a string input may only be compared with a quoted literal, in either order: `pose == "wave"`, `'wave' == pose`, `pose != "idle"` is 1 when the current value is (or is not) exactly that text — code point for code point, case-sensitive — and 0 otherwise, so a host can choose a state by name (`{ "from": "*", "to": "wave", "when": "pose == \"wave\"" }`). Any other use of a string input in an expression (arithmetic, `<`, a bare truth test, a comparison with a number or another input) is error `E182`.
- **Glyphs**: characters missing from the node's font draw glyph 0 (§18), so embed the ranges the application may send: `wisp font embed … --range ascii|latin1|digits` or `--chars "…"`. Lint `L216`: a text node shows a string input but its font does not cover printable ASCII.
- Changing a string is a state-changing call for §19.

## 21. Components (0.2.2)

A component is a small scene with its own nodes, clips and state machine that can be placed many times: five stars, four tabs, three buttons.

```json
"components": {
  "star": {
    "nodes": [ { "id": "shape", "type": "path", "d": "…", "fill": "#3a3f4b" } ],
    "clips": { "fill": { "…": "…" }, "pop": { "…": "…" } },
    "machine": {
      "inputs": { "on": { "type": "bool" }, "pop": { "type": "trigger" } },
      "layers": [ { "name": "main", "initial": "off", "states": { "off": {}, "on": { "clip": "fill" } },
                    "transitions": [ { "from": "off", "to": "on", "when": "on" }, { "from": "on", "to": "off", "when": "!on" } ] } ]
    }
  }
},
"nodes": [
  { "id": "s1", "type": "instance", "of": "star", "x": 40, "y": 60, "inputs": { "on": "rating >= 1" } },
  { "id": "s2", "type": "instance", "of": "star", "x": 90, "y": 60, "inputs": { "on": "rating >= 2" } }
]
```

- **A component** has `nodes` and, optionally, `poses`, `clips`, `machine`, `bindings` and `constraints` (§22), with the same meaning as at the top level and its own namespace: node ids, clip names, layer names and inputs are local to it. Components share the document's `palette` and `fonts`. A component may place instances of other components, up to four levels deep and never in a cycle (`E191`).
- **An `instance` node** places a private copy: `{ "type": "instance", "of": "<component>", "inputs": { … } }`. It has a group's transform, `opacity`, `visible` and `clip`, all animatable by its parent in the usual way, and no children of its own. (`blend` is a property of what a shape draws; on a group or an instance it does nothing, and lint reports it as `L218`.) Every instance has its own state machine, springs, particles and random streams (seeded from the document seed and the instance's path).
- **Local space**: inside an instance the origin is the instance's own; `pointer.x`, `pointer.y` and the pointer velocities are the pointer mapped into that local space. `pointer.present`, `pointer.inside`, `pointer.down` and `pointer.idle` are the same everywhere.
- **Inputs go down.** `inputs` maps a component input to a JSON number or boolean (a constant) or, for number and bool inputs, an expression string evaluated in the *parent's* scope on every step. For a trigger input the expression is a condition, and the trigger fires on each step where it turns from false to true. For a string input the value is a template (`"Hello ${name}"`, `"${count:0} new"`) evaluated in the parent's scope. Inputs that are not mapped keep their defaults, and a parent action may drive them: `{ "fire": "s1.pop" }`, `{ "set": { "s1.on": true } }`. A mapping, where present, is applied on every step and therefore wins over `set`. An unknown input or a value of the wrong type is `E192`.
- **Events come up.** An event emitted inside an instance reaches the host with `source` set to the instance's path (`"s1"`, or `"tabs/t2"` when nested). The parent can react with a listener `{ "on": "event", "from": "s1", "name": "done", "do": [ … ] }` (omit `from` to hear any direct child). Such listeners run at the start of the parent's next step: the one-step delay keeps the order of evaluation simple and identical in every engine.
- **Pointer events.** Hit testing is global and front-most first. A listener in the scope that owns the hit shape runs before any listener of an enclosing scope, and unless it sets `pass: true` the enclosing scopes do not receive the event. A parent listener with `target: "s1"` matches when any shape of that instance is hit.
- **Order inside one `advance`**: (1) queued pointer events are dispatched, each listener running in the scope that owns it; (2) the root handles child events from the previous step, then evaluates its layers and bindings; (3) each instance, in document order, receives its mapped inputs — evaluated against the parent's values from this step — and then runs (2) and (3) itself. Events reach the host in the order they were emitted, a parent's before its children's within a step.
- **From the outside**: `value("s1/shape.fill")`, `worldBounds("s1/shape")`, the ids returned by `hitTest` and the `id` of display-list operations use `/`-separated paths. Clips, poses and bindings of a parent cannot target a node inside an instance (`E193`): the component's inputs are its interface.
- **Rest**: §19 applies to every instance separately; the document is settled when all of them and the root are.
- **Limits**: at most 1,000 instances after expansion (`E170`); their nodes count toward the node limit. `E190` is an unknown component in `of`. Lint `L217`: a component that is never placed.
- **Tools**: `inspect` shows instances as subtrees; `sheet --component <name>` renders one component alone, with `--set` addressing its inputs; `describe` prints each component's inputs and events; Studio lists instances in the tree and their layers in the Machine panel.

## 22. Bones, skins and constraints (0.3.0)

A bone is a pivot with a tip. It carries the nodes inside it, bends the paths that name it, and can be placed by a solver instead of by keys.

```json
"nodes": [
  { "id": "arm", "type": "path", "fill": null,
    "d": "M 120 60 L 120 200",
    "stroke": { "color": "#ff8a5c", "width": 40, "cap": "round", "join": "round" },
    "skin": { "bones": ["upperArm", "forearm"] } },
  { "id": "upperArm", "type": "bone", "from": [120, 60], "to": [120, 130], "children": [
    { "id": "forearm", "type": "bone", "to": [120, 200] } ] }
],
"constraints": [
  { "type": "ik", "bones": ["upperArm", "forearm"], "bend": 1,
    "target": { "x": "pointer.x", "y": "pointer.y" }, "spring": { "smooth": 0.1 } }
]
```

### 22.1 Bones

- **A `bone` node** has `from: [x, y]` (the pivot), `to: [x, y]` (the tip) and `children` (any nodes, bones included; optional). Both points are in the bone's parent space, like any child's coordinates: where the bone is drawn. `from` may be omitted when the parent node is a bone; it is then the parent's `to`. The length `|to − from|` must be greater than 0 (`E201`). A bone draws nothing.
- **It is a rigid group.** A bone has `x`, `y`, `rotation` (animatable, default 0), `opacity`, `visible` and `clip`, with the meaning they have on a group whose `origin` is `from`. Its local matrix is `T(x, y) · T(from) · R(rotation) · T(−from)`. It has no scale, no skew, no `origin` and no `blend` (`E102` as a key, `E120` as an animated property; put a group inside the bone to scale what it carries). Children ride it as children of a group do.
- **Bind pose.** `from` and `to` say where the bone lies when its own `x`, `y` and `rotation` are 0. An authored `"rotation": 25` is a pose away from that, exactly like a keyed one, so a limb can be drawn straight and rest bent. The bind pose of a scope is: every bone at `x = y = rotation = 0`, every other node at its authored transform.
- **Child bone.** A bone whose parent node is a bone is a child bone of it.
- **A run of bones.** `{ "id": "tail", "type": "bones", "points": [[x, y], …], "children": […] }` with `N + 1` points (at least 2, no two neighbours equal: `E201`) stands for the bones `tail1 … tailN`: bone `i` goes from point `i − 1` to point `i` and is the only child of bone `i − 1`; `children` ride the last one. A run takes `opacity`, `visible` and `clip`, which go to its first bone, and nothing else. The run's id is not a node: nothing can animate it or aim at it (`E120`, `E112`), and the ids it stands for must be free (`E110`). In a `bones` list of a skin or a constraint, a run's id stands for all its bones in order. Everything below treats the document as if the bones had been written out.
- **Reading the tip.** `value("<bone>.tipX")` and `value("<bone>.tipY")` return the tip in artboard coordinates as of the latest step. They are read-only, like `fitSize` (`E120` when animated).

### 22.2 Skins

`"skin": { "bones": […], "falloff": px, "detail": px, "weights": [[…], …] }` on a `path` node (`E202` on any other node; an emitter's particle cannot be skinned). Only `bones` is required.

- **`bones`**: 1 to 32 bones of the same scope (`E200` when an id is not a bone). The first is the skin's root; every other one must be a child bone of a bone listed before it, and none may be listed twice (`E202`).
- A skinned path is drawn where its bones put its points. With every bone at 0 it is drawn exactly as authored. An open path skins like a closed one: a limb is best drawn as its centre line with a thick round stroke, which bends cleanly at any angle; a filled outline suits shapes that taper and bend gently.

**Preparation, once at load, from the authored `d`:**

1. Normalise `d` (§3).
2. Subdivide, so that a path with few points still bends. Every `L` becomes a cubic with control points at 1/3 and 2/3 of the line. A closed subpath whose last point differs from its start gets its closing edge as such a cubic before the `Z`. Every cubic is then split into `n = min(64, max(1, ceil(len / detail − 1e-9)))` parts of equal parameter range, where `len` is the segment's length in the path's own coordinates, measured as in §3.3 on the normalised segment before any conversion (a line exactly, a cubic by the 16-step rule). The split is De Casteljau: for `k = 0 … n − 2` take the first `1 / (n − k)` of what remains, with `lerp(a, b, t) = a + (b − a)·t`. The result is what the display list carries, so a skinned path has more segments than its `d`. The counts `n` come from the authored `d` only and are reused for every value the `d` later takes.
3. For each point of the result (the `M` point, and both control points and the end point of every cubic), compute its shares.

`falloff` (px, greater than 0) defaults to a quarter of the shortest listed bone. `detail` (px, at least 1) defaults to half the `falloff`, kept between 2 and 8: pieces coarser than the hand-over zone would facet it.

**Shares.** Let `q` be the point in the space of the skin root's parent, in the bind pose. For a listed bone `b`, `in(b)` is the least distance from `q` to the segment `from → to` of `b` or of any listed bone below `b`, and `out(b)` is the least distance to the segment of any listed bone that is neither `b` nor below it. Then `share(b) = smoothstep(0, falloff, out(b) − in(b))`, and 1 when there is no such bone, so the root's share is always 1. In words: a point belongs to the bone it is nearest; past a joint it is handed to the next bone over `falloff` pixels, starting where the next bone becomes the nearer one. Smaller is a crisper joint, larger a softer curve. Shares are continuous in the point's position, and a point exactly between two bones has share 0 of the lower one.

**Explicit weights.** `weights` replaces the automatic shares: one row per point of the subdivided path, in order, each row one weight per listed bone, none negative, summing to 1 within 1e-6 (`E203`, which reports the expected number of rows). A bone's share is the sum of the row's weights for it and for the listed bones below it. `wisp inspect --skin <id>` prints the points and the automatic weights in this form.

**Deformation, every step, after the constraints.** Take the path's current `d` value, subdivide it with the stored counts, and for each point take `q` as above (the bind pose of the nodes, the current point). For each listed bone with a share greater than 0, from the last listed to the first:

`q ← from + R(share · rotation) · (q − from) + share · (x, y)`

with the bone's `rotation`, `x` and `y` of this step. The point is then `P⁻¹ · A · q`, where `A` is the current matrix of the skin root's parent and `P` the path's own, both relative to the scope. If `P` cannot be inverted the path is drawn undeformed.

So a point with shares of only 0 and 1 moves exactly as a child of its bone would, and a point being handed over takes that share of the next bone's turn about its pivot, which keeps its distance to the joint: a bend keeps the limb's thickness at any angle. The path's own transform, and those of ancestors it does not share with its bones, do not move its points (lint `L222`).

An engine may keep the points of the previous step when the bones' `x`, `y` and `rotation`, the matrix `P⁻¹ · A` and the path's `d` are all unchanged: the result is the same.

Fill, stroke, trim (§3.3), clipping, bounds and hit testing use the deformed segments. Gradients stay in the path's coordinates and do not bend. `value("arm.d")` is the undeformed value. Every value that drives the `d` of a skinned path, in a key, a pose or a blend, must normalise to the structure of the authored `d` (`E204`); this is stricter than `E130`/`E135`.

### 22.3 Constraints

`constraints` is a list at the top level and in a component. Each entry has a `type`, `bones`, and an optional `mix` (a number or an expression, default 1, clamped to 0..1; not finite counts as 0). They are solved in document order after the bindings (§22.4) and write the `rotation` of their bones.

**`ik`** places one bone (aim) or two (a limb) so that the tip of the last reaches a target.

| Key | Meaning |
| --- | --- |
| `bones` | one bone, or two where the second is a child bone of the first (`E205`). A bone may be in one `ik` only (`E205`). |
| `target` | a node id in the same scope: its `origin` point (what `wx`/`wy` report: a bone's pivot, a text's `at`, otherwise `origin`), as placed by this step's layers, bindings and earlier constraints (`E112` unknown; `E206` when it is one of the bones or inside the first). Or `{ "x": expr, "y": expr }` in the scope's coordinates, such as `pointer.x`, `pointer.y`. |
| `bend` | `1` or `-1`: the sign of the second bone's turn relative to the first (1 is clockwise). Default: the sign the two bones have as drawn, or 1 when they are drawn in line. |
| `spring` | optional (§7 springs): the target's x and y each follow through it, in the scope's coordinates. It follows whatever `mix` is. |
| `soften` | px, default 0: ease into full reach over this distance instead of straightening abruptly. |
| `mix` | how much of the solved pose to take over the animated one. |

The solve, with this step's values, in the space of the first bone's parent. Names: `U` the first bone, `V` the second.

- `R₀ = from_U + (x_U, y_U)`. For two bones `a = from_V + (x_V, y_V) − from_U` and `b = to_V − from_V`; for one bone `a = to_U − from_U`. `L₁ = |a|`, `L₂ = |b|` (0 for one bone), `α₁ = atan2(a)`, `α₂ = atan2(b)`, reach `R = L₁ + L₂`. Lengths are `sqrt(x·x + y·y)`.
- `v = T − R₀` for the target point `T`. **Target on the pivot:** if `|v| < 0.001·R` then `v ← v + (0.001·R − |v|) · f`, where `f` is the unit vector from `R₀` to the tip in the animated pose (the first bone's direction when that is shorter than 1e-9). So a target exactly on the shoulder aims along the animated pose instead of in a direction decided by rounding. `d = |v|`, `γ = atan2(v)`.
- One bone: `ik_U = deg(γ − α₁)`.
- Two bones. **Out of reach, and too close:** with `s = soften`, if `s > 0` and `d > R − s` then `d ← R − s · exp(−(d − (R − s)) / s)`; then `d ← clamp(d, |L₁ − L₂| + 1e-6·R, R − 1e-6·R)`. A target beyond reach therefore gets the limb pointed at it, and the limb is never exactly straight or exactly folded: the margin keeps the elbow's position from depending on the last bit of `d` (at full reach the elbow sits `L₁·sqrt(2e-6)` to the bend side, 0.11 px for an 80 px bone). `A = acos(clamp((L₁² + d² − L₂²) / (2·L₁·d), −1, 1))`, `B = acos(clamp((L₁² + L₂² − d²) / (2·L₁·L₂), −1, 1))`, `ik_U = deg(γ − bend·A − α₁)`, `ik_V = deg(α₁ + bend·(π − B) − α₂)`.
- Each bone then gets `rotation ← r + mix · wrap(ik − r)`, where `r` is its animated rotation and `wrap(δ) = δ − 360·floor((δ + 180) / 360)`: the shorter way round from the animated pose.
- The constraint does nothing on a step where `mix` is 0, where the target is not finite, where the parent's matrix cannot be inverted, where `L₁` is below 1e-9 (one bone), or where `min(L₁, L₂) ≤ 1e-6·R` (two bones). The last test is what keeps the clamp above well formed: past it the lower bound is always below the upper one.

**`follow`** makes a run of bones trail whatever moves them: tails, hair, ears, antennae. `{ "type": "follow", "bones": […], "spring": {…}, "gain": 1, "mix": 1 }`, each bone a child bone of the one before it (`E207`); `spring` is required. For each bone in order, let `O` be its pivot and `T` its tip in artboard coordinates, from this step's values including what this constraint already wrote to the bones before it. A point `P` follows `T` through the spring, x and y separately, in the fixed substeps (§7); it starts on `T`. Map `O`, `T` and `P` into the space of the bone's parent (the inverse of the parent's artboard matrix; the bone is skipped when that cannot be inverted). With `t = T − O` and `p = P − O` there, the bone gets `rotation += mix · gain · deg(atan2(t.x·p.y − t.y·p.x, t.x·p.x + t.y·p.y))`, and nothing when `|p| < 1e-9`. At rest `P` is on `T` and nothing is added. Each bone trails the one before it, so the lag grows toward the tip. A critically damped spring (`smooth`) gives a soft drag; an underdamped one makes the run whip.

**`wave`** runs a travelling wave down a run of bones: tentacles, flags, a wagging tail. `{ "type": "wave", "bones": […], "amp": 8, "freq": 1.2, "spread": 0.2, "phase": 0, "mix": 1 }`, bones as for `follow`. Bone `i` (from 0, of `n`) gets `rotation += mix · ampᵢ · sin(2π · (freq · time − i · spread + phase))`. `amp` is degrees, a number or `[root, tip]` with `ampᵢ = lerp(root, tip, i / (n − 1))` (`root` when `n` is 1); `freq` is in Hz, at least 0; `spread` is turns of delay per bone, default `1 / n` (one wavelength along the run); `time` is the instance time, as `time` in an expression.

### 22.4 Order, state and rest

- **Order inside a scope's step** (§7, §21): layers; bindings; **constraints, in document order**; world transforms, **skins**, text layout; then the scope's instances. Hit testing on the next step uses the deformed geometry.
- **Nothing accumulates.** Every step starts again from the layer and binding output, as bindings do (§7). Only springs carry state.
- **What reads see.** A constraint reads property values as left by the layers, the bindings and the constraints before it, and node positions computed from those values in this step (not the previous step's, which is what `wx()` returns). Its expressions (`mix`, a target's `x` and `y`) are evaluated when it runs, and `prop()` in them reads those same values. `prop("forearm.rotation")` in a binding is the value before any constraint; in `when`, `speed` and `weight` on the next step, and in `value()`, it is the solved value. A text template reads the solved value. One consequence: a binding with `output: "lag"` cannot trail a bone that a constraint places, because it runs first and sees the animated value; `follow` is the tool for that.
- **Continuity.** A rotation written by a constraint is an animated property: the continuity check (§10, `L210`) records it, modulo 360° like any rotation.
- **`advance(0)` and construction** run the constraints and the skins with no spring integrated; a spring with no state yet starts on its target.
- **Rest (§19).** Rule 5 also covers each `ik` target spring and each `follow` spring (per axis, as for a binding's spring). Rule 7 also covers the expressions of a constraint, and a `wave` whose `mix` and `freq` are both not 0 reads the clock. Rule 8 also covers every rotation a constraint writes. `awake()` adds, per constraint in order, whichever apply of: `ik upperArm: target spring` or `follow tail1: spring`; `wave tail1`; `ik upperArm reads time` (or what else it reads); `ik upperArm: still moving`. The name is the first bone's.
- **Components.** Bones, skins, targets and constraints belong to one scope and resolve their ids inside it; nothing crosses an instance boundary (`E193`). A target's `x` and `y` are in the scope's own coordinates, where `pointer.x` and `pointer.y` already are (§21).

### 22.5 Determinism

Engines must produce the same display list within 1e-9. The formulas above are written in the order they are computed. Lengths and distances are `sqrt(x·x + y·y)`, never a library `hypot`. The distance from `q` to a segment `a → b` is `|q − a − t·(b − a)|` with `t = clamp(((q − a)·(b − a)) / ((b − a)·(b − a)), 0, 1)`; `smoothstep(0, f, x)` is `u·u·(3 − 2·u)` with `u = clamp(x / f, 0, 1)`. A count derived from a length uses `ceil(x − 1e-9)`. `sin`, `cos`, `atan2`, `acos` and `exp` may differ in the last bit between engines; the margins in §22.3 exist so that such a difference never grows past the tolerance.

### 22.6 Tools

- `render` and `sheet` take `--bones`: every bone is drawn over the picture from its pivot (a dot) to its tip, with its id, and every `ik` target (after its spring) as a cross, joined by a line to the tip that reaches for it. While the `mix` of an `ik` is 0 its cross is faint and has no line. The overlay is never part of the display list.
- `inspect` lists bones (pivot and tip in artboard coordinates, length, rotation), skins (bones, `falloff`, `detail`, points, segments) and constraints with the rotations they give and `mix` as evaluated. For an `ik` it adds, in artboard pixels: where the target is after its spring (`targetAt`), its `distance` from the first pivot, the `reach`, the `gap` left between the tip and the target, which case applies (`clamped`: `"reach"` beyond full reach, `"fold"` closer than the two bones can fold, `"pivot"` on the pivot, or `null`), and with a `spring` how far the target still is from where it is heading (`springLag`). These are measured on the bones as drawn, so under a parent that is scaled unevenly or skewed they describe the picture and not the solve. For a `follow` it adds each tip's `lag`. `inspect --skin <id>` prints every point of the subdivided path with its weight per bone; with `--json` the rows are exact and can be used as `weights`.
- `describe` says which bones exist, which paths they bend and what each constraint does. `schema` covers `bone`, `bones`, `skin` and the constraints. A sim `expect.values` accepts `<bone>.tipX` and `tipY`.
- Studio draws the same overlay with its bounds overlay. The instance has two optional methods for tools: `bones()` (id, pivot and tip of every bone in artboard coordinates, and its parent bone) and `constraints()` (for each constraint its scope, index, type, bones and `mix` as evaluated and clamped to 0..1; for an `ik` its `target` after its spring and, with a `spring`, the `goal` the target is heading for; for a `follow` the `followers`, one point per bone; all points in artboard coordinates). An engine built only to play, such as the web player, may leave both out.
