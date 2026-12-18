---
name: wisp
description: Make and edit Wisp interactive animations (*.wisp.json) — vector art, timeline clips, a state machine and pointer interactivity in one JSON file, checked and rendered by the wisp CLI (npx wisp-anim). Use when asked for an animated mascot, character, icon, button, toggle, loader, illustration or empty state with Wisp, to rig a limb that bends, a hand that reaches or a tail that follows (bones, ik; see RIGGING.md), or to fix, review or explain any *.wisp.json document.
---

# Wisp authoring guide — Wisp format 0.1 · spec revision 0.3.0

Wisp is vector art, clips, a layered state machine and pointer interactivity in **one JSON file**
(`*.wisp.json`). You write text, never pixels, so two things decide the result: **start from something
that already looks finished**, and **work in a loop** — edit, `wisp check`, look at the sheet, fix.

## Quick start: begin from a finished starter

Run the CLI as `npx wisp-anim` (nothing to install), or as `./bin/wisp.mjs` in a checkout of the repository; the commands below write it as `wisp`, and the longer docs as `pnpm wisp`. Do not run a bare `npx wisp` outside a project that has installed `wisp-anim`: the npm package named `wisp` is an unrelated project.

```sh
wisp new buddy --kind character             # buddy.wisp.json + buddy.sim.json, finished-looking and working
wisp check buddy.wisp.json --sheet buddy.png   # validate, lint, every sim (continuity on), a states sheet
```

| `--kind` | What it writes | Start from it for |
|---|---|---|
| `character` | a creature that breathes, blinks, watches the pointer and hops with sparkles when pressed | mascots, pets, avatars, companions, anything with a face |
| `icon` | a favourite button (a star): dips while pressed, pops with overshoot, ring + rays + sparks, a calm "off" | bookmark, follow and reaction buttons, toggles, tab or toolbar icons, any control |
| `scene` | a spot illustration (photo cards + an add badge): staggered entrance, floating idle, pointer depth, a tap reaction | empty, success and error states, onboarding art, cards, hero illustrations, anything with several objects |

`--palette fresh|calm|warm|berry|night` picks the colours (see The look, rule 1). Every starter passes
`wisp check` as written; `--strict` fails (`STARTER`) until the subject is redrawn, because a starter
handed back as it came answers nobody's request. Edit, re-run, **open the sheet**; `--watch` re-runs
on every save.
Every command takes `--json` (one JSON object); exit 0 ok, 1 findings, 2 usage.

**Keep the bones, change the subject.** A starter is never the answer to the request: it is a star,
a sprout creature, a stack of photos, and it is the *same* star, creature and photos for everyone who
runs the command. It is the quality bar the answer starts at. Keep what makes it look finished — the
`palette` roles, the gradient shading, the glow behind the subject, the ground shadow that reacts,
the press feedback, the timing of each clip, the shape of the sim script — and **redraw the subject
as what was asked for**. At the least:

- **a silhouette of its own**: replace the body's or the glyph's `d`, or what is on the card;
- **one feature the starter does not have**: ears, hair, a tail, a hat, a prop that says what the
  product is;
- **a reaction and a mood that fit the brief** (a bank's mascot nods, a game's mascot bounces), with
  state, input and event names to match;
- **a palette chosen for the product**, and your own `name` and `description`.

Replace a part's `d` or sizes **in place**, keeping its `id`, `origin` and paint, so every clip and
binding that names it keeps working; add parts in the same style. Nothing fits? Take the nearest kind
for its look and replace the art.

`wisp new pop` with no `--kind` writes the smallest skeleton instead — one node, two clips, one layer,
one listener, one binding (trimmed):

```json
{ "wisp": "0.1", "name": "pop",
  "description": "What it is, and which inputs, triggers and events a host must wire.",
  "artboard": { "width": 320, "height": 240, "background": "#fff6e8" },
  "nodes": [ { "id": "ball", "type": "group", "origin": [160, 170], "children": [
    { "id": "ballBody", "type": "ellipse", "cx": 160, "cy": 130, "rx": 40, "ry": 40, "fill": "#ff8e6b" } ] } ],
  "clips": {
    "breathe": { "duration": 2, "loop": "loop", "tracks": { "ball.scaleY": [ { "t": 0, "v": 1 }, { "t": 0.85, "v": 1.04 }, { "t": 2, "v": 1 } ] } },
    "pop": { "duration": 0.5, "loop": "once", "events": [ { "t": 0.1, "name": "popped" } ],
             "tracks": { "ball.scaleY": [ { "t": 0, "v": 1 }, { "t": 0.1, "v": 0.82 }, { "t": 0.26, "v": 1.12, "ease": "outBack" }, { "t": 0.5, "v": 1 } ] } } },
  "machine": {
    "inputs": { "boop": { "type": "trigger" } },
    "layers": [ { "name": "main", "initial": "idle",
      "states": { "idle": { "clip": "breathe" }, "pop": { "clip": "pop" } },
      "transitions": [ { "from": "idle", "to": "pop", "when": "boop", "duration": 0.08 },
                       { "from": "pop", "to": "idle", "onDone": true, "duration": 0.3 } ] } ],
    "listeners": [ { "on": "click", "target": "ballBody", "do": [ { "fire": "boop" } ] } ] },
  "bindings": [ { "target": "ball.x", "expr": "lookX(\"ball\", 18, 240)", "mode": "add", "spring": { "smooth": 0.18 } } ] }
```

Nodes draw where you authored them: `x`, `y`, `rotation` and `scale` are offsets from the drawn
geometry, at rest 0, 0, 0 and 1 unless the node authors another value. A track **replaces** the
property's value, so key around what the node authors (a card authored at `"rotation": -4` floats
between −4 and −3, not between 0 and 1); an `add` binding, like `ball.x` above, adds on top.
`pop.sim.json` drives it and states what must be true (§5):

```json
{ "seed": 1, "until": 2.5, "steps": [
  { "at": 0, "pointer": [300, 130] },
  { "at": 0.6, "expect": { "states": { "main": "idle" }, "values": { "ball.x": { "gt": 8 } } } },
  { "at": 0.7, "click": [160, 130] },
  { "at": 0.9, "expect": { "states": { "main": "pop" }, "events": ["popped"] } } ] }
```

## The look: eight rules with numbers

A first draft goes wrong in the same ways every time: flat single-colour fills, no shadow, a small
subject in an empty artboard, pure black on pure white, everything centred and mirrored. These rules
fix that, and the starters follow every one of them.

**1. A palette of roles, one accent.** Put the colours in root `palette` and paint with `"$role"`
(it works in fills, gradient stops, strokes, shadows and keyframe values), so a recolour is one edit.

