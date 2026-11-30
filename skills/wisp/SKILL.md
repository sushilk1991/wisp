# Wisp authoring guide — Wisp format 0.1 · spec revision 0.2.4

Wisp is vector artwork, timeline clips, a layered state machine and pointer interactivity in **one
JSON file** (`*.wisp.json`), played by a small deterministic runtime. Rest is identity: every node
draws where you authored it, and animation is **offsets from rest**. You author text, never pixels.

You cannot see. So the loop is not "write JSON until it validates" — it is:

```
write → wisp validate → wisp lint → wisp sim --script → wisp sheet / wisp render → LOOK → fix
```

**Validation proves nothing about how it looks.** A document can pass `validate` and `lint` and still
be lifeless, popping or broken. You must run a sim script with `expect` steps *and* look at a contact
sheet (`wisp sheet --states`) before you call anything done.

All commands run from the repo root of the package: `pnpm wisp <command> <file> …`. Every command
takes `--json` and prints one JSON object; exit code 0 = ok, 1 = errors or failed expectations,
2 = usage.

---

## 1. Mental model (one screen)

- **Rest is identity.** `x`, `y`, `rotation` (deg, clockwise), `scaleX/y`, `skewX` (deg), `opacity`
  default to no-op values and the artwork is drawn where it was authored. A document with no clips
  renders its rest pose.
- **Rotation is numeric inside clips, shortest-path in crossfades.** Keyframes inside a clip
  interpolate numerically (`-167` and `193` end in the same pose, so choose the number for the
  *direction of travel*, spec §3.1). Crossfades between states shift the snapshot by whole turns so
  `rotation` takes the shortest angular path (0.1.8, spec §5.2; a one-shot 360° spin settles to 0°
  without unwinding).
- **Layers compose in order.** Layer 1 runs first; later layers see its output as *underlying*
  value `U`. `override` (default) replaces, `add` adds numeric offsets on top.
- **States drive only what they name.** A state that does not drive `head.x` does not zero it — the
  layer stops writing, and the property returns to `U` **by itself**, blended over the transition.
  Never author "reset" keys.
- **Bindings run after all layers.** They add pointer-driven motion on top, with springs for lag.
- **Triggers last exactly one step.** `fire()` (host or action) makes a trigger readable for the
  *next* step only, for every layer, and it fires at most one transition per layer. A transition
  consumes only the triggers its `when` actually read as true on the evaluation that made it fire, so
  `ready || t` firing on `ready` leaves `t` for the next evaluation.
- **Everything is deterministic.** Same document + seed + same `advance` steps and pointer calls ⇒
  identical frames. Randomness (`after` ranges, emitters, `rand()`, `noise`) comes from seeded
  streams keyed by layer / node id, so adding a node never shifts another node's particles.
- **Pointer events queue** and are dispatched at the start of the next step, each at its own
  coordinates; consecutive moves collapse to one.

---

## 2. A complete minimal document

Copy this, rename things, grow it. It is valid as-is (320×240 artboard, one breathing ball that
leans toward the pointer).

```json
{
  "wisp": "0.1",
  "name": "hello",
  "description": "A ball that breathes and follows the pointer.",
  "artboard": { "width": 320, "height": 240, "background": "#fff6e8" },
  "nodes": [
    {
      "id": "ball", "type": "group", "origin": [160, 130],
      "children": [
        { "id": "ballBody", "type": "ellipse", "cx": 160, "cy": 130, "rx": 44, "ry": 44, "fill": "#ff8a5c" },
        { "id": "ballShine", "type": "ellipse", "cx": 146, "cy": 114, "rx": 12, "ry": 9, "fill": "#ffffffaa" }
      ]
    }
  ],
  "clips": {
    "breathe": {
      "duration": 2, "loop": "loop",
      "tracks": {
        "ball.scaleY": [
          { "t": 0, "v": 1 },
          { "t": 0.85, "v": 1.04, "ease": "inOutSine" },
          { "t": 2, "v": 1 }
        ],
        "ball.scaleX": [
          { "t": 0, "v": 1 },
          { "t": 0.85, "v": 0.98, "ease": "inOutSine" },
          { "t": 2, "v": 1 }
        ]
      }
    }
  },
  "machine": {
    "layers": [
      { "name": "base", "initial": "idle", "states": { "idle": { "clip": "breathe" } } }
    ]
  },
  "bindings": [
    { "target": "ball.x", "expr": "lookX(\"ball\", 16, 240)", "mode": "add", "spring": { "smooth": 0.18 } }
  ]
}
```

Notes: `origin` is the pivot in local space (like CSS `transform-origin`), and it is also the point
`wx`/`wy`/`lookX` measure from. `ball.x` in a binding is an offset added to the authored position.

**A group's `x`/`y` move it; `origin` does not.** `origin` only picks the pivot for
`rotation`/`scale`/`skew` and the point `wx`/`wy`/`lookX` measure from — it never translates anything,
so a row of pages authored with `origin: [390, 0]` and no `x` sits exactly where a row with no
`origin` does: everything on top of everything. `validate` and `lint` do not notice overlapping
`text` nodes, so after moving a group, confirm with `wisp inspect` that the child `bounds` are apart
before blaming the layout keys.

---

## 3. Format reference

Everything below is exact — copy names verbatim. The normative types are `src/core/types.ts`.

### 3.1 Root

| Key | Type | Required | Meaning |
|---|---|---|---|
| `wisp` | `"0.1"` | yes | format version |
| `name` | string | yes | document name |
| `description` | string | no | what it is and how to drive it (agents read this first) |
| `artboard` | `{width, height, background?}` | yes | pixels; `background` is a color or `null` |
| `palette` | `{"name": color}` | no | `$name` references for colors |
| `fonts` | `{"name": {"data": base64}}` | no | embedded TrueType (`glyf`) fonts for `text` nodes (0.2 preview, §8.5) |
| `nodes` | node[] | yes | draw order: **first is furthest back** |
| `poses` | `{name: pose}` | no | reusable partial property maps |
| `clips` | `{name: clip}` | no | timelines |
| `machine` | machine | no | layers, inputs, listeners |
| `bindings` | binding[] | no | expression-driven properties, after the machine |

### 3.2 Nodes

All nodes share: `id` (unique, `/^[A-Za-z_][A-Za-z0-9_]*$/`), `type`, `x`, `y`, `rotation`,
`scaleX`, `scaleY`, `skewX`, `origin` `[ox, oy]`, `opacity` 0..1, `visible`, `clip` (id of a shape
node), `blend` (canvas composite mode), `note`.

| `type` | Extra fields |
|---|---|
| `group` | `children: node[]` |
| `path` | `d` (SVG path data, `MmLlHhVvCcSsQqTtAaZz`), `fill`, `stroke`, `fillRule`, `shadow` |
| `ellipse` | `cx`, `cy`, `rx`, `ry`, `fill`, `stroke`, `fillRule`, `shadow` |
| `rect` | `cx`, `cy`, `width`, `height`, `radius` (center-based, like `ellipse`) |
| `text` | `text` (supports `${expr}` / `${expr:N}` templates), `font` (key of `fonts`), `size` (animatable), `at` `[x, y]` (baseline anchor, default `origin`), `align` (`left`\|`center`\|`right`), `letterSpacing` (animatable), `lineHeight`, `fill`, `stroke`, `shadow` (always `"nonzero"`; no `fillRule`) — 0.2 preview (§8.5) |
| `emitter` | `particle` (a path/ellipse/rect **without** `id`), `colors` (optional `Color[]`: each particle takes one at spawn as its solid fill), `rate`, `max`, `life`, `speed`, `angle`, `spawnX`, `spawnY`, `gravity`, `drag`, `spin`, `scaleOverLife`, `opacityOverLife` |

