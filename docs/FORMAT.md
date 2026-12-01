# Wisp format reference — Wisp format 0.1 · spec revision 0.3.0

Field-by-field reference generated from `src/core/types.ts` (the normative type contract) and
`docs/SPEC.md` revision 0.3.0 (the normative semantics). Every field, its type, its default, whether it is
animatable, and one line on what it means. The same information is queryable live with
`pnpm wisp schema [--search text]`; if this file and the schema disagree, `types.ts` wins and both
are bugs.

Conventions: `?` marks an optional field. "Animatable" means it can appear in a clip `tracks` key or
`osc` (see §3.1 of the spec); everything else is static and targeting it is `E120`. Distances are
pixels of the artboard, angles are degrees (clockwise, y down), times are seconds. Keyframes inside
a clip interpolate `rotation` numerically (`-167 → 0` and `193 → 0` end in the same pose but swing
opposite ways — choose the number for the direction you want, spec §3.1), while **crossfades** take
the shortest angular path (`spec §5.2`, 0.1.8; `L203` and `L210` compare rotation modulo 360°).

## Root — `WispDoc`

| Field | Type | Default | Meaning |
|---|---|---|---|
| `wisp` | `"0.1"` | required | format version (`E101` if missing or wrong) |
| `name` | string | required | document name |
| `description` | string | — | what it is and how to drive it; agents read this first |
| `artboard` | `{width, height, background?}` | required | canvas size in px; `background` is a `Color` or `null` |
| `palette` | `Record<string, Color>` | — | named colors, referenced as `"$name"` |
| `fonts` | `Record<string, EmbeddedFont>` | — | embedded TrueType (`glyf`) fonts for `text` nodes (0.2 preview, spec §18; `E181` malformed/unsupported/> 2 MiB decoded) |
| `nodes` | `Node[]` | required | draw order, first is furthest back |
| `poses` | `Record<string, Pose>` | — | reusable partial property maps |
| `clips` | `Record<string, Clip>` | — | timelines |
| `machine` | `Machine` | — | inputs, layers, listeners |
| `bindings` | `Binding[]` | — | expression-driven properties, applied after the machine |
| `constraints` | `Constraint[]` | — | solvers that place bones after the bindings: `ik`, `follow`, `wave` (spec §22.3) |

## Nodes — `NodeBase` + one of `GroupNode | PathNode | EllipseNode | RectNode | TextNode | EmitterNode` (bones: see *Bones, skins and constraints*)

### `NodeBase` (every node)

| Field | Type | Default | Animatable | Meaning |
|---|---|---|---|---|
| `id` | string | required | no | unique, `/^[A-Za-z_][A-Za-z0-9_]*$/` (`E110` duplicate, `E111` invalid) |
| `x` | number | `0` | yes | horizontal offset from the rest position, parent space |
| `y` | number | `0` | yes | vertical offset from the rest position |
| `rotation` | number | `0` | yes | degrees, clockwise; numeric inside clips (§3.1), shortest-path across crossfades (§5.2) |
| `scaleX` | number | `1` | yes | horizontal scale |
| `scaleY` | number | `1` | yes | vertical scale |
| `skewX` | number | `0` | yes | horizontal skew, degrees |
| `origin` | `[number, number]` | `[0,0]` | no | pivot in local space for rotation/scale/skew, and the point `wx`/`wy`/`lookX` measure from |
| `opacity` | number | `1` | yes | 0..1, multiplies down the tree |
| `visible` | boolean | `true` | yes (stepped) | hides the node and its descendants; in a crossfade it switches when the transition fires |
| `clip` | string | — | no | id of a shape node whose filled geometry clips this node and its descendants (`E112`) |
| `blend` | string | — | no | canvas composite mode, e.g. `"multiply"`, `"screen"` |
| `note` | string | — | no | ignored by the runtime |

Local matrix: `T(x,y) · T(ox,oy) · R(rotation) · SkewX(skewX) · S(scaleX,scaleY) · T(-ox,-oy)`.
World matrix = parent world · local.

### `group`

| Field | Type | Meaning |
|---|---|---|
| `type` | `"group"` | required |
| `children` | `Node[]` | required; same draw-order rule as the root |

### `path` (`PathNode`)