| Role | Paints | `fresh` | `calm` | `warm` | `berry` | `night` |
|---|---|---|---|---|---|---|
| `ground` | the artboard | `#EEF6F4` | `#F3F4EC` | `#FFF4EA` | `#F8F1FB` | `#14161F` |
| `glow` | the soft shape behind the subject | `#D6EFE9` | `#E2EBD7` | `#FFE4CE` | `#ECDDF8` | `#1F2440` |
| `surface` | a card or button face | `#FFFFFF` | `#FFFFFF` | `#FFFFFF` | `#FFFFFF` | `#2E3450` |
| `body` | the subject's main colour | `#4DBFB0` | `#8DBB93` | `#FF8E6B` | `#A77BF3` | `#7C8CFF` |
| `shade` | its far side, feet, back limbs | `#2A8F8A` | `#5B916E` | `#E25A45` | `#7B4FD1` | `#4B57D6` |
| `light` | its lit side, belly, soft fills | `#B5EDE1` | `#D5EDD2` | `#FFCDB3` | `#DDCBFF` | `#BFC7FF` |
| `accent` | the one colour that pops, under 10% of the area | `#FF8A65` | `#F4A261` | `#FFC53D` | `#FF5F8F` | `#FF7AA8` |
| `accentLight` | the accent's lit tone | `#FFC4A8` | `#FBD3A6` | `#FFE49A` | `#FFA3BE` | `#FFB3CC` |
| `ink` | eyes, mouth, marks: the darkest tone | `#17363B` | `#26392F` | `#3B2233` | `#2C1D45` | `#0F1120` |

Derive the rest from `ink` with alpha: `shadow` = ink + `24` (14%), `line` = ink + `1F` (12%, placeholder
bars and dividers), `mute` = ink + `73` (45%, an unselected icon). Never `#000` or `#FFF` for ground or
ink: tint the neutrals toward the body's hue. Five to seven colours in all. A see-through accent laid
over a different hue turns to mud (coral at 40% on teal is brown): make cheeks and overlays a **light,
nearly opaque** tint instead (`#FFB59CE6`).

**2. Fill the artboard.** One subject: 320×320 (an icon 240×240, a scene 400×300). The subject's box is
**55–70% of the shorter side**, with at least 8% margin at its most extreme pose (the top of a jump,
the end of a burst). Put a `glow` shape behind it — a circle with a radial gradient `$glow → $ground`,
or a soft blob — and three or four small floaters (a dot, a ring, a sparkle) of **different sizes,
off any grid, never mirrored**, so the subject sits in a place instead of floating in a void.

**3. One light, upper left, on every form.**

- A round body: a radial gradient whose centre is pulled up and left — `cx = x − 0.35·rx`,
  `cy = y − 0.45·ry`, `r ≈ 2·rx` — with stops `0 $light`, `0.45 $body`, `1 $shade`.
- A flat face (card, button): `$surface` for the first 60–65%, falling to `$glow` at the far corner,
  plus `"shadow": { "color": "$shadow", "blur": 22, "y": 10 }`.
- A small glossy part (heart, badge, gem): `$accentLight → $accent`, light at the upper left.
- One highlight: a white ellipse at 35–55% alpha, upper left, rotated about −30°, a quarter of the
  form's width. In an eye: a big glint up-left and a small one down-right.
- Gradient coordinates are in the node's own space: a path drawn around `0,0` and placed with `x`/`y`
  takes gradient coordinates around `0,0` too.

```json
{ "id": "torso", "type": "ellipse", "cx": 160, "cy": 184, "rx": 70, "ry": 80,
  "fill": { "type": "radial", "cx": 135, "cy": 148, "r": 150, "stops": [
    { "offset": 0, "color": "$light" }, { "offset": 0.45, "color": "$body" }, { "offset": 1, "color": "$shade" } ] } },
{ "id": "shine", "type": "ellipse", "origin": [124, 136], "cx": 124, "cy": 136, "rx": 17, "ry": 9, "rotation": -32, "fill": "#FFFFFF66" }
```

**4. Ground it, and make the ground react.** An ellipse under the subject, about 0.9 × its width and a
seventh as tall, filled `$shadow`. One binding shrinks it while the subject is in the air:

```json
{ "target": "shadow.scaleX", "expr": "clamp(1 + prop(\"buddy.y\") / 110, 0.5, 1.1)", "mode": "mul" }
```

**5. A face.** One egg shape can be the whole character: head and body in one. Each eye is 20–24% of
the head's width; the eye centres sit about 1.5 eye-widths apart, at or just below the middle of the
head. The pupil is 60% of the eye, in `$ink`, clipped to the eye white (`"clip": "eyeWhiteL"`). The
mouth is small — 12–15% of the head's width — between the eyes and a little below them; cheeks sit
just outside and below the eyes.

**6. One line weight, round everything.** Choose once: no outlines at all (soft and shaded, as the
starters are), or the same ink outline on every form. Stroke width is the artboard width / 100 (3–3.5
at 320; an icon glyph 5 at 240) with `"cap": "round", "join": "round"`. Corner radius: 16–20 for a
card, 6 for a small tile, half the height for a pill. An icon glyph is 45–50% of its button.

**7. Break the symmetry.** Tilt the card −4°, hang the badge off one corner, give the floaters three
different sizes, let one leaf be lighter than the other. Odd counts read better than even ones.

**8. Words: decide who draws them.** A mascot, an icon or a spot illustration carries no words: the
host's interface sets them beside it (crisper, translatable), and `description` says what copy belongs
with it. A whole screen — an empty state with its headline, a toast, a card with a number — includes
them. Words that never change are baked into plain paths, one per letter, to paste into `nodes`
(`wisp text "Nothing here yet" --font Inter-Bold.ttf --size 22 --align center --x 200 --y 262 -o
headline.json`; no font ships with the document). Live words (`${count}`, a host string) are a `text`
node with `wisp font embed` (§7.4). Use a font file you may redistribute — an open-licensed family
such as Inter, Noto Sans or DejaVu Sans; a system font's licence may not allow embedding it. One
family, two sizes: the headline is the artboard width / 16, bold, `$ink`; the line under it is the
width / 26, regular, `mute`. Centre both under the art, 20–28 px below it and 8–10 px apart. A button
is a pill (radius half its height) in `$ink` or `$accent` with a white label.

## Motion: the numbers

