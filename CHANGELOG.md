# Changelog

Wisp’s package version covers the tools and players, with format semantics documented in
`docs/SPEC.md`. The file format is `"wisp": "0.1"` throughout.

## Unreleased

### Make things

- **Choose a state by name.** A string input can be compared with a quoted literal in any
  expression, `pose == "wave"` or `pose != "idle"`, so a host picks a mood with
  `setString("pose", "wave")` instead of keeping a numbered input in step with its names. Both
  engines; any other use of a string input in an expression is still `E182`.

## 0.4.0 — 2026-12-04

### Make things

- `wisp import-lottie` converts supported shapes and motion from Lottie JSON and dotLottie to
  editable Wisp nodes and clips. It reports approximations and omissions at their source locations.
  [Import guide](docs/IMPORT-LOTTIE.md) · [Interactive Two Hearts](examples/lottie/).
- Imports enforce work limits on duration marker clips and mask nesting during conversion and report
  the source location when either limit is exceeded.

## 0.3.0 — 2026-12-01

### Make things

- **Limbs that bend.** Give a character bones. An arm is one stroked line and two bones, and it bends
  with a round elbow at any angle; a hand, a hat or a sleeve rides the bone it belongs to.
- **Reach for things.** An `ik` constraint puts a paw on the pointer, a hand on a button or a foot on
  the ground, and solves the elbow or knee for you. It follows through a spring, fades in and out
  with a layer, and points at a target it cannot reach instead of stretching.
- **Tails, hair and ears that follow.** A tapered shape on a run of bones curves along its whole
  length. `wave` gives it a life of its own; `follow` makes it trail the body, so a turn becomes a
  whip without a single key.
- **A rigging guide for agents.** `wisp skill rigging` prints it (the MCP server's `wisp_skill` takes
  the same topic): the two recipes that cover almost every rig, what each setting does, and the ten
  things that go wrong in the order they usually do. The authoring guide points to it wherever a limb
  or a trailing part comes up.
- **Saffron, a new showcase.** [A cat on bones](examples/bones/) reaches for your pointer with
  whichever paw is nearer, crouches on planted feet, waves, and wags a striped tail. Two small
  recipes, `arm-reach` and `tail-wag`, bring the cookbook to 16.

### Check things

- `wisp render` and `wisp sheet` take `--bones`: the skeleton over the picture, and a cross on every
  target a limb is reaching for. Studio draws the same.
- `wisp inspect` says why a limb is where it is: how far its target is, how far it can reach, and in
  one sentence whether it got there. `wisp inspect --skin <path>` shows which bone moves which point.
- Lint catches the rigging mistakes that are hard to see: bones that are not on their path, an elbow
  with no bend direction, a hand that will snap to the pointer, an outline that will fold over itself.
- Lint gives the same findings for a document as written and for the same document after `parse`.

### Play things

- **Bones play in both engines.** The web player and the Rust core behind the iOS and Android
  libraries draw a rig the same, compared frame by frame like everything else. The iOS and Android
  libraries build with that core, but a rig has not yet been run inside the phone apps.
- The web player is 40 kB with Brotli, up from 34 kB: bones, skinning and inverse kinematics are
  about 6 kB of it. A rig that is not moving costs one comparison per bent path.

### Written down

- `docs/ROADMAP.md`: limbs that bend are done. What rigging still lacks next to Rive (meshes, reaching
  with more than two bones, bone scale) is listed in their place.

## 0.2.6 — 2026-12-01

### Make things

- **A starter that already looks finished.** `wisp new <name> --kind character|icon|scene` writes a
  small working animation with shading, a ground shadow, press feedback and springy motion, in any of
  five palettes (`--palette fresh|calm|warm|berry|night`). Keep the look, redraw the subject.
- **The agent guide now teaches the look.** It opens with eight rules with numbers (palette roles,
  light, composition, faces, type), a motion table (press, pop, entrance, swap, burst, idle) and a
  review list an agent can check without seeing the image. `wisp skill authoring|cookbook|format|spec`
  prints the longer documents.
- **Agents find the guide.** `SKILL.md` now carries the `name` and `description` header skill loaders
  need, so `wisp install-skill` works for agents that follow the Agent Skills format.
- **Four new examples**, each with its test scripts: twelve interactive line icons
  (`examples/icons`), a mood check-in whose character changes with one number (`examples/mood`), an
  aquarium with five fish that follow, feed and scatter (`examples/aquarium`), and a pocket synth with
  keys, a knob you spin and real sound from its events (`examples/synth`). The lesson cast
  (`examples/lesson-cast`) is also new since 0.2.5.

### Check things

- `wisp check` and `wisp lint` now say when a document is still mostly a `wisp new --kind` starter
  (`STARTER`: which kind, how much, what to redraw); `check --strict` fails on it until the subject is
  redrawn.
- Studio agrees with the command line. Its scenario runner compares text and colour values as the CLI
  does, follows a cancelled pointer, reads states inside a component and checks `settled`; its
  continuity count uses the same rule as `wisp check`; and a document is offered only its own test
  scripts.

### Play things