| Field | Type | Default | Animatable | Meaning |
|---|---|---|---|---|
| `type` | `"path"` | required | no | |
| `d` | string | required | yes (morph) | SVG path data, full grammar `MmLlHhVvCcSsQqTtAaZz`; normalised to absolute `M/L/C/Z` (`E115` invalid, `E130`/`E135` morph structure mismatch) |

### `ellipse` (`EllipseNode`)

| Field | Type | Default | Animatable | Meaning |
|---|---|---|---|---|
| `type` | `"ellipse"` | required | no | |
| `cx` | number | `0` | yes | centre x |
| `cy` | number | `0` | yes | centre y |
| `rx` | number | required | yes | horizontal radius |
| `ry` | number | required | yes | vertical radius |

### `rect` (`RectNode`)

| Field | Type | Default | Animatable | Meaning |
|---|---|---|---|---|
| `type` | `"rect"` | required | no | |
| `cx` | number | `0` | yes | centre x (center-based, like `ellipse`) |
| `cy` | number | `0` | yes | centre y |
| `width` | number | required | yes | width |
| `height` | number | required | yes | height |
| `radius` | number | `0` | yes | corner radius |

### `text` (`TextNode`, 0.2 preview, spec §18)

Draws vector glyph outlines from an embedded TrueType (`glyf`) font as one `path` op (always
`fillRule: "nonzero"` — `fillRule` is not allowed on `text` nodes and raises `E102`). Accepts
`fill`, `stroke` and `shadow` from `ShapeStyle`. `origin` defaults to `at`.

| Field | Type | Default | Animatable | Meaning |
|---|---|---|---|---|
| `type` | `"text"` | required | no | |
| `text` | string | required | no | text with optional `${expr}` / `${expr:N}` (`N` = 0–6 decimals) templates evaluated every step (`$${` for literal `${`); inspect via `value("<id>.text")` |
| `font` | string | required | no | key of root `fonts` (`E180` if missing) |
| `size` | number | required | yes | pixels per em |
| `at` | `[number, number]` | `[0,0]` | no | anchor on the first line's baseline (also the default `origin`) |
| `align` | `"left" \| "center" \| "right"` | `"left"` | no | horizontal alignment per `\n`-delimited line relative to `at` |
| `letterSpacing` | number | `0` | yes | extra px between glyphs (stays in px when `maxWidth` shrinks glyph scale) |
| `lineHeight` | number | `1.2` | no | line advance as a multiple of `fitSize` (equals `size` without `maxWidth`) |
| `maxWidth` | number > 0 | — | no | shrink-to-fit ceiling in px (spec §18, 0.2.5; `E103` if `<= 0`, `E120` if targeted): lays out at `fitSize = clamp(min over lines with a > 0 of (maxWidth − c) / a, 0, size)`; inspect via read-only `value("<id>.fitSize")` (`E120`/`E152` if targeted or read by `prop()`) |

### `EmbeddedFont` (entries of root `fonts`)

| Field | Type | Default | Meaning |
|---|---|---|---|
| `data` | string | required | base64-encoded static TrueType (`glyf`) font (≤ 2 MiB decoded; subset with `wisp font embed … --from-doc`, which needs no external tools and reports the embedded size, or `--subsetter fonttools` to use `pyftsubset`; `E181` if malformed/CFF/variable/collection/oversized) |

### `emitter` (`EmitterNode`)

Particles are drawn in the emitter's local space, oldest first, with id `"<emitterId>#<n>"`.