Paint: `fill` (color, gradient `{"type":"linear"|"radial", …, "stops":[{"offset":0,"color":"#fff"}]}`,
or `null`), `stroke` `{color, width, cap?, join?, dash?, trimStart?, trimEnd?, trimOffset?, dashOffset?}` (§4.14), `shadow` `{color, blur, x?, y?}`, `fillRule`
`"nonzero"|"evenodd"`. Colors: `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`, `"$paletteName"`.
Emitter ranges are a number or `[min,max]`; `angle` is degrees (0 = +x, 90 = +y = **down**), `gravity`
is `[gx,gy]` px/s².

### 3.3 Animatable properties (everything else is static)

| Property | Interpolation |
|---|---|
| `x`, `y`, `rotation`, `scaleX`, `scaleY`, `skewX`, `opacity` | linear in value (`rotation` numeric inside clips, shortest-path across crossfades — §1, §8.2) |
| `scale` | alias writing `scaleX` and `scaleY` |
| `cx`, `cy`, `rx`, `ry`, `width`, `height`, `radius` | linear |
| `size`, `letterSpacing` (`text` nodes) | linear (0.2 preview, §8.5) |
| `d` | morph: both paths must normalise to the same segment sequence (`E130` inside a clip, `E135` across states joined by a transition) |
| `fill`, `stroke.color` | linear in sRGB, solid colors only |
| `fill.stops.<i>.color`, `fill.stops.<i>.offset`, `fill.x1`/`y1`/`x2`/`y2`, `fill.cx`/`cy`/`r`/`fx`/`fy` | linear (animated gradient parts, 0.1.8 — paint kind and stop count stay fixed, `E137` on mismatch, §8.1) |
| `stroke.width`, `stroke.trimStart`, `stroke.trimEnd`, `stroke.trimOffset`, `stroke.dashOffset` | linear (trim: fractions of path length, §4.14) |
| `visible` | **stepped**: holds the previous key until the next; in a crossfade it takes the destination value as soon as the transition fires |
| `<emitter>.rate` | linear |

Static (targeting them is `E120`): `origin`, paint kind and gradient stop count, `clip`, `blend`,
`shadow`, `text` string / `font` / `at` / `align` / `lineHeight`, and all other emitter settings.

### 3.4 Poses and clips

Pose: `{ "$extends"?: "otherPose", "<nodeId>.<prop>": value, … }`.

Clip:

| Key | Type | Meaning |
|---|---|---|
| `duration` | seconds > 0 | clip length |
| `loop` | `"loop"` (default) `"once"` `"pingpong"` | playback mode |
| `tracks` | `{ "<nodeId>.<prop>": key[] \| value }` | a bare value is a constant track |
| `poses` | `{t, pose, ease?}[]` | expand to keyframes for every property the pose names |
| `osc` | `{ "<prop>": osc \| osc[] }` | additive, numeric only |
| `oscEnvelope` | `{in?: seconds, out?: seconds}` | fade oscillator amplitude in at entry / out at the end of a `once` clip |
| `events` | `{t, name, data?}[]` | fired when playback crosses `t` |
| `note` | string | free text |

Keyframe: `{ "t": seconds, "v": value, "ease"?: ease }`. `ease` shapes the segment **arriving** at
that key (default `"inOutSine"`). Sampling is right-continuous: at exactly `t` you get that key; with
`"hold"` the previous key's value holds over `[tPrev, t)`; before the first key the first value
holds, after the last the last value holds.

Oscillator: `{ "wave"?: "sine"|"triangle"|"square"|"saw"|"noise", "amp": n, "freq": Hz, "phase"?: 0..1,
"bias"?: n }`. Value is `bias + amp·wave(2π(freq·τ + phase))` where `τ` is **seconds since the state
was entered** — it never wraps, so a looping clip has no oscillator seam.

Easings: `"linear"`, `"hold"`, or `(in|out|inOut)(Sine|Quad|Cubic|Quart|Expo|Back|Elastic|Bounce)`
e.g. `"outBack"`, `"inOutSine"`, or a cubic-bezier array `[x1, y1, x2, y2]` e.g. `[0.34, 1.56, 0.64, 1]`.

### 3.5 Machine

```json
"machine": {
  "inputs": { "mood": {"type":"number","default":0,"min":0,"max":1},
              "on": {"type":"bool","default":false},
              "boop": {"type":"trigger"} },
  "layers": [ { "name": "base", "mode": "override", "initial": "idle",
                "states": { … }, "transitions": [ … ] } ],
  "listeners": [ { "on": "click", "target": "face", "do": [{ "toggle": "on" }] } ]
}
```

Inputs: `{"type":"bool","default"?,"note"?}`, `{"type":"number","default"?,"min"?,"max"?,"smooth"?,"note"?}`
(`smooth` puts a critically damped spring on the input itself — §8.3), `{"type":"trigger","note"?}`
(`note` is printed by `wisp describe`).

State: **at most one** of `clip`, `pose` or `blend` (1D: `{"input":"energy","clips":[{"clip":"lo","at":0},{"clip":"hi","at":1}]}`)
— two of them is `E103`; use a second layer instead. Plus `speed` (number or expression),
`onEnter`/`onExit` actions, `note`. A state with none of clip/pose/blend drives nothing ("rest").

Transition: `from` (state name, list, or `"*"` = any state except `to`), `to`, and **at least one**
of `when` (expression), `after` (seconds or `[min,max]` — seeded random redraw on each entry),
`onDone` (`true`, requires a `once` clip, else `E147`). Present conditions **combine with AND**:
`{after: 1.8, when: "password"}` fires only once 1.8 s have passed *and* `password` is true — use
it for "peek only while still covering" or to guard a blink with `when: "!password"`. Optional
`duration` (crossfade seconds, default 0.2) and `ease` (default `inOutSine`). The 0.2 default is
most of a sub-0.3 s clip: short one-shots (blinks) must set `duration` explicitly or the crossfade
eats the clip (§4.2).

Actions: `{"fire": triggerName}`, `{"set": {"input": value | "expression"}}`, `{"toggle": boolInput}`,
`{"emit": eventName, "data"?: any}`.

Listeners: `on` is `pointerdown`, `pointerup`, `click`, `pointerenter`, `pointerleave`,
`pointermove`; `target` is a node id (omit ⇒ the whole artboard; an emitter is `E148`); optional
`when` expression; optional `pass: true` to let the next listener under the pointer also fire.

### 3.6 Expressions

Used in `when`, `speed`, `weight`, binding `expr`, and `set` values. Names: any input, `time`, `dt`,
`pointer.x`, `pointer.y`, `pointer.present`, `pointer.inside`, `pointer.down`, `pointer.vx`,
`pointer.vy`, `pointer.speed`, `pointer.idle`, and inside transitions `state.time`, `state.loops`,
`state.done`. `pointer.present` is true from the first pointer event until the host calls leave
("someone is there"); `pointer.inside` is present **and** within the artboard rectangle. With
window tracking, `inside` is false over page UI while the user is still there — "went away" logic
must use `present` (§4.13). After leave, `pointer.x/y` keep their last values and `pointer.idle`
keeps counting; a touch ending is only a `pointerup`, never a leave.
Operators: `+ - * / %`, `< <= > >= == !=`, `&& || !`, `a ? b : c`, `( )`. Booleans are 1/0.

Functions: `min max clamp(x,lo,hi) abs sign floor ceil round sqrt pow sin cos tan atan2 deg rad
lerp(a,b,t) map(x,a,b,c,d) smoothstep(e0,e1,x) step(e,x) dist(x1,y1,x2,y2) noise(x)` plus
`is("layer","state")`, `mix("layer","state")`, `wx("node")`, `wy("node")`,
`lookX("node",maxOffset,falloff)`, `lookY(…)`,
`aimX("node",targetX,targetY,maxOffset,falloff)`, `aimY(…)`,
`prop("node.prop")`, `rand()` (actions only, `E151`).