| Move | Duration | Easing | Amount |
|---|---|---|---|
| Press, while held | 0.08 s | `outQuad` | scale 0.92–0.95. Answer on `pointerdown`, not on `click`; release on `pointerup` **and** `pointerleave` so nothing sticks down |
| Release, pop | 0.3–0.5 s | `outBack` | overshoot to 1.15–1.25, back through 0.96, rest |
| Anticipation, before any big move | 0.08–0.12 s | `inQuad` | 10–30% of the move in the **opposite** direction: shrink before a pop, squash before a jump |
| Jump | 0.24 s up, 0.2 s down | `outQuad` up, `inQuad` down | height 15% of the artboard; `scaleY 1.1 / scaleX 0.93` rising, `0.9 / 1.09` landing, settle 0.3 s `outBack` |
| Toggle, slide | 0.25–0.35 s | `outBack` | 4–8% past the target |
| Entrance | 0.2–0.5 s per part | `outCubic` to slide or fade, `outBack` to pop | from 12–26 px away at opacity 0, or scale 0.01 → 1; parts start **0.06–0.08 s apart**, back to front |
| Turning off, leaving | 0.2–0.4 s | `outQuad` | quieter than arriving: a dip, no burst |
| Swap between two looks (play ↔ pause, off ↔ on) | 0.14 s out, 0.3 s in | `inQuad` out, `outBack` in | the old look shrinks to 0.6–0.7 and fades; the new one starts 0.06 s **before** the old is gone and pops from 0.6 to 1, its parts 0.05 s apart |
| Burst (ring, rays, sparks) | 0.4–0.5 s | `outCubic` | leaves on the overshoot, not at the click; ring radius ×3–4 while its stroke thins 7 → 0.5 and it fades; 6–10 particles, life 0.45–0.9 s, speed 150–300 |
| Breathe (idle) | 2.8–3.2 s loop | default (`inOutSine`) | `scaleY 1.03 / scaleX 0.985`, inhale 42% of the cycle |
| Float (idle) | 4 s loop | default | 4–6 px; floaters as `osc` at 0.15–0.3 Hz, each with its own `phase` |
| Blink | 0.22 s, every 2.4–5.2 s | §3.2 | |
| Gaze | spring `smooth` 0.06 pupils, 0.16 face, 0.3 body | | pupils travel a third of the eye's radius |

- **Nothing a person causes moves linearly.** `linear` is for spinners and marching dashes.
- **Squash and stretch keep volume**: `scaleX × scaleY ≈ 1` at every key, with `origin` on the floor.
- **Never everything at once.** Stagger starts by 0.06–0.08 s. A part that hangs off another (sprout,
  ear, hair, badge) peaks 0.1–0.3 s later, or follows with `output: "lag"` (§3.85).
- **A change of look is two moves, not a crossfade.** A transition `duration` between two states
  blends every property in unison, so the old look and the new one ghost through each other. Give
  each direction its own one-shot clip, played by the state it leads to (the `icon` starter's
  `turnOn` and `turnOff`): a `once` clip holds its last frame, so the state stays in the new look.
  Keep the transition into that state at 0.05–0.08 s. What loops in only one look (falling drops, a
  spinner) is an emitter or a clip on a second layer, switched by `is("layer", "state")`.
- **A control rests; a character breathes.** No loop in a button's initial state; idle motion stays
  under 5% scale and 6 px.
- A track holds its first key's value until that key's time, so a part enters late by *starting its
  keys late* — no padding keys. Keep every keyframe segment at least 0.034 s, and scale above 0
  (`0.01`, not `0`: `L207`).

## Done means all five, then the look

`wisp check` runs the first four; the fifth is you:

1. **validate**: no errors.
2. **lint**: nothing you cannot justify in one sentence (`--strict` fails on warnings).
3. **sim**: every script beside the document (or in `sim/`) passes, with at least two `expect` steps.
4. **continuity**: no `L210` pop (a 1–3 frame burst far above the frames around it, §5) unless declared.
5. **you looked at the sheet**: joints attached, states visibly distinct, nothing clipped.

Then hold the result against this list. Each line can be checked in the JSON as well as on the sheet,
so check it either way before you say you are done:

| The usual failure | How to tell | Fix |
|---|---|---|
| Flat single-colour fills | the main forms have no gradient `fill` | rule 3 |
| Nothing has depth | no `shadow` and no ground ellipse | rules 3 and 4 |
| A small subject in an empty artboard | `wisp inspect` bounds: the subject's box is under half the shorter side | rule 2: scale the art up or shrink the artboard |
| Clipped at the extreme pose | bounds at the top of the jump or the end of the burst leave the artboard | rule 2: 8% margin |
| Raw colours | `#000`, `#FFF`, `#F00` in nodes; a colour used once that is in no role | rule 1 |
| Muddy overlays | a translucent accent on top of the body | rule 1: a light, nearly opaque tint |
| Everything centred and mirrored | every `cx` is the artboard's middle, every pair is identical | rule 7 |
| Linear or default-only motion | no `outBack`, `inQuad` or `outCubic` in the clips | the motion table |
| Everything moves at once | every track's first key is at `t: 0` | stagger |
| A tap answers late, or not at all | no `pointerdown` listener, no pressed pose | the first row of the motion table |
| A switch that crossfades | the two looks are states joined by a transition `duration` over 0.1 s, with no one-shot clip between them | one clip per direction: the swap row of the motion table |
| States look alike on the sheet | two rows of `--states` you cannot tell apart | make the pose differ in silhouette, not only colour |
| An idle that is dead, or busy | nothing loops in the initial state; or it moves more than 5% | breathe or float, calmly |

Before guessing a key name, ask `wisp schema --search <text>`. Then read on: §1 how it thinks, §2 the
format, §3 recipes, §4 components, §5 verifying, §6 mistakes, §7 text, rest and strings.
`wisp skill authoring` prints the long-form workflow (layer planning, springs, debugging and the two
full widget recipes: a form companion and "cry when the user leaves"); `wisp skill cookbook` the 16
one-idea recipes.

**When a part has to bend or reach, read [`RIGGING.md`](RIGGING.md)** (beside this file; `wisp skill
rigging` prints it): an arm with an elbow, a leg whose foot stays planted, a paw on the pointer, a tail
or hair that trails the body. It is short, and it is the only place bones, skins and `ik` are taught.
A limb that only swings from the shoulder needs none of it (§3.8).

---

## 1. Mental model (one screen)

- **Rest is identity.** `x`, `y`, `rotation` (deg, clockwise: about a hinge on the right, a positive
  angle lifts the left end), `scaleX/y`, `skewX` (deg), `opacity`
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

## 2. Format reference

Everything below is exact — copy names verbatim. The normative types are `src/core/types.ts`.

### 2.1 Root

| Key | Type | Required | Meaning |
|---|---|---|---|
| `wisp` | `"0.1"` | yes | format version |
| `name` | string | yes | document name |
| `description` | string | no | what it is and how to drive it (agents read this first) |
| `artboard` | `{width, height, background?}` | yes | pixels; `background` is a color or `null` |
| `palette` | `{"name": color}` | no | `$name` references for colors |
| `fonts` | `{"name": {"data": base64}}` | no | embedded TrueType (`glyf`) fonts for `text` nodes (0.2 preview, §7.4) |
| `nodes` | node[] | yes | draw order: **first is furthest back** |
| `poses` | `{name: pose}` | no | reusable partial property maps |
| `clips` | `{name: clip}` | no | timelines |
| `machine` | machine | no | layers, inputs, listeners |
| `bindings` | binding[] | no | expression-driven properties, after the machine |
| `constraints` | constraint[] | no | `ik`, `follow` and `wave` on bones, after the bindings (`RIGGING.md`) |