| Field | Type | Default | Animatable | Meaning |
|---|---|---|---|---|
| `type` | `"emitter"` | required | no | |
| `particle` | path/ellipse/rect **without** `id` | required | no | the shape drawn once per particle; its own transform props are the per-particle base |
| `colors` | `Color[]` | — | no | each particle takes one of these at spawn (seeded pick from the emitter's stream) as its solid fill, replacing the particle shape's fill — multi-color confetti from one emitter (spec §3.2) |
| `rate` | number | `0` | yes | particles per second, with fractional accumulation |
| `max` | number | `64` | no | hard cap on live particles |
| `life` | number \| `[min,max]` | required | no | lifetime in seconds |
| `speed` | number \| `[min,max]` | `0` | no | initial speed px/s |
| `angle` | number \| `[min,max]` | `0` | no | emission direction, degrees (0 = +x, 90 = +y = down) |
| `spawnX`, `spawnY` | number \| `[min,max]` | `0` | no | spawn offset ranges |
| `gravity` | `[gx, gy]` | `[0,0]` | no | acceleration px/s² |
| `drag` | number | `0` | no | velocity damping per second |
| `spin` | number \| `[min,max]` | `0` | no | rotation speed deg/s |
| `scaleOverLife` | `[start,end]` | `[1,1]` | no | scale over normalised age |
| `opacityOverLife` | `[start,end]` | `[1,0]` | no | opacity over normalised age |

Per fixed substep (`h = 1/120 s`): `v += gravity·h; v *= max(0, 1 − drag·h); p += v·h; rot += spin·h`.

### Paint fields (`ShapeStyle`, on `path`/`ellipse`/`rect`; `text` supports `fill`/`stroke`/`shadow`, not `fillRule`)

| Field | Type | Default | Meaning |
|---|---|---|---|
| `fill` | `Paint \| null` | — | `Color`, a `LinearGradient`/`RadialGradient`, or `null` for no fill |
| `stroke` | `{color: Color, width: number, cap?: "butt"\|"round"\|"square", join?: "miter"\|"round"\|"bevel", dash?: number[], trimStart?: number, trimEnd?: number, trimOffset?: number, dashOffset?: number}` | — | outline; `stroke.color`, `stroke.width`, `stroke.trimStart` (default 0), `stroke.trimEnd` (default 1), `stroke.trimOffset` (default 0) and `stroke.dashOffset` (default 0, px) are animatable — trim selects the stroked fraction of path length and never affects fill (spec §3.3) |
| `fillRule` | `"nonzero" \| "evenodd"` | `"nonzero"` | fill rule (not permitted on `text`, which is always `"nonzero"`) |
| `shadow` | `{color: Color, blur: number, x?: number, y?: number}` | — | static drop shadow |

`Color` is `"#rgb"`, `"#rrggbb"`, `"#rrggbbaa"`, `"rgb(r,g,b)"`, `"rgba(r,g,b,a)"` or `"$paletteName"`
(`E113` unknown palette name, `E114` invalid literal).

`LinearGradient` = `{type: "linear", x1, y1, x2, y2, stops: [{offset, color}]}`;
`RadialGradient` = `{type: "radial", cx, cy, r, fx?, fy?, stops: [...]}`. Gradient coordinates are in
the node's local space. Individual gradient parts are **animatable** via dotted paths (spec §3.4,
0.1.8): `fill.stops.<i>.color`, `fill.stops.<i>.offset`, `fill.x1`/`y1`/`x2`/`y2` (linear), and
`fill.cx`/`cy`/`r`/`fx`/`fy` (radial) — usable in tracks, poses, and (for numeric parts) bindings and
oscillators. The paint kind and stop count are static (`E120` on invalid stop/part, `E137` if
transition-joined states require a different paint kind or stop count).

## Poses and clips

### `Pose`

`{ "$extends"?: string } & Record<PropPath, Value>` — a partial property map, optionally starting from
another pose. `PropPath` is `"<nodeId>.<prop>"`, e.g. `"head.rotation"`, `"mouth.d"`.

### `Keyframe`

| Field | Type | Default | Meaning |
|---|---|---|---|
| `t` | number | required | seconds from clip start, inside `0..duration` (`E131`) |
| `v` | `number \| string \| boolean` | required | value; must match the property's type (`E121`) |
| `ease` | `Ease` | `"inOutSine"` | shapes the segment **arriving** at this key (`E132` unknown) |

`Ease` = `"linear"` | `"hold"` | `"in"|"out"|"inOut"` + `Sine|Quad|Cubic|Quart|Expo|Back|Elastic|Bounce`
| `[x1, y1, x2, y2]`.

### `Osc` (additive oscillator)

| Field | Type | Default | Meaning |
|---|---|---|---|
| `wave` | `"sine"\|"triangle"\|"square"\|"saw"\|"noise"` | `"sine"` | waveform |
| `amp` | number | required | amplitude in property units |
| `freq` | number | required | Hz |
| `phase` | number | `0` | 0..1 turns |
| `bias` | number | `0` | centre offset |

