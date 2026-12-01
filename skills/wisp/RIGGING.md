# Rigging: limbs that bend, paws that reach, tails that follow

Read this when a character needs an elbow, a knee, a neck, a tail, hair or an ear that bends instead
of swinging like a board. It builds on `SKILL.md` (same folder): the document format, clips, layers
and `wisp check` are explained there. The exact rules are in `docs/SPEC.md` §22; `wisp schema bone`,
`wisp schema skin` and `wisp schema ik` list every key.

Two recipes cover almost everything:

| You are drawing | Draw it as | Move it with |
|---|---|---|
| An arm, a leg, a neck, a trunk, an antenna: the same width all along | **one straight line with a thick round stroke** (§1) | keys on the bones, or `ik` toward a target |
| A tail, a tentacle, hair, a ribbon, a flag: it tapers, and it curves along its whole length | **one tapered filled shape on a run of bones** (§2) | `wave` for life, `follow` to trail the body |

Both are complete documents in `examples/cookbook/`: `arm-reach` and `tail-wag`. `examples/bones/`
is a whole character built from nothing else.

## 0. Bones in one screen

```json
{ "id": "upper", "type": "bone", "from": [120, 104], "to": [180, 104], "children": [
  { "id": "fore", "type": "bone", "to": [240, 104], "children": [
    { "id": "hand", "type": "ellipse", "cx": 240, "cy": 104, "rx": 15, "ry": 15, "fill": "#ffb38a" } ] } ] }
```

- A **bone** is a pivot (`from`) and a tip (`to`). It draws nothing. It turns about `from`.
- A bone inside a bone is its **child bone**; leave its `from` out and it starts at the parent's `to`.
- `from` and `to` are **where the bone is drawn**, in the coordinates of the group the bone is in:
  the same numbers as the art beside it. `rotation: 0` means "as drawn".
- `rotation`, `x`, `y`, `opacity` and `visible` animate like any property:
  `"fore.rotation": [{ "t": 0, "v": 0 }, { "t": 0.4, "v": 70 }]`. A bone has no scale.
- Anything in a bone's `children` **rides it** rigidly: a hand on a forearm, a hat on a head.
- A **path bends** with bones when it names them: `"skin": { "bones": ["upper", "fore"] }`.
- `value("fore.tipX")` / `tipY` read where a bone's tip is, in artboard coordinates. Use them in sim
  scripts.

Put a limb's paths and its bones **in the same group**. Their numbers then mean the same thing, and
whatever moves the group moves both.

## 1. A limb: one straight line with a thick round stroke

```json
{ "id": "armLine", "type": "path", "d": "M 120 104 L 240 104", "fill": null,
  "stroke": { "color": "#3b2b3f", "width": 30, "cap": "round", "join": "round" },
  "skin": { "bones": ["upper", "fore"] } },
{ "id": "arm", "type": "path", "d": "M 120 104 L 240 104", "fill": null,
  "stroke": { "color": "#ff8a5c", "width": 22, "cap": "round", "join": "round" },
  "skin": { "bones": ["upper", "fore"] } },
{ "id": "upper", "type": "bone", "from": [120, 104], "to": [180, 104], "rotation": 62, "children": [
  { "id": "fore", "type": "bone", "to": [240, 104], "rotation": 24, "children": [
    { "id": "hand", "type": "ellipse", "cx": 240, "cy": 104, "rx": 15, "ry": 15, "fill": "#ffb38a",
      "stroke": { "color": "#3b2b3f", "width": 4 } } ] } ] }
```

1. **The limb is its centre line**: `M shoulder L wrist`, `fill: null`, a stroke as wide as the limb,
   `cap` and `join` both `round`. A stroke has no inside to fold over, so the elbow stays round at
   90°, 135° and 165°.
2. **An outline is the same line again**, behind it, wider by twice the outline width, in the
   outline colour. A highlight is a third, thin line. Each names the same bones.
3. **Draw it straight, then pose it.** The bones lie end to end along the line; the resting pose is a
   `rotation` on each bone (`62` and `24` above). A corner drawn into the path stays a corner inside
   every bend. A line that is straight when the bones are at 0 bends as a smooth curve.
4. **The hand rides the last bone**: it is a child of `fore`, drawn at the wrist.
5. Bones come **after** the paths in the node list when their children (the hand) should be on top.

Do not draw a limb as a closed outline (a long rounded rectangle). Bent past a right angle, an outline
crosses itself inside the joint, and a stroke on it shows there. `lint` says so (`L223`).

### Move it with keys

A wave is two tracks:

