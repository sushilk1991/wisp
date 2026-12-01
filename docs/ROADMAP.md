# What Wisp does not do yet

Wisp makes interactive vector icons, characters that follow the pointer, and controls driven by your
app. It has reusable components, live text from embedded fonts, stroke trim, animated gradients, and
bones with inverse kinematics for limbs that bend and reach.
This page is the other half: what it cannot do yet, measured against [Rive](https://rive.app), the tool
it is most often compared with. The list is ranked by how much new work each item would open up for the
effort it takes. There are no dates here; the status says where each item is today.

Statements about Rive link to Rive's public documentation, last opened on 2026-12-01.

## Features

1. **Images in animations. Not started.** You cannot animate a photo, a sprite sheet or a painted
   background inside a Wisp file. Today: keep the image as a separate layer in your app, or redraw
   suitable artwork as vectors. Rive supports JPEG, PNG and WebP assets.
   [Rive assets](https://rive.app/docs/editor/fundamentals/assets-overview)
2. **Drag that stays with a control. Not started.** A slider already works. A knob or scrubber cannot
   claim a press and keep it while the pointer crosses other controls. Today: track the pointer across
   the whole artboard for simple drags, or capture it in your app and send the angle or value to Wisp.
   Pinch gestures and gamepads are also your app's job. Rive documents drag listeners and gamepad input
   on the web. [Rive listeners](https://rive.app/docs/editor/state-machine/listeners) ·
   [Rive gamepad input](https://rive.app/docs/runtimes/web/gamepad)
3. **Motion along a drawn path. Not started.** You cannot attach a marker or a vehicle to a curve and
   have it turn with the curve. Today: sample the route when you build the file and write those
   positions and angles as keyframes, or compute them in your app. Rive has a follow-path constraint.
   [Rive follow-path constraint](https://rive.app/docs/editor/constraints/follow-path-constraint)
4. **Text that wraps, and text in every script. Not started.** Live labels and shrink-to-fit work, but
   a paragraph does not wrap itself, and Arabic or Indic text does not shape correctly. Today: use your
   app's own text for paragraphs and translations, put line breaks in simple text, or convert fixed
   lettering to paths. Rive supports wrapping, overflow and right-to-left text.
   [Rive text](https://rive.app/docs/editor/text/text-overview)
5. **Layouts that reflow. Not started.** A drawing scales to fit its view, but its buttons cannot wrap
   onto another row or make room for a longer label by themselves. Today: let your app lay out several
   Wisp animations, or make a compact and a wide version. Rive has responsive layout containers.
   [Rive responsive design](https://rive.app/docs/editor/layouts/layouts-overview)
6. **Meshes, longer reaching chains and bones that stretch. Not started.** Limbs that bend shipped in
   0.3.0: a path bends on bones, a hand or a foot is pulled to a target and the elbow or knee follows,
   and a tail trails the body ([how](../skills/wisp/RIGGING.md)). Three things Rive's rigging does are
   still missing. A mesh: bones bend vector paths only, so you cannot deform an image (there are no
   images at all yet, item 1). Reaching with more than two bones: a tentacle or a spine cannot curl
   toward a point as one chain. Bone scale: a bone turns and moves but does not stretch or squash its
   limb. Today: draw the part as vectors; let a long chain `follow` and `wave`, and reach with its last
   two bones; scale the group around a limb for a stretch. Rive deforms raster images with meshes, its
   IK constraint has a bone count, and its bones scale.
   [Rive meshes](https://rive.app/docs/editor/manipulating-shapes/meshes) ·
   [Rive IK constraint](https://rive.app/docs/editor/constraints/ik-constraint) ·
   [Rive bones](https://rive.app/docs/editor/manipulating-shapes/bones)
7. **Sound. Not started.** A piano or a player can animate its keys and controls, but a Wisp file
   cannot play the notes, scrub a track or mix sound. Today: play the audio in your app from the events
   Wisp sends, and pass timing or level values back to the animation. Rive can trigger imported audio
   from an animation. [Rive audio](https://rive.app/docs/editor/assets/audio)
8. **Lists made from data. Not started.** Your app can send numbers, text and switches, but a list of
   records cannot create, reorder or remove rows inside one Wisp file. Today: use a fixed number of
   slots, or let your app own the list and repeat a row animation. Rive supports lists driven by data
   and two-way bindings. [Rive lists](https://rive.app/docs/editor/data-binding/lists) ·
   [Rive binding directions](https://rive.app/docs/editor/data-binding/binding-data)
9. **Keyboard focus and screen-reader labels inside the drawing. Not started.** A drawn menu has no
   focus order, no accessible labels and no editable text fields. Today: use real buttons and fields in
   your app and wire them to the animation. Rive documents focus, semantics and text input.
   [Rive focus](https://rive.app/docs/editor/accessibility/focus) ·
   [Rive semantics](https://rive.app/docs/editor/accessibility/semantics) ·
   [Rive text input](https://rive.app/docs/editor/text/text-input)
10. **Custom drawing and game logic inside the file. Not started.** Wisp does timed reactions, seeded
    particle effects and simple random choices. Live path effects, games with collisions and 3D scenes
    need your app or a game engine. Today: run the logic in the host, bake motion into keyframes, or
    use the built-in effects where they fit. Rive documents scripted path effects and GPU rendering.
    [Rive path effects](https://rive.app/docs/scripting/protocols/path-effect-scripts) ·
    [Rive GPU Canvas](https://rive.app/docs/runtimes/web/gpu-canvas)

## Smaller things authors run into

Found while building the examples in this repository. Each has a workaround, and each one made a
document longer than it should be.

- **An event cannot carry a computed value.** The data on an emitted event is fixed JSON, so "which key
  was pressed" needs one small state per key, and the host reads other values with `getInput`.
- **Colours are fixed when a document loads.** There is no colour input, so a light and dark theme means
  setting the palette before loading rather than switching live.
- **A clip cannot drive an input or run an action.** A scripted sequence, such as a demo tune, is a chain
  of timed states instead of one clip.
- **No shape that exists only to be pressed.** A fully transparent touch target works but trips a lint
  warning; authors use a nearly transparent fill.
- **Expressions cannot ask what is under the pointer**, or whether the pointer is a finger or a mouse, so
  hit areas are sometimes written out as geometry, and a hover preview can stay after a tap.
- **Text cannot pick one of several strings from a number.** A label that names a state is either a
  string your app sets or several text nodes that fade.
- **A component's insides are private in both directions.** An expression outside cannot read a node
  inside an instance, and a host can set only the inputs the top-level document exposes.
- **Strokes always scale with their shape**, so a line that must keep its width is morphed instead of
  scaled.
- **A state cannot restart itself.** Re-triggering a one-shot move flips between two identical states.
- **A soft spring keeps a document awake for a couple of seconds** after it looks still, which delays the
  moment the player stops drawing.
- **The web player stays still under "reduce motion" unless told otherwise.** That is the right default
  for decoration; a control that only moves in answer to the user should pass `reducedMotion: "ignore"`.

## The project

- **Phones.** Playback is tested in the iOS simulator and an Android emulator. No physical phone has
  been tested yet, and the Swift and Android libraries are built from source rather than installed as
  packages.
- **Fewer ready-made integrations.** Wisp ships players for the web, iOS and Android. Flutter, React
  Native and game engines need a bridge you write yourself.
- **Rendering on phones uses the CPU.** It is fast enough for the examples here on a simulator and an
  emulator, but there is no GPU renderer, and nothing has been timed on a physical phone.
- **Studio is for looking, not drawing.** It previews, inspects and tweaks a document. Drawing paths,
  editing keyframes and building state graphs happen in the source file, which is the point when an
  agent is the author, and a limit when a person wants to nudge a curve by hand.
- **Imports cover part of the source formats.** Wisp imports a subset of SVG artwork and converts
  supported Lottie and dotLottie shapes and motion. The [Lottie report](IMPORT-LOTTIE.md) identifies
  unsupported features, including package state machines, text and complex mattes. Loading Rive
  runtime files remains outside this importer.
  [Rive runtime files](https://rive.app/docs/editor/exporting/exporting-for-runtime)

If one of these blocks you, open an issue and say what you are trying to make. That is how the order
of this list changes.
