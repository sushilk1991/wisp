# Saffron, a cat on bones (`bones.wisp.json`)

![Saffron reaches for the pointer with each paw, waves, crouches on planted feet and wags her tail](../../docs/media/bones.gif)

Saffron is rigged with bones (spec §22). Move the pointer over the artboard: the paw on that side
reaches for it, the body leans, the eyes follow and the tail whips behind the lean. The feet stay
planted while the body bobs. Press anywhere and the left arm waves.

| A host can | With | What happens |
| --- | --- | --- |
| Make her wave | `fire("hello")` | The left arm lets go of the pointer, waves and returns |
| Make her crouch | `set("crouch", 0..1)` | The body lowers up to 15 px and the knees bend; the feet do not move |
| Make her wag | `set("wag", 0..1)` | A faster wag is mixed on top of the tail's idle sway |

```sh
./bin/wisp.mjs dev examples/bones/bones.wisp.json                         # play with it
./bin/wisp.mjs check examples/bones/bones.wisp.json --sheet out.png       # validate, lint, sim, sheet
./bin/wisp.mjs render examples/bones/bones.wisp.json -o reach.png --t 2.6 --pointer 352,150 --bones
./bin/wisp.mjs inspect examples/bones/bones.wisp.json --skin armR         # the weights of one skin
node examples/bones/build.mjs                                             # rebuild the document
node examples/bones/record-media.mjs                                      # re-record the GIF (needs ffmpeg)
```

`build.mjs` writes the document; the tail's outline is computed there from the run's points. The
whole rig uses two techniques, and [`skills/wisp/RIGGING.md`](../../skills/wisp/RIGGING.md) teaches
both.

## 1. A limb is a centre line with a thick round stroke

Each arm is one open path, the straight line from shoulder to wrist, drawn three times: 24 px wide
in the outline colour, 16 px wide in the fur colour on top of it, and a thin highlight on the lit
side. All three name the limb's two bones in `skin`, so they bend together:

```json
{ "id": "armRLine", "type": "path", "d": "M 286 200 L 308 288", "fill": null,
  "stroke": { "color": "$ink", "width": 24, "cap": "round", "join": "round" },
  "skin": { "bones": ["armRUpper", "armRFore"] } },
{ "id": "armR", "type": "path", "d": "M 286 200 L 308 288", "fill": null,
  "stroke": { "color": "$body", "width": 16, "cap": "round", "join": "round" },
  "skin": { "bones": ["armRUpper", "armRFore"] } },
{ "id": "armRUpper", "type": "bone", "from": [286, 200], "to": [297, 244], "children": [
  { "id": "armRFore", "type": "bone", "to": [308, 288], "rotation": -16, "children": [ … the paw … ] } ] }
```

A stroke has no inside to fold over, so the elbow stays round at any angle. The limb is drawn
straight and posed by a rotation on a bone; the paw is a child of the forearm bone and rides it.

What places the bones:

- **Keys.** The idle sway and the hello wave are ordinary tracks on `armLUpper.rotation` and
  `armLFore.rotation`.
- **`ik` to the pointer.** Each arm has an `ik` constraint whose target is the pointer, through a
  spring. Its `mix` is an expression: the reach layer's weight times how far the body leans to that
  side, so a paw fades in when the pointer comes to its side and out when it leaves. The target's `x`
  is kept on the arm's own side (`max(pointer.x, 320)`), because a target that crosses a shoulder
  flips the arm.
- **`ik` to a node.** Each leg reaches for a foot that is not inside the body group. The leg is drawn
  a little longer than the way to its foot, so there is slack: as the body bobs and leans, the knees
  bend to keep the feet where they are. `crouch` is one binding that lowers the body; the same two
  constraints do the rest.

## 2. A tail is a tapered outline on a run of bones

The tail is a filled, tapered shape around seven bones written as one run
(`"type": "bones", "points": […]`). `"falloff": 20`, about one bone length, makes the hand-over from
bone to bone so soft that the tail curves instead of showing joints. The light tip and the stripes
are more paths with the same `skin`: the stripes list only the first three bones, the ones that
reach them. Two constraints move the run:

```json
{ "type": "wave",   "bones": ["tail"], "amp": [1, 7], "freq": 0.6 },
{ "type": "follow", "bones": ["tail"], "spring": { "smooth": 0.07 } }
```

`wave` is the idle sway, growing toward the tip. `follow` makes every bone trail where the body
carries it, so a lean becomes a whip without one key. A second `wave`, faster and with a small
`spread` so the whole tail swings together, has `"mix": "wag"`: the input fades it in.

## What the test scripts hold in place

| Script | Checks |
| --- | --- |
| [`bones.sim.json`](bones.sim.json) | The right paw, then the left, ends within 2 px of a pointer that jumps from one side to the other; the body leans; a press starts the wave and the left paw goes back to the pointer afterwards; at full crouch the body is down 12 px or more and both feet are within half a pixel of where they were drawn; at full wag the tail tip sweeps more than 46 px in under a second |
| [`bones-tour.sim.json`](bones-tour.sim.json) | The tour in the GIF: a gliding pointer, both reaches, a press, a crouch and a wag, with the same expectations along the way |

Both pass the continuity check: no input, and no jump of the pointer, makes a limb jump.