```json
"hello": { "duration": 1.8, "loop": "once", "tracks": {
  "upper.rotation": [ { "t": 0, "v": 62 }, { "t": 0.4, "v": -70, "ease": "outBack" }, { "t": 1.4, "v": -70 }, { "t": 1.8, "v": 62 } ],
  "fore.rotation":  [ { "t": 0, "v": 24 }, { "t": 0.4, "v": -30 }, { "t": 0.65, "v": -80 }, { "t": 0.9, "v": -30 }, { "t": 1.15, "v": -80 }, { "t": 1.4, "v": -30 }, { "t": 1.8, "v": 24 } ] } }
```

Rotation is degrees clockwise, as everywhere in Wisp. A child bone's rotation is relative to its
parent, so turning `upper` carries `fore` with it.

### Move it with `ik`: put the hand on a target

```json
"constraints": [
  { "type": "ik", "bones": ["upper", "fore"], "bend": 1, "soften": 12,
    "target": { "x": "max(pointer.x, 150)", "y": "pointer.y" }, "spring": { "smooth": 0.1 },
    "mix": "mix(\"reach\", \"out\")" }
]
```

`constraints` is a list beside `nodes` and `bindings`. An `ik` solves the two rotations every step so
that the tip of the last bone lands on the target.

| Key | What to write |
|---|---|
| `bones` | The two bones, parent first. One bone alone just aims at the target. |
| `target` | A point, `{ "x": expr, "y": expr }`, in the coordinates of the document (or of the component the constraint is in): `pointer.x`, an input, any expression. Or a node id: the target is that node's `origin` point, so give the node an `origin`, or use a group placed with `x`/`y`. |
| `bend` | Which way the joint bends. `1`: the second bone turns clockwise from the first; `-1`: the other way. Always write it when the bones are drawn in line (`L220`). Render with `--bones`, and flip it if the elbow is on the wrong side. |
| `spring` | The target follows through it. Write `{ "smooth": 0.1 }` whenever the target is the pointer (`L221`), or the hand snaps. |
| `mix` | 0..1, a number or an expression: how much of the solved pose replaces the animated one. `mix("reach", "out")` is the weight of state `out` in layer `reach`, so the reach fades in and out with that layer's transitions. With `mix` at a constant 1, keys on the same bones are never seen (`L224`). |
| `soften` | Pixels over which the arm eases into full stretch instead of locking straight. 10–15% of the limb. |

What `ik` does at the edges, so you can plan for it:

- **Target out of reach**: the limb straightens and points at it. It never stretches.
- **Target on the shoulder**: the arm folds and keeps its direction. No jump, no NaN.
- **A target that crosses the shoulder flips the arm**, in one frame. That is geometry, not a bug,
  and the continuity check reports it (`L210`). Keep the target on the limb's own side:
  `"x": "max(pointer.x, 150)"` for an arm whose shoulder is at 120. For two arms, give each its own
  side and fade each one's `mix` (the showcase reads the body's lean:
  `smoothstep(1.2, 2.4, prop("body.rotation"))`).

### Planted feet

A leg is the same limb. Its target is a foot that stays where it is:

```json
{ "id": "body", "type": "group", "origin": [240, 270], "children": [
  { "id": "legL", "type": "path", "d": "M 224 270 L 224 334", "fill": null,
    "stroke": { "color": "#e25a45", "width": 16, "cap": "round", "join": "round" },
    "skin": { "bones": ["thighL", "shinL"] } },
  { "id": "thighL", "type": "bone", "from": [224, 270], "to": [224, 302], "children": [
    { "id": "shinL", "type": "bone", "to": [224, 334] } ] } ] },
{ "id": "footL", "type": "group", "origin": [216, 328], "children": [
  { "id": "footLShape", "type": "ellipse", "cx": 216, "cy": 334, "rx": 17, "ry": 9, "fill": "#ffb38a" } ] }
```
```json
{ "type": "ik", "bones": ["thighL", "shinL"], "target": "footL", "bend": -1 }
```

- The foot is **outside** the group that moves, so it does not move with it.
- The leg is drawn **longer than the way to the foot** (64 px of bone for 58 px of distance). That
  slack is what lets the knee bend. A leg exactly as long as the distance locks straight and the knee
  snaps the moment the body dips.
- Let the body bob and lean with a clip or a binding. The knees follow by themselves.

## 2. A tail: one tapered shape on a run of bones