### 2.2 Nodes

All nodes share: `id` (unique, `/^[A-Za-z_][A-Za-z0-9_]*$/`), `type`, `x`, `y`, `rotation`,
`scaleX`, `scaleY`, `skewX`, `origin` `[ox, oy]`, `opacity` 0..1, `visible`, `clip` (id of a shape
node), `blend` (canvas composite mode), `note`.

| `type` | Extra fields |
|---|---|
| `group` | `children: node[]` |
| `path` | `d` (SVG path data, `MmLlHhVvCcSsQqTtAaZz`), `fill`, `stroke`, `fillRule`, `shadow` |
| `ellipse` | `cx`, `cy`, `rx`, `ry`, `fill`, `stroke`, `fillRule`, `shadow` |
| `rect` | `cx`, `cy`, `width`, `height`, `radius` (center-based, like `ellipse`) |
| `text` | `text` (supports `${expr}` / `${expr:N}` templates), `font` (key of `fonts`), `size` (animatable), `at` `[x, y]` (baseline anchor, default `origin`), `align` (`left`\|`center`\|`right`), `letterSpacing` (animatable), `lineHeight`, `maxWidth` (px > 0, static shrink-to-fit; read-only `fitSize`), `fill`, `stroke`, `shadow` (always `"nonzero"`; no `fillRule`) — 0.2 preview (§7.4) |
| `bone`, `bones` | `from`, `to`, `children`: a pivot with a tip. It carries its children and bends every `path` that names it in `"skin": { "bones": [...] }`. `bones` writes a chain as a list of `points`. Limbs, `ik` and tails: **`RIGGING.md`**, beside this file (`wisp skill rigging`) |
| `emitter` | `particle` (a path/ellipse/rect **without** `id`), `colors` (optional `Color[]`: each particle takes one at spawn as its solid fill), `rate`, `max`, `life`, `speed`, `angle`, `spawnX`, `spawnY`, `gravity`, `drag`, `spin`, `scaleOverLife`, `opacityOverLife` (each a `[start, end]` pair, not timed keys) |

Paint: `fill` (color, gradient `{"type":"linear"|"radial", …, "stops":[{"offset":0,"color":"#fff"}]}`,
or `null`), `stroke` `{color, width, cap?, join?, dash?, trimStart?, trimEnd?, trimOffset?, dashOffset?}` (§3.14), `shadow` `{color, blur, x?, y?}`, `fillRule`
`"nonzero"|"evenodd"`. Colors: `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb()`, `rgba()`, `"$paletteName"`.
Emitter ranges are a number or `[min,max]`; `angle` is degrees (0 = +x, 90 = +y = **down**), `gravity`
is `[gx,gy]` px/s².

**A group's `x`/`y` move it; `origin` does not.** `origin` only picks the pivot for
`rotation`/`scale`/`skew` and the point `wx`/`wy`/`lookX` measure from — it never translates anything,
so a row of pages authored with `origin: [390, 0]` and no `x` sits exactly where a row with no
`origin` does: everything on top of everything. `validate` and `lint` do not notice overlapping
`text` nodes, so after moving a group, confirm with `wisp inspect` that the child `bounds` are apart
before blaming the layout keys.

### 2.3 Animatable properties (everything else is static)

| Property | Interpolation |
|---|---|
| `x`, `y`, `rotation`, `scaleX`, `scaleY`, `skewX`, `opacity` | linear in value (`rotation` numeric inside clips, shortest-path across crossfades — §1, §7.2) |
| `scale` | alias writing `scaleX` and `scaleY` |
| `cx`, `cy`, `rx`, `ry`, `width`, `height`, `radius` | linear |
| `size`, `letterSpacing` (`text` nodes) | linear (0.2 preview, §7.4) |
| `d` | morph: both paths must normalise to the same segment sequence (`E130` inside a clip, `E135` across states joined by a transition) |
| `fill`, `stroke.color` | linear in sRGB, solid colors only |
| `fill.stops.<i>.color`, `fill.stops.<i>.offset`, `fill.x1`/`y1`/`x2`/`y2`, `fill.cx`/`cy`/`r`/`fx`/`fy` | linear (animated gradient parts, 0.1.8 — paint kind and stop count stay fixed, `E137` on mismatch, §7.1) |
| `stroke.width`, `stroke.trimStart`, `stroke.trimEnd`, `stroke.trimOffset`, `stroke.dashOffset` | linear (trim: fractions of path length, §3.14) |
| `visible` | **stepped**: holds the previous key until the next; in a crossfade it takes the destination value as soon as the transition fires |
| `<emitter>.rate` | linear |

Static (targeting them is `E120`): `origin`, paint kind and gradient stop count, `clip`, `blend`,
`shadow`, `text` string / `font` / `at` / `align` / `lineHeight` / `maxWidth` (and read-only `fitSize`), and all other emitter settings.

### 2.4 Poses and clips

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

### 2.5 Machine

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
(`smooth` puts a critically damped spring on the input itself — §7.3), `{"type":"trigger","note"?}`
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
eats the clip (§3.2).

Actions: `{"fire": triggerName}`, `{"set": {"input": value | "expression"}}`, `{"toggle": boolInput}`,
`{"emit": eventName, "data"?: any}` (`data` is literal JSON, never an expression). An action's `set` is
visible to transitions from the next step.

Listeners: `on` is `pointerdown`, `pointerup`, `click`, `pointerenter`, `pointerleave`,
`pointermove`; `target` is a node id or a group (omit ⇒ the whole artboard, and only while the pointer is inside
it; an emitter is `E148`); optional
`when` expression; optional `pass: true` to let the next listener under the pointer also fire.

### 2.6 Expressions

Used in `when`, `speed`, `weight`, binding `expr`, and `set` values. Names: any input, `time`, `dt`,
`pointer.x`, `pointer.y`, `pointer.present`, `pointer.inside`, `pointer.down`, `pointer.vx`,
`pointer.vy`, `pointer.speed`, `pointer.idle`, and inside transitions `state.time`, `state.loops`,
`state.done`. `pointer.present` is true from the first pointer event until the host calls leave
("someone is there"); `pointer.inside` is present **and** within the artboard rectangle. With
window tracking, `inside` is false over page UI while the user is still there — "went away" logic
must use `present` (§3.13). After leave, `pointer.x/y` keep their last values and `pointer.idle`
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
functions are quoted.