`prop("head.rotation")` is the *current* numeric value of a property: inside a binding it sees the
layers and every earlier binding of this step; inside `when`/`speed`/`weight` it is the previous step's
final value. Non-numeric paths (`prop("mouth.fill")`) are `E152`. Node ids and property paths in
functions are quoted. `prop()`, `output: "lag"` and `gain` (§3.7, §4.85) are current since spec
0.1.2; the current normative revision is 0.2.4 (see the version line at the
top of this guide).

`wx/wy/lookX/lookY` read the **previous step's** world transforms, so they never depend on this
step's own writes. `lookX`/`lookY` are the x and y of **one** vector of length
`maxOffset · smoothstep(0, falloff, distance)`, so a pupil driven by both stays inside a circle of
radius `maxOffset`. `aimX`/`aimY` are the same vector toward **any** artboard point instead of the
pointer — a text caret (`aimX("pupilL", 96 + 288 * caret, 320, 10, 260)`, §4.15), another node
(`aimX("eyeL", wx("ball"), wy("ball"), 6, 200)`), or a blend of targets; `lookX(n, m, f)` is
exactly `aimX(n, pointer.x, pointer.y, m, f)`. Both measure from the node's `origin`, so the node
(or its group) needs `origin` at the point that should do the looking.

### 3.7 Bindings

```json
{ "target": "head.rotation", "expr": "lookX(\"head\", 14, 300)",
  "mode": "add", "weight": "1", "spring": { "smooth": 0.16 }, "clamp": [-14, 14] }
```

`mode`: `"add"` (default, `value += r·k`), `"set"` (`value = lerp(value, r, k)`), `"mul"`
(`value *= lerp(1, r, k)`). `output`: `"value"` (default) applies the spring's position; `"lag"` applies
`s − g`, how far the spring trails its target — the follow-through signal (requires `spring`). `gain`
(default 1) multiplies the result. `weight` is an expression, default 1. `spring` is
`{stiffness, damping, mass?}` or `{smooth: T}` (critically damped, ~63% of a step in `T` seconds;
start at rest on the first target). `clamp: [lo, hi]` bounds the expression value `g` **before** the
spring (not the post-spring `lag`/`gain` output — SPEC §7). Bindings run in document order and see
earlier bindings' writes. Numeric targets only (`E160`).

**Springs are smooth by construction, so `L210` does not limit their peak speed.** A `{smooth: T}`
follow peaks at roughly `distance / T` per second, and that peak is spread over many frames — a
spring that carries a strip 390 px across the screen in 0.3 s passes `--check-continuity` (§5). What
the check catches is a *pop*: a value that steps, even when the step is smeared over two or three
frames. If you want a long-travel follow to read well, tune
`T` by eye (pupils travel ~20 px and love `T: 0.06`; a caret bar that can jump 288 px reads better at
`T ≈ 0.28`) and confirm with a sim that makes the full jump. Do not raise `T` to satisfy a per-frame
limit that no longer applies.

### 3.8 Runtime and tools

`createInstance(doc, {seed})` → `advance(dt)`, `setInput`, `getInput`, `smoothedInput?`, `fire`,
`pointerMove/Down/Up/Leave`, `pointerCancel()` (spec 0.1.9 — browser `pointercancel` / cancelled
touch: clears the press with no click and no pointer movement), `states()`, `layer(name)`,
`forceState`, `on(type, cb)`, `displayList()`, `value(path)`, `worldBounds(id)`, `hitTest(x, y)`. Events: `event`, `statechange`,
`input`. Full signatures and engine limits (§17 / `E170`) are in `docs/FORMAT.md`. Before guessing a
key name, ask the CLI: `pnpm wisp schema [--search text]` lists every key with type, default and
animatable flag; `pnpm wisp typegen <file> -o out.d.ts` generates the TypeScript host contract
(inputs, triggers, layers, states) for a document. `pnpm wisp --help` is the current command list
(`export --html`, `record`, `diff`, `text`, `font embed`, `dev`, `mcp`, …).

## 4. Recipes

Copy, then adapt ids to your document. Numbers come from the project's animation craft sheet (timings
that read well at 60 fps).

### 4.1 Breathe (living hold)

Cycle 1.6–2.4 s, inhale ~42% of the cycle, belly `scaleY +3–6%` with `scaleX +2–4%`, head lagging
~0.10 s. Never linear.

```json
"clips": {
  "breathe": {
    "duration": 2.0, "loop": "loop",
    "tracks": {
      "torso.scaleY": [ { "t": 0, "v": 1 }, { "t": 0.84, "v": 1.045, "ease": "inOutSine" }, { "t": 2.0, "v": 1 } ],
      "torso.scaleX": [ { "t": 0, "v": 1 }, { "t": 0.84, "v": 0.985, "ease": "inOutSine" }, { "t": 2.0, "v": 1 } ],
      "head.y":       [ { "t": 0, "v": 0 }, { "t": 0.94, "v": -3, "ease": "inOutSine" },  { "t": 2.0, "v": 0 } ],
      "head.rotation":[ { "t": 0, "v": 0 }, { "t": 0.94, "v": 2, "ease": "inOutSine" },   { "t": 2.0, "v": 0 } ]
    }
  }
}
```

The head keys peak 0.10 s after the torso's (0.84 → 0.94): that *is* the lag.

### 4.2 Blink at a random interval

Two states: `open` holds, `blink` plays a 0.22 s `once` clip, then `onDone` returns to `open`; the
return transition's `after` redraws a new 2.5–5.5 s delay each time.

```json
"clips": {
  "blink": {
    "duration": 0.22, "loop": "once",
    "tracks": {
      "lidUp.scaleY": [ { "t": 0, "v": 1 }, { "t": 0.07, "v": 0.12, "ease": "inQuad" }, { "t": 0.11, "v": 0.12 }, { "t": 0.22, "v": 1, "ease": "outSine" } ],
      "lidLow.scaleY":[ { "t": 0, "v": 1 }, { "t": 0.11, "v": 1.6, "ease": "inQuad" },                     { "t": 0.22, "v": 1, "ease": "outSine" } ],
      "brow.y":       [ { "t": 0, "v": 0 }, { "t": 0.11, "v": 1.5 },                                       { "t": 0.22, "v": 0 } ]
    }
  }
},
"machine": {
  "layers": [ { "name": "face", "initial": "open",
    "states": { "open": {}, "blink": { "clip": "blink" } },
    "transitions": [
      { "from": "open",  "to": "blink", "after": [2.5, 5.5], "duration": 0.06 },
      { "from": "blink", "to": "open",  "onDone": true,       "duration": 0.06 }
    ] } ]
}
```

Close 0.07 s with `inQuad`, a 0.04 s hold, then a slower 0.11 s `outSine` open. The lids are separate
shapes above the eye; scale their `scaleY` with `origin` at the lid's outer edge. (No lid shapes?
Scale the whole eye group's `scaleY` around the eye centre instead — same track, same numbers.)

Three traps, all from real use:

- **The two `duration: 0.06` are load-bearing.** The default crossfade is 0.2 s — nearly the whole
  0.22 s clip — so omitting them blends the blink toward its own end and the eyes only about
  half-close in real playback. And `sheet --states` will not warn you: it *forces* the state, so
  the sheet row shows a full blink either way. Verify blink depth through a real transition: a
  `sim` snapshot, `inspect`, or a value `expect` (`eye scaleY < 0.4` mid-blink — the seeded
  `after` makes the timing findable in the sim trace).
- **This blink is faster than the per-frame limits, and that is allowed.** A 0.07 s `inQuad` close
  of ~0.9 scale peaks around 0.3–0.4 per frame; `L210` flags a change only when it is also more than
  2.5× the neighbouring frames (§5), and a smooth four-frame close is not abrupt, so the blink
  passes with no exemption. That is why this recipe does not declare one: an exemption is for a
  deliberate *jump*, not for a fast eased move. Keep every keyframe segment
  ≥ 2 frames (0.034 s) or `L202` fires.