Value = `bias + amp · wave(2π(freq·τ + phase))`, `τ` = seconds since the state was entered (never
wraps). Numeric properties only (`E146`).

### `PoseKey`

`{t: number, pose: string, ease?: Ease}` — expands to keyframes for every property the pose names;
an explicit `tracks` entry for the same property wins (`E133` unknown pose).

### `ClipEvent`

`{t: number, name: string, data?: unknown}` — fires when clip time crosses `t`, interval
`(t_prev, t_new]`, at most once per event per step; `t = 0` fires on state entry. `blend` states
emit no clip events (spec §4).

### `Clip`

| Field | Type | Default | Meaning |
|---|---|---|---|
| `duration` | number > 0 | required | clip length in seconds |
| `loop` | `"loop" \| "once" \| "pingpong"` | `"loop"` | `once` clamps and sets `state.done` |
| `tracks` | `Record<PropPath, Keyframe[] \| Value>` | — | a bare value is a constant track |
| `poses` | `PoseKey[]` | — | pose keys |
| `osc` | `Record<PropPath, Osc \| Osc[]>` | — | additive oscillators |
| `oscEnvelope` | `{in?: number, out?: number}` | — | amplitude fade-in at entry; fade-out over the last `out` seconds of a `once` clip |
| `events` | `ClipEvent[]` | — | events |
| `note` | string | — | free text |

## Machine

### `Machine`

| Field | Type | Meaning |
|---|---|---|
| `inputs` | `Record<string, InputDef>` | named inputs (0.2 preview adds `{"type": "string", default?, maxLength?}`; a `${name}` text template reads it, and a string value is never an expression) |
| `layers` | `Layer[]` | run in array order |
| `listeners` | `Listener[]` | pointer handling |

### `InputDef`

`{"type": "bool", default?: boolean, note?: string}` · `{"type": "number", default?: number, min?: number, max?: number, smooth?: number, note?: string}`
(clamped; `smooth` is a critically damped spring time constant in seconds — expressions, bindings
and `blend` states — and `when` routing, so do not route on a smoothed input; smooth the binding instead (spec §5) — read the smoothed value while `getInput` returns the target) · `{"type": "trigger", note?: string}` (an edge: readable for one step, consumed once per layer). `note` is printed by `wisp describe`.

### `Action`

| Form | Meaning |
|---|---|
| `{"fire": string}` | fire a trigger (readable from the next step) |
| `{"set": Record<string, number \| boolean \| Expr>}` | set inputs (`E143` unknown input) |
| `{"toggle": string}` | flip a bool input (`E144` wrong input type) |
| `{"emit": string, data?: unknown}` | emit an `event` to the host |

### `State`

| Field | Type | Default | Meaning |
|---|---|---|---|
| `clip` | string | — | clip to play (`E140` unknown); **at most one** of `clip`/`pose`/`blend` per state (`E103`) |
| `pose` | string | — | hold a pose instead |
| `blend` | `{input: string, clips: {clip: string, at: number}[]}` | — | 1D blend by a number input |
| `speed` | number \| `Expr` | `1` | playback rate multiplier |
| `onEnter`, `onExit` | `Action[]` | — | run on entry / exit |
| `note` | string | — | free text |

A state with none of `clip`/`pose`/`blend` drives nothing ("rest").

### `Transition`

| Field | Type | Default | Meaning |
|---|---|---|---|
| `from` | string \| string[] | required | a state name, a list, or `"*"` (any state except `to`) |
| `to` | string | required | destination state (`E141` unknown) |
| `when` | `Expr` | — | condition |
| `after` | number \| `[min,max]` | — | seconds spent in the from-state; a range draws a seeded random delay on each entry |
| `onDone` | boolean | — | fires when the from-state's `once` clip finishes (`E147` if none does) |
| `duration` | number | `0.2` | crossfade seconds |
| `ease` | `Ease` | `"inOutSine"` | crossfade curve |

At least one of `when`/`after`/`onDone` is required (`E145`), and they **combine with AND** when
more than one is present: `{after: 1.8, when: "password"}` fires only once 1.8 s have passed
**and** `password` is true (spec §5.1). The step that fires a transition applies
the snapshot at full weight (`w = 0`), so numeric output is unchanged on that step; `w` advances by
`dt / duration` from the next step. `layer().state`, `is()` and stepped properties (`visible`) switch
immediately. Per step a layer fires up to **8** transitions; reaching the bound emits an `event` named
`wisp:transition-loop` with the layer name.