- **A faster renderer on phones.** The iOS and Android libraries draw with vello_cpu. In an iPhone
  simulator's display loop a frame of the weather widget takes about 3.5 ms instead of 5.3 ms, and a
  page of four mascots 3.5 ms instead of 11.3 ms; on an Android emulator they take about 1.6 ms. The
  previous renderer stays available as a reference build. Wisp now adds 1.0 MB to an iOS app's download
  and 1.1 MB to an Android app's. No physical phone has been timed yet.
- Both demo apps have a showcase mode that plays a portrait document full screen.

### Written down

- `docs/ROADMAP.md`: what Wisp does not do yet, next to Rive, ranked, with today's workaround for each.

## 0.2.5 — 2026-11-30

The first release on npm. Everything below is in it.

### Make things

- **Text that fits.** Give a text node a `maxWidth` and a long name or title from your app shrinks to
  fit instead of overflowing; `value('<id>.fitSize')` reads the size it was laid out at.
- **Components.** Build a piece once with its own state machine (a mascot, a star, a toggle) and place
  it as many times as you like; inputs go down, events come up.
- **Text and strings.** Text nodes draw with a font embedded in the document, show live values such as
  `${temp:0}°`, and take strings your app sets at run time.
- **Rest detection.** An instance tells the host when nothing can move until the next input, and the
  web, iOS and Android players stop drawing until then: an idle animation costs no CPU.
- Animated gradients, stroke trimming and dash offsets for draw-on effects, particles with colour
  lists, `aimX/aimY` to look at any point, smoothed number inputs, springs and follow-through on
  bindings, and `pointerCancel` for presses the system takes away.

### Check things

- `wisp check <file> --sheet out.png` runs the whole check in one call: validate, lint, every test
  script beside the document with the pop detector on, and a contact sheet of every state.
- `wisp new <name>` writes a working document and a passing test script.
- Lint finds motion problems an agent cannot see: pops (abrupt jumps of one to three frames, not fast
  smooth motion), things drawn off the artboard, clips that never play. Every error and finding has a
  stable code, a location and a hint.
- `sheet`, `render` and `inspect` hold a state, set inputs and place the pointer, so any combination can
  be looked at; `diff` compares two documents and their pictures.
- `wisp dev <file>` opens Studio on a document and picks up every save; the npm package carries a
  prebuilt Studio, so it needs no clone. `wisp --version` prints the version.
- `wisp mcp`: a Model Context Protocol server with 18 tools, for agents without a shell; it returns
  frames and contact sheets as images.
- `wisp install-skill` puts the authoring guide where your agent looks for skills; `wisp skill` prints it.
- `export --html` writes one self-contained page; `record` writes MP4, GIF or WebM (needs FFmpeg).
- `font embed` subsets a TrueType font into the document with no Python; `import-svg` turns artwork
  into a starting document; `typegen` writes the TypeScript contract for a host.

### Play things

- Web player: about 34 kB with Brotli, as an ES module and as a `<script>` file that registers
  `<wisp-player>`. It loads every document the CLI accepts, components included.
- The CLI starts in about 40 ms and loads the renderer, fonts and the MCP server only for commands that
  use them.
- The engine step is about four times faster than in the first public build.
- iOS (Swift package) and Android (Kotlin library) players sit on a Rust core that matches the
  TypeScript engine frame for frame; build them from the repository (`docs/PLATFORMS.md`).

### Changed

- Lint `L207` no longer fires on clips played only by additive layers, where zero and negative values
  are normal offsets.
- A clip shape clips by its geometry whatever its own opacity or visibility (both engines already did
  this; it is now written down and tested).
- A trimmed stroke whose range is at most `1e-9` of the path draws nothing.
- A mistyped `--set` or sim input is an error instead of a silently wrong render.

## Earlier revisions

These were never published as packages; they are listed so a document's history makes sense. The spec
keeps the full notes.

- **0.2.4** — near-empty trimmed strokes draw nothing (found by replaying every example through both engines).
- **0.2.3** — the pop lint (`L210`) flags abrupt jumps, not sustained fast motion; `L209` ignores things
  that move into view.
- **0.2.2** — components.
- **0.2.1** — rest detection and string inputs; C ABI revision 4 for the phone players.
- **0.2.0-preview** — text nodes with embedded fonts and `${…}` templates.
- **0.1.9** — `pointerCancel()`; exact half-ellipse arcs; text always fills nonzero.
- **0.1.8** — animatable gradients, shortest-path rotation in crossfades, smoothed number inputs, sheets
  that hold each state.
- **0.1.7** — continuous crossfade weights through interruptions, stricter click and hover rules, engine
  limits (`E170`), easing overshoot never clamped.
- **0.1.6** — `aimX/aimY`, emitter colours, `after` and `when` combine with AND.
- **0.1.5** — stroke trimming and dash offset, all animatable.
- **0.1.4** — `pointer.present`, listener precedence, sim continuity overrides.
- **0.1.3** — conformance fixes for transitions and hit testing.
- **0.1.2** — `prop()` in expressions, lag bindings with gain, `wisp schema` and `wisp typegen`.
- **0.1.1** — errata on sampling, transitions, triggers and pointer events.
- **0.1.0** — the format: vector art, timeline clips, a layered state machine and pointer listeners in
  one JSON document, a deterministic engine, and the validate, lint, sim and render loop.