- **Guard it when something covers the eyes.** Conditions combine with AND (§3.5), so
  `{ "after": [2.5, 5.5], "when": "!password" }` simply defers the blink until the hands come
  down. Without the guard it still runs — invisibly — under the hands.

### 4.3 Eyes that follow the pointer (clipped to the eye)

```json
"bindings": [
  { "target": "pupilL.x", "expr": "lookX(\"pupilL\", 9, 260)", "mode": "add", "spring": { "smooth": 0.06 } },
  { "target": "pupilL.y", "expr": "lookY(\"pupilL\", 9, 260)", "mode": "add", "spring": { "smooth": 0.06 } },
  { "target": "pupilR.x", "expr": "lookX(\"pupilR\", 9, 260)", "mode": "add", "spring": { "smooth": 0.06 } },
  { "target": "pupilR.y", "expr": "lookY(\"pupilR\", 9, 260)", "mode": "add", "spring": { "smooth": 0.06 } }
]
```

Eye radius 30 ⇒ `maxOffset` 9 is 30% of the radius, inside the craft sheet's ±18–25% plus lid
coverage. Pupils saccade fast: `smooth: 0.06`, not 0.2. Put `"clip": "eyeWhiteL"` on the pupil group
so the pupil can never leave the sclera (`E112` if the clip id is wrong).

### 4.4 Head and body follow with lag ("eyes lead the head")

```json
"bindings": [
  { "target": "head.rotation", "expr": "lookX(\"head\", 12, 320) * 0.6",  "mode": "add", "spring": { "smooth": 0.16 }, "clamp": [-12, 12] },
  { "target": "head.x",        "expr": "lookX(\"head\", 8, 320)",         "mode": "add", "spring": { "smooth": 0.16 } },
  { "target": "torso.rotation","expr": "lookX(\"head\", 12, 320) * 0.25", "mode": "add", "spring": { "smooth": 0.30 }, "clamp": [-5, 5] }
]
```

Torso is 25% of the head amplitude and its spring is ~2× slower (0.30 vs 0.16): that gives the
0.10–0.18 s cascade from the sheet. Both read the same `lookX`, so they agree in sign; only the lag
differs.

### 4.5 Squash and stretch (volume preserving)

```json
"squash": {
  "duration": 0.5, "loop": "once",
  "tracks": {
    "body.scaleY": [ { "t": 0, "v": 1 }, { "t": 0.10, "v": 0.80, "ease": "inQuad" }, { "t": 0.26, "v": 1.12, "ease": "outBack" }, { "t": 0.5, "v": 1 } ],
    "body.scaleX": [ { "t": 0, "v": 1 }, { "t": 0.10, "v": 1.25, "ease": "inQuad" }, { "t": 0.26, "v": 0.92, "ease": "outBack" }, { "t": 0.5, "v": 1 } ]
  }
}
```

`scaleX · scaleY ≈ 1` at every key (0.80·1.25 = 1.0, 1.12·0.92 ≈ 1.03). Put `origin` at the bottom of
the body so it squashes onto the floor instead of floating.

### 4.6 Anticipation and overshoot

```json
"hop": {
  "duration": 0.7, "loop": "once",
  "tracks": {
    "body.y": [ { "t": 0, "v": 0 }, { "t": 0.12, "v": 10, "ease": "inOutSine" }, { "t": 0.34, "v": -40, "ease": "outQuad" }, { "t": 0.52, "v": 0, "ease": "inQuad" }, { "t": 0.62, "v": 4, "ease": "outBack" }, { "t": 0.7, "v": 0 } ],
    "body.rotation": [ { "t": 0, "v": 0 }, { "t": 0.12, "v": -6 }, { "t": 0.34, "v": 8, "ease": "outQuad" }, { "t": 0.7, "v": 0 } ]
  }
}
```

Down 10 px first (anticipation, 0.08–0.17 s), then overshoot past rest on the way down (0.10 s) and
settle. `outBack` on the arrival key does the overshoot for you.

### 4.7 Head shake "no"

```json
"shake": {
  "duration": 0.72, "loop": "once",
  "tracks": {
    "head.rotation": [
      { "t": 0,    "v": 0 },
      { "t": 0.08, "v": -8,  "ease": "inQuad" },
      { "t": 0.25, "v": 18,  "ease": [0.22, 1, 0.36, 1] },
      { "t": 0.42, "v": -15, "ease": [0.22, 1, 0.36, 1] },
      { "t": 0.57, "v": 9,   "ease": [0.22, 1, 0.36, 1] },
      { "t": 0.72, "v": 0,   "ease": "outSine" }
    ],
    "hair.rotation": [ { "t": 0, "v": 0 }, { "t": 0.16, "v": -10 }, { "t": 0.33, "v": 20 }, { "t": 0.5, "v": -16 }, { "t": 0.72, "v": 0 } ]
  }
}
```

Decay 100% → 85% → 55% → 0, reversal every ~0.15 s, crisp tangents, hair 0.08 s behind the head.

### 4.8 Limb flail (never mirrored in phase)

Use oscillators, not clips: they are additive, loop-free, and two different `freq`/`phase` pairs
cannot mirror each other.

```json
"flail": {
  "duration": 1.0, "loop": "loop",
  "osc": {
    "armL.rotation": { "wave": "sine", "amp": 42, "freq": 2.0, "phase": 0.00 },
    "armR.rotation": { "wave": "sine", "amp": 38, "freq": 2.0, "phase": 0.35 },
    "legL.rotation": { "wave": "sine", "amp": 30, "freq": 1.3, "phase": 0.10 },
    "legR.rotation": { "wave": "sine", "amp": 26, "freq": 1.3, "phase": 0.60 },
    "handL.rotation":{ "wave": "sine", "amp": 18, "freq": 2.0, "phase": 0.12 },
    "handR.rotation":{ "wave": "sine", "amp": 18, "freq": 2.0, "phase": 0.47 }
  }
}
```

Arms 1.5–3 Hz, legs 1–2 Hz, hands lagging (phase offset). Keep `origin` at each shoulder/hip and make
sure limbs sit outside the torso silhouette. An oscillator's value is **added** to what the layer
already has (the track value, else the underlying rest value), so `bias` shifts the whole oscillation —
leave `bias` at 0 when you want it centred on rest.

### 4.85 Follow-through with `output: "lag"` (hair, ears, hands, feet)

Secondary motion is the *trailing* part of a spring, not its position: bind the part to a spring whose
target is the thing it hangs from, and output the difference.

```json
"bindings": [
  { "target": "hair.rotation", "expr": "prop(\"head.rotation\")",
    "spring": { "stiffness": 90, "damping": 7 }, "output": "lag", "gain": 1.2, "mode": "add" },
  { "target": "earL.rotation", "expr": "prop(\"head.rotation\")",
    "spring": { "stiffness": 120, "damping": 9 }, "output": "lag", "gain": 0.9, "mode": "add" },
  { "target": "earR.rotation", "expr": "prop(\"head.rotation\")",
    "spring": { "stiffness": 120, "damping": 9 }, "output": "lag", "gain": 0.9, "mode": "add" }
]
```

Read it as: "hair trails the head by however far the spring is behind, times 1.2". At rest the lag is 0,
so the hair sits at its authored position; while the head turns, the lag opposes the motion (hair swings
the other way), and with an underdamped spring (`damping` below `2·sqrt(stiffness·mass)`) it overshoots
and settles 0.15–0.30 s later. Different `stiffness` per part gives the 0.08–0.17 s cascade: head →
hair/ears → hands/feet.

### 4.9 Tears (emitter)