### `Layer`

| Field | Type | Default | Meaning |
|---|---|---|---|
| `name` | string | required | layer name, used by `is()`/`mix()` and `states()` |
| `mode` | `"override" \| "add"` | `"override"` | `override` replaces, `add` contributes numeric offsets (`E146`) |
| `initial` | string | required | starting state |
| `states` | `Record<string, State>` | required | |
| `transitions` | `Transition[]` | — | evaluated in array order, first match wins |

### `Listener`

| Field | Type | Default | Meaning |
|---|---|---|---|
| `on` | `"pointerdown"\|"pointerup"\|"click"\|"pointerenter"\|"pointerleave"\|"pointermove"` | required | event |
| `target` | string | — | node id to hit-test (node and descendants); omit for the whole artboard; an emitter is `E148` |
| `when` | `Expr` | — | extra condition |
| `pass` | boolean | `false` | let the next listener under the pointer also fire |
| `do` | `Action[]` | required | what to do |

Events are queued and dispatched at the start of the next step, each at its own coordinates;
consecutive `pointermove` events collapse to the last one. Front-most target first, artboard-wide
listeners last.

## Bindings

### `Binding`

| Field | Type | Default | Meaning |
|---|---|---|---|
| `target` | `PropPath` | required | numeric property (`E160` otherwise) |
| `expr` | `Expr` | required | expression producing the target value |
| `mode` | `"set" \| "add" \| "mul"` | `"add"` | `add`: `value += r·k`; `set`: `value = lerp(value, r, k)`; `mul`: `value *= lerp(1, r, k)` |
| `output` | `"value" \| "lag"` | `"value"` | `"value"` applies the spring position `s`; `"lag"` applies `s − g`, how far the spring trails its target (requires `spring`) — follow-through for hair, ears, hands, feet |
| `gain` | number | `1` | multiplies the result `r` before applying, for either output |
| `weight` | `Expr` | `1` | 0..1 multiplier on the result |
| `spring` | `SpringSpec` | — | smooth/spring follow |
| `clamp` | `[number, number]` | — | bounds the expression result |
| `note` | string | — | free text |

### `SpringSpec`

`{stiffness: number, damping: number, mass?: number = 1}` — semi-implicit Euler on
`a = (stiffness·(g − s) − damping·v) / mass`; or `{smooth: T}` — critically damped follow reaching
~63% of a step in `T` seconds. A spring starts at rest on its first target value.

## Bones, skins and constraints (spec §22, 0.3.0)

### `bone` (`BoneNode`)

A rigid container with a pivot and a tip. It draws nothing; its children ride it, and paths name it in a `skin`.

| Field | Type | Default | Animatable | Meaning |
|---|---|---|---|---|
| `type` | `"bone"` | required | — | |
| `id` | string | required | — | as for any node |
| `from` | `[number, number]` | parent bone's `to` | no | the pivot, in the parent's space; required unless the parent node is a bone (`E201`) |
| `to` | `[number, number]` | required | no | the tip, in the parent's space; must differ from `from` (`E201`) |
| `children` | `Node[]` | `[]` | — | nodes that ride the bone; a bone here is a child bone |
| `x`, `y` | number | `0` | yes | translation away from where the bone is drawn |
| `rotation` | number | `0` | yes | degrees clockwise about `from`; 0 is the bone as drawn |
| `opacity`, `visible`, `clip`, `note` | | | as `NodeBase` | |

No `scaleX`, `scaleY`, `skewX`, `origin` or `blend` (`E102`; `E120` when animated). Local matrix:
`T(x,y) · T(from) · R(rotation) · T(−from)`. Read-only: `value("<id>.tipX")`, `value("<id>.tipY")`,
the tip in artboard coordinates.

### `bones` (`BonesNode`, a run of bones)

`{ "id": "tail", "type": "bones", "points": [[x, y], …], "children": […] }` stands for the bones
`tail1 … tailN` (`N` = points − 1, at least 1), each from one point to the next and each the child of
the one before; `children` ride the last. It accepts `opacity`, `visible`, `clip` and `note`. The id
`tail` is not a node (nothing animates it or aims at it), but in a `bones` list it stands for all its
bones in order.