`wx/wy/lookX/lookY` read the **previous step's** world transforms, so they never depend on this
step's own writes. `lookX`/`lookY` are the x and y of **one** vector of length
`maxOffset · smoothstep(0, falloff, distance)`, so a pupil driven by both stays inside a circle of
radius `maxOffset`. `aimX`/`aimY` are the same vector toward **any** artboard point instead of the
pointer — a text caret (`aimX("pupilL", 96 + 288 * caret, 320, 10, 260)`, §3.15), another node
(`aimX("eyeL", wx("ball"), wy("ball"), 6, 200)`), or a blend of targets; `lookX(n, m, f)` is
exactly `aimX(n, pointer.x, pointer.y, m, f)`. Both measure from the node's `origin`, so the node
(or its group) needs `origin` at the point that should do the looking.

### 2.7 Bindings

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

**Springs are smooth by construction, so `L210` (§5) never limits their speed.** A `{smooth: T}`
follow peaks at roughly `distance / T` per second, spread over many frames. Tune `T` by eye — pupils
travelling ~20 px love `T: 0.06`; a caret bar that can jump 288 px reads better at `T ≈ 0.28` — and
never raise it to satisfy a per-frame limit.

### 2.8 Runtime and tools

`createInstance(doc, {seed})` → `advance(dt)`, `setInput`, `getInput`, `smoothedInput?`, `fire`,
`pointerMove/Down/Up/Leave`, `pointerCancel()` (a cancelled touch: no click, no movement),
`states()`, `layer(name)`, `forceState`, `on(type, cb)`, `displayList()`, `value(path)`,
`worldBounds(id)`, `hitTest(x, y)`, `settled`, `awake()`. Events: `event`, `statechange`, `input`.
Signatures and engine limits (SPEC §17, `E170`) are in `docs/FORMAT.md`. `wisp schema --search <text>`
lists every key with type, default and animatable flag; `wisp typegen <file> -o out.d.ts` writes a
document's TypeScript host contract; `wisp --help` lists every command (`export --html`, `record`,
`diff`, `text`, `font embed`, `dev`, `mcp`, …). `wisp skill authoring|cookbook|format|spec|rigging` prints the
longer documents that ship with the package.
`wisp record <file> --script s.json -o out.mp4` encodes a sim script with ffmpeg; `WISP_ENCODE_WRAPPER`
(a command prefix, such as a job queue's run command) runs ffmpeg through it, unset or `off` directly.
Use `-o out.webm`, `-o out.mov` (ProRes 4444), or `-o frames/` (numbered PNGs) to preserve alpha. MP4 and GIF composite transparency over white. Override the artboard with `--background '#rrggbb'` or `--background transparent`.

## 3. Recipes

Copy, then adapt ids to your document. Numbers come from the project's animation craft sheet (timings
that read well at 60 fps).

### 3.1 Breathe (living hold)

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

### 3.2 Blink at a random interval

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
- **Fast is not a pop.** The close peaks at 0.3–0.4 scale per frame, over the limit, but a smooth
  four-frame close is not a burst (§5), so it needs no `continuity` exemption. Keep every keyframe
  segment ≥ 2 frames (0.034 s) or `L202` fires.
- **Guard it when something covers the eyes.** Conditions combine with AND (§2.5), so
  `{ "after": [2.5, 5.5], "when": "!password" }` simply defers the blink until the hands come
  down. Without the guard it still runs — invisibly — under the hands.

### 3.3 Eyes that follow the pointer (clipped to the eye)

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

### 3.4 Head and body follow with lag ("eyes lead the head")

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

### 3.5 Squash and stretch (volume preserving)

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

### 3.6 Anticipation and overshoot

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

### 3.7 Head shake "no"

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

### 3.8 Limb flail (never mirrored in phase)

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

These limbs are rigid pieces that swing from a pivot. For an arm that bends at the elbow, or a hand
or foot that has to be somewhere (on the pointer, on the ground), use bones and `ik`: `RIGGING.md`.

### 3.85 Follow-through with `output: "lag"` (hair, ears, hands, feet)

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

`lag` trails a rigid part. A part that bends along its length while it trails (a tail, long hair, a
scarf) is a run of bones with a `follow` constraint: `RIGGING.md`.

### 3.9 Tears (emitter)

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

### 3.10 Hearts (emitter on a mood)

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
emitters or tracks — animate `rate` exactly as in §3.9. Shapes still come from the one `particle`;
use a second emitter only for a second *shape*.

```json
{ "id": "confetti", "type": "emitter", "x": 240, "y": 104,
  "particle": { "type": "rect", "cx": 0, "cy": 0, "width": 7, "height": 11, "radius": 2, "fill": "#ff5f8f" },
  "colors": ["#ff5f8f", "#ffc93c", "#5ec8b8", "#8f7bff"],
  "rate": 0, "max": 40, "life": [0.9, 1.5], "speed": [120, 220], "angle": [250, 290],
  "spawnX": [-90, 90], "gravity": [0, 380], "spin": [-240, 240], "scaleOverLife": [1, 0.8], "opacityOverLife": [1, 0] }
```

### 3.11 Moods that return to idle by themselves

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

### 3.12 Click and hover listeners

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

### 3.13 Presence: "the user left", and nothing sticks down

`pointer.present` is false both before the first pointer event and after leave, so "left" needs a
visited latch: a small `presence` layer (`never → here → gone → back`) whose `gone` state fires the
mood, with `after: 4` on `here → gone` to forgive brief exits. Never put `when: "!pointer.present"`
directly on a mood layer (it is true at load), and never use `pointer.inside` for "away" (false over
page buttons). The full layer is in `wisp skill authoring` (section 8).

**Nothing sticks down.** An artboard-wide `pointermove` or `pointerup` listener does not fire while the
pointer is outside the artboard, and a leave keeps `pointer.down` true. A press released outside
therefore never reaches your `pointerup`: also clear the pressed input on `pointerleave` of the
target (the `icon` starter does), or drive the pressed state from a level such as
`pointer.down && pointer.inside` instead of from paired events.

### 3.14 Stroke trim and marching dashes (SPEC §3.3)

`stroke.trimStart` (default `0`), `stroke.trimEnd` (default `1`), `stroke.trimOffset` (default `0`), and `stroke.dashOffset` (default `0`, px) are all animatable on `path`, `ellipse`, and `rect` nodes. Trim never affects `fill`.

