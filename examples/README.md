# Wisp Examples

Characters, product screens, UI controls, small recipes and proofs, each with the test scripts that hold it in place. See the [hosted showcase](https://sushilk1991.github.io/wisp/) for browser demos, or open a Wisp document in [Studio](https://sushilk1991.github.io/wisp/studio/).

```sh
./bin/wisp.mjs dev <file>                      # run it live in the browser (pnpm dev serves the whole showcase)
./bin/wisp.mjs check <file> --sheet out.png    # validate, lint, run its test scripts, write a sheet to look at
```

## Two Hearts from Lottie (`examples/lottie/`)

[Two Hearts](./lottie/) keeps the imported animation playing while a separate state machine lifts it
on hover and tucks it in when pressed. A pointer binding tilts the hearts. The [import guide](../docs/IMPORT-LOTTIE.md)
links the simulation and contact sheet.

## Saffron, a cat on bones (`examples/bones/`)

[Saffron](./bones/) reaches for your pointer with whichever paw is nearer, keeps her feet planted when she crouches, waves when you press, and trails a striped tail that whips behind every lean. She is rigged with bones, new in 0.3.0: each limb is one stroked line bent by two bones, the paws and feet are placed by two-bone IK, and the tail is a tapered shape on a run of seven bones. Run `render … --bones` to see the skeleton over the picture.

## Lesson Cast (`examples/lesson-cast/`)

[Tillo, Marn and Fenn](./lesson-cast/) share three greetings and react together to a quiz. Their component rigs have independent blink and breath cycles, four host-driven mouth shapes, automatic speech animation and four reactions. [Play the lesson and see how it was built](https://sushilk1991.github.io/wisp/lesson-cast.html).

## Hum-8 (`examples/synth/`)

[Hum-8](./synth/) is a pocket synth with thirteen keys, a tone knob with eleven detents, and a scope that morphs from sine to triangle to saw. Press or slide across the keys, or start a demo phrase. The keys emit `noteOn` and `noteOff`, and [the audio demo](https://sushilk1991.github.io/wisp/examples/synth/play.html) turns those events into sound.

## Line icons (`examples/icons/`)

[Twelve line icons](./icons/) share one 24-unit grid, each with its own state machine. Hover to preview a move, press to play it, or press a toggle again to reset it. Use the full set or any of the individual 64×64 documents.

## Glasswater Aquarium (`examples/aquarium/`)

[Glasswater Aquarium](./aquarium/) is a planted tank with five fish, each with its own temperament. Drop food or tap a fish to watch the school scatter, then switch to night and let the fish settle under the lamp.

## Pip’s mood check-in (`examples/mood/`)

Drag to check in with [Pip](./mood/), a little moss creature whose face, fronds and meadow change as you move through five moods. Save an awful day with a quiet nod or a great one with a hop and confetti.

## Kibo, a mascot you create once (`examples/mascot/`)

One mascot defined as a component with seven moods (idle, wave, think, cheer, sulk, sleep, surprise), eyes that follow the pointer and a poke reaction. `mascot.wisp.json` is the mascot on its own, `mascot-everywhere.wisp.json` places four independent copies on Welcome, Syncing, Complete and Offline cards, and `mascot-onboarding.wisp.json` uses it across a three-screen onboarding. `mascot-presenter.wisp.json` is Kibo as a host: a `talk` input (0..1) that follows a voice's loudness, nine gesture triggers and a transparent artboard. Try the mood inputs, move the pointer, click a mascot. Shows components with input mappings and one state machine reused many times.

## Sparrow instrument cluster (`examples/cluster/cluster.wisp.json`)

The dashboard of an imaginary electric cargo scooter (`960×480`). The host sets `speed`, `charge`, `range`, `regen`, `mode`, `turn`, `lights` and `night`; the needle settles like a real one and the digits count instead of jumping. Drag the throttle, click Eco, City or Boost, switch to night. Six test scripts in `sim/`. Shows a document driven almost entirely by numbers, spring-damped gauges, and a day and night theme.

## Tidepool game HUD (`examples/hud/tidepool.wisp.json`)

The HUD of an imaginary deep-sea arcade game (`960×540`): oxygen and hull bars that leave a damage trail, a harpoon drum that ratchets per shot and reloads in a cascade, sonar, a results card, and a radial tool wheel that opens where you press and follows the angle of your drag. The game sets `oxygen`, `hull`, `ammo`, `tool`, `pearls` and fires `hit`, `reload`, `complete`, `dismiss`. Six test scripts in `sim/`. Shows pointer-driven radial selection, layered alerts, and triggers fired by a host.

## Orbit year in review (`examples/recap/recap.wisp.json`)

A five-card tap-through story at phone size (`390×844`): books read, pages as a growing stack, a monthly bar chart, a streak ring and a closing card. The host passes `books`, `pages`, `streak`, twelve monthly values, a `name` and a book `title`; every card restages itself from them, in three colour themes. Tap the right side to continue, the left to go back, or swipe. Five test scripts beside the document. Shows components, string inputs in text, and gestures.

## Onboarding (`examples/onboarding/`)

A three-screen app onboarding with a mascot and a celebration, written by a small, inexpensive model in an isolated session with nothing but this repository; its [README](./onboarding/README.md) has the prompt and the round-by-round record.

## Baby (`examples/baby/baby.wisp.json`)

The primary character showcase (`600×600`): a warmly shaded cartoon baby with full limb articulation (elbows `arm > forearm > hand` and knees `leg > shin > foot`) and 8 expressive moods (`idle`, `cry`, `love`, `no`, `flail`, `laugh`, `surprise`, `sleepy`). Run `pnpm dev` and open `/examples/baby/` (or `./bin/wisp.mjs dev examples/baby/baby.wisp.json`, and run all 8 continuity sims under `examples/baby/sim/`). Move the pointer around the page so eyes, head, and torso follow in layered springs; click the head (`love`), tummy (`laugh`), hands or feet (`flail`), or nose (`surprise`); shake the pointer fast (`no`); leave the page for 5 s (`cry`) and return (`calm`); or hold still for 9 s (`sleepy`) and nudge to wake. Demonstrates `import-svg` rig authoring, layered `override` + `add` state machines, `lookX`/`lookY` spring tracking, hierarchical `output: "lag"` follow-through across hair/ears/elbows/hands/knees/feet, path morphing poses, `pointer.present` leave semantics, nested hit-target listener precedence (`nose` inside `head`), multi-color particle emitters (`tearsL`/`tearsR`, dual `hearts`), and `continuity.ignore` for fast `0.07 s` blinks.

## Mochi and the Yarn (`examples/mochi/mochi.wisp.json`)

The second flagship scene (`720×480`), authored in a contrasting flat-graphic, cool twilight palette: Mochi the tuxedo cat lounges on a coral cushion while a spring-driven red yarn ball follows your cursor with a trailing thread. Run `./bin/wisp.mjs dev examples/mochi/mochi.wisp.json` (or run all 7 continuity sims under `examples/mochi/sim/`). Sweep the yarn across the room to watch Mochi's eyes, head, and independent ears track and whip; bring the yarn close to watch her pupils dilate, tail tip twitch faster, and paw bat it with a star burst; stroke slowly over her head to make her purr with happy arcs, body rumble, and hearts; click anywhere to make her crouch and pounce straight onto the yarn's live position (`wx("yarn")`/`wy("yarn")`); or stay still for 6 s to watch her yawn into sleep and wake ear-first, then one eye, then head and whiskers. Demonstrates `aimX`/`aimY` targeting a moving node, `dist`/`map` proximity bindings, `stroke.trimEnd` animated whiskers and yarn thread, multi-color `colors` emitters (`bapStars`, `purrHearts`, `zzz`), dynamic binding-aimed pounce trajectories, and debounced reach/petting helper layers.

## UI Kit (`examples/ui-kit/`)

Nine cohesive product-interface controls sharing one modern palette, an 8 px grid, transparent artboards (`background: null` for dark and light surfaces), and crisp `120–320 ms` tactile motion: `like-button`, `toggle`, `checkbox`, `download-button`, `slider`, `tab-bar`, `bell`, `loaders`, and `menu-toggle` (see [`examples/ui-kit/README.md`](./ui-kit/README.md) for every host contract and [`examples/ui-kit/out/kit.png`](./ui-kit/out/kit.png) for the dark/light contact sheet). Run any component with `./bin/wisp.mjs dev examples/ui-kit/<name>.wisp.json` or test all 9 continuity sims under `examples/ui-kit/sim/`. Try dragging the `slider` thumb directly, clicking across the 4 `tab-bar` icons to see pill stretch and per-icon animations, toggling `menu-toggle` to watch curved-arc line morphs, or clicking `like-button`, `toggle`, `checkbox`, `download-button`, `bell`, and `loaders`. Demonstrates animated linear gradients (`fill.stops.*.color`/`x1`/`x2`), pure-expression pointer dragging (`pointerdown`/`pointermove`/`pointerup` → `value`), `smooth` inputs, `output: "lag"` secondary physics, emitter `colors` bursts, `stroke.trimEnd`/`trimOffset` rings and check draws, curved-arc quadratic path morphs, and live `0.2-preview` `TextNode` readouts (`${value*100:0}`, `${count:0}`, `${progress*100:0}%`) with embedded subsetted font outlines.

## Cookbook (`examples/cookbook/`)

Fourteen compact recipes each come with a `.sim.json` test. The recipes cover `check-draw`, `counter`, `eyes-follow`, `ghost-wave`, `heart-burst`, `loader`, `progress-ring`, `progress-ring-trim`, `pulse-button`, `sleepy-cat`, `spinner`, `tab-bar`, `text-stagger`, and `toggle-lamp`. Run any recipe with `./bin/wisp.mjs dev examples/cookbook/<name>.wisp.json` or test it with `./bin/wisp.mjs sim examples/cookbook/<name>.wisp.json --script examples/cookbook/<name>.sim.json`. Every recipe passes the continuity check. Try clicking buttons/lamps/tabs, hovering to trigger lift and glow, moving the cursor over `eyes-follow` or `sleepy-cat`, or setting host inputs (`progress`, `tab`, `on`, `go`, `done`). The patterns include stroke trim, seamless loops, baked glyphs in `text-stagger`, an embedded-font readout in `counter`, host wiring, click-triggered emitters, and hover/press microinteractions.

## Proofs (`examples/proof/`)

Two product proofs built from scratch by agents that had never seen the project, to stress-test Wisp as a drop-in interactive widget format: `login-buddy` (`480×360`, Pip—a teal form-companion monster) and `weather` (`420×420`, an animated mobile weather card). Run either with `./bin/wisp.mjs dev examples/proof/<name>/<name>.wisp.json` or verify their sims under `examples/proof/<name>/*.sim.json`. In `login-buddy`, move the pointer, toggle `typing` + scrub `caret` (`0..1`) to make Pip read along an email field, toggle `password` to make Pip cover its eyes and peek between its fingers, and fire `success` or `error`; in `weather`, switch `condition` (`0..4`: clear, partly cloudy, rain, storm, snow), toggle `night`, scrub `temp` (`-10..40`), move the pointer for 4-plane parallax, and click the sun/moon or `refresh` badge. Demonstrates multi-layer crossfade state machines, caret/form-field host bindings, temperature-driven color & arc gauges, multi-plane parallax, and automated visual/continuity verification logs.

## Empty States (`examples/empty-states/`)

Three editorial empty-state illustrations sharing one warm-paper palette (`360×300`): `nothing-found`, `inbox-zero`, and `offline`. Each floats gently at rest with pointer parallax and reacts to a tap/click (`search`, `celebrate`, `retry` triggers) with a playful beat and multi-color sparkle/confetti bursts (`colors` emitters). Verify all three with `./bin/wisp.mjs sim examples/empty-states/<name>.wisp.json --script examples/empty-states/<name>.sim.json --check-continuity`.

## Charts (`examples/charts/`)

Two dark-surface analytics cards (`480×300`, `0.2-preview` live `TextNode` readouts): `bar-chart` (`v0..v4`, `smooth: 0.18`, live `${vN:0}` + total badge) and `line-chart` (`p0..p4`, `smooth: 0.20`, geometry-driven connecting segments + live `${pN:0}` + average badge). Both play staggered entrances on load and on `replay` (or click).

## Chat (`examples/chat/chat.wisp.json`)

Interactive messaging thread (`420×340`, `0.2-preview` text): a looping 3-dot `typing` indicator (`typing` bool), outgoing message bubbles popping in with overshoot on `send` (or clicking the Send button), and double-check delivered ticks drawing on via `stroke.trimEnd`. Supports `reset` to clear the thread.

## 404 Not Found (`examples/not-found/not-found.wisp.json`)

Cosmic 404 scene (`480×340`, `0.2-preview` text): a lost little astronaut floats weightlessly in front of giant translucent `404` numerals while eyes, head, and antenna follow the pointer with layered springs and `output: "lag"` follow-through. Clicking or firing `tumble` sends the astronaut into a full 360° zero-gravity somersault with star puffs (`tumbled` event).

## Pull to Refresh (`examples/pull-to-refresh/pull-to-refresh.wisp.json`)

Mobile feed pull-to-refresh widget (`360×340`): a smoothed `pull` (`0..1`) input (also driven directly by dragging the feed sheet down with the pointer) stretches a tangerine droplet mascot vertically with volume-preserving squash/stretch and fills a `stroke.trimEnd` readiness ring. Releasing past `0.65` or firing `refresh` spins the mascot 360° and resolves into an emerald draw-on checkmark + sparkle burst (`refreshed` event).

## Rating (`examples/rating/rating.wisp.json`)

Five-star rating pill (`400×180`, `0.2-preview` text): pointer enter/leave drives live golden hover preview (`hover` `0..5`) with spring lift, clicking commits `rating` (`0..5`, emitting `rate`) and updates the `${hover > 0 ? hover : rating:0}/5` readout, and selecting 5 stars triggers a staggered star wave and multi-color celebration burst (`fiveStars` event).

## Equalizer (`examples/equalizer/equalizer.wisp.json`)

12-band music visualizer (`440×260`): non-repeating multi-frequency oscillators animate vibrant spectrum bars scaled by `energy` (`0.25..1.25`, `smooth: 0.14`), paired with a Play/Pause button (`playing` bool, toggled on click) that smoothly SVG-path-morphs (`d`) between the two pause bars and the play triangle (`play`/`pause` events).

## Landing Hero (`examples/landing-hero/landing-hero.wisp.json`)

Layered alpine-sky hero banner (`640×360`): a 3-stop animated linear gradient sky (`fill.stops.*.color`, `cycle` bool) cycles smoothly through twilight, rose-gold dawn, and night behind 4 depth planes of spring-damped pointer parallax and a floating luminous crystal. Clicking or firing `shoot` streaks a `stroke.trimStart`/`trimEnd` shooting star across the sky (`wish` event).

## Starters & Standalone Embed (`examples/hello/`, `examples/embed/`)

For the smallest possible entry points, `examples/hello/` holds three minimal documents (`ball`, `eyes`, `toggle` plus a simple Vite page) introducing clips, spring gaze, and bool inputs, while `examples/embed/index.html` shows how to drop the standalone `<wisp-player>` bundle onto any static HTML page with zero build step.