### `Skin` (the `skin` key of a `path`)

| Field | Type | Default | Meaning |
|---|---|---|---|
| `bones` | `string[]` | required | 1 to 32 bones (or run ids) of the scope; the first is the root, every other one a child bone of one listed before it (`E200`, `E202`) |
| `falloff` | number > 0 | a quarter of the shortest listed bone | px over which a point past a joint is handed to the next bone: smaller is a crisper joint |
| `detail` | number ≥ 1 | half the `falloff`, between 2 and 8 | px between the points the path is subdivided into, so that it can bend |
| `weights` | `number[][]` | automatic | one row per point of the subdivided path, one weight per listed bone, each row summing to 1 (`E203`); print the automatic ones with `wisp inspect <file> --skin <pathId>` |

A skinned path is drawn where its bones put its points; with every bone at 0 it is drawn as authored.
Its own transform does not move its points (`L222`). Every value its `d` takes must have the authored
structure (`E204`).

### `Constraint`

Every constraint has `type`, `bones` (`string[]`, run ids allowed), `mix` (number or `Expr`, default
`1`, clamped to 0..1) and `note`. Constraints run in order after the bindings and write the `rotation`
of their bones.

| `type` | Field | Type | Default | Meaning |
|---|---|---|---|---|
| `ik` | `bones` | 1 or 2 ids | required | one bone aims; two (the second a child bone of the first) reach (`E205`) |
| | `target` | string or `{x: Expr, y: Expr}` | required | a node id (its origin point) or a point in the scope's coordinates (`E112`, `E206`) |
| | `bend` | `1` or `-1` | as drawn, else `1` | which way the joint bends: `1` turns the second bone clockwise from the first |
| | `spring` | `SpringSpec` | — | the target follows through it |
| | `soften` | number ≥ 0 | `0` | px over which the limb eases into full reach |
| `follow` | `bones` | ids | required | a run: each a child bone of the one before (`E207`) |
| | `spring` | `SpringSpec` | required | how each bone's tip trails where it is carried |
| | `gain` | number | `1` | multiplies the trailing angle |
| `wave` | `bones` | ids | required | a run (`E207`) |
| | `amp` | number or `[root, tip]` | required | degrees; a pair grows along the run |
| | `freq` | number ≥ 0 | required | Hz |
| | `spread` | number | `1 / n` | turns of delay per bone; the default is one wavelength along the run |
| | `phase` | number | `0` | turns |

## Expressions

Literals: numbers, `true`, `false`, quoted strings (function arguments only).
Operators: `+ - * / %`, `< <= > >= == !=`, `&& || !`, `a ? b : c`, parentheses. Booleans are 1/0.
Names: every input, `time`, `dt`, `pointer.x`, `pointer.y`, `pointer.present`, `pointer.inside`,
`pointer.down`, `pointer.vx`, `pointer.vy`, `pointer.speed`, `pointer.idle`, and inside transitions
`state.time`, `state.loops`, `state.done`. `pointer.present` is true from the first pointer event
until the host calls leave; `pointer.inside` is present **and** within the artboard rectangle.
Before any pointer event both are false and `pointer.x/y` are the artboard center; after leave,
`pointer.x/y` keep their last values and `pointer.idle` keeps counting. A touch ending is only a
`pointerup`, never a leave. For "cry when the user leaves", latch presence in a small layer and
fire from its `gone` state — see recipe §4.13 in `skills/wisp/SKILL.md` (never test
`!pointer.present` directly: it is true at load).
Functions: `min max clamp abs sign floor ceil round sqrt pow sin cos tan atan2 deg rad lerp map
smoothstep step dist noise` · `is(layer, state)` · `mix(layer, state)` · `wx(node)` · `wy(node)` ·
`lookX(node, maxOffset, falloff)` · `lookY(node, maxOffset, falloff)` ·
`aimX(node, targetX, targetY, maxOffset, falloff)` · `aimY(…)` (the `lookX/lookY` vector toward
any artboard point — a text caret, another node via `wx/wy`; `lookX(n, m, f)` is exactly
`aimX(n, pointer.x, pointer.y, m, f)`, spec §6) · `prop(path)` · `rand()` (actions only).

