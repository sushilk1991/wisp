# Lesson Cast

Open [the lesson](https://sushilk1991.github.io/wisp/lesson-cast.html) and tap Tillo the bell, Marn the postbox, or Fenn the kite for their greeting. The quick quiz asks which greeting is French. A wrong answer makes the cast wince and leaves the quiz open for another try.

The [Wisp document](./lesson-cast.wisp.json) contains the three component rigs, the speech bubbles, and the quiz. Its `description` lists the host inputs, events, and triggers. Each rig composes an acting state, idle motion and blinking, and a four-shape mouth layer that a host can drive. With the viseme input at its default of `-1`, a short loop mouths the line automatically. The greetings appear as text bubbles.

```sh
./bin/wisp.mjs check examples/lesson-cast/lesson-cast.wisp.json --strict --sheet out/lesson-cast.png
./bin/wisp.mjs sheet examples/lesson-cast/lesson-cast.wisp.json --component tillo --layer acting -o out/tillo-states.png
./bin/wisp.mjs dev examples/lesson-cast/lesson-cast.wisp.json
```

[build.mjs](./build.mjs) regenerates the document from the editable vector art and keyframes. It embeds the repository's [Inter Bold subset and font license](../recap/fonts/). [record-media.mjs](./record-media.mjs) records the [tour](./lesson-cast.sim.json) as the README GIF with FFmpeg. The [rigs sim](./lesson-cast-rigs.sim.json) exercises manual lip-sync, speaker switching, thinking, and waving.

[build-showcase.mjs](./build-showcase.mjs) refreshes the walkthrough's renders, state diagram source, and CLI transcript.