- **Draw-on checkmark / signature**: start with `"trimEnd": 0` and animate `check.stroke.trimEnd` from `0` to `1` (`outCubic`) in a `"loop": "once"` clip, paired with a slight `outBack` scale pop on the parent group (see `examples/cookbook/check-draw.wisp.json`). To draw it *off* again, run `trimStart` up to `1` as well: a stroke with `trimStart = trimEnd = 1` is invisible, exactly like the rest pose `0, 0`.
- **Looping spinner**: set a fixed short span (`"trimStart": 0, "trimEnd": 0.28`) on a circular path starting at 12 o'clock (`M cx (cy-r) A r r 0 1 1 (cx-0.01) (cy-r) Z`) and loop `arc.stroke.trimOffset` linearly `0 -> 1` (wraps seamlessly with two pieces at the seam; see `examples/cookbook/spinner.wisp.json`).
- **Progress ring**: bind `arc.stroke.trimEnd` directly to a `0..1` number input through a smooth spring (`{ "target": "arc.stroke.trimEnd", "expr": "clamp(progress, 0, 1)", "mode": "set", "spring": { "smooth": 0.12 } }`; see `examples/cookbook/progress-ring-trim.wisp.json`).
- **Marching ants**: set `"dash": [12, 8]` and loop `stroke.dashOffset` from `0` to `20` (the sum of the dash array) linearly.

### 3.15 Form companion (watch the caret, hide for the password, react to submit)

A creature above a login form. Host contract: `typing` (bool), `caret` (number 0..1 across the field),
`password` (bool), `success` / `error` (triggers). Four layers: `base` (breathe, §3.1), `blink` (§3.2),
`mood` (one-shots returning via `onDone`, §3.11) and `arms` (poses). Gaze is one ternary per property —
covered beats typing beats pointer — so the spring glides between targets:

```json
{ "target": "pupilL.x", "expr": "password ? 0 : (typing ? aimX(\"pupilL\", 96 + 288 * caret, 320, 10, 260) : lookX(\"pupilL\", 10, 280))", "mode": "add", "spring": { "smooth": 0.09 } }
```

Covering the eyes is a pose layer with a peek that fires only while still covered (`after` + `when`
combine with AND, §2.5); guard the blink with `"when": "!password"`. The complete skeleton, with the
arm poses and the angle trap, is in `wisp skill authoring` (section 9).

---

## 4. Components: one rig, many places

A component is a small scene — its own nodes, clips, machine and bindings — that you place as many
times as the design needs (SPEC §21). Each instance has its own state machine, springs, random
streams and particles. Build the rig once, then place it:

```json
"components": {
  "mascot": {
    "nodes": [ … ], "clips": { … }, "bindings": [ … ],
    "machine": {
      "inputs": { "mood": { "type": "number", "default": 0, "min": 0, "max": 6 },
                  "followPointer": { "type": "bool", "default": true },
                  "poke": { "type": "trigger" } },
      "layers": [ { "name": "mood", "initial": "idle", "states": { "idle": { … }, "wave": { … } } } ] } }
},
"nodes": [
  { "id": "welcomeMascot", "type": "instance", "of": "mascot", "x": 138, "y": 254, "scaleX": 0.62, "scaleY": 0.62,
    "inputs": { "mood": "welcomeMood", "followPointer": "followPointer" } },
  { "id": "offlineMascot", "type": "instance", "of": "mascot", "x": 822, "y": 256, "scaleX": 0.57, "scaleY": 0.57,
    "inputs": { "mood": "offlineMood", "followPointer": "followPointer" } }
]
```

That is `examples/mascot/mascot-everywhere.wisp.json` in the repository: one `mascot` component (four layers:
`ambient`, `mood`, `blink`, `react`) placed four times, each card with its own mood input. The rules
that matter while authoring:

- **Inputs go down, events come up.** `inputs` maps a component input to a constant or to an
  expression in the *parent's* scope, re-evaluated every step. A mapping wins over the component's
  own `set`/`toggle` every step (click-to-toggle inside a mapped instance silently reverts), and a
  host reaches only root inputs: expose one root input per thing a host must set, and map it down. A trigger
  mapping fires when its condition turns true. An event emitted inside reaches the host with
  `source` set to the instance path; a parent listens with `{ "on": "event", "from": "welcomeMascot",
  "name": "poked", "do": [ … ] }` (one step later). The component's inputs are its whole interface: a
  parent's clips and bindings cannot target nodes inside it (`E193`).
- **Paths use `/`.** From outside, `welcomeMascot/irisL.x` is a value, `welcomeMascot/torso` a node for
  `worldBounds`, `drawn` and hit tests, and `welcomeMascot/mood` a layer for `expect.states`. Nested
  instances chain: `tabs/t2/look`. A wrong path fails with the paths that do exist.
- **Local space.** Inside an instance the origin is the instance's own and `pointer.x/y` are mapped
  into it, so `lookX` works unchanged at any position or scale.
- **Look at it alone, then in place.** `--component` sheets the rig by itself; `--set` reaches its
  inputs. Then check the placed scene:

```sh
wisp sheet examples/mascot/mascot.wisp.json -o out/mascot-moods.png --component mascot --layer mood
wisp check examples/mascot/mascot-everywhere.wisp.json --sheet out/mascot-everywhere.png
wisp inspect examples/mascot/mascot-everywhere.wisp.json --t 1
```

`inspect` prints each instance as a subtree with its states and inputs. Up to four levels of nesting,
no cycles (`E191`), at most 1,000 instances (`E170`); a component nobody places is `L217`.

---

## 5. Verifying: check, sim scripts and sheets

**`wisp check <file>`** is the rule in one call: it parses the document once, validates, lints,
runs every sim script that belongs to it with `--check-continuity` (no snapshots, three or more
scripts in parallel), and with `--sheet out.png` writes a states sheet. A script belongs to the
document whose name its own name starts with — the longest such name wins, so
`mascot-everywhere-demo.sim.json` is `mascot-everywhere`'s — and a script in `sim/` that names no
document belongs to the one named like the folder, or to the folder's only document. `--script`
(repeatable) picks scripts yourself. Each finding carries its part, code, path, script and hint.

```sh
wisp check examples/baby/baby.wisp.json
wisp check examples/ui-kit/toggle.wisp.json --sheet out/toggle.png --json
wisp check examples/hello/ball.wisp.json        # exit 1: CHECK_SIM, no sim script belongs to it
```

Run a part on its own when you need its full output, such as the sim trace of every state change:

```sh
wisp sim examples/baby/baby.wisp.json --script examples/baby/sim/moods.sim.json --check-continuity --no-snapshots
```

### Sim scripts

A sim script drives the instance deterministically and asserts what you cannot see.

```json
{ "seed": 1, "until": 3.0, "steps": [
  { "at": 0.0, "pointer": [320, 140] },
  { "at": 0.5, "expect": { "states": { "mood": "idle" }, "values": { "head.rotation": { "gt": 2 } } } },
  { "at": 1.0, "click": [200, 250] },
  { "at": 1.2, "expect": { "states": { "button": "on" }, "values": { "knob.x": { "near": 56, "tol": 2 } } } },
  { "at": 1.5, "fire": "cry", "snapshot": "cry.png" },
  { "at": 2.0, "expect": { "states": { "mood": "cry" }, "drawn": ["tears#*"], "settled": false } },
  { "at": 3.0, "pointer": null } ] }
```