```json
"nodes": [
  { "id": "tears", "type": "emitter", "x": 150, "y": 96,
    "particle": { "type": "path", "d": "M0 -5 C3 -1 4 2 0 5 C-4 2 -3 -1 0 -5 Z", "fill": "#7fc8ff" },
    "rate": 0, "max": 24, "life": [0.7, 1.0], "speed": [40, 90], "angle": [70, 110],
    "gravity": [0, 900], "spin": [-30, 30], "scaleOverLife": [0.7, 1.0], "opacityOverLife": [1, 0] }
],
"clips": {
  "cryFlow": { "duration": 0.4, "loop": "loop", "tracks": { "tears.rate": [ { "t": 0, "v": 8 }, { "t": 0.2, "v": 14, "ease": "inOutSine" }, { "t": 0.4, "v": 8 } ] } }
}
```

`angle` 90 is straight down; 70–110 fans outward from the eye corner. `rate` is the only animatable
emitter property — animate it and the particles appear/disappear by themselves (existing particles
keep living, which is what makes the stop look natural).

### 4.10 Hearts (emitter on a mood)

```json
{ "id": "hearts", "type": "emitter", "x": 200, "y": 210,
  "particle": { "type": "path", "d": "M0 4 C-8 -2 -6 -9 0 -5 C6 -9 8 -2 0 4 Z", "fill": "#ff5f8f" },
  "rate": 3, "max": 12, "life": [1.2, 2.0], "speed": [30, 60], "angle": [250, 290],
  "gravity": [0, -25], "spin": [-15, 15], "scaleOverLife": [0.7, 1.25], "opacityOverLife": [1, 0] }
```

`angle` 270 is straight up (y is down): 250–290 drifts them up and out. Negative gravity makes them
accelerate upward like buoyant bubbles.