```json
{ "id": "tailFur", "type": "path", "fill": "#7c5cff",
  "d": "M 120 114 L 270 126 A 4 4 0 0 1 270 134 L 120 146 Z",
  "skin": { "bones": ["tail"], "falloff": 22 } },
{ "id": "tail", "type": "bones", "points": [[120, 130], [145, 130], [170, 130], [195, 130], [220, 130], [245, 130], [270, 130]] }
```
```json
"constraints": [
  { "type": "wave",   "bones": ["tail"], "amp": [1, 9], "freq": 0.7 },
  { "type": "follow", "bones": ["tail"], "spring": { "smooth": 0.08 } }
]
```

1. **`"type": "bones"` writes a chain as a list of points.** Seven points make six bones named
   `tail1` … `tail6`, each the child of the one before. In a `bones` list, `"tail"` means all of them.
   `tail` itself is not a node: animate `tail3.rotation`, never `tail.rotation`.
2. **The shape is a filled outline** that tapers from root to tip, drawn around the run. Draw it
   straight; the bones give it its curve. It needs only a few points: Wisp adds the points it needs
   to bend. Hide the root under the body.
3. **Six to eight bones, and `falloff` about one bone length.** With four bones, or with the default
   `falloff`, a tail shows its joints. With these two settings it curves.
4. **`wave`** is the life: `amp` in degrees, a pair `[root, tip]` so the tip moves most; `freq` in
   Hz, 0.5–0.8 for a lazy sway, 2–3 for a wag.
5. **`follow`** makes each bone trail where it is carried, so the tail whips when the body turns,
   without one key. `{ "smooth": 0.05 }` to `0.12` drags softly. An underdamped spring
   (`stiffness`/`damping`) makes each bone wiggle by itself: use it only for something floppy.
6. More paths can share the run: a lighter tip, stripes. A path lists **only the bones that reach
   it**: stripes near the root list `["tail1", "tail2", "tail3"]`, or `lint` reports the idle ones
   (`L219`).

Hair, ears and antennae are short tails: two or three bones, `follow` only.

## 3. Skin settings

`"skin": { "bones": [...], "falloff": px, "detail": px, "weights": [...] }`. Only `bones` is needed.

- **`bones`**: the first is the root; each of the others is a child bone of one listed before it.
- **`falloff`**: how many pixels past a joint a point takes to change over to the next bone. Default:
  a quarter of the shortest bone, a crisp joint for a limb. Larger is a softer curve.
- **`detail`**: the spacing of the points Wisp adds so the path can bend. The default is right;
  raise it only for a path with thousands of points.
- **`weights`**: explicit weights, for the rare shape the automatic ones get wrong.
  `wisp inspect <file> --skin <pathId> --json` prints them in the form this key takes.

A skinned path is drawn where its bones put it. Moving, rotating or scaling the path itself does
nothing (`L222`): move the bones, or the group that holds both. Use the default fill rule (`L223`).
A `d` animated by a clip still bends, as long as every value has the authored structure (`E204`).

## 4. How a step runs

Layers, then bindings, then **constraints in the order they are written**, then the paths are bent.

- A constraint adds to what the layers and bindings left, and starts from that again every step.
- In a constraint's expressions, `prop("body.rotation")` is this step's value after the bindings.
  In a binding, `prop("fore.rotation")` is the value **before** any constraint.
- A binding with `output: "lag"` cannot trail a bone that an `ik` places. Use `follow`.
- A `wave` never rests (`settled` stays false), like a looping clip. An `ik` with a spring rests once
  the target stops.

## 5. Check a rig

`wisp check <file>` first, as always. Then look, and ask:

```sh
wisp check examples/cookbook/arm-reach.wisp.json
wisp render examples/cookbook/arm-reach.wisp.json -o reach.png --t 2 --pointer 215,60 --bones
wisp sheet examples/cookbook/tail-wag.wisp.json -o tail.png --states --set turn=1 --bones
wisp inspect examples/cookbook/arm-reach.wisp.json --t 2 --pointer 300,40
wisp inspect examples/cookbook/arm-reach.wisp.json --skin arm
wisp schema ik
```

`--bones` draws every bone over the picture, from its pivot (a dot) to its tip, with its id, and a
red cross on every `ik` target, joined to the tip that reaches for it. Look for: bones lying along
their limb; the elbow on the side you meant; no line between a tip and its cross. A faint cross with
no line is an `ik` that is off (`mix` 0).

`inspect` says why a limb is where it is. The fourth command above prints:

```
bones (artboard coordinates, now):
  upper: [120,104] -> [176.24,83.11] length 60 rotation -20.38
  fore (under upper): [176.24,83.11] -> [233.05,63.8] length 60 rotation 1.61
constraints:
  0 ik [upper, fore] -> (max(pointer.x, 150), pointer.y) mix `mix("reach", "out")` = 1: upper=-20.38 fore=1.61
      target at [300,40], 191.04 px from the first pivot; reach 120 px; tip is 71.05 px from the target: out of reach by 71.04 px: the limb points at the target
```

The last line of an `ik` is the answer to "why does the hand not reach":

| It says | It means |
|---|---|
| `reached` | The tip is on the target. |
| `out of reach by N px` | The target is farther than the bones are long. The limb points at it. Move the target, or draw a longer limb. |
| `closer than the two bones can fold` | The target is nearer the shoulder than the difference of the two bone lengths. Make the bones more equal. |
| `mix is 0.3` | The `ik` is only partly on: the layer or expression in `mix` is not at 1 yet. |
| `within the last N px of reach, where soften eases the limb in` | `soften` is holding the limb back from locking straight. That is its job. |
| `the target is still N px from where its spring is taking it` | The spring has not caught up. Look later, or use a smaller `smooth`. |

`inspect --skin <path>` lists every point of a skinned path with the weight of each bone on it, to
see which bone moves which part.

In a sim script, expect the tip, not the rotations:

```json
{ "at": 0.5, "pointer": [215, 60] },
{ "at": 2.0, "expect": { "values": { "fore.tipX": { "near": 215, "tol": 1 }, "fore.tipY": { "near": 60, "tol": 1 } } } }
```

Move the pointer in the script the way a finger does: in jumps, from one side to the other. The
continuity check then tells you whether a jump of the pointer becomes a jump of the limb.

## 6. Errors and lints

| Code | It means | Do this |
|---|---|---|
| `E200` | A `bones` list names something that is not a bone here | Check the id; a run's bones are `<id>1`, `<id>2`, … |
| `E201` | A bone with no length, or a top bone with no `from` | Give `from` and a different `to` |
| `E202` | `skin` on something that is not a path; an empty list; a bone twice; bones that are not one chain or tree under the first | List the root first, then its child bones |
| `E203` | `weights` with the wrong number of rows or columns, or a row that does not sum to 1 | Start from `inspect --skin <id> --json` |
| `E204` | A clip or pose gives a skinned path a `d` with another structure | Keep the same commands in every value of `d` |
| `E205` | An `ik` with more than two bones, bones that are not parent and child, or a bone in two `ik`s | Two bones, parent first; one `ik` per limb |
| `E206` | An `ik` target that is one of its own bones or inside them | Aim at something outside the limb |
| `E207` | `follow` or `wave` over bones that are not a chain | List a run, each bone the child of the one before |
| `L219` | A listed bone moves no point, or the path is far from its bones | The bones and the path are not in the same place: same group, same numbers. Or drop the idle bone |
| `L220` | An `ik` over bones drawn in line, with no `bend` | Write `"bend": 1` or `-1` |
| `L221` | An `ik` follows the pointer with no spring; or its target is an ellipse or rect with no `origin` (or one left at 0, 0) | Add `"spring": { "smooth": 0.1 }`; give the target an `origin` |
| `L222` | Something animates the transform of a skinned path | Animate the bones, or the group around both |
| `L223` | A closed outline bent far enough to cross itself, or `evenodd` | Draw the limb as a stroked centre line (§1) |
| `L224` | Keys on a bone that an `ik` with `mix` 1 always overrides | Give the `ik` a `mix` expression, or drop the keys |

## 7. What goes wrong, in the order it usually does

1. **The path does not bend, or bends in the wrong place.** The bones are not on it. Path and bones
   must be in the same group and use the same coordinates. `--bones` shows it at once.
2. **The elbow bends backwards.** Flip `bend`.
3. **The elbow has a kink.** The limb was drawn already bent. Draw it straight and pose it with
   `rotation`.
4. **The hand snaps to the pointer.** No `spring` on the `ik`.
5. **The arm flips.** The target crossed the shoulder. Clamp the target to the limb's side.
6. **The knee snaps.** The leg has no slack: draw it longer than the distance to the foot.
7. **The tail looks like a folding ruler.** Too few bones or too small a `falloff`: 6–8 bones,
   `falloff` about one bone length.
8. **The tail wriggles like a snake.** An underdamped `follow` spring. Use `{ "smooth": 0.08 }`.
9. **The target is a shape and the limb aims at the corner of the artboard.** A node's target point is
   its `origin`. Give it one.
10. **Keys on the arm do nothing.** An `ik` with `mix` 1 owns those bones. Fade it with a layer.