Node ids, layer names, state names and property paths passed to functions are **quoted strings**
(`wx("head")`, `lookX("eyeL", 7, 220)`, `prop('head.rotation')`), single or double quotes. `prop(path)`
is the current numeric value of a property: in a binding it sees the layers and every earlier binding of
this step; in `when`/`speed`/`weight` it is the previous step's final value; non-numeric or unknown paths
are `E152`.

Parse errors are `E150`, unknown names/functions `E152` (with close matches), `rand()` outside an
action `E151`.

## Display list — `DisplayList`

| Field | Type | Meaning |
|---|---|---|
| `width`, `height` | number | artboard size |
| `background` | `RGBA \| null` | |
| `ops` | `DrawOp[]` | draw order |

`DrawOp`: `{op: "save"}` · `{op: "restore"}` · `{op: "clip", segs, transform, fillRule}` ·
`{op: "path", id, segs, strokeSegs?, transform, opacity, fill?, stroke?, fillRule?, shadow?, blend?}`.

`Mat` = `[a, b, c, d, e, f]` (canvas `setTransform` order). `RGBA` = `[r, g, b, a]`, 0..1,
non-premultiplied. `PathSeg` = `["M", x, y] | ["L", x, y] | ["C", x1, y1, x2, y2, x, y] | ["Z"]`,
absolute, already normalised, in the node's local space.

## Runtime API

```ts
parse(input: string | unknown): ParseResult          // { doc?, diagnostics }
lint(doc: WispDoc): Diagnostic[]
createInstance(doc: WispDoc, opts?: {seed?: number}): WispInstance
```

`WispInstance`: `doc`, `time`, `advance(dt)`, `settled` and `awake()` (0.2 preview, spec §19: true
when nothing can change until the host acts, so a frame loop may stop; `awake()` lists why not, in a
stable order — `wisp inspect --why-awake` prints the same list), `setInput(name, value)` (number,
bool or string), `getInput(name)`, `smoothedInput?(name)`, `fire(trigger)`, `pointerMove/Down/Up(x, y)`,
`pointerLeave()`, `pointerCancel()` (spec 0.1.9 — browser `pointercancel` / cancelled touch: clears
`pointer.down` and the pressed set with no `pointerup`/`click` listener and no pointer, velocity or
presence change),
`layer(name)`, `states()`, `forceState(layer, state)`, `on(type | "*", cb)`, `displayList()`,
`value(path)`, `worldBounds(nodeId)`, `hitTest(x, y)`.

`SimStep` (sim script `steps[]`, spec §10): `at` (seconds), `pointer` (`[x, y]` or `null` for leave),
`down` (`[x, y]`), `up` (`[x, y]`), `click` (`[x, y]`), `cancel` (`true` — cancels the current press
without moving the pointer or firing listeners), `set` (inputs map), `fire` (trigger name), `expect`,
`snapshot` (filename).

`LayerStatus` = `{state: string, time: number, transition?: {from, to, progress}}`.
`WispEvent` = `{type: "event", name, data?, time}` | `{type: "statechange", layer, from, to, time}` |
`{type: "input", name, value, time}`.
`Diagnostic` = `{severity: "error"|"warning"|"info", code: string, path: string, message: string,
hint?: string}`.

## Limits (spec §17)

| Limit | Value | Beyond it |
|---|---|---|
| Document size | 8 MiB of JSON | `E170` |
| Nodes | 20,000 | `E170` |
| Tree depth | 64 | `E170` |
| Path segments per shape / total | 20,000 / 400,000 | `E170` |
| Keyframes per track | 10,000 | `E170` |
| Expression length / nesting depth | 4,000 chars / 64 | `E150` |
| Layers / states per layer / transitions per layer | 64 / 256 / 2,048 | `E170` |
| Emitter `max` | 2,000 | clamp |
| Particles spawned per emitter per step | `max` (excess credit discarded) | clamp |
| Numbers (geometry and time) | finite, `\|x\| ≤ 1e9` | `E103` |
| Bones in one skin / constraints per scope | 32 / 256 | `E170` |
| Parts per segment of a skinned path | 64 (subdivided segments count toward the path limits) | clamp (`E170`) |

## Diagnostics