Step keys: `pointer` (`[x,y]`, `null` = leave), `down`, `up`, `click` (`[x,y]`), `cancel` (`true`:
end the press with no click), `set` (inputs; a string input takes the text as written), `fire`,
`expect`, `snapshot` (PNG). A sim `click` presses and releases in the same frame — use separate
`down` and `up` steps when a listener compares against a stored press position. `expect` takes `states` (layer → state; `instance/layer` inside a
component, §4), `values` (`eq|gt|lt|gte|lte|near` + `tol`; `eq` also compares strings), `drawn` /
`notDrawn` (node ids that must / must not emit a visible path; `"tears#*"` matches particles),
`bounds` (`within: [x,y,w,h]`, `minWidth`, `minHeight`), `events` (emitted since the previous
`expect`) and `settled` (§7.5). A `values` key may also name an input (`"liked": { "eq": true }`),
the cleanest way to assert host-visible state. An unknown input or trigger in `set`/`fire` is `E143`, a wrong kind
`E144`. The sim steps at 60 fps and evaluates a step's `expect` **before** its drives, so put an
`expect` at least one frame after the drive it checks. A state-only test can pass while the face is
missing: add `drawn`.

Two value traps:

- **Asserted values are final output, bindings included.** `head.rotation` is the clip value *plus*
  every binding on top (a shake peaking at −13° reads about −7° while a +6° gaze binding leans in).
  Pin the pointer and inputs so the bindings' share is known.
- **Strong easings move fast between frames.** Land `expect`s *on* key times (or state entries, which
  the trace prints) or assert ranges. A failure prints the actual value — tune from that.

### Continuity: the burst rule (`L210`)

Every animated numeric property is recorded each frame. A **pop** is a burst of one, two or three
consecutive frames, each changing the property by more than its limit —

| Property kind | Limit per frame |
|---|---|
| rotation | 14° |
| position (`x`, `y`, `cx`, `cy`, lengths) | 16 px |
| scale | 0.25 |
| opacity | 0.4 |

— whose **smallest** change is more than **2.5× the larger change of the frame just before and the
frame just after** (outside the script counts as no change). So a teleport smeared over two frames
(`0, 200, 200, 0`) is caught, while sustained fast motion (`0, 100, 100, 100, 100, 0`) and every
smooth ramp — a 390 px slide in 0.3 s, a four-frame blink, a spring — pass. What does pop: a `hold`
key followed by a step, a `duration: 0` transition between states that drive different values, an
unsprung `set` binding on an input the host sets in steps. A deliberate jump is declared in the
script, and the output lists it: `"continuity": { "ignore": ["eyeL.scaleY"], "limits": { "position":
40 }, "reason": "hard cut on purpose" }`. Peak speed still decides how motion *reads* — roughly
`range / seconds / 60 ×` 1.6 for `inOutSine`, 2 for `inQuad`, 3 for `outCubic`, 4+ for `outBack`.

### Snapshots and sheets

