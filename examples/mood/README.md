# Pip's mood check-in

Pip is a moss creature on a 390 × 520 check-in card. Drag the thumb or tap a labelled stop to watch Pip's fronds, posture, face, and little meadow change together. Save at Awful for a quiet nod, or at Great for a hop and confetti.

## Host contract

| Interface | Behavior |
| --- | --- |
| `mood` · number | Set any value from 0 through 4. The default is 2. The labelled stops are Awful, Low, Okay, Good, and Great. Dragging writes fractional values and release snaps to the nearest stop. |
| `save` · trigger | Same action as clicking Save. The selection stays available for another check-in. |
| `saved` · event | Payload `{ mood: number }` gives the nearest labelled stop as an integer from 0 through 4. Hosts that save a continuous value can read `getInput("mood")` in the event callback. |
| Pointer | Use the browser player's `pointer: "window"` mode or supply artboard-space move, down, up, leave, and cancel calls. Keep forwarding moves and the final up throughout a drag, including outside the artboard. The thumb keeps the initial grab offset. Cancel or window leave ends the drag at the nearest stop. |
| Strings and idle | Mood labels are supplied by the document. Pip's calm breathing and blinking keep the scene awake between interactions. |

For keyboard and assistive-technology access, bind a native range control and Save button to the exposed input and trigger. Use the five mood names as the range's value text and announce confirmation from the `saved` event.

## Run

Run these commands from the repository root.

```sh
./bin/wisp.mjs dev examples/mood/mood-checkin.wisp.json
./bin/wisp.mjs check examples/mood/mood-checkin.wisp.json --strict --sheet pip-states.png
```

The tour exercises the entire card. The edge simulation covers fractional host writes, pointer capture across the artboard boundary, release outside the artboard, cancellation, and consecutive saves.

`node examples/mood/build.mjs` regenerates the document from the authored shapes and keyframes. To regenerate the GIF with FFmpeg installed, run `node examples/mood/record-media.mjs`.