**Multi-color confetti** is one emitter plus `colors`: each particle takes one listed color at
spawn (seeded pick, replacing the particle shape's fill), so mixed confetti needs no extra
emitters or tracks — animate `rate` exactly as in §4.9. Shapes still come from the one `particle`;
use a second emitter only for a second *shape*.

```json
{ "id": "confetti", "type": "emitter", "x": 240, "y": 104,
  "particle": { "type": "rect", "cx": 0, "cy": 0, "width": 7, "height": 11, "radius": 2, "fill": "#ff5f8f" },
  "colors": ["#ff5f8f", "#ffc93c", "#5ec8b8", "#8f7bff"],
  "rate": 0, "max": 40, "life": [0.9, 1.5], "speed": [120, 220], "angle": [250, 290],
  "spawnX": [-90, 90], "gravity": [0, 380], "spin": [-240, 240], "scaleOverLife": [1, 0.8], "opacityOverLife": [1, 0] }
```

### 4.11 Moods that return to idle by themselves

```json
"machine": {
  "inputs": { "cry": { "type": "trigger" }, "love": { "type": "trigger" }, "boop": { "type": "trigger" } },
  "layers": [ { "name": "mood", "initial": "idle",
    "states": {
      "idle": { "clip": "breathe" },
      "cry":  { "clip": "cryBurst",  "onEnter": [{ "emit": "mood", "data": "cry" }] },
      "love": { "clip": "loveBurst", "onEnter": [{ "emit": "mood", "data": "love" }] }
    },
    "transitions": [
      { "from": "idle", "to": "cry",  "when": "cry",  "duration": 0.22 },
      { "from": "idle", "to": "love", "when": "love", "duration": 0.22 },
      { "from": "cry",  "to": "idle", "onDone": true, "duration": 0.40 },
      { "from": "love", "to": "idle", "onDone": true, "duration": 0.40 }
    ] } ]
}
```

`cryBurst`/`loveBurst` must be `"loop": "once"` (otherwise `E147`). `onDone` is what makes the mood
self-closing, so the author never writes a "back to idle" trigger.

### 4.12 Click and hover listeners

```json
"listeners": [
  { "on": "pointerenter", "target": "buttonG", "do": [{ "fire": "hover" }] },
  { "on": "pointerleave", "target": "buttonG", "do": [{ "fire": "unhover" }] },
  { "on": "click", "target": "buttonG", "do": [{ "toggle": "on" }, { "emit": "pressed" }] },
  { "on": "click", "do": [{ "fire": "boop" }] }
]
```

`click` needs the *immediately preceding* `down` **and** this `up` on the same target (spec §5.3).
Listeners fire front-most first and stop
after the first unless it sets `"pass": true`. The last listener has no `target`, so it is the whole
artboard and runs after every shape listener.

### 4.13 Cry when the user leaves

`pointer.present` is false both before the first pointer event and after leave, so "left" needs a
visited latch — a tiny `presence` layer that fires the mood triggers:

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

### 4.14 Stroke trim and marching dashes (SPEC §3.3)

`stroke.trimStart` (default `0`), `stroke.trimEnd` (default `1`), `stroke.trimOffset` (default `0`), and `stroke.dashOffset` (default `0`, px) are all animatable on `path`, `ellipse`, and `rect` nodes. Trim never affects `fill`.

- **Draw-on checkmark / signature**: start with `"trimEnd": 0` and animate `check.stroke.trimEnd` from `0` to `1` (`outCubic`) in a `"loop": "once"` clip, paired with a slight `outBack` scale pop on the parent group (see `examples/cookbook/check-draw.wisp.json`).
- **Looping spinner**: set a fixed short span (`"trimStart": 0, "trimEnd": 0.28`) on a circular path starting at 12 o'clock (`M cx (cy-r) A r r 0 1 1 (cx-0.01) (cy-r) Z`) and loop `arc.stroke.trimOffset` linearly `0 -> 1` (wraps seamlessly with two pieces at the seam; see `examples/cookbook/spinner.wisp.json`).
- **Progress ring**: bind `arc.stroke.trimEnd` directly to a `0..1` number input through a smooth spring (`{ "target": "arc.stroke.trimEnd", "expr": "clamp(progress, 0, 1)", "mode": "set", "spring": { "smooth": 0.12 } }`; see `examples/cookbook/progress-ring-trim.wisp.json`).
- **Marching ants**: set `"dash": [12, 8]` and loop `stroke.dashOffset` from `0` to `20` (the sum of the dash array) linearly.

### 4.15 Form companion (watch the caret, hide for the password, react to submit)

A creature above a login form: eyes follow the pointer, follow the *caret* while typing, cover
their eyes for the password, celebrate on success, shake on error. Four layers — `base` (breathe,
§4.1), `blink` (§4.2), `mood` (one-shots, §4.11), `arms` (poses) — plus bindings. The complete
worked example with sim scripts is `examples/proof/login-buddy/` ("Pip"); this is its skeleton.

Host contract (put it in `description`): `typing` (bool), `caret` (number 0..1 across the field),
`password` (bool), `success` / `error` (triggers). Map `caret` to the field's pixel span once, in
the expressions: here the field runs x 96…384 at y 320, so the caret point is
`(96 + 288 * caret, 320)`.

Gaze is one ternary per property — covered beats typing beats pointer — with `aimX`/`aimY` doing
the caret work (§3.6). Because aim is a true vector to the point, the eyes converge slightly when
the caret is centred below the nose and mostly look *down* at the extremes: that is correct gaze,
do not "fix" it back to parallel offsets.

```json
"bindings": [
  { "target": "pupilL.x", "expr": "password ? 0 : (typing ? aimX(\"pupilL\", 96 + 288 * caret, 320, 10, 260) : lookX(\"pupilL\", 10, 280))", "mode": "add", "spring": { "smooth": 0.09 } },
  { "target": "pupilL.y", "expr": "password ? 0 : (typing ? aimY(\"pupilL\", 96 + 288 * caret, 320, 10, 260) : lookY(\"pupilL\", 10, 280))", "mode": "add", "spring": { "smooth": 0.09 } },
  { "target": "head.rotation", "expr": "password ? 0 : (typing ? aimX(\"head\", 96 + 288 * caret, 320, 16, 320) * 0.7 : lookX(\"head\", 12, 320) * 0.7)", "mode": "add", "spring": { "smooth": 0.16 }, "clamp": [-14, 14] },
  { "target": "caretBar.cx", "expr": "96 + 288 * caret", "mode": "set", "spring": { "smooth": 0.28 } }
]
```

(Pupils fast, head slower, torso slower still — §4.4. The caret bar's `smooth` is slow because it
can jump the full 288 px: §3.7.) Putting `password ? 0 : …` *inside* the expression lets the spring
glide the gaze home when the hands come up; a `weight` switch would cut it.

Covering is a pose on its own layer, entered and left by the bool, with a peek that only happens
while still covered (`after` + `when`, AND, §3.5). The uncover is just the crossfade back.

```json
"poses": {
  "cover": { "armL.rotation": 193, "armR.rotation": -193, "fingL1.x": 0, "fingL3.x": 0 },
  "peek":  { "armL.rotation": 193, "armR.rotation": -193, "fingL1.x": -10, "fingL3.x": 10 }
},
{ "name": "arms", "initial": "down",
  "states": { "down": {}, "covered": { "pose": "cover" }, "peek": { "pose": "peek" } },
  "transitions": [
    { "from": "covered", "to": "down", "when": "!password", "duration": 0.5 },
    { "from": "peek",    "to": "down", "when": "!password", "duration": 0.5 },
    { "from": "down",    "to": "covered", "when": "password", "duration": 0.55, "ease": "inOutSine" },
    { "from": "covered", "to": "peek", "after": 1.8, "when": "password", "duration": 0.45 }
  ] }
```

Author the shoulders so `|shoulder → hand| ≈ |shoulder → eye|`, then the cover rotation is one
number — and choose it for the swing *direction* (rotation is numeric, §1): `193` swings the left
arm around outside the body, the equivalent `-167` crosses the belly. Budget the swing against
`L210`: 193° over 0.55 s of `inOutSine` reads as a swing, while 0.38 s of `outBack` is ~37°/frame —
smooth enough to pass the check, fast enough to read as a snap rather than a swing (§5). Guard the blink layer
the same way (`"when": "!password"` on its `after`) or Pip blinks under its hands. Success is a
hop (§4.6) with squash (§4.5) and an emitter burst (§4.10); error is the shake (§4.7) with worried
brows/mouth; both are `once` clips on the mood layer returning via `onDone` (§4.11), and a click
listener on the creature fires a small wiggle on the same layer. Verify the caret takeover in a
sim with the pointer parked at the *opposite* side, and inspect `covered`/`peek` directly on
`wisp sheet --states` (each row holds its state automatically) or combine with `--set password=true`
when testing multi-layer interactions (§5).

---

## 5. Verifying: sim scripts and contact sheets

A sim script drives the instance deterministically and asserts what you cannot see.

```json
{
  "seed": 1, "until": 3.0,
  "steps": [
    { "at": 0.0, "pointer": [320, 140] },
    { "at": 0.5, "expect": { "states": { "mood": "idle" }, "values": { "head.rotation": { "gt": 2 } } } },
    { "at": 1.0, "click": [200, 250] },
    { "at": 1.2, "expect": { "states": { "button": "on" }, "values": { "knob.x": { "near": 56, "tol": 2 } } } },
    { "at": 1.5, "fire": "cry", "snapshot": "cry.png" },
    { "at": 2.0, "expect": { "states": { "mood": "cry" }, "values": { "tears.rate": { "gt": 0 } } } },
    { "at": 3.0, "pointer": null }
  ]
}
```

Step keys: `pointer` (`[x,y]`, `null` = leave), `down`, `up`, `click` (`[x,y]`), `cancel` (`true` —
cancels the current press without moving the pointer or firing listeners), `set` (inputs — a string
input takes the text as written), `fire` (trigger), `expect` (`states`; `values` with
`eq|gt|lt|gte|lte|near` + `tol`, and `eq` against a string; also `drawn` / `notDrawn` (node must /
must not emit a visible path), `bounds`, `events`, and `settled` — spec §10 and §19),
`snapshot` (PNG). `set` and `fire` are checked against the document: an unknown input or trigger is
`E143`, a value of the wrong kind or a non-trigger `fire` is `E144`, reported per step with its path.
`sim` always steps at 60 fps, applies steps in `at` order, and evaluates `expect` against the state
*before* that step's drives — put an `expect` at least one frame after the drive it checks.

Two value traps when writing expectations:

- **Asserted values are final output, bindings included.** `head.rotation` in an `expect` is clip
  value *plus* every binding on top of it (a shake peaking at −13° reads about −7° while a +6°
  gaze binding is leaning into it). Either assert with the binding's contribution in mind, or pin
  the pointer/inputs in the script so the binding's share is known.
- **Strong easings move fast between frames.** A key peaked at 0.42 s with a `[0.22, 1, 0.36, 1]`
  ease can be halfway to the next key one frame later. Land `expect`s *on* key times (plus state
  entry, visible in the trace) or assert ranges, not adjacent frames. A failed expectation prints
  the actual value — tune from that, not from a guess.

**Continuity (`--check-continuity`, `L210`).** Every animated numeric property is recorded each
frame; a run fails on a **pop** — a *burst* of one, two or three consecutive frames, each changing
the property by more than its limit (spec §11, revision 0.2.3):

| Property kind | A change counts as large above |
|---|---|
| rotation | 14° |
| position (`x`, `y`, `cx`, `cy`, lengths) | 16 px |
| scale | 0.25 |
| opacity | 0.4 |

whose **smallest** change is more than **2.5× the larger of the changes on the frame just before the
burst and the frame just after it** (a frame outside the script counts as no change, so a jump on the
first or last frame is still a pop). Bursts are why a teleport smeared over two frames — changes
`0, 200, 200, 0` — is caught: no single frame looks abrupt next to its neighbour, but the pair does
next to the zeros around it. Conversely, three or more frames of *sustained* fast motion
(`0, 100, 100, 100, 100, 0`) and any smooth ramp (a 390 px page slide in 0.3 s, a 65 px blink closed
in four frames, an eased arrival) are legal. Jumps do not get a pass: a `hold` key followed by a
step, a `duration: 0` transition between states that drive different values, an unsprung `set`
binding on an input the host sets in steps.

The four-frame blink used to need an exemption; it does not any more. A deliberate **jump** (a hard
cut, a snap you want) is declared in the script, never silently tolerated:
`"continuity": { "ignore": ["eyeL.scaleY"], "reason": "hard cut on purpose" }` — `limits` can also be
raised per kind (spec §10). The sim prints what was exempted. Peak speed still decides how motion
*reads* — peak slope ≈ `range / seconds / 60 × ease factor`, ~1.6 for `inOutSine`, 2 for
`inQuad`/`outQuad`, 3 for `outCubic`, 4+ for `outBack` (`outCubic` is the classic trap for a 134°
arm raise: 21°/frame at craft speed) — it just is not what `L210` measures any more.

**Snapshots (`--out`, `--force`, `--no-snapshots`).** A step's `snapshot` is a filename written
inside `--out dir` (default: a folder named `out/` beside the script, never outside it). Prefer a
bare filename like `"cry.png"`.
`sim` refuses to overwrite existing snapshot PNGs and exits with `SNAPSHOT_EXISTS` unless `--force`
is passed; pass `--no-snapshots` to run assertions without writing PNGs.

**Sheeting states and clips.** `sheet --states`, `sheet --layer <name>`, and `sheet --clip <name>`
all hold the target layer in its state (disabling that layer's transitions for the row), so
input-guarded and `onDone` states render cleanly under default inputs without needing `--set`
workarounds.

**Tall documents: one layer at a time.** The default sheet scale is chosen so the whole grid fits a
sensible width (1600 px) and the raster caps (8192 px per side): 9 layers × 23 states × 5 frames of a
phone artboard is 115 small frames in one 788×8081 PNG, which proves nothing is missing and shows no
detail. For a real look, sheet the layer you are working on *with the inputs it depends on*, so the
strip is where that layer's states actually live:

```
pnpm wisp sheet doc.wisp.json -o out/layer-habits.png --layer habits --set page=1 --scale 0.6
```

An explicit `--scale` is honoured exactly; if the result would break a raster cap the error says what
fits (`this grid fits at --scale 0.38 → 788×8081`) and points at `--scale`, `--cols` and `--layer`.

Use `--set` / `--pointer` on `render` or `sheet` whenever you want to inspect specific multi-layer
input combinations (e.g. `night=true` with `condition=4` and `temp=-8`):

```
pnpm wisp sim doc.wisp.json --script doc.sim.json --check-continuity --no-snapshots
pnpm wisp sim doc.wisp.json --script doc-snaps.sim.json --out out --force   # overwrite snapshots
pnpm wisp sheet doc.wisp.json -o out/states.png --states                    # every state held cleanly
pnpm wisp sheet doc.wisp.json -o out/clip.png --clip breathe [--set k=v]    # frames across a clip
pnpm wisp render doc.wisp.json -o out/frame.png --t 0.4 --state mood=cry --pointer 300,200 --set night=true
```

`wisp describe doc.wisp.json` prints the host contract as prose — inputs with defaults, every listener
with its `when` guard and `pass`, bindings and their springs — plus one Mermaid state diagram per
layer. Use it to check that what a host must wire is what you meant to publish; if a guard is missing
there, the host will fire the action unconditionally.

### What to look for on the sheet

- **Joints**: does each limb pivot at the shoulder/hip, or swing from its own centre? Look for a gap or
  a hard overlap at every joint in every frame.
- **Silhouette**: at the extremes, is the pose still readable as one shape? Limbs must break cleanly
  outside the torso, not blend into it.
- **Spacing**: consecutive frames closer at the ends of a move, further apart in the middle. Even
  spacing reads mechanical.
- **The eye/lid timeline**: in a `--clip` sheet a blink is open at t=0, closed by ~30% of the clip, open
  again by the end — but the sheet forces the clip, so this proves the *keys*, not the transition:
  confirm depth through a real transition in a sim/render (§4.2). In a `--states` sheet every state
  must look obviously different from `idle`; add `--set` / `--pointer` when you also want to see how
  other layers react to an input combination.
- **Clipping and occlusion**: a pupil outside its eye, a heart behind the head, a tear inside the cheek.
- **The rest frame** (`--t 0`, no inputs): it must look like a finished illustration.

## 6. Common mistakes

| Symptom | Cause | Caught by |
|---|---|---|
| unknown key | typo (`fillRule`/`fillrule`) | `E102`, hint lists allowed keys + nearest match |
| `E103` on a state | two of `clip`/`pose`/`blend` on one state | validate (one motion source per state) |
| `E110` / `E112` | duplicate `id` / `clip`, `target` or binding path names a missing node | validate |
| `E120` | animated something static (`origin`, paint kind/stop count, `blend`, `shadow`, non-`rate` emitter keys) | validate names the animatable alternatives |
| `E130` / `E135` / `E137` | `d` morph mismatch inside a clip / across states; or paint kind / gradient stop-count mismatch across states | validate reports both structures |
| `E145` / `E147` | transition with no condition / `onDone` on a state whose clip is not `once` | validate |
| `E146` / `E148` / `E160` | non-numeric in `add`/`osc` / listener target is an emitter / binding target not numeric | validate |
| `E151` | `rand()` outside an action | use `noise(time)` in expressions |
| `E170` | document exceeds an engine resource limit (8 MiB JSON, 20k nodes, depth 64, etc. — `FORMAT.md` Limits) | validate reports limit & measured value |
| `E180` / `E181` / `L215` | `text` node font missing / bad embedded font / character missing from subsetted font | validate / `wisp font embed … --from-doc` |
| state never leaves its first frame | the transition's `from` is not the current state, or `to` equals `from` | `wisp inspect` |
| a trigger fires nothing | another layer consumed it, or its step ended before the search | `wisp sim` trace |
| mood pops back instantly | `duration: 0` between states driving different values | `L203`, `sim --check-continuity` |
| motion feels mechanical | pointer binding with no `spring` | `L206` |
| jitter at rest | two bindings fight one property, or a spring too stiff for 60 fps | `L212` |
| loop visibly jumps | first and last key values differ | `L201` |
| nothing on screen | off-artboard with nothing driving it in, `opacity: 0`, `visible: false`, transparent/zero-area shape | `L209`, `L214`, `wisp render` |
| three screens of text on top of each other | a group moved with `origin` where it needed `x`/`y` (no lint sees overlapping `text`) | `wisp inspect` bounds (§3.2) |
| too many particles | `rate · life_max > max` | `L208` |
| two states flip forever | mutually true conditions | `L213`, `wisp:transition-loop` in the trace |
| dead mood | nothing transitions into that state | `L204` |
| blink half-closes in playback, full on the sheet | default 0.2 s crossfade spans the short clip; the sheet forces the state | shorten transition `duration` (§4.2); verify in `sim` |
| `SNAPSHOT_EXISTS` when re-running `sim` | snapshot PNG already exists on disk | pass `--force` to overwrite or `--no-snapshots` to skip writes (§5) |
| limb swings *through* the body | keyframes inside a clip interpolate numerically; you picked the equivalent angle that travels the wrong way (`-167` vs `193`) | sheet (§1); renumber the angle, not the pose |
| `L210` on a value that *steps* | a `hold` key then a jump, a `duration: 0` transition between different values, or an unsprung `set` binding on an input the host sets in steps — not a spring | `sim --check-continuity` (§5): make it continuous, or declare the cut |
| `L211` on a document that clearly lives | (pre-0.1.6 engines) per-layer reading flags rest-state layers | justify in one sentence; 0.1.6 makes `L211` document-level — do not add filler motion |

## 7. Before you say it is done

1. `pnpm wisp validate doc.wisp.json` → no errors.
2. `pnpm wisp lint doc.wisp.json` → only lints you can justify in one sentence.
3. `pnpm wisp sim doc.wisp.json --script doc.sim.json` → `sim ok`, with at least two `expect` steps
   covering a state change and a driven value.
4. `pnpm wisp sim … --check-continuity` → no `L210`, or only the exemptions the script declares
   with a `continuity` + `reason` (§5).
5. `pnpm wisp sheet doc.wisp.json -o out/states.png --states` → **you looked at it**: every state is
   visually distinct, joints are attached, nothing is clipped. On a phone-sized document with many
   states, sheet **one layer at a time with the inputs that layer depends on**
   (`--layer habits --set page=1`); a `--states` grid of every layer is tall, so it is scaled down to
   fit and only tells you nothing is missing (§5). Add `--set` / `--pointer` renders or sim
   snapshots for multi-layer input combinations.
6. `description` tells the next agent which inputs, triggers and pointer behaviour to wire.

---

## 8. What is new in 0.1.8 and the 0.2 text preview

All features below are specified in `docs/SPEC.md` revisions **0.1.8**, **0.2.0-preview** and
**0.2.1** (rest, string inputs), listed in `pnpm wisp schema`, and implemented in both the TypeScript
and Rust/WASM engines.

### 8.1 Animated gradients (0.1.8)

Gradient parts are individually animatable via dotted paths (`fill.stops.<i>.color`,
`fill.stops.<i>.offset`, `fill.x1`/`y1`/`x2`/`y2` for linear, `fill.cx`/`cy`/`r`/`fx`/`fy` for
radial; `SPEC.md` §3.4). Paint kind and stop count stay fixed across states (`E137` on mismatch).
One sky rectangle replaces a stack of crossfaded gradient rectangles:

```json
"tracks": {
  "sky.fill.stops.0.color": "#121828",
  "sky.fill.stops.1.color": "#242e47",
  "sky.fill.stops.2.color": "#3d4866"
}
```

### 8.2 Shortest-path rotation in crossfades (0.1.8)

During a crossfade, the snapshot's `rotation` is shifted by whole turns to lie within 180° of the
destination (`SPEC.md` §5.2), and `L203`/`L210` compare rotation modulo 360°. Keyframes *inside* a
clip remain numeric. A repeatable one-shot 360° spin no longer unwinds backwards or needs an
internal turn-counter input:

```json
"spin": {
  "duration": 0.8, "loop": "once",
  "tracks": { "sun.rotation": [ { "t": 0, "v": 0 }, { "t": 0.8, "v": 360, "ease": "inOutSine" } ] }
}
```

### 8.3 Smoothed number inputs (0.1.8)

Adding `"smooth": 0.24` to a number input puts a critically damped spring on the input itself
(`SPEC.md` §5). Every consumer — expressions, bindings, *and* 1D `blend` states (e.g. cold-to-hot
gauge colors) — reads the smoothed value in lockstep, while `getInput` returns the target:

```json
"inputs": {
  "temp": { "type": "number", "default": 22, "min": -10, "max": 40, "smooth": 0.24,
            "note": "Celsius; drives arc trim and color blend in lockstep" }
}
```

**Do not route states on a smoothed input.** Everything that reads the input sees the *smoothed*
value, including `when` conditions (they evaluate the smoothed value, not the target), so
`when: "round(page) == 1"` on a smoothed `page` flips at the half-way point of the travel — in front
of the user, while the incoming screen is already on screen. Every "entrance" state that hides
content then snaps it invisible mid-slide: a flash. `--check-continuity` reports it as a run of
`L210`s, which is honest but late.

The shape that works — and it is also how you get parallax — is **smooth in the binding, not in the
input**:

```json
"inputs": { "page": { "type": "number", "default": 0, "min": 0, "max": 2 } },
"bindings": [
  { "target": "bgStrip.x",   "expr": "-214 * page", "mode": "set", "spring": { "smooth": 0.46 } },
  { "target": "textStrip.x", "expr": "-351 * page", "mode": "set", "spring": { "smooth": 0.36 } },
  { "target": "artStrip.x",  "expr": "-429 * page", "mode": "set", "spring": { "smooth": 0.42 } }
]
```

`page` stays a plain step, so `when: "page == 1"` routes at the click, while the incoming screen is
still off-artboard, and each strip gets its own spring and its own travel — a cascade instead of one
rigid slide. Use `smooth` on the input itself only where *nothing routes on it* (a gauge value that
drives a trim and a color blend).

### 8.4 Held-state sheets & `sim --no-snapshots` (0.1.8)

`wisp sheet --states`, `--layer`, and `--clip` disable the target layer's transitions for each row
so input-guarded and self-exiting states render cleanly under default inputs.
`wisp render --state layer=state` and `wisp inspect --state layer=state` hold the state the same way:
the layer is pinned to that one state with its transitions off, so `--t 0.5` cannot silently fall
back to the rest pose through a `when` guard. Both print `note: holding …` (and JSON `held`), and an
unknown layer or state is `E142` / `E141` instead of a silent no-op. `wisp sim --no-snapshots`
skips writing snapshot files during repeatable verification runs; prefer bare filenames in `snapshot`
steps (written inside `--out dir`, default `out/` beside the script).

### 8.5 Text nodes with `${…}` templates (0.2.0 preview)

Embed a subsetted TrueType (`glyf`) font in root `fonts` via
`wisp font embed <doc> --name ui --file Font.ttf --from-doc` (`--from-doc` automatically keeps
digits `0–9` and `+ - . e` for `${…}` templates as well as static label characters) and author
`type: "text"` nodes (`SPEC.md` §18). Expressions inside `${expr}` or `${expr:N}` evaluate every
step; `size` and `letterSpacing` are animatable; the engine emits one ordinary `path` op (always
`fillRule: "nonzero"`; `fillRule` on a `text` node is `E102`; `E180` unknown font, `E181` bad font,
`L215` missing glyph). `text` strings themselves are static (to switch labels between states,
crossfade separate `text` nodes' `opacity`):

Subsetting needs nothing but the CLI: the built-in TypeScript subsetter keeps glyph 0, the requested
glyphs and the components of composite glyphs (`Ä`, `é`), rebuilds `glyf`/`loca`/`hmtx`/`cmap`
(format 4, format 12 for non-BMP code points) and a filtered `kern`, and drops hinting and layout
tables. It prints the result: `embedded counter in doc.wisp.json: 2832 of 16624 bytes (builtin, 16/101
glyphs, 15 characters)`. Every kept character renders to the same path segments as in the full font,
so a subset cannot change layout. `--chars "…"` picks an explicit set; `--subsetter fonttools` is
opt-in for anyone who already has `pyftsubset` and wants FontTools' output instead. The one font in
`test/fixtures/fonts/` has a **single weight** (Lato Regular): "semibold" is not available, so build
hierarchy from size, colour and opacity. A host that sends arbitrary strings needs the ranges those
strings use embedded up front — a missing glyph draws `.notdef` and `L215` names it.

```json
"fonts": { "ui": { "data": "<base64 TrueType font>" } },
"nodes": [
  { "id": "tempReadout", "type": "text", "text": "${temp:0}°", "font": "ui",
    "size": 42, "at": [210, 310], "align": "center", "fill": "#ffffff" }
]
```

### 8.6 Rest: `settled` and `awake()` (0.2.1)

An interactive animation spends most of its life doing nothing, so the instance can say when the
host may stop the frame loop (`SPEC.md` §19): `instance.settled` is true only when the last step was
quiet, no layer is crossfading, every current state's clips are non-looping and finished (a rest
state or a held pose qualifies), no `after` exit is pending, every spring and smoothed input is at
rest, no particle is alive, nothing reads the clock (`time`, `dt`, `state.time`, `noise()`,
`pointer.idle`) and no binding is still moving by more than a hair. `instance.awake()` lists the
reasons in a stable order, as sentences; the CLI prints the same list.

```
pnpm wisp inspect doc.wisp.json --t 2 --why-awake
pnpm wisp sim doc.wisp.json --script doc.sim.json        # { "expect": { "settled": true } }
```

Authoring consequences: a looping `osc` or `loop: "loop"` clip in a state that is always current
means the document is never settled — correct for a mascot, wrong for a button that should sleep.
`settled` is false before the first `advance` and a state-changing call (an effective `setInput`, a
`fire`, any pointer call, `forceState`) clears it; the next `advance` gets an ordinary frame `dt`.
Setting an input to the value it already has is not a state-changing call.

### 8.7 String inputs (0.2.1)

Text only the application knows arrives as a string input (`SPEC.md` §20):

```json
"inputs": { "title": { "type": "string", "default": "Welcome", "maxLength": 64 } },
"nodes":  [ { "id": "headline", "type": "text", "text": "${title}", "font": "ui", "size": 28 } ]
```

`${title}` inserts it — the template body must be exactly the input name, with no spaces — and a
string input has no other meaning in expressions (`${title + "!"}` and any arithmetic use are
`E182`). Control characters are stripped and the value is cut to `maxLength` code points; the value
only changes when it really changes. Setting it from the host or a tool:

```
wisp inspect doc.wisp.json --set title="Saved"      # text is taken as written, "42" stays a string
# sim step: { "at": 0.4, "set": { "title": "Saved" } }, or an action { "set": { "title": "Saved" } }
```

`--set` and a sim `set` check the name and the kind, because a silent no-op frame is worse than an
error: an unknown input is `E143` (the hint lists the declared ones), a value of the wrong kind is
`E144`, and a trigger cannot be set — `fire` it instead (`E144`). Embed the glyphs a host may send:
`wisp font embed … --range ascii|latin1|digits` (or `--chars`), and run `wisp lint` — `L216` fires
when a text node shows a string input whose font does not cover printable ASCII.