A step's `snapshot` is a file inside `--out dir` (default `out/` beside the script; never outside
it — prefer a bare name). An existing file is `SNAPSHOT_EXISTS` unless `--force`; `--no-snapshots`
skips them. `sheet --states`, `--layer` and `--clip` **hold** the row's layer in its state (its
transitions off), and so do `render`/`inspect --state layer=state` (they print `note: holding …`;
`--t` then counts from that state's entry), so input-guarded and self-exiting states show their real
pose under default inputs. A whole-document
`--states` grid of a phone-sized document is scaled to fit 1600 px and the raster caps, which proves
nothing is missing and shows no detail: sheet **one layer with the inputs it depends on**. An
explicit `--scale` is honoured; if it breaks a cap the error says what fits.

```sh
wisp sheet examples/onboarding/onboarding.wisp.json -o out/habits.png --layer habits --set page=1 --scale 0.6
wisp sheet examples/baby/baby.wisp.json -o out/baby-cry.png --clip cry --frames 6
wisp render examples/baby/baby.wisp.json -o out/baby-cry-frame.png --t 0.4 --state mood=cry --pointer 300,200
wisp sim examples/proof/weather/weather.wisp.json --script examples/proof/weather/weather-snapshots.sim.json --out out/weather --force
wisp describe examples/baby/baby.wisp.json
```

`describe` prints the host contract as prose — inputs, every listener with its guard and `pass`,
bindings and springs — plus a Mermaid diagram per layer: check that what a host must wire is what
you meant to publish.

### What to look for on the sheet

- **Joints**: does each limb pivot at the shoulder/hip, or swing from its own centre? Look for a gap or
  a hard overlap at every joint in every frame. On a rig, add `--bones`: it draws every bone over the
  picture and a cross on every `ik` target.
- **Silhouette**: at the extremes, is the pose still readable as one shape? Limbs must break cleanly
  outside the torso, not blend into it.
- **Spacing**: consecutive frames closer at the ends of a move, further apart in the middle. Even
  spacing reads mechanical.
- **The eye/lid timeline**: in a `--clip` sheet a blink is open at t=0, closed by ~30% of the clip, open
  again by the end — but the sheet forces the clip, so this proves the *keys*, not the transition:
  confirm depth through a real transition in a sim/render (§3.2). In a `--states` sheet every state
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
| `L214` on a shape that exists only to be pressed | a fully transparent fill hit-tests fine but is flagged | give it a barely visible fill (`#80808001`) |
| `L207` on a grow-from-nothing reveal | a scale key of `0` | start at `0.01` |
| a ring or burst pops on its first frame | its authored rest value differs from the clip's invisible first key, and a short crossfade mixes the two | author the rest value equal to the first key |
| three screens of text on top of each other | a group moved with `origin` where it needed `x`/`y` (no lint sees overlapping `text`) | `wisp inspect` bounds (§2.2) |
| too many particles | `rate · life_max > max` | `L208` |
| two states flip forever | mutually true conditions | `L213`, `wisp:transition-loop` in the trace |
| dead mood | nothing transitions into that state | `L204` |
| blink half-closes in playback, full on the sheet | default 0.2 s crossfade spans the short clip; the sheet forces the state | shorten transition `duration` (§3.2); verify in `sim` |
| `SNAPSHOT_EXISTS` when re-running `sim` | snapshot PNG already exists on disk | pass `--force` to overwrite or `--no-snapshots` to skip writes (§5) |
| limb swings *through* the body | keyframes inside a clip interpolate numerically; you picked the equivalent angle that travels the wrong way (`-167` vs `193`) | sheet (§1); renumber the angle, not the pose |
| `L210` on a value that *steps* | a `hold` key then a jump, a `duration: 0` transition between different values, or an unsprung `set` binding on an input the host sets in steps — not a spring | `sim --check-continuity` (§5): make it continuous, or declare the cut |
| `L211` on a document that clearly lives | nothing in an initial state loops and there are no bindings | justify it in one sentence; do not add filler motion |
| `check` finds no sim script | the script's name does not start with the document's | rename it, move it to `sim/`, or pass `--script` (§5) |
| an arm that should bend swings like a board; a hand misses what it reaches for | the limb is one rigid group, or two groups with a visible seam | bones and `ik` (`RIGGING.md`); `wisp inspect` says why an `ik` did not reach |

---

## 7. Gradients, smoothed inputs, text, rest and strings

Both engines implement all of these; `wisp schema` lists their keys.

### 7.1 Animated gradients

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

### 7.2 Shortest-path rotation in crossfades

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

### 7.3 Smoothed number inputs

Adding `"smooth": 0.24` to a number input puts a critically damped spring on the input itself
(`SPEC.md` §5). Every consumer — expressions, bindings, *and* 1D `blend` states (e.g. cold-to-hot
gauge colors) — reads the smoothed value in lockstep, while `getInput` returns the target:

```json
"inputs": {
  "temp": { "type": "number", "default": 22, "min": -10, "max": 40, "smooth": 0.24,
            "note": "Celsius; drives arc trim and color blend in lockstep" }
}
```

**Do not route states on a smoothed input.** `when` conditions read the *smoothed* value too, so
`when: "round(page) == 1"` flips half-way through the travel, in front of the user. Keep a paging or
detent input a plain step and **smooth in the binding** — one spring per strip, which is also how you
get parallax (`wisp skill authoring`, section 4):

```json
"inputs": { "page": { "type": "number", "default": 0, "min": 0, "max": 2 } },
"bindings": [
  { "target": "bgStrip.x",  "expr": "-214 * page", "mode": "set", "spring": { "smooth": 0.46 } },
  { "target": "artStrip.x", "expr": "-429 * page", "mode": "set", "spring": { "smooth": 0.42 } }
]
```

Use `smooth` on the input itself only where nothing routes on it (a gauge value driving a trim and a
color blend). When a component needs both, keep the raw input in the parent and map it to a smoothed
input of the component.

### 7.4 Text nodes with `${…}` templates (preview)

`type: "text"` nodes draw with a TrueType (`glyf`) font embedded in root `fonts` (SPEC §18).
`${expr}` / `${expr:N}` evaluate every step; `size` and `letterSpacing` animate; the text string
itself is static (to switch labels between states, crossfade two text nodes' `opacity`). The engine
emits one ordinary `path` op, always `nonzero` (`fillRule` on text is `E102`; `E180` unknown font,
`E181` bad font, `L215` a missing glyph, which draws `.notdef`).

```json
"fonts": { "ui": { "data": "<base64 TrueType font>" } },
"nodes": [ { "id": "tempReadout", "type": "text", "text": "${temp:0}°", "font": "ui",
             "size": 42, "at": [210, 310], "align": "center", "fill": "#ffffff" } ]
```

`font embed` subsets with no other tools: `--from-doc` keeps every literal character in text nodes
using that font plus `0–9 + - . e` for numeric templates; `--chars "…"` names the characters yourself
instead (the two are exclusive); `--range ascii|latin1|digits` adds a preset to either. It keeps composite glyphs' parts, so a subset never changes layout,
and prints what it kept. A host that sends arbitrary strings needs those ranges embedded up front.

```sh
wisp font embed examples/cookbook/counter.wisp.json --name counter --file test/fixtures/fonts/WispTestSans-Regular.ttf --from-doc
```

### 7.5 Rest: `settled`, `awake()`, and why a document never rests

An interactive animation spends most of its life doing nothing; `instance.settled` tells the host
when it may stop the frame loop (SPEC §19), and `instance.awake()` says why not, as sentences in a
stable order. A document settles only when every one of these is true, so these are the reasons it
never does:

- **A looping clip or `osc` in a state that is always current** (`breathe` on `idle`). Right for a
  mascot, wrong for a button that should sleep: give the button a rest state, or `once` clips.
- **Something reads the clock**: `time`, `dt`, `state.time`, `noise()` or `pointer.idle`, anywhere —
  including a binding whose output nobody notices.
- **An `after` exit is pending** (a random blink timer always is), or a layer is crossfading.
- **A spring, smoothed input or binding is still moving**, or a particle is alive. An underdamped
  `output: "lag"` spring rings on for a second or two after it looks still: where a control must
  sleep, write the follow-through as lagged keys or use near-critical damping.

`settled` is false before the first `advance`, and any state-changing call (an effective `setInput`,
`fire`, a pointer call, `forceState`) clears it. Ask at a moment that should be quiet, and pin rest
in a sim with `{ "expect": { "settled": true } }` after the last interaction:

```sh
wisp inspect examples/baby/baby.wisp.json --t 2 --why-awake
wisp sim examples/cookbook/rating-stars.wisp.json --script examples/cookbook/rating-stars.sim.json
```

### 7.6 String inputs

Text only the application knows arrives as a string input (SPEC §20):

```json
"inputs": { "title": { "type": "string", "default": "Welcome", "maxLength": 64 } },
"nodes":  [ { "id": "headline", "type": "text", "text": "${title}", "font": "ui", "size": 28 } ]
```

`${title}` inserts it; the template body must be exactly the input name, and a string input means
one other thing in expressions: a comparison with a quoted literal, `pose == "wave"` or `pose != "idle"`,
which is how a host picks a state by name (`setString("pose", "wave")`; one state per value, `when:
"pose == \"wave\""`). Anything else (`${title + "!"}`, arithmetic, `<`) is `E182`. Control characters are
stripped and the value cut to `maxLength` code points. Set it with `--set title=Saved` on `render`,
`sheet` and `inspect` (the text is taken as written; `42` stays a string), `{ "set": { "title":
"Saved" } }` in a sim step or an action. Names and kinds are checked — an unknown input is `E143`, a
wrong kind `E144`, a trigger must be fired — because a silent no-op frame is worse than an error.
Embed the glyphs a host may send (`--range ascii` at least): `L216` fires when a text node shows a
string input whose font does not cover printable ASCII.

**A host string that must fit a pill** (0.2.5): give the `text` node `"maxWidth"` (px, static) equal
to the pill's inner width, with `"align": "center"`. Long strings shrink to fit in the same step,
short ones stay at `size`; read the result as `value("pillText.fitSize")` (read-only). Worked example:
`wisp skill authoring` (section 4.2).