Errors: `E100` not JSON · `E101` version · `E102` unknown key · `E103` wrong type · `E110` duplicate id ·
`E111` invalid id · `E112` unknown node reference · `E113` unknown palette color · `E114` invalid color ·
`E115` invalid path data · `E120` unknown/static property · `E121` value type mismatch · `E130` morph
mismatch in a clip · `E131` keyframe order/range · `E132` unknown easing · `E133` unknown pose ·
`E135` morph mismatch across states · `E136` (warning) blend clips drive different properties ·
`E137` (spec 0.1.8) paint kind or gradient stop count mismatch across states ·
`E140` unknown clip · `E141` unknown state · `E142` unknown layer · `E143` unknown input ·
`E144` wrong input type · `E145` transition without a condition · `E146` non-numeric in `add`/`osc` ·
`E147` `onDone` without a `once` clip · `E148` listener target is an emitter · `E150`–`E152`
expression errors · `E160` non-numeric binding target · `E170` engine resource limit exceeded
(document size 8 MiB, 20,000 nodes, tree depth 64, path segments 20,000/shape, keyframes
10,000/track, layers/states/transitions caps — reports the limit and measured value, spec §17;
ordinary documents never approach these) · `E180` (0.2 preview) unknown font on a `text` node ·
`E181` (0.2 preview) malformed or unsupported embedded font · `E200` (0.3.0, spec §22) a `bones`
list names something that is not a bone · `E201` zero-length bone, or no `from` under a parent that
is not a bone · `E202` bad skin (not on a path, empty, a bone twice, or not one tree under the first
bone) · `E203` bad `weights` · `E204` a skinned path's `d` driven with another structure ·
`E205` bad `ik` bones · `E206` bad `ik` target · `E207` `follow`/`wave` bones are not a run.

Lints: `L201` loop seam · `L202` segment shorter than 2 frames · `L203` zero-duration pop ·
`L204` unreachable/trap state · `L205` unused input/clip/pose/trigger · `L206` pointer binding without
a spring · `L207` opacity/scale out of range (skipped for clips played only by `mode: "add"` layers, spec §11, 0.2.5) · `L208` emitter can exceed `max` · `L209` drawn entirely
off-artboard at rest **with nothing able to bring it in** — no clip, pose or binding drives the
position, scale or rotation of the node or of any ancestor, so off-screen pages that slide in are fine
(spec §11, revision 0.2.3) · `L210` (sim) a **pop**: a burst of one, two or three consecutive frames,
each changing a property at 60 fps by more than its limit — rotation 14°, position 16 px, scale 0.25,
opacity 0.4 — whose smallest change is more than 2.5× the larger of the changes on the frame just
before the burst and the frame just after it; fast but smooth motion (a page slide, an eased arrival,
a four-frame blink, sustained motion) passes and needs no exemption, a teleport smeared over two or
three frames does not, and a frame outside the script counts as no change (spec §11;
a sim script may still declare a `continuity` override with `ignore`/`limits`/`reason` for a
deliberate jump, spec §10) ·
`L211` the **document** has no always-on life: no layer's `initial` state plays a looping clip or
oscillator and there are no bindings or constraints (info, once per document; a rest state that drives nothing is
normal when another layer supplies the idle motion) ·
`L212` self-referential `wx/wy/look` without a spring · `L213` mutually-true transition pair ·
`L214` shape can never be seen: fully transparent paint, zero area, or hidden with nothing animating
`visible`/`opacity` (CLI lint) · `L215` (0.2 preview) character has no glyph in the `text` node's
font · `L216` (0.2 preview) a `text` node shows a string input but its font does not cover printable
ASCII · `L217` (components preview) a component that is never placed ·
`L219` (0.3.0, spec §22) a listed bone moves no point of its skin, or a point lies far from every
listed bone · `L220` an `ik` over bones drawn in line with no `bend` · `L221` an `ik` target that
reads the pointer with no `spring`, or a shape target whose `origin` is not on the shape (left at 0, 0) · `L222` something animates
the transform of a skinned path · `L223` a closed skinned path whose fold will show (`evenodd`, or an
outline bent by an `ik` or keyed past 100°) · `L224` keys on a bone that an always-on `ik` overwrites.
`L205` also reports a bone that nothing uses.
